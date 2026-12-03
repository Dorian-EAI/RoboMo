/**
 * mcp-pack.ts — MCP 远程接入包（演进方向第 5 条：接口分层，API 优先、MCP 次之）
 *
 * 导出内容：
 *  - mcp-server.mjs   自包含 stdio MCP server（Node 无依赖，读写 project.json）
 *  - mcp-manifest.json 工具清单（供 MCP 客户端/人工审阅）
 *  - project.json      当前工程快照（robot 关节 + timeline 轨迹）
 *  - ros-bridge-readme.md / README.md
 *
 * 命令语义与 remote-ops.ts 保持一致（get_state/set_joint/add_keyframe/
 * delete_keyframe/set_duration/clear_track/sample/check_limits），角度单位度、
 * 限位自动收窄、easing 为 robot-timeline 同源 cubic 族。
 */
import type { RobotConfig } from '../store';
import { RobotTimeline } from './robot-timeline';
import { buildRosBridgeReadme } from './ros-bridge';

export interface RemoteBundleInput {
  robot: RobotConfig;
  timeline: RobotTimeline;
  jointState: Record<string, number>;
  projectName: string;
}

/** 工程快照：MCP server 的操作对象 */
export function buildProjectSnapshot(input: RemoteBundleInput): string {
  return JSON.stringify(
    {
      robot: {
        name: input.robot.name,
        joints: input.robot.joints.map(j => ({ key: j.key, name: j.name, type: j.type, lower: j.lower, upper: j.upper })),
      },
      timeline: input.timeline.toJSON(),
      jointState: input.jointState,
    },
    null,
    2,
  );
}

/** 工具清单（与生成脚本内 TOOL_DEFS 一致，供审阅） */
export function buildMcpManifest(input: RemoteBundleInput): string {
  return JSON.stringify(
    {
      server: { name: 'robomo', version: '0.1.0', transport: 'stdio' },
      project: input.projectName || input.robot.name,
      semantics: '与 RoboMo remote-ops.ts 同源：角度为度、限位自动收窄、easing cubic 族',
      tools: [
        { name: 'robomo_get_state', description: '读取机器人状态（各关节当前角/关键帧数/时长）', inputSchema: { type: 'object', properties: {} } },
        {
          name: 'robomo_set_joint', description: '设置关节角（自动按限位收窄，并在指定时刻写入关键帧固化）',
          inputSchema: { type: 'object', properties: { joint: { type: 'string' }, value: { type: 'number' }, time: { type: 'number' } }, required: ['joint', 'value'] },
        },
        {
          name: 'robomo_add_keyframe', description: '添加关节关键帧',
          inputSchema: { type: 'object', properties: { joint: { type: 'string' }, time: { type: 'number' }, value: { type: 'number' }, easing: { type: 'string', enum: ['linear', 'easeIn', 'easeOut', 'easeInOut', 'bezier'] }, bezierHandle: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 } }, required: ['joint', 'time'] },
        },
        { name: 'robomo_delete_keyframe', description: '删除关节在指定时刻的关键帧', inputSchema: { type: 'object', properties: { joint: { type: 'string' }, time: { type: 'number' } }, required: ['joint', 'time'] } },
        { name: 'robomo_set_duration', description: '设置时间线时长 (0,600]s', inputSchema: { type: 'object', properties: { duration: { type: 'number' } }, required: ['duration'] } },
        { name: 'robomo_clear_track', description: '清空关节轨迹', inputSchema: { type: 'object', properties: { joint: { type: 'string' } }, required: ['joint'] } },
        { name: 'robomo_sample', description: '按 easing 插值采样 t 时刻全关节角', inputSchema: { type: 'object', properties: { time: { type: 'number' } }, required: ['time'] } },
        { name: 'robomo_check_limits', description: '全轨迹限位检查，返回越界明细', inputSchema: { type: 'object', properties: {} } },
      ],
    },
    null,
    2,
  );
}

/**
 * 自包含 stdio MCP server（newline-delimited JSON-RPC，MCP stdio 传输规范）。
 * 故意不用任何依赖、不 import 项目模块：单文件即跑。
 */
export function buildMcpServerScript(): string {
  return `#!/usr/bin/env node
// RoboMo MCP stdio server（自包含，无依赖）
// 用法: node mcp-server.mjs <project.json>
// 语义与 RoboMo remote-ops.ts 同源：角度为度、限位自动收窄、cubic easing。
import { readFileSync, writeFileSync } from 'node:fs';

const PROJECT = process.argv[2] || 'project.json';
let state = JSON.parse(readFileSync(PROJECT, 'utf8'));
const save = () => writeFileSync(PROJECT, JSON.stringify(state, null, 2));

function findJoint(key) {
  return state.robot.joints.find(j => j.key === key || j.name === key);
}
function jointTrack(key) {
  return state.timeline.tracks.find(t => t.type === 'joint' && t.targetId === key);
}
function clampTo(j, v) {
  return Math.max(j.lower, Math.min(j.upper, v));
}
function applyEasing(t, easing, handle) {
  const x = Math.max(0, Math.min(1, t));
  if (easing === 'linear') return x;
  if (easing === 'easeIn') return x * x * x;
  if (easing === 'easeOut') return 1 - Math.pow(1 - x, 3);
  if (easing === 'bezier' && Array.isArray(handle) && handle.length === 4 && handle.every(Number.isFinite)) {
    return cubicBezierEasing(x, handle);
  }
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}
function cubicBezierEasing(x, handle) {
  const x1 = Math.max(0, Math.min(1, handle[0]));
  const y1 = handle[1];
  const x2 = Math.max(0, Math.min(1, handle[2]));
  const y2 = handle[3];
  const sampleX = u => {
    const v = 1 - u;
    return 3 * v * v * u * x1 + 3 * v * u * u * x2 + u * u * u;
  };
  const sampleY = u => {
    const v = 1 - u;
    return 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u;
  };
  const sampleDX = u => {
    const v = 1 - u;
    return 3 * v * v * x1 + 6 * v * u * (x2 - x1) + 3 * u * u * (1 - x2);
  };
  if (x === 0) return 0;
  if (x === 1) return 1;
  let u = x;
  for (let i = 0; i < 8; i++) {
    const dx = sampleX(u) - x;
    if (Math.abs(dx) < 1e-7) return sampleY(u);
    const derivative = sampleDX(u);
    if (Math.abs(derivative) < 1e-7) break;
    const next = u - dx / derivative;
    if (next < 0 || next > 1) break;
    u = next;
  }
  let lo = 0;
  let hi = 1;
  u = x;
  for (let i = 0; i < 30; i++) {
    const value = sampleX(u);
    if (Math.abs(value - x) < 1e-7) break;
    if (value < x) lo = u;
    else hi = u;
    u = (lo + hi) / 2;
  }
  return sampleY(u);
}
function sampleJoint(key, time) {
  const track = jointTrack(key);
  if (!track || track.keyframes.length === 0) return null;
  const kfs = track.keyframes;
  if (time <= kfs[0].time) return kfs[0].value;
  if (time >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].value;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i], b = kfs[i + 1];
    if (time >= a.time && time <= b.time) {
      const t = b.time > a.time ? (time - a.time) / (b.time - a.time) : 0;
      return a.value + (b.value - a.value) * applyEasing(t, b.easing || 'easeInOut', b.bezierHandle);
    }
  }
  return null;
}

const TOOL_DEFS = [
  { name: 'robomo_get_state', description: '读取机器人状态', inputSchema: { type: 'object', properties: {} } },
  { name: 'robomo_set_joint', description: '设置关节角（限位收窄并写关键帧）', inputSchema: { type: 'object', properties: { joint: { type: 'string' }, value: { type: 'number' }, time: { type: 'number' } }, required: ['joint', 'value'] } },
  { name: 'robomo_add_keyframe', description: '添加关节关键帧', inputSchema: { type: 'object', properties: { joint: { type: 'string' }, time: { type: 'number' }, value: { type: 'number' }, easing: { type: 'string', enum: ['linear', 'easeIn', 'easeOut', 'easeInOut', 'bezier'] }, bezierHandle: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 } }, required: ['joint', 'time'] } },
  { name: 'robomo_delete_keyframe', description: '删除指定时刻关键帧', inputSchema: { type: 'object', properties: { joint: { type: 'string' }, time: { type: 'number' } }, required: ['joint', 'time'] } },
  { name: 'robomo_set_duration', description: '设置时长 (0,600]s', inputSchema: { type: 'object', properties: { duration: { type: 'number' } }, required: ['duration'] } },
  { name: 'robomo_clear_track', description: '清空关节轨迹', inputSchema: { type: 'object', properties: { joint: { type: 'string' } }, required: ['joint'] } },
  { name: 'robomo_sample', description: '采样 t 时刻全关节角', inputSchema: { type: 'object', properties: { time: { type: 'number' } }, required: ['time'] } },
  { name: 'robomo_check_limits', description: '全轨迹限位检查', inputSchema: { type: 'object', properties: {} } },
];

function handleTool(name, args) {
  const j = args.joint != null ? findJoint(args.joint) : null;
  if (args.joint != null && !j) return { ok: false, message: '关节不存在: ' + args.joint };
  switch (name) {
    case 'robomo_get_state': {
      const joints = {};
      for (const jj of state.robot.joints) joints[jj.key] = sampleJoint(jj.key, 0) ?? (state.jointState || {})[jj.key] ?? 0;
      return { ok: true, robot: state.robot.name, duration: state.timeline.duration, joints,
        keyframeCounts: Object.fromEntries(state.timeline.tracks.filter(t => t.type === 'joint').map(t => [t.targetId, t.keyframes.length])) };
    }
    case 'robomo_set_joint': {
      const v = clampTo(j, Number(args.value));
      const track = jointTrack(j.key);
      if (track) {
        track.keyframes.push({ id: 'rk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
          time: Number(args.time ?? state.timeline.duration), value: v, easing: 'easeInOut' });
        track.keyframes.sort((a, b) => a.time - b.time);
      }
      state.jointState = { ...(state.jointState || {}), [j.key]: v };
      save();
      return { ok: true, message: j.name + ' -> ' + v.toFixed(2) + (v !== Number(args.value) ? ' (clamped)' : '') };
    }
    case 'robomo_add_keyframe': {
      const track = jointTrack(j.key);
      if (!track) return { ok: false, message: '关节无轨迹轨道: ' + args.joint };
      const v = args.value != null ? Number(args.value) : (state.jointState || {})[j.key] ?? 0;
      if (v < j.lower || v > j.upper) return { ok: false, message: '值 ' + v + ' 超出限位 [' + j.lower + ', ' + j.upper + ']' };
      const kf = {
        id: 'rk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        time: Math.max(0, Math.min(state.timeline.duration, Number(args.time))),
        value: v,
        easing: args.easing || 'easeInOut',
      };
      if (Array.isArray(args.bezierHandle) && args.bezierHandle.length === 4 && args.bezierHandle.every(Number.isFinite)) {
        kf.bezierHandle = [
          Math.max(0, Math.min(1, args.bezierHandle[0])),
          args.bezierHandle[1],
          Math.max(0, Math.min(1, args.bezierHandle[2])),
          args.bezierHandle[3],
        ];
      }
      track.keyframes.push(kf);
      track.keyframes.sort((a, b) => a.time - b.time);
      save();
      return { ok: true, message: j.name + ' @ ' + args.time + 's = ' + v };
    }
    case 'robomo_delete_keyframe': {
      const track = jointTrack(j.key);
      if (!track) return { ok: false, message: '关节无轨迹轨道: ' + args.joint };
      const i = track.keyframes.findIndex(k => Math.abs(k.time - Number(args.time)) < 0.05);
      if (i < 0) return { ok: false, message: args.time + 's 处无关键帧' };
      track.keyframes.splice(i, 1);
      save();
      return { ok: true, message: '已删除 ' + j.name + ' @ ' + args.time + 's' };
    }
    case 'robomo_set_duration': {
      const d = Number(args.duration);
      if (!(d > 0) || d > 600) return { ok: false, message: '时长需在 (0, 600]s' };
      state.timeline.duration = d;
      save();
      return { ok: true, message: '时长 -> ' + d + 's' };
    }
    case 'robomo_clear_track': {
      const track = jointTrack(j.key);
      if (!track) return { ok: false, message: '关节无轨迹轨道: ' + args.joint };
      const n = track.keyframes.length;
      track.keyframes = [];
      save();
      return { ok: true, message: '已清空 ' + j.name + '（' + n + ' 帧）' };
    }
    case 'robomo_sample': {
      const joints = {};
      for (const jj of state.robot.joints) {
        const v = sampleJoint(jj.key, Number(args.time));
        if (v != null) joints[jj.key] = v;
      }
      return { ok: true, time: Number(args.time), joints };
    }
    case 'robomo_check_limits': {
      const violations = [];
      for (const jj of state.robot.joints) {
        const track = jointTrack(jj.key);
        if (!track) continue;
        for (const kf of track.keyframes) {
          if (kf.value < jj.lower || kf.value > jj.upper) {
            violations.push({ joint: jj.key, time: kf.time, value: kf.value, lower: jj.lower, upper: jj.upper });
          }
        }
      }
      return { ok: violations.length === 0, violations };
    }
    default:
      return { ok: false, message: '未知工具: ' + name };
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let req;
    try { req = JSON.parse(line); } catch { continue; }
    handle(req);
  }
});

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
}
function handle(req) {
  const { id, method, params } = req;
  if (method === 'initialize') {
    return reply(id, { protocolVersion: '2024-11-05', capabilities: { tools: {} },
      serverInfo: { name: 'robomo', version: '0.1.0' } });
  }
  if (method === 'tools/list') return reply(id, { tools: TOOL_DEFS });
  if (method === 'tools/call') {
    try {
      const res = handleTool(params.name, params.arguments || {});
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(res) }] });
    } catch (e) {
      return reply(id, { content: [{ type: 'text', text: 'ERROR: ' + e.message }], isError: true });
    }
  }
  if (method === 'ping') return reply(id, {});
  if (id !== undefined) reply(id, { error: { code: -32601, message: 'method not found: ' + method } });
}
`;
}

export function buildRemoteAccessReadme(input: RemoteBundleInput): string {
  return `# RoboMo 远程接入包（MCP + rosbridge）

接口分层策略：有 API 走 API（ROS 优先）→ 脚本/MCP → GUI 永不作为唯一入口。

## 文件
- mcp-server.mjs — 自包含 MCP stdio server（Node >= 18，零依赖）
- mcp-manifest.json — 工具清单
- project.json — 当前工程快照（MCP server 的读写对象）
- ros-bridge-readme.md — rosbridge（ROS API 优先通道）对接说明

## 启动 MCP server
\`\`\`bash
node mcp-server.mjs project.json
\`\`\`

## 客户端配置示例（Claude Code / 任意 MCP 客户端）
\`\`\`json
{
  "mcpServers": {
    "robomo": {
      "command": "node",
      "args": ["/绝对路径/mcp-server.mjs", "/绝对路径/project.json"]
    }
  }
}
\`\`\`

## 工具
robomo_get_state / robomo_set_joint / robomo_add_keyframe / robomo_delete_keyframe /
robomo_set_duration / robomo_clear_track / robomo_sample / robomo_check_limits

## 语义约定（与 RoboMo 应用内一致）
1. 角度单位为度；set_joint / add_keyframe 自动按关节限位收窄
2. easing 与 robot-timeline 同源（cubic 族）
3. MCP 修改的是 project.json 快照；把修改后的文件回传即可在 RoboMo 中恢复
   （时间线 JSON 与 RobotTimeline.fromJSON 兼容）
4. 模型：${input.robot.name}（${input.robot.joints.length} 关节）
`;
}

/** 打包 zip 并触发下载（jszip 懒加载，与 Gazebo 包同模式） */
export async function downloadRemoteAccessBundle(input: RemoteBundleInput): Promise<void> {
  const JSZip = (await import('jszip')).default;
  const name = (input.projectName || input.robot.name).replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  const zip = new JSZip();
  zip.file('mcp-server.mjs', buildMcpServerScript());
  zip.file('mcp-manifest.json', buildMcpManifest(input));
  zip.file('project.json', buildProjectSnapshot(input));
  zip.file('ros-bridge-readme.md', buildRosBridgeReadme(input.robot.name, input.robot.joints.map(j => j.key)));
  zip.file('README.md', buildRemoteAccessReadme(input));
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}_remote_access.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

// ===== robomo-mcp 端到端冒烟测试 =====
// 通过 stdio 驱动完整 MCP 链路：initialize → tools/list → 一系列 tools/call
// 物理锚点：gravity-test demo 的水平臂肩关节重力矩必须 = 1kg × 9.81 × 0.5m = 4.905 N·m

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync, rmSync } from 'node:fs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serverPath = path.join(root, 'dist', 'index.mjs');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name}${detail !== undefined ? ' — ' + String(detail) : ''}`); }
}

const proc = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });
proc.stderr.on('data', d => process.stderr.write(`[srv] ${d}`));

let msgId = 0;
const pending = new Map();
let buffer = '';

proc.stdout.on('data', (chunk) => {
  buffer += chunk.toString();
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    } catch { /* 忽略坏行 */ }
  }
});

function call(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(`超时：${method}`)); }
    }, 15000);
  });
}

function notify(method, params) {
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
}

/** 解析 tools/call 的 JSON 结果 */
function parseResult(resp) {
  if (resp.error) throw new Error(`JSON-RPC error: ${resp.error.message}`);
  const text = resp.result?.content?.[0]?.text;
  if (resp.result?.isError) throw new Error(text);
  return JSON.parse(text);
}

const approx = (a, b, tol) => Math.abs(a - b) <= tol;

try {
  // 1. 握手
  const init = await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } });
  check('initialize 返回 serverInfo', init.result?.serverInfo?.name === 'robomo-mcp');
  notify('notifications/initialized', {});

  // 2. 工具清单
  const list = await call('tools/list', {});
  const toolNames = list.result?.tools?.map(t => t.name) ?? [];
  check('tools/list ≥ 10 个工具', toolNames.length >= 10, toolNames.length);
  for (const expect of ['load_state', 'physics_status', 'inverse_dynamics', 'torque_envelope', 'grasp_quality', 'infer_semantics', 'run_qc', 'calibrate_measured', 'calibrate_urdf', 'export_mjcf', 'export_blender']) {
    check(`工具存在：${expect}`, toolNames.includes(expect));
  }

  // 3. 加载 demo（L3）
  const loaded = parseResult(await call('tools/call', { name: 'load_state', arguments: { demo: 'gravity-test' } }));
  check('load_state demo 成功', loaded.physicsLevel === 3, JSON.stringify(loaded));

  // 4. 物理状态
  const status = parseResult(await call('tools/call', { name: 'physics_status', arguments: {} }));
  check('physics_status 等级 L3', status.level === 3);
  check('link_2 质量 1kg（manual）', status.links?.link_2?.mass === 1 && status.links?.link_2?.massSource === 'manual');

  // 5. 逆动力学：水平臂静态重力矩锚点
  const dyn = parseResult(await call('tools/call', {
    name: 'inverse_dynamics',
    arguments: { jointState: { joint_1: 0, joint_2: 90 }, includeJointFriction: false },
  }));
  check('水平臂肩重力矩 = 4.905 N·m（物理锚点）', approx(Math.abs(dyn.gravityTorques.joint_2), 4.905, 0.01), dyn.gravityTorques.joint_2);
  check('腰关节重力矩 = 0（轴平行重力）', approx(dyn.gravityTorques.joint_1, 0, 1e-6), dyn.gravityTorques.joint_1);
  check('负载比输出', dyn.loadRatios?.joint_2 !== undefined && approx(dyn.loadRatios.joint_2, 0.4905, 0.005), dyn.loadRatios);

  // 6. 竖直臂对照（重力矩≈0）
  const dynUp = parseResult(await call('tools/call', {
    name: 'inverse_dynamics',
    arguments: { jointState: { joint_1: 0, joint_2: 0 }, includeJointFriction: false },
  }));
  check('竖直臂肩重力矩 ≈ 0', approx(Math.abs(dynUp.gravityTorques.joint_2), 0, 0.005), dynUp.gravityTorques.joint_2);

  // 7. 力矩包络（两个静态采样点）
  const env = parseResult(await call('tools/call', {
    name: 'torque_envelope',
    arguments: { samples: [
      { time: 0, jointState: { joint_1: 0, joint_2: 90 } },
      { time: 0.1, jointState: { joint_1: 0, joint_2: 90 } },
    ] },
  }));
  check('包络峰值 = 4.905', approx(env.peaks.joint_2.peakTorque, 4.905, 0.01), env.peaks.joint_2);
  check('包络限值比 ~49%', approx(env.peaks.joint_2.loadRatio, 0.49, 0.01), env.peaks.joint_2.loadRatio);

  // 8. 语义推断（L3→L4）
  const sem = parseResult(await call('tools/call', { name: 'infer_semantics', arguments: {} }));
  check('工件盒识别为 part', sem.objects?.['demo-box']?.role === 'part', JSON.stringify(sem.objects));
  check('推断后等级 L4', sem.levelAfter === 4, sem.levelAfter);

  // 9. 抓取质量（末端对准工件盒中心）
  const gq = parseResult(await call('tools/call', {
    name: 'grasp_quality',
    arguments: { endEffectorPosition: [0.3, 0.05, 0.3] },
  }));
  check('锁定目标 demo-box', gq.target?.id === 'demo-box', JSON.stringify(gq.target));
  check('双指接触满分', gq.dimensions?.contactPoints?.score === 1);
  check('总分 > 50', gq.score > 50, gq.score);

  // 10. 四级质检
  const qc = parseResult(await call('tools/call', { name: 'run_qc', arguments: {} }));
  check('QC 摘要结构完整', qc.summary && typeof qc.summary.error === 'number' && Array.isArray(qc.issues));
  check('QC 含力矩数据', Array.isArray(qc.torqueData) && qc.torqueData.length >= 2, JSON.stringify(qc.torqueData?.map(t => t.jointName)));

  // 11. URDF 校准（L4→L5）
  const cal = parseResult(await call('tools/call', {
    name: 'calibrate_urdf',
    arguments: { urdf: {
      name: 'cal-test',
      links: { link_2: { inertial: { mass: 0.95, origin: { xyz: [0, 0.25, 0], rpy: [0, 0, 0] }, inertia: { ixx: 0.02, ixy: 0, ixz: 0, iyy: 0.02, iyz: 0, izz: 0.004 } } } },
      joints: { joint_1: { type: 'revolute', limit: { lower: -180, upper: 180, effort: 12, velocity: 1 }, dynamics: { damping: 0.1, friction: 0.02 } } },
    } },
  }));
  check('URDF 校准 levelAfter 5', cal.levelAfter === 5, cal.levelAfter);
  check('link_2 被校准', cal.linksCalibrated.includes('link_2'), cal.linksCalibrated);

  const status5 = parseResult(await call('tools/call', { name: 'physics_status', arguments: {} }));
  check('校准后质量 0.95（urdf 来源）', status5.links?.link_2?.mass === 0.95 && status5.links?.link_2?.massSource === 'urdf');
  check('校准后等级 L5', status5.level === 5);

  // 12. 实测校准（payload）
  const meas = parseResult(await call('tools/call', {
    name: 'calibrate_measured',
    arguments: { data: { robot: { payload: 3.0, repeatability: 0.02 } } },
  }));
  check('实测校准 levelAfter 5', meas.levelAfter === 5);

  // 13. MJCF 导出（写文件）
  const mjcfPath = '/tmp/robomo-mcp-test.xml';
  if (existsSync(mjcfPath)) rmSync(mjcfPath);
  const mjcf = parseResult(await call('tools/call', { name: 'export_mjcf', arguments: { outPath: mjcfPath } }));
  check('MJCF 写文件成功', mjcf.written === mjcfPath && existsSync(mjcfPath));

  // 14. Blender 导出（返回内容）
  const bpy = parseResult(await call('tools/call', { name: 'export_blender', arguments: {} }));
  check('Blender 脚本含 import bpy', typeof bpy.script === 'string' && bpy.script.includes('import bpy'), typeof bpy.script);

  // 15. 错误路径：未知工具
  const badTool = await call('tools/call', { name: 'nonexistent_tool', arguments: {} });
  check('未知工具返回 isError', badTool.result?.isError === true);

} catch (err) {
  fail++;
  console.log(`  ❌ 测试流程异常：${err?.message ?? err}`);
} finally {
  proc.stdin.end();
  await new Promise(r => proc.on('exit', r));
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);

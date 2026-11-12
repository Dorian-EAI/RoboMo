/**
 * 远程接入层测试：remote-ops 命令执行器 / ros-bridge 协议 / mcp-pack 生成物
 */
import {
  applyRemoteCommand, sampleJointAt, type RemoteSnapshot,
} from '../remote-ops';
import { RosBridgeClient, type BridgeSocket } from '../ros-bridge';
import { buildMcpServerScript, buildProjectSnapshot, buildMcpManifest } from '../mcp-pack';
import { createDefaultTimeline } from '../robot-timeline';
import type { RobotConfig } from '../../store';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

const robot = {
  id: 'r1', name: 'TestArm', type: 'arm',
  joints: [
    { key: 'joint_1', name: 'j1', type: 'revolute', lower: -170, upper: 170 },
    { key: 'joint_2', name: 'j2', type: 'revolute', lower: -60, upper: 60 },
    { key: 'joint_3', name: 'j3', type: 'revolute', lower: -120, upper: 120 },
  ],
  baseHeight: 0.1,
  linkLengths: { shoulder: 0.28, upperarm: 0.26, forearm: 0.24, wrist: 0.12, endeffector: 0.08 },
} as unknown as RobotConfig;

function makeSnap(): RemoteSnapshot {
  const timeline = createDefaultTimeline(robot.joints.map(j => j.key), 'r1');
  timeline.duration = 4;
  return { robot, timeline, jointState: {} };
}

// ===== 1. remote-ops =====
console.log('[1] remote-ops 命令执行器');
{
  const snap = makeSnap();
  const r = applyRemoteCommand({ op: 'get_state' }, snap);
  assert(r.ok && (r.result as { joints: Record<string, number> }).joints.joint_1 === 0, 'get_state 返回全 0 初始关节');

  // set_joint：超限收窄 + 原快照不变（纯函数）
  const r2 = applyRemoteCommand({ op: 'set_joint', joint: 'joint_2', value: 100 }, snap);
  const s2 = r2.snapshot!;
  const t2 = s2.timeline.getTracksByType('joint').find(t => t.targetId === 'joint_2')!;
  assert(r2.ok && t2.keyframes.some(k => k.value === 60), 'set_joint 100° 被限位收窄到 60° 并固化关键帧');
  assert(snap.timeline.getTracksByType('joint').every(t => t.keyframes.length === 0), '原快照 timeline 未被修改（纯函数）');
  assert(s2.jointState.joint_2 === 60, 'jointState 同步收窄值');
  assert(!applyRemoteCommand({ op: 'set_joint', joint: 'nope', value: 1 }, snap).ok, '未知关节报错');

  // add_keyframe：限位拒绝 + 正常添加
  assert(!applyRemoteCommand({ op: 'add_keyframe', joint: 'joint_1', time: 1, value: 500 }, snap).ok, 'add_keyframe 超限被拒');
  const r3 = applyRemoteCommand({ op: 'add_keyframe', joint: 'joint_1', time: 0, value: 0, easing: 'linear' }, snap);
  const r3b = applyRemoteCommand({ op: 'add_keyframe', joint: 'joint_1', time: 2, value: 45, easing: 'linear' }, r3.snapshot!);
  const t1 = r3b.snapshot!.timeline.getTracksByType('joint').find(t => t.targetId === 'joint_1')!;
  assert(r3.ok && r3b.ok && t1.keyframes.length === 2, 'add_keyframe 成功（0 与 2s 两帧）');

  // sample：linear 精确插值
  const r4 = applyRemoteCommand({ op: 'sample', time: 1 }, r3b.snapshot!);
  assert(Math.abs((r4.result as Record<string, number>).joint_1 - 22.5) < 1e-9, 'sample @1s linear 插值 = 22.5°');

  // sampleJointAt 直接验证 easeInOut（cubic）端点
  const tl5 = createDefaultTimeline(['joint_1'], 'r1');
  tl5.duration = 2;
  const tr = tl5.getTracksByType('joint')[0];
  tl5.addKeyframe(tr.id, 0, 0, 'easeInOut');
  tl5.addKeyframe(tr.id, 2, 100, 'easeInOut');
  assert(sampleJointAt(tl5, 'joint_1', 1) === 50, 'easeInOut 中点 = 50');
  assert(sampleJointAt(tl5, 'joint_1', -1) === 0 && sampleJointAt(tl5, 'joint_1', 99) === 100, '越界时间钳到端点');

  // delete_keyframe / clear_track / set_duration / check_limits
  const r6 = applyRemoteCommand({ op: 'delete_keyframe', joint: 'joint_1', time: 2 }, r3b.snapshot!);
  assert(r6.ok, 'delete_keyframe 命中 2s 帧');
  const r7 = applyRemoteCommand({ op: 'clear_track', joint: 'joint_1' }, r3b.snapshot!);
  assert(r7.ok && r7.snapshot!.timeline.getTracksByType('joint').find(t => t.targetId === 'joint_1')!.keyframes.length === 0, 'clear_track 清空');
  assert(!applyRemoteCommand({ op: 'set_duration', duration: -1 }, snap).ok, 'set_duration 拒绝非法值');

  const r8 = applyRemoteCommand({ op: 'check_limits' }, r3b.snapshot!);
  assert(r8.ok, 'check_limits 合规轨迹通过');
  const badSnap = applyRemoteCommand({ op: 'add_keyframe', joint: 'joint_3', time: 1, value: -115 }, snap).snapshot!;
  // 人为越界：直接把帧值改成 200
  badSnap.timeline.getTracksByType('joint').find(t => t.targetId === 'joint_3')!.keyframes[0].value = 200;
  const r9 = applyRemoteCommand({ op: 'check_limits' }, badSnap);
  assert(!r9.ok && (r9.result as { violations: unknown[] }).violations.length === 1, 'check_limits 捕获越界帧');
}

// ===== 2. ros-bridge（假 socket）=====
console.log('[2] ros-bridge 协议');
{
  const sent: string[] = [];
  let inMsg: ((ev: { data: string }) => void) | null = null;
  let opened = false;
  const fakeSocket: BridgeSocket = {
    send: (d) => sent.push(d),
    close: () => { opened = false; },
    onopen: null, onmessage: null, onclose: null, onerror: null, readyState: 0,
  };
  const client = new RosBridgeClient('ws://fake:9090', () => fakeSocket);
  const p = client.connect();
  fakeSocket.readyState = 1;
  fakeSocket.onopen!();
  await p;
  assert(client.connected, '假 socket 连接成功');

  client.advertise('/test/joint_states', 'sensor_msgs/msg/JointState');
  client.publishJointState('/test/joint_states', ['j1', 'j2'], [90, -30]);
  const adv = JSON.parse(sent[0]);
  const pub = JSON.parse(sent[1]);
  assert(adv.op === 'advertise' && adv.type === 'sensor_msgs/msg/JointState', 'advertise 帧正确');
  assert(pub.op === 'publish' && pub.msg.name[0] === 'j1', 'publish 帧含消息体');
  assert(Math.abs(pub.msg.position[0] - Math.PI / 2) < 1e-9, '度→弧度换算正确（90° → π/2）');
  assert(Math.abs(pub.msg.position[1] + Math.PI / 6) < 1e-9, '负角度换算正确');

  const got: unknown[] = [];
  client.subscribe('/cmd', (m) => got.push(m));
  inMsg = fakeSocket.onmessage;
  inMsg!({ data: JSON.stringify({ op: 'publish', topic: '/cmd', msg: { a: 1 } }) });
  inMsg!({ data: 'not-json' });
  assert(got.length === 1 && (got[0] as { a: number }).a === 1, 'subscribe 收到匹配 topic 消息，坏帧被忽略');
  client.disconnect();
}

// ===== 3. mcp-pack：语法 + spawn 端到端 =====
console.log('[3] mcp-pack 生成物');
{
  const snap = makeSnap();
  applyRemoteCommand({ op: 'add_keyframe', joint: 'joint_1', time: 0, value: 0, easing: 'linear' }, snap);
  const projectJson = buildProjectSnapshot({ robot, timeline: snap.timeline, jointState: {}, projectName: 'T' });
  const manifest = JSON.parse(buildMcpManifest({ robot, timeline: snap.timeline, jointState: {}, projectName: 'T' }));
  assert(manifest.tools.length === 8, 'manifest 含 8 个工具');

  const { writeFileSync, mkdirSync, readFileSync } = await import('fs');
  const dir = '/tmp/robomo-mcp-test';
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/mcp-server.mjs`, buildMcpServerScript());
  writeFileSync(`${dir}/project.json`, projectJson);

  // 语法校验
  const { execFileSync, spawn } = await import('child_process');
  try {
    execFileSync(process.execPath, ['--check', `${dir}/mcp-server.mjs`], { stdio: 'pipe' });
    assert(true, '生成 MCP server JS 语法合法（node --check）');
  } catch (e: unknown) {
    assert(false, 'MCP server 语法错误: ' + String((e as { stderr?: Buffer }).stderr || e).slice(0, 160));
  }

  // spawn 端到端：initialize → tools/list → tools/call set_joint（超限） → sample → check_limits
  const child = spawn(process.execPath, [`${dir}/mcp-server.mjs`, `${dir}/project.json`], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines: string[] = [];
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (l) lines.push(l);
    }
  });
  child.stderr.on('data', (d: string) => console.error('  [server stderr]', d.slice(0, 120)));
  const send = (obj: unknown) => child.stdin.write(JSON.stringify(obj) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'robomo_set_joint', arguments: { joint: 'joint_2', value: 90, time: 4 } } });
  send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'robomo_sample', arguments: { time: 2 } } });
  send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'robomo_check_limits', arguments: {} } });

  await new Promise<void>((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (lines.length >= 5 || Date.now() - started > 6000) { clearInterval(timer); resolve(); }
    }, 100);
  });
  child.kill();
  console.log('  [debug] lines captured:', lines.length, 'buf rest:', JSON.stringify(buf).slice(0, 80));
  console.log('  [debug] resp[0]:', lines[0]?.slice(0, 120));
  console.log('  [debug] resp[2]:', lines[2]?.slice(0, 120));

  const resp = lines.map(l => JSON.parse(l));
  assert(resp[0]?.result?.serverInfo?.name === 'robomo', 'initialize 握手成功');
  assert(resp[1]?.result?.tools?.length === 8, 'tools/list 返回 8 个工具');
  const setRes = JSON.parse(resp[2]?.result?.content?.[0]?.text ?? '{}');
  assert(setRes.ok === true && setRes.message.includes('60'), `set_joint 90° 被收窄到 60°（${setRes.message}）`);
  const sampleRes = JSON.parse(resp[3]?.result?.content?.[0]?.text ?? '{}');
  // project.json 中 joint_2 仅有 @4s 单帧：sample @2s 早于首帧，按钳制语义返回首帧值 60
  assert(sampleRes.ok && Math.abs(sampleRes.joints.joint_2 - 60) < 1e-9, `sample @2s joint_2 = ${sampleRes.joints?.joint_2}°（钳到首帧）`);
  const limRes = JSON.parse(resp[4]?.result?.content?.[0]?.text ?? '{}');
  assert(limRes.ok === true, 'check_limits 通过（收窄后无越界）');

  // 验证 project.json 被真实写回
  const after = JSON.parse(readFileSync(`${dir}/project.json`, 'utf8'));
  const kfs = after.timeline.tracks.find((t: { targetId: string }) => t.targetId === 'joint_2').keyframes;
  assert(kfs.some((k: { value: number; time: number }) => k.value === 60 && k.time === 4), 'project.json 落盘含收窄后的关键帧');
}

console.log(`\n${passed}/${passed + failed} 通过`);
if (failed > 0) process.exit(1);

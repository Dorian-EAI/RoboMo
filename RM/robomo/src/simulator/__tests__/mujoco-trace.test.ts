import { writeFileSync } from 'node:fs';
import { MuJoCoSimulator } from '../mujoco-simulator';
import { MUJOCO_TRACE_SCHEMA, type MuJoCoTrace } from '../mujoco-trace';

let passed = 0;
let failed = 0;
function assert(cond: boolean, message: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
  }
}

const metadata = { engine: '@mujoco/mujoco 3.12.0', model: 'trace_fixture' };
const display = (native: number) => native * 180 / Math.PI;
const numeric = (value: number | string | undefined): number => typeof value === 'number' ? value : 0;

function jointModel(): string {
  return `<mujoco model="trace_fixture">
  <option timestep="0.01"/>
  <worldbody>
    <body name="free_body" pos="0 0 1">
      <joint name="free_joint" type="free"/>
      <inertial pos="0 0 0" mass="1" diaginertia="0.01 0.01 0.01"/>
    </body>
    <body name="ball_body" pos="0.5 0 1">
      <joint name="ball_joint" type="ball"/>
      <inertial pos="0 0 0" mass="1" diaginertia="0.01 0.01 0.01"/>
    </body>
    <body name="hinge_body" pos="0 0.5 1">
      <joint name="hinge_joint" type="hinge" axis="0 0 1" limited="true" range="-1 1"/>
      <inertial pos="0 0 0" mass="1" diaginertia="0.01 0.01 0.01"/>
    </body>
    <body name="slide_body" pos="-0.5 0 1">
      <joint name="slide_joint" type="slide" axis="1 0 0" limited="true" range="0 0.2"/>
      <inertial pos="0 0 0" mass="1" diaginertia="0.01 0.01 0.01"/>
    </body>
  </worldbody>
  <actuator>
    <general name="hinge_motor" joint="hinge_joint" ctrlrange="-1 1"/>
  </actuator>
</mujoco>`;
}

function contactModel(count = 40): string {
  const bodies = Array.from({ length: count }, (_, i) => {
    const x = ((i % 8) - 3.5) * 0.3;
    const y = (Math.floor(i / 8) - 2) * 0.3;
    return `<body name="sphere_${i}" pos="${x} ${y} 0.105">
      <joint name="sphere_${i}" type="free"/>
      <geom name="sphere_${i}_geom" type="sphere" size="0.1"/>
      <inertial pos="0 0 0" mass="1" diaginertia="0.004 0.004 0.004"/>
    </body>`;
  }).join('\n');
  return `<mujoco model="contact_fixture">
  <option timestep="0.005"/>
  <worldbody>
    <geom name="floor" type="plane" size="5 5 0.1"/>
    ${bodies}
  </worldbody>
</mujoco>`;
}

async function load(xml: string): Promise<MuJoCoSimulator> {
  const sim = new MuJoCoSimulator();
  await sim.loadModelFromXML(xml);
  if (!sim.isRealPhysics()) throw new Error('真实 MuJoCo WASM 未能加载测试模型');
  return sim;
}

const evidence: Record<string, unknown> = {
  schema: 'robomo.rea.p0-3-1.mujoco-trace/1.0',
  engine: metadata.engine,
};

console.log('[1] 轨迹生命周期与真实关节子步');
{
  const sim = new MuJoCoSimulator();
  let rejected = false;
  try { sim.startTrace(metadata); } catch { rejected = true; }
  assert(rejected, '未加载真实模型时拒绝开始记录');
  assert(!sim.isTracing() && sim.stopTrace() === null, '未开始记录时停止返回 null');
  assert(!sim.captureFailureFrame('ignored') && !sim.failTrace('ignored'), '无轨迹时不产生失败帧');
  await sim.loadModelFromXML(jointModel());
  sim.startTrace(metadata);
  assert(sim.isTracing(), '真实模型可开始轨迹记录');
  rejected = false;
  try { sim.startTrace(metadata); } catch { rejected = true; }
  assert(rejected, '拒绝重复开始同一轨迹');
  rejected = false;
  try { await sim.loadModelFromXML(jointModel()); } catch { rejected = true; }
  assert(rejected && sim.isTracing(), '记录期间拒绝替换模型，保留当前轨迹');

  sim.setJointTarget('hinge_joint', display(0.5));
  sim.setJointTarget('slide_joint', display(0.12));
  sim.step(0.03);
  const trace = sim.stopTrace()!;
  assert(trace.schema === MUJOCO_TRACE_SCHEMA && trace.status === 'completed', '停止后返回 completed 轨迹契约');
  assert(!sim.isTracing() && sim.stopTrace() === null, '停止后清理活动轨迹且不重复返回');
  assert(trace.coordinateSystem === 'mujoco-z-up' && trace.timestepSeconds === 0.01, '记录 MuJoCo 原生 Z-up 与固定步长');
  assert(trace.steps.length === 3, '30ms 渲染步精确记录 3 个物理子步');
  assert(trace.steps.every((step, i) => step.index === i && step.dtSeconds === 0.01
    && Math.abs(step.timeSeconds - i * 0.01) < 1e-12), '子步索引、dt 与轨迹时间连续');
  assert(trace.steps.every(step => Math.abs(step.simulationTimeSeconds - (step.index + 1) * 0.01) < 1e-12),
    '实际仿真时间与子步一致');

  const first = trace.steps[0];
  const free = first.joints.find(joint => joint.name === 'free_joint')!;
  const ball = first.joints.find(joint => joint.name === 'ball_joint')!;
  const hinge = first.joints.find(joint => joint.name === 'hinge_joint')!;
  const slide = first.joints.find(joint => joint.name === 'slide_joint')!;
  assert(free.type === 'free' && free.qpos.length === 7 && free.qvel.length === 6
    && free.appliedForce.length === 6, 'free 关节记录 7 维 qpos、6 维 qvel 与 6 维施力');
  assert(ball.type === 'ball' && ball.qpos.length === 4 && ball.qvel.length === 3, 'ball 关节记录 4 维 qpos 与 3 维 qvel');
  assert(hinge.type === 'hinge' && slide.type === 'slide', 'hinge/slide 类型保持原生语义');
  assert(Math.abs(numeric(hinge.target) - 0.5) < 1e-12 && hinge.control !== undefined,
    'hinge 目标与执行器控制使用弧度而非显示度');
  assert(Math.abs(numeric(slide.target) - 0.12) < 1e-12 && slide.control === undefined
    && slide.appliedForce.length === 1 && slide.appliedForce[0] !== 0,
  '被动 slide 目标使用米制并记录非零直接施力');
  assert(Math.abs(numeric(hinge.limit?.[0]) + Math.PI / 180) < 1e-12
    && Math.abs(numeric(hinge.limit?.[1]) - Math.PI / 180) < 1e-12
    && slide.limit?.[0] === 0 && slide.limit?.[1] === 0.2, '原生关节限位进入逐步轨迹');
  assert(first.joints.every(joint => joint.qpos.concat(joint.qvel).every(value => typeof value === 'number')),
    '正常有限状态保持 JSON 数值');
  assert(trace.failureFrames.length === 0, '正常轨迹不伪报失败帧');
  Object.assign(evidence, { lifecycle: { steps: trace.steps.length, jointTypes: first.joints.map(j => j.type), trace } });
  sim.dispose();
}

console.log('[2] 完整接触日志与 UI 上限分离');
{
  const sim = await load(contactModel());
  sim.startTrace({ engine: metadata.engine, model: '40 spheres on plane' });
  for (let i = 0; i < 4; i++) sim.step(0.05);
  const trace = sim.stopTrace()!;
  const final = trace.steps[trace.steps.length - 1];
  assert(trace.steps.length === 40, '200ms 固定步长记录 40 个子步');
  assert(final.contacts.length === 40, '轨迹保留全部 40 个接触，不受 UI 32 条上限影响');
  assert(sim.getCollisionEvents().length === 32, '既有 UI 碰撞事件仍保持 32 条上限');
  assert(final.contacts.every(contact => contact.bodyA === 'world' && contact.bodyB.startsWith('sphere_')
    && contact.geomA === 'floor' && contact.geomB.endsWith('_geom')), '接触 geom/body 身份可追踪到模型对象');
  assert(final.contacts.every(contact => contact.position.length === 3 && contact.normal.length === 3
    && contact.frame.length === 6 && typeof contact.distance === 'number' && contact.distance <= 0
    && typeof contact.penetration === 'number' && contact.penetration >= 0),
  '接触位置、法线、局部 frame、有符号距离与穿透完整记录');
  assert(final.contacts.every(contact => typeof contact.normalForce === 'number' && contact.normalForce >= 0),
    '每个落地接触记录非负法向力');
  const firstContact = trace.steps.findIndex(step => step.contacts.length === 40);
  assert(firstContact > 0 && trace.steps.slice(0, firstContact).every(step => step.contacts.length === 0),
    '轨迹保留接触从无到有的完整起点');
  Object.assign(evidence, {
    contacts: {
      steps: trace.steps.length,
      uiEvents: sim.getCollisionEvents().length,
      maxTraceContacts: Math.max(...trace.steps.map(step => step.contacts.length)),
      allContactStepIndex: firstContact,
      trace,
    },
  });
  sim.dispose();
}

console.log('[3] 重置、显式失败帧与非有限状态终态');
{
  const sim = await load(jointModel());
  sim.startTrace(metadata);
  sim.step(0.02);
  sim.reset();
  sim.step(0.01);
  const resetTrace = sim.stopTrace()!;
  assert(resetTrace.steps.length === 3, '重置前后子步均保留在轨迹中');
  assert(resetTrace.steps.map(step => step.timeSeconds).join(',') === '0,0.01,0.02', '重置不使轨迹时间倒流');
  assert(Math.abs(resetTrace.steps[2].simulationTimeSeconds - 0.01) < 1e-12,
    '实际仿真时间如实反映 reset 后从零开始');

  sim.startTrace(metadata);
  sim.step(0.01);
  assert(sim.captureFailureFrame('operator_note', { code: 'E_STOP' }), '可捕获非终止失败帧');
  sim.step(0.01);
  assert(sim.failTrace('operator_abort', { code: 'ABORT', invalidValue: NaN }), '可显式终止轨迹并保留失败帧');
  sim.step(0.01);
  const explicitTrace = sim.stopTrace()!;
  assert(explicitTrace.status === 'failed' && explicitTrace.steps.length === 2, '显式终态停止后续子步记录');
  assert(explicitTrace.failureFrames.length === 2, '显式说明帧与终止帧均保留');
  assert(explicitTrace.failureFrames[0].reason === 'operator_note'
    && explicitTrace.failureFrames[0].details?.code === 'E_STOP'
    && explicitTrace.failureFrames[0].stepIndex === 1, '非终止失败帧保留原因、细节与子步位置');
  assert(explicitTrace.failureFrames[1].reason === 'operator_abort'
    && explicitTrace.failureFrames[1].details?.invalidValue === 'NaN'
    && explicitTrace.failureFrames[1].stepIndex === 2, '终止失败帧保留原因、非有限细节与子步位置');

  sim.startTrace(metadata);
  sim.setJointTarget('hinge_joint', NaN);
  sim.step(0.01);
  sim.step(0.01);
  const invalidTrace = sim.stopTrace()!;
  assert(invalidTrace.status === 'failed' && invalidTrace.steps.length === 1, '非有限控制目标自动终止且不继续记录');
  assert(invalidTrace.failureFrames.length === 1
    && invalidTrace.failureFrames[0].reason.includes('非有限'), '非有限控制目标自动生成终态失败帧');
  assert(invalidTrace.failureFrames[0].joints.some(joint => joint.target === 'NaN'),
    'NaN 控制目标以字符串保留，失败证据仍是合法 JSON');
  assert(JSON.parse(JSON.stringify(invalidTrace)).failureFrames[0].joints
    .some((joint: { target?: unknown }) => joint.target === 'NaN'), '失败轨迹可确定序列化为合法 JSON');

  sim.reset();
  sim.startTrace(metadata);
  const internals = sim as unknown as { _mj: object };
  const mj = internals._mj;
  internals._mj = new Proxy(mj, {
    get(target, property, receiver) {
      if (property === 'mj_step') return () => { throw new Error('injected_step_failure'); };
      return Reflect.get(target, property, receiver);
    },
  });
  let stepThrew = false;
  try { sim.step(0.01); } catch { stepThrew = true; }
  internals._mj = mj;
  const stepFailureTrace = sim.stopTrace()!;
  assert(stepThrew, '求解器步进异常继续向调用方传播');
  assert(stepFailureTrace.status === 'failed' && stepFailureTrace.steps.length === 0
    && stepFailureTrace.failureFrames[0].reason === 'MuJoCo 物理步进失败',
  '求解器异常自动留下终态失败帧且不伪造成功子步');

  sim.startTrace(metadata);
  (sim as unknown as { _data: { qvel: Float64Array } })._data.qvel[0] = NaN;
  assert(sim.captureFailureFrame('nonfinite_state_fixture'), '可捕获原始非有限关节状态');
  assert(sim.failTrace('terminal_nonfinite_state'), '非有限状态快照可进入终态轨迹');
  const stateTrace = sim.stopTrace()!;
  assert(stateTrace.failureFrames[0].qvel.includes('NaN')
    && stateTrace.failureFrames[0].joints.some(joint => joint.qvel.includes('NaN')),
  '原始 qvel 的 NaN 同时保留在全局向量与关节向量');
  assert(JSON.parse(JSON.stringify(stateTrace)).failureFrames[0].qvel.includes('NaN'),
    '非有限原始状态序列化不产生非法 JSON null');
  Object.assign(evidence, { resetTrace, explicitTrace, invalidTrace, stepFailureTrace, stateTrace });
  sim.dispose();
}

console.log('[4] 相同输入确定性导出');
{
  const run = async (): Promise<MuJoCoTrace> => {
    const sim = await load(jointModel());
    sim.startTrace(metadata);
    sim.setJointTarget('hinge_joint', display(0.4));
    sim.setJointTarget('slide_joint', display(0.1));
    for (let i = 0; i < 10; i++) sim.step(0.01);
    const trace = sim.stopTrace()!;
    sim.dispose();
    return trace;
  };
  const first = JSON.stringify(await run(), null, 2);
  const second = JSON.stringify(await run(), null, 2);
  assert(first === second, '相同模型、控制与步进序列产生字节一致 JSON');
  Object.assign(evidence, { deterministic: { identical: first === second, json: first } });
}

const reportPath = process.env.ROBOMO_P0_3_1_REPORT;
if (reportPath) writeFileSync(reportPath, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`\n结果: ${passed} 过 / ${failed} 败`);
if (failed > 0) process.exit(1);

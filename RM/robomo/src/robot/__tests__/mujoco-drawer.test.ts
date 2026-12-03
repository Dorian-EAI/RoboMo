import { writeFileSync } from 'node:fs';
import { useAppStore, type RobotConfig } from '../../store';
import { MuJoCoSimulator } from '../../simulator/mujoco-simulator';
import { calibrateFromURDF } from '../physics-calibration';
import { createDefaultPhysicsIR, createKinematicPhysicsIR } from '../physics-ir';
import { buildMJCF } from '../mjcf-export';
import { createDefaultTimeline } from '../robot-timeline';
import { runQualityControl } from '../quality-control';
import type { URDFLink, URDFRobot } from '../urdf-loader';
import { buildURDFRobot, setURDFJointAngle } from '../urdf-loader';
import * as THREE from 'three';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

const origin = { xyz: [0, 0, 0] as [number, number, number], rpy: [0, 0, 0] as [number, number, number] };

function boxLink(name: string, size: [number, number, number], position: [number, number, number], mass: number): URDFLink {
  const [x, y, z] = size;
  return {
    name,
    visuals: [],
    collisions: [{ origin: { ...origin, xyz: position }, geometry: { type: 'box', size } }],
    inertial: {
      origin,
      mass,
      inertia: {
        ixx: mass * (y * y + z * z) / 12,
        iyy: mass * (x * x + z * z) / 12,
        izz: mass * (x * x + y * y) / 12,
        ixy: 0, ixz: 0, iyz: 0,
      },
    },
  };
}

function drawerFixture(): { urdf: URDFRobot; robot: RobotConfig } {
  const urdf: URDFRobot = {
    name: 'known_drawer',
    rootLink: 'cabinet',
    materials: new Map(),
    links: new Map<string, URDFLink>([
      ['cabinet', boxLink('cabinet', [0.3, 0.4, 0.3], [-0.25, 0, 0.15], 5)],
      ['pusher', boxLink('pusher', [0.1, 0.15, 0.15], [0, 0, 0], 1)],
      ['drawer', boxLink('drawer', [0.2, 0.2, 0.2], [0.25, 0, 0.15], 2)],
    ]),
    joints: new Map([
      ['approach_slide', {
        name: 'approach_slide', type: 'prismatic', parent: 'cabinet', child: 'pusher',
        origin: { ...origin, xyz: [-0.05, 0, 0.15] }, axis: [2, 0, 0],
        limit: { lower: 0, upper: 0.33, effort: 5, velocity: 0.5 },
        dynamics: { damping: 20, friction: 0.2 },
      }],
      ['drawer_slide', {
        name: 'drawer_slide', type: 'prismatic', parent: 'cabinet', child: 'drawer',
        origin, axis: [1, 0, 0],
        limit: { lower: 0, upper: 0.18, velocity: 0.5 },
        dynamics: { damping: 1, friction: 1 },
      }],
    ]),
  };
  return {
    urdf,
    robot: {
      id: urdf.name, name: urdf.name, type: 'urdf', baseHeight: 0, linkLengths: {},
      joints: [
        { key: 'approach_slide', name: 'approach_slide', type: 'prismatic', lower: 0, upper: 0.33 },
        { key: 'drawer_slide', name: 'drawer_slide', type: 'prismatic', lower: 0, upper: 0.18 },
      ],
    },
  };
}

function fixedOriginFixture(): { urdf: URDFRobot; robot: RobotConfig } {
  const urdf: URDFRobot = {
    name: 'fixed_origin_chain',
    rootLink: 'root',
    materials: new Map(),
    links: new Map(['root', 'mount', 'arm', 'tool'].map(name => [
      name, boxLink(name, [0.08, 0.1, 0.12], [0, 0, 0], 1),
    ])),
    joints: new Map([
      ['mount_fixed', {
        name: 'mount_fixed', type: 'fixed', parent: 'root', child: 'mount',
        origin: { xyz: [0.2, -0.1, 0.3], rpy: [0.15, -0.25, 0.4] }, axis: [1, 0, 0],
      }],
      ['shoulder', {
        name: 'shoulder', type: 'revolute', parent: 'mount', child: 'arm',
        origin: { xyz: [0.05, 0.02, -0.03], rpy: [0.1, 0.2, -0.3] }, axis: [0, 0, 1],
        limit: { lower: -1, upper: 1, effort: 2, velocity: 1 },
      }],
      ['tool_fixed', {
        name: 'tool_fixed', type: 'fixed', parent: 'arm', child: 'tool',
        origin: { xyz: [-0.04, 0.06, 0.08], rpy: [-0.2, 0.35, 0.1] }, axis: [1, 0, 0],
      }],
    ]),
  };
  return {
    urdf,
    robot: {
      id: urdf.name, name: urdf.name, type: 'urdf', baseHeight: 0, linkLengths: {},
      joints: [{ key: 'shoulder', name: 'shoulder', type: 'revolute', lower: -1, upper: 1 }],
    },
  };
}

function fixturePhysics(urdf: URDFRobot) {
  const physics = createDefaultPhysicsIR();
  physics.simulator!.timestep = 1 / 240;
  return calibrateFromURDF(physics, urdf).physics;
}

const display = (native: number) => native * 180 / Math.PI;
const native = (shown: number) => shown * Math.PI / 180;
const evidence: Record<string, unknown> = {
  schema: 'robomo.rea.p0-3.mujoco-drawer/1.0',
  engine: '@mujoco/mujoco 3.12.0',
  model: 'known_drawer: cabinet + powered pusher + passive drawer',
  timestepSeconds: 1 / 240,
};

console.log('[1] 导入单位与真实关节树 MJCF');
{
  const { urdf, robot } = drawerFixture();
  useAppStore.getState().loadURDF(urdf);
  const loaded = useAppStore.getState().robot;
  assert(loaded.joints.length === 2, '两个非固定关节均进入工作台');
  assert(loaded.joints.find(j => j.key === 'drawer_slide')?.lower === 0
    && loaded.joints.find(j => j.key === 'drawer_slide')?.upper === 0.18,
  '滑动关节限位保持米制 0–0.18m');

  const physics = fixturePhysics(urdf);
  const xml = buildMJCF({ robot, physics, sceneObjects: [], urdf });
  assert(xml.includes('<body name="cabinet">') && xml.includes('<body name="pusher"')
    && xml.includes('<body name="drawer"'), '导出真实分支树而非程序化 link_N 链');
  assert((xml.match(/type="slide"/g) ?? []).length === 2, '两个移动关节均导出为 slide');
  assert(xml.includes('range="0 0.18"') && xml.includes('axis="1 0 0"'), '原始米制限位与归一化轴向写入 MJCF');
  assert(!xml.includes('link_1'), 'URDF 模式不混入程序化机械臂几何');
  assert(xml.includes('name="drawer_slide" joint="drawer_slide" ctrlrange="0 0"'),
    '无 effort 的被动抽屉零权限驱动，不被伺服回拉');

  const rotated = drawerFixture();
  rotated.urdf.joints.get('approach_slide')!.origin!.rpy = [0, 0, Math.PI / 2];
  const rotatedXml = buildMJCF({ ...rotated, physics: fixturePhysics(rotated.urdf), sceneObjects: [] });
  assert(rotatedXml.includes('<body name="pusher" pos="-0.05 0 0.15" quat="0.707106781 0 0 0.707106781">'),
    'MJCF 四元数按 wxyz 输出，非恒等姿态保持正确');

  const staticRoot = drawerFixture();
  delete staticRoot.urdf.links.get('cabinet')!.inertial;
  const staticPhysics = calibrateFromURDF(
    createKinematicPhysicsIR(staticRoot.robot.joints, [...staticRoot.urdf.links.keys()]),
    staticRoot.urdf,
  ).physics;
  let staticRootAccepted = true;
  try { buildMJCF({ ...staticRoot, physics: staticPhysics, sceneObjects: [] }); }
  catch { staticRootAccepted = false; }
  assert(staticRootAccepted, '无惯量的固定根连杆可跳过惯性，不影响运动体编译');

  const expectRejected = (candidate: ReturnType<typeof drawerFixture>, pattern: RegExp) => {
    let rejected = false;
    try { buildMJCF({ ...candidate, physics: fixturePhysics(candidate.urdf), sceneObjects: [] }); }
    catch (err) { rejected = pattern.test(String(err)); }
    assert(rejected, `结构/参数故障 fail-closed: ${pattern}`);
  };
  const missingDynamics = drawerFixture();
  delete missingDynamics.urdf.links.get('drawer')!.inertial;
  const missingResult = calibrateFromURDF(createDefaultPhysicsIR(), missingDynamics.urdf);
  assert(missingResult.physics.level < 3
    && missingResult.physics.links.drawer.missingFields?.includes('mass') === true
    && missingResult.physics.links.drawer.missingFields?.includes('inertia') === true,
  'URDF 缺 inertial 时显式标记缺失并降级，不能仍报 L5');
  expectRejected(missingDynamics, /缺少可用质量/);
  const multipleParents = drawerFixture();
  multipleParents.urdf.joints.set('extra_parent', { name: 'extra_parent', type: 'fixed', parent: 'cabinet', child: 'drawer' });
  expectRejected(multipleParents, /多个父关节/);
  const unsupported = drawerFixture();
  unsupported.urdf.joints.get('approach_slide')!.type = 'planar';
  expectRejected(unsupported, /类型暂不支持/);
  const zeroAxis = drawerFixture();
  zeroAxis.urdf.joints.get('approach_slide')!.axis = [0, 0, 0];
  expectRejected(zeroAxis, /轴向为零/);

  const missing = fixturePhysics(urdf);
  missing.links.drawer.missingFields = ['inertia'];
  let rejected = false;
  try { buildMJCF({ robot, physics: missing, sceneObjects: [], urdf }); }
  catch (err) { rejected = String(err).includes('缺少可用惯量'); }
  assert(rejected, '运动连杆缺失惯量时 fail-closed');

  const badEffort = fixturePhysics(urdf);
  badEffort.joints.approach_slide.torqueLimit!.value = -1;
  rejected = false;
  try { buildMJCF({ robot, physics: badEffort, sceneObjects: [], urdf }); }
  catch (err) { rejected = String(err).includes('力矩/力上限非法'); }
  assert(rejected, '负力矩/力上限 fail-closed');

  const uncalibrated = drawerFixture();
  uncalibrated.urdf.joints.get('approach_slide')!.limit!.effort = 5;
  const uncalibratedPhysics = fixturePhysics(uncalibrated.urdf);
  delete uncalibratedPhysics.joints.approach_slide.torqueLimit;
  rejected = false;
  try { buildMJCF({ ...uncalibrated, physics: uncalibratedPhysics, sceneObjects: [] }); }
  catch (err) { rejected = String(err).includes('缺少校准后的力矩/力上限'); }
  assert(rejected, 'URDF 声明执行力但 PhysicsIR 未校准时 fail-closed');

  const qc = runQualityControl({
    robot, timeline: createDefaultTimeline(['approach_slide', 'drawer_slide'], urdf.name),
    physics, sceneObjects: [], options: { levels: ['physics'] },
  });
  assert(qc.issues.some(issue => issue.id === 'phy-dynamics-consistency-skip'
    && issue.message.includes('通用 URDF')), '通用 URDF 不再被五关节程序化动力学假验证');
}

console.log('[2] MuJoCo 接近、接触、顶开、释放与重置');
{
  const { urdf, robot } = drawerFixture();
  const physics = fixturePhysics(urdf);
  const xml = buildMJCF({ robot, physics, sceneObjects: [], urdf });
  const sim = new MuJoCoSimulator();
  await sim.loadModelFromXML(xml);
  sim.startTrace({ engine: '@mujoco/mujoco 3.12.0', model: 'known_drawer: cabinet + powered pusher + passive drawer' });
  assert(sim.isRealPhysics(), '真实 MuJoCo WASM 编译并加载抽屉机构');
  assert(sim.getJointCount() === 2, '求解器索引包含两个滑动关节');
  for (let i = 0; i < 30; i++) sim.step(1 / 60);
  assert(Math.abs(sim.getJointPosition('approach_slide')) < 1e-4
    && Math.abs(sim.getJointPosition('drawer_slide')) < 1e-4,
  '零驱动时两个滑动关节保持原位（四元数顺序与轴向回归）');

  let contactSeen = false;
  sim.setJointTarget('approach_slide', display(0.12));
  for (let i = 0; i < 120; i++) {
    sim.step(1 / 60);
    contactSeen ||= sim.getCollisionEvents().some(event =>
      (event.bodyA === 'pusher' && event.bodyB === 'drawer')
      || (event.bodyA === 'drawer' && event.bodyB === 'pusher'));
  }
  const approachBeforeContact = native(sim.getJointPosition('approach_slide'));
  const drawerBeforeContact = native(sim.getJointPosition('drawer_slide'));
  assert(!contactSeen, '接近阶段保留 30mm 间隙，不产生误接触');
  assert(Math.abs(approachBeforeContact - 0.12) < 0.01 && Math.abs(drawerBeforeContact) < 0.01,
    `接近阶段抽屉未被误推（approach=${approachBeforeContact.toFixed(4)}m, drawer=${drawerBeforeContact.toFixed(4)}m）`);
  const approachContactSeen = contactSeen;

  contactSeen = false;
  sim.setJointTarget('approach_slide', display(0.33));
  let maxPenetration = 0;
  let maxContactForce = 0;
  for (let i = 0; i < 300; i++) {
    sim.step(1 / 60);
    for (const event of sim.getCollisionEvents()) {
      if (!((event.bodyA === 'pusher' && event.bodyB === 'drawer')
        || (event.bodyA === 'drawer' && event.bodyB === 'pusher'))) continue;
      contactSeen = true;
      maxContactForce = Math.max(maxContactForce, event.force ?? 0);
    }
    const a = native(sim.getJointPosition('approach_slide'));
    const d = native(sim.getJointPosition('drawer_slide'));
    maxPenetration = Math.max(maxPenetration, a - (0.15 + d));
  }
  assert(contactSeen, '推进器与抽屉产生真实接触事件');
  assert(maxContactForce > 0.05, `接触法向力非零（max=${maxContactForce.toFixed(4)}N）`);
  const drawerOpen = native(sim.getJointPosition('drawer_slide'));
  const approachOpen = native(sim.getJointPosition('approach_slide'));
  assert(drawerOpen > 0.15 && drawerOpen <= 0.18001, `接触后抽屉被顶开至限位（${drawerOpen.toFixed(5)}m）`);
  assert(maxPenetration < 0.002, `接触穿透受控（max=${(maxPenetration * 1000).toFixed(3)}mm）`);

  sim.setJointTarget('approach_slide', 0);
  for (let i = 0; i < 180; i++) sim.step(1 / 60);
  const drawerReleased = native(sim.getJointPosition('drawer_slide'));
  const approachReleased = native(sim.getJointPosition('approach_slide'));
  assert(approachReleased < 0.02, `推进器释放并退回（${approachReleased.toFixed(4)}m）`);
  assert(Math.abs(drawerReleased - drawerOpen) < 0.01,
    `释放后抽屉由关节摩擦保持（drift=${((drawerReleased - drawerOpen) * 1000).toFixed(3)}mm）`);

  sim.reset();
  assert(sim.simTime === 0, 'reset 清零仿真时间');
  assert(Math.abs(sim.getJointPosition('approach_slide')) < 1e-9
    && Math.abs(sim.getJointPosition('drawer_slide')) < 1e-9, 'reset 恢复两个关节初值');
  assert(sim.getCollisionEvents().length === 0, 'reset 清除接触缓存');

  sim.setJointTarget('approach_slide', display(0.33));
  for (let i = 0; i < 300; i++) sim.step(1 / 60);
  const drawerReopened = native(sim.getJointPosition('drawer_slide'));
  assert(Math.abs(drawerReopened - drawerOpen) < 0.01,
    `reset 后同一操作可复现（首次=${drawerOpen.toFixed(5)}m, 再次=${drawerReopened.toFixed(5)}m）`);
  const trace = sim.stopTrace()!;
  assert(trace.status === 'completed' && trace.steps.length === 3720,
    '完整抽屉操作按 1/240s 记录 3720 个物理子步');
  assert(trace.steps.every((step, index) => step.index === index
    && Math.abs(step.timeSeconds - index * trace.timestepSeconds) < 1e-12), '抽屉轨迹索引与单调时间连续');
  assert(trace.steps[2520].simulationTimeSeconds < trace.steps[2519].simulationTimeSeconds,
    'reset 在轨迹中保留为实际仿真时间回退，轨迹时间不倒流');
  assert(trace.steps.some(step => step.contacts.some(contact =>
    (contact.bodyA === 'pusher' && contact.bodyB === 'drawer')
    || (contact.bodyA === 'drawer' && contact.bodyB === 'pusher'))),
  '完整接触日志保留推进器与抽屉接触对');
  const drawerTracePositions = trace.steps
    .map(step => step.joints.find(joint => joint.name === 'drawer_slide')?.qpos[0])
    .filter((position): position is number => typeof position === 'number');
  const maxDrawerTracePosition = Math.max(...drawerTracePositions);
  assert(maxDrawerTracePosition < 0.182,
    `逐步原生 slide 最大软超调受控（${(maxDrawerTracePosition * 1000).toFixed(3)}mm）`);
  Object.assign(evidence, {
    passed: failed === 0,
    assertions: { passed, failed },
    traceSummary: {
      steps: trace.steps.length,
      timestepSeconds: trace.timestepSeconds,
      maxDrawerPositionMeters: maxDrawerTracePosition,
      maxLimitOvershootMillimeters: (maxDrawerTracePosition - 0.18) * 1000,
    },
    trace,
    approach: { beforeContactMeters: approachBeforeContact, contactSeen: approachContactSeen },
    contact: { maxNormalForceNewtons: maxContactForce, maxPenetrationMillimeters: maxPenetration * 1000 },
    drawer: { openMeters: drawerOpen, upperLimitMeters: 0.18 },
    release: { approachMeters: approachReleased, driftMillimeters: (drawerReleased - drawerOpen) * 1000 },
    reset: { simulationTimeSeconds: 0, jointPositionsMeters: [0, 0], collisionCacheCleared: true },
    repeat: { reopenedMeters: drawerReopened, deltaMeters: drawerReopened - drawerOpen },
  });
  sim.dispose();
}

console.log('[3] 非零 fixed origin 的 MJCF 与 MuJoCo/Three FK 对拍');
{
  const { urdf, robot } = fixedOriginFixture();
  const physics = fixturePhysics(urdf);
  const xml = buildMJCF({ robot, physics, sceneObjects: [], urdf });
  assert(xml.includes('<body name="mount" pos="0.2 -0.1 0.3" quat="'),
    '固定 mount 保留 URDF xyz 与 rpy 四元数');
  assert(xml.includes('<body name="tool" pos="-0.04 0.06 0.08" quat="'),
    '运动链下游固定 tool 同样保留局部原点');
  assert(!xml.includes('name="mount_fixed"') && !xml.includes('name="tool_fixed"'),
    '固定关节不错误生成 MuJoCo joint');

  for (const [field, value] of [['xyz', Number.NaN], ['rpy', Number.POSITIVE_INFINITY]] as const) {
    const invalid = fixedOriginFixture();
    (invalid.urdf.joints.get('mount_fixed')!.origin![field] as number[])[0] = value;
    let message = '';
    try { buildMJCF({ ...invalid, physics: fixturePhysics(invalid.urdf), sceneObjects: [] }); }
    catch (err) { message = String(err); }
    assert(message.includes('关节 mount_fixed 原点') || message.includes('URDF rpy'),
      `固定关节非法 ${field} fail-closed`);
  }

  const sim = new MuJoCoSimulator();
  await sim.loadModelFromXML(xml);
  assert(sim.isRealPhysics() && sim.getJointCount() === 1,
    '含嵌套固定帧的真实机构可编译且只有一个活动关节');
  const rig = buildURDFRobot(urdf);
  const samples: Array<{ label: string; jointRadians: number }> = [
    { label: 'qpos0', jointRadians: 0 },
  ];
  const comparePose = (label: string) => {
    setURDFJointAngle(rig, 'shoulder', samples.find(sample => sample.label === label)!.jointRadians);
    rig.root.updateMatrixWorld(true);
    let maxPositionError = 0;
    let maxRotationError = 0;
    for (const name of ['root', 'mount', 'arm', 'tool']) {
      const pose = sim.getBodyPose(name);
      assert(pose !== null, `${label}: MuJoCo 可读取 ${name} 世界位姿`);
      if (!pose) continue;
      const object = rig.linkMeshes.get(name)!;
      const position = new THREE.Vector3();
      const rotation = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      object.matrixWorld.decompose(position, rotation, scale);
      maxPositionError = Math.max(maxPositionError, position.distanceTo(pose.position));
      maxRotationError = Math.max(maxRotationError, rotation.angleTo(pose.rotation));
    }
    assert(maxPositionError < 1e-6 && maxRotationError < 1e-6,
      `${label}: 四个连杆位置/姿态与 Three FK 一致（${maxPositionError.toExponential(2)}m, ${maxRotationError.toExponential(2)}rad）`);
    return { label, jointRadians: samples.find(sample => sample.label === label)!.jointRadians, maxPositionError, maxRotationError };
  };
  const fixedOriginResults = [comparePose('qpos0')];
  sim.setJointTarget('shoulder', display(0.37));
  for (let i = 0; i < 180; i++) sim.step(1 / 240);
  const movedJoint = native(sim.getJointPosition('shoulder'));
  samples.push({ label: 'moved', jointRadians: movedJoint });
  fixedOriginResults.push(comparePose('moved'));
  assert(movedJoint > 0.1 && movedJoint <= 1.0001,
    `固定帧偏移不改变活动关节控制响应（actual=${movedJoint.toFixed(5)}rad）`);
  assert(sim.getBodyPose('missing_body') === null, '未知 body 不伪造求解器位姿');
  evidence.fixedOrigin = {
    model: urdf.name,
    mountOrigin: urdf.joints.get('mount_fixed')!.origin,
    toolOrigin: urdf.joints.get('tool_fixed')!.origin,
    results: fixedOriginResults,
  };
  sim.dispose();
}

const reportPath = process.env.ROBOMO_P0_3_REPORT;
if (reportPath) writeFileSync(reportPath, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`\n结果: ${passed} 过 / ${failed} 败`);
if (failed > 0) process.exit(1);

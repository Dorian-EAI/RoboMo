import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { useAppStore } from '../../store';
import { MuJoCoSimulator } from '../../simulator/mujoco-simulator';
import { calibrateFromURDF } from '../physics-calibration';
import { createDefaultPhysicsIR } from '../physics-ir';
import { buildMJCF } from '../mjcf-export';
import { solveURDFIK } from '../urdf-ik';
import { createDefaultTimeline } from '../robot-timeline';
import { deserializeProject, serializeProject } from '../project-file';
import { exportAgentSceneSpec } from '../agent-scenespec';
import {
  buildURDFRobot,
  setURDFJointAngle,
  validateURDFMimics,
  type URDFJoint,
  type URDFLink,
  type URDFRobot,
} from '../urdf-loader';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}
const close = (a: number, b: number, epsilon = 1e-8) => Math.abs(a - b) < epsilon;
const origin = { xyz: [0, 0, 0] as [number, number, number], rpy: [0, 0, 0] as [number, number, number] };
const link = (name: string): URDFLink => ({
  name,
  visuals: [],
  collisions: [{ origin, geometry: { type: 'box', size: [0.04, 0.04, 0.08] } }],
  inertial: {
    origin,
    mass: 1,
    inertia: { ixx: 0.001, iyy: 0.001, izz: 0.001, ixy: 0, ixz: 0, iyz: 0 },
  },
});
const joint = (name: string, type: URDFJoint['type'], parent: string, child: string, extra: Partial<URDFJoint> = {}): URDFJoint => ({
  name, type, parent, child, origin, axis: [0, 0, 1], ...extra,
});
const robot = (joints: URDFJoint[]): URDFRobot => ({
  name: 'mimic_chain', rootLink: 'base', materials: new Map(),
  links: new Map(['base', 'driver_link', 'follower_link', 'chain_link'].map(name => [name, link(name)])),
  joints: new Map(joints.map(item => [item.name, item])),
});
function mimicFixture(): URDFRobot {
  return robot([
    joint('driver', 'revolute', 'base', 'driver_link', {
      origin: { xyz: [0, 0, 0.1], rpy: [0, 0, 0] },
      limit: { lower: -1, upper: 1, effort: 5, velocity: 2 },
    }),
    joint('follower', 'revolute', 'driver_link', 'follower_link', {
      origin: { xyz: [0, 0, 0.1], rpy: [0, 0, 0] },
      mimic: { joint: 'driver', multiplier: 2, offset: 0.1 },
      limit: { lower: -2, upper: 3, effort: 5, velocity: 2 },
    }),
    joint('chain', 'revolute', 'follower_link', 'chain_link', {
      origin: { xyz: [0, 0, 0.1], rpy: [0, 0, 0] },
      mimic: { joint: 'follower', multiplier: -0.5, offset: 0.05 },
      limit: { lower: -1, upper: 1, effort: 5, velocity: 2 },
    }),
  ]);
}
function physicsOf(urdf: URDFRobot) {
  const physics = calibrateFromURDF(createDefaultPhysicsIR(), urdf).physics;
  physics.simulator!.timestep = 1 / 240;
  return physics;
}
function robotConfig(urdf: URDFRobot) {
  return {
    id: urdf.name, name: urdf.name, type: 'urdf' as const, baseHeight: 0, linkLengths: {},
    joints: [...urdf.joints.values()]
      .filter(item => !item.mimic && (item.type === 'revolute' || item.type === 'continuous' || item.type === 'prismatic'))
      .map(item => ({
        key: item.name, name: item.name, type: item.type as 'revolute' | 'continuous' | 'prismatic',
        lower: item.limit?.lower ?? -180, upper: item.limit?.upper ?? 180,
      })),
  };
}
const native = (shown: number) => shown * Math.PI / 180;
const display = (radians: number) => radians * 180 / Math.PI;
const evidence: Record<string, unknown> = {
  schema: 'robomo.rea.p0-3-3.urdf-mimic/1.0',
  engine: '@mujoco/mujoco 3.12.0',
  visualOnly: false,
  scope: 'URDF mimic parsing, independent-DOF reduction, Three FK, IK and MuJoCo joint equality',
};

console.log('[1] URDF mimic 链式校验与独立自由度');
{
  const urdf = mimicFixture();
  validateURDFMimics(urdf);
  const rig = buildURDFRobot(urdf);
  setURDFJointAngle(rig, 'driver', 0.4);
  assert(close(rig.joints.get('follower')!.value, 0.9)
    && close(rig.joints.get('chain')!.value, -0.4),
  'Three FK 递归派生直接与链式 mimic（2×0.4+0.1，-0.5×0.9+0.05）');
  setURDFJointAngle(rig, 'follower', 9);
  assert(close(rig.joints.get('follower')!.value, 0.9) && close(rig.joints.get('chain')!.value, -0.4),
    '直接设置从动关节不会覆盖驱动器派生值');

  useAppStore.getState().loadURDF(urdf);
  const state = useAppStore.getState();
  assert(JSON.stringify(state.robot.joints.map(item => item.key)) === JSON.stringify(['driver']),
    '工作台只登记独立驱动器关节');
  assert(!('follower' in state.jointState) && !('chain' in state.jointState),
    'jointState 不含从动自由度');
  assert(state.timeline.tracks.filter(track => track.type === 'joint').length === 1
    && state.timeline.tracks.find(track => track.type === 'joint')?.name === 'driver',
  '时间轴只为驱动器创建关节轨');

  const targetRig = buildURDFRobot(urdf);
  setURDFJointAngle(targetRig, 'driver', 0.4);
  targetRig.root.updateMatrixWorld(true);
  const target = targetRig.linkMeshes.get('chain_link')!.localToWorld(new THREE.Vector3(0.1, 0, 0));
  const solved = solveURDFIK(urdf, target, { driver: 0, follower: 99, chain: 99 }, {
    endLink: 'chain_link', tcp: [0.1, 0, 0],
  });
  assert(solved.success && solved.error < 0.002 && close(solved.jointPositions.driver, 0.4, 0.02)
    && !('follower' in solved.jointPositions) && !('chain' in solved.jointPositions),
  `IK 只求解驱动器，结果不返回从动自由度（success=${solved.success}, driver=${solved.jointPositions.driver}, error=${solved.error}, failure=${solved.failure}）`);

  const reject = (mutate: (candidate: URDFRobot) => void, pattern: RegExp) => {
    const candidate = mimicFixture();
    mutate(candidate);
    let message = '';
    try { validateURDFMimics(candidate); } catch (error) { message = String(error); }
    assert(pattern.test(message), `非法 mimic fail-closed: ${pattern}`);
  };
  reject(candidate => candidate.joints.get('follower')!.mimic!.joint = 'missing', /不存在的关节/);
  reject(candidate => candidate.joints.get('follower')!.mimic!.joint = 'follower', /不能 mimic 自身/);
  reject(candidate => candidate.joints.get('driver')!.mimic = { joint: 'follower', multiplier: 1, offset: 0 }, /循环/);
  reject(candidate => candidate.joints.get('follower')!.type = 'prismatic', /同为/);
  reject(candidate => candidate.joints.get('follower')!.mimic!.multiplier = Number.NaN, /有限数/);
  reject(candidate => candidate.joints.get('follower')!.limit!.upper = 0.2, /不兼容/);

  const project = serializeProject(
    'mimic-project', robotConfig(urdf), { driver: 20, follower: 99, chain: 99 },
    createDefaultTimeline(['driver', 'follower', 'chain'], urdf.name), [], 'minimal-white', [], {}, 'pro', 0,
    { urdf, agentSceneSpec: null, physicsIR: createDefaultPhysicsIR(), cameraState: {} as never },
  );
  const restored = deserializeProject(project);
  assert(JSON.stringify(restored.robot.joints.map(item => item.key)) === JSON.stringify(['driver'])
    && JSON.stringify(restored.jointState) === JSON.stringify({ driver: 20 })
    && restored.timeline.tracks.filter(track => track.type === 'joint').length === 1,
    '项目文件恢复再次剥离从动关节配置、状态与轨道');

  const overflow = robot([
    joint('driver', 'continuous', 'base', 'driver_link', { limit: { lower: -1, upper: 1 } }),
    joint('follower', 'continuous', 'driver_link', 'follower_link', {
      mimic: { joint: 'driver', multiplier: Number.MAX_VALUE, offset: 0 },
    }),
  ]);
  const overflowRig = buildURDFRobot(overflow);
  let overflowRejected = false;
  try { setURDFJointAngle(overflowRig, 'driver', 2); } catch { overflowRejected = true; }
  assert(overflowRejected && overflowRig.joints.get('driver')!.value === 0
    && overflowRig.joints.get('follower')!.value === 0,
    'mimic 派生溢出时 fail-closed，且不留下半更新姿态');

  const sceneSpec = {
    schema_version: '1.0.0' as const,
    asset: { asset_id: 'mimic', name: 'mimic', source_uri: 'internal://mimic', mesh_uris: [] },
    rig: {
      coordinate_system: 'ros', root_link_names: ['base'], links: [],
      joints: [{ name: 'driver', parent: 'base', child: 'driver_link', axis: origin.rpy, joint_type: 'revolute' as const, origin: { xyz_m: origin.xyz, rpy_rad: origin.rpy } }],
    },
    intent: {}, motion: { duration_seconds: 1, kind: 'static' as const }, shot: { duration_seconds: 1 },
    fps: 24, duration_seconds: 1, metadata: {},
  };
  let sceneSpecRejected = false;
  try {
    exportAgentSceneSpec(sceneSpec, createDefaultTimeline(['driver'], 'mimic'), {}, {} as never, {
      physics_ir: createDefaultPhysicsIR(), environment_preset: 'minimal-white', scene_objects: [], effects: [],
    }, [0, 0, 0], urdf);
  } catch (error) {
    sceneSpecRejected = error instanceof Error && error.message.includes('尚不支持 URDF mimic');
  }
  assert(sceneSpecRejected, 'SceneSpec 导出拒绝丢失 mimic 语义');
}

console.log('[2] MJCF equality 方向、执行器与真实 MuJoCo 约束');
{
  const urdf = mimicFixture();
  const robot = robotConfig(urdf);
  const physics = physicsOf(urdf);
  const xml = buildMJCF({ robot, physics, sceneObjects: [], urdf });
  assert(xml.includes('<joint joint1="follower" joint2="driver" polycoef="0.1 2 0 0"/>'),
    'MJCF 按 joint1=从动、joint2=驱动输出 follower=2×driver+0.1');
  assert(xml.includes('<joint joint1="chain" joint2="follower" polycoef="0.05 -0.5 0 0"/>'),
    '链式 mimic 输出独立 equality 约束');
  assert((xml.match(/<motor /g) ?? []).length === 1
    && xml.includes('<motor name="driver" joint="driver"'),
    '只有独立驱动器创建执行器，两个从动关节均无 motor');

  const sim = new MuJoCoSimulator();
  await sim.loadModelFromXML(xml);
  assert(sim.isRealPhysics() && sim.getJointCount() === 3,
    '真实 MuJoCo 编译含三个关节与两条 equality 的模型');
  sim.setJointTarget('driver', display(0.4));
  sim.setJointTarget('follower', display(5));
  for (let i = 0; i < 360; i++) sim.step(1 / 240);
  const driver = native(sim.getJointPosition('driver'));
  const follower = native(sim.getJointPosition('follower'));
  const chain = native(sim.getJointPosition('chain'));
  assert(Math.abs(driver - 0.4) < 0.08, `独立驱动器响应目标（${driver.toFixed(6)}rad）`);
  const followerResidual = Math.abs(follower - (2 * driver + 0.1));
  const chainResidual = Math.abs(chain - (-0.5 * follower + 0.05));
  assert(followerResidual < 1e-6 && chainResidual < 1e-6,
    `真实求解器保持两级约束（driver=${driver.toFixed(6)}, follower=${follower.toFixed(6)}, chain=${chain.toFixed(6)}）`);
  assert(Math.abs(follower - 5) > 0.1, '从动关节目标被忽略，不与 equality 对抗');
  evidence.mujoco = { driverRadians: driver, followerRadians: follower, chainRadians: chain, followerResidual, chainResidual };
  sim.dispose();
}

Object.assign(evidence, { passed: failed === 0, assertions: { passed, failed } });
const reportPath = process.env.ROBOMO_P0_3_MIMIC_REPORT;
if (reportPath) writeFileSync(reportPath, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`\n结果: ${passed} 过 / ${failed} 败`);
if (failed > 0) process.exit(1);

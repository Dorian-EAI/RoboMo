/**
 * 核心回归套件：守住历史上最贵的 Bug 与物理常识
 * - Bug#8  SDF 限位单位（度→弧度）
 * - Bug#9  rosbag index_pos 回填
 * - Bug#10 时间线 joint 轨道 number 采样（NaN 传染）
 * - JointState md5 权威值
 * - 动力学确定性 / 质量矩阵正定
 */
import { writeRosbag, parseRosbag, serializeJointState, deserializeJointState, JOINT_STATE_MD5 } from '../rosbag-io';
import { buildSDF } from '../sdf-export';
import { createDefaultTimeline } from '../robot-timeline';
import { computeForwardDynamics, computeInverseDynamics } from '../dynamics';
import { createDefaultPhysicsIR } from '../physics-ir';
import { buildURDFRobot, setURDFJointAngle } from '../urdf-loader';
import type { URDFJoint, URDFLink } from '../urdf-loader';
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

console.log('[1] Bug#8 — SDF 限位必须是弧度');
{
  const physics = createDefaultPhysicsIR();
  for (let i = 1; i <= robot.joints.length; i++) {
    physics.links[`link_${i}`] = {
      id: `link_${i}`, name: `link_${i}`,
      mass: { value: 1, source: 'measured' },
      centerOfMass: { value: [0, 0, 0], source: 'measured' },
      inertia: { value: { ixx: 0.01, ixy: 0, ixz: 0, iyy: 0.01, iyz: 0, izz: 0.01 }, source: 'measured' },
      colliders: [], material: { value: 'steel', source: 'manual' },
    };
  }
  const sdf = buildSDF({ robot, physics, sceneObjects: [], modelName: 'T' });
  const m = sdf.match(/<lower>([-\d.]+)<\/lower>/g) ?? [];
  const allRad = m.every(s => Math.abs(parseFloat(s.match(/([-\d.]+)/)![1])) < Math.PI + 0.01);
  assert(m.length > 0 && allRad, `SDF 全部 ${m.length} 个 lower 值在 ±π 内（弧度，非度直写）`);
}

console.log('[2] Bug#9/10 — rosbag 回环 + 时间线采样');
{
  // Bug#10：joint 轨道跨关键帧采样必须是 number，绝不允许 NaN/对象
  const tl = createDefaultTimeline(robot.joints.map(j => j.key), 'r1');
  tl.duration = 4;
  const t2 = tl.getTracksByType('joint').find(t => t.targetId === 'joint_2')!;
  tl.addKeyframe(t2.id, 0, 0);
  tl.addKeyframe(t2.id, 4, 60);
  const mid = tl.getJointStateAtTime(2) as Record<string, number>;
  const allFinite = Object.values(mid).every(v => typeof v === 'number' && Number.isFinite(v));
  assert(allFinite && Math.abs(mid.joint_2 - 30) < 1e-6,
    `跨帧采样 joint_2@2s = ${mid.joint_2}°（finite，无 NaN 传染）`);

  // Bug#9：bag 写读回环（index_pos/chunk_pos 回填正确性）
  const msg = { t: 1, names: ['j1'], position: [Math.PI / 6], velocity: [] };
  const data = writeRosbag([{
    topic: '/js', type: 'sensor_msgs/JointState', md5: JOINT_STATE_MD5,
    messageDefinition: 'x', messages: [{ t: 0, data: serializeJointState(msg) }],
  }]);
  const bag = parseRosbag(data);
  const back = deserializeJointState(bag.messages[0].data);
  assert(bag.messages.length === 1 && Math.abs(back.position[0] - Math.PI / 6) < 1e-12,
    'rosbag 写→读回环 position 往返一致（header/index 未砸坏）');
  assert(bag.connections[0]?.md5 === JOINT_STATE_MD5, `md5 权威值 ${JOINT_STATE_MD5.slice(0, 8)}…`);
}

console.log('[3] 动力学确定性 / 质量矩阵正定');
{
  // createDefaultPhysicsIR 的 links 为空（质量全 0 → M 全零），按 dynamics 的
  // SEG_LINK_NAMES 约定注入 3 个有质量连杆
  const physics = createDefaultPhysicsIR();
  for (const name of ['link_1', 'link_2', 'link_3']) {
    physics.links[name] = {
      id: name, name,
      mass: { value: 1.0, source: 'manual' },
      centerOfMass: { value: [0, 0, -0.1], source: 'manual' },
      inertia: { value: { ixx: 0.01, ixy: 0, ixz: 0, iyy: 0.01, iyz: 0, izz: 0.01 }, source: 'manual' },
      colliders: [],
      material: { value: 'aluminum', source: 'default' },
    } as never;
  }
  const jointState = { joint_1: 17.2, joint_2: -28.6, joint_3: 11.5 };
  const jointVelocity = { joint_1: 10, joint_2: 0, joint_3: -8 };
  const inv = computeInverseDynamics({ robotConfig: robot, physics, jointState, jointVelocity });
  const keys = robot.joints.map(j => j.key);
  assert(keys.every(k => Number.isFinite(inv.torques[k])), '逆动力学力矩 finite');
  const inv2 = computeInverseDynamics({ robotConfig: robot, physics, jointState, jointVelocity });
  assert(keys.every(k => inv.torques[k] === inv2.torques[k]), '逆动力学确定性一致');

  // 零力矩正动力学：a = M⁻¹·bias，重算 τ = M·a 应回到 bias（往返一致性）
  const fd = computeForwardDynamics({ robotConfig: robot, physics, jointState, jointVelocity, appliedTorques: { joint_1: 0, joint_2: 0, joint_3: 0 } });
  const M = fd.massMatrix;
  const n = M.length;
  const sym = M.every((row, i) => row.length === n && row.every((v, j) => Math.abs(v - M[j][i]) < 1e-9));
  assert(n === 3 && sym, `质量矩阵 ${n}×${n} 对称`);
  // 正定：顺序主子式 > 0
  const det2 = M[0][0] * M[1][1] - M[0][1] * M[1][0];
  const det3 = M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1])
    - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0])
    + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  assert(M[0][0] > 0 && det2 > 0 && det3 > 0, '质量矩阵正定（顺序主子式全 > 0）');
  // 往返：M·a = τ − bias（零力矩 → M·a = −bias）
  let maxRel = 0;
  for (let i = 0; i < n; i++) {
    const tauI = M[i].reduce((s, v, j) => s + v * fd.accelerations[keys[j]], 0);
    const biasI = fd.biasTorques[keys[i]];
    const denom = Math.max(Math.abs(biasI), 1e-6);
    maxRel = Math.max(maxRel, Math.abs(tauI + biasI) / denom);
  }
  assert(maxRel < 1e-6, `M·a = −bias 往返一致（maxRel=${maxRel.toExponential(2)}）`);
}

console.log('[4] URDF 滑动关节沿关节坐标系移动');
{
  const links = new Map<string, URDFLink>(['cabinet', 'drawer'].map(name => [
    name, { name, visuals: [], collisions: [] },
  ]));
  for (const roll of [0, Math.PI / 2]) {
    const joint: URDFJoint = {
      name: 'slide', type: 'prismatic', parent: 'cabinet', child: 'drawer',
      origin: { xyz: [0.4, 0.3, 0.2], rpy: [roll, 0, 0] },
      axis: [0, 1, 0],
    };
    const rig = buildURDFRobot({
      name: 'cabinet', rootLink: 'cabinet', links, materials: new Map(),
      joints: new Map([[joint.name, joint]]),
    });
    const object = rig.joints.get(joint.name)!.object;
    const originOrientation = object.quaternion.clone();
    for (const q of [0, 0.09, 0.18, 0]) {
      setURDFJointAngle(rig, joint.name, q);
      const expected = roll === 0 ? [0.4, 0.2, -0.3 - q] : [0.4, 0.2 + q, -0.3];
      const actual = object.position.toArray();
      assert(actual.every((value, i) => Math.abs(value - expected[i]) < 1e-10) &&
        object.quaternion.equals(originOrientation), `roll=${roll}, q=${q}m → [${actual.join(', ')}]`);
    }
  }
}

console.log(`\n${passed}/${passed + failed} 通过`);
if (failed > 0) process.exit(1);

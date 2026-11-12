/**
 * 模型族知识库测试：名称识别 / 官方参数先验 / 覆盖策略 / store 集成字段
 */
import {
  ROBOT_FAMILY_LIBRARY,
  detectModelFamily,
  applyFamilyPrior,
  applyKnowledgeBase,
} from '../robot-knowledge-base';
import {
  createDefaultPhysicsIR,
  evaluatePhysicsLevel,
  type PhysicsIR,
  type LinkPhysics,
  type JointPhysics,
} from '../physics-ir';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

function makeUR5LikePhysics(): PhysicsIR {
  const physics = createDefaultPhysicsIR();
  // 6 关节（模拟补全前的运动学级：有限位、无力矩）
  const jointNames = ['shoulder_pan_joint', 'shoulder_lift_joint', 'elbow_joint', 'wrist_1_joint', 'wrist_2_joint', 'wrist_3_joint'];
  for (const n of jointNames) {
    const j: JointPhysics = {
      id: n, name: n,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
      lowerLimit: { value: -360, source: 'default' },
      upperLimit: { value: 360, source: 'default' },
    };
    physics.joints[n] = j;
  }
  // 7 个连杆（质量均为 default 估计值）
  const linkNames = ['base_link', 'shoulder_link', 'upper_arm_link', 'forearm_link', 'wrist_1_link', 'wrist_2_link', 'flange'];
  for (const n of linkNames) {
    const l: LinkPhysics = {
      id: n, name: n,
      mass: { value: 1, source: 'default' },
      centerOfMass: { value: [0, 0, 0], source: 'default' },
      inertia: { value: { ixx: 0.001, ixy: 0, ixz: 0, iyy: 0.001, iyz: 0, izz: 0.001 }, source: 'default' },
      colliders: [],
      material: { value: 'aluminum', source: 'default' },
    };
    physics.links[n] = l;
  }
  physics.level = evaluatePhysicsLevel(physics);
  return physics;
}

// ===== 1. 识别 =====
console.log('[1] 名称模式识别');
{
  const m1 = detectModelFamily('ur5e_robot');
  assert(m1?.family.id === 'ur5e' && m1.dofConsistent, 'ur5e_robot → UR5e');
  const m2 = detectModelFamily('UR-10e');
  assert(m2?.family.id === 'ur10e', 'UR-10e → UR10e（连字符变体）');
  const m3 = detectModelFamily('my UR5 arm');
  assert(m3 === null, '无 e 后缀的 UR5 不误识别（e-Series 精确匹配）');
  const m4 = detectModelFamily('Franka Panda research arm');
  assert(m4?.family.id === 'franka_panda', 'Franka Panda 识别');
  const m5 = detectModelFamily('sample_arm', { dof: 6 });
  assert(m5 === null, '未知名称返回 null');
  const m6 = detectModelFamily('ur5e_clone', { dof: 7 });
  assert(m6 != null && !m6.dofConsistent && m6.confidence === 0.6, 'dof 不一致 → 置信度降为 0.6');
  const m7 = detectModelFamily('');
  assert(m7 === null, '空名称返回 null');
}

// ===== 2. 先验应用：整机 + 关节 =====
console.log('[2] 官方参数先验应用');
{
  const physics = makeUR5LikePhysics();
  const match = detectModelFamily('UR5e', { dof: 6 })!;
  const { physics: next, applied, skipped } = applyFamilyPrior(physics, match);
  void physics;

  assert(next.robot?.totalMass?.value === 20.6, '整机质量 → 20.6 kg（含缆线）');
  assert(next.robot?.payload?.value === 5, '负载 → 5 kg');
  assert(next.robot?.reach?.value === 0.85, '工作半径 → 0.85 m');
  assert(next.robot?.repeatability?.value === 0.03, '重复定位精度 → ±0.03 mm');
  assert(next.kbMatch?.model === 'UR5e' && next.kbMatch.confidence === 0.95, 'kbMatch 记录写入');

  const jk = Object.keys(next.joints);
  assert(next.joints[jk[0]].torqueLimit?.value === 150, '基座力矩 → 150 N·m');
  assert(next.joints[jk[2]].torqueLimit?.value === 150, '肘部力矩 → 150 N·m');
  assert(next.joints[jk[3]].torqueLimit?.value === 28, '腕1 力矩 → 28 N·m');
  assert(next.joints[jk[5]].velocityLimit?.value === 180, '腕3 速度 → 180 °/s');
  assert(next.joints[jk[0]].lowerLimit?.value === -360 && next.joints[jk[0]].upperLimit?.value === 360, '±360° 范围 → 限位 [-360, 360]');

  assert(applied.length > 30, `应用字段数 >30（实际 ${applied.length}）`);
  assert(skipped.length === 0, '全部为可覆盖来源 → 无跳过');

  // 来源标记
  assert(next.robot!.totalMass!.source === 'estimated' && next.robot!.totalMass!.estimatedBy === 'robot-kb:UR5e', '来源标记 robot-kb:UR5e');
  assert(evaluatePhysicsLevel(next) >= 3, '力矩/限位填充后等级 ≥ L3');
}

// ===== 3. 覆盖策略：不碰 urdf/measured/manual =====
console.log('[3] 高可信来源保护');
{
  const physics = makeUR5LikePhysics();
  // 预置官方数据：连杆质量来自 URDF、关节力矩来自实测、速度来自手动
  physics.links['forearm_link'].mass = { value: 2.4, source: 'urdf' };
  physics.joints['elbow_joint'].torqueLimit = { value: 120, source: 'measured', confirmedBy: '扭矩仪' };
  physics.joints['shoulder_pan_joint'].velocityLimit = { value: 100, source: 'manual' };

  const match = detectModelFamily('UR5e', { dof: 6 })!;
  const { physics: next2, skipped: skipped2 } = applyFamilyPrior(physics, match);

  assert(next2.links['forearm_link'].mass.value === 2.4 && next2.links['forearm_link'].mass.source === 'urdf', 'URDF 连杆质量未被覆盖');
  assert(next2.joints['elbow_joint'].torqueLimit!.value === 120 && next2.joints['elbow_joint'].torqueLimit!.source === 'measured', '实测力矩未被覆盖');
  assert(next2.joints['shoulder_pan_joint'].velocityLimit!.value === 100, '手动速度未被覆盖');
  assert(skipped2.includes('links.forearm_link.mass'), '跳过清单含 forearm_link.mass');
  assert(skipped2.includes('joints.elbow_joint.torqueLimit'), '跳过清单含 elbow_joint.torqueLimit');
}

// ===== 4. dof 不匹配 → 关节字段不应用 =====
console.log('[4] dof 不一致防护');
{
  const physics = makeUR5LikePhysics();
  // 删掉一个关节 → 5 关节 vs UR5e 6 关节
  delete physics.joints['wrist_3_joint'];
  const match = detectModelFamily('UR5e', { dof: 5 })!;
  assert(match.dofConsistent === false, 'dof 提示不一致被标记');
  const { applied } = applyFamilyPrior(physics, match);
  assert(!applied.some(p => p.startsWith('joints.')), '关节数不符时跳过全部关节字段');
  assert(applied.some(p => p.startsWith('robot.')), '整机字段仍应用');
}

// ===== 5. 一站式入口 =====
console.log('[5] applyKnowledgeBase 一站式');
{
  const r1 = applyKnowledgeBase(makeUR5LikePhysics(), 'UR10e', { dof: 6 });
  assert(r1?.physics.kbMatch?.familyId === 'ur10e', '一站式识别并应用 UR10e');
  assert(r1!.physics.joints[Object.keys(r1!.physics.joints)[0]].torqueLimit?.value === 330, 'UR10e 基座力矩 330 N·m');
  const r2 = applyKnowledgeBase(makeUR5LikePhysics(), 'nothing_matches');
  assert(r2 === null, '未识别返回 null');
  assert(ROBOT_FAMILY_LIBRARY.length >= 5, `机型库 ≥5（实际 ${ROBOT_FAMILY_LIBRARY.length}）`);
}

// ===== 6. 先验质量：限位一致性（Panda 7DOF） =====
console.log('[6] Panda 7 自由度');
{
  const physics = createDefaultPhysicsIR();
  const jn = ['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'];
  for (const n of jn) {
    physics.joints[n] = {
      id: n, name: n,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
    } as JointPhysics;
  }
  const r = applyKnowledgeBase(physics, 'panda', { dof: 7 })!;
  assert(r.physics.kbMatch?.familyId === 'franka_panda', 'panda → Franka Panda');
  assert(r.physics.joints['j1'].torqueLimit?.value === 87, 'J1 力矩 87 N·m');
  assert(r.physics.joints['j5'].torqueLimit?.value === 12, 'J5 力矩 12 N·m');
  assert(r.physics.joints['j1'].lowerLimit?.value === -166 && r.physics.joints['j1'].upperLimit?.value === 166, 'J1 限位 [-166, 166]');
  assert(r.physics.joints['j2'].lowerLimit?.value === -100, 'J2 限位 [-100, 100]');
}

// ===== 7. 新增机型：xArm6 非对称限位 + iiwa 识别 =====
console.log('[7] xArm6 / KUKA iiwa');
{
  const r1 = applyKnowledgeBase(makeUR5LikePhysics(), 'my_xArm6_arm', { dof: 6 })!;
  assert(r1.physics.kbMatch?.familyId === 'xarm6', 'xArm6 识别（下划线变体）');
  assert(r1.physics.robot?.totalMass?.value === 12.5, 'xArm6 整机 12.5 kg（仅机械臂）');
  assert(r1.physics.robot?.reach?.value === 0.7, 'xArm6 臂展 0.7 m');
  const jk1 = Object.keys(r1.physics.joints);
  // 官方未公布力矩 → 不填
  assert(r1.physics.joints[jk1[0]].torqueLimit == null, 'xArm6 力矩不填（官方未公布）');
  assert(r1.physics.joints[jk1[0]].velocityLimit?.value === 180, 'xArm6 速度 180 °/s');
  // 非对称限位：J2 [-117, 116]，J3 [-219, 10]
  assert(r1.physics.joints[jk1[1]].lowerLimit?.value === -117 && r1.physics.joints[jk1[1]].upperLimit?.value === 116, 'xArm6 J2 非对称限位 [-117, 116]');
  assert(r1.physics.joints[jk1[2]].lowerLimit?.value === -219 && r1.physics.joints[jk1[2]].upperLimit?.value === 10, 'xArm6 J3 非对称限位 [-219, 10]');

  // iiwa 7DOF
  const physics7 = createDefaultPhysicsIR();
  for (const n of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']) {
    physics7.joints[n] = {
      id: n, name: n,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
    } as JointPhysics;
  }
  const r2 = applyKnowledgeBase(physics7, 'LBR iiwa 14 R820', { dof: 7 })!;
  assert(r2.physics.kbMatch?.familyId === 'kuka_iiwa14', 'iiwa 14 识别');
  assert(r2.physics.robot?.payload?.value === 14 && r2.physics.robot?.totalMass?.value === 29.9, 'iiwa 14kg / 29.9kg');
  assert(r2.physics.joints['a5'].velocityLimit?.value === 130, 'iiwa A5 速度 130 °/s');
  assert(r2.physics.joints['a7'].upperLimit?.value === 175, 'iiwa A7 限位 ±175°');
  assert(r2.physics.joints['a1'].torqueLimit == null, 'iiwa 力矩不填（数据手册未公布）');
}

// ===== 8. 桌面级机型：myCobot 280 / Dobot MG400 =====
console.log('[8] myCobot 280 / MG400');
{
  // myCobot 280：6 关节微型臂
  const physics6 = createDefaultPhysicsIR();
  for (const n of ['j1', 'j2', 'j3', 'j4', 'j5', 'j6']) {
    physics6.joints[n] = {
      id: n, name: n,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
    } as JointPhysics;
  }
  const r1 = applyKnowledgeBase(physics6, 'myCobot 280 M5', { dof: 6 })!;
  assert(r1.physics.kbMatch?.familyId === 'mycobot_280', 'myCobot 280 识别');
  assert(r1.physics.robot?.payload?.value === 0.25 && r1.physics.robot?.totalMass?.value === 0.8, 'myCobot 250g / 800g');
  assert(r1.physics.joints['j5'].upperLimit?.value === 165, 'myCobot J5 ±165°');
  assert(r1.physics.joints['j6'].upperLimit?.value === 175, 'myCobot J6 ±175°（取官方文档页）');

  // MG400：4 轴
  const physics4 = createDefaultPhysicsIR();
  for (const n of ['j1', 'j2', 'j3', 'j4']) {
    physics4.joints[n] = {
      id: n, name: n,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
    } as JointPhysics;
  }
  const r2 = applyKnowledgeBase(physics4, 'MG400 desktop arm', { dof: 4 })!;
  assert(r2.physics.kbMatch?.familyId === 'dobot_mg400', 'MG400 识别');
  assert(r2.physics.robot?.reach?.value === 0.44, 'MG400 半径 440mm');
  assert(r2.physics.robot?.repeatability?.value === 0.05, 'MG400 精度 ±0.05mm');
  assert(r2.physics.joints['j2'].lowerLimit?.value === -25 && r2.physics.joints['j2'].upperLimit?.value === 85, 'MG400 J2 [-25, 85]');
  assert(r2.physics.joints['j3'].upperLimit?.value === 105, 'MG400 J3 [-25, 105]');
  assert(r2.physics.joints['j1'].velocityLimit?.value === 300, 'MG400 速度 300 °/s');

  assert(ROBOT_FAMILY_LIBRARY.length >= 9, `机型库 ≥9（实际 ${ROBOT_FAMILY_LIBRARY.length}）`);
}

console.log(`\n结果: ${passed} 过 / ${failed} 败`);
if (failed > 0) process.exit(1);

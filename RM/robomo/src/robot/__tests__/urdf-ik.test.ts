import * as THREE from 'three';
import { useAppStore } from '../../store';
import { exportAgentSceneSpec, importAgentSceneSpec, type AgentSceneSpec } from '../agent-scenespec';
import { forwardKinematics } from '../ik-solver-dls';
import { createDefaultPhysicsIR } from '../physics-ir';
import { createDefaultTimeline } from '../robot-timeline';
import { buildURDFRobot, setURDFJointAngle, type URDFJoint, type URDFLink, type URDFRobot } from '../urdf-loader';
import { solveURDFIK } from '../urdf-ik';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}
const close = (a: number, b: number, epsilon = 1e-8) => Math.abs(a - b) < epsilon;
const origin = { xyz: [0, 0, 0] as [number, number, number], rpy: [0, 0, 0] as [number, number, number] };
const link = (name: string): URDFLink => ({ name, visuals: [], collisions: [] });
const joint = (name: string, type: URDFJoint['type'], parent: string, child: string, extra: Partial<URDFJoint> = {}): URDFJoint => ({
  name, type, parent, child, origin, axis: [1, 0, 0], ...extra,
});
const robot = (links: URDFLink[], joints: URDFJoint[]): URDFRobot => ({
  name: 'ik_fixture', rootLink: links[0].name, links: new Map(links.map(item => [item.name, item])),
  joints: new Map(joints.map(item => [item.name, item])), materials: new Map(),
});
function demoArm(): URDFRobot {
  return robot([link('base_link'), link('upper_arm_link'), link('forearm_link')], [
    joint('shoulder_joint', 'revolute', 'base_link', 'upper_arm_link', {
      origin: { xyz: [0, 0, 0.25], rpy: [0, 0, 0] }, axis: [0, 0, 1],
      limit: { lower: -1.4, upper: 1.4, effort: 30, velocity: 2.2 },
    }),
    joint('elbow_joint', 'revolute', 'upper_arm_link', 'forearm_link', {
      origin: { xyz: [0, 0, 0.75], rpy: [0, 0, 0] }, axis: [0, 1, 0],
      limit: { lower: -1.6, upper: 1.6, effort: 20, velocity: 2 },
    }),
  ]);
}
function endPosition(urdf: URDFRobot, positions: Record<string, number>, endLink = 'forearm_link', tcp: [number, number, number] = [0, 0, 0]): THREE.Vector3 {
  const rig = buildURDFRobot(urdf);
  for (const [name, value] of Object.entries(positions)) setURDFJointAngle(rig, name, value);
  rig.root.updateMatrixWorld(true);
  const local = new THREE.Vector3(...tcp).applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  return rig.linkMeshes.get(endLink)!.localToWorld(local);
}
function solve3(matrix: number[][], rhs: number[]): number[] {
  const a = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    for (let i = col; i < 4; i++) a[col][i] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let i = col; i < 4; i++) a[row][i] -= factor * a[col][i];
    }
  }
  return a.map(row => row[3]);
}

console.log('[1] 真实 URDF 双关节臂：FK/Jacobian 与 DLS 一致');
{
  const urdf = demoArm();
  const q0: Record<string, number> = { shoulder_joint: 0.3, elbow_joint: -0.6 };
  const tcp: [number, number, number] = [0, 0, 0.64];
  const p0 = endPosition(urdf, q0, 'forearm_link', tcp);
  const target = p0.clone().add(new THREE.Vector3(0.08, 0.05, -0.03));
  const names = ['shoulder_joint', 'elbow_joint'];
  const eps = 1e-6;
  const columns = names.map(name => endPosition(urdf, { ...q0, [name]: q0[name] + eps }, 'forearm_link', tcp).sub(p0).multiplyScalar(1 / eps).toArray());
  const jacobian = [0, 1, 2].map(row => columns.map(column => column[row]));
  const normal = [0, 1, 2].map(row => [0, 1, 2].map(col =>
    jacobian[row].reduce((sum, value, i) => sum + value * jacobian[col][i], 0) + (row === col ? 1e-10 : 0)));
  const delta3 = solve3(normal, target.clone().sub(p0).toArray());
  const deltas = names.map((_, col) => jacobian.reduce((sum, row, i) => sum + row[col] * delta3[i], 0));
  const scale = Math.max(...deltas.map(value => Math.abs(value) / 0.25), 1);
  const expected = q0.shoulder_joint + deltas[0] / scale;
  const expectedElbow = q0.elbow_joint + deltas[1] / scale;
  const oneStep = solveURDFIK(urdf, target, q0, { tcp, maxIterations: 1, damping: 1e-5 });
  assert(close(oneStep.jointPositions.shoulder_joint, expected, 2e-4)
    && close(oneStep.jointPositions.elbow_joint, expectedElbow, 2e-4),
  '解析 Jacobian 单步与有限差分 DLS 方向/步长一致');

  const gram00 = columns[0].reduce((sum, value) => sum + value * value, 0);
  const gram01 = columns[0].reduce((sum, value, i) => sum + value * columns[1][i], 0);
  const gram11 = columns[1].reduce((sum, value) => sum + value * value, 0);
  const discriminant = Math.hypot(gram00 - gram11, 2 * gram01);
  const eigenMax = (gram00 + gram11 + discriminant) / 2;
  const eigenMin = (gram00 + gram11 - discriminant) / 2;
  const singularity = 1 - Math.sqrt(Math.max(0, eigenMin)) / Math.sqrt(eigenMax);
  const damping = 0.2;
  const lambda = damping * (1 + singularity * singularity);
  const dampedNormal = normal.map((row, i) => row.map((value, j) => value + (i === j ? lambda * lambda : 0)));
  const dampedDelta3 = solve3(dampedNormal, target.clone().sub(p0).toArray());
  const dampedDeltas = names.map((_, col) => jacobian.reduce((sum, row, i) => sum + row[col] * dampedDelta3[i], 0));
  const dampedScale = Math.max(...dampedDeltas.map(value => Math.abs(value) / 0.25), 1);
  const damped = solveURDFIK(urdf, target, q0, { tcp, maxIterations: 1, damping });
  assert(close(damped.jointPositions.shoulder_joint, q0.shoulder_joint + dampedDeltas[0] / dampedScale, 2e-4)
    && close(damped.jointPositions.elbow_joint, q0.elbow_joint + dampedDeltas[1] / dampedScale, 2e-4),
  '高阻尼单步与独立特征值计算一致，奇异值旋转不重复施加'
    + `（shoulder ${damped.jointPositions.shoulder_joint}/${q0.shoulder_joint + dampedDeltas[0] / dampedScale}，elbow ${damped.jointPositions.elbow_joint}/${q0.elbow_joint + dampedDeltas[1] / dampedScale}，singularity ${damped.singularityScore}/${singularity}）`);
  const solved = solveURDFIK(urdf, target, { shoulder_joint: 0, elbow_joint: 0 }, { tcp });
  const solvedEnd = endPosition(urdf, solved.jointPositions, 'forearm_link', tcp);
  assert(solved.success && solvedEnd.distanceTo(target) < 0.002,
    `真实双关节臂可达目标收敛（error=${(solvedEnd.distanceTo(target) * 1000).toFixed(3)}mm）`);
  assert(solved.jointPositions.shoulder_joint >= -1.4 && solved.jointPositions.shoulder_joint <= 1.4
    && solved.jointPositions.elbow_joint >= -1.6 && solved.jointPositions.elbow_joint <= 1.6,
  '双关节解始终在原始 rad 限位内');
}

console.log('[2] 原生 rad/m、限位与失败不修改');
{
  const slider = robot([link('base'), link('slide')], [joint('slide', 'prismatic', 'base', 'slide', {
    limit: { lower: 0, upper: 0.18, velocity: 0.5 },
  })]);
  const initial = { slide: 0.04 };
  const snapshot = { ...initial };
  const solved = solveURDFIK(slider, new THREE.Vector3(0.12, 0, 0), initial);
  assert(solved.success && close(solved.jointPositions.slide, 0.12, 0.002), 'prismatic 以米求解，不经过度转换');
  assert(close(endPosition(slider, solved.jointPositions, 'slide').x, 0.12, 0.002), '求解结果 FK 回到米制目标');
  const nearLimit = solveURDFIK(slider, new THREE.Vector3(0.179, 0, 0), initial);
  assert(nearLimit.success && nearLimit.jointPositions.slide <= 0.18, '靠近硬限位目标保持合法');
  const unreachable = solveURDFIK(slider, new THREE.Vector3(0.5, 0, 0), initial);
  assert(!unreachable.success && unreachable.failure === 'unreachable' && close(unreachable.jointPositions.slide, 0.18),
    '不可达目标返回结构化失败并停在硬限位');
  assert(JSON.stringify(initial) === JSON.stringify(snapshot), '求解器不修改调用方初始姿态对象');
  const invalid = solveURDFIK(slider, new THREE.Vector3(NaN, 0, 0), initial);
  assert(!invalid.success && invalid.failure === 'invalid-target' && invalid.jointPositions.slide === 0.04,
    '非有限目标 fail-closed 且保留原值');
  const fallbackOptions = solveURDFIK(slider, new THREE.Vector3(0.12, 0, 0), initial, {
    maxIterations: NaN, tolerance: NaN, damping: NaN,
  });
  assert(fallbackOptions.success && close(fallbackOptions.jointPositions.slide, 0.12, 0.002),
    '非有限求解参数回退到安全默认值，不产生 NaN 姿态');

  const spin = robot([link('base'), link('tip')], [joint('spin', 'continuous', 'base', 'tip', {
    origin: { xyz: [0, 0, 0.25], rpy: [0, 0, 0] }, axis: [0, 0, 1],
  })]);
  const spinTarget = endPosition(spin, { spin: 1.1 }, 'tip', [0.4, 0, 0]);
  const spinResult = solveURDFIK(spin, spinTarget, { spin: 0 }, { tcp: [0.4, 0, 0] });
  const spinOneStep = solveURDFIK(spin, spinTarget, { spin: 0 }, { tcp: [0.4, 0, 0], maxIterations: 1, damping: 1e-5 });
  assert(spinResult.success && close(endPosition(spin, spinResult.jointPositions, 'tip', [0.4, 0, 0]).distanceTo(spinTarget), 0, 0.002),
    'continuous 无有限限位仍可求解，且不伪造硬限位');

  const fixed = robot([link('base'), link('tip')], [joint('fixed_joint', 'fixed', 'base', 'tip')]);
  assert(solveURDFIK(fixed, new THREE.Vector3(), {}).failure === 'no-active-joint', '固定机构明确报告无可动关节');
  const unsupported = robot([link('base'), link('tip')], [joint('float', 'floating', 'base', 'tip')]);
  assert(solveURDFIK(unsupported, new THREE.Vector3(), {}).failure === 'unsupported-joint', 'floating/planar 不被伪装成可求解');
  const missingLimit = robot([link('base'), link('tip')], [joint('slide', 'prismatic', 'base', 'tip')]);
  assert(solveURDFIK(missingLimit, new THREE.Vector3(), {}).failure === 'invalid-graph', '滑动关节缺限位时拒绝求解');
}

console.log('[3] 末端路径与机构图校验');
{
  const branches = robot([link('base'), link('a'), link('b')], [
    joint('a_slide', 'prismatic', 'base', 'a', { limit: { lower: 0, upper: 0.2 } }),
    joint('b_slide', 'prismatic', 'base', 'b', { limit: { lower: 0, upper: 0.2 } }),
  ]);
  const result = solveURDFIK(branches, new THREE.Vector3(0.1, 0, 0), { a_slide: 0, b_slide: 0.07 }, { endLink: 'a' });
  assert(result.success && close(result.jointPositions.a_slide, 0.1, 0.002) && close(result.jointPositions.b_slide, 0.07),
    '显式末端只修改根到末端路径，隔离无关分支');
  assert(solveURDFIK(branches, new THREE.Vector3(), {}, { endLink: 'missing' }).failure === 'invalid-graph',
    '不存在的末端连杆被拒绝');
  const multiParent = robot([link('base'), link('a'), link('b')], [
    joint('ja', 'fixed', 'base', 'a'), joint('jb', 'fixed', 'base', 'b'), joint('extra', 'fixed', 'a', 'b'),
  ]);
  assert(solveURDFIK(multiParent, new THREE.Vector3(), {}).failure === 'invalid-graph', '多父机构 fail-closed');
  const unreachable = robot([link('base'), link('orphan')], []);
  assert(solveURDFIK(unreachable, new THREE.Vector3(), {}).failure === 'invalid-graph', '不可达连杆 fail-closed');
}

console.log('[4] 工作台：显示坐标、撤销重做与显式关键帧');
{
  const urdf = demoArm();
  useAppStore.getState().loadURDF(urdf);
  const placement: [number, number, number] = [0.2, 0.1, -0.15];
  useAppStore.setState({ urdfPlacementOffset: placement });
  const native = { shoulder_joint: 0.35, elbow_joint: -0.5 };
  const tcp: [number, number, number] = [0, 0, 0.64];
  const specTarget = endPosition(urdf, native, 'forearm_link', tcp);
  const displayTarget = specTarget.clone().add(new THREE.Vector3(...placement)).toArray() as [number, number, number];
  const initial = { ...useAppStore.getState().jointState };
  assert(useAppStore.getState().solveIKToTarget(displayTarget, { tcp }), 'URDF 模式不再直接跳过 IK');
  const state = useAppStore.getState();
  assert(!close(state.jointState.shoulder_joint, initial.shoulder_joint)
    && Math.abs(state.jointState.shoulder_joint) <= 80.3, 'revolute 仅在显示边界转换 rad→deg');
  assert(close(endPosition(urdf, {
    shoulder_joint: state.jointState.shoulder_joint * Math.PI / 180,
    elbow_joint: state.jointState.elbow_joint * Math.PI / 180,
  }, 'forearm_link', tcp).distanceTo(specTarget), 0, 0.0021), '显示目标先减放置偏移再求解，FK 回到 spec 目标');
  const solved = { ...state.jointState };
  state.undo();
  assert(JSON.stringify(useAppStore.getState().jointState) === JSON.stringify(initial), '成功 IK 可撤销到原姿态');
  assert(typeof useAppStore.getState().timeline.clone === 'function'
    && typeof useAppStore.getState().timeline.getJointStateAtTime === 'function', '撤销恢复时间线原型方法');
  useAppStore.getState().redo();
  assert(JSON.stringify(useAppStore.getState().jointState) === JSON.stringify(solved), '重做恢复同一 IK 姿态');
  const beforeFailure = { ...useAppStore.getState().jointState };
  assert(!useAppStore.getState().solveIKToTarget([20, 20, 20]), '工作台把不可达目标报告为失败');
  assert(JSON.stringify(useAppStore.getState().jointState) === JSON.stringify(beforeFailure)
    && typeof useAppStore.getState().ikError === 'string',
  '失败不改姿态，并留下可见错误');
  useAppStore.getState().undo();
  assert(JSON.stringify(useAppStore.getState().jointState) === JSON.stringify(initial),
    '失败不增加历史，撤销仍回到 IK 之前');
  useAppStore.getState().redo();
  assert(JSON.stringify(useAppStore.getState().jointState) === JSON.stringify(beforeFailure), '失败后的重做恢复原成功姿态');
  useAppStore.getState().setCurrentTime(0);
  useAppStore.getState().addKeyframeAtCurrent();
  const sampled = useAppStore.getState().timeline.getJointStateAtTime(0) as Record<string, number>;
  assert(close(sampled.shoulder_joint, solved.shoulder_joint) && close(sampled.elbow_joint, solved.elbow_joint),
    '显式添加关键帧捕获求解后的显示值');
  const shoulderTrack = useAppStore.getState().timeline.getTracksByType('joint').find(track => track.targetId === 'shoulder_joint')!;
  const captured = shoulderTrack.keyframes.find(keyframe => keyframe.time === 0)!;
  useAppStore.getState().selectKeyframe(shoulderTrack.id, captured.id);
  const revised = solved.shoulder_joint + 10;
  assert(useAppStore.getState().updateSelectedKeyframeValue(revised), '选中关节关键帧值可修订');
  assert(close((useAppStore.getState().timeline.getJointStateAtTime(0) as Record<string, number>).shoulder_joint, revised)
    && close(useAppStore.getState().jointState.shoulder_joint, revised),
  '关键帧修订同时写回时间线和当前姿态');
  useAppStore.getState().undo();
  assert(close((useAppStore.getState().timeline.getJointStateAtTime(0) as Record<string, number>).shoulder_joint, solved.shoulder_joint)
    && typeof useAppStore.getState().timeline.clone === 'function',
  '关键帧值修订可撤销，并恢复时间线原型');
  useAppStore.getState().redo();
  assert(close((useAppStore.getState().timeline.getJointStateAtTime(0) as Record<string, number>).shoulder_joint, revised),
    '关键帧值修订可重做');
  useAppStore.getState().undo();
  assert(typeof useAppStore.getState().timeline.clone === 'function', '关键帧撤销同样保留时间线方法');

  const slider = robot([link('base'), link('slide')], [joint('slide', 'prismatic', 'base', 'slide', {
    limit: { lower: 0, upper: 0.18 },
  })]);
  useAppStore.getState().loadURDF(slider);
  useAppStore.setState({
    jointState: { slide: 0.1 }, ikMode: true, ikTarget: [1, 1, 1], ikError: 'stale',
  });
  useAppStore.getState().loadURDF(slider);
  assert(!useAppStore.getState().ikMode && useAppStore.getState().ikTarget === null
    && useAppStore.getState().ikError === null,
  '重新加载 URDF 清除旧 IK 模式、目标和错误');
  useAppStore.setState({ jointState: { slide: 0.1 } });
  useAppStore.getState().setJointValue('slide', 0.5);
  assert(close(useAppStore.getState().jointState.slide, 0.18), '关节编辑器在 store 边界执行硬限位夹紧');
  useAppStore.getState().setJointValue('slide', NaN);
  assert(close(useAppStore.getState().jointState.slide, 0.18), '非有限关节输入不污染当前姿态');
  useAppStore.getState().resetJoints();
  assert(close(useAppStore.getState().jointState.slide, 0), '复位遵守滑动关节米制零位');
  useAppStore.setState({ jointState: { slide: 0.1 } });
  assert(useAppStore.getState().solveIKToTarget([0.12, 0, 0]), '工作台滑动 IK 成功');
  assert(close(useAppStore.getState().jointState.slide, 0.12, 0.002), '工作台 prismatic 显示值保持米，不变成角度');

  useAppStore.getState().setRobotMode('procedural');
  const procedural = useAppStore.getState();
  const points = forwardKinematics(procedural.robot, {
    joint_1: 10, joint_2: 20, joint_3: -30, joint_4: 15, joint_5: 0, joint_6: 0,
  });
  const target = points[points.length - 1];
  assert(useAppStore.getState().solveIKToTarget(target.toArray() as [number, number, number]),
    '程序化机械臂仍走原解析 IK 分支');
}

console.log('[5] SceneSpec 混合 rad/m 导出重载');
{
  const source: AgentSceneSpec = {
    schema_version: '1.0.0',
    asset: { asset_id: 'mixed', name: 'mixed_units', source_uri: 'internal://mixed', mesh_uris: [] },
    rig: {
      coordinate_system: 'ros_rep_103_x_forward_y_left_z_up', root_link_names: ['base'],
      links: ['base', 'arm', 'slide'].map(name => ({ name, visuals: [], collisions: [] })),
      joints: [
        { name: 'hinge', joint_type: 'revolute', parent: 'base', child: 'arm', axis: [0, 0, 1], origin: { xyz_m: [0, 0, 0], rpy_rad: [0, 0, 0] }, limit: { lower: -1.5, upper: 1.5 } },
        { name: 'slide', joint_type: 'prismatic', parent: 'base', child: 'slide', axis: [1, 0, 0], origin: { xyz_m: [0, 0, 0], rpy_rad: [0, 0, 0] }, limit: { lower: 0, upper: 0.18 } },
      ],
    },
    intent: {}, motion: { duration_seconds: 1, kind: 'static' }, shot: { duration_seconds: 1 },
    fps: 24, duration_seconds: 1, metadata: {},
  };
  const timeline = createDefaultTimeline(['hinge', 'slide'], 'mixed');
  for (const track of timeline.getTracksByType('joint')) {
    track.keyframes = [0, 0.5].map(time => ({
      id: `${track.id}-${time}`, time, value: track.targetId === 'hinge' ? 90 : 0.12, easing: 'linear' as const,
    }));
  }
  const camera = { position: [1, 1, 1] as [number, number, number], target: [0, 0, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number], fov: 40 };
  const web = { physics_ir: createDefaultPhysicsIR(), environment_preset: 'minimal-white', scene_objects: [], effects: [] };
  const exported = exportAgentSceneSpec(source, timeline, {}, camera, web);
  const sample = exported.joint_trajectory!.samples[0].positions;
  assert(close(sample.hinge, Math.PI / 2) && close(sample.slide, 0.12), '导出：revolute→rad，prismatic 原样米');
  const imported = importAgentSceneSpec({ ...exported, metadata: {} });
  const values = imported.timeline.getJointStateAtTime(0) as Record<string, number>;
  assert(close(values.hinge, 90) && close(values.slide, 0.12), '重载：rad→deg，prismatic 原样米');
  const reexported = exportAgentSceneSpec(exported, imported.timeline, {}, camera, web);
  assert(close(reexported.joint_trajectory!.samples[0].positions.hinge, Math.PI / 2)
    && close(reexported.joint_trajectory!.samples[0].positions.slide, 0.12), 'SceneSpec 往返保持混合单位与数值');
}

console.log(`\n结果: ${passed} 过 / ${failed} 败`);
if (failed > 0) process.exit(1);

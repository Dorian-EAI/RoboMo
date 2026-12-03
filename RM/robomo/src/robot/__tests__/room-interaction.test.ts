import { cloneRoomInteractionInput, createRoomInteractionFixtures } from '../room-interaction-fixtures';
import {
  ROOM_INTERACTION_RESULT_SCHEMA,
  validateRoomInteraction,
  type RoomInteractionResult,
} from '../room-interaction';

let passed = 0;
let failed = 0;
function assert(condition: boolean, message: string): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
  }
}

const failedStages = (result: RoomInteractionResult) => result.checks.filter(check => !check.passed).map(check => check.stage);
const hasCode = (result: RoomInteractionResult, code: string) => result.failures.some(issue => issue.code === code);
const finiteJson = (value: unknown): boolean => {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(finiteJson);
  if (value && typeof value === 'object') return Object.values(value).every(finiteJson);
  return true;
};

const fixtures = createRoomInteractionFixtures();
const normal = fixtures[0];
const doorBlocked = fixtures[1];
const approachBlocked = fixtures[2];
const relocated = fixtures[3];
const tooFar = fixtures[4];

console.log('[1] 正常布局与稳定资产/实例引用');
{
  const result = validateRoomInteraction(normal);
  assert(result.schema === ROOM_INTERACTION_RESULT_SCHEMA && result.scope === 'kinematic-layout', '结果带独立 schema 与运动学范围');
  assert(result.success && result.status === 'passed' && result.checks.every(check => check.passed), '正常布局五阶段全部通过');
  assert(normal.instances.length === 2 && normal.instances[0].assetId === normal.instances[1].assetId, '同一资产定义可被两个稳定实例引用');
  assert(result.robotPath.length === 65 && result.robotPath[0].position[2] === 1.9 && result.robotPath[64].position[2] === 1.3, '接近路径保留起止点与全部采样');
  assert(result.graspPointWorld?.[0] === 0.06 && Math.abs(result.graspPointWorld[1] - 0.6) < 1e-9, '抓取点从门连杆局部坐标正确变换到世界');
  assert(result.solvedJointPositions !== null && result.ikErrorMetres !== null && result.ikErrorMetres <= 0.002, '真实 URDF IK 到达初始抓取点');
  assert(result.finalJointValue === Math.PI / 2, '操作终值保留原生弧度');
}

console.log('[2] 门板扫掠被外部障碍阻挡');
{
  const result = validateRoomInteraction(doorBlocked);
  assert(!result.success && JSON.stringify(failedStages(result)) === JSON.stringify(['door-sweep']), '门挡只失败在 door-sweep');
  assert(hasCode(result, 'sweep-obstacle') && result.failures.some(issue => issue.obstacleId === 'door-stop'), '失败定位到具体障碍 ID');
  const first = result.failures.find(issue => issue.code === 'sweep-obstacle');
  assert(first !== undefined && first.sampleIndex !== undefined && first.jointValue !== undefined
    && first.position !== undefined && first.positionKind === 'moving-proxy-center', '失败保存采样序号、关节值与代理中心位置');
  assert(first?.jointValue !== undefined && first.jointValue >= 0 && first.jointValue <= Math.PI / 2, '失败关节值位于操作区间');
}

console.log('[3] 机器人接近路径被阻挡');
{
  const result = validateRoomInteraction(approachBlocked);
  assert(!result.success && JSON.stringify(failedStages(result)) === JSON.stringify(['approach']), '路挡只失败在 approach');
  assert(hasCode(result, 'approach-obstacle') && result.failures.some(issue => issue.obstacleId === 'route-barrier'), '接近失败定位到路线障碍');
  const first = result.failures.find(issue => issue.code === 'approach-obstacle');
  assert(first?.sampleIndex !== undefined && first.position !== undefined && first.positionKind === 'base-sample', '接近失败保存基座采样位置');
  assert(result.checks.find(check => check.stage === 'door-sweep')?.passed === true, '路挡不会误报为门板扫掠失败');
}

console.log('[4] 改变机器人基座后重新验收');
{
  const reachable = validateRoomInteraction(relocated);
  const unreachable = validateRoomInteraction(tooFar);
  assert(reachable.success && reachable.robotPath[0].position[0] === 0.9, '迁移到可达基座后重新通过');
  assert(!unreachable.success && JSON.stringify(failedStages(unreachable)) === JSON.stringify(['grasp-ik']), '迁移到过远基座只在 IK 阶段失败');
  assert(unreachable.ikErrorMetres !== null && unreachable.ikErrorMetres > 0.002, '不可达结果保留实际末端误差');
  assert(JSON.stringify(reachable.graspPointWorld) === JSON.stringify(unreachable.graspPointWorld)
    && reachable.robotPath[0].position[0] !== unreachable.robotPath[0].position[0], '基座变化保留同一抓取目标但生成不同路径');
}

console.log('[5] 输入契约 fail-closed');
{
  const duplicate = cloneRoomInteractionInput(normal);
  duplicate.instances[1].id = duplicate.instances[0].id;
  assert(hasCode(validateRoomInteraction(duplicate), 'instance-id'), '重复实例 ID 被拒绝');

  const unknownAsset = cloneRoomInteractionInput(normal);
  unknownAsset.instances[0].assetId = 'missing';
  assert(hasCode(validateRoomInteraction(unknownAsset), 'asset-ref'), '未知资产引用被拒绝');

  const unsupported = cloneRoomInteractionInput(normal);
  unsupported.assets[0].urdf.joints.get('door_hinge')!.type = 'fixed';
  assert(hasCode(validateRoomInteraction(unsupported), 'operation-joint'), '不支持的操作关节类型被拒绝');

  const noLimit = cloneRoomInteractionInput(normal);
  delete noLimit.assets[0].urdf.joints.get('door_hinge')!.limit;
  assert(hasCode(validateRoomInteraction(noLimit), 'joint-limit'), '缺失关节限位被拒绝');

  const badMimic = cloneRoomInteractionInput(normal);
  badMimic.assets[0].urdf.joints.get('door_hinge')!.mimic = { joint: 'missing', multiplier: 1, offset: 0 };
  assert(hasCode(validateRoomInteraction(badMimic), 'asset-mimic'), '非法 mimic 引用在输入阶段被拒绝');

  const outOfRange = cloneRoomInteractionInput(normal);
  outOfRange.operation.finalValue = Math.PI;
  assert(hasCode(validateRoomInteraction(outOfRange), 'operation-range'), '超出关节限位的操作被拒绝');

  const wrongLink = cloneRoomInteractionInput(normal);
  wrongLink.operation.movingProxy.link = 'cabinet';
  assert(hasCode(validateRoomInteraction(wrongLink), 'moving-link'), '运动代理绑定错误连杆被拒绝');

  const badSamples = cloneRoomInteractionInput(normal);
  badSamples.options!.samples = 1;
  assert(hasCode(validateRoomInteraction(badSamples), 'samples'), '非法采样数被拒绝');

  const badGrasp = cloneRoomInteractionInput(normal);
  badGrasp.operation.graspPointLocal[0] = Number.NaN;
  assert(hasCode(validateRoomInteraction(badGrasp), 'grasp-point'), '非有限抓取点被拒绝');

  const detachedGrasp = cloneRoomInteractionInput(normal);
  detachedGrasp.operation.graspPointLocal[0] = 2;
  assert(hasCode(validateRoomInteraction(detachedGrasp), 'grasp-point'), '脱离运动代理的抓取点被拒绝');
}

console.log('[6] 支撑、静态实例与房间边界');
{
  const unsupported = cloneRoomInteractionInput(normal);
  unsupported.instances[0].position[1] = 0.1;
  const unsupportedResult = validateRoomInteraction(unsupported);
  assert(hasCode(unsupportedResult, 'support') && failedStages(unsupportedResult).includes('placement'), '资产悬空或支撑不齐在 placement 失败');

  const overlap = cloneRoomInteractionInput(normal);
  overlap.instances[1].position[0] = 0.2;
  assert(hasCode(validateRoomInteraction(overlap), 'instance-overlap'), '不同实例静态代理重叠被拒绝');

  const outside = cloneRoomInteractionInput(normal);
  outside.robot.approachStart[2] = 3.2;
  assert(hasCode(validateRoomInteraction(outside), 'room-bounds'), '接近路径越出房间被记录');
}

console.log('[7] 确定性、可序列化与调用方状态不变');
{
  const before = cloneRoomInteractionInput(normal);
  const first = validateRoomInteraction(normal);
  const second = validateRoomInteraction(normal);
  assert(JSON.stringify(first) === JSON.stringify(second), '相同输入重复运行逐字节一致');
  assert(finiteJson(first), '结果不含 NaN 或 Infinity');
  assert(JSON.stringify(first).length > 0, '结果可直接序列化为 JSON');
  assert(JSON.stringify(normal.robot.initialJointPositions) === JSON.stringify(before.robot.initialJointPositions)
    && normal.operation.initialValue === before.operation.initialValue, '验收不修改调用方关节初值或操作区间');
}

console.log('[8] 稀疏采样的连续区间保护');
{
  const sparse = cloneRoomInteractionInput(normal);
  sparse.options!.samples = 2;
  sparse.options!.clearance = 0;
  sparse.obstacles = [{ id: 'mid-sweep-stop', bounds: { min: [0.02, 0.2, 0.28], max: [0.08, 0.8, 0.3] } }];
  const sparseResult = validateRoomInteraction(sparse);
  assert(hasCode(sparseResult, 'sweep-obstacle'), '两端采样均不碰、区间中途碰撞仍被保守包络捕获');

  const slider = cloneRoomInteractionInput(normal);
  const slideJoint = slider.assets[0].urdf.joints.get('door_hinge')!;
  slideJoint.type = 'prismatic';
  slideJoint.axis = [1, 0, 0];
  slideJoint.limit = { lower: 0, upper: 0.5 };
  slider.operation.finalValue = 0.5;
  slider.options!.samples = 2;
  slider.options!.clearance = 0;
  slider.obstacles = [{ id: 'mid-slide-stop', bounds: { min: [0.45, 0.2, 0.3], max: [0.5, 0.8, 0.35] } }];
  assert(hasCode(validateRoomInteraction(slider), 'sweep-obstacle'), '滑动关节同样检查采样区间而非只检查两端');
}

console.log('[9] 机器人支撑、末态门板与畸形图 fail-closed');
{
  const raised = cloneRoomInteractionInput(normal);
  raised.robot.basePosition[1] = 0.1;
  raised.robot.approachStart[1] = 0.1;
  const raisedResult = validateRoomInteraction(raised);
  assert(hasCode(raisedResult, 'robot-support') && failedStages(raisedResult).includes('approach'), '悬空机器人基座在接近阶段失败');

  const finalCollision = cloneRoomInteractionInput(normal);
  finalCollision.robot.basePosition = [0.1, 0, 0.65];
  finalCollision.robot.approachStart = [0.1, 0, 1.3];
  assert(hasCode(validateRoomInteraction(finalCollision), 'approach-final-door'), '末态门板穿入机器人 footprint 被拒绝');

  const zeroAxis = cloneRoomInteractionInput(normal);
  zeroAxis.assets[0].urdf.joints.get('door_hinge')!.axis = [0, 0, 0];
  assert(hasCode(validateRoomInteraction(zeroAxis), 'asset-graph'), '零轴关节不会产生静止假扫掠');

  const cyclic = cloneRoomInteractionInput(normal);
  cyclic.assets[0].urdf.rootLink = 'door';
  assert(hasCode(validateRoomInteraction(cyclic), 'asset-graph'), '根连杆带父关节的循环图在构建前被拒绝');

  const wrongFixedLink = cloneRoomInteractionInput(normal);
  wrongFixedLink.assets[0].fixedProxy.link = 'door';
  assert(hasCode(validateRoomInteraction(wrongFixedLink), 'asset-proxy'), '固定代理不能悄悄绑定非根连杆');

  const malformed = cloneRoomInteractionInput(normal);
  (malformed.instances as unknown[]).push(null);
  assert(hasCode(validateRoomInteraction(malformed), 'instance-id'), '数组中的畸形元素返回输入失败而非抛异常');

  const malformedLink = cloneRoomInteractionInput(normal);
  malformedLink.assets[0].urdf.links.set('cabinet', null as never);
  assert(hasCode(validateRoomInteraction(malformedLink), 'asset-graph'), '畸形连杆结构在 URDF 构建前被拒绝');

  const missingProxy = cloneRoomInteractionInput(normal);
  missingProxy.operation.movingProxy = null as never;
  assert(hasCode(validateRoomInteraction(missingProxy), 'moving-proxy'), '缺失运动代理返回输入失败而非抛异常');

  const mismatchedJoint = cloneRoomInteractionInput(normal);
  const joint = mismatchedJoint.assets[0].urdf.joints.get('door_hinge')!;
  mismatchedJoint.assets[0].urdf.joints.delete('door_hinge');
  mismatchedJoint.assets[0].urdf.joints.set('door_alias', joint);
  mismatchedJoint.operation.jointName = 'door_alias';
  assert(hasCode(validateRoomInteraction(mismatchedJoint), 'asset-graph'), 'Map 键与关节内部身份不一致时拒绝静止假扫掠');
}

console.log(`\n通过 ${passed}/${passed + failed}`);
if (failed > 0) process.exitCode = 1;

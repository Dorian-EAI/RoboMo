import * as THREE from 'three';
import { obbSetDistance, type OBB } from './collision-detection';
import { buildURDFRobot, setURDFJointAngle, validateURDFMimics, type URDFJoint, type URDFRobot } from './urdf-loader';
import { solveURDFIK } from './urdf-ik';

export const ROOM_INTERACTION_SCHEMA = 'robomo.room-interaction/1.0';
export const ROOM_INTERACTION_RESULT_SCHEMA = 'robomo.room-interaction-result/1.0';

export type Vec3 = [number, number, number];
export type InteractionStage = 'input' | 'placement' | 'door-sweep' | 'approach' | 'grasp-ik';

export interface LocalBounds {
  min: Vec3;
  max: Vec3;
}

export interface RoomSupport {
  id: string;
  bounds: LocalBounds;
}

export interface RoomAsset {
  id: string;
  urdf: URDFRobot;
  fixedProxy: { link: string; bounds: LocalBounds };
}

export interface RoomAssetInstance {
  id: string;
  assetId: string;
  supportId: string;
  position: Vec3;
  yaw: number;
}

export interface RoomObstacle {
  id: string;
  bounds: LocalBounds;
  yaw?: number;
}

export interface RoomRobot {
  id: string;
  urdf: URDFRobot;
  basePosition: Vec3;
  approachStart: Vec3;
  baseYaw: number;
  footprintHalfExtents: Vec3;
  initialJointPositions: Record<string, number>;
  endLink: string;
  tcp: Vec3;
}

export interface RoomOperation {
  id: string;
  instanceId: string;
  jointName: string;
  movingProxy: { link: string; bounds: LocalBounds };
  graspPointLocal: Vec3;
  initialValue: number;
  finalValue: number;
}

export interface RoomInteractionOptions {
  samples?: number;
  clearance?: number;
}

export interface RoomInteractionInput {
  schema: typeof ROOM_INTERACTION_SCHEMA;
  scenarioId: string;
  room: { min: Vec3; max: Vec3 };
  supports: RoomSupport[];
  assets: RoomAsset[];
  instances: RoomAssetInstance[];
  obstacles: RoomObstacle[];
  robot: RoomRobot;
  operation: RoomOperation;
  options?: RoomInteractionOptions;
}

export interface RoomInteractionIssue {
  stage: InteractionStage;
  code: string;
  message: string;
  instanceId?: string;
  obstacleId?: string;
  sampleIndex?: number;
  jointValue?: number;
  position?: Vec3;
  positionKind?: 'base-sample' | 'moving-proxy-center' | 'fixed-proxy-center' | 'grasp-point';
  distance?: number;
}

export interface RoomInteractionStageResult {
  stage: InteractionStage;
  passed: boolean;
  sampleCount: number;
  minSeparationLowerBound: number | null;
  issues: RoomInteractionIssue[];
}

export interface RoomInteractionResult {
  schema: typeof ROOM_INTERACTION_RESULT_SCHEMA;
  scenarioId: string;
  scope: 'kinematic-layout';
  sweepMethod: 'sampled-obb-with-lipschitz-inflation';
  success: boolean;
  status: 'passed' | 'failed';
  checks: RoomInteractionStageResult[];
  robotPath: Array<{ position: Vec3; yaw: number }>;
  graspPointWorld: Vec3 | null;
  solvedJointPositions: Record<string, number> | null;
  ikErrorMetres: number | null;
  finalJointValue: number;
  failures: RoomInteractionIssue[];
}

const EPSILON = 1e-8;
const MAX_SAMPLES = 512;

function finiteVec(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every(item => typeof item === 'number' && Number.isFinite(item));
}

function validBounds(value: unknown): value is LocalBounds {
  if (!value || typeof value !== 'object') return false;
  const bounds = value as LocalBounds;
  return finiteVec(bounds.min) && finiteVec(bounds.max) && bounds.min.every((item, index) => item < bounds.max[index]);
}

function urdfPointToThree(point: Vec3): THREE.Vector3 {
  return new THREE.Vector3(point[0], point[2], -point[1]);
}

function toArray(vector: THREE.Vector3): Vec3 {
  return [vector.x, vector.y, vector.z];
}

function makeOBB(center: THREE.Vector3, halfExtents: THREE.Vector3, yaw = 0): OBB {
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
    .map(axis => axis.applyQuaternion(rotation)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  return { center, halfExtents, axes };
}

function boundsOBB(bounds: LocalBounds, yaw = 0): OBB {
  const min = new THREE.Vector3(...bounds.min);
  const max = new THREE.Vector3(...bounds.max);
  return makeOBB(min.add(max).multiplyScalar(0.5), max.sub(min).multiplyScalar(0.5), yaw);
}

function transformOBB(box: OBB, matrix: THREE.Matrix4): OBB {
  const center = box.center.clone().applyMatrix4(matrix);
  const rotation = new THREE.Matrix4().extractRotation(matrix);
  const axes = box.axes.map(axis => axis.clone().applyMatrix4(rotation).normalize()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  return { center, halfExtents: box.halfExtents.clone(), axes };
}

function instanceMatrix(instance: RoomAssetInstance): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...instance.position),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), instance.yaw),
    new THREE.Vector3(1, 1, 1),
  );
}

function localProxyOBB(bounds: LocalBounds): OBB {
  const min = urdfPointToThree(bounds.min);
  const max = urdfPointToThree(bounds.max);
  const threeMin = new THREE.Vector3(Math.min(min.x, max.x), Math.min(min.y, max.y), Math.min(min.z, max.z));
  const threeMax = new THREE.Vector3(Math.max(min.x, max.x), Math.max(min.y, max.y), Math.max(min.z, max.z));
  return makeOBB(threeMin.clone().add(threeMax).multiplyScalar(0.5), threeMax.sub(threeMin).multiplyScalar(0.5));
}

function fixedOBB(asset: RoomAsset, instance: RoomAssetInstance): OBB {
  return transformOBB(localProxyOBB(asset.fixedProxy.bounds), instanceMatrix(instance));
}

function inflateOBB(box: OBB, margin: number): OBB {
  return { ...box, halfExtents: box.halfExtents.clone().addScalar(margin) };
}

function inflateOBBTranslation(box: OBB, displacement: THREE.Vector3): OBB {
  const halfExtents = box.halfExtents.clone();
  halfExtents.x += Math.abs(displacement.dot(box.axes[0]));
  halfExtents.y += Math.abs(displacement.dot(box.axes[1]));
  halfExtents.z += Math.abs(displacement.dot(box.axes[2]));
  return { ...box, halfExtents };
}

function sweepInflation(
  rig: ReturnType<typeof buildURDFRobot>,
  jointName: string,
  jointType: URDFJoint['type'],
  moving: OBB,
  halfRange: number,
): number {
  if (halfRange === 0) return 0;
  const jointObject = rig.joints.get(jointName)!.object;
  const pivot = jointObject.getWorldPosition(new THREE.Vector3());
  const centerRate = jointType === 'prismatic' ? 1 : moving.center.distanceTo(pivot);
  return (centerRate + moving.halfExtents.length()) * Math.abs(halfRange);
}

function corners(box: OBB): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    points.push(box.center.clone()
      .addScaledVector(box.axes[0], box.halfExtents.x * x)
      .addScaledVector(box.axes[1], box.halfExtents.y * y)
      .addScaledVector(box.axes[2], box.halfExtents.z * z));
  }
  return points;
}

function containsBounds(outer: LocalBounds, box: OBB): boolean {
  return corners(box).every(point => point.x >= outer.min[0] - EPSILON && point.x <= outer.max[0] + EPSILON
    && point.y >= outer.min[1] - EPSILON && point.y <= outer.max[1] + EPSILON
    && point.z >= outer.min[2] - EPSILON && point.z <= outer.max[2] + EPSILON);
}

function robotFootprint(robot: RoomRobot, position: THREE.Vector3): OBB {
  return makeOBB(
    position.clone().add(new THREE.Vector3(0, robot.footprintHalfExtents[1], 0)),
    new THREE.Vector3(...robot.footprintHalfExtents),
    robot.baseYaw,
  );
}

function stage(stageName: InteractionStage, sampleCount = 0): RoomInteractionStageResult {
  return { stage: stageName, passed: true, sampleCount, minSeparationLowerBound: null, issues: [] };
}

function addIssue(result: RoomInteractionStageResult, issue: RoomInteractionIssue): void {
  result.passed = false;
  result.issues.push(issue);
}

function compare(
  result: RoomInteractionStageResult,
  a: OBB,
  b: OBB,
  clearance: number,
  identity: Pick<RoomInteractionIssue, 'instanceId' | 'obstacleId' | 'sampleIndex' | 'jointValue' | 'position' | 'positionKind'>,
  code: string,
): void {
  const { intersects, distance } = obbSetDistance(a, b);
  if (!Number.isFinite(distance)) {
    addIssue(result, { stage: result.stage, code: 'invalid-geometry', message: '碰撞代理产生非有限分离值', ...identity });
    return;
  }
  result.minSeparationLowerBound = result.minSeparationLowerBound === null
    ? distance
    : Math.min(result.minSeparationLowerBound, distance);
  if (intersects || distance < clearance) {
    addIssue(result, {
      stage: result.stage,
      code,
      message: intersects ? '代理包围盒相交' : `SAT 分离下界 ${(distance * 1000).toFixed(1)} mm 小于要求`,
      ...identity,
      distance,
    });
  }
}

function urdfGraphErrors(urdf: URDFRobot | undefined, label: string): string[] {
  if (!urdf || !(urdf.links instanceof Map) || !(urdf.joints instanceof Map) || !urdf.links.has(urdf.rootLink)) {
    return [`${label} URDF 缺少有效根连杆或 Map 结构`];
  }
  const errors: string[] = [];
  const parents = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const [name, link] of urdf.links) {
    if (!link || typeof link !== 'object' || !Array.isArray(link.visuals) || !Array.isArray(link.collisions)) {
      errors.push(`${label} 连杆 ${name} 结构非法`);
    } else if (link.name !== name) {
      errors.push(`${label} 连杆 ${name} 的内部身份不一致`);
    }
  }
  for (const [key, joint] of urdf.joints) {
    if (joint && joint.name !== key) errors.push(`${label} 关节 ${key} 的内部身份不一致`);
    if (!joint || !urdf.links.has(joint.parent) || !urdf.links.has(joint.child)) {
      errors.push(`${label} 关节 ${joint?.name ?? ''} 引用不存在连杆`);
      continue;
    }
    if (parents.has(joint.child)) errors.push(`${label} 连杆 ${joint.child} 有多个父关节`);
    parents.set(joint.child, joint.name);
    const list = children.get(joint.parent) ?? [];
    list.push(joint.child);
    children.set(joint.parent, list);
    if (joint.origin && (!finiteVec(joint.origin.xyz) || !finiteVec(joint.origin.rpy))) {
      errors.push(`${label} 关节 ${joint.name} origin 含非有限值`);
    }
    if (joint.type !== 'fixed') {
      const axis = joint.axis ?? [1, 0, 0];
      if (!finiteVec(axis) || Math.hypot(...axis) < 1e-12) errors.push(`${label} 关节 ${joint.name} 轴向无效`);
    }
  }
  if (parents.has(urdf.rootLink)) errors.push(`${label} 根连杆存在父关节`);
  const reached = new Set<string>();
  const pending = [urdf.rootLink];
  while (pending.length) {
    const link = pending.pop()!;
    if (reached.has(link)) {
      errors.push(`${label} 连杆层级存在循环`);
      continue;
    }
    reached.add(link);
    pending.push(...(children.get(link) ?? []));
  }
  if (reached.size !== urdf.links.size) errors.push(`${label} 包含不可达连杆`);
  return errors;
}

function kinematicURDF(urdf: URDFRobot): URDFRobot {
  return {
    ...urdf,
    materials: new Map(),
    links: new Map([...urdf.links.keys()].map(name => [name, { name, visuals: [], collisions: [] }])),
  };
}

function validateInput(input: RoomInteractionInput): RoomInteractionIssue[] {
  const issues: RoomInteractionIssue[] = [];
  const fail = (code: string, message: string) => issues.push({ stage: 'input', code, message });
  if (!input || input.schema !== ROOM_INTERACTION_SCHEMA) fail('schema', `schema 必须为 ${ROOM_INTERACTION_SCHEMA}`);
  if (!input || typeof input.scenarioId !== 'string' || !input.scenarioId.trim()) fail('scenario-id', 'scenarioId 不能为空');
  if (!input) return issues;
  if (!validBounds({ min: input.room?.min, max: input.room?.max })) fail('room', '房间边界必须有限且 min < max');
  if (!Array.isArray(input.supports) || !input.supports.length) fail('supports', '至少需要一个支撑面');
  if (!Array.isArray(input.assets) || !input.assets.length) fail('assets', '至少需要一个资产定义');
  if (!Array.isArray(input.instances) || !input.instances.length) fail('instances', '至少需要一个资产实例');
  if (!Array.isArray(input.obstacles)) fail('obstacles', 'obstacles 必须是数组');

  const unique = (values: unknown[], label: string) => {
    const ids = values.map(item => item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined);
    if (ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) {
      fail(`${label}-id`, `${label} ID 必须非空且唯一`);
    }
  };
  if (Array.isArray(input.supports)) unique(input.supports, 'support');
  if (Array.isArray(input.assets)) unique(input.assets, 'asset');
  if (Array.isArray(input.instances)) unique(input.instances, 'instance');
  if (Array.isArray(input.obstacles)) unique(input.obstacles, 'obstacle');

  const supports = (Array.isArray(input.supports) ? input.supports : []).filter(item => item && typeof item === 'object');
  const assets = (Array.isArray(input.assets) ? input.assets : []).filter(item => item && typeof item === 'object');
  const instances = (Array.isArray(input.instances) ? input.instances : []).filter(item => item && typeof item === 'object');
  const obstacles = (Array.isArray(input.obstacles) ? input.obstacles : []).filter(item => item && typeof item === 'object');
  const supportIds = new Set(supports.map(item => item.id));
  const assetIds = new Set(assets.map(item => item.id));
  for (const support of supports) if (!validBounds(support.bounds)) fail('support-bounds', `支撑 ${support.id} 边界非法`);
  for (const asset of assets) {
    const graphErrors = urdfGraphErrors(asset.urdf, `资产 ${asset.id}`);
    if (graphErrors.length) fail('asset-graph', graphErrors.join('；'));
    try {
      validateURDFMimics(asset.urdf);
    } catch (error) {
      fail('asset-mimic', error instanceof Error ? error.message : '资产 mimic 校验失败');
    }
    if (!validBounds(asset.fixedProxy?.bounds) || asset.fixedProxy?.link !== asset.urdf?.rootLink) {
      fail('asset-proxy', `资产 ${asset.id} 固定代理必须绑定根连杆且边界合法`);
    }
  }
  for (const instance of instances) {
    if (!assetIds.has(instance.assetId)) fail('asset-ref', `实例 ${instance.id} 引用了未知资产`);
    if (!supportIds.has(instance.supportId)) fail('support-ref', `实例 ${instance.id} 引用了未知支撑`);
    if (!finiteVec(instance.position) || !Number.isFinite(instance.yaw)) fail('instance-pose', `实例 ${instance.id} 位姿非法`);
  }
  for (const obstacle of obstacles) {
    if (!validBounds(obstacle.bounds) || (obstacle.yaw !== undefined && !Number.isFinite(obstacle.yaw))) {
      fail('obstacle-bounds', `障碍 ${obstacle.id} 边界或朝向非法`);
    }
  }

  const robot = input.robot;
  if (typeof robot?.id !== 'string' || !robot.id.trim()) fail('robot-id', '机器人 ID 不能为空');
  const robotGraphErrors = urdfGraphErrors(robot?.urdf, '机器人');
  if (robotGraphErrors.length) fail('robot-graph', robotGraphErrors.join('；'));
  try {
    validateURDFMimics(robot?.urdf);
  } catch (error) {
    fail('robot-mimic', error instanceof Error ? error.message : '机器人 mimic 校验失败');
  }
  if (!finiteVec(robot?.basePosition) || !finiteVec(robot?.approachStart)) fail('robot-position', '机器人基座与起点必须有限');
  if (!Number.isFinite(robot?.baseYaw)) fail('robot-yaw', '机器人基座朝向必须有限');
  if (!finiteVec(robot?.footprintHalfExtents) || robot.footprintHalfExtents.some(value => value <= 0)) fail('robot-footprint', '机器人底 footprint 半尺寸必须为正');
  if (!robot?.initialJointPositions || typeof robot.initialJointPositions !== 'object') fail('robot-joints', '机器人关节初值缺失');
  else if (Object.values(robot.initialJointPositions).some(value => typeof value !== 'number' || !Number.isFinite(value))) fail('robot-joints', '机器人关节初值必须有限');
  if (typeof robot?.endLink !== 'string' || !robot.endLink || !finiteVec(robot?.tcp)) fail('robot-tcp', '机器人末端或 TCP 非法');
  else if (robot.urdf?.links instanceof Map && !robot.urdf.links.has(robot.endLink)) fail('robot-tcp', '机器人末端连杆不存在');

  const operation = input.operation;
  if (typeof operation?.id !== 'string' || !operation.id.trim()) fail('operation-id', '操作 ID 不能为空');
  const instance = instances.find(item => item.id === operation?.instanceId);
  const asset = assets.find(item => item.id === instance?.assetId);
  const joint = asset?.urdf?.joints instanceof Map ? asset.urdf.joints.get(operation?.jointName) : undefined;
  if (!instance || !asset) fail('operation-ref', '操作引用了未知实例或资产');
  if (!joint) fail('operation-joint', '操作引用了未知关节');
  else if (!['revolute', 'continuous', 'prismatic'].includes(joint.type)) fail('operation-joint', '操作关节类型不支持');
  else if (joint.mimic) fail('operation-joint-independent', '操作必须引用独立关节，不能直接驱动 mimic 从动关节');
  if (!validBounds(operation?.movingProxy?.bounds)
    || !(asset?.urdf?.links instanceof Map && asset.urdf.links.has(operation?.movingProxy?.link))) fail('moving-proxy', '运动代理非法');
  if (operation?.movingProxy && asset && joint && operation.movingProxy.link !== joint.child) fail('moving-link', '运动代理必须绑定操作关节的子连杆');
  if (!finiteVec(operation?.graspPointLocal)) fail('grasp-point', '抓取点必须有限');
  else if (validBounds(operation.movingProxy?.bounds) && !operation.graspPointLocal.every((value, index) =>
    value >= operation.movingProxy.bounds.min[index] - EPSILON && value <= operation.movingProxy.bounds.max[index] + EPSILON)) {
    fail('grasp-point', '抓取点必须位于运动代理的连杆局部边界内');
  }
  if (!Number.isFinite(operation?.initialValue) || !Number.isFinite(operation?.finalValue)) fail('operation-range', '操作起止关节值必须有限');
  if (joint && joint.type !== 'continuous') {
    const lower = joint.limit?.lower;
    const upper = joint.limit?.upper;
    if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower! > upper!) fail('joint-limit', '操作关节缺少有效限位');
    else if (operation.initialValue < lower! - EPSILON || operation.initialValue > upper! + EPSILON
      || operation.finalValue < lower! - EPSILON || operation.finalValue > upper! + EPSILON) fail('operation-range', '操作起止值超出关节限位');
  }

  const samples = input.options?.samples ?? 65;
  const clearance = input.options?.clearance ?? 0.03;
  if (!Number.isInteger(samples) || samples < 2 || samples > MAX_SAMPLES) fail('samples', `samples 必须是 2..${MAX_SAMPLES} 的整数`);
  if (!Number.isFinite(clearance) || clearance < 0) fail('clearance', 'clearance 必须有限且非负');
  return issues;
}

function failedInput(input: RoomInteractionInput, issues: RoomInteractionIssue[]): RoomInteractionResult {
  const check = stage('input');
  check.passed = false;
  check.issues = issues;
  return {
    schema: ROOM_INTERACTION_RESULT_SCHEMA,
    scenarioId: typeof input?.scenarioId === 'string' ? input.scenarioId : '',
    scope: 'kinematic-layout',
    sweepMethod: 'sampled-obb-with-lipschitz-inflation',
    success: false,
    status: 'failed',
    checks: [check],
    robotPath: [],
    graspPointWorld: null,
    solvedJointPositions: null,
    ikErrorMetres: null,
    finalJointValue: Number.isFinite(input?.operation?.finalValue) ? input.operation.finalValue : 0,
    failures: issues,
  };
}

export function validateRoomInteraction(input: RoomInteractionInput): RoomInteractionResult {
  const inputIssues = validateInput(input);
  if (inputIssues.length) return failedInput(input, inputIssues);

  const samples = input.options?.samples ?? 65;
  const clearance = input.options?.clearance ?? 0.03;
  const checks = [stage('input', 1), stage('placement', input.instances.length), stage('door-sweep', samples), stage('approach', samples), stage('grasp-ik', 1)];
  const assets = new Map(input.assets.map(asset => [asset.id, asset]));
  const obstacleBoxes = input.obstacles.map(obstacle => ({ id: obstacle.id, box: boundsOBB(obstacle.bounds, obstacle.yaw ?? 0) }));
  const fixedBoxes = input.instances.map(instance => ({
    id: instance.id,
    assetId: instance.assetId,
    box: fixedOBB(assets.get(instance.assetId)!, instance),
  }));
  const placement = checks[1];

  for (const instance of input.instances) {
    const support = input.supports.find(item => item.id === instance.supportId)!;
    const box = fixedBoxes.find(item => item.id === instance.id)!.box;
    const bottom = Math.min(...corners(box).map(point => point.y));
    const footprintInside = corners(box).every(point => point.x >= support.bounds.min[0] - EPSILON && point.x <= support.bounds.max[0] + EPSILON
      && point.z >= support.bounds.min[2] - EPSILON && point.z <= support.bounds.max[2] + EPSILON);
    if (!footprintInside || Math.abs(bottom - support.bounds.max[1]) > 1e-6) {
      addIssue(placement, { stage: 'placement', code: 'support', message: '资产未完整支撑或底部与支撑面不齐', instanceId: instance.id, position: toArray(box.center), positionKind: 'fixed-proxy-center' });
    }
    if (!containsBounds(input.room, box)) {
      addIssue(placement, { stage: 'placement', code: 'room-bounds', message: '资产超出房间边界', instanceId: instance.id, position: toArray(box.center), positionKind: 'fixed-proxy-center' });
    }
    for (const obstacle of obstacleBoxes) compare(placement, box, obstacle.box, clearance, { instanceId: instance.id, obstacleId: obstacle.id, position: toArray(box.center), positionKind: 'fixed-proxy-center' }, 'static-obstacle');
  }
  for (let i = 0; i < fixedBoxes.length; i++) {
    for (let j = i + 1; j < fixedBoxes.length; j++) {
      compare(placement, fixedBoxes[i].box, fixedBoxes[j].box, clearance, { instanceId: fixedBoxes[i].id, obstacleId: fixedBoxes[j].id, position: toArray(fixedBoxes[i].box.center), positionKind: 'fixed-proxy-center' }, 'instance-overlap');
    }
  }

  const operation = input.operation;
  const instance = input.instances.find(item => item.id === operation.instanceId)!;
  const asset = assets.get(instance.assetId)!;
  const joint = asset.urdf.joints.get(operation.jointName)!;
  const assetRig = buildURDFRobot(kinematicURDF(asset.urdf));
  const assetWorld = instanceMatrix(instance);
  const movingLink = assetRig.linkMeshes.get(operation.movingProxy.link)!;
  const movingLocal = localProxyOBB(operation.movingProxy.bounds);
  const doorSweep = checks[2];

  let finalMoving: OBB | null = null;
  for (let index = 0; index < samples; index++) {
    const value = operation.initialValue + (operation.finalValue - operation.initialValue) * index / (samples - 1);
    const previous = operation.initialValue + (operation.finalValue - operation.initialValue) * Math.max(0, index - 1) / (samples - 1);
    const next = operation.initialValue + (operation.finalValue - operation.initialValue) * Math.min(samples - 1, index + 1) / (samples - 1);
    setURDFJointAngle(assetRig, joint.name, value);
    assetRig.root.updateMatrixWorld(true);
    const matrix = assetWorld.clone().multiply(movingLink.matrixWorld);
    const moving = transformOBB(movingLocal, matrix);
    const envelope = inflateOBB(moving, sweepInflation(assetRig, joint.name, joint.type, moving, (next - previous) / 2));
    if (index === samples - 1) finalMoving = moving;
    if (!containsBounds(input.room, envelope)) {
      addIssue(doorSweep, { stage: 'door-sweep', code: 'room-bounds', message: '运动件区间包络超出房间边界', instanceId: instance.id, sampleIndex: index, jointValue: value, position: toArray(moving.center), positionKind: 'moving-proxy-center' });
    }
    for (const obstacle of obstacleBoxes) compare(doorSweep, envelope, obstacle.box, clearance, { instanceId: instance.id, obstacleId: obstacle.id, sampleIndex: index, jointValue: value, position: toArray(moving.center), positionKind: 'moving-proxy-center' }, 'sweep-obstacle');
    for (const other of fixedBoxes) {
      if (other.id === instance.id) continue;
      compare(doorSweep, envelope, other.box, clearance, { instanceId: instance.id, obstacleId: other.id, sampleIndex: index, jointValue: value, position: toArray(moving.center), positionKind: 'moving-proxy-center' }, 'sweep-instance');
    }
  }

  setURDFJointAngle(assetRig, joint.name, operation.initialValue);
  assetRig.root.updateMatrixWorld(true);
  const initialMoving = transformOBB(movingLocal, assetWorld.clone().multiply(movingLink.matrixWorld));
  const approach = checks[3];
  const robotPath: RoomInteractionResult['robotPath'] = [];
  const supportedPath: Array<string | null> = [];
  const pathVector = new THREE.Vector3(...input.robot.basePosition).sub(new THREE.Vector3(...input.robot.approachStart));
  const halfStep = pathVector.clone().multiplyScalar(0.5 / (samples - 1));
  for (let index = 0; index < samples; index++) {
    const t = index / (samples - 1);
    const position = new THREE.Vector3(...input.robot.approachStart).lerp(new THREE.Vector3(...input.robot.basePosition), t);
    const footprint = robotFootprint(input.robot, position);
    const envelope = inflateOBBTranslation(footprint, halfStep);
    robotPath.push({ position: toArray(position), yaw: input.robot.baseYaw });
    if (!containsBounds(input.room, envelope)) {
      addIssue(approach, { stage: 'approach', code: 'room-bounds', message: '机器人接近区间包络超出房间', sampleIndex: index, position: toArray(position), positionKind: 'base-sample' });
    }
    const bottom = Math.min(...corners(footprint).map(point => point.y));
    const support = input.supports.find(item => corners(footprint).every(point =>
      point.x >= item.bounds.min[0] - EPSILON && point.x <= item.bounds.max[0] + EPSILON
      && point.z >= item.bounds.min[2] - EPSILON && point.z <= item.bounds.max[2] + EPSILON)
      && Math.abs(bottom - item.bounds.max[1]) <= 1e-6);
    supportedPath.push(support?.id ?? null);
    if (!support) {
      addIssue(approach, { stage: 'approach', code: 'robot-support', message: '机器人基座未完整落在支撑面上', sampleIndex: index, position: toArray(position), positionKind: 'base-sample' });
    }
    for (const obstacle of obstacleBoxes) compare(approach, envelope, obstacle.box, clearance, { obstacleId: obstacle.id, sampleIndex: index, position: toArray(position), positionKind: 'base-sample' }, 'approach-obstacle');
    for (const fixed of fixedBoxes) compare(approach, envelope, fixed.box, clearance, { instanceId: fixed.id, sampleIndex: index, position: toArray(position), positionKind: 'base-sample' }, 'approach-instance');
    compare(approach, envelope, initialMoving, clearance, { instanceId: instance.id, sampleIndex: index, position: toArray(position), positionKind: 'base-sample' }, 'approach-door');
  }
  for (let index = 1; index < supportedPath.length; index++) {
    if (supportedPath[index - 1] && supportedPath[index] && supportedPath[index - 1] !== supportedPath[index]) {
      addIssue(approach, { stage: 'approach', code: 'robot-support', message: '机器人接近区间跨越不连续支撑面', sampleIndex: index, position: robotPath[index].position, positionKind: 'base-sample' });
    }
  }
  if (finalMoving) {
    const finalPosition = new THREE.Vector3(...input.robot.basePosition);
    compare(approach, finalMoving, robotFootprint(input.robot, finalPosition), clearance, {
      sampleIndex: samples - 1,
      jointValue: operation.finalValue,
      position: toArray(finalPosition),
      positionKind: 'base-sample',
    }, 'approach-final-door');
  }

  setURDFJointAngle(assetRig, joint.name, operation.initialValue);
  assetRig.root.updateMatrixWorld(true);
  const graspWorld = urdfPointToThree(operation.graspPointLocal);
  movingLink.localToWorld(graspWorld);
  graspWorld.applyMatrix4(assetWorld);
  const targetLocal = graspWorld.clone().sub(new THREE.Vector3(...input.robot.basePosition))
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), -input.robot.baseYaw);
  const ik = solveURDFIK(kinematicURDF(input.robot.urdf), targetLocal, input.robot.initialJointPositions, {
    endLink: input.robot.endLink,
    tcp: input.robot.tcp,
  });
  const graspIk = checks[4];
  if (!ik.success) {
    addIssue(graspIk, { stage: 'grasp-ik', code: 'unreachable', message: ik.message ?? '抓取点不可达', position: toArray(graspWorld), positionKind: 'grasp-point' });
  }

  const failures = checks.flatMap(check => check.issues);
  return {
    schema: ROOM_INTERACTION_RESULT_SCHEMA,
    scenarioId: input.scenarioId,
    scope: 'kinematic-layout',
    sweepMethod: 'sampled-obb-with-lipschitz-inflation',
    success: failures.length === 0,
    status: failures.length === 0 ? 'passed' : 'failed',
    checks,
    robotPath,
    graspPointWorld: toArray(graspWorld),
    solvedJointPositions: ik.success ? ik.jointPositions : null,
    ikErrorMetres: Number.isFinite(ik.error) ? ik.error : null,
    finalJointValue: operation.finalValue,
    failures,
  };
}

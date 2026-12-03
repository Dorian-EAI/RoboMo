import {
  ENVIRONMENT_SCENE_METADATA_SCHEMA,
  environmentColliderObbs,
  environmentSceneMetadata,
  environmentToRoomObstacles,
  environmentVisualWorldBounds,
  replaceEnvironmentBackground,
  validateEnvironmentCamera,
  verifyEnvironmentPackage,
  type EnvironmentPackage,
} from '../environment-package';
import {
  createEnvironmentFixture,
  environmentFileResolver,
  fixtureGLB,
  roomScenarioWithRouteBarrier,
  withEnvironmentApproachObstacles,
} from '../environment-package-fixtures';
import { validateRoomInteraction } from '../room-interaction';
import { parseGLB } from '../../room/glb';
import { createRoomInteractionFixtures } from '../room-interaction-fixtures';

let passed = 0;
let failed = 0;
function assert(condition: boolean, message: string): void {
  if (condition) { passed++; console.log(`  ✓ ${message}`); }
  else { failed++; console.error(`  ✗ ${message}`); }
}

async function rejects(action: () => unknown | Promise<unknown>, message: string): Promise<void> {
  try { await action(); assert(false, message); }
  catch (error) { assert(error instanceof Error && error.message.length > 0, message); }
}

async function digest(bytes: Uint8Array): Promise<string> {
  const value = await globalThis.crypto.subtle.digest('SHA-256', bytes.slice());
  return Array.from(new Uint8Array(value), item => item.toString(16).padStart(2, '0')).join('');
}

function packGLB(gltf: Record<string, unknown>): Uint8Array {
  const original = fixtureGLB([{ name: 'placeholder' }]);
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = (json.byteLength + 3) & ~3;
  const originalBinLength = new DataView(original.buffer, original.byteOffset + 12, 4).getUint32(0, true);
  const binLength = new DataView(original.buffer, original.byteOffset + 20 + originalBinLength, 4).getUint32(0, true);
  const binaryBytes = original.slice(28 + originalBinLength, 28 + originalBinLength + binLength);
  const total = 28 + jsonLength + binaryBytes.byteLength;
  const output = new Uint8Array(total);
  const view = new DataView(output.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true); view.setUint32(16, 0x4e4f534a, true);
  output.set(json, 20); output.fill(0x20, 20 + json.byteLength, 20 + jsonLength);
  view.setUint32(20 + jsonLength, binaryBytes.byteLength, true); view.setUint32(24 + jsonLength, 0x004e4942, true);
  output.set(binaryBytes, 28 + jsonLength);
  return output;
}

async function fixtureWithVisual(visual: Uint8Array, revision = 1) {
  const fixture = await createEnvironmentFixture(revision);
  fixture.files['visual.glb'] = visual;
  fixture.environmentPackage.visual.sha256 = await digest(visual);
  return fixture;
}

console.log('[1] 环境字节、变换、碰撞代理与稳定身份');
const first = await createEnvironmentFixture(1);
let reads = 0;
const verified = await verifyEnvironmentPackage(first.environmentPackage, uri => { reads++; return environmentFileResolver(first.files)(uri); });
assert(verified.filesVerified && reads === 2, '两个真实 GLB 各读取一次并完成 SHA-256 验证');
assert(verified.collision.boxCount === 3 && verified.sourceColliders.length === 3, '提取 floor/back_wall/display_column 三个 Atlas 碰撞盒');
assert(JSON.stringify(environmentVisualWorldBounds(verified).min) === JSON.stringify([-2, -0.2, -1.5]), '视觉世界包围盒保持米制，不走机器人 1.2m 归一化');
assert(environmentColliderObbs(verified).every(box => box.halfExtents.x > 0 && box.halfExtents.y > 0 && box.halfExtents.z > 0), '碰撞盒转换为非退化 OBB');
const floor = environmentToRoomObstacles(verified).find(obstacle => obstacle.id === 'floor')!;
assert(JSON.stringify(floor.bounds.min) === JSON.stringify([-2, -0.2, -1]) && JSON.stringify(floor.bounds.max) === JSON.stringify([2.5, 0, 3]), '障碍上下界正确、地面顶面为 Y=0 且与房间 support 等价');
const metadata = environmentSceneMetadata(verified, first.layout);
assert(metadata.schema === ENVIRONMENT_SCENE_METADATA_SCHEMA && metadata.visualOnly && metadata.collisionSemantics === 'coarse-obb-proxy', 'SceneSpec 元数据扩展保持 visual-only 与粗代理语义');

console.log('[2] 环境尺度、原点、旋转与重力声明');
{
  const transformed = structuredClone(first.environmentPackage);
  transformed.transform.scale = 2;
  transformed.transform.origin = [1, 2, 3];
  transformed.transform.quaternion = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
  const result = await verifyEnvironmentPackage(transformed, environmentFileResolver(first.files));
  const wall = result.worldColliders.find(collider => collider.id === 'back_wall')!;
  assert(Math.abs(wall.center[0] - -1.8) < 1e-9 && Math.abs(wall.center[1] - 5) < 1e-9 && Math.abs(wall.center[2] - 3) < 1e-9, 'scale→rotation→origin 正确作用于碰撞盒中心');
  assert(Math.abs(wall.halfExtents[0] - 4) < 1e-9 && Math.abs(wall.halfExtents[1] - 3) < 1e-9 && Math.abs(wall.halfExtents[2] - 0.2) < 1e-9, '均匀尺度作用于 OBB 局部半尺寸，轴由四元数旋转');
  assert(result.package.transform.gravity[1] === -9.81, '重力只作为显式声明，不被静默重写');
}

console.log('[3] 背景换版保留机器人、家具与编辑历史');
{
  const second = await createEnvironmentFixture(2);
  const replaced = replaceEnvironmentBackground(first.environmentPackage, second.environmentPackage, first.layout);
  assert(replaced.package.revision === 2 && replaced.layout.revision === 2, '背景与布局版本同步前进');
  assert(JSON.stringify(replaced.layout.instances) === JSON.stringify(first.layout.instances), '换版后所有实例身份、版本与位姿保持不变');
  assert(JSON.stringify(replaced.layout.edits) === JSON.stringify(first.layout.edits) && replaced.continuity.changedInstanceIds.length === 0, '编辑历史完整保留且报告零实例漂移');
  const wrong = structuredClone(second.environmentPackage); wrong.revision = 3;
  await rejects(() => replaceEnvironmentBackground(first.environmentPackage, wrong, first.layout), '跳版本背景替换被拒绝');
  const gravity = structuredClone(second.environmentPackage); gravity.transform.gravity = [0, -1, 0];
  await rejects(() => replaceEnvironmentBackground(first.environmentPackage, gravity, first.layout), '换版改变重力方向被拒绝');
  const identity = structuredClone(second.environmentPackage); identity.environmentId = 'other-room';
  await rejects(() => replaceEnvironmentBackground(first.environmentPackage, identity, first.layout), '跨环境背景替换被拒绝');
  const drifted = structuredClone(first.layout); drifted.instances[0].position = [1, 0, 0];
  const result = replaceEnvironmentBackground(first.environmentPackage, second.environmentPackage, drifted);
  assert(JSON.stringify(result.layout.instances[0].position) === JSON.stringify([1, 0, 0]), '已提交布局移动被如实保留，不偷偷回滚');
}

console.log('[4] 同一粗碰撞代理重新参与房间接近验收');
{
  const scenario = withEnvironmentApproachObstacles(roomScenarioWithRouteBarrier(), environmentToRoomObstacles(verified));
  const blocked = validateRoomInteraction(scenario);
  assert(!blocked.success && JSON.stringify(blocked.checks.filter(check => !check.passed).map(check => check.stage)) === JSON.stringify(['approach']), `环境碰撞盒中的路线障碍只在 approach 阶段失败；实际 ${JSON.stringify({ failures: blocked.failures, status: blocked.status })}`);
  assert(blocked.failures.some(issue => issue.obstacleId === 'route_barrier' && issue.positionKind === 'base-sample'), '失败证据保留具体环境障碍 ID 与基座采样位置');
  const clear = cloneWithoutRouteBarrier(scenario);
  const passedResult = validateRoomInteraction(clear);
  assert(passedResult.success && passedResult.scope === 'kinematic-layout', '移除路线障碍后同一环境包恢复运动学通过');

  const colliderFixture = await createEnvironmentFixture(1);
  const colliderBytes = fixtureGLB([{ name: 'atlas_route_box', translation: [0.06, 0.125, 1.6], scale: [0.3, 0.25, 0.3] }]);
  colliderFixture.files['colliders.glb'] = colliderBytes;
  colliderFixture.environmentPackage.colliders.sha256 = await digest(colliderBytes);
  const colliderVerified = await verifyEnvironmentPackage(colliderFixture.environmentPackage, environmentFileResolver(colliderFixture.files));
  const colliderBlocked = validateRoomInteraction(withEnvironmentApproachObstacles(createRoomInteractionFixtures()[0], environmentToRoomObstacles(colliderVerified)));
  assert(!colliderBlocked.success && colliderBlocked.failures.some(issue => issue.obstacleId === 'atlas_route_box'), 'Atlas collider GLB 自身的盒子能阻塞 approach，不依赖注入 route_barrier');

  const mismatchedFloor = structuredClone(floor); mismatchedFloor.bounds.max[2] = 4;
  await rejects(() => withEnvironmentApproachObstacles(createRoomInteractionFixtures()[0], [mismatchedFloor]), '地面碰撞盒与 support 不等价时拒绝静默丢弃');
}

function cloneWithoutRouteBarrier(input: ReturnType<typeof roomScenarioWithRouteBarrier>) {
  const result = structuredClone(input);
  result.obstacles = result.obstacles.filter(obstacle => obstacle.id !== 'route_barrier');
  return result;
}

console.log('[5] 环境包 fail-closed 边界');
{
  const invalid = structuredClone(first.environmentPackage);
  invalid.visual.uri = '%252e%252e%252fsecret.glb';
  await rejects(() => verifyEnvironmentPackage(invalid, environmentFileResolver(first.files)), '双重编码路径穿越被拒绝');
  const absolute = structuredClone(first.environmentPackage); absolute.visual.uri = '%2Fetc%2Fpasswd';
  await rejects(() => verifyEnvironmentPackage(absolute, environmentFileResolver(first.files)), '编码绝对路径被拒绝');
  const scheme = structuredClone(first.environmentPackage); scheme.visual.uri = 'https%3A%2F%2Fexample.com%2Fvisual.glb';
  await rejects(() => verifyEnvironmentPackage(scheme, environmentFileResolver(first.files)), '编码远端 URL 被拒绝');
  const signed = structuredClone(first.environmentPackage); signed.visual.uri = 'visual.glb?sig=secret';
  await rejects(() => verifyEnvironmentPackage(signed, environmentFileResolver(first.files)), '签名查询参数不能进入持久文件引用');
  const notVisual = structuredClone(first.environmentPackage) as unknown as Record<string, unknown>;
  (notVisual.source as Record<string, unknown>).visualOnly = false;
  await rejects(() => verifyEnvironmentPackage(notVisual, environmentFileResolver(first.files)), '生成环境不得升级为工程可执行资产');
  const shared = structuredClone(first.environmentPackage); shared.colliders.assetId = 'same'; shared.visual.assetId = 'same';
  await rejects(() => verifyEnvironmentPackage(shared, environmentFileResolver(first.files)), '视觉与碰撞文件不得共用资产身份');
  const sharedBytes = structuredClone(first.environmentPackage); sharedBytes.colliders.sha256 = sharedBytes.visual.sha256;
  await rejects(() => verifyEnvironmentPackage(sharedBytes, environmentFileResolver(first.files)), '视觉与碰撞文件不得复用同一字节哈希');
  const incompleteEdit = structuredClone(first.layout); delete (incompleteEdit.edits[0] as Partial<typeof incompleteEdit.edits[0]>).before;
  await rejects(() => environmentSceneMetadata(verified, incompleteEdit), '编辑记录缺少 before/after 被拒绝');
  const secret = structuredClone(first.environmentPackage) as EnvironmentPackage & { apiKey?: string }; secret.apiKey = 'not-a-real-key';
  await rejects(() => verifyEnvironmentPackage(secret, environmentFileResolver(first.files)), '持久包拒绝密钥字段');
  await rejects(() => verifyEnvironmentPackage(first.environmentPackage, () => { throw new Error('missing'); }), '缺文件明确失败');
  const badHash = structuredClone(first.environmentPackage); badHash.visual.sha256 = '0'.repeat(64);
  await rejects(() => verifyEnvironmentPackage(badHash, environmentFileResolver(first.files)), '真实字节哈希不符明确失败');

  const tamperedBounds = structuredClone(parseGLB(first.files['visual.glb']).gltf) as Record<string, unknown> & { accessors: Array<Record<string, unknown>> };
  tamperedBounds.accessors[0].min = [-0.01, -0.01, -0.01];
  tamperedBounds.accessors[0].max = [0.01, 0.01, 0.01];
  const tamperedBytes = packGLB(tamperedBounds);
  const tamperedFixture = await fixtureWithVisual(tamperedBytes);
  await rejects(() => verifyEnvironmentPackage(tamperedFixture.environmentPackage, environmentFileResolver(tamperedFixture.files)), '哈希匹配但 POSITION min/max 与真实顶点不符仍被拒绝');
}

console.log('[6] GLB 节点、碰撞形状与方向约束');
{
  const malformed = first.files['visual.glb'].slice(); malformed[0] = 0;
  const fixture = await fixtureWithVisual(malformed);
  await rejects(() => verifyEnvironmentPackage(fixture.environmentPackage, environmentFileResolver(fixture.files)), '坏 GLB magic 被拒绝');

  const original = parseGLB(first.files['colliders.glb']).gltf;
  const tilted = structuredClone(original) as Record<string, unknown> & { nodes: Array<Record<string, unknown>> };
  tilted.nodes[0].rotation = [Math.sin(0.1), 0, 0, Math.cos(0.1)];
  const tiltedBytes = packGLB(tilted);
  const tiltedFixture = await createEnvironmentFixture(1);
  tiltedFixture.files['colliders.glb'] = tiltedBytes; tiltedFixture.environmentPackage.colliders.sha256 = await digest(tiltedBytes);
  await rejects(() => verifyEnvironmentPackage(tiltedFixture.environmentPackage, environmentFileResolver(tiltedFixture.files)), '非竖直或非纯 Y 轴碰撞盒被拒绝');

  const nonCube = structuredClone(original) as Record<string, unknown> & { accessors: Array<Record<string, unknown>> };
  nonCube.accessors[0].max = [1, 0.5, 0.5];
  const nonCubeBytes = packGLB(nonCube);
  const nonCubeFixture = await createEnvironmentFixture(1);
  nonCubeFixture.files['colliders.glb'] = nonCubeBytes; nonCubeFixture.environmentPackage.colliders.sha256 = await digest(nonCubeBytes);
  await rejects(() => verifyEnvironmentPackage(nonCubeFixture.environmentPackage, environmentFileResolver(nonCubeFixture.files)), 'Atlas 共享碰撞 mesh 必须为立方体');

  const unreachable = structuredClone(original) as Record<string, unknown> & { scenes: Array<{ nodes: number[] }> };
  unreachable.scenes[0].nodes = [0];
  const unreachableBytes = packGLB(unreachable);
  const unreachableFixture = await createEnvironmentFixture(1);
  unreachableFixture.files['colliders.glb'] = unreachableBytes; unreachableFixture.environmentPackage.colliders.sha256 = await digest(unreachableBytes);
  await rejects(() => verifyEnvironmentPackage(unreachableFixture.environmentPackage, environmentFileResolver(unreachableFixture.files)), '默认场景不可达碰撞节点被拒绝');

  const multiParent = structuredClone(original) as Record<string, unknown> & { nodes: Array<Record<string, unknown>>; scenes: Array<{ nodes: number[] }> };
  multiParent.scenes[0].nodes = [0, 1];
  multiParent.nodes[0].children = [1];
  const multiBytes = packGLB(multiParent);
  const multiFixture = await createEnvironmentFixture(1);
  multiFixture.files['colliders.glb'] = multiBytes; multiFixture.environmentPackage.colliders.sha256 = await digest(multiBytes);
  await rejects(() => verifyEnvironmentPackage(multiFixture.environmentPackage, environmentFileResolver(multiFixture.files)), '碰撞节点多父结构被拒绝');

  const duplicate = fixtureGLB([{ name: 'same' }, { name: 'same' }]);
  const duplicateFixture = await fixtureWithVisual(duplicate);
  await rejects(() => verifyEnvironmentPackage(duplicateFixture.environmentPackage, environmentFileResolver(duplicateFixture.files)), '重复节点身份被拒绝');

  const secret = structuredClone(original) as Record<string, unknown> & { extras?: Record<string, unknown> };
  secret.extras = { apiKey: 'not-a-real-key' };
  const secretBytes = packGLB(secret);
  const secretFixture = await createEnvironmentFixture(1);
  secretFixture.files['colliders.glb'] = secretBytes; secretFixture.environmentPackage.colliders.sha256 = await digest(secretBytes);
  await rejects(() => verifyEnvironmentPackage(secretFixture.environmentPackage, environmentFileResolver(secretFixture.files)), 'GLB 内密钥字段被拒绝');
}

console.log('[7] 固定相机与字节快照');
{
  const camera = validateEnvironmentCamera({ position: [4, 3, 5], target: [0, 0.8, 0], up: [0, 1, 0], verticalFovDegrees: 40, resolution: [640, 360] });
  assert(camera.resolution[0] === 640 && camera.position[0] === 4, '固定相机通过校验并保留参数');
  await rejects(() => validateEnvironmentCamera({ position: [0, 0, 0], target: [0, 0, 1], up: [0, 0, 1], verticalFovDegrees: 40, resolution: [640, 360] }), '上方向与视线共线的相机被拒绝');
  const mutable = first.files['visual.glb'].slice();
  const snapshot = await verifyEnvironmentPackage(first.environmentPackage, uri => uri === 'visual.glb' ? mutable : environmentFileResolver(first.files)(uri));
  mutable.fill(0);
  assert(snapshot.visual.byteLength === first.files['visual.glb'].byteLength && snapshot.filesVerified, '校验使用复制字节快照，调用后修改原数组不影响结果');
}

console.log(`environment-package: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

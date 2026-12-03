import * as THREE from 'three';
import { createHash } from 'node:crypto';
import realFrames from '../../../demo/antara_space_transition_frames.json';
import {
  ROOM_COORDINATE_CONTRACT,
  ROOM_PROJECTION_SCHEMA,
  applyRoomPose,
  buildRoomProjectionReport,
  loadRoomPackage,
  roomCameraSpec,
  roomSampleIndices,
  safeRoomPath,
  type RoomFrames,
  type RoomPackageFile,
} from '../room-package';

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
  }
}

function close(a: number, b: number, tolerance = 1e-9): boolean {
  return Math.abs(a - b) <= tolerance;
}

function buildGLB(json: unknown): ArrayBuffer {
  const payload = new TextEncoder().encode(JSON.stringify(json));
  const length = Math.ceil(payload.length / 4) * 4;
  const buffer = new ArrayBuffer(12 + 8 + length);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, buffer.byteLength, true);
  view.setUint32(12, length, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buffer, 20, length).fill(0x20);
  new Uint8Array(buffer, 20, length).set(payload);
  return buffer;
}

function jsonFile(path: string, value: unknown): RoomPackageFile {
  return { name: path.split('/')[path.split('/').length - 1], path, bytes: new TextEncoder().encode(JSON.stringify(value)).buffer };
}

function makeFrames(): RoomFrames {
  const poses = Array.from({ length: 6 }, (_, i) => ({
    i,
    tVideo: i / 2,
    tSim: i * 5,
    activeStep: i >= 4 ? 1 : 0,
    poses: [{ id: 'chair', x: 1 + i * 0.1, z: 2, yaw: i >= 4 ? Math.PI / 2 : 0, state: i ? 'moving' : 'base' }],
  }));
  return {
    schema: 'antara.transition.frames/1.0',
    source: { sceneHash: 'sha256:fixture', sceneHashVerified: true },
    room: { width: 4.6, depth: 4.4, ceilingHeight: 2.7 },
    walls: [{ id: 'w_S', x: 2.3, z: 0, yaw: 0, length: 4.6, thickness: 0.1 }],
    openings: [],
    assets: [{ id: 'chair', footprint: { width: 1, depth: 0.8, height: 0.5 }, base: { x: 1, z: 2, yaw: 0 } }],
    steps: [{
      index: 0,
      assetId: 'chair',
      t0: 0,
      t1: 10,
      from: { x: 1, z: 2, yaw: 0 },
      to: { x: 2, z: 2, yaw: Math.PI / 2 },
      verts: [{ time: 0, x: 1, z: 2 }, { time: 10, x: 2, z: 2 }],
    }],
    timeline: { fps: 2, frameCount: 6, durationVideo: 3, durationSim: 15, timeScale: 5 },
    frames: poses,
  };
}

function makePackage(options: { external?: boolean; extraRoot?: string; nestedEnvironment?: boolean } = {}) {
  const frames = makeFrames();
  const rootNames = options.extraRoot ? ['chair', options.extraRoot] : ['chair'];
  const nodes: Array<Record<string, unknown>> = rootNames.map(name => ({ name, mesh: 0 }));
  if (options.nestedEnvironment) {
    nodes[0].children = [nodes.length];
    nodes.push({ name: 'floor', mesh: 0 });
  }
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: rootNames.map((_, index) => index) }],
    nodes,
    meshes: [{ primitives: [] }],
    ...(options.external ? { images: [{ uri: 'textures/chair.png' }] } : {}),
  };
  const glbBytes = buildGLB(gltf);
  const glbSha256 = createHash('sha256').update(Buffer.from(glbBytes)).digest('hex');
  const sidecar = {
    schema: 'deform.assets/1.1',
    visualOnly: true,
    contentScope: 'furniture-only',
    coordinateContract: ROOM_COORDINATE_CONTRACT,
    glb: 'chair.glb',
    glbSha256,
    assets: [{ id: 'chair', node: 'chair', visualOnly: true, footprint: { width: 1, depth: 0.8, height: 0.5 } }],
  };
  const files: RoomPackageFile[] = [
    jsonFile('pkg/frames.json', frames),
    jsonFile('pkg/deform_assets.json', sidecar),
    { name: 'chair.glb', path: 'pkg/chair.glb', bytes: glbBytes },
  ];
  if (options.external) files.push({ name: 'chair.png', path: 'pkg/textures/chair.png', bytes: new Uint8Array([1, 2, 3]).buffer });
  return { frames, sidecar, files, gltf };
}

async function rejects(files: RoomPackageFile[], pattern: RegExp, message: string): Promise<void> {
  try {
    await loadRoomPackage(files);
    assert(false, message);
  } catch (error) {
    assert(pattern.test((error as Error).message), message);
  }
}

const valid = makePackage({ external: true });
const loaded = await loadRoomPackage(valid.files);
assert(loaded.glbPath === 'pkg/chair.glb', '嵌套 sidecar 定位 GLB');
assert(loaded.dependencies.length === 1 && loaded.dependencies[0] === 'pkg/textures/chair.png', '外部贴图解析为包内规范路径');
assert(loaded.frames.assets[0].id === 'chair', 'frames 家具身份保留');

await rejects(valid.files.filter(file => !file.path.endsWith('frames.json')), /恰好包含一个 frames/, '缺少 frames 显式失败');
await rejects([...valid.files, jsonFile('pkg/frames-copy.json', valid.frames)], /恰好包含一个 frames/, '重复 frames 显式失败');
await rejects(valid.files.filter(file => !file.path.endsWith('deform_assets.json')), /恰好包含一个 deform.assets/, '缺少 sidecar 显式失败');
await rejects(valid.files.filter(file => !file.path.endsWith('chair.glb')), /缺少 sidecar 指定的 GLB/, '缺少 GLB 显式失败');
await rejects(valid.files.filter(file => !file.path.endsWith('chair.png')), /缺少 GLB 依赖/, '缺少外部贴图显式失败');

const wrongHash = structuredClone(valid);
wrongHash.sidecar.glbSha256 = '0'.repeat(64);
await rejects(wrongHash.files.map(file => file.path.endsWith('deform_assets.json') ? jsonFile(file.path, wrongHash.sidecar) : file), /SHA-256/, 'GLB 哈希不匹配显式失败');

const wrongRoot = makePackage({ extraRoot: 'floor' });
await rejects(wrongRoot.files, /根集合与 sidecar 不精确一致/, '额外环境根显式失败');
const nestedEnvironment = makePackage({ nestedEnvironment: true });
await rejects(nestedEnvironment.files, /重复房间环境节点/, '家具内嵌环境节点显式失败');

const wrongIdentity = structuredClone(valid);
wrongIdentity.sidecar.assets[0].node = 'other';
await rejects(wrongIdentity.files.map(file => file.path.endsWith('deform_assets.json') ? jsonFile(file.path, wrongIdentity.sidecar) : file), /节点或尺寸不匹配/, 'sidecar 节点身份不匹配显式失败');

const badFrame = structuredClone(valid);
badFrame.frames.frames[2].i = 9;
await rejects(badFrame.files.map(file => file.path.endsWith('frames.json') ? jsonFile(file.path, badFrame.frames) : file), /第 2 帧身份/, '错误帧号显式失败');
const badTime = structuredClone(valid);
badTime.frames.frames[2].tVideo = 2;
await rejects(badTime.files.map(file => file.path.endsWith('frames.json') ? jsonFile(file.path, badTime.frames) : file), /第 2 帧身份/, '错误帧时间显式失败');

const unsafePath = structuredClone(valid);
unsafePath.sidecar.glb = '../chair.glb';
await rejects(unsafePath.files.map(file => file.path.endsWith('deform_assets.json') ? jsonFile(file.path, unsafePath.sidecar) : file), /GLB 文件名无效/, 'sidecar 路径穿越显式失败');
const secret = structuredClone(valid);
(secret.sidecar as Record<string, unknown>).provider = { apiKey: 'must-not-persist' };
await rejects(secret.files.map(file => file.path.endsWith('deform_assets.json') ? jsonFile(file.path, secret.sidecar) : file), /密钥或签名 URL/, 'sidecar 密钥字段显式失败');

assert(safeRoomPath('textures/a.png') === 'textures/a.png', '安全相对路径接受');
assert(safeRoomPath('textures/../a.png') === null && safeRoomPath('/tmp/a.png') === null
  && safeRoomPath('textures\\a.png') === null, '绝对路径、反斜杠与 .. 拒绝');

const samples = roomSampleIndices(valid.frames);
assert(samples.join(',') === '0,2,4,5', '采样覆盖首帧、中帧、尾帧与 step 边界');
const camera = roomCameraSpec(valid.frames);
assert(camera.positionAntara[0] === 2.3 && camera.positionAntara[1] === 4 && camera.positionAntara[2] === -2.9, '相机按 Rx(+90°) 逆变换到 Antara 坐标');
assert(close(camera.verticalFovDegrees, 2 * Math.atan(Math.tan(Math.atan(36 / 56)) / (1280 / 720)) * 180 / Math.PI), '垂直 FOV 由 28mm/36mm 与画幅推导');

const root = new THREE.Group();
root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.5, 0.8)));
applyRoomPose(root, { id: 'chair', x: 1, z: 2, yaw: 0 });
assert(root.position.toArray().join(',') === '1,0,2', '家具位姿写入独立 Three 根');
const report = buildRoomProjectionReport(valid.frames, new Map([['chair', root]]));
assert(report.schema === ROOM_PROJECTION_SCHEMA && report.visualOnly && report.engine === 'web-three', '投影报告声明视觉专用 schema');
assert(report.assetIds.join(',') === 'chair' && report.sampleIndices.join(',') === samples.join(','), '投影报告身份与采样索引一致');
const firstAsset = report.samples[0].assets[0];
assert(close(firstAsset.worldBoundsAntara.min[0], 0.5, 1e-6) && close(firstAsset.worldBoundsAntara.max[2], 2.4, 1e-6), '投影报告输出 Antara 世界 AABB');
assert(firstAsset.screenBounds.min.every(value => Number.isFinite(value)) && firstAsset.screenBounds.max.every(value => Number.isFinite(value)), '投影报告输出有限归一化屏幕 AABB');

const realSidecar = {
  schema: 'deform.assets/1.0',
  visualOnly: true,
  contentScope: 'furniture-only',
  coordinateContract: ROOM_COORDINATE_CONTRACT,
  glb: 'furniture.glb',
  glbSha256: '',
  assets: realFrames.assets.map(asset => ({
    id: asset.id,
    node: asset.id,
    visualOnly: true,
    footprint: asset.footprint,
  })),
};
const realNodes = realFrames.assets.map(asset => ({ name: asset.id, mesh: 0 }));
const realBytes = buildGLB({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: realNodes.map((_, index) => index) }], nodes: realNodes, meshes: [{ primitives: [] }] });
realSidecar.glbSha256 = createHash('sha256').update(Buffer.from(realBytes)).digest('hex');
const realLoaded = await loadRoomPackage([
  jsonFile('frames.json', realFrames),
  jsonFile('sidecar.json', realSidecar),
  { name: 'furniture.glb', path: 'furniture.glb', bytes: realBytes },
]);
assert(realLoaded.frames.frames.length === 576 && realLoaded.sidecar.assets.length === 7, '真实 576 帧 / 7 家具 fixture 通过包契约');
const realSamples = roomSampleIndices(realLoaded.frames);
const requiredSamples = new Set<number>([0, Math.floor((576 - 1) / 2), 575]);
for (const step of realLoaded.frames.steps) {
  for (const time of [step.t0, step.t1]) {
    requiredSamples.add(Math.round(time / realLoaded.frames.timeline.timeScale * realLoaded.frames.timeline.fps));
  }
}
assert([...requiredSamples].every(index => realSamples.includes(index)), '真实 fixture 首中尾与每个 step 边界均进入投影采样');

console.log(`\n房间包契约测试：${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);

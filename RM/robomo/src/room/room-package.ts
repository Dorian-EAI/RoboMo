import * as THREE from 'three';
import { parseGLB } from './glb';

export const ROOM_FRAMES_SCHEMA = 'antara.transition.frames/1.0';
export const ROOM_SIDECAR_SCHEMAS = new Set(['deform.assets/1.0', 'deform.assets/1.1']);
export const ROOM_COORDINATE_CONTRACT = 'antara.floor-xz-y-up.to-blender.xy-z-up.rx90.v1';
export const ROOM_PROJECTION_SCHEMA = 'robomo.room-preview.projection/1.0';

export type Vec3 = [number, number, number];

export interface RoomPose {
  id: string;
  x: number;
  z: number;
  yaw: number;
  state?: string;
}

export interface RoomFrame {
  i: number;
  tVideo: number;
  tSim: number;
  activeStep: number;
  activeLabel?: string;
  poses: RoomPose[];
}

export interface RoomStep {
  index: number;
  assetId: string;
  t0: number;
  t1: number;
  from: { x: number; z: number; yaw: number };
  to: { x: number; z: number; yaw: number };
  verts?: Array<{ time: number; x: number; z: number }>;
}

export interface RoomFrames {
  schema: typeof ROOM_FRAMES_SCHEMA;
  source: { sceneHash: string; sceneHashVerified: true };
  room: { width: number; depth: number; ceilingHeight?: number; name?: string };
  walls: Array<{ id: string; x: number; z: number; yaw: number; length: number; thickness?: number }>;
  openings: Array<{ id?: string; wall: string; x: number; width: number; height?: number; sill?: number }>;
  assets: Array<{
    id: string;
    name?: string;
    footprint: { width: number; depth: number; height: number };
    base: { x: number; z: number; yaw: number };
  }>;
  steps: RoomStep[];
  timeline: { fps: number; frameCount: number; durationVideo: number; durationSim: number; timeScale: number };
  frames: RoomFrame[];
}

export interface RoomSidecarAsset {
  id: string;
  node: string;
  footprint: { width: number; depth: number; height: number };
  visualOnly: boolean;
}

export interface RoomSidecar {
  schema: 'deform.assets/1.0' | 'deform.assets/1.1';
  visualOnly: true;
  contentScope: 'furniture-only';
  coordinateContract: typeof ROOM_COORDINATE_CONTRACT;
  glb: string;
  glbSha256: string;
  assets: RoomSidecarAsset[];
  [key: string]: unknown;
}

export interface RoomPackageFile {
  name: string;
  path: string;
  bytes: ArrayBuffer;
}

export interface RoomPackage {
  frames: RoomFrames;
  sidecar: RoomSidecar;
  glbPath: string;
  glb: ArrayBuffer;
  gltf: Record<string, unknown>;
  files: Map<string, RoomPackageFile>;
  dependencies: string[];
  inputFiles: RoomPackageFile[];
}

export interface RoomCameraSpec {
  positionAntara: Vec3;
  targetAntara: Vec3;
  up: Vec3;
  lensMm: number;
  sensorWidthMm: number;
  width: number;
  height: number;
  verticalFovDegrees: number;
}

export interface ProjectedAsset {
  id: string;
  pose: { x: number; z: number; yaw: number };
  worldBoundsAntara: { min: Vec3; max: Vec3 };
  screenBounds: { min: [number, number]; max: [number, number] };
}

export interface RoomProjectionSample {
  i: number;
  tVideo: number;
  activeStep: number;
  assets: ProjectedAsset[];
}

export interface RoomProjectionReport {
  schema: typeof ROOM_PROJECTION_SCHEMA;
  visualOnly: true;
  engine: 'web-three';
  coordinateContract: typeof ROOM_COORDINATE_CONTRACT;
  camera: RoomCameraSpec;
  assetIds: string[];
  sampleIndices: number[];
  samples: RoomProjectionSample[];
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const positive = (value: unknown): value is number => finite(value) && value > 0;

const vector = (value: unknown, length = 3, allowZero = true): value is number[] =>
  Array.isArray(value) && value.length === length && value.every(v => finite(v) && (allowZero || v > 0));

const pose = (value: unknown): value is { x: number; z: number; yaw: number } =>
  record(value) && finite(value.x) && finite(value.z) && finite(value.yaw);

const footprint = (value: unknown): value is { width: number; depth: number; height: number } =>
  record(value) && positive(value.width) && positive(value.depth) && positive(value.height);

const uniqueStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every(v => typeof v === 'string' && v.length > 0)
  && new Set(value).size === value.length;

export function safeRoomPath(value: string): string | null {
  if (!value || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return null;
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  return parts.join('/');
}

function resolveRoomPath(baseFile: string, uri: string): string {
  let decoded: string;
  try { decoded = decodeURIComponent(uri); } catch { throw new Error(`GLB 依赖 URI 编码无效：${uri}`); }
  if (decoded.startsWith('data:')) throw new Error('内嵌 data URI 不应作为外部文件依赖');
  if (/^[A-Za-z][A-Za-z\d+.-]*:/.test(decoded) || decoded.startsWith('/')) {
    throw new Error(`GLB 依赖只允许包内相对路径：${uri}`);
  }
  const clean = safeRoomPath(decoded);
  if (!clean) throw new Error(`GLB 依赖路径无效：${uri}`);
  const baseParts = baseFile.split('/').slice(0, -1);
  const resolved = safeRoomPath([...baseParts, ...clean.split('/')].join('/'));
  if (!resolved) throw new Error(`GLB 依赖越界：${uri}`);
  return resolved;
}

function noSecrets(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(noSecrets);
  if (!record(value)) return true;
  const forbidden = new Set(['apikey', 'authorization', 'modelurl', 'signedurl', 'downloadurl', 'token']);
  return Object.entries(value).every(([key, item]) =>
    !forbidden.has(key.toLowerCase().replace(/[_-]/g, '')) && noSecrets(item));
}

function validateFrames(value: unknown): RoomFrames {
  if (!record(value) || value.schema !== ROOM_FRAMES_SCHEMA) throw new Error('缺少或错误的 frames/1.0');
  if (!record(value.source) || typeof value.source.sceneHash !== 'string' || !value.source.sceneHash
    || value.source.sceneHashVerified !== true) throw new Error('frames 来源哈希未声明或未验证');
  if (!record(value.room) || !positive(value.room.width) || !positive(value.room.depth)
    || (value.room.ceilingHeight !== undefined && !positive(value.room.ceilingHeight))) {
    throw new Error('frames 房间尺寸无效');
  }
  if (!Array.isArray(value.walls) || !value.walls.length || !value.walls.every(wall =>
    record(wall) && typeof wall.id === 'string' && wall.id.length > 0 && finite(wall.x) && finite(wall.z)
    && finite(wall.yaw) && positive(wall.length)
    && (wall.thickness === undefined || positive(wall.thickness)))) {
    throw new Error('frames 墙体无效');
  }
  if (!Array.isArray(value.openings) || !value.openings.every(opening =>
    record(opening) && typeof opening.wall === 'string' && finite(opening.x) && positive(opening.width))) {
    throw new Error('frames 门洞无效');
  }
  if (!Array.isArray(value.assets) || !value.assets.length || !value.assets.every(asset =>
    record(asset) && typeof asset.id === 'string' && asset.id.length > 0 && footprint(asset.footprint)
    && pose(asset.base)) || new Set(value.assets.map(a => a.id)).size !== value.assets.length) {
    throw new Error('frames 家具身份、尺寸或基准位姿无效');
  }
  const assetIds = new Set(value.assets.map(a => a.id));
  if (!Array.isArray(value.steps) || !value.steps.every((step, index) =>
    record(step) && step.index === index && typeof step.assetId === 'string' && assetIds.has(step.assetId)
    && finite(step.t0) && finite(step.t1) && step.t1 >= step.t0 && pose(step.from) && pose(step.to)
    && (step.verts === undefined || (Array.isArray(step.verts) && step.verts.length > 0
      && step.verts.every(v => record(v) && finite(v.time) && finite(v.x) && finite(v.z))
      && step.verts.every((v, i, all) => i === 0 || v.time > all[i - 1].time))))) {
    throw new Error('frames 步进轨迹无效');
  }
  const timeline = value.timeline;
  if (!record(timeline)) throw new Error('frames 时间线无效');
  const fps = timeline.fps;
  const frameCount = timeline.frameCount;
  if (!Number.isInteger(fps) || !positive(fps)
    || !Number.isInteger(frameCount) || !positive(frameCount)
    || !positive(timeline.durationVideo) || !positive(timeline.durationSim) || !positive(timeline.timeScale)
    || Math.abs(timeline.durationVideo - frameCount / fps) > 1e-6
    || Math.abs(timeline.durationSim / timeline.durationVideo - timeline.timeScale) > 1e-4) {
    throw new Error('frames 时间线无效');
  }
  if (!Array.isArray(value.frames) || value.frames.length !== frameCount) {
    throw new Error('frames 帧数与时间线不一致');
  }
  const expectedIds = value.assets.map(a => a.id);
  value.frames.forEach((frame, index) => {
    if (!record(frame) || frame.i !== index || !finite(frame.tVideo) || !finite(frame.tSim)
      || Math.abs(frame.tVideo - index / fps) > 1e-4 || !Number.isInteger(frame.activeStep)
      || !Array.isArray(frame.poses) || frame.poses.length !== expectedIds.length
      || frame.poses.some((item, poseIndex) => !record(item) || item.id !== expectedIds[poseIndex]
        || !finite(item.x) || !finite(item.z) || !finite(item.yaw))) {
      throw new Error(`frames 第 ${index} 帧身份、时间或位姿无效`);
    }
  });
  return value as unknown as RoomFrames;
}

function validateSidecar(value: unknown, frames: RoomFrames): RoomSidecar {
  if (!record(value) || !ROOM_SIDECAR_SCHEMAS.has(String(value.schema))) throw new Error('缺少或错误的 deform.assets sidecar');
  if (value.visualOnly !== true || value.contentScope !== 'furniture-only'
    || value.coordinateContract !== ROOM_COORDINATE_CONTRACT) {
    throw new Error('sidecar 不是 furniture-only 视觉包或坐标契约不符');
  }
  if (typeof value.glb !== 'string' || value.glb !== safeRoomPath(value.glb) || value.glb.includes('/')) {
    throw new Error('sidecar GLB 文件名无效');
  }
  if (typeof value.glbSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.glbSha256)) {
    throw new Error('sidecar GLB SHA-256 无效');
  }
  if (!noSecrets(value)) throw new Error('sidecar 含禁止的密钥或签名 URL 字段');
  if (!Array.isArray(value.assets) || value.assets.length !== frames.assets.length) {
    throw new Error('sidecar 家具数量与 frames 不一致');
  }
  value.assets.forEach((entry, index) => {
    const asset = frames.assets[index];
    if (!record(entry) || entry.id !== asset.id || entry.node !== asset.id || entry.visualOnly !== true
      || !footprint(entry.footprint)) {
      throw new Error(`sidecar 家具身份、节点或尺寸不匹配：${asset.id}`);
    }
    const entryFootprint = entry.footprint;
    if ((['width', 'depth', 'height'] as const).some(key =>
      Math.abs(entryFootprint[key] - asset.footprint[key]) > 1e-9)) {
      throw new Error(`sidecar 家具尺寸不匹配：${asset.id}`);
    }
  });
  return value as unknown as RoomSidecar;
}

function validateGLB(gltf: Record<string, unknown>, sidecar: RoomSidecar): void {
  const nodes = gltf.nodes;
  const scenes = gltf.scenes;
  const sceneIndex = gltf.scene ?? 0;
  const scene = Array.isArray(scenes) && Number.isInteger(sceneIndex) ? scenes[Number(sceneIndex)] : null;
  const roots = record(scene) ? scene.nodes : null;
  if (!Array.isArray(nodes) || !Array.isArray(roots) || !roots.length
    || roots.some(index => !Number.isInteger(index) || index < 0 || index >= nodes.length)) {
    throw new Error('GLB 场景根节点无效');
  }
  const rootNames = roots.map(index => record(nodes[index]) ? nodes[index].name : null);
  const expected = sidecar.assets.map(asset => asset.node);
  if (rootNames.length !== expected.length || new Set(rootNames).size !== rootNames.length
    || rootNames.some(name => !expected.includes(String(name)))) {
    throw new Error(`GLB 根集合与 sidecar 不精确一致：${rootNames.join(', ')}`);
  }
  const meshes = gltf.meshes;
  const environmentNodes = nodes.flatMap((node, index) => {
    if (!record(node) || typeof node.name !== 'string') return [];
    return node.name === 'floor' || /^wall(?:_|$)/i.test(node.name) ? [node.name] : [];
  });
  if (environmentNodes.length) throw new Error(`GLB 含重复房间环境节点：${environmentNodes.join(', ')}`);
  for (const rootIndex of roots) {
    const stack = [Number(rootIndex)];
    const seen = new Set<number>();
    let hasMesh = false;
    while (stack.length) {
      const index = stack.pop()!;
      if (seen.has(index)) continue;
      seen.add(index);
      const node = nodes[index];
      if (!record(node)) throw new Error('GLB 节点无效');
      if (Number.isInteger(node.mesh) && Array.isArray(meshes) && Number(node.mesh) >= 0
        && Number(node.mesh) < meshes.length) hasMesh = true;
      if (Array.isArray(node.children)) stack.push(...node.children.filter(Number.isInteger));
    }
    if (!hasMesh) throw new Error(`GLB 家具根没有可渲染 mesh：${rootNames[roots.indexOf(rootIndex)]}`);
  }
}

async function sha256(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

export async function loadRoomPackage(inputFiles: RoomPackageFile[]): Promise<RoomPackage> {
  const files = new Map<string, RoomPackageFile>();
  for (const file of inputFiles) {
    const clean = safeRoomPath(file.path);
    if (!clean) throw new Error(`房间包路径无效：${file.path}`);
    if (files.has(clean)) throw new Error(`房间包路径重复：${clean}`);
    files.set(clean, { ...file, path: clean });
  }
  const jsonFiles = [...files.values()].filter(file => /\.json$/i.test(file.path));
  const parsed = jsonFiles.map(file => {
    try { return { file, value: JSON.parse(new TextDecoder().decode(file.bytes)) as unknown }; }
    catch (error) { throw new Error(`JSON 解析失败 ${file.path}：${(error as Error).message}`); }
  });
  const frameFiles = parsed.filter(item => record(item.value) && item.value.schema === ROOM_FRAMES_SCHEMA);
  const sidecarFiles = parsed.filter(item => record(item.value) && ROOM_SIDECAR_SCHEMAS.has(String(item.value.schema)));
  if (frameFiles.length !== 1) throw new Error(`房间包必须恰好包含一个 frames/1.0，实际 ${frameFiles.length}`);
  if (sidecarFiles.length !== 1) throw new Error(`房间包必须恰好包含一个 deform.assets sidecar，实际 ${sidecarFiles.length}`);
  const frames = validateFrames(frameFiles[0].value);
  if (!noSecrets(frameFiles[0].value)) throw new Error('frames 含禁止的密钥或签名 URL 字段');
  const sidecar = validateSidecar(sidecarFiles[0].value, frames);
  const sidecarParts = sidecarFiles[0].file.path.split('/');
  const glbPath = [...sidecarParts.slice(0, -1), sidecar.glb].join('/');
  const glbFile = files.get(glbPath);
  if (!glbFile) throw new Error(`缺少 sidecar 指定的 GLB：${glbPath}`);
  if (await sha256(glbFile.bytes) !== sidecar.glbSha256) throw new Error('GLB SHA-256 与 sidecar 不一致');
  const { gltf } = parseGLB(glbFile.bytes);
  validateGLB(gltf, sidecar);
  const dependencies = new Set<string>();
  for (const key of ['buffers', 'images']) {
    const entries = gltf[key];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!record(entry) || typeof entry.uri !== 'string' || entry.uri.startsWith('data:')) continue;
      const dependency = resolveRoomPath(glbPath, entry.uri);
      if (!files.has(dependency)) throw new Error(`缺少 GLB 依赖：${dependency}`);
      dependencies.add(dependency);
    }
  }
  return { frames, sidecar, glbPath, glb: glbFile.bytes, gltf, files, dependencies: [...dependencies], inputFiles };
}

export function roomCameraSpec(frames: RoomFrames, width = 1280, height = 720): RoomCameraSpec {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('投影分辨率无效');
  }
  const horizontalFov = 2 * Math.atan(36 / (2 * 28));
  return {
    positionAntara: [frames.room.width / 2, 4.0, -2.9],
    targetAntara: [frames.room.width / 2, 0.15, frames.room.depth * 0.52],
    up: [0, 1, 0],
    lensMm: 28,
    sensorWidthMm: 36,
    width,
    height,
    verticalFovDegrees: 2 * Math.atan(Math.tan(horizontalFov / 2) / (width / height)) * 180 / Math.PI,
  };
}

export function createRoomCamera(frames: RoomFrames, width = 1280, height = 720): THREE.PerspectiveCamera {
  const spec = roomCameraSpec(frames, width, height);
  const camera = new THREE.PerspectiveCamera(spec.verticalFovDegrees, width / height, 0.01, 100);
  camera.position.fromArray(spec.positionAntara);
  camera.up.fromArray(spec.up);
  camera.lookAt(new THREE.Vector3().fromArray(spec.targetAntara));
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

export function roomSampleIndices(frames: RoomFrames): number[] {
  const indices = new Set<number>([0, Math.floor((frames.timeline.frameCount - 1) / 2), frames.timeline.frameCount - 1]);
  for (const step of frames.steps) {
    for (const time of [step.t0, step.t1]) {
      indices.add(Math.max(0, Math.min(frames.timeline.frameCount - 1, Math.round(time / frames.timeline.timeScale * frames.timeline.fps))));
    }
  }
  return [...indices].sort((a, b) => a - b);
}

export function applyRoomPose(root: THREE.Object3D, item: RoomPose): void {
  root.position.set(item.x, 0, item.z);
  root.rotation.set(0, item.yaw, 0);
  root.updateMatrixWorld(true);
}

const boxCorners = (box: THREE.Box3): THREE.Vector3[] => {
  const points: THREE.Vector3[] = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    points.push(new THREE.Vector3(x, y, z));
  }
  return points;
};

export function buildRoomProjectionReport(
  frames: RoomFrames,
  roots: Map<string, THREE.Object3D>,
  width = 1280,
  height = 720,
): RoomProjectionReport {
  const camera = createRoomCamera(frames, width, height);
  const sampleIndices = roomSampleIndices(frames);
  const samples = sampleIndices.map(index => {
    const frame = frames.frames[index];
    for (const item of frame.poses) {
      const root = roots.get(item.id);
      if (!root) throw new Error(`缺少家具渲染根：${item.id}`);
      applyRoomPose(root, item);
    }
    const assets = frame.poses.map(item => {
      const root = roots.get(item.id)!;
      const box = new THREE.Box3().setFromObject(root);
      if (box.isEmpty() || ![...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite)) {
        throw new Error(`家具包围盒为空或非有限：${item.id}`);
      }
      const projected = boxCorners(box).map(point => point.project(camera));
      const min: [number, number] = [Math.min(...projected.map(p => p.x)) * 0.5 + 0.5,
        Math.min(...projected.map(p => p.y)) * 0.5 + 0.5];
      const max: [number, number] = [Math.max(...projected.map(p => p.x)) * 0.5 + 0.5,
        Math.max(...projected.map(p => p.y)) * 0.5 + 0.5];
      return {
        id: item.id,
        pose: { x: item.x, z: item.z, yaw: item.yaw },
        worldBoundsAntara: { min: box.min.toArray() as Vec3, max: box.max.toArray() as Vec3 },
        screenBounds: { min, max },
      };
    });
    return { i: index, tVideo: frame.tVideo, activeStep: frame.activeStep, assets };
  });
  return {
    schema: ROOM_PROJECTION_SCHEMA,
    visualOnly: true,
    engine: 'web-three',
    coordinateContract: ROOM_COORDINATE_CONTRACT,
    camera: roomCameraSpec(frames, width, height),
    assetIds: frames.assets.map(asset => asset.id),
    sampleIndices,
    samples,
  };
}

import * as THREE from 'three';
import { parseGLB } from '../room/glb';
import { validateGltfGeometry } from '../room/gltf-geometry';
import type { OBB } from './collision-detection';
import type { RoomObstacle } from './room-interaction';

export const ENVIRONMENT_PACKAGE_SCHEMA = 'robomo.environment-package/1.0';
export const ENVIRONMENT_LAYOUT_SCHEMA = 'robomo.environment-layout/1.0';
export const ENVIRONMENT_SCENE_METADATA_SCHEMA = 'robomo.environment-scene-metadata/1.0';
export const ENVIRONMENT_SOURCE_COORDINATES = 'atlas-threejs-rub-v1';
export const ENVIRONMENT_TARGET_COORDINATES = 'robomo-threejs-y-up-v1';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface EnvironmentFileRef {
  uri: string;
  sha256: string;
  assetId?: string;
}

export interface EnvironmentSource {
  provider: 'atlas' | 'public-sample' | 'user' | 'synthetic';
  task: string;
  operationId?: string;
  sourceAssetId?: string;
  apiVersion?: string;
  generatedAt?: string;
  visualOnly: true;
}

export interface EnvironmentTransform {
  sourceCoordinateSystem: typeof ENVIRONMENT_SOURCE_COORDINATES;
  targetCoordinateSystem: typeof ENVIRONMENT_TARGET_COORDINATES;
  scale: number;
  origin: Vec3;
  quaternion: Quat;
  gravity: Vec3;
}

export interface EnvironmentPackage {
  schema: typeof ENVIRONMENT_PACKAGE_SCHEMA;
  environmentId: string;
  revision: number;
  replacesRevision: number | null;
  source: EnvironmentSource;
  transform: EnvironmentTransform;
  visual: EnvironmentFileRef;
  colliders: EnvironmentFileRef;
}

export interface EnvironmentLayoutInstance {
  id: string;
  kind: 'furniture' | 'robot';
  assetId: string;
  assetVersion: string;
  supportId: string;
  position: Vec3;
  yaw: number;
}

export interface EnvironmentLayoutEdit {
  id: string;
  revision: number;
  instanceId: string;
  kind: 'place' | 'move' | 'rotate' | 'replace-asset';
  before: unknown;
  after: unknown;
}

export interface EnvironmentLayout {
  schema: typeof ENVIRONMENT_LAYOUT_SCHEMA;
  environmentId: string;
  revision: number;
  instances: EnvironmentLayoutInstance[];
  edits: EnvironmentLayoutEdit[];
}

export interface EnvironmentCamera {
  position: Vec3;
  target: Vec3;
  up: Vec3;
  verticalFovDegrees: number;
  resolution: [number, number];
}

export interface EnvironmentCollider {
  id: string;
  nodeIndex: number;
  center: Vec3;
  halfExtents: Vec3;
  axes: [Vec3, Vec3, Vec3];
}

export interface VerifiedEnvironment {
  package: EnvironmentPackage;
  filesVerified: true;
  visual: {
    byteLength: number;
    nodeCount: number;
    meshCount: number;
    bounds: { min: Vec3; max: Vec3 };
  };
  collision: { byteLength: number; boxCount: number };
  sourceColliders: EnvironmentCollider[];
  worldColliders: EnvironmentCollider[];
}

export interface EnvironmentSceneMetadata {
  schema: typeof ENVIRONMENT_SCENE_METADATA_SCHEMA;
  visualOnly: true;
  environmentId: string;
  revision: number;
  source: EnvironmentSource;
  transform: EnvironmentTransform;
  visual: EnvironmentFileRef;
  colliders: EnvironmentFileRef;
  layout: EnvironmentLayout;
  collisionSemantics: 'coarse-obb-proxy';
}

export type EnvironmentFileBytes = Uint8Array | ArrayBuffer;
export type EnvironmentFileResolver = (uri: string, ref: EnvironmentFileRef) => EnvironmentFileBytes | Promise<EnvironmentFileBytes>;

const EPSILON = 1e-7;
const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_COLLIDERS = 4096;

function fail(message: string): never {
  throw new Error(message);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function vec(value: unknown, label: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(finite)) fail(`${label} 必须是有限三维向量`);
  return [...value] as Vec3;
}

function quat(value: unknown, label: string): Quat {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(finite)) fail(`${label} 必须是有限四元数`);
  const result = [...value] as Quat;
  if (Math.abs(Math.hypot(...result) - 1) > 1e-6) fail(`${label} 必须归一化`);
  return result;
}

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value || value.length > 160 || /[\u0000-\u001f\u007f]/.test(value)) fail(`${label} 无效`);
  return value;
}

function hash(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail(`${label} 必须是 SHA-256`);
  return value;
}

function safeRelativeUri(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value || value.length > 1024 || /[\\\u0000-\u001f\u007f]/.test(value)) fail(`${label} 路径无效`);
  if (value.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(value) || /[?#]/.test(value)) fail(`${label} 必须是包内相对路径`);
  let decoded = value;
  for (let i = 0; i < 3; i++) {
    let next: string;
    try { next = decodeURIComponent(decoded); } catch { fail(`${label} 编码无效`); }
    if (next === decoded) break;
    decoded = next;
  }
  if (decoded.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(decoded) || /[?#\\]/.test(decoded) || decoded.split('/').some(part => part === '..' || part === '.')) fail(`${label} 不得路径穿越`);
  return value;
}

function secretLike(key: string): boolean {
  return /^(?:api[-_]?key|authorization|secret|password|token|signed[-_]?url|credential)$/i.test(key);
}

function validateNoSecrets(value: unknown, path = 'environment', depth = 0, seen = new Set<object>()): void {
  if (depth > 64) fail(`${path} 层级过深`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`${path} 含非有限数`);
    return;
  }
  if (typeof value !== 'object') fail(`${path} 含非法 JSON 值`);
  if (seen.has(value)) fail(`${path} 含循环引用`);
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateNoSecrets(item, `${path}[${index}]`, depth + 1, seen));
  } else {
    for (const [key, item] of Object.entries(value)) {
      if (secretLike(key)) fail(`${path} 含禁止的密钥字段 ${key}`);
      validateNoSecrets(item, `${path}.${key}`, depth + 1, seen);
    }
  }
  seen.delete(value);
}

function cloneJson<T>(value: T): T {
  validateNoSecrets(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

function validateFileRef(value: unknown, label: string): EnvironmentFileRef {
  if (!record(value)) fail(`${label} 无效`);
  const result: EnvironmentFileRef = { uri: safeRelativeUri(value.uri, `${label}.uri`), sha256: hash(value.sha256, `${label}.sha256`) };
  if (value.assetId !== undefined) result.assetId = identifier(value.assetId, `${label}.assetId`);
  return result;
}

function validatePackage(value: unknown): EnvironmentPackage {
  if (!record(value) || value.schema !== ENVIRONMENT_PACKAGE_SCHEMA) fail('环境包 schema 无效');
  if (!record(value.source) || !['atlas', 'public-sample', 'user', 'synthetic'].includes(String(value.source.provider))) fail('环境来源无效');
  if (value.source.visualOnly !== true) fail('生成环境必须保持 visualOnly');
  const source: EnvironmentSource = {
    provider: value.source.provider as EnvironmentSource['provider'],
    task: identifier(value.source.task, 'source.task'),
    visualOnly: true,
  };
  if (value.source.operationId !== undefined) source.operationId = identifier(value.source.operationId, 'source.operationId');
  if (value.source.sourceAssetId !== undefined) source.sourceAssetId = identifier(value.source.sourceAssetId, 'source.sourceAssetId');
  if (value.source.apiVersion !== undefined) source.apiVersion = identifier(value.source.apiVersion, 'source.apiVersion');
  if (value.source.generatedAt !== undefined) {
    if (typeof value.source.generatedAt !== 'string' || !Number.isFinite(Date.parse(value.source.generatedAt))) fail('source.generatedAt 无效');
    source.generatedAt = value.source.generatedAt;
  }
  if (!record(value.transform)) fail('环境变换无效');
  const gravity = vec(value.transform.gravity, 'transform.gravity');
  if (Math.hypot(...gravity) < EPSILON) fail('重力方向不能为零');
  const transform: EnvironmentTransform = {
    sourceCoordinateSystem: ENVIRONMENT_SOURCE_COORDINATES,
    targetCoordinateSystem: ENVIRONMENT_TARGET_COORDINATES,
    scale: value.transform.scale as number,
    origin: vec(value.transform.origin, 'transform.origin'),
    quaternion: quat(value.transform.quaternion, 'transform.quaternion'),
    gravity,
  };
  if (value.transform.sourceCoordinateSystem !== ENVIRONMENT_SOURCE_COORDINATES || value.transform.targetCoordinateSystem !== ENVIRONMENT_TARGET_COORDINATES) fail('环境坐标系声明无效');
  if (!finite(transform.scale) || transform.scale <= 0) fail('环境尺度必须为正');
  if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 1) fail('环境版本必须为正整数');
  if (value.replacesRevision !== null && (!Number.isSafeInteger(value.replacesRevision) || (value.replacesRevision as number) < 1)) fail('前序环境版本无效');
  const revision = value.revision as number;
  const replacesRevision = value.replacesRevision as number | null;
  if (replacesRevision !== null && replacesRevision >= revision) fail('前序环境版本必须早于当前版本');
  const visual = validateFileRef(value.visual, 'visual');
  const colliders = validateFileRef(value.colliders, 'colliders');
  if (visual.uri === colliders.uri || visual.sha256 === colliders.sha256 || (visual.assetId !== undefined && visual.assetId === colliders.assetId)) fail('视觉与碰撞文件不得共用');
  return {
    schema: ENVIRONMENT_PACKAGE_SCHEMA,
    environmentId: identifier(value.environmentId, 'environmentId'),
    revision,
    replacesRevision,
    source,
    transform,
    visual,
    colliders,
  };
}

function validateLayout(value: unknown, environmentId: string, revision: number): EnvironmentLayout {
  if (!record(value) || value.schema !== ENVIRONMENT_LAYOUT_SCHEMA || value.environmentId !== environmentId || value.revision !== revision) fail('布局身份或版本不匹配');
  if (!Array.isArray(value.instances) || !Array.isArray(value.edits)) fail('布局实例或编辑记录无效');
  const instanceIds = new Set<string>();
  const instances = value.instances.map((item, index) => {
    if (!record(item)) fail(`布局实例 ${index} 无效`);
    const id = identifier(item.id, `instances[${index}].id`);
    if (instanceIds.has(id)) fail(`布局实例 ID 重复 ${id}`);
    instanceIds.add(id);
    if (item.kind !== 'furniture' && item.kind !== 'robot') fail(`实例 ${id} 类型无效`);
    if (!finite(item.yaw)) fail(`实例 ${id} yaw 无效`);
    return {
      id,
      kind: item.kind,
      assetId: identifier(item.assetId, `实例 ${id} assetId`),
      assetVersion: identifier(item.assetVersion, `实例 ${id} assetVersion`),
      supportId: identifier(item.supportId, `实例 ${id} supportId`),
      position: vec(item.position, `实例 ${id} position`),
      yaw: item.yaw,
    } as EnvironmentLayoutInstance;
  });
  const editIds = new Set<string>();
  const edits = value.edits.map((item, index) => {
    if (!record(item)) fail(`编辑记录 ${index} 无效`);
    const id = identifier(item.id, `edits[${index}].id`);
    if (editIds.has(id)) fail(`编辑记录 ID 重复 ${id}`);
    editIds.add(id);
    if (!instanceIds.has(item.instanceId as string)) fail(`编辑记录 ${id} 引用未知实例`);
    if (!('before' in item) || !('after' in item)) fail(`编辑记录 ${id} 缺少 before/after`);
    if (!Number.isSafeInteger(item.revision) || (item.revision as number) < 1 || (item.revision as number) > revision) fail(`编辑记录 ${id} 版本无效`);
    if (!['place', 'move', 'rotate', 'replace-asset'].includes(String(item.kind))) fail(`编辑记录 ${id} 类型无效`);
    return cloneJson(item) as unknown as EnvironmentLayoutEdit;
  });
  return { schema: ENVIRONMENT_LAYOUT_SCHEMA, environmentId, revision, instances, edits };
}

function nodeMatrix(node: Record<string, unknown>, index: number): THREE.Matrix4 {
  const hasMatrix = node.matrix !== undefined;
  const hasTrs = node.translation !== undefined || node.rotation !== undefined || node.scale !== undefined;
  if (hasMatrix && hasTrs) fail(`GLB 节点 ${index} 同时声明 matrix 与 TRS`);
  let matrix: THREE.Matrix4;
  if (hasMatrix) {
    if (!Array.isArray(node.matrix) || node.matrix.length !== 16 || !node.matrix.every(finite)) fail(`GLB 节点 ${index} matrix 无效`);
    matrix = new THREE.Matrix4().fromArray(node.matrix as number[]);
  } else {
    const position = node.translation === undefined ? [0, 0, 0] : vec(node.translation, `节点 ${index} translation`);
    const rotation = node.rotation === undefined ? [0, 0, 0, 1] : quat(node.rotation, `节点 ${index} rotation`);
    const scale = node.scale === undefined ? [1, 1, 1] : vec(node.scale, `节点 ${index} scale`);
    if (scale.some(value => value <= 0)) fail(`GLB 节点 ${index} 缩放必须为正`);
    matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...position),
      new THREE.Quaternion(...rotation),
      new THREE.Vector3(...scale),
    );
  }
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, rotation, scale);
  if (scale.x <= 0 || scale.y <= 0 || scale.z <= 0 || matrix.determinant() <= 0) fail(`GLB 节点 ${index} 含非法缩放`);
  const rebuilt = new THREE.Matrix4().compose(position, rotation, scale);
  for (let i = 0; i < 16; i++) {
    if (Math.abs(matrix.elements[i] - rebuilt.elements[i]) > 1e-5) fail(`GLB 节点 ${index} 含剪切变换`);
  }
  return matrix;
}

interface GlbAnalysis {
  gltf: Record<string, unknown>;
  binary: Uint8Array;
  matrices: Map<number, THREE.Matrix4>;
  nodes: Array<Record<string, unknown>>;
}

function binaryChunk(bytes: Uint8Array, binaryByteLength: number, label: string): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const offset = 20 + jsonLength;
  if (offset + 8 + binaryByteLength > bytes.byteLength) fail(`${label} BIN chunk 越界`);
  if (view.getUint32(offset + 4, true) !== 0x004e4942 || view.getUint32(offset, true) !== binaryByteLength) fail(`${label} BIN chunk 无效`);
  return new Uint8Array(bytes.buffer, bytes.byteOffset + offset + 8, binaryByteLength);
}

function analyzeGlb(bytes: Uint8Array, label: string): GlbAnalysis {
  const { gltf, binaryByteLength } = parseGLB(bytes);
  validateNoSecrets(gltf, label);
  if (!record(gltf.asset) || gltf.asset.version !== '2.0') fail(`${label} asset.version 无效`);
  validateGltfGeometry(gltf, binaryByteLength);
  if (!Array.isArray(gltf.nodes) || !gltf.nodes.length || !Array.isArray(gltf.meshes) || !gltf.meshes.length) fail(`${label} 缺少节点或网格`);
  if (!Array.isArray(gltf.scenes) || !gltf.scenes.length || !Number.isSafeInteger(gltf.scene) || (gltf.scene as number) >= gltf.scenes.length) fail(`${label} 默认场景无效`);
  const nodes = gltf.nodes as unknown[];
  const meshes = gltf.meshes as unknown[];
  const names = new Set<string>();
  nodes.forEach((node, index) => {
    if (!record(node)) fail(`${label} 节点 ${index} 无效`);
    const name = identifier(node.name, `${label} 节点 ${index} name`);
    if (names.has(name)) fail(`${label} 节点名称重复 ${name}`);
    names.add(name);
    if (node.mesh !== undefined && (!Number.isSafeInteger(node.mesh) || (node.mesh as number) < 0 || (node.mesh as number) >= meshes.length)) fail(`${label} 节点 ${index} mesh 引用无效`);
    if (node.children !== undefined && (!Array.isArray(node.children) || !node.children.length)) fail(`${label} 节点 ${index} children 无效`);
  });
  const parents = new Map<number, number>();
  nodes.forEach((node, index) => {
    const raw = node as Record<string, unknown>;
    if (!Array.isArray(raw.children)) return;
    raw.children.forEach(child => {
      if (!Number.isSafeInteger(child) || child < 0 || child >= nodes.length) fail(`${label} 子节点引用无效`);
      if (parents.has(child as number)) fail(`${label} 节点 ${child} 有多个父节点`);
      parents.set(child as number, index);
    });
  });
  const scenes = gltf.scenes as unknown[];
  const sceneIndex = gltf.scene as number;
  const scene = scenes[sceneIndex];  if (!record(scene) || !Array.isArray(scene.nodes) || !scene.nodes.length) fail(`${label} 默认场景根节点无效`);
  const matrices = new Map<number, THREE.Matrix4>();
  const visiting = new Set<number>();
  const visit = (index: number, parent: THREE.Matrix4 | null) => {
    if (visiting.has(index)) fail(`${label} 节点层级存在循环`);
    if (matrices.has(index)) fail(`${label} 节点被重复访问`);
    visiting.add(index);
    const matrix = parent ? parent.clone().multiply(nodeMatrix(nodes[index] as Record<string, unknown>, index)) : nodeMatrix(nodes[index] as Record<string, unknown>, index);
    matrices.set(index, matrix);
    const children = (nodes[index] as Record<string, unknown>).children;
    if (Array.isArray(children)) children.forEach(child => visit(child as number, matrix));
    visiting.delete(index);
  };
  (scene.nodes as unknown[]).forEach(root => {
    if (!Number.isSafeInteger(root) || (root as number) < 0 || (root as number) >= nodes.length) fail(`${label} 场景根节点越界`);
    visit(root as number, null);
  });
  if (matrices.size !== nodes.length) fail(`${label} 包含不可达节点`);
  let renderable = false;
  (gltf.meshes as unknown[]).forEach((mesh, meshIndex) => {
    if (!record(mesh) || !Array.isArray(mesh.primitives) || !mesh.primitives.length) fail(`${label} mesh ${meshIndex} 无效`);
    mesh.primitives.forEach(primitive => {
      if (!record(primitive) || !record(primitive.attributes) || !Number.isSafeInteger(primitive.attributes.POSITION)) fail(`${label} mesh ${meshIndex} 缺少 POSITION`);
      renderable = true;
    });
  });
  if (!renderable) fail(`${label} 没有可渲染网格`);
  return { gltf, binary: binaryChunk(bytes, binaryByteLength, label), matrices, nodes: nodes as Array<Record<string, unknown>> };
}

function positionBounds(analysis: GlbAnalysis, accessorIndex: number, label: string): { min: THREE.Vector3; max: THREE.Vector3 } {
  const { gltf, binary } = analysis;
  const accessors = gltf.accessors as Array<Record<string, unknown>>;
  const accessor = accessors?.[accessorIndex];
  if (!record(accessor) || accessor.type !== 'VEC3' || accessor.componentType !== 5126
      || !Number.isSafeInteger(accessor.count) || (accessor.count as number) < 1) fail(`${label} POSITION accessor 无效`);
  const count = accessor.count as number;
  const views = gltf.bufferViews as Array<Record<string, unknown>>;
  const viewOffset = (view: Record<string, unknown>): number => {
    if (!Number.isSafeInteger(view.buffer) || view.buffer !== 0 || !Number.isSafeInteger(view.byteOffset)
        || !Number.isSafeInteger(view.byteLength)) fail(`${label} bufferView 无效`);
    const offset = view.byteOffset as number;
    if (offset < 0 || (view.byteLength as number) < 0 || offset + (view.byteLength as number) > binary.byteLength) fail(`${label} bufferView 越界`);
    return offset;
  };
  const values = new Float32Array(count * 3);
  if (accessor.bufferView !== undefined) {
    if (!Number.isSafeInteger(accessor.bufferView)) fail(`${label} POSITION bufferView 无效`);
    const view = views?.[accessor.bufferView as number];
    if (!record(view)) fail(`${label} POSITION bufferView 不存在`);
    const base = viewOffset(view);
    const byteOffset = accessor.byteOffset ?? 0;
    const stride = view.byteStride ?? 12;
    if (!Number.isSafeInteger(byteOffset) || (byteOffset as number) < 0 || !Number.isSafeInteger(stride)
        || (stride as number) < 12 || (byteOffset as number) + (count - 1) * (stride as number) + 12 > (view.byteLength as number)) fail(`${label} POSITION 数据范围无效`);
    for (let index = 0; index < count; index++) {
      const offset = base + (byteOffset as number) + index * (stride as number);
      values[index * 3] = new DataView(binary.buffer, binary.byteOffset + offset, 12).getFloat32(0, true);
      values[index * 3 + 1] = new DataView(binary.buffer, binary.byteOffset + offset, 12).getFloat32(4, true);
      values[index * 3 + 2] = new DataView(binary.buffer, binary.byteOffset + offset, 12).getFloat32(8, true);
    }
  }
  if (accessor.sparse !== undefined) {
    if (!record(accessor.sparse) || !Number.isSafeInteger(accessor.sparse.count)
        || (accessor.sparse.count as number) < 1 || (accessor.sparse.count as number) > count) fail(`${label} POSITION sparse 无效`);
    const indices = accessor.sparse.indices;
    const replacements = accessor.sparse.values;
    if (!record(indices) || !record(replacements) || !Number.isSafeInteger(indices.bufferView)
        || !Number.isSafeInteger(replacements.bufferView)) fail(`${label} POSITION sparse 引用无效`);
    const indexView = views?.[indices.bufferView as number];
    const valueView = views?.[replacements.bufferView as number];
    if (!record(indexView) || !record(valueView)) fail(`${label} POSITION sparse bufferView 不存在`);
    const indexBase = viewOffset(indexView);
    const valueBase = viewOffset(valueView);
    const componentType = indices.componentType;
    const componentBytes = componentType === 5121 ? 1 : componentType === 5123 ? 2 : componentType === 5125 ? 4 : 0;
    const indexOffset = indices.byteOffset ?? 0;
    const valueOffset = replacements.byteOffset ?? 0;
    if (!componentBytes || !Number.isSafeInteger(indexOffset) || (indexOffset as number) < 0
        || !Number.isSafeInteger(valueOffset) || (valueOffset as number) < 0
        || (indexOffset as number) + (accessor.sparse.count as number) * componentBytes > (indexView.byteLength as number)
        || (valueOffset as number) + (accessor.sparse.count as number) * 12 > (valueView.byteLength as number)) fail(`${label} POSITION sparse 范围无效`);
    const indexData = new DataView(binary.buffer, binary.byteOffset + indexBase + (indexOffset as number), (accessor.sparse.count as number) * componentBytes);
    const valueData = new DataView(binary.buffer, binary.byteOffset + valueBase + (valueOffset as number), (accessor.sparse.count as number) * 12);
    for (let item = 0; item < (accessor.sparse.count as number); item++) {
      const index = componentType === 5121 ? indexData.getUint8(item)
        : componentType === 5123 ? indexData.getUint16(item * 2, true) : indexData.getUint32(item * 4, true);
      if (index >= count) fail(`${label} POSITION sparse 索引越界`);
      values[index * 3] = valueData.getFloat32(item * 12, true);
      values[index * 3 + 1] = valueData.getFloat32(item * 12 + 4, true);
      values[index * 3 + 2] = valueData.getFloat32(item * 12 + 8, true);
    }
  }
  if (accessor.bufferView === undefined && accessor.sparse === undefined) fail(`${label} POSITION 无数据来源`);
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let index = 0; index < values.length; index += 3) {
    const point = new THREE.Vector3(values[index], values[index + 1], values[index + 2]);
    if (!point.toArray().every(Number.isFinite)) fail(`${label} POSITION 含非有限顶点`);
    min.min(point); max.max(point);
  }
  if (!Array.isArray(accessor.min) || !Array.isArray(accessor.max)) fail(`${label} POSITION 缺少 min/max`);
  const declaredMin = vec(accessor.min, `${label}.min`);
  const declaredMax = vec(accessor.max, `${label}.max`);
  for (let axis = 0; axis < 3; axis++) {
    const tolerance = 1e-6 * Math.max(1, Math.abs(min.getComponent(axis)), Math.abs(max.getComponent(axis)));
    if (Math.abs(declaredMin[axis] - min.getComponent(axis)) > tolerance
        || Math.abs(declaredMax[axis] - max.getComponent(axis)) > tolerance) fail(`${label} POSITION min/max 与真实顶点不符`);
  }
  return { min, max };
}

function visualBounds(analysis: GlbAnalysis): { min: Vec3; max: Vec3 } {
  const gltf = analysis.gltf;
  const meshes = gltf.meshes as Array<Record<string, unknown>>;
  const box = new THREE.Box3();
  analysis.nodes.forEach((node, index) => {
    if (node.mesh === undefined) return;
    const mesh = meshes[node.mesh as number];
    (mesh.primitives as Array<Record<string, unknown>>).forEach(primitive => {
      const attributes = primitive.attributes as Record<string, unknown>;
      const bounds = positionBounds(analysis, attributes.POSITION as number, 'visual POSITION');
      for (let corner = 0; corner < 8; corner++) {
        const point = new THREE.Vector3(
          corner & 1 ? bounds.max.x : bounds.min.x,
          corner & 2 ? bounds.max.y : bounds.min.y,
          corner & 4 ? bounds.max.z : bounds.min.z,
        ).applyMatrix4(analysis.matrices.get(index)!);
        box.expandByPoint(point);
      }
    });
  });
  if (box.isEmpty()) fail('视觉 GLB 包围盒为空');
  return { min: box.min.toArray() as Vec3, max: box.max.toArray() as Vec3 };
}

function extractColliders(analysis: GlbAnalysis): EnvironmentCollider[] {
  const gltf = analysis.gltf;
  const meshes = gltf.meshes as unknown[];
  if (meshes.length !== 1) fail('Atlas 碰撞 GLB 必须只有一个共享立方体 mesh');
  const mesh = meshes[0] as Record<string, unknown>;
  const primitives = mesh.primitives as unknown[];
  if (primitives.length !== 1 || !record(primitives[0])) fail('Atlas 碰撞 GLB 必须只有一个 primitive');
  const attributes = (primitives[0] as Record<string, unknown>).attributes;
  if (!record(attributes) || !Number.isSafeInteger(attributes.POSITION)) fail('Atlas 碰撞 GLB 缺少 POSITION');
  const bounds = positionBounds(analysis, attributes.POSITION as number, 'collider POSITION');
  const size = bounds.max.clone().sub(bounds.min);
  const center = bounds.min.clone().add(bounds.max).multiplyScalar(0.5);
  if (size.x <= 0 || size.y <= 0 || size.z <= 0) fail('Atlas 碰撞立方体尺寸无效');
  if (Math.max(size.x, size.y, size.z) - Math.min(size.x, size.y, size.z) > EPSILON * Math.max(size.x, size.y, size.z)) fail('Atlas 碰撞 mesh 必须是立方体');
  if (analysis.nodes.length > MAX_COLLIDERS) fail('Atlas 碰撞盒数量超限');
  return analysis.nodes.map((node, index) => {
    if (node.mesh !== 0 || node.children !== undefined) fail('Atlas 碰撞 GLB 必须一节点一盒且无子节点');
    const matrix = analysis.matrices.get(index)!;
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    matrix.decompose(position, rotation, scale);
    const axes: [Vec3, Vec3, Vec3] = [
      new THREE.Vector3(1, 0, 0).applyQuaternion(rotation).toArray() as Vec3,
      new THREE.Vector3(0, 1, 0).applyQuaternion(rotation).toArray() as Vec3,
      new THREE.Vector3(0, 0, 1).applyQuaternion(rotation).toArray() as Vec3,
    ];
    const up = new THREE.Vector3(...axes[1]);
    if (Math.abs(up.y) < 1 - EPSILON || Math.abs(axes[0][1]) > EPSILON || Math.abs(axes[2][1]) > EPSILON) fail('Atlas 碰撞盒必须保持竖直，仅绕 Y 轴旋转');
    return {
      id: node.name as string,
      nodeIndex: index,
      center: center.clone().applyMatrix4(matrix).toArray() as Vec3,
      halfExtents: size.clone().multiply(scale).multiplyScalar(0.5).toArray() as Vec3,
      axes,
    };
  });
}

function toObb(collider: EnvironmentCollider): OBB {
  return {
    center: new THREE.Vector3(...collider.center),
    halfExtents: new THREE.Vector3(...collider.halfExtents),
    axes: collider.axes.map(axis => new THREE.Vector3(...axis)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3],
  };
}

function transformPoint(point: THREE.Vector3, transform: EnvironmentTransform): THREE.Vector3 {
  return point.multiplyScalar(transform.scale).applyQuaternion(new THREE.Quaternion(...transform.quaternion)).add(new THREE.Vector3(...transform.origin));
}

function transformBounds(bounds: { min: Vec3; max: Vec3 }, transform: EnvironmentTransform): { min: Vec3; max: Vec3 } {
  const box = new THREE.Box3();
  for (let corner = 0; corner < 8; corner++) {
    box.expandByPoint(transformPoint(new THREE.Vector3(
      corner & 1 ? bounds.max[0] : bounds.min[0],
      corner & 2 ? bounds.max[1] : bounds.min[1],
      corner & 4 ? bounds.max[2] : bounds.min[2],
    ), transform));
  }
  return { min: box.min.toArray() as Vec3, max: box.max.toArray() as Vec3 };
}

function transformCollider(collider: EnvironmentCollider, transform: EnvironmentTransform): EnvironmentCollider {
  const rotation = new THREE.Quaternion(...transform.quaternion);
  return {
    ...collider,
    center: transformPoint(new THREE.Vector3(...collider.center), transform).toArray() as Vec3,
    halfExtents: collider.halfExtents.map(value => value * transform.scale) as Vec3,
    axes: collider.axes.map(axis => new THREE.Vector3(...axis).applyQuaternion(rotation).toArray() as Vec3) as [Vec3, Vec3, Vec3],
  };
}

async function fileSha256(bytes: Uint8Array): Promise<string> {
  const copy = bytes.slice();
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

export async function verifyEnvironmentPackage(
  input: unknown,
  resolveFile: EnvironmentFileResolver,
): Promise<VerifiedEnvironment> {
  const environmentPackage = validatePackage(cloneJson(input));
  const cache = new Map<string, Uint8Array>();
  const read = async (ref: EnvironmentFileRef): Promise<Uint8Array> => {
    const previous = cache.get(ref.uri);
    if (previous) return previous;
    let resolved: EnvironmentFileBytes;
    try { resolved = await resolveFile(ref.uri, ref); } catch (cause) { fail(`环境文件读取失败 ${ref.uri}: ${cause instanceof Error ? cause.message : String(cause)}`); }
    if (!(resolved instanceof Uint8Array) && !(resolved instanceof ArrayBuffer)) fail(`环境文件不是字节 ${ref.uri}`);
    const bytes = resolved instanceof Uint8Array ? resolved.slice() : new Uint8Array(resolved.slice(0));
    if (!bytes.byteLength || bytes.byteLength > MAX_FILE_BYTES) fail(`环境文件大小无效 ${ref.uri}`);
    cache.set(ref.uri, bytes);
    return bytes;
  };
  const visualBytes = await read(environmentPackage.visual);
  const colliderBytes = await read(environmentPackage.colliders);
  if (await fileSha256(visualBytes) !== environmentPackage.visual.sha256) fail('视觉 GLB SHA-256 不匹配');
  if (await fileSha256(colliderBytes) !== environmentPackage.colliders.sha256) fail('碰撞 GLB SHA-256 不匹配');
  const visual = analyzeGlb(visualBytes, 'visual');
  const collision = analyzeGlb(colliderBytes, 'colliders');
  const sourceBounds = visualBounds(visual);
  const sourceColliders = extractColliders(collision);
  return {
    package: environmentPackage,
    filesVerified: true,
    visual: {
      byteLength: visualBytes.byteLength,
      nodeCount: visual.nodes.length,
      meshCount: (visual.gltf.meshes as unknown[]).length,
      bounds: sourceBounds,
    },
    collision: { byteLength: colliderBytes.byteLength, boxCount: sourceColliders.length },
    sourceColliders,
    worldColliders: sourceColliders.map(collider => transformCollider(collider, environmentPackage.transform)),
  };
}

export function environmentVisualWorldBounds(verified: VerifiedEnvironment): { min: Vec3; max: Vec3 } {
  return transformBounds(verified.visual.bounds, verified.package.transform);
}

export function environmentColliderObbs(verified: VerifiedEnvironment): OBB[] {
  return verified.worldColliders.map(toObb);
}

export function environmentToRoomObstacles(verified: VerifiedEnvironment): RoomObstacle[] {
  return verified.worldColliders.map(collider => {
    const box = toObb(collider);
    const x = box.axes[0];
    const y = box.axes[1];
    const z = box.axes[2];
    if (Math.abs(y.y) < 1 - EPSILON || Math.abs(x.y) > EPSILON || Math.abs(z.y) > EPSILON) fail(`碰撞盒 ${collider.id} 不能转为竖直 OBB 障碍物`);
    return {
      id: collider.id,
      bounds: {
        min: box.center.clone().sub(box.halfExtents).toArray() as Vec3,
        max: box.center.clone().add(box.halfExtents).toArray() as Vec3,
      },
      yaw: Math.atan2(-x.z, x.x),
    };
  });
}

export function replaceEnvironmentBackground(
  previous: EnvironmentPackage,
  next: EnvironmentPackage,
  layout: EnvironmentLayout,
): { package: EnvironmentPackage; layout: EnvironmentLayout; continuity: { instancesPreserved: true; editsPreserved: true; changedInstanceIds: [] } } {
  const before = validatePackage(cloneJson(previous));
  const after = validatePackage(cloneJson(next));
  const currentLayout = validateLayout(cloneJson(layout), before.environmentId, before.revision);
  if (after.environmentId !== before.environmentId || after.revision !== before.revision + 1 || after.replacesRevision !== before.revision) fail('新背景必须严格替换同一环境的下一版本');
  if (JSON.stringify(after.transform.gravity) !== JSON.stringify(before.transform.gravity)) fail('替换背景不得改变重力方向');
  if (after.transform.targetCoordinateSystem !== before.transform.targetCoordinateSystem) fail('替换背景不得改变目标坐标系');
  return {
    package: after,
    layout: { ...currentLayout, revision: after.revision },
    continuity: { instancesPreserved: true, editsPreserved: true, changedInstanceIds: [] },
  };
}

export function environmentSceneMetadata(verified: VerifiedEnvironment, layout: EnvironmentLayout): EnvironmentSceneMetadata {
  const checkedLayout = validateLayout(cloneJson(layout), verified.package.environmentId, verified.package.revision);
  return cloneJson({
    schema: ENVIRONMENT_SCENE_METADATA_SCHEMA,
    visualOnly: true,
    environmentId: verified.package.environmentId,
    revision: verified.package.revision,
    source: verified.package.source,
    transform: verified.package.transform,
    visual: verified.package.visual,
    colliders: verified.package.colliders,
    layout: checkedLayout,
    collisionSemantics: 'coarse-obb-proxy',
  });
}

export function validateEnvironmentCamera(value: unknown): EnvironmentCamera {
  if (!record(value)) fail('环境相机无效');
  const position = vec(value.position, 'camera.position');
  const target = vec(value.target, 'camera.target');
  const up = vec(value.up, 'camera.up');
  const direction = new THREE.Vector3(...target).sub(new THREE.Vector3(...position));
  const upVector = new THREE.Vector3(...up);
  if (direction.length() < EPSILON || upVector.length() < EPSILON || direction.clone().normalize().cross(upVector.clone().normalize()).length() < EPSILON) fail('相机位置或上方向与视线共线');
  if (!finite(value.verticalFovDegrees) || value.verticalFovDegrees <= 0 || value.verticalFovDegrees >= 180) fail('相机 FOV 无效');
  if (!Array.isArray(value.resolution) || value.resolution.length !== 2 || !value.resolution.every(component => Number.isSafeInteger(component) && component > 0 && component <= 8192)) fail('相机分辨率无效');
  return { position, target, up, verticalFovDegrees: value.verticalFovDegrees, resolution: [...value.resolution] as [number, number] };
}

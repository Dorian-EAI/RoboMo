import { hasForbiddenSecrets, validateSelfContainedGLB } from './glb-validation';

export const ASSET_REGISTRATION_SCHEMA = 'robomo.asset-registration/1.0';
export const ASSET_MECHANISM_SCHEMA = 'robomo.asset-mechanism/1.0';
export const ASSET_VISUAL_CAPABILITY = 'visual.render';
export const ASSET_COORDINATE_SYSTEM = 'antara-floor-xz-y-up';

export type AssetRegistrationMode = 'static_visual' | 'articulated_registered';
export type AssetJointType = 'revolute' | 'prismatic' | 'continuous' | 'fixed';
export type AssetVec3 = [number, number, number];

export interface AssetFileRef {
  uri: string;
  sha256: string;
}

export interface AssetDefaultPose {
  position: AssetVec3;
  yawRadians: number;
}

export interface AssetVisualRepresentation extends AssetFileRef {
  defaultPose: AssetDefaultPose;
}

export interface AssetJointLimit {
  lower: number | null;
  upper: number | null;
  velocity: number;
  positionUnit: 'rad' | 'm';
  velocityUnit: 'rad/s' | 'm/s';
}

export interface AssetJointOrigin {
  xyzM: AssetVec3;
  rpyRad: AssetVec3;
}

export interface AssetRegisteredLink {
  id: string;
  visualNode: string;
}

export interface AssetRegisteredJoint {
  id: string;
  type: AssetJointType;
  parent: string;
  child: string;
  origin: AssetJointOrigin;
  axis: AssetVec3;
  limit: AssetJointLimit | null;
}

export interface AssetMechanism extends AssetFileRef {
  rootLinkId: string;
  links: AssetRegisteredLink[];
  joints: AssetRegisteredJoint[];
  defaultJointPositions: Record<string, number>;
}

export interface AssetMechanismFile {
  schema: typeof ASSET_MECHANISM_SCHEMA;
  coordinateSystem: typeof ASSET_COORDINATE_SYSTEM;
  rootLinkId: string;
  links: AssetRegisteredLink[];
  joints: AssetRegisteredJoint[];
  defaultJointPositions: Record<string, number>;
}

export interface AssetRegistration {
  schema: typeof ASSET_REGISTRATION_SCHEMA;
  id: string;
  version: string;
  mode: AssetRegistrationMode;
  visualOnly: boolean;
  coordinateSystem: typeof ASSET_COORDINATE_SYSTEM;
  visual: AssetVisualRepresentation;
  mechanism: AssetMechanism | null;
  capabilities: string[];
  license: {
    spdx: string;
    attribution: string;
    evidence: AssetFileRef;
  };
  provenance: {
    source: AssetFileRef;
    generator: string;
  };
  referenceImage: AssetFileRef;
  modelParameters: {
    provider: string;
    model: string;
    parametersHash: string;
    parameters: Record<string, unknown>;
  };
}

export type AssetRoute =
  | {
      route: 'preview';
      executionEligible: false;
      filesVerified: boolean;
      registrationId: string;
      version: string;
      mode: AssetRegistrationMode;
      requestedCapability: string;
      capabilities: string[];
      visualUri: string;
    }
  | {
      route: 'execute';
      executionEligible: true;
      filesVerified: boolean;
      registrationId: string;
      version: string;
      mode: 'articulated_registered';
      requestedCapability: string;
      capabilities: string[];
      visualUri: string;
      mechanismUri: string;
    };

export type AssetFileBytes = ArrayBuffer | Uint8Array;
export type AssetFileResolver = (uri: string) => AssetFileBytes | null | Promise<AssetFileBytes | null>;
export type VerifiedAssetRoute = AssetRoute & { filesVerified: true };

interface JointInfo {
  id: string;
  type: AssetJointType;
  parent: string;
  child: string;
  lower: number | null;
  upper: number | null;
}

function registrationFileRefs(registration: AssetRegistration): Array<{ label: string; ref: AssetFileRef }> {
  const refs = [
    { label: 'visual', ref: registration.visual },
    { label: 'license.evidence', ref: registration.license.evidence },
    { label: 'provenance.source', ref: registration.provenance.source },
    { label: 'referenceImage', ref: registration.referenceImage },
  ];
  if (registration.mechanism) refs.push({ label: 'mechanism', ref: registration.mechanism });
  return refs;
}

function mechanismFileFromRegistration(mechanism: AssetMechanism): AssetMechanismFile {
  return {
    schema: ASSET_MECHANISM_SCHEMA,
    coordinateSystem: ASSET_COORDINATE_SYSTEM,
    rootLinkId: mechanism.rootLinkId,
    links: mechanism.links,
    joints: mechanism.joints,
    defaultJointPositions: mechanism.defaultJointPositions,
  };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (record(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function fail(message: string): never {
  throw new Error(message);
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(`${label} 不能为空`);
  return value;
}

function identifier(value: unknown, label: string): string {
  const result = text(value, label);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(result)) fail(`${label} 格式无效`);
  return result;
}

function hash(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) fail(`${label} SHA-256 无效`);
  return value;
}

function safeUri(value: unknown, label: string): string {
  const result = text(value, label);
  if (result.length > 4096 || /[?#\\]/.test(result) || result.startsWith('/') || /^[A-Za-z]:/.test(result)) {
    fail(`${label} 必须是包内相对路径`);
  }
  let decoded = result;
  for (let depth = 0; depth < 8; depth++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      fail(`${label} URI 编码无效`);
    }
    if (next === decoded) break;
    decoded = next;
    if (depth === 7) fail(`${label} URI 编码层级过深`);
  }
  if (/[?#\\]/.test(decoded) || /^[A-Za-z][A-Za-z\d+.-]*:/.test(decoded)
    || decoded.startsWith('/') || /^[A-Za-z]:/.test(decoded)) {
    fail(`${label} 不允许外部或签名 URL`);
  }
  if (decoded.split('/').some(part => !part || part === '.' || part === '..')) fail(`${label} 路径越界`);
  return result;
}

function vector(value: unknown, label: string): AssetVec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(finite)) fail(`${label} 必须是有限三维向量`);
  return value as AssetVec3;
}

function validateJson(value: unknown, label: string, seen = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`${label} 含非有限数`);
    return;
  }
  if (typeof value !== 'object') fail(`${label} 必须是 JSON 值`);
  if (seen.has(value)) fail(`${label} 含循环引用`);
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach(item => validateJson(item, label, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) fail(`${label} 含非 JSON 对象`);
    Object.entries(value).forEach(([key, item]) => validateJson(item, `${label}.${key}`, seen));
  }
  seen.delete(value);
}

function validateFileRef(value: unknown, label: string): void {
  if (!record(value)) fail(`${label} 缺失`);
  safeUri(value.uri, `${label}.uri`);
  hash(value.sha256, `${label}.sha256`);
}

function validateCapabilities(value: unknown, mode: AssetRegistrationMode): void {
  if (!Array.isArray(value) || value.length === 0 || !value.every(item =>
    typeof item === 'string' && /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(item))) {
    fail('能力声明必须是非空小写能力标识');
  }
  const capabilities = value as string[];
  if (new Set(capabilities).size !== capabilities.length) fail('能力声明不得重复');
  if (!capabilities.includes(ASSET_VISUAL_CAPABILITY)) fail('能力声明缺少 visual.render');
  if (mode === 'static_visual' && (capabilities.length !== 1 || capabilities[0] !== ASSET_VISUAL_CAPABILITY)) {
    fail('static visual 不得声明执行能力');
  }
  if (mode === 'articulated_registered' && capabilities.every(item => item === ASSET_VISUAL_CAPABILITY)) {
    fail('articulated registered 必须显式声明执行能力');
  }
}

function validateJoint(value: unknown, label: string): JointInfo {
  if (!record(value)) fail(`${label} 缺失`);
  const id = identifier(value.id, `${label}.id`);
  const type = value.type;
  if (type !== 'revolute' && type !== 'prismatic' && type !== 'continuous' && type !== 'fixed') {
    fail(`${label}.type 无效`);
  }
  const parent = identifier(value.parent, `${label}.parent`);
  const child = identifier(value.child, `${label}.child`);
  if (!record(value.origin)) fail(`${label}.origin 缺失`);
  vector(value.origin.xyzM, `${label}.origin.xyzM`);
  vector(value.origin.rpyRad, `${label}.origin.rpyRad`);
  const axis = vector(value.axis, `${label}.axis`);
  const norm = Math.hypot(...axis);
  if (Math.abs(norm - 1) > 1e-6) fail(`${label}.axis 必须是单位向量`);

  if (type === 'fixed') {
    if (value.limit !== null) fail(`${label} fixed 关节不得声明 limit`);
    return { id, type, parent, child, lower: null, upper: null };
  }
  if (!record(value.limit)) fail(`${label} 缺少关节限位`);
  const limit = value.limit;
  if (!finite(limit.velocity) || limit.velocity <= 0) fail(`${label}.limit.velocity 必须为正`);
  if (type === 'continuous') {
    if (limit.lower !== null || limit.upper !== null || limit.positionUnit !== 'rad' || limit.velocityUnit !== 'rad/s') {
      fail(`${label} continuous 限位单位或边界无效`);
    }
    return { id, type, parent, child, lower: null, upper: null };
  }
  if (!finite(limit.lower) || !finite(limit.upper) || limit.lower > limit.upper) {
    fail(`${label} 关节上下限无效`);
  }
  const positionUnit = type === 'prismatic' ? 'm' : 'rad';
  const velocityUnit = type === 'prismatic' ? 'm/s' : 'rad/s';
  if (limit.positionUnit !== positionUnit || limit.velocityUnit !== velocityUnit) {
    fail(`${label} 关节限位单位不匹配`);
  }
  return { id, type, parent, child, lower: limit.lower, upper: limit.upper };
}

function validateMechanism(value: unknown): void {
  if (!record(value)) fail('articulated registered 缺少机构表示');
  safeUri(value.uri, 'mechanism.uri');
  hash(value.sha256, 'mechanism.sha256');
  const rootLinkId = identifier(value.rootLinkId, 'mechanism.rootLinkId');
  if (!Array.isArray(value.links) || value.links.length === 0 || !Array.isArray(value.joints) || value.joints.length === 0) {
    fail('机构必须声明非空 links 与 joints');
  }
  const linkIds = new Set<string>();
  const visualNodes = new Set<string>();
  for (const [index, link] of value.links.entries()) {
    if (!record(link)) fail(`mechanism.links[${index}] 缺失`);
    const id = identifier(link.id, `mechanism.links[${index}].id`);
    const visualNode = text(link.visualNode, `mechanism.links[${index}].visualNode`);
    if (linkIds.has(id)) fail(`link ID 重复：${id}`);
    if (visualNodes.has(visualNode)) fail(`link visualNode 重复：${visualNode}`);
    linkIds.add(id);
    visualNodes.add(visualNode);
  }
  if (!linkIds.has(rootLinkId)) fail('rootLinkId 不存在');

  const jointIds = new Set<string>();
  const children = new Set<string>();
  const graph = new Map<string, string[]>([...linkIds].map(id => [id, []]));
  const joints: JointInfo[] = [];
  for (const [index, joint] of value.joints.entries()) {
    const info = validateJoint(joint, `mechanism.joints[${index}]`);
    if (jointIds.has(info.id)) fail(`joint ID 重复：${info.id}`);
    if (!linkIds.has(info.parent) || !linkIds.has(info.child)) fail(`joint ${info.id} 引用未知 link`);
    if (info.parent === info.child) fail(`joint ${info.id} 不能连接自身`);
    if (children.has(info.child)) fail(`link ${info.child} 有多个父关节`);
    jointIds.add(info.id);
    children.add(info.child);
    graph.get(info.parent)?.push(info.child);
    joints.push(info);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) fail('机构图含环');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const child of graph.get(id) ?? []) visit(child);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of linkIds) visit(id);

  const reachable = new Set<string>();
  const reach = (id: string): void => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const child of graph.get(id) ?? []) reach(child);
  };
  reach(rootLinkId);
  if (reachable.size !== linkIds.size) fail('机构图存在未连接 link');
  const roots = [...linkIds].filter(id => !children.has(id));
  if (roots.length !== 1 || roots[0] !== rootLinkId) fail('机构图必须只有一个与声明一致的根');

  if (!record(value.defaultJointPositions)) fail('机构缺少默认关节位置');
  const movable = joints.filter(joint => joint.type !== 'fixed');
  const defaults = value.defaultJointPositions;
  if (Object.keys(defaults).length !== movable.length
    || movable.some(joint => !Object.prototype.hasOwnProperty.call(defaults, joint.id))) {
    fail('默认关节位置必须与全部可动关节一一对应');
  }
  for (const joint of movable) {
    const position = defaults[joint.id];
    if (!finite(position)) fail(`默认关节位置无效：${joint.id}`);
    if (joint.lower !== null && joint.upper !== null && (position < joint.lower || position > joint.upper)) {
      fail(`默认关节位置越界：${joint.id}`);
    }
  }
}

function validateRegistration(value: unknown): AssetRegistration {
  validateJson(value, '资产登记');
  if (hasForbiddenSecrets(value)) fail('资产登记含禁止的密钥或签名 URL');
  if (!record(value) || value.schema !== ASSET_REGISTRATION_SCHEMA) fail('缺少或错误的资产登记 schema');
  identifier(value.id, '资产 ID');
  identifier(value.version, '资产版本');
  if (value.mode !== 'static_visual' && value.mode !== 'articulated_registered') fail('资产登记模式无效');
  if (value.coordinateSystem !== ASSET_COORDINATE_SYSTEM) fail('资产坐标约定无效');
  if (value.visualOnly !== (value.mode === 'static_visual')) fail('visualOnly 与登记模式不一致');
  validateCapabilities(value.capabilities, value.mode);

  if (!record(value.visual)) fail('资产缺少视觉表示');
  validateFileRef(value.visual, 'visual');
  if (!record(value.visual.defaultPose)) fail('视觉表示缺少默认位姿');
  vector(value.visual.defaultPose.position, 'visual.defaultPose.position');
  if (!finite(value.visual.defaultPose.yawRadians)) fail('visual.defaultPose.yawRadians 无效');

  if (value.mode === 'static_visual') {
    if (value.mechanism !== null) fail('static visual 不得携带机构表示');
  } else {
    validateMechanism(value.mechanism);
  }

  if (!record(value.license)) fail('资产缺少许可');
  text(value.license.spdx, 'license.spdx');
  text(value.license.attribution, 'license.attribution');
  validateFileRef(value.license.evidence, 'license.evidence');
  if (!record(value.provenance)) fail('资产缺少来源');
  validateFileRef(value.provenance.source, 'provenance.source');
  text(value.provenance.generator, 'provenance.generator');
  validateFileRef(value.referenceImage, 'referenceImage');
  if (!record(value.modelParameters)) fail('资产缺少模型参数');
  text(value.modelParameters.provider, 'modelParameters.provider');
  text(value.modelParameters.model, 'modelParameters.model');
  hash(value.modelParameters.parametersHash, 'modelParameters.parametersHash');
  if (!record(value.modelParameters.parameters)) fail('modelParameters.parameters 必须是对象');
  const registration = value as unknown as AssetRegistration;
  const refs = registrationFileRefs(registration);
  if (registration.mechanism && refs.some(({ label, ref }) =>
    label !== 'mechanism' && ref.uri === registration.mechanism!.uri)) {
    fail('机构表示必须使用与其他引用不同的文件');
  }
  const hashesByUri = new Map<string, string>();
  for (const { label, ref } of refs) {
    const previous = hashesByUri.get(ref.uri);
    if (previous && previous !== ref.sha256) fail(`${label} 与同一 URI 的其他文件引用哈希冲突`);
    hashesByUri.set(ref.uri, ref.sha256);
  }
  return registration;
}

export function registerAsset(input: unknown): AssetRegistration {
  return validateRegistration(input);
}

export function routeAsset(input: unknown, requestedCapability: string): AssetRoute {
  const registration = validateRegistration(input);
  const capability = identifier(requestedCapability, '请求能力');
  const common = {
    registrationId: registration.id,
    version: registration.version,
    mode: registration.mode,
    requestedCapability: capability,
    capabilities: [...registration.capabilities],
    visualUri: registration.visual.uri,
    filesVerified: false,
  };
  if (capability === ASSET_VISUAL_CAPABILITY) {
    return { route: 'preview', executionEligible: false, ...common };
  }
  if (registration.mode !== 'articulated_registered') fail('static visual 不得进入执行链');
  if (!registration.capabilities.includes(capability)) fail(`资产未声明能力：${capability}`);
  if (!registration.mechanism) fail('articulated registered 缺少机构表示');
  return {
    route: 'execute',
    executionEligible: true,
    ...common,
    mode: 'articulated_registered',
    mechanismUri: registration.mechanism.uri,
  };
}

async function fileSha256(bytes: AssetFileBytes): Promise<string> {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const copy = new Uint8Array(source.byteLength);
  copy.set(source);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function validateMechanismFile(bytes: AssetFileBytes, mechanism: AssetMechanism): void {
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('机构文件不是有效 UTF-8');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    fail('机构文件不是合法 JSON');
  }
  validateJson(parsed, '机构文件');
  if (hasForbiddenSecrets(parsed)) fail('机构文件含禁止的密钥或签名 URL');
  if (!record(parsed) || parsed.schema !== ASSET_MECHANISM_SCHEMA) fail('机构文件 schema 无效');
  if (parsed.coordinateSystem !== ASSET_COORDINATE_SYSTEM) fail('机构文件坐标约定无效');
  validateMechanism({ ...parsed, uri: mechanism.uri, sha256: mechanism.sha256 });
  if (canonicalJson(parsed) !== canonicalJson(mechanismFileFromRegistration(mechanism))) {
    fail('机构文件内容与资产登记不一致');
  }
}

function validateVisualGlb(bytes: AssetFileBytes, mechanism: AssetMechanism | null): void {
  const { nodeIndicesByName, reachableNodeIndices } = validateSelfContainedGLB(bytes);
  if (!mechanism) return;
  for (const link of mechanism.links) {
    const index = nodeIndicesByName.get(link.visualNode);
    if (index === undefined) fail(`机构 visualNode 不存在于视觉 GLB：${link.visualNode}`);
    if (!reachableNodeIndices.has(index)) fail(`机构 visualNode 不在默认场景可达树：${link.visualNode}`);
  }
}

export async function verifyAssetRegistrationFiles(
  input: unknown,
  resolveFile: AssetFileResolver,
): Promise<AssetRegistration> {
  validateRegistration(input);
  if (typeof resolveFile !== 'function') fail('资产文件读取器无效');
  const snapshot = JSON.parse(JSON.stringify(input)) as unknown;
  const registration = validateRegistration(snapshot);
  const verified = new Set<string>();
  for (const { label, ref } of registrationFileRefs(registration)) {
    if (verified.has(ref.uri)) continue;
    let bytes: AssetFileBytes | null;
    try {
      bytes = await resolveFile(ref.uri);
    } catch {
      fail(`无法读取 ${label}：${ref.uri}`);
    }
    if (bytes === null) fail(`缺少 ${label}：${ref.uri}`);
    if (!(bytes instanceof ArrayBuffer) && !(bytes instanceof Uint8Array)) {
      fail(`${label} 文件内容无效：${ref.uri}`);
    }
    const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const stableBytes = new Uint8Array(source.byteLength);
    stableBytes.set(source);
    if (await fileSha256(stableBytes) !== ref.sha256) fail(`${label} SHA-256 不匹配：${ref.uri}`);
    if (label === 'visual') validateVisualGlb(stableBytes, registration.mechanism);
    if (label === 'mechanism') validateMechanismFile(stableBytes, registration.mechanism!);
    verified.add(ref.uri);
  }
  return registration;
}

export async function routeAssetWithFileVerification(
  input: unknown,
  requestedCapability: string,
  resolveFile: AssetFileResolver,
): Promise<VerifiedAssetRoute> {
  const registration = await verifyAssetRegistrationFiles(input, resolveFile);
  return { ...routeAsset(registration, requestedCapability), filesVerified: true };
}

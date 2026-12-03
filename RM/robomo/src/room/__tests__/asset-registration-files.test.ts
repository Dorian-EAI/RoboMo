import { createHash } from 'node:crypto';
import {
  ASSET_COORDINATE_SYSTEM,
  ASSET_MECHANISM_SCHEMA,
  ASSET_REGISTRATION_SCHEMA,
  ASSET_VISUAL_CAPABILITY,
  registerAsset,
  routeAssetWithFileVerification,
  routeAsset,
  verifyAssetRegistrationFiles,
  type AssetFileRef,
  type AssetFileResolver,
  type AssetMechanismFile,
  type AssetRegistration,
  type AssetRegistrationMode,
} from '../asset-registration';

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

async function rejectsAsync(action: () => Promise<unknown>, pattern: RegExp, message: string): Promise<void> {
  let error: unknown;
  try {
    await action();
  } catch (cause) {
    error = cause;
  }
  const matches = error instanceof Error && pattern.test(error.message);
  if (!matches) console.error(`  实际错误：${error instanceof Error ? error.message : String(error)}`);
  assert(matches, message);
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type FileContent = string | Uint8Array | ArrayBuffer;

function fileBytes(content: FileContent): Uint8Array {
  if (typeof content === 'string') return new TextEncoder().encode(content);
  if (content instanceof Uint8Array) return content.slice();
  return new Uint8Array(content.slice(0));
}

function buildGLB(json: unknown, binary?: Uint8Array): ArrayBuffer {
  const payload = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(payload.length / 4) * 4;
  const binaryLength = binary ? Math.ceil(binary.length / 4) * 4 : 0;
  const byteLength = 12 + 8 + jsonLength + (binary ? 8 + binaryLength : 0);
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, byteLength, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buffer, 20, jsonLength).fill(0x20);
  new Uint8Array(buffer, 20, jsonLength).set(payload);
  if (binary) {
    const offset = 20 + jsonLength;
    view.setUint32(offset, binaryLength, true);
    view.setUint32(offset + 4, 0x004e4942, true);
    new Uint8Array(buffer, offset + 8, binaryLength).set(binary);
  }
  return buffer;
}

function buildRawGLB(chunks: Array<{ kind: number; payload: Uint8Array }>): ArrayBuffer {
  const padded = chunks.map(chunk => {
    const length = Math.ceil(chunk.payload.length / 4) * 4;
    const bytes = new Uint8Array(length);
    bytes.fill(0x20);
    bytes.set(chunk.payload);
    return { kind: chunk.kind, bytes };
  });
  const byteLength = 12 + padded.reduce((sum, chunk) => sum + 8 + chunk.bytes.length, 0);
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, byteLength, true);
  let offset = 12;
  for (const chunk of padded) {
    view.setUint32(offset, chunk.bytes.length, true);
    view.setUint32(offset + 4, chunk.kind, true);
    new Uint8Array(buffer, offset + 8, chunk.bytes.length).set(chunk.bytes);
    offset += 8 + chunk.bytes.length;
  }
  return buffer;
}

interface VisualGltfFixture {
  asset: { version: string };
  scene: number;
  scenes: Array<{ nodes: number[] }>;
  nodes: Array<{ name?: string; mesh?: number; children?: number[]; [key: string]: unknown }>;
  meshes: Array<{ primitives: Array<Record<string, unknown>>; [key: string]: unknown }>;
  buffers?: Array<{ byteLength: number; uri?: string; byteOffset?: number }>;
  bufferViews?: Array<Record<string, unknown>>;
  accessors?: Array<Record<string, unknown>>;
  materials?: Array<Record<string, unknown>>;
  images?: Array<{ uri?: string; bufferView?: number; mimeType?: string }>;
  [key: string]: unknown;
}

function visualGltf(): VisualGltfFixture {
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'chair', children: [1] }, { name: 'chair_seat', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    accessors: [{
      bufferView: 0,
      componentType: 5126,
      count: 3,
      type: 'VEC3',
      min: [0, 0, 0],
      max: [1, 0.5, 0.8],
    }],
  };
}

function visualGLB(gltf: VisualGltfFixture = visualGltf(), binary = new Uint8Array(36)): ArrayBuffer {
  return buildGLB(gltf, binary);
}

function fileRef(uri: string, content: FileContent, files: Map<string, Uint8Array>): AssetFileRef {
  const bytes = fileBytes(content);
  files.set(uri, bytes);
  return { uri, sha256: createHash('sha256').update(bytes).digest('hex') };
}

function replaceFile(ref: AssetFileRef, content: FileContent, files: Map<string, Uint8Array>): void {
  const bytes = fileBytes(content);
  files.set(ref.uri, bytes);
  ref.sha256 = createHash('sha256').update(bytes).digest('hex');
}

function mechanismContent(registration: AssetRegistration): string {
  const mechanism = registration.mechanism!;
  return JSON.stringify({
    defaultJointPositions: mechanism.defaultJointPositions,
    joints: mechanism.joints,
    links: mechanism.links,
    rootLinkId: mechanism.rootLinkId,
    coordinateSystem: ASSET_COORDINATE_SYSTEM,
    schema: ASSET_MECHANISM_SCHEMA,
  });
}

function parsedMechanism(registration: AssetRegistration): AssetMechanismFile {
  return JSON.parse(mechanismContent(registration)) as AssetMechanismFile;
}

async function rejectsMechanismContent(
  content: FileContent,
  pattern: RegExp,
  message: string,
): Promise<void> {
  const fixture = makeRegistration('articulated_registered');
  replaceFile(fixture.registration.mechanism!, content, fixture.files);
  await rejectsAsync(
    () => routeAssetWithFileVerification(fixture.registration, 'furniture.open', resolver(fixture.files)),
    pattern,
    message,
  );
}

async function acceptsVisualContent(
  content: FileContent,
  message: string,
  mode: AssetRegistrationMode = 'articulated_registered',
): Promise<void> {
  const fixture = makeRegistration(mode);
  replaceFile(fixture.registration.visual, content, fixture.files);
  try {
    const routed = await routeAssetWithFileVerification(
      fixture.registration,
      mode === 'static_visual' ? ASSET_VISUAL_CAPABILITY : 'furniture.open',
      resolver(fixture.files),
    );
    assert(routed.filesVerified, message);
  } catch (error) {
    console.error(`  实际错误：${error instanceof Error ? error.message : String(error)}`);
    assert(false, message);
  }
}

async function rejectsVisualContent(
  content: FileContent,
  pattern: RegExp,
  message: string,
  mode: AssetRegistrationMode = 'articulated_registered',
): Promise<void> {
  const fixture = makeRegistration(mode);
  replaceFile(fixture.registration.visual, content, fixture.files);
  await rejectsAsync(
    () => routeAssetWithFileVerification(
      fixture.registration,
      mode === 'static_visual' ? ASSET_VISUAL_CAPABILITY : 'furniture.open',
      resolver(fixture.files),
    ),
    pattern,
    message,
  );
}

async function rejectsVisualGltf(
  gltf: VisualGltfFixture,
  pattern: RegExp,
  message: string,
  binary = new Uint8Array(36),
): Promise<void> {
  await rejectsVisualContent(visualGLB(gltf, binary), pattern, message);
}

function sparseVisualGltf(): VisualGltfFixture {
  const gltf = visualGltf();
  gltf.buffers = [{ byteLength: 16 }];
  gltf.bufferViews = [
    { buffer: 0, byteOffset: 0, byteLength: 1 },
    { buffer: 0, byteOffset: 4, byteLength: 12 },
  ];
  gltf.accessors = [{
    componentType: 5126,
    count: 3,
    type: 'VEC3',
    min: [0, 0, 0],
    max: [1, 0.5, 0.8],
    sparse: {
      count: 1,
      indices: { bufferView: 0, componentType: 5121 },
      values: { bufferView: 1 },
    },
  }];
  return gltf;
}

function texturedVisualGltf(): VisualGltfFixture {
  const gltf = visualGltf();
  gltf.images = [{ uri: 'data:image/png;base64,AAAA' }];
  gltf.samplers = [{}];
  gltf.textures = [{ source: 0, sampler: 0 }];
  gltf.materials = [{
    pbrMetallicRoughness: {
      baseColorTexture: { index: 0 },
      metallicRoughnessTexture: { index: 0 },
    },
    normalTexture: { index: 0 },
    occlusionTexture: { index: 0 },
    emissiveTexture: { index: 0 },
  }];
  (gltf.meshes[0].primitives[0] as Record<string, unknown>).material = 0;
  return gltf;
}

function makeRegistration(mode: AssetRegistrationMode): { registration: AssetRegistration; files: Map<string, Uint8Array> } {
  const articulated = mode === 'articulated_registered';
  const files = new Map<string, Uint8Array>();
  const visual = fileRef('visual/chair.glb', visualGLB(), files);
  const license = fileRef('licenses/CC-BY-4.0.txt', 'license-bytes', files);
  const source = fileRef('sources/chair-reference.json', 'source-bytes', files);
  const referenceImage = fileRef('references/chair.png', 'reference-bytes', files);
  const mechanismRef = articulated ? fileRef('mechanism/chair.json', 'mechanism-bytes', files) : null;
  const registration: AssetRegistration = {
    schema: ASSET_REGISTRATION_SCHEMA,
    id: 'chair-001',
    version: '1.0.0',
    mode,
    visualOnly: !articulated,
    coordinateSystem: ASSET_COORDINATE_SYSTEM,
    visual: {
      ...visual,
      defaultPose: { position: [1.2, 0, 2.4], yawRadians: 0 },
    },
    mechanism: mechanismRef ? {
      ...mechanismRef,
      rootLinkId: 'base',
      links: [
        { id: 'base', visualNode: 'chair' },
        { id: 'seat', visualNode: 'chair_seat' },
      ],
      joints: [{
        id: 'seat_slide',
        type: 'prismatic',
        parent: 'base',
        child: 'seat',
        origin: { xyzM: [0, 0, 0], rpyRad: [0, 0, 0] },
        axis: [1, 0, 0],
        limit: { lower: 0, upper: 0.2, velocity: 0.5, positionUnit: 'm', velocityUnit: 'm/s' },
      }],
      defaultJointPositions: { seat_slide: 0 },
    } : null,
    capabilities: articulated ? [ASSET_VISUAL_CAPABILITY, 'furniture.open'] : [ASSET_VISUAL_CAPABILITY],
    license: { spdx: 'CC-BY-4.0', attribution: 'Fixture author', evidence: license },
    provenance: { source, generator: 'f26-fixture' },
    referenceImage,
    modelParameters: {
      provider: 'local-fixture',
      model: 'chair-v1',
      parametersHash: 'b'.repeat(64),
      parameters: { style: 'wood', seed: 7 },
    },
  };
  if (articulated) replaceFile(registration.mechanism!, mechanismContent(registration), files);
  return { registration, files };
}

function resolver(files: Map<string, Uint8Array>, reads?: string[]): AssetFileResolver {
  return async uri => {
    reads?.push(uri);
    const bytes = files.get(uri);
    return bytes ? bytes.slice() : null;
  };
}

const staticFixture = makeRegistration('static_visual');
const articulatedFixture = makeRegistration('articulated_registered');

const staticReads: string[] = [];
const verifiedStatic = await verifyAssetRegistrationFiles(staticFixture.registration, resolver(staticFixture.files, staticReads));
assert(verifiedStatic.mode === 'static_visual', 'static visual 的真实引用文件全部通过校验');
assert(staticReads.length === 4 && staticReads.includes('references/chair.png'), '视觉/许可/来源/参考图均实际读取');

const articulatedReads: string[] = [];
const verifiedArticulated = await verifyAssetRegistrationFiles(articulatedFixture.registration, resolver(articulatedFixture.files, articulatedReads));
assert(verifiedArticulated.mode === 'articulated_registered', 'articulated registered 的真实引用文件全部通过校验');
assert(articulatedReads.length === 5 && articulatedReads.includes('mechanism/chair.json'), '机构文件也实际读取并通过内容校验（对象键顺序无关）');

const sharedReference = copy(staticFixture.registration);
sharedReference.referenceImage = { ...sharedReference.visual };
const sharedReads: string[] = [];
await verifyAssetRegistrationFiles(sharedReference, resolver(staticFixture.files, sharedReads));
assert(sharedReads.length === 3, '同一 URI 且同哈希的引用只读取一次');

const conflictingReference = copy(staticFixture.registration);
conflictingReference.referenceImage = { uri: conflictingReference.visual.uri, sha256: 'f'.repeat(64) };
let conflictError: unknown;
try {
  registerAsset(conflictingReference);
} catch (error) {
  conflictError = error;
}
assert(conflictError instanceof Error && /哈希冲突/.test(conflictError.message), '同一 URI 的不同哈希在登记时拒绝');

const sharedMechanism = copy(articulatedFixture.registration);
sharedMechanism.mechanism!.uri = sharedMechanism.visual.uri;
let sharedMechanismError: unknown;
try {
  registerAsset(sharedMechanism);
} catch (error) {
  sharedMechanismError = error;
}
assert(sharedMechanismError instanceof Error && /不同.*文件/.test(sharedMechanismError.message), '机构表示与视觉表示不得共用同一文件');

const missingFiles = copy(articulatedFixture.registration);
const missingReads: string[] = [];
const refs = [
  missingFiles.visual,
  missingFiles.mechanism!,
  missingFiles.license.evidence,
  missingFiles.provenance.source,
  missingFiles.referenceImage,
];
for (const ref of refs) {
  const files = new Map(articulatedFixture.files);
  files.delete(ref.uri);
  await rejectsAsync(
    () => verifyAssetRegistrationFiles(missingFiles, resolver(files, missingReads)),
    new RegExp(`缺少 .*：${ref.uri.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
    `缺失 ${ref.uri} 显式失败`,
  );
}

for (const ref of refs) {
  const files = new Map(articulatedFixture.files);
  files.set(ref.uri, new TextEncoder().encode('tampered'));
  await rejectsAsync(
    () => verifyAssetRegistrationFiles(missingFiles, resolver(files)),
    /SHA-256 不匹配/,
    `损坏 ${ref.uri} 显式失败`,
  );
}

await rejectsAsync(
  () => verifyAssetRegistrationFiles(staticFixture.registration, async () => { throw new Error('read failed'); }),
  /无法读取 visual/,
  '文件读取异常显式失败',
);
await rejectsAsync(
  () => verifyAssetRegistrationFiles(staticFixture.registration, (async () => ({ bad: true })) as unknown as AssetFileResolver),
  /文件内容无效/,
  '非字节文件返回值显式失败',
);

const verifiedRoute = await routeAssetWithFileVerification(
  articulatedFixture.registration,
  'furniture.open',
  resolver(articulatedFixture.files),
);
assert(verifiedRoute.route === 'execute' && verifiedRoute.filesVerified && verifiedRoute.mechanismUri === 'mechanism/chair.json', '文件验证后可显式路由到机构执行');
assert(routeAsset(articulatedFixture.registration, 'furniture.open').filesVerified === false, '纯契约路由明确标记文件未验证');

const missingMechanismFiles = new Map(articulatedFixture.files);
missingMechanismFiles.delete('mechanism/chair.json');
await rejectsAsync(
  () => routeAssetWithFileVerification(articulatedFixture.registration, 'furniture.open', resolver(missingMechanismFiles)),
  /缺少 mechanism/,
  '机构文件缺失时不得路由执行',
);
await rejectsAsync(
  () => routeAssetWithFileVerification(staticFixture.registration, 'furniture.open', resolver(staticFixture.files)),
  /不得进入执行链/,
  '文件验证不会把 static visual 升级为执行资产',
);

let mutated = false;
const mutationFixture = makeRegistration('articulated_registered');
const mutationRoute = await routeAssetWithFileVerification(
  mutationFixture.registration,
  'furniture.open',
  async uri => {
    if (!mutated) {
      mutationFixture.registration.mechanism!.uri = 'mechanism/swapped.json';
      mutated = true;
    }
    const bytes = mutationFixture.files.get(uri);
    return bytes ? bytes.slice() : null;
  },
);
assert(mutationRoute.route === 'execute' && mutationRoute.mechanismUri === 'mechanism/chair.json', '异步读取期间篡改原对象不会替换已验证快照');

const sharedMechanismEvidence = copy(articulatedFixture.registration);
sharedMechanismEvidence.mechanism!.uri = sharedMechanismEvidence.license.evidence.uri;
let sharedMechanismEvidenceError: unknown;
try {
  registerAsset(sharedMechanismEvidence);
} catch (error) {
  sharedMechanismEvidenceError = error;
}
assert(sharedMechanismEvidenceError instanceof Error && /不同.*文件/.test(sharedMechanismEvidenceError.message), '机构文件也不得与许可证据共用 URI');

const arrayBufferFixture = makeRegistration('articulated_registered');
const arrayBufferResolver = resolver(arrayBufferFixture.files);
const mechanismBytes = arrayBufferFixture.files.get('mechanism/chair.json')!;
const mechanismArrayBuffer = mechanismBytes.buffer.slice(
  mechanismBytes.byteOffset,
  mechanismBytes.byteOffset + mechanismBytes.byteLength,
) as ArrayBuffer;
await verifyAssetRegistrationFiles(arrayBufferFixture.registration, async uri =>
  uri === 'mechanism/chair.json' ? mechanismArrayBuffer : arrayBufferResolver(uri));
assert(true, '机构文件接受 ArrayBuffer 字节输入');

const mutableFixture = makeRegistration('articulated_registered');
const mutableMechanism = mutableFixture.files.get('mechanism/chair.json')!.slice();
const originalDigest = globalThis.crypto.subtle.digest;
const nativeDigest = originalDigest.bind(globalThis.crypto.subtle);
let mechanismServed = false;
let mutatedDuringHash = false;
globalThis.crypto.subtle.digest = (async (...args: Parameters<SubtleCrypto['digest']>) => {
  const result = await nativeDigest(...args);
  if (mechanismServed && !mutatedDuringHash) {
    mutableMechanism.fill(0);
    mutatedDuringHash = true;
  }
  return result;
}) as SubtleCrypto['digest'];
try {
  await verifyAssetRegistrationFiles(mutableFixture.registration, async uri => {
    if (uri === 'mechanism/chair.json') {
      mechanismServed = true;
      return mutableMechanism;
    }
    const bytes = mutableFixture.files.get(uri);
    return bytes ? bytes.slice() : null;
  });
} finally {
  globalThis.crypto.subtle.digest = originalDigest;
}
assert(mutatedDuringHash, '机构解析使用哈希时的稳定字节快照，避免异步篡改');

await rejectsMechanismContent('{not-json', /不是合法 JSON/, '哈希正确的畸形机构 JSON 不得路由执行');
await rejectsMechanismContent(
  JSON.stringify({ ...parsedMechanism(articulatedFixture.registration), schema: 'robomo.asset-mechanism/9.9' }),
  /schema 无效/,
  '错误机构 schema 不得路由执行',
);
await rejectsMechanismContent(
  JSON.stringify({ ...parsedMechanism(articulatedFixture.registration), coordinateSystem: 'other' }),
  /坐标约定无效/,
  '错误机构坐标约定不得路由执行',
);

const mismatchedLink = parsedMechanism(articulatedFixture.registration);
mismatchedLink.links[1].visualNode = 'another_node';
await rejectsMechanismContent(
  JSON.stringify(mismatchedLink),
  /内容与资产登记不一致/,
  '机构 link 与内联登记不一致不得路由执行',
);

const mismatchedLimit = parsedMechanism(articulatedFixture.registration);
mismatchedLimit.joints[0].limit!.upper = 0.3;
await rejectsMechanismContent(
  JSON.stringify(mismatchedLimit),
  /内容与资产登记不一致/,
  '机构 limit 与内联登记不一致不得路由执行',
);

const mismatchedDefault = parsedMechanism(articulatedFixture.registration);
mismatchedDefault.defaultJointPositions.seat_slide = 0.1;
await rejectsMechanismContent(
  JSON.stringify(mismatchedDefault),
  /内容与资产登记不一致/,
  '机构默认关节位置与内联登记不一致不得路由执行',
);

await rejectsMechanismContent(
  JSON.stringify({ ...parsedMechanism(articulatedFixture.registration), extra: true }),
  /内容与资产登记不一致/,
  '机构文件额外字段不得路由执行',
);
await rejectsMechanismContent(
  JSON.stringify({ ...parsedMechanism(articulatedFixture.registration), apiKey: 'secret' }),
  /禁止的密钥/,
  '机构文件 secret 字段不得路由执行',
);
await rejectsMechanismContent(
  JSON.stringify({ schema: ASSET_MECHANISM_SCHEMA, coordinateSystem: ASSET_COORDINATE_SYSTEM, rootLinkId: 'base' }),
  /非空 links 与 joints/,
  '机构文件缺少 links 或 joints 不得路由执行',
);

const invalidGraph = parsedMechanism(articulatedFixture.registration);
invalidGraph.joints[0].parent = 'missing_link';
await rejectsMechanismContent(
  JSON.stringify(invalidGraph),
  /引用未知 link/,
  '机构文件非法图引用不得路由执行',
);
await rejectsMechanismContent(
  new Uint8Array([0xc3, 0x28]),
  /不是有效 UTF-8/,
  '哈希正确的非 UTF-8 机构文件不得路由执行',
);

await rejectsVisualContent('not-a-glb', /GLB (magic 无效|容器过短)/, '哈希正确的非 GLB 视觉文件不得路由执行');

const wrongGlbVersion = new Uint8Array(visualGLB());
new DataView(wrongGlbVersion.buffer).setUint32(4, 1, true);
await rejectsVisualContent(wrongGlbVersion, /GLB 版本无效/, '错误 GLB 版本不得路由执行');

const wrongGlbLength = new Uint8Array(visualGLB());
new DataView(wrongGlbLength.buffer).setUint32(8, wrongGlbLength.length - 4, true);
await rejectsVisualContent(wrongGlbLength, /声明长度无效/, '错误 GLB 声明长度不得路由执行');

const unalignedChunk = new Uint8Array(visualGLB());
const jsonChunkLength = new DataView(unalignedChunk.buffer).getUint32(12, true);
new DataView(unalignedChunk.buffer).setUint32(12, jsonChunkLength - 1, true);
await rejectsVisualContent(unalignedChunk, /未按 4 字节对齐/, '未对齐 GLB chunk 不得路由执行');

const oversizedChunk = new Uint8Array(visualGLB());
new DataView(oversizedChunk.buffer).setUint32(12, oversizedChunk.length, true);
await rejectsVisualContent(oversizedChunk, /chunk 越界/, '越界 GLB chunk 不得路由执行');

const jsonPayload = new TextEncoder().encode(JSON.stringify(visualGltf()));
await rejectsVisualContent(
  buildRawGLB([{ kind: 0x12345678, payload: new Uint8Array(0) }, { kind: 0x4e4f534a, payload: jsonPayload }]),
  /JSON chunk 必须为首个/,
  'JSON 不是首个 GLB chunk 时不得路由执行',
);
await rejectsVisualContent(
  buildRawGLB([{ kind: 0x4e4f534a, payload: jsonPayload }, { kind: 0x4e4f534a, payload: jsonPayload }]),
  /重复 JSON chunk/,
  '重复 GLB JSON chunk 不得路由执行',
);
await rejectsVisualContent(
  buildRawGLB([
    { kind: 0x4e4f534a, payload: jsonPayload },
    { kind: 0x004e4942, payload: new Uint8Array(4) },
    { kind: 0x004e4942, payload: new Uint8Array(4) },
  ]),
  /重复 BIN chunk/,
  '重复 GLB BIN chunk 不得路由执行',
);

const malformedJson = new Uint8Array(visualGLB());
malformedJson[20] = 0x7b;
malformedJson[21] = 0x78;
await rejectsVisualContent(malformedJson, /JSON chunk 解析失败/, '畸形 GLB JSON 不得路由执行');

const nonUtf8Json = new Uint8Array(visualGLB());
nonUtf8Json[20] = 0xc3;
nonUtf8Json[21] = 0x28;
await rejectsVisualContent(nonUtf8Json, /不是有效 UTF-8/, '非 UTF-8 GLB JSON 不得路由执行');

await rejectsVisualContent(
  buildRawGLB([{ kind: 0x4e4f534a, payload: new TextEncoder().encode('{"overflow":1e400}') }]),
  /含非有限数/,
  'GLB JSON 非有限数不得路由执行',
);

const wrongAssetVersion = visualGltf();
wrongAssetVersion.asset.version = '1.0';
await rejectsVisualContent(visualGLB(wrongAssetVersion), /asset.version 无效/, '错误 glTF asset 版本不得路由执行');

const duplicateNodeName = visualGltf();
duplicateNodeName.nodes[1].name = 'chair';
await rejectsVisualContent(visualGLB(duplicateNodeName), /节点名重复/, '重复 GLB 节点名导致绑定歧义时不得路由执行');

const missingVisualNode = visualGltf();
missingVisualNode.nodes[1].name = 'another_node';
await rejectsVisualContent(visualGLB(missingVisualNode), /visualNode 不存在/, '机构 visualNode 不存在时不得路由执行');

const unreachableVisualNode = visualGltf();
unreachableVisualNode.nodes.push({ name: 'render_root', mesh: 0 });
unreachableVisualNode.scenes[0].nodes = [2];
await rejectsVisualContent(visualGLB(unreachableVisualNode), /不在默认场景可达树/, '机构 visualNode 不可达时不得路由执行');

const cyclicNodes = visualGltf();
cyclicNodes.nodes.push({ name: 'cycle_a', children: [3] }, { name: 'cycle_b', children: [2] });
await rejectsVisualContent(visualGLB(cyclicNodes), /节点图含环/, 'GLB 节点环不得路由执行');

const multipleParents = visualGltf();
multipleParents.nodes.push({ name: 'other_root', children: [1] });
multipleParents.scenes[0].nodes = [0, 2];
await rejectsVisualContent(visualGLB(multipleParents), /多个父节点/, 'GLB 节点多父引用不得路由执行');

const invalidMeshReference = visualGltf();
invalidMeshReference.nodes[1].mesh = 99;
await rejectsVisualContent(visualGLB(invalidMeshReference), /mesh 引用无效/, 'GLB 节点非法 mesh 引用不得路由执行');

const noRenderableMesh = visualGltf();
delete noRenderableMesh.nodes[1].mesh;
await rejectsVisualContent(visualGLB(noRenderableMesh), /没有可渲染 mesh/, 'GLB 默认场景无 mesh 时不得路由执行');

const externalBuffer = visualGltf();
externalBuffer.buffers![0].uri = 'buffers/chair.bin';
await rejectsVisualContent(visualGLB(externalBuffer), /外部 buffer/, '无依赖清单时外部 GLB buffer 不得路由执行');

const externalImage = visualGltf();
externalImage.images = [{ uri: 'textures/chair.png' }];
await rejectsVisualContent(visualGLB(externalImage), /外部 image/, '无依赖清单时外部 GLB image 不得路由执行');

const missingBinary = visualGltf();
await rejectsVisualContent(visualGLB(missingBinary, new Uint8Array(0)), /内嵌 buffer 超出 BIN/, '隐式 buffer 缺少足够 BIN 数据时不得路由执行');

const multipleImplicitBuffers = visualGltf();
multipleImplicitBuffers.buffers!.push({ byteLength: 1 });
await rejectsVisualContent(visualGLB(multipleImplicitBuffers), /多个隐式 BIN buffer/, '多个隐式 GLB buffer 不得路由执行');

const secretGlb = visualGltf();
secretGlb.extensions = { apiKey: 'secret' };
await rejectsVisualContent(visualGLB(secretGlb), /禁止的密钥/, '视觉 GLB secret 字段不得路由执行');

const ambiguousImage = visualGltf();
ambiguousImage.images = [{ uri: 'data:image/png;base64,AAAA', bufferView: 0 }];
await rejectsVisualContent(visualGLB(ambiguousImage), /必须且只能声明 uri 或 bufferView/, 'GLB image 资源来源歧义时不得路由执行');

const sourcelessImage = visualGltf();
sourcelessImage.images = [{}];
await rejectsVisualContent(visualGLB(sourcelessImage), /必须且只能声明 uri 或 bufferView/, 'GLB image 缺少资源来源时不得路由执行');

const invalidImageView = visualGltf();
invalidImageView.images = [{ bufferView: 99 }];
await rejectsVisualContent(visualGLB(invalidImageView), /image bufferView 引用无效/, 'GLB image 非法 bufferView 不得路由执行');

const htmlBuffer = visualGltf();
htmlBuffer.buffers![0].uri = 'data:text/html;base64,AAAA';
await rejectsVisualContent(visualGLB(htmlBuffer), /外部 buffer/, 'GLB buffer data URI MIME 无效时不得路由执行');

const htmlImage = visualGltf();
htmlImage.images = [{ uri: 'data:text/html;base64,AAAA' }];
await rejectsVisualContent(visualGLB(htmlImage), /外部 image/, 'GLB image data URI MIME 无效时不得路由执行');

const emptyImageData = visualGltf();
emptyImageData.images = [{ uri: 'data:image/png;base64,' }];
await rejectsVisualContent(visualGLB(emptyImageData), /外部 image/, 'GLB image 空 data URI 不得路由执行');

await rejectsVisualContent('not-a-glb', /GLB (magic 无效|容器过短)/, 'static visual 同样必须通过真实 GLB 内容校验', 'static_visual');

type GeometryCase = [string, (gltf: VisualGltfFixture) => void, RegExp];

const invalidBuffers: GeometryCase[] = [
  ['缺少 buffers', g => { delete g.buffers; }, /buffers 无效/],
  ['buffer.byteLength 为零', g => { g.buffers![0].byteLength = 0; }, /byteLength 必须为正整数/],
  ['隐式 buffer.byteOffset 未对齐', g => { g.buffers![0].byteOffset = 1; }, /buffer.byteOffset 未对齐/],
  ['隐式 buffer.byteOffset 越界', g => { g.buffers![0].byteOffset = 40; }, /内嵌 buffer 超出 BIN/],
  ['隐式 buffer 长度超过 BIN', g => { g.buffers![0].byteLength = 40; }, /内嵌 buffer 超出 BIN/],
  ['data URI buffer 声明 byteOffset', g => {
    g.buffers![0].uri = `data:application/octet-stream;base64,${Buffer.alloc(36).toString('base64')}`;
    g.buffers![0].byteOffset = 0;
  }, /data URI buffer 不得声明 byteOffset/],
  ['data URI buffer 长度不匹配', g => {
    g.buffers![0].uri = `data:application/octet-stream;base64,${Buffer.alloc(35).toString('base64')}`;
  }, /data URI buffer 长度不匹配/],
  ['data URI buffer base64 畸形', g => {
    g.buffers![0].uri = 'data:application/octet-stream;base64,!!!!';
  }, /外部 buffer/],
  ['data URI buffer 百分号编码畸形', g => {
    g.buffers![0].uri = `data:application/octet-stream,${'%GG'.repeat(36)}`;
  }, /外部 buffer/],
];
for (const [name, mutate, pattern] of invalidBuffers) {
  const gltf = visualGltf();
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`);
}

const invalidBufferViews: GeometryCase[] = [
  ['bufferView.buffer 缺失', g => { delete g.bufferViews![0].buffer; }, /bufferView.buffer 无效/],
  ['bufferView.buffer 越界', g => { g.bufferViews![0].buffer = 1; }, /bufferView.buffer 引用无效/],
  ['bufferView.byteOffset 导致 accessor 未对齐', g => {
    g.bufferViews![0].byteOffset = 2;
    g.bufferViews![0].byteLength = 34;
  }, /accessor 未对齐/],
  ['bufferView.byteLength 为零', g => { g.bufferViews![0].byteLength = 0; }, /byteLength 必须为正整数/],
  ['bufferView 超出 buffer', g => { g.bufferViews![0].byteLength = 40; }, /bufferView 超出范围/],
  ['bufferView.byteStride 小于 4', g => { g.bufferViews![0].byteStride = 2; }, /byteStride 无效/],
  ['bufferView.byteStride 大于 252', g => { g.bufferViews![0].byteStride = 256; }, /byteStride 无效/],
  ['bufferView.byteStride 非 4 倍数', g => { g.bufferViews![0].byteStride = 10; }, /byteStride 无效/],
  ['bufferView.target 无效', g => { g.bufferViews![0].target = 1; }, /target 无效/],
  ['索引 bufferView 声明 stride', g => { g.bufferViews![0].target = 34963; g.bufferViews![0].byteStride = 12; }, /索引 bufferView 不得声明 byteStride/],
];
for (const [name, mutate, pattern] of invalidBufferViews) {
  const gltf = visualGltf();
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`);
}

const invalidAccessors: GeometryCase[] = [
  ['accessor.type 无效', g => { g.accessors![0].type = 'VEC5'; }, /accessor.type 无效/],
  ['accessor.componentType 无效', g => { g.accessors![0].componentType = 9999; }, /componentType 无效/],
  ['accessor.count 为零', g => { g.accessors![0].count = 0; }, /count 必须为正整数/],
  ['accessor 缺少数据来源', g => { delete g.accessors![0].bufferView; }, /缺少数据来源/],
  ['无 bufferView 却声明 byteOffset', g => {
    delete g.accessors![0].bufferView;
    g.accessors![0].sparse = { count: 0, indices: { bufferView: 0, componentType: 5121 }, values: { bufferView: 0 } };
    g.accessors![0].byteOffset = 0;
  }, /无 bufferView 的 accessor 不得声明 byteOffset/],
  ['accessor.bufferView 越界', g => { g.accessors![0].bufferView = 1; }, /bufferView 引用无效/],
  ['accessor.byteOffset 未对齐', g => { g.accessors![0].byteOffset = 1; }, /accessor 未对齐/],
  ['accessor.byteOffset 相对 bufferView 未对齐', g => {
    g.bufferViews!.push({ buffer: 0, byteOffset: 1, byteLength: 2 });
    g.accessors!.push({ bufferView: 1, byteOffset: 1, componentType: 5123, count: 1, type: 'SCALAR' });
  }, /accessor 未对齐/],
  ['accessor.byteStride 小于元素', g => { g.bufferViews![0].byteStride = 8; }, /byteStride 小于 accessor 元素/],
  ['accessor 数据超出 bufferView', g => { g.accessors![0].byteOffset = 28; }, /accessor 超出范围/],
  ['accessor 数据范围溢出', g => { g.accessors![0].count = Number.MAX_SAFE_INTEGER; }, /数据范围过大/],
  ['FLOAT accessor 归一化', g => { g.accessors![0].normalized = true; }, /normalized 类型无效/],
  ['矩阵 accessor 归一化', g => {
    g.accessors![0].type = 'MAT3';
    g.accessors![0].componentType = 5121;
    g.accessors![0].normalized = true;
    g.accessors![0].count = 1;
    g.accessors![0].min = Array(9).fill(0);
    g.accessors![0].max = Array(9).fill(1);
  }, /矩阵 accessor 不得归一化/],
  ['accessor.min 分量数错误', g => { g.accessors![0].min = [0, 0]; }, /accessor.min 无效/],
  ['accessor.max 含非有限值', g => { g.accessors![0].max = [1, Infinity, 1]; }, /accessor.max 无效/],
];
for (const [name, mutate, pattern] of invalidAccessors) {
  const gltf = visualGltf();
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`);
}

const invalidSparse: GeometryCase[] = [
  ['sparse.count 为零', g => {
    (g.accessors![0].sparse as Record<string, unknown>).count = 0;
  }, /sparse.count 必须为正整数/],
  ['sparse.indices.componentType 无效', g => {
    ((g.accessors![0].sparse as Record<string, unknown>).indices as Record<string, unknown>).componentType = 5126;
  }, /sparse.indices.componentType 无效/],
  ['sparse.indices.bufferView 越界', g => {
    ((g.accessors![0].sparse as Record<string, unknown>).indices as Record<string, unknown>).bufferView = 9;
  }, /sparse.indices.bufferView 引用无效/],
  ['sparse.indices.bufferView 使用 stride', g => {
    g.bufferViews![0].byteStride = 4;
  }, /sparse.indices 不得使用 byteStride/],
  ['sparse.indices.bufferView 使用 target', g => {
    g.bufferViews![0].target = 34962;
  }, /sparse.indices 不得使用 target/],
  ['sparse.indices.byteOffset 相对 bufferView 未对齐', g => {
    ((g.accessors![0].sparse as Record<string, unknown>).indices as Record<string, unknown>).componentType = 5123;
    g.bufferViews![0].byteOffset = 1;
    g.bufferViews![0].byteLength = 2;
    ((g.accessors![0].sparse as Record<string, unknown>).indices as Record<string, unknown>).byteOffset = 1;
  }, /sparse.indices.byteOffset 未对齐/],
  ['sparse.indices 数据越界', g => {
    ((g.accessors![0].sparse as Record<string, unknown>).indices as Record<string, unknown>).byteOffset = 2;
  }, /sparse.indices 超出范围/],
  ['sparse.values.bufferView 使用 stride', g => {
    g.bufferViews![1].byteStride = 12;
  }, /sparse.values 不得使用 byteStride/],
  ['sparse.values.bufferView 使用 target', g => {
    g.bufferViews![1].target = 34963;
  }, /sparse.values 不得使用 target/],
  ['sparse.values.byteOffset 相对 bufferView 未对齐', g => {
    g.bufferViews![1].byteOffset = 1;
    g.bufferViews![1].byteLength = 15;
    ((g.accessors![0].sparse as Record<string, unknown>).values as Record<string, unknown>).byteOffset = 3;
  }, /sparse.values.byteOffset 未对齐/],
  ['sparse.values 数据越界', g => {
    g.bufferViews![1].byteLength = 11;
  }, /sparse.values 超出范围/],
  ['sparse.count 超过 accessor.count', g => {
    g.buffers![0].byteLength = 52;
    g.bufferViews![0].byteLength = 4;
    g.bufferViews![1].byteLength = 48;
    (g.accessors![0].sparse as Record<string, unknown>).count = 4;
  }, /sparse.count 超过 accessor.count/],
];
for (const [name, mutate, pattern] of invalidSparse) {
  const gltf = sparseVisualGltf();
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`, new Uint8Array(52));
}

const invalidPrimitives: GeometryCase[] = [
  ['primitive.attributes 为空', g => {
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = {};
  }, /attributes 无效/],
  ['primitive 缺少 POSITION', g => {
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { NORMAL: 0 };
  }, /属性 POSITION 无效/],
  ['POSITION 类型不是 VEC3', g => {
    g.accessors![0].type = 'VEC2';
    g.accessors![0].min = [0, 0];
    g.accessors![0].max = [1, 1];
  }, /POSITION accessor 类型无效/],
  ['POSITION 使用归一化整数', g => {
    g.accessors![0].componentType = 5121;
    g.accessors![0].normalized = true;
  }, /POSITION accessor 类型无效/],
  ['未知标准属性语义', g => {
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { BOGUS: 0 };
  }, /属性语义无效/],
  ['POSITION 缺少 min/max', g => { delete g.accessors![0].min; }, /缺少 min\/max/],
  ['primitive.mode 越界', g => {
    (g.meshes[0].primitives[0] as Record<string, unknown>).mode = 7;
  }, /primitive.mode 无效/],
  ['primitive.material 越界', g => {
    (g.meshes[0].primitives[0] as Record<string, unknown>).material = 0;
  }, /material 引用无效/],
  ['morph target 语义无效', g => {
    (g.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ JOINTS_0: 0 }];
  }, /morph target 语义无效/],
];
for (const [name, mutate, pattern] of invalidPrimitives) {
  const gltf = visualGltf();
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`);
}

const invalidAttributeTypes: GeometryCase[] = [
  ['NORMAL 类型不是 VEC3', g => {
    g.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC4' });
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, NORMAL: 1 };
  }, /NORMAL accessor 类型无效/],
  ['TANGENT 类型不是 VEC4', g => {
    g.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' });
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, TANGENT: 1 };
  }, /TANGENT accessor 类型无效/],
  ['TEXCOORD 类型不是 VEC2', g => {
    g.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'SCALAR' });
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, TEXCOORD_0: 1 };
  }, /TEXCOORD_0 accessor 类型无效/],
  ['COLOR 类型不是 VEC3/VEC4', g => {
    g.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC2' });
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, COLOR_0: 1 };
  }, /COLOR_0 accessor 类型无效/],
  ['JOINTS 类型不是 VEC4', g => {
    g.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' });
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, JOINTS_0: 1 };
  }, /JOINTS_0 accessor 类型无效/],
  ['JOINTS 归一化', g => {
    g.accessors!.push({ bufferView: 0, componentType: 5121, count: 3, type: 'VEC4', normalized: true });
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, JOINTS_0: 1 };
  }, /JOINTS_0 accessor 类型无效/],
  ['WEIGHTS 类型不是 VEC4', g => {
    g.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' });
    (g.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, WEIGHTS_0: 1 };
  }, /WEIGHTS_0 accessor 类型无效/],
];
for (const [name, mutate, pattern] of invalidAttributeTypes) {
  const gltf = visualGltf();
  gltf.buffers![0].byteLength = 48;
  gltf.bufferViews![0].byteLength = 48;
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`, new Uint8Array(48));
}

const attributeCountMismatch = visualGltf();
attributeCountMismatch.buffers![0].byteLength = 60;
attributeCountMismatch.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 24 });
attributeCountMismatch.accessors!.push({ bufferView: 1, componentType: 5126, count: 2, type: 'VEC3' });
(attributeCountMismatch.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, NORMAL: 1 };
await rejectsVisualGltf(attributeCountMismatch, /顶点数不一致/, '不同属性顶点数不一致不得路由执行', new Uint8Array(60));

const invalidIndexTypes: GeometryCase[] = [
  ['索引不是 SCALAR', g => { g.accessors![1].type = 'VEC3'; }, /indices accessor 类型无效/],
  ['索引归一化', g => { g.accessors![1].normalized = true; }, /indices accessor 类型无效/],
  ['索引使用 FLOAT', g => { g.accessors![1].componentType = 5126; }, /indices accessor 类型无效/],
];
for (const [name, mutate, pattern] of invalidIndexTypes) {
  const gltf = visualGltf();
  gltf.buffers![0].byteLength = 72;
  gltf.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 36 });
  gltf.accessors!.push({ bufferView: 1, componentType: 5121, count: 3, type: 'SCALAR' });
  (gltf.meshes[0].primitives[0] as Record<string, unknown>).indices = 1;
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`, new Uint8Array(72));
}

const invalidTriangleCount = visualGltf();
invalidTriangleCount.buffers![0].byteLength = 38;
invalidTriangleCount.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 2 });
invalidTriangleCount.accessors!.push({ bufferView: 1, componentType: 5121, count: 2, type: 'SCALAR' });
(invalidTriangleCount.meshes[0].primitives[0] as Record<string, unknown>).indices = 1;
await rejectsVisualGltf(invalidTriangleCount, /图元元素数量无效/, '三角形索引数量非 3 倍数不得路由执行', new Uint8Array(38));

const invalidMorphCount = visualGltf();
invalidMorphCount.buffers![0].byteLength = 60;
invalidMorphCount.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 24 });
invalidMorphCount.accessors!.push({ bufferView: 1, componentType: 5126, count: 2, type: 'VEC3' });
(invalidMorphCount.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ POSITION: 1 }];
await rejectsVisualGltf(invalidMorphCount, /morph target POSITION 顶点数不一致/, 'morph target 顶点数不一致不得路由执行', new Uint8Array(60));

const invalidImageMime = visualGltf();
invalidImageMime.buffers![0].byteLength = 40;
invalidImageMime.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 4 });
invalidImageMime.images = [{ bufferView: 1 }];
await rejectsVisualGltf(invalidImageMime, /image.mimeType 无效/, 'GLB image bufferView 缺少 MIME 不得路由执行', new Uint8Array(40));

const invalidImageStride = visualGltf();
invalidImageStride.buffers![0].byteLength = 40;
invalidImageStride.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 4, byteStride: 4 });
invalidImageStride.images = [{ bufferView: 1, mimeType: 'image/png' }];
await rejectsVisualGltf(invalidImageStride, /image bufferView 不得声明 byteStride 或 target/, 'GLB image bufferView 使用 stride 不得路由执行', new Uint8Array(40));

const invalidImageTarget = visualGltf();
invalidImageTarget.buffers![0].byteLength = 40;
invalidImageTarget.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 4, target: 34962 });
invalidImageTarget.images = [{ bufferView: 1, mimeType: 'image/png' }];
await rejectsVisualGltf(invalidImageTarget, /image bufferView 不得声明 byteStride 或 target/, 'GLB image bufferView 使用 target 不得路由执行', new Uint8Array(40));

const interleavedGltf = visualGltf();
interleavedGltf.buffers![0].byteLength = 72;
interleavedGltf.bufferViews = [{ buffer: 0, byteOffset: 0, byteLength: 72, byteStride: 24 }];
interleavedGltf.accessors = [
  { bufferView: 0, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0.5, 0.8] },
  { bufferView: 0, byteOffset: 12, componentType: 5126, count: 3, type: 'VEC3' },
];
(interleavedGltf.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, NORMAL: 1 };
await acceptsVisualContent(visualGLB(interleavedGltf, new Uint8Array(72)), '合法交错 bufferView 应通过');

const sharedAttributeViewWithoutStride = visualGltf();
sharedAttributeViewWithoutStride.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' });
(sharedAttributeViewWithoutStride.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, NORMAL: 1 };
await rejectsVisualGltf(sharedAttributeViewWithoutStride, /共享 bufferView 的顶点属性必须声明 byteStride/, '多个顶点属性共享无 stride 的 bufferView 不得路由执行');

const crossPrimitiveSharedView = visualGltf();
crossPrimitiveSharedView.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0.5, 0.8] });
(crossPrimitiveSharedView.meshes[0].primitives as unknown[]).push({ attributes: { POSITION: 1 } });
await rejectsVisualGltf(crossPrimitiveSharedView, /共享 bufferView 的顶点属性必须声明 byteStride/, '跨 primitive 共享无 stride 的 bufferView 不得路由执行');

const baseMorphSharedView = visualGltf();
baseMorphSharedView.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' });
(baseMorphSharedView.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ POSITION: 1 }];
await rejectsVisualGltf(baseMorphSharedView, /共享 bufferView 的顶点属性必须声明 byteStride/, '基础属性与 morph 共享无 stride 的 bufferView 不得路由执行');

const crossPrimitiveStridedView = visualGltf();
crossPrimitiveStridedView.bufferViews![0].byteStride = 12;
crossPrimitiveStridedView.accessors!.push({ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0.5, 0.8] });
(crossPrimitiveStridedView.meshes[0].primitives as unknown[]).push({ attributes: { POSITION: 1 } });
await acceptsVisualContent(visualGLB(crossPrimitiveStridedView), '跨 primitive 共享有 stride 的 bufferView 应通过');

const normalizedAttributes = visualGltf();
normalizedAttributes.buffers![0].byteLength = 80;
normalizedAttributes.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 36 },
  { buffer: 0, byteOffset: 36, byteLength: 8 },
  { buffer: 0, byteOffset: 44, byteLength: 12 },
  { buffer: 0, byteOffset: 56, byteLength: 12 },
  { buffer: 0, byteOffset: 68, byteLength: 12 },
];
normalizedAttributes.accessors = [
  { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0.5, 0.8] },
  { bufferView: 1, componentType: 5121, count: 3, type: 'VEC2', normalized: true },
  { bufferView: 2, componentType: 5121, count: 3, type: 'VEC4', normalized: true },
  { bufferView: 3, componentType: 5121, count: 3, type: 'VEC4' },
  { bufferView: 4, componentType: 5121, count: 3, type: 'VEC4', normalized: true },
];
(normalizedAttributes.meshes[0].primitives[0] as Record<string, unknown>).attributes = {
  POSITION: 0, TEXCOORD_0: 1, COLOR_0: 2, JOINTS_0: 3, WEIGHTS_0: 4,
};
await acceptsVisualContent(visualGLB(normalizedAttributes, new Uint8Array(80)), '合法归一化纹理、颜色、关节与权重属性应通过');

const reusedIndexVertices = visualGltf();
reusedIndexVertices.buffers![0].byteLength = 42;
reusedIndexVertices.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 6 });
reusedIndexVertices.accessors!.push({ bufferView: 1, componentType: 5121, count: 6, type: 'SCALAR' });
(reusedIndexVertices.meshes[0].primitives[0] as Record<string, unknown>).indices = 1;
await acceptsVisualContent(visualGLB(reusedIndexVertices, new Uint8Array(42)), '索引数量大于顶点数但图元基数合法时应通过');

const validSparse = sparseVisualGltf();
await acceptsVisualContent(visualGLB(validSparse, new Uint8Array(16)), '合法 sparse accessor 应通过');

const unalignedSparseIndices = sparseVisualGltf();
unalignedSparseIndices.buffers = [{
  byteLength: 16,
  uri: `data:application/octet-stream;base64,${Buffer.alloc(16).toString('base64')}`,
}];
unalignedSparseIndices.bufferViews = [
  { buffer: 0, byteOffset: 1, byteLength: 1 },
  { buffer: 0, byteOffset: 4, byteLength: 12 },
];
await acceptsVisualContent(visualGLB(unalignedSparseIndices), '合法非 4 字节对齐 sparse 索引 bufferView 应通过');

const embeddedImage = visualGltf();
embeddedImage.buffers![0].byteLength = 41;
embeddedImage.bufferViews!.push({ buffer: 0, byteOffset: 37, byteLength: 4 });
embeddedImage.images = [{ bufferView: 1, mimeType: 'image/png' }];
await acceptsVisualContent(visualGLB(embeddedImage, new Uint8Array(41)), '合法非 4 字节对齐内嵌 PNG bufferView 应通过');

const unusedUnalignedView = visualGltf();
unusedUnalignedView.buffers![0].byteLength = 40;
unusedUnalignedView.bufferViews!.push({ buffer: 0, byteOffset: 37, byteLength: 3 });
await acceptsVisualContent(visualGLB(unusedUnalignedView, new Uint8Array(40)), '合法非 4 字节对齐普通数据 bufferView 应通过');

const percentEncodedBuffer = visualGltf();
percentEncodedBuffer.buffers![0].uri = `data:application/octet-stream,${'%FF'.repeat(36)}`;
await acceptsVisualContent(visualGLB(percentEncodedBuffer), '合法二进制百分号编码 buffer data URI 应通过');

const matrixAccessor = visualGltf();
matrixAccessor.buffers![0].byteLength = 52;
matrixAccessor.bufferViews!.push({ buffer: 0, byteOffset: 36, byteLength: 16 });
matrixAccessor.accessors!.push({ bufferView: 1, componentType: 5126, count: 1, type: 'MAT2' });
await acceptsVisualContent(visualGLB(matrixAccessor, new Uint8Array(52)), '合法矩阵 accessor 应通过');

const validTangentMorph = visualGltf();
validTangentMorph.buffers![0].byteLength = 84;
validTangentMorph.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 36 },
  { buffer: 0, byteOffset: 36, byteLength: 48 },
  { buffer: 0, byteOffset: 0, byteLength: 36 },
];
validTangentMorph.accessors!.push(
  { bufferView: 1, componentType: 5126, count: 3, type: 'VEC4' },
  { bufferView: 2, componentType: 5126, count: 3, type: 'VEC3' },
);
(validTangentMorph.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, TANGENT: 1 };
(validTangentMorph.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ TANGENT: 2 }];
await acceptsVisualContent(visualGLB(validTangentMorph, new Uint8Array(84)), '合法 VEC3 morph TANGENT 应通过');

const invalidTangentMorph = copy(validTangentMorph);
invalidTangentMorph.accessors![2].type = 'VEC4';
invalidTangentMorph.accessors![2].componentType = 5121;
await rejectsVisualGltf(invalidTangentMorph, /TANGENT accessor 类型无效/, 'morph TANGENT 使用 VEC4 不得路由执行', new Uint8Array(84));

const missingMorphBase = visualGltf();
missingMorphBase.buffers![0].byteLength = 72;
missingMorphBase.bufferViews![0].byteLength = 72;
missingMorphBase.accessors!.push({ bufferView: 0, byteOffset: 36, componentType: 5126, count: 3, type: 'VEC3' });
(missingMorphBase.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ NORMAL: 1 }];
await rejectsVisualGltf(missingMorphBase, /morph target NORMAL 缺少基础属性/, 'morph target 缺少基础属性不得路由执行', new Uint8Array(72));

const sparseMorphTarget = visualGltf();
sparseMorphTarget.buffers![0].byteLength = 52;
sparseMorphTarget.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 36 },
  { buffer: 0, byteOffset: 36, byteLength: 1 },
  { buffer: 0, byteOffset: 40, byteLength: 12 },
];
sparseMorphTarget.accessors!.push({
  componentType: 5126,
  count: 3,
  type: 'VEC3',
  sparse: {
    count: 1,
    indices: { bufferView: 1, componentType: 5121 },
    values: { bufferView: 2 },
  },
});
(sparseMorphTarget.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ POSITION: 1 }];
await acceptsVisualContent(visualGLB(sparseMorphTarget, new Uint8Array(52)), '合法 sparse morph target 应通过');

const differentMorphAttributeSets = visualGltf();
differentMorphAttributeSets.buffers![0].byteLength = 144;
differentMorphAttributeSets.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 36 },
  { buffer: 0, byteOffset: 36, byteLength: 36 },
  { buffer: 0, byteOffset: 72, byteLength: 36 },
  { buffer: 0, byteOffset: 108, byteLength: 36 },
];
differentMorphAttributeSets.accessors!.push(
  { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
  { bufferView: 2, componentType: 5126, count: 3, type: 'VEC3' },
  { bufferView: 3, componentType: 5126, count: 3, type: 'VEC3' },
);
(differentMorphAttributeSets.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, NORMAL: 1 };
(differentMorphAttributeSets.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ POSITION: 2 }, { NORMAL: 3 }];
await acceptsVisualContent(visualGLB(differentMorphAttributeSets, new Uint8Array(144)), 'morph target 使用不同属性集合应通过');

const optionalTextureMorph = visualGltf();
optionalTextureMorph.buffers![0].byteLength = 52;
optionalTextureMorph.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 36 },
  { buffer: 0, byteOffset: 36, byteLength: 6 },
  { buffer: 0, byteOffset: 42, byteLength: 1 },
  { buffer: 0, byteOffset: 44, byteLength: 8 },
];
optionalTextureMorph.accessors!.push(
  { bufferView: 1, componentType: 5121, count: 3, type: 'VEC2', normalized: true },
  { componentType: 5126, count: 3, type: 'VEC2', sparse: {
    count: 1,
    indices: { bufferView: 2, componentType: 5121 },
    values: { bufferView: 3 },
  } },
);
(optionalTextureMorph.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, TEXCOORD_0: 1 };
(optionalTextureMorph.meshes[0].primitives[0] as Record<string, unknown>).targets = [{ TEXCOORD_0: 2 }];
await acceptsVisualContent(visualGLB(optionalTextureMorph, new Uint8Array(52)), '合法稀疏 TEXCOORD morph target 应通过');

const unalignedVertexAttribute = visualGltf();
unalignedVertexAttribute.buffers![0].byteLength = 43;
unalignedVertexAttribute.bufferViews![0].byteLength = 43;
unalignedVertexAttribute.accessors!.push({
  bufferView: 0, byteOffset: 37, componentType: 5121, count: 3, type: 'VEC2', normalized: true,
});
(unalignedVertexAttribute.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, TEXCOORD_0: 1 };
await rejectsVisualGltf(unalignedVertexAttribute, /TEXCOORD_0 顶点数据未按 4 字节对齐/, '1 字节顶点属性非 4 字节对齐不得路由执行', new Uint8Array(43));

const unalignedSparseVertexValues = visualGltf();
unalignedSparseVertexValues.buffers = [{
  byteLength: 52,
  uri: `data:application/octet-stream;base64,${Buffer.alloc(52).toString('base64')}`,
}];
unalignedSparseVertexValues.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 36 },
  { buffer: 0, byteOffset: 36, byteLength: 1 },
  { buffer: 0, byteOffset: 37, byteLength: 6 },
];
unalignedSparseVertexValues.accessors!.push({
  componentType: 5121,
  count: 3,
  type: 'VEC2',
  normalized: true,
  sparse: {
    count: 1,
    indices: { bufferView: 1, componentType: 5121 },
    values: { bufferView: 2, byteOffset: 2 },
  },
});
(unalignedSparseVertexValues.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, TEXCOORD_0: 1 };
await rejectsVisualGltf(unalignedSparseVertexValues, /TEXCOORD_0 顶点数据未按 4 字节对齐/, 'sparse 顶点值相对偏移非 4 字节对齐不得路由执行', new Uint8Array(52));

const alignedRelativeSparseVertexValues = copy(unalignedSparseVertexValues);
alignedRelativeSparseVertexValues.bufferViews![2].byteOffset = 39;
((alignedRelativeSparseVertexValues.accessors![1].sparse as Record<string, unknown>).values as Record<string, unknown>).byteOffset = 0;
await acceptsVisualContent(visualGLB(alignedRelativeSparseVertexValues), 'sparse 顶点值相对对齐时非 4 字节对齐视图偏移应通过');

const compactMatrix = visualGltf();
compactMatrix.buffers![0].byteLength = 48;
compactMatrix.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 11 },
  { buffer: 0, byteOffset: 12, byteLength: 36 },
];
compactMatrix.accessors = [
  { bufferView: 0, componentType: 5120, count: 1, type: 'MAT3' },
  { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0.5, 0.8] },
];
(compactMatrix.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 1 };
await acceptsVisualContent(visualGLB(compactMatrix, new Uint8Array(48)), 'BYTE 矩阵末列省略尾 padding 应通过');

const tightlyPackedMatrices = visualGltf();
tightlyPackedMatrices.buffers![0].byteLength = 60;
tightlyPackedMatrices.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 22 },
  { buffer: 0, byteOffset: 24, byteLength: 36 },
];
tightlyPackedMatrices.accessors = [
  { bufferView: 0, componentType: 5121, count: 2, type: 'MAT3' },
  { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0.5, 0.8] },
];
(tightlyPackedMatrices.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 1 };
await rejectsVisualGltf(tightlyPackedMatrices, /矩阵 accessor 步长未按 4 字节对齐/, '多元素紧凑矩阵步长未对齐不得路由执行', new Uint8Array(60));

const stridedMatrices = copy(tightlyPackedMatrices);
stridedMatrices.bufferViews![0].byteLength = 23;
stridedMatrices.bufferViews![0].byteStride = 12;
await acceptsVisualContent(visualGLB(stridedMatrices, new Uint8Array(60)), '合法多元素跨列对齐矩阵应通过');

const tightlyPackedSparseMatrices = visualGltf();
tightlyPackedSparseMatrices.buffers![0].byteLength = 62;
tightlyPackedSparseMatrices.bufferViews = [
  { buffer: 0, byteOffset: 0, byteLength: 36 },
  { buffer: 0, byteOffset: 36, byteLength: 2 },
  { buffer: 0, byteOffset: 40, byteLength: 22 },
];
tightlyPackedSparseMatrices.accessors!.push({
  componentType: 5121,
  count: 3,
  type: 'MAT3',
  sparse: {
    count: 2,
    indices: { bufferView: 1, componentType: 5121 },
    values: { bufferView: 2 },
  },
});
await rejectsVisualGltf(tightlyPackedSparseMatrices, /sparse.values 矩阵步长未按 4 字节对齐/, '多元素紧凑稀疏矩阵步长未对齐不得路由执行', new Uint8Array(62));

const validTextures = texturedVisualGltf();
await acceptsVisualContent(visualGLB(validTextures), '合法 texture/source/sampler 与材质纹理引用应通过');

const invalidTextureCases: GeometryCase[] = [
  ['texture.source 越界', g => { (g.textures as Array<Record<string, unknown>>)[0].source = 1; }, /textures\[0\].source 引用无效/],
  ['texture.sampler 越界', g => { (g.textures as Array<Record<string, unknown>>)[0].sampler = 1; }, /textures\[0\].sampler 引用无效/],
  ['材质 baseColorTexture 越界', g => {
    ((g.materials![0].pbrMetallicRoughness as Record<string, unknown>).baseColorTexture as Record<string, unknown>).index = 1;
  }, /baseColorTexture.index 引用无效/],
  ['材质 normalTexture 越界', g => { (g.materials![0].normalTexture as Record<string, unknown>).index = 1; }, /normalTexture.index 引用无效/],
  ['sampler.magFilter 无效', g => { (g.samplers as Array<Record<string, unknown>>)[0].magFilter = 1; }, /samplers\[0\].magFilter 无效/],
];
for (const [name, mutate, pattern] of invalidTextureCases) {
  const gltf = texturedVisualGltf();
  mutate(gltf);
  await rejectsVisualGltf(gltf, pattern, `${name}不得路由执行`);
}

const customAttribute = visualGltf();
(customAttribute.meshes[0].primitives[0] as Record<string, unknown>).attributes = { POSITION: 0, _CUSTOM_DATA: 0 };
await acceptsVisualContent(visualGLB(customAttribute), '合法自定义属性语义应通过');

const embeddedFixture = makeRegistration('articulated_registered');
const embeddedGlb = visualGltf();
embeddedGlb.buffers![0].uri = `data:application/octet-stream;base64,${Buffer.alloc(36).toString('base64')}`;
embeddedGlb.images = [{ uri: 'data:image/png;base64,AAAA' }];
replaceFile(embeddedFixture.registration.visual, visualGLB(embeddedGlb), embeddedFixture.files);
await routeAssetWithFileVerification(embeddedFixture.registration, 'furniture.open', resolver(embeddedFixture.files));
assert(true, '合法自包含 data URI buffer/image 可通过视觉 GLB 校验');

console.log(`\nF26 文件字节校验测试：${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);

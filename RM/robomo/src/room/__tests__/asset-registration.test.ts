import {
  ASSET_COORDINATE_SYSTEM,
  ASSET_REGISTRATION_SCHEMA,
  ASSET_VISUAL_CAPABILITY,
  registerAsset,
  routeAsset,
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

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeRegistration(mode: AssetRegistrationMode): AssetRegistration {
  const articulated = mode === 'articulated_registered';
  return {
    schema: ASSET_REGISTRATION_SCHEMA,
    id: 'chair-001',
    version: '1.0.0',
    mode,
    visualOnly: !articulated,
    coordinateSystem: ASSET_COORDINATE_SYSTEM,
    visual: {
      uri: 'visual/chair.glb',
      sha256: HASH_A,
      defaultPose: { position: [1.2, 0, 2.4], yawRadians: 0 },
    },
    mechanism: articulated ? {
      uri: 'mechanism/chair.json',
      sha256: HASH_B,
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
    license: {
      spdx: 'CC-BY-4.0',
      attribution: 'Fixture author',
      evidence: { uri: 'licenses/CC-BY-4.0.txt', sha256: HASH_A },
    },
    provenance: {
      source: { uri: 'sources/chair-reference.json', sha256: HASH_B },
      generator: 'f26-fixture',
    },
    referenceImage: { uri: 'references/chair.png', sha256: HASH_A },
    modelParameters: {
      provider: 'local-fixture',
      model: 'chair-v1',
      parametersHash: HASH_B,
      parameters: { style: 'wood', seed: 7 },
    },
  };
}

function rejects(input: unknown, pattern: RegExp, message: string): void {
  let error: unknown;
  try {
    registerAsset(input);
  } catch (cause) {
    error = cause;
  }
  assert(error instanceof Error && pattern.test(error.message), message);
}

function rejectsRoute(input: unknown, capability: string, pattern: RegExp, message: string): void {
  let error: unknown;
  try {
    routeAsset(input, capability);
  } catch (cause) {
    error = cause;
  }
  assert(error instanceof Error && pattern.test(error.message), message);
}

const staticAsset = makeRegistration('static_visual');
const articulatedAsset = makeRegistration('articulated_registered');

assert(ASSET_REGISTRATION_SCHEMA === 'robomo.asset-registration/1.0', '登记契约使用独立版本化 schema');
assert(registerAsset(staticAsset).mode === 'static_visual', 'static visual 登记可通过');
assert(registerAsset(articulatedAsset).mode === 'articulated_registered', 'articulated registered 登记可通过');
assert(JSON.stringify(staticAsset.visual) === JSON.stringify(articulatedAsset.visual), '同一视觉外观允许两种登记模式');
assert(JSON.stringify(staticAsset.capabilities) !== JSON.stringify(articulatedAsset.capabilities), '同一外观的下游能力声明不同');

const staticPreview = routeAsset(staticAsset, ASSET_VISUAL_CAPABILITY);
assert(staticPreview.route === 'preview' && !staticPreview.executionEligible, 'static visual 只可预览');
rejectsRoute(staticAsset, 'furniture.open', /不得进入执行链/, 'static visual 不得因外观获得执行能力');
const execution = routeAsset(articulatedAsset, 'furniture.open');
assert(execution.route === 'execute' && execution.executionEligible && execution.mechanismUri === 'mechanism/chair.json', '显式机构登记可路由到执行');
const articulatedPreview = routeAsset(articulatedAsset, ASSET_VISUAL_CAPABILITY);
assert(articulatedPreview.route === 'preview' && !articulatedPreview.executionEligible, '机构资产的视觉预览仍与执行分离');
rejectsRoute(articulatedAsset, 'furniture.close', /未声明能力/, '未显式声明的能力不得路由');
const tampered = copy(articulatedAsset);
tampered.visual.sha256 = 'not-a-sha256';
rejectsRoute(tampered, 'furniture.open', /SHA-256/, '登记后篡改为非法视觉哈希会重新校验失败');

rejects({ ...staticAsset, schema: 'robomo.asset-registration/2.0' }, /schema/, '拒绝未知登记版本');
rejects({ ...staticAsset, mode: 'generated' }, /模式无效/, '拒绝未知登记模式');
rejects({ ...staticAsset, visualOnly: false }, /visualOnly/, '拒绝 visualOnly 与模式不一致');
rejects({ ...staticAsset, coordinateSystem: 'ros-rep-103' }, /坐标约定/, '拒绝未声明坐标约定');
rejects({ ...staticAsset, visual: null }, /视觉表示/, '拒绝缺失视觉表示');
rejects({ ...staticAsset, mechanism: articulatedAsset.mechanism }, /不得携带机构/, 'static visual 不得夹带机构表示');
rejects({ ...articulatedAsset, mechanism: null }, /缺少机构/, 'articulated registered 不得缺失机构表示');

for (const [field, pattern] of [
  ['license', /许可/],
  ['provenance', /来源/],
  ['referenceImage', /referenceImage/],
  ['modelParameters', /模型参数/],
] as const) {
  const value = copy(articulatedAsset) as unknown as Record<string, unknown>;
  delete value[field];
  rejects(value, pattern, `拒绝缺失 ${field}`);
}

for (const [field, pattern] of [
  ['spdx', /license.spdx/],
  ['attribution', /license.attribution/],
  ['evidence', /license.evidence/],
] as const) {
  const value = copy(articulatedAsset);
  delete (value.license as Record<string, unknown>)[field];
  rejects(value, pattern, `拒绝许可缺项 ${field}`);
}
const noSource = copy(articulatedAsset);
delete (noSource.provenance as Record<string, unknown>).source;
rejects(noSource, /provenance.source/, '拒绝缺失资产来源文件');
const noGenerator = copy(articulatedAsset);
delete (noGenerator.provenance as Record<string, unknown>).generator;
rejects(noGenerator, /provenance.generator/, '拒绝缺失生成器来源');
const noVersion = copy(articulatedAsset) as unknown as Record<string, unknown>;
delete noVersion.version;
rejects(noVersion, /资产版本/, '拒绝缺失资产版本');
for (const [field, pattern] of [
  ['provider', /modelParameters.provider/],
  ['model', /modelParameters.model/],
  ['parameters', /modelParameters.parameters/],
  ['parametersHash', /parametersHash/],
] as const) {
  const value = copy(articulatedAsset);
  delete (value.modelParameters as Record<string, unknown>)[field];
  rejects(value, pattern, `拒绝模型参数缺项 ${field}`);
}

const badVisualUri = copy(articulatedAsset);
badVisualUri.visual.uri = 'https://example.com/chair.glb?X-Amz-Signature=secret';
rejects(badVisualUri, /签名 URL|禁止/, '拒绝签名 URL');
const traversal = copy(articulatedAsset);
traversal.referenceImage.uri = '%2e%2e/outside.png';
rejects(traversal, /路径越界/, '拒绝编码路径穿越');
const doubleTraversal = copy(articulatedAsset);
doubleTraversal.referenceImage.uri = '%252e%252e/outside.png';
rejects(doubleTraversal, /路径越界/, '拒绝双重编码路径穿越');
const encodedQuery = copy(articulatedAsset);
encodedQuery.referenceImage.uri = 'chair.png%3fx-amz-signature%3dsecret';
rejects(encodedQuery, /签名 URL/, '拒绝编码查询参数');
const secret = copy(articulatedAsset) as unknown as Record<string, unknown>;
secret.authorization = 'Bearer secret';
rejects(secret, /密钥|签名 URL/, '拒绝登记携带密钥字段');
const cloudSecret = copy(articulatedAsset) as unknown as Record<string, unknown>;
cloudSecret.aws_access_key_id = 'must-not-persist';
rejects(cloudSecret, /密钥|签名 URL/, '拒绝登记携带云访问密钥字段');
const nonJson = copy(articulatedAsset);
(nonJson.modelParameters.parameters as Record<string, unknown>).seed = Number.NaN;
rejects(nonJson, /非有限数/, '拒绝模型参数中的非有限数');
const dateValue = copy(articulatedAsset);
(dateValue.modelParameters.parameters as Record<string, unknown>).seed = new Date(0);
rejects(dateValue, /非 JSON 对象/, '拒绝 Date 模型参数');
const bigintValue = copy(articulatedAsset);
(bigintValue.modelParameters.parameters as Record<string, unknown>).seed = BigInt(7);
rejects(bigintValue, /必须是 JSON 值/, '拒绝 BigInt 模型参数');
const circularValue = copy(articulatedAsset);
(circularValue.modelParameters.parameters as Record<string, unknown>).self = circularValue.modelParameters.parameters;
rejects(circularValue, /循环引用/, '拒绝循环模型参数');

const staticExecution = copy(staticAsset);
staticExecution.capabilities.push('furniture.open');
rejects(staticExecution, /不得声明执行能力/, 'static visual 不得声明执行能力');
const noExecution = copy(articulatedAsset);
noExecution.capabilities = [ASSET_VISUAL_CAPABILITY];
rejects(noExecution, /必须显式声明执行能力/, '机构登记必须显式声明执行能力');
const noVisualCapability = copy(articulatedAsset);
noVisualCapability.capabilities = ['furniture.open'];
rejects(noVisualCapability, /缺少 visual.render/, '机构登记必须保留视觉预览能力');
const duplicateCapability = copy(articulatedAsset);
duplicateCapability.capabilities.push('furniture.open');
rejects(duplicateCapability, /不得重复/, '拒绝重复能力声明');

const emptyLinks = copy(articulatedAsset);
emptyLinks.mechanism!.links = [];
rejects(emptyLinks, /非空 links/, '拒绝无 link 机构');
const emptyJoints = copy(articulatedAsset);
emptyJoints.mechanism!.joints = [];
rejects(emptyJoints, /非空 links/, '拒绝无 joint 机构');
const duplicateLink = copy(articulatedAsset);
duplicateLink.mechanism!.links[1].id = 'base';
rejects(duplicateLink, /link ID 重复/, '拒绝重复 link ID');
const duplicateVisualNode = copy(articulatedAsset);
duplicateVisualNode.mechanism!.links[1].visualNode = 'chair';
rejects(duplicateVisualNode, /visualNode 重复/, '拒绝重复 link 视觉节点绑定');
const unknownRoot = copy(articulatedAsset);
unknownRoot.mechanism!.rootLinkId = 'missing';
rejects(unknownRoot, /rootLinkId 不存在/, '拒绝未知根 link');
const duplicateJoint = copy(articulatedAsset);
duplicateJoint.mechanism!.joints.push(copy(duplicateJoint.mechanism!.joints[0]));
rejects(duplicateJoint, /joint ID 重复/, '拒绝重复 joint ID');
const dangling = copy(articulatedAsset);
dangling.mechanism!.joints[0].child = 'missing';
rejects(dangling, /未知 link/, '拒绝悬空关节引用');
const selfJoint = copy(articulatedAsset);
selfJoint.mechanism!.joints[0].child = 'base';
rejects(selfJoint, /连接自身/, '拒绝自连接关节');
const multiParent = copy(articulatedAsset);
multiParent.mechanism!.links.push({ id: 'other', visualNode: 'other' });
multiParent.mechanism!.joints.push({
  ...copy(multiParent.mechanism!.joints[0]),
  id: 'other_slide',
  parent: 'other',
});
rejects(multiParent, /多个父关节/, '拒绝同一 link 多父关节');
const disconnected = copy(articulatedAsset);
disconnected.mechanism!.links.push({ id: 'other', visualNode: 'other' });
rejects(disconnected, /未连接 link/, '拒绝断开机构图');
const cycle = copy(articulatedAsset);
cycle.mechanism!.links.push({ id: 'top', visualNode: 'top' });
cycle.mechanism!.joints.push({
  ...copy(cycle.mechanism!.joints[0]),
  id: 'top_slide',
  parent: 'seat',
  child: 'top',
});
cycle.mechanism!.joints[0].parent = 'top';
rejects(cycle, /含环/, '拒绝机构环');

const missingLimit = copy(articulatedAsset);
missingLimit.mechanism!.joints[0].limit = null;
rejects(missingLimit, /缺少关节限位/, '拒绝可动关节缺失限位');
const fixedWithLimit = copy(articulatedAsset);
fixedWithLimit.mechanism!.joints[0].type = 'fixed';
rejects(fixedWithLimit, /fixed.*limit/, '拒绝 fixed 关节携带 limit');
const wrongUnit = copy(articulatedAsset);
wrongUnit.mechanism!.joints[0].limit!.positionUnit = 'rad';
rejects(wrongUnit, /单位不匹配/, '拒绝 prismatic 使用角度单位');
const reversedLimit = copy(articulatedAsset);
reversedLimit.mechanism!.joints[0].limit!.lower = 0.3;
rejects(reversedLimit, /上下限无效/, '拒绝反向关节限位');
const zeroVelocity = copy(articulatedAsset);
zeroVelocity.mechanism!.joints[0].limit!.velocity = 0;
rejects(zeroVelocity, /velocity 必须为正/, '拒绝零速度上限');
const badAxis = copy(articulatedAsset);
badAxis.mechanism!.joints[0].axis = [2, 0, 0];
rejects(badAxis, /单位向量/, '拒绝非单位关节轴');
const missingDefault = copy(articulatedAsset);
missingDefault.mechanism!.defaultJointPositions = {};
rejects(missingDefault, /一一对应/, '拒绝缺失默认关节位置');
const extraDefault = copy(articulatedAsset);
extraDefault.mechanism!.defaultJointPositions.base = 0;
rejects(extraDefault, /一一对应/, '拒绝多余默认关节位置');
const outsideDefault = copy(articulatedAsset);
outsideDefault.mechanism!.defaultJointPositions.seat_slide = 0.3;
rejects(outsideDefault, /越界/, '拒绝默认关节位置越界');

const continuous = copy(articulatedAsset);
continuous.mechanism!.joints[0].type = 'continuous';
continuous.mechanism!.joints[0].limit = {
  lower: null,
  upper: null,
  velocity: 1,
  positionUnit: 'rad',
  velocityUnit: 'rad/s',
};
assert(registerAsset(continuous).mode === 'articulated_registered', 'continuous 关节可声明无位置边界的有效限位');
continuous.mechanism!.joints[0].limit!.lower = -1;
rejects(continuous, /continuous.*无效/, 'continuous 关节不得声明位置边界');

const revolute = copy(articulatedAsset);
revolute.mechanism!.joints[0].type = 'revolute';
revolute.mechanism!.joints[0].limit = {
  lower: -Math.PI / 2,
  upper: Math.PI / 2,
  velocity: 1,
  positionUnit: 'rad',
  velocityUnit: 'rad/s',
};
revolute.mechanism!.defaultJointPositions.seat_slide = Math.PI / 4;
assert(registerAsset(revolute).mode === 'articulated_registered', 'revolute 关节可声明有效角度限位');
revolute.mechanism!.joints[0].limit!.velocityUnit = 'm/s';
rejects(revolute, /单位不匹配/, '拒绝 revolute 使用线速度单位');

console.log(`\nF26 资产登记测试：${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);

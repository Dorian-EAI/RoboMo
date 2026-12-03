import {
  ATLAS_DEFAULT_BASE_URL,
  AtlasClient,
  AtlasClientError,
  AtlasOperationTracker,
  atlasOperationToEnvironmentPackage,
  parseAtlasOperation,
  type AtlasHttpRequest,
  type AtlasOperation,
} from '../atlas';
import { ENVIRONMENT_SOURCE_COORDINATES, ENVIRONMENT_TARGET_COORDINATES, type EnvironmentTransform } from '../../../robot/environment-package';

let passed = 0;
let failed = 0;
function assert(condition: boolean, message: string): void {
  if (condition) { passed++; console.log(`  ✓ ${message}`); }
  else { failed++; console.error(`  ✗ ${message}`); }
}
async function rejects(action: () => unknown | Promise<unknown>, message: string, code?: string): Promise<void> {
  try { await action(); assert(false, message); }
  catch (error) {
    assert(error instanceof AtlasClientError && (!code || error.code === code), message);
  }
}

function running(): Record<string, unknown> {
  return { id: 'op_123', name: 'splats2Mesh', ownerId: 'owner_1', done: false, metadata: {}, createdAtSecs: 100, expiresAtSecs: 200 };
}
function success(): Record<string, unknown> {
  return {
    ...running(), done: true,
    response: {
      mesh: { assetId: 'mesh_1', url: 'https://cdn.example.com/mesh.glb?sig=expiring' },
      colliderBoxes: { assetId: 'colliders_1' },
      anchorPositions: [[0, 0, 0], [1, 2, 3]],
    },
  };
}
function failure(): Record<string, unknown> {
  return { ...running(), done: true, error: { code: 9, message: 'generation failed', details: [{ reason: 'synthetic' }] } };
}
const transform: EnvironmentTransform = {
  sourceCoordinateSystem: ENVIRONMENT_SOURCE_COORDINATES,
  targetCoordinateSystem: ENVIRONMENT_TARGET_COORDINATES,
  scale: 1,
  origin: [0, 0, 0] as [number, number, number],
  quaternion: [0, 0, 0, 1] as [number, number, number, number],
  gravity: [0, -9.81, 0] as [number, number, number],
};

console.log('[1] 配置、请求头与官方 operations 格式');
await rejects(() => new AtlasClient({ apiKey: '' }), '缺 API Key fail-closed', 'missing-api-key');
await rejects(() => new AtlasClient({ apiKey: 'synthetic', baseUrl: 'http://api.example.com' }), '非 HTTPS baseUrl 被拒绝', 'invalid-config');
await rejects(() => new AtlasClient({ apiKey: 'synthetic', baseUrl: 'https://user:pass@example.com' }), '带凭据 baseUrl 被拒绝', 'invalid-config');
await rejects(() => new AtlasClient({ apiKey: 'synthetic', baseUrl: 'https://example.com/?key=x' }), '带查询参数 baseUrl 被拒绝', 'invalid-config');

const requests: AtlasHttpRequest[] = [];
const responses: unknown[] = [running()];
const client = new AtlasClient({
  apiKey: 'synthetic-only',
  transport: async request => { requests.push(request); return { status: 200, body: responses.shift() }; },
});
const operation = await client.submitSplats2Mesh({ splatAsset: { assetId: 'splat_1' }, textureMode: 'vertex_color', colliderBoxes: { targetBoxes: 100 } }, 'stable-key-1');
assert(operation.id === 'op_123' && !operation.done, '创建返回运行中 operation');
assert(requests[0].method === 'POST' && requests[0].url === `${ATLAS_DEFAULT_BASE_URL}/api/v2/tasks:splats2Mesh`, '使用官方 splats2Mesh endpoint');
assert(requests[0].headers['WLT-Api-Key'] === 'synthetic-only' && requests[0].headers['Idempotency-Key'] === 'stable-key-1', '请求使用 WLT-Api-Key 与调用方稳定幂等键');
assert(JSON.stringify(JSON.parse(requests[0].body!)) === JSON.stringify({ splatAsset: { assetId: 'splat_1' }, textureMode: 'vertex_color', colliderBoxes: { targetBoxes: 100 } }), '只发送已校验请求字段，不持久化 secret');
await rejects(() => client.submitSplats2Mesh({ splatAsset: { assetId: 'splat_1' } }, ''), '空幂等键被拒绝', 'invalid-request');
await rejects(() => client.submitSplats2Mesh({ splatAsset: { assetId: 'a', url: 'http://127.0.0.1/a.spz' } }, 'key'), '多来源中任一非法 URL 都被拒绝', 'invalid-request');
await rejects(() => client.submitSplats2Mesh({ splatAsset: { url: 'http://127.0.0.1/a.spz' } }, 'key'), '内网 HTTP 资产 URL 被拒绝', 'invalid-request');
await rejects(() => client.submitSplats2Mesh({ splatAsset: { base64: 'not base64!' } }, 'key'), '非法 inline base64 被拒绝', 'invalid-request');

console.log('[2] GET、取消和失败响应');
responses.push(success());
const completed = await client.getOperation('op_123');
assert(completed.done === true && completed.response?.mesh.assetId === 'mesh_1' && completed.response.anchorPositions?.length === 2, '成功终态解析持久 assetId 与锚点');
assert(requests[1].url.endsWith('/api/v2/operations/op_123') && requests[1].method === 'GET', '读取使用官方 operation 路径');
responses.push(running());
const cancellation = await client.requestCancellation('op_123', 'cancel_1', 'user stopped');
assert(cancellation.requested && !cancellation.terminal, '取消仅表示已请求，不伪装成终态');
assert(requests[2].url.endsWith('/api/v2/operations/op_123:cancel') && JSON.stringify(JSON.parse(requests[2].body!)) === JSON.stringify({ requestId: 'cancel_1', reason: 'user stopped' }), '取消请求体严格使用 requestId/reason');
const emptyCancel = new AtlasClient({ apiKey: 'synthetic', transport: async () => ({ status: 200, body: {} }) });
await rejects(() => emptyCancel.requestCancellation('op_123', 'cancel_empty', 'invalid receipt'), '空取消回执不能伪装成已请求', 'invalid-response');
const terminalCancel = new AtlasClient({ apiKey: 'synthetic', transport: async () => ({ status: 200, body: success() }) });
const terminalReceipt = await terminalCancel.requestCancellation('op_123', 'cancel_done', 'already done');
assert(terminalReceipt.requested && terminalReceipt.terminal && terminalReceipt.operation.done, '取消回执已 done 时如实报告终态');
const wrongCancel = new AtlasClient({ apiKey: 'synthetic', transport: async () => ({ status: 200, body: { ...running(), id: 'op_other' } }) });
await rejects(() => wrongCancel.requestCancellation('op_123', 'cancel_wrong', 'wrong identity'), '取消回执身份漂移被拒绝', 'invalid-response');
await rejects(() => client.getOperation('../owner'), 'operation ID 路径穿越被拒绝', 'invalid-request');

const conflict = new AtlasClient({ apiKey: 'synthetic', transport: async () => ({ status: 409, body: { message: 'idempotency body differs' } }) });
await rejects(() => conflict.submitSplats2Mesh({ splatAsset: { assetId: 'a' } }, 'same'), '同键不同体返回 409', 'http-rejected');
const rejected = new AtlasClient({ apiKey: 'synthetic', transport: async () => ({ status: 401, body: { message: 'unauthorized' } }) });
await rejects(() => rejected.getOperation('op_123'), 'HTTP 401 明确失败', 'http-rejected');
const invalid = new AtlasClient({ apiKey: 'synthetic', transport: async () => ({ status: 422, body: { message: 'bad request' } }) });
await rejects(() => invalid.submitSplats2Mesh({ splatAsset: { assetId: 'a' } }, 'key'), 'HTTP 422 映射为请求错误', 'invalid-request');
let attempts = 0;
const uncertain = new AtlasClient({ apiKey: 'synthetic', transport: async () => { attempts++; throw new Error('network lost'); } });
await rejects(() => uncertain.submitSplats2Mesh({ splatAsset: { assetId: 'a' } }, 'key'), '创建响应不确定标记 create-unknown', 'create-unknown');
assert(attempts === 1, '不确定创建不自动重发或更换幂等键');

console.log('[3] 终态不变量与首个终态锁定');
await rejects(() => parseAtlasOperation({ ...running(), response: success().response }), '运行中 operation 不得携带 response', 'invalid-response');
await rejects(() => parseAtlasOperation({ ...running(), done: true }), '终态必须恰好含 response/error', 'invalid-response');
await rejects(() => parseAtlasOperation({ ...success(), error: { message: 'both' } }), 'response/error 同时存在被拒绝', 'invalid-response');
await rejects(() => parseAtlasOperation({ ...running(), id: 'op_1', done: true, response: { mesh: { url: 'https://cdn.example.com/a.glb?sig=x' } } }), '持久环境结果不能只依赖过期 URL', 'invalid-response');
await rejects(() => parseAtlasOperation({ ...running(), createdAtSecs: -1 }), '负时间戳被拒绝', 'invalid-response');
await rejects(() => parseAtlasOperation({ ...running(), metadata: { apiKey: 'not-a-real-key' } }), 'operation metadata 密钥字段被拒绝', 'invalid-response');
await rejects(() => parseAtlasOperation({ ...failure(), error: { code: 9, message: 'failed', details: [{ token: 'not-a-real-token' }] } }), 'error.details 密钥字段被拒绝', 'invalid-response');
const tracker = new AtlasOperationTracker(parseAtlasOperation(running()));
assert(tracker.snapshot().operation?.done === false && tracker.snapshot().terminal === null, '运行态保留当前 operation');
tracker.observe(parseAtlasOperation(success()));
const firstTerminal = tracker.snapshot().terminal!;
tracker.observe(parseAtlasOperation(running()));
assert(tracker.snapshot().terminal?.response?.mesh.assetId === firstTerminal.response?.mesh.assetId, '迟到 done:false 不回退已锁定终态');
const exposed = tracker.snapshot();
exposed.terminal!.response!.mesh.assetId = 'tampered';
exposed.terminal!.metadata = { changed: true };
assert(tracker.snapshot().terminal?.response?.mesh.assetId === 'mesh_1' && tracker.snapshot().terminal?.metadata?.changed === undefined, 'snapshot 深拷贝阻止外部改写锁定终态');
await rejects(() => tracker.observe(parseAtlasOperation(failure())), '同 ID 冲突终态被拒绝', 'invalid-response');
await rejects(() => tracker.observe(parseAtlasOperation({ ...running(), id: 'op_other' })), 'operation 身份漂移被拒绝', 'invalid-response');

console.log('[4] 异步取消后仍按真实终态报告');
const cancelled = new AtlasOperationTracker(parseAtlasOperation(running()));
cancelled.requestCancellation('cancel_1');
assert(cancelled.snapshot().cancellation.kind === 'requested', '取消请求与 operation 终态分离保存');
cancelled.observe(parseAtlasOperation(failure()));
assert(cancelled.snapshot().cancellation.kind === 'terminal-failed' && cancelled.snapshot().terminal?.done === true, '取消失败后保留真实 failed 终态，不虚构 cancelled 终态');
const lateSuccess = new AtlasOperationTracker(parseAtlasOperation(running()));
lateSuccess.requestCancellation('cancel_2');
lateSuccess.observe(parseAtlasOperation(success()));
assert(lateSuccess.snapshot().terminal?.response?.mesh.assetId === 'mesh_1', '已完成工作即使取消也保留真实成功');

console.log('[5] 持久环境来源与相机请求');
const environmentPackage = atlasOperationToEnvironmentPackage(completed, {
  environmentId: 'synthetic-room', revision: 1, transform,
  visual: { uri: 'visual.glb', sha256: 'a'.repeat(64) },
  colliders: { uri: 'colliders.glb', sha256: 'b'.repeat(64) },
});
const serialized = JSON.stringify(environmentPackage);
assert(environmentPackage.source.operationId === 'op_123' && environmentPackage.source.sourceAssetId === 'mesh_1', '环境来源记录 operationId 与持久 mesh assetId');
assert(!serialized.includes('sig=expiring') && !serialized.includes('cdn.example.com') && environmentPackage.source.visualOnly, '持久包不写入签名 URL、密钥或执行能力');
const failedPackage = () => atlasOperationToEnvironmentPackage(parseAtlasOperation(failure()), {
  environmentId: 'synthetic-room', revision: 1, transform,
  visual: { uri: 'visual.glb', sha256: 'a'.repeat(64) }, colliders: { uri: 'colliders.glb', sha256: 'b'.repeat(64) },
});
await rejects(failedPackage, '失败 operation 不得生成环境包', 'invalid-response');
const cameraRequest = {
  splatAsset: { assetId: 'splat_1' },
  cameras: [{
    extrinsics: { position: [0, 0, 1] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number], coordinateSystem: 'rub' as const },
    intrinsics: { fx: 500, fy: 500, cx: 320, cy: 180, width: 640, height: 360 },
  }],
};
const cameraClient = new AtlasClient({ apiKey: 'synthetic', transport: async request => { requests.push(request); return { status: 200, body: running() }; } });
await cameraClient.submitSplats2Mesh(cameraRequest, 'camera-key');
const sent = JSON.parse(requests[requests.length - 1]!.body!);
assert(sent.cameras[0].extrinsics.coordinateSystem === 'rub' && sent.cameras[0].intrinsics.width === 640, '相机位姿、坐标系与内参可进入 splats2Mesh 请求');
await cameraClient.submitSplats2Mesh({ ...cameraRequest, cameras: [{ ...cameraRequest.cameras[0], extrinsics: { ...cameraRequest.cameras[0].extrinsics, coordinateSystem: 'rdf', coordinate_system: 'rdf' } }] }, 'rdf-key');
const sentRdf = JSON.parse(requests[requests.length - 1]!.body!);
assert(sentRdf.cameras[0].extrinsics.coordinateSystem === 'rdf', 'snake_case 官方坐标别名保持 rdf，不静默转 rub');
await rejects(() => cameraClient.submitSplats2Mesh({ ...cameraRequest, cameras: [{ ...cameraRequest.cameras[0], extrinsics: { ...cameraRequest.cameras[0].extrinsics, coordinateSystem: 'rub', coordinate_system: 'rdf' } }] }, 'conflict-key'), '坐标系两种别名冲突被拒绝', 'invalid-request');
await rejects(() => cameraClient.submitSplats2Mesh({ ...cameraRequest, cameras: [{ ...cameraRequest.cameras[0], intrinsics: { ...cameraRequest.cameras[0].intrinsics, width: 32 } }] }, 'bad-camera'), '非法相机内参在发送前拒绝', 'invalid-request');

console.log(`atlas: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

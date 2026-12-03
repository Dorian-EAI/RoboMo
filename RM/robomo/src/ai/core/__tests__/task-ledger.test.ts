import {
  InMemoryTaskLedgerStore,
  ModelTaskLedger,
  TaskLedgerError,
  canonicalJson,
  sha256Bytes,
  sha256Json,
  type CreateTaskInput,
  type ProviderTaskReceipt,
  type TaskRecord,
} from '../task-ledger';
import {
  InMemoryQAEvidenceStore,
  createQAEvidence,
  validateQAEvidence,
  type QAReportSnapshot,
  type QASceneSnapshot,
} from '../qa-evidence';

let assertions = 0;
function assert(condition: unknown, message: string): asserts condition {
  assertions++;
  if (!condition) throw new Error(message);
}

async function rejects(
  action: () => Promise<unknown>,
  message: string,
  code?: string,
): Promise<void> {
  assertions++;
  try {
    await action();
  } catch (error) {
    if (code) assert(error instanceof TaskLedgerError && error.code === code, `${message}: 错误码不匹配`);
    return;
  }
  throw new Error(message);
}

function glbBytes(json: string): Uint8Array {
  const source = new TextEncoder().encode(json);
  const jsonLength = Math.ceil(source.length / 4) * 4;
  const bytes = new Uint8Array(28 + jsonLength);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('glTF'), 0);
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(20, jsonLength, true);
  view.setUint32(24, 0x4e4f534a, true);
  bytes.fill(0x20, 28);
  bytes.set(source, 28);
  return bytes;
}

const sceneHash = await sha256Bytes(new TextEncoder().encode('scene-v1'));
const inputHash = await sha256Bytes(new TextEncoder().encode('input-v1'));
const modelBytes = glbBytes('{"asset":{"version":"2.0"},"scene":0,"scenes":[{}]}');
const modelHash = await sha256Bytes(modelBytes);
const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);

function taskInput(id: string, overrides: Partial<CreateTaskInput> = {}): CreateTaskInput {
  return {
    id,
    capability: 'model.generate',
    provider: { name: 'synthetic', model: 'fixture-model', version: '1.0.0' },
    requestKey: `request-${id}`,
    request: { prompt: 'synthetic cabinet', seed: 7 },
    scene: { projectId: 'project-1', revision: 3, assetId: 'scene-v1', assetSha256: sceneHash },
    inputs: [{ id: 'scene-input', role: 'scene', uri: 'scene.glb', sha256: inputHash }],
    expectedArtifacts: [{ id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', required: true }],
    ...overrides,
  };
}

function receipt(
  operationId: string,
  state: ProviderTaskReceipt['state'],
  extra: Partial<ProviderTaskReceipt> = {},
): ProviderTaskReceipt {
  return {
    operationId,
    state,
    ...(state === 'succeeded' ? { response: { assetId: 'asset-1', url: 'https://cdn.example.com/model.glb' } } : {}),
    ...(state === 'failed' ? { error: { code: 'provider_failed', message: 'synthetic failure' } } : {}),
    ...extra,
  };
}

function qaScene(): QASceneSnapshot {
  return {
    projectId: 'project-1',
    revision: 3,
    assetId: 'scene-v1',
    assetSha256: sceneHash,
    durationSeconds: 2,
    fps: 24,
    frameCount: 49,
    joints: ['door_hinge', 'base_yaw'],
  };
}

function qaReport(): QAReportSnapshot {
  return {
    duration: 2,
    generatedAt: 1000,
    overall: 'error',
    issues: [{
      id: 'issue-door',
      type: 'joint_limit',
      severity: 'error',
      joint: 'door_hinge',
      object: 'cabinet-door',
      timeRange: [1.01, 1.25],
      message: 'door exceeds limit',
      value: 1.2,
      limit: 1.1,
    }],
  };
}

async function successfulTask(id = 'task-success'): Promise<{ store: InMemoryTaskLedgerStore; ledger: ModelTaskLedger }> {
  const store = new InMemoryTaskLedgerStore();
  let now = 100;
  const ledger = new ModelTaskLedger(store, () => now++);
  await ledger.createTask(taskInput(id));
  await ledger.bindOperation(id, `op-${id}`);
  await ledger.ingestReceipt(id, receipt(`op-${id}`, 'succeeded', { observedAt: 500 }));
  await ledger.registerArtifact(id, { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes });
  return { store, ledger };
}

{
  const store = new InMemoryTaskLedgerStore();
  let now = 100;
  const ledger = new ModelTaskLedger(store, () => now++);
  const created = await ledger.createTask(taskInput('task-refresh'));
  assert(created.status === 'submitting' && created.operationId === null, '网络请求前先持久化 submitting');
  const reloaded = new ModelTaskLedger(store, () => now++);
  assert((await reloaded.getTask('task-refresh')).requestSha256 === created.requestSha256, '新账本实例可恢复请求指纹');
  const duplicate = await reloaded.createTask(taskInput('task-refresh'));
  assert(duplicate.revision === created.revision, '重复同请求创建幂等且不新增 revision');
  await rejects(() => reloaded.createTask(taskInput('task-refresh', { requestKey: 'other-key' })), '相同 ID 不同幂等键拒绝', 'idempotency-conflict');
  await rejects(() => reloaded.createTask(taskInput('task-refresh', { request: { prompt: 'changed' } })), '相同 ID 不同请求体拒绝', 'idempotency-conflict');
  await rejects(() => reloaded.createTask(taskInput('task-refresh', { provider: { name: 'synthetic', model: 'other', version: '1.0.0' } })), '相同请求改 provider 拒绝', 'idempotency-conflict');
  await rejects(() => reloaded.createTask(taskInput('task-refresh', { scene: { projectId: 'project-1', revision: 4, assetId: 'scene-v1', assetSha256: sceneHash } })), '相同请求改场景版本拒绝', 'idempotency-conflict');
  await rejects(() => reloaded.createTask(taskInput('bad-secret', { request: { api_key: 'never-store' } })), '请求密钥字段拒绝', 'secret-field');
  await rejects(() => reloaded.createTask(taskInput('bad-url', { request: { url: 'https://cdn.example.com/a.glb?sig=secret' } })), '签名 URL 拒绝持久化', 'unsafe-url');
  await rejects(() => reloaded.createTask(taskInput('bad-nested-url', { request: { nested: ['https://cdn.example.com/a.glb?sig=secret'] } })), '数组内嵌套签名 URL 拒绝持久化', 'unsafe-url');
  await rejects(() => reloaded.createTask(taskInput('bad-padded-url', { request: { url: ' https://cdn.example.com/a.glb?sig=secret' } })), '前导空白签名 URL 不得绕过校验', 'unsafe-url');
  await rejects(() => reloaded.createTask(taskInput('bad-http', { request: { url: 'http://cdn.example.com/a.glb' } })), 'HTTP URL 拒绝持久化', 'unsafe-url');
  await rejects(() => reloaded.createTask(taskInput('bad-number', { request: { value: Number.NaN } })), '非有限 JSON 数拒绝', 'unsafe-json');
  const cyclic: { self?: unknown } = {};
  cyclic.self = cyclic;
  await rejects(() => reloaded.createTask(taskInput('bad-cycle', { request: cyclic })), '循环 JSON 拒绝', 'unsafe-json');
  await rejects(() => reloaded.createTask(taskInput('bad-uri', { inputs: [{ id: 'scene', role: 'scene', uri: '../scene.glb', sha256: inputHash }] })), '输入路径穿越拒绝', 'unsafe-uri');
  await rejects(() => reloaded.createTask(taskInput('bad-scene', { scene: { projectId: 'p', revision: 0, assetId: 'a', assetSha256: sceneHash } })), '场景版本零拒绝', 'invalid-field');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 200);
  await ledger.createTask(taskInput('task-running'));
  await ledger.bindOperation('task-running', 'op-running');
  const first = await ledger.ingestReceipt('task-running', receipt('op-running', 'running', { response: { progress: 20 } }));
  const second = await ledger.ingestReceipt('task-running', receipt('op-running', 'running', { response: { progress: 20 } }));
  assert(first.applied && first.task.status === 'running', '运行回执被接收');
  assert(!second.applied && second.reason === 'duplicate' && second.task.revision === first.task.revision, '重复运行回执幂等');
  await rejects(() => ledger.ingestReceipt('task-running', receipt('op-other', 'running')), 'operation 身份漂移拒绝', 'operation-mismatch');
  const terminal = await ledger.ingestReceipt('task-running', receipt('op-running', 'failed', { observedAt: 300 }));
  assert(terminal.applied && terminal.task.status === 'failed' && terminal.task.error?.code === 'provider_failed', 'provider 失败进入 failed');
  const late = await ledger.ingestReceipt('task-running', receipt('op-running', 'running'));
  assert(!late.applied && late.task.status === 'failed' && late.task.providerTerminal?.state === 'failed', '迟到 running 不回退失败终态');
  await rejects(() => ledger.ingestReceipt('task-running', receipt('op-running', 'succeeded')), '冲突成功终态拒绝', 'terminal-conflict');
  await rejects(() => ledger.requestCancellation('task-running', { requestId: 'cancel-1', reason: 'too late' }), '终态任务不能取消', 'invalid-transition');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 400);
  await ledger.createTask(taskInput('task-artifacts'));
  await ledger.bindOperation('task-artifacts', 'op-artifacts');
  await ledger.ingestReceipt('task-artifacts', receipt('op-artifacts', 'succeeded'));
  assert((await ledger.getTask('task-artifacts')).status === 'validating', 'provider 成功但缺必需产物时保持 validating');
  await rejects(() => ledger.registerArtifact('task-artifacts', { id: 'other', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes }), '未声明产物拒绝', 'unexpected-artifact');
  await rejects(() => ledger.registerArtifact('task-artifacts', { id: 'model', kind: 'mesh', mediaType: 'model/gltf-binary', bytes: modelBytes }), '产物类型漂移拒绝', 'artifact-contract-mismatch');
  const bytes = new Uint8Array(modelBytes);
  const artifact = await ledger.registerArtifact('task-artifacts', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes });
  bytes[0] ^= 0xff;
  assert(artifact.sha256 === modelHash && (await ledger.getArtifact('model')).bytes[0] === modelBytes[0], '产物写入复制字节且哈希正确');
  const exposed = await ledger.getArtifact('model');
  exposed.bytes[1] ^= 0xff;
  assert((await ledger.getArtifact('model')).bytes[1] === modelBytes[1], '产物读取深拷贝防外部篡改');
  const duplicate = await ledger.registerArtifact('task-artifacts', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes });
  assert(duplicate.sha256 === artifact.sha256 && (await ledger.getTask('task-artifacts')).artifactIds.length === 1, '同字节产物重复接收幂等');
  await rejects(() => ledger.registerArtifact('task-artifacts', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: glbBytes('{"asset":{"version":"2.0"},"generator":"different"}') }), '同 ID 不同产物字节拒绝', 'artifact-conflict');
  assert((await ledger.getTask('task-artifacts')).status === 'succeeded', '必需产物齐备且验证后成功');

  const declaredStore = new InMemoryTaskLedgerStore();
  const declaredLedger = new ModelTaskLedger(declaredStore, () => 450);
  await declaredLedger.createTask(taskInput('task-declared-hash', {
    expectedArtifacts: [{ id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', sha256: modelHash, required: true }],
  }));
  await declaredLedger.bindOperation('task-declared-hash', 'op-declared-hash');
  await declaredLedger.ingestReceipt('task-declared-hash', receipt('op-declared-hash', 'succeeded'));
  await rejects(() => declaredLedger.registerArtifact('task-declared-hash', {
    id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes, expectedSha256: '0'.repeat(64),
  }), '调用方不得覆盖已声明产物哈希', 'artifact-contract-mismatch');
  await rejects(() => declaredLedger.registerArtifact('task-declared-hash', {
    id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: new TextEncoder().encode('not-glb'),
  }), '声明 GLB 但字节非法拒绝', 'invalid-artifact');
  const emptyJsonGlb = new Uint8Array(28);
  const emptyGlbView = new DataView(emptyJsonGlb.buffer);
  emptyJsonGlb.set(new TextEncoder().encode('glTF'));
  emptyGlbView.setUint32(4, 2, true);
  emptyGlbView.setUint32(8, 28, true);
  emptyGlbView.setUint32(24, 0x4e4f534a, true);
  await rejects(() => declaredLedger.registerArtifact('task-declared-hash', {
    id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: emptyJsonGlb,
  }), '空 JSON 块 GLB 必须拒绝', 'invalid-artifact');
  const threeLegacyGlb = new Uint8Array(modelBytes.byteLength - 8);
  threeLegacyGlb.set(modelBytes.slice(0, 12));
  threeLegacyGlb.set(modelBytes.slice(20), 12);
  new DataView(threeLegacyGlb.buffer).setUint32(8, threeLegacyGlb.byteLength, true);
  await rejects(() => declaredLedger.registerArtifact('task-declared-hash', {
    id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: threeLegacyGlb,
  }), 'Three r160 的 12 字节头不得进入产物账本', 'invalid-artifact');
  const legacyJsonLength = modelBytes.byteLength - 28;
  const validatorLegacyGlb = new Uint8Array(20 + legacyJsonLength);
  validatorLegacyGlb.set(modelBytes.slice(0, 12));
  new DataView(validatorLegacyGlb.buffer).setUint32(8, validatorLegacyGlb.byteLength, true);
  new DataView(validatorLegacyGlb.buffer).setUint32(12, 0x4e4f534a, true);
  new DataView(validatorLegacyGlb.buffer).setUint32(16, legacyJsonLength, true);
  validatorLegacyGlb.set(modelBytes.slice(28), 20);
  await rejects(() => declaredLedger.registerArtifact('task-declared-hash', {
    id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: validatorLegacyGlb,
  }), '旧账本的 16 字节头不得进入产物账本', 'invalid-artifact');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 460);
  await ledger.createTask(taskInput('task-with-bin'));
  await ledger.bindOperation('task-with-bin', 'op-with-bin');
  await ledger.ingestReceipt('task-with-bin', receipt('op-with-bin', 'succeeded'));
  const withBin = new Uint8Array(modelBytes.byteLength + 12);
  withBin.set(modelBytes);
  new DataView(withBin.buffer).setUint32(8, withBin.byteLength, true);
  new DataView(withBin.buffer).setUint32(modelBytes.byteLength, 4, true);
  new DataView(withBin.buffer).setUint32(modelBytes.byteLength + 4, 0x004e4942, true);
  await ledger.registerArtifact('task-with-bin', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: withBin });
  assert((await ledger.getTask('task-with-bin')).status === 'succeeded', '标准 GLB 允许合法四字节 BIN 块');
  const badBin = withBin.slice();
  new DataView(badBin.buffer).setUint32(modelBytes.byteLength, 3, true);
  await ledger.createTask(taskInput('task-bad-bin'));
  await ledger.bindOperation('task-bad-bin', 'op-bad-bin');
  await ledger.ingestReceipt('task-bad-bin', receipt('op-bad-bin', 'succeeded'));
  await rejects(() => ledger.registerArtifact('task-bad-bin', {
    id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: badBin,
  }), '未对齐 BIN 块必须拒绝', 'invalid-artifact');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 500);
  await ledger.createTask(taskInput('task-bad-artifact'));
  await ledger.bindOperation('task-bad-artifact', 'op-bad-artifact');
  await ledger.ingestReceipt('task-bad-artifact', receipt('op-bad-artifact', 'succeeded'));
  const bad = await ledger.registerArtifact('task-bad-artifact', {
    id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes, expectedSha256: '0'.repeat(64),
  });
  const task = await ledger.getTask('task-bad-artifact');
  assert(bad.status === 'rejected' && task.status === 'failed' && task.error?.code === 'artifact_sha_mismatch', '必需产物哈希失败使任务失败');
  const repeated = await ledger.ingestReceipt('task-bad-artifact', receipt('op-bad-artifact', 'succeeded'));
  assert(!repeated.applied && repeated.task.status === 'failed' && repeated.task.error?.code === 'artifact_sha_mismatch', '产物失败后重复成功回执不能洗白');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 600);
  await ledger.createTask(taskInput('task-optional', {
    expectedArtifacts: [
      { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', required: true },
      { id: 'preview', kind: 'png', mediaType: 'image/png', required: false },
    ],
  }));
  await ledger.bindOperation('task-optional', 'op-optional');
  await ledger.ingestReceipt('task-optional', receipt('op-optional', 'succeeded'));
  await ledger.registerArtifact('task-optional', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes });
  assert((await ledger.getTask('task-optional')).status === 'succeeded', '可选产物不阻塞必需产物成功');
  const preview = await ledger.registerArtifact('task-optional', {
    id: 'preview', kind: 'png', mediaType: 'image/png', bytes: pngBytes, expectedSha256: '0'.repeat(64),
  });
  assert(preview.status === 'rejected' && (await ledger.getTask('task-optional')).status === 'succeeded', '可选产物失败不被升级为任务失败');
  assert(!(await ledger.getTask('task-optional')).artifactIds.includes('preview'), '失败可选产物不进入任务产物引用');
  const optionalEvidence = await createQAEvidence(ledger, {
    id: 'qa-optional', taskId: 'task-optional', report: qaReport(), issueId: 'issue-door', scene: qaScene(),
  });
  assert(optionalEvidence.artifacts.length === 1 && optionalEvidence.artifacts[0].id === 'model', 'QA 只引用已验证产物');
}

{
  const store = new InMemoryTaskLedgerStore();
  let now = 700;
  const ledger = new ModelTaskLedger(store, () => now++);
  await ledger.createTask(taskInput('task-cancel'));
  await ledger.bindOperation('task-cancel', 'op-cancel');
  await ledger.ingestReceipt('task-cancel', receipt('op-cancel', 'running'));
  const cancelled = await ledger.requestCancellation('task-cancel', {
    requestId: 'cancel-1', reason: 'user stop',
  }, async () => {
    assert((await new ModelTaskLedger(store, () => now++).getTask('task-cancel')).status === 'cancelled', '远端取消调用前已持久化本地 cancelled');
    throw new Error('synthetic transport unavailable');
  });
  assert(cancelled.status === 'cancelled' && cancelled.cancellation.kind === 'failed', '远端取消失败不回滚本地取消');
  const retried = await ledger.requestCancellation('task-cancel', { requestId: 'cancel-1', reason: 'user stop' }, async () => {});
  assert(retried.cancellation.kind === 'acknowledged' && retried.status === 'cancelled', '同一取消请求可重试并确认');
  await rejects(() => ledger.requestCancellation('task-cancel', { requestId: 'cancel-2', reason: 'different' }), '不同取消请求身份冲突', 'cancellation-conflict');
  const late = await ledger.ingestReceipt('task-cancel', receipt('op-cancel', 'succeeded', { observedAt: 900 }));
  assert(late.reason === 'late-provider-result' && !late.applied && late.task.status === 'cancelled', '取消后迟到成功只留证不改写本地状态');
  assert(late.task.providerTerminal?.state === 'succeeded', '取消后的 provider 真实成功终态被保留');
  await rejects(() => ledger.registerArtifact('task-cancel', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes }), '已取消任务不能接收迟到产物', 'invalid-transition');
  const conflict = await rejects(() => ledger.ingestReceipt('task-cancel', receipt('op-cancel', 'failed')), '取消后冲突 provider 终态拒绝', 'terminal-conflict');
  assert(conflict === undefined, '冲突检查完成');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 650);
  await ledger.createTask(taskInput('task-concurrent'));
  await ledger.bindOperation('task-concurrent', 'op-concurrent');
  const terminalReceipt = receipt('op-concurrent', 'succeeded', { observedAt: 700 });
  const [first, second] = await Promise.all([
    ledger.ingestReceipt('task-concurrent', terminalReceipt),
    ledger.ingestReceipt('task-concurrent', terminalReceipt),
  ]);
  assert(first.applied !== second.applied && first.task.revision === second.task.revision, '并发相同终态只有一个应用且 revision 一致');
  const pending = await ledger.getTask('task-concurrent');
  const artifact = {
    schema: 'robomo.model-task-artifact/1.0' as const,
    id: 'model', taskId: 'task-concurrent', kind: 'glb', mediaType: 'model/gltf-binary',
    sha256: modelHash, byteLength: modelBytes.length, recordSha256: '0'.repeat(64),
    status: 'verified' as const, bytes: modelBytes,
  };
  const { recordSha256: _recordSha256, bytes: _bytes, ...payload } = artifact;
  artifact.recordSha256 = await sha256Json(payload);
  assert(await store.saveTaskWithArtifact(0, pending, artifact) === 'task-conflict', '产物原子写入拒绝过期任务 revision');
  assert(!await store.getArtifact('model'), '任务 CAS 冲突时产物不得单独落盘');

  await ledger.createTask(taskInput('task-other'));
  const other = await ledger.getTask('task-other');
  const mismatched = { ...artifact, taskId: 'task-other' };
  const { recordSha256: _mismatchedSha, bytes: _mismatchedBytes, ...mismatchedPayload } = mismatched;
  mismatched.recordSha256 = await sha256Json(mismatchedPayload);
  assert(await store.saveTaskWithArtifact(pending.revision, pending, mismatched) === 'task-conflict', '原子写入拒绝产物归属另一任务');
  assert(!await store.getArtifact('model') && (await store.getTask('task-other'))!.revision === other.revision, '任务归属冲突不得写产物或改写任一任务');

  const mutableArtifact = structuredClone(artifact);
  const write = store.saveTaskWithArtifact(pending.revision, pending, mutableArtifact);
  mutableArtifact.taskId = 'task-other';
  assert(await write === 'saved', '原子写入接受调用时已冻结的有效快照');
  assert((await store.getArtifact('model'))!.taskId === 'task-concurrent', '校验期间修改调用方对象不得改写已冻结产物身份');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 1000);
  await ledger.createTask(taskInput('task-unknown'));
  await ledger.markCreateUnknown('task-unknown');
  assert((await ledger.getTask('task-unknown')).status === 'create-unknown', '创建结果未知进入独立状态');
  await rejects(() => ledger.bindOperation('task-unknown', 'op-unknown'), 'create-unknown 禁止直接绑定首次 operation', 'invalid-transition');
  await ledger.recoverOperation('task-unknown', 'op-unknown');
  await ledger.ingestReceipt('task-unknown', receipt('op-unknown', 'succeeded'));
  assert((await ledger.getTask('task-unknown')).status === 'validating', '显式恢复 operation 后继续验证产物');
}

{
  const store = new InMemoryTaskLedgerStore();
  const ledger = new ModelTaskLedger(store, () => 1100);
  await ledger.createTask(taskInput('task-tamper'));
  const internal = store as unknown as { tasks: Map<string, { request: { prompt: string } }> };
  internal.tasks.get('task-tamper')!.request.prompt = 'tampered';
  await rejects(() => ledger.getTask('task-tamper'), '持久化请求内容被改后指纹校验拒绝', 'invalid-record');

  const metadataStore = new InMemoryTaskLedgerStore();
  const metadataLedger = new ModelTaskLedger(metadataStore, () => 1150);
  await metadataLedger.createTask(taskInput('task-metadata-tamper'));
  const metadataInternal = metadataStore as unknown as { tasks: Map<string, { provider: { version: string }; status: string }> };
  const metadata = metadataInternal.tasks.get('task-metadata-tamper')!;
  metadata.provider.version = 'tampered';
  metadata.status = 'cancelled';
  await rejects(() => metadataLedger.getTask('task-metadata-tamper'), '持久化 provider 或状态被改后记录摘要拒绝', 'invalid-record');

  const artifactStore = new InMemoryTaskLedgerStore();
  const artifactLedger = new ModelTaskLedger(artifactStore, () => 1200);
  await artifactLedger.createTask(taskInput('task-byte-tamper'));
  await artifactLedger.bindOperation('task-byte-tamper', 'op-byte-tamper');
  await artifactLedger.ingestReceipt('task-byte-tamper', receipt('op-byte-tamper', 'succeeded'));
  await artifactLedger.registerArtifact('task-byte-tamper', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes });
  const artifactInternal = artifactStore as unknown as { artifacts: Map<string, { bytes: Uint8Array }> };
  artifactInternal.artifacts.get('model')!.bytes[0] ^= 0xff;
  await rejects(() => artifactLedger.getArtifact('model'), '持久化产物字节被改后哈希校验拒绝', 'invalid-record');
}

{
  const { store, ledger } = await successfulTask('task-repair-reference');
  const internal = store as unknown as { tasks: Map<string, TaskRecord> };
  const task = internal.tasks.get('task-repair-reference')!;
  task.artifactIds = [];
  const { recordSha256: _recordSha256, ...payload } = task;
  task.recordSha256 = await sha256Json(payload);
  assert(canonicalJson(task.artifactIds) === '[]', '故障夹具模拟产物已落但任务引用丢失');
  await ledger.registerArtifact('task-repair-reference', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes: modelBytes });
  assert((await ledger.getTask('task-repair-reference')).artifactIds.includes('model'), '重试可补偿修复丢失的任务产物引用');
}

{
  const { ledger } = await successfulTask();
  const evidence = await createQAEvidence(ledger, {
    id: 'qa-1', taskId: 'task-success', report: qaReport(), issueId: 'issue-door', scene: qaScene(), generatedAt: 1300,
  });
  assert(evidence.navigation.available && evidence.navigation.frameIndex === 24 && evidence.navigation.endFrameIndex === 30, 'QA 时间四舍五入到帧并保留区间末帧');
  assert(evidence.navigation.jointId === 'door_hinge' && evidence.navigation.objectId === 'cabinet-door', 'QA 定位保留关节与对象');
  assert(evidence.provider.version === '1.0.0' && evidence.inputs[0].sha256 === inputHash, 'QA 追溯到模型版本与输入资产哈希');
  assert(evidence.artifacts[0].sha256 === modelHash && evidence.scene.assetSha256 === sceneHash, 'QA 绑定输出产物与场景版本');
  assert(evidence.visualOnly && !evidence.engineeringValidation, 'QA 证据不冒充工程验证');
  validateQAEvidence(evidence);
  const evidenceStore = new InMemoryQAEvidenceStore();
  assert(await evidenceStore.saveEvidence(0, evidence), 'QA 证据可持久化');
  const reread = await evidenceStore.getEvidence('qa-1');
  reread!.navigation.jointId = 'tampered';
  assert((await evidenceStore.getEvidence('qa-1'))?.navigation.jointId === 'door_hinge', 'QA 证据读取防外部篡改');
  const evidenceInternal = evidenceStore as unknown as { records: Map<string, { evidence: { navigation: { jointId?: string } } }> };
  evidenceInternal.records.get('qa-1')!.evidence.navigation.jointId = 'tampered';
  await rejects(() => evidenceStore.getEvidence('qa-1'), '持久化 QA 定位字段被改后记录摘要拒绝', 'invalid-qa-record');
  evidenceInternal.records.get('qa-1')!.evidence.navigation.jointId = 'door_hinge';
  assert(!(await evidenceStore.saveEvidence(0, evidence)), 'QA 证据 CAS 阻止覆盖既有记录');
  const mutableEvidence = structuredClone(evidence);
  const evidenceWrite = evidenceStore.saveEvidence(1, mutableEvidence);
  mutableEvidence.navigation.frameIndex = 0;
  assert(await evidenceWrite && (await evidenceStore.getEvidence('qa-1'))!.navigation.frameIndex === 24, 'QA 写入冻结快照且校验期间的外部修改不落盘');
  const invalid = structuredClone(evidence);
  (invalid as unknown as { engineeringValidation: boolean }).engineeringValidation = true;
  await rejects(async () => evidenceStore.saveEvidence(1, invalid), 'QA 证据禁止伪称工程验证', 'invalid-qa-record');

  const noTime = qaReport();
  delete noTime.issues[0].timeRange;
  await rejects(() => createQAEvidence(ledger, { id: 'qa-no-time', taskId: 'task-success', report: noTime, issueId: 'issue-door', scene: qaScene() }), '无时间锚点不能声明可跳转', 'qa-no-time-anchor');
  const unknownJoint = qaReport();
  unknownJoint.issues[0].joint = 'missing_joint';
  await rejects(() => createQAEvidence(ledger, { id: 'qa-joint', taskId: 'task-success', report: unknownJoint, issueId: 'issue-door', scene: qaScene() }), '未知关节拒绝定位', 'joint-version-mismatch');
  const wrongScene = qaScene();
  wrongScene.revision = 4;
  await rejects(() => createQAEvidence(ledger, { id: 'qa-scene', taskId: 'task-success', report: qaReport(), issueId: 'issue-door', scene: wrongScene }), '场景版本漂移拒绝', 'scene-version-mismatch');
  const wrongDuration = qaReport();
  wrongDuration.duration = 3;
  await rejects(() => createQAEvidence(ledger, { id: 'qa-duration', taskId: 'task-success', report: wrongDuration, issueId: 'issue-door', scene: qaScene() }), '报告时长漂移拒绝', 'invalid-qa');
  const outOfRange = qaReport();
  outOfRange.issues[0].timeRange = [2.5, 2.6];
  await rejects(() => createQAEvidence(ledger, { id: 'qa-range', taskId: 'task-success', report: outOfRange, issueId: 'issue-door', scene: qaScene() }), '越界 QA 时间拒绝', 'qa-frame-out-of-range');
  const slightlyOver = qaReport();
  slightlyOver.issues[0].timeRange = [2.0, 2.01];
  await rejects(() => createQAEvidence(ledger, { id: 'qa-over', taskId: 'task-success', report: slightlyOver, issueId: 'issue-door', scene: qaScene() }), 'QA 区间末端超时长即使可舍入也拒绝', 'qa-frame-out-of-range');
  const reversedAnchor = qaReport();
  reversedAnchor.issues[0].time = 1.79;
  await rejects(() => createQAEvidence(ledger, { id: 'qa-reversed', taskId: 'task-success', report: reversedAnchor, issueId: 'issue-door', scene: qaScene() }), 'QA 单点锚点不得晚于区间末帧', 'invalid-qa');
  const duplicateIssue = qaReport();
  duplicateIssue.issues.push(structuredClone(duplicateIssue.issues[0]));
  await rejects(() => createQAEvidence(ledger, { id: 'qa-duplicate', taskId: 'task-success', report: duplicateIssue, issueId: 'issue-door', scene: qaScene() }), '重复 QA 问题 ID 拒绝', 'invalid-qa');
  const badFrames = qaScene();
  badFrames.frameCount = 48;
  await rejects(() => createQAEvidence(ledger, { id: 'qa-frames', taskId: 'task-success', report: qaReport(), issueId: 'issue-door', scene: badFrames }), '帧数时长 FPS 不一致拒绝', 'invalid-qa');
}

console.log(`task-ledger 与 QA 证据回归通过（${assertions} 项断言）`);
if (assertions < 100) throw new Error('回归断言覆盖不足');

import type { AIError } from '../types';

export const TASK_LEDGER_SCHEMA = 'robomo.model-task-ledger/1.0';
export const TASK_ARTIFACT_SCHEMA = 'robomo.model-task-artifact/1.0';
export const MAX_ARTIFACT_BYTES = 128 * 1024 * 1024;

export type TaskLedgerStatus =
  | 'submitting'
  | 'create-unknown'
  | 'queued'
  | 'running'
  | 'validating'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type ProviderReceiptState = 'running' | 'succeeded' | 'failed';
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface TaskInputAsset {
  id: string;
  role: string;
  uri?: string;
  sha256: string;
}

export interface ExpectedArtifact {
  id: string;
  kind: string;
  mediaType: string;
  sha256?: string;
  required: boolean;
}

export interface TaskSceneVersion {
  projectId: string;
  revision: number;
  assetId: string;
  assetSha256: string;
}

export interface TaskProvider {
  name: string;
  model: string;
  version: string;
}

export interface CreateTaskInput {
  id: string;
  capability: string;
  provider: TaskProvider;
  requestKey: string;
  request: unknown;
  scene: TaskSceneVersion;
  inputs: TaskInputAsset[];
  expectedArtifacts: ExpectedArtifact[];
}

export interface ProviderTaskReceipt {
  operationId: string;
  state: ProviderReceiptState;
  response?: unknown;
  error?: AIError;
  observedAt?: number;
}

export interface TaskCancellation {
  kind: 'none' | 'requested' | 'acknowledged' | 'failed';
  requestId?: string;
  reason?: string;
  requestedAt?: number;
  error?: AIError;
}

export interface ProviderTerminal {
  state: 'succeeded' | 'failed';
  receiptSha256: string;
  observedAt: number;
}

export interface TaskRecord {
  schema: typeof TASK_LEDGER_SCHEMA;
  id: string;
  capability: string;
  provider: TaskProvider;
  requestKey: string;
  creationSha256: string;
  requestSha256: string;
  recordSha256: string;
  request: JsonValue;
  scene: TaskSceneVersion;
  inputs: TaskInputAsset[];
  expectedArtifacts: ExpectedArtifact[];
  operationId: string | null;
  status: TaskLedgerStatus;
  progress: number;
  cancellation: TaskCancellation;
  providerTerminal: ProviderTerminal | null;
  artifactIds: string[];
  error?: AIError;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export interface TaskArtifact {
  schema: typeof TASK_ARTIFACT_SCHEMA;
  id: string;
  taskId: string;
  kind: string;
  mediaType: string;
  sha256: string;
  byteLength: number;
  recordSha256: string;
  status: 'verified' | 'rejected';
  expectedSha256?: string;
  error?: AIError;
  bytes: Uint8Array;
}

export interface TaskLedgerStore {
  getTask(id: string): Promise<TaskRecord | undefined>;
  listTasks(): Promise<TaskRecord[]>;
  saveTask(expectedRevision: number, task: TaskRecord): Promise<boolean>;
  saveTaskWithArtifact(expectedRevision: number, task: TaskRecord, artifact: TaskArtifact): Promise<'saved' | 'task-conflict' | 'artifact-conflict'>;
  getArtifact(id: string): Promise<TaskArtifact | undefined>;
  saveArtifact(artifact: TaskArtifact): Promise<boolean>;
}

export interface TaskReceiptResult {
  task: TaskRecord;
  applied: boolean;
  reason: 'accepted' | 'duplicate' | 'late-provider-result';
}

export class TaskLedgerError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'TaskLedgerError';
  }
}

export function cloneTask(task: TaskRecord): TaskRecord {
  return structuredClone(task);
}

export function cloneArtifact(artifact: TaskArtifact): TaskArtifact {
  const copy = structuredClone(artifact);
  copy.bytes = new Uint8Array(artifact.bytes);
  return copy;
}

export function canonicalJson(value: unknown): string {
  assertSafeJson(value);
  return JSON.stringify(sortJson(value as JsonValue));
}

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function sha256Json(value: unknown): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(canonicalJson(value)));
}

function creationInput(input: CreateTaskInput): JsonValue {
  return {
    id: input.id,
    capability: input.capability,
    provider: input.provider as unknown as JsonValue,
    requestKey: input.requestKey,
    request: input.request as JsonValue,
    scene: input.scene as unknown as JsonValue,
    inputs: input.inputs as unknown as JsonValue,
    expectedArtifacts: input.expectedArtifacts as unknown as JsonValue,
  };
}

async function sealRecord<T extends object>(record: T, checksumKey: string): Promise<void> {
  const { [checksumKey]: _checksum, ...payload } = record as T & Record<string, unknown>;
  (record as unknown as Record<string, unknown>)[checksumKey] = await sha256Json(payload);
}

async function verifyRecord<T extends object>(record: T, checksumKey: string): Promise<void> {
  const expected = (record as T & Record<string, unknown>)[checksumKey];
  const { [checksumKey]: _checksum, ...payload } = record as T & Record<string, unknown>;
  if (typeof expected !== 'string' || await sha256Json(payload) !== expected) {
    throw new TaskLedgerError('invalid-record', '持久化记录摘要与内容不符');
  }
}

async function sealArtifact(artifact: TaskArtifact): Promise<void> {
  const { bytes: _bytes, recordSha256: _recordSha256, ...payload } = artifact;
  artifact.recordSha256 = await sha256Json(payload);
}

function sortJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortJson(value[key])]));
  }
  return value;
}

function assertSafeJson(value: unknown, depth = 0, seen = new Set<object>()): void {
  if (depth > 32) throw new TaskLedgerError('unsafe-json', '任务 JSON 层级过深');
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string') {
    const normalized = value.trim();
    if (/^(?:https?|wss?):\/\//i.test(normalized)) {
      let url: URL;
      try { url = new URL(normalized); } catch { throw new TaskLedgerError('unsafe-url', '任务 JSON 含无效 URL'); }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new TaskLedgerError('unsafe-url', '任务 JSON 不得持久化凭据、签名或过期 URL');
      }
    }
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TaskLedgerError('unsafe-json', '任务 JSON 含非有限数');
    return;
  }
  if (typeof value !== 'object') throw new TaskLedgerError('unsafe-json', '任务 JSON 含不可序列化值');
  if (seen.has(value)) throw new TaskLedgerError('unsafe-json', '任务 JSON 含循环引用');
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertSafeJson(item, depth + 1, seen);
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TaskLedgerError('unsafe-json', '任务 JSON 含非普通对象');
    }
    for (const [key, item] of Object.entries(value)) {
      if (/api[_-]?key|authorization|secret|password|token|signed[_-]?url|credential/i.test(key)) {
        throw new TaskLedgerError('secret-field', `任务 JSON 拒绝敏感字段 ${key}`);
      }
      assertSafeJson(item, depth + 1, seen);
    }
  }
  seen.delete(value);
}

function text(value: unknown, label: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TaskLedgerError('invalid-field', `${label} 无效`);
  }
  return value;
}

function hash(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-f\d]{64}$/.test(value)) {
    throw new TaskLedgerError('invalid-field', `${label} 必须是 SHA-256`);
  }
  return value;
}

function count(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new TaskLedgerError('invalid-field', `${label} 无效`);
  }
  return value;
}

function uniqueIds<T extends { id: string }>(items: T[], label: string): void {
  const ids = new Set<string>();
  for (const item of items) {
    text(item.id, `${label} ID`);
    if (ids.has(item.id)) throw new TaskLedgerError('invalid-field', `${label} ID 重复`);
    ids.add(item.id);
  }
}

function validateInput(input: CreateTaskInput): void {
  if (!input || typeof input !== 'object') throw new TaskLedgerError('invalid-field', '任务输入无效');
  text(input.id, '任务 ID');
  text(input.capability, '能力');
  text(input.requestKey, '幂等键', 512);
  text(input.provider?.name, 'provider');
  text(input.provider?.model, '模型');
  text(input.provider?.version, '模型版本');
  text(input.scene?.projectId, '项目 ID');
  if (!Number.isSafeInteger(input.scene?.revision) || input.scene.revision < 1) {
    throw new TaskLedgerError('invalid-field', '场景版本无效');
  }
  text(input.scene?.assetId, '场景资产 ID');
  hash(input.scene?.assetSha256, '场景资产哈希');
  if (!Array.isArray(input.inputs) || !Array.isArray(input.expectedArtifacts)) {
    throw new TaskLedgerError('invalid-field', '输入资产或产物契约无效');
  }
  uniqueIds(input.inputs, '输入资产');
  uniqueIds(input.expectedArtifacts, '预期产物');
  for (const asset of input.inputs) {
    text(asset.role, '输入角色');
    hash(asset.sha256, '输入资产哈希');
    if (asset.uri !== undefined) {
      text(asset.uri, '输入 URI', 2048);
      if (/^(?:[a-z][a-z\d+.-]*:|\/|\\|\.\.(?:[/\\]|$))/i.test(asset.uri) || /[?#\\\u0000-\u001f]/.test(asset.uri)) {
        throw new TaskLedgerError('unsafe-uri', '输入资产只接受包内安全相对 URI');
      }
    }
  }
  for (const artifact of input.expectedArtifacts) {
    text(artifact.kind, '产物类型');
    text(artifact.mediaType, '产物 MIME', 128);
    if (typeof artifact.required !== 'boolean') throw new TaskLedgerError('invalid-field', '产物必需标记无效');
    if (artifact.sha256 !== undefined) hash(artifact.sha256, '预期产物哈希');
  }
  assertSafeJson(input.request);
  assertSafeJson(input.provider);
  assertSafeJson(input.scene);
  assertSafeJson(input.inputs);
  assertSafeJson(input.expectedArtifacts);
}

function validateTask(task: TaskRecord): void {
  if (!task || task.schema !== TASK_LEDGER_SCHEMA) throw new TaskLedgerError('invalid-record', '任务记录 schema 无效');
  validateInput({
    id: task.id,
    capability: task.capability,
    provider: task.provider,
    requestKey: task.requestKey,
    request: task.request,
    scene: task.scene,
    inputs: task.inputs,
    expectedArtifacts: task.expectedArtifacts,
  });
  hash(task.creationSha256, '创建指纹');
  hash(task.requestSha256, '请求哈希');
  hash(task.recordSha256, '记录摘要');
  if (!['submitting', 'create-unknown', 'queued', 'running', 'validating', 'succeeded', 'failed', 'cancelled'].includes(task.status)) {
    throw new TaskLedgerError('invalid-record', '任务状态无效');
  }
  if (!Number.isFinite(task.progress) || task.progress < 0 || task.progress > 1) {
    throw new TaskLedgerError('invalid-record', '任务进度无效');
  }
  if (task.operationId !== null) text(task.operationId, 'operation ID', 160);
  if (!Array.isArray(task.artifactIds)) throw new TaskLedgerError('invalid-record', '产物引用无效');
  uniqueIds(task.artifactIds.map(id => ({ id })), '产物引用');
  if (!Number.isSafeInteger(task.revision) || task.revision < 1
      || !Number.isSafeInteger(task.createdAt) || !Number.isSafeInteger(task.updatedAt)
      || task.updatedAt < task.createdAt) {
    throw new TaskLedgerError('invalid-record', '任务版本或时间无效');
  }
  const cancellation = task.cancellation;
  if (!cancellation || !['none', 'requested', 'acknowledged', 'failed'].includes(cancellation.kind)) {
    throw new TaskLedgerError('invalid-record', '取消状态无效');
  }
  if (cancellation.kind !== 'none') {
    text(cancellation.requestId, '取消 requestId', 36);
    text(cancellation.reason, '取消原因', 256);
    count(cancellation.requestedAt, '取消时间');
  }
  if (task.error !== undefined) receiptError(task.error);
  if (task.providerTerminal !== null) {
    if (!task.providerTerminal || !['succeeded', 'failed'].includes(task.providerTerminal.state)) {
      throw new TaskLedgerError('invalid-record', 'provider 终态无效');
    }
    hash(task.providerTerminal.receiptSha256, '终态回执哈希');
    count(task.providerTerminal.observedAt, '终态时间');
  }
  if (task.status === 'succeeded' && task.providerTerminal?.state !== 'succeeded') {
    throw new TaskLedgerError('invalid-record', '成功任务缺 provider 成功终态');
  }
  if (task.status === 'validating' && task.providerTerminal?.state !== 'succeeded') {
    throw new TaskLedgerError('invalid-record', '产物验证任务缺 provider 成功终态');
  }
  if (task.status === 'submitting' && task.operationId !== null) {
    throw new TaskLedgerError('invalid-record', 'submitting 任务不能已有 operation');
  }
  if (['queued', 'running', 'validating', 'succeeded', 'failed'].includes(task.status) && !task.operationId) {
    throw new TaskLedgerError('invalid-record', '任务缺 operation 身份');
  }
  if (['queued', 'running'].includes(task.status) && task.providerTerminal !== null) {
    throw new TaskLedgerError('invalid-record', '运行中任务不能已有 provider 终态');
  }
}

export async function validateTaskForStorage(task: TaskRecord): Promise<void> {
  validateTask(task);
  const creation = creationInput(task);
  if (await sha256Json(creation) !== task.creationSha256 || await sha256Json(task.request) !== task.requestSha256) {
    throw new TaskLedgerError('invalid-record', '任务创建指纹或请求哈希与内容不符');
  }
  await verifyRecord(task, 'recordSha256');
}

function validateArtifact(artifact: TaskArtifact): void {
  if (!artifact || artifact.schema !== TASK_ARTIFACT_SCHEMA) throw new TaskLedgerError('invalid-record', '产物 schema 无效');
  text(artifact.id, '产物 ID');
  text(artifact.taskId, '任务 ID');
  text(artifact.kind, '产物类型');
  text(artifact.mediaType, '产物 MIME', 128);
  hash(artifact.sha256, '产物哈希');
  if (!Number.isSafeInteger(artifact.byteLength) || artifact.byteLength < 0 || artifact.byteLength > MAX_ARTIFACT_BYTES) {
    throw new TaskLedgerError('invalid-record', '产物长度无效');
  }
  if (!(artifact.bytes instanceof Uint8Array) || artifact.bytes.byteLength !== artifact.byteLength) {
    throw new TaskLedgerError('invalid-record', '产物字节长度不符');
  }
  if (artifact.status !== 'verified' && artifact.status !== 'rejected') throw new TaskLedgerError('invalid-record', '产物状态无效');
  if (artifact.expectedSha256 !== undefined) hash(artifact.expectedSha256, '预期产物哈希');
  if (artifact.error !== undefined) receiptError(artifact.error);
}

export async function validateArtifactForStorage(artifact: TaskArtifact): Promise<void> {
  validateArtifact(artifact);
  hash(artifact.recordSha256, '产物记录摘要');
  const { bytes: _bytes, recordSha256: _recordSha256, ...payload } = artifact;
  if (await sha256Bytes(artifact.bytes) !== artifact.sha256 || await sha256Json(payload) !== artifact.recordSha256) {
    throw new TaskLedgerError('invalid-record', '产物字节哈希或记录摘要与内容不符');
  }
  validateArtifactBytes(artifact.kind, artifact.bytes);
}

function validateArtifactBytes(kind: string, bytes: Uint8Array): void {
  if (kind === 'glb') {
    if (bytes.byteLength < 28) throw new TaskLedgerError('invalid-artifact', 'GLB 字节长度无效');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (new TextDecoder().decode(bytes.slice(0, 4)) !== 'glTF' || view.getUint32(4, true) !== 2
        || view.getUint32(8, true) !== bytes.byteLength || view.getUint32(12, true) !== 0
        || view.getUint32(24, true) !== 0x4e4f534a) {
      throw new TaskLedgerError('invalid-artifact', '产物不是完整 glTF 2.0 GLB 容器');
    }
    const jsonLength = view.getUint32(20, true);
    if (jsonLength === 0 || jsonLength % 4 !== 0 || 28 + jsonLength > bytes.byteLength) {
      throw new TaskLedgerError('invalid-artifact', 'GLB JSON 块长度或边界无效');
    }
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.slice(28, 28 + jsonLength)));
    } catch {
      throw new TaskLedgerError('invalid-artifact', 'GLB JSON 块不是合法 UTF-8 JSON');
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new TaskLedgerError('invalid-artifact', 'GLB JSON 块必须是对象');
    }
    let offset = 28 + jsonLength;
    if (offset < bytes.byteLength) {
      if (offset + 8 > bytes.byteLength || view.getUint32(offset + 4, true) !== 0x004e4942) {
        throw new TaskLedgerError('invalid-artifact', 'GLB 第二块必须是 BIN');
      }
      const binLength = view.getUint32(offset, true);
      if (binLength % 4 !== 0 || offset + 8 + binLength !== bytes.byteLength) {
        throw new TaskLedgerError('invalid-artifact', 'GLB BIN 块长度或边界无效');
      }
    }
    return;
  }
  if (kind === 'png') {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.byteLength < signature.length || !signature.every((byte, index) => bytes[index] === byte)) {
      throw new TaskLedgerError('invalid-artifact', '产物不是 PNG');
    }
    return;
  }
  throw new TaskLedgerError('unsupported-artifact-kind', `暂不支持校验产物类型 ${kind}`);
}

function taskError(code: string, message: string): AIError {
  return { code, message };
}

function receiptError(error: AIError): AIError {
  if (!error || typeof error !== 'object') throw new TaskLedgerError('invalid-receipt', 'provider 错误无效');
  text(error.code, '错误 code');
  text(error.message, '错误 message', 2048);
  assertSafeJson(error.details ?? null);
  return structuredClone(error);
}

export class ModelTaskLedger {
  constructor(
    private store: TaskLedgerStore,
    private now: () => number = () => Date.now(),
  ) {}

  async createTask(input: CreateTaskInput): Promise<TaskRecord> {
    validateInput(input);
    const creationSha256 = await sha256Json(creationInput(input));
    const existing = await this.store.getTask(input.id);
    if (existing) {
      validateTask(existing);
      if (existing.requestKey !== input.requestKey || existing.creationSha256 !== creationSha256) {
        throw new TaskLedgerError('idempotency-conflict', '相同任务 ID 对应不同请求');
      }
      return cloneTask(existing);
    }
    const timestamp = this.now();
    const task: TaskRecord = {
      schema: TASK_LEDGER_SCHEMA,
      id: input.id,
      capability: input.capability,
      provider: structuredClone(input.provider),
      requestKey: input.requestKey,
      creationSha256,
      requestSha256: await sha256Json(input.request),
      recordSha256: '',
      request: structuredClone(input.request) as JsonValue,
      scene: structuredClone(input.scene),
      inputs: structuredClone(input.inputs),
      expectedArtifacts: structuredClone(input.expectedArtifacts),
      operationId: null,
      status: 'submitting',
      progress: 0,
      cancellation: { kind: 'none' },
      providerTerminal: null,
      artifactIds: [],
      createdAt: timestamp,
      updatedAt: timestamp,
      revision: 1,
    };
    await sealRecord(task, 'recordSha256');
    if (!await this.store.saveTask(0, task)) throw new TaskLedgerError('storage-conflict', '任务创建存储冲突');
    return cloneTask(task);
  }

  async bindOperation(taskId: string, operationId: string): Promise<TaskRecord> {
    text(operationId, 'operation ID', 160);
    return this.mutate(taskId, task => {
      if (task.status !== 'submitting') throw new TaskLedgerError('invalid-transition', '只有 submitting 任务可绑定首次 operation');
      task.operationId = operationId;
      task.status = 'queued';
      task.progress = 0.05;
      return { unchanged: false };
    });
  }

  async recoverOperation(taskId: string, operationId: string): Promise<TaskRecord> {
    text(operationId, 'operation ID', 160);
    return this.mutate(taskId, task => {
      if (task.status !== 'create-unknown') throw new TaskLedgerError('invalid-transition', '只有 create-unknown 可恢复 operation');
      task.operationId = operationId;
      task.status = 'queued';
      task.progress = 0.05;
      return { unchanged: false };
    });
  }

  async markCreateUnknown(taskId: string): Promise<TaskRecord> {
    return this.mutate(taskId, task => {
      if (task.status !== 'submitting' || task.operationId) throw new TaskLedgerError('invalid-transition', '当前任务不能标记 create-unknown');
      task.status = 'create-unknown';
      task.error = taskError('create-unknown', '创建请求结果未知；禁止自动重复提交');
      return { unchanged: false };
    });
  }

  async failTask(taskId: string, error: TaskLedgerError): Promise<TaskRecord> {
    receiptError(error);
    return this.mutate(taskId, task => {
      if (['succeeded', 'failed', 'cancelled'].includes(task.status)) {
        throw new TaskLedgerError('invalid-transition', '终态任务不能改为失败');
      }
      task.status = 'failed';
      task.error = taskError(error.code, error.message);
      return { unchanged: false };
    });
  }

  async acknowledgeCancellation(taskId: string, requestId: string): Promise<TaskRecord> {
    text(requestId, '取消 requestId', 36);
    return this.mutate(taskId, task => {
      if (task.cancellation.requestId !== requestId || task.cancellation.kind !== 'requested') {
        throw new TaskLedgerError('invalid-transition', '当前取消请求不能确认');
      }
      task.cancellation = { ...task.cancellation, kind: 'acknowledged' };
      return { unchanged: false };
    });
  }

  async ingestReceipt(taskId: string, receipt: ProviderTaskReceipt): Promise<TaskReceiptResult> {
    if (!receipt || typeof receipt !== 'object') throw new TaskLedgerError('invalid-receipt', 'provider 回执无效');
    text(receipt.operationId, 'operation ID', 160);
    if (!['running', 'succeeded', 'failed'].includes(receipt.state)) throw new TaskLedgerError('invalid-receipt', 'provider 状态无效');
    assertSafeJson(receipt.response ?? null);
    if (receipt.error !== undefined) receiptError(receipt.error);
    const digest = await this.receiptHash(receipt);
    const mutation = await this.mutateResult(taskId, current => {
      if (!current.operationId || current.operationId !== receipt.operationId) {
        throw new TaskLedgerError('operation-mismatch', 'provider 回执身份不匹配');
      }
      if (current.providerTerminal) {
        if (receipt.state === 'running') return { unchanged: true };
        if (current.providerTerminal.receiptSha256 !== digest) {
          throw new TaskLedgerError('terminal-conflict', 'provider 终态回执冲突');
        }
        return { unchanged: true };
      }
      if (current.status === 'cancelled' && receipt.state === 'running') return { unchanged: true };
      if (receipt.state === 'running') {
        if (current.status === 'running' && current.progress >= 0.1) return { unchanged: true };
        if (current.status === 'submitting' || current.status === 'queued' || current.status === 'running') {
          current.status = 'running';
          current.progress = Math.max(current.progress, 0.1);
        }
        return { unchanged: false };
      }
      current.providerTerminal = {
        state: receipt.state,
        receiptSha256: digest,
        observedAt: receipt.observedAt ?? this.now(),
      };
      current.progress = 1;
      if (current.status === 'cancelled') return { unchanged: false };
      if (receipt.state === 'failed') {
        current.status = 'failed';
        current.error = receipt.error ? receiptError(receipt.error) : taskError('provider_failed', 'provider 任务失败');
      } else {
        current.status = this.requiredArtifactsComplete(current) ? 'succeeded' : 'validating';
      }
      return { unchanged: false };
    });
    const task = mutation.task;
    const providerTerminal = task.providerTerminal;
    const late = providerTerminal !== null && task.status === 'cancelled';
    return {
      task: cloneTask(task),
      applied: mutation.applied && !late,
      reason: late ? 'late-provider-result' : mutation.applied ? 'accepted' : 'duplicate',
    };
  }

  async requestCancellation(
    taskId: string,
    request: { requestId: string; reason: string },
    remote?: () => Promise<void>,
  ): Promise<TaskRecord> {
    text(request?.requestId, '取消 requestId', 36);
    text(request?.reason, '取消原因', 256);
    let task = await this.mutate(taskId, current => {
      if (['succeeded', 'failed'].includes(current.status)) throw new TaskLedgerError('invalid-transition', '终态任务不能取消');
      const previous = current.cancellation;
      if (previous.requestId && previous.requestId !== request.requestId) {
        throw new TaskLedgerError('cancellation-conflict', '取消请求身份冲突');
      }
      if (previous.kind === 'requested' || previous.kind === 'acknowledged') return { unchanged: true };
      current.status = 'cancelled';
      current.cancellation = {
        kind: 'requested',
        requestId: request.requestId,
        reason: request.reason,
        requestedAt: this.now(),
      };
      return { unchanged: false };
    });
    if (!remote || task.cancellation.kind !== 'requested') return cloneTask(task);
    try {
      await remote();
    } catch (error) {
      task = await this.mutate(taskId, current => {
        if (current.cancellation.requestId !== request.requestId || current.cancellation.kind !== 'requested') return { unchanged: true };
        current.cancellation = {
          ...current.cancellation,
          kind: 'failed',
          error: taskError('remote_cancel_failed', error instanceof Error ? error.message : '远端取消失败'),
        };
        return { unchanged: false };
      });
      return cloneTask(task);
    }
    task = await this.mutate(taskId, current => {
      if (current.cancellation.requestId !== request.requestId || current.cancellation.kind !== 'requested') return { unchanged: true };
      current.cancellation = { ...current.cancellation, kind: 'acknowledged' };
      return { unchanged: false };
    });
    return cloneTask(task);
  }

  async registerArtifact(
    taskId: string,
    input: { id: string; kind: string; mediaType: string; bytes: Uint8Array; expectedSha256?: string },
  ): Promise<TaskArtifact> {
    text(input.id, '产物 ID');
    text(input.kind, '产物类型');
    text(input.mediaType, '产物 MIME', 128);
    if (!(input.bytes instanceof Uint8Array)) throw new TaskLedgerError('invalid-artifact', '产物必须是字节');
    if (input.bytes.byteLength > MAX_ARTIFACT_BYTES) throw new TaskLedgerError('invalid-artifact', '产物超过 128 MiB');
    if (input.expectedSha256 !== undefined) hash(input.expectedSha256, '预期产物哈希');
    const bytes = new Uint8Array(input.bytes);
    const actualSha256 = await sha256Bytes(bytes);
    for (let attempt = 0; attempt < 8; attempt++) {
      const task = await this.store.getTask(taskId);
      if (!task) throw new TaskLedgerError('not-found', '任务不存在');
      validateTask(task);
      const expected = task.expectedArtifacts.find(item => item.id === input.id);
      if (!expected) throw new TaskLedgerError('unexpected-artifact', '任务未声明该产物');
      if (expected.kind !== input.kind || expected.mediaType !== input.mediaType
          || (expected.sha256 !== undefined && input.expectedSha256 !== undefined && expected.sha256 !== input.expectedSha256)) {
        throw new TaskLedgerError('artifact-contract-mismatch', '产物类型、MIME 或声明哈希不一致');
      }
      if (task.status !== 'validating' && task.status !== 'succeeded') {
        throw new TaskLedgerError('invalid-transition', '只有 validating/succeeded 任务可接收产物');
      }
      validateArtifactBytes(input.kind, bytes);
      const desiredSha256 = expected.sha256 ?? input.expectedSha256;
      const existing = await this.store.getArtifact(input.id);
      if (existing) {
        await validateArtifactForStorage(existing);
        if (existing.taskId !== taskId || existing.kind !== input.kind || existing.mediaType !== input.mediaType
            || existing.sha256 !== actualSha256 || existing.byteLength !== bytes.byteLength) {
          throw new TaskLedgerError('artifact-conflict', '相同产物 ID 对应不同字节');
        }
        if (!task.artifactIds.includes(input.id)) {
          const repaired = await this.mutate(taskId, current => {
            if (!current.artifactIds.includes(input.id) && existing.status === 'verified') current.artifactIds.push(input.id);
            if (existing.status === 'verified') current.status = this.requiredArtifactsComplete(current) ? 'succeeded' : 'validating';
            return { unchanged: false };
          });
          if (repaired.status === 'failed') throw new TaskLedgerError('artifact-conflict', '产物与任务状态不一致');
        }
        return cloneArtifact(existing);
      }
      const verified = desiredSha256 === undefined || desiredSha256 === actualSha256;
      const artifact: TaskArtifact = {
        schema: TASK_ARTIFACT_SCHEMA,
        id: input.id,
        taskId,
        kind: input.kind,
        mediaType: input.mediaType,
        sha256: actualSha256,
        byteLength: bytes.byteLength,
        recordSha256: '',
        status: verified ? 'verified' : 'rejected',
        ...(desiredSha256 === undefined ? {} : { expectedSha256: desiredSha256 }),
        ...(verified ? {} : { error: taskError('artifact_sha_mismatch', '产物字节哈希与声明不符') }),
        bytes,
      };
      validateArtifact(artifact);
      await sealArtifact(artifact);
      const next = cloneTask(task);
      if (verified) next.artifactIds.push(input.id);
      if (!verified && expected.required) {
        next.status = 'failed';
        next.error = artifact.error;
      } else if (verified) {
        next.status = this.requiredArtifactsComplete(next) ? 'succeeded' : 'validating';
      }
      next.revision += 1;
      next.updatedAt = this.now();
      await sealRecord(next, 'recordSha256');
      validateTask(next);
      await validateArtifactForStorage(artifact);
      const result = await this.store.saveTaskWithArtifact(task.revision, next, artifact);
      if (result === 'saved') return cloneArtifact(artifact);
      if (result === 'artifact-conflict') continue;
    }
    throw new TaskLedgerError('storage-conflict', '产物与任务状态并发更新冲突');
  }

  async getTask(taskId: string): Promise<TaskRecord> {
    const task = await this.store.getTask(taskId);
    if (!task) throw new TaskLedgerError('not-found', '任务不存在');
    validateTask(task);
    return cloneTask(task);
  }

  async listTasks(): Promise<TaskRecord[]> {
    return (await this.store.listTasks()).map(task => {
      validateTask(task);
      return cloneTask(task);
    });
  }

  async getArtifact(artifactId: string): Promise<TaskArtifact> {
    const artifact = await this.store.getArtifact(artifactId);
    if (!artifact) throw new TaskLedgerError('not-found', '产物不存在');
    await validateArtifactForStorage(artifact);
    return cloneArtifact(artifact);
  }

  private requiredArtifactsComplete(task: TaskRecord): boolean {
    const required = task.expectedArtifacts.filter(item => item.required);
    return required.every(expected => task.artifactIds.includes(expected.id));
  }

  private async receiptHash(receipt: ProviderTaskReceipt): Promise<string> {
    return sha256Json({
      operationId: receipt.operationId,
      state: receipt.state,
      response: receipt.response ?? null,
      error: receipt.error ?? null,
    });
  }

  private async mutate(
    taskId: string,
    update: (task: TaskRecord) => { unchanged: boolean },
  ): Promise<TaskRecord> {
    return (await this.mutateResult(taskId, update)).task;
  }

  private async mutateResult(
    taskId: string,
    update: (task: TaskRecord) => { unchanged: boolean },
  ): Promise<{ task: TaskRecord; applied: boolean }> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const stored = await this.store.getTask(taskId);
      if (!stored) throw new TaskLedgerError('not-found', '任务不存在');
      validateTask(stored);
      const task = cloneTask(stored);
      const result = update(task);
      if (result.unchanged) return { task, applied: false };
      task.revision += 1;
      task.updatedAt = this.now();
      await sealRecord(task, 'recordSha256');
      validateTask(task);
      if (await this.store.saveTask(stored.revision, task)) return { task: cloneTask(task), applied: true };
    }
    throw new TaskLedgerError('storage-conflict', '任务状态并发更新冲突');
  }
}

export class InMemoryTaskLedgerStore implements TaskLedgerStore {
  private tasks = new Map<string, TaskRecord>();
  private artifacts = new Map<string, TaskArtifact>();

  async getTask(id: string): Promise<TaskRecord | undefined> {
    const task = this.tasks.get(id);
    if (!task) return undefined;
    await validateTaskForStorage(task);
    return cloneTask(task);
  }

  async listTasks(): Promise<TaskRecord[]> {
    const tasks = [...this.tasks.values()];
    for (const task of tasks) await validateTaskForStorage(task);
    return tasks.map(cloneTask);
  }

  async saveTask(expectedRevision: number, task: TaskRecord): Promise<boolean> {
    const snapshot = cloneTask(task);
    await validateTaskForStorage(snapshot);
    const existing = this.tasks.get(snapshot.id);
    if ((existing?.revision ?? 0) !== expectedRevision) return false;
    this.tasks.set(snapshot.id, snapshot);
    return true;
  }

  async saveTaskWithArtifact(
    expectedRevision: number,
    task: TaskRecord,
    artifact: TaskArtifact,
  ): Promise<'saved' | 'task-conflict' | 'artifact-conflict'> {
    const taskSnapshot = cloneTask(task);
    const artifactSnapshot = cloneArtifact(artifact);
    await validateTaskForStorage(taskSnapshot);
    await validateArtifactForStorage(artifactSnapshot);
    if (artifactSnapshot.taskId !== taskSnapshot.id) return 'task-conflict';
    const existing = this.tasks.get(taskSnapshot.id);
    if ((existing?.revision ?? 0) !== expectedRevision) return 'task-conflict';
    if (this.artifacts.has(artifactSnapshot.id)) return 'artifact-conflict';
    this.tasks.set(taskSnapshot.id, taskSnapshot);
    this.artifacts.set(artifactSnapshot.id, artifactSnapshot);
    return 'saved';
  }

  async getArtifact(id: string): Promise<TaskArtifact | undefined> {
    const artifact = this.artifacts.get(id);
    if (!artifact) return undefined;
    await validateArtifactForStorage(artifact);
    return cloneArtifact(artifact);
  }

  async saveArtifact(artifact: TaskArtifact): Promise<boolean> {
    const snapshot = cloneArtifact(artifact);
    await validateArtifactForStorage(snapshot);
    if (this.artifacts.has(snapshot.id)) return false;
    this.artifacts.set(snapshot.id, snapshot);
    return true;
  }
}

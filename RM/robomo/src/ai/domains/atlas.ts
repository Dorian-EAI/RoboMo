import type { EnvironmentPackage, EnvironmentTransform, Vec3 } from '../../robot/environment-package';

export const ATLAS_API_VERSION = 'v2';
export const ATLAS_DEFAULT_BASE_URL = 'https://api.atlas.worldlabs.ai';

export type AtlasTextureMode = 'image_texture' | 'vertex_color' | 'none';
export type AtlasCoordinateFrame = 'rub' | 'rdf';

export interface AtlasTaskAsset {
  assetId?: string;
  url?: string;
  base64?: string;
}

export interface AtlasPinholeCamera {
  extrinsics: {
    position: Vec3;
    quaternion: [number, number, number, number];
    coordinateSystem?: AtlasCoordinateFrame;
    coordinate_system?: AtlasCoordinateFrame;
  };
  intrinsics: {
    fx: number;
    fy: number;
    cx: number;
    cy: number;
    width: number;
    height: number;
  };
}

export type AtlasCameras =
  | AtlasPinholeCamera[]
  | { strategy: 'auto_anchors'; oriented?: boolean }
  | { strategy: 'manual_anchors'; anchors: Vec3[] }
  | { strategy: 'exterior_sphere' };

export interface Splats2MeshRequest {
  splatAsset: AtlasTaskAsset;
  textureMode?: AtlasTextureMode;
  textureSize?: number;
  targetFaces?: number;
  colliderBoxes?: { targetBoxes?: number; heightAlignVoxels?: number };
  cameras?: AtlasCameras;
}

export interface AtlasOperationError {
  code: number | null;
  message: string | null;
  details?: Array<Record<string, unknown>>;
}

export interface AtlasMeshResult {
  mesh: AtlasTaskAsset;
  colliderBoxes?: AtlasTaskAsset | null;
  anchorPositions?: Vec3[] | null;
}

export interface AtlasOperation {
  id: string;
  ownerId: string;
  name: string;
  done: boolean;
  response: AtlasMeshResult | null;
  error: AtlasOperationError | null;
  metadata: Record<string, unknown> | null;
  createdAtSecs: number | null;
  expiresAtSecs: number | null;
}

export interface AtlasHttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface AtlasHttpResponse {
  status: number;
  body: unknown;
}

export type AtlasTransport = (request: AtlasHttpRequest) => Promise<AtlasHttpResponse>;

export interface AtlasClientConfig {
  apiKey: string;
  baseUrl?: string;
  transport?: AtlasTransport;
  timeoutMs?: number;
}

export type AtlasClientErrorCode =
  | 'missing-api-key'
  | 'invalid-config'
  | 'invalid-request'
  | 'http-rejected'
  | 'invalid-response'
  | 'network-error'
  | 'create-unknown';

export class AtlasClientError extends Error {
  constructor(
    public readonly code: AtlasClientErrorCode,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'AtlasClientError';
  }
}

export type AtlasCancellationState =
  | { kind: 'not-requested' }
  | { kind: 'requested'; requestId: string }
  | { kind: 'terminal-failed'; requestId: string; error: AtlasOperationError };

const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_INLINE_BYTES = 10 * 1024 * 1024;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateSafeMetadata(value: unknown, path: string, depth = 0, seen = new Set<object>()): void {
  if (depth > 32) throw new AtlasClientError('invalid-response', `${path} 层级过深`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || seen.has(value)) throw new AtlasClientError('invalid-response', `${path} 含非法 JSON 值`);
  seen.add(value);
  if (Array.isArray(value)) value.forEach((item, index) => validateSafeMetadata(item, `${path}[${index}]`, depth + 1, seen));
  else for (const [key, item] of Object.entries(value)) {
    if (/^(?:api[-_]?key|authorization|secret|password|token|signed[-_]?url|credential)$/i.test(key)) throw new AtlasClientError('invalid-response', `${path} 含禁止密钥字段`);
    validateSafeMetadata(item, `${path}.${key}`, depth + 1, seen);
  }
  seen.delete(value);
}

function cloneMetadata<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function vector(value: unknown, label: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(finite)) throw new AtlasClientError('invalid-request', `${label} 必须是有限三维向量`);
  return [...value] as Vec3;
}

function apiBase(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new AtlasClientError('invalid-config', 'Atlas baseUrl 无效'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' && url.pathname !== '') {
    throw new AtlasClientError('invalid-config', 'Atlas baseUrl 必须是无凭据、无查询参数的 HTTPS 根地址');
  }
  return url.origin;
}

function publicHttpsUrl(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length > 4096) throw new AtlasClientError('invalid-request', `${label} 无效`);
  let url: URL;
  try { url = new URL(value); } catch { throw new AtlasClientError('invalid-request', `${label} 不是有效 URL`); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443'
      || host === 'localhost' || host === '::1' || host.endsWith('.local') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    throw new AtlasClientError('invalid-request', `${label} 必须是公网 HTTPS URL`);
  }
  return value;
}

function inlineByteLength(value: string): number {
  const comma = value.indexOf(',');
  const payload = comma >= 0 ? value.slice(comma + 1) : value;
  if (!payload || payload.length % 4 !== 0 || !/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/.test(payload)) {
    throw new AtlasClientError('invalid-request', 'Atlas inline base64 无效');
  }
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return payload.length / 4 * 3 - padding;
}

function validateAsset(value: unknown, output = false): AtlasTaskAsset {
  if (!record(value)) throw new AtlasClientError('invalid-response', 'Atlas 产物资产无效');
  const sources = [value.assetId, value.url, value.base64].filter(item => item !== undefined && item !== null);
  if (!sources.length) throw new AtlasClientError('invalid-response', 'Atlas 产物必须包含 assetId、url 或 base64 至少一种来源');
  const result: AtlasTaskAsset = {};
  if (value.assetId !== undefined && value.assetId !== null) {
    if (typeof value.assetId !== 'string' || !value.assetId) throw new AtlasClientError('invalid-response', 'Atlas assetId 无效');
    result.assetId = value.assetId;
  }
  if (value.url !== undefined && value.url !== null) result.url = publicHttpsUrl(value.url, 'Atlas 产物 URL');
  if (value.base64 !== undefined && value.base64 !== null) {
    if (typeof value.base64 !== 'string' || inlineByteLength(value.base64) > MAX_INLINE_BYTES) throw new AtlasClientError('invalid-response', 'Atlas inline 产物无效或超过 10 MiB');
    result.base64 = value.base64;
  }
  if (output && !result.assetId) throw new AtlasClientError('invalid-response', '持久环境包需要 Atlas assetId，不能只依赖会过期的 URL');
  return result;
}

function validateCameras(value: unknown): AtlasCameras {
  if (Array.isArray(value)) {
    if (!value.length || value.length > 512) throw new AtlasClientError('invalid-request', 'Atlas 相机数量必须为 1–512');
    let width: number | null = null;
    let height: number | null = null;
    return value.map((item, index) => {
      if (!record(item) || !record(item.extrinsics) || !record(item.intrinsics)) throw new AtlasClientError('invalid-request', `Atlas 相机 ${index} 无效`);
      const extrinsics = item.extrinsics;
      const intrinsics = item.intrinsics;
      const position = vector(extrinsics.position, `相机 ${index} position`);
      if (!Array.isArray(extrinsics.quaternion) || extrinsics.quaternion.length !== 4 || !extrinsics.quaternion.every(finite)
          || Math.abs(Math.hypot(...extrinsics.quaternion) - 1) > 1e-6) throw new AtlasClientError('invalid-request', `相机 ${index} quaternion 无效`);
      const camel = extrinsics.coordinateSystem;
      const snake = (extrinsics as Record<string, unknown>).coordinate_system;
      if (camel !== undefined && snake !== undefined && camel !== snake) throw new AtlasClientError('invalid-request', `相机 ${index} 坐标系别名冲突`);
      const coordinateSystem = camel ?? snake ?? 'rub';
      if (coordinateSystem !== 'rub' && coordinateSystem !== 'rdf') throw new AtlasClientError('invalid-request', `相机 ${index} 坐标系无效`);
      if (![intrinsics.fx, intrinsics.fy, intrinsics.cx, intrinsics.cy].every(finite) || !Number.isSafeInteger(intrinsics.width) || !Number.isSafeInteger(intrinsics.height)
          || (intrinsics.width as number) < 64 || (intrinsics.width as number) > 1024 || (intrinsics.height as number) < 64 || (intrinsics.height as number) > 1024
          || (intrinsics.fx as number) <= 0 || (intrinsics.fy as number) <= 0) throw new AtlasClientError('invalid-request', `相机 ${index} intrinsics 无效`);
      if (width !== null && (width !== intrinsics.width || height !== intrinsics.height)) throw new AtlasClientError('invalid-request', 'Atlas 相机列表必须共享宽高');
      width = intrinsics.width as number;
      height = intrinsics.height as number;
      return {
        extrinsics: {
          position,
          quaternion: [...extrinsics.quaternion] as [number, number, number, number],
          coordinateSystem: coordinateSystem as AtlasCoordinateFrame,
        },
        intrinsics: {
          fx: intrinsics.fx as number, fy: intrinsics.fy as number, cx: intrinsics.cx as number, cy: intrinsics.cy as number,
          width: width, height: height!,
        },
      };
    });
  }
  if (!record(value) || typeof value.strategy !== 'string') throw new AtlasClientError('invalid-request', 'Atlas cameras 策略无效');
  if (value.strategy === 'auto_anchors') {
    if (value.oriented !== undefined && typeof value.oriented !== 'boolean') throw new AtlasClientError('invalid-request', 'auto_anchors.oriented 必须为布尔值');
    return { strategy: 'auto_anchors', ...(value.oriented === undefined ? {} : { oriented: value.oriented }) };
  }
  if (value.strategy === 'exterior_sphere') return { strategy: 'exterior_sphere' };
  if (value.strategy === 'manual_anchors') {
    if (!Array.isArray(value.anchors) || !value.anchors.length || value.anchors.length > 64) throw new AtlasClientError('invalid-request', 'manual_anchors 必须含 1–64 个锚点');
    return { strategy: 'manual_anchors', anchors: value.anchors.map((anchor, index) => vector(anchor, `锚点 ${index}`)) };
  }
  throw new AtlasClientError('invalid-request', 'Atlas cameras 策略未知');
}

function validateRequest(value: unknown): Splats2MeshRequest {
  if (!record(value) || !record(value.splatAsset)) throw new AtlasClientError('invalid-request', 'splats2Mesh 缺少 splatAsset');
  const asset = value.splatAsset;
  const sources = [asset.assetId, asset.url, asset.base64].filter(item => item !== undefined && item !== null);
  if (!sources.length) throw new AtlasClientError('invalid-request', 'splatAsset 必须包含 assetId、url 或 base64 至少一种来源');
  const splatAsset: AtlasTaskAsset = {};
  if (asset.assetId !== undefined && asset.assetId !== null) {
    if (typeof asset.assetId !== 'string' || !asset.assetId) throw new AtlasClientError('invalid-request', 'splatAsset.assetId 无效');
    splatAsset.assetId = asset.assetId;
  }
  if (asset.url !== undefined && asset.url !== null) splatAsset.url = publicHttpsUrl(asset.url, 'splatAsset.url');
  if (asset.base64 !== undefined && asset.base64 !== null) {
    if (typeof asset.base64 !== 'string' || inlineByteLength(asset.base64) > MAX_INLINE_BYTES) throw new AtlasClientError('invalid-request', 'splatAsset inline 无效或超过 10 MiB');
    splatAsset.base64 = asset.base64;
  }
  const result: Splats2MeshRequest = { splatAsset };
  if (value.textureMode !== undefined) {
    if (!['image_texture', 'vertex_color', 'none'].includes(String(value.textureMode))) throw new AtlasClientError('invalid-request', 'textureMode 无效');
    result.textureMode = value.textureMode as AtlasTextureMode;
  }
  if (value.textureSize !== undefined) {
    if (!Number.isSafeInteger(value.textureSize) || (value.textureSize as number) < 1 || (value.textureSize as number) > 8192) throw new AtlasClientError('invalid-request', 'textureSize 无效');
    result.textureSize = value.textureSize as number;
  }
  if (value.targetFaces !== undefined) {
    if (!Number.isSafeInteger(value.targetFaces) || (value.targetFaces as number) < 1) throw new AtlasClientError('invalid-request', 'targetFaces 无效');
    result.targetFaces = value.targetFaces as number;
  }
  if (value.colliderBoxes !== undefined) {
    if (!record(value.colliderBoxes)) throw new AtlasClientError('invalid-request', 'colliderBoxes 无效');
    const options = value.colliderBoxes;
    if (options.targetBoxes !== undefined && (!Number.isSafeInteger(options.targetBoxes) || (options.targetBoxes as number) < 10 || (options.targetBoxes as number) > 100000)) throw new AtlasClientError('invalid-request', 'targetBoxes 无效');
    if (options.heightAlignVoxels !== undefined && (!finite(options.heightAlignVoxels) || options.heightAlignVoxels < 0 || options.heightAlignVoxels > 64)) throw new AtlasClientError('invalid-request', 'heightAlignVoxels 无效');
    result.colliderBoxes = {
      ...(options.targetBoxes === undefined ? {} : { targetBoxes: options.targetBoxes as number }),
      ...(options.heightAlignVoxels === undefined ? {} : { heightAlignVoxels: options.heightAlignVoxels }),
    };
  }
  if (value.cameras !== undefined) result.cameras = validateCameras(value.cameras);
  return result;
}

function operationError(value: unknown): AtlasOperationError {
  if (!record(value)) throw new AtlasClientError('invalid-response', 'Atlas operation.error 无效');
  if (value.code !== undefined && value.code !== null && (!Number.isSafeInteger(value.code) || (value.code as number) < 0)) throw new AtlasClientError('invalid-response', 'Atlas error.code 无效');
  if (value.message !== undefined && value.message !== null && typeof value.message !== 'string') throw new AtlasClientError('invalid-response', 'Atlas error.message 无效');
  if (value.details !== undefined && (!Array.isArray(value.details) || !value.details.every(record))) throw new AtlasClientError('invalid-response', 'Atlas error.details 无效');
  validateSafeMetadata(value.details ?? null, 'Atlas error.details');
  return {
    code: (value.code ?? null) as number | null,
    message: (value.message ?? null) as string | null,
    ...(value.details === undefined ? {} : { details: cloneMetadata(value.details as Array<Record<string, unknown>>) }),
  };
}

function meshResult(value: unknown): AtlasMeshResult {
  if (!record(value)) throw new AtlasClientError('invalid-response', 'Atlas mesh response 无效');
  const mesh = validateAsset(value.mesh, true);
  let colliderBoxes: AtlasTaskAsset | null | undefined;
  if (value.colliderBoxes !== undefined && value.colliderBoxes !== null) colliderBoxes = validateAsset(value.colliderBoxes, true);
  let anchorPositions: Vec3[] | null | undefined;
  if (value.anchorPositions !== undefined && value.anchorPositions !== null) {
    if (!Array.isArray(value.anchorPositions)) throw new AtlasClientError('invalid-response', 'Atlas anchorPositions 无效');
    anchorPositions = value.anchorPositions.map((anchor, index) => {
      try { return vector(anchor, `Atlas anchor ${index}`); } catch (error) {
        throw new AtlasClientError('invalid-response', error instanceof Error ? error.message : 'Atlas anchor 无效');
      }
    });
  }
  return { mesh, ...(colliderBoxes === undefined ? {} : { colliderBoxes }), ...(anchorPositions === undefined ? {} : { anchorPositions }) };
}

export function parseAtlasOperation(value: unknown): AtlasOperation {
  if (!record(value) || typeof value.id !== 'string' || !value.id || typeof value.ownerId !== 'string' || !value.ownerId
      || typeof value.name !== 'string' || !value.name || typeof value.done !== 'boolean') throw new AtlasClientError('invalid-response', 'Atlas operation 基本字段无效');
  for (const field of ['createdAtSecs', 'expiresAtSecs'] as const) {
    if (value[field] !== undefined && value[field] !== null && (!Number.isSafeInteger(value[field]) || (value[field] as number) < 0)) throw new AtlasClientError('invalid-response', `Atlas ${field} 无效`);
  }
  if (value.metadata !== undefined && value.metadata !== null && !record(value.metadata)) throw new AtlasClientError('invalid-response', 'Atlas metadata 无效');
  validateSafeMetadata(value.metadata ?? null, 'Atlas metadata');
  if (!value.done && (value.response !== undefined && value.response !== null || value.error !== undefined && value.error !== null)) throw new AtlasClientError('invalid-response', '运行中的 Atlas operation 不得含终态结果');
  if (value.done && (value.response !== undefined && value.response !== null) === (value.error !== undefined && value.error !== null)) throw new AtlasClientError('invalid-response', 'Atlas 终态必须恰好包含 response 或 error');
  const metadata = value.metadata === undefined || value.metadata === null ? null : cloneMetadata(value.metadata as Record<string, unknown>);
  return {
    id: value.id,
    ownerId: value.ownerId,
    name: value.name,
    done: value.done,
    response: value.done && value.response !== undefined && value.response !== null ? meshResult(value.response) : null,
    error: value.done && value.error !== undefined && value.error !== null ? operationError(value.error) : null,
    metadata,
    createdAtSecs: (value.createdAtSecs ?? null) as number | null,
    expiresAtSecs: (value.expiresAtSecs ?? null) as number | null,
  };
}

async function defaultTransport(request: AtlasHttpRequest, timeoutMs: number): Promise<AtlasHttpResponse> {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (text.length > MAX_JSON_BYTES) throw new AtlasClientError('invalid-response', 'Atlas 响应超过大小限制');
  let body: unknown = null;
  if (text) {
    try { body = JSON.parse(text); } catch { throw new AtlasClientError('invalid-response', 'Atlas 响应不是合法 JSON'); }
  }
  return { status: response.status, body };
}

function errorMessage(body: unknown, status: number): string {
  if (record(body) && typeof body.message === 'string') return body.message;
  if (record(body) && typeof body.error === 'string') return body.error;
  if (record(body) && record(body.error) && typeof body.error.message === 'string') return body.error.message;
  return `HTTP ${status}`;
}

export class AtlasClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly transport: AtlasTransport;
  private readonly timeoutMs: number;

  constructor(config: AtlasClientConfig) {
    if (typeof config.apiKey !== 'string' || !config.apiKey.trim()) throw new AtlasClientError('missing-api-key', 'Atlas 需要项目级 WLT-Api-Key');
    if (/[\u0000-\u001f\u007f]/.test(config.apiKey)) throw new AtlasClientError('invalid-config', 'Atlas API Key 含非法字符');
    this.apiKey = config.apiKey;
    this.baseUrl = apiBase(config.baseUrl ?? ATLAS_DEFAULT_BASE_URL);
    this.timeoutMs = config.timeoutMs ?? 30_000;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 120_000) throw new AtlasClientError('invalid-config', 'Atlas timeoutMs 无效');
    this.transport = config.transport ?? (request => defaultTransport(request, this.timeoutMs));
  }

  private async send(request: AtlasHttpRequest, create = false): Promise<unknown> {
    let response: AtlasHttpResponse;
    try {
      response = await this.transport(request);
    } catch (cause) {
      if (!create && cause instanceof AtlasClientError) throw cause;
      throw new AtlasClientError(create ? 'create-unknown' : 'network-error', create ? 'Atlas 创建响应不确定；不得自动更换幂等键重发' : 'Atlas 网络请求失败', undefined);
    }
    if (response.status === 200 || response.status === 201) return response.body;
    if (response.status === 409 && create) throw new AtlasClientError('http-rejected', 'Atlas 幂等键与既有请求体冲突', response.status);
    if (response.status === 422) throw new AtlasClientError('invalid-request', errorMessage(response.body, response.status), response.status);
    throw new AtlasClientError('http-rejected', errorMessage(response.body, response.status), response.status);
  }

  async submitSplats2Mesh(request: Splats2MeshRequest, idempotencyKey: string): Promise<AtlasOperation> {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey || idempotencyKey.length > 128 || /[\u0000-\u001f\u007f]/.test(idempotencyKey)) throw new AtlasClientError('invalid-request', 'Atlas Idempotency-Key 必须为 1–128 字符');
    const validated = validateRequest(request);
    const body = JSON.stringify(validated);
    const response = await this.send({
      method: 'POST',
      url: `${this.baseUrl}/api/v2/tasks:splats2Mesh`,
      headers: { 'WLT-Api-Key': this.apiKey, 'Idempotency-Key': idempotencyKey, 'Content-Type': 'application/json' },
      body,
    }, true);
    return parseAtlasOperation(response);
  }

  async getOperation(operationId: string): Promise<AtlasOperation> {
    if (typeof operationId !== 'string' || !/^[A-Za-z\d_-]{1,160}$/.test(operationId)) throw new AtlasClientError('invalid-request', 'Atlas operation ID 无效');
    const response = await this.send({
      method: 'GET',
      url: `${this.baseUrl}/api/v2/operations/${encodeURIComponent(operationId)}`,
      headers: { 'WLT-Api-Key': this.apiKey },
    });
    return parseAtlasOperation(response);
  }

  async requestCancellation(operationId: string, requestId: string, reason: string): Promise<{ requested: true; terminal: boolean; operation: AtlasOperation }> {
    if (typeof operationId !== 'string' || !/^[A-Za-z\d_-]{1,160}$/.test(operationId)) throw new AtlasClientError('invalid-request', 'Atlas operation ID 无效');
    if (typeof requestId !== 'string' || !requestId || requestId.length > 36 || /[\u0000-\u001f\u007f]/.test(requestId)) throw new AtlasClientError('invalid-request', 'Atlas cancellation requestId 无效');
    if (typeof reason !== 'string' || !reason || reason.length > 256) throw new AtlasClientError('invalid-request', 'Atlas cancellation reason 无效');
    const response = await this.send({
      method: 'POST',
      url: `${this.baseUrl}/api/v2/operations/${encodeURIComponent(operationId)}:cancel`,
      headers: { 'WLT-Api-Key': this.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, reason }),
    });
    const operation = parseAtlasOperation(response);
    if (operation.id !== operationId) throw new AtlasClientError('invalid-response', 'Atlas 取消回执 operation 身份不匹配');
    return { requested: true, terminal: operation.done, operation };
  }

}

export class AtlasOperationTracker {
  private current: AtlasOperation | null = null;
  private terminal: AtlasOperation | null = null;
  private cancellation: AtlasCancellationState = { kind: 'not-requested' };

  constructor(initial?: AtlasOperation) {
    if (initial) this.observe(initial);
  }

  observe(value: AtlasOperation): AtlasOperation {
    const operation = parseAtlasOperation(value);
    if (this.current && operation.id !== this.current.id) throw new AtlasClientError('invalid-response', 'Atlas operation 身份漂移');
    if (this.terminal) {
      if (operation.done && JSON.stringify(operation) !== JSON.stringify(this.terminal)) throw new AtlasClientError('invalid-response', 'Atlas 终态结果冲突');
      return cloneMetadata(this.terminal);
    }
    this.current = operation;
    if (operation.done) this.terminal = operation;
    return cloneMetadata(operation);
  }

  requestCancellation(requestId: string): void {
    if (!requestId || this.cancellation.kind !== 'not-requested') throw new AtlasClientError('invalid-request', 'Atlas cancellation 已请求或 requestId 无效');
    this.cancellation = { kind: 'requested', requestId };
  }

  snapshot(): { operation: AtlasOperation | null; terminal: AtlasOperation | null; cancellation: AtlasCancellationState } {
    if (this.terminal?.error && this.cancellation.kind === 'requested') {
      this.cancellation = { kind: 'terminal-failed', requestId: this.cancellation.requestId, error: this.terminal.error };
    }
    return {
      operation: this.current === null ? null : cloneMetadata(this.current),
      terminal: this.terminal === null ? null : cloneMetadata(this.terminal),
      cancellation: cloneMetadata(this.cancellation),
    };
  }
}

export function atlasOperationToEnvironmentPackage(
  operation: AtlasOperation,
  options: {
    environmentId: string;
    revision: number;
    replacesRevision?: number | null;
    transform: EnvironmentTransform;
    visual: { uri: string; sha256: string };
    colliders: { uri: string; sha256: string };
  },
): EnvironmentPackage {
  const parsed = parseAtlasOperation(operation);
  if (!parsed.done || !parsed.response || parsed.error) throw new AtlasClientError('invalid-response', 'Atlas operation 尚未成功终态');
  if (!parsed.response.mesh.assetId || !parsed.response.colliderBoxes?.assetId) throw new AtlasClientError('invalid-response', 'Atlas 结果缺少持久 mesh 或 collider assetId');
  return {
    schema: 'robomo.environment-package/1.0',
    environmentId: options.environmentId,
    revision: options.revision,
    replacesRevision: options.replacesRevision ?? null,
    source: {
      provider: 'atlas',
      task: 'splats2Mesh',
      operationId: parsed.id,
      sourceAssetId: parsed.response.mesh.assetId,
      apiVersion: ATLAS_API_VERSION,
      visualOnly: true,
    },
    transform: options.transform,
    visual: { ...options.visual, assetId: parsed.response.mesh.assetId },
    colliders: { ...options.colliders, assetId: parsed.response.colliderBoxes.assetId },
  };
}

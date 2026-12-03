import type { AIJob, AIError, JobStatus } from '../types';
import type { TextTo3DOptions, TextTo3DResult } from './model3d';
import { ModelTaskLedger, TaskLedgerError, type TaskLedgerStore, type TaskSceneVersion } from '../core/task-ledger';
import { createIndexedDBTaskLedgerStore } from '../core/task-ledger-indexeddb';
import { sha256Hex } from '../../robot/sha256';

export interface MeshyTransport {
  create(request: {
    endpoint: string; apiKey: string; prompt: string; artStyle: string;
    aiModel: string; negativePrompt?: string;
  }): Promise<{ taskId?: string }>;
  poll(request: { endpoint: string; apiKey: string; taskId: string }): Promise<{
    status: string; progress?: number; modelUrl?: string; thumbnailUrl?: string;
    polycount?: number; errorMessage?: string;
  }>;
  download(url: string): Promise<Uint8Array>;
  cancel(request: { endpoint: string; apiKey: string; taskId: string }): Promise<void>;
}

export interface MeshyJobOptions extends TextTo3DOptions {
  transport?: MeshyTransport;
  store?: TaskLedgerStore;
  scene?: TaskSceneVersion;
  now?: () => number;
  pollIntervalMs?: number;
  timeoutMs?: number;
  pollRetryLimit?: number;
  pollRetryBaseMs?: number;
  pollRetryMaxMs?: number;
}

const DEFAULT_ENDPOINT = 'https://api.meshy.ai';
const CAPABILITY = 'model.text_to_3d';
const DEFAULT_POLL_RETRY_LIMIT = 5;
const DEFAULT_POLL_RETRY_BASE_MS = 1000;
const DEFAULT_POLL_RETRY_MAX_MS = 15_000;

class MeshyPollError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status?: number) {
    super(message);
    this.name = 'MeshyPollError';
  }
}

function nonNegativeInteger(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function retryablePollError(error: unknown): boolean {
  if (error instanceof MeshyPollError) return error.retryable;
  if (error instanceof TaskLedgerError) return false;
  if (error && typeof error === 'object') {
    const candidate = error as { retryable?: unknown; status?: unknown; statusCode?: unknown };
    if (typeof candidate.retryable === 'boolean') return candidate.retryable;
    const status = candidate.status ?? candidate.statusCode;
    if (typeof status === 'number') return status === 408 || status === 429 || status >= 500;
  }
  return error instanceof Error;
}

function aiError(code: string, message: string): AIError {
  return { code, message };
}

function endpointOf(value?: string): string {
  const endpoint = value ?? DEFAULT_ENDPOINT;
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new Error('Meshy endpoint 无效'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Meshy endpoint 必须是无凭据、无查询参数的 HTTPS 地址');
  }
  return url.toString().replace(/\/$/, '');
}

async function digest(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function transportError(error: unknown): AIError {
  if (error instanceof TaskLedgerError) return aiError(error.code, error.message);
  return aiError('meshy_job_failed', error instanceof Error ? error.message : String(error));
}

class DefinitiveCreateError extends Error {}

export const meshyTransport: MeshyTransport = {
  async create({ endpoint, apiKey, prompt, artStyle, aiModel, negativePrompt }) {
    const response = await fetch(`${endpoint}/openapi/v2/text-to-3d`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'preview', prompt, art_style: artStyle, ai_model: aiModel, negative_prompt: negativePrompt }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
        throw new DefinitiveCreateError(`Meshy 任务创建失败（HTTP ${response.status}）`);
      }
      throw new Error(`Meshy 创建请求结果未知（HTTP ${response.status}）`);
    }
    const data = await response.json();
    return { taskId: data.result ?? data.id };
  },
  async poll({ endpoint, apiKey, taskId }) {
    let response: Response;
    try {
      response = await fetch(`${endpoint}/openapi/v2/text-to-3d/${encodeURIComponent(taskId)}`, {
        headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new MeshyPollError(`Meshy 轮询请求失败：${error instanceof Error ? error.message : String(error)}`, true);
    }
    if (!response.ok) {
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new MeshyPollError(`Meshy API 请求失败（HTTP ${response.status}）`, retryable, response.status);
    }
    let data: any;
    try {
      data = await response.json();
    } catch (error) {
      throw new MeshyPollError(`Meshy 轮询响应不是合法 JSON：${error instanceof Error ? error.message : String(error)}`, true, response.status);
    }
    if (!data || typeof data.status !== 'string' || !data.status) {
      throw new MeshyPollError('Meshy 轮询响应缺少任务状态', false, response.status);
    }
    return {
      status: data.status,
      progress: Number(data.progress ?? 0),
      modelUrl: data.model_urls?.glb,
      thumbnailUrl: data.thumbnail_url,
      polycount: data.triangulated_mesh_count,
      errorMessage: data.task_error?.message,
    };
  },
  async download(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('模型下载地址必须是 HTTPS');
    const response = await fetch(parsed, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`GLB 下载失败（HTTP ${response.status}）`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 128 * 1024 * 1024) throw new Error('GLB 超过 128 MiB');
    return bytes;
  },
  async cancel({ endpoint, apiKey, taskId }) {
    const response = await fetch(`${endpoint}/openapi/v2/text-to-3d/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Meshy 取消请求失败（HTTP ${response.status}）`);
  },
};

export class MeshyTextTo3DJob implements AIJob<TextTo3DResult> {
  id: string;
  capability = CAPABILITY;
  status: JobStatus = 'pending';
  progress = 0;
  private result?: TextTo3DResult;
  private error?: AIError;
  private events = new EventTarget();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerResolve: (() => void) | null = null;
  private disposed = false;
  private cancellationRequestId: string | null = null;
  private readonly ready: Promise<void>;
  private resolveReady!: () => void;
  private readonly ledger: ModelTaskLedger;
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly request: { prompt: string; artStyle: string; aiModel: string; negativePrompt?: string };
  private readonly scene: TaskSceneVersion;
  private readonly artifactId: string;

  constructor(private options: MeshyJobOptions) {
    this.endpoint = endpointOf(options.baseUrl);
    this.apiKey = options.apiKey ?? '';
    this.request = {
      prompt: options.prompt.trim() || 'small robot',
      artStyle: options.artStyle ?? 'realistic',
      aiModel: options.aiModel ?? 'meshy-4',
      ...(options.negativePrompt ? { negativePrompt: options.negativePrompt } : {}),
    };
    this.scene = options.scene ?? {
      projectId: 'meshy-text-to-3d', revision: 1,
      assetId: `request-${sha256Hex(this.request.prompt)}`,
      assetSha256: sha256Hex(this.request.prompt),
    };
    const requestKey = sha256Hex(JSON.stringify({ endpoint: this.endpoint, capability: CAPABILITY, scene: this.scene, ...this.request }));
    this.id = `meshy-tt3d-${requestKey}`;
    this.artifactId = `${this.id}-glb`;
    this.ledger = new ModelTaskLedger(options.store ?? createIndexedDBTaskLedgerStore(), options.now);
    this.ready = new Promise(resolve => { this.resolveReady = resolve; });
    void this.start();
  }

  static create(options: MeshyJobOptions): MeshyTextTo3DJob {
    return new MeshyTextTo3DJob(options);
  }

  static async resume(taskId: string, options: MeshyJobOptions): Promise<MeshyTextTo3DJob> {
    if (!options.apiKey) throw new Error('恢复 Meshy 任务需要 API Key');
    const endpoint = endpointOf(options.baseUrl);
    const ledger = new ModelTaskLedger(options.store ?? createIndexedDBTaskLedgerStore(), options.now);
    const task = await ledger.getTask(taskId);
    const stored = task.request as Record<string, unknown> | null;
    if (!stored || stored.endpoint !== endpoint) {
      throw new Error('持久任务与当前 Meshy 请求不匹配');
    }
    return new MeshyTextTo3DJob({
      ...options,
      prompt: String(stored.prompt),
      artStyle: stored.artStyle === 'sculpture' ? 'sculpture' : 'realistic',
      aiModel: String(stored.aiModel),
      negativePrompt: typeof stored.negativePrompt === 'string' ? stored.negativePrompt : undefined,
      scene: task.scene,
    });
  }

  private dispatch(type: string, detail?: unknown) {
    try { this.events.dispatchEvent(new CustomEvent(type, { detail })); } catch { /* listener isolation */ }
  }

  private async fail(error: AIError, persist = true) {
    if (this.disposed || this.status === 'succeeded' || this.status === 'cancelled') return;
    let task;
    try { task = await this.ledger.getTask(this.id); } catch { /* preserve original failure */ }
    if (task?.status === 'succeeded') {
      await this.complete(this.id);
      return;
    }
    if (task?.status === 'cancelled') {
      this.status = 'cancelled';
      this.dispatch('status', this.status);
      this.dispatch('cancel', undefined);
      return;
    }
    if (persist && task?.status !== 'create-unknown') {
      try {
        await this.ledger.failTask(this.id, new TaskLedgerError(error.code, error.message));
      } catch {
        const latest = await this.ledger.getTask(this.id).catch(() => undefined);
        if (latest?.status === 'cancelled') {
          this.status = 'cancelled';
          this.dispatch('status', this.status);
          this.dispatch('cancel', undefined);
          return;
        }
        if (latest?.status === 'succeeded') {
          await this.complete(this.id);
          return;
        }
      }
    }
    this.status = 'failed';
    this.error = error;
    this.dispatch('status', this.status);
    this.dispatch('error', error);
  }

  private delay(delayMs: number): Promise<void> {
    return new Promise(resolve => {
      if (this.disposed) { resolve(); return; }
      this.timerResolve = resolve;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.timerResolve = null;
        resolve();
      }, delayMs);
    });
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const resolve = this.timerResolve;
    this.timerResolve = null;
    resolve?.();
  }

  private async complete(taskId: string) {
    const task = await this.ledger.getTask(taskId);
    if (task.status === 'succeeded') {
      const artifact = await this.ledger.getArtifact(this.artifactId);
      this.result = {
        name: task.id, source: 'meshy', prompt: this.request.prompt,
        glbBuffer: artifact.bytes.slice().buffer as ArrayBuffer,
        isMock: false,
      };
      this.progress = 100;
      this.status = 'succeeded';
      this.dispatch('progress', 100);
      this.dispatch('status', this.status);
      this.dispatch('complete', this.result);
      return;
    }
    if (task.status === 'failed') throw new TaskLedgerError(task.error?.code ?? 'task_failed', task.error?.message ?? '任务失败');
    if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
    if (task.status === 'create-unknown') {
      throw new TaskLedgerError('create-unknown', '创建请求结果未知；请恢复 provider operation，禁止自动重复提交');
    }
    if (task.status === 'submitting') {
      await this.ledger.markCreateUnknown(this.id);
      throw new TaskLedgerError('create-unknown', '上次创建请求结果未知；请恢复 provider operation，禁止自动重复提交');
    }
  }

  private async start() {
    this.status = 'running';
    this.dispatch('status', this.status);
    let creating = false;
    try {
      const existing = await this.ledger.getTask(this.id).catch(() => undefined);
      const requestKey = sha256Hex(JSON.stringify({ endpoint: this.endpoint, capability: CAPABILITY, scene: this.scene, ...this.request }));
      await this.ledger.createTask({
        id: this.id, capability: CAPABILITY, requestKey,
        provider: { name: 'meshy', model: this.request.aiModel, version: 'openapi-v2' },
        request: { endpoint: this.endpoint, mode: 'preview', ...this.request },
        scene: this.scene,
        inputs: [{ id: 'prompt', role: 'text-prompt', sha256: sha256Hex(this.request.prompt) }],
        expectedArtifacts: [{ id: this.artifactId, kind: 'glb', mediaType: 'model/gltf-binary', required: true }],
      });
      let task = await this.ledger.getTask(this.id);
      this.resolveReady();
      if (['succeeded', 'failed', 'cancelled', 'create-unknown'].includes(task.status)) {
        await this.complete(this.id);
        return;
      }
      if (task.status === 'submitting') {
        if (existing) {
          await this.ledger.markCreateUnknown(this.id);
          throw new TaskLedgerError('create-unknown', '上次创建请求结果未知；请恢复 provider operation，禁止自动重复提交');
        }
        if (task.cancellation.kind !== 'none') throw new TaskLedgerError('cancelled', '任务已取消');
        creating = true;
        const created = await (this.options.transport ?? meshyTransport).create({
          endpoint: this.endpoint, apiKey: this.apiKey, ...this.request,
        });
        task = await this.ledger.getTask(this.id);
        if (task.status === 'cancelled') {
          creating = false;
          if (created.taskId) {
            try {
              await (this.options.transport ?? meshyTransport).cancel({ endpoint: this.endpoint, apiKey: this.apiKey, taskId: created.taskId });
              await this.ledger.acknowledgeCancellation(this.id, this.cancellationRequestId!);
            } catch (error) {
              await this.ledger.requestCancellation(this.id,
                { requestId: this.cancellationRequestId!, reason: '用户取消' },
                async () => { throw error; });
            }
          }
          throw new TaskLedgerError('cancelled', '任务已取消');
        }
        if (!created.taskId) {
          creating = false;
          await this.ledger.markCreateUnknown(this.id);
          throw new TaskLedgerError('create-unknown', 'Meshy 未返回 operation ID；禁止自动重复提交');
        }
        task = await this.ledger.bindOperation(this.id, created.taskId);
        creating = false;
      }
      if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
      if (!task.operationId) throw new Error('持久任务缺少 operation ID');
      await this.poll(task.operationId);
    } catch (error) {
      this.resolveReady();
      if (error instanceof TaskLedgerError && error.code === 'cancelled') {
        this.status = 'cancelled';
        this.dispatch('status', this.status);
      } else if (creating && error instanceof DefinitiveCreateError) {
        await this.fail(aiError('meshy_create_failed', error.message));
      } else if (creating) {
        try { await this.ledger.markCreateUnknown(this.id); } catch { /* terminal state wins */ }
        await this.fail(aiError('create-unknown', 'Meshy 创建请求结果未知；禁止自动重复提交'), false);
      } else {
        await this.fail(transportError(error));
      }
    }
  }

  private async poll(operationId: string) {
    const transport = this.options.transport ?? meshyTransport;
    const startedAt = this.options.now?.() ?? Date.now();
    const timeoutMs = this.options.timeoutMs ?? 600_000;
    const retryLimit = nonNegativeInteger(this.options.pollRetryLimit, DEFAULT_POLL_RETRY_LIMIT);
    const retryBaseMs = nonNegativeInteger(this.options.pollRetryBaseMs, DEFAULT_POLL_RETRY_BASE_MS);
    const retryMaxMs = Math.max(retryBaseMs, nonNegativeInteger(this.options.pollRetryMaxMs, DEFAULT_POLL_RETRY_MAX_MS));
    let retries = 0;
    for (;;) {
      if (this.disposed) return;
      let task = await this.ledger.getTask(this.id);
      if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
      if (task.status === 'succeeded') { await this.complete(this.id); return; }
      if (task.status === 'failed') throw new TaskLedgerError(task.error?.code ?? 'task_failed', task.error?.message ?? '任务失败');
      const elapsed = (this.options.now?.() ?? Date.now()) - startedAt;
      if (elapsed > timeoutMs) throw new TaskLedgerError('meshy_timeout', 'Meshy 生成超时');

      let receipt;
      try {
        receipt = await transport.poll({ endpoint: this.endpoint, apiKey: this.apiKey, taskId: operationId });
      } catch (error) {
        task = await this.ledger.getTask(this.id);
        if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
        if (task.status === 'succeeded') { await this.complete(this.id); return; }
        if (task.status === 'failed') throw new TaskLedgerError(task.error?.code ?? 'task_failed', task.error?.message ?? '任务失败');
        if (!retryablePollError(error) || retries >= retryLimit) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new TaskLedgerError('meshy_poll_failed', `Meshy 轮询失败${retries ? `（已重试 ${retries} 次）` : ''}：${detail}`);
        }
        retries++;
        const delayMs = Math.min(retryMaxMs, retryBaseMs * 2 ** (retries - 1));
        const remainingMs = Math.max(0, timeoutMs - ((this.options.now?.() ?? Date.now()) - startedAt));
        await this.delay(Math.min(delayMs, remainingMs));
        continue;
      }
      retries = 0;

      task = await this.ledger.getTask(this.id);
      if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
      if (task.status === 'succeeded') { await this.complete(this.id); return; }
      if (task.status === 'failed') throw new TaskLedgerError(task.error?.code ?? 'task_failed', task.error?.message ?? '任务失败');

      const progress = Number.isFinite(receipt.progress) ? Math.max(0, Math.min(95, receipt.progress!)) : 0;
      const providerState = receipt.status === 'SUCCEEDED' ? 'succeeded'
        : receipt.status === 'FAILED' || receipt.status === 'EXPIRED' || receipt.status === 'CANCELED' ? 'failed' : 'running';
      const updated = await this.ledger.ingestReceipt(this.id, {
        operationId, state: providerState, observedAt: this.options.now?.(),
        response: { status: receipt.status, progress },
        ...(providerState === 'failed' ? { error: aiError('meshy_task_failed', receipt.errorMessage ?? `Meshy 任务状态: ${receipt.status}`) } : {}),
      });
      if (updated.task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
      if (updated.task.status === 'succeeded') { await this.complete(this.id); return; }
      if (updated.task.status === 'failed') {
        throw new TaskLedgerError(updated.task.error?.code ?? 'meshy_task_failed', updated.task.error?.message ?? 'Meshy 任务失败');
      }
      task = await this.ledger.getTask(this.id);
      if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
      if (task.status === 'succeeded') { await this.complete(this.id); return; }
      if (task.status === 'failed') throw new TaskLedgerError(task.error?.code ?? 'task_failed', task.error?.message ?? '任务失败');
      this.progress = Math.round(updated.task.progress * 100);
      this.dispatch('progress', this.progress);
      if (providerState === 'failed') throw new TaskLedgerError('meshy_task_failed', receipt.errorMessage ?? `Meshy 任务状态: ${receipt.status}`);
      if (providerState === 'succeeded') {
        if (!receipt.modelUrl) throw new TaskLedgerError('meshy_no_model', 'Meshy 任务成功但未返回模型地址');
        this.progress = 97;
        this.dispatch('progress', 97);
        const bytes = await transport.download(receipt.modelUrl);
        task = await this.ledger.getTask(this.id);
        if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
        if (task.status === 'succeeded') { await this.complete(this.id); return; }
        if (task.status === 'failed') throw new TaskLedgerError(task.error?.code ?? 'task_failed', task.error?.message ?? '任务失败');
        let artifact;
        try {
          artifact = await this.ledger.registerArtifact(this.id, {
            id: this.artifactId, kind: 'glb', mediaType: 'model/gltf-binary', bytes,
          });
        } catch (error) {
          task = await this.ledger.getTask(this.id);
          if (task.status === 'cancelled') throw new TaskLedgerError('cancelled', '任务已取消');
          throw error;
        }
        if (artifact.status !== 'verified') throw new TaskLedgerError('artifact_invalid', 'Meshy GLB 产物校验失败');
        await this.complete(this.id);
        return;
      }
      await this.delay(this.options.pollIntervalMs ?? 3000);
    }
  }

  wait(): Promise<TextTo3DResult> {
    if (this.status === 'succeeded') return Promise.resolve(this.result!);
    if (this.status === 'failed') return Promise.reject(this.error);
    if (this.status === 'cancelled') return Promise.reject(aiError('cancelled', '任务已取消'));
    return new Promise((resolve, reject) => {
      this.onComplete(resolve);
      this.onError(reject);
      const check = () => {
        if (this.status === 'cancelled') reject(aiError('cancelled', '任务已取消'));
      };
      this.events.addEventListener('status', check);
    });
  }

  async cancel(): Promise<void> {
    if (['succeeded', 'failed', 'cancelled'].includes(this.status)) return;
    await this.ready;
    const requestId = this.cancellationRequestId ?? `cancel-${sha256Hex(`${this.id}:${this.options.now?.() ?? Date.now()}`)}`.slice(0, 36);
    this.cancellationRequestId = requestId;
    const transport = this.options.transport ?? meshyTransport;
    const current = await this.ledger.getTask(this.id);
    const task = await this.ledger.requestCancellation(this.id, { requestId, reason: '用户取消' },
      current.operationId ? () => transport.cancel({ endpoint: this.endpoint, apiKey: this.apiKey, taskId: current.operationId! }) : undefined);
    this.clearTimer();
    this.status = 'cancelled';
    this.dispatch('status', this.status);
    this.dispatch('cancel', undefined);
    if (task.cancellation.kind === 'failed') this.error = aiError('remote_cancel_failed', task.cancellation.error?.message ?? '远端取消失败');
  }

  onProgress(callback: (progress: number) => void): () => void {
    const handler = (event: Event) => callback((event as CustomEvent).detail);
    this.events.addEventListener('progress', handler);
    if (this.status !== 'pending') setTimeout(() => callback(this.progress), 0);
    return () => this.events.removeEventListener('progress', handler);
  }

  onComplete(callback: (result: TextTo3DResult) => void): () => void {
    const handler = (event: Event) => callback((event as CustomEvent).detail);
    this.events.addEventListener('complete', handler);
    if (this.status === 'succeeded') setTimeout(() => callback(this.result!), 0);
    return () => this.events.removeEventListener('complete', handler);
  }

  onError(callback: (error: AIError) => void): () => void {
    const handler = (event: Event) => callback((event as CustomEvent).detail);
    this.events.addEventListener('error', handler);
    if (this.status === 'failed') setTimeout(() => callback(this.error!), 0);
    return () => this.events.removeEventListener('error', handler);
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.events = new EventTarget();
  }
}

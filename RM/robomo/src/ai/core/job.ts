// ===== AIJob Implementation =====
// 模拟版 AIJob：使用 setTimeout 模拟异步任务和进度

import type { AIJob, JobStatus, AIError } from '../types';

export class AIJobImpl<TOutput> implements AIJob<TOutput> {
  id: string;
  capability: string;
  status: JobStatus = 'pending';
  progress: number = 0;
  result?: TOutput;
  error?: AIError;

  private eventTarget: EventTarget;
  private disposed: boolean = false;
  private progressTimer: number | null = null;

  constructor(
    id: string,
    capability: string,
    private executor: () => Promise<TOutput>,
    private simulateDuration: number = 2000,
  ) {
    this.id = id;
    this.capability = capability;
    this.eventTarget = new EventTarget();
    this.start();
  }

  private async start() {
    this.status = 'running';
    this.dispatchEvent('status', this.status);

    // Simulate progress
    const startTime = Date.now();
    const tick = () => {
      if (this.disposed || this.status !== 'running') return;
      const elapsed = Date.now() - startTime;
      this.progress = Math.min(95, (elapsed / this.simulateDuration) * 95);
      this.dispatchEvent('progress', this.progress);
      this.progressTimer = window.setTimeout(tick, 100) as unknown as number;
    };
    tick();

    try {
      const result = await this.executor();
      if (this.disposed) return;

      this.progress = 100;
      this.status = 'succeeded';
      this.result = result;
      this.dispatchEvent('progress', 100);
      this.dispatchEvent('status', this.status);
      this.dispatchEvent('complete', result);
    } catch (err) {
      if (this.disposed) return;
      this.status = 'failed';
      this.error = err as AIError;
      this.dispatchEvent('status', this.status);
      this.dispatchEvent('error', this.error);
    } finally {
      if (this.progressTimer) {
        clearTimeout(this.progressTimer);
        this.progressTimer = null;
      }
    }
  }

  async wait(): Promise<TOutput> {
    if (this.status === 'succeeded') return this.result!;
    if (this.status === 'failed') throw this.error;

    return new Promise((resolve, reject) => {
      this.onComplete(resolve);
      this.onError(reject);
    });
  }

  async cancel(): Promise<void> {
    this.disposed = true;
    this.status = 'cancelled';
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.dispatchEvent('cancel', undefined);
  }

  onProgress(callback: (progress: number) => void): () => void {
    const handler = (e: Event) => callback((e as CustomEvent).detail);
    this.eventTarget.addEventListener('progress', handler);
    // 如果已经在运行，立即触发当前进度
    if (this.status === 'running') {
      setTimeout(() => callback(this.progress), 0);
    }
    return () => this.eventTarget.removeEventListener('progress', handler);
  }

  onComplete(callback: (result: TOutput) => void): () => void {
    const handler = (e: Event) => callback((e as CustomEvent).detail);
    this.eventTarget.addEventListener('complete', handler);
    if (this.status === 'succeeded' && this.result) {
      setTimeout(() => callback(this.result!), 0);
    }
    return () => this.eventTarget.removeEventListener('complete', handler);
  }

  onError(callback: (error: AIError) => void): () => void {
    const handler = (e: Event) => callback((e as CustomEvent).detail);
    this.eventTarget.addEventListener('error', handler);
    if (this.status === 'failed' && this.error) {
      setTimeout(() => callback(this.error!), 0);
    }
    return () => this.eventTarget.removeEventListener('error', handler);
  }

  dispose(): void {
    this.disposed = true;
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.eventTarget = new EventTarget(); // clear all listeners
  }

  private dispatchEvent(type: string, detail: any) {
    try {
      this.eventTarget.dispatchEvent(new CustomEvent(type, { detail }));
    } catch {}
  }
}

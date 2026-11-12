// ===== History Manager — Undo/Redo =====
// 基于双栈的撤销/重做系统，支持批量操作合并

export interface HistoryEntry<T> {
  state: T;
  label: string;
  timestamp: number;
}

export class HistoryManager<T> {
  private past: HistoryEntry<T>[] = [];
  private future: HistoryEntry<T>[] = [];
  private maxSize: number;
  private batchDepth = 0;
  private batchLabel = '';
  private batchSnapshot: T | null = null;

  constructor(maxSize = 50) {
    this.maxSize = maxSize;
  }

  // ===== Core Operations =====

  push(state: T, label: string): void {
    // If inside a batch, don't push individual entries
    if (this.batchDepth > 0) return;

    this.past.push({
      state: this.clone(state),
      label,
      timestamp: Date.now(),
    });

    // Trim past to maxSize
    if (this.past.length > this.maxSize) {
      this.past.shift();
    }

    // New action clears future
    this.future = [];
  }

  undo(currentState: T): T | null {
    if (this.past.length === 0) return null;

    const entry = this.past.pop()!;
    this.future.push({
      state: this.clone(currentState),
      label: entry.label,
      timestamp: Date.now(),
    });

    return entry.state;
  }

  redo(currentState: T): T | null {
    if (this.future.length === 0) return null;

    const entry = this.future.pop()!;
    this.past.push({
      state: this.clone(currentState),
      label: entry.label,
      timestamp: Date.now(),
    });

    return entry.state;
  }

  // ===== Batch Operations =====

  startBatch(label: string, initialState: T): void {
    if (this.batchDepth === 0) {
      this.batchLabel = label;
      this.batchSnapshot = this.clone(initialState);
    }
    this.batchDepth++;
  }

  endBatch(): void {
    this.batchDepth = Math.max(0, this.batchDepth - 1);
    if (this.batchDepth === 0 && this.batchSnapshot !== null) {
      // Push the snapshot as a single history entry
      this.past.push({
        state: this.batchSnapshot,
        label: this.batchLabel,
        timestamp: Date.now(),
      });

      if (this.past.length > this.maxSize) {
        this.past.shift();
      }

      this.future = [];
      this.batchSnapshot = null;
    }
  }

  // 包装一个函数作为批量操作
  batch<R>(label: string, initialState: T, fn: () => R): R {
    this.startBatch(label, initialState);
    try {
      const result = fn();
      this.endBatch();
      return result;
    } catch (e) {
      // Rollback on error
      this.batchDepth = 0;
      this.batchSnapshot = null;
      throw e;
    }
  }

  // ===== Queries =====

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  getLastLabel(): string | null {
    if (this.past.length === 0) return null;
    return this.past[this.past.length - 1].label;
  }

  getNextLabel(): string | null {
    if (this.future.length === 0) return null;
    return this.future[this.future.length - 1].label;
  }

  // ===== Lifecycle =====

  clear(): void {
    this.past = [];
    this.future = [];
    this.batchDepth = 0;
    this.batchSnapshot = null;
  }

  // ===== Helpers =====

  private clone(state: T): T {
    // Use structuredClone if available, otherwise JSON
    if (typeof structuredClone === 'function') {
      return structuredClone(state);
    }
    return JSON.parse(JSON.stringify(state));
  }
}

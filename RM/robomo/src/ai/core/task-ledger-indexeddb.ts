import {
  cloneArtifact,
  cloneTask,
  validateTaskForStorage,
  validateArtifactForStorage,
  type TaskArtifact,
  type TaskLedgerStore,
  type TaskRecord,
} from './task-ledger';
import {
  cloneQAEvidence,
  validateQAEvidenceForStorage,
  type QAEvidence,
  type QAEvidenceStore,
} from './qa-evidence';

const DB_NAME = 'robomo-model-task-ledger';
const DB_VERSION = 2;
const TASKS = 'tasks';
const ARTIFACTS = 'artifacts';
const EVIDENCE = 'evidence';

let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  let request: IDBOpenDBRequest;
  try {
    request = indexedDB.open(DB_NAME, DB_VERSION);
  } catch (error) {
    return Promise.reject(error);
  }
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      if (databasePromise === pending) databasePromise = null;
      reject(error);
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(TASKS)) db.createObjectStore(TASKS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(ARTIFACTS)) db.createObjectStore(ARTIFACTS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(EVIDENCE)) db.createObjectStore(EVIDENCE, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (databasePromise) databasePromise = null;
      };
      resolve(db);
    };
    request.onerror = () => fail(request.error);
    request.onblocked = () => fail(new Error('任务账本数据库升级被阻塞'));
  });
  databasePromise = pending;
  return pending;
}

async function read<T>(storeName: string, id: string): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(id);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
}

async function readAll<T>(storeName: string): Promise<T[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });
}

async function compareAndSave<T extends { id: string }>(
  storeName: string,
  expectedRevision: number,
  value: T,
): Promise<boolean> {
  const snapshot = structuredClone(value);
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    const store = transaction.objectStore(storeName);
    const current = store.get(snapshot.id);
    let conflict = false;
    current.onsuccess = () => {
      const existing = current.result as { revision?: number } | undefined;
      if ((existing?.revision ?? 0) !== expectedRevision) {
        conflict = true;
        return;
      }
      store.put(snapshot);
    };
    current.onerror = () => reject(current.error);
    transaction.oncomplete = () => resolve(!conflict);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('任务账本写入中止'));
  });
}

async function saveTaskWithArtifact(
  expectedRevision: number,
  task: TaskRecord,
  artifact: TaskArtifact,
): Promise<'saved' | 'task-conflict' | 'artifact-conflict'> {
  const taskSnapshot = cloneTask(task);
  const artifactSnapshot = cloneArtifact(artifact);
  await validateTaskForStorage(taskSnapshot);
  await validateArtifactForStorage(artifactSnapshot);
  if (artifactSnapshot.taskId !== taskSnapshot.id) return 'task-conflict';
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([TASKS, ARTIFACTS], 'readwrite');
    const tasks = transaction.objectStore(TASKS);
    const artifacts = transaction.objectStore(ARTIFACTS);
    const current = tasks.get(taskSnapshot.id);
    const existingArtifact = artifacts.get(artifactSnapshot.id);
    let result: 'saved' | 'task-conflict' | 'artifact-conflict' | null = null;
    let currentDone = false;
    let artifactDone = false;
    const writeIfReady = () => {
      if (!currentDone || !artifactDone || result) return;
      const currentTask = current.result as { revision?: number } | undefined;
      if (existingArtifact.result) {
        result = 'artifact-conflict';
        return;
      }
      if ((currentTask?.revision ?? 0) !== expectedRevision) {
        result = 'task-conflict';
        return;
      }
      tasks.put(taskSnapshot);
      artifacts.add(artifactSnapshot);
      result = 'saved';
    };
    current.onerror = () => reject(current.error);
    existingArtifact.onerror = () => reject(existingArtifact.error);
    current.onsuccess = () => { currentDone = true; writeIfReady(); };
    existingArtifact.onsuccess = () => { artifactDone = true; writeIfReady(); };
    transaction.oncomplete = () => resolve(result ?? 'task-conflict');
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('产物与任务原子写入中止'));
  });
}

async function addArtifact(artifact: TaskArtifact): Promise<boolean> {
  const snapshot = cloneArtifact(artifact);
  await validateArtifactForStorage(snapshot);
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(ARTIFACTS, 'readwrite');
    const request = transaction.objectStore(ARTIFACTS).add(snapshot);
    let added = false;
    request.onsuccess = () => { added = true; };
    request.onerror = () => {
      if (request.error?.name !== 'ConstraintError') reject(request.error);
    };
    transaction.oncomplete = () => resolve(added);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('产物写入中止'));
  });
}

export function createIndexedDBTaskLedgerStore(): TaskLedgerStore {
  return {
    async getTask(id) {
      const task = await read<TaskRecord>(TASKS, id);
      if (!task) return undefined;
      await validateTaskForStorage(task);
      return cloneTask(task);
    },
    async listTasks() {
      const tasks = await readAll<TaskRecord>(TASKS);
      for (const task of tasks) await validateTaskForStorage(task);
      return tasks.map(cloneTask);
    },
    async saveTask(expectedRevision, task) {
      const snapshot = cloneTask(task);
      await validateTaskForStorage(snapshot);
      return compareAndSave(TASKS, expectedRevision, snapshot);
    },
    saveTaskWithArtifact,
    async getArtifact(id) {
      const artifact = await read<TaskArtifact>(ARTIFACTS, id);
      if (!artifact) return undefined;
      await validateArtifactForStorage(artifact);
      return cloneArtifact(artifact);
    },
    saveArtifact: addArtifact,
  };
}

export function createIndexedDBQAEvidenceStore(): QAEvidenceStore {
  return {
    async getEvidence(id) {
      const evidence = await read<QAEvidence>(EVIDENCE, id);
      if (!evidence) return undefined;
      await validateQAEvidenceForStorage(evidence);
      return cloneQAEvidence(evidence);
    },
    async listEvidence() {
      const records = await readAll<QAEvidence>(EVIDENCE);
      for (const evidence of records) await validateQAEvidenceForStorage(evidence);
      return records.map(cloneQAEvidence);
    },
    async saveEvidence(expectedRevision, evidence) {
      const snapshot = cloneQAEvidence(evidence);
      await validateQAEvidenceForStorage(snapshot);
      const stored = snapshot as QAEvidence & { revision?: number };
      stored.revision = expectedRevision + 1;
      return compareAndSave(EVIDENCE, expectedRevision, stored);
    },
  };
}

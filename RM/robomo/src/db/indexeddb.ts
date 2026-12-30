// ===== IndexedDB 本地项目持久化存储 =====
// 完整的项目 CRUD + 缩略图 + 自动保存

import type { RobotConfig, ProjectModelAsset } from '../store';
import type { AgentSceneSpec } from '../robot/agent-scenespec';
import type { PhysicsIR } from '../robot/physics-ir';
import type { URDFRobot } from '../robot/urdf-loader';
import type { SceneObject } from '../scene/scene-manager';
import type { TemplateEffect } from '../robot/promo-templates';
import type { ExportOrientation } from '../robot/video-export';

const DB_NAME = 'robomo-db';
const DB_VERSION = 2; // v2: 更新数据结构
const STORE_NAME = 'projects';
const SETTINGS_STORE = 'settings';
const TEMPLATES_STORE = 'templates';

export interface StoredProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnail?: string; // base64 data URL
  duration: number;
  robotType: string;
  robotName: string;
  // 完整项目数据
  data: {
    projectRevision?: number;
    gltfAsset?: ProjectModelAsset | null;
    robot: RobotConfig;
    agentSceneSpec?: AgentSceneSpec | null;
    urdfRobot?: URDFRobot | null;
    physicsIR?: PhysicsIR;
    jointState: Record<string, number>;
    timeline: {
      id: string;
      duration: number;
      fps: number;
      tracks: any[];
    };
    cameraState: any;
    sceneObjects: SceneObject[];
    environmentPreset: string;
    environmentOverrides?: import('../robot/environment-presets').EnvironmentOverrides;
    effects: TemplateEffect[];
    exportSettings: {
      format: string;
      quality: string;
      fps: number;
      orientation: ExportOrientation;
      watermark: any;
      aiEnhance: boolean;
      aiEnhanceQuality: string;
      aiStyle: string;
      aiInterpolate: boolean;
      aiInterpolateModel: string;
      keyframeFps: number;
    };
    uiMode: 'simple' | 'pro';
    currentTime: number;
  };
}

let dbPromise: Promise<IDBDatabase> | null = null;

function getDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = (event as IDBVersionChangeEvent).oldVersion || 0;

      if (oldVersion < 1) {
        // v1: 基础 projects 表
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
          store.createIndex('name', 'name', { unique: false });
        }
      }

      if (oldVersion < 2) {
        // v2: 添加 settings 和 templates 表
        if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
          db.createObjectStore(SETTINGS_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(TEMPLATES_STORE)) {
          const tplStore = db.createObjectStore(TEMPLATES_STORE, { keyPath: 'id' });
          tplStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// ===== Projects =====

export async function saveProjectToDB(project: StoredProject): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(project);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getProjectFromDB(id: string): Promise<StoredProject | undefined> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listProjectsFromDB(limit = 20): Promise<StoredProject[]> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('updatedAt');
    const req = index.openCursor(null, 'prev');
    const results: StoredProject[] = [];
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor && results.length < limit) {
        results.push(cursor.value);
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteProjectFromDB(id: string): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export function generateProjectId(): string {
  return 'proj_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

/**
 * 从 Canvas 生成项目缩略图
 */
export async function generateThumbnail(
  canvas: HTMLCanvasElement,
  maxWidth = 320,
  quality = 0.7,
): Promise<string> {
  return new Promise((resolve) => {
    const scale = Math.min(1, maxWidth / canvas.width);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = canvas.width * scale;
    thumbCanvas.height = canvas.height * scale;
    const ctx = thumbCanvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    }
    resolve(thumbCanvas.toDataURL('image/jpeg', quality));
  });
}

// ===== Settings =====

export async function saveSetting(key: string, value: any): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite');
    const store = tx.objectStore(SETTINGS_STORE);
    const req = store.put({ key, value, updatedAt: Date.now() });
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getSetting(key: string): Promise<any | undefined> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, 'readonly');
    const store = tx.objectStore(SETTINGS_STORE);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result?.value);
    req.onerror = () => reject(req.error);
  });
}

// ===== Custom Templates =====

export async function saveTemplateToDB(template: any): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, 'readwrite');
    const store = tx.objectStore(TEMPLATES_STORE);
    const req = store.put({ ...template, updatedAt: Date.now() });
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function listTemplatesFromDB(): Promise<any[]> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, 'readonly');
    const store = tx.objectStore(TEMPLATES_STORE);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteTemplateFromDB(id: string): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, 'readwrite');
    const store = tx.objectStore(TEMPLATES_STORE);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

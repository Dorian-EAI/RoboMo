// ===== AI Model 3D Domain — Meshy 文字生成 3D 模型 =====
// 对应 PRD v6.0 适配器能力矩阵：model.generate_text（Beta）
// 真实模式：Meshy OpenAPI v2 text-to-3d（需 API Key）
// 模拟模式：无 Key 时程序化生成机器人 GLB（完整走通 导入→物理补全 流程）

import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { AIJobImpl } from '../core/job';
import type { AIJob, AIError } from '../types';

// ============================================================
// 类型
// ============================================================

export interface TextTo3DOptions {
  prompt: string;
  artStyle?: 'realistic' | 'sculpture';
  negativePrompt?: string;
  aiModel?: string;          // Meshy 模型版本，默认 meshy-4
  apiKey?: string;           // 缺省读取 localStorage robomo_meshy_api_key
  baseUrl?: string;          // 默认 https://api.meshy.ai
  forceMock?: boolean;       // 强制使用模拟生成
}

export interface TextTo3DResult {
  name: string;
  source: 'meshy' | 'mock';
  prompt: string;
  /** 模拟模式 / 已下载的真实模型，二进制 GLB */
  glbBuffer?: ArrayBuffer;
  /** 真实模式的模型下载地址 */
  glbUrl?: string;
  thumbnailUrl?: string;
  polycount?: number;
  /** 是否为模拟结果（提示用户接入 API Key 获得真实生成） */
  isMock: boolean;
  message?: string;
}

export const MESHY_API_KEY_STORAGE = 'robomo_meshy_api_key';

function getApiKey(options?: TextTo3DOptions): string {
  return options?.apiKey
    ?? (typeof localStorage !== 'undefined' ? localStorage.getItem(MESHY_API_KEY_STORAGE) ?? '' : '');
}

function makeError(code: string, message: string, details?: any): AIError {
  return { code, message, details };
}

// ============================================================
// 模拟模式：程序化生成机器人模型 GLB
// ============================================================

function simpleHash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * 根据提示词程序化生成一个小型机器人模型（模拟 Meshy 的生成结果）
 * 关键词可以影响外观：颜色词、类型词（arm/quadruped/rover）
 */
export function buildProceduralRobot(prompt: string): THREE.Group {
  const hash = simpleHash(prompt);
  const lower = prompt.toLowerCase();

  // 颜色关键词
  let hue = (hash % 360) / 360;
  const colorWords: Array<[string, number]> = [
    ['red', 0], ['orange', 0.07], ['yellow', 0.13], ['green', 0.33],
    ['cyan', 0.5], ['blue', 0.61], ['purple', 0.75], ['pink', 0.9],
  ];
  for (const [word, h] of colorWords) {
    if (lower.includes(word)) { hue = h; break; }
  }
  if (lower.includes('silver') || lower.includes('metal')) hue = 0.58;
  const mainColor = new THREE.Color().setHSL(hue, 0.55, 0.5);
  const darkColor = mainColor.clone().multiplyScalar(0.6);
  const accentColor = new THREE.Color().setHSL((hue + 0.5) % 1, 0.6, 0.55);

  const stdMat = (color: THREE.Color, metalness = 0.6, roughness = 0.35) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness });

  const group = new THREE.Group();
  group.name = 'meshy-mock-robot';

  // 底盘 / 底座
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.08, 24), stdMat(darkColor, 0.7, 0.3));
  base.name = 'base';
  base.position.y = 0.04;
  group.add(base);

  const isQuadruped = lower.includes('quadruped') || lower.includes('dog') || lower.includes('四足');

  if (isQuadruped) {
    // 四足机器人：躯干 + 4 条腿
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.2), stdMat(mainColor));
    torso.name = 'trunk';
    torso.position.y = 0.28;
    group.add(torso);

    const legGeo = new THREE.CapsuleGeometry(0.025, 0.18, 4, 8);
    const legMat = stdMat(darkColor);
    const legOffsets: Array<[number, number]> = [[0.13, 0.07], [-0.13, 0.07], [0.13, -0.07], [-0.13, -0.07]];
    legOffsets.forEach(([x, z], i) => {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.name = `leg_${i + 1}`;
      leg.position.set(x, 0.16, z);
      group.add(leg);
    });

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.12), stdMat(accentColor));
    head.name = 'head';
    head.position.set(0.22, 0.3, 0);
    group.add(head);
  } else {
    // 机械臂 / 轮式机器人：躯干 + 头 + 双臂
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.18), stdMat(mainColor));
    torso.name = 'trunk';
    torso.position.y = 0.26;
    group.add(torso);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.14), stdMat(darkColor));
    head.name = 'head';
    head.position.y = 0.5;
    group.add(head);

    // 眼睛（点睛）
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x22d3ee, emissiveIntensity: 0.9 });
    for (const ex of [-0.04, 0.04]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 12), eyeMat);
      eye.name = 'eye';
      eye.position.set(ex, 0.51, 0.075);
      group.add(eye);
    }

    // 双臂
    const armMat = stdMat(darkColor);
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 16), armMat);
      shoulder.name = 'shoulder';
      shoulder.position.set(side * 0.17, 0.38, 0);
      group.add(shoulder);

      const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.2, 4, 8), armMat);
      upperArm.name = 'upper_arm';
      upperArm.position.set(side * 0.17, 0.26, 0);
      group.add(upperArm);

      const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.16, 4, 8), armMat);
      forearm.name = 'forearm';
      forearm.position.set(side * 0.17, 0.08, 0.02);
      forearm.rotation.x = -0.2;
      group.add(forearm);
    }

    // 夹爪
    const gripper = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.06), stdMat(accentColor, 0.4, 0.5));
    gripper.name = 'gripper';
    gripper.position.set(0, 0.02, 0.1);
    group.add(gripper);
  }

  // 统计多边形信息打印到控制台（调试用）
  return group;
}

function exportGLB(group: THREE.Group): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      group,
      (result) => resolve(result as ArrayBuffer),
      (err) => reject(makeError('mock_export_failed', `模拟模型导出失败: ${String(err)}`)),
      { binary: true },
    );
  });
}

// ============================================================
// 真实模式：Meshy OpenAPI v2 text-to-3d 任务轮询
// ============================================================

const MESHY_POLL_INTERVAL = 3000;
const MESHY_POLL_TIMEOUT = 10 * 60 * 1000; // 10 分钟

class MeshyTextTo3DJob implements AIJob<TextTo3DResult> {
  id: string;
  capability = 'model.text_to_3d';
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' = 'pending';
  progress = 0;

  private eventTarget = new EventTarget();
  private disposed = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private cfg: {
      apiKey: string;
      baseUrl: string;
      name: string;
      prompt: string;
      artStyle: 'realistic' | 'sculpture';
      aiModel: string;
      negativePrompt?: string;
    },
  ) {
    this.id = `meshy-pending-${Date.now()}`;
    this.start();
  }

  private dispatch(type: string, detail: any) {
    try {
      this.eventTarget.dispatchEvent(new CustomEvent(type, { detail }));
    } catch { /* ignore */ }
  }

  private fail(error: AIError) {
    if (this.disposed || this.status === 'succeeded') return;
    this.status = 'failed';
    this.clearTimer();
    this.dispatch('status', this.status);
    this.dispatch('error', error);
  }

  private clearTimer() {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async start() {
    this.status = 'running';
    this.dispatch('status', this.status);
    const startedAt = Date.now();

    // 1. 创建任务
    try {
      const res = await fetch(`${this.cfg.baseUrl}/openapi/v2/text-to-3d`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'preview',
          prompt: this.cfg.prompt,
          art_style: this.cfg.artStyle,
          ai_model: this.cfg.aiModel,
          negative_prompt: this.cfg.negativePrompt,
        }),
      });
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errBody = await res.json();
          detail = errBody?.message ?? detail;
        } catch { /* ignore */ }
        this.fail(makeError('meshy_create_failed', `Meshy 任务创建失败：${detail}`));
        return;
      }
      const data = await res.json();
      const taskId = data.result ?? data.id;
      if (!taskId) {
        this.fail(makeError('meshy_create_failed', 'Meshy 未返回任务 ID'));
        return;
      }
      this.id = taskId;
    } catch (err: any) {
      this.fail(makeError('meshy_network_error', err?.message ?? 'Meshy 任务创建请求失败'));
      return;
    }

    // 2. 轮询任务状态
    const poll = async () => {
      if (this.disposed || this.status !== 'running') return;
      if (Date.now() - startedAt > MESHY_POLL_TIMEOUT) {
        this.fail(makeError('meshy_timeout', 'Meshy 生成超时（>10 分钟），请稍后重试'));
        return;
      }

      try {
        const res = await fetch(`${this.cfg.baseUrl}/openapi/v2/text-to-3d/${this.id}`, {
          headers: { Authorization: `Bearer ${this.cfg.apiKey}` },
        });
        if (!res.ok) {
          this.fail(makeError('meshy_api_error', `Meshy API 请求失败（HTTP ${res.status}）`));
          return;
        }
        const data = await res.json();
        this.progress = Math.min(95, Math.max(1, Number(data.progress ?? 0)));
        this.dispatch('progress', this.progress);

        if (data.status === 'SUCCEEDED') {
          const glbUrl: string | undefined = data.model_urls?.glb;
          if (!glbUrl) {
            this.fail(makeError('meshy_no_model', 'Meshy 任务成功但未返回模型地址'));
            return;
          }
          // 下载 GLB，统一以 buffer 交付
          try {
            this.progress = 97;
            this.dispatch('progress', this.progress);
            const glbRes = await fetch(glbUrl);
            if (!glbRes.ok) throw new Error(`GLB 下载失败（HTTP ${glbRes.status}）`);
            const glbBuffer = await glbRes.arrayBuffer();
            this.progress = 100;
            this.status = 'succeeded';
            this.dispatch('progress', 100);
            this.dispatch('status', this.status);
            this.dispatch('complete', {
              name: this.cfg.name,
              source: 'meshy' as const,
              prompt: this.cfg.prompt,
              glbBuffer,
              glbUrl,
              thumbnailUrl: data.thumbnail_url,
              polycount: data.triangulated_mesh_count,
              isMock: false,
            });
          } catch (err: any) {
            this.fail(makeError('meshy_download_failed', err?.message ?? 'GLB 下载失败'));
          }
          return;
        }

        if (data.status === 'FAILED' || data.status === 'EXPIRED' || data.status === 'CANCELED') {
          this.fail(makeError('meshy_task_failed', data.task_error?.message ?? `Meshy 任务状态: ${data.status}`));
          return;
        }

        this.pollTimer = setTimeout(poll, MESHY_POLL_INTERVAL);
      } catch (err: any) {
        this.fail(makeError('meshy_poll_error', err?.message ?? 'Meshy 任务轮询失败'));
      }
    };

    this.pollTimer = setTimeout(poll, MESHY_POLL_INTERVAL);
  }

  wait(): Promise<TextTo3DResult> {
    if (this.status === 'succeeded') return Promise.resolve(this.result!);
    if (this.status === 'failed') return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      this.onComplete(resolve);
      this.onError(reject);
    });
  }

  private result?: TextTo3DResult;
  private error?: AIError;

  async cancel(): Promise<void> {
    this.disposed = true;
    this.clearTimer();
    this.status = 'cancelled';
    this.dispatch('status', this.status);
    // 尽力取消远端任务（pending 状态下无 taskId，忽略失败）
    try {
      await fetch(`${this.cfg.baseUrl}/openapi/v2/text-to-3d/${this.id}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.cfg.apiKey}` },
      });
    } catch { /* 忽略取消失败 */ }
  }

  onProgress(callback: (progress: number) => void): () => void {
    const handler = (e: Event) => callback((e as CustomEvent).detail);
    this.eventTarget.addEventListener('progress', handler);
    if (this.status === 'running') setTimeout(() => callback(this.progress), 0);
    return () => this.eventTarget.removeEventListener('progress', handler);
  }

  onComplete(callback: (result: TextTo3DResult) => void): () => void {
    const handler = (e: Event) => callback((e as CustomEvent).detail);
    this.eventTarget.addEventListener('complete', handler);
    return () => this.eventTarget.removeEventListener('complete', handler);
  }

  onError(callback: (error: AIError) => void): () => void {
    const handler = (e: Event) => callback((e as CustomEvent).detail);
    this.eventTarget.addEventListener('error', handler);
    return () => this.eventTarget.removeEventListener('error', handler);
  }

  dispose() {
    this.disposed = true;
    this.clearTimer();
  }
}

// ============================================================
// Domain 入口
// ============================================================

let jobCounter = 0;

export const modelAI = {
  /**
   * 文字生成 3D 模型（model.generate_text）
   * - 有 API Key：调用 Meshy v2 text-to-3d（preview 模式）
   * - 无 API Key / forceMock：程序化生成机器人 GLB（可继续走物理补全链路）
   */
  textTo3D: (options: TextTo3DOptions): AIJob<TextTo3DResult> => {
    jobCounter++;
    const prompt = options.prompt.trim() || 'small robot';
    const name = `meshy-${Date.now()}-${jobCounter}`;
    const apiKey = getApiKey(options);
    const baseUrl = options.baseUrl ?? 'https://api.meshy.ai';

    // ---- 模拟模式 ----
    if (options.forceMock || !apiKey) {
      const message = !apiKey
        ? '未配置 Meshy API Key，使用内置程序化模拟生成。可在设置中填入 Key 获得真实 AI 生成。'
        : '模拟模式：程序化生成模型。';
      return new AIJobImpl<TextTo3DResult>(
        `${name}-mock`,
        'model.text_to_3d',
        async () => {
          const group = buildProceduralRobot(prompt);
          const glbBuffer = await exportGLB(group);
          return {
            name: `${name}-mock`,
            source: 'mock',
            prompt,
            glbBuffer,
            polycount: 0,
            isMock: true,
            message,
          };
        },
        3500,
      );
    }

    // ---- 真实模式：Job 内部完成创建 + 轮询 + GLB 下载 ----
    return new MeshyTextTo3DJob({
      apiKey,
      baseUrl,
      name,
      prompt,
      artStyle: options.artStyle ?? 'realistic',
      aiModel: options.aiModel ?? 'meshy-4',
      negativePrompt: options.negativePrompt,
    });
  },
};

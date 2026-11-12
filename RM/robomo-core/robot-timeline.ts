// RoboMo 时间线系统 - 从 Poseforge 时间线改造而来
// 核心复用：关键帧增删改查、片段缓存、ffmpeg 拼接
// 扩展：关节轨道 + 相机轨道 + 特效轨道

import type { JointState } from "./joint-engine";

// ============== 类型定义 ==============

/** 相机状态：位置 + 目标点 + 焦距 */
export interface CameraState {
  position: [number, number, number];  // 相机位置
  target: [number, number, number];    // 关注点
  fov?: number;                        // 视场角（度）
}

/** 数据特效状态 */
export interface EffectState {
  trailEnabled?: boolean;       // 轨迹线
  jointLabels?: boolean;        // 关节数据标注
  forceOverlay?: boolean;       // 力矩/力可视化
  comparison?: boolean;         // 对比特效
  gridOverlay?: boolean;        // 网格叠加
}

/** 关键帧 - 同时包含关节、相机、特效状态 */
export interface RobotKeyframe {
  id: string;
  time: number;                 // 时间（秒）
  jointState: JointState;       // 关节状态
  cameraState: CameraState;     // 相机状态
  effectState?: EffectState;    // 特效状态
  stillAssetId?: string;        // 该关键帧的高质量渲染图（AI增强后）
  label?: string;               // 用户标记
}

/** 片段信息 - 两个关键帧之间的 AI 视频生成结果 */
export interface RobotSegmentInfo {
  prompt?: string;              // 视频生成 prompt
  videoAssetId?: string;        // 生成的视频资产 ID
  trimStart?: number;           // 非破坏性修剪入点
  trimEnd?: number;             // 非破坏性修剪出点
  model?: string;               // 使用的模型（Veo/Kling等）
  createdAt?: number;
  status?: "queued" | "generating" | "done" | "failed";
}

/** 时间线文档 - 一个机器人项目一条时间线 */
export interface RobotTimeline {
  id: string;                   // 通常等于 robotId
  robotId: string;
  keyframes: RobotKeyframe[];
  segments: Record<string, RobotSegmentInfo>;  // key = "fromId:toId"
  duration: number;             // 总时长
  fps: number;                  // 帧率
  updatedAt: number;
}

/** 镜头模板类型 */
export type ShotTemplate =
  | "orbit"       // 环绕
  | "push_in"     // 推进
  | "pull_out"    // 拉远
  | "pan_left"    // 左移
  | "pan_right"   // 右移
  | "follow"      // 跟随
  | "fixed";      // 固定

// ============== 片段键名生成 ==============

/**
 * 生成片段键名（fromId:toId）
 * 复用 Poseforge 的 segmentKey 逻辑
 */
export function segmentKey(fromId: string, toId: string): string {
  return `${fromId}:${toId}`;
}

/**
 * 解析片段键名
 */
export function parseSegmentKey(key: string): [string, string] {
  const [from, to] = key.split(":");
  return [from, to];
}

// ============== 时间线操作 ==============

/**
 * 获取时间线（不存在则创建）
 * 复用 Poseforge 的 getTimeline 模式
 */
export function createTimeline(robotId: string): RobotTimeline {
  return {
    id: robotId,
    robotId,
    keyframes: [],
    segments: {},
    duration: 10,
    fps: 30,
    updatedAt: Date.now(),
  };
}

/**
 * 添加关键帧
 * 复用 Poseforge 的 addKeyframe 模式
 */
export function addKeyframe(
  timeline: RobotTimeline,
  time: number,
  state: {
    jointState: JointState;
    cameraState: CameraState;
    effectState?: EffectState;
  },
): RobotKeyframe {
  const kf: RobotKeyframe = {
    id: crypto.randomUUID(),
    time: Math.max(0, time),
    jointState: state.jointState,
    cameraState: state.cameraState,
    effectState: state.effectState,
  };
  timeline.keyframes.push(kf);
  timeline.keyframes.sort((a, b) => a.time - b.time);
  timeline.updatedAt = Date.now();
  return kf;
}

/**
 * 更新关键帧
 */
export function updateKeyframe(
  timeline: RobotTimeline,
  keyframeId: string,
  patch: Partial<RobotKeyframe>,
): boolean {
  const kf = timeline.keyframes.find((k) => k.id === keyframeId);
  if (!kf) return false;
  Object.assign(kf, patch, { id: kf.id });
  // 如果时间变了，重新排序
  if (patch.time !== undefined) {
    timeline.keyframes.sort((a, b) => a.time - b.time);
  }
  // 清除受影响的片段缓存
  if (patch.jointState || patch.cameraState) {
    invalidateSegmentsFor(timeline, keyframeId);
  }
  timeline.updatedAt = Date.now();
  return true;
}

/**
 * 删除关键帧
 * 同时清理相关的片段缓存
 */
export function deleteKeyframe(timeline: RobotTimeline, keyframeId: string): boolean {
  const before = timeline.keyframes.length;
  timeline.keyframes = timeline.keyframes.filter((k) => k.id !== keyframeId);
  if (timeline.keyframes.length === before) return false;

  // 删除包含该关键帧的片段
  for (const key of Object.keys(timeline.segments)) {
    if (key.includes(keyframeId)) {
      delete timeline.segments[key];
    }
  }
  timeline.updatedAt = Date.now();
  return true;
}

/**
 * 设置片段信息
 */
export function setSegment(
  timeline: RobotTimeline,
  key: string,
  patch: Partial<RobotSegmentInfo>,
): void {
  timeline.segments[key] = {
    ...timeline.segments[key],
    ...patch,
    createdAt: Date.now(),
  };
  timeline.updatedAt = Date.now();
}

/**
 * 使某关键帧相关的片段失效
 */
function invalidateSegmentsFor(timeline: RobotTimeline, keyframeId: string): void {
  for (const key of Object.keys(timeline.segments)) {
    if (key.includes(keyframeId)) {
      delete timeline.segments[key];
    }
  }
}

// ============== 插值预览 ==============

/**
 * 在指定时间点获取插值后的状态
 * 用于实时预览播放
 * 类似 Poseforge 的时间线 scrubbing
 */
export function getStateAtTime(
  timeline: RobotTimeline,
  time: number,
): { jointState: JointState; cameraState: CameraState; effectState?: EffectState } {
  const kfs = timeline.keyframes;

  if (kfs.length === 0) {
    return {
      jointState: {},
      cameraState: { position: [0, 1, 3], target: [0, 0.5, 0] },
    };
  }

  if (time <= kfs[0].time) {
    return {
      jointState: kfs[0].jointState,
      cameraState: kfs[0].cameraState,
      effectState: kfs[0].effectState,
    };
  }

  if (time >= kfs[kfs.length - 1].time) {
    const last = kfs[kfs.length - 1];
    return {
      jointState: last.jointState,
      cameraState: last.cameraState,
      effectState: last.effectState,
    };
  }

  // 找到前后两个关键帧
  for (let i = 0; i < kfs.length - 1; i++) {
    if (time >= kfs[i].time && time <= kfs[i + 1].time) {
      const a = kfs[i];
      const b = kfs[i + 1];
      const alpha = (time - a.time) / (b.time - a.time);
      const eased = easeInOutCubic(alpha);

      return {
        jointState: interpolateJointState(a.jointState, b.jointState, eased),
        cameraState: interpolateCamera(a.cameraState, b.cameraState, eased),
        effectState: interpolateEffects(a.effectState, b.effectState, eased),
      };
    }
  }

  // fallback
  return {
    jointState: kfs[0].jointState,
    cameraState: kfs[0].cameraState,
    effectState: kfs[0].effectState,
  };
}

/** 关节状态插值 */
function interpolateJointState(a: JointState, b: JointState, alpha: number): JointState {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out: JointState = {};
  for (const key of keys) {
    const va = a[key as keyof JointState] ?? 0;
    const vb = b[key as keyof JointState] ?? 0;
    out[key as keyof JointState] = va + (vb - va) * alpha;
  }
  return out;
}

/** 相机状态插值（位置 + 目标点线性插值） */
function interpolateCamera(a: CameraState, b: CameraState, alpha: number): CameraState {
  return {
    position: [
      a.position[0] + (b.position[0] - a.position[0]) * alpha,
      a.position[1] + (b.position[1] - a.position[1]) * alpha,
      a.position[2] + (b.position[2] - a.position[2]) * alpha,
    ],
    target: [
      a.target[0] + (b.target[0] - a.target[0]) * alpha,
      a.target[1] + (b.target[1] - a.target[1]) * alpha,
      a.target[2] + (b.target[2] - a.target[2]) * alpha,
    ],
    fov: a.fov !== undefined && b.fov !== undefined
      ? a.fov + (b.fov - a.fov) * alpha
      : a.fov ?? b.fov,
  };
}

/** 特效状态插值（简单的布尔值切换） */
function interpolateEffects(
  a?: EffectState,
  b?: EffectState,
  _alpha?: number,
): EffectState | undefined {
  // 特效是离散状态，取后一个关键帧的
  return b ?? a;
}

/** 缓动函数 */
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// ============== 镜头模板 ==============

/**
 * 根据镜头模板生成相机关键帧
 * 对应 PRD FR-04：相机轨迹可视化
 */
export function generateCameraShot(
  template: ShotTemplate,
  duration: number,
  robotCenter: [number, number, number] = [0, 0.5, 0],
  distance: number = 3,
  height: number = 1,
): { time: number; state: CameraState }[] {
  const frames: { time: number; state: CameraState }[] = [];
  const steps = Math.max(2, Math.floor(duration * 2)); // 每秒 2 个关键帧

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const time = t * duration;
    let state: CameraState;

    switch (template) {
      case "orbit": {
        // 环绕机器人
        const angle = t * Math.PI * 2;
        state = {
          position: [
            robotCenter[0] + Math.sin(angle) * distance,
            robotCenter[1] + height * 0.5,
            robotCenter[2] + Math.cos(angle) * distance,
          ],
          target: [...robotCenter] as [number, number, number],
        };
        break;
      }
      case "push_in": {
        // 推进镜头
        const d = distance * (1 - t * 0.6);
        state = {
          position: [robotCenter[0], robotCenter[1] + height * 0.3, robotCenter[2] + d],
          target: [...robotCenter] as [number, number, number],
        };
        break;
      }
      case "pull_out": {
        // 拉远镜头
        const d = distance * 0.5 + distance * 0.5 * t;
        state = {
          position: [robotCenter[0], robotCenter[1] + height * 0.3, robotCenter[2] + d],
          target: [...robotCenter] as [number, number, number],
        };
        break;
      }
      case "pan_left": {
        // 左移
        const offset = distance * 0.5 * (1 - t * 2);
        state = {
          position: [robotCenter[0] + offset, robotCenter[1] + height * 0.3, robotCenter[2] + distance],
          target: [...robotCenter] as [number, number, number],
        };
        break;
      }
      case "pan_right": {
        // 右移
        const offset = -distance * 0.5 * (1 - t * 2);
        state = {
          position: [robotCenter[0] + offset, robotCenter[1] + height * 0.3, robotCenter[2] + distance],
          target: [...robotCenter] as [number, number, number],
        };
        break;
      }
      case "follow": {
        // 跟随（稍微有点动态）
        state = {
          position: [
            robotCenter[0] + Math.sin(t * Math.PI) * 0.3,
            robotCenter[1] + height * 0.4,
            robotCenter[2] + distance * 0.8,
          ],
          target: [
            robotCenter[0] + Math.sin(t * Math.PI * 0.5) * 0.2,
            robotCenter[1],
            robotCenter[2],
          ],
        };
        break;
      }
      case "fixed":
      default: {
        // 固定视角
        state = {
          position: [robotCenter[0], robotCenter[1] + height * 0.3, robotCenter[2] + distance],
          target: [...robotCenter] as [number, number, number],
        };
        break;
      }
    }

    frames.push({ time, state });
  }

  return frames;
}

// ============== 动作片段插入 ==============

/**
 * 插入动作片段到时间线
 * 类似 Poseforge 的 insertClip
 * 插入点之后的关键帧自动后移
 */
export function insertMotionClip(
  timeline: RobotTimeline,
  startTime: number,
  clip: { time: number; jointState: JointState; cameraState: CameraState }[],
  gap: number = 0.5,
): RobotKeyframe[] {
  if (clip.length === 0) return [];

  const t0 = Math.max(0, Math.round(startTime * 10) / 10);
  const duration = clip[clip.length - 1].time;

  const added: RobotKeyframe[] = clip.map((f) => ({
    id: crypto.randomUUID(),
    time: Math.round((t0 + f.time) * 10) / 10,
    jointState: f.jointState,
    cameraState: f.cameraState,
  }));

  // 已有关键帧后移
  for (const kf of timeline.keyframes) {
    if (kf.time >= t0) {
      kf.time = Math.round((kf.time + duration + gap) * 10) / 10;
    }
  }

  timeline.keyframes.push(...added);
  timeline.keyframes.sort((a, b) => a.time - b.time);
  timeline.duration = Math.max(timeline.duration, t0 + duration);
  timeline.updatedAt = Date.now();

  return added;
}

// ============== 导出辅助 ==============

/**
 * 获取可导出的片段列表（有关键帧渲染图的片段）
 * 复用 Poseforge 的 exportableSegments 逻辑
 */
export function getExportableSegments(timeline: RobotTimeline): Array<{
  key: string;
  info: RobotSegmentInfo;
}> {
  const out: Array<{ key: string; info: RobotSegmentInfo }> = [];
  for (let i = 0; i < timeline.keyframes.length - 1; i++) {
    const key = segmentKey(timeline.keyframes[i].id, timeline.keyframes[i + 1].id);
    const info = timeline.segments[key];
    if (info?.videoAssetId) out.push({ key, info });
  }
  return out;
}

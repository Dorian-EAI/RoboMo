// ===== RoboMo Timeline Engine — Track-based Architecture =====
// 多轨道时间线系统：关节轨道 / 相机轨道 / 效果轨道
// 支持：关键帧管理、贝塞尔插值、二分查找、序列化

import type { JointState } from './joint-engine';

// ===== Types =====

export type TrackType = 'joint' | 'camera' | 'effect' | 'object';

export type EasingType = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'bezier';

export interface Keyframe<T = any> {
  id: string;
  time: number;
  value: T;
  easing: EasingType;
  bezierHandle?: [number, number, number, number]; // [x1, y1, x2, y2]
}

export interface Track<T = any> {
  id: string;
  type: TrackType;
  name: string;
  targetId: string;
  keyframes: Keyframe<T>[];
  enabled: boolean;
  locked: boolean;
  color?: string;
}

export interface TimelineData {
  id: string;
  duration: number;
  fps: number;
  tracks: Track[];
  updatedAt: number;
}

export interface CameraState {
  position: [number, number, number];
  target: [number, number, number];
  up?: [number, number, number];
  fov: number;
}

/** 整机根运动（object 轨道，targetId = __root__）：让机器人在不弯曲腿部的情况下整体升降/平移/转身 */
interface RootMotion { x: number; y: number; z: number; yaw: number }

export function sampleRootMotion(timeline: Pick<RobotTimeline, 'tracks'>, time: number): RootMotion | null {
  const track = timeline.tracks.find(t => t.type === 'object' && t.targetId === '__root__');
  if (!track || !track.enabled || !track.keyframes?.length) return null;
  const kfs = track.keyframes as Array<{ time: number; value: Partial<RootMotion> }>;
  const at = (k: { value: Partial<RootMotion> }): RootMotion => ({
    x: k.value.x ?? 0, y: k.value.y ?? 0, z: k.value.z ?? 0, yaw: k.value.yaw ?? 0,
  });
  if (time <= kfs[0].time) return at(kfs[0]);
  if (time >= kfs[kfs.length - 1].time) return at(kfs[kfs.length - 1]);
  let i = 0;
  while (i < kfs.length - 1 && kfs[i + 1].time <= time) i++;
  const a = kfs[i];
  const b = kfs[i + 1];
  const span = b.time - a.time || 1;
  let t = (time - a.time) / span;
  t = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const va = at(a);
  const vb = at(b);
  return {
    x: va.x + (vb.x - va.x) * t,
    y: va.y + (vb.y - va.y) * t,
    z: va.z + (vb.z - va.z) * t,
    yaw: va.yaw + (vb.yaw - va.yaw) * t,
  };
}

export type ShotTemplate = 'orbit' | 'push_in' | 'pull_out' | 'pan_left' | 'pan_right' | 'follow' | 'fixed';

// ===== Easing Functions =====

function easeIn(t: number): number {
  return t * t * t;
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * CSS 风格 cubic-bezier(x1, y1, x2, y2)：x 为时间进度，返回缓动后的进度。
 * 控制点 P0=(0,0)、P3=(1,1)；x1/x2 会被夹到 [0,1]，y 允许超出以支持回弹。
 * 无有效手柄时由调用方回退到 easeInOut。
 */
export function cubicBezierEasing(x: number, handle: [number, number, number, number]): number {
  const [x1, y1, x2, y2] = handle;
  if (![x1, y1, x2, y2].every(Number.isFinite)) return easeInOut(clamp01(x));
  const cx1 = clamp01(x1);
  const cx2 = clamp01(x2);

  const sampleX = (u: number) => {
    const v = 1 - u;
    return 3 * v * v * u * cx1 + 3 * v * u * u * cx2 + u * u * u;
  };
  const sampleY = (u: number) => {
    const v = 1 - u;
    return 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u;
  };
  const sampleDX = (u: number) => {
    const v = 1 - u;
    return 3 * v * v * cx1 + 6 * v * u * (cx2 - cx1) + 3 * u * u * (1 - cx2);
  };

  const target = clamp01(x);
  if (target === 0) return 0;
  if (target === 1) return 1;

  // Newton-Raphson 先收敛；导数过小时退回二分
  let u = target;
  for (let i = 0; i < 8; i++) {
    const dx = sampleX(u) - target;
    if (Math.abs(dx) < 1e-7) return sampleY(u);
    const derivative = sampleDX(u);
    if (Math.abs(derivative) < 1e-7) break;
    const next = u - dx / derivative;
    if (next < 0 || next > 1) break;
    u = next;
  }

  let lo = 0;
  let hi = 1;
  u = target;
  for (let i = 0; i < 30; i++) {
    const value = sampleX(u);
    if (Math.abs(value - target) < 1e-7) break;
    if (value < target) lo = u;
    else hi = u;
    u = (lo + hi) / 2;
  }
  return sampleY(u);
}

function applyEasing(t: number, easing: EasingType, handle?: [number, number, number, number]): number {
  const clamped = clamp01(t);
  switch (easing) {
    case 'linear': return clamped;
    case 'easeIn': return easeIn(clamped);
    case 'easeOut': return easeOut(clamped);
    case 'easeInOut': return easeInOut(clamped);
    case 'bezier':
      return handle ? cubicBezierEasing(clamped, handle) : easeInOut(clamped);
    default: return easeInOut(clamped);
  }
}

// ===== Track Interpolators =====

// Bug#10 修复：joint 轨道的关键帧 value 是 number（每关节一条轨道，见
// createDefaultTimeline / applyMotionTemplate），原实现把它当 JointState 对象
// 传给 interpolateJointState，跨关键帧插值返回 {} → getJointStateAtTime 采样
// 得 NaN，播放/导出全线受损（首帧因 prev.id===next.id 走原值分支而未暴露）。
// 改为按 number 做 easing lerp。
function interpolateJointTrack(a: Keyframe<number>, b: Keyframe<number>, t: number): number {
  const alpha = applyEasing(t, b.easing, b.bezierHandle);
  return a.value + (b.value - a.value) * alpha;
}

function interpolateCameraTrack(a: Keyframe<CameraState>, b: Keyframe<CameraState>, t: number): CameraState {
  const alpha = applyEasing(t, b.easing, b.bezierHandle);
  return {
    position: [
      a.value.position[0] + (b.value.position[0] - a.value.position[0]) * alpha,
      a.value.position[1] + (b.value.position[1] - a.value.position[1]) * alpha,
      a.value.position[2] + (b.value.position[2] - a.value.position[2]) * alpha,
    ] as [number, number, number],
    target: [
      a.value.target[0] + (b.value.target[0] - a.value.target[0]) * alpha,
      a.value.target[1] + (b.value.target[1] - a.value.target[1]) * alpha,
      a.value.target[2] + (b.value.target[2] - a.value.target[2]) * alpha,
    ] as [number, number, number],
    up: a.value.up && b.value.up ? [
      a.value.up[0] + (b.value.up[0] - a.value.up[0]) * alpha,
      a.value.up[1] + (b.value.up[1] - a.value.up[1]) * alpha,
      a.value.up[2] + (b.value.up[2] - a.value.up[2]) * alpha,
    ] : a.value.up ?? b.value.up,
    fov: a.value.fov + (b.value.fov - a.value.fov) * alpha,
  };
}

// ===== Binary Search for Keyframe Pair =====

function findKeyframePair<T>(keyframes: Keyframe<T>[], time: number): [Keyframe<T> | null, Keyframe<T> | null] {
  if (keyframes.length === 0) return [null, null];
  if (time <= keyframes[0].time) return [keyframes[0], keyframes[0]];
  if (time >= keyframes[keyframes.length - 1].time) return [keyframes[keyframes.length - 1], keyframes[keyframes.length - 1]];

  let lo = 0, hi = keyframes.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (keyframes[mid].time <= time) lo = mid;
    else hi = mid;
  }
  return [keyframes[lo], keyframes[hi]];
}

// ===== Timeline Class =====

export class RobotTimeline {
  id: string;
  duration: number;
  fps: number;
  tracks: Track[];
  updatedAt: number;

  constructor(id: string = 'default') {
    this.id = id;
    this.duration = 10;
    this.fps = 30;
    this.tracks = [];
    this.updatedAt = Date.now();
  }

  // ===== Track Management =====

  addTrack(track: Omit<Track, 'keyframes' | 'enabled' | 'locked'> & Partial<Track>): Track {
    const newTrack: Track = {
      keyframes: [],
      enabled: true,
      locked: false,
      ...track,
    };
    this.tracks.push(newTrack);
    this.updatedAt = Date.now();
    return newTrack;
  }

  removeTrack(trackId: string): boolean {
    const before = this.tracks.length;
    this.tracks = this.tracks.filter(t => t.id !== trackId);
    this.updatedAt = Date.now();
    return this.tracks.length !== before;
  }

  getTrack<T = any>(trackId: string): Track<T> | undefined {
    return this.tracks.find(t => t.id === trackId) as Track<T> | undefined;
  }

  getTracksByType(type: TrackType): Track[] {
    return this.tracks.filter(t => t.type === type);
  }

  // ===== Keyframe Management =====

  addKeyframe<T>(trackId: string, time: number, value: T, easing: EasingType = 'easeInOut'): Keyframe<T> | null {
    const track = this.getTrack<T>(trackId);
    if (!track || track.locked) return null;

    const kf: Keyframe<T> = {
      id: crypto.randomUUID(),
      time: Math.max(0, Math.min(this.duration, time)),
      value,
      easing,
    };

    track.keyframes.push(kf);
    track.keyframes.sort((a, b) => a.time - b.time);
    this.updatedAt = Date.now();
    return kf;
  }

  deleteKeyframe(trackId: string, keyframeId: string): boolean {
    const track = this.getTrack(trackId);
    if (!track || track.locked) return false;
    const before = track.keyframes.length;
    track.keyframes = track.keyframes.filter(k => k.id !== keyframeId);
    this.updatedAt = Date.now();
    return track.keyframes.length !== before;
  }

  moveKeyframe(trackId: string, keyframeId: string, newTime: number): boolean {
    const track = this.getTrack(trackId);
    if (!track || track.locked) return false;
    const kf = track.keyframes.find(k => k.id === keyframeId);
    if (!kf) return false;
    kf.time = Math.max(0, Math.min(this.duration, newTime));
    track.keyframes.sort((a, b) => a.time - b.time);
    this.updatedAt = Date.now();
    return true;
  }

  setKeyframeEasing(trackId: string, keyframeId: string, easing: EasingType): boolean {
    const track = this.getTrack(trackId);
    if (!track) return false;
    const kf = track.keyframes.find(k => k.id === keyframeId);
    if (!kf) return false;
    kf.easing = easing;
    this.updatedAt = Date.now();
    return true;
  }

  /** 设置/清除贝塞尔手柄；x1/x2 夹到 [0,1]，y 允许超出。 */
  setKeyframeBezierHandle(
    trackId: string,
    keyframeId: string,
    handle?: [number, number, number, number],
  ): boolean {
    const track = this.getTrack(trackId);
    if (!track || track.locked) return false;
    const kf = track.keyframes.find(k => k.id === keyframeId);
    if (!kf) return false;
    if (handle === undefined) {
      delete kf.bezierHandle;
      this.updatedAt = Date.now();
      return true;
    }
    if (handle.length !== 4 || !handle.every(Number.isFinite)) return false;
    const [x1, y1, x2, y2] = handle;
    kf.bezierHandle = [clamp01(x1), y1, clamp01(x2), y2];
    this.updatedAt = Date.now();
    return true;
  }

  setKeyframeValue<T>(trackId: string, keyframeId: string, value: T): boolean {
    const track = this.getTrack<T>(trackId);
    if (!track || track.locked || typeof value !== 'number' || !Number.isFinite(value)) return false;
    const kf = track.keyframes.find(k => k.id === keyframeId);
    if (!kf) return false;
    kf.value = value;
    this.updatedAt = Date.now();
    return true;
  }

  // ===== Value Retrieval =====

  getValueAtTime<T>(trackId: string, time: number): T | null {
    const track = this.getTrack<T>(trackId);
    if (!track || !track.enabled || track.keyframes.length === 0) return null;

    const [prev, next] = findKeyframePair<T>(track.keyframes, time);
    if (!prev || !next) return null;

    if (prev.id === next.id) return prev.value;

    const span = next.time - prev.time;
    if (span === 0) return prev.value;

    const t = (time - prev.time) / span;

    if (track.type === 'joint') {
      return interpolateJointTrack(prev as any, next as any, t) as unknown as T;
    }
    if (track.type === 'camera') {
      return interpolateCameraTrack(prev as any, next as any, t) as unknown as T;
    }

    // Generic lerp for numeric / simple values
    const alpha = applyEasing(t, next.easing, next.bezierHandle);
    if (typeof prev.value === 'number' && typeof next.value === 'number') {
      return (prev.value + (next.value - prev.value) * alpha) as unknown as T;
    }
    return next.value;
  }

  getJointStateAtTime(time: number): JointState {
    const jointTracks = this.getTracksByType('joint');
    const result: Record<string, number> = {};
    for (const track of jointTracks) {
      const val = this.getValueAtTime<number>(track.id, time);
      if (val !== null) {
        result[track.targetId] = val;
      }
    }
    return result as JointState;
  }

  getCameraStateAtTime(time: number): CameraState | null {
    const camTracks = this.getTracksByType('camera');
    if (camTracks.length === 0) return null;
    return this.getValueAtTime<CameraState>(camTracks[0].id, time);
  }

  // ===== Serialization =====

  toJSON(): TimelineData {
    return {
      id: this.id,
      duration: this.duration,
      fps: this.fps,
      tracks: JSON.parse(JSON.stringify(this.tracks)),
      updatedAt: this.updatedAt,
    };
  }

  static fromJSON(data: TimelineData): RobotTimeline {
    const tl = new RobotTimeline(data.id);
    tl.duration = data.duration;
    tl.fps = data.fps;
    tl.tracks = JSON.parse(JSON.stringify(data.tracks));
    tl.updatedAt = data.updatedAt;
    return tl;
  }

  // ===== Clone (for history) =====

  clone(): RobotTimeline {
    return RobotTimeline.fromJSON(this.toJSON());
  }
}

// ===== Factory: Default Timeline with Joint Tracks =====

export function createDefaultTimeline(jointNames: string[], robotId: string = 'robot-1'): RobotTimeline {
  const tl = new RobotTimeline(`${robotId}-timeline`);

  // Create one track per joint
  jointNames.forEach((name, i) => {
    const hue = (i / jointNames.length) * 200 + 180; // cyan to violet
    tl.addTrack({
      id: `track-joint-${name}`,
      type: 'joint',
      name: name,
      targetId: name,
      color: `hsl(${hue}, 80%, 60%)`,
    });
  });

  // Camera track
  tl.addTrack({
    id: 'track-camera-main',
    type: 'camera',
    name: 'Main Camera',
    targetId: 'camera-main',
    color: '#8b5cf6',
  });

  return tl;
}

// ===== Camera Shot Templates =====

export function generateCameraShot(
  template: ShotTemplate,
  duration: number,
  center: [number, number, number] = [0, 0.3, 0],
  dist = 1.8,
  h = 0.6,
): Keyframe<CameraState>[] {
  const keyframes: Keyframe<CameraState>[] = [];
  const steps = Math.max(4, Math.floor(duration * 2));

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const time = t * duration;
    let state: CameraState;

    switch (template) {
      case 'orbit': {
        const a = t * Math.PI * 2;
        state = {
          position: [
            center[0] + Math.sin(a) * dist,
            center[1] + h * 0.5,
            center[2] + Math.cos(a) * dist,
          ],
          target: [...center] as [number, number, number],
          fov: 45,
        };
        break;
      }
      case 'push_in': {
        const d = dist * (1 - t * 0.6);
        state = {
          position: [center[0], center[1] + h * 0.3, center[2] + d],
          target: [...center] as [number, number, number],
          fov: 45 + t * 5,
        };
        break;
      }
      case 'pull_out': {
        const d = dist * 0.5 + dist * 0.5 * t;
        state = {
          position: [center[0], center[1] + h * 0.3, center[2] + d],
          target: [...center] as [number, number, number],
          fov: 50 - t * 5,
        };
        break;
      }
      case 'pan_left': {
        const o = dist * 0.5 * (1 - t * 2);
        state = {
          position: [center[0] + o, center[1] + h * 0.3, center[2] + dist],
          target: [...center] as [number, number, number],
          fov: 45,
        };
        break;
      }
      case 'pan_right': {
        const o = -dist * 0.5 * (1 - t * 2);
        state = {
          position: [center[0] + o, center[1] + h * 0.3, center[2] + dist],
          target: [...center] as [number, number, number],
          fov: 45,
        };
        break;
      }
      case 'follow':
        state = {
          position: [
            center[0] + Math.sin(t * Math.PI) * 0.3,
            center[1] + h * 0.4,
            center[2] + dist * 0.8,
          ],
          target: [
            center[0] + Math.sin(t * Math.PI * 0.5) * 0.2,
            center[1],
            center[2],
          ],
          fov: 45,
        };
        break;
      default:
        state = {
          position: [center[0], center[1] + h * 0.3, center[2] + dist],
          target: [...center] as [number, number, number],
          fov: 45,
        };
    }

    keyframes.push({
      id: `cam-kf-${i}`,
      time,
      value: state,
      easing: 'easeInOut',
    });
  }

  return keyframes;
}

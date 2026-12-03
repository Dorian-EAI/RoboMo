/**
 * remote-ops.ts — 远程接入层骨架（演进方向第 5 条）
 *
 * 接口分层策略：有 API 走 API（ROS 优先），次选脚本/MCP，最后才 GUI。
 * 本模块定义 RoboMo 可被外部驱动（MCP server / rosbridge / 脚本）的
 * 最小命令集，以及对 { robot, timeline, jointState } 快照的纯函数执行器。
 * MCP 与 rosbridge 两个传输层共用同一套命令语义。
 */
import type { RobotConfig } from '../store';
import { RobotTimeline, cubicBezierEasing, type EasingType } from './robot-timeline';

export interface RemoteSnapshot {
  robot: RobotConfig;
  timeline: RobotTimeline;
  jointState: Record<string, number>;
}

export type RemoteCommand =
  | { op: 'get_state' }
  | { op: 'set_joint'; joint: string; value: number; time?: number }
  | { op: 'add_keyframe'; joint: string; time: number; value?: number; easing?: EasingType }
  | { op: 'delete_keyframe'; joint: string; time: number }
  | { op: 'set_duration'; duration: number }
  | { op: 'clear_track'; joint: string }
  | { op: 'sample'; time: number }
  | { op: 'check_limits' };

export interface RemoteResult {
  ok: boolean;
  message: string;
  /** 命令产出（get_state/sample/check_limits 等） */
  result?: unknown;
  /** 变更后的新快照（仅变更类命令；timeline 为 clone，调用方自行回写） */
  snapshot?: RemoteSnapshot;
}

function findJoint(snap: RemoteSnapshot, joint: string) {
  return snap.robot.joints.find(j => j.key === joint || j.name === joint);
}

function jointTrack(tl: RobotTimeline, joint: string) {
  return tl.getTracksByType('joint').find(t => t.targetId === joint);
}

/** 单关节采样：与 robot-timeline 的 easing（cubic 族）同源 */
export function sampleJointAt(tl: RobotTimeline, joint: string, time: number): number | null {
  const track = jointTrack(tl, joint);
  if (!track || track.keyframes.length === 0) return null;
  const kfs = track.keyframes;
  if (time <= kfs[0].time) return kfs[0].value as number;
  if (time >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].value as number;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i], b = kfs[i + 1];
    if (time >= a.time && time <= b.time) {
      const t = b.time > a.time ? (time - a.time) / (b.time - a.time) : 0;
      const ease = b.easing ?? 'easeInOut';
      let alpha: number;
      if (ease === 'linear') alpha = t;
      else if (ease === 'easeIn') alpha = t * t * t;
      else if (ease === 'easeOut') alpha = 1 - Math.pow(1 - t, 3);
      else if (ease === 'bezier' && b.bezierHandle) alpha = cubicBezierEasing(t, b.bezierHandle);
      else alpha = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      return (a.value as number) + ((b.value as number) - (a.value as number)) * alpha;
    }
  }
  return null;
}

/**
 * 执行远程命令。纯函数：不修改传入 snapshot，变更类命令返回 clone 后的新快照。
 * 快照安全：调用方（store / MCP server）拿 snapshot 回写。
 */
export function applyRemoteCommand(cmd: RemoteCommand, snap: RemoteSnapshot): RemoteResult {
  switch (cmd.op) {
    case 'get_state': {
      const joints: Record<string, number> = {};
      for (const j of snap.robot.joints) {
        joints[j.key] = sampleJointAt(snap.timeline, j.key, 0) ?? snap.jointState[j.key] ?? 0;
      }
      return {
        ok: true,
        message: `状态已获取（${snap.robot.joints.length} 关节，时长 ${snap.timeline.duration}s）`,
        result: {
          robot: snap.robot.name,
          duration: snap.timeline.duration,
          fps: snap.timeline.fps,
          joints,
          keyframeCounts: Object.fromEntries(
            snap.timeline.getTracksByType('joint').map(t => [t.targetId, t.keyframes.length]),
          ),
        },
      };
    }
    case 'set_joint': {
      const j = findJoint(snap, cmd.joint);
      if (!j) return { ok: false, message: `关节不存在：${cmd.joint}` };
      const clamped = Math.max(j.lower, Math.min(j.upper, cmd.value));
      const timeline = snap.timeline.clone();
      const next: RemoteSnapshot = { ...snap, timeline, jointState: { ...snap.jointState, [j.key]: clamped } };
      // set_joint 语义：在指定时刻以关键帧形式固化（保持数据模型单一）
      const track = jointTrack(timeline, j.key);
      if (track) {
        const t = cmd.time ?? timeline.duration;
        // 同刻幂等：替换 ±0.05s 内已有关键帧（与 store.addKeyframeAtCurrent 一致）
        const existing = track.keyframes.find(k => Math.abs(k.time - t) < 0.05);
        if (existing) timeline.deleteKeyframe(track.id, existing.id);
        timeline.addKeyframe(track.id, t, clamped, 'easeInOut');
      }
      return {
        ok: true,
        message: `${j.name || j.key} → ${clamped.toFixed(2)}°${clamped !== cmd.value ? '（已按限位收窄）' : ''}`,
        snapshot: next,
      };
    }
    case 'add_keyframe': {
      const j = findJoint(snap, cmd.joint);
      if (!j) return { ok: false, message: `关节不存在：${cmd.joint}` };
      if (cmd.value != null && (cmd.value < j.lower || cmd.value > j.upper)) {
        return { ok: false, message: `值 ${cmd.value}° 超出 ${j.name || j.key} 限位 [${j.lower}, ${j.upper}]` };
      }
      const timeline = snap.timeline.clone();
      const track = jointTrack(timeline, j.key);
      if (!track) return { ok: false, message: `关节无轨迹轨道：${cmd.joint}` };
      const existing = track.keyframes.find(k => Math.abs(k.time - cmd.time) < 0.05);
      if (existing) timeline.deleteKeyframe(track.id, existing.id);
      const kf = timeline.addKeyframe(track.id, cmd.time, cmd.value ?? snap.jointState[j.key] ?? 0, cmd.easing ?? 'easeInOut');
      if (!kf) return { ok: false, message: '关键帧添加失败（轨道锁定？）' };
      return {
        ok: true,
        message: `${j.name || j.key} @ ${kf.time}s = ${kf.value}°`,
        snapshot: { ...snap, timeline },
      };
    }
    case 'delete_keyframe': {
      const timeline = snap.timeline.clone();
      const track = jointTrack(timeline, cmd.joint);
      if (!track) return { ok: false, message: `关节无轨迹轨道：${cmd.joint}` };
      const kf = track.keyframes.find(k => Math.abs(k.time - cmd.time) < 0.05);
      if (!kf) return { ok: false, message: `${cmd.time}s 处无关键帧` };
      timeline.deleteKeyframe(track.id, kf.id);
      return { ok: true, message: `已删除 ${cmd.joint} @ ${kf.time}s`, snapshot: { ...snap, timeline } };
    }
    case 'set_duration': {
      if (!(cmd.duration > 0) || cmd.duration > 600) return { ok: false, message: '时长需在 (0, 600]s' };
      const timeline = snap.timeline.clone();
      timeline.duration = cmd.duration;
      return { ok: true, message: `时长 → ${cmd.duration}s`, snapshot: { ...snap, timeline } };
    }
    case 'clear_track': {
      const timeline = snap.timeline.clone();
      const track = jointTrack(timeline, cmd.joint);
      if (!track) return { ok: false, message: `关节无轨迹轨道：${cmd.joint}` };
      const n = track.keyframes.length;
      track.keyframes = [];
      return { ok: true, message: `已清空 ${cmd.joint}（${n} 帧）`, snapshot: { ...snap, timeline } };
    }
    case 'sample': {
      const joints: Record<string, number> = {};
      for (const j of snap.robot.joints) {
        const v = sampleJointAt(snap.timeline, j.key, cmd.time);
        if (v != null) joints[j.key] = v;
      }
      return { ok: true, message: `t=${cmd.time}s 采样 ${Object.keys(joints).length} 关节`, result: joints };
    }
    case 'check_limits': {
      const violations: Array<{ joint: string; time: number; value: number; lower: number; upper: number }> = [];
      for (const j of snap.robot.joints) {
        const track = jointTrack(snap.timeline, j.key);
        if (!track) continue;
        for (const kf of track.keyframes) {
          if (kf.value < j.lower || kf.value > j.upper) {
            violations.push({ joint: j.key, time: kf.time, value: kf.value as number, lower: j.lower, upper: j.upper });
          }
        }
      }
      return {
        ok: violations.length === 0,
        message: violations.length === 0 ? '限位检查通过' : `发现 ${violations.length} 处限位越界`,
        result: { violations },
      };
    }
    default:
      return { ok: false, message: `未知命令：${(cmd as { op: string }).op}` };
  }
}

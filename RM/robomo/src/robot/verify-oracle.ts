// ===== 轨迹验证 Oracle（离线部分，纯 TS）=====
// 对应 plan.md「八、演进方向」第 4 条：仿真自动验证闭环
// 职责：对时间线采样轨迹做预检（pre-flight），不依赖任何运行时：
//   1) joint-limit    关节角限位（度）
//   2) velocity-limit 关节速度限位（°/s，来自 PhysicsIR，默认 180）
//   3) accel-spike    加速度尖峰（°/s²，阈值可配，默认 720）
//   4) fk-invalid     正运动学失效（NaN / 末端发散）
//   5) workspace      末端超出臂长可达域
//   6) empty          空时间线
// Gazebo 运行时闭环验证见 gazebo-verify.ts（headless 包），本模块结果
// 会随验证包一并导出（verify/robomo_offline_report.json）。

import * as THREE from 'three';
import type { RobotConfig } from '../store';
import type { PhysicsIR } from './physics-ir';
import type { RobotTimeline } from './robot-timeline';
import { forwardKinematics } from './ik-solver-dls';

export interface VerifyInput {
  robot: RobotConfig;
  physics: PhysicsIR;
  timeline: RobotTimeline | null;
  sampleFps?: number;
  /** 加速度告警阈值（°/s²），默认 720 */
  accelLimit?: number;
}

export type VerifyIssueKind =
  | 'empty'
  | 'joint-limit'
  | 'velocity-limit'
  | 'accel-spike'
  | 'fk-invalid'
  | 'workspace';

export interface VerifyIssue {
  severity: 'error' | 'warning';
  kind: VerifyIssueKind;
  /** 涉及关节（empty/fk-invalid/workspace 可为空） */
  joint?: string;
  /** 发生时间（秒，采样帧时间） */
  time: number;
  detail: string;
  /** 实测值（与 kind 同单位） */
  value?: number;
  /** 限值 */
  limit?: number;
}

export interface VerifyMetrics {
  frames: number;
  durationSec: number;
  /** 每关节最大速度（°/s） */
  maxVelocityByJoint: Record<string, number>;
  /** 每关节最大加速度（°/s²） */
  maxAccelByJoint: Record<string, number>;
  /** 末端 TCP 最大位置（米，距世界原点） */
  maxTcpRadius: number;
  /** 末端 TCP 最小位置（米） */
  minTcpRadius: number;
}

export interface VerifyReport {
  pass: boolean;
  sampleFps: number;
  metrics: VerifyMetrics;
  issues: VerifyIssue[];
  /** 每帧关节角（度）——供 Gazebo 包内嵌比对 */
  framesDeg: Record<string, number>[];
  generatedAt: string;
}

export interface VerifyOptions {
  /** 限位容忍带（度），默认 0.5 —— 超出容忍带为 error，超出 0 为 warning */
  limitTolerance?: number;
}

const DEG_PER_SEC_WARN_RATIO = 0.9;

/** 采样时间线 → 每帧关节角（度） */
export function sampleTimelineDeg(input: VerifyInput): Record<string, number>[] {
  const { robot, timeline } = input;
  const fps = input.sampleFps ?? 30;
  if (!timeline || typeof timeline.getJointStateAtTime !== 'function') return [];
  const keys = robot.joints.map(j => j.key);
  const duration = typeof timeline.duration === 'number' ? timeline.duration : 0;
  const total = Math.ceil(duration * fps);
  const frames: Record<string, number>[] = [];
  for (let i = 0; i <= total; i++) {
    const t = i / fps;
    const state = timeline.getJointStateAtTime(t) as Record<string, number>;
    frames.push(Object.fromEntries(keys.map(k => [k, state[k] ?? 0])));
  }
  return frames;
}

/** 主入口：离线验证时间线轨迹 */
export function verifyTimeline(input: VerifyInput, opts: VerifyOptions = {}): VerifyReport {
  const tol = opts.limitTolerance ?? 0.5;
  const fps = input.sampleFps ?? 30;
  const dt = 1 / fps;
  const accelLimit = input.accelLimit ?? 720;
  const issues: VerifyIssue[] = [];
  const keys = input.robot.joints.map(j => j.key);

  const framesDeg = sampleTimelineDeg(input);
  const durationSec = framesDeg.length > 1 ? (framesDeg.length - 1) / fps : 0;

  // 空判定：无时间线 / 无关节轨道 / 关节轨道上没有任何关键帧
  // （未编排动画的默认时间线会采样出全 0 帧，不能算有效轨迹）
  const jointTracks = input.timeline?.getTracksByType?.('joint') ?? [];
  const hasKeyframes = jointTracks.some(t => (t.keyframes?.length ?? 0) > 0);
  if (framesDeg.length === 0 || !hasKeyframes) {
    issues.push({ severity: 'error', kind: 'empty', time: 0, detail: '时间线为空或未编排任何关键帧，无法验证' });
  }

  // 每关节限位与速度/加速度
  const maxVelByJoint: Record<string, number> = {};
  const maxAccelByJoint: Record<string, number> = {};
  for (const key of keys) {
    const jdef = input.robot.joints.find(j => j.key === key)!;
    const velLimit = input.physics.joints[key]?.velocityLimit?.value ?? 180; // °/s
    maxVelByJoint[key] = 0;
    maxAccelByJoint[key] = 0;
    let prevVel = 0;
    for (let i = 0; i < framesDeg.length; i++) {
      const t = i * dt;
      const deg = framesDeg[i][key];
      // 1) 位置限位
      if (deg < jdef.lower - tol || deg > jdef.upper + tol) {
        issues.push({
          severity: 'error', kind: 'joint-limit', joint: key, time: t,
          detail: `关节角 ${deg.toFixed(1)}° 超出限位 [${jdef.lower}, ${jdef.upper}]（容忍 ${tol}°）`,
          value: deg, limit: deg < jdef.lower ? jdef.lower : jdef.upper,
        });
      } else if (deg < jdef.lower || deg > jdef.upper) {
        issues.push({
          severity: 'warning', kind: 'joint-limit', joint: key, time: t,
          detail: `关节角 ${deg.toFixed(2)}° 轻微超出限位 [${jdef.lower}, ${jdef.upper}]（容忍带内）`,
          value: deg, limit: deg < jdef.lower ? jdef.lower : jdef.upper,
        });
      }
      // 2) 速度（前向差分）
      if (i > 0) {
        const vel = Math.abs(framesDeg[i][key] - framesDeg[i - 1][key]) / dt;
        maxVelByJoint[key] = Math.max(maxVelByJoint[key], vel);
        if (vel > velLimit) {
          issues.push({
            severity: 'error', kind: 'velocity-limit', joint: key, time: t,
            detail: `关节速度 ${vel.toFixed(0)}°/s 超出额定 ${velLimit}°/s`,
            value: vel, limit: velLimit,
          });
        } else if (vel > velLimit * DEG_PER_SEC_WARN_RATIO) {
          issues.push({
            severity: 'warning', kind: 'velocity-limit', joint: key, time: t,
            detail: `关节速度 ${vel.toFixed(0)}°/s 接近额定 ${velLimit}°/s（>${Math.round(DEG_PER_SEC_WARN_RATIO * 100)}%）`,
            value: vel, limit: velLimit,
          });
        }
        // 3) 加速度（速度差分）
        const accel = Math.abs(vel - prevVel) / dt;
        maxAccelByJoint[key] = Math.max(maxAccelByJoint[key], accel);
        if (accel > accelLimit) {
          issues.push({
            severity: 'warning', kind: 'accel-spike', joint: key, time: t,
            detail: `关节加速度 ${accel.toFixed(0)}°/s² 超过告警阈值 ${accelLimit}°/s²`,
            value: accel, limit: accelLimit,
          });
        }
        prevVel = vel;
      }
    }
  }

  // 4/5) FK 与工作空间
  let maxTcp = 0, minTcp = Infinity;
  for (let i = 0; i < framesDeg.length; i++) {
    const t = i * dt;
    let pts: THREE.Vector3[];
    try {
      pts = forwardKinematics(input.robot, framesDeg[i]);
    } catch {
      issues.push({ severity: 'error', kind: 'fk-invalid', time: t, detail: `t=${t.toFixed(2)}s 正运动学求解异常` });
      continue;
    }
    const tcp = pts[pts.length - 1];
    if (!tcp || !Number.isFinite(tcp.x + tcp.y + tcp.z)) {
      issues.push({ severity: 'error', kind: 'fk-invalid', time: t, detail: `t=${t.toFixed(2)}s 末端位置出现 NaN/Infinity` });
      continue;
    }
    const r = Math.hypot(tcp.x, tcp.y, tcp.z);
    maxTcp = Math.max(maxTcp, r);
    minTcp = Math.min(minTcp, r);
    const L = input.robot.linkLengths;
    const reach = (L.shoulder ?? 0) + (L.upperarm ?? 0) + (L.forearm ?? 0) + (L.wrist ?? 0) + (L.endeffector ?? 0);
    if (r > reach * 1.05) {
      issues.push({
        severity: 'warning', kind: 'workspace', time: t,
        detail: `末端半径 ${r.toFixed(3)}m 超出臂长可达域 ${reach.toFixed(3)}m`,
        value: r, limit: reach,
      });
    }
  }

  // 去重（同一关节/时间/类别只留一条）
  const seen = new Set<string>();
  const deduped = issues.filter(iss => {
    const sig = `${iss.kind}|${iss.joint ?? ''}|${iss.time.toFixed(3)}`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });

  const metrics: VerifyMetrics = {
    frames: framesDeg.length,
    durationSec,
    maxVelocityByJoint: maxVelByJoint,
    maxAccelByJoint: maxAccelByJoint,
    maxTcpRadius: Number.isFinite(maxTcp) ? maxTcp : 0,
    minTcpRadius: Number.isFinite(minTcp) ? minTcp : 0,
  };

  return {
    pass: !deduped.some(i => i.severity === 'error'),
    sampleFps: fps,
    metrics,
    issues: deduped,
    framesDeg,
    generatedAt: new Date().toISOString(),
  };
}

/** 报告 → JSON（随验证包导出） */
export function reportToJson(report: VerifyReport): string {
  return JSON.stringify(
    {
      pass: report.pass,
      sampleFps: report.sampleFps,
      generatedAt: report.generatedAt,
      metrics: report.metrics,
      issues: report.issues,
    },
    null,
    2,
  );
}

/** 中文摘要（UI alert / README 用） */
export function summarizeReport(report: VerifyReport): string {
  const errs = report.issues.filter(i => i.severity === 'error');
  const warns = report.issues.filter(i => i.severity === 'warning');
  const lines = [
    report.pass ? '✅ 离线预检通过' : '❌ 离线预检未通过',
    `${report.metrics.frames} 帧 / ${report.metrics.durationSec.toFixed(2)}s`,
  ];
  if (errs.length) lines.push(`错误 ${errs.length} 条：${errs.slice(0, 3).map(i => i.detail).join('；')}${errs.length > 3 ? '…' : ''}`);
  if (warns.length) lines.push(`警告 ${warns.length} 条：${warns.slice(0, 3).map(i => i.detail).join('；')}${warns.length > 3 ? '…' : ''}`);
  return lines.join('\n');
}

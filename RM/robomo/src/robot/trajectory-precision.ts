// ===== 轨迹级精度校验（演进方向第 6 条）=====
// 与 quality-control 的「安全检查」互补：本模块回答「这条轨迹够不够准」：
//   1) 限位余量   — 各关节全程离最近限位的余量（度 / 行程百分比）
//   2) 可操作度   — 数值雅可比可操作度 sqrt(det(J·Jᵀ))，低值即接近奇异
//   3) 末端抖动   — TCP 相邻步长标准差/均值，反映轨迹平滑与节奏一致性
//   4) 精度评分   — 0-100，按余量/奇异/抖动/超速扣分
// 位置：QC 面板「轨迹精度」卡片。

import type { RobotConfig } from '../store';
import type { PhysicsIR } from './physics-ir';
import type { RobotTimeline } from './robot-timeline';
import { forwardKinematics } from './ik-solver-dls';
import { verifyTimeline, sampleTimelineDeg, type VerifyReport } from './verify-oracle';

export interface JointPrecision {
  key: string;
  /** 全程离最近限位的余量（度） */
  marginDeg: number;
  /** 余量占行程百分比 0-100 */
  marginPct: number;
  /** 峰值速度 / 额定速度（%） */
  velocityPct: number;
  /** 峰值速度（°/s） */
  maxVelocity: number;
  /** 峰值加速度（°/s²） */
  maxAccel: number;
  /** 是否曾触发限位 error（来自 verify-oracle） */
  limitViolation: boolean;
}

export interface PrecisionIssue {
  kind: 'near-limit' | 'singularity' | 'jitter' | 'overspeed' | 'empty';
  message: string;
  time?: number;
  value?: number;
}

export interface PrecisionReport {
  /** 0-100 精度评分 */
  score: number;
  perJoint: JointPrecision[];
  /** 可操作度曲线（归一 0-1，1=最佳） */
  manipulability: { time: number; m: number }[];
  minManipulability: number;
  /** TCP 步长统计（米） */
  tcp: { avgStep: number; maxStep: number; jitterPct: number };
  issues: PrecisionIssue[];
  /** 底层离线预检报告（复用 verify-oracle） */
  verify: VerifyReport;
}

/** 3x3 行列式 */
function det3(m: number[][]): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

/** 数值雅可比（3×5）+ 可操作度 sqrt(det(J·Jᵀ)) */
function manipulabilityAt(robot: RobotConfig, angles: Record<string, number>, keys: string[]): number {
  const eps = 1e-4; // rad
  const rad2deg = 180 / Math.PI;
  const basePts = forwardKinematics(robot, angles);
  const base = basePts[basePts.length - 1];
  const J: number[][] = [[], [], []]; // 3 行 × 5 列
  for (const key of keys) {
    const pert = { ...angles };
    pert[key] = (pert[key] ?? 0) + eps * rad2deg;
    const p = forwardKinematics(robot, pert);
    const e = p[p.length - 1];
    J[0].push((e.x - base.x) / eps);
    J[1].push((e.y - base.y) / eps);
    J[2].push((e.z - base.z) / eps);
  }
  // JJᵀ（3x3）
  const JJt: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < keys.length; k++) s += J[i][k] * J[j][k];
      JJt[i][j] = s;
    }
  }
  const d = det3(JJt);
  return d > 0 ? Math.sqrt(d) : 0;
}

/** 主入口：分析时间线轨迹精度 */
export function analyzePrecision(input: {
  robot: RobotConfig;
  physics: PhysicsIR;
  timeline: RobotTimeline | null;
  sampleFps?: number;
}): PrecisionReport {
  const { robot, timeline } = input;
  const fps = input.sampleFps ?? 30;
  const dt = 1 / fps;
  const keys = robot.joints.map(j => j.key);
  const frames = sampleTimelineDeg({ robot, physics: input.physics, timeline, sampleFps: fps });
  const verify = verifyTimeline({ robot, physics: input.physics, timeline, sampleFps: fps });
  const issues: PrecisionIssue[] = [];

  const isEmpty = frames.length === 0 || verify.issues.some(i => i.kind === 'empty');
  if (isEmpty) {
    issues.push({ kind: 'empty', message: '时间线为空（无关键帧），无法分析精度' });
    return {
      score: 0,
      perJoint: keys.map(k => ({
        key: k, marginDeg: 0, marginPct: 0, velocityPct: 0,
        maxVelocity: 0, maxAccel: 0, limitViolation: false,
      })),
      manipulability: [], minManipulability: 0,
      tcp: { avgStep: 0, maxStep: 0, jitterPct: 0 },
      issues, verify,
    };
  }

  // 1) 每关节限位余量与速度占比
  const perJoint: JointPrecision[] = keys.map(key => {
    const def = robot.joints.find(j => j.key === key)!;
    const range = Math.max(1e-6, def.upper - def.lower);
    let margin = Infinity;
    for (const f of frames) {
      const v = f[key] ?? 0;
      margin = Math.min(margin, def.upper - v, v - def.lower);
    }
    const velLimit = input.physics.joints[key]?.velocityLimit?.value ?? 180;
    const maxVel = verify.metrics.maxVelocityByJoint[key] ?? 0;
    const limitViolation = verify.issues.some(
      i => i.severity === 'error' && (i.kind === 'joint-limit' || i.kind === 'velocity-limit') && i.joint === key,
    );
    return {
      key,
      marginDeg: Math.max(0, margin),
      marginPct: Math.max(0, Math.min(100, (margin / range) * 100)),
      velocityPct: Math.min(999, (maxVel / velLimit) * 100),
      maxVelocity: maxVel,
      maxAccel: verify.metrics.maxAccelByJoint[key] ?? 0,
      limitViolation,
    };
  });

  for (const j of perJoint) {
    if (j.velocityPct > 100) {
      issues.push({ kind: 'overspeed', message: `${j.key} 峰值速度 ${j.maxVelocity.toFixed(0)}°/s 超过额定，跟踪误差会显著增大`, value: j.maxVelocity });
    }
    if (j.marginPct < 5) {
      issues.push({ kind: 'near-limit', message: `${j.key} 与限位仅剩 ${j.marginDeg.toFixed(1)}°（行程 ${j.marginPct.toFixed(1)}%），易触发限位或抖动`, value: j.marginDeg });
    }
  }

  // 2) 可操作度曲线（奇异点检测）
  const raw: number[] = [];
  for (const f of frames) raw.push(manipulabilityAt(robot, f, keys));
  const maxM = Math.max(...raw, 1e-9);
  const manipulability = raw.map((m, i) => ({ time: i * dt, m: m / maxM }));
  const minManipulability = Math.min(...manipulability.map(p => p.m), 1);
  const MIN_M_THRESHOLD = 0.15;
  if (minManipulability < MIN_M_THRESHOLD) {
    const worst = manipulability.reduce((a, b) => (b.m < a.m ? b : a), manipulability[0]);
    issues.push({
      kind: 'singularity',
      message: `t=${worst.time.toFixed(2)}s 接近奇异位形（可操作度 ${(worst.m * 100).toFixed(0)}%），微小关节误差会放大为大幅末端偏移`,
      time: worst.time, value: worst.m,
    });
  }

  // 3) TCP 步长抖动
  let prev: { x: number; y: number; z: number } | null = null;
  const steps: number[] = [];
  for (const f of frames) {
    const pts = forwardKinematics(robot, f);
    const p = pts[pts.length - 1];
    if (prev) steps.push(Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z));
    prev = { x: p.x, y: p.y, z: p.z };
  }
  const avgStep = steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : 0;
  const maxStep = steps.length ? Math.max(...steps) : 0;
  // 抖动 = 相邻步长变化的平均幅度 / 平均步长（缓动本身是平滑的，只有真正
  // 的节奏突变才会推高该值；用步长标准差会把 easeInOut 误判为抖动）
  let jumpSum = 0, jumpCount = 0;
  for (let i = 1; i < steps.length; i++) {
    jumpSum += Math.abs(steps[i] - steps[i - 1]);
    jumpCount++;
  }
  const jitterPct = avgStep > 1e-9 && jumpCount > 0 ? (jumpSum / jumpCount / avgStep) * 100 : 0;
  if (jitterPct > 40) {
    issues.push({ kind: 'jitter', message: `末端步长抖动 ${jitterPct.toFixed(0)}%（标准差/均值），节奏不均匀`, value: jitterPct });
  }

  // 4) 评分：余量、奇异、抖动、超速、限位违规
  let score = 100;
  const worstMargin = Math.min(...perJoint.map(j => j.marginPct));
  score -= Math.max(0, 20 - worstMargin * 2);                       // 余量 <10% 开始扣分，最多 -20
  score -= Math.max(0, (MIN_M_THRESHOLD - minManipulability) * 100); // 奇异最多 -15
  score -= Math.min(20, Math.max(0, (jitterPct - 25) * 0.6));        // 抖动 >25% 起扣，最多 -20
  score -= Math.min(25, Math.max(0, Math.max(...perJoint.map(j => j.velocityPct), 0) - 100) * 0.5); // 超速最多 -25
  score -= verify.issues.filter(i => i.severity === 'error').length * 5; // 每个 error -5
  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    score,
    perJoint,
    manipulability,
    minManipulability,
    tcp: { avgStep, maxStep, jitterPct },
    issues,
    verify,
  };
}

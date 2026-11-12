// ===== 解析法逆运动学（IKFast 风格闭式解）=====
// 对应 plan.md RC 预备项「IKFast 解析法 IK」
// 几何与 ik-solver-dls 的 forwardKinematics 完全一致：
//   joint_1 腰转（绕世界 Y）+ joint_2..5 平面 4R 链（Y-Z 平面，段长
//   upperarm / forearm / wrist / endeffector），joint_6 法兰不影响位置
// 与数值 DLS 相比：O(1) 闭式解、无迭代发散问题、天然枚举全部分支；
// 位置冗余（4R 达 2D 目标）用「腕部直线伸直」约定消解，并对
// φ ∈ {径向, 竖直上, 竖直下} × 肘上/下 × 镜像（腰转 +180°）枚举候选，
// 按离初始关节角最近 + 限位过滤选解；无闭式可行解时回退 DLS。

import * as THREE from 'three';
import type { RobotConfig } from '../store';
import { forwardKinematics, solveIK, type IKResult, type IKOptions } from './ik-solver-dls';

export interface AnalyticIKResult extends IKResult {
  /** 全部通过限位过滤的闭式解（按离初始关节角距离升序） */
  solutions: Record<string, number>[];
  /** 解法来源：analytic 闭式命中 / dls-fallback 回退 */
  method: 'analytic' | 'dls-fallback';
}

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** 归一化角度到 (-180, 180] */
function norm180(deg: number): number {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a <= -180) a += 360;
  return a;
}

/** 关节是否在限位内（容忍 1e-6 度） */
function withinLimits(config: RobotConfig, key: string, deg: number): boolean {
  const j = config.joints.find(jj => jj.key === key);
  if (!j) return true;
  return deg >= j.lower - 1e-6 && deg <= j.upper + 1e-6;
}

/** 关节向量欧氏距离（度） */
function jointDist(a: Record<string, number>, b: Record<string, number>, keys: string[]): number {
  let s = 0;
  for (const k of keys) s += (a[k] - b[k]) ** 2;
  return Math.sqrt(s);
}

/**
 * 解析法 IK（位置闭式解）
 *
 * @param config  机器人配置（linkLengths + joints 限位）
 * @param target  末端目标位置（世界系，米）
 * @param initialAngles 初始关节角（度），用于分支选择与 joint_6 保持
 * @param options tolerance 用于最终误差判定；其余选项透传给 DLS 兜底
 */
export function solveIKAnalytic(
  config: RobotConfig,
  target: THREE.Vector3,
  initialAngles: Record<string, number>,
  options: IKOptions = {},
): AnalyticIKResult {
  const L = config.linkLengths;
  const l1 = L.upperarm, l2 = L.forearm, l3 = L.wrist, l4 = L.endeffector;
  const keys = ['joint_1', 'joint_2', 'joint_3', 'joint_4', 'joint_5'];

  // 肩关节原点（J2）
  const shoulderY = config.baseHeight + L.shoulder;
  // 平面目标：u = 竖直（相对肩）、v = 水平径向
  const u = target.y - shoulderY;
  const r = Math.sqrt(target.x * target.x + target.z * target.z);

  const candidates: Record<string, number>[] = [];

  // 镜像分支：腰转 +180°（平面 v 取负）
  for (const mirror of [false, true]) {
    const vv = mirror ? -r : r;
    const j1 = norm180((mirror ? Math.atan2(target.x, target.z) : Math.atan2(-target.x, -target.z)) * RAD);

    // 腕子链方向候选 φ（平面角，从 +u 转向 +v）
    const e = Math.hypot(u, vv);
    const psi = Math.atan2(vv, u);
    const phis = e > 1e-9
      ? [psi, 0, Math.PI]
      : [0, Math.PI / 2, -Math.PI / 2, Math.PI]; // 肩正上方退化：腕方向自由

    for (const phi of phis) {
      // 腕1点 W = E − (l3+l4)·(cos φ, sin φ)
      const wu = u - (l3 + l4) * Math.cos(phi);
      const wv = vv - (l3 + l4) * Math.sin(phi);
      const w = Math.hypot(wu, wv);

      // 2R 可达性检查
      const cosJ3 = (w * w - l1 * l1 - l2 * l2) / (2 * l1 * l2);
      if (cosJ3 > 1 + 1e-9 || cosJ3 < -1 - 1e-9) continue;

      const j3mag = Math.acos(Math.min(1, Math.max(-1, cosJ3)));
      for (const sign of [1, -1]) {
        const j3 = sign * j3mag;
        const j2 = Math.atan2(wv, wu) - Math.atan2(l2 * Math.sin(j3), l1 + l2 * Math.cos(j3));
        const j4 = phi - (j2 + j3);
        const sol: Record<string, number> = {
          joint_1: j1,
          joint_2: j2 * RAD,
          joint_3: j3 * RAD,
          joint_4: norm180(j4 * RAD),
          joint_5: 0,
          joint_6: initialAngles['joint_6'] ?? 0,
        };
        // joint_1 也归一（atan2 已在 ±180 内，norm180 幂等）
        sol.joint_1 = norm180(sol.joint_1);

        // 限位过滤（等式解不做软限位偏移；不可行分支直接剔除）
        if (!keys.every(k => withinLimits(config, k, sol[k]))) continue;
        candidates.push(sol);
      }
    }
  }

  // 按 FK 精度复验 + 去重 + 排序（离初始角最近优先）
  const dedup = new Map<string, Record<string, number>>();
  for (const sol of candidates) {
    const end = forwardKinematics(config, sol)[5];
    const err = end.distanceTo(target);
    if (err > 1e-4) continue; // 闭式解应精确到亚毫米；滤波数值边界情况
    const key = keys.map(k => sol[k].toFixed(3)).join(',');
    if (!dedup.has(key)) dedup.set(key, sol);
  }
  const solutions = [...dedup.values()].sort(
    (a, b) => jointDist(a, initialAngles, keys) - jointDist(b, initialAngles, keys),
  );

  const tol = options.tolerance ?? 0.002;
  if (solutions.length > 0) {
    const best = solutions[0];
    const end = forwardKinematics(config, best)[5];
    const err = end.distanceTo(target);
    // 奇异性评分：腕1点到肩距离越接近 l1+l2（完全伸直）越接近奇异
    const phiBest = (best.joint_2 + best.joint_3 + best.joint_4) * DEG;
    const wDist = Math.hypot(
      target.y - shoulderY - (l3 + l4) * Math.cos(phiBest),
      r - (l3 + l4) * Math.sin(phiBest),
    );
    // 完全伸直（wDist → l1+l2）为肘部奇异：评分随伸直程度上升
    const stretch = wDist / (l1 + l2);
    const singularityScore = Math.min(1, Math.max(0, (stretch - 0.9) / 0.1));

    return {
      jointAngles: { ...initialAngles, ...best },
      success: err < tol,
      iterations: 1,
      error: err,
      singularityScore,
      solutions,
      method: 'analytic',
    };
  }

  // 兜底：回退 DLS 数值解
  const dls = solveIK(config, target, initialAngles, options);
  return {
    ...dls,
    solutions: [],
    method: 'dls-fallback',
  };
}

/**
 * 快速解析求解（实时拖动用）：解析命中即返回，否则轻量 DLS
 */
export function solveIKAnalyticFast(
  config: RobotConfig,
  target: THREE.Vector3,
  initialAngles: Record<string, number>,
): AnalyticIKResult {
  return solveIKAnalytic(config, target, initialAngles, {
    maxIterations: 20,
    tolerance: 0.005,
    stepSize: 0.8,
  });
}

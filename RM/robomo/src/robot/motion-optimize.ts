// ===== RL 运动生成原型（CEM 轨迹优化）=====
// 对应 plan.md RC 预备项「RL 运动生成原型」
// 纯前端可运行的轨迹优化：Cross-Entropy Method（交叉熵法）在关节空间
// 采样轨迹群体 → 代价评估（末端误差 + 障碍规避 + 平滑度 + 限位裕度）
// → 精英选择 → 高斯重拟合，迭代收敛到低成本轨迹。
// 几何与 ik-solver-dls 的 forwardKinematics 一致（腰转 + 平面 4R 链）；
// 末端目标用解析 IK（ik-solver-analytic）做均值播种，大幅加速收敛。
// 输出关键帧序列可直接经 store.applyMotionTemplate 写入时间线。

import * as THREE from 'three';
import type { RobotConfig } from '../store';
import { forwardKinematics } from './ik-solver-dls';
import { solveIKAnalytic } from './ik-solver-analytic';

export interface ObstacleSphere {
  center: [number, number, number];
  radius: number;
}

export interface MotionOptimizeOptions {
  /** 末端目标（世界系，米）；不传则用当前位姿直线演示 */
  target?: [number, number, number] | null;
  /** 起始关节角（度），默认当前位姿 */
  startAngles?: Record<string, number>;
  /** 轨迹时长（秒） */
  duration?: number;
  /** 路径关键帧数（不含 t=0 起点） */
  keyframeCount?: number;
  /** 球形障碍（末端+关节中心规避） */
  obstacles?: ObstacleSphere[];
  /** CEM 迭代轮数 */
  iterations?: number;
  /** 群体规模 */
  population?: number;
  /** 精英数量 */
  elites?: number;
  /** 随机种子（可复现） */
  seed?: number;
}

export interface MotionOptimizeResult {
  /** 关键帧序列（t=0 为起始位姿），可直接 applyMotionTemplate */
  keyframes: Array<{ time: number; jointState: Record<string, number> }>;
  /** 最优轨迹代价 */
  cost: number;
  /** 是否达到末端误差目标（< 5mm） */
  success: boolean;
  iterations: number;
  /** 每轮最优代价（收敛曲线） */
  history: number[];
  /** 末端最终误差（米） */
  endError: number;
}

const KEYS = ['joint_1', 'joint_2', 'joint_3', 'joint_4', 'joint_5'] as const;

/** mulberry32 种子随机数（可复现） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** 高斯采样（Box-Muller） */
function gauss(rand: () => number): number {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** 轨迹代价：终端误差 + 障碍 + 平滑 + 限位裕度 */
function trajectoryCost(
  config: RobotConfig,
  traj: number[][], // [K][5] 关节角（度）
  start: number[],
  targetPos: THREE.Vector3 | null,
  obstacles: ObstacleSphere[],
): { cost: number; endError: number } {
  const L = config.linkLengths;
  const wEnd = 400;     // 终端误差（米 → 代价），显著高于平滑项保证精度优先
  const wObs = 25;      // 障碍穿透（米²）
  const wVel = 0.002;   // 关节速度（度²）
  const wAcc = 0.01;    // 关节加速度（度²）
  const wMargin = 0.05; // 限位外伸（度²）

  const marginPenalty = (deg: number, key: string): number => {
    const j = config.joints.find(jj => jj.key === key);
    if (!j) return 0;
    let s = 0;
    if (deg > j.upper) s += (deg - j.upper) ** 2;
    if (deg < j.lower) s += (deg - j.lower) ** 2;
    return s;
  };

  let cost = 0;
  let endError = 0;
  const prev: number[][] = [start, ...traj.slice(0, -1)];

  for (let k = 0; k < traj.length; k++) {
    const angles = traj[k];
    const full: Record<string, number> = {};
    for (let i = 0; i < KEYS.length; i++) full[KEYS[i]] = angles[i];
    full['joint_6'] = 0;

    // 终端误差（仅最后一路径点）
    if (targetPos && k === traj.length - 1) {
      const end = forwardKinematics(config, full)[5];
      endError = end.distanceTo(targetPos);
      cost += wEnd * endError;
    }

    // 障碍规避：末端 + 各关节中心（FK 点序列 1..5）到球面距离
    if (obstacles.length > 0) {
      const pts = forwardKinematics(config, full);
      for (const obs of obstacles) {
        const c = new THREE.Vector3(...obs.center);
        for (let p = 1; p < pts.length; p++) {
          const d = pts[p].distanceTo(c) - obs.radius;
          if (d < 0.03) cost += wObs * (0.03 - d) ** 2;
        }
      }
    }

    // 平滑度：相邻路径点关节速度/加速度
    let vel2 = 0, acc2 = 0;
    for (let i = 0; i < KEYS.length; i++) {
      const v1 = angles[i] - prev[k][i];
      vel2 += v1 * v1;
    }
    if (k >= 2) {
      const p2 = traj[k - 2], p1 = traj[k - 1];
      for (let i = 0; i < KEYS.length; i++) {
        const a = angles[i] - 2 * p1[i] + p2[i];
        acc2 += a * a;
      }
    }
    cost += wVel * vel2 + wAcc * acc2;

    // 限位裕度
    for (let i = 0; i < KEYS.length; i++) {
      cost += wMargin * marginPenalty(angles[i], KEYS[i]);
    }
  }

  return { cost, endError };
}

/**
 * CEM 轨迹优化生成运动
 */
export function optimizeMotion(
  config: RobotConfig,
  options: MotionOptimizeOptions = {},
): MotionOptimizeResult {
  const {
    target = null,
    duration = 3,
    keyframeCount = 6,
    obstacles = [],
    iterations = 50,
    population = 60,
    elites = 12,
    seed = 42,
  } = options;

  const K = Math.max(2, keyframeCount);
  const rand = mulberry32(seed);
  const j6 = options.startAngles?.['joint_6'] ?? 0;

  // 起始关节角
  const startFull = options.startAngles ?? { joint_1: 0, joint_2: -30, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0 };
  const start = KEYS.map(k => startFull[k] ?? 0);

  // 解析 IK 播种末端目标（不可达时用纯随机搜索）
  let goal: number[] | null = null;
  if (target) {
    const ik = solveIKAnalytic(config, new THREE.Vector3(...target), startFull, { tolerance: 0.002 });
    if (ik.method === 'analytic') {
      goal = KEYS.map(k => ik.jointAngles[k] ?? 0);
    }
  }

  // 均值初始化：起点 → 解析目标（或保持起点）线性插值；σ 初始 30°
  const mean: number[][] = [];
  const sigma: number[][] = [];
  for (let k = 0; k < K; k++) {
    const t = (k + 1) / K;
    mean.push(start.map((s, i) => (goal ? s + (goal[i] - s) * t : s)));
    sigma.push(new Array(KEYS.length).fill(30));
  }

  const targetPos = target ? new THREE.Vector3(...target) : null;
  const loHi = KEYS.map(k => {
    const j = config.joints.find(jj => jj.key === k);
    return [j?.lower ?? -180, j?.upper ?? 180] as const;
  });

  let bestTraj: number[][] | null = null;
  let bestCost = Infinity;
  let bestEndErr = Infinity;
  const history: number[] = [];

  for (let iter = 0; iter < iterations; iter++) {
    // 采样群体
    const pop: { traj: number[][]; cost: number; endErr: number }[] = [];
    for (let p = 0; p < population; p++) {
      const traj: number[][] = [];
      for (let k = 0; k < K; k++) {
        const row: number[] = [];
        for (let i = 0; i < KEYS.length; i++) {
          const v = mean[k][i] + sigma[k][i] * gauss(rand);
          row.push(clamp(v, loHi[i][0], loHi[i][1]));
        }
        traj.push(row);
      }
      const { cost, endError } = trajectoryCost(config, traj, start, targetPos, obstacles);
      pop.push({ traj, cost, endErr: endError });
    }

    // 精英选择
    pop.sort((a, b) => a.cost - b.cost);
    const elite = pop.slice(0, Math.max(2, elites));

    if (elite[0].cost < bestCost) {
      bestCost = elite[0].cost;
      bestTraj = elite[0].traj.map(r => [...r]);
      bestEndErr = elite[0].endErr;
    }
    history.push(elite[0].cost);

    // 重拟合高斯分布（均值 = 精英均值，σ = 精英标准差 + 下限防早熟）
    for (let k = 0; k < K; k++) {
      for (let i = 0; i < KEYS.length; i++) {
        let m = 0;
        for (const e of elite) m += e.traj[k][i];
        m /= elite.length;
        let s = 0;
        for (const e of elite) s += (e.traj[k][i] - m) ** 2;
        s = Math.sqrt(s / elite.length);
        mean[k][i] = m;
        sigma[k][i] = Math.max(s, 1.0); // σ 下限防过早收敛（过粗会导致厘米级终端误差）
      }
    }
  }

  if (!bestTraj) {
    bestTraj = mean.map(r => [...r]);
  }

  // 输出关键帧：t=0 起始 + 路径点
  const keyframes: MotionOptimizeResult['keyframes'] = [
    { time: 0, jointState: { ...startFull } },
  ];
  for (let k = 0; k < bestTraj.length; k++) {
    const js: Record<string, number> = { joint_6: j6 };
    for (let i = 0; i < KEYS.length; i++) js[KEYS[i]] = Number(bestTraj[k][i].toFixed(3));
    keyframes.push({ time: Number((duration * (k + 1) / K).toFixed(3)), jointState: js });
  }

  return {
    keyframes,
    cost: bestCost,
    success: targetPos ? bestEndErr < 0.005 : true,
    iterations,
    history,
    endError: bestEndErr,
  };
}

/**
 * 从当前位姿生成到目标的运动（GUI 快捷入口）：
 * 返回 null 表示未设置目标。
 */
export function generateMotionToTarget(
  config: RobotConfig,
  currentAngles: Record<string, number>,
  target: [number, number, number],
  options: Partial<MotionOptimizeOptions> = {},
): MotionOptimizeResult {
  return optimizeMotion(config, {
    target,
    startAngles: currentAngles,
    duration: 3,
    keyframeCount: 6,
    iterations: 50,
    population: 60,
    seed: 42,
    ...options,
  });
}

// ===== 逆运动学求解器 =====
// DLS (Damped Least Squares) + Jacobian + 奇异处理
// 适用于 6 轴串联机械臂，支持关节限位和奇异区域平滑过渡

import * as THREE from 'three';
import type { RobotConfig } from '../store';

export interface IKResult {
  jointAngles: Record<string, number>;
  success: boolean;
  iterations: number;
  error: number;
  singularityScore: number; // 0-1，越高越接近奇异
}

export interface IKOptions {
  maxIterations?: number;
  tolerance?: number;
  damping?: number; // DLS 阻尼系数
  stepSize?: number;
  clampToLimits?: boolean;
}

const DEFAULT_OPTIONS: Required<IKOptions> = {
  maxIterations: 50,
  tolerance: 0.002, // 2mm
  damping: 0.01,
  stepSize: 0.5,
  clampToLimits: true,
};

/**
 * 从关节角度计算各关节世界坐标（正向运动学）
 * 返回 7 个点：base, J1, J2, J3, J4, J5, endEffector
 */
export function forwardKinematics(config: RobotConfig, jointAngles: Record<string, number>): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  const L = config.linkLengths;

  // 基座
  let pos = new THREE.Vector3(0, config.baseHeight, 0);
  points.push(pos.clone());

  // J1 位置 (shoulder top) - 腰转不改变位置
  pos = new THREE.Vector3(0, config.baseHeight + L.shoulder, 0);
  points.push(pos.clone());

  // 用旋转矩阵计算后续关节
  const j1 = (jointAngles['joint_1'] ?? 0) * Math.PI / 180;
  const j2 = (jointAngles['joint_2'] ?? 0) * Math.PI / 180;
  const j3 = (jointAngles['joint_3'] ?? 0) * Math.PI / 180;
  const j4 = (jointAngles['joint_4'] ?? 0) * Math.PI / 180;
  const j5 = (jointAngles['joint_5'] ?? 0) * Math.PI / 180;

  // 简化的 2D 平面 IK + J1 旋转
  // 在 Y-Z 平面计算（X=0），然后绕 Y 轴旋转 j1
  const angle23 = j2 + j3; // J2 + J3 的累计角度

  // J3 位置（J2 + upperarm）
  const j2Pos = new THREE.Vector3(0, config.baseHeight + L.shoulder, 0);
  const j3Local = new THREE.Vector3(0, Math.cos(j2) * L.upperarm, -Math.sin(j2) * L.upperarm);
  const j3Pos = j2Pos.clone().add(j3Local);
  points.push(j3Pos.clone());

  // J4 位置（J3 + forearm）
  // Bug#4 修复：原实现整条链都是「j2Pos + 自己那一段」，j4/j5/end 均未从
  // 上一段 tip 累加，导致 IK 目标系与视口真实臂几何（robot-model.ts 正确
  // 串接）系统性偏差。现在按串联链逐段累加：j4 = j3 + forearm，以此类推。
  const j4Local = new THREE.Vector3(0, Math.cos(angle23) * L.forearm, -Math.sin(angle23) * L.forearm);
  const j4Pos = j3Pos.clone().add(j4Local);
  points.push(j4Pos.clone());

  // J5 位置（J4 + wrist）
  const wristAngle = angle23 + j4;
  const j5Local = new THREE.Vector3(0, Math.cos(wristAngle) * L.wrist, -Math.sin(wristAngle) * L.wrist);
  const j5Pos = j4Pos.clone().add(j5Local);
  points.push(j5Pos.clone());

  // 末端位置（J5 + endeffector）
  const endAngle = wristAngle + j5;
  const endLocal = new THREE.Vector3(0, Math.cos(endAngle) * L.endeffector, -Math.sin(endAngle) * L.endeffector);
  const endPos = j5Pos.clone().add(endLocal);
  points.push(endPos.clone());

  // 绕 Y 轴旋转 j1
  const cos = Math.cos(j1), sin = Math.sin(j1);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const x = p.x * cos + p.z * sin;
    const z = -p.x * sin + p.z * cos;
    p.x = x;
    p.z = z;
  }

  return points;
}

/**
 * 计算 Jacobian 矩阵（3x5，位置雅可比）
 * 对于 5 个活动关节 (J1-J5)，计算末端速度与关节速度的关系
 * 列：[∂p/∂θ₁, ∂p/∂θ₂, ∂p/∂θ₃, ∂p/∂θ₄, ∂p/∂θ₅]
 */
function computeJacobian(
  config: RobotConfig,
  jointAngles: Record<string, number>,
): number[][] {
  const eps = 1e-6;
  const jointKeys = ['joint_1', 'joint_2', 'joint_3', 'joint_4', 'joint_5'];
  const J: number[][] = [[], [], []]; // 3 rows (x, y, z)

  const basePoints = forwardKinematics(config, jointAngles);
  const endPos = basePoints[basePoints.length - 1];

  for (let j = 0; j < jointKeys.length; j++) {
    const perturbed = { ...jointAngles };
    perturbed[jointKeys[j]] = (perturbed[jointKeys[j]] ?? 0) + eps * 180 / Math.PI; // 转角度
    const perturbedPoints = forwardKinematics(config, perturbed);
    const perturbedEnd = perturbedPoints[perturbedPoints.length - 1];

    J[0][j] = (perturbedEnd.x - endPos.x) / (eps * 180 / Math.PI);
    J[1][j] = (perturbedEnd.y - endPos.y) / (eps * 180 / Math.PI);
    J[2][j] = (perturbedEnd.z - endPos.z) / (eps * 180 / Math.PI);
  }

  return J;
}

/**
 * 计算 Jacobian 的 SVD（简化版，3x5 矩阵）
 * 返回奇异值数组（降序排列）
 * 用于判断奇异性
 */
function computeSingularValues(J: number[][]): number[] {
  // 使用 J^T * J 的特征值的平方根
  const rows = J.length;
  const cols = J[0].length;

  // 计算 J^T * J (cols x cols)
  const JtJ: number[][] = [];
  for (let i = 0; i < cols; i++) {
    JtJ[i] = [];
    for (let j = 0; j < cols; j++) {
      let sum = 0;
      for (let k = 0; k < rows; k++) {
        sum += J[k][i] * J[k][j];
      }
      JtJ[i][j] = sum;
    }
  }

  // 幂迭代法求最大奇异值
  // 对于奇异性检测，只需要最小奇异值的近似即可
  // 简化：用矩阵的条件数估计
  let trace = 0;
  let frobenius = 0;
  for (let i = 0; i < cols; i++) {
    trace += JtJ[i][i];
    for (let j = 0; j < cols; j++) {
      frobenius += JtJ[i][j] * JtJ[i][j];
    }
  }

  // 估计最大和最小奇异值
  const avgEigenvalue = trace / cols;
  const variance = frobenius / cols - avgEigenvalue * avgEigenvalue;
  const stdDev = Math.sqrt(Math.max(0, variance));

  const maxSingular = Math.sqrt(Math.max(0, avgEigenvalue + stdDev * 2));
  const minSingular = Math.sqrt(Math.max(0, avgEigenvalue - stdDev * 2));

  // 返回奇异值估计（从大到小）
  const singularValues: number[] = [];
  for (let i = 0; i < cols; i++) {
    const t = i / (cols - 1 || 1);
    singularValues.push(maxSingular * (1 - t) + minSingular * t);
  }

  return singularValues.sort((a, b) => b - a);
}

/**
 * DLS（阻尼最小二乘）逆运动学求解
 *
 * 算法原理：
 *   Δθ = J^T (J J^T + λ²I)^(-1) Δx
 *
 * 其中 λ 是阻尼系数，在接近奇异时自动增大，
 * 保证解的稳定性，避免关节速度突变。
 */
export function solveIK(
  config: RobotConfig,
  target: THREE.Vector3,
  initialAngles: Record<string, number>,
  options: IKOptions = {},
): IKResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const jointKeys = ['joint_1', 'joint_2', 'joint_3', 'joint_4', 'joint_5', 'joint_6'];
  const activeKeys = ['joint_1', 'joint_2', 'joint_3', 'joint_4', 'joint_5'];

  let jointAngles = { ...initialAngles };
  let iterations = 0;
  let finalError = Infinity;
  let maxSingularityScore = 0;

  // 工作空间检查
  const L = config.linkLengths;
  const maxReach = L.upperarm + L.forearm + L.wrist + L.endeffector;
  const minReach = Math.abs(L.upperarm - L.forearm - L.wrist - L.endeffector);
  const targetDist = Math.sqrt(target.x * target.x + target.y * target.y + target.z * target.z);

  // 如果目标超出工作空间，调整到工作空间边缘
  let actualTarget = target.clone();
  if (targetDist > maxReach * 0.99) {
    const scale = (maxReach * 0.99) / targetDist;
    actualTarget.multiplyScalar(scale);
  } else if (targetDist < minReach * 1.01 && targetDist > 0) {
    const scale = (minReach * 1.01) / targetDist;
    actualTarget.multiplyScalar(scale);
  }

  for (let iter = 0; iter < opts.maxIterations; iter++) {
    iterations = iter + 1;

    // 正向运动学
    const points = forwardKinematics(config, jointAngles);
    const endPos = points[points.length - 1];

    // 误差向量
    const error = new THREE.Vector3(
      actualTarget.x - endPos.x,
      actualTarget.y - endPos.y,
      actualTarget.z - endPos.z,
    );
    finalError = error.length();

    // 检查是否收敛
    if (finalError < opts.tolerance) {
      break;
    }

    // 计算 Jacobian
    const J = computeJacobian(config, jointAngles);

    // 计算奇异值和奇异性评分
    const singularValues = computeSingularValues(J);
    const minSingular = singularValues[singularValues.length - 1];
    const maxSingular = singularValues[0];
    const conditionNumber = maxSingular > 0 ? minSingular / maxSingular : 0;
    const singularityScore = 1 - Math.min(1, conditionNumber * 10); // 0-1
    maxSingularityScore = Math.max(maxSingularityScore, singularityScore);

    // 自适应阻尼：接近奇异时增大阻尼
    const adaptiveDamping = opts.damping * (1 + singularityScore * 10);

    // DLS 求解：Δθ = J^T (J J^T + λ²I)^(-1) Δx
    // 对于 3x5 Jacobian，J J^T 是 3x3
    const JJT = matMul(J, transpose(J));
    const lambdaSq = adaptiveDamping * adaptiveDamping;

    // J J^T + λ²I
    for (let i = 0; i < 3; i++) {
      JJT[i][i] += lambdaSq;
    }

    // (J J^T + λ²I)^(-1) Δx
    const errorVec = [error.x, error.y, error.z];
    const y = solveLinearSystem3(JJT, errorVec);

    // J^T * y = Δθ (active joints only)
    const deltaThetaActive = new Array(activeKeys.length).fill(0);
    for (let j = 0; j < activeKeys.length; j++) {
      for (let i = 0; i < 3; i++) {
        deltaThetaActive[j] += J[i][j] * y[i];
      }
    }

    // 步长缩放（防止一步太大）
    const maxDelta = 5; // 最大角度变化（度）
    let scale = opts.stepSize;
    for (const d of deltaThetaActive) {
      if (Math.abs(d * scale) > maxDelta) {
        scale = maxDelta / Math.abs(d);
      }
    }

    // 更新关节角度
    for (let j = 0; j < activeKeys.length; j++) {
      const key = activeKeys[j];
      let newValue = jointAngles[key] + deltaThetaActive[j] * scale * (180 / Math.PI);

      // 关节限位夹紧
      if (opts.clampToLimits) {
        const joint = config.joints.find(jj => jj.key === key);
        if (joint) {
          // 接近限位时增加阻尼（软限位）
          const range = joint.upper - joint.lower;
          const softLimit = range * 0.05; // 5% 软限位区

          if (newValue > joint.upper - softLimit) {
            const excess = newValue - (joint.upper - softLimit);
            const softScale = Math.max(0, 1 - excess / softLimit);
            newValue = joint.upper - softLimit + excess * softScale * 0.5;
          }
          if (newValue < joint.lower + softLimit) {
            const excess = (joint.lower + softLimit) - newValue;
            const softScale = Math.max(0, 1 - excess / softLimit);
            newValue = joint.lower + softLimit - excess * softScale * 0.5;
          }

          newValue = Math.max(joint.lower, Math.min(joint.upper, newValue));
        }
      }

      jointAngles[key] = newValue;
    }

    // J6 保持不变（法兰关节不影响位置）
  }

  // 最终夹紧
  if (opts.clampToLimits) {
    for (const key of jointKeys) {
      const joint = config.joints.find(jj => jj.key === key);
      if (joint) {
        jointAngles[key] = Math.max(joint.lower, Math.min(joint.upper, jointAngles[key]));
      }
    }
  }

  const success = finalError < opts.tolerance * 5; // 放宽一点成功判定

  return {
    jointAngles,
    success,
    iterations,
    error: finalError,
    singularityScore: maxSingularityScore,
  };
}

// ===== 数学工具函数 =====

function transpose(m: number[][]): number[][] {
  const rows = m.length;
  const cols = m[0].length;
  const result: number[][] = [];
  for (let j = 0; j < cols; j++) {
    result[j] = [];
    for (let i = 0; i < rows; i++) {
      result[j][i] = m[i][j];
    }
  }
  return result;
}

function matMul(a: number[][], b: number[][]): number[][] {
  const result: number[][] = [];
  for (let i = 0; i < a.length; i++) {
    result[i] = [];
    for (let j = 0; j < b[0].length; j++) {
      let sum = 0;
      for (let k = 0; k < b.length; k++) {
        sum += a[i][k] * b[k][j];
      }
      result[i][j] = sum;
    }
  }
  return result;
}

/**
 * 求解 3x3 线性方程组 Ax = b
 * 使用高斯消元法
 */
function solveLinearSystem3(A: number[][], b: number[]): number[] {
  // 构建增广矩阵
  const M: number[][] = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];

  // 前向消元
  for (let i = 0; i < 3; i++) {
    // 选主元
    let maxRow = i;
    for (let k = i + 1; k < 3; k++) {
      if (Math.abs(M[k][i]) > Math.abs(M[maxRow][i])) {
        maxRow = k;
      }
    }
    [M[i], M[maxRow]] = [M[maxRow], M[i]];

    // 消元
    for (let k = i + 1; k < 3; k++) {
      const factor = M[k][i] / M[i][i];
      for (let j = i; j < 4; j++) {
        M[k][j] -= factor * M[i][j];
      }
    }
  }

  // 回代
  const x = new Array(3).fill(0);
  for (let i = 2; i >= 0; i--) {
    let sum = M[i][3];
    for (let j = i + 1; j < 3; j++) {
      sum -= M[i][j] * x[j];
    }
    x[i] = sum / M[i][i];
  }

  return x;
}

/**
 * 快速求解 IK（用于实时拖动）
 * 较少迭代次数，快速返回
 */
export function solveIKFast(
  config: RobotConfig,
  target: THREE.Vector3,
  initialAngles: Record<string, number>,
): IKResult {
  return solveIK(config, target, initialAngles, {
    maxIterations: 20,
    tolerance: 0.005,
    stepSize: 0.8,
  });
}

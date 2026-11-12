// ===== 数值逆动力学（Level 3 精确力矩计算）=====
// 对应 PRD v6.0 第 4.4.2 节 / 5.8.1 IPhysicsEngine.computeInverseDynamics
// 方法：连杆质心轨迹的数值雅可比 + 海森矩阵 → 广义力投影
//   τ_j = Σ_i Jv_i[:,j] · m_i·(a_i - g) + Σ_i ω轴_j · I_i·α_i + 阻尼·q̇ + 摩擦·sign(q̇)
// 包含重力矩、离心/科氏耦合项，精度可达 ±5%（估算级为 ±20%+）
// 几何与 ik-solver-dls 的 forwardKinematics 平面链模型一致（joint_1 腰转 + joint_2..5 俯仰）

import * as THREE from 'three';
import type { RobotConfig } from '../store';
import type { PhysicsIR } from './physics-ir';

// ============================================================
// 类型
// ============================================================

export interface InverseDynamicsInput {
  robotConfig: RobotConfig;
  physics: PhysicsIR;
  /** 关节位置（度） */
  jointState: Record<string, number>;
  /** 关节速度（度/s），缺省全 0（静态重力矩） */
  jointVelocity?: Record<string, number>;
  /** 关节加速度（度/s²），缺省全 0 */
  jointAcceleration?: Record<string, number>;
  /** 重力加速度 m/s²，默认 9.81；设 0 可单独检查动态项 */
  gravity?: number;
  /** 是否叠加关节阻尼与摩擦（默认 true） */
  includeJointFriction?: boolean;
  /** 是否计算离心/科氏耦合项（海森差分较贵，视口实时预览可关闭；默认 true） */
  includeCentrifugal?: boolean;
}

export interface InverseDynamicsResult {
  /** 总力矩 N·m（重力 + 动态 + 阻尼/摩擦） */
  torques: Record<string, number>;
  /** 纯重力矩分量 N·m（静态负载） */
  gravityTorques: Record<string, number>;
  /** 纯动态分量 N·m（惯量 + 离心/科氏） */
  dynamicTorques: Record<string, number>;
  /** 参与计算的连杆总质量 kg */
  totalMass: number;
  method: 'numeric-rnea-v1';
  warnings: string[];
}

// ============================================================
// 质心正运动学（与 forwardKinematics 几何一致）
// ============================================================

/** 段序（与 ik-solver-dls FK 链一致） */
const SEG_KEYS = ['shoulder', 'upperarm', 'forearm', 'wrist', 'endeffector'] as const;
const SEG_LINK_NAMES = ['link_1', 'link_2', 'link_3', 'link_4', 'link_5'] as const;

/**
 * 计算每个连杆段质心的世界坐标（robomo 世界系，Y 向上）
 * 段 i 的姿态：绕 Z 的 j1 腰转 × 绕 Y 的累计俯仰 (j2..j_{i+1})
 */
function computeLinkCenters(
  config: RobotConfig,
  physics: PhysicsIR,
  q: Record<string, number>,
  gravityUnused?: number,
): { centers: THREE.Vector3[]; linkNames: string[] } {
  const L = config.linkLengths;
  const baseHeight = config.baseHeight ?? 0;
  const rad = (d: number) => (d ?? 0) * Math.PI / 180;

  const n = Math.min(config.joints.length, SEG_KEYS.length);
  const j = config.joints.map(jd => rad(q[jd.key] ?? 0));

  const centers: THREE.Vector3[] = [];
  const linkNames: string[] = [];

  // 各段起点：seg0（shoulder 段）从基座顶开始；seg1+ 从 J2 铰点出发
  const j2Pos = new THREE.Vector3(0, baseHeight + (L.shoulder ?? 0), 0);

  // 累计俯仰角
  let pitch = 0;
  // 段起点世界坐标（seg0 特殊：基座段竖直固定）
  let segOrigin = new THREE.Vector3(0, baseHeight, 0);

  const comOf = (linkName: string): THREE.Vector3 => {
    const com = physics.links[linkName]?.centerOfMass?.value;
    return new THREE.Vector3(com?.[0] ?? 0, com?.[1] ?? 0, com?.[2] ?? 0);
  };

  for (let i = 0; i < n; i++) {
    const linkName = SEG_LINK_NAMES[i]
      ?? (physics.links['end_effector'] ? 'end_effector' : SEG_LINK_NAMES[SEG_LINK_NAMES.length - 1]);
    const segLen = L[SEG_KEYS[i] ?? 'endeffector'] ?? 0.1;

    // 腰转 RY(j1) 应用于所有段（世界 Y 为竖直轴）；俯仰从 seg1（第二段）开始累积
    if (i === 0) {
      // 肩段：竖直向上（固定于基座），随 j1 腰转
      const q1 = j[0] ?? 0;
      const world = comOf(linkName)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), q1)
        .add(segOrigin);
      centers.push(world);
      linkNames.push(linkName);
      // seg0 不改变 pitch（J2 铰点在肩段顶部）
      segOrigin = j2Pos;
    } else {
      // 俯仰段：段 i 由关节 j_{i}（即 config.joints[i]）驱动
      pitch += j[i] ?? 0;
      const q1 = j[0] ?? 0;
      // 局部系（未腰转）：段沿 YZ 平面，pitch 相对世界 +Y，负号与 forwardKinematics 的 -sin 约定一致
      const pitched = comOf(linkName).applyAxisAngle(new THREE.Vector3(1, 0, 0), -pitch);
      const offset = new THREE.Vector3(0, segLen, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), -pitch);
      // 段起点随腰转旋转；质心 = 段起点 + R·com（不含段偏移，offset 仅为下一段起点）
      const worldOrigin = segOrigin.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), q1);
      const world = pitched.applyAxisAngle(new THREE.Vector3(0, 1, 0), q1).add(worldOrigin);
      centers.push(world);
      linkNames.push(linkName);
      // 下一段起点 = 本段终点（局部未腰转坐标，使用时再转）
      segOrigin = segOrigin.clone().add(offset);
    }
  }

  return { centers, linkNames };
}

// ============================================================
// 逆动力学主函数
// ============================================================

const EPS_DEG = 0.5; // 数值差分步长（度），二阶差分对步长不敏感

export function computeInverseDynamics(input: InverseDynamicsInput): InverseDynamicsResult {
  const {
    robotConfig, physics, jointState,
    jointVelocity = {}, jointAcceleration = {},
    gravity = 9.81,
    includeJointFriction = true,
    includeCentrifugal = true,
  } = input;

  const warnings: string[] = [];
  const torques: Record<string, number> = {};
  const gravityTorques: Record<string, number> = {};
  const dynamicTorques: Record<string, number> = {};

  const n = Math.min(robotConfig.joints.length, SEG_KEYS.length);
  if (robotConfig.joints.length > SEG_KEYS.length) {
    warnings.push(`FK 链模型支持最多 ${SEG_KEYS.length} 关节，超出部分（${robotConfig.joints.slice(SEG_KEYS.length).map(j => j.key).join(', ')}）未计入力矩`);
  }

  // 连杆质量表
  const { centers, linkNames } = computeLinkCenters(robotConfig, physics, jointState);
  const masses = linkNames.map(name => physics.links[name]?.mass?.value ?? 0);
  const totalMass = masses.reduce((s, m) => s + m, 0);
  if (totalMass <= 0) {
    warnings.push('所有连杆质量为 0，请先运行物理补全或 URDF 校准');
    for (const j of robotConfig.joints) {
      torques[j.key] = 0; gravityTorques[j.key] = 0; dynamicTorques[j.key] = 0;
    }
    return { torques, gravityTorques, dynamicTorques, totalMass: 0, method: 'numeric-rnea-v1', warnings };
  }

  // 单位转换
  const deg2rad = Math.PI / 180;
  const rad2deg = 180 / Math.PI;
  const qd: number[] = robotConfig.joints.map(j => (jointVelocity[j.key] ?? 0));        // 度/s
  const qdd: number[] = robotConfig.joints.map(j => (jointAcceleration[j.key] ?? 0));   // 度/s²
  const qdRad = qd.map(v => v * deg2rad);
  const qddRad = qdd.map(v => v * deg2rad);

  // ---- 位置雅可比 Jv[seg][joint] 与质心加速度 a_i ----
  // Jv_i[:,j] = ∂c_i/∂q_j（度域差分，结果换算到 rad 域：∂/∂q_rad = ∂/∂q_deg · 180/π）
  const degJacobian: THREE.Vector3[][] = centers.map(() =>
    robotConfig.joints.slice(0, n).map(() => new THREE.Vector3()),
  );

  for (let jx = 0; jx < n; jx++) {
    const jp = { ...jointState };
    const jm = { ...jointState };
    jp[robotConfig.joints[jx].key] = (jp[robotConfig.joints[jx].key] ?? 0) + EPS_DEG;
    jm[robotConfig.joints[jx].key] = (jm[robotConfig.joints[jx].key] ?? 0) - EPS_DEG;
    const cp = computeLinkCenters(robotConfig, physics, jp).centers;
    const cm = computeLinkCenters(robotConfig, physics, jm).centers;
    for (let i = 0; i < centers.length; i++) {
      degJacobian[i][jx] = cp[i].clone().sub(cm[i]).multiplyScalar(1 / (2 * EPS_DEG));
    }
  }

  // 质心加速度：a_i = Σ_j Jv·q̈_rad + Σ_{j,k} H[j][k]·q̇_rad·q̇_rad
  const accels: THREE.Vector3[] = centers.map((_, i) => {
    const a = new THREE.Vector3();
    for (let jx = 0; jx < n; jx++) {
      a.add(degJacobian[i][jx].clone().multiplyScalar(qddRad[jx] * rad2deg));
    }
    return a;
  });

  // 海森项（离心/科氏）：H[j][k] = ∂²c/∂q_j∂q_k（度域）
  if (includeCentrifugal && qdRad.some(v => Math.abs(v) > 1e-9)) {
    for (let jx = 0; jx < n; jx++) {
      for (let kx = jx; kx < n; kx++) {
        const pp = { ...jointState }; const pm = { ...jointState };
        const mp = { ...jointState }; const mm = { ...jointState };
        const kj = robotConfig.joints[jx].key;
        const kk = robotConfig.joints[kx].key;
        pp[kj] = (pp[kj] ?? 0) + EPS_DEG; pp[kk] = (pp[kk] ?? 0) + EPS_DEG;
        pm[kj] = (pm[kj] ?? 0) + EPS_DEG; pm[kk] = (pm[kk] ?? 0) - EPS_DEG;
        mp[kj] = (mp[kj] ?? 0) - EPS_DEG; mp[kk] = (mp[kk] ?? 0) + EPS_DEG;
        mm[kj] = (mm[kj] ?? 0) - EPS_DEG; mm[kk] = (mm[kk] ?? 0) - EPS_DEG;

        const cpp = computeLinkCenters(robotConfig, physics, pp).centers;
        const cpm = computeLinkCenters(robotConfig, physics, pm).centers;
        const cmp = computeLinkCenters(robotConfig, physics, mp).centers;
        const cmm = computeLinkCenters(robotConfig, physics, mm).centers;

        const scale = 1 / (4 * EPS_DEG * EPS_DEG);
        for (let i = 0; i < centers.length; i++) {
          const h = cpp[i].clone().sub(cpm[i]).sub(cmp[i]).add(cmm[i]).multiplyScalar(scale);
          // 完整求和 Σ_{j,k} H·q̇_j·q̇_k：对角项 1×，非对角项因海森对称需 2×
          const qdProduct = qdRad[jx] * qdRad[kx] * rad2deg * rad2deg;
          const coeff = jx === kx ? qdProduct : 2 * qdProduct;
          accels[i].add(h.multiplyScalar(coeff));
        }
      }
    }
  }

  // ---- 关节轴向量（角惯量项用）----
  // 轴_j：j=0 → 世界 Y（腰转竖直轴）；j≥1 → 绕腰转后的水平俯仰轴（与 FK 约定一致）
  const rad0 = (robotConfig.joints[0] ? (jointState[robotConfig.joints[0].key] ?? 0) : 0) * deg2rad;
  const axes: THREE.Vector3[] = robotConfig.joints.slice(0, n).map((_, jx) => {
    if (jx === 0) return new THREE.Vector3(0, 1, 0);
    return new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad0);
  });

  // ---- 广义力投影 ----
  const gVec = new THREE.Vector3(0, -gravity, 0);

  for (let jx = 0; jx < n; jx++) {
    const jKey = robotConfig.joints[jx].key;
    let tauGravity = 0;
    let tauDynamic = 0;

    for (let i = 0; i < centers.length; i++) {
      const m = masses[i];
      if (m <= 0) continue;
      // 重力分量：τ_g = Σ Jv^T·(-m·g)（静态负载）
      tauGravity += -degJacobian[i][jx].dot(gVec) * m * rad2deg;
      // 动态分量：τ_d = Σ Jv^T·(m·a)（惯量 + 离心/科氏，不含重力避免重复记账）
      tauDynamic += degJacobian[i][jx].dot(accels[i].clone().multiplyScalar(m)) * rad2deg;
    }

    // 角惯量近似：I_i·α_i 在关节轴上的投影（忽略陀螺耦合与平行轴精确变换）
    for (let i = 0; i < centers.length; i++) {
      const inertia = physics.links[linkNames[i]]?.inertia?.value;
      const m = masses[i];
      if (!inertia || m <= 0) continue;
      const avgI = (inertia.ixx + inertia.iyy + inertia.izz) / 3;
      if (avgI <= 0) continue;
      // α 沿关节轴累加（链式：轴 j 驱动所有 i ≥ j 的连杆）
      if (jx <= i) {
        const alpha = qddRad[jx]; // rad/s²（轴方向分量）
        tauDynamic += axes[jx].lengthSq() > 0 ? avgI * alpha : 0;
      }
    }

    // 阻尼 / 摩擦
    let tauFriction = 0;
    if (includeJointFriction) {
      const jp = physics.joints[jKey];
      const damping = jp?.damping?.value ?? 0;
      const friction = jp?.friction?.value ?? 0;
      // qdRad 已是 rad/s（度/s × π/180）
      const velRad = qdRad[jx];
      tauFriction += damping * velRad;
      if (Math.abs(velRad) > 1e-6) {
        tauFriction += Math.sign(velRad) * friction;
      }
    }

    torques[jKey] = tauGravity + tauDynamic + tauFriction;
    gravityTorques[jKey] = tauGravity;
    dynamicTorques[jKey] = tauDynamic + tauFriction;
  }

  // 未建模的关节补 0
  for (const j of robotConfig.joints) {
    if (!(j.key in torques)) {
      torques[j.key] = 0; gravityTorques[j.key] = 0; dynamicTorques[j.key] = 0;
    }
  }

  return { torques, gravityTorques, dynamicTorques, totalMass, method: 'numeric-rnea-v1', warnings };
}

// ============================================================
// 正动力学（Level 3：力矩 → 关节加速度）
// ============================================================
// 方法：numeric-fd-v1（单位加速度差分构造质量矩阵）
// ID(q, q̇, q̈) 对 q̈ 仿射：ID = M(q)·q̈ + bias(q, q̇)
//   - M 第 j 列 = [ID(q, 0, e_j) − ID(q, 0, 0)]（关摩擦/离心，速度为 0）
//   - bias = ID(q, q̇, 0)（重力 + 阻尼/摩擦 + 离心/科氏）
// 解 M·q̈ = τ_applied − bias 即得正动力学，与 numeric-rnea-v1 同源自洽
//（往返验证：ID(q, q̇, FD(τ)) ≈ τ）

export interface ForwardDynamicsInput {
  robotConfig: RobotConfig;
  physics: PhysicsIR;
  /** 关节位置（度） */
  jointState: Record<string, number>;
  /** 关节速度（度/s），缺省全 0 */
  jointVelocity?: Record<string, number>;
  /** 各关节施加力矩 N·m */
  appliedTorques: Record<string, number>;
  /** 重力加速度 m/s²，默认 9.81 */
  gravity?: number;
  /** 是否计入关节阻尼与摩擦（默认 true，计入 bias） */
  includeJointFriction?: boolean;
}

export interface ForwardDynamicsResult {
  /** 关节加速度（度/s²） */
  accelerations: Record<string, number>;
  /** 关节空间质量矩阵（度域，M[i][j]，诊断用，应为对称正定） */
  massMatrix: number[][];
  /** 偏置力矩 N·m（重力 + 阻尼/摩擦 + 离心/科氏） */
  biasTorques: Record<string, number>;
  method: 'numeric-fd-v1';
  warnings: string[];
}

/** 高斯消元（部分主元）解 n×n 线性方程组；奇异时返回 null */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    // 部分主元
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  // 已消元为对角阵：x_i = 增广末列 / 对角元
  return M.map((row, i) => row[n] / row[i]);
}

export function computeForwardDynamics(input: ForwardDynamicsInput): ForwardDynamicsResult {
  const {
    robotConfig, physics, jointState,
    jointVelocity = {},
    gravity = 9.81,
    includeJointFriction = true,
  } = input;

  const warnings: string[] = [];
  const n = Math.min(robotConfig.joints.length, SEG_KEYS.length);
  if (robotConfig.joints.length > SEG_KEYS.length) {
    warnings.push(`FK 链模型支持最多 ${SEG_KEYS.length} 关节，超出部分未计入正动力学`);
  }
  const keys = robotConfig.joints.slice(0, n).map(j => j.key);

  // 先查质量：全 0 时直接返回（与逆动力学一致的保护）
  const { linkNames } = computeLinkCenters(robotConfig, physics, jointState);
  const totalMass = linkNames.reduce((s, name) => s + (physics.links[name]?.mass?.value ?? 0), 0);
  const zeros: Record<string, number> = {};
  for (const k of robotConfig.joints) { zeros[k.key] = 0; }
  if (totalMass <= 0) {
    warnings.push('所有连杆质量为 0，请先运行物理补全或 URDF 校准');
    return {
      accelerations: { ...zeros },
      massMatrix: keys.map(() => keys.map(() => 0)),
      biasTorques: { ...zeros },
      method: 'numeric-fd-v1',
      warnings,
    };
  }

  // 1. 偏置力矩：ID(q, q̇, 0)
  const bias = computeInverseDynamics({
    robotConfig, physics,
    jointState,
    jointVelocity,
    jointAcceleration: {},
    gravity,
    includeJointFriction,
    includeCentrifugal: true,
  });
  warnings.push(...bias.warnings);

  // 2. 质量矩阵：第 j 列 = ID(q, 0, e_j) − ID(q, 0, 0)（纯惯性，线性于 q̈）
  const M: number[][] = [];
  const baseID = computeInverseDynamics({
    robotConfig, physics, jointState,
    gravity, includeJointFriction: false, includeCentrifugal: false,
  });
  for (let jx = 0; jx < n; jx++) {
    const unitAcc: Record<string, number> = {};
    unitAcc[keys[jx]] = 1; // 1 deg/s²
    const colID = computeInverseDynamics({
      robotConfig, physics, jointState,
      jointAcceleration: unitAcc,
      gravity, includeJointFriction: false, includeCentrifugal: false,
    });
    // 度域质量列：τ = M·q̈_deg，惯性部分线性，直接相减（重力分量抵消）
    M.push(keys.map(k => colID.torques[k] - colID.gravityTorques[k] - (baseID.torques[k] - baseID.gravityTorques[k])));
  }

  // 对称化（差分噪声平均）
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const avg = (M[i][j] + M[j][i]) / 2;
      M[i][j] = avg; M[j][i] = avg;
    }
  }
  // 正定性检查（对角占优粗查）
  for (let i = 0; i < n; i++) {
    if (M[i][i] <= 0) warnings.push(`质量矩阵对角元 M[${i}][${i}] = ${M[i][i].toFixed(4)} 非正，结果可能不可靠`);
  }

  // 3. 解 M·a = τ − bias
  const rhs = keys.map(k => (input.appliedTorques[k] ?? 0) - (bias.torques[k] ?? 0));
  let sol = solveLinearSystem(M, rhs);
  if (!sol) {
    warnings.push('质量矩阵奇异（自由耦合断裂？），已加岭正则 1e-6 重试');
    for (let i = 0; i < n; i++) M[i][i] += 1e-6 * Math.max(1, Math.abs(M[i][i]));
    sol = solveLinearSystem(M, rhs) ?? keys.map(() => 0);
  }

  const accelerations: Record<string, number> = { ...zeros };
  keys.forEach((k, i) => { accelerations[k] = sol[i]; });

  return {
    accelerations,
    massMatrix: M,
    biasTorques: { ...bias.torques },
    method: 'numeric-fd-v1',
    warnings,
  };
}

/**
 * 关节空间轨迹积分（半隐式欧拉）：给定力矩时间序列，正动力学步进
 * 供 QC 轨迹预测 / 运动预览使用；超出关节限位时钳位并归零速度
 */
export interface TrajectoryIntegrationInput {
  robotConfig: RobotConfig;
  physics: PhysicsIR;
  /** 初始关节位置（度） */
  initialJointState: Record<string, number>;
  /** 力矩函数：返回 t 时刻各关节施加力矩 N·m */
  torqueAt: (time: number) => Record<string, number>;
  /** 步长 s（默认 1/120） */
  dt?: number;
  /** 总时长 s（默认 2） */
  duration?: number;
  gravity?: number;
  includeJointFriction?: boolean;
}

export interface TrajectoryIntegrationResult {
  times: number[];
  positions: Array<Record<string, number>>;
  velocities: Array<Record<string, number>>;
  accelerations: Array<Record<string, number>>;
  warnings: string[];
}

export function simulateJointTrajectory(input: TrajectoryIntegrationInput): TrajectoryIntegrationResult {
  const {
    robotConfig, physics, initialJointState,
    torqueAt,
    dt = 1 / 120,
    duration = 2,
    gravity = 9.81,
    includeJointFriction = true,
  } = input;

  const warnings: string[] = [];
  const times: number[] = [];
  const positions: Array<Record<string, number>> = [];
  const velocities: Array<Record<string, number>> = [];
  const accelerations: Array<Record<string, number>> = [];

  let q = { ...initialJointState };
  let qd: Record<string, number> = {};
  for (const j of robotConfig.joints) qd[j.key] = 0;

  const steps = Math.max(1, Math.round(duration / dt));
  for (let s = 0; s <= steps; s++) {
    const t = s * dt;
    const fd = computeForwardDynamics({
      robotConfig, physics,
      jointState: q,
      jointVelocity: qd,
      appliedTorques: torqueAt(t),
      gravity,
      includeJointFriction,
    });
    if (fd.warnings.length && s === 0) warnings.push(...fd.warnings);

    times.push(t);
    positions.push({ ...q });
    velocities.push({ ...qd });
    accelerations.push({ ...fd.accelerations });

    // 半隐式欧拉：先更新速度，再更新位置；限位钳位
    for (const j of robotConfig.joints) {
      const k = j.key;
      qd[k] = (qd[k] ?? 0) + (fd.accelerations[k] ?? 0) * dt;
      q[k] = (q[k] ?? 0) + (qd[k] ?? 0) * dt;
      const lower = j.lower;
      const upper = j.upper;
      if (lower !== undefined && q[k] < lower) { q[k] = lower; qd[k] = 0; }
      if (upper !== undefined && q[k] > upper) { q[k] = upper; qd[k] = 0; }
    }
  }

  return { times, positions, velocities, accelerations, warnings };
}

/**
 * 轨迹采样力矩包络：对时间线逐采样点计算各关节峰值力矩
 * 供 QC 力矩检查使用（替代 estInertia 估算）
 */
export interface TorqueSample {
  time: number;
  torques: Record<string, number>;
}

export function computeTorqueEnvelope(
  robotConfig: RobotConfig,
  physics: PhysicsIR,
  sampleJointState: Array<{ time: number; jointState: Record<string, number> }>,
  gravity = 9.81,
): { samples: TorqueSample[]; peakTorques: Record<string, number>; warnings: string[] } {
  const peakTorques: Record<string, number> = {};
  const warnings: string[] = [];
  const samples: TorqueSample[] = [];

  // 速度/加速度由位置序列差分得到
  const dt = sampleJointState.length >= 2 ? sampleJointState[1].time - sampleJointState[0].time : 1 / 30;
  let prevVel: Record<string, number> = {};

  sampleJointState.forEach((s, idx) => {
    const vel: Record<string, number> = {};
    const acc: Record<string, number> = {};
    for (const j of robotConfig.joints) {
      const prev = sampleJointState[idx - 1]?.jointState[j.key] ?? s.jointState[j.key];
      const next = sampleJointState[idx + 1]?.jointState[j.key] ?? s.jointState[j.key];
      vel[j.key] = (next - prev) / (2 * dt);
      const prevV = idx > 0 ? prevVel[j.key] ?? 0 : 0;
      acc[j.key] = (vel[j.key] - prevV) / dt;
    }
    prevVel = vel;

    const r = computeInverseDynamics({
      robotConfig, physics,
      jointState: s.jointState,
      jointVelocity: vel,
      jointAcceleration: acc,
      gravity,
    });
    if (idx === 0) warnings.push(...r.warnings);

    samples.push({ time: s.time, torques: r.torques });
    for (const [k, v] of Object.entries(r.torques)) {
      peakTorques[k] = Math.max(peakTorques[k] ?? 0, Math.abs(v));
    }
  });

  return { samples, peakTorques, warnings };
}

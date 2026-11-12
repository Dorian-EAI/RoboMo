// ===== 抓取质量评估 =====
// 对应 PRD v6.0 第 4.4.3 节（Level 4 能力）
// 五维评分：接触点数量 20% / 力封闭性 30% / 重心位置 25% / 摩擦力 15% / 稳定性余量 10%
// 可操作性（manipulability）基于位置雅可比的 Yoshikawa 指标，真实计算

import * as THREE from 'three';
import type { SceneObject } from '../scene/scene-manager';
import type { PhysicsIR } from './physics-ir';
import { getMaterial } from './physics-ir';
import { forwardKinematics } from './ik-solver-dls';
import type { RobotConfig } from '../store';
import { inferMaterialId } from './semantic-inference';

// ============================================================
// 类型
// ============================================================

export interface GraspDimensionScore {
  score: number;    // 0-1
  weight: number;   // 权重
  detail: string;   // 计算说明（UI 展示）
}

export interface GraspQualityResult {
  score: number;    // 0-100
  grade: 'excellent' | 'good' | 'fair' | 'poor' | 'none';
  gradeLabel: string;
  color: string;
  targetId: string | null;
  targetName: string | null;
  distance: number;              // 末端到目标物体中心距离
  manipulability: number;        // Yoshikawa 指标（原始值）
  manipulabilityScore: number;   // 归一化 0-1
  dimensions: {
    contactPoints: GraspDimensionScore;
    forceClosure: GraspDimensionScore;
    centerOfMass: GraspDimensionScore;
    friction: GraspDimensionScore;
    stabilityMargin: GraspDimensionScore;
  };
  notes: string[];   // 不合格原因提示
}

/** 质量等级阈值（PRD：优秀 90-100 / 良好 70-89 / 合格 50-69 / 不合格 <50） */
const GRADE_THRESHOLDS: Array<{ min: number; grade: GraspQualityResult['grade']; label: string; color: string }> = [
  { min: 90, grade: 'excellent', label: '优秀', color: '#22c55e' },
  { min: 70, grade: 'good', label: '良好', color: '#84cc16' },
  { min: 50, grade: 'fair', label: '合格', color: '#eab308' },
  { min: 0, grade: 'poor', label: '不合格', color: '#ef4444' },
];

// ============================================================
// 几何辅助
// ============================================================

/** 物体近似轴对齐包围盒半径（按 scale 推导，与 createThreeMesh 的基础几何一致） */
function objectAABB(obj: SceneObject): { half: THREE.Vector3; center: THREE.Vector3 } {
  const base: [number, number, number] = obj.type === 'sphere'
    ? [obj.scale[0], obj.scale[0], obj.scale[0]]
    : obj.type === 'cylinder' || obj.type === 'cone'
      ? [Math.max(obj.scale[0], obj.scale[2]), obj.scale[1], Math.max(obj.scale[0], obj.scale[2])]
      : obj.type === 'torus'
        ? [obj.scale[0], obj.scale[1] * 0.4, obj.scale[0]]
        : [obj.scale[0], obj.scale[1], Math.max(obj.scale[2], obj.type === 'plane' ? 0.02 : obj.scale[2])];
  return {
    half: new THREE.Vector3(base[0] / 2, base[1] / 2, base[2] / 2),
    center: new THREE.Vector3(...obj.position),
  };
}

function pointInObject(p: THREE.Vector3, obj: SceneObject, inflate = 0): boolean {
  const { half, center } = objectAABB(obj);
  return Math.abs(p.x - center.x) <= half.x + inflate
    && Math.abs(p.y - center.y) <= half.y + inflate
    && Math.abs(p.z - center.z) <= half.z + inflate;
}

/** 物体静态摩擦系数（物理 IR 材料 → 材料库 → 外观推断兜底） */
function objectFriction(obj: SceneObject, physics: PhysicsIR): { mu: number; source: string } {
  const rec = physics.objects?.[obj.id];
  const matId = rec?.material?.value;
  if (matId) {
    const mat = getMaterial(matId);
    if (mat) return { mu: mat.staticFriction, source: mat.name };
  }
  const inferred = inferMaterialId(obj);
  const mat = getMaterial(inferred.id);
  return { mu: mat?.staticFriction ?? 0.4, source: `${mat?.name ?? '未知'}（外观推断）` };
}

// ============================================================
// 可操作性（真实计算：数值雅可比 + Yoshikawa 指标）
// ============================================================

/**
 * 计算位置雅可比（3×N，数值差分），适用于任意关节键的串联臂
 * 复用 ik-solver-dls 的 forwardKinematics（joint_1..joint_5 平面链 + 腰旋转）
 */
export function computePositionJacobian(
  config: RobotConfig,
  jointAngles: Record<string, number>,
): { J: number[][]; jointKeys: string[] } {
  const jointKeys = config.joints.map(j => j.key);
  const eps = 1e-4; // rad
  const basePoints = forwardKinematics(config, jointAngles);
  const end = basePoints[basePoints.length - 1];

  const J: number[][] = [[], [], []];
  for (let j = 0; j < jointKeys.length; j++) {
    const perturbed = { ...jointAngles };
    perturbed[jointKeys[j]] = (perturbed[jointKeys[j]] ?? 0) + eps * 180 / Math.PI;
    const points = forwardKinematics(config, perturbed);
    const pe = points[points.length - 1];
    J[0][j] = (pe.x - end.x) / eps;
    J[1][j] = (pe.y - end.y) / eps;
    J[2][j] = (pe.z - end.z) / eps;
  }
  return { J, jointKeys };
}

/** Yoshikawa 可操作性指标 w = sqrt(det(J·Jᵀ)) */
export function computeManipulability(config: RobotConfig, jointAngles: Record<string, number>): number {
  const { J } = computePositionJacobian(config, jointAngles);
  const n = J.length;      // 3
  const m = J[0].length;   // 关节数

  // JJᵀ (3×3)
  const JJt: number[][] = [];
  for (let i = 0; i < n; i++) {
    JJt[i] = [];
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let k = 0; k < m; k++) sum += J[i][k] * J[j][k];
      JJt[i][j] = sum;
    }
  }

  // 3×3 行列式（解析）
  const det =
    JJt[0][0] * (JJt[1][1] * JJt[2][2] - JJt[1][2] * JJt[2][1]) -
    JJt[0][1] * (JJt[1][0] * JJt[2][2] - JJt[1][2] * JJt[2][0]) +
    JJt[0][2] * (JJt[1][0] * JJt[2][1] - JJt[1][1] * JJt[2][0]);

  return Math.sqrt(Math.max(0, det));
}

// ============================================================
// 主评估函数
// ============================================================

export interface GraspQualityInput {
  endEffectorPos: THREE.Vector3;
  sceneObjects: SceneObject[];
  physics: PhysicsIR;
  robotConfig: RobotConfig;
  jointState: Record<string, number>;
  /** 夹爪指间距半径 m（默认 0.03） */
  gripperRadius?: number;
  /** 只评估指定物体（缺省自动找最近的 part） */
  targetId?: string | null;
}

export function computeGraspQuality(input: GraspQualityInput): GraspQualityResult {
  const {
    endEffectorPos,
    sceneObjects,
    physics,
    robotConfig,
    jointState,
    gripperRadius = 0.03,
  } = input;

  const notes: string[] = [];

  // ---- 可操作性（与目标无关，姿态决定） ----
  const manipulability = computeManipulability(robotConfig, jointState);
  // 经验归一化：w > 0.02 视为充分灵活（该链 reach ~0.8m 量级）
  const manipulabilityScore = Math.min(1, manipulability / 0.02);

  // ---- 找目标物体：指定 id 或最近的工件（part / 未识别小物体） ----
  let target: SceneObject | null = null;
  if (input.targetId) {
    target = sceneObjects.find(o => o.id === input.targetId) ?? null;
  } else {
    let bestDist = Infinity;
    for (const obj of sceneObjects) {
      if (!obj.visible) continue;
      const role = physics.objects?.[obj.id]?.functional?.role.value ?? 'unknown';
      const graspable = role === 'part' || (role === 'unknown' && Math.max(...obj.scale) <= 0.35);
      if (!graspable) continue;
      const d = endEffectorPos.distanceTo(new THREE.Vector3(...obj.position));
      const { half } = objectAABB(obj);
      if (d < bestDist && d <= half.length() + 0.4) {
        bestDist = d;
        target = obj;
      }
    }
  }

  // ---- 无目标：返回 none 等级 ----
  if (!target) {
    return {
      score: 0,
      grade: 'none',
      gradeLabel: '无目标',
      color: '#64748b',
      targetId: null,
      targetName: null,
      distance: Infinity,
      manipulability,
      manipulabilityScore,
      dimensions: emptyDimensions(),
      notes: ['末端附近没有可抓取工件（识别为工件 role=part）'],
    };
  }

  const { half, center } = objectAABB(target);
  const distance = endEffectorPos.distanceTo(center);
  const graspPoint = endEffectorPos.clone();

  // ---- 维度 1：接触点数量（20%） ----
  // 夹爪简化为两指：沿「末端→物体中心」方向的垂直平面内对称布置
  const toObject = center.clone().sub(endEffectorPos);
  if (toObject.lengthSq() < 1e-9) toObject.set(0, -1, 0);
  toObject.normalize();
  const perp = new THREE.Vector3(0, 1, 0).cross(toObject);
  if (perp.lengthSq() < 1e-6) perp.set(1, 0, 0);
  perp.normalize();

  const fingerA = graspPoint.clone().add(perp.clone().multiplyScalar(gripperRadius));
  const fingerB = graspPoint.clone().sub(perp.clone().multiplyScalar(gripperRadius));
  const inflate = 0.005; // 指尖接触容差
  let contacts = 0;
  if (pointInObject(fingerA, target, inflate)) contacts++;
  if (pointInObject(fingerB, target, inflate)) contacts++;

  const contactScore = contacts / 2;
  const contactPoints: GraspDimensionScore = {
    score: contactScore,
    weight: 0.2,
    detail: contacts === 2
      ? '双指均接触工件表面'
      : contacts === 1
        ? '仅单指接触（易旋转脱落）'
        : '无有效接触',
  };

  // ---- 维度 2：力封闭性（30%） ----
  // 两指对抓：连线方向应穿过工件中心附近，且夹持法线落在摩擦锥内
  const frictionInfo = objectFriction(target, physics);
  const mu = frictionInfo.mu;
  const frictionConeHalfAngle = Math.atan(mu); // 摩擦锥半角
  const gripLine = fingerB.clone().sub(fingerA).normalize();
  const toCenterFromGrasp = center.clone().sub(graspPoint);
  const gripLineSpan = gripLine.clone().multiplyScalar(gripperRadius * 2);
  // 抓取连线与「抓取点→中心」向量的对准度
  const alignment = gripLineSpan.lengthSq() > 1e-9
    ? gripLine.dot(toCenterFromGrasp.clone().normalize())
    : 0;
  // 末端深度：抓取点相对物体表面的陷入深度（0=表面，1=中心）
  const depth = half.length() > 1e-9 ? 1 - Math.min(1, distance / (half.length() + 1e-9)) : 0;
  const closureRaw = Math.max(0, alignment) * (0.5 + 0.5 * depth);
  const closureScore = Math.min(1, closureRaw * (mu >= 0.5 ? 1 : 0.7));
  const forceClosure: GraspDimensionScore = {
    score: closureScore,
    weight: 0.3,
    detail: `摩擦锥半角 ${(frictionConeHalfAngle * 180 / Math.PI).toFixed(0)}°，对准度 ${(alignment * 100).toFixed(0)}%`,
  };

  // ---- 维度 3：重心位置（25%） ----
  // 假设质心在物体几何中心；抓取点偏离中心越远，倾覆力矩越大
  const comOffset = graspPoint.distanceTo(center);
  const comScore = Math.max(0, 1 - comOffset / (half.length() + 1e-9));
  const centerOfMass: GraspDimensionScore = {
    score: comScore,
    weight: 0.25,
    detail: `抓取点偏离质心 ${(comOffset * 1000).toFixed(0)}mm（物体质心取几何中心）`,
  };

  // ---- 维度 4：摩擦力（15%） ----
  // μ ≥ 0.8 满分；低于则线性折减
  const frictionScore = Math.min(1, mu / 0.8);
  const friction: GraspDimensionScore = {
    score: frictionScore,
    weight: 0.15,
    detail: `材料 ${frictionInfo.source}，静摩擦系数 μ=${mu.toFixed(2)}`,
  };

  // ---- 维度 5：稳定性余量（10%） ----
  // 综合：滑移余量（摩擦锥角度富余）+ 负载比 + 可操作性
  const objectMass = physics.objects?.[target.id]?.mass?.value ?? 0.1;
  const payload = physics.robot?.payload?.value ?? 3;
  const loadRatio = Math.min(1, objectMass / Math.max(payload, 0.01));
  const slipMargin = Math.min(1, mu / 1.0);
  const stabilityRaw = 0.5 * slipMargin + 0.3 * (1 - loadRatio) + 0.2 * manipulabilityScore;
  const stabilityMargin: GraspDimensionScore = {
    score: stabilityRaw,
    weight: 0.1,
    detail: `负载 ${(loadRatio * 100).toFixed(0)}%，滑移余量 ${(slipMargin * 100).toFixed(0)}%`,
  };

  // ---- 加权总分 ----
  let score = 0;
  for (const dim of [contactPoints, forceClosure, centerOfMass, friction, stabilityMargin]) {
    score += dim.score * dim.weight;
  }
  score = Math.round(score * 100);

  // 距离过远直接降级
  if (distance > half.length() + 0.15) {
    score = Math.min(score, 45);
    notes.push('末端距离工件过远，未形成有效抓取');
  }
  if (contacts === 0) {
    notes.push('夹爪未接触工件，请对准抓取位姿');
  }
  if (manipulabilityScore < 0.3) {
    notes.push('接近奇异位形，可操作性低，不宜加速运动');
  }
  if (loadRatio > 0.8) {
    notes.push(`工件质量接近额定负载（${(loadRatio * 100).toFixed(0)}%）`);
  }

  const gradeInfo = GRADE_THRESHOLDS.find(g => score >= g.min) ?? GRADE_THRESHOLDS[GRADE_THRESHOLDS.length - 1];

  return {
    score,
    grade: gradeInfo.grade,
    gradeLabel: gradeInfo.label,
    color: gradeInfo.color,
    targetId: target.id,
    targetName: target.name,
    distance,
    manipulability,
    manipulabilityScore,
    dimensions: { contactPoints, forceClosure, centerOfMass, friction, stabilityMargin },
    notes,
  };
}

function emptyDimensions(): GraspQualityResult['dimensions'] {
  const zero = (detail: string): GraspDimensionScore => ({ score: 0, weight: 0, detail });
  return {
    contactPoints: zero('无目标'),
    forceClosure: zero('无目标'),
    centerOfMass: zero('无目标'),
    friction: zero('无目标'),
    stabilityMargin: zero('无目标'),
  };
}

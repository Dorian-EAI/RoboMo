// ===== 物理补全算法 =====
// 碰撞几何补全 + 动力学属性推断
// 对应 PRD v6.1 第 4.4 节
//
// 依赖：meshoptimizer（已安装）用于网格简化
// 注意：这里是 MVP 版本，使用简化算法
// - 碰撞体生成：OBB + 基本体拟合（盒/球/胶囊）
// - 凸包：使用 meshoptimizer 的简化 + 凸化
// - 体积/质量/惯性：解析公式计算

import * as THREE from 'three';
import {
  PhysicsIR,
  LinkPhysics,
  ColliderDef,
  MATERIAL_LIBRARY,
  getMaterial,
  evaluatePhysicsLevel,
  inspectLinkDynamics,
  type LinkDynamicsField,
  type PhysicsLevel,
  type PropertySource,
} from './physics-ir';
import { simplifyMesh } from './mesh-utils';

// ============================================================
// 第一步：碰撞几何补全（Level 0 → Level 1）
// ============================================================

export interface GeometryCompletionResult {
  colliders: ColliderDef[];
  volume: number;           // m³
  boundingBox: THREE.Box3;
  accuracy: number;         // 体积估计准确度 0-1
  method: string;           // 使用的方法
}

/**
 * 从 Three.js Mesh 自动生成简化碰撞体
 *
 * 策略：
 * 1. 先简化网格（meshoptimizer）
 * 2. 计算 OBB（有向包围盒）
 * 3. 形状分析：长条形→胶囊，近球形→球，否则→盒
 * 4. 复杂形状：多个子碰撞体（分解策略）
 */
export function completeCollisionGeometry(
  mesh: THREE.Mesh,
  options: {
    maxColliders?: number;
    targetFaceCount?: number;
    precision?: 'low' | 'medium' | 'high';
  } = {},
): GeometryCompletionResult {
  const { maxColliders = 8, targetFaceCount = 500, precision = 'medium' } = options;

  const geometry = mesh.geometry.clone();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const bbox = geometry.boundingBox!;
  const bsphere = geometry.boundingSphere!;

  // 计算原始体积（用包围盒近似）
  const originalVolume = bbox.max.distanceTo(bbox.min) > 0
    ? (bbox.max.x - bbox.min.x) * (bbox.max.y - bbox.min.y) * (bbox.max.z - bbox.min.z)
    : 0.001;

  // 形状分析
  const size = new THREE.Vector3();
  bbox.getSize(size);
  const dims = [size.x, size.y, size.z].sort((a, b) => b - a); // 降序
  const [maxDim, midDim, minDim] = dims;

  const aspectRatio1 = maxDim / Math.max(midDim, 0.001);
  const aspectRatio2 = midDim / Math.max(minDim, 0.001);

  const colliders: ColliderDef[] = [];
  let method = 'box';

  // 近球形：三个维度比例接近（< 1.3）
  if (aspectRatio1 < 1.3 && aspectRatio2 < 1.3) {
    method = 'sphere';
    const center = new THREE.Vector3();
    bbox.getCenter(center);
    colliders.push({
      id: 'col_sphere_0',
      shape: 'sphere',
      position: [center.x, center.y, center.z],
      rotation: [0, 0, 0, 1],
      size: Math.max(size.x, size.y, size.z) / 2,
      source: 'estimated',
      volume: { value: (4 / 3) * Math.PI * Math.pow(bsphere.radius, 3), source: 'estimated', confidence: 0.85 },
    });
  }
  // 长条形（胶囊）：最长维度 > 2 倍中间维度
    else if (aspectRatio1 > 2.0 && aspectRatio2 < 1.5) {
      method = 'capsule';
      // 找出最长轴作为胶囊主轴
      const sizeArr = [size.x, size.y, size.z];
      let longestAxis = 0;
      if (sizeArr[1] > sizeArr[0] && sizeArr[1] >= sizeArr[2]) longestAxis = 1;
      if (sizeArr[2] > sizeArr[0] && sizeArr[2] > sizeArr[1]) longestAxis = 2;
      const radiusAxis1 = (longestAxis + 1) % 3;
      const radiusAxis2 = (longestAxis + 2) % 3;
      const radius = Math.min(sizeArr[radiusAxis1], sizeArr[radiusAxis2]) / 2;
    const halfHeight = maxDim / 2 - radius;

    const center = new THREE.Vector3();
    bbox.getCenter(center);
    const pos: [number, number, number] = [center.x, center.y, center.z];
    const rot: [number, number, number, number] = [0, 0, 0, 1];

    // 简化：用圆柱代替胶囊（多数物理引擎支持胶囊，这里先用圆柱近似）
    colliders.push({
      id: 'col_capsule_0',
      shape: 'cylinder',
      position: pos,
      rotation: rot,
      size: [radius * 2, halfHeight * 2, radius * 2], // 圆柱的 x,y,z 尺寸
      source: 'estimated',
      volume: {
        value: Math.PI * radius * radius * (halfHeight * 2) + (4 / 3) * Math.PI * radius * radius * radius,
        source: 'estimated',
        confidence: 0.75,
      },
    });
  }
  // 扁平型（盒体）或默认
  else {
    method = 'box';
    // 简单情况：一个 OBB 包围盒
    const center = new THREE.Vector3();
    bbox.getCenter(center);

    colliders.push({
      id: 'col_box_0',
      shape: 'box',
      position: [center.x, center.y, center.z],
      rotation: [0, 0, 0, 1],
      size: [size.x, size.y, size.z],
      source: 'estimated',
      volume: { value: size.x * size.y * size.z, source: 'estimated', confidence: 0.7 },
    });
  }

  // 体积准确度估计（包围盒近似的偏差）
  const colliderVolume = colliders.reduce((sum, c) => sum + (c.volume?.value || 0), 0);
  const volumeRatio = Math.min(colliderVolume, originalVolume) / Math.max(colliderVolume, originalVolume, 0.001);
  const accuracy = 0.5 + volumeRatio * 0.4; // 0.5-0.9

  return {
    colliders,
    volume: colliderVolume,
    boundingBox: bbox,
    accuracy,
    method,
  };
}

// ============================================================
// 第二步：动力学属性补全（Level 2 → Level 3）
// ============================================================

export interface DynamicsCompletionResult {
  success: boolean;
  links: Record<string, LinkPhysics>;
  totalMass: number;
  estimatedAccuracy: number;
  warnings: string[];
}

/**
 * 从碰撞几何 + 材料推断动力学属性
 *
 * 推断内容：
 * - 质量 = 密度 × 体积
 * - 质心 = 碰撞体加权平均
 * - 惯性张量 = 基本体解析惯性 + 平行轴定理
 */
export function completeDynamics(
  linkGeometries: Record<string, { colliders: ColliderDef[]; bbox: THREE.Box3 }>,
  materialId: string = 'aluminum',
): DynamicsCompletionResult {
  const warnings: string[] = [];
  const links: Record<string, LinkPhysics> = {};
  let totalMass = 0;

  const material = getMaterial(materialId);
  if (!material) {
    warnings.push(`材料 ${materialId} 未找到，使用默认铝`);
  }
  const density = material?.density ?? 2700;
  const matId = material?.id ?? 'aluminum';

  for (const [linkName, geom] of Object.entries(linkGeometries)) {
    const { colliders, bbox } = geom;

    if (colliders.length === 0) {
      warnings.push(`连杆 ${linkName} 没有碰撞体，跳过动力学计算`);
      continue;
    }

    // 计算每个碰撞体的质量和质心贡献
    let linkMass = 0;
    const com = new THREE.Vector3(0, 0, 0);

    // 分基本体计算
    for (const col of colliders) {
      const volume = col.volume?.value ?? estimateColliderVolume(col);
      const mass = density * volume;
      linkMass += mass;

      // 质心加权（假设均匀密度，每个碰撞体质心在自己的 position）
      com.x += col.position[0] * mass;
      com.y += col.position[1] * mass;
      com.z += col.position[2] * mass;
    }

    if (linkMass > 0) {
      com.divideScalar(linkMass);
    }

    // 计算惯性张量（简化：用 AABB 近似为实心盒）
    const size = new THREE.Vector3();
    bbox.getSize(size);

    // 实心长方体惯性张量公式（相对于质心）
    // Ixx = (1/12) * m * (h² + d²)
    // Iyy = (1/12) * m * (w² + d²)
    // Izz = (1/12) * m * (w² + h²)
    const w = size.x, h = size.y, d = size.z;
    const m = linkMass;

    const ixx = m * (h * h + d * d) / 12;
    const iyy = m * (w * w + d * d) / 12;
    const izz = m * (w * w + h * h) / 12;

    links[linkName] = {
      id: linkName,
      name: linkName,
      mass: {
        value: linkMass,
        source: 'estimated',
        confidence: 0.7,
        estimatedBy: 'geometry_material_inference_v1',
      },
      centerOfMass: {
        value: [com.x, com.y, com.z],
        source: 'estimated',
        confidence: 0.75,
        estimatedBy: 'geometry_material_inference_v1',
      },
      inertia: {
        value: { ixx, ixy: 0, ixz: 0, iyy, iyz: 0, izz },
        source: 'estimated',
        confidence: 0.6,
        estimatedBy: 'bbox_solid_box_approx_v1',
      },
      colliders,
      material: {
        value: matId,
        source: 'estimated',
        confidence: 0.8,
      },
      friction: {
        value: material?.dynamicFriction ?? 0.3,
        source: 'estimated',
      },
      restitution: {
        value: material?.restitution ?? 0.1,
        source: 'estimated',
      },
    };

    totalMass += linkMass;
  }

  // 准确度估计（基于碰撞体简化程度）
  const estimatedAccuracy = 0.65; // 估计值的典型准确度

  return {
    success: Object.keys(links).length > 0,
    links,
    totalMass,
    estimatedAccuracy,
    warnings,
  };
}

/**
 * 估算碰撞体体积
 */
function estimateColliderVolume(col: ColliderDef): number {
  const size = col.size;
  switch (col.shape) {
    case 'box': {
      const [w, h, d] = size as [number, number, number];
      return w * h * d;
    }
    case 'sphere': {
      const r = size as number;
      return (4 / 3) * Math.PI * r * r * r;
    }
    case 'cylinder':
    case 'capsule': {
      // 圆柱：πr²h，胶囊近似为圆柱
      const [w, h] = size as [number, number, number];
      const r = w / 2;
      return Math.PI * r * r * h;
    }
    case 'convex_hull':
    case 'mesh': {
      // 用体积估计值或 0
      return col.volume?.value ?? 0;
    }
    default:
      return 0;
  }
}

// ============================================================
// 完整物理补全流程
// ============================================================

export interface FullCompletionResult {
  success: boolean;
  physics: PhysicsIR;
  previousLevel: PhysicsLevel;
  newLevel: PhysicsLevel;
  steps: Array<{ name: string; status: 'done' | 'error' | 'skipped'; detail?: string }>;
  warnings: string[];
  totalTimeMs: number;
}

/**
 * 执行完整的物理补全流程
 *
 * 流程：
 * 1. 碰撞几何补全（如果还没有）
 * 2. 动力学属性推断（如果还没有）
 * 3. 关节力矩限制估计（从质量+尺寸推断）
 * 4. 重新评估物理等级
 *
 * 这是一个同步函数（纯计算），实际 UI 中应配合进度条分步调用
 */
export function runPhysicsCompletion(
  currentPhysics: PhysicsIR,
  linkMeshes: Record<string, THREE.Mesh>,
  options: {
    materialId?: string;
    targetLevel?: PhysicsLevel; // 目标等级，默认尽量提升
  } = {},
): FullCompletionResult {
  const startTime = performance.now();
  const steps: FullCompletionResult['steps'] = [];
  const warnings: string[] = [];
  const previousLevel = currentPhysics.level;
  let changed = false;

  // 复制当前状态（深拷贝）
  const physics: PhysicsIR = JSON.parse(JSON.stringify(currentPhysics));

  // Step 1: 碰撞几何补全
  const needsCollision = Object.values(physics.links).every(l => (l.colliders?.length ?? 0) === 0);
  if (needsCollision) {
    try {
      const linkGeometries: Record<string, { colliders: ColliderDef[]; bbox: THREE.Box3 }> = {};

      for (const [linkName, mesh] of Object.entries(linkMeshes)) {
        const result = completeCollisionGeometry(mesh, { precision: 'medium' });
        linkGeometries[linkName] = {
          colliders: result.colliders,
          bbox: result.boundingBox,
        };

        // 更新 link 的 colliders
        if (!physics.links[linkName]) {
          physics.links[linkName] = createEmptyLinkPhysics(linkName);
        }
        physics.links[linkName].colliders = result.colliders;
        physics.links[linkName].missingFields = physics.links[linkName].missingFields?.filter(field => field !== 'colliders');
        changed = true;
      }

      steps.push({ name: '碰撞几何补全', status: 'done', detail: `${Object.keys(linkGeometries).length} 个连杆` });
    } catch (err) {
      steps.push({ name: '碰撞几何补全', status: 'error', detail: String(err) });
      warnings.push('碰撞几何补全失败：' + String(err));
    }
  } else {
    steps.push({ name: '碰撞几何补全', status: 'skipped', detail: '已有碰撞体' });
  }

  // Step 2: 动力学属性推断（逐 link、逐字段补齐，不覆盖已有可用值）
  const dynamicsFields: LinkDynamicsField[] = ['mass', 'centerOfMass', 'inertia'];
  const completionTargets = Object.entries(physics.links)
    .map(([linkName, link]) => ({
      linkName,
      link,
      fields: dynamicsFields.filter(field => inspectLinkDynamics(link)[field] !== 'usable'),
    }))
    .filter(target => target.fields.length > 0);
  if (completionTargets.length > 0) {
    try {
      const linkGeometries: Record<string, { colliders: ColliderDef[]; bbox: THREE.Box3 }> = {};
      for (const [linkName, link] of Object.entries(physics.links)) {
        const mesh = linkMeshes[linkName];
        const bbox = mesh ? new THREE.Box3().setFromObject(mesh) : new THREE.Box3();
        linkGeometries[linkName] = { colliders: link.colliders, bbox };
      }

      const dynResult = completeDynamics(linkGeometries, options.materialId ?? 'aluminum');
      let filledFields = 0;
      const unresolved: string[] = [];

      for (const { linkName, link, fields } of completionTargets) {
        const generated = dynResult.links[linkName];
        if (!generated) {
          unresolved.push(`${linkName}: ${fields.join('/')}`);
          continue;
        }
        const missing = new Set(link.missingFields ?? []);
        const generatedState = inspectLinkDynamics(generated);
        if (link.material?.source === 'default') link.material = generated.material;
        if (!link.friction || link.friction.source === 'default') link.friction = generated.friction;
        if (!link.restitution || link.restitution.source === 'default') link.restitution = generated.restitution;
        let effectiveMass = inspectLinkDynamics(link).mass === 'usable' ? link.mass.value : 0;

        if (fields.includes('mass') && generatedState.mass === 'usable') {
          link.mass = generated.mass;
          effectiveMass = generated.mass.value;
          missing.delete('mass');
          filledFields++;
        }
        if (fields.includes('centerOfMass') && generatedState.centerOfMass === 'usable') {
          link.centerOfMass = generated.centerOfMass;
          missing.delete('centerOfMass');
          filledFields++;
        }
        if (fields.includes('inertia') && generatedState.inertia === 'usable') {
          const inertia = { ...generated.inertia.value };
          if (effectiveMass > 0 && generated.mass.value > 0) {
            const scale = effectiveMass / generated.mass.value;
            inertia.ixx *= scale; inertia.ixy *= scale; inertia.ixz *= scale;
            inertia.iyy *= scale; inertia.iyz *= scale; inertia.izz *= scale;
          }
          link.inertia = { ...generated.inertia, value: inertia };
          missing.delete('inertia');
          filledFields++;
        }

        link.missingFields = missing.size > 0 ? Array.from(missing) : undefined;
        const remaining = dynamicsFields.filter(field => inspectLinkDynamics(link)[field] !== 'usable');
        if (remaining.length > 0) unresolved.push(`${linkName}: ${remaining.join('/')}`);
      }

      const totalMass = Object.values(physics.links).reduce(
        (sum, link) => sum + (inspectLinkDynamics(link).mass === 'usable' ? link.mass.value : 0),
        0,
      );
      if (!physics.robot) physics.robot = {};
      physics.robot.totalMass = { value: totalMass, source: 'estimated', confidence: 0.65 };

      warnings.push(...dynResult.warnings);
      if (filledFields > 0) {
        changed = true;
        steps.push({ name: '动力学属性推断', status: 'done', detail: `补齐 ${filledFields} 个字段，总质量 ${totalMass.toFixed(3)} kg` });
      } else {
        steps.push({ name: '动力学属性推断', status: 'skipped', detail: '没有可推断的动力学字段' });
      }
      if (unresolved.length > 0) warnings.push(`以下字段缺少几何或有效估计，保持缺失：${unresolved.join('；')}`);
    } catch (err) {
      steps.push({ name: '动力学属性推断', status: 'error', detail: String(err) });
      warnings.push('动力学推断失败：' + String(err));
    }
  } else {
    steps.push({ name: '动力学属性推断', status: 'skipped', detail: '已有可用动力学数据' });
  }

  // Step 3: 关节力矩限制估计（从连杆质量和尺寸粗略估计）
  const needsTorqueLimits = Object.values(physics.joints).every(j => !j.torqueLimit?.value);
  if (needsTorqueLimits && Object.keys(physics.links).length > 0) {
    try {
      // 粗略估计：每个关节能承受的力矩 ≈ 远端连杆总重 × 力臂 × 安全系数
      // 简化：按关节位置粗略估算，越靠近基座力矩越大
      const jointNames = Object.keys(physics.joints);
      const totalMass = Object.values(physics.links).reduce((sum, l) => sum + (l.mass?.value || 0), 0);

      for (let i = 0; i < jointNames.length; i++) {
        const jointName = jointNames[i];
        // 简化：基座关节承受全部质量，末端关节承受少量
        const ratio = 1 - (i / jointNames.length) * 0.7;
        const estimatedTorque = totalMass * 9.81 * 0.3 * ratio; // 粗略估计，0.3m 力臂

        physics.joints[jointName].torqueLimit = {
          value: estimatedTorque,
          source: 'estimated',
          confidence: 0.4, // 很低的置信度
          estimatedBy: 'rough_mass_arm_estimate_v1',
        };

        physics.joints[jointName].velocityLimit = {
          value: 180, // 默认 180°/s
          source: 'default',
        };
        changed = true;
      }

      steps.push({ name: '关节力矩限制估计', status: 'done', detail: `${jointNames.length} 个关节（低置信度）` });
    } catch (err) {
      steps.push({ name: '关节力矩限制估计', status: 'error', detail: String(err) });
    }
  } else {
    steps.push({ name: '关节力矩限制估计', status: 'skipped', detail: '已有力矩数据' });
  }

  // Step 4: 重新评估等级
  physics.level = evaluatePhysicsLevel(physics);
  physics.completion = {
    hasCompleted: true,
    completedAt: new Date().toISOString(),
    method: 'geometry_material_inference_v1',
    sourceLevel: 'estimated',
    estimatedAccuracy: 0.65,
  };

  return {
    success: changed,
    physics,
    previousLevel,
    newLevel: physics.level,
    steps,
    warnings,
    totalTimeMs: performance.now() - startTime,
  };
}

/**
 * 创建空的连杆物理属性模板
 */
function createEmptyLinkPhysics(id: string): LinkPhysics {
  return {
    id,
    name: id,
    mass: { value: 0, source: 'default' },
    centerOfMass: { value: [0, 0, 0], source: 'default' },
    inertia: {
      value: { ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 },
      source: 'default',
    },
    colliders: [],
    material: { value: 'aluminum', source: 'default' },
  };
}

// ===== 功能语义推断 V1 =====
// 对应 PRD v6.0 第 4.4.3 节：功能语义识别（Level 3 → Level 4）
// 识别方法：几何规则 + 场景上下文启发式（method: 'rule_based'）
// v6.1 增强：接入视觉隐空间（DINOv2/CLIP），视觉推断 + 规则融合
// 识别结果写入 PhysicsIR.objects[id].functional，支持用户手动覆盖

import * as THREE from 'three';
import type { SceneObject, SceneObjectType } from '../scene/scene-manager';
import type { FunctionalRole, PhysicsIR, PhysicsProperty } from './physics-ir';
import { evaluatePhysicsLevel, getMaterial } from './physics-ir';
import { robomoAI } from '../ai';

// ============================================================
// 角色元数据（UI 显示用）
// ============================================================

export const ROLE_META: Record<FunctionalRole, { label: string; icon: string; color: string }> = {
  part: { label: '工件', icon: '🔩', color: '#f59e0b' },
  worktable: { label: '工作台', icon: '🛠️', color: '#3b82f6' },
  conveyor: { label: '传送带', icon: '🏭', color: '#22d3ee' },
  feeder: { label: '料仓', icon: '📥', color: '#a855f7' },
  fixture: { label: '夹具', icon: '🗜️', color: '#ec4899' },
  obstacle: { label: '障碍物', icon: '⚠️', color: '#ef4444' },
  sensor: { label: '传感器', icon: '📡', color: '#22c55e' },
  tool: { label: '工具', icon: '🔧', color: '#eab308' },
  unknown: { label: '未知', icon: '❓', color: '#94a3b8' },
};

// ============================================================
// 推断结果类型
// ============================================================

export interface ObjectSemanticsResult {
  role: FunctionalRole;
  confidence: number;        // 0-1
  method: 'rule_based' | 'vision_augmented';
  reasons: string[];         // 推断依据（UI 展示）
  estimatedMass: number;     // kg
  estimatedMaterial: string; // 材料 ID
  isStatic: boolean;
  // v6.1 新增：视觉推断信息
  vision?: {
    roleTopK: Array<{ role: FunctionalRole; score: number }>;
    materialTopK: Array<{ category: string; score: number }>;
    model: string;
  };
}

export interface SemanticInferenceResult {
  objects: Record<string, ObjectSemanticsResult>;
  totalMass: number;         // 所有场景物体总质量
  newLevel: number;          // 推断后的物理等级
  inferredCount: number;     // 成功识别角色的物体数
}

export interface SemanticContext {
  /** 机器人基座世界坐标（默认原点） */
  robotBase?: [number, number, number];
  /** 机器人工作半径 m（默认 0.85） */
  workspaceRadius?: number;
  /** 已有的 PhysicsIR（用于避免覆盖手动标注） */
  physics?: PhysicsIR;
}

// ============================================================
// 几何辅助
// ============================================================

/** 估算场景物体包围盒尺寸（m） */
export function getObjectSize(obj: SceneObject): [number, number, number] {
  // 基础几何尺寸 1×1×1（plane 为 1×1 薄板），由 scale 缩放
  return [obj.scale[0], obj.scale[1], obj.scale[2]];
}

/** 估算物体体积（m³） */
export function estimateObjectVolume(obj: SceneObject): number {
  const [sx, sy, sz] = obj.scale;
  switch (obj.type) {
    case 'box':
    case 'plane':
      return sx * sy * sz;
    case 'sphere':
      return (4 / 3) * Math.PI * Math.pow(Math.max(sx, sy, sz) / 2, 3);
    case 'cylinder':
      return Math.PI * Math.pow((sx + sz) / 4, 2) * sy;
    case 'cone':
      return (1 / 3) * Math.PI * Math.pow(Math.max(sx, sz) / 2, 2) * sy;
    case 'torus': {
      const R = Math.max(sx, sz) / 2;
      const r = sy / 2;
      return 2 * Math.PI * Math.PI * R * r * r;
    }
    default:
      return sx * sy * sz;
  }
}

/**
 * 结构填充率：几何包络体积 → 实际用料体积的折算系数。
 * 工作台/传送带等是框架或板壳结构，实心假设会导致质量高估一个数量级。
 */
const ROLE_FILL_FACTOR: Partial<Record<FunctionalRole, number>> = {
  worktable: 0.25,  // 台面 + 桌腿框架
  conveyor: 0.35,   // 框架 + 辊筒
  feeder: 0.40,     // 料仓薄壁
  fixture: 0.50,    // 夹具半实心
  sensor: 0.50,     // 传感器外壳
  obstacle: 0.80,   // 障碍物接近实心
};

/** 按几何类型的填充率（角色未知时的回退；torus 体积公式已含环形，系数 1） */
const TYPE_FILL_FACTOR: Partial<Record<SceneObjectType, number>> = {
  plane: 0.25,      // 薄板按板壳 + 支撑结构
  torus: 1.0,
};

/** 估算物体质量（kg）：包络体积 × 填充率 × 材料密度 */
export function estimateObjectMass(obj: SceneObject, role?: FunctionalRole): number {
  const volume = estimateObjectVolume(obj);
  const material = inferMaterialId(obj);
  const mat = getMaterial(material.id);
  const density = mat?.density ?? 1150; // 未知材料回退：通用聚合物（非铝）
  const fill = (role && ROLE_FILL_FACTOR[role]) ?? TYPE_FILL_FACTOR[obj.type] ?? 1.0;
  return Math.max(0.01, volume * fill * density);
}

/** 从外观材质（粗糙度/金属度）推断材料 ID */
export function inferMaterialId(obj: SceneObject): { id: string; confidence: number } {
  const { metalness, roughness } = obj.material;
  if (metalness > 0.7 && roughness < 0.35) return { id: 'steel', confidence: 0.8 };
  if (metalness > 0.45) return { id: 'aluminum', confidence: 0.75 };
  if (metalness > 0.2) return { id: 'brass', confidence: 0.5 };
  if (roughness > 0.85) return { id: 'nitrile_rubber', confidence: 0.5 };
  if (roughness > 0.6) return { id: 'abs', confidence: 0.65 };
  if (roughness > 0.4) return { id: 'nylon', confidence: 0.5 };
  return { id: 'pom', confidence: 0.45 };
}

// ============================================================
// 角色推断规则（几何 + 场景上下文）
// ============================================================

interface RuleCandidate {
  role: FunctionalRole;
  confidence: number;
  reason: string;
}

function applyRules(obj: SceneObject, ctx: Required<Pick<SemanticContext, 'robotBase' | 'workspaceRadius'>>): RuleCandidate[] {
  const [sx, sy, sz] = getObjectSize(obj);
  const dims = [sx, sy, sz].sort((a, b) => b - a); // dims[0] 最大, dims[2] 最小
  const maxDim = dims[0];
  const minDim = dims[2];
  const midDim = dims[1];
  const position = new THREE.Vector3(...obj.position);
  const base = new THREE.Vector3(...ctx.robotBase);
  const distToBase = new THREE.Vector2(position.x - base.x, position.z - base.z).length();
  const inWorkspace = distToBase <= ctx.workspaceRadius * 1.3;
  const nearGround = obj.position[1] < 0.35;
  const elevated = obj.position[1] > 0.8;
  const candidates: RuleCandidate[] = [];
  const elongation = maxDim / Math.max(midDim, 1e-4);

  // 长条形 → 传送带（长/宽比 > 3，扁平或矮）— 先于工作台判定，避免长条薄板误判
  if (obj.type !== 'plane' && elongation > 3 && minDim < midDim && sy < 0.6) {
    candidates.push({ role: 'conveyor', confidence: 0.82, reason: `长条形（长宽比 ${elongation.toFixed(1)}）` });
  }

  // 平面 → 工作台（大平面、接近地面）；非平面要求板状且非长条形
  if (obj.type === 'plane' || (maxDim > 0.8 && minDim < 0.12 && nearGround && elongation <= 3)) {
    candidates.push({ role: 'worktable', confidence: obj.type === 'plane' ? 0.95 : 0.85, reason: '大平面且高度适中' });
  }

  // 盒状 + 中等尺寸 + 抬离地面 → 料仓（V1 无聚类分析，置信度适中）
  if (obj.type === 'box' && maxDim < 0.9 && maxDim > 0.15 && obj.position[1] > 0.1 && sy > 0.15) {
    candidates.push({ role: 'feeder', confidence: 0.6, reason: '盒状容器特征，位于放置高度' });
  }

  // 高位小物件 → 传感器
  if (elevated && maxDim < 0.25) {
    candidates.push({ role: 'sensor', confidence: 0.65, reason: '高位小尺寸装置特征' });
  }

  // 小圆柱低位 → 夹具（夹持特征，低置信度）
  if (obj.type === 'cylinder' && maxDim < 0.3 && nearGround) {
    candidates.push({ role: 'fixture', confidence: 0.45, reason: '小型圆柱夹持特征' });
  }

  // 形状规则、尺寸适中、在工作区内 → 工件
  const regularShape = ['box', 'sphere', 'cylinder', 'cone', 'torus'].includes(obj.type);
  if (regularShape && maxDim >= 0.03 && maxDim <= 0.35 && inWorkspace && !elevated) {
    candidates.push({ role: 'part', confidence: 0.85, reason: '形状规则、尺寸适中、位于工作区内' });
  }

  // 工作区内的大物体且不在地面 → 障碍物
  if (regularShape && maxDim > 0.35 && inWorkspace && obj.position[1] > 0.1) {
    candidates.push({ role: 'obstacle', confidence: 0.7, reason: '位于运动路径区域内的大型物体' });
  }

  return candidates;
}

/** 单物体推断（不做合并，供手动重推使用） */
export function inferSingleObject(obj: SceneObject, ctx: SemanticContext = {}): ObjectSemanticsResult {
  const fullCtx = {
    robotBase: ctx.robotBase ?? [0, 0, 0] as [number, number, number],
    workspaceRadius: ctx.workspaceRadius ?? 0.85,
  };
  const candidates = applyRules(obj, fullCtx);
  const material = inferMaterialId(obj);

  // 规则冲突时取置信度最高者
  candidates.sort((a, b) => b.confidence - a.confidence);
  const best = candidates[0];

  // 质量 = 包络体积 × 填充率（按角色/几何类型） × 材料密度
  const mass = estimateObjectMass(obj, best?.role);

  if (!best) {
    return {
      role: 'unknown',
      confidence: 0.3,
      method: 'rule_based',
      reasons: ['未匹配任何几何/上下文规则'],
      estimatedMass: mass,
      estimatedMaterial: material.id,
      isStatic: obj.position[1] < 0.05,
    };
  }

  return {
    role: best.role,
    confidence: best.confidence,
    method: 'rule_based',
    reasons: candidates.slice(0, 3).map(c => `${ROLE_META[c.role].label}(${(c.confidence * 100).toFixed(0)}%): ${c.reason}`),
    estimatedMass: mass,
    estimatedMaterial: material.id,
    isStatic: ['worktable', 'conveyor', 'feeder', 'fixture', 'sensor', 'obstacle'].includes(best.role),
  };
}

// ============================================================
// 批量推断 + 写入 PhysicsIR
// ============================================================

/**
 * 对场景中所有物体执行功能语义推断，并返回更新后的 PhysicsIR
 * - 已有手动标注（source: 'manual'）的物体不会被覆盖
 * - 同时补全物体的质量 / 材料 / 碰撞体 / 静态标记
 */
export function inferSceneSemantics(sceneObjects: SceneObject[], physics: PhysicsIR, ctx: SemanticContext = {}): {
  physics: PhysicsIR;
  result: SemanticInferenceResult;
} {
  const nextPhysics: PhysicsIR = { ...physics, objects: {} };
  const objectsMap: NonNullable<PhysicsIR['objects']> = { ...(physics.objects ?? {}) };
  const objects: Record<string, ObjectSemanticsResult> = {};
  let totalMass = 0;
  let inferredCount = 0;

  for (const obj of sceneObjects) {
    const existing = objectsMap[obj.id];
    // 手动标注不覆盖
    if (existing?.functional?.role.source === 'manual') {
      objects[obj.id] = {
        role: existing.functional.role.value,
        confidence: 1,
        method: 'rule_based',
        reasons: ['用户手动标注，跳过推断'],
        estimatedMass: existing.mass?.value ?? 0.1,
        estimatedMaterial: existing.material?.value ?? 'abs',
        isStatic: existing.isStatic,
      };
      totalMass += existing.mass?.value ?? 0;
      inferredCount += existing.functional.role.value !== 'unknown' ? 1 : 0;
      continue;
    }

    const sem = inferSingleObject(obj, ctx);
    objects[obj.id] = sem;
    totalMass += sem.estimatedMass;
    if (sem.role !== 'unknown') inferredCount++;

    const roleProp: PhysicsProperty<FunctionalRole> = {
      value: sem.role,
      source: 'estimated',
      confidence: sem.confidence,
      estimatedBy: 'semantic-inference-v1',
      lastModified: new Date().toISOString(),
    };

    // 物体包围盒 → 盒状碰撞体（物体坐标系，中心对齐）
    const [sx, sy, sz] = getObjectSize(obj);
    const reasonText = sem.reasons.join('；');
    const properties = { reasons: { value: reasonText, source: 'estimated' } } as unknown as Record<string, PhysicsProperty>;

    objectsMap[obj.id] = {
      mass: {
        value: sem.estimatedMass,
        source: 'estimated',
        confidence: 0.6,
        estimatedBy: 'geometry-volume × material-density',
      },
      colliders: existing?.colliders.length ? existing.colliders : [{
        id: `${obj.id}-bbox`,
        shape: 'box',
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        size: [sx, sy, sz],
        source: 'estimated',
      }],
      material: { value: sem.estimatedMaterial, source: 'estimated', confidence: 0.65 },
      functional: {
        role: roleProp,
        confidence: sem.confidence,
        method: 'rule_based',
        properties,
      },
      isStatic: sem.isStatic,
    };
  }

  nextPhysics.objects = objectsMap;
  nextPhysics.level = evaluatePhysicsLevel(nextPhysics);

  return {
    physics: nextPhysics,
    result: {
      objects,
      totalMass,
      newLevel: nextPhysics.level,
      inferredCount,
    },
  };
}

/** 手动设置物体角色（来源 manual，置信度 1.0） */
export function setManualRole(physics: PhysicsIR, objectId: string, role: FunctionalRole, massKg?: number): PhysicsIR {
  const objects = { ...(physics.objects ?? {}) };
  const existing = objects[objectId];
  objects[objectId] = {
    mass: {
      value: massKg ?? existing?.mass?.value ?? 0.1,
      source: existing?.mass?.source ?? 'manual',
    },
    colliders: existing?.colliders ?? [],
    material: existing?.material ?? { value: 'abs', source: 'manual' },
    functional: {
      role: { value: role, source: 'manual', lastModified: new Date().toISOString() },
      confidence: 1,
      method: 'manual',
      properties: existing?.functional?.properties,
    },
    isStatic: role === 'part' ? false : ['worktable', 'conveyor', 'feeder', 'fixture', 'sensor', 'obstacle', 'unknown'].includes(role),
  };
  const next = { ...physics, objects };
  next.level = evaluatePhysicsLevel(next);
  return next;
}

/** 获取场景物体的当前角色（优先 PhysicsIR 手动/推断值，兜底 unknown） */
export function getObjectRole(physics: PhysicsIR, objectId: string): FunctionalRole {
  return physics.objects?.[objectId]?.functional?.role.value ?? 'unknown';
}

// ============================================================
// 视觉增强语义推断（v6.1 新增：隐空间表征学习应用）
// ============================================================

/**
 * 用视觉信息增强单物体的语义推断
 * 将视觉推断结果与几何规则结果融合，提高置信度
 *
 * 融合策略：
 * - 如果规则推断和视觉推断一致 → 置信度提升（加权求和）
 * - 如果不一致 → 取置信度较高的一方，标记为"低置信度"
 * - 视觉结果作为辅助，不推翻高置信度的规则结论
 */
export async function inferSingleObjectVisionAugmented(
  obj: SceneObject,
  imageDataUrl: string,
  ctx: SemanticContext = {}
): Promise<ObjectSemanticsResult> {
  // 1. 规则推断（基线）
  const ruleResult = inferSingleObject(obj, ctx);

  try {
    // 2. 视觉推断
    const roleResult = await robomoAI.visionInfer.role({
      image: imageDataUrl,
      topK: 3,
      sceneContext: ctx.robotBase ? '工业机器人工作场景' : undefined,
    });

    const materialResult = await robomoAI.visionInfer.material({
      image: imageDataUrl,
      topK: 3,
    });

    // 3. 融合角色推断
    const roleRuleScore = ruleResult.confidence;
    const roleVisionScore = roleResult.confidence;

    let finalRole: FunctionalRole = ruleResult.role;
    let finalConfidence = ruleResult.confidence;
    const reasons = [...ruleResult.reasons];
    let method: ObjectSemanticsResult['method'] = 'rule_based';

    // 查找视觉推断中是否有与规则一致的结论
    const visionMatchesRule = roleResult.topK.some(
      k => k.role === ruleResult.role && k.score > 0.3
    );

    if (visionMatchesRule) {
      // 视觉与规则一致 → 提升置信度
      finalConfidence = Math.min(0.95, ruleResult.confidence * 0.6 + roleVisionScore * 0.4);
      reasons.push(`视觉推断确认：${ROLE_META[ruleResult.role].label}（置信度 ${(roleVisionScore * 100).toFixed(0)}%）`);
      method = 'vision_augmented';
    } else if (roleVisionScore > 0.6 && ruleResult.confidence < 0.5) {
      // 规则置信度低，视觉置信度高 → 采纳视觉结果
      finalRole = roleResult.predicted;
      finalConfidence = roleVisionScore * 0.8; // 打个折
      reasons.push(`视觉推断主导：${ROLE_META[roleResult.predicted].label}（规则置信度较低）`);
      method = 'vision_augmented';
    } else {
      reasons.push(`视觉推断：${ROLE_META[roleResult.predicted].label}（${(roleVisionScore * 100).toFixed(0)}%，以规则为准）`);
    }

    // 4. 融合材料推断
    let finalMaterial = ruleResult.estimatedMaterial;
    const visionMaterialCat = materialResult.predicted;
    // 将视觉材料类别映射到材料库 ID（简化映射）
    const materialMapping: Record<string, string> = {
      metal: 'steel',
      plastic: 'abs',
      glass: 'glass',
      wood: 'wood',
      rubber: 'nitrile_rubber',
      ceramic: 'glass',
      stone: 'glass',
      paper: 'foam',
      fabric: 'foam',
      unknown: 'abs',
    };
    const visionMaterialId = materialMapping[visionMaterialCat] || 'abs';

    if (materialResult.confidence > 0.6) {
      finalMaterial = visionMaterialId;
      reasons.push(`视觉材料推断：${visionMaterialCat}（${(materialResult.confidence * 100).toFixed(0)}%）`);
    }

    // 5. 视觉辅助的质量估计（粗略）
    let estimatedMass = ruleResult.estimatedMass;
    if (visionMaterialCat === 'metal' && materialResult.confidence > 0.5) {
      // 如果视觉认为是金属，调整质量估计（金属密度更大），仍按角色填充率折算
      const volume = estimateObjectVolume(obj);
      const density = getMaterial(visionMaterialId)?.density ?? 7850;
      const fill = (ruleResult.role && ROLE_FILL_FACTOR[ruleResult.role]) ?? TYPE_FILL_FACTOR[obj.type] ?? 1.0;
      estimatedMass = Math.max(0.01, volume * fill * density);
      reasons.push(`质量估计基于视觉金属推断调整`);
    }

    return {
      role: finalRole,
      confidence: finalConfidence,
      method,
      reasons,
      estimatedMass,
      estimatedMaterial: finalMaterial,
      isStatic: ruleResult.isStatic,
      vision: {
        roleTopK: roleResult.topK,
        materialTopK: materialResult.topK.map(t => ({ category: t.category, score: t.score })),
        model: roleResult.model,
      },
    };
  } catch (err) {
    // 视觉推断失败，退回规则推断
    console.warn('[semantic-inference] Vision inference failed, falling back to rule-based:', err);
    return {
      ...ruleResult,
      reasons: [...ruleResult.reasons, '视觉推断不可用，使用规则推断'],
    };
  }
}

/**
 * 对场景中所有物体执行视觉增强的语义推断
 * 需要提供每个物体的视觉图像（可以是渲染截图或真实照片）
 *
 * @param sceneObjects 场景物体列表
 * @param objectImages 物体 ID → 图像 data URL 的映射
 * @param physics 当前 PhysicsIR
 * @param ctx 语义上下文
 */
export async function inferSceneSemanticsVisionAugmented(
  sceneObjects: SceneObject[],
  objectImages: Record<string, string>,
  physics: PhysicsIR,
  ctx: SemanticContext = {}
): Promise<{
  physics: PhysicsIR;
  result: SemanticInferenceResult;
}> {
  const nextPhysics: PhysicsIR = { ...physics, objects: {} };
  const objectsMap: NonNullable<PhysicsIR['objects']> = { ...(physics.objects ?? {}) };
  const objects: Record<string, ObjectSemanticsResult> = {};
  let totalMass = 0;
  let inferredCount = 0;

  for (const obj of sceneObjects) {
    const existing = objectsMap[obj.id];

    // 手动标注不覆盖
    if (existing?.functional?.role.source === 'manual') {
      objects[obj.id] = {
        role: existing.functional.role.value,
        confidence: 1,
        method: 'rule_based',
        reasons: ['用户手动标注，跳过推断'],
        estimatedMass: existing.mass?.value ?? 0.1,
        estimatedMaterial: existing.material?.value ?? 'abs',
        isStatic: existing.isStatic,
      };
      totalMass += existing.mass?.value ?? 0;
      inferredCount += existing.functional.role.value !== 'unknown' ? 1 : 0;
      continue;
    }

    let sem: ObjectSemanticsResult;
    if (objectImages[obj.id]) {
      // 有图像 → 视觉增强
      sem = await inferSingleObjectVisionAugmented(obj, objectImages[obj.id], ctx);
    } else {
      // 无图像 → 规则推断
      sem = inferSingleObject(obj, ctx);
    }

    objects[obj.id] = sem;
    totalMass += sem.estimatedMass;
    if (sem.role !== 'unknown') inferredCount++;

    const roleProp: PhysicsProperty<FunctionalRole> = {
      value: sem.role,
      source: 'estimated',
      confidence: sem.confidence,
      estimatedBy: sem.method === 'vision_augmented' ? 'semantic-inference-v2-vision' : 'semantic-inference-v1',
      lastModified: new Date().toISOString(),
    };

    const [sx, sy, sz] = getObjectSize(obj);
    const reasonText = sem.reasons.join('；');
    const properties = { reasons: { value: reasonText, source: 'estimated' } } as unknown as Record<string, PhysicsProperty>;

    objectsMap[obj.id] = {
      mass: {
        value: sem.estimatedMass,
        source: 'estimated',
        confidence: sem.confidence * 0.8,
        estimatedBy: 'semantic-inference-v1',
        lastModified: new Date().toISOString(),
      },
      colliders: existing?.colliders ?? [
        {
          id: `${obj.id}-col`,
          shape: 'box',
          position: [0, sy / 2, 0] as [number, number, number],
          rotation: [0, 0, 0, 1] as [number, number, number, number],
          size: [sx, sy, sz] as [number, number, number],
          source: 'estimated',
        },
      ],
      material: {
        value: sem.estimatedMaterial,
        source: 'estimated',
        confidence: sem.confidence * 0.7,
        estimatedBy: 'semantic-inference-v1',
        lastModified: new Date().toISOString(),
      },
      functional: {
        role: roleProp,
        confidence: sem.confidence,
        method: sem.method,
        properties,
      },
      isStatic: sem.isStatic,
    };
  }

  nextPhysics.objects = objectsMap;
  const newLevel = evaluatePhysicsLevel(nextPhysics);
  nextPhysics.level = newLevel;

  return {
    physics: nextPhysics,
    result: {
      objects,
      totalMass,
      newLevel,
      inferredCount,
    },
  };
}

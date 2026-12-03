// ===== PhysicsIR — 物理理解层核心数据模型 =====
// RoboMo v6.0 核心：六级物理理解体系 + 字段级来源追踪
// 对应 PRD v6.1 第 4.4 节

// ============================================================
// 物理等级（六级体系）
// ============================================================

export type PhysicsLevel =
  | 0  // Visual Proxy — 纯视觉外观，无物理
  | 1  // Geometric — 有碰撞几何
  | 2  // Kinematic — 运动学精确（限位/IK可信）
  | 3  // Dynamic — 动力学估计（质量/惯性/力矩）
  | 4  // Functional — 功能语义（物体角色/交互逻辑）
  | 5; // Calibrated Physical — 实测校准，工程可信

export const PHYSICS_LEVELS: Array<{
  level: PhysicsLevel;
  name: string;
  shortName: string;
  color: string;
  description: string;
}> = [
  { level: 0, name: 'Visual Proxy', shortName: '视觉级', color: '#94a3b8', description: '纯视觉外观，无物理语义' },
  { level: 1, name: 'Geometric', shortName: '几何级', color: '#22d3ee', description: '有碰撞几何，可做碰撞检测' },
  { level: 2, name: 'Kinematic', shortName: '运动学级', color: '#3b82f6', description: '运动学精确，限位/IK可信' },
  { level: 3, name: 'Dynamic', shortName: '动力学级', color: '#a855f7', description: '有质量/惯性/力矩，动力学估计' },
  { level: 4, name: 'Functional', shortName: '语义级', color: '#ec4899', description: '功能语义，物体角色识别' },
  { level: 5, name: 'Calibrated', shortName: '校准级', color: '#22c55e', description: '实测校准，工程可信' },
];

// ============================================================
// 字段级来源追踪
// ============================================================

export type PropertySource =
  | 'urdf'           // URDF 官方数据
  | 'asset'          // 外部资产自带的元数据（glTF extras / USD schema 等）
  | 'simulator'      // 仿真器计算
  | 'measured'       // 实测校准
  | 'estimated'      // 知识库/AI 估计
  | 'manual'         // 用户手动设置
  | 'default';       // 默认值

export interface PhysicsProperty<T = number> {
  value: T;
  source: PropertySource;
  confidence?: number;           // 0-1，仅估计值有
  estimatedBy?: string;          // 估计方法/模型版本
  confirmedBy?: string;          // 确认人/校准设备
  calibrationDate?: string;      // 校准日期
  lastModified?: string;         // 最后修改时间
}

// 来源等级颜色（用于 UI 标记）
export const SOURCE_COLORS: Record<PropertySource, string> = {
  measured: '#22c55e',    // 绿色 — 最高可信度
  urdf: '#3b82f6',        // 蓝色 — 官方数据
  asset: '#0ea5e9',       // 青色 — 外部资产元数据
  simulator: '#a855f7',   // 紫色 — 仿真结果
  estimated: '#f97316',   // 橙色 — AI/规则推断
  manual: '#eab308',      // 黄色 — 用户输入
  default: '#94a3b8',     // 灰色 — 兜底值
};

export const SOURCE_LABELS: Record<PropertySource, string> = {
  measured: '实测校准',
  urdf: 'URDF 权威',
  asset: '资产元数据',
  simulator: '仿真器计算',
  estimated: '知识库估计',
  manual: '手动设置',
  default: '默认值',
};

// ============================================================
// 材料库
// ============================================================

export interface MaterialDef {
  id: string;
  name: string;
  category: 'metal' | 'plastic' | 'rubber' | 'composite' | 'wood' | 'glass' | 'other';
  density: number;          // kg/m³
  staticFriction: number;   // 静摩擦系数
  dynamicFriction: number;  // 动摩擦系数
  restitution: number;      // 弹性系数
  youngsModulus?: number;   // 杨氏模量 (Pa)
  typicalUse: string;       // 典型用途
  color: string;            // 显示颜色
}

export const MATERIAL_LIBRARY: MaterialDef[] = [
  // 金属
  { id: 'steel', name: '钢', category: 'metal', density: 7850, staticFriction: 0.6, dynamicFriction: 0.4, restitution: 0.1, youngsModulus: 200e9, typicalUse: '结构件、关节', color: '#71717a' },
  { id: 'aluminum', name: '铝', category: 'metal', density: 2700, staticFriction: 0.5, dynamicFriction: 0.3, restitution: 0.15, youngsModulus: 70e9, typicalUse: '外壳、连杆', color: '#d4d4d8' },
  { id: 'stainless_steel', name: '不锈钢', category: 'metal', density: 7900, staticFriction: 0.6, dynamicFriction: 0.35, restitution: 0.1, youngsModulus: 193e9, typicalUse: '食品/医疗机器人', color: '#a1a1aa' },
  { id: 'titanium', name: '钛合金', category: 'metal', density: 4506, staticFriction: 0.55, dynamicFriction: 0.35, restitution: 0.1, youngsModulus: 116e9, typicalUse: '高端医疗/航空', color: '#94a3b8' },
  { id: 'brass', name: '黄铜', category: 'metal', density: 8500, staticFriction: 0.5, dynamicFriction: 0.3, restitution: 0.05, youngsModulus: 100e9, typicalUse: '齿轮、轴承', color: '#d4a574' },

  // 塑料
  { id: 'abs', name: 'ABS 塑料', category: 'plastic', density: 1050, staticFriction: 0.4, dynamicFriction: 0.25, restitution: 0.3, youngsModulus: 2.3e9, typicalUse: '外壳、按钮', color: '#e5e7eb' },
  { id: 'nylon', name: '尼龙', category: 'plastic', density: 1150, staticFriction: 0.35, dynamicFriction: 0.2, restitution: 0.2, youngsModulus: 2.4e9, typicalUse: '齿轮、轴承', color: '#fef3c7' },
  { id: 'pom', name: 'POM 聚甲醛', category: 'plastic', density: 1410, staticFriction: 0.3, dynamicFriction: 0.18, restitution: 0.25, youngsModulus: 2.8e9, typicalUse: '精密齿轮', color: '#fafafa' },
  { id: 'polyurethane', name: '聚氨酯', category: 'plastic', density: 1200, staticFriction: 0.8, dynamicFriction: 0.6, restitution: 0.6, youngsModulus: 0.05e9, typicalUse: '缓冲、减震', color: '#fda4af' },

  // 橡胶
  { id: 'nitrile_rubber', name: '丁腈橡胶', category: 'rubber', density: 950, staticFriction: 1.2, dynamicFriction: 0.8, restitution: 0.7, typicalUse: '夹爪、缓冲', color: '#374151' },
  { id: 'silicone', name: '硅胶', category: 'rubber', density: 1150, staticFriction: 1.0, dynamicFriction: 0.7, restitution: 0.6, typicalUse: '柔软夹爪', color: '#f8fafc' },

  // 复合材料
  { id: 'carbon_fiber', name: '碳纤维复合', category: 'composite', density: 1600, staticFriction: 0.4, dynamicFriction: 0.25, restitution: 0.15, youngsModulus: 150e9, typicalUse: '高端机械臂', color: '#18181b' },
  { id: 'fiberglass', name: '玻璃纤维', category: 'composite', density: 2000, staticFriction: 0.45, dynamicFriction: 0.3, restitution: 0.2, youngsModulus: 70e9, typicalUse: '结构件', color: '#d4d4d8' },

  // 其他
  { id: 'wood', name: '木材', category: 'wood', density: 550, staticFriction: 0.5, dynamicFriction: 0.35, restitution: 0.2, youngsModulus: 10e9, typicalUse: '工作台、工件', color: '#a16207' },
  { id: 'glass', name: '玻璃', category: 'glass', density: 2500, staticFriction: 0.6, dynamicFriction: 0.4, restitution: 0.05, youngsModulus: 70e9, typicalUse: '工件、透明罩', color: '#e0f2fe' },
  { id: 'foam', name: '泡沫', category: 'other', density: 50, staticFriction: 0.8, dynamicFriction: 0.6, restitution: 0.3, typicalUse: '缓冲、包装', color: '#fef3c7' },
];

export function getMaterial(id: string): MaterialDef | undefined {
  return MATERIAL_LIBRARY.find(m => m.id === id);
}

// ============================================================
// 碰撞体定义
// ============================================================

export type ColliderShape = 'box' | 'sphere' | 'cylinder' | 'capsule' | 'convex_hull' | 'mesh';

export interface ColliderDef {
  id: string;
  shape: ColliderShape;
  position: [number, number, number];     // 相对于 link 坐标系
  rotation: [number, number, number, number]; // 四元数 xyzw
  size: number | [number, number, number];   // 形状参数
  source: PropertySource;
  volume?: PhysicsProperty<number>;       // m³
  isSensor?: boolean;                     // 传感器（只检测不响应）
  isProxy?: boolean;                      // 代理几何（包围盒近似），不代表真实形状
}

// ============================================================
// 连杆物理属性
// ============================================================

export interface LinkPhysics {
  id: string;
  name: string;

  // 质量
  mass: PhysicsProperty<number>;          // kg

  // 质心位置（相对于 link 坐标系）
  centerOfMass: PhysicsProperty<[number, number, number]>; // m

  // 惯性张量（相对于质心，link 坐标系方向）
  inertia: PhysicsProperty<{
    ixx: number; ixy: number; ixz: number;
    iyy: number; iyz: number;
    izz: number;
  }>; // kg·m²

  // 碰撞体
  colliders: ColliderDef[];

  // 材料
  material: PhysicsProperty<string>;     // 材料 ID

  // 摩擦
  friction?: PhysicsProperty<number>;
  restitution?: PhysicsProperty<number>;

  // 资产里没声明、需要下游补齐的字段名（值为 0 只作占位，不可当实测）
  missingFields?: string[];
}

export type LinkDynamicsField = 'mass' | 'centerOfMass' | 'inertia';
export type LinkDynamicsFieldState = 'usable' | 'missing' | 'invalid';

export function isPositiveDefiniteInertia(value: LinkPhysics['inertia']['value'] | undefined): boolean {
  if (!value) return false;
  const { ixx, ixy, ixz, iyy, iyz, izz } = value;
  if (![ixx, ixy, ixz, iyy, iyz, izz].every(Number.isFinite)) return false;
  if (ixx <= 0 || ixx * iyy - ixy * ixy <= 0) return false;
  const det = ixx * (iyy * izz - iyz * iyz)
    - ixy * (ixy * izz - iyz * ixz)
    + ixz * (ixy * iyz - iyy * ixz);
  const scale = Math.max(ixx, iyy, izz, 1e-12);
  return det > 16 * Number.EPSILON * scale ** 3;
}

export function inspectLinkDynamics(link: LinkPhysics | undefined): Record<LinkDynamicsField, LinkDynamicsFieldState> {
  const missing = new Set(link?.missingFields ?? []);
  const mass = link?.mass?.value;
  const com = link?.centerOfMass?.value;
  const inertia = link?.inertia?.value;
  return {
    mass: missing.has('mass') || mass == null
      ? 'missing'
      : Number.isFinite(mass) && mass > 0 ? 'usable' : 'invalid',
    centerOfMass: missing.has('centerOfMass') || com == null
      ? 'missing'
      : Array.isArray(com) && com.length === 3 && com.every(Number.isFinite) ? 'usable' : 'invalid',
    inertia: missing.has('inertia') || inertia == null
      ? 'missing'
      : isPositiveDefiniteInertia(inertia) ? 'usable' : 'invalid',
  };
}

export function isLinkDynamicsUsable(link: LinkPhysics | undefined): boolean {
  return Object.values(inspectLinkDynamics(link)).every(state => state === 'usable');
}

export function assertLinkDynamicsUsable(linkName: string, link: LinkPhysics | undefined): void {
  const state = inspectLinkDynamics(link);
  if (state.mass === 'missing') throw new Error(`${linkName} 缺少可用质量，无法编译真实动力学`);
  if (state.mass === 'invalid') throw new Error(`${linkName} 质量必须为有限正数`);
  if (state.centerOfMass === 'missing') throw new Error(`${linkName} 缺少可用质心，无法编译真实动力学`);
  if (state.centerOfMass === 'invalid') throw new Error(`${linkName} 质心必须是有限三维向量`);
  if (state.inertia === 'missing') throw new Error(`${linkName} 缺少可用惯量，无法编译真实动力学`);
  if (state.inertia === 'invalid') throw new Error(`${linkName} 惯量不是正定有限张量`);
}

export function assertSceneObjectMassUsable(objectName: string, mass: number | undefined): void {
  if (mass == null) throw new Error(`${objectName} 缺少可用质量，无法编译动态自由体`);
  if (!Number.isFinite(mass) || mass <= 0) throw new Error(`${objectName} 质量必须为有限正数`);
}

// ============================================================
// 关节物理属性
// ============================================================

export interface JointPhysics {
  id: string;
  name: string;

  // 运动学参数
  position: PhysicsProperty<number>;     // 当前位置（角度或位移）
  velocity: PhysicsProperty<number>;     // 当前速度

  // 限位
  lowerLimit?: PhysicsProperty<number>;
  upperLimit?: PhysicsProperty<number>;
  velocityLimit?: PhysicsProperty<number>;   // 额定速度
  accelerationLimit?: PhysicsProperty<number>; // 额定加速度
  jerkLimit?: PhysicsProperty<number>;       // 额定加加速度

  // 动力学参数
  torqueLimit?: PhysicsProperty<number>;     // 额定力矩 N·m
  damping?: PhysicsProperty<number>;         // 阻尼
  friction?: PhysicsProperty<number>;        // 关节摩擦

  // 电机参数
  motorPower?: PhysicsProperty<number>;      // 功率 W
  gearRatio?: PhysicsProperty<number>;       // 减速比

  // 资产里没声明、需要下游补齐的字段名
  missingFields?: string[];
}

// ============================================================
// 功能语义（Level 4）
// ============================================================

export type FunctionalRole =
  | 'part'           // 工件
  | 'worktable'      // 工作台
  | 'conveyor'       // 传送带
  | 'feeder'         // 料仓
  | 'fixture'        // 夹具
  | 'obstacle'       // 障碍物
  | 'sensor'         // 传感器
  | 'tool'           // 工具/末端执行器
  | 'unknown';       // 未知

export interface FunctionalSemantics {
  role: PhysicsProperty<FunctionalRole>;
  confidence: number;               // 识别置信度 0-1
  method: 'manual' | 'rule_based' | 'ai' | 'vision_augmented'; // 识别方法
  properties?: Record<string, PhysicsProperty>; // 角色特定属性
}

// ============================================================
// PhysicsIR 顶层结构
// ============================================================

export interface PhysicsIR {
  version: '1.0';

  // 整体物理等级
  level: PhysicsLevel;

  // 机器人连杆物理属性
  links: Record<string, LinkPhysics>;

  // 关节物理属性
  joints: Record<string, JointPhysics>;

  // 整机属性
  robot?: {
    totalMass?: PhysicsProperty<number>;
    payload?: PhysicsProperty<number>;      // 额定负载
    reach?: PhysicsProperty<number>;        // 工作半径
    repeatability?: PhysicsProperty<number>; // 重复定位精度
  };

  // 场景物体物理属性
  objects?: Record<string, {
    mass: PhysicsProperty<number>;
    colliders: ColliderDef[];
    material: PhysicsProperty<string>;
    functional?: FunctionalSemantics;
    isStatic: boolean;
  }>;

  // 仿真器配置
  simulator: {
    engine: 'builtin' | 'mujoco' | 'gazebo' | 'isaac';
    gravity: [number, number, number];
    timestep: number;
    isRunning: boolean;
  };

  // 物理补全信息
  completion?: {
    hasCompleted: boolean;
    completedAt: string;
    method: string;           // 补全方法
    sourceLevel: PropertySource; // 补全结果的来源等级
    estimatedAccuracy: number;    // 估计准确度 0-1
  };

  // 校准信息（Level 5）
  calibration?: {
    calibrated: boolean;
    calibrationDate?: string;
    method?: string;          // 校准方法
    accuracy?: number;        // 校准精度
    calibratedBy?: string;    // 校准设备/人员
  };

  // 模型族知识库匹配（官方参数先验，robot-knowledge-base.ts 写入）
  kbMatch?: {
    familyId: string;
    brand: string;
    model: string;
    confidence: number;
    matchedText: string;
    appliedFields: number;
    matchedAt: string;
    note?: string;
  };
}

// ============================================================
// 物理等级评估
// ============================================================

/**
 * 根据 PhysicsIR 内容评估当前物理等级
 */
export function evaluatePhysicsLevel(physics: Partial<PhysicsIR>): PhysicsLevel {
  // Level 0: 什么都没有
  if (!physics) return 0;

  const links = physics.links || {};
  const joints = physics.joints || {};
  const linkCount = Object.keys(links).length;
  const jointCount = Object.keys(joints).length;

  // Level 3: 有质量 + 惯性 + 力矩限制
  // 仅「字段存在」不够：missingFields 明确标记的缺失值和非有限/负对角惯量
  // 都不能把空占位 0 当成动力学级数据，否则 L3 质检会在假数据上空转。
  const inertiaUsable = (value: LinkPhysics['inertia']['value'] | undefined) => {
    if (!value) return false;
    const components = [value.ixx, value.ixy, value.ixz, value.iyy, value.iyz, value.izz];
    if (!components.every(Number.isFinite)) return false;
    return value.ixx >= 0 && value.iyy >= 0 && value.izz >= 0;
  };
  const hasMass = linkCount > 0 && Object.values(links).every(
    l => l.mass?.value != null && !l.missingFields?.includes('mass'),
  );
  const hasInertia = linkCount > 0 && Object.values(links).every(
    l => l.inertia?.value != null && !l.missingFields?.includes('inertia') && inertiaUsable(l.inertia.value),
  );
  // 校准标记不能越过已声明连杆的缺失/非法动力学字段；无机型连杆的知识库校准仍可成立。
  const hasInvalidDynamics = linkCount > 0 && Object.values(links).some(link =>
    link.mass?.value == null
    || link.missingFields?.includes('mass')
    || !link.inertia?.value
    || link.missingFields?.includes('inertia')
    || !inertiaUsable(link.inertia.value),
  );
  if (physics.calibration?.calibrated && !hasInvalidDynamics) return 5;

  // Level 4: 有功能语义
  const objects = physics.objects || {};
  const hasFunctional = Object.values(objects).some(o => o.functional && o.functional.role.value !== 'unknown');
  if (hasFunctional) return 4;

  const hasTorqueLimit = jointCount > 0 && Object.values(joints).every(j => j.torqueLimit?.value != null);
  if (hasMass && hasInertia && hasTorqueLimit) return 3;

  // Level 2: 有关节定义 + 限位
  const hasJointLimits = jointCount > 0 && Object.values(joints).every(
    j => j.lowerLimit?.value != null && j.upperLimit?.value != null
  );
  if (hasJointLimits && jointCount > 0) return 2;

  // Level 1: 有碰撞体
  const hasColliders = linkCount > 0 && Object.values(links).some(l => (l.colliders?.length ?? 0) > 0);
  if (hasColliders) return 1;

  return 0;
}

/**
 * 获取下一个可提升的等级及方法
 */
export function getNextLevelInfo(currentLevel: PhysicsLevel): {
  nextLevel: PhysicsLevel | null;
  method: string;
  estimatedTime: string;
  canAutoComplete: boolean;
} {
  switch (currentLevel) {
    case 0:
      return { nextLevel: 1, method: '一键补全碰撞体（几何推断）', estimatedTime: '<5 秒', canAutoComplete: true };
    case 1:
      return { nextLevel: 2, method: '定义关节和限位（需 URDF 或手动）', estimatedTime: '1-10 分钟', canAutoComplete: false };
    case 2:
      return { nextLevel: 3, method: '一键补全动力学属性（知识库推断）', estimatedTime: '<10 秒', canAutoComplete: true };
    case 3:
      return { nextLevel: 4, method: '定义物体功能角色', estimatedTime: '手动操作', canAutoComplete: false };
    case 4:
      return { nextLevel: 5, method: '采纳官方机型参数（知识库）或导入实测数据校准', estimatedTime: '需官方机型匹配或外部数据', canAutoComplete: false };
    case 5:
      return { nextLevel: null, method: '已达到最高等级', estimatedTime: '—', canAutoComplete: false };
    default:
      return { nextLevel: null, method: '未知', estimatedTime: '—', canAutoComplete: false };
  }
}

/**
 * 检查某功能在当前物理等级下是否可用
 */
export function isFeatureAvailable(feature: string, level: PhysicsLevel): {
  available: boolean;
  requiredLevel: PhysicsLevel;
} {
  const featureRequirements: Record<string, PhysicsLevel> = {
    // 可视化
    'visual_render': 0,
    // 运动学
    'fk_rotation': 2,
    'ik_solver': 2,
    'trajectory_line': 2,
    'workspace_cloud': 2,
    'joint_data_labels': 2,
    'numerical_qc': 2,
    // 物理
    'collision_detection': 1,
    'torque_heatmap': 3,
    'physics_qc': 3,
    'simulator': 3,
    'com_trajectory': 3,
    'force_vectors': 3,
    // 语义
    'grasp_quality': 4,
    'functional_semantics': 4,
  };

  const required = featureRequirements[feature] ?? 0;
  return {
    available: level >= required,
    requiredLevel: required,
  };
}

// ============================================================
// 默认 PhysicsIR（空模板）
// ============================================================

export function createDefaultPhysicsIR(): PhysicsIR {
  return {
    version: '1.0',
    level: 0,
    links: {},
    joints: {},
    simulator: {
      engine: 'builtin',
      gravity: [0, -9.81, 0],
      timestep: 1 / 60,
      isRunning: false,
    },
  };
}

/**
 * 创建带有基本运动学数据的 PhysicsIR（从 RobotConfig 转换）
 */
export function createKinematicPhysicsIR(
  robotJoints: Array<{ key: string; name: string; lower: number; upper: number }>,
  linkNames: string[] = [],
): PhysicsIR {
  const physics = createDefaultPhysicsIR();

  // 关节
  for (const j of robotJoints) {
    physics.joints[j.key] = {
      id: j.key,
      name: j.name,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
      lowerLimit: { value: j.lower, source: 'urdf' },
      upperLimit: { value: j.upper, source: 'urdf' },
      velocityLimit: { value: 180, source: 'default' }, // 默认 180°/s
    };
  }

  // 连杆（占位）
  for (const name of linkNames) {
    physics.links[name] = {
      id: name,
      name,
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

  physics.level = evaluatePhysicsLevel(physics);
  return physics;
}

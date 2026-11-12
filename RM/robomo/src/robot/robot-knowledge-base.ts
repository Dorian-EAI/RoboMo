// ===== 机器人模型族知识库 =====
// 内置主流商用机械臂官方规格（厂家数据手册），按名称模式识别机型，
// 将官方参数作为「家族先验」填充 PhysicsIR 缺失字段。
//
// 来源标注：source='estimated' + estimatedBy='robot-kb:<model>' + confidence
// 覆盖策略：只填充 default/estimated 来源的缺失字段，绝不覆盖 urdf/measured/manual/simulator。
//
// 规格来源（2026-09-07 核对）：
// - UR e-Series 官方规格手册（payload/reach/mass/repeatability/速度）
//   https://www.universal-robots.com（e-Series Brochure / 技术规格）
// - UR 关节最大力矩：UR 官方论坛开发支持（Ebbe, UR+ Development Support）
//   https://forum.universal-robots.com/t/maximum-axis-speed-acceleration/13338
// - Franka Emika Panda 官方数据手册（3kg / 855mm / ±0.1mm / J1-J4 87Nm / J5-J7 12Nm）

import type { PhysicsIR, LinkPhysics, JointPhysics, PropertySource } from './physics-ir';

// ============================================================
// 类型
// ============================================================

export interface RobotFamilySpec {
  id: string;
  brand: string;
  model: string;
  /** 名称识别模式（不区分大小写，对 robot name / URDF name 全文匹配） */
  patterns: RegExp[];
  /** 可控关节数（识别时校验） */
  dof: number;
  payloadKg: number;
  reachM: number;
  /** 整机质量 kg */
  totalMassKg: number;
  /** ISO 9283 位姿重复性 ±mm */
  repeatabilityMm: number;
  /** 各关节最大力矩 N·m（基座 → 腕），长度 = dof */
  jointTorquesNm?: number[];
  /** 各关节最大速度 °/s（基座 → 腕），长度 = dof */
  jointSpeedsDeg?: number[];
  /** 各关节工作范围 [min, max]°（基座 → 腕），长度 = dof；支持非对称限位 */
  jointLimitsDeg?: Array<[number, number]>;
  note: string;
}

export interface ModelFamilyMatch {
  family: RobotFamilySpec;
  /** 匹配来源文本 */
  matchedText: string;
  /** 识别置信度 0-1 */
  confidence: number;
  /** dof 是否与机型一致（不一致时仍匹配但置信度降级） */
  dofConsistent: boolean;
}

export interface FamilyPriorResult {
  physics: PhysicsIR;
  /** 实际填充的字段路径 */
  applied: string[];
  /** 因已有更高可信来源而跳过的字段路径 */
  skipped: string[];
}

// ============================================================
// 官方规格库
// ============================================================

export const ROBOT_FAMILY_LIBRARY: RobotFamilySpec[] = [
  {
    id: 'ur3e',
    brand: 'Universal Robots',
    model: 'UR3e',
    patterns: [/(?<![a-z0-9])ur[-_ ]?3e(?![a-z0-9])/i, /(?<![a-z0-9])ur3e(?![a-z0-9])/i],
    dof: 6,
    payloadKg: 3,
    reachM: 0.5,
    totalMassKg: 11.2,
    repeatabilityMm: 0.03,
    jointTorquesNm: [56, 56, 28, 12, 12, 12],
    jointSpeedsDeg: [180, 180, 180, 360, 360, 360],
    jointLimitsDeg: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]],
    note: 'e-Series 协作臂；腕3 无限旋转',
  },
  {
    id: 'ur5e',
    brand: 'Universal Robots',
    model: 'UR5e',
    patterns: [/(?<![a-z0-9])ur[-_ ]?5e(?![a-z0-9])/i, /(?<![a-z0-9])ur5e(?![a-z0-9])/i],
    dof: 6,
    payloadKg: 5,
    reachM: 0.85,
    totalMassKg: 20.6, // 含缆线（数据手册）；裸机 18.4 kg
    repeatabilityMm: 0.03,
    jointTorquesNm: [150, 150, 150, 28, 28, 28],
    jointSpeedsDeg: [180, 180, 180, 180, 180, 180],
    jointLimitsDeg: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]],
    note: 'e-Series 协作臂，最广泛使用的 5kg 级',
  },
  {
    id: 'ur10e',
    brand: 'Universal Robots',
    model: 'UR10e',
    patterns: [/(?<![a-z0-9])ur[-_ ]?10e(?![a-z0-9])/i, /(?<![a-z0-9])ur10e(?![a-z0-9])/i],
    dof: 6,
    payloadKg: 12.5,
    reachM: 1.3,
    totalMassKg: 33.5,
    repeatabilityMm: 0.05,
    jointTorquesNm: [330, 330, 150, 56, 56, 56],
    jointSpeedsDeg: [120, 120, 180, 180, 180, 180],
    jointLimitsDeg: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]],
    note: 'e-Series 中大型协作臂',
  },
  {
    id: 'ur16e',
    brand: 'Universal Robots',
    model: 'UR16e',
    patterns: [/(?<![a-z0-9])ur[-_ ]?16e(?![a-z0-9])/i, /(?<![a-z0-9])ur16e(?![a-z0-9])/i],
    dof: 6,
    payloadKg: 16,
    reachM: 0.9,
    totalMassKg: 33.1,
    repeatabilityMm: 0.05,
    jointTorquesNm: [330, 330, 150, 56, 56, 56],
    jointSpeedsDeg: [120, 120, 180, 180, 180, 180],
    jointLimitsDeg: [[-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360], [-360, 360]],
    note: 'e-Series 重载紧凑型',
  },
  {
    id: 'franka_panda',
    brand: 'Franka Emika',
    model: 'Panda',
    patterns: [/(?<![a-z0-9])panda(?![a-z0-9])/i, /(?<![a-z0-9])franka(?![a-z0-9])/i],
    dof: 7,
    payloadKg: 3,
    reachM: 0.855,
    totalMassKg: 18,
    repeatabilityMm: 0.1,
    jointTorquesNm: [87, 87, 87, 87, 12, 12, 12],
    jointSpeedsDeg: [150, 150, 150, 180, 180, 180, 180],
    jointLimitsDeg: [[-166, 166], [-100, 100], [-166, 166], [-100, 100], [-166, 166], [-100, 100], [-166, 166]],
    note: '7 自由度力控科研臂',
  },
  {
    id: 'xarm6',
    brand: 'UFACTORY',
    model: 'xArm6',
    patterns: [/(?<![a-z0-9])xarm[-_ ]?6(?![a-z0-9])/i, /(?<![a-z0-9])xarm6(?![a-z0-9])/i],
    dof: 6,
    payloadKg: 5,
    reachM: 0.7,
    totalMassKg: 12.5, // 仅机械臂（官方文档）
    repeatabilityMm: 0.1,
    // 关节力矩官方未公布 → 不填
    jointSpeedsDeg: [180, 180, 180, 180, 180, 180],
    jointLimitsDeg: [[-360, 360], [-117, 116], [-219, 10], [-360, 360], [-97, 180], [-360, 360]],
    note: '碳纤维协作臂，关节力矩官方未公布',
  },
  {
    id: 'kuka_iiwa14',
    brand: 'KUKA',
    model: 'LBR iiwa 14 R820',
    patterns: [/(?<![a-z0-9])iiwa[-_ ]?14(?![a-z0-9])/i, /(?<![a-z0-9])iiwa(?![a-z0-9])/i, /(?<![a-z0-9])lbr[-_ ]?14(?![a-z0-9])/i],
    dof: 7,
    payloadKg: 14,
    reachM: 0.82,
    totalMassKg: 29.9,
    repeatabilityMm: 0.15,
    // KUKA 标准数据手册不公布单轴力矩 → 不填
    jointSpeedsDeg: [85, 85, 100, 75, 130, 135, 135],
    jointLimitsDeg: [[-170, 170], [-120, 120], [-170, 170], [-120, 120], [-170, 170], [-120, 120], [-175, 175]],
    note: '7 轴力控轻量臂（14kg 级）；iiwa 7 R800 另有规格，本条按 14 R820',
  },
  {
    id: 'mycobot_280',
    brand: 'Elephant Robotics',
    model: 'myCobot 280 M5',
    patterns: [/(?<![a-z0-9])mycobot(?![a-z0-9])/i, /(?<![a-z0-9])280[-_ ]?m5(?![a-z0-9])/i],
    dof: 6,
    payloadKg: 0.25,
    reachM: 0.28,
    totalMassKg: 0.8,
    repeatabilityMm: 0.5,
    // 关节力矩/速度官方未公布 → 不填
    jointLimitsDeg: [[-165, 165], [-165, 165], [-165, 165], [-165, 165], [-165, 165], [-175, 175]],
    note: '教育/创客桌面臂；J6 范围官方文档页为 ±175°（产品页 ±179°，取文档）',
  },
  {
    id: 'dobot_mg400',
    brand: 'Dobot',
    model: 'MG400',
    patterns: [/(?<![a-z0-9])mg400(?![a-z0-9])/i, /(?<![a-z0-9])mg[-_ ]?400(?![a-z0-9])/i],
    dof: 4,
    payloadKg: 0.75, // 额定 500g / 最大 750g，取最大值
    reachM: 0.44,
    totalMassKg: 8,
    repeatabilityMm: 0.05,
    // 关节力矩官方未公布 → 不填
    jointSpeedsDeg: [300, 300, 300, 300],
    jointLimitsDeg: [[-160, 160], [-25, 85], [-25, 105], [-360, 360]],
    note: '桌面级四轴 SCARA 型协作臂；J4 范围官方中国站 ±360°（部分代理页 ±180°，取官方）',
  },
];

// ============================================================
// 识别
// ============================================================

/**
 * 按名称识别机器人模型族。
 * @param name 机器人名称（RobotConfig.name / URDF robot name / 用户输入）
 * @param hint 可选 dof 提示（机器人关节数），不一致时降置信度
 */
export function detectModelFamily(
  name: string,
  hint?: { dof?: number },
): ModelFamilyMatch | null {
  if (!name) return null;
  for (const family of ROBOT_FAMILY_LIBRARY) {
    for (const p of family.patterns) {
      const m = name.match(p);
      if (m) {
        const dofConsistent = hint?.dof != null ? hint.dof === family.dof : true;
        return {
          family,
          matchedText: m[0],
          confidence: dofConsistent ? 0.95 : 0.6,
          dofConsistent,
        };
      }
    }
  }
  return null;
}

// ============================================================
// 先验应用
// ============================================================

const OVERWRITABLE: ReadonlySet<PropertySource> = new Set(['default', 'estimated']);

function canOverwrite(prop: { source: PropertySource } | undefined): boolean {
  // 缺失或低可信来源才允许填充
  return prop == null || OVERWRITABLE.has(prop.source);
}

function kbProp<T>(value: T, model: string, confidence = 0.95) {
  return {
    value,
    source: 'estimated' as PropertySource,
    confidence,
    estimatedBy: `robot-kb:${model}`,
    lastModified: new Date().toISOString(),
  };
}

/**
 * 将识别到的机型官方参数作为先验写入 PhysicsIR。
 * 只填充缺失（无值或 default/estimated 来源）的字段，不覆盖 urdf/measured/manual/simulator。
 * 关节按 PhysicsIR 中 keys 顺序与规格数组一一对应（数量需等于 dof）。
 */
export function applyFamilyPrior(
  physics: PhysicsIR,
  match: ModelFamilyMatch,
): FamilyPriorResult {
  const f = match.family;
  const next: PhysicsIR = JSON.parse(JSON.stringify(physics));
  const applied: string[] = [];
  const skipped: string[] = [];
  const estBy = `robot-kb:${f.model}`;

  // ---- 整机 ----
  next.robot = { ...(next.robot ?? {}) };
  const robotFields: Array<[keyof NonNullable<PhysicsIR['robot']>, number, string]> = [
    ['totalMass', f.totalMassKg, 'kg'],
    ['payload', f.payloadKg, 'kg'],
    ['reach', f.reachM, 'm'],
    ['repeatability', f.repeatabilityMm, 'mm'],
  ];
  for (const [key, value, unit] of robotFields) {
    const path = `robot.${key}`;
    const existing = next.robot[key];
    if (!canOverwrite(existing as { source: PropertySource } | undefined)) {
      skipped.push(path);
      continue;
    }
    next.robot[key] = kbProp(value, f.model);
    applied.push(path);
    void unit;
  }

  // ---- 连杆质量：官方未公布单连杆质量，按整机质量在关节链上比例分配 ----
  // 分配权重（基座最重 → 末端最轻）：越靠末端连杆越小
  const linkKeys = Object.keys(next.links);
  if (linkKeys.length > 0) {
    const n = linkKeys.length;
    // 线性衰减权重：w_i = n - i（i=0 基座）
    const totalW = (n * (n + 1)) / 2;
    const endIdx = n - 1;
    for (let i = 0; i < n; i++) {
      const link = next.links[linkKeys[i]];
      if (!canOverwrite(link.mass)) { skipped.push(`links.${linkKeys[i]}.mass`); continue; }
      // 末端执行器段占比小，单独压权
      let w = (n - i) / totalW;
      if (i === endIdx && n > 2) w = 1 / (totalW * 3);
      link.mass = kbProp(f.totalMassKg * w, f.model, 0.7);
      applied.push(`links.${linkKeys[i]}.mass`);
    }
  }

  // ---- 关节：力矩 / 速度 / 限位 ----
  const jointKeys = Object.keys(next.joints);
  const countMatches = jointKeys.length === f.dof;
  if (countMatches) {
    jointKeys.forEach((jk, i) => {
      const joint = next.joints[jk];
      if (f.jointTorquesNm && f.jointTorquesNm[i] != null) {
        if (canOverwrite(joint.torqueLimit as { source: PropertySource } | undefined)) {
          joint.torqueLimit = kbProp(f.jointTorquesNm[i], f.model);
          applied.push(`joints.${jk}.torqueLimit`);
        } else skipped.push(`joints.${jk}.torqueLimit`);
      }
      if (f.jointSpeedsDeg && f.jointSpeedsDeg[i] != null) {
        if (canOverwrite(joint.velocityLimit as { source: PropertySource } | undefined)) {
          joint.velocityLimit = kbProp(f.jointSpeedsDeg[i], f.model);
          applied.push(`joints.${jk}.velocityLimit`);
        } else skipped.push(`joints.${jk}.velocityLimit`);
      }
      const lim = f.jointLimitsDeg?.[i];
      if (lim) {
        if (canOverwrite(joint.lowerLimit as { source: PropertySource } | undefined)) {
          joint.lowerLimit = kbProp(lim[0], f.model, 0.9);
          applied.push(`joints.${jk}.lowerLimit`);
        } else skipped.push(`joints.${jk}.lowerLimit`);
        if (canOverwrite(joint.upperLimit as { source: PropertySource } | undefined)) {
          joint.upperLimit = kbProp(lim[1], f.model, 0.9);
          applied.push(`joints.${jk}.upperLimit`);
        } else skipped.push(`joints.${jk}.upperLimit`);
      }
    });
  }

  // ---- 记录匹配信息 ----
  next.kbMatch = {
    familyId: f.id,
    brand: f.brand,
    model: f.model,
    confidence: match.confidence,
    matchedText: match.matchedText,
    appliedFields: applied.length,
    matchedAt: new Date().toISOString(),
    note: f.note,
  };

  return { physics: next, applied, skipped };
}

/**
 * 一站式：识别 + 应用（返回 null 表示未识别到机型）
 */
export function applyKnowledgeBase(
  physics: PhysicsIR,
  name: string,
  hint?: { dof?: number },
): FamilyPriorResult | null {
  const match = detectModelFamily(name, hint);
  if (!match) return null;
  return applyFamilyPrior(physics, match);
}

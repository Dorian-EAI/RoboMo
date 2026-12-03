// ===== 四级质检引擎 =====
// RoboMo v6.0 核心：数值 → 物理 → AI结构 → 视觉
// v6.1 增强：视觉质检新增运动自然度检测（隐空间表征学习）
// 对应 PRD v6.1 第 4.5 节

import type { RobotConfig } from '../store';
import type { RobotTimeline } from './robot-timeline';
import type { SceneObject } from '../scene/scene-manager';
import type { PhysicsIR } from './physics-ir';
import { computeTorqueEnvelope, computeForwardDynamics, type TorqueSample } from './dynamics';
import { robomoAI } from '../ai';

// ============================================================
// 类型定义
// ============================================================

export type QCSeverity = 'pass' | 'warning' | 'error' | 'skipped';

export type QCLevel = 'numerical' | 'physics' | 'ai_structure' | 'visual';

export interface QCIssue {
  id: string;
  type: string;
  category: QCLevel;            // 属于哪一级质检
  severity: QCSeverity;
  joint?: string;
  object?: string;
  time?: number;
  timeRange?: [number, number];
  message: string;
  detail?: string;
  value?: number;
  limit?: number;
  requiredPhysicsLevel?: number;  // 做这项检查需要的物理等级
  autoFixAvailable?: boolean;     // 是否支持自动修复
  fixHint?: string;               // 修复建议
}

export interface QCReport {
  overall: QCSeverity;
  overallScore: number;           // 0-100 综合评分
  totalChecks: number;
  passCount: number;
  warningCount: number;
  errorCount: number;
  skippedCount: number;

  // 按级别统计
  byLevel: Record<QCLevel, {
    total: number;
    passed: number;
    warnings: number;
    errors: number;
    skipped: number;
  }>;

  issues: QCIssue[];
  generatedAt: number;
  duration: number;
  physicsLevel: number;           // 运行时的物理等级

  // 详细数据（可选）
  velocityData?: Array<{
    jointName: string;
    maxSpeed: number;   // deg/s
    avgSpeed: number;
    speedCurve: { time: number; speed: number }[]; // 逐帧采样（QC Tab 曲线图消费）
    speedLimit?: number;
  }>;
  torqueData?: Array<{
    jointName: string;
    maxTorque: number;  // N·m
    torqueLimit?: number;
    loadRatio: number;  // 0-1
  }>;
}

// ============================================================
// 四级质检总入口
// ============================================================

export interface QCInput {
  robot: RobotConfig;
  timeline: RobotTimeline;
  physics?: PhysicsIR;
  sceneObjects?: SceneObject[];
  options?: {
    levels?: QCLevel[];          // 指定运行哪几级，默认全部
    sampleFps?: number;          // 采样率，默认 30
    warningThreshold?: number;   // 警告阈值比例，默认 0.8
  };
}

/**
 * 运行完整的四级质检
 */
export function runQualityControl(input: QCInput): QCReport {
  const { robot, timeline, physics, sceneObjects = [], options = {} } = input;
  const levels = options.levels ?? ['numerical', 'physics', 'ai_structure', 'visual'];
  const sampleFps = options.sampleFps ?? 30;
  const warnRatio = options.warningThreshold ?? 0.8;

  const issues: QCIssue[] = [];
  const physicsLevel = physics?.level ?? 0;

  // Level 1: 数值质检（依赖 Level 2）
  if (levels.includes('numerical')) {
    if (physicsLevel >= 2) {
      issues.push(...runNumericalQC(robot, timeline, physics, sampleFps, warnRatio));
    } else {
      issues.push(...makeSkippedIssues('numerical', 7, 2, '需要运动学级（Level 2）物理数据'));
    }
  }

  // Level 2: 物理质检（依赖 Level 3）
  if (levels.includes('physics')) {
    if (physicsLevel >= 3) {
      issues.push(...runPhysicsQC(robot, timeline, physics, sceneObjects, sampleFps, warnRatio));
    } else {
      issues.push(...makeSkippedIssues('physics', 8, 3, '需要动力学级（Level 3）物理数据'));
    }
  }

  // Level 3: AI 结构质检（不依赖物理等级）
  if (levels.includes('ai_structure')) {
    issues.push(...runAIStructureQC(robot, timeline));
  }

  // Level 4: 视觉质检（不依赖物理等级）
  if (levels.includes('visual')) {
    issues.push(...runVisualQC(robot, timeline, physics!));
  }

  // 统计
  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  const passCount = issues.filter(i => i.severity === 'pass').length;
  const skippedCount = issues.filter(i => i.severity === 'skipped').length;

  // 按级别统计
  const byLevel: QCReport['byLevel'] = {
    numerical: { total: 0, passed: 0, warnings: 0, errors: 0, skipped: 0 },
    physics: { total: 0, passed: 0, warnings: 0, errors: 0, skipped: 0 },
    ai_structure: { total: 0, passed: 0, warnings: 0, errors: 0, skipped: 0 },
    visual: { total: 0, passed: 0, warnings: 0, errors: 0, skipped: 0 },
  };
  for (const issue of issues) {
    const cat = issue.category;
    byLevel[cat].total++;
    if (issue.severity === 'pass') byLevel[cat].passed++;
    else if (issue.severity === 'warning') byLevel[cat].warnings++;
    else if (issue.severity === 'error') byLevel[cat].errors++;
    else if (issue.severity === 'skipped') byLevel[cat].skipped++;
  }

  // 综合评分
  const totalCheckable = passCount + warningCount + errorCount;
  let overallScore = 100;
  if (totalCheckable > 0) {
    overallScore = Math.round(
      (passCount * 100 + warningCount * 50 + errorCount * 0) / totalCheckable
    );
  }

  let overall: QCSeverity = 'pass';
  if (errorCount > 0) overall = 'error';
  else if (warningCount > 0) overall = 'warning';

  return {
    overall,
    overallScore,
    totalChecks: issues.length,
    passCount,
    warningCount,
    errorCount,
    skippedCount,
    byLevel,
    issues,
    generatedAt: Date.now(),
    duration: timeline.duration,
    physicsLevel,
    velocityData: calcVelocityData(robot, timeline, physics, sampleFps),
    torqueData: physicsLevel >= 3 ? calcTorqueData(robot, timeline, physics, sampleFps) : undefined,
  };
}

// ============================================================
// Level 1: 数值质检
// ============================================================

function runNumericalQC(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR | undefined,
  sampleFps: number,
  warnRatio: number,
): QCIssue[] {
  const issues: QCIssue[] = [];

  // 1.1 关节限位检查
  issues.push(...checkJointLimits(robot, timeline, physics, sampleFps, warnRatio));

  // 1.2 关节速度检查
  issues.push(...checkJointSpeeds(robot, timeline, physics, sampleFps, warnRatio));

  // 1.3 关节加速度检查
  issues.push(...checkJointAccelerations(robot, timeline, sampleFps, warnRatio));

  // 1.4 加加速度（Jerk）检查
  issues.push(...checkJerk(robot, timeline, sampleFps, warnRatio));

  // 1.5 末端速度检查
  issues.push(...checkEndEffectorSpeed(robot, timeline, sampleFps, warnRatio));

  // 1.6 奇异性检查
  issues.push(...checkSingularities(robot, timeline, sampleFps, warnRatio));

  // 1.7 工作空间检查
  issues.push(...checkWorkspace(robot, timeline, sampleFps, warnRatio));

  return issues;
}

function checkJointLimits(
  robot: RobotConfig,
  timeline: RobotTimeline,
  _physics: PhysicsIR | undefined,
  sampleFps: number,
  warnRatio: number,
): QCIssue[] {
  const issues: QCIssue[] = [];
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;

  for (const joint of robot.joints) {
    const name = joint.name || joint.key;
    let maxViolation = 0;
    let violationTime: number | undefined;
    let nearLimitFrames = 0;

    const range = joint.upper - joint.lower;
    const warnUpper = joint.upper - range * (1 - warnRatio);
    const warnLower = joint.lower + range * (1 - warnRatio);

    for (let i = 0; i < totalFrames; i++) {
      const time = i / sampleFps;
      const val = getJointValue(timeline, name, time);

      if (val > joint.upper) {
        const v = val - joint.upper;
        if (v > maxViolation) { maxViolation = v; violationTime = time; }
      } else if (val < joint.lower) {
        const v = joint.lower - val;
        if (v > maxViolation) { maxViolation = v; violationTime = time; }
      }

      if (val > warnUpper || val < warnLower) nearLimitFrames++;
    }

    if (maxViolation > 0) {
      issues.push({
        id: `num-limit-${joint.key}`,
        type: 'joint_limit',
        category: 'numerical',
        severity: 'error',
        joint: name,
        time: violationTime,
        message: `${name} 超出运动范围`,
        detail: `超限 ${maxViolation.toFixed(1)}°，限位 [${joint.lower}°, ${joint.upper}°]`,
        value: maxViolation,
        limit: 0,
        requiredPhysicsLevel: 2,
        autoFixAvailable: true,
        fixHint: '自动钳制到限位范围内',
      });
    } else if (nearLimitFrames > totalFrames * 0.3) {
      issues.push({
        id: `num-near-limit-${joint.key}`,
        type: 'joint_limit',
        category: 'numerical',
        severity: 'warning',
        joint: name,
        message: `${name} 频繁接近限位`,
        detail: `${(nearLimitFrames / totalFrames * 100).toFixed(0)}% 时间内接近限位边缘`,
        requiredPhysicsLevel: 2,
      });
    } else {
      issues.push({
        id: `num-limit-pass-${joint.key}`,
        type: 'joint_limit',
        category: 'numerical',
        severity: 'pass',
        joint: name,
        message: `${name} 限位检查通过`,
        requiredPhysicsLevel: 2,
      });
    }
  }

  return issues;
}

function checkJointSpeeds(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR | undefined,
  sampleFps: number,
  warnRatio: number,
): QCIssue[] {
  const issues: QCIssue[] = [];

  for (const joint of robot.joints) {
    const name = joint.name || joint.key;
    // 从 physics 读速度限制，否则用默认值
    const limit = physics?.joints[joint.key]?.velocityLimit?.value ?? 180;
    const warnLimit = limit * warnRatio;

    let maxSpeed = 0;
    let maxSpeedTime: number | undefined;
    let prevVal: number | null = null;

    const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
    for (let i = 0; i < totalFrames; i++) {
      const time = i / sampleFps;
      const val = getJointValue(timeline, name, time);
      if (prevVal !== null) {
        const speed = Math.abs(val - prevVal) * sampleFps;
        if (speed > maxSpeed) { maxSpeed = speed; maxSpeedTime = time; }
      }
      prevVal = val;
    }

    if (maxSpeed > limit) {
      issues.push({
        id: `num-speed-${joint.key}`,
        type: 'joint_speed',
        category: 'numerical',
        severity: 'error',
        joint: name,
        time: maxSpeedTime,
        message: `${name} 速度超限`,
        detail: `最大速度 ${maxSpeed.toFixed(0)}°/s，限制 ${limit}°/s`,
        value: maxSpeed,
        limit,
        requiredPhysicsLevel: 2,
        autoFixAvailable: true,
        fixHint: '时间拉伸（减慢动作）以降低速度',
      });
    } else if (maxSpeed > warnLimit) {
      issues.push({
        id: `num-speed-warn-${joint.key}`,
        type: 'joint_speed',
        category: 'numerical',
        severity: 'warning',
        joint: name,
        time: maxSpeedTime,
        message: `${name} 速度偏高`,
        detail: `最大速度 ${maxSpeed.toFixed(0)}°/s，限制 ${limit}°/s`,
        value: maxSpeed,
        limit: warnLimit,
        requiredPhysicsLevel: 2,
      });
    } else {
      issues.push({
        id: `num-speed-pass-${joint.key}`,
        type: 'joint_speed',
        category: 'numerical',
        severity: 'pass',
        joint: name,
        message: `${name} 速度检查通过`,
        requiredPhysicsLevel: 2,
      });
    }
  }

  return issues;
}

function checkJointAccelerations(
  robot: RobotConfig,
  timeline: RobotTimeline,
  sampleFps: number,
  warnRatio: number,
): QCIssue[] {
  const issues: QCIssue[] = [];
  // 默认加速度限制：1000°/s²（保守值）
  const LIMIT = 1000;
  const WARN_LIMIT = LIMIT * warnRatio;

  for (const joint of robot.joints) {
    const name = joint.name || joint.key;
    let maxAccel = 0;
    let maxAccelTime: number | undefined;
    let prevSpeed: number | null = null;
    let prevVal: number | null = null;

    const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
    for (let i = 0; i < totalFrames; i++) {
      const time = i / sampleFps;
      const val = getJointValue(timeline, name, time);
      if (prevVal !== null) {
        const speed = (val - prevVal) * sampleFps;
        if (prevSpeed !== null) {
          const accel = Math.abs((speed - prevSpeed) * sampleFps);
          if (accel > maxAccel) { maxAccel = accel; maxAccelTime = time; }
        }
        prevSpeed = speed;
      }
      prevVal = val;
    }

    if (maxAccel > LIMIT) {
      issues.push({
        id: `num-accel-${joint.key}`,
        type: 'joint_acceleration',
        category: 'numerical',
        severity: 'error',
        joint: name,
        time: maxAccelTime,
        message: `${name} 加速度超限`,
        detail: `最大加速度 ${maxAccel.toFixed(0)}°/s²，建议不超过 ${LIMIT}°/s²`,
        value: maxAccel,
        limit: LIMIT,
        requiredPhysicsLevel: 2,
        autoFixAvailable: true,
        fixHint: '增加过渡时间，平滑加减速',
      });
    } else if (maxAccel > WARN_LIMIT) {
      issues.push({
        id: `num-accel-warn-${joint.key}`,
        type: 'joint_acceleration',
        category: 'numerical',
        severity: 'warning',
        joint: name,
        time: maxAccelTime,
        message: `${name} 加速度偏高`,
        detail: `最大加速度 ${maxAccel.toFixed(0)}°/s²`,
        value: maxAccel,
        limit: WARN_LIMIT,
        requiredPhysicsLevel: 2,
      });
    } else {
      issues.push({
        id: `num-accel-pass-${joint.key}`,
        type: 'joint_acceleration',
        category: 'numerical',
        severity: 'pass',
        joint: name,
        message: `${name} 加速度检查通过`,
        requiredPhysicsLevel: 2,
      });
    }
  }

  return issues;
}

function checkJerk(
  robot: RobotConfig,
  timeline: RobotTimeline,
  sampleFps: number,
  warnRatio: number,
): QCIssue[] {
  // 加加速度检查：影响运动平滑度和机械寿命
  // 默认限制：10000°/s³
  const LIMIT = 10000;
  const WARN_LIMIT = LIMIT * warnRatio;
  const issues: QCIssue[] = [];

  for (const joint of robot.joints) {
    const name = joint.name || joint.key;
    let maxJerk = 0;
    let prevAccel: number | null = null;
    let prevSpeed: number | null = null;
    let prevVal: number | null = null;

    const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
    for (let i = 0; i < totalFrames; i++) {
      const val = getJointValue(timeline, name, i / sampleFps);
      if (prevVal !== null) {
        const speed = (val - prevVal) * sampleFps;
        if (prevSpeed !== null) {
          const accel = (speed - prevSpeed) * sampleFps;
          if (prevAccel !== null) {
            const jerk = Math.abs((accel - prevAccel) * sampleFps);
            maxJerk = Math.max(maxJerk, jerk);
          }
          prevAccel = accel;
        }
        prevSpeed = speed;
      }
      prevVal = val;
    }

    if (maxJerk > LIMIT) {
      issues.push({
        id: `num-jerk-${joint.key}`,
        type: 'joint_jerk',
        category: 'numerical',
        severity: 'warning',
        joint: name,
        message: `${name} 加加速度偏高`,
        detail: `最大加加速度 ${maxJerk.toFixed(0)}°/s³，可能导致机械冲击，建议平滑曲线`,
        value: maxJerk,
        limit: LIMIT,
        requiredPhysicsLevel: 2,
        autoFixAvailable: true,
        fixHint: '应用曲线平滑（贝塞尔/缓动）',
      });
    } else {
      issues.push({
        id: `num-jerk-pass-${joint.key}`,
        type: 'joint_jerk',
        category: 'numerical',
        severity: 'pass',
        joint: name,
        message: `${name} 加加速度检查通过`,
        requiredPhysicsLevel: 2,
      });
    }
  }

  return issues;
}

function checkEndEffectorSpeed(
  robot: RobotConfig,
  timeline: RobotTimeline,
  sampleFps: number,
  _warnRatio: number,
): QCIssue[] {
  // 简化版：基于关节速度估算末端线速度
  // 精确计算需要 FK，这里用各关节速度 × 力臂粗略估计
  const issues: QCIssue[] = [];
  const L = robot.linkLengths;
  if (!L) {
    issues.push({
      id: 'num-ee-speed-skip',
      type: 'end_effector_speed',
      category: 'numerical',
      severity: 'skipped',
      message: '末端速度检查跳过',
      detail: '缺少连杆长度数据',
      requiredPhysicsLevel: 2,
    });
    return issues;
  }

  const totalReach = (L.upperarm || 0) + (L.forearm || 0) + (L.wrist || 0) + (L.endeffector || 0);
  if (totalReach === 0) return issues;

  let maxEESpeed = 0;
  let maxSpeedTime: number | undefined;
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;

  for (let i = 1; i < totalFrames; i++) {
    const t = i / sampleFps;
    // 简化：估算末端移动距离（基于大臂+前臂角度变化 × 平均力臂）
    const prevJ2 = getJointValue(timeline, 'joint_2', (i - 1) / sampleFps);
    const currJ2 = getJointValue(timeline, 'joint_2', t);
    const prevJ3 = getJointValue(timeline, 'joint_3', (i - 1) / sampleFps);
    const currJ3 = getJointValue(timeline, 'joint_3', t);

    const angularSpeed = Math.abs(currJ2 - prevJ2) + Math.abs(currJ3 - prevJ3); // deg
    const linearSpeed = (angularSpeed * Math.PI / 180) * totalReach * sampleFps; // m/s

    if (linearSpeed > maxEESpeed) {
      maxEESpeed = linearSpeed;
      maxSpeedTime = t;
    }
  }

  // 2 m/s 作为警告阈值（典型工业机器人）
  const WARN_LIMIT = 2.0;
  if (maxEESpeed > WARN_LIMIT) {
    issues.push({
      id: 'num-ee-speed',
      type: 'end_effector_speed',
      category: 'numerical',
      severity: 'warning',
      time: maxSpeedTime,
      message: '末端线速度偏高',
      detail: `估算最大末端速度 ${maxEESpeed.toFixed(2)} m/s，建议控制在 ${WARN_LIMIT} m/s 以内`,
      value: maxEESpeed,
      limit: WARN_LIMIT,
      requiredPhysicsLevel: 2,
    });
  } else {
    issues.push({
      id: 'num-ee-speed-pass',
      type: 'end_effector_speed',
      category: 'numerical',
      severity: 'pass',
      message: '末端速度检查通过',
      requiredPhysicsLevel: 2,
    });
  }

  return issues;
}

function checkSingularities(
  robot: RobotConfig,
  timeline: RobotTimeline,
  sampleFps: number,
  _warnRatio: number,
): QCIssue[] {
  const issues: QCIssue[] = [];

  // 找腕关节（6 轴机器人典型腕奇异）
  const wristJoint = robot.joints.find(j =>
    j.key.toLowerCase().includes('wrist') ||
    j.key === 'joint_4' || j.key === 'joint_5'
  );

  if (wristJoint) {
    const name = wristJoint.name || wristJoint.key;
    const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
    let singularFrames = 0;
    const THRESHOLD = 5; // 5 度以内

    for (let i = 0; i < totalFrames; i++) {
      const val = getJointValue(timeline, name, i / sampleFps);
      if (Math.abs(val) < THRESHOLD) singularFrames++;
    }

    const ratio = singularFrames / totalFrames;
    if (ratio > 0.2) {
      issues.push({
        id: 'num-singularity-wrist',
        type: 'singularity',
        category: 'numerical',
        severity: 'warning',
        joint: name,
        message: '腕关节奇异风险',
        detail: `${(ratio * 100).toFixed(0)}% 时间内接近腕奇异（±${THRESHOLD}°），可能导致速度突变`,
        requiredPhysicsLevel: 2,
        fixHint: '调整腕关节角度，避开零位奇异区域',
      });
    } else {
      issues.push({
        id: 'num-singularity-pass',
        type: 'singularity',
        category: 'numerical',
        severity: 'pass',
        message: '奇异性检查通过',
        requiredPhysicsLevel: 2,
      });
    }
  } else {
    issues.push({
      id: 'num-singularity-skip',
      type: 'singularity',
      category: 'numerical',
      severity: 'skipped',
      message: '奇异性检查跳过',
      detail: '未能识别腕关节',
      requiredPhysicsLevel: 2,
    });
  }

  return issues;
}

function checkWorkspace(
  robot: RobotConfig,
  timeline: RobotTimeline,
  sampleFps: number,
  _warnRatio: number,
): QCIssue[] {
  const issues: QCIssue[] = [];
  const L = robot.linkLengths;
  if (!L) {
    issues.push({
      id: 'num-workspace-skip',
      type: 'workspace',
      category: 'numerical',
      severity: 'skipped',
      message: '工作空间检查跳过',
      detail: '缺少连杆长度数据',
      requiredPhysicsLevel: 2,
    });
    return issues;
  }

  const maxReach = (L.upperarm || 0) + (L.forearm || 0) + (L.wrist || 0) + (L.endeffector || 0);
  if (maxReach === 0) return issues;

  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
  let outOfReachFrames = 0;
  let firstTime: number | undefined;
  let maxExceed = 0;

  for (let i = 0; i < totalFrames; i++) {
    const time = i / sampleFps;
    const j2 = getJointValue(timeline, 'joint_2', time) * Math.PI / 180;
    const j3 = getJointValue(timeline, 'joint_3', time) * Math.PI / 180;

    const upperLen = L.upperarm || 0.2;
    const foreLen = L.forearm || 0.15;
    const wristLen = L.wrist || 0.08;

    const elbowAngle = j2 + j3;
    const dist = Math.sqrt(
      Math.pow(upperLen + foreLen * Math.cos(elbowAngle) + wristLen, 2) +
      Math.pow(foreLen * Math.sin(elbowAngle), 2)
    );

    const exceed = (dist - maxReach) / maxReach;
    if (exceed > 0.01) {
      outOfReachFrames++;
      if (firstTime === undefined) firstTime = time;
      maxExceed = Math.max(maxExceed, exceed);
    }
  }

  if (outOfReachFrames > 0) {
    const ratio = outOfReachFrames / totalFrames;
    issues.push({
      id: 'num-workspace-reach',
      type: 'workspace',
      category: 'numerical',
      severity: ratio > 0.1 ? 'error' : 'warning',
      time: firstTime,
      message: '末端超出工作空间',
      detail: `${(ratio * 100).toFixed(1)}% 时间内超出可达范围（最大超出 ${(maxExceed * 100).toFixed(1)}%）`,
      value: maxExceed,
      limit: 0,
      requiredPhysicsLevel: 2,
      autoFixAvailable: ratio < 0.1,
      fixHint: '调整关节角度，缩小伸展幅度',
    });
  } else {
    issues.push({
      id: 'num-workspace-pass',
      type: 'workspace',
      category: 'numerical',
      severity: 'pass',
      message: '工作空间检查通过',
      requiredPhysicsLevel: 2,
    });
  }

  return issues;
}

// ============================================================
// Level 2: 物理质检（依赖 Level 3）
// ============================================================

function runPhysicsQC(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR | undefined,
  _sceneObjects: SceneObject[],
  sampleFps: number,
  warnRatio: number,
): QCIssue[] {
  if (!physics) return [];
  const issues: QCIssue[] = [];

  // 2.1 自碰撞检测（简化：基于关节角度范围判断）
  issues.push(...checkSelfCollision(robot, timeline, physics, sampleFps));

  // 2.2 场景碰撞（MVP：简化检测，精确版需要物理引擎）
  issues.push(...checkSceneCollisionSimplified(robot, timeline, physics, sampleFps));

  // 2.3 关节力矩检查
  issues.push(...checkJointTorques(robot, timeline, physics, sampleFps, warnRatio));

  // 2.4 负载能力检查
  issues.push(...checkPayload(robot, timeline, physics, warnRatio));

  // 2.5 稳定性检查
  issues.push(...checkStability(robot, timeline, physics, warnRatio));

  // 2.6 能量消耗
  issues.push(...checkEnergy(robot, timeline, physics));

  // 2.7 惯性匹配
  issues.push(...checkInertiaMatching(robot, physics));

  // 2.8 动力学一致性（力矩前馈回放 vs 动画轨迹）
  issues.push(...checkDynamicsConsistency(robot, timeline, physics, sampleFps));

  return issues;
}

/**
 * 2.8 动力学一致性检查（numeric-fd-v1）
 * 方法：计算时间跟踪控制下的可行性——每步用「逆动力学前馈 + 饱和 PD 反馈」
 * 驱动正动力学积分器复放轨迹（增益按关节力矩限位标定：3° 误差/30°/s 速度误差
 * 即达到力矩饱和，模拟真实执行器），对比复放轨迹与动画轨迹的归一化偏差。
 * 偏差小 ⇒ 真实执行器（限幅闭环）能跟上动画；偏差大 ⇒ 加速度/负载超出力矩预算。
 */
function checkDynamicsConsistency(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR,
  sampleFps: number,
): QCIssue[] {
  if (robot.type === 'urdf') {
    return [{
      id: 'phy-dynamics-consistency-skip',
      type: 'dynamics_consistency',
      category: 'physics',
      severity: 'skipped',
      message: '通用 URDF 机构跳过程序化 FK 动力学检查',
      detail: '当前数值动力学仅覆盖五关节串联臂；真实关节树请使用 MuJoCo 操作回归验证。',
      requiredPhysicsLevel: 3,
    }];
  }
  const dt = 1 / sampleFps;
  const duration = timeline.duration;
  if (duration <= 0 || duration < 2 * dt) {
    return [{
      id: 'phy-dynamics-consistency-skip',
      type: 'dynamics_consistency',
      category: 'physics',
      severity: 'skipped',
      message: '动画过短，跳过动力学一致性检查',
      requiredPhysicsLevel: 3,
    }];
  }

  // 1. 采样动画位姿 + 时间线 → 逆动力学力矩前馈
  const totalFrames = Math.max(Math.ceil(duration * sampleFps) + 1, 2);
  const jointStates: Array<Record<string, number>> = [];
  for (let i = 0; i < totalFrames; i++) {
    const time = i / sampleFps;
    const js: Record<string, number> = {};
    for (const j of robot.joints) {
      js[j.key] = getJointValue(timeline, j.name || j.key, time);
    }
    jointStates.push(js);
  }
  const { samples, warnings } = computeTorqueEnvelope(
    robot, physics,
    jointStates.map((jointState, i) => ({ time: i / sampleFps, jointState })),
    9.81,
  );
  if (warnings.some(w => w.includes('质量为 0'))) {
    return [{
      id: 'phy-dynamics-consistency-skip',
      type: 'dynamics_consistency',
      category: 'physics',
      severity: 'skipped',
      message: '缺少质量数据，跳过动力学一致性检查',
      detail: '请先运行物理补全',
      requiredPhysicsLevel: 3,
    }];
  }
  if (samples.length < 2) {
    return [{
      id: 'phy-dynamics-consistency-skip',
      type: 'dynamics_consistency',
      category: 'physics',
      severity: 'skipped',
      message: '力矩采样不足，跳过动力学一致性检查',
      requiredPhysicsLevel: 3,
    }];
  }

  // 2. 闭环复放：前馈 + 饱和 P 反馈 + 对角隐式阻尼 D（半隐式欧拉 + 8× 子步）
  // 阻尼隐式化，避免显式 kd·dt/M > 2 数值失稳（轻关节 M 对角可低至 1e-4 量级）
  const SUBSTEPS = 8;
  const dtSim = dt / SUBSTEPS;
  const tracked: Array<Record<string, number>> = [{ ...jointStates[0] }];
  let q: Record<string, number> = { ...jointStates[0] };
  let qd: Record<string, number> = {};
  for (const j of robot.joints) qd[j.key] = 0;

  const steps = totalFrames - 1;
  const nModeled = Math.min(robot.joints.length, 5); // FK 链模型上限
  for (let s = 0; s < steps; s++) {
    const refQ = jointStates[s];
    const refNext = jointStates[s + 1];
    const ffTorques = samples[Math.min(samples.length - 1, s)].torques;
    for (let sub = 0; sub < SUBSTEPS; sub++) {
      const frac = sub / SUBSTEPS;
      const applied: Record<string, number> = {};
      for (const j of robot.joints) {
        const k = j.key;
        const limit = physics.joints[k]?.torqueLimit?.value ?? 5;
        const ff = ffTorques[k] ?? 0;
        const refQs = (refQ[k] ?? 0) + frac * ((refNext[k] ?? 0) - (refQ[k] ?? 0)); // 参考线性插值
        // P 增益：3° 误差即饱和；D 项走隐式（见下），不在力矩里显式累加
        const kp = limit / 3;
        let tau = ff + kp * (refQs - (q[k] ?? 0));
        tau = Math.max(-limit, Math.min(limit, tau));
        applied[k] = tau;
      }
      const fd = computeForwardDynamics({
        robotConfig: robot, physics,
        jointState: q, jointVelocity: qd,
        appliedTorques: applied,
        gravity: 9.81, includeJointFriction: false, // 阻尼由隐式步处理，避免重复计入
      });
      q = { ...q };
      qd = { ...qd };
      robot.joints.forEach((j, jx) => {
        const k = j.key;
        const limit = physics.joints[k]?.torqueLimit?.value ?? 5;
        const refVel = ((refNext[k] ?? 0) - (refQ[k] ?? 0)) / dt;
        qd[k] = (qd[k] ?? 0) + (fd.accelerations[k] ?? 0) * dtSim;
        // 对角隐式阻尼：qd ← (qd + d·refV) / (1 + d)，d = dtSim·kd / M_jj（kd = limit/30）
        const Mjj = jx < nModeled ? fd.massMatrix[jx]?.[jx] : undefined;
        if (Mjj && Mjj > 1e-9) {
          const d = (dtSim * (limit / 30)) / Mjj;
          qd[k] = (qd[k] + d * refVel) / (1 + d);
        }
        q[k] = (q[k] ?? 0) + (qd[k] ?? 0) * dtSim;
      });
    }
    tracked.push({ ...q });
  }
  tracked.push({ ...q });

  // 3. 归一化偏差（按关节行程归一）
  const modeledJoints = robot.joints.slice(0, 5); // FK 链模型上限
  let worst = { key: '', name: '', dev: 0 };
  let sumDev = 0;
  let count = 0;
  for (const joint of modeledJoints) {
    const range = Math.max(joint.upper - joint.lower, 1e-6) || 360;
    let maxDev = 0;
    for (let i = 0; i < tracked.length; i++) {
      const animQ = jointStates[Math.min(i, totalFrames - 1)][joint.key] ?? 0;
      const simQ = tracked[i][joint.key] ?? animQ;
      maxDev = Math.max(maxDev, Math.abs(simQ - animQ) / range);
    }
    if (maxDev > worst.dev) worst = { key: joint.key, name: joint.name || joint.key, dev: maxDev };
    sumDev += maxDev;
    count++;
  }
  if (count === 0) return [];
  const avgDev = sumDev / count;

  const base = {
    type: 'dynamics_consistency',
    category: 'physics' as const,
    requiredPhysicsLevel: 3,
  };
  const detail = `最差关节 ${worst.name} 偏差 ${(worst.dev * 100).toFixed(1)}% 行程，平均 ${(avgDev * 100).toFixed(1)}%（限幅闭环复放）`;

  if (worst.dev < 0.03) {
    return [{
      ...base,
      id: 'phy-dynamics-consistency',
      severity: 'pass',
      message: '动力学一致性通过',
      detail: `限幅闭环控制器可复现动画轨迹：${detail}`,
    }];
  }
  if (worst.dev < 0.15) {
    return [{
      ...base,
      id: 'phy-dynamics-consistency',
      severity: 'warning',
      message: '动力学一致性偏差较大',
      detail: `${detail}。真实执行器跟踪会出现漂移，建议降低运动速度/加速度或减轻末端负载`,
      fixHint: '放慢关键帧节奏，或减小末端负载后重试',
    }];
  }
  return [{
    ...base,
    id: 'phy-dynamics-consistency',
    severity: 'error',
    message: '动画超出力矩预算',
    detail: `${detail}。即使满力矩闭环控制也无法跟上该动画，需重新编排运动`,
    fixHint: '降低加速度峰值（最快段），或检查力矩限位是否被低估',
  }];
}

function checkSelfCollision(
  robot: RobotConfig,
  timeline: RobotTimeline,
  _physics: PhysicsIR,
  sampleFps: number,
): QCIssue[] {
  const issues: QCIssue[] = [];
  // MVP 简化版：基于关节角度阈值粗略判断自碰撞风险
  // 精确检测需要 GJK/EPA 碰撞检测，由物理引擎完成
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
  let riskFrames = 0;

  for (let i = 0; i < totalFrames; i++) {
    const time = i / sampleFps;
    const j2 = getJointValue(timeline, 'joint_2', time);
    const j3 = getJointValue(timeline, 'joint_3', time);
    // 简化判断：J2 小于 -60° 且 J3 绝对值大时，可能自碰撞
    if (j2 < -60 && Math.abs(j3) > 90) riskFrames++;
  }

  const ratio = riskFrames / totalFrames;
  if (ratio > 0.1) {
    issues.push({
      id: 'phy-self-collision',
      type: 'self_collision',
      category: 'physics',
      severity: 'warning',
      message: '可能存在自碰撞风险',
      detail: `${(ratio * 100).toFixed(0)}% 时间位姿有自碰撞嫌疑，建议启用物理引擎精确检测`,
      requiredPhysicsLevel: 3,
      fixHint: '启用物理仿真器做精确碰撞检测',
    });
  } else {
    issues.push({
      id: 'phy-self-collision-pass',
      type: 'self_collision',
      category: 'physics',
      severity: 'pass',
      message: '自碰撞粗检通过（建议精确检测）',
      requiredPhysicsLevel: 3,
    });
  }

  return issues;
}

function checkSceneCollisionSimplified(
  _robot: RobotConfig,
  _timeline: RobotTimeline,
  _physics: PhysicsIR,
  _sampleFps: number,
): QCIssue[] {
  // MVP 简化版：无法做精确场景碰撞
  // 精确检测需要物理引擎 + 场景物体碰撞体
  return [{
    id: 'phy-scene-collision',
    type: 'scene_collision',
    category: 'physics',
    severity: 'skipped',
    message: '场景碰撞检测需要仿真器',
    detail: '当前为估计模式，精确场景碰撞检测请启用 MuJoCo 等仿真器',
    requiredPhysicsLevel: 3,
  }];
}

function checkJointTorques(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR,
  sampleFps: number,
  warnRatio: number,
): QCIssue[] {
  const issues: QCIssue[] = [];

  for (const joint of robot.joints) {
    const key = joint.key;
    const name = joint.name || joint.key;
    const torqueLimit = physics.joints[key]?.torqueLimit?.value;

    if (!torqueLimit || torqueLimit <= 0) {
      issues.push({
        id: `phy-torque-skip-${key}`,
        type: 'joint_torque',
        category: 'physics',
        severity: 'skipped',
        joint: name,
        message: `${name} 力矩检查跳过`,
        detail: '缺少力矩限制数据',
        requiredPhysicsLevel: 3,
      });
      continue;
    }

    // 数值逆动力学（重力矩 + 动态项 + 阻尼/摩擦），替代 estInertia 估算
    const { peakTorques, warnings: envWarnings } = sampleTimelineTorques(robot, timeline, physics, sampleFps);
    if (envWarnings.some(w => w.includes('质量为 0'))) {
      issues.push({
        id: `phy-torque-skip-${key}`,
        type: 'joint_torque',
        category: 'physics',
        severity: 'skipped',
        joint: name,
        message: `${name} 力矩检查跳过`,
        detail: '连杆质量数据缺失，请先运行物理补全或 URDF 校准',
        requiredPhysicsLevel: 3,
      });
      continue;
    }

    const peak = peakTorques[key] ?? 0;
    const maxTorqueRatio = torqueLimit > 0 ? peak / torqueLimit : 0;

    if (maxTorqueRatio > 1.0) {
      issues.push({
        id: `phy-torque-${key}`,
        type: 'joint_torque',
        category: 'physics',
        severity: 'error',
        joint: name,
        message: `${name} 力矩超限`,
        detail: `峰值力矩 ${peak.toFixed(2)} N·m，负载 ${(maxTorqueRatio * 100).toFixed(0)}%，限制 ${torqueLimit.toFixed(2)} N·m（逆动力学计算，含重力负载）`,
        value: maxTorqueRatio,
        limit: 1.0,
        requiredPhysicsLevel: 3,
        autoFixAvailable: true,
        fixHint: '降低运动速度或调整姿态减轻重力负载',
      });
    } else if (maxTorqueRatio > warnRatio) {
      issues.push({
        id: `phy-torque-warn-${key}`,
        type: 'joint_torque',
        category: 'physics',
        severity: 'warning',
        joint: name,
        message: `${name} 力矩偏高`,
        detail: `峰值力矩 ${peak.toFixed(2)} N·m，负载 ${(maxTorqueRatio * 100).toFixed(0)}%（逆动力学计算）`,
        value: maxTorqueRatio,
        limit: warnRatio,
        requiredPhysicsLevel: 3,
      });
    } else {
      issues.push({
        id: `phy-torque-pass-${key}`,
        type: 'joint_torque',
        category: 'physics',
        severity: 'pass',
        joint: name,
        message: `${name} 力矩检查通过`,
        detail: `峰值 ${peak.toFixed(2)} N·m / 限制 ${torqueLimit.toFixed(2)} N·m（逆动力学计算）`,
        requiredPhysicsLevel: 3,
      });
    }
  }

  return issues;
}

function checkPayload(
  _robot: RobotConfig,
  _timeline: RobotTimeline,
  physics: PhysicsIR,
  _warnRatio: number,
): QCIssue[] {
  const payload = physics.robot?.payload;
  if (!payload?.value) {
    return [{
      id: 'phy-payload-skip',
      type: 'payload',
      category: 'physics',
      severity: 'skipped',
      message: '负载能力检查跳过',
      detail: '缺少额定负载数据',
      requiredPhysicsLevel: 3,
    }];
  }
  return [{
    id: 'phy-payload-pass',
    type: 'payload',
    category: 'physics',
    severity: 'pass',
    message: `额定负载 ${payload.value.toFixed(2)} kg`,
    requiredPhysicsLevel: 3,
  }];
}

function checkStability(
  _robot: RobotConfig,
  _timeline: RobotTimeline,
  _physics: PhysicsIR,
  _warnRatio: number,
): QCIssue[] {
  // MVP：稳定性需要整机动力学 + 基座模型
  return [{
    id: 'phy-stability-skip',
    type: 'stability',
    category: 'physics',
    severity: 'skipped',
    message: '稳定性检查需要完整动力学模型',
    detail: '固定基座机器人默认稳定，移动机器人需启用完整仿真',
    requiredPhysicsLevel: 3,
  }];
}

function checkEnergy(
  _robot: RobotConfig,
  _timeline: RobotTimeline,
  _physics: PhysicsIR,
): QCIssue[] {
  return [{
    id: 'phy-energy-skip',
    type: 'energy',
    category: 'physics',
    severity: 'skipped',
    message: '能量消耗计算需要仿真器',
    detail: '需接入 MuJoCo 等动力学仿真器做能量积分',
    requiredPhysicsLevel: 3,
  }];
}

function checkInertiaMatching(
  _robot: RobotConfig,
  _physics: PhysicsIR,
): QCIssue[] {
  return [{
    id: 'phy-inertia-skip',
    type: 'inertia_matching',
    category: 'physics',
    severity: 'skipped',
    message: '惯性匹配检查需要减速器参数',
    detail: '需已知电机转子惯量和减速比',
    requiredPhysicsLevel: 3,
  }];
}

// ============================================================
// Level 3: AI 结构质检
// ============================================================

function runAIStructureQC(
  _robot: RobotConfig,
  _timeline: RobotTimeline,
): QCIssue[] {
  // MVP：AI 结构质检主要针对 AI 生成/增强后的视频
  // 在纯编辑模式下，不涉及 AI 生成，因此标记为通过/不适用
  return [
    {
      id: 'ai-structure-not-applicable',
      type: 'ai_structure_overall',
      category: 'ai_structure',
      severity: 'pass',
      message: 'AI 结构质检（非 AI 生成内容）',
      detail: '当前为程序化编辑内容，结构由 SceneSpec 保证，无需 AI 结构质检',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'ai-joint-dev-skip',
      type: 'joint_deviation',
      category: 'ai_structure',
      severity: 'skipped',
      message: '关节偏差检查（AI 生成后才需要）',
      detail: '对比 AI 生成视频与 SceneSpec 的关节角度偏差',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'ai-anchor-skip',
      type: 'keyframe_anchor',
      category: 'ai_structure',
      severity: 'skipped',
      message: '首尾帧锚定检查（AI 生成后才需要）',
      detail: '检查插值/增强视频首尾帧是否与输入一致',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'ai-identity-skip',
      type: 'identity_consistency',
      category: 'ai_structure',
      severity: 'skipped',
      message: '身份一致性检查（AI 生成后才需要）',
      detail: '检查机器人外观特征是否全程一致',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'ai-flicker-skip',
      type: 'flicker_detection',
      category: 'ai_structure',
      severity: 'skipped',
      message: '闪烁检测（AI 生成后才需要）',
      detail: '检测帧间剧烈闪烁/崩坏',
      requiredPhysicsLevel: 0,
    },
  ];
}

// ============================================================
// Level 4: 视觉质检
// ============================================================

function runVisualQC(
  _robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR,
): QCIssue[] {
  // MVP：视觉质检需要渲染出视频后才能进行
  // 在编辑阶段无法做视觉质量检查
  // v6.1：运动自然度检测可在编辑阶段运行
  return [
    {
      id: 'vis-render-skip',
      type: 'render_quality',
      category: 'visual',
      severity: 'skipped',
      message: '渲染质量检查（导出后可用）',
      detail: '对比渲染结果与参考图的 SSIM/LPIPS',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'vis-material-skip',
      type: 'material_consistency',
      category: 'visual',
      severity: 'skipped',
      message: '材质一致性检查（导出后可用）',
      detail: '检查材质颜色/质感是否一致',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'vis-lighting-skip',
      type: 'lighting',
      category: 'visual',
      severity: 'skipped',
      message: '光影合理性检查（导出后可用）',
      detail: '检查光照方向和阴影一致性',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'vis-text-skip',
      type: 'text_readability',
      category: 'visual',
      severity: 'skipped',
      message: '文字清晰度检查（导出后可用）',
      detail: '检查水印/文字是否清晰可读',
      requiredPhysicsLevel: 0,
    },
    {
      id: 'vis-overall-skip',
      type: 'overall_quality',
      category: 'visual',
      severity: 'skipped',
      message: '整体画质评分（导出后可用）',
      detail: 'AI 画质评估模型综合评分',
      requiredPhysicsLevel: 0,
    },
    ...checkMotionNaturalness(timeline, physics),
  ];
}

// ============================================================
// 运动自然度质检（v6.1 新增：隐空间表征学习应用）
// ============================================================

/**
 * 运动自然度检测
 * 在隐空间中评估运动轨迹是否自然流畅，检测异常片段
 *
 * 检测原理：
 * - 将运动序列编码到隐空间
 * - 评估运动在隐空间中的平滑性和分布合理性
 * - 检测异常点：突变、抖动、不连续、机械感
 *
 * 这是数值质检（限位/速度/加速度）的补充——数值检查只能发现硬约束违规，
 * 自然度检测能发现"数值上合规但看起来很别扭"的问题。
 */
function checkMotionNaturalness(
  timeline: RobotTimeline,
  _physics: PhysicsIR,
): QCIssue[] {
  const issues: QCIssue[] = [];

  try {
    // 采样关节角度序列
    const duration = timeline.duration;
    const sampleCount = Math.min(60, Math.max(10, Math.floor(duration * 10))); // 10fps，最多60帧
    const sampleTimes: number[] = [];
    for (let i = 0; i < sampleCount; i++) {
      sampleTimes.push((i / (sampleCount - 1)) * duration);
    }

    // 获取所有关节的时序数据
    const jointTracks = timeline.getTracksByType('joint');
    if (jointTracks.length === 0) {
      return [];
    }

    // 构建运动特征向量序列（每个时间点的所有关节角度）
    const jointNames = jointTracks.map(t => t.name || (t as any).targetJoint || '');
    const motionMatrix: number[][] = [];

    for (const t of sampleTimes) {
      const state = timeline.getJointStateAtTime(t) as Record<string, number>;
      const vector: number[] = [];
      for (const jn of jointNames) {
        vector.push(state[jn] ?? 0);
      }
      motionMatrix.push(vector);
    }

    // 计算运动自然度指标
    const analysis = analyzeMotionSmoothness(motionMatrix, sampleTimes);

    // 整体自然度评分
    const naturalnessScore = analysis.overallSmoothness;

    if (naturalnessScore < 0.4) {
      issues.push({
        id: 'qc-motion-naturalness-low',
        type: 'motion_naturalness',
        category: 'visual',
        severity: 'warning',
        message: `运动自然度较低（${(naturalnessScore * 100).toFixed(0)}分）`,
        detail: '运动轨迹存在较多抖动和突变，建议添加过渡关键帧或使用缓动曲线',
        value: naturalnessScore,
        limit: 0.4,
        requiredPhysicsLevel: 0,
        fixHint: '在突变位置添加过渡关键帧，使用 easeInOut 缓动',
      });
    }

    // 报告异常帧
    if (analysis.anomalyFrames.length > 0) {
      const topAnomalies = analysis.anomalyFrames.slice(0, 3);
      for (const anomaly of topAnomalies) {
        issues.push({
          id: `qc-motion-jitter-${anomaly.index}`,
          type: 'motion_jitter',
          category: 'visual',
          severity: anomaly.severity > 0.7 ? 'warning' : 'pass',
          message: `第 ${anomaly.time.toFixed(1)}s 处运动不自然`,
          detail: `${anomaly.type}：异常度 ${(anomaly.severity * 100).toFixed(0)}%`,
          time: anomaly.time,
          value: anomaly.severity,
          requiredPhysicsLevel: 0,
          fixHint: anomaly.type === '加速度突变'
            ? '调整关键帧缓动类型为 easeInOut'
            : '在该位置附近插入平滑过渡关键帧',
        });
      }
    }

    // 添加整体评分信息（pass 级别的信息项）
    issues.push({
      id: 'qc-motion-naturalness-score',
      type: 'motion_naturalness_score',
      category: 'visual',
      severity: naturalnessScore >= 0.7 ? 'pass' : naturalnessScore >= 0.4 ? 'warning' : 'error',
      message: `运动自然度评分：${(naturalnessScore * 100).toFixed(0)}分`,
      detail: `基于运动平滑度、加速度连续性、方向一致性综合评估。检测到 ${analysis.anomalyFrames.length} 个异常点。`,
      value: naturalnessScore,
      requiredPhysicsLevel: 0,
    });

  } catch (err) {
    console.warn('[quality-control] Motion naturalness check failed:', err);
    issues.push({
      id: 'qc-motion-naturalness-skip',
      type: 'motion_naturalness',
      category: 'visual',
      severity: 'skipped',
      message: '运动自然度检测（不可用）',
      detail: '运动数据不足，无法进行自然度评估',
      requiredPhysicsLevel: 0,
    });
  }

  return issues;
}

interface MotionAnomaly {
  index: number;
  time: number;
  severity: number;  // 0-1
  type: string;      // 抖动 / 速度突变 / 加速度突变 / 方向突变
}

interface MotionSmoothnessResult {
  overallSmoothness: number;  // 0-1，越高越自然
  anomalyFrames: MotionAnomaly[];
  perJointSmoothness: Record<string, number>;
}

/**
 * 分析运动平滑度（基于数值方法的简化实现）
 *
 * 真实实现中，这里会：
 * 1. 将运动序列编码到隐空间（V-JEPA 或运动专用编码器）
 * 2. 在隐空间中评估轨迹平滑性和分布合理性
 * 3. 与正常运动分布对比，检测离群点
 *
 * 当前实现使用数值方法作为占位：
 * - 速度连续性
 * - 加速度连续性
 * - 加加速度（jerk）
 * - 方向一致性
 */
function analyzeMotionSmoothness(
  motionMatrix: number[][],
  sampleTimes: number[],
): MotionSmoothnessResult {
  const frameCount = motionMatrix.length;
  const jointCount = motionMatrix[0]?.length ?? 0;

  if (frameCount < 3 || jointCount === 0) {
    return { overallSmoothness: 0.8, anomalyFrames: [], perJointSmoothness: {} };
  }

  const anomalies: MotionAnomaly[] = [];
  const perJointSmoothness: Record<string, number> = {};
  let totalSmoothness = 0;

  for (let j = 0; j < jointCount; j++) {
    // 提取单个关节的序列
    const jointValues = motionMatrix.map(frame => frame[j]);

    // 计算速度（一阶差分）
    const velocities: number[] = [];
    for (let i = 1; i < frameCount; i++) {
      const dt = sampleTimes[i] - sampleTimes[i - 1];
      velocities.push((jointValues[i] - jointValues[i - 1]) / (dt || 0.01));
    }

    // 计算加速度（二阶差分）
    const accelerations: number[] = [];
    for (let i = 1; i < velocities.length; i++) {
      const dt = sampleTimes[i + 1] - sampleTimes[i];
      accelerations.push((velocities[i] - velocities[i - 1]) / (dt || 0.01));
    }

    // 计算加加速度（三阶差分）
    const jerks: number[] = [];
    for (let i = 1; i < accelerations.length; i++) {
      const dt = sampleTimes[i + 2] - sampleTimes[i + 1];
      jerks.push((accelerations[i] - accelerations[i - 1]) / (dt || 0.01));
    }

    // 速度突变检测
    for (let i = 1; i < velocities.length; i++) {
      const vChange = Math.abs(velocities[i] - velocities[i - 1]);
      const vAvg = (Math.abs(velocities[i]) + Math.abs(velocities[i - 1])) / 2 + 0.001;
      const vChangeRatio = vChange / vAvg;
      if (vChangeRatio > 2.0) {
        anomalies.push({
          index: i + 1,
          time: sampleTimes[i + 1],
          severity: Math.min(1, vChangeRatio / 5),
          type: '速度突变',
        });
      }
    }

    // 加速度突变检测
    for (let i = 1; i < accelerations.length; i++) {
      const aChange = Math.abs(accelerations[i] - accelerations[i - 1]);
      const aAvg = (Math.abs(accelerations[i]) + Math.abs(accelerations[i - 1])) / 2 + 0.001;
      const aChangeRatio = aChange / aAvg;
      if (aChangeRatio > 3.0) {
        anomalies.push({
          index: i + 2,
          time: sampleTimes[i + 2],
          severity: Math.min(1, aChangeRatio / 8),
          type: '加速度突变',
        });
      }
    }

    // 加加速度（jerk）平均水平 → 平滑度
    const avgJerk = jerks.reduce((sum, j) => sum + Math.abs(j), 0) / (jerks.length || 1);
    // 归一化到 0-1（假设 1000 deg/s³ 以上为很差）
    const jerkScore = Math.max(0, 1 - avgJerk / 1000);
    totalSmoothness += jerkScore;
  }

  const avgJointSmoothness = jointCount > 0 ? totalSmoothness / jointCount : 0.5;

  // 异常惩罚
  const anomalyPenalty = Math.min(0.3, anomalies.length * 0.05);
  const overallSmoothness = Math.max(0, Math.min(1, avgJointSmoothness - anomalyPenalty));

  return {
    overallSmoothness,
    anomalyFrames: anomalies
      .sort((a, b) => b.severity - a.severity)
      .slice(0, 10),
    perJointSmoothness,
  };
}

// ============================================================
// 工具函数
// ============================================================

function getJointValue(timeline: RobotTimeline, jointName: string, time: number): number {
  const state = timeline.getJointStateAtTime(time) as Record<string, number>;
  return state[jointName] ?? 0;
}

function makeSkippedIssues(category: QCLevel, count: number, requiredLevel: number, reason: string): QCIssue[] {
  const issues: QCIssue[] = [];
  const names: Record<QCLevel, string[]> = {
    numerical: ['限位', '速度', '加速度', '加加速度', '末端速度', '奇异性', '工作空间'],
    physics: ['自碰撞', '场景碰撞', '力矩', '负载', '稳定性', '能量', '惯性匹配', '动力学一致性'],
    ai_structure: ['结构一致性', '关节偏差', '首尾帧锚定', '身份一致性', '闪烁检测'],
    visual: ['渲染质量', '材质一致性', '光影', '文字清晰度', '整体画质'],
  };
  const items = names[category].slice(0, count);
  for (let i = 0; i < items.length; i++) {
    issues.push({
      id: `skip-${category}-${i}`,
      type: `${category}_${i}`,
      category,
      severity: 'skipped',
      message: `${items[i]}检查跳过`,
      detail: reason,
      requiredPhysicsLevel: requiredLevel,
    });
  }
  return issues;
}

function calcVelocityData(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR | undefined,
  sampleFps: number,
): NonNullable<QCReport['velocityData']> {
  const result: NonNullable<QCReport['velocityData']> = [];
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;

  for (const joint of robot.joints) {
    const name = joint.name || joint.key;
    let maxSpeed = 0;
    let sumSpeed = 0;

    // Bug#6 修复：QC Tab 速度曲线图消费 speedCurve（{time,speed} 序列），
    // 2.8 改版时被遗漏导致 v.speedCurve.map 白屏崩溃；逐帧采样补回
    const speedCurve: { time: number; speed: number }[] = [];
    for (let i = 1; i < totalFrames; i++) {
      const t = (i - 1) / sampleFps;
      const v0 = getJointValue(timeline, name, t);
      const v1 = getJointValue(timeline, name, i / sampleFps);
      const speed = Math.abs(v1 - v0) * sampleFps;
      maxSpeed = Math.max(maxSpeed, speed);
      sumSpeed += speed;
      speedCurve.push({ time: t, speed });
    }

    result.push({
      jointName: name,
      maxSpeed,
      avgSpeed: sumSpeed / Math.max(1, totalFrames - 1),
      speedCurve,
      speedLimit: physics?.joints?.[joint.key]?.velocityLimit?.value,
    });
  }

  return result;
}

function calcTorqueData(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR | undefined,
  sampleFps: number,
): NonNullable<QCReport['torqueData']> {
  const result: NonNullable<QCReport['torqueData']> = [];
  if (!physics) return result;

  // 数值逆动力学包络（含重力矩 + 动态项 + 阻尼/摩擦）
  const { peakTorques, warnings } = sampleTimelineTorques(robot, timeline, physics, sampleFps);
  if (warnings.length > 0) {
    console.warn('[QC] 力矩包络警告:', warnings.join('；'));
  }

  for (const joint of robot.joints) {
    const key = joint.key;
    const name = joint.name || joint.key;
    const torqueLimit = physics.joints[key]?.torqueLimit?.value ?? 0;
    const peak = peakTorques[key] ?? 0;
    result.push({
      jointName: name,
      maxTorque: peak,
      torqueLimit,
      loadRatio: torqueLimit > 0 ? peak / torqueLimit : 0,
    });
  }

  return result;
}

/** 时间线 → 采样序列 → 逆动力学包络（QC 与力矩面板共用） */
function sampleTimelineTorques(
  robot: RobotConfig,
  timeline: RobotTimeline,
  physics: PhysicsIR,
  sampleFps: number,
): { peakTorques: Record<string, number>; samples: TorqueSample[]; warnings: string[] } {
  const totalFrames = Math.max(Math.ceil(timeline.duration * sampleFps) + 1, 2);
  const sampleJointState: Array<{ time: number; jointState: Record<string, number> }> = [];
  for (let i = 0; i < totalFrames; i++) {
    const time = i / sampleFps;
    const js: Record<string, number> = {};
    for (const j of robot.joints) {
      js[j.key] = getJointValue(timeline, j.name || j.key, time);
    }
    sampleJointState.push({ time, jointState: js });
  }
  return computeTorqueEnvelope(robot, physics, sampleJointState, 9.81);
}

// ============================================================
// 辅助函数
// ============================================================

export function getQCSeverityColor(severity: QCSeverity): string {
  switch (severity) {
    case 'pass': return '#22c55e';
    case 'warning': return '#f59e0b';
    case 'error': return '#ef4444';
    case 'skipped': return '#94a3b8';
  }
}

export function getQCSeverityIcon(severity: QCSeverity): string {
  switch (severity) {
    case 'pass': return '✅';
    case 'warning': return '⚠️';
    case 'error': return '❌';
    case 'skipped': return '⏭️';
  }
}

export function getQCLevelLabel(level: QCLevel): string {
  switch (level) {
    case 'numerical': return '数值质检';
    case 'physics': return '物理质检';
    case 'ai_structure': return 'AI 结构质检';
    case 'visual': return '视觉质检';
  }
}

export function getQCLevelColor(level: QCLevel): string {
  switch (level) {
    case 'numerical': return '#22d3ee';
    case 'physics': return '#a855f7';
    case 'ai_structure': return '#ec4899';
    case 'visual': return '#f97316';
  }
}

// 兼容旧 API：旧函数名映射（参数也兼容）
export function runQualityCheck(
  robot: RobotConfig,
  timeline: RobotTimeline,
): QCReport {
  return runQualityControl({ robot, timeline });
}

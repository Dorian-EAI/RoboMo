// RoboMo 关节引擎 - 从 Poseforge 姿势引擎改造而来
// 核心架构复用：标准键名映射 + 世界空间旋转 + 插值
// 改造内容：人形骨骼 → 机器人关节

import * as THREE from "three";

// ============== 类型定义 ==============

/**
 * 机器人标准关节键名
 * 类似 Poseforge 的 CanonKey，但面向机械臂
 * 使用标准命名使得动作模板可以跨机器人型号复用
 */
export type RobotJointKey =
  // 底座
  | "base"
  // 臂部关节（按从底座到末端的顺序）
  | "joint_1" | "joint_2" | "joint_3" | "joint_4" | "joint_5" | "joint_6"
  // 可选：第七轴 / 外部轴
  | "joint_7"
  // 末端执行器
  | "end_effector"
  // 夹爪（如有）
  | "gripper_left" | "gripper_right";

/** 关节状态：键名 -> 角度（度）或位置（米） */
export type JointState = Partial<Record<RobotJointKey, number>>;

/** 关节类型 */
export type JointType = "revolute" | "prismatic" | "fixed" | "continuous";

/** 关节限位 */
export interface JointLimits {
  lower: number;  // 下限（度或米）
  upper: number;  // 上限（度或米）
  velocity?: number;  // 最大速度
  effort?: number;    // 最大力矩/力
}

/** 单个关节的定义 */
export interface JointDef {
  key: RobotJointKey;   // 标准键名
  name: string;         // URDF 中的原始名称
  type: JointType;      // 关节类型
  axis: THREE.Vector3;  // 旋转轴/移动轴
  limits?: JointLimits; // 限位
  parentLink: string;   // 父 link 名
  childLink: string;    // 子 link 名
}

/**
 * 机器人 Rig - 类似 Poseforge 的 Rig
 * 但存储的是关节对象而不是骨骼
 */
export interface RobotRig {
  joints: Map<RobotJointKey, RobotJoint>;  // 标准键名 -> 关节对象
  jointDefs: Map<RobotJointKey, JointDef>; // 标准键名 -> 关节定义
  root: THREE.Object3D;                     // 根节点
  initialState: JointState;                 // 初始状态（零位）
}

/** 机器人关节对象 */
export interface RobotJoint {
  key: RobotJointKey;
  object: THREE.Object3D;  // 对应的 Three.js 对象（关节 frame）
  currentValue: number;    // 当前值（角度度 / 位置米）
}

// ============== 关节映射 ==============

/**
 * 关节名称匹配规则
 * 将 URDF 中的各种关节命名映射到标准键名
 * 类似 Poseforge 的 buildBoneMap
 */
const JOINT_NAME_PATTERNS: Array<{ pattern: RegExp; key: RobotJointKey }> = [
  // 数字编号
  { pattern: /joint[_\s-]*1|j1|axis[_\s-]*1/i, key: "joint_1" },
  { pattern: /joint[_\s-]*2|j2|axis[_\s-]*2/i, key: "joint_2" },
  { pattern: /joint[_\s-]*3|j3|axis[_\s-]*3/i, key: "joint_3" },
  { pattern: /joint[_\s-]*4|j4|axis[_\s-]*4/i, key: "joint_4" },
  { pattern: /joint[_\s-]*5|j5|axis[_\s-]*5/i, key: "joint_5" },
  { pattern: /joint[_\s-]*6|j6|axis[_\s-]*6/i, key: "joint_6" },
  { pattern: /joint[_\s-]*7|j7|axis[_\s-]*7/i, key: "joint_7" },
  // 底座
  { pattern: /base|base_link|world|root/i, key: "base" },
  // 末端
  { pattern: /end[_-]?effector|ee|tool0|flange/i, key: "end_effector" },
  // 夹爪
  { pattern: /gripper.*left|left.*gripper|finger.*left/i, key: "gripper_left" },
  { pattern: /gripper.*right|right.*gripper|finger.*right/i, key: "gripper_right" },
];

/**
 * 将关节名称映射到标准键名
 * 类似 Poseforge 的 part() + side() 逻辑
 */
export function mapJointName(jointName: string): RobotJointKey | null {
  for (const { pattern, key } of JOINT_NAME_PATTERNS) {
    if (pattern.test(jointName)) return key;
  }
  return null;
}

/**
 * 从关节定义列表构建标准键名映射
 * 类似 Poseforge 的 buildBoneMap
 */
export function buildJointMap(jointDefs: JointDef[]): Map<RobotJointKey, JointDef> {
  const map = new Map<RobotJointKey, JointDef>();
  for (const def of jointDefs) {
    // 先尝试精确匹配
    let key = mapJointName(def.name);
    if (key && !map.has(key)) {
      map.set(key, def);
      continue;
    }
    // 否则按顺序分配 joint_1, joint_2...
    const chainMatch = def.name.match(/(\d+)/);
    if (chainMatch) {
      const idx = parseInt(chainMatch[1]);
      const sequentialKey = `joint_${idx}` as RobotJointKey;
      if (!map.has(sequentialKey)) {
        map.set(sequentialKey, def);
      }
    }
  }
  return map;
}

// ============== 关节状态应用 ==============

/**
 * 应用关节状态到机器人
 * 类似 Poseforge 的 applyPose
 *
 * 对于旋转关节：绕轴旋转
 * 对于移动关节：沿轴移动
 */
export function applyJointState(rig: RobotRig, state: JointState): void {
  resetJoints(rig);
  applyJointStateDelta(rig, state);
}

/**
 * 在当前状态基础上叠加关节值
 * 类似 Poseforge 的 applyPoseMerge
 */
export function applyJointStateDelta(rig: RobotRig, delta: JointState): void {
  // 按关节顺序应用（底座到末端）
  const orderedKeys = getJointOrder(rig);

  for (const key of orderedKeys) {
    const value = delta[key];
    if (value === undefined) continue;

    const joint = rig.joints.get(key);
    const def = rig.jointDefs.get(key);
    if (!joint || !def) continue;

    // 限位检查
    const clamped = clampJointValue(def, value);
    applyJointTransform(joint, def, clamped);
  }
}

/**
 * 应用单个关节的变换
 */
function applyJointTransform(joint: RobotJoint, def: JointDef, value: number): void {
  joint.currentValue = value;

  if (def.type === "revolute" || def.type === "continuous") {
    // 旋转关节：绕轴旋转
    const rad = (value * Math.PI) / 180;
    joint.object.setRotationFromAxisAngle(def.axis, rad);
  } else if (def.type === "prismatic") {
    // 移动关节：沿轴移动
    const offset = def.axis.clone().multiplyScalar(value);
    joint.object.position.copy(offset);
  }
  // fixed 关节不做处理

  joint.object.updateMatrixWorld(true);
}

/**
 * 重置所有关节到初始状态（零位）
 * 类似 Poseforge 的 resetPose
 */
export function resetJoints(rig: RobotRig): void {
  for (const [key, joint] of rig.joints) {
    const def = rig.jointDefs.get(key);
    if (!def) continue;

    joint.currentValue = rig.initialState[key] ?? 0;

    if (def.type === "revolute" || def.type === "continuous") {
      joint.object.setRotationFromAxisAngle(def.axis, 0);
    } else if (def.type === "prismatic") {
      joint.object.position.set(0, 0, 0);
    }
    joint.object.updateMatrixWorld(true);
  }
}

/**
 * 捕获当前关节状态
 * 类似 Poseforge 的 capturePose
 */
export function captureJointState(rig: RobotRig): JointState {
  const state: JointState = {};
  for (const [key, joint] of rig.joints) {
    if (joint.currentValue !== 0) {
      state[key] = Math.round(joint.currentValue * 100) / 100;
    }
  }
  return state;
}

// ============== 关节插值 ==============

/**
 * 关节状态插值（用于时间线预览）
 * 类似 Poseforge 的 interpolatePose
 *
 * 旋转关节用 slerp（这里简化为线性，因为单轴旋转线性就是角度线性）
 * 移动关节用线性插值
 */
export function interpolateJointState(
  a: JointState,
  b: JointState,
  alpha: number,
): JointState {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out: JointState = {};

  for (const key of keys) {
    const va = a[key as RobotJointKey] ?? 0;
    const vb = b[key as RobotJointKey] ?? 0;
    out[key as RobotJointKey] = va + (vb - va) * alpha;
  }

  return out;
}

// ============== 限位检查 ==============

/**
 * 夹紧关节值到限位范围内
 */
export function clampJointValue(def: JointDef, value: number): number {
  if (!def.limits || def.type === "continuous") return value;
  return Math.max(def.limits.lower, Math.min(def.limits.upper, value));
}

/**
 * 检查关节状态是否全部在限位内
 * 返回违规的关节列表
 */
export function checkJointLimits(rig: RobotRig, state: JointState): RobotJointKey[] {
  const violations: RobotJointKey[] = [];

  for (const [key, value] of Object.entries(state)) {
    const def = rig.jointDefs.get(key as RobotJointKey);
    if (!def?.limits) continue;
    if (value < def.limits.lower || value > def.limits.upper) {
      violations.push(key as RobotJointKey);
    }
  }

  return violations;
}

// ============== 辅助函数 ==============

/**
 * 获取关节顺序（从底座到末端）
 */
function getJointOrder(rig: RobotRig): RobotJointKey[] {
  // 简单按编号排序，复杂情况需要从 URDF 层级推导
  return [...rig.joints.keys()].sort((a, b) => {
    const numA = parseInt(a.replace(/\D/g, "")) || 0;
    const numB = parseInt(b.replace(/\D/g, "")) || 0;
    return numA - numB;
  });
}

/**
 * 标准化机器人模型到地面
 * 复用 Poseforge 的 normalizeToGround 思路
 */
export function normalizeRobotToGround(root: THREE.Object3D, height = 1.0): void {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const scale = size.y > 0 ? height / size.y : 1;
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  box.setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= box.min.y;
}

// ============== 镜像操作（适用于双臂机器人） ==============

/**
 * 镜像关节键名（左臂 ↔ 右臂）
 * 类似 Poseforge 的 mirrorKey
 */
export function mirrorJointKey(key: RobotJointKey): RobotJointKey | null {
  if (key.startsWith("l_")) return `r_${key.slice(2)}` as RobotJointKey;
  if (key.startsWith("r_")) return `l_${key.slice(2)}` as RobotJointKey;
  return null;
}

// ============== 机器人预览（2D 简图） ==============
// 类似 Poseforge 的 computePosePreview，生成关节示意图

export interface RobotPreviewData {
  lines: [number, number, number, number][];  // 2D 线段
  joints: { x: number; y: number; r: number }[]; // 关节点
}

/**
 * 生成机器人 2D 简图预览（正视图）
 * 用于时间线缩略图、动作库预览等
 * 类似 Poseforge 的 computePosePreview
 */
export function computeRobotPreview(
  jointState: JointState,
  linkLengths: Partial<Record<RobotJointKey, number>> = {},
): RobotPreviewData {
  // 默认连杆长度（简化的 6 轴机械臂侧视图）
  const L1 = linkLengths.joint_1 ?? 0.1;  // 底座高度
  const L2 = linkLengths.joint_2 ?? 0.3;  // 大臂
  const L3 = linkLengths.joint_3 ?? 0.25; // 小臂
  const L4 = linkLengths.joint_4 ?? 0.15; // 腕部
  const L5 = linkLengths.joint_5 ?? 0.1;  // 末端

  // 简化的 2D 运动学正解（侧视图投影）
  // 实际项目中应该用真正的 FK 求解器
  const j1 = jointState.joint_1 ?? 0; // 腰转（不影响侧视图）
  const j2 = (jointState.joint_2 ?? 0) * Math.PI / 180; // 肩
  const j3 = (jointState.joint_3 ?? 0) * Math.PI / 180; // 肘
  const j4 = (jointState.joint_4 ?? 0) * Math.PI / 180; // 腕1
  const j5 = (jointState.joint_5 ?? 0) * Math.PI / 180; // 腕2

  // 计算关节位置（简化的 2D 平面）
  const pts: [number, number][] = [];
  let x = 0, y = 0;

  // 底座
  pts.push([x, y]);
  y += L1; // 上升
  pts.push([x, y]);

  // 大臂
  let angle = j2 - Math.PI / 2; // 初始向上
  x += Math.cos(angle) * L2;
  y += Math.sin(angle) * L2;
  pts.push([x, y]);

  // 小臂
  angle += j3;
  x += Math.cos(angle) * L3;
  y += Math.sin(angle) * L3;
  pts.push([x, y]);

  // 腕部
  angle += j4;
  x += Math.cos(angle) * L4;
  y += Math.sin(angle) * L4;
  pts.push([x, y]);

  // 末端
  angle += j5;
  x += Math.cos(angle) * L5;
  y += Math.sin(angle) * L5;
  pts.push([x, y]);

  // 归一化到 0..100 视图框
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [px, py] of pts) {
    minX = Math.min(minX, px); maxX = Math.max(maxX, px);
    minY = Math.min(minY, py); maxY = Math.max(maxY, py);
  }
  const span = Math.max(maxX - minX, maxY - minY, 0.01) * 1.3;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const toView = ([px, py]: [number, number]): [number, number] => [
    50 + ((px - cx) / span) * 100,
    50 - ((py - cy) / span) * 100,
  ];

  const viewPts = pts.map(toView);
  const lines: [number, number, number, number][] = [];
  for (let i = 0; i < viewPts.length - 1; i++) {
    lines.push([viewPts[i][0], viewPts[i][1], viewPts[i + 1][0], viewPts[i + 1][1]]);
  }

  const joints = viewPts.map(([jx, jy]) => ({ x: jx, y: jy, r: 4 }));

  return { lines, joints };
}

/**
 * 生成关节状态的骨架 PNG（用于 AI 图像生成条件输入）
 * 类似 Poseforge 的 poseSkeletonPng
 */
export function jointSkeletonPng(
  jointState: JointState,
  linkLengths?: Partial<Record<RobotJointKey, number>>,
): string {
  const { lines, joints } = computeRobotPreview(jointState, linkLengths);
  const size = 512;
  const s = size / 100;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [x1, y1, x2, y2] of lines) {
    ctx.beginPath();
    ctx.moveTo(x1 * s, y1 * s);
    ctx.lineTo(x2 * s, y2 * s);
    ctx.stroke();
  }
  ctx.fillStyle = "#e74c3c";
  for (const { x, y, r } of joints) {
    ctx.beginPath();
    ctx.arc(x * s, y * s, r * s * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas.toDataURL("image/png");
}

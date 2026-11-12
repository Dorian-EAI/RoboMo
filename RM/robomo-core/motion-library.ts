// RoboMo 内置动作库 - 从 Poseforge 的 BUILTIN_POSES 改造而来
// 核心复用：数据结构 + 预览生成 + 分类标签
// 改造：人形姿势 → 机器人动作模板

import type { JointState, RobotJointKey } from "./joint-engine";

// ============== 类型定义 ==============

export interface MotionTemplate {
  id: string;
  name: string;
  category: MotionCategory;
  tags: string[];
  description: string;
  /** 关键帧序列：时间 + 关节状态 */
  keyframes: Array<{ time: number; jointState: JointState }>;
  /** 适用的机器人类型 */
  robotTypes: RobotType[];
  /** 预估时长（秒） */
  duration: number;
  /** 是否循环 */
  loopable?: boolean;
}

export type MotionCategory =
  | "presentation"   // 展示类
  | "greeting"       // 打招呼
  | "demonstration"  // 功能演示
  | "motion"         // 运动类
  | "dance"          // 舞蹈/趣味
  | "industrial";    // 工业动作

export type RobotType =
  | "6dof_arm"       // 6 轴机械臂
  | "7dof_arm"       // 7 轴机械臂
  | "scara"          // SCARA
  | "delta"          // Delta
  | "mobile"         // 移动机器人
  | "humanoid";      // 人形机器人

// ============== 动作模板库 ==============
// 注：以下关节值为示例，实际项目中需要根据具体机器人型号调整
// 类似 Poseforge 的 BUILTIN_POSES，但扩展为多关键帧动作

export const MOTION_LIBRARY: MotionTemplate[] = [
  // ===== 展示类 =====
  {
    id: "m-zero-position",
    name: "零位",
    category: "presentation",
    tags: ["基础", "复位"],
    description: "所有关节回到零位，标准初始姿态",
    keyframes: [
      { time: 0, jointState: { joint_1: 0, joint_2: 0, joint_3: 0, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 0,
  },
  {
    id: "m-home-position",
    name: "Home 位",
    category: "presentation",
    tags: ["基础", "复位"],
    description: "紧凑的折叠姿态，便于运输和存储",
    keyframes: [
      { time: 0, jointState: { joint_1: 0, joint_2: -90, joint_3: 90, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 0,
  },
  {
    id: "m-read-position",
    name: "就绪姿态",
    category: "presentation",
    tags: ["基础", "待机"],
    description: "手臂抬起，处于可立即工作的姿态",
    keyframes: [
      { time: 0, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 0,
  },

  // ===== 打招呼 =====
  {
    id: "m-wave",
    name: "挥手",
    category: "greeting",
    tags: ["交互", "欢迎"],
    description: "末端左右摆动，像挥手打招呼",
    keyframes: [
      { time: 0.0, jointState: { joint_1: 0, joint_2: -60, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 0.5, jointState: { joint_1: 0, joint_2: -60, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 45 } },
      { time: 1.0, jointState: { joint_1: 0, joint_2: -60, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: -45 } },
      { time: 1.5, jointState: { joint_1: 0, joint_2: -60, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 45 } },
      { time: 2.0, jointState: { joint_1: 0, joint_2: -60, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: -45 } },
      { time: 2.5, jointState: { joint_1: 0, joint_2: -60, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 2.5,
    loopable: true,
  },
  {
    id: "m-nod",
    name: "点头",
    category: "greeting",
    tags: ["交互", "回应"],
    description: "末端上下移动，表示点头回应",
    keyframes: [
      { time: 0.0, jointState: { joint_1: 0, joint_2: -50, joint_3: 40, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 0.3, jointState: { joint_1: 0, joint_2: -60, joint_3: 40, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 0.6, jointState: { joint_1: 0, joint_2: -45, joint_3: 40, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 0.9, jointState: { joint_1: 0, joint_2: -60, joint_3: 40, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 1.2, jointState: { joint_1: 0, joint_2: -50, joint_3: 40, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 1.2,
  },

  // ===== 功能演示 =====
  {
    id: "m-joint-1-demo",
    name: "一轴旋转演示",
    category: "demonstration",
    tags: ["功能演示", "关节展示"],
    description: "第一关节左右旋转，展示工作范围",
    keyframes: [
      { time: 0.0, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 1.0, jointState: { joint_1: -90, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 2.0, jointState: { joint_1: 90, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 3.0, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 3,
    loopable: true,
  },
  {
    id: "m-pick-place",
    name: "抓取放置",
    category: "demonstration",
    tags: ["功能演示", "抓取"],
    description: "模拟从一个位置抓取物体放到另一个位置",
    keyframes: [
      { time: 0.0, jointState: { joint_1: -30, joint_2: -60, joint_3: 60, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 1.0, jointState: { joint_1: -30, joint_2: -80, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 下降
      { time: 1.5, jointState: { joint_1: -30, joint_2: -40, joint_3: 50, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 抬起
      { time: 2.5, jointState: { joint_1: 30, joint_2: -40, joint_3: 50, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 移动
      { time: 3.5, jointState: { joint_1: 30, joint_2: -80, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 下降
      { time: 4.0, jointState: { joint_1: 30, joint_2: -40, joint_3: 50, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 抬起
      { time: 5.0, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 复位
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 5,
  },
  {
    id: "m-axis-showcase",
    name: "全轴展示",
    category: "demonstration",
    tags: ["功能演示", "宣发"],
    description: "依次展示每个关节的运动，适合产品宣发",
    keyframes: [
      { time: 0, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 1, jointState: { joint_1: 45, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 2, jointState: { joint_1: -45, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 3, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 4, jointState: { joint_1: 0, joint_2: -20, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 5, jointState: { joint_1: 0, joint_2: -80, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 6, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 7, jointState: { joint_1: 0, joint_2: -45, joint_3: 20, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 8, jointState: { joint_1: 0, joint_2: -45, joint_3: 80, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 9, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 10, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: -90, joint_5: 0, joint_6: 0 } },
      { time: 11, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 90, joint_5: 0, joint_6: 0 } },
      { time: 12, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 13, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: -45, joint_6: 0 } },
      { time: 14, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 45, joint_6: 0 } },
      { time: 15, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 16, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: -90 } },
      { time: 17, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 90 } },
      { time: 18, jointState: { joint_1: 0, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 18,
  },

  // ===== 运动类 =====
  {
    id: "m-smooth-arc",
    name: "平滑弧线",
    category: "motion",
    tags: ["运动", "平滑"],
    description: "末端沿平滑弧线运动，展示运动流畅性",
    keyframes: [
      { time: 0.0, jointState: { joint_1: -60, joint_2: -30, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 1.0, jointState: { joint_1: -30, joint_2: -60, joint_3: 60, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 2.0, jointState: { joint_1: 0, joint_2: -70, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 3.0, jointState: { joint_1: 30, joint_2: -60, joint_3: 60, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 4.0, jointState: { joint_1: 60, joint_2: -30, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 4,
    loopable: true,
  },
  {
    id: "m-vertical-lift",
    name: "垂直升降",
    category: "motion",
    tags: ["运动", "垂直"],
    description: "末端垂直上下运动，展示Z轴精度",
    keyframes: [
      { time: 0.0, jointState: { joint_1: 0, joint_2: -30, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 1.5, jointState: { joint_1: 0, joint_2: -80, joint_3: 80, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 3.0, jointState: { joint_1: 0, joint_2: -30, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 3,
    loopable: true,
  },

  // ===== 舞蹈/趣味 =====
  {
    id: "m-disco",
    name: "迪斯科",
    category: "dance",
    tags: ["趣味", "舞蹈"],
    description: "有节奏的摆动，适合活动展示",
    keyframes: [
      { time: 0.0, jointState: { joint_1: -30, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 30 } },
      { time: 0.5, jointState: { joint_1: 30, joint_2: -55, joint_3: 55, joint_4: 0, joint_5: 0, joint_6: -30 } },
      { time: 1.0, jointState: { joint_1: -30, joint_2: -45, joint_3: 45, joint_4: 0, joint_5: 0, joint_6: 30 } },
      { time: 1.5, jointState: { joint_1: 30, joint_2: -55, joint_3: 55, joint_4: 0, joint_5: 0, joint_6: -30 } },
      { time: 2.0, jointState: { joint_1: 0, joint_2: -50, joint_3: 50, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 2,
    loopable: true,
  },

  // ===== 工业动作 =====
  {
    id: "m-screw-driving",
    name: "拧螺丝",
    category: "industrial",
    tags: ["工业", "装配"],
    description: "模拟拧螺丝的工业动作",
    keyframes: [
      { time: 0.0, jointState: { joint_1: 0, joint_2: -60, joint_3: 60, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 1.0, jointState: { joint_1: 0, joint_2: -80, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 接近
      { time: 2.0, jointState: { joint_1: 0, joint_2: -80, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 360 } }, // 拧
      { time: 3.0, jointState: { joint_1: 0, joint_2: -80, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 720 } }, // 继续拧
      { time: 4.0, jointState: { joint_1: 0, joint_2: -60, joint_3: 60, joint_4: 0, joint_5: 0, joint_6: 0 } }, // 抬起复位
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 4,
  },
  {
    id: "m-welding-path",
    name: "焊接路径",
    category: "industrial",
    tags: ["工业", "焊接"],
    description: "模拟直线焊接路径",
    keyframes: [
      { time: 0.0, jointState: { joint_1: -40, joint_2: -70, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 0 } },
      { time: 3.0, jointState: { joint_1: 40, joint_2: -70, joint_3: 70, joint_4: 0, joint_5: 0, joint_6: 0 } },
    ],
    robotTypes: ["6dof_arm", "7dof_arm"],
    duration: 3,
  },
];

// ============== 查询函数 ==============

/**
 * 按分类获取动作
 */
export function getMotionsByCategory(category: MotionCategory): MotionTemplate[] {
  return MOTION_LIBRARY.filter((m) => m.category === category);
}

/**
 * 按机器人类型获取动作
 */
export function getMotionsForRobot(robotType: RobotType): MotionTemplate[] {
  return MOTION_LIBRARY.filter((m) => m.robotTypes.includes(robotType));
}

/**
 * 搜索动作
 */
export function searchMotions(query: string): MotionTemplate[] {
  const q = query.toLowerCase();
  return MOTION_LIBRARY.filter(
    (m) =>
      m.name.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q) ||
      m.tags.some((t) => t.toLowerCase().includes(q)),
  );
}

/**
 * 获取所有分类
 */
export function getAllCategories(): Array<{ category: MotionCategory; label: string; count: number }> {
  const categoryLabels: Record<MotionCategory, string> = {
    presentation: "展示姿态",
    greeting: "打招呼",
    demonstration: "功能演示",
    motion: "运动",
    dance: "趣味舞蹈",
    industrial: "工业动作",
  };

  return (Object.keys(categoryLabels) as MotionCategory[]).map((cat) => ({
    category: cat,
    label: categoryLabels[cat],
    count: MOTION_LIBRARY.filter((m) => m.category === cat).length,
  }));
}

// ============== 动作组合 ==============

/**
 * 组合多个动作
 * 类似 Poseforge 的姿势合并（applyPoseMerge），但针对时间线
 */
export function concatMotions(
  motions: MotionTemplate[],
  gap = 0.3,
): MotionTemplate {
  if (motions.length === 0) {
    return {
      id: "empty",
      name: "空动作",
      category: "motion",
      tags: [],
      description: "",
      keyframes: [],
      robotTypes: [],
      duration: 0,
    };
  }

  const allKeyframes: Array<{ time: number; jointState: JointState }> = [];
  let currentTime = 0;

  for (const motion of motions) {
    for (const kf of motion.keyframes) {
      allKeyframes.push({
        time: currentTime + kf.time,
        jointState: { ...kf.jointState },
      });
    }
    currentTime += motion.duration + gap;
  }

  return {
    id: motions.map((m) => m.id).join("+"),
    name: motions.map((m) => m.name).join(" + "),
    category: motions[0].category,
    tags: [...new Set(motions.flatMap((m) => m.tags))],
    description: `组合动作：${motions.map((m) => m.name).join("、")}`,
    keyframes: allKeyframes,
    robotTypes: motions[0].robotTypes.filter((t) =>
      motions.every((m) => m.robotTypes.includes(t)),
    ),
    duration: currentTime - gap,
  };
}

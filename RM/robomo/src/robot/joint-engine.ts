// 关节引擎简化版
export type RobotJointKey =
  | "base" | "joint_1" | "joint_2" | "joint_3" | "joint_4" | "joint_5" | "joint_6"
  | "joint_7" | "end_effector" | "gripper_left" | "gripper_right";
export type JointState = Partial<Record<RobotJointKey, number>>;

export function interpolateJointState(a: JointState, b: JointState, alpha: number): JointState {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out: JointState = {};
  for (const key of keys) {
    const va = a[key as RobotJointKey] ?? 0;
    const vb = b[key as RobotJointKey] ?? 0;
    out[key as RobotJointKey] = va + (vb - va) * alpha;
  }
  return out;
}

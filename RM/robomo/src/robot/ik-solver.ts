// FABRIK 逆运动学求解器
// 适用于 6 轴串联机械臂，支持关节限位
import * as THREE from 'three';
import type { RobotConfig } from '../store';

export interface IKResult {
  jointAngles: Record<string, number>;
  success: boolean;
  iterations: number;
  error: number;
}

interface IKJoint {
  position: THREE.Vector3;
  length: number; // 到下一个关节的距离
}

/**
 * 从关节角度计算各关节世界坐标（正向运动学）
 * 返回 7 个点：base, J1, J2, J3, J4, J5, endEffector
 */
export function forwardKinematics(config: RobotConfig, jointAngles: Record<string, number>): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  const L = config.linkLengths;

  // 基座
  let pos = new THREE.Vector3(0, config.baseHeight, 0);
  points.push(pos.clone());

  // J1 位置 (shoulder top) - 腰转不改变位置
  pos = new THREE.Vector3(0, config.baseHeight + L.shoulder, 0);
  points.push(pos.clone());

  // 用旋转矩阵计算后续关节
  const j1 = (jointAngles['joint_1'] ?? 0) * Math.PI / 180;
  const j2 = (jointAngles['joint_2'] ?? 0) * Math.PI / 180;
  const j3 = (jointAngles['joint_3'] ?? 0) * Math.PI / 180;
  const j4 = (jointAngles['joint_4'] ?? 0) * Math.PI / 180;
  const j5 = (jointAngles['joint_5'] ?? 0) * Math.PI / 180;

  // 简化的 2D 平面 IK + J1 旋转
  // 在 Y-Z 平面计算（X=0），然后绕 Y 轴旋转 j1
  const angle23 = j2 + j3; // J2 + J3 的累计角度

  // J3 位置（J2 + upperarm）
  const j2Pos = new THREE.Vector3(0, config.baseHeight + L.shoulder, 0);
  const j3Local = new THREE.Vector3(0, Math.cos(j2) * L.upperarm, -Math.sin(j2) * L.upperarm);
  const j3Pos = j2Pos.clone().add(j3Local);
  points.push(j3Pos.clone());

  // J4 位置（J3 + forearm）
  const j4Local = new THREE.Vector3(0, Math.cos(angle23) * L.forearm, -Math.sin(angle23) * L.forearm);
  const j4Pos = j2Pos.clone().add(j4Local);
  points.push(j4Pos.clone());

  // J5 位置（J4 + wrist）
  const wristAngle = angle23 + j4; // 简化
  const j5Local = new THREE.Vector3(0, Math.cos(wristAngle) * L.wrist, -Math.sin(wristAngle) * L.wrist);
  const j5Pos = j2Pos.clone().add(j5Local);
  points.push(j5Pos.clone());

  // 末端位置
  const endAngle = wristAngle + j5; // 简化
  const endLocal = new THREE.Vector3(0, Math.cos(endAngle) * L.endeffector, -Math.sin(endAngle) * L.endeffector);
  const endPos = j2Pos.clone().add(endLocal);
  points.push(endPos.clone());

  // 绕 Y 轴旋转 j1
  const cos = Math.cos(j1), sin = Math.sin(j1);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const x = p.x * cos + p.z * sin;
    const z = -p.x * sin + p.z * cos;
    p.x = x;
    p.z = z;
  }

  return points;
}

/**
 * FABRIK 逆运动学求解
 * 针对 6 轴机械臂的简化实现：先在 2D 平面求解，再映射到 3D
 */
export function solveIK(
  config: RobotConfig,
  target: THREE.Vector3,
  initialAngles: Record<string, number>,
  options: { maxIterations?: number; tolerance?: number } = {}
): IKResult {
  const maxIter = options.maxIterations ?? 30;
  const tolerance = options.tolerance ?? 0.001;
  const L = config.linkLengths;

  // 关节限位（角度）
  const limits: Record<string, [number, number]> = {};
  config.joints.forEach(j => { limits[j.key] = [j.lower, j.upper]; });

  // 步骤 1: 计算 J1 角度（腰转）—— 直接由目标方位决定
  const j1Angle = Math.atan2(target.x, target.z) * 180 / Math.PI;
  const clampedJ1 = Math.max(limits['joint_1'][0], Math.min(limits['joint_1'][1], j1Angle));

  // 步骤 2: 将目标投影到 J1 旋转平面（2D 求解）
  const distXZ = Math.sqrt(target.x * target.x + target.z * target.z);
  const target2D = { x: distXZ, y: target.y };

  // 肩部高度（J2 位置）
  const shoulderY = config.baseHeight + L.shoulder;
  const shoulderX = 0;

  // 步骤 3: 2D FABRIK 求解（J2, J3, J4, J5, end）
  // 简化为 3 段：upperarm, forearm, wrist+endeffector
  const segments = [
    L.upperarm,     // J2 -> J3
    L.forearm,      // J3 -> J4
    L.wrist + L.endeffector,  // J4 -> end
  ];

  // 初始关节位置（从 J2 开始）
  let j2 = new THREE.Vector2(shoulderX, shoulderY);
  let j3 = new THREE.Vector2(shoulderX, shoulderY + segments[0]);
  let j4 = new THREE.Vector2(shoulderX, shoulderY + segments[0] + segments[1]);
  let end = new THREE.Vector2(shoulderX, shoulderY + segments[0] + segments[1] + segments[2]);

  const targetVec = new THREE.Vector2(target2D.x, target2D.y);
  let iter = 0;
  let error = Infinity;

  // 检查目标是否可达
  const totalLen = segments.reduce((a, b) => a + b, 0);
  const distToTarget = targetVec.distanceTo(j2);

  if (distToTarget > totalLen) {
    // 目标超出范围，沿方向伸直
    const dir = targetVec.clone().sub(j2).normalize();
    j3 = j2.clone().add(dir.clone().multiplyScalar(segments[0]));
    j4 = j3.clone().add(dir.clone().multiplyScalar(segments[1]));
    end = j4.clone().add(dir.clone().multiplyScalar(segments[2]));
    error = distToTarget - totalLen;
  } else {
    // FABRIK 迭代
    for (; iter < maxIter; iter++) {
      // 正向遍历（从末端往基座）
      const prevEnd = end.clone();
      end = targetVec.clone();

      const dir3 = j3.clone().sub(end).normalize();
      j4 = end.clone().add(dir3.multiplyScalar(segments[2]));

      const dir2 = j2.clone().sub(j4).normalize();
      j3 = j4.clone().add(dir2.multiplyScalar(segments[1]));

      const dir1 = j2.clone().sub(j3).normalize();
      j2 = j3.clone().add(dir1.multiplyScalar(segments[0]));

      // 反向遍历（从基座往末端）
      j2 = new THREE.Vector2(shoulderX, shoulderY); // 固定基座

      const dirFwd1 = j3.clone().sub(j2).normalize();
      j3 = j2.clone().add(dirFwd1.multiplyScalar(segments[0]));

      const dirFwd2 = j4.clone().sub(j3).normalize();
      j4 = j3.clone().add(dirFwd2.multiplyScalar(segments[1]));

      const dirFwd3 = end.clone().sub(j4).normalize();
      end = j4.clone().add(dirFwd3.multiplyScalar(segments[2]));

      error = end.distanceTo(targetVec);
      if (error < tolerance) { iter++; break; }
    }
  }

  // 步骤 4: 从位置反推关节角度
  // J2 角度（相对于竖直方向）
  const v2 = j3.clone().sub(j2);
  let j2Angle = Math.atan2(v2.x, v2.y) * 180 / Math.PI; // 0 = 竖直向上

  // J3 角度
  const v3 = j4.clone().sub(j3);
  let j3Angle = Math.atan2(v3.x, v3.y) * 180 / Math.PI - j2Angle;

  // J4 角度（腕部）
  const v4 = end.clone().sub(j4);
  let j4Angle = Math.atan2(v4.x, v4.y) * 180 / Math.PI - j2Angle - j3Angle;
  // 简化：J4 和 J5 平分剩余角度
  let j5Angle = 0;

  // 应用关节限位
  j2Angle = Math.max(limits['joint_2'][0], Math.min(limits['joint_2'][1], j2Angle));
  j3Angle = Math.max(limits['joint_3'][0], Math.min(limits['joint_3'][1], j3Angle));
  j4Angle = Math.max(limits['joint_4'][0], Math.min(limits['joint_4'][1], j4Angle));
  j5Angle = Math.max(limits['joint_5'][0], Math.min(limits['joint_5'][1], j5Angle));

  const result: Record<string, number> = {
    'joint_1': clampedJ1,
    'joint_2': j2Angle,
    'joint_3': j3Angle,
    'joint_4': j4Angle,
    'joint_5': j5Angle,
    'joint_6': initialAngles['joint_6'] ?? 0,
  };

  return {
    jointAngles: result,
    success: error < tolerance * 10,
    iterations: iter,
    error,
  };
}

/**
 * 计算末端执行器的世界坐标
 */
export function getEndEffectorPosition(config: RobotConfig, jointAngles: Record<string, number>): THREE.Vector3 {
  const points = forwardKinematics(config, jointAngles);
  return points[points.length - 1];
}

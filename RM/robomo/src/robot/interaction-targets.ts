// ===== 交互目标点 =====
//
// 从铰接资产的几何里推出「手要抓在哪、从哪个方向靠近」：
//   - 有独立把手连杆（`*handle*`）时取该连杆包围盒中心；
//   - 否则取运动件朝外一侧的面中心（support point）。
//
// 出口坐标一律 ROS REP-103 / 米，便于直接喂给规划与 IK。

import * as THREE from 'three';
import {
  applyArticulatedJointPose,
  buildArticulatedRigNodes,
  linkWorldMatrix,
  type ArticulatedLink,
  type ArticulatedRig,
} from './articulated-glb';

type Vec3 = [number, number, number];

export interface InteractionTarget {
  joint: string;
  link: string;
  /** 抓取点（世界坐标，ROS/Z-up，米） */
  point: Vec3;
  /** 接近方向（单位向量，从外部指向物体） */
  normal: Vec3;
  source: 'handle_link' | 'front_face';
}

function worldBox(rig: ArticulatedRig, root: THREE.Object3D, link: ArticulatedLink) {
  if (!link.aabb) return null;
  const matrix = linkWorldMatrix(root, link.name);
  const center = new THREE.Vector3(
    (link.aabb.min[0] + link.aabb.max[0]) / 2,
    (link.aabb.min[1] + link.aabb.max[1]) / 2,
    (link.aabb.min[2] + link.aabb.max[2]) / 2,
  ).applyMatrix4(matrix);
  const rotation = new THREE.Matrix4().extractRotation(matrix);
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(axis =>
    new THREE.Vector3(axis[0], axis[1], axis[2]).applyMatrix4(rotation).normalize());
  return {
    center,
    halfExtents: new THREE.Vector3(
      (link.aabb.max[0] - link.aabb.min[0]) / 2,
      (link.aabb.max[1] - link.aabb.min[1]) / 2,
      (link.aabb.max[2] - link.aabb.min[2]) / 2,
    ),
    axes,
  };
}

/** 包围盒沿某个方向的支撑点（该方向上最靠外的那一点）。 */
function supportPoint(
  box: { center: THREE.Vector3; halfExtents: THREE.Vector3; axes: THREE.Vector3[] },
  direction: THREE.Vector3,
): THREE.Vector3 {
  const point = box.center.clone();
  box.axes.forEach((axis, index) => {
    const extent = [box.halfExtents.x, box.halfExtents.y, box.halfExtents.z][index];
    point.addScaledVector(axis, Math.sign(direction.dot(axis)) * extent);
  });
  return point;
}

/**
 * 计算每个可动关节的交互目标。
 * `values` 用于指定当前关节位置（默认全 0），目标会随关节实时变化。
 */
export function computeInteractionTargets(
  rig: ArticulatedRig,
  values: Record<string, number> = {},
): InteractionTarget[] {
  const root = buildArticulatedRigNodes(rig);
  const positions = Object.fromEntries(rig.joints.map(item => [item.name, values[item.name] ?? 0]));
  applyArticulatedJointPose(root, rig, positions);

  const linkByName = new Map(rig.links.map(link => [link.name, link]));
  const jointByChild = new Map(rig.joints.map(joint => [joint.child, joint]));

  /** 该连杆是被哪个可动关节带动的（穿过 fixed 链往上找） */
  const movingJointOf = (linkName: string): string | null => {
    let cursor: string | undefined = linkName;
    while (cursor) {
      const joint = jointByChild.get(cursor);
      if (!joint) return null;
      if (joint.type !== 'fixed') return joint.name;
      cursor = joint.parent;
    }
    return null;
  };

  const targets: InteractionTarget[] = [];
  for (const joint of rig.joints) {
    if (joint.type === 'fixed') continue;
    const handleLink = rig.links.find(link =>
      /handle/i.test(link.name) && movingJointOf(link.name) === joint.name && !!link.aabb);
    const childLink = linkByName.get(joint.child);
    const source: InteractionTarget['source'] = handleLink ? 'handle_link' : 'front_face';
    const link = handleLink ?? childLink;
    if (!link) continue;
    const box = worldBox(rig, root, link);
    if (!box) continue;

    // 接近方向：prismatic 用运动轴；revolute 用「从父连杆指向运动件」的水平方向
    let normal = new THREE.Vector3(joint.axis[0], joint.axis[1], joint.axis[2]);
    if (joint.type === 'revolute' || joint.type === 'continuous') {
      const parentBox = worldBox(rig, root, linkByName.get(joint.parent) ?? link);
      if (parentBox) {
        normal = box.center.clone().sub(parentBox.center);
        const axisVec = new THREE.Vector3(joint.axis[0], joint.axis[1], joint.axis[2]);
        normal.addScaledVector(axisVec, -normal.dot(axisVec)); // 去掉旋转轴分量
      }
    }
    if (normal.lengthSq() < 1e-12) continue;
    normal.normalize();

    const point = handleLink ? box.center.clone() : supportPoint(box, normal);
    targets.push({
      joint: joint.name,
      link: link.name,
      point: [point.x, point.y, point.z],
      normal: [normal.x, normal.y, normal.z],
      source,
    });
  }
  return targets;
}

/**
 * 采样一条直线接近段（从外侧到抓取点），返回各点与各连杆包围盒的最小间隙。
 * 只检查「不包含目标连杆」的其它连杆：手爪本身允许贴住被抓住的零件。
 */
export function approachClearance(
  rig: ArticulatedRig,
  target: InteractionTarget,
  options: { standoff?: number; samples?: number } = {},
): { clearance: number; blocker: string } {
  const standoff = options.standoff ?? 0.12;
  const samples = Math.max(2, options.samples ?? 24);
  const root = buildArticulatedRigNodes(rig);
  applyArticulatedJointPose(root, rig, Object.fromEntries(rig.joints.map(item => [item.name, 0])));

  const point = new THREE.Vector3(...target.point);
  const normal = new THREE.Vector3(...target.normal);
  const start = point.clone().addScaledVector(normal, standoff);

  // 目标连杆自身与它的父链不参与判定（手要碰到它）
  const excluded = new Set<string>([target.link]);
  const jointByChild = new Map(rig.joints.map(joint => [joint.child, joint]));
  let cursor: string | undefined = target.link;
  while (cursor) {
    const joint = jointByChild.get(cursor);
    if (!joint) break;
    excluded.add(joint.parent);
    cursor = joint.parent;
  }

  let clearance = Infinity;
  let blocker = '';
  for (const link of rig.links) {
    if (excluded.has(link.name) || !link.aabb) continue;
    const box = worldBox(rig, root, link);
    if (!box) continue;
    for (let index = 0; index <= samples; index++) {
      const sample = start.clone().lerp(point, index / samples);
      const local = sample.clone().sub(box.center);
      // 点到 OBB 的有符号距离：各轴 |投影|−半径 的最大值（内负外正）
      let gap = -Infinity;
      box.axes.forEach((axis, axisIndex) => {
        const extent = [box.halfExtents.x, box.halfExtents.y, box.halfExtents.z][axisIndex];
        gap = Math.max(gap, Math.abs(local.dot(axis)) - extent);
      });
      if (gap < clearance) {
        clearance = gap;
        blocker = link.name;
      }
    }
  }
  return { clearance, blocker: clearance < 0 ? blocker : '' };
}

// ===== 运动包络验收 =====
//
// 把每个可动关节从下限扫到上限，用连杆代理盒（网格 AABB → OBB）检查
// 运动件与「非父子」连杆的最小间隙。父子对天然包含（抽屉在柜体里），排除。
//
// 若穿透到的是另一个可动关节带动的连杆（例如关着门拉烤盘），
// 这不是资产缺陷而是交互顺序：自动把该关节推到上限重扫，
// 清干净就记为「前置关节」，仍穿透才算失败。

import * as THREE from 'three';
import {
  applyArticulatedJointPose,
  buildArticulatedRigNodes,
  linkWorldMatrix,
  type ArticulatedRig,
} from './articulated-glb';
import { obbSetDistance, type OBB } from './collision-detection';

export interface EnvelopeHit {
  /** 最近距离，负值 = 穿透深度（米） */
  distance: number;
  /** 与之最近的连杆名 */
  other: string;
  /** 该距离出现的关节值 */
  q: number;
  intersects: boolean;
}

export interface EnvelopeRow {
  joint: string;
  child: string;
  lower: number;
  upper: number;
  samples: number;
  /** 按交互顺序（前置关节已打开）扫掠的结果 */
  worst: EnvelopeHit;
  /** 其它关节全部闭合时的扫掠结果，用来暴露交互顺序依赖 */
  standalone: EnvelopeHit;
  /** 必须先打开的关节 */
  dependencies: string[];
}

export interface EnvelopeOptions {
  samples?: number;
  /** 判为「需要前置关节」的穿透阈值（米），默认 2 mm */
  penetrationThreshold?: number;
}

function linkOBB(rig: ArticulatedRig, root: THREE.Object3D, name: string): OBB | null {
  const link = rig.links.find(item => item.name === name);
  if (!link?.aabb) return null;
  const matrix = linkWorldMatrix(root, name);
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
    axes: [axes[0], axes[1], axes[2]],
  };
}

export function computeMotionEnvelope(rig: ArticulatedRig, options: EnvelopeOptions = {}): EnvelopeRow[] {
  const samples = Math.max(2, options.samples ?? 17);
  const threshold = options.penetrationThreshold ?? 0.002;
  const parentLink: Record<string, string> = Object.fromEntries(
    rig.joints.map(item => [item.child, item.parent]),
  );
  const jointByChild: Record<string, ArticulatedRig['joints'][number]> = Object.fromEntries(
    rig.joints.map(item => [item.child, item]),
  );

  const isAncestor = (ancestor: string, node: string): boolean => {
    let cursor: string | undefined = node;
    while (cursor) {
      const parent: string | undefined = parentLink[cursor];
      if (!parent) return false;
      if (parent === ancestor) return true;
      cursor = parent;
    }
    return false;
  };
  /** 某个连杆是被哪个可动关节带动的（穿过 fixed 链往上找） */
  const movingJointOf = (linkName: string): string | null => {
    let cursor: string | undefined = linkName;
    while (cursor) {
      const joint: ArticulatedRig['joints'][number] | undefined = jointByChild[cursor];
      if (!joint) return null;
      if (joint.type !== 'fixed') return joint.name;
      cursor = joint.parent;
    }
    return null;
  };

  const root = buildArticulatedRigNodes(rig);
  const zeros = Object.fromEntries(rig.joints.map(item => [item.name, 0]));
  const movable = rig.joints.filter(item => item.type !== 'fixed');
  const upperLimits = Object.fromEntries(movable.map(item => [item.name, item.limit?.upper ?? 0]));

  const sweep = (jointName: string, childLink: string, preset: Record<string, number>): EnvelopeHit => {
    const joint = movable.find(item => item.name === jointName)!;
    const lower = joint.limit?.lower ?? 0;
    const upper = joint.limit?.upper ?? 0;
    let worst: EnvelopeHit = { distance: Infinity, other: '', q: lower, intersects: false };
    for (let index = 0; index < samples; index++) {
      const q = lower + (upper - lower) * (index / (samples - 1));
      applyArticulatedJointPose(root, rig, { ...zeros, ...preset, [jointName]: q });
      const moving = linkOBB(rig, root, childLink);
      if (!moving) continue;
      for (const link of rig.links) {
        if (link.name === childLink) continue;
        if (isAncestor(link.name, childLink) || isAncestor(childLink, link.name)) continue;
        const other = linkOBB(rig, root, link.name);
        if (!other) continue;
        const result = obbSetDistance(moving, other);
        if (result.distance < worst.distance) {
          worst = { distance: result.distance, other: link.name, q, intersects: result.intersects };
        }
      }
    }
    return worst;
  };

  return movable.map(joint => {
    const standalone = sweep(joint.name, joint.child, {});
    const dependencies: string[] = [];
    if (standalone.distance < -threshold && standalone.other) {
      const blocker = movingJointOf(standalone.other);
      if (blocker && blocker !== joint.name) dependencies.push(blocker);
    }
    const preset = Object.fromEntries(dependencies.map(name => [name, upperLimits[name] ?? 0]));
    const worst = dependencies.length ? sweep(joint.name, joint.child, preset) : standalone;
    return {
      joint: joint.name,
      child: joint.child,
      lower: joint.limit?.lower ?? 0,
      upper: joint.limit?.upper ?? 0,
      samples,
      worst,
      standalone,
      dependencies,
    };
  });
}

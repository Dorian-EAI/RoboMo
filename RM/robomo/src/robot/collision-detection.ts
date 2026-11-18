// ===== 碰撞检测 =====
// 基于 OBB（有向包围盒）的近似碰撞检测
// 支持：自碰撞检测、场景物体碰撞检测、最小距离计算

import * as THREE from 'three';
import type { RobotConfig } from '../store';
import type { SceneObject } from '../scene/scene-manager';

export interface CollisionPair {
  objectA: string;
  objectB: string;
  distance: number; // 最近距离，负值表示穿透
  contactPoint?: [number, number, number];
  severity: 'warning' | 'danger'; // warning: 接近，danger: 碰撞
}

export interface CollisionResult {
  hasCollision: boolean;
  pairs: CollisionPair[];
  minDistance: number;
}

/**
 * OBB（有向包围盒）：世界空间中的中心、半尺寸与三个朝向轴
 */
export interface OBB {
  center: THREE.Vector3;
  halfExtents: THREE.Vector3;
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

/**
 * 两个 OBB 的最近距离（负值 = 穿透深度）。
 * 供运动包络验收复用同一套 SAT，避免另写一份判定。
 */
export function obbSetDistance(a: OBB, b: OBB): { intersects: boolean; distance: number } {
  return obbSATIntersect(a, b);
}

/**
 * OBB 碰撞检测：完整分离轴定理（SAT）
 * 测试 15 条分离轴：A 的 3 个面轴 + B 的 3 个面轴 + 9 条边叉积轴
 * 相交时返回最小穿透深度（负值）；分离时返回各轴间隙的最大值（真实距离的下界，
 * 比 AABB 膨胀包围盒精确得多，可显著减少旋转物体导致的误报）
 */
function obbSATIntersect(A: OBB, B: OBB): { intersects: boolean; distance: number } {
  const axes: THREE.Vector3[] = [A.axes[0], A.axes[1], A.axes[2], B.axes[0], B.axes[1], B.axes[2]];
  for (const a of A.axes) {
    for (const b of B.axes) {
      const c = new THREE.Vector3().crossVectors(a, b);
      if (c.lengthSq() > 1e-10) axes.push(c.normalize());
    }
  }

  const d = new THREE.Vector3().subVectors(B.center, A.center);
  let minOverlap = Infinity;
  let maxSeparation = -Infinity;

  for (const axis of axes) {
    const ra =
      A.halfExtents.x * Math.abs(axis.dot(A.axes[0])) +
      A.halfExtents.y * Math.abs(axis.dot(A.axes[1])) +
      A.halfExtents.z * Math.abs(axis.dot(A.axes[2]));
    const rb =
      B.halfExtents.x * Math.abs(axis.dot(B.axes[0])) +
      B.halfExtents.y * Math.abs(axis.dot(B.axes[1])) +
      B.halfExtents.z * Math.abs(axis.dot(B.axes[2]));
    const dist = Math.abs(d.dot(axis));
    const overlap = ra + rb - dist;
    if (overlap < 0) {
      // 沿该轴已分离：间隙值（-overlap）是两盒真实距离的下界
      maxSeparation = Math.max(maxSeparation, -overlap);
    } else {
      minOverlap = Math.min(minOverlap, overlap);
    }
  }

  if (maxSeparation > 0) {
    return { intersects: false, distance: maxSeparation };
  }
  return { intersects: true, distance: -minOverlap };
}

/**
 * 从 Three.js Object3D 提取 OBB：
 * 收集子树内所有 Mesh，用几何局部包围盒 + 世界矩阵（含缩放）构造世界空间 OBB
 */
function getObjectOBBs(obj: THREE.Object3D, stopAt?: Set<THREE.Object3D>): OBB[] {
  const obbs: OBB[] = [];
  obj.updateWorldMatrix(true, false);
  // Bug#7 修复：rig 是嵌套结构（j1⊂j2⊂…），traverse 会把子孙关节的 mesh
  // 全收进本关节 OBB 集 → 非相邻对共享 mesh → 自碰撞恒报警。
  // 遇到 stopAt 中的对象（其他关节）不再下潜。
  const walk = (node: THREE.Object3D, isRoot: boolean) => {
    if (!isRoot && stopAt && stopAt.has(node)) return;
    if (node instanceof THREE.Mesh) collectMeshOBB(node, obbs);
    for (const ch of node.children) walk(ch, false);
  };
  walk(obj, true);
  return obbs;
}

function collectMeshOBB(c: THREE.Mesh, obbs: OBB[]): void {
  const geometry = c.geometry as THREE.BufferGeometry;
    if (!geometry) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();

    const centerLocal = new THREE.Vector3();
    const sizeLocal = new THREE.Vector3();
    geometry.boundingBox!.getCenter(centerLocal);
    geometry.boundingBox!.getSize(sizeLocal);

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    c.matrixWorld.decompose(pos, quat, scale);

    const center = centerLocal.applyQuaternion(quat).add(pos);
    const halfExtents = sizeLocal.multiply(scale).multiplyScalar(0.5);
    const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const yAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const zAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
  obbs.push({ center, halfExtents, axes: [xAxis, yAxis, zAxis] });
}

/**
 * OBB 集合间最小距离对：返回最接近的一对检测结果
 */
function obbSetsMinDistance(obbsA: OBB[], obbsB: OBB[]): { intersects: boolean; distance: number } {
  let best: { intersects: boolean; distance: number } | null = null;
  for (const a of obbsA) {
    for (const b of obbsB) {
      const r = obbSATIntersect(a, b);
      if (!best) {
        best = r;
        continue;
      }
      // 优先取「相交」结果；都不相交时取距离更小者
      if (r.intersects && !best.intersects) best = r;
      else if (r.intersects === best.intersects && r.distance < best.distance) best = r;
    }
  }
  return best ?? { intersects: false, distance: Infinity };
}

/**
 * 自碰撞检测：检测机器人各连杆之间是否碰撞
 *
 * @param robotGroup 机器人根节点
 * @param jointKeys 关节键名列表
 * @param warningDistance 预警距离（米）
 */
export function checkSelfCollision(
  robotRig: Map<string, THREE.Object3D>,
  robotConfig: RobotConfig,
  warningDistance: number = 0.02,
): CollisionResult {
  const pairs: CollisionPair[] = [];
  let minDistance = Infinity;

  const jointKeys = Array.from(robotRig.keys());
  // 所有关节对象构成「下潜边界」：收集本关节 mesh 时不进入其他关节子树
  const rigBoundary = new Set<THREE.Object3D>(robotRig.values());

  // 只检查非相邻连杆（相邻连杆必然连接，不算碰撞）
  for (let i = 0; i < jointKeys.length; i++) {
    for (let j = i + 2; j < jointKeys.length; j++) {
      const objA = robotRig.get(jointKeys[i]);
      const objB = robotRig.get(jointKeys[j]);
      if (!objA || !objB) continue;

      // 收集本关节专属 Mesh（不含子孙关节），构造 OBB 集合
      const obbsA = getObjectOBBs(objA, rigBoundary);
      const obbsB = getObjectOBBs(objB, rigBoundary);
      if (obbsA.length === 0 || obbsB.length === 0) continue;

      const result = obbSetsMinDistance(obbsA, obbsB);

      if (result.distance < warningDistance) {
        pairs.push({
          objectA: jointKeys[i],
          objectB: jointKeys[j],
          distance: result.distance,
          severity: result.intersects ? 'danger' : 'warning',
        });
        minDistance = Math.min(minDistance, result.distance);
      }
    }
  }

  return {
    hasCollision: pairs.some(p => p.severity === 'danger'),
    pairs,
    minDistance: pairs.length > 0 ? minDistance : Infinity,
  };
}

/**
 * 机器人与场景物体碰撞检测
 */
export function checkSceneCollision(
  robotRig: Map<string, THREE.Object3D>,
  sceneObjects: Array<{ mesh: THREE.Object3D; id: string; name: string }>,
  warningDistance: number = 0.03,
): CollisionResult {
  const pairs: CollisionPair[] = [];
  let minDistance = Infinity;

  // 获取机器人末端（最后一个关节）
  const jointKeys = Array.from(robotRig.keys());
  const endJoint = jointKeys[jointKeys.length - 1];
  const endObj = robotRig.get(endJoint);
  if (!endObj) return { hasCollision: false, pairs: [], minDistance: Infinity };

  // 获取末端子网格
  const endOBBs = getObjectOBBs(endObj);
  if (endOBBs.length === 0) return { hasCollision: false, pairs: [], minDistance: Infinity };

  for (const obj of sceneObjects) {
    const objOBBs = getObjectOBBs(obj.mesh);

    const result = obbSetsMinDistance(endOBBs, objOBBs);

    if (result.distance < warningDistance) {
      pairs.push({
        objectA: 'end-effector',
        objectB: obj.name,
        distance: result.distance,
        severity: result.intersects ? 'danger' : 'warning',
      });
      minDistance = Math.min(minDistance, result.distance);
    }
  }

  return {
    hasCollision: pairs.some(p => p.severity === 'danger'),
    pairs,
    minDistance: pairs.length > 0 ? minDistance : Infinity,
  };
}

/**
 * 全量碰撞检测（自碰撞 + 场景碰撞）
 */
export function checkAllCollisions(
  robotRig: Map<string, THREE.Object3D>,
  robotConfig: RobotConfig,
  sceneMeshes: Array<{ mesh: THREE.Object3D; id: string; name: string }>,
  options?: {
    selfWarning?: number;
    sceneWarning?: number;
  },
): CollisionResult {
  const selfResult = checkSelfCollision(robotRig, robotConfig, options?.selfWarning ?? 0.02);
  const sceneResult = checkSceneCollision(robotRig, sceneMeshes, options?.sceneWarning ?? 0.03);

  const allPairs = [...selfResult.pairs, ...sceneResult.pairs];
  const minDist = Math.min(
    selfResult.minDistance,
    sceneResult.minDistance,
  );

  return {
    hasCollision: selfResult.hasCollision || sceneResult.hasCollision,
    pairs: allPairs,
    minDistance: minDist,
  };
}

/**
 * 沿轨迹检测碰撞（用于 QC 质检）
 */
export function checkTrajectoryCollision(
  robotConfig: RobotConfig,
  jointAngleSequence: Array<Record<string, number>>,
  sceneObjects: SceneObject[],
  applyAnglesFn: (angles: Record<string, number>) => Map<string, THREE.Object3D>,
): {
  hasCollision: boolean;
  collisionFrames: number[];
  minDistancePerFrame: number[];
  details: Array<{ frame: number; pairs: CollisionPair[] }>;
} {
  const collisionFrames: number[] = [];
  const minDistancePerFrame: number[] = [];
  const details: Array<{ frame: number; pairs: CollisionPair[] }> = [];

  // 创建场景物体的 Three.js mesh 用于检测
  const sceneMeshes = sceneObjects.map(obj => {
    let geometry: THREE.BufferGeometry;
    switch (obj.type) {
      case 'box': geometry = new THREE.BoxGeometry(obj.scale[0], obj.scale[1], obj.scale[2]); break;
      case 'sphere': geometry = new THREE.SphereGeometry(obj.scale[0] / 2); break;
      case 'cylinder': geometry = new THREE.CylinderGeometry(obj.scale[0] / 2, obj.scale[0] / 2, obj.scale[1]); break;
      default: geometry = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    }
    const material = new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(obj.position[0], obj.position[1], obj.position[2]);
    mesh.rotation.set(
      obj.rotation[0] * Math.PI / 180,
      obj.rotation[1] * Math.PI / 180,
      obj.rotation[2] * Math.PI / 180,
    );
    return { mesh, id: obj.id, name: obj.name };
  });

  for (let f = 0; f < jointAngleSequence.length; f++) {
    const rig = applyAnglesFn(jointAngleSequence[f]);
    const result = checkAllCollisions(rig, robotConfig, sceneMeshes);

    minDistancePerFrame.push(result.minDistance);
    if (result.hasCollision) {
      collisionFrames.push(f);
      details.push({ frame: f, pairs: result.pairs.filter(p => p.severity === 'danger') });
    }

    // 清理
    rig.forEach((obj) => {
      obj.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.geometry?.dispose();
          if (Array.isArray(c.material)) {
            c.material.forEach(m => m.dispose());
          } else {
            c.material?.dispose();
          }
        }
      });
    });
  }

  // 清理场景 mesh
  sceneMeshes.forEach(({ mesh }) => {
    if (mesh instanceof THREE.Mesh) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  });

  return {
    hasCollision: collisionFrames.length > 0,
    collisionFrames,
    minDistancePerFrame,
    details,
  };
}

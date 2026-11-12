// ============================================================
// 碰撞体可视化工具
// ------------------------------------------------------------
// 将 PhysicsIR 中的碰撞体转换为 Three.js mesh，用于视窗预览。
// 支持：box / sphere / cylinder / capsule
// 样式：半透明填充 + 彩色线框，按材料/来源着色
// ============================================================

import * as THREE from 'three';
import type { PhysicsIR, ColliderDef } from './physics-ir';

/**
 * 碰撞体可视化样式
 */
export interface ColliderVisStyle {
  fillColor: number;
  wireColor: number;
  fillOpacity: number;
  wireOpacity: number;
}

/**
 * 根据来源获取颜色
 */
export function getColliderColor(source: string): ColliderVisStyle {
  switch (source) {
    case 'urdf':
    case 'mjcf':
    case 'simulator':
    case 'measured':
      return { fillColor: 0x22c55e, wireColor: 0x4ade80, fillOpacity: 0.12, wireOpacity: 0.85 }; // 绿-精确
    case 'mesh-analysis':
    case 'estimated':
      return { fillColor: 0x3b82f6, wireColor: 0x60a5fa, fillOpacity: 0.08, wireOpacity: 0.7 }; // 蓝-分析
    case 'heuristic':
    case 'material-inference':
      return { fillColor: 0xf97316, wireColor: 0xfb923c, fillOpacity: 0.06, wireOpacity: 0.6 }; // 橙-推断
    case 'manual':
      return { fillColor: 0xa855f7, wireColor: 0xc084fc, fillOpacity: 0.1, wireOpacity: 0.8 }; // 紫-手动
    case 'default':
    default:
      return { fillColor: 0x94a3b8, wireColor: 0xcbd5e1, fillOpacity: 0.05, wireOpacity: 0.5 }; // 灰-默认
  }
}

/**
 * 为单个碰撞体创建 Three.js mesh（填充 + 线框）
 */
export function createColliderMesh(collider: ColliderDef): THREE.Group {
  const group = new THREE.Group();
  group.name = `collider-${collider.id}`;
  group.userData.colliderId = collider.id;

  const style = getColliderColor(collider.source);

  let geometry: THREE.BufferGeometry;
  const size = collider.size;

  switch (collider.shape) {
    case 'box': {
      const [sx, sy, sz] = Array.isArray(size) ? size : [size as number, size as number, size as number];
      geometry = new THREE.BoxGeometry(sx * 2, sy * 2, sz * 2);
      break;
    }
    case 'sphere': {
      const r = typeof size === 'number' ? size : (size as [number, number, number])[0];
      geometry = new THREE.SphereGeometry(r, 16, 12);
      break;
    }
    case 'cylinder': {
      const r = Array.isArray(size) ? size[0] : size as number;
      const h = Array.isArray(size) ? size[1] : size as number;
      geometry = new THREE.CylinderGeometry(r, r, h, 16);
      break;
    }
    case 'capsule': {
      const r = Array.isArray(size) ? size[0] : size as number;
      const h = Array.isArray(size) ? size[1] : size as number;
      geometry = createCapsuleGeometry(r, h);
      break;
    }
    default:
      // 未知形状用小球占位
      geometry = new THREE.SphereGeometry(0.02, 8, 6);
  }

  // 半透明填充
  const fillMat = new THREE.MeshBasicMaterial({
    color: style.fillColor,
    transparent: true,
    opacity: style.fillOpacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const fillMesh = new THREE.Mesh(geometry, fillMat);
  fillMesh.name = 'fill';
  group.add(fillMesh);

  // 线框
  const wireGeo = new THREE.EdgesGeometry(geometry, 1);
  const wireMat = new THREE.LineBasicMaterial({
    color: style.wireColor,
    transparent: true,
    opacity: style.wireOpacity,
  });
  const wireMesh = new THREE.LineSegments(wireGeo, wireMat);
  wireMesh.name = 'wireframe';
  group.add(wireMesh);

  // 设置位置
  group.position.set(
    collider.position[0],
    collider.position[1],
    collider.position[2]
  );
  group.quaternion.set(
    collider.rotation[0],
    collider.rotation[1],
    collider.rotation[2],
    collider.rotation[3]
  );

  return group;
}

/**
 * 简易胶囊体几何（cylinder + 两个半球）
 */
function createCapsuleGeometry(radius: number, height: number): THREE.BufferGeometry {
  const cylinderH = height - radius * 2;
  if (cylinderH <= 0) {
    return new THREE.SphereGeometry(radius, 16, 12);
  }

  const cylGeo = new THREE.CylinderGeometry(radius, radius, cylinderH, 16);
  const topSphere = new THREE.SphereGeometry(radius, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const botSphere = new THREE.SphereGeometry(radius, 16, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);

  // 平移
  const topMat = new THREE.Matrix4().makeTranslation(0, cylinderH / 2, 0);
  const botMat = new THREE.Matrix4().makeTranslation(0, -cylinderH / 2, 0);
  topSphere.applyMatrix4(topMat);
  botSphere.applyMatrix4(botMat);

  // 合并
  const merged = mergeBufferGeometries([cylGeo, topSphere, botSphere]);
  return merged;
}

/**
 * 简易合并 BufferGeometry（仅用于 capsule）
 */
function mergeBufferGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  let indexOffset = 0;

  for (const geo of geometries) {
    const pos = geo.attributes.position.array as Float32Array;
    positions.push(...Array.from(pos));

    if (geo.index) {
      const idx = geo.index.array as Uint32Array | Uint16Array;
      for (let i = 0; i < idx.length; i++) {
        indices.push(idx[i] + indexOffset);
      }
    } else {
      for (let i = 0; i < pos.length / 3; i++) {
        indices.push(i + indexOffset);
      }
    }
    indexOffset += pos.length / 3;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setIndex(indices);
  merged.computeVertexNormals();
  return merged;
}

/**
 * 为所有 link 构建碰撞体可视化组
 * 返回 Map<linkId, THREE.Group>，每个 group 包含该 link 的所有碰撞体
 * 调用方需要将这些 group 附加到对应的 link/关节上
 */
export function buildColliderVisualization(
  physicsIR: PhysicsIR
): Map<string, THREE.Group> {
  const result = new Map<string, THREE.Group>();

  Object.values(physicsIR.links).forEach((link) => {
    if (!link.colliders || link.colliders.length === 0) return;

    const linkGroup = new THREE.Group();
    linkGroup.name = `colliders-${link.id}`;

    link.colliders.forEach((collider) => {
      const mesh = createColliderMesh(collider);
      linkGroup.add(mesh);
    });

    result.set(link.id, linkGroup);
  });

  return result;
}

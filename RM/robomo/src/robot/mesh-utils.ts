// ===== 网格工具函数 =====
// meshoptimizer 封装 + 常用几何计算

import { MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';

let simplifierReady = false;

/**
 * 确保 meshoptimizer 已初始化（WASM 加载完成）
 */
export async function ensureMeshOptimizer(): Promise<void> {
  if (simplifierReady) return;
  await MeshoptSimplifier.ready;
  simplifierReady = true;
}

/**
 * 简化 Three.js 网格
 * @param mesh 原始网格
 * @param targetFaceCount 目标面数
 * @param targetError 目标误差（0-1，默认 0.02）
 */
export async function simplifyMesh(
  mesh: THREE.Mesh,
  targetFaceCount: number = 500,
  targetError: number = 0.02,
): Promise<THREE.BufferGeometry> {
  await ensureMeshOptimizer();

  const geometry = mesh.geometry.clone();
  geometry.computeVertexNormals();

  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  let indexAttr = geometry.getIndex();

  // 如果没有索引，先生成
  if (!indexAttr) {
    const count = posAttr.count;
    const indices = new Uint32Array(count);
    for (let i = 0; i < count; i++) indices[i] = i;
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    indexAttr = geometry.getIndex()!;
  }

  const positions = new Float32Array(posAttr.array as Float32Array);
  const indices = new Uint32Array(indexAttr.array as Uint32Array);
  const targetIndexCount = Math.min(targetFaceCount * 3, indices.length);

  try {
    const [newIndices] = MeshoptSimplifier.simplify(
      indices,
      positions,
      3, // position stride
      targetIndexCount,
      targetError,
      ['LockBorder'],
    );

    const newGeometry = new THREE.BufferGeometry();
    newGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    newGeometry.setIndex(new THREE.BufferAttribute(newIndices, 1));
    newGeometry.computeVertexNormals();
    newGeometry.computeBoundingBox();
    newGeometry.computeBoundingSphere();

    return newGeometry;
  } catch (err) {
    console.warn('Mesh simplification failed, using original:', err);
    return geometry;
  }
}

/**
 * 从 BufferGeometry 计算体积（用散度定理）
 * 适用于水密网格
 */
export function computeMeshVolume(geometry: THREE.BufferGeometry): number {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const indexAttr = geometry.getIndex();

  if (!indexAttr) {
    // 无索引，按顺序三角化
    const positions = posAttr.array as Float32Array;
    let volume = 0;
    for (let i = 0; i < positions.length; i += 9) {
      const v0 = [positions[i], positions[i + 1], positions[i + 2]];
      const v1 = [positions[i + 3], positions[i + 4], positions[i + 5]];
      const v2 = [positions[i + 6], positions[i + 7], positions[i + 8]];
      volume += signedTetraVolume(v0, v1, v2);
    }
    return Math.abs(volume);
  }

  const positions = posAttr.array as Float32Array;
  const indices = indexAttr.array as Uint32Array;
  let volume = 0;

  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    const v0 = [positions[i0], positions[i0 + 1], positions[i0 + 2]];
    const v1 = [positions[i1], positions[i1 + 1], positions[i1 + 2]];
    const v2 = [positions[i2], positions[i2 + 1], positions[i2 + 2]];
    volume += signedTetraVolume(v0, v1, v2);
  }

  return Math.abs(volume);
}

/**
 * 计算四面体的有符号体积（原点为第四个点）
 * 使用散度定理计算网格体积的基本单元
 */
function signedTetraVolume(
  v0: number[],
  v1: number[],
  v2: number[],
): number {
  // V = (1/6) * dot(v0, cross(v1, v2))
  const cx = v1[1] * v2[2] - v1[2] * v2[1];
  const cy = v1[2] * v2[0] - v1[0] * v2[2];
  const cz = v1[0] * v2[1] - v1[1] * v2[0];
  return (v0[0] * cx + v0[1] * cy + v0[2] * cz) / 6.0;
}

/**
 * 计算 OBB（有向包围盒）—— MVP 用 AABB 近似
 * 真正的 OBB 需要协方差分析 + PCA，后续优化
 */
export function computeOBB(mesh: THREE.Mesh): {
  center: THREE.Vector3;
  size: THREE.Vector3;
  rotation: THREE.Euler;
} {
  const bbox = new THREE.Box3().setFromObject(mesh);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  bbox.getCenter(center);
  bbox.getSize(size);

  return {
    center,
    size,
    rotation: new THREE.Euler(0, 0, 0), // MVP 用 AABB
  };
}

/**
 * 网格水密性检查（简化版）
 * 检查边的出现次数是否为偶数
 */
export function checkWaterTight(geometry: THREE.BufferGeometry): {
  isWaterTight: boolean;
  boundaryEdges: number;
  totalEdges: number;
} {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const indexAttr = geometry.getIndex();
  if (!indexAttr) {
    return { isWaterTight: false, boundaryEdges: -1, totalEdges: -1 };
  }

  const indices = indexAttr.array as Uint32Array;
  const edgeCounts = new Map<string, number>();

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];

    // 三条边，用排序后的顶点对作为 key
    const edges = [
      [a, b].sort((x, y) => x - y).join(','),
      [b, c].sort((x, y) => x - y).join(','),
      [c, a].sort((x, y) => x - y).join(','),
    ];

    for (const e of edges) {
      edgeCounts.set(e, (edgeCounts.get(e) || 0) + 1);
    }
  }

  let boundaryEdges = 0;
  for (const count of edgeCounts.values()) {
    if (count === 1) boundaryEdges++;
  }

  return {
    isWaterTight: boundaryEdges === 0,
    boundaryEdges,
    totalEdges: edgeCounts.size,
  };
}

// GLTF/GLB 模型加载器
// 基于 Three.js GLTFLoader，支持标准 glTF 2.0 格式
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';

export interface GLTFModelInfo {
  name: string;
  meshCount: number;
  materialCount: number;
  vertexCount: number;
  boundingBox: { min: [number, number, number]; max: [number, number, number] };
  size: [number, number, number];
  center: [number, number, number];
}

const loader = new GLTFLoader();

// 全局模型缓存
let cachedModel: THREE.Group | null = null;
let cachedInfo: GLTFModelInfo | null = null;

/**
 * 从 ArrayBuffer 加载 GLB 模型
 */
export function loadGLBFromBuffer(buffer: ArrayBuffer, name: string = 'gltf-model'): Promise<{ group: THREE.Group; info: GLTFModelInfo }> {
  return new Promise((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (gltf) => {
        const group = gltf.scene;
        group.name = name;

        const { info } = analyzeModel(group);
        resolve({ group, info });
      },
      (err) => reject(err)
    );
  });
}

/**
 * 从文件加载 GLB/GLTF 模型并缓存
 */
export async function loadAndCacheGLB(file: File): Promise<GLTFModelInfo> {
  const buffer = await file.arrayBuffer();
  return cacheGLBFromBuffer(buffer, file.name);
}

/**
 * 从 ArrayBuffer 加载 GLB 模型并缓存（Meshy 生成 / 网络下载结果走此入口）
 */
export async function cacheGLBFromBuffer(buffer: ArrayBuffer, name: string): Promise<GLTFModelInfo> {
  const { group, info } = await loadGLBFromBuffer(buffer, name);

  // 归一化
  normalizeModel(group, 1.2);
  const normalizedInfo = analyzeModel(group);

  cachedModel = group;
  cachedInfo = normalizedInfo.info;

  return cachedInfo;
}

/**
 * 获取缓存的模型
 */
export function getCachedGLTF(): { group: THREE.Group | null; info: GLTFModelInfo | null } {
  return { group: cachedModel, info: cachedInfo };
}

/**
 * 清除缓存
 */
export function clearCachedGLTF() {
  cachedModel = null;
  cachedInfo = null;
}

/**
 * 分析模型统计信息
 */
function analyzeModel(group: THREE.Group): { info: GLTFModelInfo; box: THREE.Box3 } {
  let meshCount = 0;
  let vertexCount = 0;
  const materials = new Set<string>();

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      meshCount++;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (mesh.geometry) {
        const pos = mesh.geometry.getAttribute('position');
        if (pos) vertexCount += pos.count;
      }

      const mat = mesh.material;
      if (Array.isArray(mat)) {
        mat.forEach(m => materials.add(m.name || 'unnamed'));
      } else if (mat) {
        materials.add(mat.name || 'unnamed');
      }
    }
  });

  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const info: GLTFModelInfo = {
    name: group.name,
    meshCount,
    materialCount: materials.size,
    vertexCount,
    boundingBox: {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    },
    size: [size.x, size.y, size.z],
    center: [center.x, center.y, center.z],
  };

  return { info, box };
}

/**
 * 归一化模型：居中、缩放到目标尺寸、放置在地面上
 */
export function normalizeModel(group: THREE.Group, targetSize: number = 1.0) {
  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  box.getSize(size);

  const maxDim = Math.max(size.x, size.y, size.z);
  const scale = targetSize / maxDim;
  group.scale.setScalar(scale);

  const scaledBox = new THREE.Box3().setFromObject(group);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  group.position.x = -scaledCenter.x;
  group.position.z = -scaledCenter.z;
  group.position.y = -scaledBox.min.y;
}

/**
 * 从模型中提取关节（如果有骨骼动画）
 */
export function extractJointsFromGLTF(group: THREE.Group): Array<{ name: string; object: THREE.Object3D }> {
  const joints: Array<{ name: string; object: THREE.Object3D }> = [];

  group.traverse((child) => {
    const name = child.name.toLowerCase();
    if (name.includes('joint') || name.includes('bone') || name.includes('arm')) {
      joints.push({ name: child.name, object: child });
    }
  });

  if (joints.length === 0) {
    group.traverse((child) => {
      if ((child as any).isBone) {
        joints.push({ name: child.name, object: child });
      }
    });
  }

  return joints;
}

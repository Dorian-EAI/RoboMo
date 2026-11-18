// GLTF/GLB 模型加载器
// 基于 Three.js GLTFLoader，支持标准 glTF 2.0 格式
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';
import {
  applyArticulatedJointPose,
  extractArticulatedRig,
  parseArticulatedGLB,
  type ArticulatedRig,
} from './articulated-glb';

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
// 铰接资产（GLB 自带 joint_frame__/joint_motion__）：保留公制尺度，按关节驱动
let cachedArticulated: { rig: ArticulatedRig; root: THREE.Object3D; values: Record<string, number> } | null = null;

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

/** 从 URL 加载 GLB 并缓存（内置示例资产走此入口）。 */
export async function loadAndCacheGLBFromUrl(url: string, name?: string): Promise<GLTFModelInfo> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`模型下载失败：HTTP ${response.status}`);
  const buffer = await response.arrayBuffer();
  const fallbackName = url.split('?')[0].split('/').pop() || 'model.glb';
  return cacheGLBFromBuffer(buffer, name ?? fallbackName);
}

/**
 * 从 ArrayBuffer 加载 GLB 模型并缓存（Meshy 生成 / 网络下载结果走此入口）
 *
 * 若资产带 UR Dream / HERON 约定的铰接结构（`link__` + `joint_frame__` +
 * `joint_motion__` extras），走铰接分支：不做尺寸归一化（关节平移是米制，
 * 缩放会破坏物理语义），根节点绕 X 轴 -90° 转到渲染坐标并落地。
 */
export async function cacheGLBFromBuffer(buffer: ArrayBuffer, name: string): Promise<GLTFModelInfo> {
  const { group, info } = await loadGLBFromBuffer(buffer, name);

  const articulatedRig = tryExtractArticulated(buffer, name);
  if (articulatedRig) {
    const wrapper = new THREE.Group();
    wrapper.name = `${name}:articulated`;
    // 资产节点空间是 Z-up 公制，渲染器是 Y-up：整体刚体旋转，不改关节语义
    wrapper.rotation.x = -Math.PI / 2;
    wrapper.add(group);

    const values: Record<string, number> = {};
    for (const joint of articulatedRig.joints) values[joint.name] = 0;
    applyArticulatedJointPose(wrapper, articulatedRig, values);

    // 落地：把包围盒最低点贴到 y=0（只平移根节点，不动关节）
    const box = new THREE.Box3().setFromObject(wrapper);
    if (Number.isFinite(box.min.y)) wrapper.position.y -= box.min.y;
    wrapper.updateMatrixWorld(true);

    cachedModel = wrapper;
    cachedInfo = { ...analyzeModel(wrapper).info, name };
    cachedArticulated = { rig: articulatedRig, root: wrapper, values };
    return cachedInfo;
  }

  // 归一化
  normalizeModel(group, 1.2);
  const normalizedInfo = analyzeModel(group);

  cachedModel = group;
  cachedInfo = normalizedInfo.info;
  cachedArticulated = null;

  return cachedInfo;
}

/** 尝试按铰接资产解析；不是铰接 GLB 时返回 null，不影响原有 GLB 加载路径。 */
function tryExtractArticulated(buffer: ArrayBuffer, name: string): ArticulatedRig | null {
  try {
    const { gltf } = parseArticulatedGLB(buffer);
    return extractArticulatedRig(gltf, { asset_id: name.replace(/\.(glb|gltf)$/i, ''), source_uri: name });
  } catch {
    return null;
  }
}

/** 当前加载的铰接资产（没有则为 null）。 */
export function getCachedArticulated() {
  return cachedArticulated;
}

/**
 * 设置铰接关节值（revolute 用弧度，prismatic 用米），立即写入节点树。
 * 返回未找到节点的关节名，便于 UI 报警而不是静默失败。
 */
export function setArticulatedJointValues(values: Record<string, number>): string[] {
  if (!cachedArticulated) return [];
  const merged = { ...cachedArticulated.values, ...values };
  const { skipped } = applyArticulatedJointPose(cachedArticulated.root, cachedArticulated.rig, merged);
  cachedArticulated.values = merged;
  return skipped;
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
  cachedArticulated = null;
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

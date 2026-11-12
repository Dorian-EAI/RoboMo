// ===== 场景管理 =====
// 场景物体、光照、环境配置

import * as THREE from 'three';

export type SceneObjectType = 'box' | 'sphere' | 'cylinder' | 'plane' | 'cone' | 'torus';

export interface SceneObject {
  id: string;
  name: string;
  type: SceneObjectType;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  material: {
    color: string;
    roughness: number;
    metalness: number;
    opacity: number;
    transparent: boolean;
  };
  visible: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface LightConfig {
  id: string;
  type: 'ambient' | 'directional' | 'point' | 'spot';
  name: string;
  position: [number, number, number];
  intensity: number;
  color: string;
  castShadow: boolean;
}

export interface EnvironmentPreset {
  id: string;
  name: string;
  icon: string;
  background: string;
  ambientIntensity: number;
  directionalIntensity: number;
  fogEnabled: boolean;
  fogColor: string;
  fogDensity: number;
}

// ===== 环境预设 =====
export const ENVIRONMENT_PRESETS: EnvironmentPreset[] = [
  {
    id: 'studio',
    name: '工作室',
    icon: '🎬',
    background: '#1a1a2e',
    ambientIntensity: 0.4,
    directionalIntensity: 1.2,
    fogEnabled: false,
    fogColor: '#1a1a2e',
    fogDensity: 0.02,
  },
  {
    id: 'bright',
    name: '明亮',
    icon: '☀️',
    background: '#e8eef5',
    ambientIntensity: 0.6,
    directionalIntensity: 1.5,
    fogEnabled: true,
    fogColor: '#e8eef5',
    fogDensity: 0.01,
  },
  {
    id: 'night',
    name: '夜景',
    icon: '🌙',
    background: '#0a0a1a',
    ambientIntensity: 0.2,
    directionalIntensity: 0.8,
    fogEnabled: true,
    fogColor: '#0a0a1a',
    fogDensity: 0.03,
  },
  {
    id: 'sunset',
    name: '日落',
    icon: '🌅',
    background: '#2d1b3d',
    ambientIntensity: 0.35,
    directionalIntensity: 1.0,
    fogEnabled: true,
    fogColor: '#4a2c5a',
    fogDensity: 0.025,
  },
  {
    id: 'cyber',
    name: '赛博',
    icon: '🌆',
    background: '#0d0221',
    ambientIntensity: 0.25,
    directionalIntensity: 0.9,
    fogEnabled: true,
    fogColor: '#1a0a3e',
    fogDensity: 0.04,
  },
];

// ===== 预设物体 =====
export const OBJECT_PRESETS: Array<{ type: SceneObjectType; name: string; icon: string; defaultScale: [number, number, number] }> = [
  { type: 'box', name: '立方体', icon: '📦', defaultScale: [0.5, 0.5, 0.5] },
  { type: 'sphere', name: '球体', icon: '🔮', defaultScale: [0.4, 0.4, 0.4] },
  { type: 'cylinder', name: '圆柱', icon: '🥫', defaultScale: [0.3, 0.8, 0.3] },
  { type: 'plane', name: '平面', icon: '⬛', defaultScale: [2, 0.05, 2] },
  { type: 'cone', name: '圆锥', icon: '🔺', defaultScale: [0.4, 0.8, 0.4] },
  { type: 'torus', name: '圆环', icon: '⭕', defaultScale: [0.5, 0.5, 0.5] },
];

let objectIdCounter = 0;
export function generateObjectId(): string {
  objectIdCounter++;
  return `obj-${Date.now()}-${objectIdCounter}`;
}

export function createSceneObject(
  type: SceneObjectType,
  position?: [number, number, number],
): SceneObject {
  const preset = OBJECT_PRESETS.find(p => p.type === type);
  const scale = preset?.defaultScale ?? [0.5, 0.5, 0.5];

  return {
    id: generateObjectId(),
    name: preset?.name ?? type,
    type,
    position: position ?? [0, 0, 0],
    rotation: [0, 0, 0],
    scale,
    material: {
      color: '#6b7280',
      roughness: 0.5,
      metalness: 0.1,
      opacity: 1,
      transparent: false,
    },
    visible: true,
    castShadow: true,
    receiveShadow: true,
  };
}

export function createThreeMesh(obj: SceneObject): THREE.Mesh {
  let geometry: THREE.BufferGeometry;

  switch (obj.type) {
    case 'box':
      geometry = new THREE.BoxGeometry(1, 1, 1);
      break;
    case 'sphere':
      geometry = new THREE.SphereGeometry(0.5, 32, 32);
      break;
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
      break;
    case 'plane':
      geometry = new THREE.PlaneGeometry(1, 1);
      geometry.rotateX(-Math.PI / 2);
      break;
    case 'cone':
      geometry = new THREE.ConeGeometry(0.5, 1, 32);
      break;
    case 'torus':
      geometry = new THREE.TorusGeometry(0.4, 0.1, 16, 100);
      break;
    default:
      geometry = new THREE.BoxGeometry(1, 1, 1);
  }

  const material = new THREE.MeshStandardMaterial({
    color: obj.material.color,
    roughness: obj.material.roughness,
    metalness: obj.material.metalness,
    transparent: obj.material.transparent,
    opacity: obj.material.opacity,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = obj.id;
  mesh.position.set(...obj.position);
  mesh.rotation.set(...obj.rotation);
  mesh.scale.set(...obj.scale);
  mesh.castShadow = obj.castShadow;
  mesh.receiveShadow = obj.receiveShadow;
  mesh.visible = obj.visible;

  return mesh;
}

export function updateMeshFromObject(mesh: THREE.Mesh, obj: SceneObject): void {
  mesh.position.set(...obj.position);
  mesh.rotation.set(...obj.rotation);
  mesh.scale.set(...obj.scale);
  mesh.visible = obj.visible;
  mesh.castShadow = obj.castShadow;
  mesh.receiveShadow = obj.receiveShadow;

  const mat = mesh.material as THREE.MeshStandardMaterial;
  if (mat.color) mat.color.set(obj.material.color);
  if (typeof mat.roughness === 'number') mat.roughness = obj.material.roughness;
  if (typeof mat.metalness === 'number') mat.metalness = obj.material.metalness;
  mat.opacity = obj.material.opacity;
  mat.transparent = obj.material.transparent;
  mat.needsUpdate = true;
}

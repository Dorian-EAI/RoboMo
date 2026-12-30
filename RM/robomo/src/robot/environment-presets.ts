// 环境与材质预设系统
// 提供多种视觉风格预设：简约白、工作室、科技蓝、工业橙、霓虹紫、日落金
import * as THREE from 'three';

export interface EnvironmentPreset {
  id: string;
  name: string;
  emoji: string;
  description: string;
  background: number;
  ambient: { color: number; intensity: number };
  keyLight: { color: number; intensity: number; position: [number, number, number] };
  fillLight: { color: number; intensity: number; position: [number, number, number] };
  rimLight: { color: number; intensity: number; position: [number, number, number] };
  ground: { color: number; metalness: number; roughness: number };
  robot: { color: number; metalness: number; roughness: number; emissive?: number; emissiveIntensity?: number };
  accent: { color: number };
  fog?: { color: number; near: number; far: number };
}

export const environmentPresets: EnvironmentPreset[] = [
  {
    id: 'minimal-white',
    name: '简约白',
    emoji: '⚪',
    description: '明亮干净，极简产品展示',
    background: 0xf5f8ff,
    ambient: { color: 0xffffff, intensity: 0.75 },
    keyLight: { color: 0xffffff, intensity: 1.1, position: [2, 3, 2] },
    fillLight: { color: 0xc7d2fe, intensity: 0.5, position: [-2, 1.5, 1.5] },
    rimLight: { color: 0xfce7f3, intensity: 0.45, position: [0, 2, -2] },
    ground: { color: 0xeef2ff, metalness: 0.1, roughness: 0.8 },
    robot: { color: 0xffffff, metalness: 0.3, roughness: 0.45 },
    accent: { color: 0x2563eb },
  },
  {
    id: 'studio',
    name: '工作室',
    emoji: '💡',
    description: '经典三点布光，专业产品展示',
    background: 0x1a1a2e,
    ambient: { color: 0xffffff, intensity: 0.3 },
    keyLight: { color: 0xffffff, intensity: 1.2, position: [2, 3, 2] },
    fillLight: { color: 0x88aaff, intensity: 0.4, position: [-2, 1.5, 1] },
    rimLight: { color: 0xffaa66, intensity: 0.6, position: [0, 2, -2] },
    ground: { color: 0x2a2a3e, metalness: 0.3, roughness: 0.7 },
    robot: { color: 0xe8e8e8, metalness: 0.7, roughness: 0.3 },
    accent: { color: 0x4a9eff },
  },
  {
    id: 'tech-blue',
    name: '科技蓝',
    emoji: '🔵',
    description: '冷色调科技感，适合未来主题',
    background: 0x0a1628,
    ambient: { color: 0x4488ff, intensity: 0.25 },
    keyLight: { color: 0x66aaff, intensity: 1.0, position: [2, 3, 2] },
    fillLight: { color: 0x0088ff, intensity: 0.5, position: [-2, 1, 1] },
    rimLight: { color: 0x00ffff, intensity: 0.8, position: [0, 2, -2] },
    ground: { color: 0x0d1f35, metalness: 0.6, roughness: 0.4 },
    robot: { color: 0x88ccff, metalness: 0.8, roughness: 0.2, emissive: 0x2266aa, emissiveIntensity: 0.2 },
    accent: { color: 0x00aaff },
    fog: { color: 0x0a1628, near: 3, far: 8 },
  },
  {
    id: 'industrial',
    name: '工业橙',
    emoji: '🟠',
    description: '暖色调工业风，机械质感强',
    background: 0x1a1208,
    ambient: { color: 0xffaa66, intensity: 0.25 },
    keyLight: { color: 0xffcc88, intensity: 1.1, position: [2, 3, 1.5] },
    fillLight: { color: 0xff8844, intensity: 0.4, position: [-1.5, 1, 2] },
    rimLight: { color: 0xff6600, intensity: 0.7, position: [0, 2, -2] },
    ground: { color: 0x2a1f15, metalness: 0.5, roughness: 0.6 },
    robot: { color: 0xd4a574, metalness: 0.6, roughness: 0.4 },
    accent: { color: 0xff8800 },
  },
  {
    id: 'neon-purple',
    name: '霓虹紫',
    emoji: '💜',
    description: '赛博朋克风格，霓虹灯光效',
    background: 0x0a0015,
    ambient: { color: 0x8844ff, intensity: 0.2 },
    keyLight: { color: 0xff00ff, intensity: 0.9, position: [2, 2.5, 2] },
    fillLight: { color: 0x00ffff, intensity: 0.6, position: [-2, 1.5, 1] },
    rimLight: { color: 0xff0088, intensity: 1.0, position: [0.5, 2, -2] },
    ground: { color: 0x150525, metalness: 0.7, roughness: 0.3 },
    robot: { color: 0xcc88ff, metalness: 0.9, roughness: 0.15, emissive: 0x6600cc, emissiveIntensity: 0.3 },
    accent: { color: 0xaa00ff },
    fog: { color: 0x0a0015, near: 2, far: 7 },
  },
  {
    id: 'sunset',
    name: '日落金',
    emoji: '🌅',
    description: '温暖金色光线，氛围感强',
    background: 0x1a0d05,
    ambient: { color: 0xffaa44, intensity: 0.3 },
    keyLight: { color: 0xffcc66, intensity: 1.3, position: [3, 1.5, 1] },
    fillLight: { color: 0xff6644, intensity: 0.5, position: [-1, 2, 2] },
    rimLight: { color: 0xff4400, intensity: 0.9, position: [-2, 1, -1] },
    ground: { color: 0x2a1508, metalness: 0.4, roughness: 0.7 },
    robot: { color: 0xffddaa, metalness: 0.5, roughness: 0.35, emissive: 0x663300, emissiveIntensity: 0.1 },
    accent: { color: 0xffaa00 },
  },
];

/**
 * 应用环境预设到场景
 */
export function applyEnvironmentPreset(
  scene: THREE.Scene,
  preset: EnvironmentPreset,
  lights: {
    ambient?: THREE.AmbientLight;
    keyLight?: THREE.DirectionalLight;
    fillLight?: THREE.Light;
    rimLight?: THREE.Light;
  }
) {
  // 背景色
  scene.background = new THREE.Color(preset.background);

  // 雾效
  if (preset.fog) {
    scene.fog = new THREE.Fog(preset.fog.color, preset.fog.near, preset.fog.far);
  } else {
    scene.fog = null;
  }

  // 环境光
  if (lights.ambient) {
    lights.ambient.color.setHex(preset.ambient.color);
    lights.ambient.intensity = preset.ambient.intensity;
  }

  // 主光
  if (lights.keyLight) {
    lights.keyLight.color.setHex(preset.keyLight.color);
    lights.keyLight.intensity = preset.keyLight.intensity;
    lights.keyLight.position.set(...preset.keyLight.position);
  }

  // 补光
  if (lights.fillLight) {
    lights.fillLight.color.setHex(preset.fillLight.color);
    lights.fillLight.intensity = preset.fillLight.intensity;
    lights.fillLight.position.set(...preset.fillLight.position);
  }

  // 轮廓光
  if (lights.rimLight) {
    lights.rimLight.color.setHex(preset.rimLight.color);
    lights.rimLight.intensity = preset.rimLight.intensity;
    lights.rimLight.position.set(...preset.rimLight.position);
  }
}

/**
 * 应用材质预设到机器人模型
 */
export function applyRobotMaterialPreset(
  group: THREE.Group,
  preset: EnvironmentPreset
) {
  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat.isMeshStandardMaterial) {
        if (mesh.name.startsWith('joint_')) {
          mat.color.setHex(preset.accent.color);
          mat.emissive.setHex(preset.accent.color);
          mat.emissiveIntensity = 0.4;
        } else {
          mat.color.setHex(preset.robot.color);
          mat.metalness = preset.robot.metalness;
          mat.roughness = preset.robot.roughness;
          mat.emissive.setHex(preset.robot.emissive ?? 0);
          mat.emissiveIntensity = preset.robot.emissiveIntensity ?? 0;
        }
        mat.needsUpdate = true;
      }
    }
  });
}

/**
 * 根据 ID 获取预设
 */
export function getPresetById(id: string): EnvironmentPreset | undefined {
  return environmentPresets.find(p => p.id === id);
}

const limits = {
  background: 0xffffff, ground: 0xffffff, keyColor: 0xffffff,
  ambient: 3, keyLight: 3, fillLight: 3, rimLight: 3, roughness: 1,
};
export type EnvironmentOverrides = Partial<Record<keyof typeof limits, number>>;

export function readEnvironmentOverrides(input: unknown): EnvironmentOverrides {
  const result: EnvironmentOverrides = {};
  if (!input || typeof input !== 'object') return result;
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const value = (input as EnvironmentOverrides)[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= limits[key]
      && (limits[key] !== 0xffffff || Number.isInteger(value))) result[key] = value;
  }
  return result;
}

export function resolveEnvironment(id: string, overrides: EnvironmentOverrides = {}): EnvironmentPreset {
  const base = getPresetById(id) ?? environmentPresets[0];
  const o = readEnvironmentOverrides(overrides);
  const background = o.background ?? base.background;
  return {
    ...base, background,
    fog: base.fog && { ...base.fog, color: o.background ?? base.fog.color },
    ground: { ...base.ground, color: o.ground ?? base.ground.color, roughness: o.roughness ?? base.ground.roughness },
    ambient: { ...base.ambient, intensity: o.ambient ?? base.ambient.intensity },
    keyLight: { ...base.keyLight, color: o.keyColor ?? base.keyLight.color, intensity: o.keyLight ?? base.keyLight.intensity },
    fillLight: { ...base.fillLight, intensity: o.fillLight ?? base.fillLight.intensity },
    rimLight: { ...base.rimLight, intensity: o.rimLight ?? base.rimLight.intensity },
  };
}

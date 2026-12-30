import { readEnvironmentOverrides, type EnvironmentOverrides } from './environment-presets';
// ===== SceneSpec JSON 导出 =====
// RoboMo 核心中间表示：SceneSpec v1.0
// 包含 AssetIR / RigIR / MotionIR / ShotIR / TimelineIR

import type { RobotConfig } from '../store';
import type { RobotTimeline } from './robot-timeline';
import type { CameraState } from './robot-timeline';
import type { SceneObject } from '../scene/scene-manager';
import type { TemplateEffect } from './promo-templates';

export interface SceneSpecV1 {
  schema: 'robomo-scenespec';
  version: '1.0';
  meta: {
    name: string;
    createdAt: string;
    updatedAt: string;
    generator: string;
    generatorVersion: string;
  };

  // 资产表示
  assetIR: {
    robot: {
      id: string;
      name: string;
      type: string;
      source: 'procedural' | 'urdf' | 'gltf';
      urdfUrl?: string;
      gltfUrl?: string;
    };
    environment: {
      preset: string;
      overrides?: EnvironmentOverrides;
      lighting: string;
    };
    objects: SceneSpecObject[];
  };

  // 骨骼/关节表示
  rigIR: {
    joints: Array<{
      id: string;
      name: string;
      type: 'revolute' | 'prismatic' | 'fixed';
      axis: [number, number, number];
      lower: number; // 弧度
      upper: number; // 弧度
      parent?: string;
    }>;
    links: Array<{
      id: string;
      name: string;
      parentJoint?: string;
      visual?: {
        type: 'mesh' | 'primitive';
        geometry?: string;
        material?: {
          color: string;
          metalness: number;
          roughness: number;
        };
      };
    }>;
  };

  // 运动表示
  motionIR: {
    duration: number;
    fps: number;
    joints: Record<string, Array<{
      time: number;
      value: number; // 弧度
      easing: string;
    }>>;
  };

  // 镜头表示
  shotIR: {
    type: string;
    duration: number;
    keyframes: Array<{
      time: number;
      position: [number, number, number];
      target: [number, number, number];
      fov?: number;
    }>;
  };

  // 时间线表示
  timelineIR: {
    duration: number;
    fps: number;
    tracks: Array<{
      id: string;
      type: 'joint' | 'camera' | 'effect';
      name: string;
      targetJoint?: string;
      keyframes: any[];
      enabled: boolean;
      locked: boolean;
    }>;
  };

  // 约束
  constraintIR: {
    jointLimits: Record<string, { lower: number; upper: number }>;
    maxJointSpeed?: Record<string, number>;
  };

  // 验证
  validationIR?: {
    qcPassed: boolean;
    issues: number;
    lastChecked?: string;
  };

  // 来源追踪
  sourceMeta?: {
    sourceLevel: 'procedural' | 'urdf' | 'photogrammetry' | 'neural';
    confidence?: number;
  };
}

interface SceneSpecObject {
  id: string;
  name: string;
  type: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  material?: {
    color: string;
    metalness: number;
    roughness: number;
  };
}

/**
 * 导出 SceneSpec v1.0 JSON
 */
export function exportSceneSpec(
  name: string,
  robot: RobotConfig,
  timeline: RobotTimeline,
  sceneObjects: SceneObject[],
  environmentPreset: string,
  effects: TemplateEffect[],
  overrides?: EnvironmentOverrides,
  options?: {
    sourceLevel?: 'procedural' | 'urdf' | 'photogrammetry' | 'neural';
    confidence?: number;
  },
): SceneSpecV1 {
  const sampleFps = timeline.fps;
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;

  // 构建 motionIR
  const jointsMotion: Record<string, Array<{ time: number; value: number; easing: string }>> = {};
  const jointTracks = timeline.getTracksByType('joint');

    for (const track of jointTracks) {
      const jointName = (track as any).targetJoint || track.name;
    jointsMotion[jointName] = track.keyframes.map(kf => ({
      time: kf.time,
      value: (kf.value * Math.PI) / 180, // 转弧度
      easing: kf.easing || 'easeInOut',
    }));
  }

  // 构建 shotIR
  const camTracks = timeline.getTracksByType('camera');
  const shotKeyframes: Array<{
    time: number;
    position: [number, number, number];
    target: [number, number, number];
    fov?: number;
  }> = [];

  if (camTracks.length > 0) {
    for (const kf of camTracks[0].keyframes) {
      const val = kf.value as CameraState;
      shotKeyframes.push({
        time: kf.time,
        position: val.position,
        target: val.target,
        fov: val.fov,
      });
    }
  }

  // 构建 rigIR
  const rigJoints = robot.joints.map(j => ({
    id: j.key,
    name: j.name || j.key,
    type: j.type as 'revolute' | 'prismatic' | 'fixed',
    axis: [0, 1, 0] as [number, number, number], // 默认 Y 轴
    lower: (j.lower * Math.PI) / 180,
    upper: (j.upper * Math.PI) / 180,
  }));

  // 构建 constraintIR
  const jointLimits: Record<string, { lower: number; upper: number }> = {};
  for (const j of robot.joints) {
    jointLimits[j.key] = {
      lower: (j.lower * Math.PI) / 180,
      upper: (j.upper * Math.PI) / 180,
    };
  }

  // 构建 assetIR objects
  const specObjects: SceneSpecObject[] = sceneObjects.map(obj => ({
    id: obj.id,
    name: obj.name,
    type: obj.type,
    position: obj.position as [number, number, number],
    rotation: [obj.rotation[0] * (Math.PI / 180), obj.rotation[1] * (Math.PI / 180), obj.rotation[2] * (Math.PI / 180)],
    scale: obj.scale as [number, number, number],
    material: obj.material ? {
      color: obj.material.color,
      metalness: obj.material.metalness,
      roughness: obj.material.roughness,
    } : undefined,
  }));

  return {
    schema: 'robomo-scenespec',
    version: '1.0',
    meta: {
      name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      generator: 'RoboMo Web',
      generatorVersion: '1.0.0-beta',
    },

    assetIR: {
      robot: {
        id: robot.id,
        name: robot.name,
        type: robot.type,
        source: robot.type === 'procedural' ? 'procedural' : 'urdf',
      },
      environment: {
        preset: environmentPreset,
        lighting: environmentPreset,
        overrides,
      },
      objects: specObjects,
    },

    rigIR: {
      joints: rigJoints,
      links: [],
    },

    motionIR: {
      duration: timeline.duration,
      fps: timeline.fps,
      joints: jointsMotion,
    },

    shotIR: {
      type: camTracks.length > 0 ? 'keyframes' : 'fixed',
      duration: timeline.duration,
      keyframes: shotKeyframes,
    },

    timelineIR: {
      duration: timeline.duration,
      fps: timeline.fps,
      tracks: timeline.tracks.map(t => ({
        id: t.id,
        type: t.type as 'joint' | 'camera' | 'effect',
        name: t.name,
        targetJoint: (t as any).targetJoint,
        keyframes: t.keyframes,
        enabled: t.enabled,
        locked: t.locked,
      })),
    },

    constraintIR: {
      jointLimits,
    },

    sourceMeta: options?.sourceLevel ? {
      sourceLevel: options.sourceLevel,
      confidence: options.confidence,
    } : undefined,
  };
}

/**
 * 下载 SceneSpec JSON 文件
 */
export function downloadSceneSpec(
  name: string,
  robot: RobotConfig,
  timeline: RobotTimeline,
  sceneObjects: SceneObject[],
  environmentPreset: string,
  effects: TemplateEffect[],
  overrides?: EnvironmentOverrides,
) {
  const spec = exportSceneSpec(name, robot, timeline, sceneObjects, environmentPreset, effects, overrides);
  const json = JSON.stringify(spec, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name || 'robomo-scene'}.scenespec.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * SceneSpec → 内部状态
 */
export function importSceneSpec(data: SceneSpecV1): {
  robot: Partial<RobotConfig>;
  timeline: any;
  sceneObjects: SceneObject[];
  environmentPreset: string;
  environmentOverrides: EnvironmentOverrides;
} {
  // 转换关节角度从弧度到角度
  const jointState: Record<string, number> = {};
  for (const joint of data.rigIR.joints) {
    jointState[joint.id] = 0; // 初始为 0
  }

  return {
    robot: {
      id: data.assetIR.robot.id,
      name: data.assetIR.robot.name,
      type: data.assetIR.robot.type as any,
      joints: data.rigIR.joints
        .filter(j => j.type !== 'fixed')
        .map(j => ({
        key: j.id,
        name: j.name,
        type: j.type as 'revolute' | 'prismatic',
        lower: (j.lower * 180) / Math.PI,
        upper: (j.upper * 180) / Math.PI,
      })),
    },
    timeline: {
      id: 'imported',
      duration: data.timelineIR.duration,
      fps: data.timelineIR.fps,
      tracks: data.timelineIR.tracks,
    },
    sceneObjects: data.assetIR.objects.map(obj => ({
      id: obj.id,
      name: obj.name,
      type: obj.type,
      position: obj.position,
      rotation: [
        (obj.rotation[0] * 180) / Math.PI,
        (obj.rotation[1] * 180) / Math.PI,
        (obj.rotation[2] * 180) / Math.PI,
      ],
      scale: obj.scale,
      material: obj.material,
      selected: false,
      visible: true,
      castShadow: true,
      receiveShadow: true,
    } as unknown)) as unknown as SceneObject[],
    environmentPreset: data.assetIR.environment.preset,
    environmentOverrides: readEnvironmentOverrides(data.assetIR.environment.overrides),
  };
}

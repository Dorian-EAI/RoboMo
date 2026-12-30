// ===== 项目文件管理 =====
// .robomo.json 格式的保存/加载/导入/导出

import type { RobotConfig, ExportOrientation } from '../store';
import type { SceneObject } from '../scene/scene-manager';
import type { TemplateEffect } from './promo-templates';
import { RobotTimeline, type CameraState, type Track } from './robot-timeline';
import type { AgentSceneSpec } from './agent-scenespec';
import type { PhysicsIR } from './physics-ir';
import type { URDFJoint, URDFLink, URDFMaterial, URDFRobot } from './urdf-loader';
import { validateURDFMimics } from './urdf-loader';

type SerializedURDF = Pick<URDFRobot, 'name' | 'rootLink'> & {
  links: Array<[string, URDFLink]>;
  joints: Array<[string, URDFJoint]>;
  materials: Array<[string, URDFMaterial]>;
};

export interface RobomoProject {
  version: string;
  projectId?: string;
  projectRevision?: number;
  gltfAsset?: Omit<import('../store').ProjectModelAsset, 'bytes'> | null;
  urdf?: SerializedURDF;
  agentSceneSpec?: AgentSceneSpec;
  physicsIR?: PhysicsIR;
  cameraState?: CameraState;
  meta: {
    name: string;
    createdAt: string;
    updatedAt: string;
    robomoVersion: string;
  };
  robot: {
    config: RobotConfig;
    jointState: Record<string, number>;
  };
  scene: {
    objects: SceneObject[];
    environmentPreset: string;
    environmentOverrides?: import('./environment-presets').EnvironmentOverrides;
  };
  timeline: {
    duration: number;
    fps: number;
    tracks: Array<Omit<Track, 'targetId'> & { targetId?: string; targetJoint?: string }>;
  };
  effects: TemplateEffect[];
  exportSettings: {
    format: string;
    quality: string;
    fps: number;
    orientation: ExportOrientation;
    watermark: {
      enabled: boolean;
      text: string;
      position: string;
    };
    aiEnhance: boolean;
    aiEnhanceQuality: string;
    aiStyle: string;
    aiInterpolate: boolean;
    aiInterpolateModel: string;
    keyframeFps: number;
  };
  ui: {
    uiMode: 'simple' | 'pro';
    currentTime: number;
  };
}

export function serializeProject(
  name: string,
  robot: RobotConfig,
  jointState: Record<string, number>,
  timeline: RobotTimeline,
  sceneObjects: SceneObject[],
  environmentPreset: string,
  effects: TemplateEffect[],
  exportSettings: any,
  uiMode: 'simple' | 'pro',
  currentTime: number,
  extras?: { environmentOverrides?: import('./environment-presets').EnvironmentOverrides; urdf: URDFRobot | null; agentSceneSpec: AgentSceneSpec | null; physicsIR: PhysicsIR; cameraState: CameraState; projectId?: string; projectRevision?: number; gltfAsset?: Omit<import('../store').ProjectModelAsset, 'bytes'> | null },
): RobomoProject {
  const urdf = extras?.urdf;
  return {
    projectId: extras?.projectId,
    projectRevision: extras?.projectRevision,
    gltfAsset: extras?.gltfAsset,
    urdf: urdf ? {
      name: urdf.name,
      rootLink: urdf.rootLink,
      links: [...urdf.links],
      joints: [...urdf.joints],
      materials: [...urdf.materials],
    } : undefined,
    agentSceneSpec: extras?.agentSceneSpec ?? undefined,
    physicsIR: extras?.physicsIR,
    cameraState: extras?.cameraState,
    version: '1.0',
    meta: {
      name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      robomoVersion: '1.0.0-beta',
    },
    robot: {
      config: robot,
      jointState,
    },
    scene: {
      objects: sceneObjects,
      environmentPreset,
      environmentOverrides: extras?.environmentOverrides,
    },
    timeline: {
      duration: timeline.duration,
      fps: timeline.fps,
      tracks: timeline.tracks,
    },
    effects,
    exportSettings,
    ui: {
      uiMode,
      currentTime,
    },
  };
}

export function deserializeProject(data: RobomoProject): {
  robot: RobotConfig;
  jointState: Record<string, number>;
  timeline: RobotTimeline;
  sceneObjects: SceneObject[];
  environmentPreset: string;
  environmentOverrides?: import('./environment-presets').EnvironmentOverrides;
  effects: TemplateEffect[];
  exportSettings: any;
  uiMode: 'simple' | 'pro';
  currentTime: number;
  meta: RobomoProject['meta'];
  urdf: URDFRobot | null;
  agentSceneSpec: AgentSceneSpec | null;
  physicsIR?: PhysicsIR;
  cameraState?: CameraState;
} {
  const timeline = new RobotTimeline('loaded-timeline');
  timeline.duration = data.timeline.duration;
  timeline.fps = data.timeline.fps;
  timeline.tracks = data.timeline.tracks.map(track => ({
    ...track, targetId: track.targetId ?? track.targetJoint ?? track.name,
  }));

  const urdf = data.urdf ? {
    ...data.urdf,
    links: new Map(data.urdf.links),
    joints: new Map(data.urdf.joints),
    materials: new Map(data.urdf.materials),
  } : null;
  let robot = data.robot.config;
  let jointState = data.robot.jointState;
  if (urdf) {
    validateURDFMimics(urdf);
    robot = {
      ...robot,
      joints: robot.joints.filter(joint => !urdf.joints.get(joint.key)?.mimic),
    };
    jointState = Object.fromEntries(Object.entries(jointState)
      .filter(([name]) => !urdf.joints.get(name)?.mimic));
    timeline.tracks = timeline.tracks.filter(track =>
      track.type !== 'joint' || !urdf.joints.get(track.targetId)?.mimic);
  }

  return {
    robot,
    agentSceneSpec: data.agentSceneSpec ?? null,
    physicsIR: data.physicsIR,
    cameraState: data.cameraState,
    urdf,
    jointState,
    timeline,
    sceneObjects: data.scene.objects,
    environmentPreset: data.scene.environmentPreset,
    environmentOverrides: data.scene.environmentOverrides,
    effects: data.effects,
    exportSettings: data.exportSettings,
    uiMode: data.ui?.uiMode || 'pro',
    currentTime: data.ui?.currentTime || 0,
    meta: data.meta,
  };
}

export function exportProjectFile(project: RobomoProject): Blob {
  const json = JSON.stringify(project, null, 2);
  return new Blob([json], { type: 'application/json' });
}

export function downloadProject(project: RobomoProject, filename?: string) {
  const blob = exportProjectFile(project);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || `${project.meta.name || 'project'}.robomo.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateProjectFile(value: unknown): RobomoProject {
  const data = value as RobomoProject;
  if (!data?.version || !data.robot?.config || !Array.isArray(data.timeline?.tracks) || !data.scene) {
    throw new Error('无效的 RoboMo 项目文件');
  }
  return data;
}

export async function loadProjectFile(file: File): Promise<RobomoProject> {
  return validateProjectFile(JSON.parse(await file.text()));
}

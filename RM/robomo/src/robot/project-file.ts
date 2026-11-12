// ===== 项目文件管理 =====
// .robomo.json 格式的保存/加载/导入/导出

import type { RobotConfig, ExportOrientation } from '../store';
import type { SceneObject } from '../scene/scene-manager';
import type { TemplateEffect } from './promo-templates';
import { RobotTimeline } from './robot-timeline';

export interface RobomoProject {
  version: string;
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
  };
  timeline: {
    duration: number;
    fps: number;
    tracks: Array<{
      id: string;
      type: string;
      name: string;
      targetJoint?: string;
      color: string;
      keyframes: Array<{
        id: string;
        time: number;
        value: any;
        easing: string;
      }>;
      enabled: boolean;
      locked: boolean;
    }>;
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
): RobomoProject {
  return {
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
    },
    timeline: {
      duration: timeline.duration,
      fps: timeline.fps,
      tracks: timeline.tracks.map(t => ({
        id: t.id,
        type: t.type,
        name: t.name,
        targetJoint: (t as any).targetJoint,
        color: t.color || '#4f8cff',
        keyframes: t.keyframes.map(kf => ({
          id: kf.id,
          time: kf.time,
          value: kf.value,
          easing: kf.easing,
        })),
        enabled: t.enabled,
        locked: t.locked,
      })),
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
  effects: TemplateEffect[];
  exportSettings: any;
  uiMode: 'simple' | 'pro';
  currentTime: number;
  meta: RobomoProject['meta'];
} {
  const timeline = new RobotTimeline('loaded-timeline');
  timeline.duration = data.timeline.duration;
  timeline.fps = data.timeline.fps;
  timeline.tracks = data.timeline.tracks as any;

  return {
    robot: data.robot.config,
    jointState: data.robot.jointState,
    timeline,
    sceneObjects: data.scene.objects,
    environmentPreset: data.scene.environmentPreset,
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

export async function loadProjectFile(file: File): Promise<RobomoProject> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target?.result as string);
        if (!data.version || !data.robot || !data.timeline) {
          reject(new Error('无效的 RoboMo 项目文件'));
          return;
        }
        resolve(data as RobomoProject);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsText(file);
  });
}

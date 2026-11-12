// ===== 工程数据导出 =====
// 导出 URDF 轨迹、关节角度序列、相机路径等工程格式

import type { RobotConfig } from '../store';
import type { RobotTimeline } from './robot-timeline';
import type { CameraState } from './robot-timeline';
import type { SceneObject } from '../scene/scene-manager';

export interface JointTrajectoryPoint {
  time: number;
  positions: Record<string, number>; // 关节名 -> 角度（弧度）
  velocities?: Record<string, number>;
}

export interface JointTrajectory {
  jointNames: string[];
  points: JointTrajectoryPoint[];
  source: 'robomo-timeline';
  version: string;
}

export interface CameraTrajectoryPoint {
  time: number;
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export interface CameraTrajectory {
  points: CameraTrajectoryPoint[];
  source: 'robomo-camera';
  version: string;
}

export interface EngineeringExport {
  meta: {
    exportedAt: string;
    robomoVersion: string;
    source: 'robomo-beta';
  };
  robot: {
    name: string;
    type: string;
    jointNames: string[];
    jointLimits: Array<{
      name: string;
      lower: number;
      upper: number;
      type: string;
    }>;
  };
  timeline: {
    duration: number;
    fps: number;
    jointTrajectory: JointTrajectory;
    cameraTrajectory: CameraTrajectory;
  };
  scene: {
    objects: SceneObject[];
    environmentPreset: string;
  };
}

/**
 * 导出关节角度序列（弧度）
 */
export function exportJointTrajectory(
  timeline: RobotTimeline,
  robot: RobotConfig,
  fps?: number,
): JointTrajectory {
  const sampleFps = fps || timeline.fps;
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
  const jointNames = robot.joints.map(j => j.name || j.key);

  const points: JointTrajectoryPoint[] = [];

  for (let i = 0; i < totalFrames; i++) {
    const time = i / sampleFps;
    const jointState = timeline.getJointStateAtTime(time);
    const positions: Record<string, number> = {};

    for (const joint of robot.joints) {
      const name = joint.name || joint.key;
      const val = (jointState as any)[name] ?? 0;
      // 转换为弧度（UI 中用的是角度）
      positions[name] = (val * Math.PI) / 180;
    }

    points.push({ time, positions });
  }

  return {
    jointNames,
    points,
    source: 'robomo-timeline',
    version: '1.0',
  };
}

/**
 * 导出相机轨迹
 */
export function exportCameraTrajectory(
  timeline: RobotTimeline,
  fps?: number,
): CameraTrajectory {
  const sampleFps = fps || timeline.fps;
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;

  const points: CameraTrajectoryPoint[] = [];

  for (let i = 0; i < totalFrames; i++) {
    const time = i / sampleFps;
    const camState = timeline.getCameraStateAtTime(time);

    if (camState) {
      points.push({
        time,
        position: camState.position,
        target: camState.target,
        fov: camState.fov,
      });
    }
  }

  return {
    points,
    source: 'robomo-camera',
    version: '1.0',
  };
}

/**
 * 导出完整工程数据（JSON）
 */
export function exportEngineeringData(
  timeline: RobotTimeline,
  robot: RobotConfig,
  sceneObjects: SceneObject[],
  environmentPreset: string,
): EngineeringExport {
  const jointTrajectory = exportJointTrajectory(timeline, robot);
  const cameraTrajectory = exportCameraTrajectory(timeline);

  return {
    meta: {
      exportedAt: new Date().toISOString(),
      robomoVersion: '1.0.0-beta',
      source: 'robomo-beta',
    },
    robot: {
      name: robot.name,
      type: robot.type,
      jointNames: robot.joints.map(j => j.name || j.key),
      jointLimits: robot.joints.map(j => ({
        name: j.name || j.key,
        lower: (j.lower * Math.PI) / 180,
        upper: (j.upper * Math.PI) / 180,
        type: j.type,
      })),
    },
    timeline: {
      duration: timeline.duration,
      fps: timeline.fps,
      jointTrajectory,
      cameraTrajectory,
    },
    scene: {
      objects: sceneObjects,
      environmentPreset,
    },
  };
}

/**
 * 导出 ROS bag 风格的关节轨迹 CSV
 */
export function exportTrajectoryCSV(
  timeline: RobotTimeline,
  robot: RobotConfig,
  fps?: number,
): string {
  const sampleFps = fps || timeline.fps;
  const totalFrames = Math.ceil(timeline.duration * sampleFps) + 1;
  const jointNames = robot.joints.map(j => j.name || j.key);

  const header = ['time', ...jointNames].join(',');
  const rows: string[] = [header];

  for (let i = 0; i < totalFrames; i++) {
    const time = i / sampleFps;
    const jointState = timeline.getJointStateAtTime(time);
    const values = jointNames.map(name => {
      const deg = (jointState as any)[name] ?? 0;
      const rad = (deg * Math.PI) / 180;
      return rad.toFixed(6);
    });
    rows.push([time.toFixed(3), ...values].join(','));
  }

  return rows.join('\n');
}

/**
 * 下载工程数据文件
 */
export function downloadEngineeringData(
  timeline: RobotTimeline,
  robot: RobotConfig,
  sceneObjects: SceneObject[],
  environmentPreset: string,
  format: 'json' | 'csv' = 'json',
) {
  if (format === 'csv') {
    const csv = exportTrajectoryCSV(timeline, robot);
    const blob = new Blob([csv], { type: 'text/csv' });
    downloadBlob(blob, `robomo-trajectory-${Date.now()}.csv`);
  } else {
    const data = exportEngineeringData(timeline, robot, sceneObjects, environmentPreset);
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    downloadBlob(blob, `robomo-engineering-${Date.now()}.json`);
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

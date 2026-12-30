import { readEnvironmentOverrides, resolveEnvironment, type EnvironmentOverrides } from './robot/environment-presets';
import { create } from 'zustand';
import { RobotTimeline, createDefaultTimeline, generateCameraShot } from './robot/robot-timeline';
import type { CameraState, ShotTemplate, Keyframe, EasingType } from './robot/robot-timeline';
import { parseURDF, resolveURDFMeshUrl, validateURDFMimics, type URDFRobot } from './robot/urdf-loader';
import type { AgentSceneSpec } from './robot/agent-scenespec';
import { solveIK } from './robot/ik-solver-dls';
import { solveIKAnalytic } from './robot/ik-solver-analytic';
import { displayToNativeJointValue, nativeToDisplayJointValue, solveURDFIK } from './robot/urdf-ik';
import { applyRemoteCommand as execRemoteCommand } from './robot/remote-ops';
import type { RemoteCommand as RemoteCommandType, RemoteResult } from './robot/remote-ops';
import { HistoryManager } from './store/history';
import { createSceneObject, ENVIRONMENT_PRESETS } from './scene/scene-manager';
import type { SceneObject, EnvironmentPreset } from './scene/scene-manager';
import type { TemplateEffect } from './robot/promo-templates';
import { PROMOTIONAL_TEMPLATES, applyPromotionalTemplate } from './robot/promo-templates';
import { serializeProject, downloadProject, validateProjectFile, deserializeProject } from './robot/project-file';
import * as THREE from 'three';
import {
  PhysicsIR,
  createDefaultPhysicsIR,
  createKinematicPhysicsIR,
  evaluatePhysicsLevel,
  PHYSICS_LEVELS,
  getNextLevelInfo,
  type PhysicsLevel,
} from './robot/physics-ir';
import { runPhysicsCompletion } from './robot/physics-completion';
import { applyKnowledgeBase } from './robot/robot-knowledge-base';
import {
  calibrateFromURDF,
  calibrateFromMeasured,
  calibrateFromKnowledgeBase,
  type CalibrationReport,
  type MeasuredCalibrationData,
} from './robot/physics-calibration';
import {
  inferSceneSemantics,
  setManualRole,
  getObjectRole as lookupObjectRole,
  estimateObjectMass as estimateObjMass,
  type SemanticInferenceResult,
} from './robot/semantic-inference';
import type { FunctionalRole } from './robot/physics-ir';
import { runQualityControl, type QCReport } from './robot/quality-control';
import { simulatorManager } from './simulator/simulator-manager';
import type { SimulatorType } from './simulator/simulator-adapter';
import { sha256Bytes, sha256Hex } from './robot/sha256';
import type { TaskSceneVersion } from './ai/core/task-ledger';

// ===== Types =====

export interface RobotJointDef {
  key: string;
  name: string;
  type: 'revolute' | 'continuous' | 'prismatic';
  lower: number;
  upper: number;
}

export interface RobotConfig {
  id: string;
  name: string;
  type: string;
  joints: RobotJointDef[];
  baseHeight: number;
  linkLengths: Record<string, number>;
}

export type ExportFormat = 'mp4' | 'gif' | 'webm';
export type ExportQuality = '720p' | '1080p' | '4k';
export type ExportOrientation = 'landscape' | 'portrait' | 'square';

export interface ProjectModelAsset {
  id: string;
  name: string;
  sha256: string;
  bytes: ArrayBuffer;
  artifactId?: string;
  taskId?: string;
}

export interface ProjectTaskContext extends TaskSceneVersion {
  projectName: string;
}

interface ExportState {
  isExporting: boolean;
  progress: number;
  stage: string;
  format: ExportFormat;
  quality: ExportQuality;
  fps: number;
  orientation: ExportOrientation;
  watermark: {
    enabled: boolean;
    text: string;
    position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
  };
  aiEnhance: boolean;
  aiEnhanceQuality: 'low' | 'medium' | 'high' | 'ultra';
  aiStyle: 'realistic' | 'cinematic' | 'anime' | 'cyberpunk';
  aiInterpolate: boolean;
  aiInterpolateModel: 'veo' | 'kling' | 'rife';
  keyframeFps: number;
  previewRange: { start: number; end: number } | null;
  exportRange: { start: number; end: number } | null;
}

interface SettingsState {
  // 显示
  showGrid: boolean;
  showFloor: boolean;
  showAxis: boolean;
  showWorkspace: boolean;
  showJointLabels: boolean;
  showEndEffectorTrail: boolean;
  showCameraPath: boolean;
  collisionWarning: boolean;
  // 控制
  orbitSensitivity: number;
  invertZoom: boolean;
  autoRotate: boolean;
  autoRotateSpeed: number;
  loopPlay: boolean;
  defaultPlaySpeed: number;
  // 渲染
  antialias: boolean;
  shadows: boolean;
  shadowQuality: 'low' | 'medium' | 'high';
  exposure: number;
  bloom: boolean;
  bloomIntensity: number;
}

interface SelectedKeyframe {
  trackId: string;
  keyframeId: string;
}

interface AppState {
  robot: RobotConfig;
  jointState: Record<string, number>;
  cameraState: CameraState;
  timeline: RobotTimeline;
  currentTime: number;
  isPlaying: boolean;
  selectedKeyframe: SelectedKeyframe | null;
  selectedKeyframes: SelectedKeyframe[];
  playSpeed: number;
  loopPlay: boolean;
  urdfRobot: URDFRobot | null;
  urdfPlacementOffset: [number, number, number] | null;
  agentSceneSpec: AgentSceneSpec | null;
  robotMode: 'procedural' | 'urdf';
  exportState: ExportState;
  settings: SettingsState;
  isSettingsOpen: boolean;
  ikMode: boolean;
  ikTarget: [number, number, number] | null;
  ikSingularityScore: number;
  ikError: string | null;
  collisionState: { hasCollision: boolean; pairs: Array<{ objectA: string; objectB: string; severity: string }>; minDistance: number };
  poseCaptureActive: boolean;
  physicsEnabled: boolean;
  physicsIR: PhysicsIR;
  physicsCompletionRunning: boolean;
  physicsCompletionProgress: number;
  physicsCompletionSteps: Array<{ name: string; status: 'done' | 'error' | 'skipped' | 'running'; detail?: string }>;
  semanticInference: SemanticInferenceResult | null;
  calibrationReport: CalibrationReport | null;
  gltfModel: string | null;
  gltfAsset: ProjectModelAsset | null;
  environmentPreset: string;
  environmentOverrides: EnvironmentOverrides;
  setEnvironmentOverrides: (values: EnvironmentOverrides) => void;
  sceneObjects: SceneObject[];
  selectedSceneObjectId: string | null;
  effects: TemplateEffect[];
  // QC
  qcReport: QCReport | null;
  qcRunning: boolean;
  // UI Mode
  uiMode: 'simple' | 'pro';
  currentProjectId: string | null;
  projectRevision: number;
  projectName: string;
  // History
  canUndo: boolean;
  canRedo: boolean;
  lastUndoLabel: string | null;
  lastRedoLabel: string | null;

  // ===== Actions =====
  setJointValue: (key: string, value: number) => void;
  resetJoints: () => void;
  setCameraState: (state: CameraState) => void;
  setCurrentTime: (time: number) => void;
  togglePlay: () => void;
  toggleLoop: () => void;

  // Keyframe operations
  addKeyframeAtCurrent: () => void;
  /** 远程命令（rosbridge/MCP）→ store 实时生效（演进方向第 5 条） */
  applyRemoteCommand: (cmd: RemoteCommandType) => RemoteResult;
  addCameraKeyframeAtCurrent: () => void;
  deleteSelectedKeyframe: () => void;
  selectKeyframe: (trackId: string | null, keyframeId: string | null, additive?: boolean) => void;
  updateSelectedKeyframeValue: (value: number) => boolean;
  setSelectedKeyframeEasing: (easing: EasingType, defaultBezierHandle?: [number, number, number, number]) => boolean;
  setSelectedKeyframeBezierHandle: (handle?: [number, number, number, number]) => boolean;
  moveKeyframe: (trackId: string, keyframeId: string, newTime: number) => void;
  moveSelectedKeyframes: (deltaTime: number) => void;
  deleteSelectedKeyframes: () => void;
  copySelectedKeyframes: () => void;
  pasteKeyframes: (targetTime?: number) => void;
  clipboardKeyframes: Array<{ trackId: string; time: number; value: any; easing: string }> | null;
  goToPrevKeyframe: () => void;
  goToNextKeyframe: () => void;

  // Timeline operations
  applyMotionTemplate: (keyframes: Array<{ time: number; jointState: Record<string, number> }>) => void;
  applyCameraShot: (template: ShotTemplate, duration?: number, center?: [number, number, number], dist?: number, height?: number) => void;
  applyPromoTemplate: (templateId: string) => void;
  setTimeline: (timeline: RobotTimeline) => void;
  setTimelineDuration: (duration: number) => void;

  // Robot / URDF
  loadURDF: (urdf: URDFRobot) => void;
  setRobotMode: (mode: 'procedural' | 'urdf') => void;

  // Export
  setExportFormat: (f: ExportFormat) => void;
  setExportQuality: (q: ExportQuality) => void;
  setExportFps: (fps: number) => void;
  setExportOrientation: (o: ExportOrientation) => void;
  setWatermarkEnabled: (enabled: boolean) => void;
  setWatermarkText: (text: string) => void;
  setWatermarkPosition: (pos: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center') => void;
  setAIEnhance: (enabled: boolean) => void;
  setAIEnhanceQuality: (q: 'low' | 'medium' | 'high' | 'ultra') => void;
  setAIStyle: (style: 'realistic' | 'cinematic' | 'anime' | 'cyberpunk') => void;
  setAIInterpolate: (enabled: boolean) => void;
  setAIInterpolateModel: (model: 'veo' | 'kling' | 'rife') => void;
  setKeyframeFps: (fps: number) => void;
  setPreviewRange: (range: { start: number; end: number } | null) => void;
  setExportRange: (range: { start: number; end: number } | null) => void;
  startExport: () => void;
  updateExportProgress: (progress: number, stage: string) => void;
  finishExport: (stage?: string) => void;

  // IK
  setIKMode: (enabled: boolean) => void;
  setIKTarget: (pos: [number, number, number] | null) => void;
  solveIKToTarget: (target: [number, number, number], options?: { endLink?: string; tcp?: [number, number, number] }) => boolean;

  // Misc
  setPoseCaptureActive: (active: boolean) => void;
  setPhysicsEnabled: (enabled: boolean) => void;
  setPhysicsIR: (physics: PhysicsIR) => void;
  setPhysicsSimulator: (engine: PhysicsIR['simulator']['engine']) => void;
  switchSimulator: (type: SimulatorType) => Promise<void>;
  simulatorSwitching: boolean;
  runPhysicsCompletion: () => Promise<void>;
  inferSemanticRoles: () => SemanticInferenceResult;
  setObjectRole: (objectId: string, role: FunctionalRole) => void;
  getObjectRole: (objectId: string) => FunctionalRole;
  calibratePhysicsFromURDF: () => CalibrationReport | null;
  calibratePhysicsFromMeasured: (data: MeasuredCalibrationData) => CalibrationReport;
  calibratePhysicsFromKnowledgeBase: () => CalibrationReport | null;
  clearCalibrationReport: () => void;
  runQualityControl: () => void;
  setGLTFModel: (name: string | null, asset?: ProjectModelAsset | null) => void;
  ensureProjectIdentity: () => string;
  getTaskSceneContext: () => ProjectTaskContext;
  applyProjectModelAsset: (asset: ProjectModelAsset) => Promise<void>;
  setEnvironmentPreset: (id: string) => void;

  // Scene objects
  addSceneObject: (type: SceneObject['type']) => void;
  removeSceneObject: (id: string) => void;
  updateSceneObject: (id: string, updates: Partial<SceneObject>) => void;
  selectSceneObject: (id: string | null) => void;

  // Effects
  setEffects: (effects: TemplateEffect[]) => void;
  toggleEffect: (effectId: string) => void;
  updateEffect: (effectId: string, updates: Partial<TemplateEffect>) => void;

  // UI Mode
  setUIMode: (mode: 'simple' | 'pro') => void;
  toggleUIMode: () => void;

  // Project file
  saveProject: () => void;
  loadProject: (file: File, meshFiles?: File[]) => Promise<void>;
  newProject: () => void;
  // IndexedDB 本地项目
  saveProjectToLocal: (canvas?: HTMLCanvasElement | null) => Promise<void>;
  loadProjectFromLocal: (id: string) => Promise<void>;
  listLocalProjects: () => Promise<any[]>;
  deleteLocalProject: (id: string) => Promise<void>;
  setProjectName: (name: string) => void;

  openSettings: () => void;
  closeSettings: () => void;
  toggleSetting: (key: keyof SettingsState) => void;
  setSettingValue: (key: keyof SettingsState, value: any) => void;

  // History
  undo: () => void;
  redo: () => void;
}

// ===== Defaults =====

export const DEFAULT_ROBOT: RobotConfig = {
  id: 'default-arm',
  name: '协作机械臂 6-Axis',
  type: '6dof_arm',
  baseHeight: 0.1,
  linkLengths: { shoulder: 0.28, upperarm: 0.26, forearm: 0.24, wrist: 0.12, endeffector: 0.08 },
  joints: [
    { key: 'joint_1', name: '关节1 / 腰转', type: 'revolute', lower: -170, upper: 170 },
    { key: 'joint_2', name: '关节2 / 肩', type: 'revolute', lower: -120, upper: 120 },
    { key: 'joint_3', name: '关节3 / 肘', type: 'revolute', lower: -150, upper: 150 },
    { key: 'joint_4', name: '关节4 / 腕1', type: 'revolute', lower: -180, upper: 180 },
    { key: 'joint_5', name: '关节5 / 腕2', type: 'revolute', lower: -120, upper: 120 },
    { key: 'joint_6', name: '关节6 / 法兰', type: 'revolute', lower: -360, upper: 360 },
  ],
};

const initJS: Record<string, number> = {
  joint_1: 0, joint_2: -30, joint_3: 30, joint_4: 0, joint_5: 0, joint_6: 0,
};

const initCam: CameraState = {
  position: [0, 0.6, 1.8],
  target: [0, 0.3, 0],
  fov: 45,
};

// ===== History Manager (module-level) =====
// 我们用独立的 history manager 实例管理时间线历史
const timelineHistory = new HistoryManager<{
  timeline: RobotTimeline;
  jointState: Record<string, number>;
  cameraState: CameraState;
  currentTime: number;
  gltfAsset: ProjectModelAsset | null;
  physicsIR: PhysicsIR;
  semanticInference: SemanticInferenceResult | null;
  calibrationReport: CalibrationReport | null;
}>(50);

function createProjectId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `proj_${crypto.randomUUID()}`
    : `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cloneModelAsset(asset: ProjectModelAsset | null): ProjectModelAsset | null {
  return asset ? { ...asset, bytes: asset.bytes.slice(0) } : null;
}

function projectHistorySnapshot(state: AppState) {
  return {
    timeline: state.timeline.clone(),
    jointState: { ...state.jointState },
    cameraState: { ...state.cameraState },
    currentTime: state.currentTime,
    gltfAsset: cloneModelAsset(state.gltfAsset),
    physicsIR: structuredClone(state.physicsIR),
    semanticInference: structuredClone(state.semanticInference),
    calibrationReport: structuredClone(state.calibrationReport),
  };
}

function pushHistory(
  snapshot: {
    timeline: RobotTimeline;
    jointState: Record<string, number>;
    cameraState: CameraState;
    currentTime: number;
  },
  label: string,
): void {
  timelineHistory.push(projectHistorySnapshot({
    ...useAppStore.getState(),
    ...snapshot,
  }), label);
  bumpProjectRevision();
}

function bumpProjectRevision(): void {
  useAppStore.setState(state => ({ projectRevision: state.projectRevision + 1 }));
}

function sameBezierHandle(
  a?: [number, number, number, number],
  b?: [number, number, number, number],
): boolean {
  if (!a || !b) return !a && !b;
  return a.every((value, index) => value === b[index]);
}

let modelRestoreGeneration = 0;

async function restoreProjectModelCache(asset: ProjectModelAsset | null): Promise<void> {
  const generation = ++modelRestoreGeneration;
  if (!asset) {
    const { clearCachedGLTF } = await import('./robot/gltf-loader');
    if (generation === modelRestoreGeneration) clearCachedGLTF();
    return;
  }
  const { cacheGLBFromBuffer } = await import('./robot/gltf-loader');
  await cacheGLBFromBuffer(asset.bytes.slice(0), asset.name);
  if (generation !== modelRestoreGeneration) return;
}

// ===== Store =====

export const useAppStore = create<AppState>((set, get) => ({
  robot: DEFAULT_ROBOT,
  jointState: { ...initJS },
  cameraState: { ...initCam },
  timeline: createDefaultTimeline(DEFAULT_ROBOT.joints.map(j => j.key), 'default-arm'),
  currentTime: 0,
  isPlaying: false,
  selectedKeyframe: null,
  selectedKeyframes: [],
  clipboardKeyframes: null,
  playSpeed: 1,
  loopPlay: false,
  urdfRobot: null,
  urdfPlacementOffset: null,
  agentSceneSpec: null,
  robotMode: 'procedural',
  exportState: {
    isExporting: false, progress: 0, stage: '', format: 'mp4', quality: '1080p', fps: 30,
    orientation: 'landscape',
    watermark: { enabled: false, text: 'RoboMo', position: 'bottom-right' },
    aiEnhance: false, aiEnhanceQuality: 'medium', aiStyle: 'cinematic',
    aiInterpolate: false, aiInterpolateModel: 'rife', keyframeFps: 6,
    previewRange: null, exportRange: null,
  },
  settings: {
    showGrid: true, showFloor: true, showAxis: false, showWorkspace: false,
    showJointLabels: false, showEndEffectorTrail: false, showCameraPath: true,
    collisionWarning: true,
    orbitSensitivity: 1, invertZoom: false, autoRotate: false, autoRotateSpeed: 1,
    loopPlay: false, defaultPlaySpeed: 1,
    antialias: true, shadows: true, shadowQuality: 'medium',
    exposure: 1.1, bloom: false, bloomIntensity: 0.5,
  },
  isSettingsOpen: false,
  ikMode: false,
  ikTarget: null,
  ikSingularityScore: 0,
  ikError: null,
  collisionState: { hasCollision: false, pairs: [], minDistance: Infinity },
  poseCaptureActive: false,
  physicsEnabled: false,
  simulatorSwitching: false,
  physicsIR: createDefaultPhysicsIR(),
  physicsCompletionRunning: false,
  physicsCompletionProgress: 0,
  physicsCompletionSteps: [],
  semanticInference: null,
  calibrationReport: null,
  qcReport: null,
  qcRunning: false,
  gltfModel: null,
  gltfAsset: null,
  environmentPreset: 'minimal-white',
  environmentOverrides: {},
  sceneObjects: [],
  selectedSceneObjectId: null,
  effects: [],
  uiMode: 'pro',
  currentProjectId: null,
  projectRevision: 1,
  projectName: '未命名项目',
  canUndo: false,
  canRedo: false,
  lastUndoLabel: null,
  lastRedoLabel: null,

  // ===== Joint & Camera =====

  setJointValue: (key, value) => {
    if (!Number.isFinite(value)) return;
    bumpProjectRevision();
    set(s => {
      const joint = s.robot.joints.find(item => item.key === key);
      if (!joint || joint.type === 'continuous') {
        return { jointState: { ...s.jointState, [key]: value } };
      }
      const clamped = THREE.MathUtils.clamp(value, joint.lower, joint.upper);
      return { jointState: { ...s.jointState, [key]: clamped } };
    });
  },

  resetJoints: () => {
    const s = get();
    bumpProjectRevision();
    const zeros: Record<string, number> = {};
    for (const joint of s.robot.joints) {
      zeros[joint.key] = joint.type === 'continuous'
        ? 0
        : THREE.MathUtils.clamp(0, joint.lower, joint.upper);
    }
    set({ jointState: zeros });
  },

  setCameraState: (cameraState) => {
    bumpProjectRevision();
    set({ cameraState });
  },

  // ===== Time & Playback =====

  setCurrentTime: (time) => {
    const { timeline } = get();
    const clampedTime = Math.max(0, Math.min(timeline.duration, time));

    // Get interpolated joint state from all joint tracks
    const jointState = timeline.getJointStateAtTime(clampedTime);

    // Get camera state from camera track
    const camState = timeline.getCameraStateAtTime(clampedTime);

    // Merge with current joint state for joints without keyframes
    const mergedJS = { ...get().jointState };
    for (const [k, v] of Object.entries(jointState)) {
      mergedJS[k] = v;
    }

    set({
      currentTime: clampedTime,
      jointState: Object.keys(jointState).length > 0 ? jointState : mergedJS,
      cameraState: camState ?? get().cameraState,
    });
  },

  togglePlay: () => set(s => {
    if (s.isPlaying) return { isPlaying: false };
    const range = s.exportState.previewRange;
    if (range && (s.currentTime < range.start || s.currentTime >= range.end)) {
      return { isPlaying: true, currentTime: range.start };
    }
    return { isPlaying: true };
  }),
  toggleLoop: () => set(s => ({ loopPlay: !s.loopPlay })),

  // ===== Keyframe Operations =====

  applyRemoteCommand: (cmd: RemoteCommandType): RemoteResult => {
    const snap = { robot: get().robot, timeline: get().timeline, jointState: { ...get().jointState } };
    const result = execRemoteCommand(cmd, snap);
    if (result.ok && result.snapshot) {
      set({ timeline: result.snapshot.timeline, jointState: result.snapshot.jointState });
    }
    return result;
  },

  addKeyframeAtCurrent: () => {
    const state = get();
    const { timeline, currentTime, jointState } = state;

    // Save to history before modifying
    pushHistory(
      { timeline: timeline.clone(), jointState: { ...state.jointState }, cameraState: { ...state.cameraState }, currentTime: state.currentTime },
      '添加关键帧'
    );

    const newTl = timeline.clone();

    // Add a keyframe to each joint track at current time
    const jointTracks = newTl.getTracksByType('joint');
    for (const track of jointTracks) {
      const value = jointState[track.targetId] ?? 0;
      // Remove existing keyframe at same time (approximate)
      const existing = track.keyframes.find(k => Math.abs(k.time - currentTime) < 0.05);
      if (existing) {
        newTl.deleteKeyframe(track.id, existing.id);
      }
      newTl.addKeyframe(track.id, currentTime, value);
    }

    // Extend duration if needed
    if (currentTime + 2 > newTl.duration) {
      newTl.duration = currentTime + 2;
    }

    set({ timeline: newTl, selectedKeyframe: null });
    updateHistoryState();
  },

  addCameraKeyframeAtCurrent: () => {
    const state = get();
    const { timeline, currentTime, cameraState } = state;

    pushHistory(
      { timeline: timeline.clone(), jointState: { ...state.jointState }, cameraState: { ...state.cameraState }, currentTime: state.currentTime },
      '添加相机关键帧'
    );

    const newTl = timeline.clone();
    const camTracks = newTl.getTracksByType('camera');
    if (camTracks.length > 0) {
      // Remove existing keyframe at same time
      const existing = camTracks[0].keyframes.find(k => Math.abs(k.time - currentTime) < 0.05);
      if (existing) {
        newTl.deleteKeyframe(camTracks[0].id, existing.id);
      }
      newTl.addKeyframe(camTracks[0].id, currentTime, cameraState);
    }

    if (currentTime + 2 > newTl.duration) {
      newTl.duration = currentTime + 2;
    }

    set({ timeline: newTl });
    updateHistoryState();
  },

  deleteSelectedKeyframe: () => {
    const state = get();
    const { timeline, selectedKeyframe } = state;
    if (!selectedKeyframe) return;

    pushHistory(
      { timeline: timeline.clone(), jointState: { ...state.jointState }, cameraState: { ...state.cameraState }, currentTime: state.currentTime },
      '删除关键帧'
    );

    const newTl = timeline.clone();
    newTl.deleteKeyframe(selectedKeyframe.trackId, selectedKeyframe.keyframeId);

    set({ timeline: newTl, selectedKeyframe: null });
    updateHistoryState();
  },

  selectKeyframe: (trackId, keyframeId, additive = false) => {
    if (!trackId || !keyframeId) {
      set({ selectedKeyframe: null, selectedKeyframes: [] });
      return;
    }

    const timeline = get().timeline;
    const track = timeline.getTrack(trackId);
    if (!track) return;

    const kf = track.keyframes.find(k => k.id === keyframeId);
    if (kf) {
      const sel = { trackId, keyframeId };
      if (additive) {
        const existing = get().selectedKeyframes;
        const already = existing.find(s => s.trackId === trackId && s.keyframeId === keyframeId);
        if (already) {
          // 取消选中
          const filtered = existing.filter(s => !(s.trackId === trackId && s.keyframeId === keyframeId));
          set({
            selectedKeyframes: filtered,
            selectedKeyframe: filtered.length > 0 ? filtered[filtered.length - 1] : null,
          });
        } else {
          set({
            selectedKeyframes: [...existing, sel],
            selectedKeyframe: sel,
            currentTime: kf.time,
          });
          get().setCurrentTime(kf.time);
        }
      } else {
        set({
          selectedKeyframe: sel,
          selectedKeyframes: [sel],
          currentTime: kf.time,
        });
        get().setCurrentTime(kf.time);
      }
    }
  },

  updateSelectedKeyframeValue: (value) => {
    const state = get();
    const selected = state.selectedKeyframe;
    if (!selected || !Number.isFinite(value)) return false;
    const track = state.timeline.getTrack(selected.trackId);
    if (!track || track.type !== 'joint' || track.locked) return false;
    const keyframe = track.keyframes.find(k => k.id === selected.keyframeId);
    if (!keyframe || typeof keyframe.value !== 'number') return false;
    const joint = state.robot.joints.find(item => item.key === track.targetId);
    const nextValue = joint && joint.type !== 'continuous'
      ? THREE.MathUtils.clamp(value, joint.lower, joint.upper)
      : value;
    if (nextValue === keyframe.value) return true;

    pushHistory({
      timeline: state.timeline.clone(),
      jointState: { ...state.jointState },
      cameraState: { ...state.cameraState },
      currentTime: state.currentTime,
    }, '修订关键帧');

    const timeline = state.timeline.clone();
    if (!timeline.setKeyframeValue(selected.trackId, selected.keyframeId, nextValue)) return false;
    set({
      timeline,
      jointState: { ...state.jointState, [track.targetId]: nextValue },
    });
    updateHistoryState();
    return true;
  },

  setSelectedKeyframeEasing: (easing, defaultBezierHandle) => {
    const state = get();
    const selected = state.selectedKeyframe;
    if (!selected) return false;
    const track = state.timeline.getTrack(selected.trackId);
    const keyframe = track?.keyframes.find(item => item.id === selected.keyframeId);
    if (!track || !keyframe) return false;

    const nextHandle = easing === 'bezier'
      ? (keyframe.bezierHandle ?? defaultBezierHandle)
      : keyframe.bezierHandle;
    if (keyframe.easing === easing && sameBezierHandle(keyframe.bezierHandle, nextHandle)) return true;

    pushHistory({
      timeline: state.timeline.clone(),
      jointState: { ...state.jointState },
      cameraState: { ...state.cameraState },
      currentTime: state.currentTime,
    }, '修改关键帧缓动');

    const timeline = state.timeline.clone();
    if (!timeline.setKeyframeEasing(selected.trackId, selected.keyframeId, easing)) return false;
    if (nextHandle) {
      timeline.setKeyframeBezierHandle(selected.trackId, selected.keyframeId, nextHandle);
    }
    set({ timeline });
    updateHistoryState();
    return true;
  },

  setSelectedKeyframeBezierHandle: (handle) => {
    const state = get();
    const selected = state.selectedKeyframe;
    if (!selected) return false;
    const track = state.timeline.getTrack(selected.trackId);
    const keyframe = track?.keyframes.find(item => item.id === selected.keyframeId);
    if (!track || !keyframe) return false;
    if (sameBezierHandle(keyframe.bezierHandle, handle)) return true;

    pushHistory({
      timeline: state.timeline.clone(),
      jointState: { ...state.jointState },
      cameraState: { ...state.cameraState },
      currentTime: state.currentTime,
    }, '修改贝塞尔手柄');

    const timeline = state.timeline.clone();
    if (!timeline.setKeyframeBezierHandle(selected.trackId, selected.keyframeId, handle)) return false;
    set({ timeline });
    updateHistoryState();
    return true;
  },

  moveSelectedKeyframes: (deltaTime) => {
    const { selectedKeyframes, timeline } = get();
    if (selectedKeyframes.length === 0) return;

    const newTl = timeline.clone();
    const fps = newTl.fps;

    for (const sel of selectedKeyframes) {
      const track = newTl.getTrack(sel.trackId);
      if (!track) continue;
      const kf = track.keyframes.find(k => k.id === sel.keyframeId);
      if (!kf) continue;

      let newTime = kf.time + deltaTime;
      // 吸附到帧
      newTime = Math.round(newTime * fps) / fps;
      newTime = Math.max(0, Math.min(newTl.duration, newTime));

      newTl.moveKeyframe(sel.trackId, sel.keyframeId, newTime);
    }

    set({ timeline: newTl });
    updateHistoryState();
  },

  deleteSelectedKeyframes: () => {
    const { selectedKeyframes, timeline } = get();
    if (selectedKeyframes.length === 0) {
      // 兼容旧的单个选中
      const { selectedKeyframe } = get();
      if (!selectedKeyframe) return;
      const newTl = timeline.clone();
      newTl.deleteKeyframe(selectedKeyframe.trackId, selectedKeyframe.keyframeId);
      set({ timeline: newTl, selectedKeyframe: null, selectedKeyframes: [] });
      updateHistoryState();
      return;
    }

    const newTl = timeline.clone();
    for (const sel of selectedKeyframes) {
      newTl.deleteKeyframe(sel.trackId, sel.keyframeId);
    }
    set({ timeline: newTl, selectedKeyframe: null, selectedKeyframes: [] });
    updateHistoryState();
  },

  copySelectedKeyframes: () => {
    const { selectedKeyframes, timeline } = get();
    if (selectedKeyframes.length === 0) return;

    const clipboard: Array<{ trackId: string; time: number; value: any; easing: string }> = [];
    for (const sel of selectedKeyframes) {
      const track = timeline.getTrack(sel.trackId);
      if (!track) continue;
      const kf = track.keyframes.find(k => k.id === sel.keyframeId);
      if (!kf) continue;
      clipboard.push({
        trackId: sel.trackId,
        time: kf.time,
        value: kf.value,
        easing: kf.easing,
      });
    }
    set({ clipboardKeyframes: clipboard });
  },

  pasteKeyframes: (targetTime) => {
    const { clipboardKeyframes, timeline, currentTime } = get();
    if (!clipboardKeyframes || clipboardKeyframes.length === 0) return;

    const baseTime = targetTime ?? currentTime;
    const minTime = Math.min(...clipboardKeyframes.map(k => k.time));
    const offset = baseTime - minTime;

    const newTl = timeline.clone();
    const newSelections: SelectedKeyframe[] = [];

    for (const kf of clipboardKeyframes) {
      const newTime = Math.max(0, Math.min(newTl.duration, kf.time + offset));
      const newKf = newTl.addKeyframe(kf.trackId, newTime, kf.value, kf.easing as any);
      if (newKf) {
        newSelections.push({ trackId: kf.trackId, keyframeId: newKf.id });
      }
    }

    set({
      timeline: newTl,
      selectedKeyframes: newSelections,
      selectedKeyframe: newSelections.length > 0 ? newSelections[newSelections.length - 1] : null,
    });
    updateHistoryState();
  },

  moveKeyframe: (trackId, keyframeId, newTime) => {
    const state = get();
    const { timeline } = state;

    const newTl = timeline.clone();
    newTl.moveKeyframe(trackId, keyframeId, newTime);

    // Extend duration if needed
    if (newTime + 1 > newTl.duration) {
      newTl.duration = newTime + 1;
    }

    set({ timeline: newTl, currentTime: newTime });
    get().setCurrentTime(newTime);
  },

  goToPrevKeyframe: () => {
    const s = get();
    const { timeline, currentTime } = s;
    const allTimes: number[] = [];
    for (const track of timeline.tracks) {
      for (const kf of track.keyframes) {
        if (kf.time < currentTime - 0.001) {
          allTimes.push(kf.time);
        }
      }
    }
    if (allTimes.length > 0) {
      const prev = Math.max(...allTimes);
      set({ currentTime: prev });
    } else {
      set({ currentTime: 0 });
    }
  },

  goToNextKeyframe: () => {
    const s = get();
    const { timeline, currentTime } = s;
    const allTimes: number[] = [];
    for (const track of timeline.tracks) {
      for (const kf of track.keyframes) {
        if (kf.time > currentTime + 0.001) {
          allTimes.push(kf.time);
        }
      }
    }
    if (allTimes.length > 0) {
      const next = Math.min(...allTimes);
      set({ currentTime: next });
    }
  },

  // ===== Motion / Camera Templates =====

  applyMotionTemplate: (keyframes) => {
    const state = get();
    const { robot, cameraState } = state;

    pushHistory(
      { timeline: state.timeline.clone(), jointState: { ...state.jointState }, cameraState: { ...state.cameraState }, currentTime: state.currentTime },
      '应用动作模板'
    );

    const newTl = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
    let maxT = 0;

    for (const kf of keyframes) {
      const jointTracks = newTl.getTracksByType('joint');
      for (const track of jointTracks) {
        const value = kf.jointState[track.targetId];
        if (value !== undefined) {
          newTl.addKeyframe(track.id, kf.time, value);
        }
      }
      maxT = Math.max(maxT, kf.time);
    }

    newTl.duration = Math.max(maxT + 1, 5);

    // Add initial camera keyframe
    const camTracks = newTl.getTracksByType('camera');
    if (camTracks.length > 0) {
      newTl.addKeyframe(camTracks[0].id, 0, cameraState);
    }

    const firstJS = keyframes.length > 0 ? keyframes[0].jointState : state.jointState;

    set({
      timeline: newTl,
      currentTime: 0,
      selectedKeyframe: null,
      jointState: { ...state.jointState, ...firstJS },
    });

    updateHistoryState();
  },

  applyCameraShot: (template, duration, center, dist, height) => {
    const state = get();
    const { timeline } = state;
    const dur = duration ?? timeline.duration;

    pushHistory(
      { timeline: timeline.clone(), jointState: { ...state.jointState }, cameraState: { ...state.cameraState }, currentTime: state.currentTime },
      '应用相机运镜'
    );

    const newTl = timeline.clone();
    const camKeyframes = generateCameraShot(template, dur, center, dist, height);

    // Replace camera track keyframes
    const camTracks = newTl.getTracksByType('camera');
    if (camTracks.length > 0) {
      // Clear existing
      camTracks[0].keyframes = [];
      // Add new ones
      for (const kf of camKeyframes) {
        newTl.addKeyframe(camTracks[0].id, kf.time, kf.value, kf.easing);
      }
    }

    if (dur > newTl.duration) {
      newTl.duration = dur;
    }

    set({ timeline: newTl, currentTime: 0 });
    get().setCurrentTime(0);
    updateHistoryState();
  },

  applyPromoTemplate: (templateId) => {
    const state = get();
    const { timeline, robot } = state;

    const template = PROMOTIONAL_TEMPLATES.find((t: any) => t.id === templateId);
    if (!template) return;

    pushHistory(
      { timeline: timeline.clone(), jointState: { ...state.jointState }, cameraState: { ...state.cameraState }, currentTime: state.currentTime },
      '应用宣发模板'
    );

    const jointNames = robot.joints.map(j => j.name || j.key);
    const result = applyPromotionalTemplate(template, timeline, jointNames);

    // 更新导出设置
    const newExportState = { ...state.exportState };
    if (template.exportPreset?.orientation) {
      newExportState.orientation = template.exportPreset.orientation;
    }
    if (template.exportPreset?.quality) {
      newExportState.quality = template.exportPreset.quality;
    }

    set({
      timeline: result.timeline,
      currentTime: 0,
      effects: result.effects,
      exportState: newExportState,
    });
    get().setCurrentTime(0);
    updateHistoryState();
  },

  setTimeline: (timeline) => {
    set({ timeline });
    updateHistoryState();
  },

  setTimelineDuration: (duration) => {
    const { timeline } = get();
    const newTl = timeline.clone();
    newTl.duration = Math.max(1, duration);
    set({ timeline: newTl });
  },

  // ===== URDF / Robot Mode =====

  loadURDF: (urdf) => {
    validateURDFMimics(urdf);
    const joints: RobotJointDef[] = [];
    const js: Record<string, number> = {};
    const jointNames: string[] = [];

    urdf.joints.forEach((joint, name) => {
      if (joint.mimic) return;
      if (joint.type !== 'revolute' && joint.type !== 'continuous' && joint.type !== 'prismatic') return;
      const isPrismatic = joint.type === 'prismatic';
      const lower = joint.limit
        ? (isPrismatic ? joint.limit.lower : (joint.limit.lower * 180) / Math.PI)
        : (isPrismatic ? 0 : -180);
      const upper = joint.limit
        ? (isPrismatic ? joint.limit.upper : (joint.limit.upper * 180) / Math.PI)
        : (isPrismatic ? 0 : 180);
      joints.push({ key: name, name, type: joint.type, lower, upper });
      js[name] = THREE.MathUtils.clamp(0, lower, upper);
      jointNames.push(name);
    });

    const newConfig: RobotConfig = {
      id: urdf.name, name: urdf.name, type: 'urdf',
      joints, baseHeight: 0, linkLengths: {},
    };

    const newTl = createDefaultTimeline(jointNames, urdf.name);

    // 创建运动学级 PhysicsIR
    const linkNames = Array.from(urdf.links.keys());
    const physicsIR = createKinematicPhysicsIR(joints, linkNames);
    physicsIR.level = evaluatePhysicsLevel(physicsIR);

    // Reset history for new robot
    timelineHistory.clear();

    set({
      urdfRobot: urdf,
      urdfPlacementOffset: null,
      gltfModel: null,
      gltfAsset: null,
      projectRevision: get().projectRevision + 1,
      agentSceneSpec: null,
      robotMode: 'urdf',
      robot: newConfig,
      jointState: js,
      timeline: newTl,
      physicsIR,
      currentTime: 0,
      selectedKeyframe: null,
      selectedKeyframes: [],
      ikMode: false,
      ikTarget: null,
      ikError: null,
    });

    updateHistoryState();
  },

  setRobotMode: (mode) => {
    if (mode === 'procedural') {
      timelineHistory.clear();
      set({
        robotMode: 'procedural',
        agentSceneSpec: null,
        physicsIR: createDefaultPhysicsIR(),
        robot: DEFAULT_ROBOT,
        jointState: { ...initJS },
        timeline: createDefaultTimeline(DEFAULT_ROBOT.joints.map(j => j.key), 'default-arm'),
        selectedKeyframe: null,
        selectedKeyframes: [],
        ikMode: false,
        ikTarget: null,
        ikError: null,
      });
      updateHistoryState();
    } else if (mode === 'urdf' && get().urdfRobot) {
      get().loadURDF(get().urdfRobot!);
    }
  },

  // ===== Export =====

  setExportFormat: (f) => set(s => ({ exportState: { ...s.exportState, format: f } })),
  setExportQuality: (q) => set(s => ({ exportState: { ...s.exportState, quality: q } })),
  setExportFps: (fps) => set(s => ({ exportState: { ...s.exportState, fps } })),
  setExportOrientation: (o) => set(s => ({ exportState: { ...s.exportState, orientation: o } })),
  setWatermarkEnabled: (enabled) => set(s => ({ exportState: { ...s.exportState, watermark: { ...s.exportState.watermark, enabled } } })),
  setWatermarkText: (text) => set(s => ({ exportState: { ...s.exportState, watermark: { ...s.exportState.watermark, text } } })),
  setWatermarkPosition: (pos) => set(s => ({ exportState: { ...s.exportState, watermark: { ...s.exportState.watermark, position: pos } } })),
  setAIEnhance: (enabled) => set(s => ({ exportState: { ...s.exportState, aiEnhance: enabled } })),
  setAIEnhanceQuality: (q) => set(s => ({ exportState: { ...s.exportState, aiEnhanceQuality: q } })),
  setAIStyle: (style) => set(s => ({ exportState: { ...s.exportState, aiStyle: style } })),
  setAIInterpolate: (enabled) => set(s => ({ exportState: { ...s.exportState, aiInterpolate: enabled } })),
  setAIInterpolateModel: (model) => set(s => ({ exportState: { ...s.exportState, aiInterpolateModel: model } })),
  setKeyframeFps: (fps) => set(s => ({ exportState: { ...s.exportState, keyframeFps: fps } })),
  setPreviewRange: (range) => set(s => ({ exportState: { ...s.exportState, previewRange: range ? { ...range } : null } })),
  setExportRange: (range) => set(s => ({ exportState: { ...s.exportState, exportRange: range ? { ...range } : null } })),
  startExport: () => set(s => ({ exportState: { ...s.exportState, isExporting: true, progress: 0, stage: '准备中...' } })),
  updateExportProgress: (progress, stage) => set(s => ({ exportState: { ...s.exportState, progress, stage } })),
  finishExport: (stage = '完成') => set(s => ({ exportState: { ...s.exportState, isExporting: false, progress: 100, stage } })),

  // ===== IK =====

  setIKMode: (enabled) => set({ ikMode: enabled, ikTarget: null, ikError: null }),
  setIKTarget: (pos) => set({ ikTarget: pos }),

  solveIKToTarget: (target, options) => {
    const s = get();
    if (s.robotMode === 'urdf') {
      if (!s.urdfRobot) {
        set({ ikError: 'URDF 机构尚未加载' });
        return false;
      }
      const placement = s.urdfPlacementOffset ?? [0, 0, 0];
      const initial = Object.fromEntries(Object.entries(s.jointState).map(([name, value]) => [
        name, displayToNativeJointValue(s.urdfRobot!.joints.get(name)?.type ?? 'revolute', value),
      ]));
      const result = solveURDFIK(s.urdfRobot, new THREE.Vector3(
        target[0] - placement[0], target[1] - placement[1], target[2] - placement[2],
      ), initial, options);
      if (!result.success) {
        set({ ikError: result.message ?? 'IK 求解失败' });
        return false;
      }
      pushHistory({
        timeline: s.timeline.clone(), jointState: { ...s.jointState },
        cameraState: { ...s.cameraState }, currentTime: s.currentTime,
      }, 'URDF IK');
      const jointState = Object.fromEntries(Object.entries(result.jointPositions).map(([name, value]) => [
        name, nativeToDisplayJointValue(s.urdfRobot!.joints.get(name)?.type ?? 'revolute', value),
      ]));
      set({ jointState, ikTarget: target, ikSingularityScore: result.singularityScore, ikError: null });
      updateHistoryState();
      return true;
    }

    const targetVec = new THREE.Vector3(target[0], target[1], target[2]);
    // 解析法优先：O(1) 闭式解，无迭代发散；不可行时回退 DLS
    const result = solveIKAnalytic(s.robot, targetVec, s.jointState, { maxIterations: 50, tolerance: 0.002 });
    if (result.success || result.error < 0.05) {
      set({ jointState: result.jointAngles, ikTarget: target, ikSingularityScore: result.singularityScore, ikError: null });
      return true;
    }
    set({ ikError: `目标不可达或未收敛（末端误差 ${(result.error * 1000).toFixed(1)} mm）` });
    return false;
  },

  // ===== Misc =====

  setPoseCaptureActive: (active) => set({ poseCaptureActive: active }),
  setPhysicsEnabled: (enabled) => set({ physicsEnabled: enabled }),
  setPhysicsIR: (physics) => {
    const state = get();
    pushHistory(projectHistorySnapshot(state), '修改物理配置');
    set({ physicsIR: structuredClone(physics) });
  },
  setPhysicsSimulator: (engine) => {
    const state = get();
    pushHistory(projectHistorySnapshot(state), '切换物理求解器');
    set({ physicsIR: { ...state.physicsIR, simulator: { ...state.physicsIR.simulator, engine } } });
  },

  switchSimulator: async (type) => {
    const s = get();
    if (s.simulatorSwitching) return;
    set({ simulatorSwitching: true });
    try {
      await simulatorManager.switchTo(type);
      const state = get();
      pushHistory(projectHistorySnapshot(state), '切换物理求解器');
      set({ physicsIR: { ...state.physicsIR, simulator: { ...state.physicsIR.simulator, engine: type } } });
    } finally {
      set({ simulatorSwitching: false });
    }
  },

  runPhysicsCompletion: async () => {
    const s = get();
    if (s.physicsCompletionRunning) return;

    set({
      physicsCompletionRunning: true,
      physicsCompletionProgress: 0,
      physicsCompletionSteps: [
        { name: '分析几何结构', status: 'running' },
        { name: '生成碰撞体', status: 'skipped' },
        { name: '推断动力学属性', status: 'skipped' },
        { name: '估计关节力矩限制', status: 'skipped' },
      ],
    });

    // 模拟分步进度
    const stepDuration = 300; // ms
    await new Promise(r => setTimeout(r, stepDuration));

    set((s) => ({
      physicsCompletionProgress: 25,
      physicsCompletionSteps: s.physicsCompletionSteps.map((st, i) =>
        i === 0 ? { ...st, status: 'done', detail: `${s.robot.joints.length} 个关节` } : st
      ),
    }));

    // 尝试获取视窗中的机器人 mesh 用于几何补全
    // MVP：用程序化数据估算
    await new Promise(r => setTimeout(r, stepDuration));

    const linkNames = ['base', 'link_1', 'link_2', 'link_3', 'link_4', 'link_5', 'end_effector'];
    const linkMeshes: Record<string, THREE.Mesh> = {};
    for (const name of linkNames) {
      // 创建临时 box mesh 用于估算（MVP）
      const geo = new THREE.BoxGeometry(0.1, 0.15, 0.1);
      const mat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
      linkMeshes[name] = new THREE.Mesh(geo, mat);
    }

    // 程序化机器人没有经过 loadURDF，physicsIR.joints 为空会导致
    // 力矩估计跳过且等级评估卡在 L1：先从 RobotConfig 填充运动学级关节
    const basePhysics = Object.keys(s.physicsIR.joints).length === 0 && s.robot.joints.length > 0
      ? createKinematicPhysicsIR(
          s.robot.joints.map(j => ({ key: j.key, name: j.name, lower: j.lower, upper: j.upper })),
          Object.keys(s.physicsIR.links),
        )
      : s.physicsIR;
    // 保留已补全的连杆数据（碰撞体/质量），只填充缺失的关节
    for (const [linkName, linkPhys] of Object.entries(s.physicsIR.links)) {
      basePhysics.links[linkName] = linkPhys;
    }

    const result = runPhysicsCompletion(basePhysics, linkMeshes, {
      materialId: 'aluminum',
    });

    // 模型族知识库先验：识别官方机型（UR5e / Panda 等），用官方参数填充缺失字段
    const kbResult = applyKnowledgeBase(
      result.physics,
      s.urdfRobot?.name ?? s.robot.name ?? '',
      { dof: s.robot.joints.length },
    );
    if (kbResult) result.physics = kbResult.physics;

    // 更新进度和步骤
    set({
      physicsCompletionProgress: 100,
      physicsCompletionSteps: result.steps.map((st: any) => ({
        name: st.name,
        status: st.status,
        detail: st.detail,
      })),
    });

    // 更新 physicsIR
    pushHistory(projectHistorySnapshot(get()), '补全物理字段');
    set({ physicsIR: result.physics, physicsCompletionRunning: false });

    // 清理临时 mesh
    for (const mesh of Object.values(linkMeshes)) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  },

  inferSemanticRoles: () => {
    const s = get();
    const { physics, result } = inferSceneSemantics(s.sceneObjects, s.physicsIR, {
      robotBase: [0, 0, 0],
      workspaceRadius: (s.physicsIR.robot?.reach?.value ?? 0.85),
    });
    pushHistory(projectHistorySnapshot(s), '推断场景语义');
    set({ physicsIR: physics, semanticInference: result });
    return result;
  },

  setObjectRole: (objectId, role) => {
    const s = get();
    const obj = s.sceneObjects.find(o => o.id === objectId);
    const next = setManualRole(s.physicsIR, objectId, role, obj
      ? (s.physicsIR.objects?.[objectId]?.mass?.value ?? estimateObjMass(obj, role))
      : undefined);
    pushHistory(projectHistorySnapshot(s), '修改物体角色');
    set({ physicsIR: next });
  },

  getObjectRole: (objectId) => {
    return lookupObjectRole(get().physicsIR, objectId);
  },

  calibratePhysicsFromURDF: () => {
    const s = get();
    if (!s.urdfRobot) return null;
    const { physics, report } = calibrateFromURDF(s.physicsIR, s.urdfRobot);
    pushHistory(projectHistorySnapshot(s), '从 URDF 校准物理');
    set({ physicsIR: physics, calibrationReport: report });
    return report;
  },

  calibratePhysicsFromMeasured: (data) => {
    const s = get();
    const { physics, report } = calibrateFromMeasured(s.physicsIR, data);
    pushHistory(projectHistorySnapshot(s), '应用实测物理校准');
    set({ physicsIR: physics, calibrationReport: report });
    return report;
  },

  calibratePhysicsFromKnowledgeBase: () => {
    const s = get();
    if (!s.physicsIR.kbMatch) return null;
    const { physics, report } = calibrateFromKnowledgeBase(s.physicsIR, s.physicsIR.kbMatch);
    pushHistory(projectHistorySnapshot(s), '应用知识库物理校准');
    set({ physicsIR: physics, calibrationReport: report });
    return report;
  },

  clearCalibrationReport: () => {
    pushHistory(projectHistorySnapshot(get()), '清除物理校准报告');
    set({ calibrationReport: null });
  },

  runQualityControl: () => {
    const s = get();
    set({ qcRunning: true });

    // 用 setTimeout 模拟异步（实际是同步计算，只是为了 UI 反馈）
    setTimeout(() => {
      const report = runQualityControl({
        robot: s.robot,
        timeline: s.timeline,
        physics: s.physicsIR,
        sceneObjects: s.sceneObjects,
      });
      set({ qcReport: report, qcRunning: false });
    }, 200);
  },

  setGLTFModel: (name, asset = null) => set(state => ({
    gltfModel: name,
    gltfAsset: asset ? cloneModelAsset(asset) : null,
    projectRevision: state.projectRevision + (asset || state.gltfAsset !== null ? 1 : 0),
  })),

  ensureProjectIdentity: () => {
    const existing = get().currentProjectId;
    if (existing) return existing;
    const id = createProjectId();
    set({ currentProjectId: id });
    return id;
  },

  getTaskSceneContext: () => {
    const s = get();
    const projectId = s.ensureProjectIdentity();
    const scene = {
      robot: s.robot,
      jointState: s.jointState,
      timeline: s.timeline,
      sceneObjects: s.sceneObjects,
      physicsIR: s.physicsIR,
      gltfAsset: s.gltfAsset?.sha256 ?? null,
    };
    const assetSha256 = s.gltfAsset?.sha256 ?? sha256Hex(JSON.stringify(scene));
    return {
      projectId,
      revision: s.projectRevision,
      assetId: s.gltfAsset?.id ?? `scene-${sha256Hex(JSON.stringify({ robot: s.robot.id, urdf: s.urdfRobot?.name ?? null }))}`,
      assetSha256,
      projectName: s.projectName,
    };
  },

  applyProjectModelAsset: async (asset) => {
    const bytes = asset.bytes.slice(0);
    const actualHash = sha256Bytes(new Uint8Array(bytes));
    if (actualHash !== asset.sha256) throw new Error('模型资产哈希校验失败');
    const { cacheGLBFromBuffer } = await import('./robot/gltf-loader');
    await cacheGLBFromBuffer(bytes.slice(0), asset.name);
    pushHistory({
      timeline: get().timeline.clone(),
      jointState: { ...get().jointState },
      cameraState: { ...get().cameraState },
      currentTime: get().currentTime,
    }, '应用生成模型');
    const current = get();
    const projectId = current.ensureProjectIdentity();
    set({
      gltfModel: asset.name,
      gltfAsset: { ...asset, bytes },
      currentProjectId: projectId,
      projectRevision: current.projectRevision,
    });
  },

  setEnvironmentPreset: (id) => set(s => ({
    environmentPreset: resolveEnvironment(id).id, environmentOverrides: {}, projectRevision: s.projectRevision + 1,
  })),
  setEnvironmentOverrides: (values) => set(s => ({
    environmentOverrides: readEnvironmentOverrides(values), projectRevision: s.projectRevision + 1,
  })),

  addSceneObject: (type) => {
    const newObj = createSceneObject(type, [0, 0.3, 0.5]);
    set((s) => ({ sceneObjects: [...s.sceneObjects, newObj], selectedSceneObjectId: newObj.id, projectRevision: s.projectRevision + 1 }));
  },
  removeSceneObject: (id) => set((s) => ({
    sceneObjects: s.sceneObjects.filter(o => o.id !== id),
    selectedSceneObjectId: s.selectedSceneObjectId === id ? null : s.selectedSceneObjectId,
    projectRevision: s.projectRevision + 1,
  })),
  updateSceneObject: (id, updates) => set((s) => ({
    sceneObjects: s.sceneObjects.map(o => o.id === id ? { ...o, ...updates } : o),
    projectRevision: s.projectRevision + 1,
  })),
  selectSceneObject: (id) => set({ selectedSceneObjectId: id }),

  setEffects: (effects) => set({ effects }),
  toggleEffect: (effectId) => set((s) => ({
    effects: s.effects.map(e => e.id === effectId ? { ...e, enabled: !e.enabled } : e),
  })),
  updateEffect: (effectId, updates) => set((s) => ({
    effects: s.effects.map(e => e.id === effectId ? { ...e, ...updates } : e),
  })),

  setUIMode: (mode) => set({ uiMode: mode }),
  toggleUIMode: () => set((s) => ({ uiMode: s.uiMode === 'simple' ? 'pro' : 'simple' })),

  // Project file
  saveProject: () => {
    const s = get();
    if (s.gltfAsset && !s.gltfAsset.artifactId) {
      throw new Error('当前模型来自本地文件且未绑定持久产物；请使用“保存到本地”以保留模型字节');
    }
    const project = serializeProject(
      s.projectName || 'robomo-project',
      s.robot,
      s.jointState,
      s.timeline,
      s.sceneObjects,
      s.environmentPreset,
      s.effects,
      s.exportState,
      s.uiMode,
      s.currentTime,
      {
        environmentOverrides: s.environmentOverrides,
        urdf: s.robotMode === 'urdf' ? s.urdfRobot : null,
        agentSceneSpec: s.agentSceneSpec,
        physicsIR: s.physicsIR,
        cameraState: s.cameraState,
        projectId: s.currentProjectId ?? undefined,
        projectRevision: s.projectRevision,
        gltfAsset: s.gltfAsset ? {
          id: s.gltfAsset.id, name: s.gltfAsset.name, sha256: s.gltfAsset.sha256,
          artifactId: s.gltfAsset.artifactId, taskId: s.gltfAsset.taskId,
        } : null,
      },
    );
    downloadProject(project);
  },

  loadProject: async (file, meshFiles = []) => {
    const input = JSON.parse(await file.text());
    const meshes = new Map(meshFiles.map(mesh => [mesh.name, mesh]));
    if (meshes.size !== meshFiles.length) throw new Error('网格文件名重复，无法匹配视觉源');
    if (input?.schema_version !== undefined) {
      const { importAgentSceneSpec } = await import('./robot/agent-scenespec');
      const { spec, urdf, timeline, web } = importAgentSceneSpec(input);
      if (meshes.size) urdf.meshFiles = meshes;
      if (!web?.tracks) {
        // spec 相机是 spec 坐标；显示坐标系 = spec + 渲染放置偏移（与 Viewport 同一约定）
        const {
          buildURDFRobot, computeURDFPlacement, loadURDFVisualResources, disposeURDFVisualResources,
        } = await import('./robot/urdf-loader');
        const resources = await loadURDFVisualResources(urdf);
        try {
          const [ox, oy, oz] = computeURDFPlacement(buildURDFRobot(urdf, resources.meshCache, resources.glbSources));
          for (const track of timeline.getTracksByType('camera')) {
            for (const kf of track.keyframes) {
              const cam = kf.value;
              kf.value = {
                ...cam,
                position: [cam.position[0] + ox, cam.position[1] + oy, cam.position[2] + oz],
                target: [cam.target[0] + ox, cam.target[1] + oy, cam.target[2] + oz],
              };
            }
          }
        } finally {
          disposeURDFVisualResources(resources);
        }
      } else {
        const { loadGLBVisualSources, disposeGLBVisualSources } = await import('./robot/glb-visual-source');
        const sources = await loadGLBVisualSources(urdf);
        disposeGLBVisualSources(sources);
      }
      get().loadURDF(urdf);
      set({
        currentProjectId: createProjectId(),
        projectRevision: 1,
        projectName: spec.asset.name,
        agentSceneSpec: spec,
        timeline,
        physicsIR: web?.physics_ir ?? get().physicsIR,
        cameraState: timeline.getCameraStateAtTime(0) ?? { ...initCam },
        sceneObjects: web?.scene_objects ?? [],
        environmentPreset: resolveEnvironment(web?.environment_preset ?? 'minimal-white').id,
        environmentOverrides: readEnvironmentOverrides(web?.environment_overrides),
        effects: web?.effects ?? [],
        selectedSceneObjectId: null,
        isPlaying: false,
      });
      get().setCurrentTime(0);
      updateHistoryState();
      return;
    }

    const result = deserializeProject(validateProjectFile(input));
    if (!result.urdf && result.robot.type === 'urdf') {
      const activeURDF = get().urdfRobot;
      if (activeURDF?.name.toLowerCase() === result.robot.name.toLowerCase()) {
        result.urdf = activeURDF;
      } else if (result.robot.name.toLowerCase() === 'microduck') {
        const response = await fetch(resolveURDFMeshUrl('models/microduck/microduck.urdf'));
        if (!response.ok) throw new Error('无法读取 MicroDuck 示例 URDF');
        result.urdf = parseURDF(await response.text());
      }
    }
    if (result.urdf && meshes.size) result.urdf = { ...result.urdf, meshFiles: meshes };

    let restoredAsset: ProjectModelAsset | null = null;
    const assetRef = input.gltfAsset;
    if (assetRef && /^[a-f0-9]{64}$/i.test(assetRef.sha256)) {
      let bytes: ArrayBuffer | null = null;
      if (assetRef.artifactId) {
        const { ModelTaskLedger } = await import('./ai/core/task-ledger');
        const { createIndexedDBTaskLedgerStore } = await import('./ai/core/task-ledger-indexeddb');
        const artifact = await new ModelTaskLedger(createIndexedDBTaskLedgerStore()).getArtifact(assetRef.artifactId);
        if (artifact) bytes = artifact.bytes.slice().buffer as ArrayBuffer;
      } else {
        const mesh = meshes.get(assetRef.name);
        if (mesh) bytes = await mesh.arrayBuffer();
      }
      if (!bytes || sha256Bytes(new Uint8Array(bytes)) !== assetRef.sha256) throw new Error('项目模型产物缺失或哈希不匹配；请同时选择对应 GLB 文件');
      restoredAsset = { ...assetRef, bytes };
      await restoreProjectModelCache(restoredAsset);
    }

    // Reset history
    timelineHistory.clear();

    set({
      currentProjectId: input.projectId || createProjectId(),
      projectRevision: Number.isInteger(input.projectRevision) && input.projectRevision > 0 ? input.projectRevision : 1,
      projectName: result.meta.name,
      robot: result.robot,
      urdfRobot: result.urdf,
      robotMode: result.urdf ? 'urdf' : 'procedural',
      agentSceneSpec: result.agentSceneSpec,
      physicsIR: result.physicsIR ?? (result.urdf
        ? createKinematicPhysicsIR(result.robot.joints, [...result.urdf.links.keys()])
        : createDefaultPhysicsIR()),
      gltfModel: restoredAsset?.name ?? null,
      gltfAsset: restoredAsset,
      cameraState: result.cameraState ?? { ...initCam },
      isPlaying: false,
      jointState: result.jointState,
      timeline: result.timeline,
      sceneObjects: result.sceneObjects,
      environmentPreset: resolveEnvironment(result.environmentPreset).id,
      environmentOverrides: readEnvironmentOverrides(result.environmentOverrides),
      effects: result.effects,
      exportState: {
        ...get().exportState,
        ...result.exportSettings,
      },
      uiMode: result.uiMode,
      currentTime: result.currentTime,
      selectedKeyframe: null,
    });
    get().setCurrentTime(result.currentTime);
    updateHistoryState();
  },

  newProject: () => {
    const s = get();
    // Reset to default
    const defaultTl = createDefaultTimeline(
      s.robot.joints.map(j => j.key),
      s.robot.id,
    );

    timelineHistory.clear();

    set({
      currentProjectId: createProjectId(),
      projectRevision: 1,
      projectName: '未命名项目',
      gltfModel: null,
      gltfAsset: null,
      timeline: defaultTl,
      jointState: s.robot.joints.reduce((a, j) => ({ ...a, [j.key]: 0 }), {}),
      cameraState: { ...initCam },
      currentTime: 0,
      selectedKeyframe: null,
      sceneObjects: [],
      environmentPreset: 'minimal-white',
      environmentOverrides: {},
      effects: [],
      selectedSceneObjectId: null,
    });
    get().setCurrentTime(0);
    void restoreProjectModelCache(null);
    updateHistoryState();
  },

  // IndexedDB 本地项目存储
  saveProjectToLocal: async (canvas) => {
    const s = get();
    const { saveProjectToDB, generateThumbnail, generateProjectId } = await import('./db/indexeddb');

    const id = s.currentProjectId || generateProjectId();
    const now = Date.now();

    let thumbnail: string | undefined;
    if (canvas) {
      try {
        thumbnail = await generateThumbnail(canvas);
      } catch {
        // ignore
      }
    }

    const stored = {
      id,
      name: s.projectName,
      createdAt: s.currentProjectId ? now : now, // 新建时 createdAt = now
      updatedAt: now,
      thumbnail,
      duration: s.timeline.duration,
      robotType: s.robot.type,
      robotName: s.robot.name,
      data: {
        projectRevision: s.projectRevision,
        gltfAsset: s.gltfAsset ? cloneModelAsset(s.gltfAsset) : null,
        robot: s.robot,
        urdfRobot: s.robotMode === 'urdf' ? s.urdfRobot : null,
        agentSceneSpec: s.agentSceneSpec,
        physicsIR: s.physicsIR,
        jointState: s.jointState,
        timeline: {
          id: s.timeline.id,
          duration: s.timeline.duration,
          fps: s.timeline.fps,
          tracks: s.timeline.tracks,
        },
        cameraState: s.cameraState,
        sceneObjects: s.sceneObjects,
        environmentPreset: s.environmentPreset,
        environmentOverrides: s.environmentOverrides,
        effects: s.effects,
        exportSettings: s.exportState as any,
        uiMode: s.uiMode,
        currentTime: s.currentTime,
      },
    };

    await saveProjectToDB(stored);
    set({ currentProjectId: id });
  },

  loadProjectFromLocal: async (id) => {
    const { getProjectFromDB } = await import('./db/indexeddb');
    const stored = await getProjectFromDB(id);
    if (!stored) throw new Error('项目不存在');

    // 重建时间线（robot-timeline 已静态导入，无需动态 import）
    const newTl = new RobotTimeline(stored.data.timeline.id || 'loaded-timeline');
    newTl.duration = stored.data.timeline.duration;
    newTl.fps = stored.data.timeline.fps;
    const urdfRobot = stored.data.urdfRobot ?? null;
    let robot = stored.data.robot;
    let jointState = stored.data.jointState;
    if (urdfRobot) {
      validateURDFMimics(urdfRobot);
      robot = {
        ...robot,
        joints: robot.joints.filter(joint => !urdfRobot.joints.get(joint.key)?.mimic),
      };
      jointState = Object.fromEntries(Object.entries(jointState)
        .filter(([name]) => !urdfRobot.joints.get(name)?.mimic));
    }
    (newTl as any).tracks = stored.data.timeline.tracks.filter(track =>
      track.type !== 'joint' || !urdfRobot?.joints.get(track.targetId)?.mimic);

    timelineHistory.clear();
    const restoredAsset = stored.data.gltfAsset ? cloneModelAsset(stored.data.gltfAsset) : null;
    if (restoredAsset && sha256Bytes(new Uint8Array(restoredAsset.bytes)) !== restoredAsset.sha256) {
      throw new Error('本地项目模型哈希校验失败');
    }
    await restoreProjectModelCache(restoredAsset);

    set({
      currentProjectId: stored.id,
      projectRevision: stored.data.projectRevision ?? 1,
      projectName: stored.name,
      robot,
      urdfRobot,
      robotMode: urdfRobot ? 'urdf' : 'procedural',
      agentSceneSpec: stored.data.agentSceneSpec ?? null,
      physicsIR: stored.data.physicsIR ?? createDefaultPhysicsIR(),
      gltfModel: restoredAsset?.name ?? null,
      gltfAsset: restoredAsset,
      isPlaying: false,
      jointState,
      timeline: newTl,
      cameraState: stored.data.cameraState,
      sceneObjects: stored.data.sceneObjects || [],
      environmentPreset: resolveEnvironment(stored.data.environmentPreset || 'minimal-white').id,
      environmentOverrides: readEnvironmentOverrides(stored.data.environmentOverrides),
      effects: stored.data.effects || [],
      exportState: {
        ...get().exportState,
        ...(stored.data.exportSettings as any || {}),
      },
      uiMode: stored.data.uiMode || 'pro',
      currentTime: stored.data.currentTime || 0,
      selectedKeyframe: null,
    });
    get().setCurrentTime(stored.data.currentTime || 0);
    updateHistoryState();
  },

  listLocalProjects: async () => {
    const { listProjectsFromDB } = await import('./db/indexeddb');
    return listProjectsFromDB(50);
  },

  deleteLocalProject: async (id) => {
    const { deleteProjectFromDB } = await import('./db/indexeddb');
    await deleteProjectFromDB(id);
    const s = get();
    if (s.currentProjectId === id) {
      set({ currentProjectId: null, projectName: '未命名项目' });
    }
  },

  setProjectName: (name) => set(state => ({ projectName: name, projectRevision: state.projectRevision + 1 })),

  openSettings: () => set({ isSettingsOpen: true }),
  closeSettings: () => set({ isSettingsOpen: false }),
  toggleSetting: (key) => set(s => ({ settings: { ...s.settings, [key]: !s.settings[key] } })),
  setSettingValue: (key, value) => set(s => ({ settings: { ...s.settings, [key]: value } })),

  // ===== History (Undo/Redo) =====

  undo: () => {
    const state = get();
    const prev = timelineHistory.undo({
      timeline: state.timeline.clone(),
      jointState: { ...state.jointState },
      cameraState: { ...state.cameraState },
      currentTime: state.currentTime,
      gltfAsset: cloneModelAsset(state.gltfAsset),
      physicsIR: structuredClone(state.physicsIR),
      semanticInference: structuredClone(state.semanticInference),
      calibrationReport: structuredClone(state.calibrationReport),
    });

    if (prev) {
      set({
        timeline: restoreTimeline(prev.timeline),
        jointState: prev.jointState,
        cameraState: prev.cameraState,
        currentTime: prev.currentTime,
        gltfAsset: cloneModelAsset(prev.gltfAsset),
        gltfModel: prev.gltfAsset?.name ?? null,
        physicsIR: structuredClone(prev.physicsIR),
        semanticInference: structuredClone(prev.semanticInference),
        calibrationReport: structuredClone(prev.calibrationReport),
        projectRevision: state.projectRevision + 1,
        selectedKeyframe: null,
        selectedKeyframes: [],
        ikError: null,
        ikTarget: null,
      });
      updateHistoryState();
      void restoreProjectModelCache(prev.gltfAsset).catch(error => {
        console.error('恢复模型资产失败', error);
      });
    }
  },

  redo: () => {
    const state = get();
    const next = timelineHistory.redo({
      timeline: state.timeline.clone(),
      jointState: { ...state.jointState },
      cameraState: { ...state.cameraState },
      currentTime: state.currentTime,
      gltfAsset: cloneModelAsset(state.gltfAsset),
      physicsIR: structuredClone(state.physicsIR),
      semanticInference: structuredClone(state.semanticInference),
      calibrationReport: structuredClone(state.calibrationReport),
    });

    if (next) {
      set({
        timeline: restoreTimeline(next.timeline),
        jointState: next.jointState,
        cameraState: next.cameraState,
        currentTime: next.currentTime,
        gltfAsset: cloneModelAsset(next.gltfAsset),
        gltfModel: next.gltfAsset?.name ?? null,
        physicsIR: structuredClone(next.physicsIR),
        semanticInference: structuredClone(next.semanticInference),
        calibrationReport: structuredClone(next.calibrationReport),
        projectRevision: state.projectRevision + 1,
        selectedKeyframe: null,
        selectedKeyframes: [],
        ikError: null,
        ikTarget: null,
      });
      updateHistoryState();
      void restoreProjectModelCache(next.gltfAsset).catch(error => {
        console.error('恢复模型资产失败', error);
      });
    }
  },
}));

// ===== Helper: Update history state flags =====

function restoreTimeline(value: RobotTimeline): RobotTimeline {
  const timeline = new RobotTimeline();
  const clone = typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
  Object.assign(timeline, clone);
  return timeline;
}

function updateHistoryState() {
  useAppStore.setState({
    canUndo: timelineHistory.canUndo(),
    canRedo: timelineHistory.canRedo(),
    lastUndoLabel: timelineHistory.getLastLabel(),
    lastRedoLabel: timelineHistory.getNextLabel(),
  });
}

// ===== Keyboard Shortcuts for Undo/Redo =====

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      useAppStore.getState().undo();
    }
    if (((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z') ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      useAppStore.getState().redo();
    }
  });
}


// ===== 调试/测试句柄（浏览器控制台与 GUI 验收用）=====
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__robomo_store = useAppStore;
}

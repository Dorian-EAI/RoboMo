import { MathUtils, Matrix4, Vector3 } from 'three';
import type { SceneObject } from '../scene/scene-manager';
import type { PhysicsIR } from './physics-ir';
import type { TemplateEffect } from './promo-templates';
import { createDefaultTimeline, sampleRootMotion, type CameraState, type RobotTimeline, type Track } from './robot-timeline';
import { sha256Hex } from './sha256';
import type { URDFGeometry, URDFJoint, URDFLink, URDFRobot } from './urdf-loader';

type Vec3 = [number, number, number];
type Origin = { xyz_m: Vec3; rpy_rad: Vec3 };
type PositionUnit = 'rad' | 'm' | '1';
type Provenance = {
  source_type: string;
  source_uri: string;
  source_hash?: string;
  generator?: string;
  generator_version?: string;
  confidence?: number;
  notes?: string;
};
type JointSample = { time_seconds: number; positions: Record<string, number> };
type CameraSample = {
  time_seconds: number;
  world_from_camera: number[][];
  focal_length_mm: number;
  sensor_width_mm: number;
};
type Geometry = {
  kind: 'mesh' | 'box' | 'cylinder' | 'sphere';
  name?: string;
  origin: Origin;
  mesh_uri?: string;
  mesh_scale: Vec3;
  box_size_m?: Vec3;
  cylinder_radius_m?: number;
  cylinder_length_m?: number;
  sphere_radius_m?: number;
  material_name?: string;
  rgba?: [number, number, number, number];
};

interface WebSceneState {
  version: 1;
  tracks: Track[];
  physics_ir: PhysicsIR;
  environment_preset: string;
  environment_overrides?: import('./environment-presets').EnvironmentOverrides;
  scene_objects: SceneObject[];
  effects: TemplateEffect[];
  root_trajectory: Array<{ time_seconds: number; position_m: Vec3; yaw_rad: number }>;
}

export interface AgentSceneSpec {
  schema_version: '1.0.0';
  asset: {
    asset_id: string; name: string; source_uri: string; mesh_uris: string[];
    source_sha256?: string; provenance?: Provenance;
  };
  rig: {
    coordinate_system: string;
    root_link_names: string[];
    links: Array<{ name: string; visuals: Geometry[]; collisions: Geometry[] }>;
    joints: Array<Pick<URDFJoint, 'name' | 'parent' | 'child' | 'axis'> & {
      joint_type: URDFJoint['type']; origin: Origin;
      limit?: {
        lower: number | null; upper: number | null; velocity?: number; effort?: number;
        position_unit?: PositionUnit; velocity_unit?: string;
      };
    }>;
    rig_id?: string; asset_id?: string; robot_name?: string; provenance?: Provenance;
  };
  intent: unknown;
  motion: { duration_seconds: number; kind: string; keyframes?: Array<{
    time_seconds: number; joint_positions: Record<string, number>;
  }>; segments?: unknown[]; provenance?: unknown };
  shot: { duration_seconds: number; sensor_width_mm?: number };
  fps: number;
  duration_seconds: number;
  joint_trajectory?: { samples: JointSample[]; position_units: Record<string, PositionUnit>; fps: number } | null;
  camera_trajectory?: { keyframes: CameraSample[]; fps: number } | null;
  metadata: { resolution?: number[] | { width?: number; height?: number; x?: number; y?: number }; robomo_web?: WebSceneState };
}

const ROS_COORDINATES = 'ros_rep_103_x_forward_y_left_z_up';
const toWeb = ([x, y, z]: Vec3): Vec3 => [x, z, -y];
const toRos = ([x, y, z]: Vec3): Vec3 => [x, -z, y];

function aspectRatio(spec: AgentSceneSpec): number {
  const resolution = spec.metadata?.resolution;
  const [width, height] = Array.isArray(resolution)
    ? resolution
    : [resolution?.width ?? resolution?.x, resolution?.height ?? resolution?.y];
  return width && height && width > 0 && height > 0 ? width / height : 16 / 9;
}

function geometryToURDF(value: Geometry, sourceSha256?: string): URDFGeometry {
  if (value.kind === 'mesh') {
    if (value.name?.startsWith('glb:')) {
      const match = /^glb:(.+)#(\d+)$/.exec(value.name);
      if (!match || !Number.isSafeInteger(Number(match[2])) || Number(match[2]) < 0) {
        throw new Error('SceneSpec 包含无效的 GLB 视觉节点标识');
      }
      if (!value.mesh_uri?.toLowerCase().endsWith('.glb')) {
        throw new Error('SceneSpec GLB 视觉必须引用 .glb 文件');
      }
      if (!sourceSha256 || !/^[a-f0-9]{64}$/.test(sourceSha256)) {
        throw new Error('SceneSpec GLB 视觉缺少源文件 SHA-256');
      }
      return {
        type: 'mesh', filename: value.mesh_uri, scale: value.mesh_scale,
        glb_node: match[1], glb_source_sha256: sourceSha256,
      };
    }
    if (value.mesh_uri) return { type: 'mesh', filename: value.mesh_uri, scale: value.mesh_scale };
    throw new Error('SceneSpec 包含不完整的几何体');
  }
  switch (value.kind) {
    case 'box':
      if (value.box_size_m) return { type: 'box', size: value.box_size_m };
      break;
    case 'cylinder':
      if (value.cylinder_radius_m && value.cylinder_length_m) {
        return { type: 'cylinder', radius: value.cylinder_radius_m, length: value.cylinder_length_m };
      }
      break;
    case 'sphere':
      if (value.sphere_radius_m) return { type: 'sphere', radius: value.sphere_radius_m };
  }
  throw new Error('SceneSpec 包含不完整的几何体');
}

function importCamera(sample: CameraSample, aspect: number): CameraState {
  const [x, y, z] = sample.world_from_camera;
  const position = toWeb([x[3], y[3], z[3]]);
  const back = toWeb([x[2], y[2], z[2]]);
  return {
    position,
    target: [position[0] - back[0], position[1] - back[1], position[2] - back[2]],
    up: toWeb([x[1], y[1], z[1]]),
    fov: MathUtils.radToDeg(2 * Math.atan(sample.sensor_width_mm / (2 * aspect * sample.focal_length_mm))),
  };
}

export function importAgentSceneSpec(value: unknown) {
  const spec = value as AgentSceneSpec;
  if (spec?.schema_version !== '1.0.0' || !spec.asset?.name || !spec.motion || !spec.shot ||
      !Number.isFinite(spec.fps) || spec.fps <= 0 ||
      !Number.isFinite(spec.duration_seconds) || spec.duration_seconds <= 0 ||
      !Array.isArray(spec.rig?.links) || !Array.isArray(spec.rig.joints)) {
    throw new Error('无效的 RoboMotion SceneSpec v1.0.0');
  }
  if (spec.rig.coordinate_system !== ROS_COORDINATES || spec.rig.root_link_names?.length !== 1) {
    throw new Error('工作台支持单根、ROS REP-103 坐标系的 SceneSpec');
  }
  const links = new Map<string, URDFLink>(spec.rig.links.map(link => [link.name, {
    name: link.name,
    visuals: link.visuals.map(visual => ({
      origin: { xyz: visual.origin.xyz_m, rpy: visual.origin.rpy_rad },
      geometry: geometryToURDF(visual, spec.asset.source_sha256),
      material: visual.rgba ? { name: visual.material_name ?? link.name, color: visual.rgba } : undefined,
    })),
    collisions: link.collisions.map(collision => ({
      origin: { xyz: collision.origin.xyz_m, rpy: collision.origin.rpy_rad },
      geometry: geometryToURDF(collision),
    })),
  }]));
  const joints = new Map<string, URDFJoint>(spec.rig.joints.map(joint => {
    if (!links.has(joint.parent) || !links.has(joint.child) ||
        !['fixed', 'revolute', 'continuous', 'prismatic'].includes(joint.joint_type)) {
      throw new Error('工作台无法加载 SceneSpec 关节 ' + joint.name);
    }
    return [joint.name, {
      name: joint.name, type: joint.joint_type, parent: joint.parent, child: joint.child, axis: joint.axis,
      origin: { xyz: joint.origin.xyz_m, rpy: joint.origin.rpy_rad },
      limit: joint.limit?.lower != null && joint.limit.upper != null ? {
        ...joint.limit, lower: joint.limit.lower, upper: joint.limit.upper,
      } : undefined,
    }];
  }));
  const rootLink = spec.rig.root_link_names[0];
  if (!links.has(rootLink) || links.size !== spec.rig.links.length || joints.size !== spec.rig.joints.length) {
    throw new Error('SceneSpec 的连杆或关节标识无效');
  }
  // Verify the graph before it reaches the recursive URDF renderer.
  const children = new Map<string, string[]>();
  for (const joint of joints.values()) {
    const siblings = children.get(joint.parent) ?? [];
    siblings.push(joint.child);
    children.set(joint.parent, siblings);
  }
  const pending = [rootLink];
  const visited = new Set<string>();
  while (pending.length) {
    const link = pending.pop()!;
    if (visited.has(link)) throw new Error('SceneSpec 的连杆层级存在循环或重复父节点');
    visited.add(link);
    pending.push(...(children.get(link) ?? []));
  }
  if (visited.size !== links.size) throw new Error('SceneSpec 包含不可达的连杆');

  const urdf: URDFRobot = { name: spec.asset.name, links, joints, materials: new Map(), rootLink };
  const timeline = createDefaultTimeline(
    spec.rig.joints.filter(joint => joint.joint_type !== 'fixed').map(joint => joint.name),
    spec.asset.asset_id,
  );
  timeline.duration = spec.duration_seconds;
  timeline.fps = spec.fps;
  const web = spec.metadata?.robomo_web;
  if (web?.version === 1 && Array.isArray(web.tracks)) {
    if (web.tracks.some(track => typeof track.id !== 'string' || typeof track.targetId !== 'string'
        || !Array.isArray(track.keyframes))) {
      throw new Error('SceneSpec 中的工作台轨道无效');
    }
    timeline.tracks = structuredClone(web.tracks);
  } else {
    const samples = spec.joint_trajectory?.samples ?? spec.motion.keyframes?.map(keyframe => ({
      time_seconds: keyframe.time_seconds, positions: keyframe.joint_positions,
    })) ?? [];
    for (const track of timeline.getTracksByType('joint')) {
      const prismatic = urdf.joints.get(track.targetId)?.type === 'prismatic';
      track.keyframes = samples.flatMap((sample, index) => {
        const position = sample.positions[track.targetId];
        if (position === undefined) return [];
        if (!Number.isFinite(position)) throw new Error('SceneSpec 包含无效关节位置');
        return [{ id: track.id + '-' + index, time: sample.time_seconds, value: prismatic ? position : MathUtils.radToDeg(position), easing: 'linear' }];
      });
    }
    const cameraTrack = timeline.getTracksByType('camera')[0];
    const aspect = aspectRatio(spec);
    cameraTrack.keyframes = (spec.camera_trajectory?.keyframes ?? []).map((sample, index) => ({
      id: cameraTrack.id + '-' + index, time: sample.time_seconds, value: importCamera(sample, aspect), easing: 'linear',
    }));
  }
  return { spec, urdf, timeline, web };
}

// Python SceneSpec（pydantic extra=forbid）必填：asset 哈希/provenance、rig 身份/provenance、
// 逐关节 limit 单位、intent.prompt。调用方已给的值原样透传，缺的按契约推导补齐。
function completeExchangeSource(
  source: AgentSceneSpec, fps: number, duration: number, movable: number,
): AgentSceneSpec {
  const hadSha = Boolean(source.asset.source_sha256);
  const asset = { ...source.asset };
  if (!asset.source_sha256) {
    asset.source_sha256 = sha256Hex(JSON.stringify({
      asset: { asset_id: asset.asset_id, name: asset.name, source_uri: asset.source_uri },
      rig: source.rig,
    }));
  }
  asset.provenance ??= {
    source_type: hadSha ? 'user_supplied' : 'computed',
    source_uri: asset.source_uri || 'internal://robomo-web/scenespec',
    source_hash: 'sha256:' + asset.source_sha256,
    generator: 'robomo-web',
    ...(hadSha ? {} : { notes: '源资产字节未留在工作台；哈希对象为导出时的 asset+rig 交换表示' }),
  };
  const rig = {
    ...source.rig,
    rig_id: source.rig.rig_id ?? asset.asset_id + '-rig',
    asset_id: source.rig.asset_id ?? asset.asset_id,
    robot_name: source.rig.robot_name ?? asset.name,
    provenance: source.rig.provenance ?? {
      source_type: 'computed', source_uri: 'internal://robomo-web/rig', generator: 'robomo-web',
    },
    joints: source.rig.joints.map(joint => {
      if (!joint.limit) return joint;
      const prismatic = joint.joint_type === 'prismatic';
      return {
        ...joint,
        limit: {
          ...joint.limit,
          position_unit: joint.limit.position_unit ?? (prismatic ? 'm' : 'rad') as PositionUnit,
          velocity_unit: joint.limit.velocity_unit ?? (prismatic ? 'm/s' : 'rad/s'),
        },
      };
    }),
  };
  const intent = source.intent as { prompt?: unknown } | null;
  const completedIntent = typeof intent?.prompt === 'string' && intent.prompt.length > 0
    ? source.intent
    : {
      ...(typeof source.intent === 'object' && source.intent !== null ? source.intent as object : {}),
      prompt: `${asset.name} 工作台镜头：${duration}s @ ${fps}fps，${movable} 个可动关节`,
    };
  return { ...source, asset, rig, intent: completedIntent };
}

export function exportAgentSceneSpec(
  source: AgentSceneSpec,
  timeline: RobotTimeline,
  jointState: Record<string, number>,
  cameraState: CameraState,
  web: Pick<WebSceneState, 'physics_ir' | 'environment_preset' | 'environment_overrides' | 'scene_objects' | 'effects'>,
  displayPlacement: [number, number, number] = [0, 0, 0],
  urdfRobot: URDFRobot | null = null,
): AgentSceneSpec {
  if (source.rig.joints.some(joint => 'mimic' in joint && joint.mimic)
    || (urdfRobot && [...urdfRobot.joints.values()].some(joint => joint.mimic))) {
    throw new Error('SceneSpec 尚不支持 URDF mimic 约束；拒绝导出以避免从动关节被重解释为独立自由度');
  }
  const fps = timeline.fps;
  const frameCount = Math.max(1, Math.ceil(timeline.duration * fps - 1e-9));
  const duration_seconds = frameCount / fps;
  const joints = source.rig.joints.filter(joint => joint.joint_type !== 'fixed');
  const position_units: Record<string, PositionUnit> = Object.fromEntries(joints.map(joint => [
    joint.name, joint.joint_type === 'prismatic' ? 'm' : 'rad',
  ]));
  const aspect = aspectRatio(source);
  const sensor_width_mm = source.shot.sensor_width_mm ?? 36;
  const jointSamples: JointSample[] = [];
  const cameraSamples: CameraSample[] = [];
  const rootSamples: WebSceneState['root_trajectory'] = [];
  const toRosWorld = new Matrix4().makeRotationX(Math.PI / 2);
  for (let frame = 0; frame <= frameCount; frame++) {
    const time_seconds = frame / fps;
    const positions = timeline.getJointStateAtTime(time_seconds) as Record<string, number>;
    if (joints.length) {
      jointSamples.push({ time_seconds, positions: Object.fromEntries(joints.map(joint => [
        joint.name, joint.joint_type === 'prismatic'
          ? (positions[joint.name] ?? jointState[joint.name] ?? 0)
          : MathUtils.degToRad(positions[joint.name] ?? jointState[joint.name] ?? 0),
      ])) });
    }
    const camera = timeline.getCameraStateAtTime(time_seconds) ?? cameraState;
    // 时间线相机是显示坐标；交换格式统一 spec 坐标 = 显示 - 渲染放置偏移
    const position = new Vector3(
      camera.position[0] - displayPlacement[0],
      camera.position[1] - displayPlacement[1],
      camera.position[2] - displayPlacement[2],
    );
    const target = new Vector3(
      camera.target[0] - displayPlacement[0],
      camera.target[1] - displayPlacement[1],
      camera.target[2] - displayPlacement[2],
    );
    const matrix = new Matrix4().lookAt(position, target, new Vector3(...(camera.up ?? [0, 1, 0])));
    matrix.setPosition(position).premultiply(toRosWorld);
    cameraSamples.push({
      time_seconds,
      world_from_camera: [0, 1, 2, 3].map(row => [0, 1, 2, 3].map(column => matrix.elements[column * 4 + row])),
      sensor_width_mm,
      focal_length_mm: sensor_width_mm / (2 * aspect * Math.tan(MathUtils.degToRad(camera.fov) / 2)),
    });
    const root = sampleRootMotion(timeline, time_seconds);
    if (root) rootSamples.push({ time_seconds, position_m: toRos([root.x, root.y, root.z]), yaw_rad: root.yaw });
  }
  const completed = completeExchangeSource(source, fps, duration_seconds, joints.length);
  return {
    ...completed, fps, duration_seconds,
    motion: {
      ...completed.motion,
      kind: joints.length ? 'joint_keyframes' : 'static',
      duration_seconds,
      segments: [],
      keyframes: jointSamples.map(sample => ({
        time_seconds: sample.time_seconds,
        joint_positions: sample.positions,
        position_units,
      })),
      provenance: { source_type: 'user_supplied', source_uri: 'internal://robomo-web/timeline' },
    },
    shot: { ...completed.shot, duration_seconds },
    joint_trajectory: joints.length ? { fps, samples: jointSamples, position_units } : null,
    camera_trajectory: { fps, keyframes: cameraSamples },
    metadata: {
      ...completed.metadata,
      robomo_web: { ...web, version: 1, tracks: timeline.tracks, root_trajectory: rootSamples },
    },
  };
}

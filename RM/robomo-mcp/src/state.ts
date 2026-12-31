// ===== 会话状态与加载器 =====
// MCP server 持有一份 {robot, physicsIR, timeline, sceneObjects, jointState}
// 来源：.robomo.json 项目文件 / 内联 JSON / 内置 demo 夹具

import type { RobotConfig } from '../../robomo/src/store';
import type { PhysicsIR } from '../../robomo/src/robot/physics-ir';
import {
  createDefaultPhysicsIR,
  createKinematicPhysicsIR,
  evaluatePhysicsLevel,
} from '../../robomo/src/robot/physics-ir';
import {
  RobotTimeline,
  createDefaultTimeline,
} from '../../robomo/src/robot/robot-timeline';
import type { SceneObject } from '../../robomo/src/scene/scene-manager';

export interface ServerState {
  robot?: RobotConfig;
  physics?: PhysicsIR;
  timeline?: RobotTimeline;
  sceneObjects: SceneObject[];
  jointState: Record<string, number>;
  loadedFrom: string;
}

export function createState(): ServerState {
  return { sceneObjects: [], jointState: {}, loadedFrom: '(empty)' };
}

// ============================================================
// .robomo.json 项目文件加载
// ============================================================

export function loadFromProject(data: any): ServerState {
  if (!data?.robot?.config) {
    throw new Error('不是有效的 .robomo.json：缺少 robot.config');
  }
  const robot: RobotConfig = data.robot.config;
  const jointState: Record<string, number> = data.robot.jointState ?? {};

  // 时间线：项目文件 tracks 用 targetJoint，Track 内部用 targetId，做一次归一
  let timeline: RobotTimeline | undefined;
  if (data.timeline?.tracks) {
    const tlData = {
      id: data.timeline.id ?? 'mcp-timeline',
      duration: data.timeline.duration ?? 10,
      fps: data.timeline.fps ?? 30,
      updatedAt: data.timeline.updatedAt ?? new Date().toISOString(),
      tracks: data.timeline.tracks.map((t: any) => ({
        ...t,
        targetId: t.targetId ?? t.targetJoint ?? t.name,
      })),
    };
    timeline = RobotTimeline.fromJSON(tlData as any);
  } else {
    timeline = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  }

  // 项目文件不序列化 physicsIR：从关节限位重建运动学级
  const physics: PhysicsIR = data.physicsIR
    ? { ...createDefaultPhysicsIR(), ...data.physicsIR }
    : createKinematicPhysicsIR(
        robot.joints.map(j => ({ key: j.key, name: j.name, lower: j.lower, upper: j.upper })),
        Object.keys(data.physicsIR?.links ?? {}),
      );
  physics.level = evaluatePhysicsLevel(physics);

  return {
    robot,
    physics: data.physicsIR ? data.physicsIR : physics,
    timeline,
    sceneObjects: data.scene?.objects ?? [],
    jointState,
    loadedFrom: data.meta?.name ?? 'project-file',
  };
}

export function loadInline(data: any): ServerState {
  // 与项目文件同构但更宽松：直接给 robot/physicsIR/sceneObjects/timeline/jointState
  return loadFromProject({
    robot: { config: data.robot, jointState: data.jointState ?? {} },
    physicsIR: data.physicsIR,
    scene: { objects: data.sceneObjects ?? [] },
    timeline: data.timeline,
    meta: { name: 'inline-state' },
  });
}

// ============================================================
// 内置 demo：重力验证夹具（水平臂肩关节重力矩 = 4.905 N·m）
// 与 dynamics 冒烟测试同参数，作为 MCP 链路的物理正确性锚点
// ============================================================

export function loadDemo(name: string = 'gravity-test'): ServerState {
  if (name !== 'gravity-test') {
    throw new Error(`未知 demo：${name}（可用：gravity-test）`);
  }

  const robot: RobotConfig = {
    id: 'gravity-test',
    name: '重力验证两轴臂',
    type: 'procedural',
    joints: [
      { key: 'joint_1', name: 'joint_1', type: 'revolute', lower: -180, upper: 180, home: 0 },
      { key: 'joint_2', name: 'joint_2', type: 'revolute', lower: -120, upper: 120, home: 0 },
    ],
    baseHeight: 0.1,
    linkLengths: { shoulder: 0.2, upperarm: 0.5, forearm: 0.1, wrist: 0.1, endeffector: 0.05 },
  };

  const physics = createDefaultPhysicsIR();
  // 真实动力学导出（export_mjcf / export_blender）要求每个运动连杆都有可用质量、质心与正定惯量；
  // demo 之前只填了 link_2 且惯量全 0，会被 assertLinkDynamicsUsable 拒绝，这里补全。
  physics.links['link_1'] = {
    id: 'link_1', name: 'link_1',
    mass: { value: 2, source: 'manual' },
    centerOfMass: { value: [0, 0.1, 0], source: 'manual' },
    inertia: { value: { ixx: 0.01, ixy: 0, ixz: 0, iyy: 0.01, iyz: 0, izz: 0.02 }, source: 'manual' },
    colliders: [], material: { value: 'aluminum', source: 'default' },
  };
  physics.links['link_2'] = {
    id: 'link_2', name: 'link_2',
    mass: { value: 1, source: 'manual' },
    centerOfMass: { value: [0, 0.5, 0], source: 'manual' },
    inertia: { value: { ixx: 0.02, ixy: 0, ixz: 0, iyy: 0.02, iyz: 0, izz: 0.004 }, source: 'manual' },
    colliders: [], material: { value: 'aluminum', source: 'default' },
  };
  for (const key of ['joint_1', 'joint_2']) {
    physics.joints[key] = {
      id: key, name: key,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
      lowerLimit: { value: key === 'joint_1' ? -180 : -120, source: 'urdf' },
      upperLimit: { value: key === 'joint_1' ? 180 : 120, source: 'urdf' },
      torqueLimit: { value: 10, source: 'urdf' },
      velocityLimit: { value: 180, source: 'default' },
      ...(key === 'joint_1'
        ? { damping: { value: 2, source: 'manual' }, friction: { value: 0.5, source: 'manual' } }
        : {}),
    };
  }
  physics.level = evaluatePhysicsLevel(physics);

  const timeline = createDefaultTimeline(['joint_1', 'joint_2'], 'gravity-test');
  timeline.duration = 3;
  timeline.addKeyframe('track-joint-joint_2', 0, 0);
  timeline.addKeyframe('track-joint-joint_2', 1, 90);
  timeline.addKeyframe('track-joint-joint_2', 2, 0);

  const sceneObjects: SceneObject[] = [
    {
      id: 'demo-box',
      name: '蓝色工件盒',
      type: 'box',
      position: [0.3, 0.05, 0.3],
      rotation: [0, 0, 0],
      scale: [0.12, 0.1, 0.12],
      material: { color: '#3b82f6', roughness: 0.4, metalness: 0.5, opacity: 1, transparent: false },
      visible: true,
      castShadow: true,
      receiveShadow: true,
    },
  ];

  return {
    robot,
    physics,
    timeline,
    sceneObjects,
    jointState: { joint_1: 0, joint_2: 0 },
    loadedFrom: 'demo:gravity-test',
  };
}

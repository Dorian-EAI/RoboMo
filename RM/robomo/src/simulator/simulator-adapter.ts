// ============================================================
// 仿真器适配器层 (Simulator Adapter)
// ------------------------------------------------------------
// 统一接口，支持多种物理仿真后端：
//   - builtin: 基于 Rapier3D 的内置物理引擎
//   - mujoco:  MuJoCo WASM 仿真器（可选，动态加载）
//   - gazebo:  Gazebo 远程仿真（预留）
//   - isaac:   Isaac Sim 远程仿真（预留）
// ============================================================

import * as THREE from 'three';

/** 仿真器类型 */
export type SimulatorType = 'builtin' | 'mujoco' | 'gazebo' | 'isaac';

/** 刚体类型 */
export type SimBodyType = 'dynamic' | 'fixed' | 'kinematic';

/** 碰撞体形状 */
export type SimColliderShape = 'box' | 'sphere' | 'cylinder' | 'capsule';

/** 刚体定义 */
export interface SimBodyDef {
  id: string;
  type: SimBodyType;
  shape: SimColliderShape;
  position: THREE.Vector3;
  rotation?: THREE.Euler | THREE.Quaternion;
  size?: { x: number; y: number; z: number }; // box: hx, hy, hz
  radius?: number; // sphere / cylinder / capsule
  height?: number; // cylinder / capsule
  mass?: number;
  density?: number;
  friction?: number;
  restitution?: number;
  linearDamping?: number;
  angularDamping?: number;
}

/** 关节类型 */
export type SimJointType = 'revolute' | 'prismatic' | 'fixed' | 'spherical';

/** 关节定义 */
export interface SimJointDef {
  id: string;
  type: SimJointType;
  bodyA: string;
  bodyB: string;
  anchorA?: THREE.Vector3;
  anchorB?: THREE.Vector3;
  axis?: THREE.Vector3;
  lowerLimit?: number;
  upperLimit?: number;
  maxForce?: number;
  maxVelocity?: number;
}

/** 仿真状态快照（用于渲染同步） */
export interface SimBodyState {
  position: THREE.Vector3;
  rotation: THREE.Quaternion;
  linearVelocity?: THREE.Vector3;
  angularVelocity?: THREE.Vector3;
}

/** 仿真事件 */
export interface SimCollisionEvent {
  bodyA: string;
  bodyB: string;
  normal: THREE.Vector3;
  depth: number;
  force?: number;
}

/** 统一仿真器接口 */
export interface ISimulator {
  /** 仿真器类型 */
  readonly type: SimulatorType;

  /** 初始化仿真器 */
  init(): Promise<void>;

  /** 销毁仿真器 */
  dispose(): void;

  /** 是否已初始化 */
  isInitialized(): boolean;

  // ===== 物体管理 =====

  /** 创建刚体 */
  createBody(def: SimBodyDef): void;

  /** 移除刚体 */
  removeBody(id: string): void;

  /** 获取刚体状态 */
  getBodyState(id: string): SimBodyState | null;

  /** 设置刚体位置（仅 kinematic） */
  setBodyPosition(id: string, pos: THREE.Vector3): void;

  /** 对刚体施加力 */
  applyForce(id: string, force: THREE.Vector3, point?: THREE.Vector3): void;

  /** 对刚体施加冲量 */
  applyImpulse(id: string, impulse: THREE.Vector3, point?: THREE.Vector3): void;

  // ===== 关节管理 =====

  /** 创建关节 */
  createJoint(def: SimJointDef): void;

  /** 设置关节目标角度/位置（驱动） */
  setJointTarget(jointId: string, target: number): void;

  /** 获取关节当前角度/位置 */
  getJointPosition(jointId: string): number;

  /** 获取关节速度 */
  getJointVelocity(jointId: string): number;

  // ===== 仿真步进 =====

  /** 步进一帧 */
  step(dt: number): void;

  /** 获取碰撞事件列表 */
  getCollisionEvents(): SimCollisionEvent[];

  /** 设置重力 */
  setGravity(gravity: THREE.Vector3): void;

  /** 获取重力 */
  getGravity(): THREE.Vector3;

  // ===== 统计 =====

  /** 获取刚体数量 */
  getBodyCount(): number;

  /** 获取关节数量 */
  getJointCount(): number;
}

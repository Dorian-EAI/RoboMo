// Rapier.js 物理引擎集成
// 提供物理世界、刚体、关节约束、碰撞检测
//
// 注意：Rapier3D compat 内嵌 ~2.8MB base64 wasm，首屏不引入。
// RAPIER 改为运行时按需动态加载（initPhysics 内首次初始化），
// 模块顶层其余函数均在 initPhysics().then() 之后调用，引用模块级单例即可。
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/** 运行时 Rapier 单例（initPhysics 内动态加载并初始化） */
let rapier: typeof import('@dimforge/rapier3d-compat').default | null = null;

export interface PhysicsWorld {
  world: RAPIER.World;
  bodies: Map<string, RAPIER.RigidBody>;
  colliders: Map<string, RAPIER.Collider>;
  joints: RAPIER.ImpulseJoint[];
  eventQueue: RAPIER.EventQueue;
}

export interface PhysicsBodyDef {
  name: string;
  type: 'dynamic' | 'fixed' | 'kinematic';
  shape: 'box' | 'sphere' | 'cylinder' | 'capsule';
  size: number | [number, number, number];
  position: [number, number, number];
  rotation?: [number, number, number, number]; // quaternion xyzw
  mass?: number;
  restitution?: number;
  friction?: number;
  sensor?: boolean;
}

let physicsWorld: PhysicsWorld | null = null;

/**
 * 初始化 Rapier 物理引擎（首次调用时动态加载 wasm 并 init）
 */
export async function initPhysics(): Promise<PhysicsWorld> {
  if (physicsWorld) return physicsWorld;
  if (!rapier) {
    const mod = await import('@dimforge/rapier3d-compat');
    await mod.default.init();
    rapier = mod.default;
  }

  const gravity = { x: 0.0, y: -9.81, z: 0.0 };
  const world = new rapier.World(gravity);
  // autoDrain=false：事件需手动 drain（true 时 drainCollisionEvents 永远为空）
  const eventQueue = new rapier.EventQueue(false);

  physicsWorld = {
    world,
    bodies: new Map(),
    colliders: new Map(),
    joints: [],
    eventQueue,
  };

  return physicsWorld;
}

/**
 * 创建物理刚体
 */
export function createRigidBody(def: PhysicsBodyDef): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
  if (!physicsWorld || !rapier) throw new Error('Physics world not initialized');

  const { world, bodies, colliders } = physicsWorld;

  // 刚体类型
  let bodyDesc: RAPIER.RigidBodyDesc;
  switch (def.type) {
    case 'dynamic':
      bodyDesc = rapier.RigidBodyDesc.dynamic();
      break;
    case 'fixed':
      bodyDesc = rapier.RigidBodyDesc.fixed();
      break;
    case 'kinematic':
      bodyDesc = rapier.RigidBodyDesc.kinematicPositionBased();
      break;
  }
  bodyDesc.setTranslation(def.position[0], def.position[1], def.position[2]);
  if (def.rotation) {
    bodyDesc.setRotation({ x: def.rotation[0], y: def.rotation[1], z: def.rotation[2], w: def.rotation[3] });
  }

  const body = world.createRigidBody(bodyDesc);

  // 碰撞体形状
  let colliderDesc: RAPIER.ColliderDesc;
  if (def.shape === 'box') {
    const [hx, hy, hz] = Array.isArray(def.size)
      ? [def.size[0] / 2, def.size[1] / 2, def.size[2] / 2]
      : [def.size / 2, def.size / 2, def.size / 2];
    colliderDesc = rapier.ColliderDesc.cuboid(hx, hy, hz);
  } else if (def.shape === 'sphere') {
    const r = Array.isArray(def.size) ? def.size[0] : def.size;
    colliderDesc = rapier.ColliderDesc.ball(r);
  } else if (def.shape === 'cylinder') {
    const [h, r] = Array.isArray(def.size) ? [def.size[1], def.size[0]] : [def.size, def.size * 0.5];
    colliderDesc = rapier.ColliderDesc.cylinder(h / 2, r);
  } else { // capsule
    const [h, r] = Array.isArray(def.size) ? [def.size[1], def.size[0]] : [def.size, def.size * 0.3];
    colliderDesc = rapier.ColliderDesc.capsule(h / 2, r);
  }

  if (def.mass !== undefined) colliderDesc.setMass(def.mass);
  if (def.restitution !== undefined) colliderDesc.setRestitution(def.restitution);
  if (def.friction !== undefined) colliderDesc.setFriction(def.friction);
  if (def.sensor) colliderDesc.setSensor(true);

  const collider = world.createCollider(colliderDesc, body);

  bodies.set(def.name, body);
  colliders.set(def.name, collider);

  return { body, collider };
}

/**
 * 创建地面
 */
export function createGround(size: number = 10): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
  return createRigidBody({
    name: 'ground',
    type: 'fixed',
    shape: 'box',
    size: [size, 0.1, size],
    position: [0, -0.05, 0],
    friction: 0.8,
    restitution: 0.1,
  });
}

/**
 * 创建可抓取的物体
 */
export function createPickableObject(
  name: string,
  position: [number, number, number],
  shape: 'box' | 'sphere' = 'box',
  size: number = 0.06
): { body: RAPIER.RigidBody; collider: RAPIER.Collider; mesh: THREE.Mesh } {
  const { body, collider } = createRigidBody({
    name,
    type: 'dynamic',
    shape,
    size,
    position,
    mass: 0.1,
    friction: 0.5,
    restitution: 0.2,
  });

  // 创建对应的 Three.js mesh
  let geo: THREE.BufferGeometry;
  if (shape === 'sphere') {
    geo = new THREE.SphereGeometry(size as number, 16, 16);
  } else {
    const s = Array.isArray(size) ? size : [size, size, size];
    geo = new THREE.BoxGeometry(s[0], s[1], s[2]);
  }
  const mat = new THREE.MeshStandardMaterial({
    color: 0xff6b6b,
    metalness: 0.3,
    roughness: 0.5,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.name = name;

  return { body, collider, mesh };
}

/**
 * 更新物理世界并同步 Three.js mesh
 */
export function stepPhysics(dt: number, meshes: Map<string, THREE.Object3D>) {
  if (!physicsWorld) return;

  physicsWorld.world.timestep = dt;
  physicsWorld.world.step(physicsWorld.eventQueue);

  // 当前无消费方：清空事件队列防止无限堆积（碰撞事件由 RapierSimulator 路径负责）
  physicsWorld.eventQueue.drainCollisionEvents(() => {});
  physicsWorld.eventQueue.drainContactForceEvents(() => {});

  // 同步 mesh 位置
  physicsWorld.bodies.forEach((body, name) => {
    const mesh = meshes.get(name);
    if (mesh && body.isDynamic()) {
      const t = body.translation();
      const r = body.rotation();
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  });
}

/**
 * 获取物理世界实例
 */
export function getPhysicsWorld(): PhysicsWorld | null {
  return physicsWorld;
}

/**
 * 清理物理世界
 */
export function disposePhysics() {
  if (!physicsWorld) return;
  physicsWorld.joints.forEach(j => physicsWorld!.world.removeImpulseJoint(j, true));
  physicsWorld.bodies.forEach(b => physicsWorld!.world.removeRigidBody(b));
  physicsWorld = null;
}

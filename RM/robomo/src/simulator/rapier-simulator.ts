// ============================================================
// 内置仿真器：Rapier3D 实现
// ============================================================

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type {
  ISimulator,
  SimulatorType,
  SimBodyDef,
  SimBodyState,
  SimJointDef,
  SimJointType,
  SimCollisionEvent,
} from './simulator-adapter';

// 角度单位换算：ISimulator 契约与 MuJoCo 对齐（set/getJointPosition 用度，速度用 deg/s）
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * 关节元数据：除 Rapier 联合对象外，保留建立/读取关节角所需的刚体与局部轴。
 * 内置引擎「关节伺服」此前是返回 0 的存根，这里补齐为真实的 Rapier 马达控制。
 */
interface JointMeta {
  joint: RAPIER.ImpulseJoint;
  type: SimJointType;
  bodyA: RAPIER.RigidBody;
  bodyB: RAPIER.RigidBody;
  /** 关节轴（两刚体局部系，单位向量） */
  localAxis: THREE.Vector3;
  motorStiffness: number;
  motorDamping: number;
}

export class RapierSimulator implements ISimulator {
  readonly type: SimulatorType = 'builtin';

  private _initialized = false;
  private _world: RAPIER.World | null = null;
  private _eventQueue: RAPIER.EventQueue | null = null;
  private _bodies = new Map<string, RAPIER.RigidBody>();
  private _colliders = new Map<string, RAPIER.Collider>();
  private _joints = new Map<string, JointMeta>();
  private _gravity = new THREE.Vector3(0, -9.81, 0);
  private _collisionEvents: SimCollisionEvent[] = [];
  /** 当前接触中的刚体对（started 加入 / ended 移除），语义与 MuJoCo 版「每 tick 当前接触」一致 */
  private _contactPairs = new Map<string, SimCollisionEvent>();

  async init(): Promise<void> {
    if (this._initialized) return;

    await RAPIER.init();
    this._world = new RAPIER.World(
      { x: this._gravity.x, y: this._gravity.y, z: this._gravity.z }
    );
    // autoDrain=false：事件需手动 drain（true 时 drainCollisionEvents 永远为空）
    this._eventQueue = new RAPIER.EventQueue(false);
    this._initialized = true;
  }

  dispose(): void {
    this._bodies.clear();
    this._colliders.clear();
    this._joints.clear();
    this._contactPairs.clear();
    this._collisionEvents = [];
    this._world = null;
    this._eventQueue = null;
    this._initialized = false;
  }

  isInitialized(): boolean {
    return this._initialized && this._world !== null;
  }

  // ===== 物体管理 =====

  createBody(def: SimBodyDef): void {
    if (!this._world) return;

    let bodyDesc: RAPIER.RigidBodyDesc;
    switch (def.type) {
      case 'dynamic':
        bodyDesc = RAPIER.RigidBodyDesc.dynamic();
        break;
      case 'fixed':
        bodyDesc = RAPIER.RigidBodyDesc.fixed();
        break;
      case 'kinematic':
        bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased();
        break;
    }
    bodyDesc.setTranslation(def.position.x, def.position.y, def.position.z);

    if (def.rotation instanceof THREE.Euler) {
      const q = new THREE.Quaternion().setFromEuler(def.rotation);
      bodyDesc.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    } else if (def.rotation instanceof THREE.Quaternion) {
      bodyDesc.setRotation({ x: def.rotation.x, y: def.rotation.y, z: def.rotation.z, w: def.rotation.w });
    }

    if (def.linearDamping !== undefined) bodyDesc.linearDamping = def.linearDamping;
    if (def.angularDamping !== undefined) bodyDesc.angularDamping = def.angularDamping;

    const body = this._world.createRigidBody(bodyDesc);

    // 碰撞体
    let colliderDesc: RAPIER.ColliderDesc;
    switch (def.shape) {
      case 'box':
        colliderDesc = RAPIER.ColliderDesc.cuboid(
          def.size?.x ?? 0.5,
          def.size?.y ?? 0.5,
          def.size?.z ?? 0.5
        );
        break;
      case 'sphere':
        colliderDesc = RAPIER.ColliderDesc.ball(def.radius ?? 0.5);
        break;
      case 'cylinder':
        colliderDesc = RAPIER.ColliderDesc.cylinder(
          (def.height ?? 1) / 2,
          def.radius ?? 0.5
        );
        break;
      case 'capsule':
        colliderDesc = RAPIER.ColliderDesc.capsule(
          (def.height ?? 1) / 2,
          def.radius ?? 0.5
        );
        break;
    }

    if (def.density !== undefined) colliderDesc.density = def.density;
    if (def.mass !== undefined) colliderDesc.mass = def.mass;
    if (def.friction !== undefined) colliderDesc.friction = def.friction;
    if (def.restitution !== undefined) colliderDesc.restitution = def.restitution;
    // Rapier 默认不产出碰撞事件，必须显式开启（否则 drainCollisionEvents 永远为空）
    colliderDesc.activeEvents = RAPIER.ActiveEvents.COLLISION_EVENTS;

    const collider = this._world.createCollider(colliderDesc, body);

    this._bodies.set(def.id, body);
    this._colliders.set(def.id, collider);
  }

  removeBody(id: string): void {
    if (!this._world) return;
    const body = this._bodies.get(id);
    if (body) {
      this._world.removeRigidBody(body);
      this._bodies.delete(id);
      this._colliders.delete(id);
      // 清理涉及该刚体的接触对
      for (const key of [...this._contactPairs.keys()]) {
        if (key === `${id}` || key.startsWith(`${id}|`) || key.endsWith(`|${id}`)) {
          this._contactPairs.delete(key);
        }
      }
      this._collisionEvents = [...this._contactPairs.values()];
    }
  }

  getBodyState(id: string): SimBodyState | null {
    const body = this._bodies.get(id);
    if (!body) return null;

    const t = body.translation();
    const r = body.rotation();
    const lv = body.linvel();
    const av = body.angvel();

    return {
      position: new THREE.Vector3(t.x, t.y, t.z),
      rotation: new THREE.Quaternion(r.x, r.y, r.z, r.w),
      linearVelocity: new THREE.Vector3(lv.x, lv.y, lv.z),
      angularVelocity: new THREE.Vector3(av.x, av.y, av.z),
    };
  }

  setBodyPosition(id: string, pos: THREE.Vector3): void {
    const body = this._bodies.get(id);
    if (!body) return;
    body.setNextKinematicTranslation({ x: pos.x, y: pos.y, z: pos.z });
  }

  applyForce(id: string, force: THREE.Vector3, point?: THREE.Vector3): void {
    const body = this._bodies.get(id);
    if (!body || body.bodyType() !== RAPIER.RigidBodyType.Dynamic) return;
    if (point) {
      body.addForceAtPoint(
        { x: force.x, y: force.y, z: force.z },
        { x: point.x, y: point.y, z: point.z },
        true
      );
    } else {
      body.addForce({ x: force.x, y: force.y, z: force.z }, true);
    }
  }

  applyImpulse(id: string, impulse: THREE.Vector3, point?: THREE.Vector3): void {
    const body = this._bodies.get(id);
    if (!body || body.bodyType() !== RAPIER.RigidBodyType.Dynamic) return;
    if (point) {
      body.applyImpulseAtPoint(
        { x: impulse.x, y: impulse.y, z: impulse.z },
        { x: point.x, y: point.y, z: point.z },
        true
      );
    } else {
      body.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
    }
  }

  // ===== 关节管理 =====

  createJoint(def: SimJointDef): void {
    if (!this._world) return;
    const bodyA = this._bodies.get(def.bodyA);
    const bodyB = this._bodies.get(def.bodyB);
    if (!bodyA || !bodyB) return;

    const anchorA = def.anchorA ?? new THREE.Vector3();
    const anchorB = def.anchorB ?? new THREE.Vector3();
    const axis = def.axis ?? new THREE.Vector3(0, 1, 0);

    let joint: RAPIER.ImpulseJoint | null = null;
    const worldAny = this._world as any;
    const JointDataAny = RAPIER.JointData as any;

    switch (def.type) {
      case 'revolute': {
        const params = JointDataAny.revolute(
          { x: anchorA.x, y: anchorA.y, z: anchorA.z },
          { x: anchorB.x, y: anchorB.y, z: anchorB.z },
          { x: axis.x, y: axis.y, z: axis.z }
        );
        joint = worldAny.createImpulseJoint(params, bodyA, bodyB, true);
        break;
      }
      case 'prismatic': {
        const params = JointDataAny.prismatic(
          { x: anchorA.x, y: anchorA.y, z: anchorA.z },
          { x: anchorB.x, y: anchorB.y, z: anchorB.z },
          { x: axis.x, y: axis.y, z: axis.z }
        );
        joint = worldAny.createImpulseJoint(params, bodyA, bodyB, true);
        break;
      }
      case 'fixed': {
        const params = JointDataAny.fixed(
          { x: anchorA.x, y: anchorA.y, z: anchorA.z },
          { w: 1, x: 0, y: 0, z: 0 },
          { x: anchorB.x, y: anchorB.y, z: anchorB.z },
          { w: 1, x: 0, y: 0, z: 0 }
        );
        joint = worldAny.createImpulseJoint(params, bodyA, bodyB, true);
        break;
      }
      case 'spherical': {
        const params = JointDataAny.spherical(
          { x: anchorA.x, y: anchorA.y, z: anchorA.z },
          { x: anchorB.x, y: anchorB.y, z: anchorB.z }
        );
        joint = worldAny.createImpulseJoint(params, bodyA, bodyB, true);
        break;
      }
    }

    if (joint) {
      const meta: JointMeta = {
        joint,
        type: def.type,
        bodyA,
        bodyB,
        localAxis: (def.axis ?? new THREE.Vector3(0, 1, 0)).clone().normalize(),
        motorStiffness: 300,
        motorDamping: 30,
      };
      // revolute / prismatic 启用位置马达：内置引擎从此真正具备「关节伺服」能力
      if (def.type === 'revolute' || def.type === 'prismatic') {
        try {
          const uj = joint as unknown as RAPIER.UnitImpulseJoint;
          uj.configureMotorModel(RAPIER.MotorModel.AccelerationBased);
          uj.setMotorMaxForce(1e6);
          // 初始目标 = 当前位形（0 角度 / 0 位移），避免关节在重力下瞬间甩动
          uj.configureMotorPosition(0, meta.motorStiffness, meta.motorDamping);
        } catch {
          // 极少数 Rapier 构建未暴露 motor API 时静默降级为被动约束
        }
      }
      this._joints.set(def.id, meta);
    }
  }

  setJointTarget(jointId: string, target: number): void {
    const meta = this._joints.get(jointId);
    if (!meta) return;
    if (meta.type !== 'revolute' && meta.type !== 'prismatic') return;
    try {
      const uj = meta.joint as unknown as RAPIER.UnitImpulseJoint;
      // 契约单位：revolute 角为度、prismatic 位移为米
      const targetNative = meta.type === 'revolute' ? target * DEG2RAD : target;
      uj.configureMotorPosition(targetNative, meta.motorStiffness, meta.motorDamping);
    } catch {
      // 马达不可用时静默（关节保持被动约束）
    }
  }

  getJointPosition(jointId: string): number {
    const meta = this._joints.get(jointId);
    if (!meta || !this._world) return 0;
    const qA = meta.bodyA.rotation();
    const qB = meta.bodyB.rotation();
    const pA = meta.bodyA.translation();
    const pB = meta.bodyB.translation();
    if (meta.type === 'revolute') {
      // 相对旋转 = B 相对 A 绕关节轴的转动，提取带符号角度（弧度 → 度）
      const qRel = new THREE.Quaternion(qA.x, qA.y, qA.z, qA.w)
        .invert()
        .multiply(new THREE.Quaternion(qB.x, qB.y, qB.z, qB.w));
      const v = new THREE.Vector3(qRel.x, qRel.y, qRel.z);
      const sinHalf = v.length();
      const angle = 2 * Math.atan2(sinHalf, qRel.w); // [0, π]
      const sign = v.dot(meta.localAxis) >= 0 ? 1 : -1;
      return sign * angle * RAD2DEG;
    }
    if (meta.type === 'prismatic') {
      const worldAxis = meta.localAxis.clone().applyQuaternion(
        new THREE.Quaternion(qA.x, qA.y, qA.z, qA.w),
      );
      const rel = new THREE.Vector3(pB.x - pA.x, pB.y - pA.y, pB.z - pA.z);
      return rel.dot(worldAxis); // 米
    }
    return 0;
  }

  getJointVelocity(jointId: string): number {
    const meta = this._joints.get(jointId);
    if (!meta || !this._world) return 0;
    const qA = meta.bodyA.rotation();
    const avA = meta.bodyA.angvel();
    const avB = meta.bodyB.angvel();
    const lvA = meta.bodyA.linvel();
    const lvB = meta.bodyB.linvel();
    const worldAxis = meta.localAxis.clone().applyQuaternion(
      new THREE.Quaternion(qA.x, qA.y, qA.z, qA.w),
    );
    if (meta.type === 'revolute') {
      const rel = new THREE.Vector3(avB.x - avA.x, avB.y - avA.y, avB.z - avA.z);
      return rel.dot(worldAxis) * RAD2DEG; // deg/s
    }
    if (meta.type === 'prismatic') {
      const rel = new THREE.Vector3(lvB.x - lvA.x, lvB.y - lvA.y, lvB.z - lvA.z);
      return rel.dot(worldAxis); // m/s
    }
    return 0;
  }

  // ===== 仿真步进 =====

  step(dt: number): void {
    if (!this._world || !this._eventQueue) return;

    this._world.timestep = dt;
    this._world.step(this._eventQueue);

    // 维护当前接触对：started 加入 / ended 移除
    // （此前只保留最后一步的 started 事件，GUI 5Hz 轮询几乎永远查不到）
    this._eventQueue.drainCollisionEvents((handle1, handle2, started) => {
      const collider1 = this._world!.getCollider(handle1);
      const collider2 = this._world!.getCollider(handle2);
      if (!collider1 || !collider2) return;

      // 通过 collider 找 body id
      let bodyA = '';
      let bodyB = '';
      this._colliders.forEach((c, id) => {
        if (c.handle === handle1) bodyA = id;
        if (c.handle === handle2) bodyB = id;
      });

      const key = bodyA < bodyB ? `${bodyA}|${bodyB}` : `${bodyB}|${bodyA}`;
      if (started && bodyA && bodyB) {
        this._contactPairs.set(key, {
          bodyA,
          bodyB,
          normal: new THREE.Vector3(0, 1, 0),
          depth: 0,
        });
      } else if (!started) {
        this._contactPairs.delete(key);
      }
    });

    this._collisionEvents = [...this._contactPairs.values()];
  }

  getCollisionEvents(): SimCollisionEvent[] {
    return this._collisionEvents;
  }

  setGravity(gravity: THREE.Vector3): void {
    this._gravity.copy(gravity);
    if (this._world) {
      this._world.gravity = { x: gravity.x, y: gravity.y, z: gravity.z };
    }
  }

  getGravity(): THREE.Vector3 {
    return this._gravity.clone();
  }

  getBodyCount(): number {
    return this._bodies.size;
  }

  getJointCount(): number {
    return this._joints.size;
  }
}

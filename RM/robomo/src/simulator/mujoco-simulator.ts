// ============================================================
// MuJoCo WASM 仿真器适配器（@mujoco/mujoco 官方绑定，v3.12+）
// ------------------------------------------------------------
// 架构：
//   - 机器人模型：loadModelFromXML(MJCF) → 真实 mj_step 物理积分，
//     关节驱动用 PD（有力矩执行器走 ctrl，否则走 qfrc_applied）；
//   - 场景动态物体（运行时 createBody）：MuJoCo 模型式仿真不支持
//     运行时改结构，保持轻量运动学兜底（重力 + 地面反弹）；
//   - WASM 加载失败时自动降级为存根模式，UI 不崩。
// ============================================================

import * as THREE from 'three';
import type {
  ISimulator,
  SimulatorType,
  SimBodyDef,
  SimBodyState,
  SimJointDef,
  SimCollisionEvent,
} from './simulator-adapter';

/** mjtObj.mjOBJ_JOINT（MuJoCo 枚举值） */
const MJ_OBJ_JOINT = 3;
/** mjtJoint：free=0, ball=1, slide=2, hinge=3 */
const MJ_JNT_HINGE = 3;
const MJ_JNT_SLIDE = 2;
/** mjtTrn：joint=0 */
const MJ_TRN_JOINT = 0;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** 关节索引：qpos/qvel 在 data 向量中的地址 */
interface JointIndex {
  name: string;
  id: number;
  type: number;
  qposadr: number;
  dofadr: number;
}

export class MuJoCoSimulator implements ISimulator {
  readonly type: SimulatorType = 'mujoco';

  private _initialized = false;
  private _degraded = false; // WASM 加载失败 → 存根模式
  private _mj: any = null; // MuJoCo module
  private _model: any = null; // mjModel
  private _data: any = null; // mjData

  private _simTime = 0;
  private _jointIndex = new Map<string, JointIndex>();
  /** joint name → actuator id（-1 = 无执行器，走 qfrc_applied） */
  private _actuatorOfJoint = new Map<string, number>();
  /** joint name → 自适应 PD 增益（按关节对角惯量标定，保证数值稳定） */
  private _gains = new Map<string, { kp: number; kd: number }>();
  /** MJ body name → free joint qposadr（场景动态物体，qpos 布局 [x y z qw qx qy qz]） */
  private _freeBodyIndex = new Map<string, { qposadr: number; dofadr: number; bodyId: number }>();
  /** 当前抓取的物体（PD 弹簧吸附到末端执行器） */
  private _grasped: { bodyName: string; qposadr: number; dofadr: number; mass: number } | null = null;
  /** 末端执行器 body id（MJCF 中的 'end_effector'） */
  private _eeBodyId = -1;

  // 运行时关节目标（模型内匹配同名关节 + 存根兜底共用）
  private _joints = new Map<string, { position: number; velocity: number; target: number }>();
  // 场景动态物体轻量兜底（模型式仿真不覆盖）
  private _bodies = new Map<string, SimBodyState>();
  private _bodyDefs = new Map<string, SimBodyDef>();
  private _gravity = new THREE.Vector3(0, -9.81, 0);
  private _collisionEvents: SimCollisionEvent[] = [];

  async init(): Promise<void> {
    if (this._initialized) return;

    try {
      const { default: loadMujoco } = await import('@mujoco/mujoco');
      const options: { locateFile?: (f: string) => string } = {};
      if (typeof window !== 'undefined') {
        // 浏览器环境：用 Vite ?url 资产定位 wasm（该模块仅 Vite 构建可用）
        try {
          const m = await import('./mujoco-wasm-url');
          options.locateFile = () => (m as { default: string }).default;
        } catch {
          // 构建环境无 ?url 支持 → 依赖 emscripten 默认定位
        }
      }
      this._mj = await loadMujoco(options);
    } catch (err) {
      console.warn('[MuJoCo] WASM 初始化失败，降级为存根模式:', err);
      this._degraded = true;
    }

    if (!this._model) {
      this._model = { nbody: 0, njnt: 0, ngeom: 0 };
      this._data = null;
    }
    this._initialized = true;
  }

  dispose(): void {
    try {
      if (!this._degraded && this._data && typeof this._data.delete === 'function') this._data.delete();
      if (!this._degraded && this._model && typeof this._model.delete === 'function') this._model.delete();
    } catch { /* emscripten 句柄可能已失效 */ }
    this._bodies.clear();
    this._joints.clear();
    this._bodyDefs.clear();
    this._jointIndex.clear();
    this._actuatorOfJoint.clear();
    this._freeBodyIndex.clear();
    this._grasped = null;
    this._eeBodyId = -1;
    this._mj = null;
    this._model = null;
    this._data = null;
    this._initialized = false;
  }

  isInitialized(): boolean {
    return this._initialized;
  }

  /** 是否运行在真实 MuJoCo 物理上（而非降级存根） */
  isRealPhysics(): boolean {
    return this._initialized && !this._degraded && !!this._data;
  }

  /**
   * 从 MJCF XML 字符串加载模型（mj_compile / from_xml_string）
   * MuJoCo 相比 Rapier 的核心优势：完整的机器人模型（关节树/执行器/接触）
   *
   * 单位约定：无论 XML 是否声明 angle="degree"（该选项只影响 XML 解析），
   * MuJoCo 内部 qpos/qvel 恒为弧度。本适配器对外统一「度」：
   * setJointTarget 收角度、getJointPosition/Velocity 返回角度，内部自行换算。
   */
  async loadModelFromXML(xml: string): Promise<void> {
    await this.init();
    if (this._degraded || !this._mj) {
      console.debug('[MuJoCo] loadModelFromXML（存根模式）', xml.length, 'bytes');
      return;
    }

    try {
      // 释放旧模型
      if (this._data && typeof this._data.delete === 'function') this._data.delete();
      if (this._model && typeof this._model.delete === 'function') this._model.delete();
      this._jointIndex.clear();
      this._actuatorOfJoint.clear();
      this._gains.clear();
      this._freeBodyIndex.clear();
      this._grasped = null;
      this._eeBodyId = -1;

      const model = this._mj.from_xml_string(xml); // 编译失败会抛异常
      const data = new this._mj.MjData(model);
      this._model = model;
      this._data = data;
      this._simTime = 0;

      // 建关节索引（qposadr / dofadr）
      // 注意：@mujoco/mujoco 的 model/data 数组是 TypedArray（下标访问），
      // 仅 data.contact（MjContactVec）等少数容器是 embind 对象（.get(i)）
      for (let j = 0; j < model.njnt; j++) {
        const name = this._mj.mj_id2name(model, MJ_OBJ_JOINT, j);
        if (!name) continue;
        this._jointIndex.set(name, {
          name,
          id: j,
          type: model.jnt_type[j],
          qposadr: model.jnt_qposadr[j],
          dofadr: model.jnt_dofadr[j],
        });
        this._joints.set(name, { position: 0, velocity: 0, target: 0 });
      }

      // 执行器 → 关节映射（trntype=joint 的执行器）
      for (let a = 0; a < model.nu; a++) {
        if (model.actuator_trntype[a] !== MJ_TRN_JOINT) continue;
        const jid = model.actuator_trnid[2 * a]; // trnid[a][0] = joint id
        for (const [name, idx] of this._jointIndex) {
          if (idx.id === jid) {
            this._actuatorOfJoint.set(name, a);
            break;
          }
        }
      }

      // 应用当前重力设置 + 计算自适应 PD 增益
      this._applyGravityToModel();
      this._computeGains();

      // free joint 索引（场景动态物体）：jnt_bodyid → body 名，qposadr 指向 7 自由度位姿
      for (let j = 0; j < model.njnt; j++) {
        if (model.jnt_type[j] !== 0) continue; // 0 = mjJNT_FREE
        const bodyId = model.jnt_bodyid[j];
        const bodyName = this._mj.mj_id2name(model, 1, bodyId); // 1 = mjOBJ_BODY
        if (!bodyName) continue;
        this._freeBodyIndex.set(bodyName, {
          qposadr: model.jnt_qposadr[j],
          dofadr: model.jnt_dofadr[j],
          bodyId,
        });
      }

      // 末端执行器 body（抓取吸附锚点）
      try {
        const eeId = this._mj.mj_name2id(model, 1, 'end_effector');
        if (typeof eeId === 'number' && eeId >= 0) this._eeBodyId = eeId;
      } catch { /* mj_name2id 不可用则无抓取锚点 */ }

      console.debug(
        `[MuJoCo] 模型已加载: njnt=${model.njnt} nu=${model.nu} nq=${model.nq} freeBodies=${this._freeBodyIndex.size} dt=${model.opt.timestep}`,
      );
    } catch (err) {
      console.error('[MuJoCo] MJCF 编译失败:', err);
      throw err;
    }
  }

  // ===== 物体管理（场景动态物体，轻量兜底） =====

  createBody(def: SimBodyDef): void {
    this._bodyDefs.set(def.id, def);
    this._bodies.set(def.id, {
      position: def.position.clone(),
      rotation: new THREE.Quaternion(),
      linearVelocity: new THREE.Vector3(),
      angularVelocity: new THREE.Vector3(),
    });
  }

  removeBody(id: string): void {
    this._bodies.delete(id);
    this._bodyDefs.delete(id);
  }

  /**
   * 读取物体状态。模型模式下 id 为 MJ body 名（free joint 物体），从 data.qpos
   * 读 7 自由度位姿并做 Z-up → Y-up 转换；否则回退到运行时兜底 map。
   */
  getBodyState(id: string): SimBodyState | null {
    if (this.isRealPhysics()) {
      const free = this._freeBodyIndex.get(id);
      if (free) {
        const q = this._data.qpos;
        const a = free.qposadr;
        // MuJoCo Z-up → robomo Y-up：(x, y, z)_mj → (x, z, -y)_yup
        const position = new THREE.Vector3(q[a], q[a + 2], -q[a + 1]);
        // 四元数共轭旋转：q_yup = qA⁻¹ ⊗ q_mj ⊗ qA，qA = 绕 X +90°（两坐标系转换旋转）
        const qmj = new THREE.Quaternion(q[a + 4], q[a + 5], q[a + 6], q[a + 3]); // (x,y,z,w)
        const qA = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
        const rotation = qA.clone().invert().multiply(qmj).multiply(qA);
        // 线速度：qvel free 布局 [vx vy vz wx wy wz]（世界系）
        const v = this._data.qvel;
        const d = free.dofadr;
        const linearVelocity = new THREE.Vector3(v[d], v[d + 2], -v[d + 1]);
        return { position, rotation, linearVelocity };
      }
    }
    const state = this._bodies.get(id);
    return state ? { ...state } : null;
  }

  /** 模型中的 free body 名列表（场景动态物体） */
  getFreeBodyNames(): string[] {
    return [...this._freeBodyIndex.keys()];
  }

  // ===== 抓取（PD 弹簧把物体吸附到末端执行器） =====

  /** 抓取物体：每子步对物体施加朝向末端的临界阻尼弹簧力。成功返回 true */
  graspBody(bodyName: string): boolean {
    if (!this.isRealPhysics() || this._eeBodyId < 0) return false;
    if (this._grasped) return this._grasped.bodyName === bodyName;
    const free = this._freeBodyIndex.get(bodyName);
    if (!free) return false;
    let mass = 0.5;
    try {
      const m = this._model.body_mass[free.bodyId];
      if (m > 1e-6) mass = m;
    } catch { /* 读不到用兜底质量 */ }
    this._grasped = { bodyName, qposadr: free.qposadr, dofadr: free.dofadr, mass };
    return true;
  }

  releaseBody(): void {
    // 清掉残留在 qfrc_applied 上的吸附力（该数组跨步持久）
    if (this._grasped && this.isRealPhysics()) {
      const d = this._grasped.dofadr;
      for (let i = 0; i < 6; i++) this._data.qfrc_applied[d + i] = 0;
    }
    this._grasped = null;
  }

  getGraspedBody(): string | null {
    return this._grasped?.bodyName ?? null;
  }

  /** 读取任意 body 的世界位置（Y-up），仅真实物理模式 */
  getLinkPosition(bodyName: string): THREE.Vector3 | null {
    if (!this.isRealPhysics()) return null;
    try {
      let bid: number;
      if (bodyName === 'end_effector' && this._eeBodyId >= 0) bid = this._eeBodyId;
      else {
        bid = this._mj.mj_name2id(this._model, 1, bodyName);
        if (typeof bid !== 'number' || bid < 0) return null;
      }
      const p = this._data.xpos; // [x,y,z] per body，MuJoCo Z-up
      return new THREE.Vector3(p[3 * bid], p[3 * bid + 2], -p[3 * bid + 1]);
    } catch {
      return null;
    }
  }

  setBodyPosition(id: string, pos: THREE.Vector3): void {
    const state = this._bodies.get(id);
    if (state) state.position.copy(pos);
  }

  applyForce(id: string, force: THREE.Vector3, point?: THREE.Vector3): void {
    // 存根兜底：转为速度增量（真实场景物体走 Rapier 仿真器）
    const def = this._bodyDefs.get(id);
    const state = this._bodies.get(id);
    if (!def || !state || def.type !== 'dynamic') return;
    const mass = def.mass ?? 1;
    state.linearVelocity!.addScaledVector(force, 1 / mass);
  }

  applyImpulse(id: string, impulse: THREE.Vector3, _point?: THREE.Vector3): void {
    this.applyForce(id, impulse);
  }

  // ===== 关节管理 =====

  createJoint(def: SimJointDef): void {
    this._joints.set(def.id, { position: 0, velocity: 0, target: 0 });
  }

  setJointTarget(jointId: string, target: number): void {
    const joint = this._joints.get(jointId);
    if (joint) joint.target = target;
  }

  getJointPosition(jointId: string): number {
    // 模型优先：从 data.qpos 读（弧度）→ 对外返回度
    if (this.isRealPhysics()) {
      const idx = this._jointIndex.get(jointId);
      if (idx) return this._data.qpos[idx.qposadr] * RAD2DEG;
    }
    return this._joints.get(jointId)?.position ?? 0;
  }

  getJointVelocity(jointId: string): number {
    if (this.isRealPhysics()) {
      const idx = this._jointIndex.get(jointId);
      if (idx) return this._data.qvel[idx.dofadr] * RAD2DEG;
    }
    return this._joints.get(jointId)?.velocity ?? 0;
  }

  // ===== 仿真步进 =====

  step(dt: number): void {
    if (!this._initialized) return;

    // —— 1. 机器人模型：真实 mj_step（固定步长子步进） ——
    if (this.isRealPhysics()) {
      const model = this._model;
      const data = this._data;
      const h = model.opt.timestep;

      // 固定步长子步进到目标时刻（PD 必须在每个子步内更新——
      // 恒力矩跨多子步会在轻惯量关节上一帧甩飞，探针已复现）
      let remaining = dt;
      // 防御：单帧最多 50 子步（避免 dt 极小导致卡死）
      let guard = 50;
      while (remaining > 1e-9 && guard-- > 0) {
        this._jointIndex.forEach((idx, name) => {
          if (idx.type !== MJ_JNT_HINGE && idx.type !== MJ_JNT_SLIDE) return;
          const joint = this._joints.get(name);
          if (!joint) return;
          const qpos = data.qpos[idx.qposadr];
          const qvel = data.qvel[idx.dofadr];
          joint.position = qpos * RAD2DEG;
          joint.velocity = qvel * RAD2DEG;

          const gains = this._gains.get(name) ?? { kp: 1, kd: 0.1 };
          // 目标为度，qpos/qvel 为 MuJoCo 内部弧度 → 统一换算到弧度域计算力矩
          const targetRad = joint.target * DEG2RAD;
          const tau = gains.kp * (targetRad - qpos) - gains.kd * qvel;

          const actuatorId = this._actuatorOfJoint.get(name);
          if (actuatorId !== undefined && actuatorId >= 0) {
            // 有执行器：走 ctrl，并钳位到 ctrlrange
            let ctrl = tau;
            try {
              const lo = model.actuator_ctrlrange[2 * actuatorId];
              const hi = model.actuator_ctrlrange[2 * actuatorId + 1];
              ctrl = Math.max(lo, Math.min(hi, ctrl));
            } catch { /* ctrlrange 不可读则不钳位 */ }
            data.ctrl[actuatorId] = ctrl;
          } else {
            // 无执行器：直接加关节力矩
            data.qfrc_applied[idx.dofadr] = tau;
          }
        });

        // 抓取吸附：临界阻尼弹簧把物体拉向末端执行器（力限幅防爆炸）
        if (this._grasped && this._eeBodyId >= 0) {
          const g = this._grasped;
          const a = g.qposadr;
          const d = g.dofadr;
          const eeX = data.xpos[3 * this._eeBodyId];
          const eeY = data.xpos[3 * this._eeBodyId + 1];
          const eeZ = data.xpos[3 * this._eeBodyId + 2];
          // 位置误差（MuJoCo Z-up 世界系）与线速度（free joint 线速度为世界系）
          const ex = eeX - data.qpos[a];
          const ey = eeY - data.qpos[a + 1];
          const ez = eeZ - data.qpos[a + 2];
          const vx = data.qvel[d];
          const vy = data.qvel[d + 1];
          const vz = data.qvel[d + 2];
          // kp=300 1/s²、kd=2√kp 临界阻尼；加速度限幅 80 m/s²（重力 sag ≈ g/kp ≈ 3.3cm）
          const kpA = 300, kdA = 2 * Math.sqrt(kpA), maxA = 80;
          const clampAcc = (acc: number) => Math.max(-maxA, Math.min(maxA, acc));
          data.qfrc_applied[d] = g.mass * clampAcc(kpA * ex - kdA * vx);
          data.qfrc_applied[d + 1] = g.mass * clampAcc(kpA * ey - kdA * vy);
          data.qfrc_applied[d + 2] = g.mass * clampAcc(kpA * ez - kdA * vz - 9.81); // 内置重力补偿
          // 角速度阻尼（free joint 角速度为体坐标系，直接阻尼即可，无方向偏置）
          const kw = g.mass * 12;
          const maxTau = g.mass * 20;
          for (let i = 3; i < 6; i++) {
            const w = data.qvel[d + i];
            data.qfrc_applied[d + i] = Math.max(-maxTau, Math.min(maxTau, -kw * w));
          }
        }

        this._mj.mj_step(model, data);
        this._simTime += h;
        remaining -= h;
      }

      // 接触事件
      this._collectCollisions();
    }

    // —— 2. 场景动态物体：轻量兜底（重力 + 地面反弹） ——
    this._bodies.forEach((state, id) => {
      const def = this._bodyDefs.get(id);
      if (def?.type !== 'dynamic') return;
      state.linearVelocity!.y += this._gravity.y * dt;
      state.position.y += state.linearVelocity!.y * dt;
      if (state.position.y < 0) {
        state.position.y = 0;
        state.linearVelocity!.y = Math.abs(state.linearVelocity!.y) * 0.3;
      }
    });
  }

  /**
   * 自适应 PD 增益：kp = 0.5·M/h²，kd ≈ 临界阻尼。
   * M 取关节对角惯量（dof_invweight0 的倒数），保证 ω·dt < 1 数值稳定，
   * 探针验证：固定 kp=60 会把轻质连杆甩爆（qd 达 2774 rad/s）。
   */
  private _computeGains(): void {
    if (!this.isRealPhysics()) return;
    const h = this._model.opt.timestep;
    this._jointIndex.forEach((idx, name) => {
      if (idx.type !== MJ_JNT_HINGE && idx.type !== MJ_JNT_SLIDE) return;
      let M = 0.01;
      try {
        const iw = this._model.dof_invweight0[idx.dofadr];
        if (iw > 1e-12) M = 1 / iw;
      } catch { /* 读不到就用兜底惯量 */ }
      const kp = 0.25 * M / (h * h); // ω·h ≈ 0.5，远离半隐式欧拉稳定边界
      const kd = 2.0 * Math.sqrt(kp * M); // 临界阻尼
      this._gains.set(name, { kp, kd });
    });
  }

  /** 从 data.contacts 收集碰撞事件（best-effort） */
  private _collectCollisions(): void {
    const events: SimCollisionEvent[] = [];
    try {
      const model = this._model;
      const data = this._data;
      const ncon = data.ncon;
      const nameCache = new Map<number, string>();
      const bodyName = (bid: number): string => {
        if (!nameCache.has(bid)) nameCache.set(bid, this._mj.mj_id2name(model, 1, bid) ?? `body_${bid}`);
        return nameCache.get(bid)!;
      };
      for (let c = 0; c < Math.min(ncon, 32); c++) {
        const contact = data.contact.get(c);
        const g1 = contact.geom1;
        const g2 = contact.geom2;
        const b1 = model.geom_bodyid[g1];
        const b2 = model.geom_bodyid[g2];
        let nx = 0, ny = 0, nz = 0;
        try {
          // contact.frame 前 3 分量为接触法线（Z-up 世界系）
          nx = contact.frame[0]; ny = contact.frame[1]; nz = contact.frame[2];
        } catch { /* frame 不可读则取零向量 */ }
        events.push({
          bodyA: bodyName(b1),
          bodyB: bodyName(b2),
          normal: new THREE.Vector3(nx, -nz, ny), // Z-up → Y-up
          depth: Math.abs(contact.dist),
        });
      }
    } catch { /* 接触结构不可读则跳过 */ }
    this._collisionEvents = events;
  }

  getCollisionEvents(): SimCollisionEvent[] {
    return this._collisionEvents;
  }

  setGravity(gravity: THREE.Vector3): void {
    this._gravity.copy(gravity);
    this._applyGravityToModel();
  }

  private _applyGravityToModel(): void {
    if (!this.isRealPhysics()) return;
    try {
      const g = this._model.opt.gravity; // Float64Array，MuJoCo 为 Z-up
      // THREE.Vector3 (Y-up) → MuJoCo (Z-up)：MJ = (gx, -gz, gy)
      g[0] = this._gravity.x;
      g[1] = -this._gravity.z;
      g[2] = this._gravity.y;
    } catch { /* MjOption.gravity 不可写则忽略 */ }
  }

  getGravity(): THREE.Vector3 {
    return this._gravity.clone();
  }

  getBodyCount(): number {
    return this._bodies.size;
  }

  getJointCount(): number {
    return this.isRealPhysics() ? this._jointIndex.size : this._joints.size;
  }

  /** 当前仿真时间（模型模式） */
  get simTime(): number {
    return this._simTime;
  }
}

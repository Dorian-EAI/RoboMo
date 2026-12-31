// ============================================================
// Antara 单房选案 → RoboMo 模拟复演（room-replay.ts）
// ------------------------------------------------------------
// 输入：Antara 选案冻结后导出的 replay job（schema antara.room-replay-job.v1）：
//   同一 taskId / pkgId / candidateId、米制坐标（x 东、z 北、原点西南角）、
//   yaw 绕竖直轴（rad）、初态资产、目标资产、计划步骤顺序（可选 waypoints/yawOrder）。
// 做什么：用 RoboMo 内置物理引擎（@dimforge/rapier3d-compat）建一间同尺寸房间 →
//   初态落位 → 逐步把家具「推」到计划目标 → 每一步从物理体回读观测位姿 →
//   终态独立复检 → 出同 taskId 回执。
// ⛔ 只跑模拟：不接真机、不伪造下发。deviceDispatched 恒为 false。
// ⛔ 观测来自物理体状态（回读），不是「目标位姿 + 噪声」。
// ⛔ 中断演练（interruptAtStep）：冻结在已执行步，outcome=interrupted，completed=false。
// 坐标契约：Antara 世界坐标 (x, y_up, z) 直接映射 Rapier (x, y, z)；
//   绕 +Y 旋转 a 的向量 (x,z) → (x cos a + z sin a, -x sin a + z cos a)，
//   与 Antara「朝向 = (sin yaw, cos yaw)」及 furniture_ir.aabb 口径一致。
// 运动语义：yawOrder ∈ rotate-first / rotate-last / rotate-at-via（与计划一致）；
//   家具是刚体盒（质量取资产 mass），靠速度/角速度驱动（不瞬移）；
//   地毯类（textile）collider 设为 sensor —— 与 Antara「织物可被压过/拖过」语义一致。
// ============================================================
import RAPIER from '@dimforge/rapier3d-compat';

export const REPLAY_JOB_SCHEMA = 'antara.room-replay-job.v1';
export const REPLAY_RECEIPT_SCHEMA = 'robomo.room-replay-receipt.v1';

export interface ReplayPose { x: number; z: number; yaw: number }
export interface ReplayFootprint { width: number; depth: number; height: number }
export interface ReplayAsset {
  id: string;
  name?: string;
  category?: string;
  footprint: ReplayFootprint;
  mass?: number;
  movable: boolean;
  pose: ReplayPose;
}
export interface ReplayWaypoint { x: number; z: number; rotateHere?: boolean }
export type YawOrder = 'rotate-first' | 'rotate-last' | 'rotate-at-via';
export interface ReplayStep {
  assetId: string;
  from: ReplayPose;
  to: ReplayPose;
  /** 途经点（不含终点；rotateHere 标记 rotate-at-via 的旋转点）；缺省直达 to */
  waypoints?: ReplayWaypoint[];
  yawOrder?: YawOrder;
}
export interface ReplayJob {
  schema: string;
  taskId: string;
  pkgId?: string | null;
  candidateId?: string | null;
  mode?: string | null;
  coordinateContract?: string;
  room: {
    id?: string; width: number; depth: number; ceilingHeight?: number;
    openings?: Array<{ id?: string; type?: string; wall: string; center: number; width: number; height?: number; sill?: number }>;
    fixedZones?: Array<{ id?: string; label?: string; rect: { x0: number; z0: number; x1: number; z1: number } }>;
  };
  baseAssets: ReplayAsset[];
  targetAssets: ReplayAsset[];
  steps: ReplayStep[];
}

export interface ReplayOptions {
  /** 物理步长（秒） */
  dt?: number;
  /** 单步最大 ticks（超时判 timeout） */
  maxTicksPerStep?: number;
  /** 平移速度上限（m/s） */
  moveSpeed?: number;
  /** 角速度上限（rad/s） */
  yawSpeed?: number;
  /** 终态到位容差（米 / 度） */
  posTolM?: number;
  yawTolDeg?: number;
  /** 中断注入：完成第 k 步后停住（1 起）；缺省 null = 不注入 */
  interruptAtStep?: number | null;
  /** 轨迹采样：每 k 个物理 tick 记录一次全部资产的观测位姿（成片渲染用）；缺省关闭 */
  traceEvery?: number;
}

export interface ObservedPose extends ReplayPose { id: string; y: number; movable: boolean }
export interface TraceFrame {
  tick: number;
  poses: Array<{ id: string; x: number; z: number; yaw: number }>;
}

export type StepResult = 'ok' | 'blocked' | 'timeout' | 'drift';
export interface ReplayStepEvent {
  kind: 'step_start' | 'step_progress' | 'step_settled' | 'step_result';
  index: number;
  assetId: string;
  tick: number;
  observed?: ReplayPose;
  result?: StepResult;
  detail?: string;
}

export interface RecheckResult {
  ok: boolean;
  movedMaxPosM: number;
  movedMaxYawDeg: number;
  fixedUnchanged: boolean;
  fixedMaxDriftM: number;
  boundsOk: boolean;
  mismatches: Array<{ assetId: string; kind: string; detail: string }>;
}

export interface ReplayReceipt {
  schema: typeof REPLAY_RECEIPT_SCHEMA;
  taskId: string;
  pkgId: string | null;
  candidateId: string | null;
  mode: string | null;
  simulated: true;
  deviceDispatched: false;
  engine: {
    name: '@dimforge/rapier3d-compat';
    gravity: [number, number, number];
    dt: number;
    order: 'plan-order';
    textileColliders: 'sensor';
  };
  coordinateContract: string;
  roundTrip: { maxPosM: number; maxYawDeg: number; ok: boolean };
  expected: { steps: number; assetOrder: string[] };
  executedStepCount: number;
  completed: boolean;
  outcome: 'completed' | 'interrupted' | 'blocked';
  interruptedAtStep: number | null;
  events: ReplayStepEvent[];
  observedFinal: ObservedPose[];
  recheck: RecheckResult;
  /** 仅当 options.traceEvery 给出时存在：逐采样 tick 的观测位姿（来自物理体回读） */
  trace?: TraceFrame[];
}

const TAU = Math.PI * 2;
const normYaw = (a: number): number => {
  let v = a % TAU;
  if (v > Math.PI) v -= TAU;
  if (v <= -Math.PI) v += TAU;
  return v;
};
const yawDiffDeg = (a: number, b: number): number => Math.abs(normYaw(a - b)) * 180 / Math.PI;

function quatFromYaw(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}
function yawFromQuat(q: { x: number; y: number; z: number; w: number }): number {
  // 绕 +Y 的旋转：yaw = atan2(2(wy + xz), 1 - 2(y² + z²))
  return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
}

interface BodyEntry {
  asset: ReplayAsset;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

export async function runRoomReplay(job: ReplayJob, options: ReplayOptions = {}): Promise<ReplayReceipt> {
  if (!job || job.schema !== REPLAY_JOB_SCHEMA) throw new Error(`不支持的 replay job schema：${job && job.schema}`);
  if (!job.taskId) throw new Error('replay job 缺 taskId');
  const { width: W, depth: D } = job.room;
  if (!(W > 0) || !(D > 0)) throw new Error('房间尺寸无效');
  if (!Array.isArray(job.baseAssets) || !Array.isArray(job.steps)) throw new Error('job 缺 baseAssets / steps');

  const dt = options.dt ?? 1 / 60;
  const maxTicksPerStep = options.maxTicksPerStep ?? 60 * 40;
  const moveSpeed = options.moveSpeed ?? 0.6;
  const yawSpeed = options.yawSpeed ?? 1.2;
  const posTolM = options.posTolM ?? 0.02;
  const yawTolDeg = options.yawTolDeg ?? 1.0;
  const interruptAtStep = Number.isInteger(options.interruptAtStep) && (options.interruptAtStep as number) > 0
    ? (options.interruptAtStep as number) : null;

  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = dt;

  const events: ReplayStepEvent[] = [];
  let tick = 0;
  let traceCb: (() => void) | null = null;
  const stepOnce = () => { world.step(); tick++; if (traceCb) traceCb(); };

  // ---- 房间壳体：地面 + 四面墙（静态） ----
  const shell = (hx: number, hy: number, hz: number, x: number, y: number, z: number) => {
    const rb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
    const cd = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.6).setRestitution(0);
    world.createCollider(cd, rb);
  };
  const wallT = 0.1, wallH = 2.4;
  shell(W / 2 + 0.5, 0.05, D / 2 + 0.5, W / 2, -0.05, D / 2);
  shell((W + 2 * wallT) / 2, wallH / 2, wallT / 2, W / 2, wallH / 2, -wallT / 2);
  shell((W + 2 * wallT) / 2, wallH / 2, wallT / 2, W / 2, wallH / 2, D + wallT / 2);
  shell(wallT / 2, wallH / 2, D / 2, -wallT / 2, wallH / 2, D / 2);
  shell(wallT / 2, wallH / 2, D / 2, W + wallT / 2, wallH / 2, D / 2);

  // ---- 家具刚体：固定件静态，可移动件动态（只允许绕 Y 轴转动）；地毯 = sensor ----
  const entries = new Map<string, BodyEntry>();
  for (const a of job.baseAssets) {
    const fp = a.footprint;
    const rbDesc = (a.movable ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed())
      .setTranslation(a.pose.x, fp.height / 2, a.pose.z)
      .setRotation(quatFromYaw(a.pose.yaw))
      .setLinearDamping(0.6)
      .setAngularDamping(0.6);
    const rb = world.createRigidBody(rbDesc);
    if (a.movable) rb.setEnabledRotations(false, true, false, true);
    const textile = a.category === 'textile';
    const cd = RAPIER.ColliderDesc.cuboid(fp.width / 2, fp.height / 2, fp.depth / 2)
      .setFriction(0.6)
      .setRestitution(0)
      .setMass(Math.max(0.1, a.mass ?? 10));
    if (textile) cd.setSensor(true);
    const col = world.createCollider(cd, rb);
    entries.set(a.id, { asset: a, body: rb, collider: col });
  }

  const readPose = (entry: BodyEntry): ReplayPose => {
    const t = entry.body.translation();
    const r = entry.body.rotation();
    return { x: t.x, z: t.z, yaw: normYaw(yawFromQuat(r)) };
  };
  const readY = (entry: BodyEntry): number => entry.body.translation().y;

  // 先让刚体落地坐稳
  for (let i = 0; i < 30; i++) stepOnce();

  const traceEvery = Number.isInteger(options.traceEvery) && (options.traceEvery as number) > 0
    ? (options.traceEvery as number) : 0;
  const trace: TraceFrame[] | undefined = traceEvery ? [] : undefined;
  if (traceEvery && trace) {
    traceCb = () => {
      if (tick % traceEvery !== 0) return;
      trace.push({ tick, poses: job.baseAssets.map((a) => {
        const p = readPose(entries.get(a.id)!);
        return { id: a.id, x: +p.x.toFixed(4), z: +p.z.toFixed(4), yaw: +p.yaw.toFixed(4) };
      }) });
    };
  }

  // ---- 坐标往返核对：写入初态 → 从物理体回读 ----
  let rtPos = 0, rtYaw = 0;
  for (const a of job.baseAssets) {
    const e = entries.get(a.id)!;
    const p = readPose(e);
    rtPos = Math.max(rtPos, Math.hypot(p.x - a.pose.x, p.z - a.pose.z));
    rtYaw = Math.max(rtYaw, yawDiffDeg(p.yaw, a.pose.yaw));
  }
  const roundTrip = { maxPosM: rtPos, maxYawDeg: rtYaw, ok: rtPos <= posTolM && rtYaw <= yawTolDeg };

  // ---- 运动原语（靠速度/角速度驱动，不瞬移） ----
  const rotateTo = (e: BodyEntry, targetYaw: number, budget: number, onProgress?: () => void): { ok: boolean; ticks: number } => {
    let used = 0;
    while (used < budget) {
      const cur = readPose(e);
      const dyaw = normYaw(targetYaw - cur.yaw);
      if (Math.abs(dyaw) * 180 / Math.PI <= yawTolDeg * 0.5) break;
      const w = Math.sign(dyaw) * Math.min(yawSpeed, Math.abs(dyaw) / dt);
      e.body.setLinvel({ x: 0, y: e.body.linvel().y, z: 0 }, true);
      e.body.setAngvel({ x: 0, y: w, z: 0 }, true);
      stepOnce(); used++;
      if (used % 30 === 0 && onProgress) onProgress();
    }
    e.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    const after = readPose(e);
    return { ok: yawDiffDeg(after.yaw, targetYaw) <= yawTolDeg, ticks: used };
  };

  const translateTo = (e: BodyEntry, wp: { x: number; z: number }, keepYaw: number, budget: number,
    onProgress?: () => void): { ok: boolean; ticks: number; blocked: boolean } => {
    let used = 0, stuck = 0, last = Infinity, blocked = false;
    while (used < budget) {
      const cur = readPose(e);
      const dx = wp.x - cur.x, dz = wp.z - cur.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= posTolM * 0.5) break;
      const speed = Math.min(moveSpeed, dist / dt);
      e.body.setLinvel({ x: dx / dist * speed, y: e.body.linvel().y, z: dz / dist * speed }, true);
      const dyaw = normYaw(keepYaw - cur.yaw);
      e.body.setAngvel({ x: 0, y: Math.sign(dyaw) * Math.min(yawSpeed, Math.abs(dyaw) / dt), z: 0 }, true);
      stepOnce(); used++;
      if (used % 30 === 0 && onProgress) onProgress();
      const after = readPose(e);
      const nd = Math.hypot(wp.x - after.x, wp.z - after.z);
      if (nd > last - 1e-4) stuck++; else stuck = 0;
      last = nd;
      if (stuck > 45) { blocked = true; break; }
    }
    const fin = readPose(e);
    const atWp = Math.hypot(wp.x - fin.x, wp.z - fin.z) <= posTolM;
    return { ok: atWp && !blocked, ticks: used, blocked };
  };

  // ---- 逐 step 执行（计划顺序；yawOrder 跟随计划/线路） ----
  let failedAt: number | null = null;
  let interruptedAt: number | null = null;
  let completedSteps = 0;

  for (let si = 0; si < job.steps.length; si++) {
    const step = job.steps[si];
    const e = entries.get(step.assetId);
    if (!e) {
      events.push({ kind: 'step_result', index: si, assetId: step.assetId, tick, result: 'blocked', detail: '资产不在初态清单' });
      failedAt = si; break;
    }
    if (!e.asset.movable) {
      events.push({ kind: 'step_result', index: si, assetId: step.assetId, tick, result: 'blocked', detail: '固定件不可移动' });
      failedAt = si; break;
    }
    const startObs = readPose(e);
    events.push({ kind: 'step_start', index: si, assetId: step.assetId, tick, observed: startObs });

    const wps = (step.waypoints || []).filter((w) => Math.hypot(w.x - step.to.x, w.z - step.to.z) > 1e-6);
    const route: ReplayWaypoint[] = [...wps, { x: step.to.x, z: step.to.z }];
    const yawOrder: YawOrder = step.yawOrder || 'rotate-first';
    let ticksUsed = 0;
    let phaseOk = true, blockedHit = false;
    const progress = () => {
      events.push({ kind: 'step_progress', index: si, assetId: step.assetId, tick, observed: readPose(e) });
    };
    const rot = (yaw: number) => {
      if (!phaseOk) return;
      const r = rotateTo(e, yaw, Math.max(0, maxTicksPerStep - ticksUsed), progress);
      ticksUsed += r.ticks;
      if (!r.ok) phaseOk = false;
    };
    const mov = (list: ReplayWaypoint[], keepYaw: number) => {
      for (const wp of list) {
        if (!phaseOk) break;
        const r = translateTo(e, wp, keepYaw, Math.max(0, maxTicksPerStep - ticksUsed), progress);
        ticksUsed += r.ticks;
        if (r.blocked) { blockedHit = true; phaseOk = false; break; }
        if (!r.ok) { phaseOk = false; break; }
      }
    };

    if (yawOrder === 'rotate-last') {
      mov(route, startObs.yaw);
      rot(step.to.yaw);
    } else if (yawOrder === 'rotate-at-via') {
      const vi = route.findIndex((w) => w.rotateHere === true);
      if (vi < 0) { rot(step.to.yaw); mov(route, step.to.yaw); }
      else { mov(route.slice(0, vi + 1), startObs.yaw); rot(step.to.yaw); mov(route.slice(vi + 1), step.to.yaw); }
    } else {
      rot(step.to.yaw);
      mov(route, step.to.yaw);
    }

    // 停稳、释放速度、读取终态
    e.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    e.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (let i = 0; i < 12; i++) stepOnce();
    const settled = readPose(e);
    const posErr = Math.hypot(settled.x - step.to.x, settled.z - step.to.z);
    const yawErr = yawDiffDeg(settled.yaw, step.to.yaw);
    let result: StepResult;
    if (phaseOk && posErr <= posTolM && yawErr <= yawTolDeg) result = 'ok';
    else if (blockedHit) result = 'blocked';
    else if (!phaseOk) result = ticksUsed >= maxTicksPerStep ? 'timeout' : 'blocked';
    else if (posErr <= posTolM * 2 && yawErr <= yawTolDeg * 2) result = 'drift';
    else result = 'blocked';
    events.push({ kind: 'step_settled', index: si, assetId: step.assetId, tick, observed: settled,
      detail: `posErr=${posErr.toFixed(4)}m yawErr=${yawErr.toFixed(3)}deg yawOrder=${yawOrder}` });
    events.push({ kind: 'step_result', index: si, assetId: step.assetId, tick, observed: settled, result });
    if (result === 'ok') {
      completedSteps = si + 1;
      if (interruptAtStep !== null && completedSteps >= interruptAtStep) {
        interruptedAt = si;
        break;
      }
    } else {
      failedAt = si;
      break;
    }
  }

  // ---- 终态观测（全部资产，来自物理体） ----
  const observedFinal: ObservedPose[] = job.baseAssets.map((a) => {
    const e = entries.get(a.id)!;
    const p = readPose(e);
    return { id: a.id, x: p.x, z: p.z, yaw: p.yaw, y: readY(e), movable: a.movable };
  });
  const observedById = new Map(observedFinal.map((o) => [o.id, o]));

  // ---- 独立复检：与目标资产逐件比对 + 固定件不动 + 房间边界 ----
  const mismatches: Array<{ assetId: string; kind: string; detail: string }> = [];
  let movedMaxPos = 0, movedMaxYaw = 0, fixedMaxDrift = 0;
  for (const t of job.targetAssets) {
    const o = observedById.get(t.id);
    if (!o) { mismatches.push({ assetId: t.id, kind: 'missing', detail: '终态缺该资产' }); continue; }
    const posErr = Math.hypot(o.x - t.pose.x, o.z - t.pose.z);
    const yawErr = yawDiffDeg(o.yaw, t.pose.yaw);
    if (!t.movable) {
      const base = job.baseAssets.find((b) => b.id === t.id);
      fixedMaxDrift = Math.max(fixedMaxDrift, base ? Math.hypot(o.x - base.pose.x, o.z - base.pose.z) : posErr);
      continue;
    }
    movedMaxPos = Math.max(movedMaxPos, posErr);
    movedMaxYaw = Math.max(movedMaxYaw, yawErr);
    if (posErr > posTolM || yawErr > yawTolDeg) {
      mismatches.push({ assetId: t.id, kind: 'pose', detail: `posErr=${posErr.toFixed(4)}m yawErr=${yawErr.toFixed(3)}deg` });
    }
  }
  const fixedUnchanged = fixedMaxDrift <= 1e-6;
  if (!fixedUnchanged) mismatches.push({ assetId: '*', kind: 'fixed', detail: `固定件漂移 ${fixedMaxDrift}` });
  let boundsOk = true;
  for (const o of observedFinal) {
    const a = entries.get(o.id)!.asset;
    const c = Math.abs(Math.cos(o.yaw)), s = Math.abs(Math.sin(o.yaw));
    const ex = (a.footprint.width * c + a.footprint.depth * s) / 2;
    const ez = (a.footprint.width * s + a.footprint.depth * c) / 2;
    if (o.x - ex < -1e-3 || o.x + ex > W + 1e-3 || o.z - ez < -1e-3 || o.z + ez > D + 1e-3) {
      boundsOk = false;
      mismatches.push({ assetId: o.id, kind: 'bounds', detail: '终态越出房间边界' });
    }
  }
  const completed = failedAt === null && interruptedAt === null && job.steps.length > 0
    && completedSteps === job.steps.length;
  const recheck: RecheckResult = {
    ok: completed && mismatches.length === 0,
    movedMaxPosM: movedMaxPos, movedMaxYawDeg: movedMaxYaw,
    fixedUnchanged, fixedMaxDriftM: fixedMaxDrift, boundsOk, mismatches,
  };

  const receipt: ReplayReceipt = {
    schema: REPLAY_RECEIPT_SCHEMA,
    taskId: job.taskId, pkgId: job.pkgId ?? null, candidateId: job.candidateId ?? null,
    mode: job.mode ?? null,
    simulated: true, deviceDispatched: false,
    engine: { name: '@dimforge/rapier3d-compat', gravity: [0, -9.81, 0], dt,
      order: 'plan-order', textileColliders: 'sensor' },
    coordinateContract: 'antara floor-xz-y-up / meters / radians / origin SW corner; '
      + 'rapier (x, y_up, z) 同轴直映; rotation about +Y = Antara yaw; '
      + 'facing (sin yaw, cos yaw); yawOrder 跟随计划 (rotate-first/last/at-via)',
    roundTrip,
    expected: { steps: job.steps.length, assetOrder: job.steps.map((s) => s.assetId) },
    executedStepCount: completedSteps,
    completed,
    outcome: completed ? 'completed' : (interruptedAt !== null ? 'interrupted' : 'blocked'),
    interruptedAtStep: interruptedAt !== null ? interruptedAt + 1 : null,
    events,
    observedFinal,
    recheck,
  };
  if (trace) receipt.trace = trace;
  world.free();
  return receipt;
}

/** 从 Antara room_flow 任务导出 replay job（只读任务 JSON；字段一一对齐） */
export function replayJobFromAntaraTask(task: any): ReplayJob {
  if (!task || !task.room || !task.room.ir) throw new Error('缺 Antara 任务 room.ir');
  const c = (task.candidates || []).find((x: any) => x.candidateId === task.selectedCandidateId);
  if (!c || !c.targetIr) throw new Error('任务里没有已选候选（先 selectOption）');
  const base = task.room.ir;
  const target = c.targetIr;
  const toAsset = (a: any) => ({ id: a.id, name: a.name, category: a.category,
    footprint: { width: a.footprint.width, depth: a.footprint.depth, height: a.footprint.height },
    mass: a.mass, movable: !!a.movable, pose: { x: a.pose.x, z: a.pose.z, yaw: a.pose.yaw } });
  const steps = ((c.plan && c.plan.steps) || []).map((s: any) => ({
    assetId: s.assetId,
    from: { x: s.from.x, z: s.from.z, yaw: s.from.yaw },
    to: { x: s.to.x, z: s.to.z, yaw: s.to.yaw },
    waypoints: Array.isArray(s.path)
      ? s.path.map((p: any) => ({ x: p.x, z: p.z, ...(p.rotateHere ? { rotateHere: true } : {}) })) : [],
    yawOrder: s.yawOrder || 'rotate-first',
  }));
  return {
    schema: REPLAY_JOB_SCHEMA,
    taskId: task.taskId, pkgId: task.pkgId || null, candidateId: c.candidateId,
    mode: c.mode || task.modeId || null,
    coordinateContract: 'antara floor-xz-y-up / meters / radians / origin SW corner',
    room: { id: base.room.id, width: base.room.boundary.width, depth: base.room.boundary.depth,
      ceilingHeight: base.room.boundary.ceilingHeight,
      openings: base.room.openings || [], fixedZones: base.room.fixedZones || [] },
    baseAssets: base.assets.map(toAsset),
    targetAssets: target.assets.map(toAsset),
    steps,
  };
}

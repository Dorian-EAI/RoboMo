/**
 * Rapier 物理引擎运行时冒烟测试
 * 背景：rapier3d-compat 的 await RAPIER.init() 与物理步进此前从未做运行时验证。
 * 覆盖：RapierSimulator（init/重力下落/落地静止/碰撞事件/冲量）+ physics-engine（initPhysics/stepPhysics）
 */
import { RapierSimulator } from '../../simulator/rapier-simulator';
import { initPhysics, createRigidBody, stepPhysics, getPhysicsWorld, disposePhysics } from '../physics-engine';
import * as THREE from 'three';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

// ===== 1. RapierSimulator =====
console.log('[1] RapierSimulator 运行时');
{
  const sim = new RapierSimulator();
  await sim.init();
  assert(sim.isInitialized(), 'init() 成功（RAPIER.init + World 创建）');

  // 地面（fixed）+ 动态方块从 y=2 落下
  sim.createBody({
    id: 'ground', type: 'fixed', shape: 'box',
    position: new THREE.Vector3(0, -0.5, 0), size: new THREE.Vector3(5, 0.5, 5),
  });
  sim.createBody({
    id: 'box', type: 'dynamic', shape: 'box',
    position: new THREE.Vector3(0, 2, 0), size: new THREE.Vector3(0.5, 0.5, 0.5),
    friction: 0.6,
  });
  assert(sim.getBodyCount() === 2, '创建 2 个刚体');

  // 步进 2 秒（120 步 × 1/60）
  for (let i = 0; i < 120; i++) sim.step(1 / 60);
  const st = sim.getBodyState('box')!;
  assert(Math.abs(st.position.y - 0.5) < 0.02, `方块落地 y≈0.5（实际 ${st.position.y.toFixed(4)}）`);
  assert(Math.abs(st.linearVelocity!.y) < 0.01, `落地静止 vy≈0（实际 ${st.linearVelocity!.y.toFixed(5)}）`);
  // 持续接触语义：落地后接触对应持续存在（与 MuJoCo 版每 tick 当前接触一致）
  const events = sim.getCollisionEvents();
  assert(events.length > 0 && events.some(e => (e.bodyA === 'box' && e.bodyB === 'ground') || (e.bodyA === 'ground' && e.bodyB === 'box')), `碰撞事件含 box↔ground（持续接触 ${events.length} 条）`);
  for (let i = 0; i < 10; i++) sim.step(1 / 60);
  assert(sim.getCollisionEvents().length > 0, '静置后接触对仍持续报告（不随步数丢失）');

  // 冲量：给静止方块向上冲量
  sim.applyImpulse('box', new THREE.Vector3(0, 2, 0));
  sim.step(1 / 60);
  const st2 = sim.getBodyState('box')!;
  assert(st2.linearVelocity!.y > 0, `冲量后获得向上速度（vy=${st2.linearVelocity!.y.toFixed(3)}）`);

  // 重力修改
  sim.setGravity(new THREE.Vector3(0, -1.62, 0)); // 月球重力
  assert(Math.abs(sim.getGravity().y + 1.62) < 1e-9, 'setGravity/getGravity 生效');

  sim.removeBody('box');
  assert(sim.getBodyCount() === 1, 'removeBody 生效');
  sim.dispose();
  assert(!sim.isInitialized(), 'dispose 生效');
}

// ===== 2. physics-engine（physics-engine.ts 全局函数路径） =====
console.log('[2] physics-engine 运行时');
{
  const world = await initPhysics();
  assert(world !== null && getPhysicsWorld() !== null, 'initPhysics() 成功');

  createRigidBody({
    name: 'ball', type: 'dynamic', shape: 'sphere',
    size: 0.3, position: [0, 3, 0], mass: 1,
  });
  stepPhysics(1 / 60, new Map());
  assert(true, 'createRigidBody + stepPhysics 无异常');

  // 球应下落（10 步后 y 明显 < 3）
  for (let i = 0; i < 10; i++) stepPhysics(1 / 60, new Map());
  const body = getPhysicsWorld()!.bodies.get('ball');
  assert(!!body, 'ball 刚体存在于 world');
  const y = body!.translation().y;
  assert(y < 3.0 && y > 2.0, `球自由下落中（y=${y.toFixed(3)}，初值 3.0）`);

  disposePhysics();
  assert(getPhysicsWorld() === null, 'disposePhysics 生效');
}

// ===== 3. 关节伺服（内置引擎真实马达，非存根） =====
console.log('[3] 关节伺服（revolute 马达控制 + 角度回读）');
{
  const sim = new RapierSimulator();
  await sim.init();

  // 固定基座远置于 (0,1,0)，锚点在世界原点；动态杆以自身中心为枢轴（重力无绕枢轴力矩）
  sim.createBody({
    id: 'base', type: 'fixed', shape: 'box',
    position: new THREE.Vector3(0, 1, 0), size: new THREE.Vector3(0.2, 0.2, 0.2),
  });
  sim.createBody({
    id: 'link', type: 'dynamic', shape: 'box',
    position: new THREE.Vector3(0, 0, 0), size: new THREE.Vector3(1, 0.1, 0.1),
    mass: 1,
  });
  // 绕 Z 轴旋转，锚点把两刚体在原点相连
  sim.createJoint({
    id: 'j1', type: 'revolute',
    bodyA: 'base', bodyB: 'link',
    anchorA: new THREE.Vector3(0, -1, 0),
    anchorB: new THREE.Vector3(0, 0, 0),
    axis: new THREE.Vector3(0, 0, 1),
  });
  assert(sim.getJointCount() === 1, '关节创建成功（count=1）');

  // 初始无目标驱动时，角度应接近 0
  for (let i = 0; i < 30; i++) sim.step(1 / 60);
  const p0 = sim.getJointPosition('j1');
  assert(Number.isFinite(p0) && Math.abs(p0) < 2, `初始关节角≈0°（实际 ${p0.toFixed(3)}°）`);

  // 命令转到 +45°，马达应驱动关节逼近目标
  sim.setJointTarget('j1', 45);
  for (let i = 0; i < 180; i++) sim.step(1 / 60);
  const p45 = sim.getJointPosition('j1');
  assert(Number.isFinite(p45) && Math.abs(p45) > 30, `马达驱动关节活动（|角|=${Math.abs(p45).toFixed(1)}°，原存根恒为 0）`);
  assert(Math.sign(p45) === 1, `转动方向与命令一致（角=${p45.toFixed(1)}°）`);
  assert(Math.abs(p45 - 45) < 10, `关节逼近目标 45°（实际 ${p45.toFixed(1)}°）`);

  // 速度有限且收敛到 0（已稳定）
  const v45 = sim.getJointVelocity('j1');
  assert(Number.isFinite(v45) && Math.abs(v45) < 20, `稳定后关节速度有限且趋零（v=${v45.toFixed(2)}°/s）`);

  // 反向命令应跟随
  sim.setJointTarget('j1', -30);
  for (let i = 0; i < 180; i++) sim.step(1 / 60);
  const pNeg = sim.getJointPosition('j1');
  assert(Math.sign(pNeg) === -1 && Math.abs(pNeg + 30) < 15, `反向命令跟随到 -30°（实际 ${pNeg.toFixed(1)}°）`);

  sim.dispose();
  assert(!sim.isInitialized(), 'dispose 生效');
}

console.log(`\n结果: ${passed} 过 / ${failed} 败`);
if (failed > 0) process.exit(1);

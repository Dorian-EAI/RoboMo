// ===== 场景代码化导出（「场景描述 = 可执行代码」）=====
// 对应 plan.md「八、演进方向」第 1 条：代码即模型
// 产出单个自包含 HTML（Three.js via importmap CDN），双击即可在浏览器
// 打开：参数化几何生成场景 + FK 骨骼 + 关键帧插值动画 + 播放控制。
// 与「文件即模型」相对：机器人骨骼、场景图元、动画全部由代码中的
// 参数与函数在运行时生成——SDF/MJCF 只是本描述的一种编译产物。
// easing/FK 逻辑与 robot-timeline.ts / ik-solver-dls.ts 保持一致。

import type { RobotConfig } from '../store';
import type { RobotTimeline } from './robot-timeline';
import type { SceneObject } from '../scene/scene-manager';

export interface SceneCodeInput {
  robot: RobotConfig;
  sceneObjects: SceneObject[];
  timeline?: RobotTimeline | null;
  /** 生成文件里的模型名（仅注释用） */
  modelName?: string;
}

interface JointTrackData {
  targetId: string;
  kfs: { t: number; v: number; e: string; h?: [number, number, number, number] }[];
}

/** 收集时间线关节轨道 → 可序列化关键帧数据 */
function collectJointTracks(timeline: RobotTimeline | null): JointTrackData[] {
  if (!timeline || typeof timeline.getTracksByType !== 'function') return [];
  return timeline.getTracksByType('joint').map(track => ({
    targetId: track.targetId,
    kfs: track.keyframes.map(kf => ({ t: kf.time, v: kf.value as number, e: kf.easing, h: kf.bezierHandle })),
  }));
}

/** 生成自包含 HTML（Three.js 单文件场景代码） */
export function buildSceneCodeHtml(input: SceneCodeInput): string {
  const { robot, sceneObjects } = input;
  const name = input.modelName ?? robot.name;
  const jointKeys = robot.joints.map(j => j.key);
  const jointLimits = Object.fromEntries(robot.joints.map(j => [j.key, [j.lower, j.upper]]));
  const linkLengths = robot.linkLengths;
  const baseHeight = robot.baseHeight;
  const objects = sceneObjects.filter(o => o.visible).map(o => ({
    type: o.type,
    position: o.position,
    rotation: o.rotation,
    scale: o.scale,
    color: o.material.color,
    opacity: o.material.transparent ? o.material.opacity : 1,
  }));
  const tracks = collectJointTracks(input.timeline ?? null);
  const duration = input.timeline?.duration ?? 10;

  return `<!DOCTYPE html>
<!-- RoboMo 场景代码（${name}）— 场景描述 = 可执行代码，无 3D 模型文件 -->
<!-- 所有几何与动画由代码在运行时生成；依赖仅 three（CDN importmap） -->
<html lang="zh">
<head>
<meta charset="utf-8">
<title>RoboMo Scene Code — ${name}</title>
<style>
  body { margin: 0; overflow: hidden; background: #1a1d24; font-family: system-ui, sans-serif; }
  #hud { position: fixed; left: 12px; bottom: 12px; color: #cfd6e4; font-size: 12px;
         background: rgba(20,24,32,.72); padding: 8px 12px; border-radius: 8px;
         display: flex; gap: 10px; align-items: center; user-select: none; }
  #time { min-width: 88px; text-align: center; font-variant-numeric: tabular-nums; }
  #bar { width: 220px; accent-color: #6ea8ff; }
  button { background: #2a3040; color: #cfd6e4; border: 0; border-radius: 6px;
           padding: 4px 10px; cursor: pointer; font-size: 12px; }
  button:hover { background: #384258; }
</style>
<script type="importmap">
{ "imports": { "three": "https://unpkg.com/three@0.170.0/build/three.module.js" } }
</script>
</head>
<body>
<div id="hud">
  <button id="play">播放 (Space)</button>
  <input id="bar" type="range" min="0" max="${duration}" step="0.01" value="0">
  <span id="time">0.00 / ${duration.toFixed(2)}s</span>
</div>
<script type="module">
import * as THREE from 'three';

// ===== 1. 场景数据（参数，即「模型文件」的等价物） =====
export const ROBOT = {
  name: ${JSON.stringify(robot.name)},
  jointKeys: ${JSON.stringify(jointKeys)},
  jointLimits: ${JSON.stringify(jointLimits)},
  linkLengths: ${JSON.stringify(linkLengths)},
  baseHeight: ${JSON.stringify(baseHeight)},
};
export const SCENE_OBJECTS = ${JSON.stringify(objects, null, 2)};
export const JOINT_TRACKS = ${JSON.stringify(tracks, null, 2)};
export const DURATION = ${JSON.stringify(duration)};

// ===== 2. 参数化几何：场景图元（无外部资产） =====
function makePrimitive(spec) {
  const s = spec.scale;
  let geo;
  switch (spec.type) {
    case 'box':      geo = new THREE.BoxGeometry(s[0], s[1], s[2]); break;
    case 'sphere':   geo = new THREE.SphereGeometry(Math.max(s[0], s[1], s[2]) / 2, 24, 16); break;
    case 'cylinder': geo = new THREE.CylinderGeometry(s[0] / 2, s[0] / 2, s[1], 24); break;
    case 'plane':    geo = new THREE.PlaneGeometry(s[0], s[1]); break;
    case 'cone':     geo = new THREE.ConeGeometry(s[0] / 2, s[1], 24); break;
    case 'torus':    geo = new THREE.TorusGeometry(s[0] / 2, Math.min(s[0], s[1]) / 6, 16, 32); break;
    default:         geo = new THREE.BoxGeometry(s[0], s[1], s[2]);
  }
  const mat = new THREE.MeshStandardMaterial({
    color: spec.color, roughness: 0.65, metalness: 0.15,
    transparent: spec.opacity < 1, opacity: spec.opacity,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(...spec.position);
  mesh.rotation.set(...spec.rotation);
  if (spec.type === 'plane') mesh.rotation.x -= Math.PI / 2; // 平面默认躺地
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

// ===== 3. FK 骨骼（与 RoboMo ik-solver-dls.forwardKinematics 同源） =====
// 返回 6 个关节点：基座 → 肩 → 肘 → 腕 → 法兰 → 末端（世界系，米）
function forwardKinematics(robot, angles) {
  const L = robot.linkLengths, bh = robot.baseHeight;
  const d = k => ((angles[k] ?? 0) * Math.PI) / 180;
  const j1 = d('joint_1'), j2 = d('joint_2'), j3 = d('joint_3'), j4 = d('joint_4'), j5 = d('joint_5');
  const pts = [[0, bh, 0], [0, bh + L.shoulder, 0]];
  const angle23 = j2 + j3;
  const add = (p, y, z) => [p[0], p[1] + y, p[2] + z];
  const elbow = add(pts[1], Math.cos(j2) * L.upperarm, -Math.sin(j2) * L.upperarm);
  const wrist = add(elbow, Math.cos(angle23) * L.forearm, -Math.sin(angle23) * L.forearm);
  const wristAngle = angle23 + j4;
  const flange = add(wrist, Math.cos(wristAngle) * L.wrist, -Math.sin(wristAngle) * L.wrist);
  const endAngle = wristAngle + j5;
  const end = add(flange, Math.cos(endAngle) * L.endeffector, -Math.sin(endAngle) * L.endeffector);
  pts.push(elbow, wrist, flange, end);
  const cos = Math.cos(j1), sin = Math.sin(j1);
  return pts.map(p => new THREE.Vector3(p[0] * cos + p[2] * sin, p[1], -p[0] * sin + p[2] * cos));
}

// ===== 4. 时间线插值（与 robot-timeline.applyEasing 同源） =====
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function cubicBezierEasing(x, h) {
  const x1 = clamp01(h[0]), y1 = h[1], x2 = clamp01(h[2]), y2 = h[3];
  const sx = u => { const v = 1 - u; return 3 * v * v * u * x1 + 3 * v * u * u * x2 + u * u * u; };
  const sy = u => { const v = 1 - u; return 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u; };
  const dx = u => { const v = 1 - u; return 3 * v * v * x1 + 6 * v * u * (x2 - x1) + 3 * u * u * (1 - x2); };
  if (x === 0) return 0;
  if (x === 1) return 1;
  let u = x;
  for (let i = 0; i < 8; i++) {
    const delta = sx(u) - x;
    if (Math.abs(delta) < 1e-7) return sy(u);
    const d = dx(u);
    if (Math.abs(d) < 1e-7) break;
    const next = u - delta / d;
    if (next < 0 || next > 1) break;
    u = next;
  }
  let lo = 0, hi = 1;
  u = x;
  for (let i = 0; i < 30; i++) {
    const value = sx(u);
    if (Math.abs(value - x) < 1e-7) break;
    if (value < x) lo = u; else hi = u;
    u = (lo + hi) / 2;
  }
  return sy(u);
}
function applyEasing(t, e, h) {
  const x = clamp01(t);
  if (e === 'linear') return x;
  if (e === 'easeIn') return x * x * x;
  if (e === 'easeOut') return 1 - Math.pow(1 - x, 3);
  if (e === 'bezier' && Array.isArray(h) && h.length === 4) return cubicBezierEasing(x, h);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}
export function sampleJointState(time) {
  const state = {};
  for (const track of JOINT_TRACKS) {
    const kfs = track.kfs;
    if (!kfs.length) { state[track.targetId] = 0; continue; }
    let prev = kfs[0], next = kfs[kfs.length - 1];
    if (time <= kfs[0].t) { state[track.targetId] = kfs[0].v; continue; }
    if (time >= kfs[kfs.length - 1].t) { state[track.targetId] = kfs[kfs.length - 1].v; continue; }
    for (let i = 0; i < kfs.length - 1; i++) {
      if (time >= kfs[i].t && time <= kfs[i + 1].t) { prev = kfs[i]; next = kfs[i + 1]; break; }
    }
    const span = next.t - prev.t;
    const alpha = span > 0 ? applyEasing((time - prev.t) / span, next.e, next.h) : 0;
    state[track.targetId] = prev.v + (next.v - prev.v) * alpha;
  }
  for (const k of ROBOT.jointKeys) state[k] = state[k] ?? 0;
  return state;
}

// ===== 5. 场景搭建 =====
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1d24);
scene.fog = new THREE.Fog(0x1a1d24, 8, 30);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 100);
camera.position.set(2.6, 1.8, 3.2);
camera.lookAt(0, 0.7, 0);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

scene.add(new THREE.AmbientLight(0xffffff, 0.35));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(4, 7, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
scene.add(sun);

// 地面（按需：无 plane 物体时补一块）
if (!SCENE_OBJECTS.some(o => o.type === 'plane')) {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 20),
    new THREE.MeshStandardMaterial({ color: 0x232833, roughness: 0.9 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
}
for (const spec of SCENE_OBJECTS) scene.add(makePrimitive(spec));

// 骨骼：5 段连杆 + 6 个关节球（代码生成，随关节角实时重建位姿）
const LINK_COLOR = 0x6ea8ff, JOINT_COLOR = 0xf2b135;
const links = [], joints = [];
for (let i = 0; i < 5; i++) {
  const len = [ROBOT.linkLengths.shoulder, ROBOT.linkLengths.upperarm, ROBOT.linkLengths.forearm,
               ROBOT.linkLengths.wrist, ROBOT.linkLengths.endeffector][i];
  const geo = new THREE.CylinderGeometry(0.035 - i * 0.003, 0.045 - i * 0.003, len, 16);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: LINK_COLOR, roughness: 0.4, metalness: 0.5 }));
  mesh.castShadow = true;
  scene.add(mesh);
  links.push(mesh);
}
for (let i = 0; i < 6; i++) {
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 20, 14),
    new THREE.MeshStandardMaterial({ color: JOINT_COLOR, roughness: 0.35, metalness: 0.6 }),
  );
  ball.castShadow = true;
  scene.add(ball);
  joints.push(ball);
}
const UP = new THREE.Vector3(0, 1, 0);
function updateSkeleton(robot, angles) {
  const pts = forwardKinematics(robot, angles);
  for (let i = 0; i < 5; i++) {
    const a = pts[i], b = pts[i + 1];
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dir = b.clone().sub(a);
    const len = dir.length();
    links[i].position.copy(mid);
    links[i].scale.set(1, len / links[i].geometry.parameters.height, 1);
    links[i].quaternion.setFromUnitVectors(UP, dir.normalize());
    joints[i].position.copy(a);
  }
  joints[5].position.copy(pts[5]);
}
updateSkeleton(ROBOT, sampleJointState(0));

// ===== 6. 播放控制 =====
let playing = false, t = 0;
const playBtn = document.getElementById('play');
const bar = document.getElementById('bar');
const timeEl = document.getElementById('time');
function setPlaying(v) {
  playing = v;
  playBtn.textContent = playing ? '暂停 (Space)' : '播放 (Space)';
}
playBtn.onclick = () => setPlaying(!playing);
addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
});
bar.oninput = () => { t = parseFloat(bar.value); scrub(); };
function scrub() { updateSkeleton(ROBOT, sampleJointState(t)); syncHud(); }
function syncHud() {
  bar.value = t;
  timeEl.textContent = t.toFixed(2) + ' / ' + DURATION.toFixed(2) + 's';
}
let last = performance.now();
function loop(now) {
  const dt = (now - last) / 1000;
  last = now;
  if (playing) {
    t += dt;
    if (t > DURATION) t = 0;      // 循环
    updateSkeleton(ROBOT, sampleJointState(t));
    syncHud();
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
</script>
</body>
</html>`;
}

/** 下载 .html */
export function downloadSceneCode(input: SceneCodeInput): void {
  const html = buildSceneCodeHtml(input);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(input.modelName ?? input.robot.name).replace(/\s+/g, '_')}_scene_code.html`;
  a.click();
  URL.revokeObjectURL(url);
}

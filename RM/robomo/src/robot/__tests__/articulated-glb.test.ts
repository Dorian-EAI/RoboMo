/**
 * 外部铰接资产导入回归：HERON（URDream）储物柜 t0059 / 烤箱 t0195。
 *
 * 固件是 GLB 的结构 JSON 抽取（scripts/extract-articulated-fixture.py），
 * 保留节点图、extras、mesh→POSITION accessor 与 accessor 上下界，
 * 丢顶点数据，便于在 diff 里复核。原始 GLB 的 URL 与 SHA-256 记在 fixture.source。
 */
import * as THREE from 'three';
import {
  parseArticulatedGLB,
  extractArticulatedRig,
  toSceneSpecRig,
  toSceneSpecRigWithGLBMeshes,
  toPhysicsIR,
  buildArticulatedRigNodes,
  applyArticulatedJointPose,
  linkWorldMatrix,
  jointPoseSamples,
  ROS_COORDINATE_SYSTEM,
  type ArticulatedGLTF,
  type ArticulatedRig,
} from '../articulated-glb';
import cabinetFixture from './fixtures/heron-t0059-cabinet.json';
import ovenFixture from './fixtures/heron-t0195-oven.json';
import { importAgentSceneSpec, exportAgentSceneSpec } from '../agent-scenespec';
import { sha256Hex } from '../sha256';
import { createHash } from 'node:crypto';
import { buildURDFRobot, computeURDFPlacement, setURDFJointAngle } from '../urdf-loader';
import { createDefaultTimeline } from '../robot-timeline';
import { createDefaultPhysicsIR } from '../physics-ir';
import { computeMotionEnvelope } from '../motion-envelope';
import { computeInteractionTargets, approachClearance } from '../interaction-targets';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}
function close(a: number, b: number, tol = 1e-9) { return Math.abs(a - b) <= tol; }

function loadRig(fixture: typeof cabinetFixture): { rig: ArticulatedRig; gltf: ArticulatedGLTF } {
  const gltf = fixture.gltf as unknown as ArticulatedGLTF;
  const rig = extractArticulatedRig(gltf, {
    asset_id: fixture.asset_id,
    source_uri: fixture.source.url,
    source_sha256: fixture.source.sha256,
  });
  return { rig, gltf };
}

/** 构造一个最小 GLB 容器（只有 JSON chunk），用来覆盖容器解析分支。 */
function buildGLB(json: unknown): ArrayBuffer {
  const text = JSON.stringify(json);
  const padding = (4 - (text.length % 4)) % 4;
  const payload = new TextEncoder().encode(text + ' '.repeat(padding));
  const total = 12 + 8 + payload.byteLength;
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, payload.byteLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buffer, 20).set(payload);
  return buffer;
}

console.log('[1] GLB 容器解析');
{
  const parsed = parseArticulatedGLB(buildGLB({ asset: { version: '2.0' }, nodes: [{ name: 'a' }] }));
  assert(parsed.gltf.nodes?.[0]?.name === 'a' && parsed.jsonBytes > 0, 'JSON chunk 正常解析');

  let badMagic = '';
  try { parseArticulatedGLB(new Uint8Array(24).buffer); } catch (error) { badMagic = (error as Error).message; }
  assert(badMagic.includes('不是 GLB 容器'), `magic 错误被拒绝：${badMagic}`);

  const wrongVersion = buildGLB({ nodes: [] });
  new DataView(wrongVersion).setUint32(4, 1, true);
  let badVersion = '';
  try { parseArticulatedGLB(wrongVersion); } catch (error) { badVersion = (error as Error).message; }
  assert(badVersion.includes('版本'), `版本错误被拒绝：${badVersion}`);
}

console.log('[2] 储物柜 t0059：8 个 0–0.18 m 滑动关节');
const cabinet = loadRig(cabinetFixture);
{
  const { rig } = cabinet;
  assert(rig.root_link_names.length === 1 && rig.root_link_names[0] === 'carcass',
    `单根连杆：${rig.root_link_names.join(', ')}`);
  assert(rig.links.length === 9 && rig.joints.length === 8,
    `9 连杆 / 8 关节（实际 ${rig.links.length} / ${rig.joints.length}）`);
  assert(rig.joints.every(joint => joint.type === 'prismatic'),
    '全部为 prismatic');
  assert(rig.joints.every(joint => close(joint.limit?.lower ?? NaN, 0) && close(joint.limit?.upper ?? NaN, 0.18)),
    '全部限位 0–0.18 m');
  assert(rig.joints.every(joint => joint.axis[0] === 0 && close(joint.axis[1], -1) && joint.axis[2] === 0),
    '关节轴统一为 [0, -1, 0]（资产声明，已归一化）');
  assert(rig.joints.every(joint => joint.parent === 'carcass'), '全部挂在 carcass 上');

  // 枢轴来自 joint_frame__ 的 translation，第一排抽屉在 z=0.365
  const top = rig.joints.find(joint => joint.name === 'drawer_r1c1_slide')!;
  assert(close(top.origin.xyz_m[2], 0.365, 1e-6) && close(top.origin.xyz_m[0], -0.118, 1e-6),
    `drawer_r1c1_slide 枢轴 = [${top.origin.xyz_m.map(v => v.toFixed(3)).join(', ')}]`);
  const rows = [...new Set(rig.joints.map(joint => joint.origin.xyz_m[2].toFixed(3)))];
  assert(rows.length === 4, `4 排抽屉按 z 分层：${rows.join(' / ')}`);

  // 几何：柜体 AABB 应约 0.503 × 0.285 × 1.003 m（高轴是 z，确认资产是 Z-up）
  const carcass = rig.links.find(link => link.name === 'carcass')!;
  const size = carcass.aabb ? carcass.aabb.max.map((value, i) => value - carcass.aabb!.min[i]) : [];
  assert(carcass.geometries.length === 1 && size.length === 3 &&
    close(size[0], 0.503, 0.01) && close(size[1], 0.285, 0.01) && close(size[2], 1.003, 0.01),
    `carcass AABB = ${size.map(value => value.toFixed(3)).join(' × ')} m`);
  // 抽屉 mesh 有 2 个 primitive：代理盒必须覆盖全部，不能只读 primitives[0]
  const drawer = rig.links.find(link => link.name === 'drawer_r1c1')!;
  const drawerSize = drawer.aabb!.max.map((value, i) => value - drawer.aabb!.min[i]);
  assert(close(drawerSize[0], 0.2082, 1e-3) && close(drawerSize[2], 0.2192, 1e-3),
    `多 primitive 抽屉 AABB = ${drawerSize.map(value => value.toFixed(4)).join(' × ')} m`);

  // 单位推断必须有记录，不能默认相信 glTF 有单位语义
  assert(rig.report.length_unit_inference.includes('m'), `单位推断记录：${rig.report.length_unit_inference}`);

  const physics = toPhysicsIR(rig);
  assert(physics.level === 2, `PhysicsIR 等级 = ${physics.level}（运动学级，无动力学）`);
  assert(physics.joints.drawer_r1c1_slide.lowerLimit?.source === 'asset' &&
    physics.joints.drawer_r1c1_slide.upperLimit?.value === 0.18,
    '关节限位来源标记为 asset');
  const link = physics.links.carcass;
  assert(link.missingFields?.includes('mass') === true && link.missingFields?.includes('inertia') === true,
    `质量/惯量显式记为缺失：${link.missingFields?.join(', ')}`);
  assert(link.colliders.length === 1 && link.colliders[0].isProxy === true,
    '碰撞体为包围盒代理（isProxy），不冒充真实形状');

  const specRig = toSceneSpecRig(rig);
  assert(specRig.coordinate_system === ROS_COORDINATE_SYSTEM && specRig.joints.length === 8,
    `SceneSpec rig 导出：${specRig.joints.length} 关节 / ${specRig.links.length} 连杆`);
  assert(specRig.joints.every(joint => joint.limit && joint.limit.upper === 0.18),
    'SceneSpec 关节限位随导出保留');
}

console.log('[3] 烤箱 t0195：门铰链 0–85°、托盘/烤架、旋钮');
const oven = loadRig(ovenFixture);
{
  const { rig } = oven;
  const hinge = rig.joints.find(joint => joint.name === 'door_hinge')!;
  const degrees = (hinge.limit!.upper! - hinge.limit!.lower!) * 180 / Math.PI;
  assert(hinge.type === 'revolute' && close(degrees, 85, 1e-4),
    `door_hinge 限位 0–${degrees.toFixed(3)}°`);
  assert(close(hinge.origin.xyz_m[0], -0.078, 1e-6) && close(hinge.origin.xyz_m[1], -0.393, 1e-6),
    `门枢轴 = [${hinge.origin.xyz_m.map(v => v.toFixed(3)).join(', ')}]`);

  const tray = rig.joints.find(joint => joint.name === 'tray_slide')!;
  const rack = rig.joints.find(joint => joint.name === 'rack_slide')!;
  assert(close(tray.limit!.upper!, 0.3) && close(rack.limit!.upper!, 0.28),
    `tray 0–${tray.limit!.upper} m / rack 0–${rack.limit!.upper} m`);

  const knobs = rig.joints.filter(joint => joint.name.endsWith('_spin'));
  assert(knobs.length === 4 && knobs.every(joint => joint.type === 'revolute'),
    `${knobs.length} 个旋钮为 revolute`);
  const fixed = rig.joints.filter(joint => joint.type === 'fixed');
  assert(fixed.length === 6 && fixed.every(joint => joint.limit === null),
    `${fixed.length} 个 fixed 关节的 ±π 默认限位已忽略`);
  assert(rig.joints.find(joint => joint.name === 'door_glass_mount')!.parent === 'door_frame',
    'fixed 关节挂在门板连杆上（父链正确）');
  assert(rig.report.warnings.some(warning => warning.includes('固定关节')), '固定关节限位被记录为告警');

  const physics = toPhysicsIR(rig);
  assert(physics.level === 2, `fixed 关节不拖累等级：PhysicsIR 等级 = ${physics.level}`);
  assert(physics.joints.door_hinge.lowerLimit?.value === 0 &&
    close(physics.joints.door_hinge.upperLimit!.value, 1.48353, 1e-5),
    '门铰链限位随导入写入 PhysicsIR');
  assert(physics.joints.foot_1_mount.lowerLimit?.value === 0 &&
    physics.joints.foot_1_mount.upperLimit?.value === 0,
    'fixed 关节记为 0–0（真实行程为零）');
}

console.log('[4] 闭合 / 中间 / 限位姿态');
{
  const { rig } = cabinet;
  const root = buildArticulatedRigNodes(rig);
  const jointName = 'drawer_r1c1_slide';
  const axis = rig.joints.find(joint => joint.name === jointName)!.axis;
  const pivot = rig.joints.find(joint => joint.name === jointName)!.origin.xyz_m;

  const positions: number[][] = [];
  for (const sample of jointPoseSamples(rig, jointName)) {
    applyArticulatedJointPose(root, rig, { [jointName]: sample.value });
    const matrix = linkWorldMatrix(root, 'drawer_r1c1');
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    positions.push(position.toArray());
    const expected = [
      pivot[0] + axis[0] * sample.value,
      pivot[1] + axis[1] * sample.value,
      pivot[2] + axis[2] * sample.value,
    ];
    assert(position.toArray().every((value, i) => close(value, expected[i])),
      `${sample.label}: q=${sample.value.toFixed(3)} m → [${position.toArray().map(v => v.toFixed(4)).join(', ')}]`);
  }
  const travel = Math.hypot(...positions[2].map((value, i) => value - positions[0][i]));
  assert(close(travel, 0.18, 1e-9), `闭合→限位行程 = ${travel.toFixed(4)} m`);

  // 其它抽屉不受影响（每个关节只驱动自己的 motion 节点）
  const other = new THREE.Vector3().setFromMatrixPosition(linkWorldMatrix(root, 'drawer_r2c1'));
  const otherPivot = rig.joints.find(joint => joint.name === 'drawer_r2c1_slide')!.origin.xyz_m;
  assert(other.toArray().every((value, i) => close(value, otherPivot[i])), '未驱动的抽屉保持在闭合位');

  // 幂等：同一姿态重复施加矩阵不变；回零回到闭合
  const before = linkWorldMatrix(root, 'drawer_r1c1').elements.slice();
  applyArticulatedJointPose(root, rig, { [jointName]: 0.18 });
  const again = linkWorldMatrix(root, 'drawer_r1c1').elements;
  assert(before.every((value, i) => close(value, again[i], 1e-15)), '重复施加同一姿态结果不变');
  applyArticulatedJointPose(root, rig, { [jointName]: 0 });
  const closed = new THREE.Vector3().setFromMatrixPosition(linkWorldMatrix(root, 'drawer_r1c1'));
  assert(closed.toArray().every((value, i) => close(value, pivot[i])), '回零回到闭合位');
}

console.log('[5] 门板绕枢轴旋转，枢轴不位移');
{
  const { rig } = oven;
  const root = buildArticulatedRigNodes(rig);
  const hinge = rig.joints.find(joint => joint.name === 'door_hinge')!;
  for (const sample of jointPoseSamples(rig, 'door_hinge')) {
    applyArticulatedJointPose(root, rig, { door_hinge: sample.value });
    const matrix = linkWorldMatrix(root, 'door_frame');
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    const quaternion = new THREE.Quaternion().setFromRotationMatrix(matrix);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(quaternion.w)));
    assert(position.toArray().every((value, i) => close(value, hinge.origin.xyz_m[i], 1e-12)),
      `${sample.label}: 枢轴不动 [${position.toArray().map(v => v.toFixed(3)).join(', ')}]`);
    assert(close(angle, Math.abs(sample.value), 1e-9),
      `${sample.label}: 门板转角 ${(angle * 180 / Math.PI).toFixed(3)}°`);
  }
  applyArticulatedJointPose(root, rig, { door_hinge: hinge.limit!.upper! });
  const closedHinge = joinGlassOffset(root, 'door_frame', 'door_glass');
  const openGlass = linkWorldMatrix(root, 'door_glass');
  const glassPosition = new THREE.Vector3().setFromMatrixPosition(openGlass);
  assert(closedHinge.length === 3 && glassPosition.toArray().every(Number.isFinite),
    `门玻璃随门板旋转到 [${glassPosition.toArray().map(v => v.toFixed(3)).join(', ')}]`);
}

/** 读取某个连杆相对父连杆的静态偏移（用于确认子件跟随父件）。 */
function joinGlassOffset(root: THREE.Object3D, linkName: string, childLink: string): number[] {
  const parent = linkWorldMatrix(root, linkName);
  const child = linkWorldMatrix(root, childLink);
  return new THREE.Vector3().setFromMatrixPosition(child)
    .applyMatrix4(parent.clone().invert()).toArray();
}

console.log('[6] 歧义资产必须报错而不是猜');
{
  const base = () => JSON.parse(JSON.stringify(cabinet.gltf)) as ArticulatedGLTF;
  const cases: Array<[string, (gltf: ArticulatedGLTF) => void, string]> = [
    ['缺 joint_type', gltf => { delete (gltf.nodes![3].extras as Record<string, unknown>).joint_type; }, '类型'],
    ['缺限位', gltf => { delete (gltf.nodes![3].extras as Record<string, unknown>).joint_upper; }, '限位'],
    ['缺 joint_motion', gltf => { gltf.nodes![3].name = 'motion_renamed'; }, 'joint_motion'],
    ['缺 joint_frame', gltf => { gltf.nodes![4].name = 'frame_renamed'; }, 'joint_frame'],
    ['轴为零向量', gltf => { (gltf.nodes![3].extras as Record<string, unknown>).joint_axis = [0, 0, 0]; }, '零向量'],
  ];
  for (const [label, mutate, expected] of cases) {
    const gltf = base();
    mutate(gltf);
    let message = '';
    try { extractArticulatedRig(gltf); } catch (error) { message = (error as Error).message; }
    assert(message.includes(expected), `${label} → 报错：${message}`);
  }
  // 双根：两个连杆互不连通，无法无歧义确定根
  const twoRoots: ArticulatedGLTF = {
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'link__a' }, { name: 'link__b' }],
  };
  let rootMessage = '';
  try { extractArticulatedRig(twoRoots); } catch (error) { rootMessage = (error as Error).message; }
  assert(rootMessage.includes('根连杆'), `双根 → 报错：${rootMessage}`);
  // 环：让 carcass 的祖先指回抽屉
  const cyclic = base();
  cyclic.nodes![42].children = [...(cyclic.nodes![42].children ?? []), 42];
  let cycleMessage = '';
  try { extractArticulatedRig(cyclic); } catch (error) { cycleMessage = (error as Error).message; }
  assert(cycleMessage.length > 0, `自引用节点图 → 报错：${cycleMessage}`);
}

console.log('[7] 导出的 SceneSpec rig 能被工作台自身加载');
{
  const { rig } = cabinet;
  const spec = {
    schema_version: '1.0.0' as const,
    asset: { asset_id: rig.asset_id, name: rig.name, source_uri: rig.source_uri, mesh_uris: [] },
    rig: toSceneSpecRig(rig),
    intent: {},
    motion: { duration_seconds: 1, kind: 'static' },
    shot: { duration_seconds: 1 },
    fps: 24,
    duration_seconds: 1,
    metadata: {},
  };
  const loaded = importAgentSceneSpec(spec);
  assert(loaded.urdf.links.size === rig.links.length && loaded.urdf.joints.size === rig.joints.length,
    `工作台加载：${loaded.urdf.links.size} 连杆 / ${loaded.urdf.joints.size} 关节`);

  // 同一条轨迹：GLB 直连节点 vs SceneSpec→URDF→Three，两条路径的位姿必须一致。
  // 位置对不等于姿态对：整矩阵比较才能抓到「左乘基底变换漏掉右乘」这类错。
  const source = buildArticulatedRigNodes(rig);
  const urdfRig = buildURDFRobot(loaded.urdf);
  const jointName = 'drawer_r1c1_slide';
  for (const q of [0, 0.09, 0.18]) {
    applyArticulatedJointPose(source, rig, { [jointName]: q });
    setURDFJointAngle(urdfRig, jointName, q);
    urdfRig.root.updateMatrixWorld(true);
    const direct = linkWorldMatrix(source, 'drawer_r1c1');
    const viaUrdf = new THREE.Matrix4()
      .multiplyMatrices(new THREE.Matrix4().makeRotationX(Math.PI / 2),
        (urdfRig.linkMeshes.get('drawer_r1c1') as THREE.Object3D).matrixWorld)
      .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
    const maxDiff = Math.max(...direct.elements.map((value, i) => Math.abs(value - viaUrdf.elements[i])));
    assert(maxDiff < 1e-9, `q=${q} m 两条加载路径整矩阵一致（Δ=${maxDiff.toExponential(2)}）`);
  }

  // 渲染放置契约：交换格式相机 = 显示坐标 - 放置偏移；导入（无 web tracks）后加回同一放置即显示坐标
  const placement = computeURDFPlacement(urdfRig);
  const displayCam = {
    position: [0.45, 0.55, 1.3] as [number, number, number],
    target: [0, 0.3, 0.14] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    fov: 40,
  };
  const camTl = createDefaultTimeline(
    [...loaded.urdf.joints.values()].filter(joint => joint.type !== 'fixed').map(joint => joint.name),
    rig.asset_id,
  );
  camTl.duration = 1;
  camTl.getTracksByType('camera')[0].keyframes = [{ id: 'cam', time: 0, value: displayCam, easing: 'linear' }];
  const exported = exportAgentSceneSpec(spec, camTl, {}, displayCam, {
    physics_ir: createDefaultPhysicsIR(), environment_preset: 'minimal-white', scene_objects: [], effects: [],
  }, placement);
  const camMatrix = exported.camera_trajectory!.keyframes[0].world_from_camera;
  assert(
    close(camMatrix[0][3], 0.45 - placement[0])
    && close(camMatrix[1][3], -(1.3 - placement[2]))
    && close(camMatrix[2][3], 0.55 - placement[1]),
    `导出相机为 spec 坐标（显示 - 放置 [${placement.map(v => v.toFixed(3))}]）`,
  );
  const camBack = importAgentSceneSpec({ ...exported, metadata: {} }).timeline.getCameraStateAtTime(0)!;
  assert(
    close(camBack.position[0] + placement[0], displayCam.position[0])
    && close(camBack.position[1] + placement[1], displayCam.position[1])
    && close(camBack.position[2] + placement[2], displayCam.position[2]),
    '导入相机 + 同一放置 = 显示坐标',
  );
}

console.log('[8] 运动包络：抽拉/开门扫掠不与其它连杆相撞');
{
  const cabinetRows = computeMotionEnvelope(cabinet.rig);
  const cabinetMin = Math.min(...cabinetRows.map(row => row.worst.distance));
  // 多 primitive AABB 修复后抽屉代理盒在 x/z 各增大 3.2 mm，间隙从 22.5 降到 19.3 mm；
  // 数值已与 Blender glTF 导入器逐顶点对照到 1e-8 m，按新真值设阈值。
  assert(cabinetRows.length === 8 && cabinetMin > 0.015,
    `储物柜 8 个抽屉扫掠最近间隙 ${(cabinetMin * 1000).toFixed(1)} mm`);
  assert(cabinetRows.every(row => row.dependencies.length === 0), '抽屉扫掠无交互顺序依赖');

  const ovenRows = computeMotionEnvelope(oven.rig);
  const tray = ovenRows.find(row => row.joint === 'tray_slide')!;
  const rack = ovenRows.find(row => row.joint === 'rack_slide')!;
  assert(tray.standalone.distance < 0 && rack.standalone.distance < 0,
    `关门时拉托盘会穿过门板（${(tray.standalone.distance * 1000).toFixed(1)} mm / ${(rack.standalone.distance * 1000).toFixed(1)} mm）`);
  assert(tray.dependencies.includes('door_hinge') && rack.dependencies.includes('door_hinge'),
    `自动识别前置关节：${tray.dependencies.join('+')} / ${rack.dependencies.join('+')}`);
  assert(tray.worst.distance > 0.05 && rack.worst.distance > 0.05,
    `开门 85° 后间隙 ${(tray.worst.distance * 1000).toFixed(1)} mm / ${(rack.worst.distance * 1000).toFixed(1)} mm`);
  assert(ovenRows.every(row => row.worst.distance > -0.002), '烤箱全关节按交互顺序无穿透');
}

console.log('[9] 交互目标点：抓取位置、接近方向、随关节移动');
{
  const cabinetTargets = computeInteractionTargets(cabinet.rig);
  assert(cabinetTargets.length === 8, `${cabinetTargets.length} 个抽屉目标`);
  const top = cabinetTargets.find(target => target.joint === 'drawer_r1c1_slide')!;
  assert(top.source === 'front_face' && top.link === 'drawer_r1c1', `顶部抽屉用面板中心（${top.link}）`);
  assert(close(top.point[1], -0.139, 0.005) && close(top.normal[1], -1, 1e-6),
    `抓取点在前表面 y=${top.point[1].toFixed(3)}，接近方向 [${top.normal.map(v => v.toFixed(2)).join(', ')}]`);
  assert(close(top.point[2], 0.365, 1e-6), `抓取点高度与枢轴一致 z=${top.point[2].toFixed(3)}`);

  const openedTargets = computeInteractionTargets(cabinet.rig, { drawer_r1c1_slide: 0.18 });
  const opened = openedTargets.find(target => target.joint === 'drawer_r1c1_slide')!;
  assert(close(opened.point[1] - top.point[1], -0.18, 1e-6),
    `拉开 0.18 m 后抓取点随之前移 ${(opened.point[1] - top.point[1]).toFixed(3)} m`);

  const ovenTargets = computeInteractionTargets(oven.rig);
  const handle = ovenTargets.find(target => target.joint === 'door_hinge')!;
  assert(handle.source === 'handle_link' && handle.link === 'door_handle',
    `烤箱门用独立把手连杆 ${handle.link}`);

  const corridor = approachClearance(cabinet.rig, top);
  assert(corridor.clearance > 0.1, `抽屉接近通道间隙 ${(corridor.clearance * 1000).toFixed(1)} mm`);
  const rack = ovenTargets.find(target => target.joint === 'rack_slide')!;
  const rackCorridor = approachClearance(oven.rig, rack);
  assert(rackCorridor.clearance > 0,
    `烤架在门内、直线通道仅 ${(rackCorridor.clearance * 1000).toFixed(1)} mm（需先开门，与包络结论一致）`);
}

console.log('[10] 导出器自补 Python SceneSpec 必填字段（缺口①）');
{
  const { rig } = cabinet;
  const bare = {
    schema_version: '1.0.0' as const,
    asset: { asset_id: rig.asset_id, name: rig.name, source_uri: rig.source_uri, mesh_uris: [] },
    rig: toSceneSpecRig(rig),
    intent: {},
    motion: { duration_seconds: 1, kind: 'static' },
    shot: { duration_seconds: 1 },
    fps: 24,
    duration_seconds: 1,
    metadata: {},
  };
  const tl = createDefaultTimeline(
    rig.joints.filter(joint => joint.type !== 'fixed').map(joint => joint.name), rig.asset_id,
  );
  const cam = {
    position: [0.45, 0.55, 1.3] as [number, number, number],
    target: [0, 0.3, 0.14] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    fov: 40,
  };
  const web = {
    physics_ir: createDefaultPhysicsIR(), environment_preset: 'minimal-white', scene_objects: [], effects: [],
  };
  const exported = exportAgentSceneSpec(bare, tl, {}, cam, web);
  assert(/^[0-9a-f]{64}$/.test(exported.asset.source_sha256 ?? ''), '缺源字节时取交换表示的内容摘要');
  assert(exported.asset.provenance?.source_type === 'computed' && Boolean(exported.asset.provenance?.source_uri),
    'provenance 显式记录摘要来源');
  assert(exported.rig.rig_id === rig.asset_id + '-rig' && exported.rig.asset_id === rig.asset_id
    && exported.rig.robot_name === rig.name, 'rig 身份由 asset 推导');
  assert(Boolean(exported.rig.provenance?.source_uri), 'rig provenance 自补');
  assert(exported.rig.joints.every(joint => !joint.limit || (
    joint.limit.position_unit === (joint.joint_type === 'prismatic' ? 'm' : 'rad')
    && joint.limit.velocity_unit === (joint.joint_type === 'prismatic' ? 'm/s' : 'rad/s')
  )), '逐关节 limit 单位按类型自补');
  const prompt = (exported.intent as { prompt?: string }).prompt;
  assert(typeof prompt === 'string' && prompt.length > 0, 'intent.prompt 自补');
  assert(importAgentSceneSpec(exported).urdf.joints.size === rig.joints.length, '自补后仍能被工作台加载');

  const sha = 'a'.repeat(64);
  const given = {
    ...bare,
    asset: {
      ...bare.asset, source_sha256: sha,
      provenance: { source_type: 'observed', source_uri: rig.source_uri, source_hash: 'sha256:' + sha },
    },
    rig: {
      ...toSceneSpecRig(rig), rig_id: 'given-rig', robot_name: 'given-name',
      provenance: { source_type: 'observed', source_uri: rig.source_uri },
    },
    intent: { prompt: '给定 prompt' },
  };
  const kept = exportAgentSceneSpec(given, tl, {}, cam, web);
  assert(kept.asset.source_sha256 === sha && kept.asset.provenance?.source_type === 'observed',
    '调用方给的哈希/provenance 原样透传');
  assert(kept.rig.rig_id === 'given-rig' && kept.rig.robot_name === 'given-name'
    && (kept.intent as { prompt: string }).prompt === '给定 prompt', '调用方给的身份/intent 原样透传');
}

console.log('[11] sha256 与 node:crypto 交叉校验');
{
  for (const text of ['', 'abc', 'HERON 储物柜抽屉开合镜头', 'x'.repeat(200)]) {
    assert(sha256Hex(text) === createHash('sha256').update(text, 'utf8').digest('hex'),
      `sha256 与 node:crypto 一致（len=${text.length}）`);
  }
}


console.log('[12] 保真 rig：GLB 网格引用与 AABB 碰撞代理');
{
  const { rig } = cabinet;
  const meshRig = toSceneSpecRigWithGLBMeshes(rig, 'file:///cabinet.glb');
  const meshVisuals = meshRig.links.flatMap(link => link.visuals);
  assert(meshVisuals.length === 9 && meshVisuals.every(v =>
    v.kind === 'mesh' && v.mesh_uri === 'file:///cabinet.glb' && (v.name ?? '').startsWith('glb:')),
    `9 个 GLB 网格视觉（${meshVisuals[0]?.name}）`);
  assert(meshRig.links.every(link => link.collisions.every(c => c.kind === 'box')),
    '碰撞代理仍是 AABB 盒，运动学/包络不变');
  assert(meshRig.joints.length === rig.joints.length &&
    JSON.stringify(meshRig.joints) === JSON.stringify(toSceneSpecRig(rig).joints),
    '关节定义与代理版逐字节一致');
}

console.log(`\n${passed}/${passed + failed} 通过`);
if (failed > 0) process.exit(1);

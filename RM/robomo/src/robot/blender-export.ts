// ===== Blender Python 脚本导出 =====
// 对应 plan.md「Blender 渲染对接框架」（Web 端第一步，无需后端）：
// 导出自包含 bpy 脚本，在 Blender 中运行即可重建 机器人几何 + 关节层级 +
// 关键帧动画 + 场景物体 + 相机轨迹 + 灯光，供 Cycles/EEVEE 离线高质量渲染
// 坐标转换：robomo Y-up → Blender Z-up，(x, y, z) → (x, -z, y)

import type { RobotConfig } from '../store';
import type { RobotTimeline } from './robot-timeline';
import type { SceneObject } from '../scene/scene-manager';

// ============================================================
// 类型
// ============================================================

export interface BlenderExportInput {
  robot: RobotConfig;
  timeline: RobotTimeline;
  sceneObjects: SceneObject[];
  projectName?: string;
  fps?: number;
}

// ============================================================
// 坐标与工具
// ============================================================

const D = (n: number) => Number(n.toFixed(5)).toString();

/** robomo 世界坐标（Y-up）→ Blender 世界坐标（Z-up） */
function toBlender(p: [number, number, number]): [number, number, number] {
  return [p[0], -p[2], p[1]];
}

/** 关节链几何（与 dynamics.ts / ik-solver-dls FK 一致，关节全零位） */
function buildChainGeometry(config: RobotConfig): Array<{ jointKey: string; jointName: string; pivot: [number, number, number]; segment?: { from: [number, number, number]; to: [number, number, number]; radius: number } }> {
  const L = config.linkLengths;
  const baseHeight = config.baseHeight ?? 0;
  const segKeys = ['shoulder', 'upperarm', 'forearm', 'wrist', 'endeffector'];
  const segLens = segKeys.map(k => L[k] ?? 0.1);
  const n = Math.min(config.joints.length, segKeys.length);

  const chain: Array<{ jointKey: string; jointName: string; pivot: [number, number, number]; segment?: { from: [number, number, number]; to: [number, number, number]; radius: number } }> = [];

  // 基座圆柱（固定）
  chain.push({
    jointKey: 'base', jointName: 'base',
    pivot: [0, 0, 0],
    segment: { from: [0, 0, 0], to: [0, baseHeight, 0], radius: 0.1 },
  });

  // 关节铰点（robomo Y-up 零位）：J1 在基座顶，J2 = J1 + shoulder（竖直），后续沿 +Y 累计
  let cursor = baseHeight;
  for (let i = 0; i < n; i++) {
    const pivot: [number, number, number] = [0, cursor, 0];
    const segLen = segLens[i];
    const next = cursor + segLen;
    // 段半径递减
    const radius = Math.max(0.045 - i * 0.006, 0.02);
    chain.push({
      jointKey: config.joints[i].key,
      jointName: config.joints[i].name || config.joints[i].key,
      pivot,
      segment: { from: [0, cursor, 0], to: [0, next, 0], radius },
    });
    cursor = next;
  }
  // 末端夹爪小块
  chain.push({
    jointKey: 'end_effector', jointName: 'end_effector',
    pivot: [0, cursor, 0],
    segment: { from: [0, cursor, 0], to: [0, cursor + 0.05, 0], radius: 0.03 },
  });

  return chain;
}

function pyStr(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

// ============================================================
// 主函数：生成 bpy 脚本
// ============================================================

export function buildBlenderScript(input: BlenderExportInput): string {
  const { robot, timeline, sceneObjects, projectName, fps = 30 } = input;
  const name = (projectName ?? robot.name ?? 'robomo_scene').replace(/['"\\]/g, '');
  const duration = timeline.duration;
  const totalFrames = Math.ceil(duration * fps);

  const out: string[] = [];
  const w = (s = '') => out.push(s);

  // ---------- 头部 ----------
  w('#!/usr/bin/env python3');
  w('# ============================================================');
  w(`# RoboMo Blender 场景导出 — ${name}`);
  w(`# 生成时间: ${new Date().toISOString()}`);
  w('# 使用方法: Blender → Scripting 标签 → 打开本脚本 → Run Script');
  w('# ============================================================');
  w('import bpy');
  w('import math');
  w('from mathutils import Vector');
  w('');
  w('# ---------- 清理场景 ----------');
  w('bpy.ops.object.select_all(action="SELECT")');
  w('bpy.ops.object.delete(use_global=False)');
  w('for block in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights):');
  w('    for item in list(block):');
  w('        if item.users == 0:');
  w('            block.remove(item)');
  w('');
  w('# ---------- 场景设置 ----------');
  w('scene = bpy.context.scene');
  w(`scene.render.fps = ${fps}`);
  w('scene.frame_start = 0');
  w(`scene.frame_end = ${totalFrames}`);
  w(`scene.render.engine = "CYCLES"`);
  w('scene.cycles.samples = 128');
  w(`scene.render.filepath = "/tmp/robomo_render_${name.replace(/\s+/g, '_')}_frame_"`);
  w('');

  // ---------- 材质 ----------
  w('# ---------- 材质 ----------');
  w('def make_material(name, color, metallic=0.6, roughness=0.4):');
  w('    mat = bpy.data.materials.new(name)');
  w('    mat.use_nodes = True');
  w('    bsdf = mat.node_tree.nodes.get("Principled BSDF")');
  w('    bsdf.inputs["Base Color"].default_value = (*color, 1.0)');
  w('    bsdf.inputs["Metallic"].default_value = metallic');
  w('    bsdf.inputs["Roughness"].default_value = roughness');
  w('    return mat');
  w('');
  w('mat_robot = make_material("RoboMo_Robot", (0.35, 0.40, 0.55), 0.7, 0.35)');
  w('mat_joint = make_material("RoboMo_Joint", (0.15, 0.15, 0.22), 0.8, 0.3)');
  w('');

  // ---------- 几何 helper ----------
  w('# ---------- 通用 helper ----------');
  w('def add_cylinder_between(a, b, radius, mat):');
  w('    a = Vector(a); b = Vector(b)');
  w('    mid = (a + b) / 2');
  w('    bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=(b - a).length, location=mid)');
  w('    obj = bpy.context.active_object');
  w('    d = (b - a).normalized()');
  w('    rot = d.rotation_difference(Vector((0, 0, 1)))');
  w('    obj.rotation_mode = "QUATERNION"');
  w('    obj.rotation_quaternion = rot');
  w('    obj.data.materials.append(mat)');
  w('    return obj');
  w('');
  w('def parent_keep(child, parent):');
  w('    child.parent = parent');
  w('    child.matrix_parent_inverse = parent.matrix_world.inverted()');
  w('');

  // ---------- 机器人 ----------
  w('# ---------- 机器人（关节 Empty 层级 + 连杆网格） ----------');
  w('joints = {}');
  const chain = buildChainGeometry(robot);

  // 层级顺序生成：base Empty ← J1 Empty（parent=base）← J2 …
  let prevVar = 'None';
  for (let i = 0; i < chain.length; i++) {
    const node = chain[i];
    const varName = `empty_${node.jointKey}`;
    const pivotB = toBlender(node.pivot);
    w(`# ${node.jointName}`);
    w(`bpy.ops.object.empty_add(type="PLAIN_AXES", location=(${D(pivotB[0])}, ${D(pivotB[1])}, ${D(pivotB[2])}))`);
    w(`${varName} = bpy.context.active_object`);
    w(`${varName}.name = ${pyStr(`joint_${node.jointKey}`)}`);
    w(`${varName}.empty_display_size = 0.03`);
    if (prevVar !== 'None') {
      w(`${varName}.parent = ${prevVar}`);
    }
    w(`joints[${pyStr(node.jointKey)}] = ${varName}`);
    if (node.segment) {
      const a = toBlender(node.segment.from);
      const b = toBlender(node.segment.to);
      w(`seg = add_cylinder_between((${D(a[0])}, ${D(a[1])}, ${D(a[2])}), (${D(b[0])}, ${D(b[1])}, ${D(b[2])}), ${D(node.segment.radius)}, ${i === 0 ? 'mat_joint' : 'mat_robot'})`);
      w(`parent_keep(seg, ${varName})`);
    }
    w('');
    prevVar = varName;
  }

  // ---------- 关节动画 ----------
  // 遍历 joint tracks，对每个关键帧在对应 Empty 上打旋转关键帧
  w('# ---------- 关节关键帧动画 ----------');
  const jointTracks = timeline.getTracksByType('joint');
  for (const track of jointTracks) {
    const varName = `empty_${track.targetId}`;
    // 验证 track 有 target 在 chain 中
    const exists = chain.some(c => c.jointKey === track.targetId);
    if (!exists) continue;
    const isWaist = track.targetId === robot.joints[0]?.key;
    const axis = isWaist ? 2 : 0; // Blender: 腰绕 Z，俯仰绕 X
    w(`# ${track.name} (${track.targetId})`);
    for (const kf of track.keyframes) {
      const frame = Math.round(kf.time * fps);
      const rad = D((kf.value * Math.PI) / 180);
      // 零位段方向沿 +Z，俯仰正角 → 绕 X（见坐标推导）；腰转绕 Z
      w(`${varName}.rotation_euler = (0, 0, 0)`);
      w(`${varName}.rotation_euler[${axis}] = ${rad}`);
      w(`${varName}.keyframe_insert(data_path="rotation_euler", index=${axis}, frame=${Math.max(0, frame)})`);
    }
    w('');
  }
  // 确保插值模式
  w('# 插值：BEZIER（自动钳制）');
  for (const track of jointTracks) {
    const exists = chain.some(c => c.jointKey === track.targetId);
    if (!exists) continue;
    w(`bpy.data.objects[${pyStr(`joint_${track.targetId}`)}].animation_data.action.fcurves.lock_all = False`);
  }
  w('');

  // ---------- 场景物体 ----------
  w('# ---------- 场景物体 ----------');
  for (const obj of sceneObjects) {
    if (!obj.visible) continue;
    const p = toBlender(obj.position);
    const safeName = pyStr(obj.name.replace(/['"\\]/g, ''));
    const colorHex = obj.material.color.replace('#', '');
    const r = parseInt(colorHex.slice(0, 2), 16) / 255;
    const g = parseInt(colorHex.slice(2, 4), 16) / 255;
    const b = parseInt(colorHex.slice(4, 6), 16) / 255;
    w(`mat_obj_${obj.id.replace(/[^a-zA-Z0-9]/g, '_')} = make_material(${safeName}, (${D(r)}, ${D(g)}, ${D(b)}), ${D(obj.material.metalness)}, ${D(obj.material.roughness)})`);
    switch (obj.type) {
      case 'sphere':
        w(`bpy.ops.mesh.primitive_uv_sphere_add(radius=${D(obj.scale[0] / 2)}, location=(${D(p[0])}, ${D(p[1])}, ${D(p[2])}))`);
        break;
      case 'cylinder':
        w(`bpy.ops.mesh.primitive_cylinder_add(radius=${D(Math.max(obj.scale[0], obj.scale[2]) / 2)}, depth=${D(obj.scale[1])}, location=(${D(p[0])}, ${D(p[1])}, ${D(p[2])}))`);
        break;
      case 'plane':
        w(`bpy.ops.mesh.primitive_cube_add(location=(${D(p[0])}, ${D(p[1])}, ${D(p[2])}))`);
        w(`_o = bpy.context.active_object; _o.scale = (${D(obj.scale[0] / 2)}, ${D(obj.scale[2] / 2)}, ${D(Math.max(obj.scale[1] / 2, 0.005))})`);
        break;
      default: // box / cone / torus 用 box 近似
        w(`bpy.ops.mesh.primitive_cube_add(location=(${D(p[0])}, ${D(p[1])}, ${D(p[2])}))`);
        w(`_o = bpy.context.active_object; _o.scale = (${D(obj.scale[0] / 2)}, ${D(obj.scale[2] / 2)}, ${D(obj.scale[1] / 2)})`);
      }
    w(`_o = bpy.context.active_object`);
    w(`_o.name = ${safeName}`);
    w(`_o.data.materials.append(mat_obj_${obj.id.replace(/[^a-zA-Z0-9]/g, '_')})`);
    w('');
  }

  // ---------- 相机 ----------
  w('# ---------- 相机（轨迹关键帧） ----------');
  w('bpy.ops.object.camera_add(location=(1.5, -1.5, 1.2))');
  w('cam = bpy.context.active_object');
  w('cam.name = "RoboMo_Camera"');
  w('scene.camera = cam');
  w('cam_data = cam.data');
  w('cam_data.clip_end = 100');
  w('');
  w('cam_target_empty = bpy.data.objects.new("Cam_Target", None)');
  w('bpy.context.collection.objects.link(cam_target_empty)');
  w('constraint = cam.constraints.new(type="TRACK_TO")');
  w('constraint.target = cam_target_empty');
  w('constraint.track_axis = "TRACK_NEGATIVE_Z"');
  w('constraint.up_axis = "UP_Y"');
  w('');
  // 相机关键帧采样（按 timeline 相机轨道关键帧 + 首尾兜底）
  w('# 相机关键帧');
  const camSamples: Array<{ time: number; cam: { position: [number, number, number]; target: [number, number, number]; fov: number } }> = [];
  try {
    const camTracks = timeline.getTracksByType('camera');
    if (camTracks.length > 0) {
      for (const kf of camTracks[0].keyframes) {
        const v = timeline.getValueAtTime<any>(camTracks[0].id, kf.time);
        if (v?.position && v?.target) {
          camSamples.push({ time: kf.time, cam: { position: v.position, target: v.target, fov: v.fov ?? 50 } });
        }
      }
    }
  } catch { /* 忽略相机轨道缺失 */ }
  if (camSamples.length === 0) {
    const v = timeline.getCameraStateAtTime(0);
    if (v?.position) camSamples.push({ time: 0, cam: v });
    const vEnd = timeline.getCameraStateAtTime(duration);
    if (vEnd?.position) camSamples.push({ time: duration, cam: vEnd });
  }
  for (const s of camSamples) {
    const frame = Math.max(0, Math.round(s.time * fps));
    const p = toBlender(s.cam.position);
    const t = toBlender(s.cam.target);
    // fov（垂直°）→ 焦距（36mm 传感器）
    const lens = D(18 / Math.tan(((s.cam.fov ?? 50) * Math.PI) / 360));
    w(`cam.location = (${D(p[0])}, ${D(p[1])}, ${D(p[2])})`);
    w(`cam.keyframe_insert(data_path="location", frame=${frame})`);
    w(`cam_target_empty.location = (${D(t[0])}, ${D(t[1])}, ${D(t[2])})`);
    w(`cam_target_empty.keyframe_insert(data_path="location", frame=${frame})`);
    w(`cam_data.lens = ${lens}`);
    w(`cam_data.keyframe_insert(data_path="lens", frame=${frame})`);
  }
  w('');

  // ---------- 灯光与环境 ----------
  w('# ---------- 灯光 ----------');
  w('bpy.ops.object.light_add(type="SUN", location=(2, -2, 4))');
  w('sun = bpy.context.active_object');
  w('sun.data.energy = 3.0');
  w('sun.rotation_euler = (math.radians(45), 0, math.radians(30))');
  w('');
  w('world = bpy.context.scene.world or bpy.data.worlds.new("World")');
  w('bpy.context.scene.world = world');
  w('world.use_nodes = True');
  w('world.node_tree.nodes["Background"].inputs[0].default_value = (0.05, 0.05, 0.08, 1.0)');
  w('world.node_tree.nodes["Background"].inputs[1].default_value = 1.0');
  w('');
  // 地面
  w('# 地面');
  w('bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 0, 0))');
  w('ground = bpy.context.active_object');
  w('ground.name = "Ground"');
  w('mat_ground = make_material("Ground", (0.18, 0.18, 0.22), 0.0, 0.9)');
  w('ground.data.materials.append(mat_ground)');
  w('');
  w('print("RoboMo 场景导入完成：按空格播放预览，F12 渲染当前帧")');
  w('');

  return out.join('\n');
}

// ============================================================
// 下载入口
// ============================================================

export function downloadBlenderScript(input: BlenderExportInput): void {
  const script = buildBlenderScript(input);
  const blob = new Blob([script], { type: 'text/x-python;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(input.projectName ?? input.robot.name ?? 'robomo_scene').replace(/\s+/g, '_')}_blender.py`;
  a.click();
  URL.revokeObjectURL(url);
}

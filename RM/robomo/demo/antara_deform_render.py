#!/usr/bin/env python3
"""RoboMo infra · 形变模块渲染入口（独立入口，不碰现有 robot 数据模型）

Antara PRD v1.5 §4.18 四阶段管线的渲染侧：
  whitebox  阶段①  固定相机透视白模截图（风格化生图的参考图）
  refine    阶段③  agent 建模细化（参数化分件 + 风格化色板材质）→ GLB + sidecar
  assemble  阶段③  逐家具原始 GLB + deform.assets/1.1 → 合并 GLB + preview
  video     阶段④  消费 frames/1.0 + 细化 GLB → PNG 序列 → ffmpeg → mp4

契约：
- 输入 antara.transition.frames/1.0（space 侧 export_transition_frames.js 导出，不改）。
- 细化资产经 sidecar deform.assets/1.0 绑定（帧 asset id → GLB 节点）。
- 坐标：B = Rx(+90°) · A，即 (A.x, -A.z, A.y)；家具底面 z=0，yaw 绕 +Z 保持不变。
  墙体 yaw 为度（fixture 口径），资产 yaw 为弧度。

⛔ 只消费位姿表与视觉资产，不重算判定链；动画不是判定证据。
⛔ 成片归 robomo/demo；HUD 恒带「示意动画 · 非判定链证据」。

用法（Blender 无头）：
  Blender --background --python antara_deform_render.py -- whitebox \
      --frames frames.json --out whitebox.png [--width 1280 --height 720] [--engine eevee]
  Blender --background --python antara_deform_render.py -- refine \
      --frames frames.json --out refined.glb --sidecar deform_assets.json \
      [--palette palette.json] [--stylized stylized.png] [--mock] [--preview preview.png]
  Blender --background --python antara_deform_render.py -- video \
      --frames frames.json --assets refined.glb --sidecar deform_assets.json \
      --out antara-deform.mp4 --qa-out qa_report.json [--fps 24] [--limit N] [--engine eevee]
"""

from __future__ import annotations

import argparse
import json
import math
import pathlib
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import bpy
from antara_render_contract import (
    COORDINATE_CONTRACT,
    SCHEMA_REFERENCES,
    SCHEMA_SIDECAR_1_1,
    inspect_glb,
    pose_to_blender,
    run_contract_qa,
    sha256_file,
    video_fps_matches,
)
from mathutils import Vector

SCHEMA_FRAMES = "antara.transition.frames/1.0"
SCHEMA_SIDECAR = "deform.assets/1.0"
HUD_NOTE = (
    "ANTARA DEFORM MODULE - ILLUSTRATIVE ANIMATION - SYNTHETIC SCENE - "
    "TIME-COMPRESSED - NOT VALIDATION EVIDENCE"
)

DEFAULT_PALETTE = {
    "wood": {"color": [0.42, 0.29, 0.18], "roughness": 0.55},
    "fabric": {"color": [0.78, 0.72, 0.62], "roughness": 0.95},
    "wall": {"color": [0.86, 0.84, 0.79], "roughness": 0.9},
    "floor": {"color": [0.55, 0.42, 0.30], "roughness": 0.6},
    "metal": {"color": [0.35, 0.33, 0.30], "roughness": 0.35, "metallic": 0.8},
    "accent": {"color": [0.55, 0.45, 0.30], "roughness": 0.8},
    "white": {"color": [0.92, 0.90, 0.86], "roughness": 0.85},
}


# ---------------------------------------------------------------- args / io
def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=["whitebox", "refine", "assemble", "video"])
    ap.add_argument("--frames", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--height", type=int, default=720)
    ap.add_argument("--engine", default="eevee", choices=["eevee", "cycles"])
    ap.add_argument("--samples", type=int, default=24)
    ap.add_argument("--fps", type=int, default=24)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--assets", default="", help="video: 细化 GLB")
    ap.add_argument("--models-dir", default="", help="assemble: 逐家具原始 GLB 目录")
    ap.add_argument("--sidecar", default="", help="refine: 输出 / assemble: 输入输出 / video: 必传")
    ap.add_argument("--palette", default="")
    ap.add_argument("--stylized", default="", help="refine: 风格化参考图（provenance 用）")
    ap.add_argument("--mock", action="store_true", help="refine: mock 后端（灰模，显式标注）")
    ap.add_argument("--preview", default="", help="refine: 细化基准态预览 PNG")
    ap.add_argument("--qa-out", default="")
    ap.add_argument("--references-dir", default="", help="whitebox: 逐家具独立参考图目录")
    ap.add_argument("--references-manifest", default="", help="whitebox: 分件参考图身份/哈希清单")
    return ap.parse_args(argv)


def load_frames(p):
    data = json.loads(pathlib.Path(p).read_text(encoding="utf-8"))
    if data.get("schema") != SCHEMA_FRAMES:
        raise SystemExit(f"unsupported schema: {data.get('schema')}")
    return data


def load_palette(p):
    if not p:
        return dict(DEFAULT_PALETTE)
    raw = json.loads(pathlib.Path(p).read_text(encoding="utf-8"))
    pal = dict(DEFAULT_PALETTE)
    for k, v in raw.items():
        if isinstance(v, dict) and "color" in v:
            pal[k] = v
    return pal


# ---------------------------------------------------------------- scene build
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_engine(scene, engine, samples):
    if engine == "eevee":
        for name in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
            try:
                scene.render.engine = name
                break
            except TypeError:
                continue
        else:
            raise SystemExit("EEVEE engine unavailable")
        if hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = max(16, samples)
        if hasattr(scene.eevee, "use_raytracing"):
            scene.eevee.use_raytracing = True
    else:
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = samples
        scene.cycles.use_denoising = True
    scene.render.resolution_x = ARGS.width
    scene.render.resolution_y = ARGS.height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"


def mat(name, spec):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    c = spec["color"]
    bsdf.inputs["Base Color"].default_value = (c[0], c[1], c[2], 1.0)
    bsdf.inputs["Roughness"].default_value = spec.get("roughness", 0.8)
    if "metallic" in spec:
        bsdf.inputs["Metallic"].default_value = spec["metallic"]
    return m


def box(name, sx, sy, sz, loc, material, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (sx, sy, sz)
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        md = ob.modifiers.new("bevel", "BEVEL")
        md.width = bevel
        md.segments = 2
        md.limit_method = "ANGLE"
    ob.data.materials.append(material)
    return ob


def build_room(data, pal, clay=False):
    rw, rd = data["room"]["width"], data["room"]["depth"]
    ch = data["room"].get("ceilingHeight", 2.7)
    m_floor = mat(
        "floor", {"color": [0.82, 0.80, 0.77], "roughness": 0.9} if clay else pal["floor"]
    )
    m_wall = mat("wall", {"color": [0.88, 0.87, 0.84], "roughness": 0.95} if clay else pal["wall"])
    box("floor", rw + 0.2, rd + 0.2, 0.06, (rw / 2, -rd / 2, -0.03), m_floor)
    for w in data["walls"]:
        yaw = math.radians(w["yaw"])  # 墙体 yaw 为度
        t = w.get("thickness", 0.1)
        ln = w["length"]
        if w["id"] == "w_S":
            # 南墙剖切矮墙 + 门洞（dollhouse 视角）
            h = 0.12
            doors = [o for o in data.get("openings", []) if o.get("wall") == "S"]
            segs = [(0.0, rw)]
            for o in doors:
                x0, x1 = o["x"] - o["width"] / 2, o["x"] + o["width"] / 2
                nxt = []
                for a, b in segs:
                    if x0 > a:
                        nxt.append((a, min(x0, b)))
                    if x1 < b:
                        nxt.append((max(x1, a), b))
                segs = [(a, b) for a, b in nxt if b - a > 0.01]
            for k, (a, b) in enumerate(segs):
                box(f"wall_S_{k}", b - a, t, h, ((a + b) / 2, -w["z"], h / 2), m_wall)
        else:
            cx, cz = w["x"], w["z"]
            ob = box(f"wall_{w['id']}", ln, t, ch, (cx, -cz, ch / 2), m_wall)
            ob.rotation_euler = (0, 0, yaw)
    return m_floor, m_wall


def build_lights_camera(data):
    rw, rd = data["room"]["width"], data["room"]["depth"]
    world = bpy.data.worlds.new("world")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.75, 0.78, 0.82, 1.0)
    bg.inputs[1].default_value = 0.4

    bpy.ops.object.light_add(type="SUN", location=(rw / 2 + 2, 2.5, 5.0))
    sun = bpy.context.active_object
    sun.data.energy = 1.2
    sun.data.angle = math.radians(15)
    sun.rotation_euler = (math.radians(-52), 0, math.radians(20))

    bpy.ops.object.light_add(type="AREA", location=(rw / 2, -rd / 2, 4.2))
    key = bpy.context.active_object
    key.data.energy = 60
    key.data.size = 3.5
    key.rotation_euler = (0, 0, 0)

    bpy.ops.object.light_add(type="AREA", location=(rw / 2, 2.0, 3.0))
    fill = bpy.context.active_object
    fill.data.energy = 40
    fill.data.size = 2.5
    fill.rotation_euler = (math.radians(-50), 0, 0)

    bpy.ops.object.empty_add(location=(rw / 2, -rd * 0.52, 0.15))
    target = bpy.context.active_object
    target.name = "cam_target"
    bpy.ops.object.camera_add(location=(rw / 2, 2.9, 4.0))
    cam = bpy.context.active_object
    cam.name = "deform_cam"
    cam.data.lens = 28
    cam.data.sensor_width = 36
    con = cam.constraints.new("TRACK_TO")
    con.target = target
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    bpy.context.scene.camera = cam
    return cam


# ---------------------------------------------------------------- furniture
def category_of(asset):
    key = (asset["id"] + " " + asset.get("name", "")).lower()
    for cat, words in (
        ("bed", ["bed", "床"]),
        ("nightstand", ["nightstand", "床头柜"]),
        ("sofa", ["sofa", "沙发"]),
        ("wardrobe", ["wardrobe", "衣柜"]),
        ("desk", ["desk", "书桌", "桌"]),
        ("chair", ["chair", "椅"]),
        ("bookshelf", ["bookshelf", "书架"]),
    ):
        if any(w in key for w in words):
            return cat
    return "box"


def build_furniture(asset, pal, clay=False, mock=False):
    """参数化分件家具（agent 建模后端）；局部坐标 x∈[-w/2,w/2], y∈[-d/2,d/2], z∈[0,h]，前面=+y。"""
    aid = asset["id"]
    fp = asset["footprint"]
    w, d, h = fp["width"], fp["depth"], fp["height"]
    cat = category_of(asset)
    if clay or mock:
        pal = {k: {"color": [0.85, 0.84, 0.81], "roughness": 0.9} for k in DEFAULT_PALETTE}
    m_wood = mat(f"{aid}_wood", pal["wood"])
    m_fab = mat(f"{aid}_fabric", pal["fabric"])
    m_met = mat(f"{aid}_metal", pal["metal"])
    m_acc = mat(f"{aid}_accent", pal["accent"])
    m_wht = mat(f"{aid}_white", pal["white"])

    bpy.ops.object.empty_add(location=(0, 0, 0))
    root = bpy.context.active_object
    root.name = aid
    parts = []

    def add(name, sx, sy, sz, loc, m, bev=0.012):
        ob = box(f"{aid}__{name}", sx, sy, sz, loc, m, bevel=bev)
        parts.append(ob)
        return ob

    if cat == "bed":
        add("frame", w, d, 0.22, (0, 0, 0.11), m_wood, 0.02)
        add("mattress", w * 0.94, d * 0.92, 0.18, (0, 0.02, 0.31), m_wht, 0.04)
        add("duvet", w * 0.96, d * 0.62, 0.10, (0, d * 0.16, 0.42), m_fab, 0.04)
        add("headboard", w, 0.07, 0.65, (0, -d / 2 + 0.035, 0.55), m_wood, 0.02)
        for sx in (-1, 1):
            add(
                f"pillow_{sx}",
                w * 0.36,
                0.32,
                0.10,
                (sx * w * 0.24, -d / 2 + 0.28, 0.45),
                m_wht,
                0.04,
            )
    elif cat == "nightstand":
        add("body", w, d, h * 0.82, (0, 0, h * 0.41 + 0.06), m_wood, 0.015)
        add("drawer", w * 0.82, 0.02, h * 0.3, (0, d / 2 - 0.01, h * 0.5), m_acc, 0.008)
        add("handle", w * 0.3, 0.02, 0.02, (0, d / 2 + 0.005, h * 0.5), m_met, 0.004)
        for sx in (-1, 1):
            for sy in (-1, 1):
                add(
                    f"leg_{sx}_{sy}",
                    0.04,
                    0.04,
                    0.06,
                    (sx * (w / 2 - 0.05), sy * (d / 2 - 0.05), 0.03),
                    m_met,
                    0.004,
                )
    elif cat == "sofa":
        add("base", w, d * 0.9, 0.18, (0, 0.02, 0.14), m_wood, 0.02)
        add("back", w, 0.16, h * 0.62, (0, -d / 2 + 0.08, h * 0.5), m_fab, 0.04)
        for sx in (-1, 1):
            add(
                f"arm_{sx}",
                0.14,
                d * 0.9,
                h * 0.45,
                (sx * (w / 2 - 0.07), 0.02, h * 0.36),
                m_fab,
                0.04,
            )
            add(
                f"seat_{sx}",
                (w - 0.3) / 2 - 0.02,
                d * 0.62,
                0.14,
                (sx * (w - 0.3) / 4, 0.08, 0.30),
                m_fab,
                0.04,
            )
            add(
                f"backcushion_{sx}",
                (w - 0.3) / 2 - 0.04,
                0.12,
                h * 0.34,
                (sx * (w - 0.3) / 4, -d / 2 + 0.2, h * 0.55),
                m_acc,
                0.04,
            )
        for sx in (-1, 1):
            for sy in (-1, 1):
                add(
                    f"leg_{sx}_{sy}",
                    0.05,
                    0.05,
                    0.05,
                    (sx * (w / 2 - 0.08), sy * (d / 2 - 0.1), 0.025),
                    m_met,
                    0.004,
                )
    elif cat == "wardrobe":
        add("body", w, d, h, (0, 0, h / 2), m_wood, 0.015)
        for sx in (-1, 1):
            add(
                f"door_{sx}",
                w / 2 - 0.03,
                0.02,
                h - 0.12,
                (sx * w / 4, d / 2 - 0.005, h / 2),
                m_acc,
                0.008,
            )
            add(
                f"handle_{sx}", 0.02, 0.03, 0.18, (sx * 0.05, d / 2 + 0.015, h * 0.52), m_met, 0.004
            )
    elif cat == "desk":
        add("top", w, d, 0.04, (0, 0, h - 0.02), m_wood, 0.012)
        for sx in (-1, 1):
            add(
                f"side_{sx}",
                0.04,
                d * 0.9,
                h - 0.04,
                (sx * (w / 2 - 0.04), 0, (h - 0.04) / 2),
                m_wood,
                0.008,
            )
        add("modesty", w * 0.86, 0.03, h * 0.4, (0, -d / 2 + 0.06, h * 0.55), m_wood, 0.008)
    elif cat == "chair":
        add("seat", w * 0.9, d * 0.9, 0.06, (0, 0, h * 0.5), m_fab, 0.02)
        add("back", w * 0.86, 0.05, h * 0.42, (0, -d / 2 + 0.05, h * 0.73), m_fab, 0.02)
        for sx in (-1, 1):
            for sy in (-1, 1):
                add(
                    f"leg_{sx}_{sy}",
                    0.035,
                    0.035,
                    h * 0.5,
                    (sx * (w / 2 - 0.06), sy * (d / 2 - 0.06), h * 0.25),
                    m_met,
                    0.004,
                )
    elif cat == "bookshelf":
        add("back", w, 0.025, h, (0, -d / 2 + 0.0125, h / 2), m_wood, 0.008)
        for sx in (-1, 1):
            add(f"side_{sx}", 0.03, d, h, (sx * (w / 2 - 0.015), 0, h / 2), m_wood, 0.008)
        for k in range(5):
            z = 0.03 + k * (h - 0.06) / 4
            add(f"shelf_{k}", w - 0.06, d * 0.92, 0.025, (0, 0.01, z), m_wood, 0.006)
            if k < 4:
                n = 3 + (k % 3)
                for b in range(n):
                    bw = (w - 0.12) / 6
                    add(
                        f"book_{k}_{b}",
                        bw * 0.8,
                        d * 0.6,
                        (h - 0.06) / 4 * 0.62,
                        (-w / 2 + 0.08 + bw * (b + 0.5), 0.02, z + 0.015 + (h - 0.06) / 8 * 0.62),
                        m_acc if b % 2 else m_fab,
                        0.004,
                    )
    else:
        add("body", w, d, h, (0, 0, h / 2), m_wood, 0.02)

    for ob in parts:
        ob.parent = root
    return root, cat


def place_root(root, pose):
    location, yaw = pose_to_blender(pose)
    root.location = Vector(location)
    root.rotation_euler = (0.0, 0.0, yaw)


# ---------------------------------------------------------------- HUD
def build_hud(cam):
    m = bpy.data.materials.new("hud")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs[0].default_value = (0.92, 0.95, 1.0, 1.0)
    em.inputs[1].default_value = 1.0
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])

    def text(name, body, size, loc, align="LEFT"):
        bpy.ops.object.text_add(location=(0, 0, 0))
        t = bpy.context.active_object
        t.name = name
        t.data.body = body
        t.data.size = size
        t.data.align_x = align
        t.data.materials.append(m)
        t.parent = cam
        t.location = loc
        t.rotation_euler = (0, 0, 0)
        return t

    d = 2.0
    text("hud_title", "ANTARA / DEFORM MODULE", 0.062, (-1.06, 0.56, -d))
    text("hud_step", "", 0.05, (1.06, 0.56, -d), "RIGHT")
    text("hud_note", HUD_NOTE, 0.030, (-1.06, -0.585, -d))
    text("hud_frame", "", 0.034, (1.06, -0.585, -d), "RIGHT")
    return bpy.data.objects["hud_step"], bpy.data.objects["hud_frame"]


# ---------------------------------------------------------------- QA
def run_qa(data):
    return run_contract_qa(data, ARGS.sidecar, ARGS.assets)


# ---------------------------------------------------------------- stages
def stage_whitebox(data):
    reset_scene()
    set_engine(bpy.context.scene, ARGS.engine, ARGS.samples)
    build_room(data, DEFAULT_PALETTE, clay=True)
    cam = build_lights_camera(data)
    roots = {}
    for a in data["assets"]:
        root, _ = build_furniture(a, DEFAULT_PALETTE, clay=True)
        place_root(root, a["base"])
        roots[a["id"]] = root
    out = pathlib.Path(ARGS.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    print(f"[whitebox] OK {out}")
    if not ARGS.references_dir and not ARGS.references_manifest:
        return
    if not ARGS.references_dir or not ARGS.references_manifest:
        raise SystemExit("whitebox references require --references-dir and --references-manifest")

    references_dir = pathlib.Path(ARGS.references_dir).resolve()
    references_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = pathlib.Path(ARGS.references_manifest).resolve()
    scene = bpy.context.scene
    original_resolution = (scene.render.resolution_x, scene.render.resolution_y)
    original_camera = cam.location.copy()
    target = bpy.data.objects["cam_target"]
    original_target = target.location.copy()
    room_objects = [
        ob for ob in bpy.data.objects if ob.name == "floor" or ob.name.startswith("wall_")
    ]
    furniture_objects = {aid: {root, *root.children_recursive} for aid, root in roots.items()}
    assets = []
    scene.render.resolution_x = 768
    scene.render.resolution_y = 768
    for asset in data["assets"]:
        aid = asset["id"]
        if pathlib.Path(aid).name != aid or aid in {".", ".."}:
            raise SystemExit(f"unsafe furniture id for reference image: {aid}")
        for ob in room_objects:
            ob.hide_render = True
        for other_id, objects in furniture_objects.items():
            if other_id != aid:
                for ob in objects:
                    ob.hide_render = True
        for ob in furniture_objects[aid]:
            ob.hide_render = False
        bpy.context.view_layer.update()
        points = []
        for ob in furniture_objects[aid]:
            if ob.type == "MESH":
                points.extend(ob.matrix_world @ Vector(corner) for corner in ob.bound_box)
        if not points:
            raise SystemExit(f"furniture has no renderable mesh: {aid}")
        minimum = Vector(tuple(min(point[axis] for point in points) for axis in range(3)))
        maximum = Vector(tuple(max(point[axis] for point in points) for axis in range(3)))
        center = (minimum + maximum) / 2
        max_dimension = max(maximum - minimum)
        fov = 2 * math.atan(cam.data.sensor_width / (2 * cam.data.lens))
        distance = max_dimension / (2 * math.tan(fov / 2)) * 1.3
        target.location = center
        cam.location = center + Vector((1.0, -1.25, 0.85)).normalized() * distance
        image = references_dir / f"{aid}.png"
        scene.render.filepath = str(image)
        bpy.ops.render.render(write_still=True)
        assets.append(
            {
                "id": aid,
                "category": category_of(asset),
                "image": str(image.relative_to(manifest_path.parent)),
                "sha256": sha256_file(image),
                "footprint": asset["footprint"],
                "visualOnly": True,
                "source": "isolated-whitebox-mesh",
            }
        )
        print(f"[whitebox] reference {aid} → {image}")
    manifest = {
        "schema": SCHEMA_REFERENCES,
        "generator": "robomo/RM/robomo/demo/antara_deform_render.py whitebox",
        "contentScope": "furniture-only",
        "coordinateContract": COORDINATE_CONTRACT,
        "visualOnly": True,
        "assets": assets,
        "note": "每件家具独立白模；整房风格图仅用于构图，不能替代 asset-bound 分件参考。",
    }
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    cam.location = original_camera
    target.location = original_target
    scene.render.resolution_x, scene.render.resolution_y = original_resolution
    print(f"[whitebox] references manifest OK {manifest_path} assets={len(assets)}")


def stage_refine(data):
    reset_scene()
    set_engine(bpy.context.scene, ARGS.engine, ARGS.samples)
    pal = load_palette(ARGS.palette)
    build_room(data, pal)
    build_lights_camera(data)
    sidecar_assets = []
    roots = []
    for a in data["assets"]:
        root, cat = build_furniture(a, pal, mock=ARGS.mock)
        place_root(root, a["base"])
        roots.append(root)
        sidecar_assets.append(
            {
                "id": a["id"],
                "node": root.name,
                "category": cat,
                "footprint": a["footprint"],
                "visualOnly": True,
                "materials": ["wood", "fabric", "metal", "accent", "white"],
            }
        )
    out = pathlib.Path(ARGS.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for root in roots:
        root.select_set(True)
        for child in root.children_recursive:
            child.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(out), export_format="GLB", export_apply=True, use_selection=True
    )
    sidecar = {
        "schema": SCHEMA_SIDECAR,
        "generator": "robomo/RM/robomo/demo/antara_deform_render.py refine",
        "backend": "mock" if ARGS.mock else "agent-blender",
        "mock": bool(ARGS.mock),
        "visualOnly": True,
        "contentScope": "furniture-only",
        "coordinateContract": COORDINATE_CONTRACT,
        "glb": out.name,
        "glbSha256": sha256_file(out),
        "palette": ARGS.palette or "default",
        "stylizedReference": ARGS.stylized or None,
        "assets": sidecar_assets,
        "note": "细化网格仅视觉资产，永不进判定链；无关节语义/物理，进执行链须 F26 登记",
    }
    if ARGS.sidecar:
        pathlib.Path(ARGS.sidecar).write_text(
            json.dumps(sidecar, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    if ARGS.preview:
        bpy.context.scene.render.filepath = str(pathlib.Path(ARGS.preview).resolve())
        bpy.ops.render.render(write_still=True)
    print(f"[refine] OK {out}  assets={len(sidecar_assets)}  backend={sidecar['backend']}")


def _contained_path(base, value):
    if (
        not isinstance(value, str)
        or not value
        or "\\" in value
        or pathlib.Path(value).is_absolute()
    ):
        raise SystemExit(f"unsafe sidecar path: {value!r}")
    base = pathlib.Path(base).resolve()
    target = (base / value).resolve()
    if not target.is_relative_to(base) or target == base:
        raise SystemExit(f"sidecar path escapes package: {value!r}")
    return target


def stage_assemble(data):
    if not ARGS.models_dir or not ARGS.sidecar:
        raise SystemExit("assemble requires --models-dir and --sidecar")
    reset_scene()
    sidecar_path = pathlib.Path(ARGS.sidecar).resolve()
    sidecar = json.loads(sidecar_path.read_text(encoding="utf-8"))
    if sidecar.get("schema") != SCHEMA_SIDECAR_1_1 or sidecar.get("visualOnly") is not True:
        raise SystemExit("assemble requires deform.assets/1.1 visualOnly sidecar")
    entries = sidecar.get("assets")
    frame_ids = [asset.get("id") for asset in data["assets"]]
    if (
        not isinstance(entries, list)
        or len(entries) != len(frame_ids)
        or any(not isinstance(entry, dict) for entry in entries)
        or [entry.get("id") for entry in entries] != frame_ids
    ):
        raise SystemExit("assemble sidecar identity set does not match frames")
    wrappers = []
    for index, entry in enumerate(entries):
        aid = entry.get("id")
        if (
            not isinstance(aid, str)
            or not 0 < len(aid.encode("utf-8")) <= 60
            or not aid.replace("_", "").replace("-", "").isalnum()
        ):
            raise SystemExit(f"unsafe or overlong furniture id: {aid!r}")
        if entry.get("node") != aid or entry.get("visualOnly") is not True:
            raise SystemExit(f"assemble node/visualOnly mismatch: {aid}")
        glb_entry = entry.get("glb")
        job = entry.get("job")
        if not isinstance(glb_entry, dict) or not isinstance(job, dict):
            raise SystemExit(f"assemble glb/job container invalid: {aid}")
        model = _contained_path(sidecar_path.parent, glb_entry.get("uri"))
        digest = glb_entry.get("sha256")
        if not model.is_file() or sha256_file(model) != digest:
            raise SystemExit(f"raw GLB missing or digest mismatch: {aid}")
        state_path = _contained_path(sidecar_path.parent, job.get("stateFile"))
        state = json.loads(state_path.read_text(encoding="utf-8"))
        if not isinstance(state, dict):
            raise SystemExit(f"job state container invalid: {aid}")
        reference = _contained_path(state_path.parent, state.get("referenceFile"))
        transform = entry.get("localTransform")
        if not isinstance(transform, dict):
            raise SystemExit(f"visual transform container invalid: {aid}")
        scale = transform.get("scale")
        translation = transform.get("translation")
        rotation = transform.get("rotationQuaternion")
        if (
            state.get("status") != "succeeded"
            or state.get("assetId") != aid
            or state.get("providerTaskId") != job.get("providerTaskId")
            or state.get("glbSha256") != digest
            or state.get("imageSha256") != job.get("referenceSha256")
            or sha256_file(reference) != job.get("referenceSha256")
            or state.get("visualNormalization") != transform
            or transform.get("visualOnly") is not True
            or transform.get("source") != "visual_fit"
            or not isinstance(scale, list)
            or len(scale) != 3
            or not all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0 for v in scale)
            or not isinstance(translation, list)
            or len(translation) != 3
            or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in translation)
            or rotation != [0, 0, 0, 1]
        ):
            raise SystemExit(f"raw model provenance or visual transform mismatch: {aid}")
        raw_audit = inspect_glb(model, {"glb": model.name, "glbSha256": digest, "assets": []})
        if not all(
            check["pass"]
            for check in raw_audit["checks"]
            if check["name"] != "glb_roots_match_sidecar"
        ):
            raise SystemExit(f"raw GLB contract failed: {aid}: {raw_audit['checks']}")
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(model))
        imported = set(bpy.data.objects) - before
        if not imported:
            raise SystemExit(f"raw GLB imported no objects: {aid}")
        for object_index, ob in enumerate(imported):
            ob.name = f"m{index:02d}_{object_index:03d}_{ob.name}"[:63]
        wrapper = bpy.data.objects.new(f"__wrapper_{index:02d}", None)
        bpy.context.scene.collection.objects.link(wrapper)
        top_level = [ob for ob in imported if ob.parent not in imported]
        if not top_level:
            raise SystemExit(f"raw GLB has no root object: {aid}")
        for ob in top_level:
            ob.parent = wrapper
        wrapper.scale = scale
        wrapper.location = translation
        wrapper.name = aid
        wrappers.append((aid, wrapper))

    out = pathlib.Path(ARGS.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for _, wrapper in wrappers:
        wrapper.select_set(True)
        for child in wrapper.children_recursive:
            child.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(out), export_format="GLB", export_apply=False, use_selection=True
    )
    sidecar["glb"] = out.name
    sidecar["glbSha256"] = sha256_file(out)
    sidecar_path.write_text(json.dumps(sidecar, ensure_ascii=False, indent=2), encoding="utf-8")
    qa = run_contract_qa(data, sidecar_path, out)
    if not qa["ok"]:
        print(json.dumps(qa, ensure_ascii=False, indent=2))
        raise SystemExit("assembled GLB contract QA failed")

    if ARGS.preview:
        roots = {}
        for index, (aid, wrapper) in enumerate(wrappers):
            anchor = bpy.data.objects.new(f"__preview_anchor_{index:02d}", None)
            bpy.context.scene.collection.objects.link(anchor)
            wrapper.parent = anchor
            roots[aid] = anchor
        build_room(data, load_palette(ARGS.palette))
        build_lights_camera(data)
        for asset in data["assets"]:
            place_root(roots[asset["id"]], asset["base"])
        set_engine(bpy.context.scene, ARGS.engine, ARGS.samples)
        preview = pathlib.Path(ARGS.preview).resolve()
        preview.parent.mkdir(parents=True, exist_ok=True)
        bpy.context.scene.render.filepath = str(preview)
        bpy.ops.render.render(write_still=True)
    print(f"[assemble] OK {out} assets={len(wrappers)} sha256={sidecar['glbSha256']}")


def stage_video(data):
    timeline = data.get("timeline") if isinstance(data, dict) else None
    declared_fps = timeline.get("fps") if isinstance(timeline, dict) else None
    if not video_fps_matches(data, ARGS.fps):
        raise SystemExit(
            f"video fps mismatch: frames={declared_fps} render={ARGS.fps}; pass the original --fps"
        )
    qa = run_qa(data)
    if ARGS.qa_out:
        pathlib.Path(ARGS.qa_out).resolve().parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(ARGS.qa_out).write_text(
            json.dumps(qa, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    if not qa["ok"]:
        print(json.dumps(qa, ensure_ascii=False, indent=2))
        raise SystemExit("QA failed — refusing to render (fail-closed)")

    reset_scene()
    set_engine(bpy.context.scene, ARGS.engine, ARGS.samples)
    build_room(data, load_palette(ARGS.palette))
    cam = build_lights_camera(data)
    hud_step, hud_frame = build_hud(cam)

    assets_path = pathlib.Path(ARGS.assets).resolve()
    if not assets_path.is_file():
        raise SystemExit(f"refined GLB missing: {assets_path} (run refine first)")
    if not ARGS.sidecar:
        raise SystemExit("video requires --sidecar deform.assets/1.0 or 1.1")
    sidecar = json.loads(pathlib.Path(ARGS.sidecar).read_text(encoding="utf-8"))
    glb_info = inspect_glb(assets_path, sidecar)
    before_import = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(assets_path))
    imported = set(bpy.data.objects) - before_import
    roots = {}
    for index, entry in enumerate(sidecar["assets"]):
        node = entry["node"]
        ob = bpy.data.objects.get(node)
        if ob is None or ob not in imported:
            raise SystemExit(f"sidecar GLB root not imported uniquely: {node}")
        anchor = bpy.data.objects.new(f"__antara_anchor_{index:02d}", None)
        bpy.context.scene.collection.objects.link(anchor)
        ob.parent = anchor
        roots[entry["id"]] = anchor
    if set(roots) != {a["id"] for a in data["assets"]}:
        raise SystemExit("sidecar identity set does not match frames assets")
    print(
        f"[video] sidecar-bound GLB consumed: {len(roots)} roots / "
        f"{glb_info['nodeCount']} nodes / {glb_info['meshCount']} meshes"
    )

    frames = data["frames"][: ARGS.limit] if ARGS.limit else data["frames"]
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="antara_deform_frames_"))
    total = data["timeline"]["frameCount"]
    for k, fr in enumerate(frames):
        for p in fr["poses"]:
            place_root(roots[p["id"]], p)
        hud_step.data.body = (
            "TRANSITION COMPLETE - FINAL STATE"
            if fr["activeStep"] < 0
            else (
                f"STEP {fr['activeStep'] + 1}/{len(data['steps'])} - "
                f"{data['steps'][fr['activeStep']]['assetId']}"
            )
        )
        hud_frame.data.body = (
            f"frame {fr['i'] + 1:04d}/{total}   x{data['timeline']['timeScale']:.2f}"
        )
        bpy.context.scene.render.filepath = str(tmp / f"frame_{k:05d}.png")
        bpy.ops.render.render(write_still=True)
        if k and k % 60 == 0:
            print(f"[video] {k}/{len(frames)}")

    ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    out = pathlib.Path(ARGS.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg,
        "-y",
        "-framerate",
        str(ARGS.fps),
        "-i",
        str(tmp / "frame_%05d.png"),
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-metadata",
        "title=Antara Deform Module - illustrative, not validation evidence",
        str(out),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(proc.stderr[-2000:])
        raise SystemExit(3)
    shutil.rmtree(tmp, ignore_errors=True)
    print(
        f"[video] OK {out}  {out.stat().st_size / 1e6:.2f} MB  {len(frames)} frames @ {ARGS.fps}fps"
    )


ARGS = parse_args()
DATA = load_frames(ARGS.frames)
if ARGS.stage == "whitebox":
    stage_whitebox(DATA)
elif ARGS.stage == "refine":
    stage_refine(DATA)
elif ARGS.stage == "assemble":
    stage_assemble(DATA)
else:
    stage_video(DATA)

from __future__ import annotations

import argparse
import hashlib
import json
import math
import pathlib
import re
import struct
import sys
import urllib.parse

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

HERE = pathlib.Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from antara_render_contract import (  # noqa: E402
    COORDINATE_CONTRACT,
    SCHEMA_FRAMES,
    inspect_glb,
    run_contract_qa,
)

SCHEMA_PROJECTION = "robomo.room-preview.projection/1.0"


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Antara room projection probe")
    parser.add_argument("--frames", required=True)
    parser.add_argument("--sidecar", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    if argv is None:
        argv = sys.argv
        argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    return parser.parse_args(argv)


def sample_indices(data):
    timeline = data["timeline"]
    frame_count = timeline["frameCount"]
    fps = timeline["fps"]
    time_scale = timeline["timeScale"]
    indices = {0, (frame_count - 1) // 2, frame_count - 1}
    for step in data["steps"]:
        for time in (step["t0"], step["t1"]):
            indices.add(max(0, min(frame_count - 1, math.floor(time / time_scale * fps + 0.5))))
    return sorted(indices)


def safe_relative(value):
    if not isinstance(value, str) or not value or "\\" in value or value.startswith("/"):
        raise ValueError(f"unsafe relative path: {value!r}")
    if re.match(r"^[A-Za-z]:", value) or urllib.parse.urlsplit(value).scheme:
        raise ValueError(f"unsafe relative path: {value!r}")
    parts = value.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise ValueError(f"unsafe relative path: {value!r}")
    return parts


def contained_file(base, relative):
    parts = safe_relative(relative)
    candidate = base.joinpath(*parts).resolve()
    if not candidate.is_relative_to(base.resolve()):
        raise ValueError(f"path escapes package: {relative!r}")
    return candidate


def validate_glb_dependencies(glb_path, sidecar_path):
    raw = glb_path.read_bytes()
    if len(raw) < 20 or raw[:4] != b"glTF":
        raise ValueError("invalid GLB header")
    version, declared = struct.unpack_from("<II", raw, 4)
    if version != 2 or declared != len(raw):
        raise ValueError("invalid GLB version or length")
    offset = 12
    gltf = None
    while offset + 8 <= len(raw):
        length, kind = struct.unpack_from("<II", raw, offset)
        offset += 8
        if offset + length > len(raw):
            raise ValueError("GLB chunk out of bounds")
        if kind == 0x4E4F534A and gltf is None:
            gltf = json.loads(raw[offset : offset + length].decode("utf-8"))
        offset += length
    if not isinstance(gltf, dict):
        raise ValueError("GLB missing JSON chunk")
    base = sidecar_path.resolve().parent
    dependencies = []
    for key in ("buffers", "images"):
        for entry in gltf.get(key, []):
            if not isinstance(entry, dict) or not isinstance(entry.get("uri"), str):
                continue
            uri = urllib.parse.unquote(entry["uri"])
            if uri.startswith("data:"):
                continue
            path = contained_file(base, uri)
            if not path.is_file():
                raise ValueError(f"missing GLB dependency: {uri}")
            dependencies.append(path.relative_to(base).as_posix())
    names = [node.get("name") for node in gltf.get("nodes", []) if isinstance(node, dict)]
    environments = [
        name
        for name in names
        if isinstance(name, str) and (name == "floor" or re.match(r"^wall(?:_|$)", name, re.I))
    ]
    if environments:
        raise ValueError(f"duplicate environment nodes: {environments}")
    return sorted(set(dependencies))


def to_antara(vector):
    return [vector.x, vector.z, -vector.y]


def object_bounds(root):
    points = []
    for object_item in root.children_recursive:
        if object_item.type != "MESH":
            continue
        for corner in object_item.bound_box:
            points.append(object_item.matrix_world @ Vector(corner))
    if not points:
        raise ValueError(f"furniture root has no mesh bounds: {root.name}")
    antara_points = [to_antara(point) for point in points]
    return {
        "min": [min(point[axis] for point in antara_points) for axis in range(3)],
        "max": [max(point[axis] for point in antara_points) for axis in range(3)],
    }


def world_aabb_corners(bounds):
    return [
        Vector((x, y, z))
        for x in (bounds["min"][0], bounds["max"][0])
        for y in (bounds["min"][1], bounds["max"][1])
        for z in (bounds["min"][2], bounds["max"][2])
    ]


def screen_bounds(bounds, scene, camera):
    points = [
        world_to_camera_view(scene, camera, to_blender(point))
        for point in world_aabb_corners(bounds)
    ]
    return {
        "min": [min(point.x for point in points), min(point.y for point in points)],
        "max": [max(point.x for point in points), max(point.y for point in points)],
    }


def to_blender(point):
    return Vector((point[0], -point[2], point[1]))


def place_root(root, pose):
    root.location = (pose["x"], -pose["z"], 0.0)
    root.rotation_euler = (0.0, 0.0, pose["yaw"])


def build_camera(data, width, height):
    room = data["room"]
    bpy.ops.object.empty_add(location=(room["width"] / 2, -room["depth"] * 0.52, 0.15))
    target = bpy.context.active_object
    target.name = "projection_target"
    bpy.ops.object.camera_add(location=(room["width"] / 2, 2.9, 4.0))
    camera = bpy.context.active_object
    camera.name = "projection_camera"
    camera.data.lens = 28
    camera.data.sensor_width = 36
    camera.data.sensor_fit = "HORIZONTAL"
    constraint = camera.constraints.new("TRACK_TO")
    constraint.target = target
    constraint.track_axis = "TRACK_NEGATIVE_Z"
    constraint.up_axis = "UP_Y"
    scene = bpy.context.scene
    scene.camera = camera
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    return camera


def camera_spec(data, width, height):
    horizontal_fov = 2 * math.atan(36 / (2 * 28))
    return {
        "positionAntara": [data["room"]["width"] / 2, 4.0, -2.9],
        "targetAntara": [data["room"]["width"] / 2, 0.15, data["room"]["depth"] * 0.52],
        "up": [0, 1, 0],
        "lensMm": 28,
        "sensorWidthMm": 36,
        "width": width,
        "height": height,
        "verticalFovDegrees": 2
        * math.atan(math.tan(horizontal_fov / 2) / (width / height))
        * 180
        / math.pi,
    }


def main(argv=None):
    args = parse_args(argv)
    if args.width <= 0 or args.height <= 0:
        raise ValueError("projection resolution must be positive")
    frames_path = pathlib.Path(args.frames).resolve()
    sidecar_path = pathlib.Path(args.sidecar).resolve()
    output_path = pathlib.Path(args.out).resolve()
    data = json.loads(frames_path.read_text(encoding="utf-8"))
    sidecar = json.loads(sidecar_path.read_text(encoding="utf-8"))
    if data.get("schema") != SCHEMA_FRAMES:
        raise ValueError("unsupported frames schema")
    if sidecar.get("visualOnly") is not True or sidecar.get("contentScope") != "furniture-only":
        raise ValueError("sidecar must be furniture-only and visual-only")
    glb_name = sidecar.get("glb")
    if not isinstance(glb_name, str) or pathlib.Path(glb_name).name != glb_name:
        raise ValueError("unsafe sidecar GLB filename")
    glb_path = sidecar_path.parent / glb_name
    if not glb_path.is_file():
        raise ValueError(f"missing sidecar GLB: {glb_name}")
    dependencies = validate_glb_dependencies(glb_path, sidecar_path)
    qa = run_contract_qa(data, sidecar_path, glb_path)
    glb_audit = inspect_glb(glb_path, sidecar)
    if not qa.get("ok") or not glb_audit.get("ok"):
        detail = json.dumps({"qa": qa, "glb": glb_audit}, ensure_ascii=False)
        raise ValueError(f"room contract QA failed: {detail}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    before_import = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    imported = set(bpy.data.objects) - before_import
    roots = {}
    for index, entry in enumerate(sidecar["assets"]):
        node = bpy.data.objects.get(entry["node"])
        if node is None or node not in imported:
            raise ValueError(f"sidecar root not imported uniquely: {entry['node']}")
        anchor = bpy.data.objects.new(f"__projection_anchor_{index:02d}", None)
        bpy.context.scene.collection.objects.link(anchor)
        node.parent = anchor
        roots[entry["id"]] = anchor
    if list(roots) != [asset["id"] for asset in data["assets"]]:
        raise ValueError("sidecar identity order does not match frames")
    camera = build_camera(data, args.width, args.height)
    scene = bpy.context.scene
    indices = sample_indices(data)
    samples = []
    for index in indices:
        frame = data["frames"][index]
        for pose in frame["poses"]:
            place_root(roots[pose["id"]], pose)
        bpy.context.view_layer.update()
        assets = []
        for pose in frame["poses"]:
            bounds = object_bounds(roots[pose["id"]])
            assets.append(
                {
                    "id": pose["id"],
                    "pose": {"x": pose["x"], "z": pose["z"], "yaw": pose["yaw"]},
                    "worldBoundsAntara": bounds,
                    "screenBounds": screen_bounds(bounds, scene, camera),
                }
            )
        samples.append(
            {
                "i": index,
                "tVideo": frame["tVideo"],
                "activeStep": frame["activeStep"],
                "assets": assets,
            }
        )
    report = {
        "schema": SCHEMA_PROJECTION,
        "visualOnly": True,
        "engine": "blender",
        "coordinateContract": COORDINATE_CONTRACT,
        "camera": camera_spec(data, args.width, args.height),
        "assetIds": [asset["id"] for asset in data["assets"]],
        "sampleIndices": indices,
        "samples": samples,
        "dependencies": dependencies,
        "glbSha256": hashlib.sha256(glb_path.read_bytes()).hexdigest(),
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                "ok": True,
                "out": str(output_path),
                "samples": len(samples),
                "assets": len(roots),
                "dependencies": dependencies,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()

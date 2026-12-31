from __future__ import annotations

import argparse
import hashlib
import json
import math
import pathlib
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="HERON GLB Web/Blender projection probe")
    parser.add_argument("--blend", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--drawer", required=True)
    parser.add_argument("--drawer-link", required=True)
    if argv is None:
        argv = sys.argv
        argv = argv[argv.index("--") + 1:] if "--" in argv else []
    return parser.parse_args(argv)


def mesh_bounds(root):
    points = []
    for item in [root, *root.children_recursive]:
        if item.type == "MESH" and not item.hide_render:
            points.extend(item.matrix_world @ vertex.co for vertex in item.data.vertices)
    if not points:
        raise ValueError(f"no mesh bounds: {root.name}")
    return {
        "min": [min(point[axis] for point in points) for axis in range(3)],
        "max": [max(point[axis] for point in points) for axis in range(3)],
    }


def bounds_corners(bounds):
    return [
        Vector((x, y, z))
        for x in (bounds["min"][0], bounds["max"][0])
        for y in (bounds["min"][1], bounds["max"][1])
        for z in (bounds["min"][2], bounds["max"][2])
    ]


def web_bounds(bounds):
    conversion = Matrix.Rotation(-math.pi / 2, 4, "X") @ Matrix.Rotation(-math.pi / 2, 4, "Z")
    points = [conversion @ corner for corner in bounds_corners(bounds)]
    return {
        "min": [min(point[axis] for point in points) for axis in range(3)],
        "max": [max(point[axis] for point in points) for axis in range(3)],
    }


def screen_bounds(bounds, scene, camera):
    points = [world_to_camera_view(scene, camera, corner) for corner in bounds_corners(bounds)]
    return {
        "min": [min(point.x for point in points), min(1.0 - point.y for point in points)],
        "max": [max(point.x for point in points), max(1.0 - point.y for point in points)],
    }


def main(argv=None):
    args = parse_args(argv)
    bpy.ops.wm.open_mainfile(filepath=str(pathlib.Path(args.blend).resolve()))
    blend_hash = hashlib.sha256(pathlib.Path(args.blend).resolve().read_bytes()).hexdigest()
    scene = bpy.context.scene
    camera = scene.camera
    if camera is None:
        raise ValueError("compiled scene has no camera")
    robot = bpy.data.objects.get("WORLD__ROBOT")
    motion = bpy.data.objects.get(f"JM__{args.drawer}")
    drawer = next((item for item in scene.objects if item.get("robomotion_link") == args.drawer_link), None)
    if robot is None or motion is None or drawer is None:
        raise ValueError(
            "compiled scene is missing robot, motion joint, or drawer link: "
            + json.dumps({"robot": robot is not None, "motion": motion is not None, "drawer": drawer is not None,
                          "links": [item.name for item in scene.objects if item.get("robomotion_link")]})
        )
    samples = []
    for frame in sorted({scene.frame_start, (scene.frame_start + scene.frame_end) // 2, scene.frame_end}):
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        link_bounds = mesh_bounds(drawer)
        samples.append({
            "frame": frame,
            "timeSeconds": (frame - scene.frame_start) / scene.render.fps,
            "jointPosition": motion.location.z,
            "robot": {
                "world": web_bounds(mesh_bounds(robot)),
                "screen": screen_bounds(mesh_bounds(robot), scene, camera),
            },
            "drawer": {
                "world": web_bounds(link_bounds),
                "screen": screen_bounds(link_bounds, scene, camera),
            },
        })
    output = pathlib.Path(args.out).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({
        "schema": "robomo.heron-glb.projection/1.0",
        "visualOnly": True,
        "engineeringValidation": False,
        "sourceBlendSha256": blend_hash,
        "resolution": [scene.render.resolution_x, scene.render.resolution_y],
        "samples": samples,
    }, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()

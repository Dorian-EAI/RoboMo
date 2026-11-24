"""P0-1 探针：用 Blender 自带 glTF 导入器载入铰接 GLB，dump 节点/几何/材质事实。

运行（Blender 5.3）：
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
    --python scripts/probe_gltf_import.py -- <glb> <out.json>

不用 robomotion 的 SceneSpec 编译器，只读原始 GLB：目的是拿到导入器实际行为，
供 Web 侧 articulated-glb.ts 的解析结果做对照。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import bpy
import addon_utils

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if len(argv) != 2:
    raise SystemExit("usage: blender --background --python probe_gltf_import.py -- <glb> <out.json>")
source = Path(argv[0]).resolve(strict=True)
output = Path(argv[1]).resolve()

bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.gltf(filepath=str(source))


def vec(value) -> list[float]:
    return [float(v) for v in value]


def matrix(value) -> list[list[float]]:
    return [[float(value[row][col]) for col in range(4)] for row in range(4)]


objects = []
for obj in bpy.data.objects:
    item = {
        "name": obj.name,
        "type": obj.type,
        "parent": obj.parent.name if obj.parent else None,
        "location": vec(obj.location),
        "rotation_euler": vec(obj.rotation_euler),
        "scale": vec(obj.scale),
        "matrix_world": matrix(obj.matrix_world),
    }
    if obj.type == "MESH":
        vertices = [obj.matrix_world @ vertex.co for vertex in obj.data.vertices]
        if vertices:
            item["world_aabb"] = {
                "min": [min(v[i] for v in vertices) for i in range(3)],
                "max": [max(v[i] for v in vertices) for i in range(3)],
            }
            # 逐顶点反变换回资产 Z-up 空间后再取 AABB；对旋转后的包围盒整体旋转会放大误差。
            source_space = [[v.x, v.z, -v.y] for v in vertices]
            item["world_aabb_source_space"] = {
                "min": [min(v[i] for v in source_space) for i in range(3)],
                "max": [max(v[i] for v in source_space) for i in range(3)],
            }
        item["vertex_count"] = len(obj.data.vertices)
        item["polygon_count"] = len(obj.data.polygons)
        item["materials"] = [
            {
                "name": material.name if material else None,
                "use_nodes": bool(material.use_nodes) if material else False,
                "images": [
                    node.image.name
                    for node in (material.node_tree.nodes if material and material.use_nodes else [])
                    if getattr(node, "type", "") == "TEX_IMAGE" and node.image
                ],
            }
            for material in obj.data.materials
        ]
    objects.append(item)

gltf_version = None
for module in addon_utils.modules():
    if module.__name__ in {"io_scene_gltf2", "bl_ext.blender_org.io_scene_gltf2"}:
        gltf_version = getattr(module, "bl_info", {}).get("version")

report = {
    "blender_version": list(bpy.app.version),
    "gltf_addon_version": gltf_version,
    "source": str(source),
    "objects": sorted(objects, key=lambda item: item["name"]),
}
output.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"P0-1 probe: {len(objects)} objects -> {output}")

"""P0-1 对照：Blender glTF 导入器 vs Web articulated-glb 解析结果。

输入为 probe_gltf_import.py 与 dump-web-articulated.mjs 的 JSON 产物。
重点回答三件事：节点名保真、轴向/单位变换、网格与 AABB 是否一致。
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path


def rx90(point: list[float]) -> list[float]:
    """glTF(Y-up) → Blender(Z-up)：(x, y, z) → (x, -z, y)。"""
    return [point[0], -point[2], point[1]]


def rx_minus_90(point: list[float]) -> list[float]:
    """Blender(Z-up) → Web 资产空间：(x, y, z) → (x, z, -y)。"""
    return [point[0], point[2], -point[1]]


def aabb_corners(aabb: dict) -> list[list[float]]:
    return [
        [aabb["min"][0], aabb["min"][1], aabb["min"][2]],
        [aabb["min"][0], aabb["min"][1], aabb["max"][2]],
        [aabb["min"][0], aabb["max"][1], aabb["min"][2]],
        [aabb["min"][0], aabb["max"][1], aabb["max"][2]],
        [aabb["max"][0], aabb["min"][1], aabb["min"][2]],
        [aabb["max"][0], aabb["min"][1], aabb["max"][2]],
        [aabb["max"][0], aabb["max"][1], aabb["min"][2]],
        [aabb["max"][0], aabb["max"][1], aabb["max"][2]],
    ]


def rotated_aabb(aabb: dict, transform) -> dict:
    corners = [transform(corner) for corner in aabb_corners(aabb)]
    return {
        "min": [min(corner[i] for corner in corners) for i in range(3)],
        "max": [max(corner[i] for corner in corners) for i in range(3)],
    }


def max_diff(a: dict, b: dict) -> float:
    return max(abs(a[key][axis] - b[key][axis]) for key in ("min", "max") for axis in range(3))


def compare(asset_id: str, web_path: Path, blender_path: Path) -> dict:
    web = json.loads(web_path.read_text(encoding="utf-8"))
    blender = json.loads(blender_path.read_text(encoding="utf-8"))
    objects = {item["name"]: item for item in blender["objects"]}
    web_names = {node["name"] for node in web["nodes"] if node["name"]}
    blender_names = set(objects)
    missing = sorted(web_names - blender_names)
    added = sorted(blender_names - web_names)

    joint_checks = []
    for joint in web["joints"]:
        frame_name = "joint_frame__" + joint["name"]
        item = objects.get(frame_name)
        if not item:
            joint_checks.append({"joint": joint["name"], "error": "Blender 缺节点"})
            continue
        expected = rx90(joint["origin_xyz"])
        actual = item["location"]
        joint_checks.append({
            "joint": joint["name"],
            "web_xyz": joint["origin_xyz"],
            "blender_xyz": [round(value, 6) for value in actual],
            "expected_rx90": [round(value, 6) for value in expected],
            "max_diff_m": max(abs(a - b) for a, b in zip(expected, actual)),
        })

    def link_of(name: str) -> str | None:
        cursor = objects.get(name)
        while cursor and cursor.get("parent"):
            parent = objects.get(cursor["parent"])
            if not parent:
                return None
            if parent["name"].startswith("link__"):
                return parent["name"][len("link__"):]
            cursor = parent
        return None

    blender_link_boxes: dict[str, dict] = {}
    for item in blender["objects"]:
        if item["type"] != "MESH" or "world_aabb" not in item:
            continue
        link = link_of(item["name"])
        if not link:
            continue
        box = item.get("world_aabb_source_space", item["world_aabb"])
        if link not in blender_link_boxes:
            blender_link_boxes[link] = {"min": list(box["min"]), "max": list(box["max"])}
        else:
            current = blender_link_boxes[link]
            current["min"] = [min(a, b) for a, b in zip(current["min"], box["min"])]
            current["max"] = [max(a, b) for a, b in zip(current["max"], box["max"])]

    # Web 的 link.aabb 在 link 局部系；Blender 是零姿态世界系。
    # 零姿态下差一个 joint_frame 平移，比较前把它加回去。
    joint_by_child = {joint["child"]: joint for joint in web["joints"]}
    def world_offset(link_name: str) -> list[float]:
        offset = [0.0, 0.0, 0.0]
        cursor = link_name
        while cursor in joint_by_child:
            joint = joint_by_child[cursor]
            offset = [a + b for a, b in zip(offset, joint["origin_xyz"])]
            cursor = joint["parent"]
        return offset

    box_checks = []
    for link in web["links"]:
        web_box = link["aabb"]
        if web_box:
            offset = world_offset(link["name"])
            web_box = {
                "min": [a + b for a, b in zip(web_box["min"], offset)],
                "max": [a + b for a, b in zip(web_box["max"], offset)],
            }
        blender_box = blender_link_boxes.get(link["name"])
        if not web_box or not blender_box:
            box_checks.append({"link": link["name"], "error": "缺包围盒"})
            continue
        back = blender_box  # 探针已逐顶点反变换回资产空间
        box_checks.append({
            "link": link["name"],
            "web_aabb_world_zero_pose": web_box,
            "blender_aabb_undo_rx90": back,
            "max_diff_m": max_diff(web_box, back),
        })

    mesh_count = sum(1 for item in blender["objects"] if item["type"] == "MESH")
    materials = sorted({
        material["name"]
        for item in blender["objects"] if item["type"] == "MESH"
        for material in item.get("materials", []) if material["name"]
    })
    images = sorted({
        image
        for item in blender["objects"] if item["type"] == "MESH"
        for material in item.get("materials", []) for image in material.get("images", [])
    })
    worst_joint = max((item.get("max_diff_m", math.inf) for item in joint_checks), default=math.inf)
    worst_box = max((item.get("max_diff_m", math.inf) for item in box_checks), default=math.inf)
    return {
        "asset_id": asset_id,
        "blender_version": blender["blender_version"],
        "gltf_addon_version": blender["gltf_addon_version"],
        "node_names": {"web": len(web_names), "blender": len(blender_names),
                       "missing_in_blender": missing, "added_in_blender": added},
        "mesh_objects": mesh_count,
        "web_mesh_refs": len(web["meshes"]),
        "joint_checks": joint_checks,
        "box_checks": box_checks,
        "worst_joint_diff_m": worst_joint,
        "worst_box_diff_m": worst_box,
        "materials": materials,
        "images": images,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("pairs", nargs="+", help="asset_id:web.json:blender.json")
    args = parser.parse_args()
    reports = []
    for pair in args.pairs:
        asset_id, web_path, blender_path = pair.split(":")
        reports.append(compare(asset_id, Path(web_path), Path(blender_path)))
    args.out.write_text(json.dumps(reports, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for report in reports:
        print(f"== {report['asset_id']}  Blender {'.'.join(map(str, report['blender_version']))} "
              f"glTF addon {report['gltf_addon_version']}")
        print(f"   节点名：Web {report['node_names']['web']} / Blender {report['node_names']['blender']}，"
              f"缺 {len(report['node_names']['missing_in_blender'])}，多 {len(report['node_names']['added_in_blender'])}")
        print(f"   网格：Blender {report['mesh_objects']} / Web 引用 {report['web_mesh_refs']}，"
              f"材质 {len(report['materials'])}，贴图 {len(report['images'])}")
        print(f"   枢轴 Rx(+90) 对照：最大差 {report['worst_joint_diff_m']:.6g} m")
        print(f"   连杆 AABB 反变换对照：最大差 {report['worst_box_diff_m']:.6g} m")


if __name__ == "__main__":
    main()

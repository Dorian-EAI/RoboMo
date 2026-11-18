#!/usr/bin/env python3
"""真实 URDF 栈：解析 → IK → FK → 整臂碰撞球检查。输入由 check-urdf-grasp.mjs 生成。"""
from __future__ import annotations

import argparse
import json
import math
import sys

import numpy as np
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "robomotion" / "src"))

from robomotion.collision import build_collision_spheres  # noqa: E402
from robomotion.kinematics import forward_kinematics, inverse_kinematics  # noqa: E402
from robomotion.urdf import parse_urdf_text  # noqa: E402

SEEDS = [
    {},
    {"joint_2": -0.6, "joint_3": 0.8},
    {"joint_1": math.pi / 2, "joint_2": -0.4, "joint_3": 0.6},
    {"joint_1": -math.pi / 2, "joint_2": -0.4, "joint_3": 0.6},
    {"joint_2": 0.5, "joint_3": -0.8},
    {"joint_1": math.pi, "joint_2": -0.5, "joint_3": 0.7},
]



def sphere_box_penetration(transforms, spheres, boxes, target_link: str):
    """返回 (最大穿透米数, 碰撞对列表)；球取自 URDF，盒取自资产。"""
    worst = 0.0
    pairs = []
    for sphere in spheres:
        transform = transforms[sphere.link_name]
        center = np.asarray(transform[:3, :3], dtype=float) @ sphere.local_center + np.asarray(transform[:3, 3], dtype=float)
        for box in boxes:
            if box["link"] == target_link:
                continue
            box_center = np.asarray(box["center"], dtype=float)
            rotation = np.asarray(box["axes"], dtype=float).T  # columns = axes
            half = np.asarray(box["half"], dtype=float)
            local = rotation.T @ (center - box_center)
            closest_local = np.clip(local, -half, half)
            closest = box_center + rotation @ closest_local
            distance = float(np.linalg.norm(center - closest))
            penetration = float(sphere.radius) - distance
            if penetration > 0.002:
                pairs.append((sphere.link_name, box["link"], round(penetration, 6)))
            worst = max(worst, penetration)
    return worst, pairs


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, type=Path)
    args = parser.parse_args()
    job = json.loads(args.input.read_text(encoding="utf-8"))

    parsed = parse_urdf_text(job["urdf_text"], asset_id=job["asset_id"])
    rig = parsed.rig
    spheres = build_collision_spheres(rig)
    print(f"\n== {job['asset_id']}")
    print(f"   URDF {len(rig.links)} 连杆 / {len(rig.joints)} 关节，末端 {job['end_link']}，碰撞球 {len(spheres)} 个")

    failures = 0
    rows = []
    for item in job["jobs"]:
        target = tuple(item["arm_point"])
        best = None
        for seed in SEEDS:
            result = inverse_kinematics(
                rig,
                job["end_link"],
                target_position=target,
                initial_positions=seed,
                max_iterations=300,
                position_tolerance_m=1e-4,
            )
            if not best or result.position_error_m < best.position_error_m:
                best = result
        transforms = forward_kinematics(rig, best.positions)
        end = transforms[job["end_link"]][:3, 3]
        residual = float(sum((float(a) - b) ** 2 for a, b in zip(end, target)) ** 0.5)

        # 球(机械臂碰撞体) vs OBB(资产连杆)：精确最近点判定，
        # 接触允许 2 mm；目标连杆自身允许接触。
        worst_penetration, colliding = sphere_box_penetration(
            transforms, spheres, item["obstacles"], item["link"]
        )
        collision_count = len(colliding)
        ok = residual <= 0.005 and worst_penetration <= 0.002
        if not ok:
            failures += 1
        rows.append((ok, item["joint"], item["reach_m"], residual, colliding))
        print(
            f"   {'✓' if ok else '✗'} {item['joint']:<22} "
            f"需伸 {item['reach_m']:.3f} m / 残差 {residual * 1000:.2f} mm / "
            f"穿透 {worst_penetration * 1000:.1f} mm / {collision_count} 对"
            + (f"（{colliding[0]}）" if colliding else "")
        )
    worst = max(rows, key=lambda row: row[3])
    verdict = "✅" if failures == 0 else "❌"
    print(f"   {verdict} {len(rows)} 目标，最差残差 {worst[3] * 1000:.2f} mm（{worst[1]}），失败 {failures}")
    if failures:
        print("❌ " + job["asset_id"])
    else:
        print("✅ " + job["asset_id"])


if __name__ == "__main__":
    main()

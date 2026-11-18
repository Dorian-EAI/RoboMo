#!/usr/bin/env python3
"""Python 侧正向运动学：读 Web 导出的 rig job，算 world_from_link 并落 JSON。

用途：验收 Web（Three）与 Python（robomotion.kinematics.forward_kinematics）
对同一份外部铰接资产在闭合 / 中间 / 限位三处的姿态一致。

job 结构（由 check-asset-fk-parity.mjs 生成）：
    {
      "rig": <SceneSpec rig 段>,
      "asset": {"asset_id": ..., "name": ...},
      "poses": [{"joint": ..., "label": ..., "value": ..., "positions": {joint: q}}],
      "links": [link name, ...]
    }
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "robomotion" / "src"))

from robomotion.kinematics import forward_kinematics  # noqa: E402
from robomotion.models import (  # noqa: E402
    GeometryKind,
    Joint,
    JointLimit,
    JointType,
    Link,
    Origin,
    PositionUnit,
    Provenance,
    ProvenanceType,
    RigIR,
    VelocityUnit,
    VisualGeometry,
)

POSITION_UNITS = {"revolute": PositionUnit.RADIAN, "continuous": PositionUnit.RADIAN,
                  "prismatic": PositionUnit.METER, "fixed": PositionUnit.RADIAN}
VELOCITY_UNITS = {"revolute": VelocityUnit.RADIAN_PER_SECOND, "continuous": VelocityUnit.RADIAN_PER_SECOND,
                  "prismatic": VelocityUnit.METER_PER_SECOND, "fixed": VelocityUnit.RADIAN_PER_SECOND}


def asset_provenance(job: dict) -> Provenance:
    """关节与几何都直接取自资产自带的 glTF extras，按权威来源标记。"""

    asset_id = job["asset"]["asset_id"]
    return Provenance(
        source_type=ProvenanceType.AUTHORITATIVE,
        source_uri=f"asset://{asset_id}/gltf-extras",
        generator="robomo articulated-glb importer",
        notes="joint_frame translation + joint_motion extras",
    )


def build_rig(job: dict) -> RigIR:
    rig = job["rig"]
    provenance = asset_provenance(job)
    links = []
    for link in rig["links"]:
        visuals = [
            VisualGeometry(
                name=visual.get("name"),
                kind=GeometryKind.BOX,
                origin=Origin(xyz_m=tuple(visual["origin"]["xyz_m"]), rpy_rad=tuple(visual["origin"]["rpy_rad"]),
                              provenance=provenance),
                box_size_m=tuple(visual["box_size_m"]),
                provenance=provenance,
            )
            for visual in link["visuals"] if visual["kind"] == "box"
        ]
        links.append(Link(name=link["name"], visuals=visuals, collisions=[], provenance=provenance))
    joints = []
    for joint in rig["joints"]:
        joint_type = joint["joint_type"]
        limit = joint.get("limit")
        joints.append(
            Joint(
                name=joint["name"],
                joint_type=JointType(joint_type),
                parent=joint["parent"],
                child=joint["child"],
                origin=Origin(xyz_m=tuple(joint["origin"]["xyz_m"]), rpy_rad=tuple(joint["origin"]["rpy_rad"]),
                              provenance=provenance),
                axis=tuple(joint["axis"]),
                limit=None if limit is None else JointLimit(
                    lower=limit["lower"],
                    upper=limit["upper"],
                    position_unit=POSITION_UNITS[joint_type],
                    velocity_unit=VELOCITY_UNITS[joint_type],
                    provenance=provenance,
                ),
                provenance=provenance,
            )
        )
    return RigIR(
        rig_id=job["asset"]["asset_id"] + "-parity",
        asset_id=job["asset"]["asset_id"],
        robot_name=job["asset"]["name"],
        links=links,
        joints=joints,
        root_link_names=list(rig["root_link_names"]),
        provenance=provenance,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()

    job = json.loads(args.input.read_text(encoding="utf-8"))
    rig = build_rig(job)
    results = []
    for pose in job["poses"]:
        transforms = forward_kinematics(rig, pose["positions"])
        results.append({
            "joint": pose["joint"],
            "label": pose["label"],
            "value": pose["value"],
            "links": {
                name: [[float(value) for value in row] for row in transforms[name]]
                for name in job["links"]
            },
        })
    args.output.write_text(json.dumps({"poses": results}, ensure_ascii=False), encoding="utf-8")
    print(f"python fk: {len(results)} poses × {len(job['links'])} links")


if __name__ == "__main__":
    main()

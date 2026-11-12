from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import pytest

from robomotion.kinematics import (
    forward_kinematics,
    inverse_kinematics,
    jacobian,
    resolve_link_track,
)
from robomotion.models import Motion, MotionKind, MoveSegment
from robomotion.motion import resolve_motion
from robomotion.urdf import parse_urdf

ROOT = Path(__file__).resolve().parents[1]


def test_forward_kinematics_rotates_forearm_focus() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")
    transforms = forward_kinematics(parsed.rig, {"shoulder_joint": 0.0, "elbow_joint": math.pi / 2})

    forearm = transforms["forearm_link"]
    local_focus = (0.0, 0.0, 0.47, 1.0)
    world = forearm @ local_focus
    assert world[0] == pytest.approx(0.47)
    assert world[2] == pytest.approx(1.0)


def test_link_track_moves_with_resolved_joint_trajectory() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")
    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"elbow_joint": 0.7},
            )
        ],
    )
    trajectory = resolve_motion(parsed.rig, motion, fps=24.0)

    track = resolve_link_track(
        parsed.rig,
        "forearm_link",
        trajectory,
        duration_seconds=trajectory.samples[-1].time_seconds,
    )

    assert track[0]["position_m"] != track[-1]["position_m"]


def test_jacobian_shape_and_basic_properties() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")
    positions = {"shoulder_joint": 0.5, "elbow_joint": 0.3}
    J = jacobian(parsed.rig, positions, "forearm_link", local_point=(0.0, 0.0, 0.6))

    assert J.shape == (6, 2)
    # Finite-difference check for translational Jacobian
    eps = 1e-6
    transforms0 = forward_kinematics(parsed.rig, positions)
    pos0 = transforms0["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + transforms0["forearm_link"][:3, 3]

    # Perturb shoulder
    pos_sh = dict(positions)
    pos_sh["shoulder_joint"] += eps
    transforms_sh = forward_kinematics(parsed.rig, pos_sh)
    pos_sh_world = transforms_sh["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + transforms_sh["forearm_link"][:3, 3]
    fd_sh = (pos_sh_world - pos0) / eps
    assert J[0, 0] == pytest.approx(fd_sh[0], abs=1e-4)
    assert J[2, 0] == pytest.approx(fd_sh[2], abs=1e-4)


def test_ik_position_only_converges() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")
    initial = {"shoulder_joint": 0.3, "elbow_joint": 0.5}
    transforms = forward_kinematics(parsed.rig, initial)
    target_pos = transforms["forearm_link"][:3, 3] + transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6])

    result = inverse_kinematics(
        parsed.rig,
        "forearm_link",
        target_position=tuple(float(x) for x in target_pos),
        initial_positions=initial,
        local_point=(0.0, 0.0, 0.6),
    )

    assert result.success
    assert result.position_error_m < 1e-4
    assert result.iterations < 50

    # Verify FK from the solution matches the target
    solved_transforms = forward_kinematics(parsed.rig, result.positions)
    solved_pos = solved_transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + solved_transforms["forearm_link"][:3, 3]
    assert solved_pos[0] == pytest.approx(target_pos[0], abs=1e-4)
    assert solved_pos[1] == pytest.approx(target_pos[1], abs=1e-4)
    assert solved_pos[2] == pytest.approx(target_pos[2], abs=1e-4)


def test_ik_respects_joint_limits() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")
    # Target far away - should still produce valid joint values within limits
    result = inverse_kinematics(
        parsed.rig,
        "forearm_link",
        target_position=(5.0, 0.0, 1.0),
        initial_positions={"shoulder_joint": 0.0, "elbow_joint": 0.0},
        local_point=(0.0, 0.0, 0.6),
        max_iterations=50,
    )

    # May not converge (out of reach), but joint values must be within limits
    for name, value in result.positions.items():
        joint = parsed.rig.joint_map[name]
        if joint.limit is not None:
            if joint.limit.lower is not None:
                assert value >= joint.limit.lower - 1e-6
            if joint.limit.upper is not None:
                assert value <= joint.limit.upper + 1e-6


def test_ik_no_movable_joints_returns_failure() -> None:
    from robomotion.models import (
        GeometryKind,
        Joint,
        JointType,
        Link,
        Origin,
        RigIR,
        VisualGeometry,
        computed_provenance,
    )

    rig = RigIR(
        rig_id="fixed-only",
        asset_id="test-asset",
        robot_name="fixed only robot",
        links=[
            Link(
                name="base",
                visuals=[
                    VisualGeometry(
                        name="v1",
                        kind=GeometryKind.BOX,
                        box_size_m=(0.1, 0.1, 0.1),
                    )
                ],
            ),
            Link(
                name="top",
                visuals=[
                    VisualGeometry(
                        name="v2",
                        kind=GeometryKind.BOX,
                        box_size_m=(0.1, 0.1, 0.1),
                    )
                ],
            ),
        ],
        joints=[
            Joint(
                name="fixed_joint",
                joint_type=JointType.FIXED,
                parent="base",
                child="top",
                origin=Origin(xyz_m=(0.0, 0.0, 0.2)),
            )
        ],
        root_link_names=["base"],
        provenance=computed_provenance(),
    )

    result = inverse_kinematics(rig, "top", target_position=(0.0, 0.0, 0.2))
    assert not result.success
    assert result.message == "no movable joints"

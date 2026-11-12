from __future__ import annotations

import math
from pathlib import Path

import pytest

from robomotion.errors import InputValidationError
from robomotion.intent import load_build_request, plan_prompt
from robomotion.models import MotionKind, ShotKind
from robomotion.urdf import parse_urdf, parse_urdf_text

ROOT = Path(__file__).resolve().parents[1]


def test_load_demo_request() -> None:
    request = load_build_request(ROOT / "examples" / "demo_request.json")

    assert request.fps == 24.0
    assert request.motion.kind == MotionKind.SEGMENTS
    assert request.shot.kind == ShotKind.ORBIT


def test_rule_planner_uses_exact_joint_name_and_converts_degrees() -> None:
    rig = parse_urdf(ROOT / "tests" / "fixtures" / "two_link_arm.urdf").rig

    request = plan_prompt("3 秒，shoulder_joint=30度，相机环绕", rig, fps=20.0)

    assert request.fps == 20.0
    assert request.motion.kind == MotionKind.SEGMENTS
    assert request.motion.duration_seconds == 3.0
    segment = request.motion.segments[0]
    assert segment.target_positions["shoulder_joint"] == pytest.approx(math.pi / 6.0)
    assert request.shot.kind == ShotKind.ORBIT


def test_rule_planner_without_joint_assignment_is_static() -> None:
    rig = parse_urdf(ROOT / "tests" / "fixtures" / "two_link_arm.urdf").rig

    request = plan_prompt("2秒产品展示，镜头推近", rig)

    assert request.motion.kind == MotionKind.STATIC
    assert request.motion.segments == []
    assert request.shot.kind == ShotKind.DOLLY


@pytest.mark.parametrize("assignment", ["slide=30度", "slide=0.2rad"])
def test_rule_planner_rejects_angular_unit_for_prismatic_joint(assignment: str) -> None:
    rig = parse_urdf_text(
        """<robot name="slider">
        <link name="base"/><link name="carriage"/>
        <joint name="slide" type="prismatic">
          <parent link="base"/><child link="carriage"/><axis xyz="1 0 0"/>
          <limit lower="0" upper="1" effort="10" velocity="1"/>
        </joint></robot>"""
    ).rig

    with pytest.raises(InputValidationError, match="angular input"):
        plan_prompt(f"2秒，{assignment}", rig)

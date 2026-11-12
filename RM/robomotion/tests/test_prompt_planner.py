"""Tests for end-to-end prompt planner."""

import pytest
from pathlib import Path

from robomotion.prompt_planner import plan_prompt_full, plan_summary
from robomotion.urdf import parse_urdf


URDF_PATH = Path(__file__).resolve().parent.parent / "examples" / "demo_robot.urdf"


@pytest.fixture
def rig():
    parsed = parse_urdf(URDF_PATH)
    return parsed.rig


class TestPlanPromptFull:
    def test_wave_with_orbit_chinese(self, rig):
        result = plan_prompt_full("机械臂挥手打招呼，镜头环绕，3秒", rig)

        assert result.template_used == "wave"
        assert result.camera_style == "orbit"
        assert result.duration_seconds == 3.0
        assert result.request.motion.segments is not None
        assert len(result.request.motion.segments) > 0

    def test_arm_lift_english(self, rig):
        result = plan_prompt_full("lift the arm up, 4 seconds", rig)

        assert result.template_used == "arm_lift"
        assert result.duration_seconds == 4.0

    def test_turntable_wide_angle(self, rig):
        result = plan_prompt_full("转台旋转展示，广角镜头", rig)

        assert result.template_used == "turntable"
        assert result.request.shot.focal_length_mm == 24.0

    def test_swing_with_dolly(self, rig):
        result = plan_prompt_full("机械臂来回摆动，推拉镜头，5秒", rig)

        assert result.template_used == "swing"
        assert result.camera_style == "dolly"
        assert result.duration_seconds == 5.0

    def test_no_template_falls_back_static(self, rig):
        result = plan_prompt_full("随便拍一下", rig)

        assert result.template_used is None
        from robomotion.models import MotionKind
        assert result.request.motion.kind == MotionKind.STATIC
        assert len(result.warnings) > 0

    def test_default_camera_static(self, rig):
        result = plan_prompt_full("抬臂", rig)

        assert result.camera_style is None
        from robomotion.models import ShotKind
        assert result.request.shot.kind == ShotKind.STATIC

    def test_default_duration(self, rig):
        result = plan_prompt_full("挥手", rig, default_duration=6.0)
        assert result.duration_seconds == 6.0

    def test_fps_passed_through(self, rig):
        result = plan_prompt_full("挥手", rig, fps=60.0)
        assert result.request.fps == 60.0

    def test_seed_passed_through(self, rig):
        result = plan_prompt_full("挥手", rig, seed=42)
        assert result.request.seed == 42

    def test_constraints_include_template(self, rig):
        result = plan_prompt_full("挥手", rig)
        assert any("template=wave" in c for c in result.request.constraints)

    def test_constraints_include_style(self, rig):
        result = plan_prompt_full("挥手，环绕镜头", rig)
        assert any("shot_style=orbit" in c for c in result.request.constraints)

    def test_request_has_prompt(self, rig):
        prompt = "机械臂挥手打招呼，镜头环绕"
        result = plan_prompt_full(prompt, rig)
        assert result.request.prompt == prompt

    def test_language_detected_chinese(self, rig):
        result = plan_prompt_full("机械臂挥手", rig)
        assert result.request.language == "zh-CN"

    def test_language_detected_english(self, rig):
        result = plan_prompt_full("wave hello", rig)
        assert result.request.language == "en"

    def test_joint_showcase_template(self, rig):
        result = plan_prompt_full("逐个展示关节活动", rig)
        assert result.template_used == "joint_showcase"

    def test_truck_camera(self, rig):
        result = plan_prompt_full("挥手，横移镜头", rig)
        assert result.camera_style == "truck"
        from robomotion.models import ShotKind
        assert result.request.shot.kind == ShotKind.TRUCK


class TestPlanSummary:
    def test_returns_string(self, rig):
        result = plan_prompt_full("挥手，环绕镜头，3秒", rig)
        text = plan_summary(result)
        assert isinstance(text, str)
        assert "Motion Plan Summary" in text
        assert "wave" in text.lower() or "Wave" in text
        assert "3.00s" in text

    def test_includes_warnings(self, rig):
        result = plan_prompt_full("随便拍一下", rig)
        text = plan_summary(result)
        assert "Warnings" in text

    def test_empty_warnings_not_shown(self, rig):
        result = plan_prompt_full("挥手", rig)
        text = plan_summary(result)
        # When no warnings, the warnings section should not appear
        assert "Warnings" not in text

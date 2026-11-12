"""Tests for motion templates."""

import pytest

from robomotion.models import MotionKind
from robomotion.templates import (
    apply_template,
    arm_lift_template,
    joint_showcase_template,
    list_templates,
    swing_template,
    turntable_template,
    wave_template,
)
from robomotion.urdf import parse_urdf
from pathlib import Path


URDF_PATH = Path(__file__).resolve().parent.parent / "examples" / "demo_robot.urdf"


@pytest.fixture
def rig():
    parsed = parse_urdf(URDF_PATH)
    return parsed.rig


class TestTemplateRegistry:
    def test_list_templates(self):
        templates = list_templates()
        assert "arm_lift" in templates
        assert "wave" in templates
        assert "joint_showcase" in templates
        assert "swing" in templates
        assert "turntable" in templates

    def test_apply_template_valid(self, rig):
        motion = apply_template("arm_lift", rig, duration_seconds=2.0)
        assert motion.kind == MotionKind.SEGMENTS
        assert len(motion.segments) > 0

    def test_apply_template_invalid(self, rig):
        with pytest.raises(ValueError, match="Unknown template"):
            apply_template("nonexistent", rig)


class TestArmLiftTemplate:
    def test_basic(self, rig):
        motion = arm_lift_template(rig, duration_seconds=3.0)
        assert motion.kind == MotionKind.SEGMENTS
        assert len(motion.segments) == 3  # lift + hold + lower
        assert abs(motion.duration_seconds - 3.0) < 0.1

    def test_zero_hold(self, rig):
        motion = arm_lift_template(rig, duration_seconds=2.0, hold_seconds=0.0)
        assert len(motion.segments) == 2  # just lift + lower


class TestWaveTemplate:
    def test_basic(self, rig):
        motion = wave_template(rig, duration_seconds=3.0, wave_count=2.0)
        assert motion.kind == MotionKind.SEGMENTS
        assert len(motion.segments) == 2  # prep + cycle
        assert abs(motion.duration_seconds - 3.0) < 0.1


class TestJointShowcaseTemplate:
    def test_basic(self, rig):
        motion = joint_showcase_template(rig, duration_seconds=5.0)
        assert motion.kind == MotionKind.SEGMENTS
        # 2 joints * 3 segments each (move, hold, move back) = 6
        assert len(motion.segments) == 6
        assert abs(motion.duration_seconds - 5.0) < 0.5


class TestSwingTemplate:
    def test_basic(self, rig):
        motion = swing_template(rig, duration_seconds=4.0)
        assert motion.kind == MotionKind.SEGMENTS
        assert len(motion.segments) == 2  # prep + cycle
        assert abs(motion.duration_seconds - 4.0) < 0.1


class TestTurntableTemplate:
    def test_basic(self, rig):
        motion = turntable_template(rig, duration_seconds=5.0)
        assert motion.kind == MotionKind.SEGMENTS
        assert len(motion.segments) == 3  # ramp + rotate + return
        assert abs(motion.duration_seconds - 5.0) < 0.5

    def test_respects_limits(self, rig):
        """Turntable should not exceed joint limits even with many rotations."""
        from robomotion.motion import QuinticTrajectoryBackend

        motion = turntable_template(rig, duration_seconds=3.0, rotations=5.0)
        backend = QuinticTrajectoryBackend()
        traj = backend.solve(rig, motion, fps=10.0)

        joint_map = rig.joint_map
        for joint in rig.joints:
            if joint.limit is None:
                continue
            lo = float(joint.limit.lower)
            hi = float(joint.limit.upper)
            for sample in traj.samples:
                val = sample.positions.get(joint.name, 0.0)
                assert val >= lo - 1e-6, f"{joint.name} below limit: {val} < {lo}"
                assert val <= hi + 1e-6, f"{joint.name} above limit: {val} > {hi}"

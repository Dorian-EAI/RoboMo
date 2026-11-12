"""Tests for joint inspection tools."""

import pytest
import math
from pathlib import Path

from robomotion.joint_inspector import (
    format_joint_report,
    inspect_joint,
    inspect_rig,
    validate_joint_positions,
)
from robomotion.urdf import parse_urdf


URDF_PATH = Path(__file__).resolve().parent.parent / "examples" / "demo_robot.urdf"


@pytest.fixture
def rig():
    parsed = parse_urdf(URDF_PATH)
    return parsed.rig


class TestInspectRig:
    def test_total_count(self, rig):
        report = inspect_rig(rig)
        assert report.total_joints > 0
        assert report.movable_joints + report.fixed_joints == report.total_joints

    def test_movable_joints(self, rig):
        report = inspect_rig(rig)
        # demo robot has at least 2 movable joints (shoulder + elbow)
        assert report.movable_joints >= 2

    def test_joint_info_count(self, rig):
        report = inspect_rig(rig)
        assert len(report.joint_info) == report.total_joints

    def test_source_summary(self, rig):
        report = inspect_rig(rig)
        assert len(report.source_summary) > 0
        assert sum(report.source_summary.values()) == report.total_joints

    def test_passed_flag(self, rig):
        report = inspect_rig(rig)
        # demo robot should pass basic checks
        assert isinstance(report.passed, bool)

    def test_movable_joint_names(self, rig):
        report = inspect_rig(rig)
        assert len(report.movable_joint_names) == report.movable_joints
        for name in report.movable_joint_names:
            assert isinstance(name, str)

    def test_has_issues_property(self, rig):
        report = inspect_rig(rig)
        assert isinstance(report.has_issues, bool)


class TestInspectJoint:
    def test_revolute_joint(self, rig):
        # Find a revolute joint
        revolute = None
        for joint in rig.joints:
            if joint.joint_type.value == "revolute":
                revolute = joint
                break
        assert revolute is not None

        info = inspect_joint(revolute)
        assert info.is_movable is True
        assert info.name == revolute.name
        assert info.lower_limit is not None
        assert info.upper_limit is not None
        assert info.range_of_motion is not None
        assert info.range_of_motion > 0
        assert info.mid_position is not None

    def test_fixed_joint(self, rig):
        # Find a fixed joint
        fixed = None
        for joint in rig.joints:
            if joint.joint_type.value == "fixed":
                fixed = joint
                break

        if fixed is not None:
            info = inspect_joint(fixed)
            assert info.is_movable is False
            assert info.range_of_motion is None
            assert info.lower_limit is None

    def test_axis_normalized(self, rig):
        report = inspect_rig(rig)
        for info in report.joint_info:
            if info.is_movable and info.joint_type.value in ("revolute", "prismatic"):
                # Demo URDF joints should have normalized axes
                assert info.axis_normalized

    def test_joint_has_parent_child(self, rig):
        report = inspect_rig(rig)
        for info in report.joint_info:
            assert info.parent_link
            assert info.child_link

    def test_source_type(self, rig):
        report = inspect_rig(rig)
        for info in report.joint_info:
            assert info.source_type  # should not be empty/None


class TestValidateJointPositions:
    def test_valid_positions(self, rig):
        report = inspect_rig(rig)
        # Set all movable joints to mid position
        positions = {}
        for info in report.joint_info:
            if info.is_movable and info.mid_position is not None:
                positions[info.name] = info.mid_position

        valid, violations = validate_joint_positions(rig, positions)
        assert valid is True
        assert violations == []

    def test_below_lower_limit(self, rig):
        report = inspect_rig(rig)
        movable = [j for j in report.joint_info if j.is_movable]
        assert len(movable) > 0

        joint = movable[0]
        bad_value = joint.lower_limit - 1.0 if joint.lower_limit is not None else -100.0
        positions = {joint.name: bad_value}

        valid, violations = validate_joint_positions(rig, positions)
        assert valid is False
        assert len(violations) > 0
        assert joint.name in violations[0]

    def test_above_upper_limit(self, rig):
        report = inspect_rig(rig)
        movable = [j for j in report.joint_info if j.is_movable]
        assert len(movable) > 0

        joint = movable[0]
        bad_value = joint.upper_limit + 1.0 if joint.upper_limit is not None else 100.0
        positions = {joint.name: bad_value}

        valid, violations = validate_joint_positions(rig, positions)
        assert valid is False
        assert len(violations) > 0

    def test_tolerance(self, rig):
        report = inspect_rig(rig)
        movable = [j for j in report.joint_info if j.is_movable]
        assert len(movable) > 0

        joint = movable[0]
        # Slightly over the limit but within tolerance
        slightly_over = joint.upper_limit + 1e-8
        positions = {joint.name: slightly_over}

        valid, _ = validate_joint_positions(rig, positions, tolerance=1e-6)
        assert valid is True

    def test_unknown_joint(self, rig):
        positions = {"nonexistent_joint": 1.0}
        valid, violations = validate_joint_positions(rig, positions)
        assert valid is False
        assert any("not found" in v for v in violations)

    def test_empty_positions(self, rig):
        valid, violations = validate_joint_positions(rig, {})
        assert valid is True
        assert violations == []


class TestFormatJointReport:
    def test_returns_string(self, rig):
        report = inspect_rig(rig)
        text = format_joint_report(report)
        assert isinstance(text, str)
        assert "Joint Inspection Report" in text

    def test_contains_joint_names(self, rig):
        report = inspect_rig(rig)
        text = format_joint_report(report)
        for info in report.joint_info:
            assert info.name in text

    def test_shows_pass_status(self, rig):
        report = inspect_rig(rig)
        text = format_joint_report(report)
        if report.passed:
            assert "PASS" in text
        else:
            assert "ISSUES FOUND" in text

    def test_shows_source_summary(self, rig):
        report = inspect_rig(rig)
        text = format_joint_report(report)
        assert "Source summary" in text

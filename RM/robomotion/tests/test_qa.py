from __future__ import annotations

import copy
import math

from robomotion.models import SceneSpec
from robomotion.qa import SceneSpecQA, run_qa, validate_scene_spec


def _provenance() -> dict:
    return {"source_type": "computed", "source_uri": "internal://test"}


def _sphere(name: str, radius: float = 0.1) -> dict:
    return {
        "name": name,
        "kind": "sphere",
        "sphere_radius_m": radius,
        "provenance": _provenance(),
    }


def _scene_spec() -> SceneSpec:
    provenance = _provenance()
    payload = {
        "schema_version": "1.0.0",
        "asset": {
            "asset_id": "robot-1",
            "name": "Test robot",
            "source_uri": "file:///test.urdf",
            "source_sha256": "abc123",
            "provenance": provenance,
        },
        "rig": {
            "rig_id": "rig-1",
            "asset_id": "robot-1",
            "robot_name": "Test robot",
            "links": [
                {
                    "name": "base",
                    "visuals": [_sphere("base-visual")],
                    "collisions": [_sphere("base-collision")],
                    "provenance": provenance,
                },
                {
                    "name": "arm",
                    "visuals": [_sphere("arm-visual")],
                    "collisions": [_sphere("arm-collision")],
                    "provenance": provenance,
                },
                {
                    "name": "tool",
                    "visuals": [_sphere("tool-visual")],
                    "collisions": [_sphere("tool-collision")],
                    "provenance": provenance,
                },
            ],
            "joints": [
                {
                    "name": "joint_1",
                    "joint_type": "revolute",
                    "parent": "base",
                    "child": "arm",
                    "origin": {"xyz_m": [1.0, 0.0, 0.0], "provenance": provenance},
                    "axis": [0.0, 0.0, 1.0],
                    "limit": {
                        "lower": -1.0,
                        "upper": 1.0,
                        "velocity": 2.0,
                        "acceleration": 2.0,
                        "jerk": 2.0,
                        "position_unit": "rad",
                        "velocity_unit": "rad/s",
                        "acceleration_unit": "rad/s^2",
                        "jerk_unit": "rad/s^3",
                        "provenance": provenance,
                    },
                    "provenance": provenance,
                },
                {
                    "name": "tool_fixed",
                    "joint_type": "fixed",
                    "parent": "arm",
                    "child": "tool",
                    "origin": {"xyz_m": [1.0, 0.0, 0.0], "provenance": provenance},
                    "axis": [1.0, 0.0, 0.0],
                    "provenance": provenance,
                },
            ],
            "root_link_names": ["base"],
            "provenance": provenance,
        },
        "intent": {"prompt": "move slowly", "provenance": provenance},
        "motion": {
            "kind": "joint_keyframes",
            "duration_seconds": 1.0,
            "keyframes": [
                {"time_seconds": 0.0, "joint_positions": {"joint_1": 0.0}},
                {"time_seconds": 1.0, "joint_positions": {"joint_1": 0.2}},
            ],
            "provenance": provenance,
        },
        "shot": {"kind": "static", "duration_seconds": 1.0, "provenance": provenance},
        "joint_trajectory": {
            "fps": 2.0,
            "position_units": {"joint_1": "rad"},
            "samples": [
                {"time_seconds": 0.0, "positions": {"joint_1": 0.0}},
                {"time_seconds": 0.5, "positions": {"joint_1": 0.1}},
                {"time_seconds": 1.0, "positions": {"joint_1": 0.2}},
            ],
            "provenance": provenance,
        },
        "camera_trajectory": {
            "fps": 2.0,
            "keyframes": [
                {
                    "time_seconds": 0.0,
                    "world_from_camera": [
                        [1.0, 0.0, 0.0, 3.0],
                        [0.0, 1.0, 0.0, -3.0],
                        [0.0, 0.0, 1.0, 2.0],
                        [0.0, 0.0, 0.0, 1.0],
                    ],
                    "focal_length_mm": 50.0,
                    "sensor_width_mm": 36.0,
                },
                {
                    "time_seconds": 0.5,
                    "world_from_camera": [
                        [1.0, 0.0, 0.0, 3.0],
                        [0.0, 1.0, 0.0, -2.9],
                        [0.0, 0.0, 1.0, 2.0],
                        [0.0, 0.0, 0.0, 1.0],
                    ],
                    "focal_length_mm": 51.0,
                    "sensor_width_mm": 36.0,
                },
                {
                    "time_seconds": 1.0,
                    "world_from_camera": [
                        [1.0, 0.0, 0.0, 3.0],
                        [0.0, 1.0, 0.0, -2.8],
                        [0.0, 0.0, 1.0, 2.0],
                        [0.0, 0.0, 0.0, 1.0],
                    ],
                    "focal_length_mm": 52.0,
                    "sensor_width_mm": 36.0,
                },
            ],
            "provenance": provenance,
        },
        "fps": 2.0,
        "duration_seconds": 1.0,
        "provenance": provenance,
    }
    return SceneSpec.model_validate(payload)


def _codes(report) -> set[str]:
    return {issue.code for issue in report.issues}


def test_valid_scene_passes_numeric_and_clear_approximate_collision_checks() -> None:
    report = run_qa(_scene_spec(), approximate_collisions=True)

    assert report.passed
    assert report.checked_frames == 3
    assert report.checked_duration_seconds == 1.0
    assert report.metrics["expected_inclusive_frames"] == 3
    assert report.metrics["collision_status"] == "clear_approximate"
    assert report.metrics["collision_method"] == "primitive_bounding_sphere_approximate"
    assert not any(issue.severity.value == "error" for issue in report.issues)


def test_default_collision_status_is_explicitly_unknown() -> None:
    report = validate_scene_spec(_scene_spec())

    assert report.passed
    assert report.metrics["collision_status"] == "unknown"
    assert report.metrics["overall_status"] == "passed_with_unknowns"
    assert "collision.approximate_not_run" in _codes(report)
    issue = next(issue for issue in report.issues if issue.code == "collision.approximate_not_run")
    assert issue.severity.value == "warning"
    assert "UNKNOWN" in issue.message
    assert issue.details["approximate"] is True


def test_position_velocity_acceleration_and_jerk_limits_are_checked() -> None:
    payload = _scene_spec().model_dump(mode="json")
    limit = payload["rig"]["joints"][0]["limit"]
    limit.update({"velocity": 0.5, "acceleration": 0.5, "jerk": 0.5})
    samples = payload["joint_trajectory"]["samples"]
    samples[1]["positions"]["joint_1"] = 1.5
    for index, sample in enumerate(samples):
        sample["velocities"] = {"joint_1": 1.0 if index == 1 else 0.0}
        sample["accelerations"] = {"joint_1": 2.0 if index == 1 else 0.0}
        sample["jerks"] = {"joint_1": 3.0 if index == 1 else 0.0}

    report = run_qa(payload, approximate_collisions=True)

    assert not report.passed
    codes = _codes(report)
    assert "joint.position_above_limit" in codes
    assert "joint.velocity_limit" in codes
    assert "joint.acceleration_limit" in codes
    assert "joint.jerk_limit" in codes


def test_position_jump_cannot_be_hidden_by_declared_zero_derivatives() -> None:
    payload = _scene_spec().model_dump(mode="json")
    payload["rig"]["joints"][0]["limit"]["velocity"] = 1.0
    samples = payload["joint_trajectory"]["samples"]
    samples[1]["positions"]["joint_1"] = 1.0
    samples[2]["positions"]["joint_1"] = 1.0
    for sample in samples:
        sample["velocities"] = {"joint_1": 0.0}
        sample["accelerations"] = {"joint_1": 0.0}
        sample["jerks"] = {"joint_1": 0.0}

    report = run_qa(payload, approximate_collisions=True)

    assert not report.passed
    velocity_issues = [issue for issue in report.issues if issue.code == "joint.velocity_limit"]
    assert velocity_issues
    assert any(issue.details["source"] == "finite_difference" for issue in velocity_issues)
    assert "joint.declared_velocity_inconsistent" in _codes(report)


def test_numeric_string_positions_are_normalized_before_limit_checks() -> None:
    payload = _scene_spec().model_dump(mode="json")
    for sample in payload["joint_trajectory"]["samples"]:
        sample["positions"]["joint_1"] = "999.0"

    report = run_qa(payload, approximate_collisions=True)

    assert not report.passed
    assert "schema.invalid" not in _codes(report)
    assert "joint.position_above_limit" in _codes(report)


def test_joint_and_camera_trajectory_fps_must_match_scene_fps() -> None:
    payload = _scene_spec().model_dump(mode="json")
    payload["joint_trajectory"]["fps"] = 4.0
    payload["camera_trajectory"]["fps"] = 3.0

    report = run_qa(payload, approximate_collisions=True)

    assert not report.passed
    assert "trajectory.fps_mismatch" in _codes(report)
    assert "camera.fps_mismatch" in _codes(report)


def test_missing_derivative_limits_are_explicit_unknowns() -> None:
    payload = _scene_spec().model_dump(mode="json")
    limit = payload["rig"]["joints"][0]["limit"]
    limit.update({"velocity": None, "acceleration": None, "jerk": None})

    report = run_qa(payload, approximate_collisions=True)

    assert report.passed
    assert report.metrics["overall_status"] == "passed_with_unknowns"
    assert report.metrics["derivative_limit_status"] == "unknown"
    assert report.metrics["joints_missing_velocity_limits"] == 1
    assert report.metrics["joints_missing_acceleration_limits"] == 1
    assert report.metrics["joints_missing_jerk_limits"] == 1
    assert "joint.velocity_limit_missing" in _codes(report)
    assert "joint.acceleration_limit_missing" in _codes(report)
    assert "joint.jerk_limit_missing" in _codes(report)


def test_mimic_joint_relation_is_enforced_for_every_sample() -> None:
    payload = _scene_spec().model_dump(mode="json")
    provenance = _provenance()
    payload["rig"]["links"].append(
        {
            "name": "mimic_link",
            "visuals": [_sphere("mimic-visual")],
            "collisions": [_sphere("mimic-collision")],
            "provenance": provenance,
        }
    )
    mimic_limit = copy.deepcopy(payload["rig"]["joints"][0]["limit"])
    payload["rig"]["joints"].append(
        {
            "name": "joint_mimic",
            "joint_type": "revolute",
            "parent": "tool",
            "child": "mimic_link",
            "origin": {"xyz_m": [1.0, 0.0, 0.0], "provenance": provenance},
            "axis": [0.0, 0.0, 1.0],
            "limit": mimic_limit,
            "mimic": {
                "joint": "joint_1",
                "multiplier": 2.0,
                "offset": 0.1,
                "provenance": provenance,
            },
            "provenance": provenance,
        }
    )
    payload["joint_trajectory"]["position_units"]["joint_mimic"] = "rad"
    for sample in payload["joint_trajectory"]["samples"]:
        source = sample["positions"]["joint_1"]
        sample["positions"]["joint_mimic"] = 2.0 * source + 0.1

    valid_report = run_qa(payload, approximate_collisions=True)
    assert "joint.mimic_relation" not in _codes(valid_report)

    payload["joint_trajectory"]["samples"][1]["positions"]["joint_mimic"] = 0.9
    invalid_report = run_qa(payload, approximate_collisions=True)

    assert not invalid_report.passed
    assert "joint.mimic_relation" in _codes(invalid_report)


def test_non_finite_and_schema_errors_are_reported_without_raising() -> None:
    payload = _scene_spec().model_dump(mode="json")
    payload["joint_trajectory"]["samples"][1]["positions"]["joint_1"] = math.nan

    report = SceneSpecQA(approximate_collisions=True).run(payload)

    assert not report.passed
    assert "schema.invalid" in _codes(report)
    assert "numeric.non_finite" in _codes(report)


def test_frame_count_and_camera_rotation_are_validated() -> None:
    payload = _scene_spec().model_dump(mode="json")
    payload["joint_trajectory"]["samples"].pop()
    payload["camera_trajectory"]["keyframes"][0]["world_from_camera"][0][0] = 2.0

    report = run_qa(payload, approximate_collisions=True)

    assert not report.passed
    assert "timeline.frame_count_mismatch" in _codes(report)
    assert "timeline.missing_end_frame" in _codes(report)
    assert "camera.rotation_invalid" in _codes(report)


def test_camera_trajectory_requires_every_aligned_inclusive_frame() -> None:
    payload = _scene_spec().model_dump(mode="json")
    payload["camera_trajectory"]["keyframes"] = [
        payload["camera_trajectory"]["keyframes"][0]
    ]

    report = run_qa(payload, approximate_collisions=True)

    assert not report.passed
    assert "camera.frame_count_mismatch" in _codes(report)
    assert "camera.missing_end_frame" in _codes(report)


def test_approximate_collision_overlap_is_warning_and_labeled() -> None:
    payload = copy.deepcopy(_scene_spec().model_dump(mode="json"))
    payload["rig"]["joints"][1]["origin"]["xyz_m"] = [-1.0, 0.0, 0.0]

    report = run_qa(payload, approximate_collisions=True)

    assert report.passed
    assert report.metrics["collision_status"] == "overlap_detected_approximate"
    issue = next(
        issue
        for issue in report.issues
        if issue.code == "collision.approximate_bounding_sphere_overlap"
    )
    assert issue.severity.value == "warning"
    assert "Approximate" in issue.message
    assert issue.details["approximate"] is True

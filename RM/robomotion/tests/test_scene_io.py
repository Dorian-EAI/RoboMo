"""Tests for SceneSpec I/O and validation."""

import json
import pytest
import tempfile
from pathlib import Path

from robomotion.models import (
    Intent,
    MoveSegment,
    Motion,
    MotionKind,
    SceneSpec,
    Shot,
    ShotKind,
)
from robomotion.scene_io import (
    format_validation_report,
    json_to_scene_spec,
    load_scene_spec,
    save_scene_spec,
    scene_spec_fingerprint,
    scene_spec_to_json,
    validate_scene_spec,
)
from robomotion.urdf import parse_urdf


URDF_PATH = Path(__file__).resolve().parent.parent / "examples" / "demo_robot.urdf"


@pytest.fixture
def parsed_rig():
    return parse_urdf(URDF_PATH)


@pytest.fixture
def scene(parsed_rig):
    rig = parsed_rig.rig
    asset = parsed_rig.asset

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=3.0,
        segments=[
            MoveSegment(
                duration_seconds=3.0,
                target_positions={"shoulder_pan_joint": 1.0},
                interpolation="smooth",
            ),
        ],
    )

    return SceneSpec(
        asset=asset,
        rig=rig,
        intent=Intent(
            prompt="test",
            language="en",
        ),
        motion=motion,
        shot=Shot(
            kind=ShotKind.STATIC,
            duration_seconds=3.0,
            position_m=(2.0, -2.0, 1.5),
        ),
        fps=30.0,
        duration_seconds=3.0,
    )


class TestSceneSpecJson:
    def test_round_trip(self, scene):
        json_str = scene_spec_to_json(scene)
        restored = json_to_scene_spec(json_str)

        assert restored.fps == scene.fps
        assert restored.duration_seconds == scene.duration_seconds
        assert restored.motion.kind == scene.motion.kind
        assert len(restored.motion.segments) == len(scene.motion.segments)

    def test_compact_json_is_valid(self, scene):
        json_str = scene_spec_to_json(scene, pretty=False)
        # Should parse successfully
        data = json.loads(json_str)
        assert "schema_version" in data

    def test_pretty_json_indented(self, scene):
        json_str = scene_spec_to_json(scene, pretty=True)
        # Pretty JSON should have newlines and indentation
        assert "\n" in json_str
        assert "  " in json_str

    def test_invalid_json_raises(self):
        from robomotion.errors import InputValidationError
        with pytest.raises(InputValidationError, match="JSON is invalid"):
            json_to_scene_spec("not valid json {{{")


class TestSaveLoad:
    def test_save_and_load(self, scene):
        with tempfile.TemporaryDirectory() as tmpdir:
            path = Path(tmpdir) / "scene.json"
            saved_path = save_scene_spec(scene, path)

            assert saved_path.exists()
            assert saved_path == path.resolve()

            loaded = load_scene_spec(saved_path)
            assert loaded.fps == scene.fps
            assert loaded.duration_seconds == scene.duration_seconds

    def test_load_nonexistent_raises(self):
        from robomotion.errors import InputValidationError
        with pytest.raises(InputValidationError, match="not found"):
            load_scene_spec("/nonexistent/path/scene.json")


class TestFingerprint:
    def test_identical_scenes_same_fingerprint(self, scene):
        fp1 = scene_spec_fingerprint(scene)
        fp2 = scene_spec_fingerprint(scene)
        assert fp1 == fp2

    def test_different_scenes_different_fingerprint(self, scene):
        fp1 = scene_spec_fingerprint(scene)
        scene2 = scene.model_copy(update={"fps": 60.0})
        fp2 = scene_spec_fingerprint(scene2)
        assert fp1 != fp2

    def test_fingerprint_is_hex_string(self, scene):
        fp = scene_spec_fingerprint(scene)
        assert isinstance(fp, str)
        assert len(fp) == 64  # SHA-256 hex = 64 chars
        int(fp, 16)  # should be valid hex


class TestValidateSceneSpec:
    def test_valid_scene(self, scene):
        result = validate_scene_spec(scene)
        assert result.valid is True
        assert result.errors == []

    def test_zero_fps(self, scene):
        bad = scene.model_copy(update={"fps": 0.0})
        result = validate_scene_spec(bad)
        assert result.valid is False
        assert any("fps" in e for e in result.errors)

    def test_negative_duration(self, scene):
        bad = scene.model_copy(update={"duration_seconds": -1.0})
        result = validate_scene_spec(bad)
        assert result.valid is False
        assert any("duration" in e.lower() for e in result.errors)

    def test_motion_longer_than_scene(self, scene):
        long_motion = scene.motion.model_copy(update={"duration_seconds": 10.0})
        bad = scene.model_copy(update={"motion": long_motion})
        result = validate_scene_spec(bad)
        assert result.valid is False
        assert any("motion duration" in e for e in result.errors)

    def test_has_warnings_property(self, scene):
        result = validate_scene_spec(scene)
        assert isinstance(result.has_warnings, bool)

    def test_has_errors_property(self, scene):
        result = validate_scene_spec(scene)
        assert result.has_errors is False

        bad = scene.model_copy(update={"fps": -1.0})
        result = validate_scene_spec(bad)
        assert result.has_errors is True

    def test_schema_version_in_result(self, scene):
        result = validate_scene_spec(scene)
        assert result.schema_version is not None


class TestFormatValidationReport:
    def test_returns_string(self, scene):
        result = validate_scene_spec(scene)
        text = format_validation_report(result)
        assert isinstance(text, str)
        assert "Validation Report" in text

    def test_shows_valid_status(self, scene):
        result = validate_scene_spec(scene)
        text = format_validation_report(result)
        assert "VALID" in text

    def test_shows_invalid_status(self, scene):
        bad = scene.model_copy(update={"fps": 0.0})
        result = validate_scene_spec(bad)
        text = format_validation_report(result)
        assert "INVALID" in text

    def test_shows_errors(self, scene):
        bad = scene.model_copy(update={"fps": 0.0})
        result = validate_scene_spec(bad)
        text = format_validation_report(result)
        assert "Errors" in text

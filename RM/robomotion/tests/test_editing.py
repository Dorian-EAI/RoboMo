"""Tests for SceneSpec editing with field locking."""

import pytest
from pathlib import Path

from robomotion.editing import (
    SceneEditor,
    diff_scene_specs,
    patch_scene_spec,
    set_focal_length,
    set_joint_target,
)
from robomotion.models import (
    Intent,
    MoveSegment,
    Motion,
    MotionKind,
    SceneSpec,
    Shot,
    ShotKind,
    Provenance,
)
from robomotion.urdf import parse_urdf


URDF_PATH = Path(__file__).resolve().parent.parent / "examples" / "demo_robot.urdf"


@pytest.fixture
def parsed_rig():
    return parse_urdf(URDF_PATH)


@pytest.fixture
def scene(parsed_rig):
    """Create a SceneSpec using real parsed URDF data."""
    rig = parsed_rig.rig
    asset = parsed_rig.asset

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=4.0,
        segments=[
            MoveSegment(
                duration_seconds=2.0,
                target_positions={"shoulder_pan_joint": 1.0, "elbow_joint": 0.5},
                interpolation="smooth",
            ),
            MoveSegment(
                duration_seconds=2.0,
                target_positions={"shoulder_pan_joint": -1.0, "elbow_joint": 1.5},
                interpolation="smooth",
            ),
        ],
    )

    return SceneSpec(
        asset=asset,
        rig=rig,
        intent=Intent(
            prompt="test scene",
            language="zh-CN",
            action="wave",
        ),
        motion=motion,
        shot=Shot(
            kind=ShotKind.ORBIT,
            duration_seconds=4.0,
            focal_length_mm=50.0,
            orbit_radius_m=2.0,
        ),
        fps=30.0,
        duration_seconds=4.0,
    )


class TestPatchSceneSpec:
    def test_simple_patch(self, scene):
        result = patch_scene_spec(scene, {"duration_seconds": 5.0})

        assert result.scene.duration_seconds == 5.0
        assert "duration_seconds" in result.applied
        assert result.errors == []

    def test_nested_patch(self, scene):
        result = patch_scene_spec(scene, {"shot": {"focal_length_mm": 35.0}})

        assert result.scene.shot.focal_length_mm == 35.0
        assert "shot.focal_length_mm" in result.applied

    def test_lock_top_level(self, scene):
        result = patch_scene_spec(
            scene,
            {"duration_seconds": 5.0, "fps": 60.0},
            locks=["duration_seconds"],
        )

        assert result.scene.duration_seconds == 4.0  # unchanged
        assert result.scene.fps == 60.0  # changed
        assert "duration_seconds" in result.skipped
        assert "fps" in result.applied

    def test_lock_nested(self, scene):
        result = patch_scene_spec(
            scene,
            {"shot": {"focal_length_mm": 35.0, "orbit_radius_m": 3.0}},
            locks=["shot.focal_length_mm"],
        )

        assert result.scene.shot.focal_length_mm == 50.0  # locked
        assert result.scene.shot.orbit_radius_m == 3.0  # changed
        assert "shot.focal_length_mm" in result.skipped
        assert "shot.orbit_radius_m" in result.applied

    def test_lock_parent_locks_children(self, scene):
        result = patch_scene_spec(
            scene,
            {"shot": {"focal_length_mm": 35.0, "orbit_radius_m": 3.0}},
            locks=["shot"],
        )

        assert result.scene.shot.focal_length_mm == 50.0  # locked
        assert result.scene.shot.orbit_radius_m == 2.0  # locked
        # Parent lock is reported as a single skipped entry
        assert "shot" in result.skipped
        assert result.applied == []

    def test_segment_patch(self, scene):
        patch = {
            "motion": {
                "segments": [
                    {"duration_seconds": 3.0},  # update seg 0
                    {},  # leave seg 1 alone
                ]
            }
        }
        result = patch_scene_spec(scene, patch)

        assert result.scene.motion.segments[0].duration_seconds == 3.0
        assert result.scene.motion.segments[1].duration_seconds == 2.0
        assert "motion.segments.0.duration_seconds" in result.applied

    def test_lock_segment(self, scene):
        patch = {
            "motion": {
                "segments": [
                    {"duration_seconds": 3.0},
                    {"duration_seconds": 3.0},
                ]
            }
        }
        result = patch_scene_spec(scene, patch, locks=["motion.segments.0"])

        assert result.scene.motion.segments[0].duration_seconds == 2.0  # locked
        assert result.scene.motion.segments[1].duration_seconds == 3.0  # changed

    def test_other_fields_unchanged(self, scene):
        """Patch should not affect fields not mentioned in the patch."""
        result = patch_scene_spec(scene, {"fps": 60.0})

        assert result.scene.duration_seconds == 4.0
        assert result.scene.shot.focal_length_mm == 50.0
        assert (
            result.scene.motion.segments[0].target_positions["shoulder_pan_joint"]
            == 1.0
        )


class TestDiffSceneSpecs:
    def test_identical_scenes(self, scene):
        import copy
        s2 = scene.model_copy(deep=True)
        changes = diff_scene_specs(scene, s2)
        # provenance timestamps may differ, but we only compare structural fields
        # Filter out provenance changes
        structural = {k: v for k, v in changes.items() if not k.startswith("provenance")}
        assert structural == {}

    def test_single_change(self, scene):
        s2 = scene.model_copy(update={"fps": 60.0})
        changes = diff_scene_specs(scene, s2)
        assert "fps" in changes
        assert changes["fps"] == (30.0, 60.0)

    def test_multiple_changes(self, scene):
        s2 = scene.model_copy(update={"fps": 60.0, "duration_seconds": 5.0})
        changes = diff_scene_specs(scene, s2)
        assert "fps" in changes
        assert "duration_seconds" in changes


class TestSceneEditor:
    def test_initial_state(self, scene):
        editor = SceneEditor(scene)

        assert editor.scene is scene
        assert editor.locks == set()
        assert editor.version_count == 1
        assert not editor.can_undo()
        assert not editor.can_redo()

    def test_lock_unlock(self, scene):
        editor = SceneEditor(scene)
        editor.lock("shot.focal_length_mm", "motion")
        assert "shot.focal_length_mm" in editor.locks
        assert "motion" in editor.locks

        editor.unlock("motion")
        assert "motion" not in editor.locks
        assert "shot.focal_length_mm" in editor.locks

    def test_apply_patch(self, scene):
        editor = SceneEditor(scene)
        result = editor.apply_patch({"fps": 60.0}, reason="test edit")

        assert result.scene.fps == 60.0
        assert editor.scene.fps == 60.0
        assert editor.version_count == 2
        assert editor.can_undo()
        assert not editor.can_redo()

    def test_undo_redo(self, scene):
        editor = SceneEditor(scene)
        original_fps = editor.scene.fps

        editor.apply_patch({"fps": 60.0})
        assert editor.scene.fps == 60.0

        assert editor.undo()
        assert editor.scene.fps == original_fps
        assert not editor.can_undo()
        assert editor.can_redo()

        assert editor.redo()
        assert editor.scene.fps == 60.0
        assert editor.can_undo()
        assert not editor.can_redo()

    def test_undo_nothing(self, scene):
        editor = SceneEditor(scene)
        assert not editor.undo()

    def test_redo_nothing(self, scene):
        editor = SceneEditor(scene)
        assert not editor.redo()

    def test_lock_prevents_change(self, scene):
        editor = SceneEditor(scene)
        editor.lock("fps")
        result = editor.apply_patch({"fps": 60.0})

        assert "fps" in result.skipped
        assert editor.scene.fps == 30.0

    def test_changes_since(self, scene):
        editor = SceneEditor(scene)
        editor.apply_patch({"fps": 60.0})
        editor.apply_patch({"duration_seconds": 5.0})

        changes = editor.changes_since(0)
        assert "fps" in changes
        assert "duration_seconds" in changes


class TestHelperFunctions:
    def test_set_focal_length(self, scene):
        result = set_focal_length(scene, 85.0)
        assert result.scene.shot.focal_length_mm == 85.0
        assert "shot.focal_length_mm" in result.applied

    def test_set_joint_target(self, scene):
        result = set_joint_target(scene, 0, "shoulder_pan_joint", 2.0)
        assert (
            result.scene.motion.segments[0].target_positions["shoulder_pan_joint"]
            == 2.0
        )
        # Other joints in same segment should be unchanged
        assert (
            result.scene.motion.segments[0].target_positions["elbow_joint"] == 0.5
        )
        # Other segments should be unchanged
        assert (
            result.scene.motion.segments[1].target_positions["shoulder_pan_joint"]
            == -1.0
        )

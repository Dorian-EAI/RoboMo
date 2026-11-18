from __future__ import annotations

import json
from pathlib import Path

from robomotion.errors import CompilationError
from robomotion.intent import BuildRequest, load_build_request
from robomotion.models import Motion, MotionKind, SceneSpec, Shot, ShotKind
from robomotion.pipeline import build_from_files, build_scene, compile_scene_spec
from robomotion.scene_io import load_scene_spec, save_scene_spec
from robomotion.utils import sha256_file

ROOT = Path(__file__).resolve().parents[1]


def test_demo_pipeline_writes_reproducible_artifacts(tmp_path: Path) -> None:
    result = build_from_files(
        ROOT / "examples" / "demo_robot.urdf",
        ROOT / "examples" / "demo_request.json",
        tmp_path,
    )

    assert result.qa_passed
    assert result.blender_status == "not_requested"
    assert result.blend_path is None
    for path in (
        result.scene_spec_path,
        result.qa_report_path,
        result.blender_script_path,
        result.manifest_path,
    ):
        assert path.is_file()

    spec = SceneSpec.model_validate_json(result.scene_spec_path.read_text(encoding="utf-8"))
    assert spec.joint_trajectory is not None
    assert spec.camera_trajectory is not None
    assert spec.joint_trajectory.samples[-1].time_seconds <= spec.duration_seconds
    assert spec.camera_trajectory.keyframes[-1].time_seconds == spec.duration_seconds
    assert "shoulder_joint" in spec.joint_trajectory.samples[-1].positions

    script = result.blender_script_path.read_text(encoding="utf-8")
    assert "import bpy" in script
    assert "--spec" in script

    manifest = json.loads(result.manifest_path.read_text(encoding="utf-8"))
    recorded = manifest["artifacts"][result.scene_spec_path.name]["sha256"]
    assert recorded == sha256_file(result.scene_spec_path)


def test_same_inputs_produce_same_scene_fingerprint(tmp_path: Path) -> None:
    first = build_from_files(
        ROOT / "examples" / "demo_robot.urdf",
        ROOT / "examples" / "demo_request.json",
        tmp_path / "first",
    )
    second = build_from_files(
        ROOT / "examples" / "demo_robot.urdf",
        ROOT / "examples" / "demo_request.json",
        tmp_path / "second",
    )

    first_manifest = json.loads(first.manifest_path.read_text(encoding="utf-8"))
    second_manifest = json.loads(second.manifest_path.read_text(encoding="utf-8"))
    assert first_manifest["scene_fingerprint"] == second_manifest["scene_fingerprint"]


def test_camera_longer_than_motion_pads_final_robot_state(tmp_path: Path) -> None:
    request = load_build_request(ROOT / "examples" / "demo_request.json")
    request = request.model_copy(
        update={
            "shot": request.shot.model_copy(update={"duration_seconds": 6.0}),
        }
    )

    result = build_scene(ROOT / "examples" / "demo_robot.urdf", request, tmp_path)

    assert result.qa_passed
    spec = SceneSpec.model_validate_json(result.scene_spec_path.read_text(encoding="utf-8"))
    assert spec.joint_trajectory is not None
    assert spec.joint_trajectory.samples[-1].time_seconds == 6.0
    assert spec.joint_trajectory.samples[-1].velocities == {
        "shoulder_joint": 0.0,
        "elbow_joint": 0.0,
    }


def test_follow_camera_tracks_resolved_link_focus(tmp_path: Path) -> None:
    request = load_build_request(ROOT / "examples" / "demo_request.json")
    follow = Shot(
        kind=ShotKind.FOLLOW,
        duration_seconds=request.motion.duration_seconds,
        target_link="forearm_link",
        follow_offset_m=(0.0, -2.0, 0.6),
    )
    request = request.model_copy(update={"shot": follow})

    result = build_scene(ROOT / "examples" / "demo_robot.urdf", request, tmp_path)

    assert result.qa_passed
    spec = SceneSpec.model_validate_json(result.scene_spec_path.read_text(encoding="utf-8"))
    assert spec.camera_trajectory is not None
    positions = [
        tuple(keyframe.world_from_camera[axis][3] for axis in range(3))
        for keyframe in spec.camera_trajectory.keyframes
    ]
    assert max(position[0] for position in positions) - min(
        position[0] for position in positions
    ) > 0.1


def test_fixed_only_rig_builds_without_joint_trajectory(tmp_path: Path) -> None:
    urdf = tmp_path / "fixed.urdf"
    urdf.write_text(
        """<robot name="fixed_product">
        <link name="base"><visual><geometry><box size="1 1 1"/></geometry></visual></link>
        <link name="badge"><visual><geometry><sphere radius="0.1"/></geometry></visual></link>
        <joint name="mount" type="fixed"><parent link="base"/><child link="badge"/>
          <origin xyz="0 0 0.6"/>
        </joint>
        </robot>""",
        encoding="utf-8",
    )
    request = BuildRequest(
        prompt="静态产品环绕展示",
        motion=Motion(kind=MotionKind.STATIC, duration_seconds=2.0),
        shot=Shot(
            kind=ShotKind.ORBIT,
            duration_seconds=2.0,
            orbit_radius_m=2.5,
            target_link="badge",
        ),
    )

    result = build_scene(urdf, request, tmp_path / "output")

    assert result.qa_passed
    spec = SceneSpec.model_validate_json(result.scene_spec_path.read_text(encoding="utf-8"))
    assert spec.joint_trajectory is None


def test_recompile_preserves_edited_scene_and_records_its_input(tmp_path: Path) -> None:
    original = build_from_files(
        ROOT / "examples" / "demo_robot.urdf",
        ROOT / "examples" / "demo_request.json",
        tmp_path / "source",
    )
    spec = load_scene_spec(original.scene_spec_path)
    assert spec.joint_trajectory is not None
    for sample in spec.joint_trajectory.samples:
        sample.positions["shoulder_joint"] += 0.005
    edited = save_scene_spec(spec, tmp_path / "edited.scenespec.json")

    result = compile_scene_spec(
        load_scene_spec(edited), tmp_path / "compiled", scene_source=edited,
    )

    assert result.qa_passed
    assert load_scene_spec(result.scene_spec_path) == spec
    manifest = json.loads(result.manifest_path.read_text())
    assert manifest["inputs"]["scene_spec"]["sha256"] == sha256_file(edited)


def test_render_failure_retains_script_and_marks_manifest(tmp_path: Path, monkeypatch) -> None:
    def render_failure(*args, **kwargs):
        raise CompilationError("simulated Blender failure")

    monkeypatch.setattr("robomotion.pipeline.find_blender_binary", lambda _: Path("blender"))
    monkeypatch.setattr("robomotion.pipeline._run_blender", render_failure)
    result = build_from_files(
        ROOT / "examples" / "demo_robot.urdf",
        ROOT / "examples" / "demo_request.json",
        tmp_path,
        render=True,
        allow_render_failure=True,
    )

    assert result.qa_passed
    assert result.blender_status == "failed"
    assert result.render_path is None
    assert "DEFAULT_RENDER = False" in result.blender_script_path.read_text()
    assert json.loads(result.manifest_path.read_text())["blender"]["status"] == "failed"

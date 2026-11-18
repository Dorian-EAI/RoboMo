"""End-to-end deterministic build orchestration for RoboMotion Phase 0."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from dataclasses import dataclass
from math import ceil
from pathlib import Path
from typing import Any

from . import __version__
from .blender_compiler import compile_blender_script
from .camera import resolve_camera
from .errors import CompilationError
from .intent import BuildRequest, load_build_request, request_provenance
from .kinematics import resolve_link_track
from .models import Intent, JointTrajectory, Provenance, ProvenanceType, SceneSpec
from .motion import resolve_motion
from .qa import run_qa
from .urdf import parse_urdf
from .utils import atomic_write_text, canonical_json, sha256_bytes, sha256_file


@dataclass(frozen=True)
class BuildArtifacts:
    """Paths and terminal state produced by one build."""

    output_dir: Path
    scene_spec_path: Path
    qa_report_path: Path
    blender_script_path: Path
    manifest_path: Path
    blend_path: Path | None
    render_path: Path | None
    qa_passed: bool
    blender_status: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "output_dir": str(self.output_dir),
            "scene_spec": str(self.scene_spec_path),
            "qa_report": str(self.qa_report_path),
            "blender_script": str(self.blender_script_path),
            "manifest": str(self.manifest_path),
            "blend": str(self.blend_path) if self.blend_path else None,
            "render": str(self.render_path) if self.render_path else None,
            "qa_passed": self.qa_passed,
            "blender_status": self.blender_status,
        }


def _pretty_json(value: Any) -> str:
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n"


def _tag_request(request: BuildRequest, provenance: Provenance) -> BuildRequest:
    """Attach request-file provenance to authored state without mutating input."""

    segments = [
        segment.model_copy(update={"provenance": provenance})
        for segment in request.motion.segments
    ]
    keyframes = [
        keyframe.model_copy(update={"provenance": provenance})
        for keyframe in request.motion.keyframes
    ]
    motion = request.motion.model_copy(
        update={
            "provenance": provenance,
            "segments": segments,
            "keyframes": keyframes,
        }
    )
    return request.model_copy(
        update={
            "motion": motion,
            "shot": request.shot.model_copy(update={"provenance": provenance}),
        }
    )


def _extend_joint_trajectory(
    trajectory: JointTrajectory,
    *,
    duration_seconds: float,
    fps: float,
) -> JointTrajectory:
    """Hold the final robot state through a longer camera timeline."""

    last_sample = trajectory.samples[-1]
    last_frame = round(last_sample.time_seconds * fps)
    end_frame = round(duration_seconds * fps)
    if last_frame >= end_frame:
        return trajectory
    zeros = {name: 0.0 for name in last_sample.positions}
    samples = list(trajectory.samples)
    for frame in range(last_frame + 1, end_frame + 1):
        samples.append(
            last_sample.model_copy(
                update={
                    "time_seconds": frame / fps,
                    "velocities": zeros,
                    "accelerations": zeros,
                    "jerks": zeros,
                }
            )
        )
    return JointTrajectory(
        samples=samples,
        position_units=trajectory.position_units,
        fps=trajectory.fps,
        provenance=trajectory.provenance,
    )


def find_blender_binary(explicit: str | Path | None = None) -> Path | None:
    """Resolve Blender without launching it."""

    if explicit is not None:
        candidate = Path(explicit).expanduser().resolve()
        return candidate if candidate.is_file() else None
    discovered = shutil.which("blender")
    if discovered:
        return Path(discovered).resolve()
    common = (
        Path("/Applications/Blender.app/Contents/MacOS/Blender"),
        Path("/usr/bin/blender"),
        Path("/snap/bin/blender"),
    )
    return next((path for path in common if path.is_file()), None)


def _run_blender(
    binary: Path,
    script_path: Path,
    scene_spec_path: Path,
    output_dir: Path,
    *,
    render: bool,
    render_path: Path | None,
) -> tuple[Path, Path, Path | None]:
    blend_path = output_dir / "scene.blend"
    log_path = output_dir / "blender.log"
    environment = os.environ.copy()
    environment["ROBOMOTION_OUTPUT_BLEND"] = str(blend_path)
    command = [
        str(binary),
        "--background",
        "--python-exit-code",
        "1",
        "--python",
        str(script_path),
        "--",
        "--spec",
        str(scene_spec_path),
        "--output",
        str(blend_path),
    ]
    if render:
        assert render_path is not None
        command.extend(["--render", "--render-path", str(render_path)])
    process = subprocess.run(
        command,
        cwd=output_dir,
        env=environment,
        check=False,
        capture_output=True,
        text=True,
    )
    log = (
        f"command: {' '.join(command)}\n"
        f"exit_code: {process.returncode}\n\n"
        f"stdout:\n{process.stdout}\n\nstderr:\n{process.stderr}\n"
    )
    atomic_write_text(log_path, log)
    if process.returncode != 0:
        raise CompilationError(f"Blender exited with code {process.returncode}; see {log_path}")
    if not blend_path.is_file():
        raise CompilationError(
            f"Blender completed but did not create {blend_path}; see {log_path}"
        )
    if render and (render_path is None or not render_path.is_file()):
        raise CompilationError(
            f"Blender saved the scene but did not create the requested render; see {log_path}"
        )
    return blend_path, log_path, render_path if render else None


def _manifest(
    *,
    spec: SceneSpec,
    urdf_path: Path | None,
    request_source: Path | None,
    scene_source: Path | None,
    artifacts: list[Path],
    qa_passed: bool,
    blender_status: str,
    blender_binary: Path | None,
) -> dict[str, Any]:
    input_paths = {"urdf": urdf_path, "request": request_source, "scene_spec": scene_source}
    inputs = {
        name: {"path": str(path), "sha256": sha256_file(path)}
        for name, path in input_paths.items() if path is not None
    }
    return {
        "manifest_version": "1.0.0",
        "compiler": {"name": "robomotion-agent", "version": __version__},
        "scene_fingerprint": sha256_bytes(canonical_json(spec).encode("utf-8")),
        "inputs": inputs,
        "artifacts": {
            artifact.name: {"path": str(artifact), "sha256": sha256_file(artifact)}
            for artifact in artifacts
            if artifact.is_file()
        },
        "qa_passed": qa_passed,
        "blender": {
            "status": blender_status,
            "binary": str(blender_binary) if blender_binary else None,
        },
    }


def build_scene(
    urdf_path: str | Path,
    request: BuildRequest,
    output_dir: str | Path,
    *,
    request_source: str | Path | None = None,
    run_blender: bool = False,
    blender_binary: str | Path | None = None,
    render: bool = False,
    render_path: str | Path | None = None,
    approximate_collisions: bool = False,
    allow_render_failure: bool = False,
) -> BuildArtifacts:
    """Compile one URDF and request into deterministic scene artifacts."""

    source_urdf = Path(urdf_path).resolve()
    source_request = Path(request_source).resolve() if request_source is not None else None
    parsed = parse_urdf(source_urdf)
    if source_request is not None:
        request = _tag_request(request, request_provenance(source_request))

    has_movable_joints = any(
        joint.joint_type.value != "fixed" for joint in parsed.rig.joints
    )
    trajectory = (
        resolve_motion(parsed.rig, request.motion, fps=request.fps)
        if has_movable_joints
        else None
    )
    trajectory_duration = trajectory.samples[-1].time_seconds if trajectory else 0.0
    scene_duration = max(
        request.motion.duration_seconds,
        request.shot.duration_seconds,
        trajectory_duration,
    )
    scene_duration = ceil((scene_duration - 1e-10) * request.fps) / request.fps
    if trajectory is not None:
        trajectory = _extend_joint_trajectory(
            trajectory,
            duration_seconds=scene_duration,
            fps=request.fps,
        )
    target_positions = None
    if request.shot.target_link is not None:
        target_positions = resolve_link_track(
            parsed.rig,
            request.shot.target_link,
            trajectory,
            duration_seconds=scene_duration,
        )
    camera_trajectory = resolve_camera(
        request.shot,
        duration=scene_duration,
        fps=request.fps,
        target_positions=target_positions,
    )
    scene_duration = max(
        scene_duration,
        camera_trajectory.keyframes[-1].time_seconds,
    )
    if trajectory is not None:
        trajectory = _extend_joint_trajectory(
            trajectory,
            duration_seconds=scene_duration,
            fps=request.fps,
        )
    computed = Provenance(
        source_type=ProvenanceType.COMPUTED,
        source_uri="internal://robomotion/pipeline",
        generator="robomotion-agent",
        generator_version=__version__,
        confidence=1.0,
    )
    spec = SceneSpec(
        asset=parsed.asset,
        rig=parsed.rig,
        intent=Intent(
            prompt=request.prompt,
            language=request.language,
            constraints=request.constraints,
            provenance=request.motion.provenance,
        ),
        motion=request.motion,
        shot=request.shot,
        joint_trajectory=trajectory,
        camera_trajectory=camera_trajectory,
        fps=request.fps,
        duration_seconds=scene_duration,
        provenance=computed,
        metadata={
            **request.metadata,
            "seed": request.seed,
            "reference_image_uri": request.reference_image_uri,
            "phase": "phase-0-deterministic-compiler",
        },
    )

    return compile_scene_spec(
        spec, output_dir, urdf_path=source_urdf, request_source=source_request,
        run_blender=run_blender, blender_binary=blender_binary, render=render,
        render_path=render_path, approximate_collisions=approximate_collisions,
        allow_render_failure=allow_render_failure,
    )


def compile_scene_spec(
    spec: SceneSpec,
    output_dir: str | Path,
    *,
    urdf_path: Path | None = None,
    request_source: Path | None = None,
    scene_source: Path | None = None,
    run_blender: bool = False,
    blender_binary: str | Path | None = None,
    render: bool = False,
    render_path: str | Path | None = None,
    approximate_collisions: bool = False,
    allow_render_failure: bool = False,
) -> BuildArtifacts:
    """Validate and compile an existing SceneSpec without regenerating its motion."""
    destination = Path(output_dir).resolve()
    destination.mkdir(parents=True, exist_ok=True)
    resolved_render_path = (
        Path(render_path).resolve() if render_path is not None else destination / "preview.mp4"
    )
    if scene_source and scene_source == destination / "scene_spec.json":
        raise ValueError("Choose a different output directory from the input SceneSpec.")

    scene_spec_path = atomic_write_text(destination / "scene_spec.json", _pretty_json(spec))
    report = run_qa(spec, approximate_collisions=approximate_collisions)
    qa_report_path = atomic_write_text(destination / "qa_report.json", _pretty_json(report))
    blender_script_path = destination / "build_scene.py"
    if report.passed:
        blender_script_path = compile_blender_script(
            spec,
            destination / "build_scene.py",
            blend_path="scene.blend",
            render=render,
            render_path=resolved_render_path if render else None,
        )
    else:
        atomic_write_text(
            blender_script_path,
            "# RoboMotion build blocked by numerical QA.\n"
            "raise SystemExit('Build blocked: inspect qa_report.json and re-run the pipeline.')\n",
        )

    resolved_blender = find_blender_binary(blender_binary)
    blend_path: Path | None = None
    produced_render_path: Path | None = None
    log_path: Path | None = None
    blender_status = "not_requested" if report.passed else "blocked_by_qa"
    if (run_blender or render) and report.passed:
        if resolved_blender is None:
            requested = f" at {blender_binary}" if blender_binary else ""
            raise CompilationError(f"Blender executable was not found{requested}")
        try:
            blend_path, log_path, produced_render_path = _run_blender(
                resolved_blender, blender_script_path, scene_spec_path, destination,
                render=render, render_path=resolved_render_path if render else None,
            )
            blender_status = "completed"
        except CompilationError:
            if not allow_render_failure:
                raise
            blender_status = "failed"
            log_path = destination / "blender.log"
            compile_blender_script(spec, blender_script_path, blend_path="scene.blend")

    artifact_paths = [scene_spec_path, qa_report_path, blender_script_path]
    if blend_path:
        artifact_paths.append(blend_path)
    if log_path:
        artifact_paths.append(log_path)
    if produced_render_path:
        artifact_paths.append(produced_render_path)
    manifest_path = destination / "manifest.json"
    manifest_payload = _manifest(
        spec=spec,
        urdf_path=urdf_path,
        request_source=request_source,
        scene_source=scene_source,
        artifacts=artifact_paths,
        qa_passed=report.passed,
        blender_status=blender_status,
        blender_binary=resolved_blender,
    )
    atomic_write_text(manifest_path, _pretty_json(manifest_payload))

    return BuildArtifacts(
        output_dir=destination,
        scene_spec_path=scene_spec_path,
        qa_report_path=qa_report_path,
        blender_script_path=blender_script_path,
        manifest_path=manifest_path,
        blend_path=blend_path,
        render_path=produced_render_path,
        qa_passed=report.passed,
        blender_status=blender_status,
    )


def build_from_files(
    urdf_path: str | Path,
    request_path: str | Path,
    output_dir: str | Path,
    **kwargs: Any,
) -> BuildArtifacts:
    """Convenience entry point for the CLI and service adapters."""

    request = load_build_request(request_path)
    return build_scene(
        urdf_path,
        request,
        output_dir,
        request_source=request_path,
        **kwargs,
    )


__all__ = [
    "BuildArtifacts",
    "build_from_files",
    "build_scene",
    "find_blender_binary",
]

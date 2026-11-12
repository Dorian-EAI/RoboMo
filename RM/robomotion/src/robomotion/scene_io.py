"""SceneSpec JSON serialization, validation, and I/O utilities.

Provides convenient helpers for loading, saving, and validating SceneSpec
files.  Wraps Pydantic's built-in serialization with additional semantic
validation, version checks, and fingerprinting.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .errors import InputValidationError
from .models import SceneSpec
from .utils import atomic_write_text, canonical_json, sha256_bytes, sha256_file


SUPPORTED_SCHEMA_VERSIONS = {"1.0.0"}


@dataclass(frozen=True)
class ValidationResult:
    """Result of SceneSpec validation."""

    valid: bool
    errors: list[str]
    warnings: list[str]
    schema_version: str | None

    @property
    def has_errors(self) -> bool:
        return len(self.errors) > 0

    @property
    def has_warnings(self) -> bool:
        return len(self.warnings) > 0


def scene_spec_to_json(scene: SceneSpec, *, pretty: bool = True) -> str:
    """Serialize a SceneSpec to JSON string.

    Parameters
    ----------
    scene : SceneSpec
        The scene to serialize.
    pretty : bool
        If True, produce indented, sorted JSON.  If False, produce compact
        canonical JSON (suitable for hashing).

    Returns
    -------
    str
        JSON string.
    """
    data = scene.model_dump(mode="json")
    if pretty:
        return json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    else:
        return canonical_json(data)


def json_to_scene_spec(json_str: str) -> SceneSpec:
    """Parse a JSON string into a SceneSpec.

    Parameters
    ----------
    json_str : str
        JSON string.

    Returns
    -------
    SceneSpec
        Parsed and validated scene specification.

    Raises
    ------
    InputValidationError
        If the JSON is invalid or schema validation fails.
    """
    try:
        data = json.loads(json_str)
    except json.JSONDecodeError as e:
        raise InputValidationError(
            f"SceneSpec JSON is invalid at line {e.lineno}, column {e.colno}: {e.msg}"
        ) from e

    try:
        return SceneSpec.model_validate(data)
    except ValueError as e:
        raise InputValidationError(f"SceneSpec schema validation failed: {e}") from e


def load_scene_spec(path: str | Path) -> SceneSpec:
    """Load a SceneSpec from a JSON file.

    Parameters
    ----------
    path : str | Path
        Path to the JSON file.

    Returns
    -------
    SceneSpec
        Parsed and validated scene specification.

    Raises
    ------
    InputValidationError
        If the file cannot be read or the content is invalid.
    """
    source = Path(path).resolve()
    try:
        text = source.read_text(encoding="utf-8")
    except FileNotFoundError as e:
        raise InputValidationError(f"SceneSpec file not found: {source}") from e
    except OSError as e:
        raise InputValidationError(f"Cannot read SceneSpec file {source}: {e}") from e

    return json_to_scene_spec(text)


def save_scene_spec(
    scene: SceneSpec,
    path: str | Path,
    *,
    pretty: bool = True,
) -> Path:
    """Save a SceneSpec to a JSON file.

    Parameters
    ----------
    scene : SceneSpec
        The scene to save.
    path : str | Path
        Output file path.
    pretty : bool
        Whether to produce pretty-printed JSON.

    Returns
    -------
    Path
        The path the file was written to.
    """
    dest = Path(path).resolve()
    json_str = scene_spec_to_json(scene, pretty=pretty)
    return atomic_write_text(dest, json_str)


def scene_spec_fingerprint(scene: SceneSpec) -> str:
    """Compute a SHA-256 fingerprint of the canonical SceneSpec JSON.

    Two SceneSpecs with identical field values will produce the same
    fingerprint regardless of field ordering or formatting differences.
    """
    json_str = scene_spec_to_json(scene, pretty=False)
    return sha256_bytes(json_str.encode("utf-8"))


def validate_scene_spec(scene: SceneSpec) -> ValidationResult:
    """Perform semantic validation of a SceneSpec beyond schema checks.

    Checks include:
    - Schema version compatibility
    - Duration consistency (motion, shot, scene level)
    - FPS > 0
    - Movable joints present if motion is not static
    - Trajectory sample count matches duration * fps (approximately)
    - Provenance presence on key fields

    Parameters
    ----------
    scene : SceneSpec
        The scene to validate.

    Returns
    -------
    ValidationResult
        Contains lists of errors and warnings.
    """
    errors: list[str] = []
    warnings: list[str] = []

    # 1. Schema version
    version = getattr(scene, "schema_version", None)
    if version is None:
        errors.append("schema_version is missing")
    elif version not in SUPPORTED_SCHEMA_VERSIONS:
        errors.append(
            f"unsupported schema_version {version!r}; "
            f"supported: {sorted(SUPPORTED_SCHEMA_VERSIONS)}"
        )

    # 2. FPS
    if scene.fps <= 0:
        errors.append(f"fps must be > 0, got {scene.fps}")
    elif scene.fps > 240:
        warnings.append(f"fps is very high ({scene.fps}); may produce large files")

    # 3. Duration
    if scene.duration_seconds <= 0:
        errors.append(f"duration_seconds must be > 0, got {scene.duration_seconds}")

    # 4. Motion duration consistency
    motion_dur = getattr(scene.motion, "duration_seconds", None)
    if motion_dur is not None:
        if motion_dur > scene.duration_seconds + 0.001:
            errors.append(
                f"motion duration ({motion_dur:.3f}s) > scene duration "
                f"({scene.duration_seconds:.3f}s)"
            )

    # 5. Shot duration consistency
    shot_dur = getattr(scene.shot, "duration_seconds", None)
    if shot_dur is not None:
        if shot_dur > scene.duration_seconds + 0.001:
            errors.append(
                f"shot duration ({shot_dur:.3f}s) > scene duration "
                f"({scene.duration_seconds:.3f}s)"
            )

    # 6. Trajectory consistency
    if scene.joint_trajectory is not None:
        traj = scene.joint_trajectory
        if traj.samples:
            last_time = traj.samples[-1].time_seconds
            if last_time < scene.duration_seconds - 0.1:
                warnings.append(
                    f"joint trajectory ends at {last_time:.3f}s, "
                    f"but scene duration is {scene.duration_seconds:.3f}s"
                )

            # Check approximate sample count
            expected = int(scene.duration_seconds * scene.fps) + 1
            actual = len(traj.samples)
            if abs(actual - expected) > expected * 0.1:
                warnings.append(
                    f"trajectory sample count ({actual}) differs from "
                    f"expected ({expected}) by more than 10%"
                )

    # 7. Camera trajectory
    if scene.camera_trajectory is not None:
        cam = scene.camera_trajectory
        if cam.keyframes:
            last_cam_time = cam.keyframes[-1].time_seconds
            if last_cam_time < scene.duration_seconds - 0.1:
                warnings.append(
                    f"camera trajectory ends at {last_cam_time:.3f}s, "
                    f"but scene duration is {scene.duration_seconds:.3f}s"
                )

    # 8. Check for movable joints (warn if motion is non-static but no movable joints)
    motion_kind = getattr(scene.motion, "kind", None)
    kind_val = motion_kind.value if hasattr(motion_kind, "value") else str(motion_kind)
    if kind_val != "static":
        movable_count = sum(
            1 for j in getattr(scene.rig, "joints", [])
            if getattr(j, "joint_type", "fixed") and
            str(getattr(j.joint_type, "value", j.joint_type)).lower() != "fixed"
        )
        if movable_count == 0:
            warnings.append(
                "motion is non-static but rig has no movable joints"
            )

    # 9. Provenance check
    prov = getattr(scene, "provenance", None)
    if prov is None:
        warnings.append("scene has no provenance information")

    return ValidationResult(
        valid=len(errors) == 0,
        errors=errors,
        warnings=warnings,
        schema_version=version,
    )


def format_validation_report(result: ValidationResult) -> str:
    """Format a ValidationResult as a human-readable text report."""
    lines = [
        "=" * 50,
        "  SceneSpec Validation Report",
        "=" * 50,
        f"  Schema version: {result.schema_version or 'unknown'}",
        f"  Status:         {'VALID' if result.valid else 'INVALID'}",
        "",
    ]

    if result.errors:
        lines.append(f"  Errors ({len(result.errors)}):")
        for err in result.errors:
            lines.append(f"    ✗ {err}")
        lines.append("")

    if result.warnings:
        lines.append(f"  Warnings ({len(result.warnings)}):")
        for warn in result.warnings:
            lines.append(f"    ⚠ {warn}")
        lines.append("")

    if not result.errors and not result.warnings:
        lines.append("  All checks passed with no warnings.")
        lines.append("")

    lines.append("=" * 50)
    return "\n".join(lines)


__all__ = [
    "SUPPORTED_SCHEMA_VERSIONS",
    "ValidationResult",
    "format_validation_report",
    "json_to_scene_spec",
    "load_scene_spec",
    "save_scene_spec",
    "scene_spec_fingerprint",
    "scene_spec_to_json",
    "validate_scene_spec",
]

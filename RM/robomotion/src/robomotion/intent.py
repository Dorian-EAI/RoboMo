"""Request schema and the local fallback intent planner.

The deterministic compiler accepts a schema-valid :class:`BuildRequest`.  A
production deployment can let an LLM/VLM emit that schema, while this module's
small rule planner keeps the repository usable without a network dependency.
It intentionally understands only explicit joint assignments; it never
guesses a robot's engineering limits or joint semantics from prose.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .errors import InputValidationError
from .models import (
    Motion,
    MotionKind,
    MoveSegment,
    Provenance,
    ProvenanceType,
    RigIR,
    Shot,
    ShotKind,
)
from .utils import sha256_file


class BuildRequest(BaseModel):
    """User-facing, renderer-independent build request."""

    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(min_length=1)
    language: str = "zh-CN"
    fps: float = Field(default=30.0, gt=0.0, le=240.0)
    motion: Motion
    shot: Shot
    seed: int = Field(default=0, ge=0)
    reference_image_uri: str | None = None
    constraints: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("prompt")
    @classmethod
    def strip_prompt(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("prompt cannot be blank")
        return value


def load_build_request(path: str | Path) -> BuildRequest:
    """Load and validate a JSON build request."""

    source = Path(path)
    try:
        payload = json.loads(source.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise InputValidationError(f"request file does not exist: {source}") from exc
    except json.JSONDecodeError as exc:
        raise InputValidationError(
            f"request JSON is invalid at line {exc.lineno}, column {exc.colno}: {exc.msg}"
        ) from exc
    except OSError as exc:
        raise InputValidationError(f"cannot read request file {source}: {exc}") from exc

    try:
        return BuildRequest.model_validate(payload)
    except ValueError as exc:
        raise InputValidationError(f"request schema validation failed: {exc}") from exc


def request_provenance(path: str | Path) -> Provenance:
    """Build authoritative provenance for a request file."""

    source = Path(path).resolve()
    return Provenance(
        source_type=ProvenanceType.USER_SUPPLIED,
        source_uri=source.as_uri(),
        source_hash=sha256_file(source),
    )


def _enum_value(value: Any) -> str:
    return str(getattr(value, "value", value)).lower()


def _duration_from_prompt(prompt: str, default: float) -> float:
    patterns = (
        r"(?P<value>\d+(?:\.\d+)?)\s*(?:秒|seconds?|secs?)\b",
        r"(?:时长|duration)\s*[:=为]?\s*(?P<value>\d+(?:\.\d+)?)",
    )
    for pattern in patterns:
        match = re.search(pattern, prompt, flags=re.IGNORECASE)
        if match:
            return float(match.group("value"))
    return default


def _joint_targets(prompt: str, rig: RigIR) -> dict[str, float]:
    """Parse only exact URDF joint names followed by explicit numeric values."""

    targets: dict[str, float] = {}
    number = r"(?P<value>[+-]?(?:\d+(?:\.\d+)?|\.\d+))"
    unit = r"(?P<unit>deg(?:rees?)?|°|度|rad(?:ians?)?|m|米)?"
    for joint in rig.joints:
        if _enum_value(joint.joint_type) == "fixed":
            continue
        escaped_name = re.escape(joint.name)
        pattern = (
            rf"(?<![\w-]){escaped_name}(?![\w-])"
            rf"\s*(?:=|:|到|至|转到|移动到)?\s*{number}\s*{unit}"
        )
        match = re.search(pattern, prompt, flags=re.IGNORECASE)
        if not match:
            continue
        value = float(match.group("value"))
        parsed_unit = (match.group("unit") or "").lower()
        joint_type = _enum_value(joint.joint_type)
        if parsed_unit in {"deg", "degree", "degrees", "°", "度"}:
            if joint_type == "prismatic":
                raise InputValidationError(
                    f"joint {joint.name!r} is prismatic; angular input is invalid"
                )
            value = math.radians(value)
        elif parsed_unit in {"rad", "radian", "radians"} and joint_type == "prismatic":
            raise InputValidationError(
                f"joint {joint.name!r} is prismatic; angular input is invalid"
            )
        elif parsed_unit in {"m", "米"} and joint_type != "prismatic":
            raise InputValidationError(
                f"joint {joint.name!r} is not prismatic; metre input is invalid"
            )
        targets[joint.name] = value
    return targets


def _shot_from_prompt(prompt: str, duration_seconds: float, provenance: Provenance) -> Shot:
    normalized = prompt.lower()
    common = {
        "duration_seconds": duration_seconds,
        "target_xyz_m": (0.0, 0.0, 0.65),
        "focal_length_mm": 50.0,
        "provenance": provenance,
    }
    if "环绕" in prompt or "orbit" in normalized:
        return Shot(
            kind=ShotKind.ORBIT,
            orbit_radius_m=2.5,
            azimuth_rad=-0.75,
            elevation_rad=0.3,
            orbit_sweep_rad=math.pi / 2.0,
            **common,
        )
    if any(token in prompt for token in ("推近", "拉近")) or "dolly" in normalized:
        return Shot(
            kind=ShotKind.DOLLY,
            start_position_m=(2.8, -2.8, 1.8),
            end_position_m=(1.6, -1.6, 1.25),
            **common,
        )
    if "横移" in prompt or "truck" in normalized:
        return Shot(
            kind=ShotKind.TRUCK,
            start_position_m=(-2.0, -2.5, 1.5),
            end_position_m=(2.0, -2.5, 1.5),
            **common,
        )
    if "升降" in prompt or "crane" in normalized:
        return Shot(
            kind=ShotKind.CRANE,
            start_position_m=(2.4, -2.4, 0.9),
            end_position_m=(2.4, -2.4, 2.1),
            **common,
        )
    return Shot(kind=ShotKind.STATIC, position_m=(2.4, -2.4, 1.6), **common)


def plan_prompt(
    prompt: str,
    rig: RigIR,
    *,
    duration_seconds: float = 4.0,
    fps: float = 30.0,
) -> BuildRequest:
    """Turn a deliberately constrained prompt into a validated request.

    Supported examples include ``"4秒，shoulder=30度，镜头环绕"`` and
    ``"duration=3, slider=0.2m, dolly"``.  If no exact joint assignment is
    present, the robot holds its current state while the camera can still move.
    """

    prompt = prompt.strip()
    if not prompt:
        raise InputValidationError("prompt cannot be blank")
    duration = _duration_from_prompt(prompt, duration_seconds)
    if duration <= 0.0:
        raise InputValidationError("duration must be greater than zero")
    provenance = Provenance(
        source_type=ProvenanceType.USER_SUPPLIED,
        source_uri="prompt://cli",
        confidence=1.0,
    )
    targets = _joint_targets(prompt, rig)
    if targets:
        motion = Motion(
            kind=MotionKind.SEGMENTS,
            duration_seconds=duration,
            segments=[
                MoveSegment(
                    duration_seconds=duration,
                    target_positions=targets,
                    provenance=provenance,
                )
            ],
            provenance=provenance,
        )
    else:
        motion = Motion(
            kind=MotionKind.STATIC,
            duration_seconds=duration,
            provenance=provenance,
        )
    return BuildRequest(
        prompt=prompt,
        fps=fps,
        motion=motion,
        shot=_shot_from_prompt(prompt, duration, provenance),
        constraints=["Only exact URDF joint names are interpreted by the local planner."],
    )


__all__ = [
    "BuildRequest",
    "load_build_request",
    "plan_prompt",
    "request_provenance",
]

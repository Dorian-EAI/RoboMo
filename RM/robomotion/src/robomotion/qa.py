"""Pure-Python numerical QA for frozen RoboMotion ``SceneSpec`` objects.

The checks in this module intentionally do not depend on Blender.  Primitive
collision checks use bounding spheres and are reported as *approximate*; they
are useful for preview triage, not a replacement for a geometry-aware checker.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from enum import Enum
from typing import Any

from pydantic import ValidationError

from .models import QAIssue, QAReport, SceneSpec

_EPSILON = 1e-9
_Matrix4 = tuple[tuple[float, float, float, float], ...]


def _plain(value: Any) -> Any:
    """Convert Pydantic/model/dict input to ordinary Python containers."""

    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="python")
    elif hasattr(value, "dict") and callable(value.dict):
        value = value.dict()
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, Mapping):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, tuple | list):
        return [_plain(item) for item in value]
    return value


def _pick(value: Any, *keys: str, default: Any = None) -> Any:
    if not isinstance(value, Mapping):
        return default
    for key in keys:
        if key in value and value[key] is not None:
            return value[key]
    return default


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return float(value)
    return None


def _vector3(
    value: Any,
    default: tuple[float, float, float],
) -> tuple[float, float, float]:
    if not isinstance(value, Sequence) or isinstance(value, str | bytes) or len(value) != 3:
        return default
    converted = tuple(_number(item) for item in value)
    if any(item is None or not math.isfinite(item) for item in converted):
        return default
    return converted  # type: ignore[return-value]


def _frame_index(time_seconds: float, fps: float) -> int:
    if not math.isfinite(time_seconds) or not math.isfinite(fps) or fps <= 0.0:
        return 0
    return max(0, int(round(time_seconds * fps)))


def _issue(
    code: str,
    severity: str,
    message: str,
    *,
    path: str | None = None,
    frame_index: int | None = None,
    joint_name: str | None = None,
    details: Mapping[str, Any] | None = None,
) -> QAIssue:
    return QAIssue(
        code=code,
        severity=severity,
        message=message,
        path=path,
        frame_index=frame_index,
        joint_name=joint_name,
        details=dict(details or {}),
    )


def _walk_numbers(value: Any, path: str = "$") -> Iterable[tuple[str, float]]:
    if isinstance(value, bool):
        return
    if isinstance(value, int | float):
        yield path, float(value)
        return
    if isinstance(value, Mapping):
        for key, item in value.items():
            yield from _walk_numbers(item, f"{path}.{key}")
    elif isinstance(value, Sequence) and not isinstance(value, str | bytes | bytearray):
        for index, item in enumerate(value):
            yield from _walk_numbers(item, f"{path}[{index}]")


def _schema_issues(payload: Any) -> list[QAIssue]:
    if not isinstance(payload, Mapping):
        return [
            _issue(
                "schema.invalid_root",
                "error",
                "SceneSpec must serialize to an object.",
                path="$",
            )
        ]
    try:
        SceneSpec.model_validate(payload)
    except ValidationError as exc:
        summaries: list[dict[str, str]] = []
        for error in exc.errors(include_url=False, include_context=False)[:25]:
            location = ".".join(str(item) for item in error.get("loc", ()))
            summaries.append(
                {
                    "path": location,
                    "type": str(error.get("type", "validation_error")),
                    "message": str(error.get("msg", "invalid value")),
                }
            )
        return [
            _issue(
                "schema.invalid",
                "error",
                f"SceneSpec schema validation failed with {exc.error_count()} error(s).",
                path="$",
                details={"errors": summaries, "truncated": exc.error_count() > len(summaries)},
            )
        ]
    except (TypeError, ValueError) as exc:
        # A user-provided mapping may reach a custom Pydantic validator before
        # Pydantic can wrap the validator's own type error.
        return [
            _issue(
                "schema.invalid",
                "error",
                "SceneSpec schema validation failed.",
                path="$",
                details={"error_type": type(exc).__name__, "message": str(exc)},
            )
        ]
    return []


def _finite_issues(payload: Any) -> list[QAIssue]:
    issues: list[QAIssue] = []
    for path, value in _walk_numbers(payload):
        if not math.isfinite(value):
            issues.append(
                _issue(
                    "numeric.non_finite",
                    "error",
                    f"Non-finite numeric value at {path}.",
                    path=path,
                    details={"value": repr(value)},
                )
            )
    return issues


def _rig(payload: Mapping[str, Any]) -> Mapping[str, Any]:
    value = _pick(payload, "rig", default={})
    return value if isinstance(value, Mapping) else {}


def _joints(payload: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    result = _pick(_rig(payload), "joints", default=[])
    if not isinstance(result, list):
        return []
    return [item for item in result if isinstance(item, Mapping)]


def _links(payload: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    result = _pick(_rig(payload), "links", default=[])
    if not isinstance(result, list):
        return []
    return [item for item in result if isinstance(item, Mapping)]


def _trajectory(payload: Mapping[str, Any]) -> Mapping[str, Any] | None:
    value = _pick(payload, "joint_trajectory", default=None)
    return value if isinstance(value, Mapping) else None


def _samples(payload: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    trajectory = _trajectory(payload)
    if trajectory is None:
        return []
    value = _pick(trajectory, "samples", "frames", default=[])
    return [item for item in value if isinstance(item, Mapping)] if isinstance(value, list) else []


def _sample_values(sample: Mapping[str, Any], field: str) -> Mapping[str, Any]:
    aliases = {
        "positions": ("positions", "joint_positions", "q"),
        "velocities": ("velocities", "joint_velocities", "qd"),
        "accelerations": ("accelerations", "joint_accelerations", "qdd"),
        "jerks": ("jerks", "joint_jerks"),
    }[field]
    value = _pick(sample, *aliases, default={})
    return value if isinstance(value, Mapping) else {}


def _sample_time(sample: Mapping[str, Any], fallback: float) -> float:
    value = _number(_pick(sample, "time_seconds", "time_s", default=fallback))
    return fallback if value is None or not math.isfinite(value) else value


def _timeline_checks(
    payload: Mapping[str, Any],
    samples: list[Mapping[str, Any]],
) -> tuple[list[QAIssue], float, float, int]:
    issues: list[QAIssue] = []
    fps_value = _number(_pick(payload, "fps", default=None))
    duration_value = _number(_pick(payload, "duration_seconds", "duration_s", default=None))
    fps = fps_value if fps_value is not None and math.isfinite(fps_value) else 0.0
    duration = (
        duration_value
        if duration_value is not None and math.isfinite(duration_value)
        else 0.0
    )
    if fps <= 0.0:
        issues.append(
            _issue(
                "timeline.invalid_fps",
                "error",
                "Scene FPS must be finite and positive.",
                path="$.fps",
            )
        )
    if duration <= 0.0:
        issues.append(
            _issue(
                "timeline.invalid_duration",
                "error",
                "Scene duration must be finite and positive.",
                path="$.duration_seconds",
            )
        )
    trajectory = _trajectory(payload)
    trajectory_fps = (
        _number(_pick(trajectory, "fps", default=None))
        if isinstance(trajectory, Mapping)
        else None
    )
    if (
        trajectory_fps is not None
        and math.isfinite(trajectory_fps)
        and fps > 0.0
        and abs(trajectory_fps - fps) > 1e-7
    ):
        issues.append(
            _issue(
                "trajectory.fps_mismatch",
                "error",
                "Joint trajectory FPS must equal the scene FPS.",
                path="$.joint_trajectory.fps",
                details={"scene_fps": fps, "trajectory_fps": trajectory_fps},
            )
        )
    expected_frames = int(math.ceil(duration * fps - _EPSILON)) + 1 if fps > 0.0 else 0
    movable = {
        str(_pick(joint, "name", default=""))
        for joint in _joints(payload)
        if str(_pick(joint, "joint_type", "type", default="fixed")) != "fixed"
    }
    if movable and not samples:
        issues.append(
            _issue(
                "trajectory.missing",
                "error",
                "A rig with movable joints requires a resolved joint trajectory.",
                path="$.joint_trajectory",
            )
        )
        return issues, fps, duration, expected_frames
    if samples and expected_frames and len(samples) != expected_frames:
        issues.append(
            _issue(
                "timeline.frame_count_mismatch",
                "error",
                f"Expected {expected_frames} inclusive samples, found {len(samples)}.",
                path="$.joint_trajectory.samples",
                details={
                    "expected": expected_frames,
                    "actual": len(samples),
                    "convention": "frame 0 at t=0; endpoint included",
                },
            )
        )
    if not samples or fps <= 0.0:
        return issues, fps, duration, expected_frames
    times = [_sample_time(sample, index / fps) for index, sample in enumerate(samples)]
    for index, value in enumerate(times):
        if not math.isfinite(value):
            continue
        if index and value <= times[index - 1] + _EPSILON:
            issues.append(
                _issue(
                    "timeline.non_monotonic",
                    "error",
                    "Trajectory times must be strictly increasing.",
                    path=f"$.joint_trajectory.samples[{index}].time_seconds",
                    frame_index=index,
                )
            )
        nearest = round(value * fps)
        if abs(value * fps - nearest) > 1e-6:
            issues.append(
                _issue(
                    "timeline.off_frame_grid",
                    "error",
                    "Trajectory sample is not aligned to the scene frame grid.",
                    path=f"$.joint_trajectory.samples[{index}].time_seconds",
                    frame_index=index,
                    details={"time_seconds": value, "fps": fps},
                )
            )
    if abs(times[0]) > 1e-7:
        issues.append(
            _issue(
                "timeline.missing_start_frame",
                "error",
                "Trajectory must include the t=0 sample.",
                path="$.joint_trajectory.samples[0].time_seconds",
            )
        )
    expected_end = (expected_frames - 1) / fps if expected_frames else duration
    if abs(times[-1] - expected_end) > 1e-6:
        issues.append(
            _issue(
                "timeline.missing_end_frame",
                "error",
                "Trajectory must include the aligned scene endpoint.",
                path=f"$.joint_trajectory.samples[{len(samples) - 1}].time_seconds",
                details={"expected_seconds": expected_end, "actual_seconds": times[-1]},
            )
        )
    return issues, fps, duration, expected_frames


def _mimic_relation_checks(
    joints: Mapping[str, Mapping[str, Any]],
    samples: list[Mapping[str, Any]],
    times: list[float],
    fps: float,
) -> list[QAIssue]:
    issues: list[QAIssue] = []
    for mimic_name, joint in joints.items():
        mimic = _pick(joint, "mimic", default=None)
        if not isinstance(mimic, Mapping):
            continue
        source_name = str(_pick(mimic, "joint", default=""))
        multiplier = _number(_pick(mimic, "multiplier", default=1.0))
        offset = _number(_pick(mimic, "offset", default=0.0))
        if source_name not in joints:
            issues.append(
                _issue(
                    "joint.mimic_unknown_source",
                    "error",
                    f"Mimic joint {mimic_name!r} references unknown joint {source_name!r}.",
                    path=f"$.rig.joints.{mimic_name}.mimic.joint",
                    joint_name=mimic_name,
                )
            )
            continue
        if (
            multiplier is None
            or offset is None
            or not math.isfinite(multiplier)
            or not math.isfinite(offset)
        ):
            continue
        for sample_index, sample in enumerate(samples):
            positions = _sample_values(sample, "positions")
            source = _number(positions.get(source_name))
            actual = _number(positions.get(mimic_name))
            frame = _frame_index(times[sample_index], fps) if fps > 0.0 else sample_index
            if source is None or not math.isfinite(source):
                issues.append(
                    _issue(
                        "joint.mimic_source_missing",
                        "error",
                        f"Mimic source {source_name!r} is missing at frame {frame}.",
                        frame_index=frame,
                        joint_name=mimic_name,
                        path=(
                            f"$.joint_trajectory.samples[{sample_index}]"
                            f".positions.{source_name}"
                        ),
                    )
                )
                continue
            if actual is None or not math.isfinite(actual):
                issues.append(
                    _issue(
                        "joint.mimic_value_missing",
                        "error",
                        f"Mimic joint {mimic_name!r} is missing at frame {frame}.",
                        frame_index=frame,
                        joint_name=mimic_name,
                        path=(
                            f"$.joint_trajectory.samples[{sample_index}]"
                            f".positions.{mimic_name}"
                        ),
                    )
                )
                continue
            expected = multiplier * source + offset
            tolerance = 1e-7 * max(1.0, abs(expected), abs(actual))
            if abs(actual - expected) <= tolerance:
                continue
            issues.append(
                _issue(
                    "joint.mimic_relation",
                    "error",
                    f"Mimic joint {mimic_name!r} does not match {source_name!r} at frame {frame}.",
                    frame_index=frame,
                    joint_name=mimic_name,
                    path=(
                        f"$.joint_trajectory.samples[{sample_index}]"
                        f".positions.{mimic_name}"
                    ),
                    details={
                        "actual": actual,
                        "expected": expected,
                        "source_joint": source_name,
                        "source_value": source,
                        "multiplier": multiplier,
                        "offset": offset,
                        "tolerance": tolerance,
                    },
                )
            )
    return issues


def _joint_limits_and_derivatives(
    payload: Mapping[str, Any],
    samples: list[Mapping[str, Any]],
    fps: float,
) -> tuple[list[QAIssue], dict[str, float | int | bool | str]]:
    issues: list[QAIssue] = []
    metrics = {
        "max_abs_velocity": 0.0,
        "max_abs_acceleration": 0.0,
        "max_abs_jerk": 0.0,
    }
    joint_map = {
        str(_pick(joint, "name", default="")): joint
        for joint in _joints(payload)
        if _pick(joint, "name", default=None) is not None
    }
    missing_limit_counts = {"velocity": 0, "acceleration": 0, "jerk": 0}
    for name, joint in joint_map.items():
        joint_type = str(_pick(joint, "joint_type", "type", default="fixed"))
        if joint_type == "fixed":
            continue
        limit = _pick(joint, "limit", "limits", default={})
        limit = limit if isinstance(limit, Mapping) else {}
        for derivative in missing_limit_counts:
            maximum = _number(
                _pick(limit, derivative, f"max_{derivative}", default=None)
            )
            if maximum is not None and math.isfinite(maximum):
                continue
            missing_limit_counts[derivative] += 1
            risk = "high" if derivative == "velocity" else "medium"
            issues.append(
                _issue(
                    f"joint.{derivative}_limit_missing",
                    "warning",
                    f"{derivative.capitalize()} safety is UNKNOWN for joint {name!r}: "
                    "no finite limit is declared.",
                    path=f"$.rig.joints.{name}.limit.{derivative}",
                    joint_name=name,
                    details={"status": "unknown", "risk": risk},
                )
            )
    metrics.update(
        {
            "derivative_limit_status": (
                "unknown" if any(missing_limit_counts.values()) else "complete"
            ),
            "joints_missing_velocity_limits": missing_limit_counts["velocity"],
            "joints_missing_acceleration_limits": missing_limit_counts["acceleration"],
            "joints_missing_jerk_limits": missing_limit_counts["jerk"],
        }
    )
    if not samples:
        return issues, metrics
    first_names = set(_sample_values(samples[0], "positions"))
    unknown = first_names - set(joint_map)
    for name in sorted(unknown):
        issues.append(
            _issue(
                "trajectory.unknown_joint",
                "error",
                f"Trajectory references unknown joint {name!r}.",
                path="$.joint_trajectory.samples[0].positions",
                joint_name=name,
            )
        )
    movable_names = {
        name
        for name, joint in joint_map.items()
        if str(_pick(joint, "joint_type", "type", default="fixed")) != "fixed"
    }
    missing = movable_names - first_names
    for name in sorted(missing):
        issues.append(
            _issue(
                "trajectory.missing_joint",
                "error",
                f"Trajectory does not contain movable joint {name!r}.",
                path="$.joint_trajectory.samples",
                joint_name=name,
            )
        )

    times = [
        _sample_time(sample, index / fps if fps > 0.0 else float(index))
        for index, sample in enumerate(samples)
    ]
    issues.extend(_mimic_relation_checks(joint_map, samples, times, fps))
    for sample_index, sample in enumerate(samples):
        positions = _sample_values(sample, "positions")
        for name, raw_value in positions.items():
            value = _number(raw_value)
            joint = joint_map.get(str(name))
            if value is None or not math.isfinite(value) or joint is None:
                continue
            joint_type = str(_pick(joint, "joint_type", "type", default="fixed"))
            if joint_type == "fixed" and abs(value) > _EPSILON:
                issues.append(
                    _issue(
                        "joint.fixed_nonzero",
                        "error",
                        f"Fixed joint {name!r} has non-zero position {value}.",
                        frame_index=(
                            _frame_index(times[sample_index], fps)
                            if fps > 0.0
                            else sample_index
                        ),
                        joint_name=str(name),
                    )
                )
            limit = _pick(joint, "limit", "limits", default={})
            if not isinstance(limit, Mapping):
                limit = {}
            lower = _number(_pick(limit, "lower", "position_lower", default=None))
            upper = _number(_pick(limit, "upper", "position_upper", default=None))
            frame = _frame_index(times[sample_index], fps) if fps > 0.0 else sample_index
            if lower is not None and math.isfinite(lower) and value < lower - _EPSILON:
                issues.append(
                    _issue(
                        "joint.position_below_limit",
                        "error",
                        f"Joint {name!r} position {value:g} is below {lower:g}.",
                        frame_index=frame,
                        joint_name=str(name),
                        details={"value": value, "limit": lower},
                    )
                )
            if upper is not None and math.isfinite(upper) and value > upper + _EPSILON:
                issues.append(
                    _issue(
                        "joint.position_above_limit",
                        "error",
                        f"Joint {name!r} position {value:g} exceeds {upper:g}.",
                        frame_index=frame,
                        joint_name=str(name),
                        details={"value": value, "limit": upper},
                    )
                )

    for name in sorted(first_names & set(joint_map)):
        joint = joint_map[name]
        limit = _pick(joint, "limit", "limits", default={})
        limit = limit if isinstance(limit, Mapping) else {}
        series = []
        valid_series = True
        for sample in samples:
            value = _number(_sample_values(sample, "positions").get(name))
            if value is None or not math.isfinite(value):
                valid_series = False
                break
            series.append(value)
        if not valid_series:
            continue

        # Always derive conservative interval derivatives from q.  Declared
        # derivative maps are additional evidence, never a substitute for the
        # actual per-frame displacement.
        derived: dict[str, list[tuple[int, float]]] = {}
        prior = [(index, value) for index, value in enumerate(series)]
        for field in ("velocities", "accelerations", "jerks"):
            current: list[tuple[int, float]] = []
            for (left_index, left_value), (right_index, right_value) in zip(
                prior, prior[1:], strict=False
            ):
                dt = times[right_index] - times[left_index]
                if dt > _EPSILON and math.isfinite(dt):
                    current.append((right_index, (right_value - left_value) / dt))
            derived[field] = current
            prior = current

        declared: dict[str, list[tuple[int, float]]] = {}
        for field in ("velocities", "accelerations", "jerks"):
            values: list[tuple[int, float]] = []
            for index, sample in enumerate(samples):
                value = _number(_sample_values(sample, field).get(name))
                if value is not None and math.isfinite(value):
                    values.append((index, value))
            declared[field] = values

        limit_fields = {
            "velocities": ("velocity", "max_velocity"),
            "accelerations": ("acceleration", "max_acceleration"),
            "jerks": ("jerk", "max_jerk"),
        }
        metric_fields = {
            "velocities": "max_abs_velocity",
            "accelerations": "max_abs_acceleration",
            "jerks": "max_abs_jerk",
        }
        codes = {
            "velocities": "joint.velocity_limit",
            "accelerations": "joint.acceleration_limit",
            "jerks": "joint.jerk_limit",
        }
        labels = {
            "velocities": "velocity",
            "accelerations": "acceleration",
            "jerks": "jerk",
        }
        for field, finite_difference_values in derived.items():
            maximum = _number(_pick(limit, *limit_fields[field], default=None))
            sources = (
                ("finite_difference", finite_difference_values),
                ("declared", declared[field]),
            )
            for source, values in sources:
                for sample_index, value in values:
                    absolute = abs(value)
                    metrics[metric_fields[field]] = max(
                        metrics[metric_fields[field]], absolute
                    )
                    if (
                        maximum is None
                        or not math.isfinite(maximum)
                        or absolute <= maximum + 1e-7
                    ):
                        continue
                    frame = (
                        _frame_index(times[sample_index], fps)
                        if fps > 0.0
                        else sample_index
                    )
                    issues.append(
                        _issue(
                            codes[field],
                            "error",
                            f"Joint {name!r} {labels[field]} magnitude {absolute:g} "
                            f"exceeds {maximum:g} ({source}).",
                            frame_index=frame,
                            joint_name=name,
                            details={
                                "value": value,
                                "absolute_value": absolute,
                                "limit": maximum,
                                "source": source,
                            },
                        )
                    )

            # A position finite difference is an interval-average velocity.
            # Compare only velocity with the midpoint of declared endpoint
            # velocities. Higher-order recursive differences have shifted
            # temporal support, so comparing those to endpoint a/j is invalid.
            # Aggregate to one worst warning per joint to avoid per-frame floods.
            if field != "velocities":
                continue
            declared_by_index = dict(declared[field])
            worst_mismatch: tuple[float, int, float, float, float] | None = None
            for sample_index, value in finite_difference_values:
                has_left = sample_index - 1 in declared_by_index
                has_right = sample_index in declared_by_index
                if not has_left or not has_right:
                    continue
                declared_average = 0.5 * (
                    declared_by_index[sample_index - 1] + declared_by_index[sample_index]
                )
                tolerance = max(
                    1e-6,
                    0.05 * max(1.0, abs(value), abs(declared_average)),
                )
                difference = abs(value - declared_average)
                if difference <= tolerance:
                    continue
                candidate = (difference, sample_index, value, declared_average, tolerance)
                if worst_mismatch is None or candidate[0] > worst_mismatch[0]:
                    worst_mismatch = candidate
            if worst_mismatch is not None:
                difference, sample_index, value, declared_average, tolerance = worst_mismatch
                frame = _frame_index(times[sample_index], fps) if fps > 0.0 else sample_index
                issues.append(
                    _issue(
                        "joint.declared_velocity_inconsistent",
                        "warning",
                        f"Declared velocity for joint {name!r} is inconsistent "
                        "with position finite differences.",
                        frame_index=frame,
                        joint_name=name,
                        details={
                            "finite_difference": value,
                            "declared_endpoint_average": declared_average,
                            "absolute_difference": difference,
                            "tolerance": tolerance,
                            "aggregation": "worst_interval_for_joint",
                        },
                    )
                )
    return issues, metrics


def _matrix4(value: Any) -> _Matrix4 | None:
    if not isinstance(value, Sequence) or isinstance(value, str | bytes) or len(value) != 4:
        return None
    rows: list[tuple[float, float, float, float]] = []
    for row in value:
        if not isinstance(row, Sequence) or isinstance(row, str | bytes) or len(row) != 4:
            return None
        converted = tuple(_number(item) for item in row)
        if any(item is None for item in converted):
            return None
        rows.append(converted)  # type: ignore[arg-type]
    return tuple(rows)


def _determinant3(matrix: _Matrix4) -> float:
    a, b, c = matrix[0][:3]
    d, e, f = matrix[1][:3]
    g, h, i = matrix[2][:3]
    return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)


def _camera_checks(payload: Mapping[str, Any], fps: float, duration: float) -> list[QAIssue]:
    issues: list[QAIssue] = []
    trajectory = _pick(payload, "camera_trajectory", default=None)
    if isinstance(trajectory, Mapping):
        keyframes = _pick(trajectory, "keyframes", "samples", default=[])
        camera_fps = _number(_pick(trajectory, "fps", default=None))
        if (
            camera_fps is not None
            and math.isfinite(camera_fps)
            and fps > 0.0
            and abs(camera_fps - fps) > 1e-7
        ):
            issues.append(
                _issue(
                    "camera.fps_mismatch",
                    "error",
                    "Camera trajectory FPS must equal the scene FPS.",
                    path="$.camera_trajectory.fps",
                    details={"scene_fps": fps, "camera_fps": camera_fps},
                )
            )
    else:
        keyframes = []
    if not isinstance(keyframes, list) or not keyframes:
        issues.append(
            _issue(
                "camera.trajectory_missing",
                "error",
                "A resolved camera trajectory is required for numerical camera QA.",
                path="$.camera_trajectory",
            )
        )
        return issues
    expected_frames = int(math.ceil(duration * fps - _EPSILON)) + 1 if fps > 0.0 else 0
    if expected_frames and len(keyframes) != expected_frames:
        issues.append(
            _issue(
                "camera.frame_count_mismatch",
                "error",
                f"Expected {expected_frames} inclusive camera samples, found {len(keyframes)}.",
                path="$.camera_trajectory.keyframes",
                details={
                    "expected": expected_frames,
                    "actual": len(keyframes),
                    "convention": "frame 0 at t=0; endpoint included",
                },
            )
        )
    prior_time = -math.inf
    keyframe_times: list[float] = []
    for index, keyframe in enumerate(keyframes):
        if not isinstance(keyframe, Mapping):
            issues.append(
                _issue(
                    "camera.keyframe_invalid",
                    "error",
                    "Camera keyframe must be an object.",
                    path=f"$.camera_trajectory.keyframes[{index}]",
                )
            )
            continue
        time_seconds = _sample_time(keyframe, index / fps if fps > 0.0 else float(index))
        keyframe_times.append(time_seconds)
        frame = _frame_index(time_seconds, fps) if fps > 0.0 else index
        if time_seconds <= prior_time + _EPSILON:
            issues.append(
                _issue(
                    "camera.non_monotonic",
                    "error",
                    "Camera keyframe times must be strictly increasing.",
                    frame_index=frame,
                    path=f"$.camera_trajectory.keyframes[{index}].time_seconds",
                )
            )
        prior_time = time_seconds
        if fps > 0.0 and abs(time_seconds * fps - round(time_seconds * fps)) > 1e-6:
            issues.append(
                _issue(
                    "camera.off_frame_grid",
                    "error",
                    "Camera sample is not aligned to the scene frame grid.",
                    frame_index=frame,
                    path=f"$.camera_trajectory.keyframes[{index}].time_seconds",
                    details={"time_seconds": time_seconds, "fps": fps},
                )
            )
        if time_seconds < -_EPSILON or time_seconds > duration + 1e-6:
            issues.append(
                _issue(
                    "camera.time_out_of_range",
                    "error",
                    "Camera keyframe lies outside the scene duration.",
                    frame_index=frame,
                    path=f"$.camera_trajectory.keyframes[{index}].time_seconds",
                )
            )
        matrix_value = _pick(
            keyframe,
            "world_from_camera",
            "matrix_world",
            "transform",
            default=None,
        )
        matrix = _matrix4(matrix_value)
        matrix_path = f"$.camera_trajectory.keyframes[{index}].world_from_camera"
        if matrix is None:
            issues.append(
                _issue(
                    "camera.matrix_shape",
                    "error",
                    "Camera world matrix must contain four rows of four numbers.",
                    path=matrix_path,
                    frame_index=frame,
                )
            )
            continue
        if any(not math.isfinite(item) for row in matrix for item in row):
            issues.append(
                _issue(
                    "camera.matrix_non_finite",
                    "error",
                    "Camera world matrix contains a non-finite value.",
                    path=matrix_path,
                    frame_index=frame,
                )
            )
            continue
        invalid_last_row = any(abs(matrix[3][column]) > 1e-7 for column in range(3))
        invalid_last_row = invalid_last_row or abs(matrix[3][3] - 1.0) > 1e-7
        if invalid_last_row:
            issues.append(
                _issue(
                    "camera.matrix_not_homogeneous",
                    "error",
                    "Camera matrix last row must be [0, 0, 0, 1].",
                    path=matrix_path,
                    frame_index=frame,
                )
            )
        rotation_valid = True
        for left in range(3):
            for right in range(3):
                dot = sum(matrix[left][axis] * matrix[right][axis] for axis in range(3))
                expected = 1.0 if left == right else 0.0
                if abs(dot - expected) > 1e-5:
                    rotation_valid = False
        determinant = _determinant3(matrix)
        if not rotation_valid or abs(determinant - 1.0) > 1e-5:
            issues.append(
                _issue(
                    "camera.rotation_invalid",
                    "error",
                    "Camera rotation must be an orthonormal right-handed basis.",
                    path=matrix_path,
                    frame_index=frame,
                    details={"determinant": determinant},
                )
            )
        focal = _number(_pick(keyframe, "focal_length_mm", "lens_mm", default=None))
        sensor = _number(_pick(keyframe, "sensor_width_mm", default=None))
        if focal is None or not math.isfinite(focal) or focal <= 0.0:
            issues.append(
                _issue(
                    "camera.invalid_focal_length",
                    "error",
                    "Camera focal length must be finite and positive.",
                    frame_index=frame,
                    path=f"$.camera_trajectory.keyframes[{index}].focal_length_mm",
                )
            )
        if sensor is None or not math.isfinite(sensor) or sensor <= 0.0:
            issues.append(
                _issue(
                    "camera.invalid_sensor_width",
                    "error",
                    "Camera sensor width must be finite and positive.",
                    frame_index=frame,
                    path=f"$.camera_trajectory.keyframes[{index}].sensor_width_mm",
                )
            )
    if keyframe_times and abs(keyframe_times[0]) > 1e-7:
        issues.append(
            _issue(
                "camera.missing_start_frame",
                "error",
                "Camera trajectory must include the t=0 sample.",
                path="$.camera_trajectory.keyframes[0].time_seconds",
            )
        )
    if keyframe_times and expected_frames and fps > 0.0:
        expected_end = (expected_frames - 1) / fps
        if abs(keyframe_times[-1] - expected_end) > 1e-6:
            issues.append(
                _issue(
                    "camera.missing_end_frame",
                    "error",
                    "Camera trajectory must include the aligned scene endpoint.",
                    path=(
                        f"$.camera_trajectory.keyframes[{len(keyframes) - 1}]"
                        ".time_seconds"
                    ),
                    details={
                        "expected_seconds": expected_end,
                        "actual_seconds": keyframe_times[-1],
                    },
                )
            )
    return issues


def _identity() -> _Matrix4:
    return (
        (1.0, 0.0, 0.0, 0.0),
        (0.0, 1.0, 0.0, 0.0),
        (0.0, 0.0, 1.0, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    )


def _matmul(left: _Matrix4, right: _Matrix4) -> _Matrix4:
    return tuple(
        tuple(
            sum(left[row][axis] * right[axis][column] for axis in range(4))
            for column in range(4)
        )
        for row in range(4)
    )


def _transform_point(
    matrix: _Matrix4,
    point: tuple[float, float, float],
) -> tuple[float, float, float]:
    value = (*point, 1.0)
    return tuple(sum(matrix[row][axis] * value[axis] for axis in range(4)) for row in range(3))


def _origin(value: Any) -> _Matrix4:
    if not isinstance(value, Mapping):
        matrix = _matrix4(value)
        return matrix or _identity()
    nested = _pick(value, "matrix", "transform", "parent_from_joint", default=None)
    if nested is not None:
        return _matrix4(nested) or _identity()
    xyz = _vector3(
        _pick(value, "xyz_m", "xyz", "translation", default=(0.0, 0.0, 0.0)),
        (0.0, 0.0, 0.0),
    )
    roll, pitch, yaw = _vector3(
        _pick(value, "rpy_rad", "rpy", default=(0.0, 0.0, 0.0)),
        (0.0, 0.0, 0.0),
    )
    cr, sr = math.cos(roll), math.sin(roll)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cy, sy = math.cos(yaw), math.sin(yaw)
    return (
        (cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr, xyz[0]),
        (sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr, xyz[1]),
        (-sp, cp * sr, cp * cr, xyz[2]),
        (0.0, 0.0, 0.0, 1.0),
    )


def _axis_motion(axis_value: Any, joint_type: str, position: float) -> _Matrix4:
    axis = _vector3(axis_value, (1.0, 0.0, 0.0))
    norm = math.sqrt(sum(item * item for item in axis))
    if norm <= _EPSILON:
        axis = (1.0, 0.0, 0.0)
    else:
        axis = tuple(item / norm for item in axis)
    x, y, z = axis
    if joint_type == "prismatic":
        return (
            (1.0, 0.0, 0.0, x * position),
            (0.0, 1.0, 0.0, y * position),
            (0.0, 0.0, 1.0, z * position),
            (0.0, 0.0, 0.0, 1.0),
        )
    if joint_type not in {"revolute", "continuous"}:
        return _identity()
    cosine, sine = math.cos(position), math.sin(position)
    one_minus = 1.0 - cosine
    return (
        (
            cosine + x * x * one_minus,
            x * y * one_minus - z * sine,
            x * z * one_minus + y * sine,
            0.0,
        ),
        (
            y * x * one_minus + z * sine,
            cosine + y * y * one_minus,
            y * z * one_minus - x * sine,
            0.0,
        ),
        (
            z * x * one_minus - y * sine,
            z * y * one_minus + x * sine,
            cosine + z * z * one_minus,
            0.0,
        ),
        (0.0, 0.0, 0.0, 1.0),
    )


def _resolved_positions(
    joints: list[Mapping[str, Any]],
    values: Mapping[str, Any],
) -> dict[str, float]:
    result = {
        str(name): float(value)
        for name, value in values.items()
        if _number(value) is not None and math.isfinite(float(value))
    }
    unresolved = list(joints)
    for _pass in range(len(joints) + 1):
        changed = False
        for joint in unresolved:
            name = str(_pick(joint, "name", default=""))
            if name in result:
                continue
            mimic = _pick(joint, "mimic", default=None)
            if not isinstance(mimic, Mapping):
                result[name] = 0.0
                changed = True
                continue
            source = str(_pick(mimic, "joint", default=""))
            if source in result:
                multiplier = float(_pick(mimic, "multiplier", default=1.0))
                offset = float(_pick(mimic, "offset", default=0.0))
                result[name] = multiplier * result[source] + offset
                changed = True
        if not changed:
            break
    return result


def _link_transforms(
    payload: Mapping[str, Any],
    positions: Mapping[str, Any],
) -> dict[str, _Matrix4]:
    joints = _joints(payload)
    values = _resolved_positions(joints, positions)
    child_names = {str(_pick(joint, "child", "child_link", default="")) for joint in joints}
    link_names = [str(_pick(link, "name", default="")) for link in _links(payload)]
    transforms = {name: _identity() for name in link_names if name not in child_names}
    pending = list(joints)
    for _pass in range(len(joints) + 1):
        remaining: list[Mapping[str, Any]] = []
        progressed = False
        for joint in pending:
            parent = str(_pick(joint, "parent", "parent_link", default=""))
            child = str(_pick(joint, "child", "child_link", default=""))
            if parent not in transforms:
                remaining.append(joint)
                continue
            name = str(_pick(joint, "name", default=""))
            joint_type = str(_pick(joint, "joint_type", "type", default="fixed"))
            motion = _axis_motion(
                _pick(joint, "axis", default=(1.0, 0.0, 0.0)),
                joint_type,
                values.get(name, 0.0),
            )
            transforms[child] = _matmul(
                transforms[parent],
                _matmul(_origin(_pick(joint, "origin", default={})), motion),
            )
            progressed = True
        pending = remaining
        if not progressed:
            break
    for name in link_names:
        transforms.setdefault(name, _identity())
    return transforms


def _primitive_radius(geometry: Mapping[str, Any]) -> float | None:
    kind = str(_pick(geometry, "kind", "geometry_type", "type", default=""))
    if kind == "sphere":
        return _number(_pick(geometry, "sphere_radius_m", "radius", default=None))
    if kind == "box":
        size = _pick(geometry, "box_size_m", "size", "dimensions", default=None)
        if isinstance(size, Sequence) and len(size) == 3:
            values = [_number(item) for item in size]
            if all(item is not None and math.isfinite(item) for item in values):
                return 0.5 * math.sqrt(sum(float(item) ** 2 for item in values))
    if kind == "cylinder":
        radius = _number(_pick(geometry, "cylinder_radius_m", "radius", default=None))
        length = _number(_pick(geometry, "cylinder_length_m", "length", default=None))
        if radius is not None and length is not None:
            return math.sqrt(radius * radius + 0.25 * length * length)
    return None


@dataclass(frozen=True, slots=True)
class _Sphere:
    link: str
    geometry: str
    center: tuple[float, float, float]
    radius: float


def _spheres_for_frame(
    payload: Mapping[str, Any],
    positions: Mapping[str, Any],
) -> tuple[list[_Sphere], int]:
    transforms = _link_transforms(payload, positions)
    spheres: list[_Sphere] = []
    unsupported = 0
    for link in _links(payload):
        link_name = str(_pick(link, "name", default=""))
        collisions = _pick(link, "collisions", default=[]) or []
        geometries = collisions if collisions else (_pick(link, "visuals", default=[]) or [])
        for index, geometry in enumerate(geometries):
            if not isinstance(geometry, Mapping):
                unsupported += 1
                continue
            radius = _primitive_radius(geometry)
            if radius is None or not math.isfinite(radius) or radius <= 0.0:
                unsupported += 1
                continue
            local = _origin(_pick(geometry, "origin", default={}))
            world = _matmul(transforms.get(link_name, _identity()), local)
            center = _transform_point(world, (0.0, 0.0, 0.0))
            geometry_name = str(_pick(geometry, "name", default=index))
            spheres.append(_Sphere(link_name, geometry_name, center, radius))
    return spheres, unsupported


def _collision_checks(
    payload: Mapping[str, Any],
    samples: list[Mapping[str, Any]],
    fps: float,
    enabled: bool,
    margin_m: float,
) -> tuple[list[QAIssue], dict[str, float | int | bool | str]]:
    metrics: dict[str, float | int | bool | str] = {
        "collision_method": "primitive_bounding_sphere_approximate",
        "collision_check_approximate": True,
    }
    if not enabled:
        metrics.update({"collision_status": "unknown", "collision_check_complete": False})
        return [
            _issue(
                "collision.approximate_not_run",
                "warning",
                "Collision status is UNKNOWN: the approximate primitive "
                "bounding-sphere check was not run.",
                path="$.rig.links",
                details={"method": "primitive bounding spheres", "approximate": True},
            )
        ], metrics

    frame_samples = samples or [{"time_seconds": 0.0, "positions": {}}]
    adjacency = {
        frozenset(
            {
                str(_pick(joint, "parent", "parent_link", default="")),
                str(_pick(joint, "child", "child_link", default="")),
            }
        )
        for joint in _joints(payload)
    }
    metadata = _pick(payload, "metadata", default={})
    allowed_values = (
        _pick(metadata, "allowed_collision_pairs", default=[])
        if isinstance(metadata, Mapping)
        else []
    )
    allowed = {
        frozenset(str(item) for item in pair)
        for pair in allowed_values
        if isinstance(pair, Sequence) and not isinstance(pair, str | bytes) and len(pair) == 2
    }
    pair_hits: dict[tuple[str, str], dict[str, Any]] = {}
    checked_pairs = 0
    primitive_count = 0
    unsupported = 0
    eligible_pairs_seen: set[tuple[str, str]] = set()
    for sample_index, sample in enumerate(frame_samples):
        positions = _sample_values(sample, "positions")
        spheres, skipped = _spheres_for_frame(payload, positions)
        primitive_count = max(primitive_count, len(spheres))
        unsupported = max(unsupported, skipped)
        fallback_time = sample_index / fps if fps > 0.0 else float(sample_index)
        time_seconds = _sample_time(sample, fallback_time)
        frame = _frame_index(time_seconds, fps) if fps > 0.0 else sample_index
        for left_index, left in enumerate(spheres):
            for right in spheres[left_index + 1 :]:
                if left.link == right.link:
                    continue
                link_pair = frozenset({left.link, right.link})
                if link_pair in adjacency or link_pair in allowed:
                    continue
                pair_key = tuple(sorted((left.link, right.link)))
                eligible_pairs_seen.add(pair_key)
                distance = math.dist(left.center, right.center)
                clearance = distance - left.radius - right.radius - margin_m
                if clearance >= 0.0:
                    continue
                hit = pair_hits.get(pair_key)
                if hit is None or clearance < hit["clearance_m"]:
                    pair_hits[pair_key] = {
                        "clearance_m": clearance,
                        "frame_index": frame,
                        "left_geometry": left.geometry,
                        "right_geometry": right.geometry,
                    }
    checked_pairs = len(eligible_pairs_seen) * len(frame_samples)
    issues: list[QAIssue] = []
    for (left_link, right_link), hit in sorted(pair_hits.items()):
        issues.append(
            _issue(
                "collision.approximate_bounding_sphere_overlap",
                "warning",
                f"Approximate bounding spheres overlap for {left_link!r} and {right_link!r}.",
                frame_index=int(hit["frame_index"]),
                path="$.rig.links",
                details={
                    **hit,
                    "left_link": left_link,
                    "right_link": right_link,
                    "method": "primitive bounding spheres",
                    "approximate": True,
                    "margin_m": margin_m,
                },
            )
        )
    complete = unsupported == 0 and bool(eligible_pairs_seen)
    if not eligible_pairs_seen:
        status = "not_applicable" if len(_links(payload)) < 2 else "unknown"
        complete = status == "not_applicable"
        if status == "unknown":
            issues.append(
                _issue(
                    "collision.approximate_unavailable",
                    "warning",
                    "Collision status is UNKNOWN: no eligible primitive sphere "
                    "pairs were available.",
                    path="$.rig.links",
                    details={"approximate": True, "unsupported_geometry_count": unsupported},
                )
            )
    elif unsupported:
        status = "overlap_detected_partial" if pair_hits else "unknown_partial"
        issues.append(
            _issue(
                "collision.approximate_partial_coverage",
                "warning",
                "Approximate collision coverage is partial because mesh or invalid "
                "geometry was skipped.",
                path="$.rig.links",
                details={"approximate": True, "unsupported_geometry_count": unsupported},
            )
        )
    else:
        status = "overlap_detected_approximate" if pair_hits else "clear_approximate"
    metrics.update(
        {
            "collision_status": status,
            "collision_check_complete": complete,
            "collision_primitive_count": primitive_count,
            "collision_checked_frame_pairs": checked_pairs,
            "collision_overlap_pair_count": len(pair_hits),
            "collision_unsupported_geometry_count": unsupported,
        }
    )
    return issues, metrics


def run_qa(
    spec: Any,
    *,
    approximate_collisions: bool = False,
    collision_margin_m: float = 0.0,
) -> QAReport:
    """Run schema and numerical checks and return a typed :class:`QAReport`.

    When ``approximate_collisions`` is false, the report contains a warning and
    ``metrics['collision_status'] == 'unknown'``.  When enabled, only URDF
    primitives are represented and adjacent links are excluded; every related
    code/message is explicitly marked approximate.
    """

    payload = _plain(spec)
    issues = _schema_issues(payload)
    if not issues and isinstance(payload, Mapping):
        # Use Pydantic's coerced, unit-normalized values downstream.  Checking
        # the original mapping would let accepted numeric strings bypass
        # `_number` and therefore joint/camera limits.
        payload = _plain(SceneSpec.model_validate(payload))
    issues.extend(_finite_issues(payload))
    metrics: dict[str, float | int | bool | str] = {}
    if not isinstance(payload, Mapping):
        return QAReport(
            passed=False,
            issues=issues,
            checked_frames=0,
            checked_duration_seconds=0.0,
            metrics={"overall_status": "failed"},
        )
    timeline_issues, fps, duration, expected_frames = _timeline_checks(payload, _samples(payload))
    samples = _samples(payload)
    issues.extend(timeline_issues)
    joint_issues, derivative_metrics = _joint_limits_and_derivatives(payload, samples, fps)
    issues.extend(joint_issues)
    metrics.update(derivative_metrics)
    issues.extend(_camera_checks(payload, fps, duration))
    collision_issues, collision_metrics = _collision_checks(
        payload,
        samples,
        fps,
        bool(approximate_collisions),
        float(collision_margin_m),
    )
    issues.extend(collision_issues)
    metrics.update(collision_metrics)
    has_error = any(str(issue.severity.value) == "error" for issue in issues)
    collision_unknown = str(metrics.get("collision_status", "unknown")).startswith("unknown")
    derivative_limits_unknown = metrics.get("derivative_limit_status") == "unknown"
    metrics["overall_status"] = (
        "failed"
        if has_error
        else "passed_with_unknowns"
        if collision_unknown or derivative_limits_unknown
        else "passed"
    )
    metrics["expected_inclusive_frames"] = expected_frames
    return QAReport(
        passed=not has_error,
        issues=issues,
        checked_frames=len(samples) if samples else (1 if expected_frames else 0),
        checked_duration_seconds=max(0.0, duration),
        metrics=metrics,
    )


def validate_scene_spec(
    spec: Any,
    *,
    approximate_collisions: bool = False,
    collision_margin_m: float = 0.0,
) -> QAReport:
    """Compatibility alias for orchestration code."""

    return run_qa(
        spec,
        approximate_collisions=approximate_collisions,
        collision_margin_m=collision_margin_m,
    )


@dataclass(frozen=True, slots=True)
class SceneSpecQA:
    """Configured QA façade."""

    approximate_collisions: bool = False
    collision_margin_m: float = 0.0

    def run(self, spec: Any) -> QAReport:
        return run_qa(
            spec,
            approximate_collisions=self.approximate_collisions,
            collision_margin_m=self.collision_margin_m,
        )


__all__ = ["SceneSpecQA", "run_qa", "validate_scene_spec"]

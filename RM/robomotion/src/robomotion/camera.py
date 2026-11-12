"""Deterministic camera-shot templates in Blender's camera convention.

Matrices returned by this module are ``world_from_camera`` transforms.  Their
columns are camera local +X (right), +Y (up), and +Z (back), which means the
optical axis is Blender's local -Z.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from math import atan2, ceil, cos, isfinite, sin, sqrt
from typing import Any

import numpy as np

from .errors import PlanningError

_EPSILON = 1e-10


@dataclass(frozen=True)
class _FallbackCameraKeyframe:
    time_seconds: float
    world_from_camera: list[list[float]]
    focal_length_mm: float
    sensor_width_mm: float


@dataclass(frozen=True)
class _FallbackCameraTrajectory:
    keyframes: list[_FallbackCameraKeyframe]
    fps: float

    @property
    def duration_seconds(self) -> float:
        return self.keyframes[-1].time_seconds if self.keyframes else 0.0


def _field(value: Any, *names: str, default: Any = None) -> Any:
    for name in names:
        if isinstance(value, Mapping) and name in value:
            candidate = value[name]
            if candidate is not None:
                return candidate
        if hasattr(value, name):
            candidate = getattr(value, name)
            if candidate is not None:
                return candidate
    return default


def _enum_value(value: Any) -> str:
    return str(getattr(value, "value", value)).lower()


def _field_was_set(value: Any, name: str) -> bool:
    if isinstance(value, Mapping):
        return name in value
    fields_set = getattr(value, "model_fields_set", None)
    if fields_set is not None:
        return name in fields_set
    return hasattr(value, name) and getattr(value, name) is not None


def _finite_float(value: Any, *, name: str, default: float | None = None) -> float:
    if value is None:
        if default is None:
            raise PlanningError(f"{name} is required")
        return default
    try:
        result = float(value)
    except (TypeError, ValueError) as exc:
        raise PlanningError(f"{name} must be a number") from exc
    if not isfinite(result):
        raise PlanningError(f"{name} must be finite")
    return result


def _vector3(value: Any, *, name: str, default: Sequence[float] | None = None) -> np.ndarray:
    if value is None:
        if default is None:
            raise PlanningError(f"{name} is required")
        value = default
    try:
        result = np.asarray(value, dtype=float)
    except (TypeError, ValueError) as exc:
        raise PlanningError(f"{name} must contain three numbers") from exc
    if result.shape != (3,) or not np.all(np.isfinite(result)):
        raise PlanningError(f"{name} must be a finite three-vector")
    return result


def quintic_ease(value: float | np.ndarray) -> float | np.ndarray:
    """Clamp to [0, 1] and apply the minimum-jerk quintic smoothstep."""

    u = np.clip(np.asarray(value, dtype=float), 0.0, 1.0)
    result = u**3 * (10.0 + u * (-15.0 + 6.0 * u))
    return float(result) if result.ndim == 0 else result


def _safe_right(
    forward: np.ndarray,
    world_up: np.ndarray,
    previous_right: np.ndarray | None,
) -> np.ndarray:
    candidate = np.cross(forward, world_up)
    norm = float(np.linalg.norm(candidate))
    if norm <= _EPSILON and previous_right is not None:
        candidate = previous_right - forward * float(np.dot(previous_right, forward))
        norm = float(np.linalg.norm(candidate))
    if norm <= _EPSILON:
        # Choose the world basis least parallel to the viewing direction.
        axes = np.eye(3)
        fallback_up = axes[int(np.argmin(np.abs(axes @ forward)))]
        candidate = np.cross(forward, fallback_up)
        norm = float(np.linalg.norm(candidate))
    right = candidate / norm
    if previous_right is not None and float(np.dot(right, previous_right)) < 0.0:
        right = -right
    return right


def _look_at_with_right(
    position: np.ndarray,
    target: np.ndarray,
    world_up: np.ndarray,
    previous_right: np.ndarray | None,
) -> tuple[np.ndarray, np.ndarray]:
    direction = target - position
    distance = float(np.linalg.norm(direction))
    if distance <= _EPSILON:
        raise PlanningError("camera position and look-at target cannot coincide")
    forward = direction / distance
    right = _safe_right(forward, world_up, previous_right)
    camera_up = np.cross(right, forward)
    camera_up /= np.linalg.norm(camera_up)

    matrix = np.eye(4, dtype=float)
    matrix[:3, 0] = right
    matrix[:3, 1] = camera_up
    matrix[:3, 2] = -forward
    matrix[:3, 3] = position
    if not np.all(np.isfinite(matrix)):
        raise PlanningError("camera look-at calculation produced non-finite values")
    if not np.isclose(np.linalg.det(matrix[:3, :3]), 1.0, atol=1e-8):
        raise PlanningError("camera look-at calculation produced an invalid rotation")
    return matrix, right


def look_at_matrix(
    position: Sequence[float] | np.ndarray,
    target: Sequence[float] | np.ndarray,
    up: Sequence[float] | np.ndarray = (0.0, 0.0, 1.0),
) -> np.ndarray:
    """Build a Blender-compatible world matrix looking from position to target."""

    position_array = _vector3(position, name="camera position")
    target_array = _vector3(target, name="camera target")
    up_array = _vector3(up, name="world up")
    up_norm = float(np.linalg.norm(up_array))
    if up_norm <= _EPSILON:
        raise PlanningError("world up cannot be the zero vector")
    matrix, _ = _look_at_with_right(
        position_array, target_array, up_array / up_norm, previous_right=None
    )
    return matrix


def _timed_target_points(value: Any) -> tuple[np.ndarray, np.ndarray] | None:
    """Normalize sparse target samples to sorted time/point arrays."""

    if value is None or callable(value):
        return None
    if isinstance(value, Mapping):
        pairs = sorted((float(time), point) for time, point in value.items())
        times = np.asarray([pair[0] for pair in pairs], dtype=float)
        points = np.asarray([pair[1] for pair in pairs], dtype=float)
    else:
        entries = list(value)
        if not entries:
            raise PlanningError("target_positions cannot be empty")
        if _field(entries[0], "time_seconds", "time", default=None) is not None:
            pairs = sorted(
                (
                    _finite_float(
                        _field(entry, "time_seconds", "time"), name="target sample time"
                    ),
                    _field(entry, "position_m", "position", "target_xyz_m", "target"),
                )
                for entry in entries
            )
            times = np.asarray([pair[0] for pair in pairs], dtype=float)
            points = np.asarray([pair[1] for pair in pairs], dtype=float)
        else:
            points = np.asarray(entries, dtype=float)
            times = np.arange(len(points), dtype=float)
    if points.ndim != 2 or points.shape[1] != 3 or not np.all(np.isfinite(points)):
        raise PlanningError("target_positions must contain finite three-vectors")
    if times.ndim != 1 or len(times) != len(points) or not np.all(np.isfinite(times)):
        raise PlanningError("target sample times must be finite")
    if len(times) > 1 and np.any(np.diff(times) <= 0.0):
        raise PlanningError("target sample times must be strictly increasing")
    return times, points


def _sample_targets(
    target_positions: Any,
    query_times: np.ndarray,
    default_target: np.ndarray,
) -> np.ndarray:
    if target_positions is None:
        return np.repeat(default_target[None, :], len(query_times), axis=0)
    if callable(target_positions):
        points = np.asarray([target_positions(float(time)) for time in query_times], dtype=float)
        if points.shape != (len(query_times), 3) or not np.all(np.isfinite(points)):
            raise PlanningError("target resolver must return a finite three-vector")
        return points

    normalized = _timed_target_points(target_positions)
    assert normalized is not None
    times, points = normalized
    if len(points) == len(query_times) and np.array_equal(times, np.arange(len(points))):
        return points
    if len(points) == 1:
        return np.repeat(points, len(query_times), axis=0)
    # Untimed vector sequences are distributed evenly over the requested shot.
    if np.array_equal(times, np.arange(len(points))):
        times = np.linspace(query_times[0], query_times[-1], len(points))
    return np.column_stack(
        [np.interp(query_times, times, points[:, axis]) for axis in range(3)]
    )


def _make_keyframe(
    time_seconds: float,
    world_from_camera: np.ndarray,
    focal_length_mm: float,
    sensor_width_mm: float,
) -> Any:
    payload = {
        "time_seconds": float(time_seconds),
        "world_from_camera": world_from_camera.tolist(),
        "focal_length_mm": focal_length_mm,
        "sensor_width_mm": sensor_width_mm,
    }
    try:
        from .models import CameraKeyframe

        return CameraKeyframe(**payload)
    except ImportError:
        return _FallbackCameraKeyframe(**payload)


def _make_trajectory(keyframes: list[Any], fps: float) -> Any:
    try:
        from .models import CameraTrajectory

        return CameraTrajectory(keyframes=keyframes, fps=fps)
    except ImportError:
        return _FallbackCameraTrajectory(keyframes=keyframes, fps=fps)


def _interpolated_path(
    start: np.ndarray,
    end: np.ndarray | None,
    eased: np.ndarray,
    *,
    kind: str,
    target: np.ndarray,
    shot: Any,
) -> np.ndarray:
    if end is None:
        travel = _field(shot, "distance_m", "travel_m", "displacement_m", default=None)
        if travel is None:
            end = start.copy()
        else:
            distance = _finite_float(travel, name=f"{kind} distance")
            if kind == "dolly":
                direction = target - start
                norm = float(np.linalg.norm(direction))
                if norm <= _EPSILON:
                    raise PlanningError("dolly start cannot coincide with its target")
                end = start + direction / norm * distance
            elif kind == "truck":
                matrix = look_at_matrix(start, target)
                end = start + matrix[:3, 0] * distance
            elif kind == "crane":
                end = start + np.asarray([0.0, 0.0, distance])
            else:
                end = start.copy()
    return start[None, :] + eased[:, None] * (end - start)[None, :]


def resolve_camera(
    shot: Any,
    *,
    duration: float | None = None,
    fps: float = 30.0,
    target_positions: Any = None,
) -> Any:
    """Compile a shot template to finite, frame-aligned camera world matrices.

    ``target_positions`` is the deterministic seam for a resolved link/FK track.
    It may be a callable, a ``time -> xyz`` mapping, a sequence of timed objects,
    or an untimed sequence of xyz vectors.
    """

    sample_rate = _finite_float(fps, name="fps")
    if sample_rate <= 0.0:
        raise PlanningError("fps must be greater than zero")
    requested_duration = duration
    if requested_duration is None:
        requested_duration = _field(shot, "duration_seconds", "duration", default=None)
    shot_duration = _finite_float(requested_duration, name="shot duration", default=0.0)
    if shot_duration < 0.0:
        raise PlanningError("shot duration cannot be negative")
    frame_count = ceil((shot_duration - _EPSILON) * sample_rate) if shot_duration > 0 else 0
    aligned_duration = frame_count / sample_rate if frame_count else 0.0
    query_times = np.arange(frame_count + 1, dtype=float) / sample_rate
    normalized_time = query_times / aligned_duration if aligned_duration > 0.0 else np.zeros(1)
    eased = np.asarray(quintic_ease(normalized_time), dtype=float)

    kind = _enum_value(_field(shot, "kind", "shot_type", "type", default="static"))
    default_target = _vector3(
        _field(shot, "target_xyz_m", "target", "look_at", default=None),
        name="camera target",
        default=(0.0, 0.0, 0.0),
    )
    targets = _sample_targets(target_positions, query_times, default_target)
    start = _vector3(
        _field(shot, "start_position_m", "position_m", "position", default=None),
        name="camera start position",
        default=(3.0, -3.0, 2.0),
    )
    raw_end = _field(shot, "end_position_m", "end_position", default=None)
    end = _vector3(raw_end, name="camera end position") if raw_end is not None else None

    if kind == "static":
        positions = np.repeat(start[None, :], len(query_times), axis=0)
    elif kind == "orbit":
        radius_value = _field(shot, "orbit_radius_m", "radius_m", "radius", default=None)
        offset = start - default_target
        derived_radius = float(np.linalg.norm(offset))
        radius = _finite_float(
            radius_value, name="orbit radius", default=derived_radius
        )
        if radius <= _EPSILON:
            raise PlanningError("orbit radius must be greater than zero")
        horizontal = sqrt(offset[0] ** 2 + offset[1] ** 2)
        derived_azimuth = atan2(offset[1], offset[0])
        derived_elevation = atan2(offset[2], horizontal)
        use_start_angles = _field_was_set(shot, "start_position_m") or _field_was_set(
            shot, "position_m"
        )
        azimuth = _finite_float(
            None
            if use_start_angles and not _field_was_set(shot, "azimuth_rad")
            else _field(shot, "azimuth_rad", "azimuth", default=None),
            name="orbit azimuth",
            default=derived_azimuth,
        )
        elevation = _finite_float(
            None
            if use_start_angles and not _field_was_set(shot, "elevation_rad")
            else _field(shot, "elevation_rad", "elevation", default=None),
            name="orbit elevation",
            default=derived_elevation,
        )
        sweep = _finite_float(
            _field(shot, "orbit_sweep_rad", "sweep_rad", "degrees", default=0.0),
            name="orbit sweep",
        )
        if _field(shot, "orbit_sweep_rad", "sweep_rad", default=None) is None and _field(
            shot, "degrees", default=None
        ) is not None:
            sweep = np.deg2rad(sweep)
        angle = azimuth + sweep * eased
        cos_elevation = cos(elevation)
        positions = np.column_stack(
            (
                default_target[0] + radius * cos_elevation * np.cos(angle),
                default_target[1] + radius * cos_elevation * np.sin(angle),
                np.full(len(angle), default_target[2] + radius * sin(elevation)),
            )
        )
    elif kind in {"dolly", "truck", "crane"}:
        positions = _interpolated_path(
            start, end, eased, kind=kind, target=default_target, shot=shot
        )
    elif kind == "follow":
        raw_offset = _field(shot, "follow_offset_m", "follow_offset", "offset", default=None)
        offset = (
            _vector3(raw_offset, name="follow offset")
            if raw_offset is not None
            else start - targets[0]
        )
        positions = targets + offset[None, :]
    else:
        raise PlanningError(f"unsupported camera shot type: {kind!r}")

    if positions.shape != (len(query_times), 3) or not np.all(np.isfinite(positions)):
        raise PlanningError("camera path contains non-finite positions")
    focal_length = _finite_float(
        _field(shot, "focal_length_mm", "focal_mm", default=50.0),
        name="focal length",
    )
    sensor_width = _finite_float(
        _field(shot, "sensor_width_mm", default=36.0), name="sensor width"
    )
    if focal_length <= 0.0 or sensor_width <= 0.0:
        raise PlanningError("focal length and sensor width must be greater than zero")

    world_up = _vector3(
        _field(shot, "world_up", "up", default=None),
        name="world up",
        default=(0.0, 0.0, 1.0),
    )
    up_norm = float(np.linalg.norm(world_up))
    if up_norm <= _EPSILON:
        raise PlanningError("world up cannot be the zero vector")
    world_up /= up_norm

    keyframes: list[Any] = []
    previous_right: np.ndarray | None = None
    previous_rotation: np.ndarray | None = None
    for index, time_seconds in enumerate(query_times):
        matrix, previous_right = _look_at_with_right(
            positions[index], targets[index], world_up, previous_right
        )
        rotation = matrix[:3, :3]
        if previous_rotation is not None:
            relative = previous_rotation.T @ rotation
            cosine_angle = float(np.clip((np.trace(relative) - 1.0) / 2.0, -1.0, 1.0))
            if not isfinite(cosine_angle):
                raise PlanningError("camera rotation continuity check failed")
        previous_rotation = rotation
        keyframes.append(
            _make_keyframe(time_seconds, matrix, focal_length, sensor_width)
        )
    return _make_trajectory(keyframes, sample_rate)


__all__ = ["look_at_matrix", "quintic_ease", "resolve_camera"]

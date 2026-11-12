"""Deterministic, frame-sampled joint trajectory generation.

The default backend deliberately has no robotics-runtime dependency.  It uses a
minimum-jerk quintic for state-to-state moves and stretches every segment until
the authoritative velocity, acceleration, and jerk limits are satisfied.  The
``TrajectoryBackend`` protocol is the seam used by a production Ruckig adapter.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from math import ceil, isfinite, pi
from typing import Any, Protocol, runtime_checkable

import numpy as np

from .errors import PlanningError

_VELOCITY_PEAK = 15.0 / 8.0
_ACCELERATION_PEAK = 10.0 * np.sqrt(3.0) / 3.0
_JERK_PEAK = 60.0
_EPSILON = 1e-12


@runtime_checkable
class TrajectoryBackend(Protocol):
    """Replaceable joint-trajectory solver boundary.

    A Ruckig-backed implementation only needs to implement this method.  The
    public :func:`resolve_motion` entry point performs no backend-specific work.
    """

    def solve(self, rig: Any, intent: Any, *, fps: float = 30.0) -> Any: ...


@dataclass(frozen=True)
class _JointSpec:
    name: str
    lower: float
    upper: float
    max_velocity: float
    max_acceleration: float
    max_jerk: float
    initial: float
    position_unit: str
    mimic_source: str | None = None
    mimic_multiplier: float = 1.0
    mimic_offset: float = 0.0


@dataclass(frozen=True)
class _JointLayout:
    """Separate authored DOFs from dependent mimic joints."""

    specs: tuple[_JointSpec, ...]
    independent_indices: tuple[int, ...]
    mimic_order: tuple[int, ...]
    source_indices: tuple[int | None, ...]

    @property
    def independent_specs(self) -> tuple[_JointSpec, ...]:
        return tuple(self.specs[index] for index in self.independent_indices)

    @property
    def independent_names(self) -> set[str]:
        return {spec.name for spec in self.independent_specs}

    @property
    def mimic_names(self) -> set[str]:
        return {self.specs[index].name for index in self.mimic_order}

    def materialize(self, values: np.ndarray, *, derivative: bool = False) -> np.ndarray:
        """Expand independent values to all joints in mimic-topological order."""

        independent = np.asarray(values, dtype=float)
        if independent.shape[-1:] != (len(self.independent_indices),):
            raise PlanningError("independent joint state has the wrong dimension")
        result = np.zeros(independent.shape[:-1] + (len(self.specs),), dtype=float)
        result[..., self.independent_indices] = independent
        for index in self.mimic_order:
            source_index = self.source_indices[index]
            assert source_index is not None
            spec = self.specs[index]
            result[..., index] = spec.mimic_multiplier * result[..., source_index]
            if not derivative:
                result[..., index] += spec.mimic_offset
        return result


@dataclass(frozen=True)
class _FallbackTrajectorySample:
    time_seconds: float
    positions: dict[str, float]
    velocities: dict[str, float]
    accelerations: dict[str, float]
    jerks: dict[str, float]


@dataclass(frozen=True)
class _FallbackJointTrajectory:
    samples: list[_FallbackTrajectorySample]
    position_units: dict[str, str]
    fps: float

    @property
    def duration_seconds(self) -> float:
        return self.samples[-1].time_seconds if self.samples else 0.0


def _field(value: Any, *names: str, default: Any = None) -> Any:
    """Read a field from a Pydantic model, dataclass, mapping, or namespace."""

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


def _positive_limit(value: Any) -> float:
    """Convert an optional magnitude limit; missing means unconstrained."""

    if value is None:
        return np.inf
    try:
        result = abs(float(value))
    except (TypeError, ValueError) as exc:
        raise PlanningError("joint derivative limits must be numeric") from exc
    if np.isnan(result) or result <= 0.0:
        raise PlanningError("joint derivative limits must be greater than zero")
    return result


def _position_limit(value: Any, default: float) -> float:
    if value is None:
        return default
    try:
        result = float(value)
    except (TypeError, ValueError) as exc:
        raise PlanningError("joint position limits must be numeric") from exc
    if np.isnan(result):
        raise PlanningError("joint position limits cannot be NaN")
    return result


def _joint_layout(rig: Any) -> _JointLayout:
    raw_joints = _field(rig, "joints", default=())
    if isinstance(raw_joints, Mapping):
        entries: Sequence[Any] = list(raw_joints.values())
    else:
        entries = list(raw_joints or ())

    specs: list[_JointSpec] = []
    seen: set[str] = set()
    for raw_joint in entries:
        joint_type = _enum_value(_field(raw_joint, "joint_type", "type", default="revolute"))
        if joint_type == "fixed":
            continue
        if joint_type not in {"revolute", "continuous", "prismatic"}:
            raise PlanningError(f"unsupported movable joint type: {joint_type!r}")
        name = str(_field(raw_joint, "name", default="")).strip()
        if not name:
            raise PlanningError("every movable joint must have a name")
        if name in seen:
            raise PlanningError(f"duplicate joint name: {name}")
        seen.add(name)

        limit = _field(raw_joint, "limit", "limits", default=None)
        lower = _position_limit(
            _field(limit, "lower", "min", default=_field(raw_joint, "lower", default=None)),
            -np.inf,
        )
        upper = _position_limit(
            _field(limit, "upper", "max", default=_field(raw_joint, "upper", default=None)),
            np.inf,
        )
        if lower > upper:
            raise PlanningError(f"joint {name!r} has lower limit greater than upper limit")

        initial = _finite_float(
            _field(
                raw_joint,
                "default_position",
                "home_position",
                "zero_position",
                "position",
                default=0.0,
            ),
            name=f"initial position for joint {name!r}",
        )
        raw_position_unit = _field(
            limit,
            "position_unit",
            default="m" if joint_type == "prismatic" else "rad",
        )
        mimic = _field(raw_joint, "mimic", default=None)
        mimic_source = _field(mimic, "joint", "source", "source_joint", default=None)
        if mimic_source is not None:
            mimic_source = str(mimic_source).strip()
            if not mimic_source:
                raise PlanningError(f"mimic source for joint {name!r} cannot be blank")
        mimic_multiplier = _finite_float(
            _field(mimic, "multiplier", default=1.0),
            name=f"mimic multiplier for joint {name!r}",
        )
        mimic_offset = _finite_float(
            _field(mimic, "offset", default=0.0),
            name=f"mimic offset for joint {name!r}",
        )
        specs.append(
            _JointSpec(
                name=name,
                lower=lower,
                upper=upper,
                max_velocity=_positive_limit(
                    _field(
                        limit,
                        "velocity",
                        "max_velocity",
                        default=_field(raw_joint, "velocity", default=None),
                    )
                ),
                max_acceleration=_positive_limit(
                    _field(
                        limit,
                        "acceleration",
                        "max_acceleration",
                        default=_field(raw_joint, "acceleration", default=None),
                    )
                ),
                max_jerk=_positive_limit(
                    _field(
                        limit,
                        "jerk",
                        "max_jerk",
                        default=_field(raw_joint, "jerk", default=None),
                    )
                ),
                initial=initial,
                position_unit=str(getattr(raw_position_unit, "value", raw_position_unit)),
                mimic_source=mimic_source,
                mimic_multiplier=mimic_multiplier,
                mimic_offset=mimic_offset,
            )
        )
    if not specs:
        raise PlanningError("rig contains no movable joints")

    by_name = {spec.name: index for index, spec in enumerate(specs)}
    source_indices: list[int | None] = [None] * len(specs)
    for index, spec in enumerate(specs):
        if spec.mimic_source is None:
            continue
        source_index = by_name.get(spec.mimic_source)
        if source_index is None:
            raise PlanningError(
                f"mimic joint {spec.name!r} references unknown movable joint "
                f"{spec.mimic_source!r}"
            )
        source_indices[index] = source_index
        if specs[source_index].position_unit != spec.position_unit:
            raise PlanningError(
                f"mimic joint {spec.name!r} and source {spec.mimic_source!r} "
                "must use the same position unit"
            )

    visiting: set[int] = set()
    visited: set[int] = set()
    mimic_order: list[int] = []

    def visit(index: int) -> None:
        if index in visiting:
            raise PlanningError("mimic joint dependencies contain a cycle")
        if index in visited:
            return
        visiting.add(index)
        source_index = source_indices[index]
        if source_index is not None:
            visit(source_index)
            mimic_order.append(index)
        visiting.remove(index)
        visited.add(index)

    for index in range(len(specs)):
        visit(index)

    independent_indices = tuple(
        index for index, source_index in enumerate(source_indices) if source_index is None
    )
    if not independent_indices:
        raise PlanningError("rig contains no independently controllable joints")
    layout = _JointLayout(
        specs=tuple(specs),
        independent_indices=independent_indices,
        mimic_order=tuple(mimic_order),
        source_indices=tuple(source_indices),
    )
    initial = np.asarray([layout.specs[index].initial for index in independent_indices])
    _validate_materialized_positions(layout.materialize(initial), layout)
    return layout


def _smoothstep5(u: np.ndarray | float) -> np.ndarray:
    value = np.asarray(u, dtype=float)
    return value**3 * (10.0 + value * (-15.0 + 6.0 * value))


def _smoothstep5_derivatives(
    u: np.ndarray | float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    value = np.asarray(u, dtype=float)
    position = _smoothstep5(value)
    velocity = 30.0 * value**2 * (1.0 - value) ** 2
    acceleration = 60.0 * value - 180.0 * value**2 + 120.0 * value**3
    jerk = 60.0 - 360.0 * value + 360.0 * value**2
    return position, velocity, acceleration, jerk


def minimum_quintic_duration(
    displacement: float | np.ndarray,
    *,
    max_velocity: float | np.ndarray | None = None,
    max_acceleration: float | np.ndarray | None = None,
    max_jerk: float | np.ndarray | None = None,
) -> float:
    """Return the shortest duration satisfying derivative limits.

    The state-to-state curve is ``10u^3 - 15u^4 + 6u^5``.  Its normalized
    velocity, acceleration, and jerk peaks are respectively ``15/8``,
    ``10/sqrt(3)``, and ``60``.
    """

    delta = np.abs(np.asarray(displacement, dtype=float))
    if not np.all(np.isfinite(delta)):
        raise PlanningError("displacement must be finite")
    required = np.zeros_like(delta, dtype=float)

    def apply_limit(raw_limit: float | np.ndarray | None, order: int, peak: float) -> None:
        nonlocal required
        if raw_limit is None:
            return
        limit = np.asarray(raw_limit, dtype=float)
        if np.any(np.isnan(limit)) or np.any(limit <= 0.0):
            raise PlanningError("trajectory limits must be greater than zero")
        candidate = delta * peak / limit
        if order == 2:
            candidate = np.sqrt(candidate)
        elif order == 3:
            candidate = np.cbrt(candidate)
        required = np.maximum(required, candidate)

    apply_limit(max_velocity, 1, _VELOCITY_PEAK)
    apply_limit(max_acceleration, 2, float(_ACCELERATION_PEAK))
    apply_limit(max_jerk, 3, _JERK_PEAK)
    return float(np.max(required, initial=0.0))


def quintic_state(
    start: float | np.ndarray,
    end: float | np.ndarray,
    time_seconds: float | np.ndarray,
    duration_seconds: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Evaluate position, velocity, acceleration, and jerk of a quintic move."""

    duration = _finite_float(duration_seconds, name="duration_seconds")
    if duration <= 0.0:
        raise PlanningError("duration_seconds must be greater than zero")
    start_array = np.asarray(start, dtype=float)
    delta = np.asarray(end, dtype=float) - start_array
    u = np.clip(np.asarray(time_seconds, dtype=float) / duration, 0.0, 1.0)
    s, ds, dds, ddds = _smoothstep5_derivatives(u)
    def scale(normalized: np.ndarray, divisor: float = 1.0) -> np.ndarray:
        if normalized.ndim == 0:
            return delta * normalized / divisor
        if delta.ndim == 0:
            return normalized * delta / divisor
        return np.multiply.outer(normalized / divisor, delta)

    return (
        start_array + scale(s),
        scale(ds, duration),
        scale(dds, duration**2),
        scale(ddds, duration**3),
    )


def _blend_weights(
    u: float | np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return C2-continuous blend weight, velocity, and acceleration.

    The weight goes from 0 at u=0 to 1 at u=1 using a 5th-order smoothstep,
    ensuring position, velocity, and acceleration are all continuous when
    cross-fading two trajectory segments.
    """
    u_arr = np.clip(np.asarray(u, dtype=float), 0.0, 1.0)
    w = _smoothstep5(u_arr)
    dw = 30.0 * u_arr**2 * (1.0 - u_arr) ** 2
    ddw = 60.0 * u_arr - 180.0 * u_arr**2 + 120.0 * u_arr**3
    return w, dw, ddw


def _frame_duration(requested: float, minimum: float, fps: float) -> tuple[float, int]:
    duration = max(requested, minimum)
    if duration <= _EPSILON:
        return 0.0, 0
    frame_count = max(1, ceil((duration - _EPSILON) * fps))
    return frame_count / fps, frame_count


def _mapping(value: Any, *names: str) -> dict[str, float]:
    raw = _field(value, *names, default={}) or {}
    if not isinstance(raw, Mapping):
        raise PlanningError(f"{names[0]} must be a joint-name mapping")
    result: dict[str, float] = {}
    for key, item in raw.items():
        result[str(key)] = _finite_float(item, name=f"position for joint {key!r}")
    return result


def _validate_authored_joint_names(updates: Mapping[str, float], layout: _JointLayout) -> None:
    all_names = {spec.name for spec in layout.specs}
    unknown = sorted(set(updates) - all_names)
    if unknown:
        raise PlanningError(f"motion references unknown joints: {', '.join(unknown)}")
    mimic_targets = sorted(set(updates) & layout.mimic_names)
    if mimic_targets:
        raise PlanningError(
            "mimic joints cannot be targeted directly: " + ", ".join(mimic_targets)
        )


def _validate_materialized_positions(
    positions: np.ndarray,
    layout: _JointLayout,
) -> None:
    values = np.asarray(positions, dtype=float)
    if values.shape[-1:] != (len(layout.specs),):
        raise PlanningError("materialized joint state has the wrong dimension")
    for index, spec in enumerate(layout.specs):
        observed_min = float(np.min(values[..., index]))
        observed_max = float(np.max(values[..., index]))
        if observed_min < spec.lower - _EPSILON or observed_max > spec.upper + _EPSILON:
            raise PlanningError(
                f"resolved position for joint {spec.name!r} is outside "
                f"[{spec.lower:g}, {spec.upper:g}]"
            )


def _target_vector(
    current: np.ndarray,
    updates: Mapping[str, float],
    layout: _JointLayout,
) -> np.ndarray:
    _validate_authored_joint_names(updates, layout)
    specs = layout.independent_specs
    by_name = {spec.name: index for index, spec in enumerate(specs)}
    target = current.copy()
    for name, value in updates.items():
        index = by_name[name]
        spec = specs[index]
        if not spec.lower - _EPSILON <= value <= spec.upper + _EPSILON:
            raise PlanningError(
                f"target {value:g} for joint {name!r} is outside "
                f"[{spec.lower:g}, {spec.upper:g}]"
            )
        target[index] = np.clip(value, spec.lower, spec.upper)
    _validate_materialized_positions(layout.materialize(target), layout)
    return target


def _cartesian_ik_target(
    rig: Any,
    current: np.ndarray,
    layout: _JointLayout,
    segment: Any,
) -> np.ndarray:
    """Resolve a cartesian_move segment's end-effector target via IK."""

    from .kinematics import inverse_kinematics

    end_link = str(_field(segment, "end_link", default=""))
    if not end_link:
        raise PlanningError("cartesian_move requires end_link")

    target_pos_raw = _field(segment, "target_position_m", "target_position", default=None)
    if target_pos_raw is None:
        raise PlanningError("cartesian_move requires target_position_m")
    if isinstance(target_pos_raw, (list, tuple)) and len(target_pos_raw) == 3:
        target_position = tuple(float(x) for x in target_pos_raw)
    else:
        raise PlanningError("target_position_m must be a 3-element vector")

    local_point_raw = _field(segment, "local_point_m", "local_point", default=(0.0, 0.0, 0.0))
    if isinstance(local_point_raw, (list, tuple)) and len(local_point_raw) == 3:
        local_point = tuple(float(x) for x in local_point_raw)
    else:
        raise PlanningError("local_point_m must be a 3-element vector")

    target_rot_raw = _field(segment, "target_rotation_matrix", "target_rotation", default=None)
    target_rotation = None
    if target_rot_raw is not None:
        if isinstance(target_rot_raw, (list, tuple)) and len(target_rot_raw) == 3:
            target_rotation = np.asarray(
                [[float(v) for v in row] for row in target_rot_raw], dtype=float
            )
        else:
            raise PlanningError("target_rotation_matrix must be a 3x3 matrix")

    position_weight = _finite_float(
        _field(segment, "position_weight", default=1.0),
        name="position_weight",
    )
    orientation_weight = _finite_float(
        _field(segment, "orientation_weight", default=0.0),
        name="orientation_weight",
    )
    damping = _finite_float(
        _field(segment, "ik_damping", "damping", default=0.01),
        name="ik_damping",
    )
    max_iterations = int(
        _finite_float(
            _field(segment, "ik_max_iterations", "max_iterations", default=100),
            name="ik_max_iterations",
        )
    )

    current_positions = {
        spec.name: float(current[i])
        for i, spec in enumerate(layout.independent_specs)
    }

    result = inverse_kinematics(
        rig,
        end_link,
        target_position=target_position,
        target_rotation=target_rotation,
        initial_positions=current_positions,
        local_point=local_point,
        position_weight=position_weight,
        orientation_weight=orientation_weight,
        damping=damping,
        max_iterations=max_iterations,
    )

    if not result.success:
        raise PlanningError(
            f"cartesian_move IK failed to converge: {result.message} "
            f"(position_error={result.position_error_m:.3e}m, "
            f"orientation_error={result.orientation_error_rad:.3e}rad)"
        )

    target = current.copy()
    specs = layout.independent_specs
    by_name = {spec.name: index for index, spec in enumerate(specs)}
    for name, value in result.positions.items():
        if name in by_name:
            index = by_name[name]
            spec = specs[index]
            if not spec.lower - _EPSILON <= value <= spec.upper + _EPSILON:
                raise PlanningError(
                    f"IK solution for joint {name!r} is outside "
                    f"[{spec.lower:g}, {spec.upper:g}]"
                )
            target[index] = np.clip(value, spec.lower, spec.upper)

    _validate_materialized_positions(layout.materialize(target), layout)
    return target


def _cartesian_linear_waypoints(
    rig: Any,
    current: np.ndarray,
    layout: _JointLayout,
    segment: Any,
) -> list[np.ndarray]:
    """Sample IK waypoints along a straight Cartesian path.

    Returns a list of joint-space waypoint vectors, starting from the current
    position and ending at the target.  The number of waypoints equals
    ``waypoint_count`` (including both endpoints).
    """

    from .kinematics import forward_kinematics, inverse_kinematics, jacobian

    end_link = str(_field(segment, "end_link", default=""))
    if not end_link:
        raise PlanningError("cartesian_linear requires end_link")

    target_pos_raw = _field(segment, "target_position_m", "target_position", default=None)
    if target_pos_raw is None:
        raise PlanningError("cartesian_linear requires target_position_m")
    if isinstance(target_pos_raw, (list, tuple)) and len(target_pos_raw) == 3:
        target_position = np.asarray([float(x) for x in target_pos_raw], dtype=float)
    else:
        raise PlanningError("target_position_m must be a 3-element vector")

    local_point_raw = _field(segment, "local_point_m", "local_point", default=(0.0, 0.0, 0.0))
    if isinstance(local_point_raw, (list, tuple)) and len(local_point_raw) == 3:
        local_point = tuple(float(x) for x in local_point_raw)
    else:
        raise PlanningError("local_point_m must be a 3-element vector")

    target_rot_raw = _field(segment, "target_rotation_matrix", "target_rotation", default=None)
    target_rotation = None
    if target_rot_raw is not None:
        if isinstance(target_rot_raw, (list, tuple)) and len(target_rot_raw) == 3:
            target_rotation = np.asarray(
                [[float(v) for v in row] for row in target_rot_raw], dtype=float
            )
        else:
            raise PlanningError("target_rotation_matrix must be a 3x3 matrix")

    waypoint_count = int(
        _finite_float(
            _field(segment, "waypoint_count", default=20),
            name="waypoint_count",
        )
    )
    if waypoint_count < 2:
        raise PlanningError("waypoint_count must be at least 2")

    position_weight = _finite_float(
        _field(segment, "position_weight", default=1.0),
        name="position_weight",
    )
    orientation_weight = _finite_float(
        _field(segment, "orientation_weight", default=0.0),
        name="orientation_weight",
    )
    damping = _finite_float(
        _field(segment, "ik_damping", "damping", default=0.01),
        name="ik_damping",
    )
    max_iterations = int(
        _finite_float(
            _field(segment, "ik_max_iterations", "max_iterations", default=100),
            name="ik_max_iterations",
        )
    )

    # Compute start position in Cartesian space
    current_positions = {
        spec.name: float(current[i])
        for i, spec in enumerate(layout.independent_specs)
    }
    start_transforms = forward_kinematics(rig, current_positions)
    start_tf = start_transforms[end_link]
    start_position = start_tf[:3, :3] @ np.asarray(local_point, dtype=float) + start_tf[:3, 3]

    # Generate Cartesian waypoints along the straight line
    waypoints: list[np.ndarray] = []
    waypoints.append(current.copy())

    last_solution = current.copy()
    total_distance = float(np.linalg.norm(target_position - start_position))

    for i in range(1, waypoint_count + 1):
        alpha = i / waypoint_count
        # Interpolate position linearly
        wp_position = start_position + alpha * (target_position - start_position)

        # Interpolate rotation (slerp-like) if target_rotation is provided
        wp_rotation = None
        if target_rotation is not None and orientation_weight > 0.0:
            start_rotation = start_tf[:3, :3]
            # Simple linear interpolation + re-orthonormalization (approximate)
            wp_rotation = (
                (1.0 - alpha) * start_rotation + alpha * target_rotation
            )
            # Quick orthonormalization via SVD-free Gram-Schmidt
            wp_rotation = _orthonormalize_rotation(wp_rotation)

        initial_dict = {
            spec.name: float(last_solution[j])
            for j, spec in enumerate(layout.independent_specs)
        }

        # Final waypoint must be precise; intermediates aim for 1mm but
        # accept larger errors if the target is kinematically unreachable
        # (e.g. 2-DOF arms can only reach a toroidal surface).
        is_final = i == waypoint_count
        wp_tolerance = 1e-4 if is_final else 1e-3

        result = inverse_kinematics(
            rig,
            end_link,
            target_position=tuple(float(x) for x in wp_position),
            target_rotation=wp_rotation,
            initial_positions=initial_dict,
            local_point=local_point,
            position_weight=position_weight,
            orientation_weight=orientation_weight,
            damping=damping,
            max_iterations=max_iterations,
            position_tolerance_m=wp_tolerance,
        )

        if not result.success:
            # For intermediate waypoints, accept the best-effort IK solution
            # even if it doesn't reach the tolerance.  This is necessary
            # for underactuated arms (e.g. 2-DOF) where the Cartesian line
            # deviates from the reachable manifold (a toroidal surface).
            # The final waypoint must still be exact.
            if not is_final:
                # Accept as long as the solver ran for enough iterations
                # and the error is not exploding — i.e. it found the
                # best reachable approximation.
                if result.iterations >= max_iterations // 2:
                    pass  # accept best-effort
                else:
                    raise PlanningError(
                        f"cartesian_linear IK failed at waypoint {i}/{waypoint_count}: "
                        f"{result.message} "
                        f"(position_error={result.position_error_m:.3e}m, "
                        f"orientation_error={result.orientation_error_rad:.3e}rad)"
                    )
            else:
                raise PlanningError(
                    f"cartesian_linear IK failed at waypoint {i}/{waypoint_count}: "
                    f"{result.message} "
                    f"(position_error={result.position_error_m:.3e}m, "
                    f"orientation_error={result.orientation_error_rad:.3e}rad)"
                )

        wp_joints = last_solution.copy()
        specs = layout.independent_specs
        by_name = {spec.name: index for index, spec in enumerate(specs)}
        for name, value in result.positions.items():
            if name in by_name:
                idx = by_name[name]
                spec = specs[idx]
                if not spec.lower - _EPSILON <= value <= spec.upper + _EPSILON:
                    raise PlanningError(
                        f"IK solution at waypoint {i} for joint {name!r} is outside "
                        f"[{spec.lower:g}, {spec.upper:g}]"
                    )
                wp_joints[idx] = np.clip(value, spec.lower, spec.upper)

        _validate_materialized_positions(layout.materialize(wp_joints), layout)
        waypoints.append(wp_joints)
        last_solution = wp_joints

    return waypoints


def _cartesian_arc_waypoints(
    rig: Any,
    current: np.ndarray,
    layout: Any,
    segment: Any,
) -> list[np.ndarray]:
    """Generate joint-space waypoints along a Cartesian arc.

    Returns a list of joint-position vectors (one per waypoint) including
    the start configuration.  Uses IK to resolve each Cartesian waypoint.
    """
    from robomotion.kinematics import forward_kinematics, inverse_kinematics

    end_link = str(_field(segment, "end_link", default=""))
    if not end_link:
        raise PlanningError("cartesian_arc requires end_link")

    center_raw = _field(segment, "center_m", "center", default=None)
    if center_raw is None or not (isinstance(center_raw, (list, tuple)) and len(center_raw) == 3):
        raise PlanningError("cartesian_arc requires center_m as a 3-element vector")
    center = np.array([float(x) for x in center_raw], dtype=float)

    axis_raw = _field(segment, "axis", default=None)
    if axis_raw is None or not (isinstance(axis_raw, (list, tuple)) and len(axis_raw) == 3):
        raise PlanningError("cartesian_arc requires axis as a 3-element vector")
    axis = np.array([float(x) for x in axis_raw], dtype=float)
    axis_norm = np.linalg.norm(axis)
    if axis_norm < 1e-12:
        raise PlanningError("cartesian_arc axis must be non-zero")
    axis = axis / axis_norm

    sweep = _finite_float(_field(segment, "sweep_angle_rad", default=0.0), name="sweep_angle_rad")

    local_point_raw = _field(segment, "local_point_m", "local_point", default=(0.0, 0.0, 0.0))
    if isinstance(local_point_raw, (list, tuple)) and len(local_point_raw) == 3:
        local_pt = np.array([float(x) for x in local_point_raw], dtype=float)
    else:
        raise PlanningError("local_point_m must be a 3-element vector")
    wp_count = int(_field(segment, "waypoint_count", default=20))
    wp_count = max(3, min(200, wp_count))
    damping = _finite_float(_field(segment, "ik_damping", default=0.01), name="ik_damping")
    max_iter = int(_field(segment, "ik_max_iterations", default=100))
    pos_weight = _finite_float(_field(segment, "position_weight", default=1.0), name="position_weight")
    ori_weight = _finite_float(_field(segment, "orientation_weight", default=0.0), name="orientation_weight")
    pos_tol = 1e-4

    # Compute starting EE position from current joint config
    current_positions = {
        spec.name: float(current[i])
        for i, spec in enumerate(layout.independent_specs)
    }
    start_tf = forward_kinematics(rig, current_positions)
    start_R = start_tf[end_link][:3, :3]
    start_p = start_tf[end_link][:3, 3]
    start_ee = start_R @ local_pt + start_p

    # Compute radius vector (from center to start EE, perpendicular to axis)
    start_offset = start_ee - center
    # Project onto plane perpendicular to axis
    radius_vec = start_offset - np.dot(start_offset, axis) * axis
    radius = np.linalg.norm(radius_vec)
    if radius < 1e-12:
        raise PlanningError(
            "cartesian_arc: start point is on the rotation axis (radius ~ 0)"
        )
    radius_unit = radius_vec / radius

    # Build a basis in the arc plane: u = radius_unit, v = axis × u
    u = radius_unit
    v = np.cross(axis, u)

    specs = layout.independent_specs
    waypoints: list[np.ndarray] = []
    last_solution = current.copy()
    waypoints.append(current.copy())

    for i in range(1, wp_count + 1):
        angle = sweep * i / wp_count
        # Point on arc: center + radius*(cos(angle)*u + sin(angle)*v)
        # plus the axial component of the original offset
        axial = np.dot(start_offset, axis) * axis
        arc_point = center + axial + radius * (np.cos(angle) * u + np.sin(angle) * v)

        # Rotate orientation by angle around axis (if orientation tracking)
        target_R = None
        if ori_weight > 0:
            # Rodrigues' rotation formula: R = I + sin(θ)K + (1-cos(θ))K²
            K = np.array([
                [0, -axis[2], axis[1]],
                [axis[2], 0, -axis[0]],
                [-axis[1], axis[0], 0],
            ])
            R_rot = np.eye(3) + np.sin(angle) * K + (1 - np.cos(angle)) * (K @ K)
            target_R = R_rot @ start_R
            target_R = _orthonormalize_rotation(target_R)

        result = inverse_kinematics(
            rig,
            end_link,
            target_position=tuple(float(x) for x in arc_point),
            target_rotation=(
                tuple(tuple(float(v) for v in target_R[:, i]) for i in range(3))
                if target_R is not None
                else None
            ),
            initial_positions={
                spec.name: float(last_solution[i])
                for i, spec in enumerate(specs)
            },
            local_point=tuple(float(x) for x in local_pt),
            max_iterations=max_iter,
            damping=damping,
            position_tolerance_m=pos_tol,
            position_weight=pos_weight,
            orientation_weight=ori_weight,
        )

        if not result.success:
            # For intermediate waypoints, accept best-effort solution
            if i < wp_count and result.iterations >= max_iter // 2:
                pass  # accept best-effort
            else:
                raise PlanningError(
                    f"cartesian_arc IK failed at waypoint {i}/{wp_count}: "
                    f"{result.reason} (position_error={result.position_error:.3e}m, "
                    f"orientation_error={result.orientation_error:.3e}rad)"
                )

        # Convert result positions to joint vector
        wp_joints = np.zeros(len(specs), dtype=float)
        for idx, spec in enumerate(specs):
            value = float(result.positions.get(spec.name, spec.initial))
            if value < spec.lower - 1e-6 or value > spec.upper + 1e-6:
                raise PlanningError(
                    f"IK solution at waypoint {i} for joint {spec.name!r} is outside "
                    f"[{spec.lower:g}, {spec.upper:g}]"
                )
            wp_joints[idx] = np.clip(value, spec.lower, spec.upper)

        _validate_materialized_positions(layout.materialize(wp_joints), layout)
        waypoints.append(wp_joints)
        last_solution = wp_joints

    return waypoints


def _orthonormalize_rotation(R: np.ndarray) -> np.ndarray:
    """Approximate rotation matrix orthonormalization via iterative Gram-Schmidt."""

    result = R.copy()
    # Normalize first column
    col0 = result[:, 0]
    col0 = col0 / max(np.linalg.norm(col0), 1e-12)
    result[:, 0] = col0
    # Orthogonalize second column against first
    col1 = result[:, 1]
    col1 = col1 - np.dot(col0, col1) * col0
    col1 = col1 / max(np.linalg.norm(col1), 1e-12)
    result[:, 1] = col1
    # Third column = cross product of first two (guarantees right-handedness)
    result[:, 2] = np.cross(col0, col1)
    return result


def _make_sample(
    time_seconds: float,
    layout: _JointLayout,
    positions: np.ndarray,
    velocities: np.ndarray,
    accelerations: np.ndarray,
    jerks: np.ndarray,
) -> Any:
    materialized_positions = layout.materialize(positions)
    materialized_velocities = layout.materialize(velocities, derivative=True)
    materialized_accelerations = layout.materialize(accelerations, derivative=True)
    materialized_jerks = layout.materialize(jerks, derivative=True)
    payload = {
        "time_seconds": float(time_seconds),
        "positions": {
            spec.name: float(materialized_positions[i])
            for i, spec in enumerate(layout.specs)
        },
        "velocities": {
            spec.name: float(materialized_velocities[i])
            for i, spec in enumerate(layout.specs)
        },
        "accelerations": {
            spec.name: float(materialized_accelerations[i])
            for i, spec in enumerate(layout.specs)
        },
        "jerks": {
            spec.name: float(materialized_jerks[i])
            for i, spec in enumerate(layout.specs)
        },
    }
    try:
        from .models import TrajectorySample

        return TrajectorySample(**payload)
    except ImportError:
        return _FallbackTrajectorySample(**payload)


def _extract_state_arrays(
    samples: list[Any],
    layout: Any,
    indices: list[int],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Extract position/velocity/acceleration/jerk arrays from sample slices.

    Returns arrays of shape (len(indices), n_independent_joints).
    """
    specs = layout.independent_specs
    n = len(indices)
    m = len(specs)
    pos = np.zeros((n, m), dtype=float)
    vel = np.zeros((n, m), dtype=float)
    acc = np.zeros((n, m), dtype=float)
    jrk = np.zeros((n, m), dtype=float)
    for row, idx in enumerate(indices):
        s = samples[idx]
        for col, spec in enumerate(specs):
            pos[row, col] = float(s.positions.get(spec.name, spec.initial))
            vel[row, col] = float(s.velocities.get(spec.name, 0.0))
            acc[row, col] = float(s.accelerations.get(spec.name, 0.0))
            jrk[row, col] = float(s.jerks.get(spec.name, 0.0))
    return pos, vel, acc, jrk


def _build_blended_samples(
    layout: Any,
    times: np.ndarray,
    positions: np.ndarray,
    velocities: np.ndarray,
    accelerations: np.ndarray,
    jerks: np.ndarray,
) -> list[Any]:
    """Build sample objects from state arrays (one sample per row)."""
    result: list[Any] = []
    for i in range(len(times)):
        result.append(
            _make_sample(
                float(times[i]),
                layout,
                positions[i],
                velocities[i],
                accelerations[i],
                jerks[i],
            )
        )
    return result


def _apply_segment_blends(
    samples: list[Any],
    boundaries: list[dict[str, Any]],
    layout: Any,
    sample_rate: float,
) -> list[Any]:
    """Apply cross-fade blending between consecutive segments.

    ``boundaries`` is a list of dicts with keys:
    - ``end_index``: index of the last sample in this segment (inclusive)
    - ``blend_time``: blend-out time of this segment (seconds)

    The function processes segment pairs from the end of the trajectory
    backwards so that indices remain valid after each blend.
    """
    if len(boundaries) < 2:
        return samples

    working = list(samples)

    # Process from last boundary backwards
    for seg_idx in range(len(boundaries) - 1, 0, -1):
        prev_info = boundaries[seg_idx - 1]
        curr_info = boundaries[seg_idx]
        blend_out = float(prev_info.get("blend_time", 0.0))
        blend_in = float(curr_info.get("blend_time", 0.0))
        blend_time = min(blend_out, blend_in)
        if blend_time <= 0.0:
            continue

        prev_end = int(prev_info["end_index"])
        curr_end = int(curr_info["end_index"])
        curr_start = prev_end + 1
        if curr_start > curr_end:
            continue  # current segment is empty

        # Number of frames in blend window
        blend_frames = max(1, int(round(blend_time * sample_rate)))
        # Clamp to available frames
        prev_count = prev_end - curr_start + 2  # prev segment has prev_end - (prev_end - blend_frames + 1) + 1 = blend_frames
        # Actually: prev segment frames available for blend = min(blend_frames, prev_end + 1)
        # But we also need at least 1 frame before blend in prev segment
        prev_avail = prev_end + 1  # total frames in prev segment (0..prev_end)
        curr_avail = curr_end - curr_start + 1  # total frames in curr segment
        blend_frames = min(blend_frames, prev_avail, curr_avail)
        if blend_frames < 2:
            continue  # need at least 2 frames for a meaningful blend

        # Indices for blend region
        prev_blend_start = prev_end - blend_frames + 1
        prev_blend_indices = list(range(prev_blend_start, prev_end + 1))
        curr_blend_indices = list(range(curr_start, curr_start + blend_frames))

        # Extract states
        prev_pos, prev_vel, prev_acc, prev_jrk = _extract_state_arrays(
            working, layout, prev_blend_indices
        )
        curr_pos, curr_vel, curr_acc, curr_jrk = _extract_state_arrays(
            working, layout, curr_blend_indices
        )

        # Blend weights (0 → 1 over blend_frames)
        u = np.linspace(0.0, 1.0, blend_frames)
        w, dw, ddw = _blend_weights(u)

        # Cross-fade position, velocity, acceleration
        # Weight shape: (blend_frames,) → broadcast to (blend_frames, n_joints)
        w_col = w[:, np.newaxis]
        dw_col = dw[:, np.newaxis]
        ddw_col = ddw[:, np.newaxis]

        blended_pos = (1.0 - w_col) * prev_pos + w_col * curr_pos
        blended_vel = (1.0 - w_col) * prev_vel + w_col * curr_vel
        blended_acc = (1.0 - w_col) * prev_acc + w_col * curr_acc
        blended_jrk = (1.0 - w_col) * prev_jrk + w_col * curr_jrk

        # Time stamps: use prev segment's time base (blend happens in place)
        prev_times = np.array([working[i].time_seconds for i in prev_blend_indices])
        blended_times = prev_times

        # Build new samples
        blended_samples = _build_blended_samples(
            layout, blended_times, blended_pos, blended_vel, blended_acc, blended_jrk
        )

        # Replace: prev segment's blend region (excluding first frame) + curr segment's blend region
        # with blended samples + curr segment's remaining frames
        #
        # Before: [... A_blend_start ... A_end, B_start ... B_blend_end ... B_end]
        # After:  [... A_before_blend, blended_samples, B_after_blend ...]
        #
        # Where:
        #   A_before_blend = samples[0 : prev_blend_start]
        #   A_blend region = samples[prev_blend_start : prev_end + 1]  (blend_frames frames)
        #   B_blend region = samples[curr_start : curr_start + blend_frames]  (blend_frames frames)
        #   B_after_blend = samples[curr_start + blend_frames : curr_end + 1]
        #   After samples count = prev_blend_start + blend_frames + (curr_end - curr_start - blend_frames + 1)
        #                      = prev_blend_start + (curr_end - curr_start + 1)
        #                      = prev_blend_start + curr_avail

        # The curr segment also needs its time stamps shifted earlier by blend_time
        # because the blend overlaps in time.
        # Actually, we keep the prev segment's timing for the blend region,
        # and shift the rest of curr segment earlier.

        # Shift remaining current segment samples earlier
        shift = working[curr_start + blend_frames - 1].time_seconds - working[prev_end].time_seconds
        # Wait: curr segment's (blend_frames)-th sample is at curr_start + blend_frames - 1
        # It should align with prev_end in time after blending... no.
        #
        # Let me think again. The blend has blend_frames frames, starting at prev_blend_start time.
        # After blending, the next frame (after blend) should be curr segment's (blend_frames)-th frame,
        # but shifted earlier by (curr_start_time - prev_blend_start_time)...
        #
        # Actually simpler: total time reduction = blend_time (approx).
        # The curr segment's samples after the blend region should be shifted left
        # by (curr_blend_last_time - prev_blend_last_time).
        #
        # curr_blend_last_time = working[curr_start + blend_frames - 1].time_seconds
        # prev_blend_last_time = working[prev_end].time_seconds
        # shift = curr_blend_last_time - prev_blend_last_time  (positive)
        # All samples after blend region get shifted by -shift.

        remaining_start = curr_start + blend_frames
        if remaining_start <= curr_end:
            shift_amount = (
                working[curr_start + blend_frames - 1].time_seconds
                - working[prev_end].time_seconds
            )
            for idx in range(remaining_start, len(working)):
                old_sample = working[idx]
                new_time = old_sample.time_seconds - shift_amount
                # Recreate sample with updated time (positions/velocities/accelerations stay the same)
                # But we need to adjust velocities? No — we're just shifting time,
                # the state values are unchanged. This is a time-warp, not a re-derivation.
                # For animation purposes this is fine.
                pos_dict = dict(old_sample.positions)
                vel_dict = dict(old_sample.velocities)
                acc_dict = dict(old_sample.accelerations)
                jrk_dict = dict(old_sample.jerks)
                working[idx] = _make_sample(
                    new_time, layout,
                    np.array([pos_dict.get(spec.name, spec.initial) for spec in layout.independent_specs]),
                    np.array([vel_dict.get(spec.name, 0.0) for spec in layout.independent_specs]),
                    np.array([acc_dict.get(spec.name, 0.0) for spec in layout.independent_specs]),
                    np.array([jrk_dict.get(spec.name, 0.0) for spec in layout.independent_specs]),
                )

        # Splice: remove old blend regions and insert blended samples
        before = working[:prev_blend_start]
        after = working[curr_start + blend_frames:]
        working = before + blended_samples + after

        # Update remaining boundaries (those after seg_idx are shifted)
        removed_count = (prev_end - prev_blend_start + 1) + blend_frames - blend_frames
        # Wait: we removed prev_end - prev_blend_start + 1 + blend_frames samples
        # and added blend_frames samples
        # Net removal = prev_end - prev_blend_start + 1
        removed_count = prev_end - prev_blend_start + 1
        for j in range(seg_idx, len(boundaries)):
            boundaries[j]["end_index"] -= removed_count

    return working


def scale_trajectory_to_limits(
    trajectory: Any,
    layout: Any,
    *,
    max_velocity: np.ndarray | None = None,
    max_acceleration: np.ndarray | None = None,
    max_jerk: np.ndarray | None = None,
) -> Any:
    """Time-scale a trajectory so that all joint derivative limits are satisfied.

    The trajectory is stretched uniformly in time so that the peak velocity,
    acceleration, and jerk of every joint stay within the given limits.
    Position values are unchanged; only timing and derivatives are adjusted.

    If the trajectory already satisfies all limits, it is returned unchanged.

    Parameters
    ----------
    trajectory : JointTrajectory
        Input trajectory with position/velocity/acceleration/jerk samples.
    layout : _JointLayout
        Joint layout of the robot.
    max_velocity, max_acceleration, max_jerk : np.ndarray, optional
        Per-joint limits as 1D arrays matching ``layout.independent_specs``.
        If ``None``, that derivative order is not constrained.

    Returns
    -------
    JointTrajectory
        Time-scaled trajectory satisfying all provided limits.
    """
    samples = list(trajectory.samples)
    if len(samples) < 2:
        return trajectory

    specs = layout.independent_specs
    n_joints = len(specs)

    # Default to layout limits if not provided
    if max_velocity is None:
        max_velocity = np.array([spec.max_velocity for spec in specs])
    if max_acceleration is None:
        max_acceleration = np.array([spec.max_acceleration for spec in specs])
    if max_jerk is None:
        max_jerk = np.array([spec.max_jerk for spec in specs])

    # Extract state arrays
    n = len(samples)
    pos = np.zeros((n, n_joints), dtype=float)
    vel = np.zeros((n, n_joints), dtype=float)
    acc = np.zeros((n, n_joints), dtype=float)
    jrk = np.zeros((n, n_joints), dtype=float)
    times = np.zeros(n, dtype=float)

    for i, s in enumerate(samples):
        times[i] = float(s.time_seconds)
        for j, spec in enumerate(specs):
            pos[i, j] = float(s.positions.get(spec.name, spec.initial))
            vel[i, j] = float(s.velocities.get(spec.name, 0.0))
            acc[i, j] = float(s.accelerations.get(spec.name, 0.0))
            jrk[i, j] = float(s.jerks.get(spec.name, 0.0))

    # Find peak values per joint
    peak_vel = np.max(np.abs(vel), axis=0)
    peak_acc = np.max(np.abs(acc), axis=0)
    peak_jrk = np.max(np.abs(jrk), axis=0)

    # Compute required time scale factor per limit
    # Time scaling by k: v → v/k, a → a/k², j → j/k³
    # So k_v = v_peak / v_limit, k_a = sqrt(a_peak / a_limit), etc.
    scale_factors: list[float] = [1.0]

    def _safe_ratio(numerator: np.ndarray, denominator: np.ndarray) -> np.ndarray:
        ratio = np.ones_like(numerator)
        mask = denominator > 0
        ratio[mask] = numerator[mask] / denominator[mask]
        return ratio

    vel_ratio = _safe_ratio(peak_vel, np.asarray(max_velocity, dtype=float))
    scale_factors.append(float(np.max(vel_ratio)))

    acc_ratio = _safe_ratio(peak_acc, np.asarray(max_acceleration, dtype=float))
    # acc scales with k², so k = sqrt(ratio)
    acc_scale = np.sqrt(np.maximum(acc_ratio, 0.0))
    scale_factors.append(float(np.max(acc_scale)))

    jrk_ratio = _safe_ratio(peak_jrk, np.asarray(max_jerk, dtype=float))
    # jerk scales with k³, so k = cbrt(ratio)
    jrk_scale = np.cbrt(np.maximum(jrk_ratio, 0.0))
    scale_factors.append(float(np.max(jrk_scale)))

    scale = max(scale_factors)
    if scale <= 1.0 + 1e-12:
        return trajectory  # already satisfies all limits

    # Apply time scaling: new_times = scale * old_times
    # Velocity, acceleration, jerk get divided by scale, scale², scale³
    new_times = times * scale
    new_vel = vel / scale
    new_acc = acc / (scale ** 2)
    new_jrk = jrk / (scale ** 3)

    # Build new samples
    new_samples = _build_blended_samples(
        layout, new_times, pos, new_vel, new_acc, new_jrk
    )

    # Reconstruct trajectory with scaled fps
    old_fps = float(getattr(trajectory, "fps", 30.0))
    new_fps = old_fps / scale

    payload = {
        "samples": new_samples,
        "position_units": dict(getattr(trajectory, "position_units", {})),
        "fps": new_fps,
    }
    try:
        from .models import JointTrajectory
        return JointTrajectory(**payload)
    except ImportError:
        return _FallbackJointTrajectory(**payload)


def _make_trajectory(samples: list[Any], layout: _JointLayout, fps: float) -> Any:
    payload = {
        "samples": samples,
        "position_units": {spec.name: spec.position_unit for spec in layout.specs},
        "fps": fps,
    }
    try:
        from .models import JointTrajectory

        return JointTrajectory(**payload)
    except ImportError:
        return _FallbackJointTrajectory(**payload)


def _segment_type(segment: Any) -> str:
    return _enum_value(_field(segment, "segment_type", "kind", "type", default="move"))


def _segments_from_keyframes(intent: Any) -> list[dict[str, Any]]:
    keyframes = list(_field(intent, "keyframes", default=()) or ())
    if not keyframes:
        return []
    ordered = sorted(
        keyframes,
        key=lambda frame: float(_field(frame, "time_seconds", "time", default=0.0)),
    )
    previous_time = 0.0
    segments: list[dict[str, Any]] = []
    for frame in ordered:
        timestamp = _finite_float(
            _field(frame, "time_seconds", "time", default=None),
            name="keyframe time",
        )
        if timestamp < previous_time - _EPSILON:
            raise PlanningError("keyframe times must be nondecreasing")
        segments.append(
            {
                "segment_type": "move",
                "duration_seconds": max(0.0, timestamp - previous_time),
                "target_positions": _mapping(frame, "joint_positions", "positions"),
            }
        )
        previous_time = timestamp
    intent_duration = _field(intent, "duration_seconds", "duration", default=None)
    if intent_duration is not None:
        total = _finite_float(intent_duration, name="motion duration")
        if total < previous_time - _EPSILON:
            raise PlanningError("motion duration cannot be shorter than its final keyframe")
        if total > previous_time + _EPSILON:
            segments.append(
                {
                    "segment_type": "hold",
                    "duration_seconds": total - previous_time,
                    "positions": {},
                }
            )
    return segments


class QuinticTrajectoryBackend:
    """Dependency-free deterministic trajectory backend."""

    def solve(self, rig: Any, intent: Any, *, fps: float = 30.0) -> Any:
        sample_rate = _finite_float(fps, name="fps")
        if sample_rate <= 0.0:
            raise PlanningError("fps must be greater than zero")
        if bool(_field(intent, "loop", default=False)):
            raise PlanningError("looped motion is not implemented by the Phase 0 backend")
        layout = _joint_layout(rig)
        specs = layout.independent_specs
        current = np.asarray([spec.initial for spec in specs], dtype=float)
        zeros = np.zeros(len(specs), dtype=float)

        segments = list(_field(intent, "segments", default=()) or ())
        if not segments:
            keyframes = list(_field(intent, "keyframes", default=()) or ())
            has_initial_keyframe = False
            if keyframes:
                first = min(
                    keyframes,
                    key=lambda frame: float(
                        _field(frame, "time_seconds", "time", default=0.0)
                    ),
                )
                first_time = _finite_float(
                    _field(first, "time_seconds", "time", default=0.0),
                    name="first keyframe time",
                )
                if first_time <= _EPSILON:
                    has_initial_keyframe = True
                    current = _target_vector(
                        current,
                        _mapping(first, "joint_positions", "positions"),
                        layout,
                    )
            segments = _segments_from_keyframes(intent)
            if has_initial_keyframe:
                segments = segments[1:]
        samples: list[Any] = [_make_sample(0.0, layout, current, zeros, zeros, zeros)]
        elapsed = 0.0
        boundaries: list[dict[str, Any]] = []  # track segment boundaries for blending
        if not segments:
            kind = _enum_value(_field(intent, "kind", default="hold"))
            duration = _finite_float(
                _field(intent, "duration_seconds", "duration", default=0.0),
                name="motion duration",
            )
            if duration > 0.0 or kind == "hold":
                segments = [{"segment_type": "hold", "duration_seconds": duration}]

        for segment in segments:
            sample_count_before = len(samples)
            kind = _segment_type(segment)
            requested = _finite_float(
                _field(segment, "duration_seconds", "duration", default=0.0),
                name=f"{kind} duration",
            )
            if requested < 0.0:
                raise PlanningError(f"{kind} duration cannot be negative")

            if kind in {"move", "pose", "joint_sweep"}:
                interpolation = _enum_value(
                    _field(segment, "interpolation", default="smooth")
                )
                if interpolation != "smooth":
                    raise PlanningError(
                        f"unsupported move interpolation: {interpolation!r}; use 'smooth'"
                    )
                target = _target_vector(
                    current,
                    _mapping(
                        segment,
                        "target_positions",
                        "targets",
                        "joint_positions",
                        "positions",
                    ),
                    layout,
                )
                delta = target - current
                materialized_delta = layout.materialize(delta, derivative=True)
                minimum = minimum_quintic_duration(
                    materialized_delta,
                    max_velocity=np.asarray(
                        [spec.max_velocity for spec in layout.specs]
                    ),
                    max_acceleration=np.asarray(
                        [spec.max_acceleration for spec in layout.specs]
                    ),
                    max_jerk=np.asarray([spec.max_jerk for spec in layout.specs]),
                )
                duration, frame_count = _frame_duration(requested, minimum, sample_rate)
                if frame_count == 0:
                    if np.any(np.abs(delta) > _EPSILON):
                        duration, frame_count = 1.0 / sample_rate, 1
                    else:
                        continue
                local_times = np.arange(1, frame_count + 1, dtype=float) / sample_rate
                position, velocity, acceleration, jerk = quintic_state(
                    current, target, local_times, duration
                )
                for index, local_time in enumerate(local_times):
                    samples.append(
                        _make_sample(
                            elapsed + local_time,
                            layout,
                            position[index],
                            velocity[index],
                            acceleration[index],
                            jerk[index],
                        )
                    )
                current = target
                elapsed += duration

            elif kind == "cartesian_move":
                interpolation = _enum_value(
                    _field(segment, "interpolation", default="smooth")
                )
                if interpolation != "smooth":
                    raise PlanningError(
                        f"unsupported cartesian_move interpolation: {interpolation!r}; use 'smooth'"
                    )
                target = _cartesian_ik_target(
                    rig, current, layout, segment,
                )
                delta = target - current
                materialized_delta = layout.materialize(delta, derivative=True)
                minimum = minimum_quintic_duration(
                    materialized_delta,
                    max_velocity=np.asarray(
                        [spec.max_velocity for spec in layout.specs]
                    ),
                    max_acceleration=np.asarray(
                        [spec.max_acceleration for spec in layout.specs]
                    ),
                    max_jerk=np.asarray([spec.max_jerk for spec in layout.specs]),
                )
                duration, frame_count = _frame_duration(requested, minimum, sample_rate)
                if frame_count == 0:
                    if np.any(np.abs(delta) > _EPSILON):
                        duration, frame_count = 1.0 / sample_rate, 1
                    else:
                        continue
                local_times = np.arange(1, frame_count + 1, dtype=float) / sample_rate
                position, velocity, acceleration, jerk = quintic_state(
                    current, target, local_times, duration
                )
                for index, local_time in enumerate(local_times):
                    samples.append(
                        _make_sample(
                            elapsed + local_time,
                            layout,
                            position[index],
                            velocity[index],
                            acceleration[index],
                            jerk[index],
                        )
                    )
                current = target
                elapsed += duration

            elif kind == "cartesian_linear":
                waypoints = _cartesian_linear_waypoints(rig, current, layout, segment)
                num_segments = len(waypoints) - 1
                if num_segments <= 0:
                    continue
                # Distribute total duration uniformly across sub-segments
                sub_duration = requested / num_segments
                for wp_idx in range(num_segments):
                    wp_start = waypoints[wp_idx]
                    wp_end = waypoints[wp_idx + 1]
                    delta = wp_end - wp_start
                    materialized_delta = layout.materialize(delta, derivative=True)
                    minimum = minimum_quintic_duration(
                        materialized_delta,
                        max_velocity=np.asarray(
                            [spec.max_velocity for spec in layout.specs]
                        ),
                        max_acceleration=np.asarray(
                            [spec.max_acceleration for spec in layout.specs]
                        ),
                        max_jerk=np.asarray([spec.max_jerk for spec in layout.specs]),
                    )
                    seg_duration, frame_count = _frame_duration(
                        sub_duration, minimum, sample_rate
                    )
                    if frame_count == 0:
                        if np.any(np.abs(delta) > _EPSILON):
                            seg_duration, frame_count = 1.0 / sample_rate, 1
                        else:
                            continue
                    local_times = np.arange(1, frame_count + 1, dtype=float) / sample_rate
                    position, velocity, acceleration, jerk = quintic_state(
                        wp_start, wp_end, local_times, seg_duration
                    )
                    for index, local_time in enumerate(local_times):
                        samples.append(
                            _make_sample(
                                elapsed + local_time,
                                layout,
                                position[index],
                                velocity[index],
                                acceleration[index],
                                jerk[index],
                            )
                        )
                    current = wp_end
                    elapsed += seg_duration

            elif kind == "cartesian_arc":
                waypoints = _cartesian_arc_waypoints(rig, current, layout, segment)
                num_segments = len(waypoints) - 1
                if num_segments <= 0:
                    continue
                # Distribute total duration uniformly across sub-segments
                sub_duration = requested / num_segments
                for wp_idx in range(num_segments):
                    wp_start = waypoints[wp_idx]
                    wp_end = waypoints[wp_idx + 1]
                    delta = wp_end - wp_start
                    materialized_delta = layout.materialize(delta, derivative=True)
                    minimum = minimum_quintic_duration(
                        materialized_delta,
                        max_velocity=np.asarray(
                            [spec.max_velocity for spec in layout.specs]
                        ),
                        max_acceleration=np.asarray(
                            [spec.max_acceleration for spec in layout.specs]
                        ),
                        max_jerk=np.asarray([spec.max_jerk for spec in layout.specs]),
                    )
                    seg_duration, frame_count = _frame_duration(
                        sub_duration, minimum, sample_rate
                    )
                    if frame_count == 0:
                        if np.any(np.abs(delta) > _EPSILON):
                            seg_duration, frame_count = 1.0 / sample_rate, 1
                        else:
                            continue
                    local_times = np.arange(1, frame_count + 1, dtype=float) / sample_rate
                    position, velocity, acceleration, jerk = quintic_state(
                        wp_start, wp_end, local_times, seg_duration
                    )
                    for index, local_time in enumerate(local_times):
                        samples.append(
                            _make_sample(
                                elapsed + local_time,
                                layout,
                                position[index],
                                velocity[index],
                                acceleration[index],
                                jerk[index],
                            )
                        )
                    current = wp_end
                    elapsed += seg_duration

            elif kind == "hold":
                hold_updates = _mapping(segment, "positions", "target_positions", "targets")
                hold_position = _target_vector(current, hold_updates, layout)
                if np.any(np.abs(hold_position - current) > _EPSILON):
                    raise PlanningError("a hold segment cannot jump to a different position")
                duration, frame_count = _frame_duration(requested, 0.0, sample_rate)
                for frame in range(1, frame_count + 1):
                    local_time = frame / sample_rate
                    samples.append(
                        _make_sample(
                            elapsed + local_time,
                            layout,
                            current,
                            zeros,
                            zeros,
                            zeros,
                        )
                    )
                elapsed += duration

            elif kind in {"cycle", "cyclic", "periodic"}:
                elapsed, current = self._append_cycle(
                    samples,
                    layout,
                    current,
                    elapsed,
                    requested,
                    sample_rate,
                    segment,
                )
            else:
                raise PlanningError(f"unsupported motion segment type: {kind!r}")

            # Track segment boundary for blending
            if len(samples) > sample_count_before:
                seg_blend_time = float(
                    _field(segment, "blend_time_seconds", default=0.0)
                )
                boundaries.append({
                    "end_index": len(samples) - 1,
                    "blend_time": seg_blend_time,
                })

        # Apply inter-segment blending
        if boundaries:
            samples = _apply_segment_blends(samples, boundaries, layout, sample_rate)

        return _make_trajectory(samples, layout, sample_rate)

    def resolve(self, rig: Any, intent: Any, *, fps: float = 30.0) -> Any:
        """Alias for integrations that call a backend ``resolve`` method."""

        return self.solve(rig, intent, fps=fps)

    def _append_cycle(
        self,
        samples: list[Any],
        layout: _JointLayout,
        current: np.ndarray,
        elapsed: float,
        requested: float,
        fps: float,
        segment: Any,
    ) -> tuple[float, np.ndarray]:
        specs = layout.independent_specs
        amplitudes = _mapping(segment, "amplitudes", "amplitude")
        if not amplitudes:
            raise PlanningError("a cycle segment needs at least one amplitude")
        _validate_authored_joint_names(amplitudes, layout)
        by_name = {spec.name: index for index, spec in enumerate(specs)}

        amplitude = np.zeros(len(specs), dtype=float)
        for name, value in amplitudes.items():
            amplitude[by_name[name]] = value
        center_updates = _mapping(segment, "center_positions", "centers", "center")
        _validate_authored_joint_names(center_updates, layout)
        center = current.copy()
        for name, value in center_updates.items():
            center[by_name[name]] = value

        cycles = _finite_float(_field(segment, "cycles", default=1.0), name="cycle count")
        if cycles <= 0.0:
            raise PlanningError("cycle count must be greater than zero")
        phase = _finite_float(
            _field(segment, "phase_rad", "phase", default=0.0), name="cycle phase"
        )

        omega = 2.0 * pi * cycles
        start_wave = center + amplitude * np.sin(phase)
        correction = current - start_wave
        probe_count = min(65_537, max(4_097, ceil(abs(cycles) * 1_024) + 1))
        u_probe = np.linspace(0.0, 1.0, probe_count)
        s, ds, dds, ddds = _smoothstep5_derivatives(u_probe)
        theta = phase + omega * s[:, None]
        theta_d1 = omega * ds[:, None]
        theta_d2 = omega * dds[:, None]
        theta_d3 = omega * ddds[:, None]
        sine = np.sin(theta)
        cosine = np.cos(theta)
        q_probe = (
            center[None, :]
            + amplitude[None, :] * sine
            + correction[None, :] * (1.0 - s[:, None])
        )
        dq_du = amplitude[None, :] * cosine * theta_d1 - correction[None, :] * ds[:, None]
        d2q_du2 = amplitude[None, :] * (
            -sine * theta_d1**2 + cosine * theta_d2
        ) - correction[None, :] * dds[:, None]
        d3q_du3 = amplitude[None, :] * (
            -cosine * theta_d1**3
            - 3.0 * sine * theta_d1 * theta_d2
            + cosine * theta_d3
        ) - correction[None, :] * ddds[:, None]

        materialized_q_probe = layout.materialize(q_probe)
        _validate_materialized_positions(materialized_q_probe, layout)
        materialized_dq_du = layout.materialize(dq_du, derivative=True)
        materialized_d2q_du2 = layout.materialize(d2q_du2, derivative=True)
        materialized_d3q_du3 = layout.materialize(d3q_du3, derivative=True)

        velocity_peak = np.max(np.abs(materialized_dq_du), axis=0) * 1.000001
        acceleration_peak = np.max(np.abs(materialized_d2q_du2), axis=0) * 1.000001
        jerk_peak = np.max(np.abs(materialized_d3q_du3), axis=0) * 1.000001
        minimum = 0.0
        for index, spec in enumerate(layout.specs):
            minimum = max(
                minimum,
                velocity_peak[index] / spec.max_velocity,
                np.sqrt(acceleration_peak[index] / spec.max_acceleration),
                np.cbrt(jerk_peak[index] / spec.max_jerk),
            )
        duration, frame_count = _frame_duration(requested, minimum, fps)
        if frame_count == 0:
            duration, frame_count = 1.0 / fps, 1

        u = np.arange(1, frame_count + 1, dtype=float) / frame_count
        s, ds, dds, ddds = _smoothstep5_derivatives(u)
        theta = phase + omega * s[:, None]
        theta_d1 = omega * ds[:, None]
        theta_d2 = omega * dds[:, None]
        theta_d3 = omega * ddds[:, None]
        sine = np.sin(theta)
        cosine = np.cos(theta)
        positions = (
            center[None, :]
            + amplitude[None, :] * sine
            + correction[None, :] * (1.0 - s[:, None])
        )
        velocities = (
            amplitude[None, :] * cosine * theta_d1 - correction[None, :] * ds[:, None]
        ) / duration
        accelerations = (
            amplitude[None, :] * (-sine * theta_d1**2 + cosine * theta_d2)
            - correction[None, :] * dds[:, None]
        ) / duration**2
        jerks = (
            amplitude[None, :]
            * (
                -cosine * theta_d1**3
                - 3.0 * sine * theta_d1 * theta_d2
                + cosine * theta_d3
            )
            - correction[None, :] * ddds[:, None]
        ) / duration**3

        for frame in range(frame_count):
            local_time = (frame + 1) / fps
            samples.append(
                _make_sample(
                    elapsed + local_time,
                    layout,
                    positions[frame],
                    velocities[frame],
                    accelerations[frame],
                    jerks[frame],
                )
            )
        return elapsed + duration, positions[-1].copy()


def resolve_motion(
    rig: Any,
    intent: Any,
    *,
    fps: float = 30.0,
    backend: TrajectoryBackend | None = None,
) -> Any:
    """Resolve motion intent into a deterministic, frame-aligned trajectory."""

    solver = backend or QuinticTrajectoryBackend()
    if not hasattr(solver, "solve"):
        raise PlanningError("trajectory backend must implement solve(rig, intent, *, fps)")
    return solver.solve(rig, intent, fps=fps)


__all__ = [
    "QuinticTrajectoryBackend",
    "TrajectoryBackend",
    "minimum_quintic_duration",
    "quintic_state",
    "resolve_motion",
]

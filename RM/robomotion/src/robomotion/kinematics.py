"""Deterministic kinematics: forward, Jacobian, and inverse kinematics.

This is not a dynamics engine.  It evaluates the authoritative URDF tree at a
resolved joint state so camera shots can follow a real link and simple IK can
map end-effector targets to joint-space goals.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np

from .errors import PlanningError
from .models import JointTrajectory, RigIR


def _enum_value(value: object) -> str:
    return str(getattr(value, "value", value)).lower()


def _origin_matrix(
    xyz_m: tuple[float, float, float],
    rpy_rad: tuple[float, float, float],
) -> np.ndarray:
    roll, pitch, yaw = rpy_rad
    cr, sr = math.cos(roll), math.sin(roll)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cy, sy = math.cos(yaw), math.sin(yaw)
    matrix = np.eye(4, dtype=float)
    matrix[:3, :3] = np.asarray(
        (
            (cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr),
            (sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr),
            (-sp, cp * sr, cp * cr),
        )
    )
    matrix[:3, 3] = xyz_m
    return matrix


def _joint_motion(joint_type: str, axis: tuple[float, float, float], position: float) -> np.ndarray:
    matrix = np.eye(4, dtype=float)
    axis_array = np.asarray(axis, dtype=float)
    norm = float(np.linalg.norm(axis_array))
    if norm <= 1e-12:
        raise PlanningError("joint axis cannot be zero")
    axis_array /= norm
    if joint_type == "prismatic":
        matrix[:3, 3] = axis_array * position
        return matrix
    if joint_type in {"revolute", "continuous"}:
        x, y, z = axis_array
        cosine = math.cos(position)
        sine = math.sin(position)
        complement = 1.0 - cosine
        matrix[:3, :3] = np.asarray(
            (
                (
                    cosine + x * x * complement,
                    x * y * complement - z * sine,
                    x * z * complement + y * sine,
                ),
                (
                    y * x * complement + z * sine,
                    cosine + y * y * complement,
                    y * z * complement - x * sine,
                ),
                (
                    z * x * complement - y * sine,
                    z * y * complement + x * sine,
                    cosine + z * z * complement,
                ),
            )
        )
        return matrix
    if joint_type == "fixed":
        return matrix
    raise PlanningError(f"forward kinematics does not support joint type {joint_type!r}")


def resolve_mimic_positions(
    rig: RigIR,
    positions: Mapping[str, float],
) -> dict[str, float]:
    """Resolve missing/default and mimic joint values without mutating input."""

    known_names = set(rig.joint_map)
    unknown = sorted(set(positions) - known_names)
    if unknown:
        raise PlanningError(f"joint state references unknown joints: {', '.join(unknown)}")
    result = {str(name): float(value) for name, value in positions.items()}
    unresolved = {joint.name: joint for joint in rig.joints if joint.mimic is not None}
    for joint in rig.joints:
        if joint.mimic is None:
            result.setdefault(joint.name, 0.0)
    for _pass in range(len(unresolved) + 1):
        progressed = False
        for name, joint in list(unresolved.items()):
            assert joint.mimic is not None
            if joint.mimic.joint not in result:
                continue
            result[name] = (
                joint.mimic.multiplier * result[joint.mimic.joint]
                + joint.mimic.offset
            )
            del unresolved[name]
            progressed = True
        if not unresolved:
            return result
        if not progressed:
            names = ", ".join(sorted(unresolved))
            raise PlanningError(f"mimic joint dependency cycle or unresolved source: {names}")
    return result


def forward_kinematics(
    rig: RigIR,
    positions: Mapping[str, float],
) -> dict[str, np.ndarray]:
    """Return ``world_from_link`` matrices in the rig's coordinate system."""

    resolved = resolve_mimic_positions(rig, positions)
    transforms = {root: np.eye(4, dtype=float) for root in rig.root_link_names}
    pending = list(rig.joints)
    for _pass in range(len(pending) + 1):
        remaining = []
        progressed = False
        for joint in pending:
            if joint.parent not in transforms:
                remaining.append(joint)
                continue
            origin = _origin_matrix(joint.origin.xyz_m, joint.origin.rpy_rad)
            motion = _joint_motion(
                _enum_value(joint.joint_type),
                joint.axis,
                resolved[joint.name],
            )
            transforms[joint.child] = transforms[joint.parent] @ origin @ motion
            progressed = True
        pending = remaining
        if not pending:
            break
        if not progressed:
            raise PlanningError("could not resolve the rig's kinematic tree")
    if set(transforms) != set(rig.link_map):
        missing = ", ".join(sorted(set(rig.link_map) - set(transforms)))
        raise PlanningError(f"forward kinematics did not resolve links: {missing}")
    return transforms


def link_focus_point(rig: RigIR, link_name: str) -> tuple[float, float, float]:
    """Choose a deterministic visual center in link-local coordinates."""

    link = rig.link_map.get(link_name)
    if link is None:
        raise PlanningError(f"camera target_link does not exist: {link_name!r}")
    geometries = link.visuals or link.collisions
    if not geometries:
        return (0.0, 0.0, 0.0)
    centers = np.asarray([geometry.origin.xyz_m for geometry in geometries], dtype=float)
    center = np.mean(centers, axis=0)
    return tuple(float(item) for item in center)


def resolve_link_track(
    rig: RigIR,
    link_name: str,
    trajectory: JointTrajectory | None,
    *,
    duration_seconds: float,
    local_point_m: tuple[float, float, float] | None = None,
) -> list[dict[str, object]]:
    """Resolve timed world positions for a link-local focus point."""

    local_point = local_point_m or link_focus_point(rig, link_name)
    samples: list[tuple[float, Mapping[str, float]]]
    if trajectory is None:
        samples = [(0.0, {})]
        if duration_seconds > 0.0:
            samples.append((duration_seconds, {}))
    else:
        samples = [
            (sample.time_seconds, sample.positions)
            for sample in trajectory.samples
        ]
    homogeneous = np.asarray((*local_point, 1.0), dtype=float)
    result: list[dict[str, object]] = []
    for time_seconds, positions in samples:
        transform = forward_kinematics(rig, positions)[link_name]
        world = transform @ homogeneous
        result.append(
            {
                "time_seconds": time_seconds,
                "position_m": tuple(float(item) for item in world[:3]),
            }
        )
    return result


@dataclass(frozen=True)
class IKResult:
    """Result of an inverse kinematics solve."""

    success: bool
    positions: dict[str, float]
    position_error_m: float
    orientation_error_rad: float
    iterations: int
    message: str


def _movable_joint_order(rig: RigIR) -> list[str]:
    """Return the ordered list of independent movable joints from root to tip."""

    joints_by_parent: dict[str, list[str]] = {}
    movable: set[str] = set()
    for joint in rig.joints:
        if _enum_value(joint.joint_type) == "fixed":
            continue
        if joint.mimic is not None:
            continue
        movable.add(joint.name)
        parent = joint.parent
        if parent not in joints_by_parent:
            joints_by_parent[parent] = []
        joints_by_parent[parent].append(joint.name)

    ordered: list[str] = []
    visited_links: set[str] = set()
    for root in rig.root_link_names:
        _traverse_joints(root, joints_by_parent, rig.joint_map, visited_links, ordered)
    return ordered


def _traverse_joints(
    link_name: str,
    joints_by_parent: dict[str, list[str]],
    joint_map: dict[str, object],
    visited_links: set[str],
    ordered: list[str],
) -> None:
    if link_name in visited_links:
        return
    visited_links.add(link_name)
    for joint_name in joints_by_parent.get(link_name, []):
        ordered.append(joint_name)
        joint = joint_map[joint_name]
        _traverse_joints(joint.child, joints_by_parent, joint_map, visited_links, ordered)


def jacobian(
    rig: RigIR,
    positions: Mapping[str, float],
    end_link: str,
    *,
    local_point: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> np.ndarray:
    """Compute the geometric Jacobian for an end-effector point.

    Returns a ``(6, n)`` matrix where rows are ``[vx, vy, vz, wx, wy, wz]`` in
    world coordinates and columns correspond to the independent movable joints
    in root-to-tip order.
    """

    resolved = resolve_mimic_positions(rig, positions)
    joint_order = _movable_joint_order(rig)
    if not joint_order:
        raise PlanningError("rig has no independent movable joints")
    if end_link not in rig.link_map:
        raise PlanningError(f"end link {end_link!r} does not exist")

    transforms = forward_kinematics(rig, resolved)
    end_transform = transforms[end_link]
    world_point = end_transform @ np.array((*local_point, 1.0))
    world_point = world_point[:3]

    jac = np.zeros((6, len(joint_order)), dtype=float)
    for col, joint_name in enumerate(joint_order):
        joint = rig.joint_map[joint_name]
        joint_type = _enum_value(joint.joint_type)
        parent_transform = transforms[joint.parent]
        origin = _origin_matrix(joint.origin.xyz_m, joint.origin.rpy_rad)
        joint_frame = parent_transform @ origin
        joint_axis_world = joint_frame[:3, :3] @ np.asarray(joint.axis, dtype=float)
        joint_origin_world = joint_frame[:3, 3]
        r = world_point - joint_origin_world

        if joint_type in {"revolute", "continuous"}:
            jac[:3, col] = np.cross(joint_axis_world, r)
            jac[3:, col] = joint_axis_world
        elif joint_type == "prismatic":
            jac[:3, col] = joint_axis_world
            jac[3:, col] = 0.0
        else:
            raise PlanningError(f"unsupported joint type for Jacobian: {joint_type!r}")

    return jac


def _joint_limits_array(rig: RigIR, joint_order: list[str]) -> tuple[np.ndarray, np.ndarray]:
    """Extract lower/upper limits for the given joint order."""

    lower = np.full(len(joint_order), -np.inf, dtype=float)
    upper = np.full(len(joint_order), np.inf, dtype=float)
    for col, joint_name in enumerate(joint_order):
        joint = rig.joint_map[joint_name]
        if joint.limit is not None:
            if joint.limit.lower is not None:
                lower[col] = joint.limit.lower
            if joint.limit.upper is not None:
                upper[col] = joint.limit.upper
    return lower, upper


def _limit_barrier_gradient(
    q: np.ndarray,
    lower: np.ndarray,
    upper: np.ndarray,
    *,
    activation_margin: float = 0.1,
) -> np.ndarray:
    """Gradient of a soft barrier that pushes joints away from limits.

    The barrier is zero when joints are far from limits and grows as they
    approach the margin.  This is added to the IK cost gradient to favour
    central configurations.
    """

    gradient = np.zeros_like(q)
    for i in range(len(q)):
        if np.isfinite(lower[i]):
            distance = q[i] - lower[i]
            if distance < activation_margin and distance > 0:
                strength = (activation_margin - distance) / activation_margin
                gradient[i] += strength**2 / max(distance, 1e-6)
        if np.isfinite(upper[i]):
            distance = upper[i] - q[i]
            if distance < activation_margin and distance > 0:
                strength = (activation_margin - distance) / activation_margin
                gradient[i] -= strength**2 / max(distance, 1e-6)
    return gradient


def inverse_kinematics(
    rig: RigIR,
    end_link: str,
    *,
    target_position: tuple[float, float, float],
    target_rotation: np.ndarray | None = None,
    initial_positions: Mapping[str, float] | None = None,
    local_point: tuple[float, float, float] = (0.0, 0.0, 0.0),
    position_weight: float = 1.0,
    orientation_weight: float = 0.0,
    damping: float = 0.01,
    max_iterations: int = 100,
    position_tolerance_m: float = 1e-4,
    orientation_tolerance_rad: float = 1e-3,
    max_step_rad: float = 0.2,
) -> IKResult:
    """Solve inverse kinematics using damped least squares (DLS).

    Parameters
    ----------
    rig:
        The kinematic tree.
    end_link:
        Name of the link to position/orient.
    target_position:
        Desired world position of the end-effector point.
    target_rotation:
        Desired 3x3 rotation matrix (world_from_local).  If ``None``, only
        position is controlled (``orientation_weight`` must be zero).
    initial_positions:
        Starting joint configuration.  Defaults to zero / rest position.
    local_point:
        Point on ``end_link`` to control, in link-local coordinates.
    position_weight:
        Weight for translational error (default 1.0).
    orientation_weight:
        Weight for rotational error.  Requires ``target_rotation``.
    damping:
        DLS damping factor (larger = more stable but slower convergence).
    max_iterations:
        Maximum number of Gauss-Newton iterations.
    position_tolerance_m:
        Position convergence threshold in metres.
    orientation_tolerance_rad:
        Orientation convergence threshold in radians.
    max_step_rad:
        Maximum joint-space step per iteration (clamped for stability).
    """

    if orientation_weight > 0.0 and target_rotation is None:
        raise PlanningError("orientation_weight > 0 requires target_rotation")

    joint_order = _movable_joint_order(rig)
    if not joint_order:
        return IKResult(False, {}, float("inf"), float("inf"), 0, "no movable joints")

    lower, upper = _joint_limits_array(rig, joint_order)

    if initial_positions is None:
        initial_positions = {}
    resolved_initial = resolve_mimic_positions(rig, initial_positions)
    q = np.array([resolved_initial.get(name, 0.0) for name in joint_order], dtype=float)
    q = np.clip(q, lower + 1e-8, upper - 1e-8)

    target_pos = np.asarray(target_position, dtype=float)

    def compute_error(q_vec: np.ndarray) -> tuple[np.ndarray, float, float]:
        pos_dict = {name: float(q_vec[i]) for i, name in enumerate(joint_order)}
        transforms = forward_kinematics(rig, pos_dict)
        end_tf = transforms[end_link]
        current_pos = end_tf[:3, :3] @ np.asarray(local_point, dtype=float) + end_tf[:3, 3]
        pos_error = target_pos - current_pos

        if orientation_weight > 0.0 and target_rotation is not None:
            current_rot = end_tf[:3, :3]
            rel_rot = target_rotation.T @ current_rot
            trace = np.trace(rel_rot)
            cos_angle = np.clip((trace - 1.0) / 2.0, -1.0, 1.0)
            angle = math.acos(cos_angle)
            if abs(angle) > 1e-12:
                axis = np.array(
                    [
                        rel_rot[2, 1] - rel_rot[1, 2],
                        rel_rot[0, 2] - rel_rot[2, 0],
                        rel_rot[1, 0] - rel_rot[0, 1],
                    ]
                ) / (2.0 * math.sin(angle))
                ang_error = angle * (target_rotation @ axis)
            else:
                ang_error = np.zeros(3)
            error = np.concatenate([position_weight * pos_error, orientation_weight * ang_error])
        else:
            error = position_weight * pos_error
            ang_error = np.zeros(3)

        pos_err_norm = float(np.linalg.norm(pos_error))
        ori_err_norm = float(np.linalg.norm(ang_error))
        return error, pos_err_norm, ori_err_norm

    iteration = 0
    pos_err = float("inf")
    ori_err = float("inf")

    # Preferred rest configuration used as null-space reference.
    # We deliberately pick a slightly bent posture (30% of the upper range
    # for symmetric limits) so that the null-space controller naturally
    # pushes joints away from singular straight configurations.
    q_rest = np.zeros(len(joint_order), dtype=float)
    for i in range(len(joint_order)):
        lo = lower[i] if np.isfinite(lower[i]) else -1.0
        hi = upper[i] if np.isfinite(upper[i]) else 1.0
        # If range is symmetric around zero, bias toward the positive side
        # so the arm naturally bends away from singular alignment.
        if abs(lo + hi) < 1e-9 * max(abs(lo), abs(hi), 1.0):
            q_rest[i] = 0.3 * hi  # 30% of upper bound
        else:
            q_rest[i] = 0.5 * (lo + hi)  # geometric midpoint

    # Track convergence for singularity-escape logic
    prev_err = float("inf")
    stalled_iterations = 0

    for iteration in range(max_iterations):
        pos_dict = {name: float(q[i]) for i, name in enumerate(joint_order)}
        jac_full = jacobian(rig, pos_dict, end_link, local_point=local_point)

        if orientation_weight > 0.0 and target_rotation is not None:
            jac = np.vstack([position_weight * jac_full[:3, :], orientation_weight * jac_full[3:, :]])
        else:
            jac = position_weight * jac_full[:3, :]

        error, pos_err, ori_err = compute_error(q)

        if pos_err < position_tolerance_m and ori_err < orientation_tolerance_rad:
            break

        # SVD decomposition: J = U * S * V^T
        # This lets us cleanly separate task-space (large singular values)
        # from null-space (near-zero singular values).
        try:
            U, s, Vt = np.linalg.svd(jac, full_matrices=False)
            V = Vt.T
        except np.linalg.LinAlgError:
            q = q + 0.01 * (q_rest - q)  # fallback: nudge toward rest pose
            q = np.clip(q, lower + 1e-8, upper - 1e-8)
            continue

        n_dof = jac.shape[1]
        n_task = jac.shape[0]

        # Determine rank: count singular values above threshold
        sv_threshold = max(s) * 1e-6 if len(s) > 0 else 0.0
        rank = int(np.sum(s > sv_threshold))

        # --- Task-space step (DLS for stability) ---
        # Damped least squares: delta = V * diag(s/(s^2 + lambda^2)) * U^T * e
        damped_inv = np.zeros_like(s)
        for i in range(len(s)):
            if s[i] > sv_threshold:
                damped_inv[i] = s[i] / (s[i]**2 + damping**2)

        Ut_error = U.T @ error
        delta_task = V @ (damped_inv * Ut_error)

        # --- Null-space step (exact, from SVD null-space basis) ---
        # The last (n_dof - rank) columns of V span the null space.
        # Project the rest-gradient onto this basis.
        rest_gradient = q_rest - q

        if rank < n_dof:
            null_basis = V[:, rank:]
            null_coords = null_basis.T @ rest_gradient
            delta_null = null_basis @ null_coords
        else:
            delta_null = np.zeros(n_dof, dtype=float)

        # Adaptive null-space gain.
        # Scale null-space step so it doesn't exceed a fraction of max_step.
        rel_error = min(1.0, pos_err / max(position_tolerance_m * 100.0, 1e-6))
        null_gain = 0.3 + 0.7 * rel_error  # 0.3 .. 1.0

        # Detect convergence stall near a singularity — boost null-space
        # gain aggressively to escape the singular posture.
        err_improvement = prev_err - pos_err
        if err_improvement < 1e-8 * max(prev_err, 1e-6) and rank < n_dof:
            stalled_iterations += 1
            if stalled_iterations >= 3:
                # Strong escape: push hard toward rest pose in null space
                null_gain = 2.0
        else:
            stalled_iterations = max(0, stalled_iterations - 1)

        prev_err = pos_err

        # Scale null-space step
        null_norm = float(np.linalg.norm(delta_null))
        if null_norm > 1e-10:
            # Cap null-space step to a reasonable fraction of max_step
            max_null_step = null_gain * max_step_rad
            if null_norm > max_null_step:
                delta_null = delta_null * (max_null_step / null_norm)

        delta_q = delta_task + delta_null

        # --- Joint limit barrier ---
        barrier_grad = _limit_barrier_gradient(q, lower, upper)
        if np.linalg.norm(barrier_grad) > 1e-8:
            barrier_step = -0.01 * barrier_grad
            delta_q += barrier_step

        # --- Step clipping ---
        max_step = max(1e-6, max_step_rad)
        step_norm = float(np.linalg.norm(delta_q))
        if step_norm > max_step:
            delta_q = delta_q * (max_step / step_norm)

        q = q + delta_q
        q = np.clip(q, lower + 1e-8, upper - 1e-8)

    error, pos_err, ori_err = compute_error(q)
    converged = pos_err < position_tolerance_m and ori_err < orientation_tolerance_rad

    final_positions = {name: float(q[i]) for i, name in enumerate(joint_order)}
    message = (
        "converged"
        if converged
        else f"max iterations reached (pos_err={pos_err:.2e}, ori_err={ori_err:.2e})"
    )

    return IKResult(
        success=converged,
        positions=final_positions,
        position_error_m=pos_err,
        orientation_error_rad=ori_err,
        iterations=iteration + 1,
        message=message,
    )


__all__ = [
    "IKResult",
    "forward_kinematics",
    "inverse_kinematics",
    "jacobian",
    "link_focus_point",
    "resolve_link_track",
    "resolve_mimic_positions",
]

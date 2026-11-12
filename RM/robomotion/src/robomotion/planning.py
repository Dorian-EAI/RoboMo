"""Simple obstacle avoidance for joint-space trajectories.

Uses iterative Jacobian-transpose potential field repulsion to push
trajectory waypoints away from obstacles, keeping endpoints fixed.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .collision import (
    CollisionSphere,
    build_collision_spheres,
    check_environment_collision,
    check_trajectory_collision_free,
)


def _compute_clearance_gradient(
    rig: Any,
    layout: Any,
    q: np.ndarray,
    obstacles: list[tuple[np.ndarray, float]],
    spheres: list[CollisionSphere],
    epsilon: float = 1e-5,
) -> tuple[float, np.ndarray]:
    """Compute clearance value and its gradient w.r.t. joint angles.

    Uses finite differences to approximate the gradient of minimum
    obstacle clearance with respect to joint positions.

    Returns (clearance, gradient_vector).
    """
    from robomotion.kinematics import forward_kinematics

    specs = layout.independent_specs
    q_dict = {spec.name: float(q[i]) for i, spec in enumerate(specs)}
    transforms = forward_kinematics(rig, q_dict)
    result = check_environment_collision(rig, transforms, obstacles, spheres)
    clearance = result.min_distance

    # Gradient via central differences
    grad = np.zeros_like(q)
    for i in range(len(q)):
        q_plus = q.copy()
        q_plus[i] += epsilon
        qd_p = {spec.name: float(q_plus[j]) for j, spec in enumerate(specs)}
        tf_p = forward_kinematics(rig, qd_p)
        res_p = check_environment_collision(rig, tf_p, obstacles, spheres)

        q_minus = q.copy()
        q_minus[i] -= epsilon
        qd_m = {spec.name: float(q_minus[j]) for j, spec in enumerate(specs)}
        tf_m = forward_kinematics(rig, qd_m)
        res_m = check_environment_collision(rig, tf_m, obstacles, spheres)

        grad[i] = (res_p.min_distance - res_m.min_distance) / (2.0 * epsilon)

    return clearance, grad


def avoid_obstacles(
    rig: Any,
    layout: Any,
    trajectory: Any,
    obstacles: list[tuple[np.ndarray, float]],
    *,
    spheres: list[CollisionSphere] | None = None,
    max_iterations: int = 100,
    step_size: float = 0.01,
    min_clearance: float = 0.02,
    smoothing_weight: float = 0.1,
) -> tuple[Any, bool, float]:
    """Apply obstacle avoidance to a trajectory using gradient ascent.

    Iteratively adjusts intermediate waypoints to increase obstacle
    clearance while keeping endpoints fixed and maintaining path smoothness.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    layout : _JointLayout
        Joint layout.
    trajectory : JointTrajectory
        Initial trajectory to adjust.
    obstacles : list[tuple[np.ndarray, float]]
        Obstacle spheres (center, radius).
    spheres : list[CollisionSphere], optional
        Pre-built collision spheres.
    max_iterations : int
        Maximum adjustment iterations.
    step_size : float
        Gradient ascent step size (rad).
    min_clearance : float
        Target minimum clearance from obstacles.
    smoothing_weight : float
        Weight for path smoothing term (keeps waypoints evenly spaced).

    Returns
    -------
    tuple[JointTrajectory, bool, float]
        (adjusted_trajectory, is_collision_free, achieved_min_clearance)
    """
    from robomotion.kinematics import forward_kinematics
    from .motion import _make_sample, _make_trajectory

    if spheres is None:
        spheres = build_collision_spheres(rig)

    if not obstacles:
        return trajectory, True, float("inf")

    specs = layout.independent_specs
    n_joints = len(specs)
    n_samples = len(trajectory.samples)

    if n_samples < 3:
        return trajectory, True, float("inf")

    # Extract joint positions
    q_traj = np.zeros((n_samples, n_joints), dtype=float)
    times = np.zeros(n_samples, dtype=float)
    for i, sample in enumerate(trajectory.samples):
        times[i] = float(sample.time_seconds)
        for j, spec in enumerate(specs):
            q_traj[i, j] = float(sample.positions.get(spec.name, spec.initial))

    fps = float(getattr(trajectory, "fps", 30.0))
    lower = np.array([spec.lower for spec in specs])
    upper = np.array([spec.upper for spec in specs])

    # Check initial status
    is_free, best_clearance, _ = check_trajectory_collision_free(
        rig, trajectory, obstacles, spheres,
        self_collision=False,
        distance_threshold=min_clearance,
    )
    if is_free:
        return trajectory, True, best_clearance

    best_q = q_traj.copy()

    for iteration in range(max_iterations):
        # Compute gradient for each intermediate sample
        total_update = np.zeros_like(q_traj)

        for i in range(1, n_samples - 1):  # skip endpoints
            clearance, grad = _compute_clearance_gradient(
                rig, layout, q_traj[i], obstacles, spheres
            )
            # Gradient ascent: step in direction of increasing clearance
            total_update[i] += step_size * grad

        # Add smoothing term: pull each point toward the average of neighbors
        # This keeps the path smooth and prevents kinks
        smooth = np.zeros_like(q_traj)
        for i in range(1, n_samples - 1):
            smooth[i] = smoothing_weight * (
                q_traj[i - 1] + q_traj[i + 1] - 2.0 * q_traj[i]
            )
        total_update += smooth

        # Apply update (keep endpoints fixed)
        new_q = q_traj + total_update
        new_q[0] = q_traj[0]
        new_q[-1] = q_traj[-1]

        # Clip to joint limits
        new_q = np.clip(new_q, lower, upper)

        # Evaluate new trajectory
        new_samples = []
        for i in range(n_samples):
            # Finite difference velocity/acceleration
            pos_i = new_q[i]
            if i == 0:
                dt = times[1] - times[0]
                vel_i = (new_q[1] - new_q[0]) / max(dt, 1e-6)
                acc_i = np.zeros(n_joints)
            elif i == n_samples - 1:
                dt = times[-1] - times[-2]
                vel_i = (new_q[-1] - new_q[-2]) / max(dt, 1e-6)
                acc_i = np.zeros(n_joints)
            else:
                dt1 = times[i] - times[i - 1]
                dt2 = times[i + 1] - times[i]
                vel_i = (new_q[i + 1] - new_q[i - 1]) / max(dt1 + dt2, 1e-6)
                acc_i = (
                    (new_q[i + 1] - new_q[i]) / max(dt2, 1e-6) -
                    (new_q[i] - new_q[i - 1]) / max(dt1, 1e-6)
                ) / max((dt1 + dt2) / 2, 1e-6)
            jrk_i = np.zeros(n_joints)
            new_samples.append(
                _make_sample(times[i], layout, pos_i, vel_i, acc_i, jrk_i)
            )

        adjusted = _make_trajectory(new_samples, layout, fps)
        is_free, current_clear, _ = check_trajectory_collision_free(
            rig, adjusted, obstacles, spheres,
            self_collision=False,
            distance_threshold=min_clearance,
        )

        q_traj = new_q

        if current_clear > best_clearance:
            best_clearance = current_clear
            best_q = new_q.copy()

        if is_free:
            break

    # Build final trajectory with best positions
    final_samples = []
    for i in range(n_samples):
        pos_i = best_q[i]
        if i == 0:
            dt = times[1] - times[0]
            vel_i = (best_q[1] - best_q[0]) / max(dt, 1e-6)
            acc_i = np.zeros(n_joints)
        elif i == n_samples - 1:
            dt = times[-1] - times[-2]
            vel_i = (best_q[-1] - best_q[-2]) / max(dt, 1e-6)
            acc_i = np.zeros(n_joints)
        else:
            dt1 = times[i] - times[i - 1]
            dt2 = times[i + 1] - times[i]
            vel_i = (best_q[i + 1] - best_q[i - 1]) / max(dt1 + dt2, 1e-6)
            acc_i = (
                (best_q[i + 1] - best_q[i]) / max(dt2, 1e-6) -
                (best_q[i] - best_q[i - 1]) / max(dt1, 1e-6)
            ) / max((dt1 + dt2) / 2, 1e-6)
        jrk_i = np.zeros(n_joints)
        final_samples.append(
            _make_sample(times[i], layout, pos_i, vel_i, acc_i, jrk_i)
        )

    final_traj = _make_trajectory(final_samples, layout, fps)
    achieved_free = best_clearance >= min_clearance - 1e-12
    return final_traj, achieved_free, best_clearance

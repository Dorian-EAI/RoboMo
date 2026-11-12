"""Trajectory visualization utilities.

Generates plots of joint positions, velocities, accelerations, and jerks
over time.  Uses matplotlib if available; falls back to a text summary.
"""

from __future__ import annotations

from typing import Any

import numpy as np


def trajectory_summary(trajectory: Any) -> str:
    """Return a human-readable text summary of a trajectory.

    Parameters
    ----------
    trajectory : JointTrajectory
        The trajectory to summarize.

    Returns
    -------
    str
        Multi-line summary string.
    """
    samples = trajectory.samples
    if not samples:
        return "(empty trajectory)"

    # Collect joint names from first sample
    joint_names = sorted(samples[0].positions.keys())
    n_joints = len(joint_names)
    n_samples = len(samples)
    duration = float(samples[-1].time_seconds) - float(samples[0].time_seconds)

    lines = [
        f"Trajectory summary",
        f"  Samples: {n_samples}",
        f"  Duration: {duration:.3f} s",
        f"  Joints: {n_joints}",
    ]

    times = np.array([float(s.time_seconds) for s in samples])

    for j, name in enumerate(joint_names):
        pos = np.array([float(s.positions[name]) for s in samples])
        vel = np.array([float(s.velocities[name]) for s in samples])
        acc = np.array([float(s.accelerations[name]) for s in samples])
        jrk = np.array([float(s.jerks[name]) for s in samples])

        lines.append(f"")
        lines.append(f"  {name}:")
        lines.append(f"    position:     min={np.min(pos):+.4f}  max={np.max(pos):+.4f}  range={np.ptp(pos):.4f}")
        lines.append(f"    velocity:     min={np.min(vel):+.4f}  max={np.max(vel):+.4f}  peak={np.max(np.abs(vel)):.4f}")
        lines.append(f"    acceleration: min={np.min(acc):+.4f}  max={np.max(acc):+.4f}  peak={np.max(np.abs(acc)):.4f}")
        lines.append(f"    jerk:         min={np.min(jrk):+.4f}  max={np.max(jrk):+.4f}  peak={np.max(np.abs(jrk)):.4f}")

    return "\n".join(lines)


def plot_trajectory(
    trajectory: Any,
    output_path: str,
    *,
    joints: list[str] | None = None,
    title: str | None = None,
    figsize: tuple[float, float] = (12, 8),
) -> str | None:
    """Plot a trajectory and save to an image file.

    Creates a 2x2 grid of subplots showing position, velocity, acceleration,
    and jerk for each joint over time.

    Requires matplotlib.  If matplotlib is not available, returns None
    and prints a warning.

    Parameters
    ----------
    trajectory : JointTrajectory
        The trajectory to plot.
    output_path : str
        Path to save the plot image (e.g. "trajectory.png").
    joints : list[str], optional
        Which joints to plot.  Defaults to all joints.
    title : str, optional
        Plot title.
    figsize : tuple[float, float]
        Figure size in inches.

    Returns
    -------
    str | None
        The output path if plotting succeeded, None otherwise.
    """
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print("Warning: matplotlib not available, cannot plot trajectory.")
        return None

    samples = trajectory.samples
    if not samples:
        return None

    if joints is None:
        joints = sorted(samples[0].positions.keys())

    times = np.array([float(s.time_seconds) for s in samples])

    fig, axes = plt.subplots(2, 2, figsize=figsize, sharex=True)
    if title:
        fig.suptitle(title, fontsize=14, fontweight="bold")

    # Position
    ax = axes[0, 0]
    for name in joints:
        pos = np.array([float(s.positions[name]) for s in samples])
        ax.plot(times, pos, label=name, linewidth=1.5)
    ax.set_ylabel("Position [rad]")
    ax.set_title("Joint Positions")
    ax.legend(loc="best", fontsize=8)
    ax.grid(True, alpha=0.3)

    # Velocity
    ax = axes[0, 1]
    for name in joints:
        vel = np.array([float(s.velocities[name]) for s in samples])
        ax.plot(times, vel, label=name, linewidth=1.5)
    ax.set_ylabel("Velocity [rad/s]")
    ax.set_title("Joint Velocities")
    ax.legend(loc="best", fontsize=8)
    ax.grid(True, alpha=0.3)

    # Acceleration
    ax = axes[1, 0]
    for name in joints:
        acc = np.array([float(s.accelerations[name]) for s in samples])
        ax.plot(times, acc, label=name, linewidth=1.5)
    ax.set_ylabel("Acceleration [rad/s²]")
    ax.set_xlabel("Time [s]")
    ax.set_title("Joint Accelerations")
    ax.legend(loc="best", fontsize=8)
    ax.grid(True, alpha=0.3)

    # Jerk
    ax = axes[1, 1]
    for name in joints:
        jrk = np.array([float(s.jerks[name]) for s in samples])
        ax.plot(times, jrk, label=name, linewidth=1.5)
    ax.set_ylabel("Jerk [rad/s³]")
    ax.set_xlabel("Time [s]")
    ax.set_title("Joint Jerks")
    ax.legend(loc="best", fontsize=8)
    ax.grid(True, alpha=0.3)

    plt.tight_layout()
    plt.savefig(output_path, dpi=150, bbox_inches="tight")
    plt.close(fig)

    return output_path


def plot_cartesian_path(
    trajectory: Any,
    rig: Any,
    end_link: str,
    output_path: str,
    *,
    local_point: tuple[float, float, float] = (0.0, 0.0, 0.0),
    title: str | None = None,
    figsize: tuple[float, float] = (10, 6),
) -> str | None:
    """Plot the Cartesian path of an end-effector point.

    Projects the 3D path onto XY, XZ, and YZ planes.

    Parameters
    ----------
    trajectory : JointTrajectory
        The trajectory to plot.
    rig : RigIR
        The robot rig (for forward kinematics).
    end_link : str
        Name of the end-effector link.
    output_path : str
        Path to save the plot image.
    local_point : tuple[float, float, float]
        Point on the end link (local coordinates) to track.
    title : str, optional
        Plot title.
    figsize : tuple[float, float]
        Figure size in inches.

    Returns
    -------
    str | None
        The output path if plotting succeeded, None otherwise.
    """
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print("Warning: matplotlib not available, cannot plot path.")
        return None

    from robomotion.kinematics import forward_kinematics

    samples = trajectory.samples
    if not samples:
        return None

    # Compute Cartesian positions
    positions = []
    for sample in samples:
        transforms = forward_kinematics(rig, sample.positions)
        tf = transforms[end_link]
        R = tf[:3, :3]
        p = tf[:3, 3]
        world_pt = R @ np.array(local_point) + p
        positions.append(world_pt)

    positions = np.array(positions)

    fig, axes = plt.subplots(1, 3, figsize=figsize)
    if title:
        fig.suptitle(title, fontsize=14, fontweight="bold")

    # XY plane
    ax = axes[0]
    ax.plot(positions[:, 0], positions[:, 1], "b-", linewidth=1.5)
    ax.plot(positions[0, 0], positions[0, 1], "go", markersize=6, label="start")
    ax.plot(positions[-1, 0], positions[-1, 1], "ro", markersize=6, label="end")
    ax.set_xlabel("X [m]")
    ax.set_ylabel("Y [m]")
    ax.set_title("XY Plane")
    ax.set_aspect("equal")
    ax.legend(fontsize=8)
    ax.grid(True, alpha=0.3)

    # XZ plane
    ax = axes[1]
    ax.plot(positions[:, 0], positions[:, 2], "b-", linewidth=1.5)
    ax.plot(positions[0, 0], positions[0, 2], "go", markersize=6, label="start")
    ax.plot(positions[-1, 0], positions[-1, 2], "ro", markersize=6, label="end")
    ax.set_xlabel("X [m]")
    ax.set_ylabel("Z [m]")
    ax.set_title("XZ Plane")
    ax.set_aspect("equal")
    ax.legend(fontsize=8)
    ax.grid(True, alpha=0.3)

    # YZ plane
    ax = axes[2]
    ax.plot(positions[:, 1], positions[:, 2], "b-", linewidth=1.5)
    ax.plot(positions[0, 1], positions[0, 2], "go", markersize=6, label="start")
    ax.plot(positions[-1, 1], positions[-1, 2], "ro", markersize=6, label="end")
    ax.set_xlabel("Y [m]")
    ax.set_ylabel("Z [m]")
    ax.set_title("YZ Plane")
    ax.set_aspect("equal")
    ax.legend(fontsize=8)
    ax.grid(True, alpha=0.3)

    plt.tight_layout()
    plt.savefig(output_path, dpi=150, bbox_inches="tight")
    plt.close(fig)

    return output_path

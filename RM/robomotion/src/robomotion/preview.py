"""Keyframe extraction and low-resolution preview tools.

Provides tools for quickly understanding and iterating on motion trajectories
without rendering at full fidelity:

- **Keyframe extraction**: Identify the most important poses in a trajectory
  (start, end, velocity peaks, direction changes) for review and manual tuning.
- **Low-res preview**: Downsample a trajectory to a lower frame rate for
  fast iteration and lightweight preview.
- **Motion summary**: Compute key motion characteristics (peak velocity,
  acceleration, total travel distance, etc.).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from .models import JointTrajectory, PositionUnit, TrajectorySample


@dataclass
class Keyframe:
    """A single extracted keyframe."""

    time_seconds: float
    positions: dict[str, float]
    velocities: dict[str, float]
    reason: str
    """Why this frame was selected (e.g. "start", "velocity_peak", "end")."""
    index: int
    """Index in the original trajectory."""


@dataclass
class KeyframeSet:
    """Result of keyframe extraction."""

    keyframes: list[Keyframe]
    total_frames: int
    method: str
    position_units: dict[str, PositionUnit] = field(default_factory=dict)
    parameters: dict[str, Any] = field(default_factory=dict)

    @property
    def count(self) -> int:
        return len(self.keyframes)

    def to_trajectory(self) -> JointTrajectory:
        """Convert keyframes back to a JointTrajectory (at irregular spacing)."""
        if not self.keyframes:
            raise ValueError("No keyframes to convert")

        samples = [
            TrajectorySample(
                time_seconds=kf.time_seconds,
                positions=kf.positions,
                velocities=kf.velocities,
            )
            for kf in self.keyframes
        ]
        # Approximate fps from average spacing
        duration = self.keyframes[-1].time_seconds - self.keyframes[0].time_seconds
        avg_fps = len(self.keyframes) / max(duration, 1e-9)
        return JointTrajectory(
            samples=samples,
            position_units=self.position_units,
            fps=avg_fps,
        )


def _joint_names(trajectory: JointTrajectory) -> list[str]:
    """Get ordered joint names from trajectory."""
    if not trajectory.samples:
        return []
    return list(trajectory.samples[0].positions.keys())


def _to_arrays(
    trajectory: JointTrajectory,
) -> tuple[np.ndarray, np.ndarray, list[str]]:
    """Convert trajectory samples to numpy arrays.

    Returns (times [T], positions [T, N], joint_names).
    """
    names = _joint_names(trajectory)
    n = len(trajectory.samples)
    times = np.zeros(n)
    positions = np.zeros((n, len(names)))

    for i, sample in enumerate(trajectory.samples):
        times[i] = sample.time_seconds
        for j, name in enumerate(names):
            positions[i, j] = sample.positions.get(name, 0.0)

    return times, positions, names


def _compute_velocities(times: np.ndarray, positions: np.ndarray) -> np.ndarray:
    """Compute numerical velocities using central differences."""
    n = len(times)
    velocities = np.zeros_like(positions)

    if n < 2:
        return velocities

    for i in range(n):
        if i == 0:
            dt = times[1] - times[0]
            velocities[i] = (positions[1] - positions[0]) / dt
        elif i == n - 1:
            dt = times[-1] - times[-2]
            velocities[i] = (positions[-1] - positions[-2]) / dt
        else:
            dt = times[i + 1] - times[i - 1]
            velocities[i] = (positions[i + 1] - positions[i - 1]) / dt

    return velocities


def extract_keyframes(
    trajectory: JointTrajectory,
    *,
    method: str = "adaptive",
    max_keyframes: int | None = None,
    velocity_threshold: float = 0.01,
    min_interval_seconds: float = 0.1,
) -> KeyframeSet:
    """Extract keyframes from a joint trajectory.

    Parameters
    ----------
    trajectory : JointTrajectory
        The input trajectory.
    method : str
        Extraction method:
        - ``"start_end"``: Only first and last frame.
        - ``"uniform"``: Uniformly spaced keyframes.
        - ``"velocity_peaks"``: Extract at velocity peaks and zero-crossings.
        - ``"adaptive"``: Combine start/end + velocity peaks + direction changes (default).
    max_keyframes : int, optional
        Maximum number of keyframes to return.  If None, no limit.
    velocity_threshold : float
        Minimum velocity magnitude to consider (rad/s).  Below this, motion
        is considered stationary.
    min_interval_seconds : float
        Minimum time between consecutive keyframes (prevents overcrowding).

    Returns
    -------
    KeyframeSet
        Extracted keyframes with metadata.
    """
    if not trajectory.samples:
        raise ValueError("trajectory must have at least one sample")

    times, positions, joint_names = _to_arrays(trajectory)
    velocities = _compute_velocities(times, positions)
    n = len(times)

    params = {
        "method": method,
        "max_keyframes": max_keyframes,
        "velocity_threshold": velocity_threshold,
        "min_interval_seconds": min_interval_seconds,
    }

    # Always include start and end
    keyframe_indices: list[tuple[int, str]] = [(0, "start")]

    if method == "start_end":
        keyframe_indices.append((n - 1, "end"))

    elif method == "uniform":
        if max_keyframes is None or max_keyframes < 2:
            count = max(2, n // 10)
        else:
            count = max_keyframes
        step = max(1, n // count)
        for i in range(step, n - 1, step):
            keyframe_indices.append((i, "uniform"))
        keyframe_indices.append((n - 1, "end"))

    elif method in ("velocity_peaks", "adaptive"):
        # Find velocity peaks (local maxima of speed) and zero-crossings
        speed = np.linalg.norm(velocities, axis=1)

        # Find local maxima in speed
        for i in range(1, n - 1):
            if (
                speed[i] > speed[i - 1]
                and speed[i] >= speed[i + 1]
                and speed[i] > velocity_threshold
            ):
                keyframe_indices.append((i, "velocity_peak"))

        # Find direction changes (where velocity crosses zero)
        if method == "adaptive":
            for j in range(len(joint_names)):
                for i in range(1, n):
                    if velocities[i - 1, j] * velocities[i, j] < 0:
                        # Zero crossing - pick the point closer to zero velocity
                        idx = i if abs(velocities[i, j]) < abs(velocities[i - 1, j]) else i - 1
                        keyframe_indices.append((idx, "direction_change"))

        keyframe_indices.append((n - 1, "end"))

    else:
        raise ValueError(
            f"Unknown method {method!r}. "
            f"Choose from: start_end, uniform, velocity_peaks, adaptive"
        )

    # Sort by index and remove duplicates (keep first reason)
    keyframe_indices.sort(key=lambda x: x[0])
    seen: set[int] = set()
    unique_kfs: list[tuple[int, str]] = []
    for idx, reason in keyframe_indices:
        if idx not in seen:
            seen.add(idx)
            unique_kfs.append((idx, reason))
    keyframe_indices = unique_kfs

    # Enforce minimum interval
    if min_interval_seconds > 0 and len(keyframe_indices) > 2:
        filtered: list[tuple[int, str]] = [keyframe_indices[0]]
        last_time = times[keyframe_indices[0][0]]
        for idx, reason in keyframe_indices[1:-1]:
            if times[idx] - last_time >= min_interval_seconds:
                filtered.append((idx, reason))
                last_time = times[idx]
        filtered.append(keyframe_indices[-1])  # always keep end
        keyframe_indices = filtered

    # Enforce max keyframes
    if max_keyframes is not None and len(keyframe_indices) > max_keyframes:
        # Keep start, end, and evenly sample from the rest
        if max_keyframes <= 2:
            keyframe_indices = [keyframe_indices[0], keyframe_indices[-1]]
        else:
            middle = keyframe_indices[1:-1]
            step = max(1, len(middle) // (max_keyframes - 2))
            sampled = middle[::step][: max_keyframes - 2]
            keyframe_indices = [keyframe_indices[0]] + sampled + [keyframe_indices[-1]]

    # Build Keyframe objects
    keyframes = []
    for idx, reason in keyframe_indices:
        sample = trajectory.samples[idx]
        vel_dict = {
            name: float(velocities[idx, j]) for j, name in enumerate(joint_names)
        }
        keyframes.append(
            Keyframe(
                time_seconds=sample.time_seconds,
                positions=dict(sample.positions),
                velocities=vel_dict,
                reason=reason,
                index=idx,
            )
        )

    return KeyframeSet(
        keyframes=keyframes,
        total_frames=n,
        method=method,
        position_units=dict(trajectory.position_units),
        parameters=params,
    )


def low_res_preview(
    trajectory: JointTrajectory,
    target_fps: float,
) -> JointTrajectory:
    """Downsample a trajectory to a lower frame rate for fast preview.

    Uses nearest-neighbor sampling to keep computation cheap.

    Parameters
    ----------
    trajectory : JointTrajectory
        Original high-resolution trajectory.
    target_fps : float
        Desired frame rate (frames per second).

    Returns
    -------
    JointTrajectory
        Downsampled trajectory.
    """
    if not trajectory.samples:
        raise ValueError("trajectory must have at least one sample")

    if target_fps <= 0:
        raise ValueError("target_fps must be positive")

    duration = trajectory.samples[-1].time_seconds
    if duration <= 0:
        return JointTrajectory(
            samples=list(trajectory.samples),
            position_units=dict(trajectory.position_units),
            fps=trajectory.fps,
        )

    # Calculate target number of frames
    n_target = max(2, int(duration * target_fps) + 1)
    target_times = np.linspace(0, duration, n_target)

    # Original times
    orig_times = np.array([s.time_seconds for s in trajectory.samples])

    # Nearest-neighbor sampling (deduplicate repeated samples)
    seen_indices = set()
    new_samples = []
    for t in target_times:
        idx = int(np.argmin(np.abs(orig_times - t)))
        if idx not in seen_indices:
            seen_indices.add(idx)
            new_samples.append(trajectory.samples[idx])

    # Ensure at least 2 samples
    if len(new_samples) < 2:
        new_samples = [trajectory.samples[0], trajectory.samples[-1]]

    actual_fps = len(new_samples) / max(duration, 1e-9)
    return JointTrajectory(
        samples=new_samples,
        position_units=dict(trajectory.position_units),
        fps=actual_fps,
    )


@dataclass
class MotionSummary:
    """Summary of motion characteristics."""

    duration_seconds: float
    total_frames: int
    fps: float
    joint_names: list[str]
    peak_velocities: dict[str, float]
    """Peak absolute velocity per joint (rad/s)."""
    peak_accelerations: dict[str, float]
    """Peak absolute acceleration per joint (rad/s^2)."""
    total_travel: dict[str, float]
    """Total angular travel per joint (radians)."""
    start_positions: dict[str, float]
    end_positions: dict[str, float]
    max_speed: float
    """Peak joint-space speed (norm of velocity vector, rad/s)."""


def summarize_motion(trajectory: JointTrajectory) -> MotionSummary:
    """Compute a summary of motion characteristics.

    Useful for quickly understanding the scope of a motion and verifying
    it meets expectations.
    """
    if not trajectory.samples:
        raise ValueError("trajectory must have at least one sample")

    times, positions, joint_names = _to_arrays(trajectory)
    n = len(times)
    duration = times[-1] - times[0]
    fps = n / max(duration, 1e-9)

    # Velocities
    velocities = _compute_velocities(times, positions)

    # Accelerations
    accelerations = _compute_velocities(times, velocities)

    # Per-joint stats
    peak_velocities = {}
    peak_accelerations = {}
    total_travel = {}

    for j, name in enumerate(joint_names):
        peak_velocities[name] = float(np.max(np.abs(velocities[:, j])))
        peak_accelerations[name] = float(np.max(np.abs(accelerations[:, j])))
        total_travel[name] = float(np.sum(np.abs(np.diff(positions[:, j]))))

    # Joint-space speed (norm)
    speed = np.linalg.norm(velocities, axis=1)
    max_speed = float(np.max(speed))

    return MotionSummary(
        duration_seconds=float(duration),
        total_frames=n,
        fps=float(fps),
        joint_names=joint_names,
        peak_velocities=peak_velocities,
        peak_accelerations=peak_accelerations,
        total_travel=total_travel,
        start_positions={name: float(positions[0, j]) for j, name in enumerate(joint_names)},
        end_positions={name: float(positions[-1, j]) for j, name in enumerate(joint_names)},
        max_speed=max_speed,
    )


def format_summary_text(summary: MotionSummary) -> str:
    """Format a MotionSummary as a human-readable text report."""
    lines = [
        "=" * 50,
        "  Motion Summary",
        "=" * 50,
        f"  Duration:     {summary.duration_seconds:.3f} s",
        f"  Total frames: {summary.total_frames}",
        f"  FPS:          {summary.fps:.1f}",
        f"  Joints:       {len(summary.joint_names)}",
        f"  Max speed:    {summary.max_speed:.4f} rad/s",
        "",
        "  Per-joint statistics:",
        f"  {'Joint':<25} {'Peak Vel':>10} {'Peak Acc':>10} {'Travel':>10}",
        f"  {'':-<25} {'':->10} {'':->10} {'':->10}",
    ]

    for name in summary.joint_names:
        vel = summary.peak_velocities.get(name, 0.0)
        acc = summary.peak_accelerations.get(name, 0.0)
        travel = summary.total_travel.get(name, 0.0)
        lines.append(
            f"  {name:<25} {vel:>9.4f}s {acc:>9.4f}s² {travel:>9.4f}rad"
        )

    lines.extend([
        "",
        "  Start positions:",
    ])
    for name in summary.joint_names:
        lines.append(f"    {name}: {summary.start_positions.get(name, 0.0):.4f} rad")

    lines.extend([
        "",
        "  End positions:",
    ])
    for name in summary.joint_names:
        lines.append(f"    {name}: {summary.end_positions.get(name, 0.0):.4f} rad")

    lines.append("=" * 50)
    return "\n".join(lines)


__all__ = [
    "Keyframe",
    "KeyframeSet",
    "MotionSummary",
    "extract_keyframes",
    "format_summary_text",
    "low_res_preview",
    "summarize_motion",
]

"""Tests for keyframe extraction and preview tools."""

import pytest
import numpy as np

from robomotion.models import JointTrajectory, TrajectorySample, PositionUnit
from robomotion.preview import (
    extract_keyframes,
    format_summary_text,
    low_res_preview,
    summarize_motion,
)


def _make_sine_trajectory(
    duration: float = 4.0,
    fps: float = 100.0,
    n_joints: int = 2,
    freq: float = 1.0,
) -> JointTrajectory:
    """Create a test trajectory with sine wave motion."""
    n = int(duration * fps) + 1
    samples = []
    t = np.linspace(0, duration, n)

    joint_names = [f"joint_{j}" for j in range(n_joints)]
    position_units = {name: PositionUnit.RADIAN for name in joint_names}

    for i in range(n):
        positions = {}
        for j in range(n_joints):
            # Sine wave with different phase per joint
            positions[f"joint_{j}"] = float(np.sin(2 * np.pi * freq * t[i] + j * 0.5))
        samples.append(
            TrajectorySample(
                time_seconds=float(t[i]),
                positions=positions,
            )
        )

    return JointTrajectory(
        samples=samples,
        position_units=position_units,
        fps=fps,
    )


def _make_single_frame() -> JointTrajectory:
    position_units = {"joint_0": PositionUnit.RADIAN}
    return JointTrajectory(
        samples=[
            TrajectorySample(time_seconds=0.0, positions={"joint_0": 0.0})
        ],
        position_units=position_units,
        fps=30.0,
    )


class TestExtractKeyframes:
    def test_start_end_method(self):
        traj = _make_sine_trajectory(duration=2.0, fps=50.0)
        result = extract_keyframes(traj, method="start_end")

        assert result.count == 2
        assert result.keyframes[0].reason == "start"
        assert result.keyframes[1].reason == "end"
        assert result.keyframes[0].time_seconds == 0.0
        assert result.total_frames == len(traj.samples)

    def test_uniform_method(self):
        traj = _make_sine_trajectory(duration=4.0, fps=100.0)
        result = extract_keyframes(traj, method="uniform", max_keyframes=5)

        assert result.count <= 5
        assert result.count >= 2
        assert result.keyframes[0].reason == "start"
        assert result.keyframes[-1].reason == "end"

    def test_velocity_peaks_method(self):
        traj = _make_sine_trajectory(duration=2.0, fps=100.0, freq=1.0)
        result = extract_keyframes(traj, method="velocity_peaks")

        # Sine wave: velocity peaks at zero crossings of position
        # At 1 Hz for 2 seconds, we expect multiple velocity peaks
        assert result.count > 2
        reasons = {kf.reason for kf in result.keyframes}
        assert "velocity_peak" in reasons
        assert "start" in reasons
        assert "end" in reasons

    def test_adaptive_method(self):
        traj = _make_sine_trajectory(duration=2.0, fps=100.0, freq=1.0)
        result = extract_keyframes(traj, method="adaptive")

        assert result.count > 2
        reasons = {kf.reason for kf in result.keyframes}
        assert "start" in reasons
        assert "end" in reasons

    def test_max_keyframes(self):
        traj = _make_sine_trajectory(duration=4.0, fps=100.0)
        result = extract_keyframes(traj, method="adaptive", max_keyframes=4)

        assert result.count <= 4

    def test_min_interval(self):
        traj = _make_sine_trajectory(duration=4.0, fps=100.0, freq=2.0)
        result = extract_keyframes(
            traj, method="velocity_peaks", min_interval_seconds=0.5
        )

        # Check that intermediate keyframes are spaced at least min_interval apart
        # (the last frame "end" is always kept, so it may be closer to the previous)
        for i in range(1, len(result.keyframes) - 1):
            dt = (
                result.keyframes[i].time_seconds
                - result.keyframes[i - 1].time_seconds
            )
            assert dt >= 0.5 - 1e-9

    def test_single_frame(self):
        traj = _make_single_frame()
        result = extract_keyframes(traj, method="start_end")
        assert result.count >= 1

    def test_keyframe_has_velocities(self):
        traj = _make_sine_trajectory(duration=1.0, fps=50.0)
        result = extract_keyframes(traj, method="start_end")

        for kf in result.keyframes:
            assert "joint_0" in kf.velocities
            assert "joint_1" in kf.velocities

    def test_unknown_method_raises(self):
        traj = _make_sine_trajectory()
        with pytest.raises(ValueError, match="Unknown method"):
            extract_keyframes(traj, method="nonexistent")

    def test_to_trajectory(self):
        traj = _make_sine_trajectory(duration=2.0, fps=50.0)
        result = extract_keyframes(traj, method="start_end")
        kf_traj = result.to_trajectory()

        assert len(kf_traj.samples) == result.count


class TestLowResPreview:
    def test_basic_downsample(self):
        traj = _make_sine_trajectory(duration=4.0, fps=100.0)
        preview = low_res_preview(traj, target_fps=10.0)

        # Should have roughly 4 seconds * 10 fps = 40-41 frames
        expected = int(4.0 * 10.0) + 1
        assert len(preview.samples) == pytest.approx(expected, abs=2)

    def test_preserves_duration(self):
        traj = _make_sine_trajectory(duration=3.0, fps=100.0)
        preview = low_res_preview(traj, target_fps=5.0)

        assert preview.samples[0].time_seconds == 0.0
        assert preview.samples[-1].time_seconds == pytest.approx(3.0, abs=0.05)

    def test_higher_fps_no_interpolation(self):
        """Requesting higher FPS than source doesn't add new frames."""
        traj = _make_sine_trajectory(duration=2.0, fps=10.0)
        preview = low_res_preview(traj, target_fps=100.0)

        # Can't have more samples than source
        assert len(preview.samples) <= len(traj.samples)

    def test_invalid_fps(self):
        traj = _make_sine_trajectory()
        with pytest.raises(ValueError, match="target_fps must be positive"):
            low_res_preview(traj, target_fps=0.0)

    def test_requires_samples(self):
        """low_res_preview requires a trajectory with samples."""
        # JointTrajectory enforces min_length=1, so we just test the positive case
        traj = _make_single_frame()
        preview = low_res_preview(traj, target_fps=10.0)
        assert len(preview.samples) >= 1


class TestSummarizeMotion:
    def test_basic_summary(self):
        traj = _make_sine_trajectory(duration=2.0, fps=100.0, n_joints=2)
        summary = summarize_motion(traj)

        assert summary.duration_seconds == pytest.approx(2.0, abs=0.01)
        assert summary.total_frames == 201
        assert len(summary.joint_names) == 2
        assert "joint_0" in summary.peak_velocities
        assert "joint_1" in summary.peak_velocities

    def test_peak_velocity_sine(self):
        """For a sine wave sin(2*pi*f*t), peak velocity is 2*pi*f."""
        freq = 1.0
        traj = _make_sine_trajectory(duration=2.0, fps=200.0, n_joints=1, freq=freq)
        summary = summarize_motion(traj)

        expected_peak_vel = 2 * np.pi * freq
        # Allow some error from numerical differentiation
        assert summary.peak_velocities["joint_0"] == pytest.approx(
            expected_peak_vel, rel=0.05
        )

    def test_total_travel(self):
        """For a full sine wave period, total travel should be ~4 (peak to peak)."""
        traj = _make_sine_trajectory(duration=1.0, fps=200.0, n_joints=1, freq=1.0)
        summary = summarize_motion(traj)

        # 1 Hz for 1 second = 1 full cycle = 4 units of travel (-1->1->-1)
        assert summary.total_travel["joint_0"] == pytest.approx(4.0, rel=0.05)

    def test_max_speed(self):
        traj = _make_sine_trajectory(duration=2.0, fps=100.0, n_joints=2)
        summary = summarize_motion(traj)

        assert summary.max_speed > 0.0
        # Max speed should be at least the peak velocity of any single joint
        for name in summary.joint_names:
            assert summary.max_speed >= summary.peak_velocities[name]

    def test_start_end_positions(self):
        traj = _make_sine_trajectory(duration=1.0, fps=100.0, n_joints=1, freq=0.5)
        summary = summarize_motion(traj)

        # At t=0, sin(0) = 0
        assert summary.start_positions["joint_0"] == pytest.approx(0.0, abs=0.01)
        # At t=1, sin(pi) = 0 for freq=0.5
        assert summary.end_positions["joint_0"] == pytest.approx(0.0, abs=0.01)


class TestFormatSummary:
    def test_format_not_empty(self):
        traj = _make_sine_trajectory(duration=2.0, fps=50.0, n_joints=2)
        summary = summarize_motion(traj)
        text = format_summary_text(summary)

        assert "Motion Summary" in text
        assert "Duration" in text
        assert "joint_0" in text
        assert "Start positions" in text
        assert "End positions" in text

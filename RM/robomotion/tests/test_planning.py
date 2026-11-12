"""Tests for obstacle avoidance planning."""

import numpy as np
import pytest

from robomotion.motion import QuinticTrajectoryBackend, _joint_layout
from robomotion.models import Motion, MotionKind, MoveSegment
from robomotion.collision import check_trajectory_collision_free
from robomotion.planning import avoid_obstacles
from robomotion.urdf import parse_urdf
from pathlib import Path


URDF_PATH = Path(__file__).resolve().parent.parent / "examples" / "demo_robot.urdf"


@pytest.fixture
def parsed():
    return parse_urdf(URDF_PATH)


@pytest.fixture
def rig(parsed):
    return parsed.rig


@pytest.fixture
def layout(parsed):
    return _joint_layout(parsed.rig)


class TestAvoidObstacles:
    def test_no_obstacles_returns_unchanged(self, rig, layout):
        backend = QuinticTrajectoryBackend()
        motion = Motion(
            kind=MotionKind.SEGMENTS,
            duration_seconds=1.0,
            segments=[
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": 0.5, "elbow_joint": 0.5},
                ),
            ],
        )
        traj = backend.solve(rig, motion, fps=10.0)
        adjusted, is_free, min_clear = avoid_obstacles(rig, layout, traj, [])
        assert is_free is True
        assert min_clear == float("inf")
        # Should be the same trajectory (same number of samples)
        assert len(adjusted.samples) == len(traj.samples)

    def test_endpoints_preserved(self, rig, layout):
        backend = QuinticTrajectoryBackend()
        motion = Motion(
            kind=MotionKind.SEGMENTS,
            duration_seconds=2.0,
            segments=[
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": -0.5, "elbow_joint": 0.5},
                ),
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": 0.5, "elbow_joint": 0.5},
                ),
            ],
        )
        traj = backend.solve(rig, motion, fps=10.0)
        obstacles = [(np.array([0.0, 0.2, 1.3]), 0.1)]

        adjusted, _, _ = avoid_obstacles(
            rig, layout, traj, obstacles, max_iterations=10
        )

        # Endpoints should be identical
        for name in ["shoulder_joint", "elbow_joint"]:
            assert abs(adjusted.samples[0].positions[name] - traj.samples[0].positions[name]) < 1e-10
            assert abs(adjusted.samples[-1].positions[name] - traj.samples[-1].positions[name]) < 1e-10

    def test_improves_clearance(self, rig, layout):
        """Obstacle avoidance should at least not make things worse."""
        backend = QuinticTrajectoryBackend()
        motion = Motion(
            kind=MotionKind.SEGMENTS,
            duration_seconds=2.0,
            segments=[
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": -0.6, "elbow_joint": 1.0},
                ),
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": 0.6, "elbow_joint": 1.0},
                ),
            ],
        )
        traj = backend.solve(rig, motion, fps=10.0)

        # Obstacle close to the path of the second segment
        obstacles = [(np.array([0.0, 0.25, 1.5]), 0.06)]

        _, min_before, _ = check_trajectory_collision_free(
            rig, traj, obstacles, self_collision=False
        )

        adjusted, _, min_after = avoid_obstacles(
            rig, layout, traj, obstacles,
            max_iterations=50,
            step_size=0.05,
            min_clearance=0.02,
            smoothing_weight=0.01,
        )

        # Min clearance should not get worse
        assert min_after >= min_before - 1e-6

    def test_joint_limits_respected(self, rig, layout):
        backend = QuinticTrajectoryBackend()
        motion = Motion(
            kind=MotionKind.SEGMENTS,
            duration_seconds=2.0,
            segments=[
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": -0.5, "elbow_joint": 0.5},
                ),
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": 0.5, "elbow_joint": 0.5},
                ),
            ],
        )
        traj = backend.solve(rig, motion, fps=10.0)
        obstacles = [(np.array([0.0, 0.3, 1.0]), 0.1)]

        adjusted, _, _ = avoid_obstacles(
            rig, layout, traj, obstacles, max_iterations=20, step_size=1.0  # large step
        )

        specs = layout.independent_specs
        for sample in adjusted.samples:
            for spec in specs:
                val = float(sample.positions[spec.name])
                assert val >= spec.lower - 1e-9
                assert val <= spec.upper + 1e-9

    def test_already_free_trajectory(self, rig, layout):
        backend = QuinticTrajectoryBackend()
        motion = Motion(
            kind=MotionKind.SEGMENTS,
            duration_seconds=1.0,
            segments=[
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": 0.3, "elbow_joint": 0.5},
                ),
            ],
        )
        traj = backend.solve(rig, motion, fps=10.0)

        # Obstacle far away
        obstacles = [(np.array([5.0, 0.0, 0.0]), 0.1)]

        adjusted, is_free, min_clear = avoid_obstacles(
            rig, layout, traj, obstacles, max_iterations=10
        )
        assert is_free is True
        assert min_clear > 0

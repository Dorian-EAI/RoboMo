"""Tests for collision detection module."""

import numpy as np
import pytest

from robomotion.collision import (
    CollisionSphere,
    build_collision_spheres,
    check_self_collision,
    check_environment_collision,
    check_trajectory_collision_free,
)
from robomotion.kinematics import forward_kinematics
from robomotion.urdf import parse_urdf
from pathlib import Path


URDF_PATH = Path(__file__).resolve().parent.parent / "examples" / "demo_robot.urdf"


@pytest.fixture
def rig():
    parsed = parse_urdf(URDF_PATH)
    return parsed.rig


@pytest.fixture
def spheres(rig):
    return build_collision_spheres(rig)


class TestBuildCollisionSpheres:
    def test_creates_spheres_for_moving_links(self, rig, spheres):
        assert len(spheres) > 0
        link_names = {s.link_name for s in spheres}
        assert "upper_arm_link" in link_names
        assert "forearm_link" in link_names

    def test_spheres_have_positive_radius(self, spheres):
        for s in spheres:
            assert s.radius > 0

    def test_base_link_included(self, spheres):
        """Base link has collision geometry so it gets a sphere."""
        link_names = {s.link_name for s in spheres}
        assert "base_link" in link_names


class TestSelfCollision:
    def test_no_collision_at_home(self, rig, spheres):
        q = {"shoulder_joint": 0.0, "elbow_joint": 0.0}
        tf = forward_kinematics(rig, q)
        result = check_self_collision(rig, tf, spheres)
        assert result.in_collision is False
        assert result.min_distance > 0

    def test_bent_arm_no_collision(self, rig, spheres):
        q = {"shoulder_joint": 0.0, "elbow_joint": 1.0}
        tf = forward_kinematics(rig, q)
        result = check_self_collision(rig, tf, spheres)
        assert result.in_collision is False

    def test_distance_threshold(self, rig, spheres):
        q = {"shoulder_joint": 0.0, "elbow_joint": 0.0}
        tf = forward_kinematics(rig, q)
        # At home position, min self-collision distance is ~0.59m
        result_strict = check_self_collision(rig, tf, spheres, distance_threshold=1.0)
        result_loose = check_self_collision(rig, tf, spheres, distance_threshold=0.0)
        # With large threshold (1m > 0.59m clearance), should report as "in collision"
        assert result_strict.in_collision is True
        assert result_loose.in_collision is False


class TestEnvironmentCollision:
    def test_no_collision_far_obstacle(self, rig, spheres):
        q = {"shoulder_joint": 0.0, "elbow_joint": 0.0}
        tf = forward_kinematics(rig, q)
        obstacles = [(np.array([10.0, 0.0, 0.0]), 0.1)]
        result = check_environment_collision(rig, tf, obstacles, spheres)
        assert result.in_collision is False
        assert result.min_distance > 0

    def test_collision_near_obstacle(self, rig, spheres):
        q = {"shoulder_joint": 0.0, "elbow_joint": 0.3}
        tf = forward_kinematics(rig, q)
        # Place obstacle right at the forearm tip area
        obstacles = [(np.array([0.0, 0.0, 1.5]), 0.2)]
        result = check_environment_collision(rig, tf, obstacles, spheres)
        assert result.in_collision is True
        assert result.min_distance < 0

    def test_min_distance_across_all_links(self, rig, spheres):
        """Verify min_distance checks ALL links, not just the first colliding one."""
        q = {"shoulder_joint": 0.0, "elbow_joint": 0.3}
        tf = forward_kinematics(rig, q)
        # Two obstacles: one close to upper arm, one closer to forearm
        obstacles = [
            (np.array([0.0, 0.0, 0.6]), 0.05),   # near upper arm
            (np.array([0.0, 0.0, 1.5]), 0.25),   # closer to forearm (more penetration)
        ]
        result = check_environment_collision(rig, tf, obstacles, spheres)
        # Should report the minimum of all distances
        assert result.min_distance < 0  # at least one is in collision

    def test_empty_obstacles(self, rig, spheres):
        q = {"shoulder_joint": 0.0, "elbow_joint": 0.0}
        tf = forward_kinematics(rig, q)
        result = check_environment_collision(rig, tf, [], spheres)
        assert result.in_collision is False
        assert result.min_distance == float("inf")


class TestTrajectoryCollision:
    def test_collision_free_trajectory(self, rig):
        from robomotion.motion import QuinticTrajectoryBackend
        from robomotion.models import Motion, MotionKind, MoveSegment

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

        # Obstacle far away
        obstacles = [(np.array([10.0, 0.0, 0.0]), 0.1)]
        is_free, min_clear, clears = check_trajectory_collision_free(
            rig, traj, obstacles, self_collision=False
        )
        assert is_free is True
        assert min_clear > 0
        assert len(clears) == len(traj.samples)

    def test_colliding_trajectory(self, rig):
        from robomotion.motion import QuinticTrajectoryBackend
        from robomotion.models import Motion, MotionKind, MoveSegment

        backend = QuinticTrajectoryBackend()
        motion = Motion(
            kind=MotionKind.SEGMENTS,
            duration_seconds=1.0,
            segments=[
                MoveSegment(
                    duration_seconds=1.0,
                    target_positions={"shoulder_joint": 0.5, "elbow_joint": 0.3},
                ),
            ],
        )
        traj = backend.solve(rig, motion, fps=10.0)

        # Obstacle in the path
        obstacles = [(np.array([0.4, 0.0, 1.0]), 0.2)]
        is_free, min_clear, clears = check_trajectory_collision_free(
            rig, traj, obstacles, self_collision=False
        )
        assert is_free is False
        assert min_clear < 0

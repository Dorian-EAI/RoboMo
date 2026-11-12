"""Collision detection for robot links.

Provides simple sphere-based distance computation between robot links
and between the robot and external obstacles.

For self-collision:
- Each link is approximated by one or more collision spheres
- Adjacent links (parent-child in kinematic chain) are skipped
- Non-adjacent link pairs are checked for sphere-sphere intersection

For environment collision:
- Obstacles are represented as spheres
- Distance from each link sphere to each obstacle sphere is checked
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass
class CollisionSphere:
    """A sphere used for collision checking, defined in a link's local frame."""

    link_name: str
    local_center: np.ndarray  # shape (3,)
    radius: float


@dataclass
class CollisionResult:
    """Result of a collision check."""

    in_collision: bool
    min_distance: float
    """Minimum distance between any pair of collision objects.
    Negative means penetration."""
    colliding_pairs: list[tuple[str, str]]
    """Pairs of (object_name_a, object_name_b) that are colliding."""


def build_collision_spheres(rig: Any) -> list[CollisionSphere]:
    """Extract collision spheres from a robot rig's URDF collision geometry.

    For each link, converts sphere collision geometry directly and approximates
    box/cylinder geometry with bounding spheres.

    Parameters
    ----------
    rig : RigIR
        The robot rig with link and joint information.

    Returns
    -------
    list[CollisionSphere]
        One or more spheres per link, in link-local coordinates.
    """
    spheres: list[CollisionSphere] = []

    for link in rig.links:
        link_name = link.name
        for geom in link.collisions:
            origin_pos = np.array(geom.origin.xyz_m, dtype=float)
            if geom.sphere_radius_m is not None:
                spheres.append(CollisionSphere(
                    link_name=link_name,
                    local_center=origin_pos,
                    radius=float(geom.sphere_radius_m),
                ))
            elif geom.box_size_m is not None:
                # Approximate box with a bounding sphere
                size = np.array(geom.box_size_m, dtype=float)
                bbox_radius = float(np.linalg.norm(size) / 2.0)
                spheres.append(CollisionSphere(
                    link_name=link_name,
                    local_center=origin_pos,
                    radius=bbox_radius,
                ))
            elif geom.cylinder_radius_m is not None:
                # Approximate cylinder with a bounding sphere
                r = float(geom.cylinder_radius_m)
                h = float(geom.cylinder_length_m or 0.0)
                cyl_radius = float(np.sqrt(r**2 + (h / 2.0) ** 2))
                spheres.append(CollisionSphere(
                    link_name=link_name,
                    local_center=origin_pos,
                    radius=cyl_radius,
                ))
            # mesh geometry: skip (too complex for simple sphere approx)

    return spheres


def _get_adjacent_pairs(rig: Any) -> set[tuple[str, str]]:
    """Get pairs of links that are directly connected by joints."""
    pairs: set[tuple[str, str]] = set()
    for joint in rig.joints:
        parent = joint.parent
        child = joint.child
        pairs.add((min(parent, child), max(parent, child)))
    return pairs


def _compute_world_spheres(
    transforms: dict[str, np.ndarray],
    spheres: list[CollisionSphere],
) -> dict[str, list[tuple[np.ndarray, float]]]:
    """Transform collision spheres to world coordinates.

    Returns a dict mapping link_name to list of (world_center, radius) tuples.
    """
    world_spheres: dict[str, list[tuple[np.ndarray, float]]] = {}
    for sphere in spheres:
        tf = transforms.get(sphere.link_name)
        if tf is None:
            continue
        R = tf[:3, :3]
        p = tf[:3, 3]
        world_center = R @ sphere.local_center + p
        if sphere.link_name not in world_spheres:
            world_spheres[sphere.link_name] = []
        world_spheres[sphere.link_name].append((world_center, sphere.radius))
    return world_spheres


def check_self_collision(
    rig: Any,
    transforms: dict[str, np.ndarray],
    spheres: list[CollisionSphere] | None = None,
    *,
    distance_threshold: float = 0.0,
) -> CollisionResult:
    """Check for self-collision between non-adjacent links.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    transforms : dict[str, np.ndarray]
        World transforms for each link (from forward_kinematics).
    spheres : list[CollisionSphere], optional
        Pre-built collision spheres.  If None, built from rig collision geometry.
    distance_threshold : float
        Minimum allowed distance between links.  Use 0 for exact collision
        check, positive for a safety margin.

    Returns
    -------
    CollisionResult
        Collision status and details.
    """
    if spheres is None:
        spheres = build_collision_spheres(rig)

    if not spheres:
        return CollisionResult(False, float("inf"), [])

    adjacent = _get_adjacent_pairs(rig)
    world_spheres = _compute_world_spheres(transforms, spheres)

    link_names = sorted(world_spheres.keys())
    min_distance = float("inf")
    colliding_pairs: list[tuple[str, str]] = []

    for i in range(len(link_names)):
        for j in range(i + 1, len(link_names)):
            link_a = link_names[i]
            link_b = link_names[j]
            # Skip adjacent links (parent-child)
            pair_key = (min(link_a, link_b), max(link_a, link_b))
            if pair_key in adjacent:
                continue

            pair_collision = False
            for center_a, radius_a in world_spheres[link_a]:
                for center_b, radius_b in world_spheres[link_b]:
                    dist = float(np.linalg.norm(center_a - center_b))
                    clearance = dist - radius_a - radius_b
                    if clearance < min_distance:
                        min_distance = clearance
                    if not pair_collision and clearance < distance_threshold - 1e-12:
                        colliding_pairs.append((link_a, link_b))
                        pair_collision = True
                        # Don't break — continue checking all spheres for min_distance
                # Continue checking all sphere pairs for accurate min_distance
            # Continue checking all link pairs for accurate min_distance

    return CollisionResult(
        in_collision=len(colliding_pairs) > 0,
        min_distance=min_distance,
        colliding_pairs=colliding_pairs,
    )


def check_environment_collision(
    rig: Any,
    transforms: dict[str, np.ndarray],
    obstacles: list[tuple[np.ndarray, float]],
    spheres: list[CollisionSphere] | None = None,
    *,
    distance_threshold: float = 0.0,
) -> CollisionResult:
    """Check for collision between the robot and environment obstacles.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    transforms : dict[str, np.ndarray]
        World transforms for each link (from forward_kinematics).
    obstacles : list[tuple[np.ndarray, float]]
        List of (center, radius) sphere obstacles in world coordinates.
    spheres : list[CollisionSphere], optional
        Pre-built collision spheres.
    distance_threshold : float
        Minimum allowed distance.  0 = exact collision check.

    Returns
    -------
    CollisionResult
        Collision status and details.
    """
    if spheres is None:
        spheres = build_collision_spheres(rig)

    if not spheres or not obstacles:
        return CollisionResult(False, float("inf"), [])

    world_spheres = _compute_world_spheres(transforms, spheres)

    min_distance = float("inf")
    colliding_pairs: list[tuple[str, str]] = []

    for obs_idx, (obs_center, obs_radius) in enumerate(obstacles):
        obs_name = f"obstacle_{obs_idx}"
        obs_has_collision = False
        for link_name, link_spheres in world_spheres.items():
            link_has_collision = False
            for center, radius in link_spheres:
                dist = float(np.linalg.norm(center - obs_center))
                clearance = dist - radius - obs_radius
                if clearance < min_distance:
                    min_distance = clearance
                if not link_has_collision and clearance < distance_threshold - 1e-12:
                    colliding_pairs.append((link_name, obs_name))
                    link_has_collision = True
                    obs_has_collision = True
                    # Don't break — continue checking all spheres for min_distance
            # Continue checking all links for accurate min_distance
        # Continue checking all obstacles for accurate min_distance

    return CollisionResult(
        in_collision=len(colliding_pairs) > 0,
        min_distance=min_distance,
        colliding_pairs=colliding_pairs,
    )


def check_trajectory_collision_free(
    rig: Any,
    trajectory: Any,
    obstacles: list[tuple[np.ndarray, float]] | None = None,
    spheres: list[CollisionSphere] | None = None,
    *,
    self_collision: bool = True,
    distance_threshold: float = 0.0,
) -> tuple[bool, float, list[float]]:
    """Check if a full trajectory is collision-free.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    trajectory : JointTrajectory
        The trajectory to check.
    obstacles : list[tuple[np.ndarray, float]], optional
        Environment obstacles as (center, radius) spheres.
    spheres : list[CollisionSphere], optional
        Pre-built collision spheres.
    self_collision : bool
        Whether to check self-collision.
    distance_threshold : float
        Minimum allowed clearance (safety margin).

    Returns
    -------
    tuple[bool, float, list[float]]
        (is_collision_free, min_clearance, clearances_per_sample)
    """
    from robomotion.kinematics import forward_kinematics

    if spheres is None:
        spheres = build_collision_spheres(rig)

    samples = trajectory.samples
    clearances: list[float] = []
    min_clearance = float("inf")

    for sample in samples:
        transforms = forward_kinematics(rig, sample.positions)

        sample_min = float("inf")

        if self_collision:
            result = check_self_collision(
                rig, transforms, spheres, distance_threshold=distance_threshold
            )
            sample_min = min(sample_min, result.min_distance)

        if obstacles:
            result = check_environment_collision(
                rig, transforms, obstacles, spheres, distance_threshold=distance_threshold
            )
            sample_min = min(sample_min, result.min_distance)

        clearances.append(sample_min)
        if sample_min < min_clearance:
            min_clearance = sample_min

    is_collision_free = min_clearance >= distance_threshold - 1e-12
    return is_collision_free, min_clearance, clearances

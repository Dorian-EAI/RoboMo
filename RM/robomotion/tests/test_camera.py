from __future__ import annotations

from math import pi

import numpy as np
import pytest

from robomotion.camera import look_at_matrix, quintic_ease, resolve_camera
from robomotion.errors import PlanningError
from robomotion.models import Shot, ShotKind


def matrix(keyframe: object) -> np.ndarray:
    return np.asarray(keyframe.world_from_camera, dtype=float)


def test_look_at_matrix_uses_blender_negative_z_optical_axis() -> None:
    position = np.asarray([0.0, -2.0, 1.0])
    target = np.zeros(3)
    world_from_camera = look_at_matrix(position, target)

    expected_forward = (target - position) / np.linalg.norm(target - position)
    assert np.allclose(world_from_camera[:3, 3], position)
    assert np.allclose(-world_from_camera[:3, 2], expected_forward)
    assert np.allclose(world_from_camera[:3, :3].T @ world_from_camera[:3, :3], np.eye(3))
    assert np.linalg.det(world_from_camera[:3, :3]) == pytest.approx(1.0)


def test_static_shot_is_frame_aligned_and_finite() -> None:
    shot = Shot(
        kind=ShotKind.STATIC,
        duration_seconds=0.2,
        position_m=(0.0, -2.0, 1.0),
        target_xyz_m=(0.0, 0.0, 0.0),
    )
    track = resolve_camera(shot, fps=10.0)

    assert track.fps == 10.0
    assert [frame.time_seconds for frame in track.keyframes] == [0.0, 0.1, 0.2]
    assert all(np.all(np.isfinite(matrix(frame))) for frame in track.keyframes)
    assert all(np.allclose(matrix(frame)[:3, 3], (0.0, -2.0, 1.0)) for frame in track.keyframes)


def test_orbit_template_has_constant_radius_smooth_endpoints_and_rotation_continuity() -> None:
    shot = Shot(
        kind=ShotKind.ORBIT,
        duration_seconds=1.0,
        target_xyz_m=(0.0, 0.0, 0.0),
        orbit_radius_m=2.0,
        azimuth_rad=0.0,
        elevation_rad=0.0,
        orbit_sweep_rad=pi / 2.0,
    )
    track = resolve_camera(shot, fps=20.0)
    positions = np.asarray([matrix(frame)[:3, 3] for frame in track.keyframes])
    rotations = [matrix(frame)[:3, :3] for frame in track.keyframes]

    assert positions[0] == pytest.approx((2.0, 0.0, 0.0))
    assert positions[-1] == pytest.approx((0.0, 2.0, 0.0), abs=1e-9)
    assert np.linalg.norm(positions, axis=1) == pytest.approx(np.full(len(positions), 2.0))
    assert positions[1, 1] < positions[len(positions) // 2, 1]
    for previous, current in zip(rotations, rotations[1:], strict=False):
        relative = previous.T @ current
        angle = np.arccos(np.clip((np.trace(relative) - 1.0) / 2.0, -1.0, 1.0))
        assert angle < pi / 4.0


@pytest.mark.parametrize("kind", [ShotKind.DOLLY, ShotKind.TRUCK, ShotKind.CRANE])
def test_linear_shot_templates_use_quintic_position_easing(kind: ShotKind) -> None:
    start = np.asarray([2.0, -3.0, 1.0])
    end = np.asarray([1.0, -1.0, 3.0])
    shot = Shot(
        kind=kind,
        duration_seconds=1.0,
        start_position_m=tuple(start),
        end_position_m=tuple(end),
        target_xyz_m=(0.0, 0.0, 0.0),
    )
    track = resolve_camera(shot, fps=10.0)
    positions = np.asarray([matrix(frame)[:3, 3] for frame in track.keyframes])

    assert positions[0] == pytest.approx(start)
    assert positions[-1] == pytest.approx(end)
    assert positions[5] == pytest.approx(start + float(quintic_ease(0.5)) * (end - start))
    assert np.linalg.norm(positions[1] - positions[0]) < np.linalg.norm(positions[5] - positions[4])


def test_follow_uses_resolved_target_track_and_constant_offset() -> None:
    targets = np.column_stack(
        (np.linspace(0.0, 1.0, 11), np.zeros(11), np.linspace(0.0, 0.5, 11))
    )
    offset = np.asarray([1.0, -2.0, 0.5])
    shot = Shot(
        kind=ShotKind.FOLLOW,
        duration_seconds=1.0,
        follow_offset_m=tuple(offset),
    )
    track = resolve_camera(shot, fps=10.0, target_positions=targets)

    for keyframe, target in zip(track.keyframes, targets, strict=True):
        transform = matrix(keyframe)
        position = transform[:3, 3]
        assert position == pytest.approx(target + offset)
        forward = (target - position) / np.linalg.norm(target - position)
        assert -transform[:3, 2] == pytest.approx(forward)


def test_explicit_orbit_start_is_preserved_when_angles_are_implicit() -> None:
    start = (0.0, -2.0, 1.0)
    shot = Shot(
        kind=ShotKind.ORBIT,
        duration_seconds=1.0,
        start_position_m=start,
        orbit_sweep_rad=pi / 3.0,
    )
    track = resolve_camera(shot, fps=10.0)
    assert matrix(track.keyframes[0])[:3, 3] == pytest.approx(start)


def test_degenerate_look_at_is_rejected() -> None:
    with pytest.raises(PlanningError, match="cannot coincide"):
        look_at_matrix((1.0, 1.0, 1.0), (1.0, 1.0, 1.0))

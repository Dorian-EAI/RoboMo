from __future__ import annotations

from math import isclose, sqrt
from pathlib import Path

import numpy as np
import pytest

from robomotion.errors import PlanningError
from robomotion.models import (
    CartesianLinearSegment,
    CartesianMoveSegment,
    CycleSegment,
    HoldSegment,
    Joint,
    JointLimit,
    JointMimic,
    JointType,
    Link,
    Motion,
    MotionKeyframe,
    MotionKind,
    MoveSegment,
    PositionUnit,
    RigIR,
    VelocityUnit,
    computed_provenance,
)
from robomotion.motion import (
    minimum_quintic_duration,
    quintic_state,
    resolve_motion,
)
from robomotion.urdf import parse_urdf

ROOT = Path(__file__).resolve().parents[1]


def make_rig(
    *, velocity: float = 100.0, acceleration: float = 1_000.0, jerk: float = 10_000.0
) -> RigIR:
    provenance = computed_provenance()
    return RigIR(
        rig_id="test-rig",
        asset_id="test-asset",
        robot_name="test robot",
        links=[Link(name="base"), Link(name="tool")],
        joints=[
            Joint(
                name="joint_1",
                joint_type=JointType.REVOLUTE,
                parent="base",
                child="tool",
                limit=JointLimit(
                    lower=-1.0,
                    upper=1.0,
                    velocity=velocity,
                    acceleration=acceleration,
                    jerk=jerk,
                    position_unit=PositionUnit.RADIAN,
                    velocity_unit=VelocityUnit.RADIAN_PER_SECOND,
                ),
            )
        ],
        root_link_names=["base"],
        provenance=provenance,
    )


def make_mimic_rig(*, copy_velocity: float = 100.0) -> RigIR:
    provenance = computed_provenance()

    def limit(lower: float, upper: float, *, velocity: float = 100.0) -> JointLimit:
        return JointLimit(
            lower=lower,
            upper=upper,
            velocity=velocity,
            acceleration=1_000.0,
            jerk=10_000.0,
            position_unit=PositionUnit.RADIAN,
            velocity_unit=VelocityUnit.RADIAN_PER_SECOND,
        )

    return RigIR(
        rig_id="mimic-rig",
        asset_id="mimic-asset",
        robot_name="mimic robot",
        links=[
            Link(name="base"),
            Link(name="source_link"),
            Link(name="copy_link"),
            Link(name="chain_link"),
        ],
        joints=[
            Joint(
                name="source",
                joint_type=JointType.REVOLUTE,
                parent="base",
                child="source_link",
                limit=limit(-1.0, 1.0),
            ),
            Joint(
                name="copy",
                joint_type=JointType.REVOLUTE,
                parent="source_link",
                child="copy_link",
                limit=limit(-3.0, 3.0, velocity=copy_velocity),
                mimic=JointMimic(joint="source", multiplier=2.0, offset=0.1),
            ),
            Joint(
                name="chain",
                joint_type=JointType.REVOLUTE,
                parent="copy_link",
                child="chain_link",
                limit=limit(-2.0, 2.0),
                mimic=JointMimic(joint="copy", multiplier=-0.5, offset=0.2),
            ),
        ],
        root_link_names=["base"],
        provenance=provenance,
    )


def test_minimum_duration_matches_quintic_peak_bounds() -> None:
    duration = minimum_quintic_duration(
        1.0,
        max_velocity=0.5,
        max_acceleration=2.0,
        max_jerk=30.0,
    )
    expected = max(1.875 / 0.5, sqrt((10.0 / sqrt(3.0)) / 2.0), (60.0 / 30.0) ** (1 / 3))
    assert duration == pytest.approx(expected)

    times = np.linspace(0.0, duration, 20_001)
    positions, velocities, accelerations, jerks = quintic_state(0.0, 1.0, times, duration)
    assert positions[0] == pytest.approx(0.0)
    assert positions[-1] == pytest.approx(1.0)
    assert np.max(np.abs(velocities)) <= 0.5 + 1e-9
    assert np.max(np.abs(accelerations)) <= 2.0 + 1e-6
    assert np.max(np.abs(jerks)) <= 30.0 + 1e-9


def test_move_auto_extends_to_limits_and_aligns_to_frames() -> None:
    rig = make_rig(velocity=0.25, acceleration=0.5, jerk=1.0)
    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=0.1,
        segments=[MoveSegment(duration_seconds=0.1, target_positions={"joint_1": 1.0})],
    )
    trajectory = resolve_motion(rig, motion, fps=20.0)

    assert trajectory.fps == 20.0
    assert trajectory.samples[0].time_seconds == 0.0
    assert trajectory.samples[-1].positions["joint_1"] == pytest.approx(1.0)
    assert trajectory.samples[-1].time_seconds > motion.duration_seconds
    assert isclose(trajectory.samples[-1].time_seconds * 20.0, len(trajectory.samples) - 1)
    assert max(abs(sample.velocities["joint_1"]) for sample in trajectory.samples) <= 0.25 + 1e-9
    assert max(abs(sample.accelerations["joint_1"]) for sample in trajectory.samples) <= 0.5 + 1e-9
    assert max(abs(sample.jerks["joint_1"]) for sample in trajectory.samples) <= 1.0 + 1e-9


def test_move_hold_move_is_position_velocity_acceleration_continuous() -> None:
    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=0.7,
        segments=[
            MoveSegment(duration_seconds=0.2, target_positions={"joint_1": 0.5}),
            HoldSegment(duration_seconds=0.3),
            MoveSegment(duration_seconds=0.2, target_positions={"joint_1": -0.25}),
        ],
    )
    trajectory = resolve_motion(make_rig(), motion, fps=20.0)
    by_time = {round(sample.time_seconds, 8): sample for sample in trajectory.samples}

    first_boundary = by_time[0.2]
    hold_last = by_time[0.5]
    assert first_boundary.positions["joint_1"] == pytest.approx(0.5)
    assert first_boundary.velocities["joint_1"] == pytest.approx(0.0, abs=1e-12)
    assert first_boundary.accelerations["joint_1"] == pytest.approx(0.0, abs=1e-12)
    assert hold_last.positions["joint_1"] == pytest.approx(0.5)
    assert hold_last.velocities["joint_1"] == 0.0
    assert trajectory.samples[-1].positions["joint_1"] == pytest.approx(-0.25)
    assert len({sample.time_seconds for sample in trajectory.samples}) == len(trajectory.samples)


def test_cycle_returns_to_start_with_stationary_endpoints() -> None:
    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[
            CycleSegment(
                duration_seconds=1.0,
                amplitudes={"joint_1": 0.4},
                cycles=1.0,
            )
        ],
    )
    trajectory = resolve_motion(make_rig(), motion, fps=60.0)
    positions = [sample.positions["joint_1"] for sample in trajectory.samples]

    assert min(positions) >= -0.4 - 1e-9
    assert max(positions) <= 0.4 + 1e-9
    assert positions[0] == pytest.approx(0.0)
    assert positions[-1] == pytest.approx(0.0, abs=1e-10)
    assert trajectory.samples[0].velocities["joint_1"] == 0.0
    assert trajectory.samples[-1].velocities["joint_1"] == pytest.approx(0.0, abs=1e-10)
    assert trajectory.samples[-1].accelerations["joint_1"] == pytest.approx(0.0, abs=1e-10)


def test_time_zero_keyframe_defines_initial_state_without_a_jump() -> None:
    motion = Motion(
        kind=MotionKind.JOINT_KEYFRAMES,
        duration_seconds=1.0,
        keyframes=[
            MotionKeyframe(time_seconds=0.0, joint_positions={"joint_1": 0.25}),
            MotionKeyframe(time_seconds=1.0, joint_positions={"joint_1": 0.5}),
        ],
    )
    trajectory = resolve_motion(make_rig(), motion, fps=20.0)
    assert trajectory.samples[0].positions["joint_1"] == pytest.approx(0.25)
    assert trajectory.samples[0].velocities["joint_1"] == 0.0
    assert trajectory.samples[-1].positions["joint_1"] == pytest.approx(0.5)


def test_invalid_position_and_custom_backend_boundary() -> None:
    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[MoveSegment(duration_seconds=1.0, target_positions={"joint_1": 1.1})],
    )
    with pytest.raises(PlanningError, match="outside"):
        resolve_motion(make_rig(), motion)

    sentinel = object()

    class Backend:
        def solve(self, rig: object, intent: object, *, fps: float = 30.0) -> object:
            assert fps == 24.0
            return sentinel

    assert resolve_motion(make_rig(), motion, fps=24.0, backend=Backend()) is sentinel


def test_mimic_chain_is_materialized_for_positions_and_all_derivatives() -> None:
    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[MoveSegment(duration_seconds=1.0, target_positions={"source": 0.4})],
    )
    trajectory = resolve_motion(make_mimic_rig(), motion, fps=20.0)

    assert set(trajectory.position_units) == {"source", "copy", "chain"}
    for sample in trajectory.samples:
        source = sample.positions["source"]
        copy = sample.positions["copy"]
        assert copy == pytest.approx(2.0 * source + 0.1)
        assert sample.positions["chain"] == pytest.approx(-0.5 * copy + 0.2)
        for derivatives in (sample.velocities, sample.accelerations, sample.jerks):
            assert derivatives["copy"] == pytest.approx(2.0 * derivatives["source"])
            assert derivatives["chain"] == pytest.approx(-0.5 * derivatives["copy"])

    assert trajectory.samples[0].positions == pytest.approx(
        {"source": 0.0, "copy": 0.1, "chain": 0.15}
    )
    assert trajectory.samples[-1].positions == pytest.approx(
        {"source": 0.4, "copy": 0.9, "chain": -0.25}
    )


def test_mimic_derivative_limit_can_extend_source_trajectory() -> None:
    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=0.1,
        segments=[MoveSegment(duration_seconds=0.1, target_positions={"source": 0.5})],
    )
    trajectory = resolve_motion(make_mimic_rig(copy_velocity=0.2), motion, fps=20.0)
    assert trajectory.samples[-1].time_seconds >= 1.875 / 0.2
    assert max(abs(sample.velocities["copy"]) for sample in trajectory.samples) <= 0.2 + 1e-9


def test_direct_mimic_targets_and_cycle_amplitudes_are_rejected() -> None:
    direct_motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[MoveSegment(duration_seconds=1.0, target_positions={"copy": 0.3})],
    )
    with pytest.raises(PlanningError, match="mimic joints cannot be targeted directly"):
        resolve_motion(make_mimic_rig(), direct_motion)

    cycle_motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[CycleSegment(duration_seconds=1.0, amplitudes={"chain": 0.2})],
    )
    with pytest.raises(PlanningError, match="mimic joints cannot be targeted directly"):
        resolve_motion(make_mimic_rig(), cycle_motion)


def test_unknown_mimic_source_and_mimic_dependency_cycle_are_rejected() -> None:
    rig = make_mimic_rig()
    unknown_copy = rig.joints[1].model_copy(
        update={"mimic": JointMimic(joint="missing", multiplier=2.0, offset=0.1)}
    )
    unknown_rig = rig.model_copy(update={"joints": [rig.joints[0], unknown_copy, rig.joints[2]]})
    motion = Motion(
        kind=MotionKind.STATIC,
        duration_seconds=1.0,
    )
    with pytest.raises(PlanningError, match="unknown movable joint"):
        resolve_motion(unknown_rig, motion)

    cyclic_source = rig.joints[0].model_copy(
        update={"mimic": JointMimic(joint="copy", multiplier=1.0, offset=0.0)}
    )
    cyclic_rig = rig.model_copy(
        update={"joints": [cyclic_source, rig.joints[1], rig.joints[2]]}
    )
    with pytest.raises(PlanningError, match="dependencies contain a cycle"):
        resolve_motion(cyclic_rig, motion)


def test_unimplemented_loop_and_linear_interpolation_fail_explicitly() -> None:
    looped = Motion(
        kind=MotionKind.STATIC,
        duration_seconds=1.0,
        loop=True,
    )
    with pytest.raises(PlanningError, match="looped motion is not implemented"):
        resolve_motion(make_rig(), looped)

    linear = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"joint_1": 0.5},
                interpolation="linear",
            )
        ],
    )
    with pytest.raises(PlanningError, match="unsupported move interpolation"):
        resolve_motion(make_rig(), linear)


def test_cartesian_move_segment_resolves_end_effector_target() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")
    from robomotion.kinematics import forward_kinematics

    # Compute a known reachable target
    known_positions = {"shoulder_joint": 0.5, "elbow_joint": 0.8}
    transforms = forward_kinematics(parsed.rig, known_positions)
    target_pos = transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + transforms["forearm_link"][:3, 3]

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.5,
        segments=[
            CartesianMoveSegment(
                duration_seconds=1.5,
                end_link="forearm_link",
                target_position_m=tuple(float(x) for x in target_pos),
                local_point_m=(0.0, 0.0, 0.6),
            )
        ],
    )
    trajectory = resolve_motion(parsed.rig, motion, fps=30.0)

    assert trajectory.samples[0].time_seconds == 0.0
    assert trajectory.samples[-1].time_seconds >= 1.5

    # Final sample should have the end-effector near the target
    final_positions = trajectory.samples[-1].positions
    final_transforms = forward_kinematics(parsed.rig, final_positions)
    final_ee_pos = final_transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + final_transforms["forearm_link"][:3, 3]
    error = np.linalg.norm(final_ee_pos - target_pos)
    assert error < 1e-3  # IK tolerance


def test_cartesian_move_segment_with_unreachable_target_raises() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[
            CartesianMoveSegment(
                duration_seconds=1.0,
                end_link="forearm_link",
                target_position_m=(10.0, 0.0, 5.0),  # way out of reach
                local_point_m=(0.0, 0.0, 0.6),
                ik_max_iterations=20,
            )
        ],
    )
    with pytest.raises(PlanningError, match="IK failed to converge"):
        resolve_motion(parsed.rig, motion, fps=30.0)


def test_cartesian_move_linear_interpolation_not_supported() -> None:
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=1.0,
        segments=[
            CartesianMoveSegment(
                duration_seconds=1.0,
                end_link="forearm_link",
                target_position_m=(0.5, 0.0, 1.0),
                interpolation="linear",
            )
        ],
    )
    with pytest.raises(PlanningError, match="unsupported cartesian_move interpolation"):
        resolve_motion(parsed.rig, motion, fps=30.0)


def test_cartesian_move_segment_model_validates_target_position() -> None:
    with pytest.raises(ValueError, match="target_position_m"):
        CartesianMoveSegment(
            duration_seconds=1.0,
            end_link="forearm_link",
            target_position_m=(1.0, 2.0),  # missing z
        )


def test_cartesian_linear_segment_follows_straight_path() -> None:
    """Verify that cartesian_linear produces a much straighter path than cartesian_move."""
    from robomotion.kinematics import forward_kinematics

    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    # Compute start and target end-effector positions
    start_positions = {"shoulder_joint": -0.3, "elbow_joint": 0.2}
    start_transforms = forward_kinematics(parsed.rig, start_positions)
    start_ee = start_transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + start_transforms["forearm_link"][:3, 3]

    target_positions = {"shoulder_joint": 0.6, "elbow_joint": 0.9}
    target_transforms = forward_kinematics(parsed.rig, target_positions)
    target_ee = target_transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + target_transforms["forearm_link"][:3, 3]

    # Cartesian linear motion (should be straight)
    motion_linear = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            CartesianLinearSegment(
                duration_seconds=2.0,
                end_link="forearm_link",
                target_position_m=tuple(float(x) for x in target_ee),
                local_point_m=(0.0, 0.0, 0.6),
                waypoint_count=30,
            )
        ],
    )
    # Set initial state
    from robomotion.motion import _joint_layout

    layout = _joint_layout(parsed.rig)
    initial = np.array([start_positions[spec.name] if spec.name in start_positions else 0.0 for spec in layout.independent_specs])

    # We need to test with the initial state set correctly
    # Use a trick: first move to start, then do the linear motion
    motion_linear_with_start = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.5,
        segments=[
            MoveSegment(
                duration_seconds=0.5,
                target_positions=start_positions,
            ),
            CartesianLinearSegment(
                duration_seconds=2.0,
                end_link="forearm_link",
                target_position_m=tuple(float(x) for x in target_ee),
                local_point_m=(0.0, 0.0, 0.6),
                waypoint_count=30,
            ),
        ],
    )
    trajectory_linear = resolve_motion(parsed.rig, motion_linear_with_start, fps=60.0)

    # Find samples from the linear segment (after 0.5s)
    linear_samples = [s for s in trajectory_linear.samples if s.time_seconds >= 0.5 - 1e-6]

    # Compute straight-line deviation for cartesian_linear
    max_deviation_linear = _compute_max_path_deviation(
        parsed.rig, linear_samples, "forearm_link", (0.0, 0.0, 0.6),
        start_ee, target_ee,
    )

    # Cartesian move (joint space interpolation - will not be straight)
    motion_move = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.5,
        segments=[
            MoveSegment(
                duration_seconds=0.5,
                target_positions=start_positions,
            ),
            CartesianMoveSegment(
                duration_seconds=2.0,
                end_link="forearm_link",
                target_position_m=tuple(float(x) for x in target_ee),
                local_point_m=(0.0, 0.0, 0.6),
            ),
        ],
    )
    trajectory_move = resolve_motion(parsed.rig, motion_move, fps=60.0)
    move_samples = [s for s in trajectory_move.samples if s.time_seconds >= 0.5 - 1e-6]
    max_deviation_move = _compute_max_path_deviation(
        parsed.rig, move_samples, "forearm_link", (0.0, 0.0, 0.6),
        start_ee, target_ee,
    )

    # Linear motion should have significantly smaller deviation from the straight line
    assert max_deviation_linear < max_deviation_move
    # For a 2-DOF arm the end-effector is constrained to a spherical surface
    # (radius = forearm length), so the straight-line deviation equals the
    # bow height of the chord — the theoretical minimum.  5 cm tolerance
    # for ~46 cm travel (theoretical min ~4.6 cm).
    assert max_deviation_linear < 0.05  # 5 cm tolerance


def test_cartesian_linear_segment_reaches_target() -> None:
    from robomotion.kinematics import forward_kinematics

    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    known_positions = {"shoulder_joint": 0.5, "elbow_joint": 0.8}
    transforms = forward_kinematics(parsed.rig, known_positions)
    target_pos = transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + transforms["forearm_link"][:3, 3]

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            CartesianLinearSegment(
                duration_seconds=2.0,
                end_link="forearm_link",
                target_position_m=tuple(float(x) for x in target_pos),
                local_point_m=(0.0, 0.0, 0.6),
                waypoint_count=15,
            )
        ],
    )
    trajectory = resolve_motion(parsed.rig, motion, fps=30.0)

    assert trajectory.samples[0].time_seconds == 0.0

    final_positions = trajectory.samples[-1].positions
    final_transforms = forward_kinematics(parsed.rig, final_positions)
    final_ee = final_transforms["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + final_transforms["forearm_link"][:3, 3]
    error = np.linalg.norm(final_ee - target_pos)
    assert error < 1e-3


def test_cartesian_linear_segment_model_validates_waypoint_count() -> None:
    with pytest.raises(ValueError, match="waypoint_count"):
        CartesianLinearSegment(
            duration_seconds=1.0,
            end_link="forearm_link",
            target_position_m=(0.5, 0.0, 1.0),
            waypoint_count=1,  # too small
        )


def _compute_max_path_deviation(
    rig: Any,
    samples: list[Any],
    end_link: str,
    local_point: tuple[float, float, float],
    start_pos: np.ndarray,
    end_pos: np.ndarray,
) -> float:
    """Compute maximum deviation of end-effector path from the straight line."""
    from robomotion.kinematics import forward_kinematics

    line_dir = end_pos - start_pos
    line_len = np.linalg.norm(line_dir)
    if line_len < 1e-12:
        return 0.0
    line_unit = line_dir / line_len

    max_dev = 0.0
    for sample in samples:
        transforms = forward_kinematics(rig, sample.positions)
        ee_pos = transforms[end_link][:3, :3] @ np.asarray(local_point, dtype=float) + transforms[end_link][:3, 3]
        # Distance from point to line
        v = ee_pos - start_pos
        projection = np.dot(v, line_unit) * line_unit
        perpendicular = v - projection
        dev = np.linalg.norm(perpendicular)
        max_dev = max(max_dev, float(dev))
    return max_dev


# ---------------------------------------------------------------------------
# Segment blending tests
# ---------------------------------------------------------------------------


def test_move_segment_has_blend_time_field() -> None:
    """MoveSegment supports blend_time_seconds for inter-segment smoothing."""
    seg = MoveSegment(
        duration_seconds=1.0,
        target_positions={"joint_a": 1.0},
    )
    assert seg.blend_time_seconds == 0.0

    seg2 = MoveSegment(
        duration_seconds=1.0,
        target_positions={"joint_a": 1.0},
        blend_time_seconds=0.3,
    )
    assert seg2.blend_time_seconds == 0.3


def test_blending_reduces_total_duration() -> None:
    """With blending enabled, total trajectory time is shorter (segments overlap)."""
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    # Without blending
    motion_no_blend = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": 0.5, "elbow_joint": 0.3},
            ),
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": -0.3, "elbow_joint": 0.8},
            ),
        ],
    )
    traj_no = resolve_motion(parsed.rig, motion_no_blend, fps=100.0)

    # With blending (0.2s on each segment)
    motion_blend = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": 0.5, "elbow_joint": 0.3},
                blend_time_seconds=0.2,
            ),
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": -0.3, "elbow_joint": 0.8},
                blend_time_seconds=0.2,
            ),
        ],
    )
    traj_blend = resolve_motion(parsed.rig, motion_blend, fps=100.0)

    duration_no = traj_no.samples[-1].time_seconds
    duration_blend = traj_blend.samples[-1].time_seconds
    reduction = duration_no - duration_blend

    # Total time should decrease by approximately the blend time
    assert reduction > 0.0
    assert abs(reduction - 0.2) < 0.02  # within 20ms of expected blend_time


def test_blending_removes_velocity_stop() -> None:
    """Without blending the boundary velocity drops to zero; with blending it doesn't."""
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    def _boundary_velocity(traj: Any) -> float:
        """Find the minimum absolute velocity near the segment midpoint."""
        samples = traj.samples
        mid_time = samples[-1].time_seconds / 2.0
        mid_idx = min(range(len(samples)), key=lambda i: abs(samples[i].time_seconds - mid_time))
        # Check a window around the midpoint
        window = slice(max(0, mid_idx - 15), min(len(samples), mid_idx + 16))
        vels = [abs(s.velocities["shoulder_joint"]) for s in samples[window]]
        return min(vels)

    motion_no = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            MoveSegment(duration_seconds=1.0, target_positions={"shoulder_joint": 0.5}),
            MoveSegment(duration_seconds=1.0, target_positions={"shoulder_joint": -0.3}),
        ],
    )
    traj_no = resolve_motion(parsed.rig, motion_no, fps=100.0)

    motion_blend = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            MoveSegment(duration_seconds=1.0, target_positions={"shoulder_joint": 0.5}, blend_time_seconds=0.3),
            MoveSegment(duration_seconds=1.0, target_positions={"shoulder_joint": -0.3}, blend_time_seconds=0.3),
        ],
    )
    traj_blend = resolve_motion(parsed.rig, motion_blend, fps=100.0)

    min_vel_no = _boundary_velocity(traj_no)
    min_vel_blend = _boundary_velocity(traj_blend)

    # Without blending, velocity drops to nearly zero at the boundary
    assert min_vel_no < 0.01  # essentially stopped
    # With blending, velocity never drops below a meaningful value
    assert min_vel_blend > 0.02  # still moving through the boundary (3x higher than no-blend)


def test_blending_preserves_continuity() -> None:
    """Blended trajectory has continuous position, velocity, and acceleration."""
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": 0.5, "elbow_joint": 0.3},
                blend_time_seconds=0.25,
            ),
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": -0.3, "elbow_joint": 0.8},
                blend_time_seconds=0.25,
            ),
        ],
    )
    traj = resolve_motion(parsed.rig, motion, fps=100.0)
    samples = traj.samples

    dt = 1.0 / 100.0
    joints = ["shoulder_joint", "elbow_joint"]

    # Check that no single-frame jump is larger than physically plausible
    for i in range(1, len(samples)):
        for joint in joints:
            dp = abs(samples[i].positions[joint] - samples[i-1].positions[joint])
            dv = abs(samples[i].velocities[joint] - samples[i-1].velocities[joint])
            da = abs(samples[i].accelerations[joint] - samples[i-1].accelerations[joint])

            # Position step should be finite (no teleportation)
            assert dp < 0.05  # well within reasonable range for 100fps

            # Velocity step should be consistent with acceleration * dt
            max_acc = max(abs(samples[i].accelerations[joint]), abs(samples[i-1].accelerations[joint]))
            assert dv < max_acc * dt + 0.05  # allow extra margin for blend region

            # Acceleration step should be finite (no infinite jerk)
            assert da < 10.0  # well within reasonable bounds


def test_blending_zero_blend_time_matches_no_blend() -> None:
    """blend_time_seconds=0 produces the same result as no blending."""
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=2.0,
        segments=[
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": 0.5},
                blend_time_seconds=0.0,
            ),
            MoveSegment(
                duration_seconds=1.0,
                target_positions={"shoulder_joint": -0.3},
                blend_time_seconds=0.0,
            ),
        ],
    )
    traj = resolve_motion(parsed.rig, motion, fps=30.0)

    # With zero blend time, trajectory should reach the intermediate target exactly
    # and have zero velocity there (the normal quintic behaviour)
    samples = traj.samples
    # Find sample closest to t=1.0
    mid_idx = min(range(len(samples)), key=lambda i: abs(samples[i].time_seconds - 1.0))
    mid_vel = abs(samples[mid_idx].velocities["shoulder_joint"])
    assert mid_vel < 0.01  # nearly stopped at the boundary


def test_blending_cartesian_move() -> None:
    """CartesianMoveSegment also supports blend_time_seconds."""
    from robomotion.kinematics import forward_kinematics

    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    # Use known reachable positions and compute their EE positions via FK
    pos1 = {"shoulder_joint": -0.2, "elbow_joint": 0.4}
    pos2 = {"shoulder_joint": 0.3, "elbow_joint": 0.7}

    tf1 = forward_kinematics(parsed.rig, pos1)
    target1 = tf1["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + tf1["forearm_link"][:3, 3]

    tf2 = forward_kinematics(parsed.rig, pos2)
    target2 = tf2["forearm_link"][:3, :3] @ np.array([0.0, 0.0, 0.6]) + tf2["forearm_link"][:3, 3]

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=3.0,
        segments=[
            CartesianMoveSegment(
                duration_seconds=1.5,
                end_link="forearm_link",
                target_position_m=tuple(float(x) for x in target1),
                local_point_m=(0.0, 0.0, 0.6),
                blend_time_seconds=0.2,
            ),
            CartesianMoveSegment(
                duration_seconds=1.5,
                end_link="forearm_link",
                target_position_m=tuple(float(x) for x in target2),
                local_point_m=(0.0, 0.0, 0.6),
                blend_time_seconds=0.2,
            ),
        ],
    )
    traj = resolve_motion(parsed.rig, motion, fps=50.0)

    samples = traj.samples
    assert len(samples) > 10
    assert samples[-1].time_seconds > 2.0  # motion completes
    # Final position should be close to target2
    final = forward_kinematics(parsed.rig, samples[-1].positions)
    final_ee = final["forearm_link"][:3, :3] @ np.array([0, 0, 0.6]) + final["forearm_link"][:3, 3]
    assert np.linalg.norm(final_ee - target2) < 0.01


def test_blending_three_segments() -> None:
    """Blending works across multiple consecutive segments."""
    parsed = parse_urdf(ROOT / "examples" / "demo_robot.urdf")

    motion = Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=3.0,
        segments=[
            MoveSegment(duration_seconds=1.0, target_positions={"shoulder_joint": 0.5}, blend_time_seconds=0.15),
            MoveSegment(duration_seconds=1.0, target_positions={"shoulder_joint": -0.3}, blend_time_seconds=0.15),
            MoveSegment(duration_seconds=1.0, target_positions={"shoulder_joint": 0.2}, blend_time_seconds=0.15),
        ],
    )
    traj = resolve_motion(parsed.rig, motion, fps=100.0)

    samples = traj.samples
    # Three segments with two blend regions, each saving ~0.15s
    # Total expected saving: ~0.3s from 3.0s
    total_time = samples[-1].time_seconds
    assert total_time < 2.9  # at least 0.1s saved (conservative check)
    assert total_time > 2.5  # but not too much

    # Verify continuity across the whole trajectory
    for i in range(1, len(samples)):
        dp = abs(samples[i].positions["shoulder_joint"] - samples[i-1].positions["shoulder_joint"])
        dv = abs(samples[i].velocities["shoulder_joint"] - samples[i-1].velocities["shoulder_joint"])
        assert dp < 0.02  # position continuous
        assert dv < 0.5   # velocity continuous (not jumping)

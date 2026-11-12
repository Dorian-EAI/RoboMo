"""High-level motion templates for common robot actions.

Templates produce :class:`Motion` objects composed of primitive segments.
They are designed to work with any single-arm robot rig by automatically
discovering joint roles (base/shoulder/elbow/wrist) from the URDF structure.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from .models import (
    CycleSegment,
    HoldSegment,
    JointType,
    Motion,
    MotionKind,
    MoveSegment,
    Provenance,
    ProvenanceType,
)


class TemplateName(StrEnum):
    """Names of built-in motion templates."""

    ARM_LIFT = "arm_lift"
    WAVE = "wave"
    JOINT_SHOWCASE = "joint_showcase"
    SWING = "swing"
    TURNTABLE = "turntable"


@dataclass(frozen=True)
class _ArmJointInfo:
    """Discovered joint roles in a serial arm rig."""

    base_joint: str | None
    shoulder_joint: str | None
    elbow_joint: str | None
    wrist_joint: str | None
    all_revolute: list[str]
    joint_limits: dict[str, tuple[float, float]]


def _discover_arm_joints(rig: Any) -> _ArmJointInfo:
    """Heuristically identify joint roles in a serial arm rig.

    Walks the kinematic tree from root to tip and assigns roles based on
    position in the chain.  Works for 2–6 DOF serial manipulators.
    """
    # Find root link
    joint_map = rig.joint_map
    link_map = rig.link_map
    children = {joint.child: joint.parent for joint in rig.joints}
    all_links = set(link_map.keys())
    root_links = all_links - set(children.keys())
    root_link = next(iter(root_links)) if root_links else rig.root_link_names[0]

    # BFS from root to find joint order
    joint_order: list[str] = []
    visited_links = {root_link}
    queue = [root_link]
    while queue:
        current = queue.pop(0)
        for joint in rig.joints:
            if joint.parent == current and joint.child not in visited_links:
                if joint.joint_type in {
                    JointType.REVOLUTE, JointType.CONTINUOUS, JointType.PRISMATIC
                }:
                    joint_order.append(joint.name)
                visited_links.add(joint.child)
                queue.append(joint.child)

    revolute_joints = [
        name for name in joint_order
        if joint_map[name].joint_type in {JointType.REVOLUTE, JointType.CONTINUOUS}
    ]

    limits = {}
    for name in joint_order:
        joint = joint_map[name]
        if joint.limit is not None:
            limits[name] = (float(joint.limit.lower), float(joint.limit.upper))
        else:
            limits[name] = (-3.14159, 3.14159)

    n_rev = len(revolute_joints)

    # Role assignment depends on DOF count:
    # 1-DOF: only shoulder (the single joint)
    # 2-DOF: shoulder + elbow
    # 3-DOF: shoulder + elbow + wrist
    # 4+ DOF: base + shoulder + elbow + wrist (base is the first rotating joint)
    if n_rev >= 4:
        base = revolute_joints[0]
        shoulder = revolute_joints[1]
        elbow = revolute_joints[2]
        wrist = revolute_joints[-1]
    elif n_rev == 3:
        base = None
        shoulder = revolute_joints[0]
        elbow = revolute_joints[1]
        wrist = revolute_joints[2]
    elif n_rev == 2:
        base = None
        shoulder = revolute_joints[0]
        elbow = revolute_joints[1]
        wrist = None
    elif n_rev == 1:
        base = None
        shoulder = revolute_joints[0]
        elbow = None
        wrist = None
    else:
        base = shoulder = elbow = wrist = None

    return _ArmJointInfo(
        base_joint=base,
        shoulder_joint=shoulder,
        elbow_joint=elbow,
        wrist_joint=wrist,
        all_revolute=revolute_joints,
        joint_limits=limits,
    )


def _mid_position(lower: float, upper: float) -> float:
    """Return the midpoint of a joint range."""
    return (lower + upper) / 2.0


def _clamp(value: float, lower: float, upper: float) -> float:
    return max(lower, min(upper, value))


def _template_provenance(template_name: str) -> Provenance:
    return Provenance(
        source_type=ProvenanceType.GENERATED,
        source_uri=f"template://{template_name}",
        generator="robomotion.templates",
        confidence=1.0,
        notes=f"Generated from {template_name} motion template",
    )


def arm_lift_template(
    rig: Any,
    *,
    duration_seconds: float = 3.0,
    lift_amount: float = 0.6,
    hold_seconds: float = 0.5,
) -> Motion:
    """Lift the arm up and hold, then lower back down.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    duration_seconds : float
        Total motion duration.
    lift_amount : float
        How much to lift, as a fraction of the elbow's upward range (0–1).
    hold_seconds : float
        How long to hold at the top.
    """
    info = _discover_arm_joints(rig)
    prov = _template_provenance("arm_lift")

    # Start from current (zero/home) position
    start_positions = {name: 0.0 for name in info.all_revolute}

    # Target: lift the arm by bending elbow and adjusting shoulder
    target_positions = dict(start_positions)
    if info.elbow_joint:
        lo, hi = info.joint_limits[info.elbow_joint]
        range_size = hi - lo
        target_positions[info.elbow_joint] = _clamp(
            lo + range_size * lift_amount, lo, hi
        )
    if info.shoulder_joint and info.shoulder_joint != info.elbow_joint:
        lo, hi = info.joint_limits[info.shoulder_joint]
        range_size = hi - lo
        # Slight shoulder lift to complement elbow motion
        target_positions[info.shoulder_joint] = _clamp(
            _mid_position(lo, hi) + range_size * 0.1 * lift_amount, lo, hi
        )

    # Time allocation: lift + hold + lower
    move_time = max(0.3, (duration_seconds - hold_seconds) / 2.0)
    actual_hold = max(0.0, duration_seconds - 2 * move_time)

    segments = [
        MoveSegment(
            duration_seconds=move_time,
            target_positions=target_positions,
            interpolation="smooth",
            blend_time_seconds=move_time * 0.1,
            provenance=prov,
        ),
    ]
    if actual_hold > 0.01:
        segments.append(
            HoldSegment(
                duration_seconds=actual_hold,
                positions=target_positions,
                provenance=prov,
            )
        )
    segments.append(
        MoveSegment(
            duration_seconds=move_time,
            target_positions=start_positions,
            interpolation="smooth",
            blend_time_seconds=move_time * 0.1,
            provenance=prov,
        )
    )

    return Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=duration_seconds,
        segments=segments,
        provenance=prov,
    )


def wave_template(
    rig: Any,
    *,
    duration_seconds: float = 3.0,
    wave_count: float = 2.0,
    amplitude: float = 0.3,
) -> Motion:
    """Wave the end-effector side to side.

    Uses a cycle segment on the base/shoulder joint to create a waving
    motion around a center pose.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    duration_seconds : float
        Total motion duration.
    wave_count : float
        Number of full wave cycles.
    amplitude : float
        Wave amplitude as a fraction of the joint range.
    """
    info = _discover_arm_joints(rig)
    prov = _template_provenance("wave")

    # Start with a "ready" pose: elbow slightly bent
    ready_positions = {name: 0.0 for name in info.all_revolute}
    if info.elbow_joint:
        lo, hi = info.joint_limits[info.elbow_joint]
        ready_positions[info.elbow_joint] = _clamp(
            lo + (hi - lo) * 0.4, lo, hi
        )

    # Raise to ready pose first
    prep_time = min(0.8, duration_seconds * 0.2)
    wave_time = duration_seconds - prep_time

    # Amplitudes per joint (clamped to stay within limits around ready pose)
    amplitudes: dict[str, float] = {}
    wave_joint = info.base_joint or info.shoulder_joint
    if wave_joint:
        lo, hi = info.joint_limits[wave_joint]
        center = ready_positions[wave_joint]
        max_amp = min(center - lo, hi - center)
        requested_amp = (hi - lo) * amplitude
        amplitudes[wave_joint] = min(requested_amp, max_amp * 0.95)

    segments = [
        MoveSegment(
            duration_seconds=prep_time,
            target_positions=ready_positions,
            interpolation="smooth",
            blend_time_seconds=prep_time * 0.1,
            provenance=prov,
        ),
        CycleSegment(
            duration_seconds=wave_time,
            center_positions=ready_positions,
            amplitudes=amplitudes,
            cycles=wave_count,
            phase_rad=0.0,
            provenance=prov,
        ),
    ]

    return Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=duration_seconds,
        segments=segments,
        provenance=prov,
    )


def joint_showcase_template(
    rig: Any,
    *,
    duration_seconds: float = 5.0,
    travel_amount: float = 0.7,
    hold_per_joint: float = 0.3,
) -> Motion:
    """Sequentially move each joint through its range to showcase motion.

    Each revolute joint moves from its zero position to an extreme and back,
    one at a time, so viewers can clearly see each joint's axis and range.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    duration_seconds : float
        Total motion duration.
    travel_amount : float
        How far to move each joint as fraction of its range (0–1).
    hold_per_joint : float
        Hold time at each extreme, in seconds.
    """
    info = _discover_arm_joints(rig)
    prov = _template_provenance("joint_showcase")

    n_joints = len(info.all_revolute)
    if n_joints == 0:
        return Motion(
            kind=MotionKind.STATIC,
            duration_seconds=duration_seconds,
            provenance=prov,
        )

    # Time per joint: move to extreme + hold + move back
    total_hold = hold_per_joint * n_joints
    move_time_per_joint = max(0.2, (duration_seconds - total_hold) / (2 * n_joints))

    segments = []
    current_positions = {name: 0.0 for name in info.all_revolute}

    for joint_name in info.all_revolute:
        lo, hi = info.joint_limits[joint_name]
        # Move to the positive extreme
        target = _clamp(lo + (hi - lo) * (0.5 + travel_amount * 0.5), lo, hi)
        target_positions = dict(current_positions)
        target_positions[joint_name] = target

        segments.append(
            MoveSegment(
                duration_seconds=move_time_per_joint,
                target_positions=target_positions,
                interpolation="smooth",
                blend_time_seconds=move_time_per_joint * 0.1,
                provenance=prov,
            )
        )
        if hold_per_joint > 0.01:
            segments.append(
                HoldSegment(
                    duration_seconds=hold_per_joint,
                    positions=target_positions,
                    provenance=prov,
                )
            )

        # Move back to zero
        back_positions = dict(target_positions)
        back_positions[joint_name] = 0.0
        segments.append(
            MoveSegment(
                duration_seconds=move_time_per_joint,
                target_positions=back_positions,
                interpolation="smooth",
                blend_time_seconds=move_time_per_joint * 0.1,
                provenance=prov,
            )
        )
        current_positions = back_positions

    return Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=duration_seconds,
        segments=segments,
        provenance=prov,
    )


def swing_template(
    rig: Any,
    *,
    duration_seconds: float = 4.0,
    swing_count: float = 1.5,
    swing_amount: float = 0.8,
) -> Motion:
    """Swing the entire arm back and forth smoothly.

    Similar to wave but larger amplitude, slower, and involving the whole arm.
    Good for product showcase where you want to show the full reach.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    duration_seconds : float
        Total motion duration.
    swing_count : float
        Number of full swing cycles.
    swing_amount : float
        Swing amplitude as fraction of joint range.
    """
    info = _discover_arm_joints(rig)
    prov = _template_provenance("swing")

    # Start at a slight reach-out pose
    center_positions = {name: 0.0 for name in info.all_revolute}
    if info.elbow_joint:
        lo, hi = info.joint_limits[info.elbow_joint]
        center_positions[info.elbow_joint] = _clamp(
            lo + (hi - lo) * 0.3, lo, hi
        )

    amplitudes: dict[str, float] = {}
    for joint_name in info.all_revolute:
        lo, hi = info.joint_limits[joint_name]
        center = center_positions[joint_name]
        max_amp = min(center - lo, hi - center)
        requested_amp = (hi - lo) * swing_amount * 0.5
        amplitudes[joint_name] = min(requested_amp, max_amp * 0.95)

    # Phase offsets so joints move in a coordinated way
    # (base leads, elbow follows slightly)
    phase_offsets = {}
    for i, joint_name in enumerate(info.all_revolute):
        phase_offsets[joint_name] = i * 0.1  # small stagger

    # Build start position (negative extreme of the cycle)
    # Clamp to joint limits
    start_positions = dict(center_positions)
    for name in info.all_revolute:
        amp = amplitudes.get(name, 0.0)
        lo, hi = info.joint_limits[name]
        start_positions[name] = _clamp(center_positions[name] - amp, lo, hi)

    prep_time = min(1.0, duration_seconds * 0.15)
    swing_time = duration_seconds - prep_time

    segments = [
        MoveSegment(
            duration_seconds=prep_time,
            target_positions=start_positions,
            interpolation="smooth",
            blend_time_seconds=prep_time * 0.1,
            provenance=prov,
        ),
        CycleSegment(
            duration_seconds=swing_time,
            center_positions=center_positions,
            amplitudes=amplitudes,
            cycles=swing_count,
            phase_rad=-1.5708,  # start at negative extreme
            provenance=prov,
        ),
    ]

    return Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=duration_seconds,
        segments=segments,
        provenance=prov,
    )


def turntable_template(
    rig: Any,
    *,
    duration_seconds: float = 5.0,
    rotations: float = 1.0,
    arm_extend: float = 0.5,
) -> Motion:
    """Rotate the base continuously while the arm holds a pose.

    Classic "turntable" product showcase: the arm extends to a fixed pose
    and the base rotates smoothly.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    duration_seconds : float
        Total motion duration.
    rotations : float
        Number of full rotations.
    arm_extend : float
        How far to extend the arm (0 = folded, 1 = fully extended).
    """
    info = _discover_arm_joints(rig)
    prov = _template_provenance("turntable")

    # Use base joint if available, otherwise use shoulder (for 2-DOF arms)
    rotation_joint = info.base_joint or info.shoulder_joint

    # Move to initial arm pose (exclude rotation joint from the arm pose)
    arm_positions = {name: 0.0 for name in info.all_revolute}
    if info.elbow_joint:
        lo, hi = info.joint_limits[info.elbow_joint]
        arm_positions[info.elbow_joint] = _clamp(
            lo + (hi - lo) * arm_extend * 0.5, lo, hi
        )
    # Only set shoulder position if it's not the rotation joint
    if (
        info.shoulder_joint
        and info.shoulder_joint != info.elbow_joint
        and info.shoulder_joint != rotation_joint
    ):
        lo, hi = info.joint_limits[info.shoulder_joint]
        arm_positions[info.shoulder_joint] = _clamp(
            lo + (hi - lo) * 0.3, lo, hi
        )

    # Ramp-up time + steady rotation + ramp-down
    ramp_time = min(1.0, duration_seconds * 0.15)
    steady_time = duration_seconds - 2 * ramp_time

    segments = []

    # Move to initial arm pose
    segments.append(
        MoveSegment(
            duration_seconds=ramp_time,
            target_positions=arm_positions,
            interpolation="smooth",
            blend_time_seconds=ramp_time * 0.1,
            provenance=prov,
        )
    )

    # Add rotation via cycle on the rotation joint
    if rotation_joint and steady_time > 0.01:
        lo, hi = info.joint_limits[rotation_joint]
        total_range = hi - lo
        # Clamp rotations to what's physically possible
        max_rotations = total_range / (2 * 3.14159)
        actual_rotations = min(rotations, max_rotations * 0.8)
        if actual_rotations < 0.1:
            actual_rotations = 0.1

        center = _mid_position(lo, hi)
        amp = total_range * actual_rotations * 0.5
        cycle_positions = dict(arm_positions)
        cycle_positions[rotation_joint] = center
        cycle_amplitudes = {rotation_joint: amp}

        segments.append(
            CycleSegment(
                duration_seconds=steady_time,
                center_positions=cycle_positions,
                amplitudes=cycle_amplitudes,
                cycles=actual_rotations,
                phase_rad=-1.5708,
                provenance=prov,
            )
        )

    # Move back to home
    home_positions = {name: 0.0 for name in info.all_revolute}
    segments.append(
        MoveSegment(
            duration_seconds=ramp_time,
            target_positions=home_positions,
            interpolation="smooth",
            blend_time_seconds=ramp_time * 0.1,
            provenance=prov,
        )
    )

    return Motion(
        kind=MotionKind.SEGMENTS,
        duration_seconds=duration_seconds,
        segments=segments,
        provenance=prov,
    )


# Registry of all built-in templates
_TEMPLATES: dict[str, callable] = {
    TemplateName.ARM_LIFT.value: arm_lift_template,
    TemplateName.WAVE.value: wave_template,
    TemplateName.JOINT_SHOWCASE.value: joint_showcase_template,
    TemplateName.SWING.value: swing_template,
    TemplateName.TURNTABLE.value: turntable_template,
}


def list_templates() -> list[str]:
    """Return names of all available motion templates."""
    return list(_TEMPLATES.keys())


def apply_template(
    template_name: str,
    rig: Any,
    *,
    duration_seconds: float = 4.0,
    **kwargs: Any,
) -> Motion:
    """Apply a named motion template to a rig.

    Parameters
    ----------
    template_name : str
        Name of the template (from :func:`list_templates`).
    rig : RigIR
        The robot rig.
    duration_seconds : float
        Total motion duration.
    **kwargs
        Additional template-specific parameters.

    Returns
    -------
    Motion
        The generated motion.

    Raises
    ------
    ValueError
        If the template name is not recognized.
    """
    if template_name not in _TEMPLATES:
        available = ", ".join(sorted(_TEMPLATES.keys()))
        raise ValueError(
            f"Unknown template {template_name!r}. Available: {available}"
        )
    return _TEMPLATES[template_name](
        rig, duration_seconds=duration_seconds, **kwargs
    )


__all__ = [
    "TemplateName",
    "apply_template",
    "arm_lift_template",
    "joint_showcase_template",
    "list_templates",
    "swing_template",
    "turntable_template",
    "wave_template",
]

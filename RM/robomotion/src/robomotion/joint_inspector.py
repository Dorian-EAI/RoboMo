"""Joint inspection and validation tools (FR-04).

Provides tools for inspecting and validating robot joint properties:
- Source, axis, origin, limits, and type for each joint
- Health checks: limit sanity, axis normalization, zero-position safety
- Range-of-motion verification
- Human-readable inspection reports

Per PRD FR-04: visual corrections are allowed but must remain marked as
estimated and must not enter simulation compilation.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from .models import JointType, ProvenanceType, RigIR


@dataclass
class JointInfo:
    """Detailed information about a single joint."""

    name: str
    joint_type: JointType
    parent_link: str
    child_link: str
    origin_xyz: tuple[float, float, float]
    origin_rpy: tuple[float, float, float]
    axis: tuple[float, float, float]
    axis_normalized: bool
    lower_limit: float | None
    upper_limit: float | None
    velocity_limit: float | None
    effort_limit: float | None
    source_type: str
    source_confidence: float | None
    is_movable: bool
    range_of_motion: float | None
    """Total range (upper - lower) for revolute/prismatic joints."""
    mid_position: float | None
    """Midpoint of the joint range."""
    issues: list[str] = field(default_factory=list)
    """List of identified issues/warnings."""


@dataclass
class JointInspectionReport:
    """Complete joint inspection result."""

    total_joints: int
    movable_joints: int
    fixed_joints: int
    joint_info: list[JointInfo]
    issues: list[str]
    """Top-level issues."""
    warnings: list[str]
    """Non-blocking warnings."""
    passed: bool
    """Whether all critical checks passed."""
    source_summary: dict[str, int]
    """Count of joints per source type."""

    @property
    def movable_joint_names(self) -> list[str]:
        return [j.name for j in self.joint_info if j.is_movable]

    @property
    def has_issues(self) -> bool:
        return len(self.issues) > 0 or any(j.issues for j in self.joint_info)


def _joint_type_str(joint_type: JointType) -> str:
    return joint_type.value if hasattr(joint_type, "value") else str(joint_type)


def _is_movable(joint_type: JointType) -> bool:
    t = _joint_type_str(joint_type).lower()
    return t not in ("fixed", "floating", "planar")


def _get_provenance(joint: Any) -> tuple[str, float | None]:
    """Extract source type and confidence from a joint's provenance."""
    prov = getattr(joint, "provenance", None)
    if prov is None:
        return "unknown", None
    st = getattr(prov, "source_type", None)
    source_type = st.value if hasattr(st, "value") else str(st)
    confidence = getattr(prov, "confidence", None)
    return source_type, confidence


def _check_axis_normalized(axis: tuple[float, float, float]) -> bool:
    """Check if the rotation axis is a unit vector."""
    norm = math.sqrt(sum(a * a for a in axis))
    return abs(norm - 1.0) < 1e-6


def _check_limits_sane(
    lower: float | None,
    upper: float | None,
    joint_type: JointType,
) -> list[str]:
    """Check joint limits for sanity.

    Returns list of issue descriptions.
    """
    issues: list[str] = []
    t = _joint_type_str(joint_type).lower()

    if t in ("revolute", "continuous", "prismatic"):
        if lower is None and upper is None:
            if t != "continuous":
                issues.append("no limits defined for non-continuous joint")
        elif lower is not None and upper is not None:
            if lower > upper:
                issues.append(f"lower limit ({lower}) > upper limit ({upper})")
            if abs(upper - lower) < 1e-9:
                issues.append(f"zero range (upper == lower == {upper})")
            if t == "revolute" and (upper - lower) > 4 * math.pi:
                issues.append(
                    f"unusually large range ({math.degrees(upper - lower):.0f}°) — "
                    "may indicate unit error (deg vs rad)"
                )
            if t == "prismatic" and (upper - lower) > 10.0:
                issues.append(
                    f"unusually large prismatic range ({upper - lower:.2f}m) — "
                    "may indicate unit error"
                )

    return issues


def _check_zero_position_safe(
    lower: float | None,
    upper: float | None,
    joint_type: JointType,
) -> str | None:
    """Check if zero position is within limits.

    Returns warning string if zero is near or outside limits, None otherwise.
    """
    t = _joint_type_str(joint_type).lower()
    if t not in ("revolute", "prismatic"):
        return None
    if lower is None or upper is None:
        return None

    if 0.0 < lower:
        return f"zero position below lower limit by {lower:.4f}"
    if 0.0 > upper:
        return f"zero position above upper limit by {-upper:.4f}"

    # Check if zero is close to limit (within 5% of range)
    rng = upper - lower
    if rng > 0:
        margin = min(0.0 - lower, upper - 0.0) / rng
        if margin < 0.05:
            return f"zero position very close to limit (margin: {margin*100:.1f}% of range)"

    return None


def inspect_joint(joint: Any) -> JointInfo:
    """Inspect a single joint and return detailed info."""
    issues: list[str] = []

    name = getattr(joint, "name", "unknown")
    joint_type = getattr(joint, "joint_type", JointType.FIXED)
    parent = getattr(joint, "parent", "unknown")
    child = getattr(joint, "child", "unknown")

    # Origin
    origin = getattr(joint, "origin", None)
    if origin is not None:
        xyz = tuple(getattr(origin, "xyz", (0.0, 0.0, 0.0)))
        rpy = tuple(getattr(origin, "rpy", (0.0, 0.0, 0.0)))
    else:
        xyz = (0.0, 0.0, 0.0)
        rpy = (0.0, 0.0, 0.0)

    # Axis
    axis = tuple(getattr(joint, "axis", (0.0, 0.0, 1.0)))
    axis_normalized = _check_axis_normalized(axis)
    if not axis_normalized:
        issues.append(f"axis not normalized: norm={np.linalg.norm(axis):.6f}")

    # Limits
    limit = getattr(joint, "limit", None)
    lower = None
    upper = None
    vel_limit = None
    effort_limit = None

    if limit is not None:
        lower = float(getattr(limit, "lower", 0.0))
        upper = float(getattr(limit, "upper", 0.0))
        vel_limit = float(getattr(limit, "velocity", 0.0)) or None
        effort_limit = float(getattr(limit, "effort", 0.0)) or None

    # Limit sanity check
    limit_issues = _check_limits_sane(lower, upper, joint_type)
    issues.extend(limit_issues)

    # Zero position check
    zero_issue = _check_zero_position_safe(lower, upper, joint_type)
    if zero_issue:
        issues.append(zero_issue)

    # Source
    source_type, confidence = _get_provenance(joint)

    # Movable
    movable = _is_movable(joint_type)

    # Range
    rom = None
    mid = None
    if movable and lower is not None and upper is not None:
        rom = upper - lower
        mid = (lower + upper) / 2.0

    return JointInfo(
        name=name,
        joint_type=joint_type,
        parent_link=parent,
        child_link=child,
        origin_xyz=xyz,
        origin_rpy=rpy,
        axis=axis,
        axis_normalized=axis_normalized,
        lower_limit=lower,
        upper_limit=upper,
        velocity_limit=vel_limit,
        effort_limit=effort_limit,
        source_type=source_type,
        source_confidence=confidence,
        is_movable=movable,
        range_of_motion=rom,
        mid_position=mid,
        issues=issues,
    )


def inspect_rig(rig: Any) -> JointInspectionReport:
    """Inspect all joints in a rig and produce a full report.

    Parameters
    ----------
    rig : RigIR
        The robot rig to inspect.

    Returns
    -------
    JointInspectionReport
        Complete inspection result with per-joint details and overall status.
    """
    joint_info: list[JointInfo] = []
    issues: list[str] = []
    warnings: list[str] = []
    source_counts: dict[str, int] = {}

    joints = getattr(rig, "joints", [])

    for joint in joints:
        info = inspect_joint(joint)
        joint_info.append(info)

        # Source counting
        source_counts[info.source_type] = source_counts.get(info.source_type, 0) + 1

        # Escalate per-joint issues to top-level if critical
        for issue in info.issues:
            if "not normalized" in issue or "lower limit > upper" in issue:
                issues.append(f"{info.name}: {issue}")

    # Counts
    movable = sum(1 for j in joint_info if j.is_movable)
    fixed = sum(1 for j in joint_info if not j.is_movable)
    total = len(joint_info)

    # Top-level checks
    if total == 0:
        issues.append("rig has no joints")

    if movable == 0:
        warnings.append("rig has no movable joints")

    # Check for mixed source types
    if len(source_counts) > 1:
        source_str = ", ".join(f"{k}: {v}" for k, v in source_counts.items())
        warnings.append(f"mixed joint sources: {source_str}")

    # Check for low-confidence sources
    low_conf = [
        j.name for j in joint_info
        if j.source_confidence is not None and j.source_confidence < 0.5
    ]
    if low_conf:
        warnings.append(
            f"{len(low_conf)} joint(s) have low source confidence (< 0.5): "
            + ", ".join(low_conf)
        )

    passed = len(issues) == 0

    return JointInspectionReport(
        total_joints=total,
        movable_joints=movable,
        fixed_joints=fixed,
        joint_info=joint_info,
        issues=issues,
        warnings=warnings,
        passed=passed,
        source_summary=source_counts,
    )


def format_joint_report(report: JointInspectionReport) -> str:
    """Format a JointInspectionReport as a human-readable text report."""
    lines = [
        "=" * 60,
        "  Joint Inspection Report",
        "=" * 60,
        f"  Total joints:    {report.total_joints}",
        f"  Movable:         {report.movable_joints}",
        f"  Fixed:           {report.fixed_joints}",
        f"  Status:          {'PASS' if report.passed else 'ISSUES FOUND'}",
        "",
        "  Source summary:",
    ]

    for source, count in sorted(report.source_summary.items()):
        lines.append(f"    {source}: {count}")

    if report.issues:
        lines.append("")
        lines.append("  CRITICAL ISSUES:")
        for issue in report.issues:
            lines.append(f"    ✗ {issue}")

    if report.warnings:
        lines.append("")
        lines.append("  Warnings:")
        for warning in report.warnings:
            lines.append(f"    ⚠ {warning}")

    lines.append("")
    lines.append("  Joint details:")
    lines.append("-" * 60)

    for j in report.joint_info:
        type_str = _joint_type_str(j.joint_type)
        lines.append("")
        lines.append(f"  [{j.name}] ({type_str})")
        lines.append(f"    Parent → Child:  {j.parent_link} → {j.child_link}")
        lines.append(f"    Origin XYZ:      {j.origin_xyz}")
        lines.append(f"    Origin RPY:      {j.origin_rpy}")
        if j.is_movable:
            lines.append(f"    Axis:            {j.axis} (normalized: {j.axis_normalized})")
            if j.lower_limit is not None or j.upper_limit is not None:
                lo = f"{j.lower_limit:.4f}" if j.lower_limit is not None else "  -∞  "
                hi = f"{j.upper_limit:.4f}" if j.upper_limit is not None else "  +∞  "
                lines.append(f"    Limits:          [{lo}, {hi}]")
                if j.range_of_motion is not None:
                    if type_str == "revolute":
                        lines.append(
                            f"    Range:           {j.range_of_motion:.4f} rad "
                            f"({math.degrees(j.range_of_motion):.1f}°)"
                        )
                    else:
                        lines.append(f"    Range:           {j.range_of_motion:.4f}")
                if j.mid_position is not None:
                    lines.append(f"    Mid position:    {j.mid_position:.4f}")
            if j.velocity_limit is not None:
                lines.append(f"    Velocity limit:  {j.velocity_limit:.4f}")
            if j.effort_limit is not None:
                lines.append(f"    Effort limit:    {j.effort_limit:.4f}")
        lines.append(f"    Source:          {j.source_type}")
        if j.source_confidence is not None:
            lines.append(f"    Confidence:      {j.source_confidence:.2f}")
        if j.issues:
            lines.append(f"    Issues:          {len(j.issues)}")
            for issue in j.issues:
                lines.append(f"      ! {issue}")

    lines.append("")
    lines.append("=" * 60)
    return "\n".join(lines)


def validate_joint_positions(
    rig: Any,
    positions: dict[str, float],
    *,
    tolerance: float = 1e-6,
) -> tuple[bool, list[str]]:
    """Validate that joint positions are within limits.

    Parameters
    ----------
    rig : RigIR
        The robot rig.
    positions : dict[str, float]
        Joint name → position value.
    tolerance : float
        Allowable overshoot beyond limits (for numerical noise).

    Returns
    -------
    tuple[bool, list[str]]
        (all_valid, list_of_violation_messages)
    """
    violations: list[str] = []
    joint_map = {j.name: j for j in getattr(rig, "joints", [])}

    for name, value in positions.items():
        joint = joint_map.get(name)
        if joint is None:
            violations.append(f"joint {name!r} not found in rig")
            continue

        limit = getattr(joint, "limit", None)
        if limit is None:
            continue

        jtype = _joint_type_str(getattr(joint, "joint_type", JointType.FIXED)).lower()
        if jtype in ("fixed", "continuous", "floating"):
            continue

        lower = float(getattr(limit, "lower", 0.0))
        upper = float(getattr(limit, "upper", 0.0))

        if value < lower - tolerance:
            violations.append(
                f"{name}: position {value:.6f} below lower limit {lower:.6f} "
                f"(by {lower - value:.6f})"
            )
        elif value > upper + tolerance:
            violations.append(
                f"{name}: position {value:.6f} above upper limit {upper:.6f} "
                f"(by {value - upper:.6f})"
            )

    return len(violations) == 0, violations


__all__ = [
    "JointInfo",
    "JointInspectionReport",
    "format_joint_report",
    "inspect_joint",
    "inspect_rig",
    "validate_joint_positions",
]

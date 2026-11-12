"""End-to-end prompt-to-scene planner.

Ties together intent parsing, motion templates, and camera planning to turn
a single natural language prompt into a complete :class:`BuildRequest` ready
for the deterministic compiler pipeline.

This is the user-facing entry point that implements the PRD flow:
"用户输入一句话 → 系统生成 SceneSpec → 低清预演 → 质检 → 输出"

Note: this module is about *intent* planning (turning a prompt into a
structured motion+shot request).  For trajectory-level obstacle avoidance
planning, see :mod:`robomotion.planning`.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .intent import BuildRequest
from .intent_parser import ParseResult, parse_intent
from .models import (
    Motion,
    MotionKind,
    Provenance,
    ProvenanceType,
    RigIR,
    Shot,
    ShotKind,
)
from .templates import apply_template


@dataclass
class PlanResult:
    """Result of end-to-end prompt planning."""

    request: BuildRequest
    parse_result: ParseResult
    template_used: str | None
    camera_style: str | None
    duration_seconds: float
    warnings: list[str]
    """Non-blocking warnings about the plan."""


def _build_shot(
    style_hint: str | None,
    duration_seconds: float,
    focal_length: float | None,
    provenance: Provenance,
) -> Shot:
    """Build a Shot from style hints and duration."""
    import math

    common: dict[str, Any] = {
        "duration_seconds": duration_seconds,
        "target_xyz_m": (0.0, 0.0, 0.65),
        "focal_length_mm": focal_length or 50.0,
        "provenance": provenance,
    }

    style = (style_hint or "static").lower()

    if style in ("orbit", "环绕"):
        return Shot(
            kind=ShotKind.ORBIT,
            orbit_radius_m=2.5,
            azimuth_rad=-0.75,
            elevation_rad=0.3,
            orbit_sweep_rad=math.pi / 2.0,
            **common,
        )
    if style in ("dolly", "推拉"):
        return Shot(
            kind=ShotKind.DOLLY,
            start_position_m=(2.8, -2.8, 1.8),
            end_position_m=(1.6, -1.6, 1.25),
            **common,
        )
    if style in ("truck", "横移"):
        return Shot(
            kind=ShotKind.TRUCK,
            start_position_m=(-2.0, -2.5, 1.5),
            end_position_m=(2.0, -2.5, 1.5),
            **common,
        )
    if style in ("crane", "升降"):
        return Shot(
            kind=ShotKind.CRANE,
            start_position_m=(2.4, -2.4, 0.9),
            end_position_m=(2.4, -2.4, 2.1),
            **common,
        )
    if style in ("follow", "跟随"):
        return Shot(
            kind=ShotKind.DOLLY,
            start_position_m=(3.0, -2.0, 1.5),
            end_position_m=(1.8, -1.2, 1.2),
            **common,
        )

    # Default: static
    return Shot(
        kind=ShotKind.STATIC,
        position_m=(2.4, -2.4, 1.6),
        **common,
    )


def _extract_focal_from_constraints(constraints: list[str]) -> float | None:
    """Extract focal length from constraint strings."""
    for c in constraints:
        if c.startswith("focal_length_mm="):
            try:
                return float(c.split("=", 1)[1])
            except (ValueError, IndexError):
                pass
    return None


def plan_prompt_full(
    prompt: str,
    rig: Any,
    *,
    default_duration: float = 4.0,
    fps: float = 30.0,
    seed: int = 0,
    reference_image_uri: str | None = None,
) -> PlanResult:
    """Plan a complete :class:`BuildRequest` from a natural language prompt.

    This is a higher-level alternative to :func:`robomotion.intent.plan_prompt`
    that supports action templates (wave, lift, turntable, etc.) and richer
    natural language understanding, not just explicit joint assignments.

    Parameters
    ----------
    prompt : str
        Natural language description of the desired motion and camera.
        Examples:
        - ``"机械臂挥手打招呼，镜头环绕，3秒"``
        - ``"lift the arm up, orbit camera, 5 seconds"``
        - ``"转台旋转展示，广角镜头"``
    rig : RigIR
        The robot rig to plan for (used to adapt templates).
    default_duration : float
        Fallback duration in seconds if none is detected.
    fps : float
        Target frame rate.
    seed : int
        Random seed for reproducibility.
    reference_image_uri : str, optional
        URI of a reference image for appearance guidance.

    Returns
    -------
    PlanResult
        Contains the BuildRequest plus parse metadata and warnings.
    """
    warnings: list[str] = []

    # Step 1: Parse intent from natural language
    parse_result = parse_intent(prompt, default_duration=default_duration)
    duration = parse_result.duration_hint or default_duration

    # Step 2: Build motion from template or fall back to static
    provenance = Provenance(
        source_type=ProvenanceType.INFERRED,
        source_uri="internal://prompt_planner/plan_prompt_full",
        generator="robomotion-rule-planner",
        confidence=parse_result.confidence,
    )

    motion: Motion
    template_used = parse_result.template_hint

    if template_used:
        try:
            template_motion = apply_template(
                template_used, rig, duration_seconds=duration
            )
            # Copy provenance to segments
            updated_segments = [
                seg.model_copy(update={"provenance": provenance})
                for seg in template_motion.segments
            ]
            motion = template_motion.model_copy(
                update={
                    "provenance": provenance,
                    "segments": updated_segments,
                }
            )
        except Exception as e:
            warnings.append(
                f"Template {template_used!r} failed: {e}; falling back to static pose"
            )
            motion = Motion(
                kind=MotionKind.STATIC,
                duration_seconds=duration,
                provenance=provenance,
            )
            template_used = None
    else:
        # No template detected — use static pose
        motion = Motion(
            kind=MotionKind.STATIC,
            duration_seconds=duration,
            provenance=provenance,
        )
        if not parse_result.matched_keywords:
            warnings.append(
                "No action template detected; robot will hold default pose. "
                "Try keywords like 'wave', 'lift', 'turntable', 'swing'."
            )

    # Step 3: Build camera shot
    focal_length = _extract_focal_from_constraints(parse_result.intent.constraints)
    shot = _build_shot(
        style_hint=parse_result.style_hint,
        duration_seconds=duration,
        focal_length=focal_length,
        provenance=provenance,
    )

    # Step 4: Assemble BuildRequest
    constraints = list(parse_result.intent.constraints)
    if template_used:
        constraints.append(f"template={template_used}")
    if parse_result.style_hint:
        constraints.append(f"shot_style={parse_result.style_hint}")

    request = BuildRequest(
        prompt=prompt,
        language=parse_result.intent.language,
        fps=fps,
        motion=motion,
        shot=shot,
        seed=seed,
        reference_image_uri=reference_image_uri,
        constraints=constraints,
        metadata={
            "planner": "full_rule_planner",
            "parse_confidence": parse_result.confidence,
            "matched_keywords": parse_result.matched_keywords,
        },
    )

    return PlanResult(
        request=request,
        parse_result=parse_result,
        template_used=template_used,
        camera_style=parse_result.style_hint,
        duration_seconds=duration,
        warnings=warnings,
    )


def plan_summary(plan: PlanResult) -> str:
    """Format a PlanResult as a human-readable summary."""
    lines = [
        "=" * 50,
        "  Motion Plan Summary",
        "=" * 50,
        f"  Prompt:     {plan.request.prompt}",
        f"  Language:   {plan.request.language}",
        f"  Duration:   {plan.duration_seconds:.2f}s",
        f"  FPS:        {plan.request.fps}",
        f"  Template:   {plan.template_used or '(none - static pose)'}",
        f"  Camera:     {plan.camera_style or 'static'}",
        f"  Confidence: {plan.parse_result.confidence:.2f}",
    ]

    if plan.parse_result.matched_keywords:
        lines.append("  Keywords:")
        for kw in plan.parse_result.matched_keywords:
            lines.append(f"    - {kw}")

    lines.append(f"  Motion kind: {plan.request.motion.kind.value}")
    if plan.request.motion.segments:
        lines.append(f"  Segments: {len(plan.request.motion.segments)}")
        for i, seg in enumerate(plan.request.motion.segments):
            lines.append(
                f"    [{i}] {type(seg).__name__}: {seg.duration_seconds:.2f}s"
            )

    if plan.warnings:
        lines.append("")
        lines.append("  Warnings:")
        for w in plan.warnings:
            lines.append(f"    ! {w}")

    lines.append("=" * 50)
    return "\n".join(lines)


__all__ = [
    "PlanResult",
    "plan_prompt_full",
    "plan_summary",
]

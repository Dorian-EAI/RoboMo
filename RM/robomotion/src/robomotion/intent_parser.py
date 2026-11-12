"""Natural language intent parsing for motion generation.

Rule-based parser that extracts structured intent parameters from natural
language prompts.  Supports Chinese and English keywords for common motion
templates, camera styles, and duration specifications.

This is a lightweight deterministic parser — for production use with complex
prompts, pair it with an LLM that outputs structured JSON matching the same
Intent schema.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from .models import Intent, Provenance, ProvenanceType
from .templates import list_templates


@dataclass
class ParseResult:
    """Result of intent parsing."""

    intent: Intent
    """Structured intent object."""
    template_hint: str | None = None
    """Detected motion template name, if any."""
    style_hint: str | None = None
    """Detected camera/style hint, if any."""
    duration_hint: float | None = None
    """Detected duration in seconds, if any."""
    confidence: float = 0.0
    """Parsing confidence (0.0 to 1.0)."""
    matched_keywords: list[str] = None
    """Keywords that contributed to the parse."""

    def __post_init__(self):
        if self.matched_keywords is None:
            self.matched_keywords = []


# Template keyword mappings: template_name -> list of keyword patterns (zh + en)
_TEMPLATE_KEYWORDS: dict[str, list[str]] = {
    "arm_lift": [
        "抬臂", "举起", "抬起", "抬起来", "举起来",
        "lift", "raise", "arm lift", "pick up",
    ],
    "wave": [
        "挥手", "招手", "摇摆", "摆手", "打招呼",
        "wave", "hello", "hi", "greet", "waving",
    ],
    "joint_showcase": [
        "关节展示", "展示关节", "活动关节", "关节活动", "逐个展示",
        "showcase", "joint demo", "demonstrate joints", "joint by joint",
    ],
    "swing": [
        "摆动", "摇摆", "挥动", "来回摆", "晃动",
        "swing", "sway", "rock back and forth", "oscillate",
    ],
    "turntable": [
        "转台", "旋转展示", "转盘", "360度", "360°", "旋转一周",
        "turntable", "rotate", "spin", "360", "full rotation",
    ],
}

# Camera / style keywords
_STYLE_KEYWORDS: dict[str, list[str]] = {
    "orbit": [
        "环绕", "绕着", "环视", "轨道", "旋转镜头",
        "orbit", "circular", "around", "360 view", "orbiting",
    ],
    "static": [
        "固定", "静止", "不动", "定镜", "固定镜头",
        "static", "fixed", "stationary", "still", "locked off",
    ],
    "dolly": [
        "推进", "拉远", "推拉", "前后移动", "推拉镜头",
        "dolly", "zoom", "push in", "pull out", "dolly in", "dolly out",
    ],
    "truck": [
        "横移", "平移", "左右移动", "横移镜头", "平移镜头",
        "truck", "pan", "side move", "lateral", "tracking left", "tracking right",
    ],
    "crane": [
        "升降", "上下移动", "升降镜头", "俯拍", "仰拍",
        "crane", "boom", "vertical move", "rise", "descend",
    ],
    "follow": [
        "跟随", "追踪", "跟着", "跟随镜头",
        "follow", "track", "chase", "following",
    ],
}

# Duration patterns
_DURATION_PATTERNS: list[tuple[re.Pattern, float]] = [
    # Chinese patterns
    (re.compile(r"(\d+(?:\.\d+)?)\s*秒"), 1.0),
    (re.compile(r"(\d+(?:\.\d+)?)\s*秒钟"), 1.0),
    (re.compile(r"(\d+(?:\.\d+)?)\s*分钟"), 60.0),
    (re.compile(r"半分钟"), 30.0),
    (re.compile(r"1分钟"), 60.0),
    # English patterns
    (re.compile(r"(\d+(?:\.\d+)?)\s*sec"), 1.0),
    (re.compile(r"(\d+(?:\.\d+)?)\s*second"), 1.0),
    (re.compile(r"(\d+(?:\.\d+)?)\s*min"), 60.0),
    (re.compile(r"(\d+(?:\.\d+)?)\s*minute"), 60.0),
    (re.compile(r"half.*(?:sec|second)"), 0.5),
]

# Focal length / lens keywords
_LENS_KEYWORDS: dict[str, float] = {
    "广角": 24.0,
    "wide": 24.0,
    "wide angle": 24.0,
    "标准": 50.0,
    "standard": 50.0,
    "normal": 50.0,
    "长焦": 85.0,
    "tele": 85.0,
    "telephoto": 85.0,
}

# Action / subject extraction
_ACTION_INDICATORS = [
    "做一个", "来一个", "做个", "来个",
    "make a", "do a", "perform a", "generate a",
]


def _match_keywords(text: str, keywords: dict[str, list[str]]) -> list[tuple[str, float]]:
    """Match keyword patterns against text.

    Returns list of (category, score) sorted by score descending.
    """
    text_lower = text.lower()
    scores: dict[str, float] = {}

    for category, patterns in keywords.items():
        best_score = 0.0
        for pattern in patterns:
            pattern_lower = pattern.lower()
            if pattern_lower in text_lower:
                # Score based on how specific the match is (longer = more specific)
                score = min(1.0, len(pattern) / 10.0)
                best_score = max(best_score, score)
        if best_score > 0:
            scores[category] = best_score

    return sorted(scores.items(), key=lambda x: x[1], reverse=True)


def _extract_duration(text: str) -> float | None:
    """Extract duration in seconds from text."""
    text_lower = text.lower()
    for pattern, multiplier in _DURATION_PATTERNS:
        match = pattern.search(text_lower)
        if match:
            try:
                if match.groups():
                    value = float(match.group(1))
                else:
                    value = 1.0
                return value * multiplier
            except (ValueError, IndexError):
                continue
    return None


def _extract_focal_length(text: str) -> float | None:
    """Extract focal length from text (explicit mm or keyword)."""
    # Check for explicit mm value
    mm_match = re.search(r"(\d+(?:\.\d+)?)\s*mm", text, re.IGNORECASE)
    if mm_match:
        return float(mm_match.group(1))

    # Check for keyword hints
    text_lower = text.lower()
    for keyword, focal in _LENS_KEYWORDS.items():
        if keyword in text_lower:
            return focal

    return None


def _extract_subject(text: str) -> str | None:
    """Try to extract the subject/topic of the request."""
    # Simple heuristic: first noun phrase after action indicators
    text_lower = text.lower()
    for indicator in _ACTION_INDICATORS:
        idx = text_lower.find(indicator)
        if idx >= 0:
            remainder = text[idx + len(indicator):].strip()
            # Take first phrase (up to comma, period, or conjunction)
            end = len(remainder)
            for sep in ["，", "。", "、", ",", ".", " and ", "然后", "再"]:
                sep_idx = remainder.find(sep)
                if sep_idx >= 0 and sep_idx < end:
                    end = sep_idx
            subject = remainder[:end].strip()
            if subject:
                return subject
    return None


def parse_intent(
    prompt: str,
    *,
    language: str | None = None,
    default_duration: float = 4.0,
) -> ParseResult:
    """Parse a natural language prompt into structured intent.

    Parameters
    ----------
    prompt : str
        Natural language prompt (Chinese or English).
    language : str, optional
        Language code hint.  If None, auto-detected from character set.
    default_duration : float
        Default duration in seconds if none is detected.

    Returns
    -------
    ParseResult
        Structured result with intent, template hint, and confidence.
    """
    if not prompt or not prompt.strip():
        intent = Intent(
            prompt="empty",
            language=language or "zh-CN",
            provenance=Provenance(
                source_type=ProvenanceType.INFERRED,
                source_uri="internal://intent_parser",
                confidence=0.0,
            ),
        )
        return ParseResult(intent=intent, confidence=0.0)

    # Auto-detect language
    if language is None:
        # Count Chinese characters
        zh_chars = sum(1 for c in prompt if "\u4e00" <= c <= "\u9fff")
        if zh_chars > len(prompt) * 0.2:
            language = "zh-CN"
        else:
            language = "en"

    matched: list[str] = []
    confidence = 0.0

    # Template detection
    template_matches = _match_keywords(prompt, _TEMPLATE_KEYWORDS)
    template_hint = None
    if template_matches:
        template_hint, template_score = template_matches[0]
        confidence += template_score * 0.4
        matched.append(f"template:{template_hint}")

    # Style / camera detection
    style_matches = _match_keywords(prompt, _STYLE_KEYWORDS)
    style_hint = None
    if style_matches:
        style_hint, style_score = style_matches[0]
        confidence += style_score * 0.2
        matched.append(f"style:{style_hint}")

    # Duration detection
    duration = _extract_duration(prompt)
    if duration is not None:
        confidence += 0.2
        matched.append(f"duration:{duration}s")
    else:
        duration = default_duration

    # Focal length detection
    focal_length = _extract_focal_length(prompt)
    if focal_length is not None:
        confidence += 0.1
        matched.append(f"focal:{focal_length}mm")

    # Subject extraction
    subject = _extract_subject(prompt)
    if subject:
        matched.append(f"subject:{subject}")

    # Cap confidence
    confidence = min(1.0, confidence + 0.1)  # base 0.1 for having any content

    # Build Intent
    constraints: list[str] = []
    if focal_length is not None:
        constraints.append(f"focal_length_mm={focal_length}")
    if style_hint is not None:
        constraints.append(f"shot_style={style_hint}")

    intent = Intent(
        prompt=prompt.strip(),
        language=language,
        subject=subject,
        action=template_hint,
        constraints=constraints,
        provenance=Provenance(
            source_type=ProvenanceType.INFERRED,
            source_uri="internal://intent_parser",
            confidence=confidence,
        ),
    )

    return ParseResult(
        intent=intent,
        template_hint=template_hint,
        style_hint=style_hint,
        duration_hint=duration,
        confidence=round(confidence, 3),
        matched_keywords=matched,
    )


def suggest_template(prompt: str) -> str | None:
    """Quick check: which template (if any) matches the prompt.

    Convenience wrapper for the common case of just wanting to know
    which template to use.
    """
    result = parse_intent(prompt)
    return result.template_hint


def list_template_keywords() -> dict[str, list[str]]:
    """Return all registered template keywords (for documentation/debugging)."""
    return {k: list(v) for k, v in _TEMPLATE_KEYWORDS.items()}


__all__ = [
    "ParseResult",
    "list_template_keywords",
    "parse_intent",
    "suggest_template",
]

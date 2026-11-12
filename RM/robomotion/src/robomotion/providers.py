"""Replaceable model-provider boundaries.

Phase 0 deliberately ships without a network model dependency. Production VLM,
image-to-3D, and video-refinement integrations implement these protocols while
the deterministic core continues to consume and emit versioned IR objects.
"""

from __future__ import annotations

from typing import Any, Protocol


class IntentProvider(Protocol):
    """Turn user language and project context into schema-valid intent data."""

    def parse(self, prompt: str, context: dict[str, Any]) -> dict[str, Any]: ...


class ImageTo3DProvider(Protocol):
    """Generate visual-only 3D candidates; never authoritative kinematics."""

    def generate(self, image_uri: str, *, seed: int) -> list[dict[str, Any]]: ...


class VideoRefinerProvider(Protocol):
    """Refine a deterministic render while preserving its GuidePack contract."""

    def refine(self, guide_pack_uri: str, reference_uris: list[str]) -> dict[str, Any]: ...


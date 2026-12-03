"""Replaceable model-provider boundaries.

The deterministic core does not require a network model. Optional providers, such
as the durable visual-only Meshy Image-to-3D job, live behind these protocols and
never become authoritative kinematics or physics.
"""

from __future__ import annotations

from typing import Any, Protocol


class IntentProvider(Protocol):
    """Turn user language and project context into schema-valid intent data."""

    def parse(self, prompt: str, context: dict[str, Any]) -> dict[str, Any]: ...


class ImageTo3DProvider(Protocol):
    """Durable visual-only jobs; never authoritative kinematics or physics."""

    def submit(self, *, image_path: str, asset_id: str, state_path: str) -> dict[str, Any]: ...

    def resume(
        self, state_path: str, *, once: bool = True, expected_output: str | None = None
    ) -> dict[str, Any]: ...

    def stop_waiting(self, state_path: str) -> dict[str, Any]: ...

    def delete_remote(self, state_path: str) -> dict[str, Any]: ...


class VideoRefinerProvider(Protocol):
    """Refine a deterministic render while preserving its GuidePack contract."""

    def refine(self, guide_pack_uri: str, reference_uris: list[str]) -> dict[str, Any]: ...

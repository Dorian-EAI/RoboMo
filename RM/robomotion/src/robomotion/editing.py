"""SceneSpec editing with field locking and patch support.

Implements FR-11 from the PRD: structured locked fields must remain 100%
unchanged when applying local modifications.

Key concepts:
- **Lock paths**: Dot-notation paths identifying fields that cannot be changed
  (e.g. ``"motion.segments.0.target_positions"``, ``"shot.focal_length_mm"``).
- **Patches**: Partial updates represented as nested dicts that are merged
  into the SceneSpec, skipping any locked paths.
- **Diff**: Comparison of two SceneSpecs that reports exactly which fields
  changed, for audit and version tracking.
"""

from __future__ import annotations

import copy
import json
from dataclasses import dataclass
from typing import Any

from .models import (
    Motion,
    MoveSegment,
    Provenance,
    ProvenanceType,
    SceneSpec,
    Shot,
)
from .utils import canonical_json, sha256_bytes


@dataclass(frozen=True)
class EditResult:
    """Result of a patch application."""

    scene: SceneSpec
    applied: list[str]
    """Paths that were successfully updated."""
    skipped: list[str]
    """Paths that were skipped due to locks."""
    errors: list[str]
    """Paths that failed validation."""


def _set_by_path(obj: Any, path: str, value: Any) -> bool:
    """Set a value on a dict/list structure by dot-notation path.

    Returns True if the value was set, False if the path doesn't exist.
    """
    parts = path.split(".")
    current = obj
    for i, part in enumerate(parts[:-1]):
        if isinstance(current, dict):
            if part not in current:
                return False
            current = current[part]
        elif isinstance(current, list):
            try:
                idx = int(part)
            except ValueError:
                return False
            if idx < 0 or idx >= len(current):
                return False
            current = current[idx]
        else:
            return False

    last = parts[-1]
    if isinstance(current, dict):
        if last not in current:
            return False
        current[last] = value
        return True
    elif isinstance(current, list):
        try:
            idx = int(last)
        except ValueError:
            return False
        if idx < 0 or idx >= len(current):
            return False
        current[idx] = value
        return True
    return False


def _get_by_path(obj: Any, path: str) -> Any:
    """Get a value from a dict/list structure by dot-notation path."""
    parts = path.split(".")
    current = obj
    for part in parts:
        if isinstance(current, dict):
            if part not in current:
                return None
            current = current[part]
        elif isinstance(current, list):
            try:
                idx = int(part)
            except ValueError:
                return None
            if idx < 0 or idx >= len(current):
                return None
            current = current[idx]
        else:
            return None
    return current


def _is_locked(path: str, locks: set[str]) -> bool:
    """Check if a path is covered by any lock.

    A lock on ``"motion"`` locks everything under ``motion.*``.
    A lock on ``"motion.segments.0"`` locks that specific segment.
    """
    for lock in locks:
        if path == lock or path.startswith(lock + "."):
            return True
    return False


def _walk_dict(obj: Any, prefix: str = "") -> list[str]:
    """Return all leaf paths in a nested dict/list structure."""
    paths = []
    if isinstance(obj, dict):
        for key, value in obj.items():
            child_path = f"{prefix}.{key}" if prefix else key
            if isinstance(value, (dict, list)):
                paths.extend(_walk_dict(value, child_path))
            else:
                paths.append(child_path)
    elif isinstance(obj, list):
        for i, value in enumerate(obj):
            child_path = f"{prefix}.{i}" if prefix else str(i)
            if isinstance(value, (dict, list)):
                paths.extend(_walk_dict(value, child_path))
            else:
                paths.append(child_path)
    return paths


def _to_dict(scene: SceneSpec) -> dict[str, Any]:
    """Convert SceneSpec to a plain dict for path-based manipulation."""
    return scene.model_dump(mode="json")


def _from_dict(data: dict[str, Any]) -> SceneSpec:
    """Rebuild a SceneSpec from a dict."""
    return SceneSpec.model_validate(data)


def _patch_dict(
    target: dict[str, Any],
    patch: dict[str, Any],
    locks: set[str],
    prefix: str = "",
) -> tuple[list[str], list[str]]:
    """Recursively merge a patch into target, respecting locks.

    Returns (applied_paths, skipped_paths).
    """
    applied = []
    skipped = []

    for key, value in patch.items():
        path = f"{prefix}.{key}" if prefix else key

        if _is_locked(path, locks):
            skipped.append(path)
            continue

        if isinstance(value, dict) and isinstance(target.get(key), dict):
            # Recurse into nested dict
            sub_applied, sub_skipped = _patch_dict(
                target[key], value, locks, path
            )
            applied.extend(sub_applied)
            skipped.extend(sub_skipped)
        elif isinstance(value, list) and isinstance(target.get(key), list):
            # For lists, apply element-wise if patch items are dicts
            for i, item in enumerate(value):
                item_path = f"{path}.{i}"
                if _is_locked(item_path, locks):
                    skipped.append(item_path)
                    continue
                if i >= len(target[key]):
                    skipped.append(f"{item_path} (out of range)")
                    continue
                if isinstance(item, dict) and isinstance(target[key][i], dict):
                    sub_applied, sub_skipped = _patch_dict(
                        target[key][i], item, locks, item_path
                    )
                    applied.extend(sub_applied)
                    skipped.extend(sub_skipped)
                else:
                    target[key][i] = item
                    applied.append(item_path)
        else:
            # Scalar or type-changing update
            if key in target:
                target[key] = value
                applied.append(path)
            else:
                skipped.append(f"{path} (field not found)")

    return applied, skipped


def patch_scene_spec(
    scene: SceneSpec,
    patch: dict[str, Any],
    locks: set[str] | list[str] | None = None,
    *,
    edit_reason: str | None = None,
) -> EditResult:
    """Apply a partial update to a SceneSpec, respecting locked fields.

    Parameters
    ----------
    scene : SceneSpec
        The original scene specification.
    patch : dict
        Nested dict of fields to update.  Only the specified fields are
        changed; everything else stays the same.
    locks : set[str] | list[str] | None
        Paths that must not be modified.  Uses dot notation:
        ``"motion"`` locks all motion fields,
        ``"motion.segments.0"`` locks the first segment,
        ``"shot.focal_length_mm"`` locks a specific value.
    edit_reason : str, optional
        Reason for the edit, recorded in the provenance metadata.

    Returns
    -------
    EditResult
        Contains the updated scene and lists of applied/skipped/error paths.
    """
    if locks is None:
        lock_set: set[str] = set()
    elif isinstance(locks, list):
        lock_set = set(locks)
    else:
        lock_set = locks

    # Convert to dict for manipulation
    data = _to_dict(scene)

    # Apply patch
    applied, skipped = _patch_dict(data, patch, lock_set)

    errors: list[str] = []

    # Try to rebuild as SceneSpec
    try:
        new_scene = _from_dict(data)
    except Exception as e:
        errors.append(f"Validation failed: {e}")
        return EditResult(scene=scene, applied=[], skipped=skipped, errors=errors)

    # Update provenance
    prov_dict = new_scene.provenance.model_dump(mode="python")
    prov_dict["source_type"] = ProvenanceType.GENERATED.value
    if edit_reason:
        notes = prov_dict.get("notes", "") or ""
        prov_dict["notes"] = f"{notes}; edited: {edit_reason}" if notes else f"edited: {edit_reason}"
    # Use model_copy to update provenance
    new_scene = new_scene.model_copy(
        update={"provenance": Provenance.model_validate(prov_dict)}
    )

    return EditResult(scene=new_scene, applied=applied, skipped=skipped, errors=errors)


def diff_scene_specs(
    old: SceneSpec,
    new: SceneSpec,
) -> dict[str, tuple[Any, Any]]:
    """Compare two SceneSpecs and return changed leaf paths.

    Returns a dict mapping changed path -> (old_value, new_value).
    Only scalar leaf values are compared, not nested structures.
    """
    old_dict = _to_dict(old)
    new_dict = _to_dict(new)

    old_paths = set(_walk_dict(old_dict))
    new_paths = set(_walk_dict(new_dict))
    all_paths = old_paths | new_paths

    changes: dict[str, tuple[Any, Any]] = {}
    for path in sorted(all_paths):
        old_val = _get_by_path(old_dict, path)
        new_val = _get_by_path(new_dict, path)
        if old_val != new_val:
            changes[path] = (old_val, new_val)

    return changes


class SceneEditor:
    """High-level SceneSpec editor with undo history and lock management.

    Provides a stateful interface for editing a SceneSpec with:
    - Field locking
    - Undo/redo history
    - Change tracking
    """

    def __init__(self, scene: SceneSpec):
        self._current = scene
        self._locks: set[str] = set()
        self._history: list[SceneSpec] = []
        self._redo_stack: list[SceneSpec] = []
        self._history.append(scene)

    @property
    def scene(self) -> SceneSpec:
        """The current SceneSpec."""
        return self._current

    @property
    def locks(self) -> set[str]:
        """Currently locked paths."""
        return set(self._locks)

    def lock(self, *paths: str) -> None:
        """Add paths to the lock set."""
        for path in paths:
            self._locks.add(path)

    def unlock(self, *paths: str) -> None:
        """Remove paths from the lock set."""
        for path in paths:
            self._locks.discard(path)

    def apply_patch(
        self, patch: dict[str, Any], *, reason: str | None = None
    ) -> EditResult:
        """Apply a patch and push to history.

        Returns the edit result.  If validation fails, no history entry
        is added.
        """
        result = patch_scene_spec(
            self._current, patch, self._locks, edit_reason=reason
        )
        if result.errors:
            return result

        self._history.append(result.scene)
        self._redo_stack.clear()
        self._current = result.scene
        return result

    def can_undo(self) -> bool:
        """Whether undo is available."""
        return len(self._history) > 1

    def can_redo(self) -> bool:
        """Whether redo is available."""
        return len(self._redo_stack) > 0

    def undo(self) -> bool:
        """Undo the last edit.  Returns True if successful."""
        if not self.can_undo():
            return False
        self._redo_stack.append(self._history.pop())
        self._current = self._history[-1]
        return True

    def redo(self) -> bool:
        """Redo the last undone edit.  Returns True if successful."""
        if not self.can_redo():
            return False
        scene = self._redo_stack.pop()
        self._history.append(scene)
        self._current = scene
        return True

    def changes_since(self, version_index: int) -> dict[str, tuple[Any, Any]]:
        """Get all changes since a specific history version.

        Parameters
        ----------
        version_index : int
            Index into the history (0 = initial state).

        Returns
        -------
        dict[str, tuple[Any, Any]]
            Map of changed path -> (old_value, new_value).
        """
        if version_index < 0 or version_index >= len(self._history):
            raise ValueError(f"Invalid version index: {version_index}")
        return diff_scene_specs(self._history[version_index], self._current)

    @property
    def version_count(self) -> int:
        """Number of history versions (including initial state)."""
        return len(self._history)


# Helper functions for common edits

def set_joint_target(
    scene: SceneSpec,
    segment_index: int,
    joint_name: str,
    value: float,
    *,
    locks: set[str] | None = None,
) -> EditResult:
    """Set a specific joint target in a move segment.

    Convenience wrapper for common joint edits.
    """
    patch = {
        "motion": {
            "segments": [
                {"target_positions": {joint_name: value}}
                if i == segment_index else {}
                for i in range(len(scene.motion.segments))
            ]
        }
    }
    return patch_scene_spec(scene, patch, locks, edit_reason=f"set {joint_name} = {value}")


def set_focal_length(
    scene: SceneSpec,
    focal_length_mm: float,
    *,
    locks: set[str] | None = None,
) -> EditResult:
    """Set the camera focal length."""
    patch = {"shot": {"focal_length_mm": focal_length_mm}}
    return patch_scene_spec(
        scene, patch, locks, edit_reason=f"set focal_length = {focal_length_mm}mm"
    )


def set_duration(
    scene: SceneSpec,
    duration_seconds: float,
    *,
    locks: set[str] | None = None,
) -> EditResult:
    """Set the total scene duration."""
    patch = {"duration_seconds": duration_seconds}
    return patch_scene_spec(
        scene, patch, locks, edit_reason=f"set duration = {duration_seconds}s"
    )


__all__ = [
    "EditResult",
    "SceneEditor",
    "diff_scene_specs",
    "patch_scene_spec",
    "set_duration",
    "set_focal_length",
    "set_joint_target",
]

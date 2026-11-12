"""Safe, deterministic URDF parsing.

This module intentionally parses URDF rather than evaluating xacro.  DTDs and
entity declarations are rejected before ``xml.etree`` sees the payload, and no
network or package resolver is invoked.  Mesh filenames are preserved as data.
"""

from __future__ import annotations

import hashlib
import math
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from .errors import InputValidationError
from .models import (
    AssetIR,
    EffortUnit,
    GeometryKind,
    Joint,
    JointLimit,
    JointMimic,
    JointType,
    Link,
    Origin,
    ParsedURDF,
    PositionUnit,
    Provenance,
    ProvenanceType,
    RigIR,
    VelocityUnit,
    VisualGeometry,
)

MAX_URDF_BYTES = 8 * 1024 * 1024
MAX_XML_ELEMENTS = 100_000
_XACRO_MARKERS = (b"xacro:", b"xmlns:xacro", b"wiki/xacro")


def parse_urdf(
    source: str | Path | bytes,
    *,
    asset_id: str | None = None,
) -> ParsedURDF:
    """Parse a URDF path, XML string, or XML bytes into :class:`ParsedURDF`.

    ``str`` values beginning with ``<`` are treated as XML.  Other strings and
    :class:`Path` values are treated as filesystem paths.  A ``.xacro`` path or
    xacro element is rejected; the parser never executes macros or substitutions.
    """

    if isinstance(source, bytes):
        return _parse_payload(source, source_uri="memory://urdf", asset_id=asset_id)

    if isinstance(source, Path):
        return _parse_path(source, asset_id=asset_id)

    if not isinstance(source, str):
        raise TypeError("source must be str, pathlib.Path, or bytes")
    if source.lstrip().startswith("<"):
        return parse_urdf_text(source, asset_id=asset_id)
    return _parse_path(Path(source), asset_id=asset_id)


def parse_urdf_text(
    xml_text: str,
    *,
    source_uri: str = "memory://urdf",
    asset_id: str | None = None,
) -> ParsedURDF:
    """Parse a Unicode URDF document without resolving any external resource."""

    if not isinstance(xml_text, str):
        raise TypeError("xml_text must be str")
    return _parse_payload(xml_text.encode("utf-8"), source_uri=source_uri, asset_id=asset_id)


def _parse_path(path: Path, *, asset_id: str | None) -> ParsedURDF:
    if path.suffix.lower() == ".xacro":
        raise InputValidationError("xacro files are not executed; provide an expanded .urdf file")
    try:
        resolved = path.expanduser().resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise InputValidationError(f"cannot read URDF path {path!s}: {exc}") from exc
    if not resolved.is_file():
        raise InputValidationError(f"URDF source is not a file: {resolved}")
    try:
        size = resolved.stat().st_size
        if size > MAX_URDF_BYTES:
            raise InputValidationError(f"URDF exceeds the {MAX_URDF_BYTES}-byte parser limit")
        payload = resolved.read_bytes()
    except OSError as exc:
        raise InputValidationError(f"cannot read URDF path {resolved}: {exc}") from exc
    return _parse_payload(payload, source_uri=resolved.as_uri(), asset_id=asset_id)


def _parse_payload(payload: bytes, *, source_uri: str, asset_id: str | None) -> ParsedURDF:
    if not payload:
        raise InputValidationError("URDF payload is empty")
    if len(payload) > MAX_URDF_BYTES:
        raise InputValidationError(f"URDF exceeds the {MAX_URDF_BYTES}-byte parser limit")
    if b"\x00" in payload:
        raise InputValidationError("URDF input must use a NUL-free UTF-8-compatible encoding")
    lowered = payload.lower()
    if re.search(rb"<!\s*(?:doctype|entity)\b", lowered):
        raise InputValidationError("DTD and entity declarations are forbidden in URDF input")
    if any(marker in lowered for marker in _XACRO_MARKERS):
        raise InputValidationError("xacro input is not executed; provide an expanded URDF")

    try:
        root = ET.fromstring(payload)
    except ET.ParseError as exc:
        raise InputValidationError(f"invalid URDF XML: {exc}") from exc

    elements = list(root.iter())
    if len(elements) > MAX_XML_ELEMENTS:
        raise InputValidationError(f"URDF contains more than {MAX_XML_ELEMENTS} XML elements")
    if _local_name(root.tag) != "robot":
        raise InputValidationError("URDF root element must be <robot>")
    if any(_namespace(element.tag) for element in elements):
        namespaces = {_namespace(element.tag) for element in elements if _namespace(element.tag)}
        if any("xacro" in namespace.lower() for namespace in namespaces):
            raise InputValidationError("xacro elements are forbidden; provide expanded URDF")

    digest = hashlib.sha256(payload).hexdigest()
    provenance = Provenance(
        source_type=ProvenanceType.AUTHORITATIVE,
        source_uri=source_uri,
        source_hash=f"sha256:{digest}",
        generator="robomotion.urdf.parse_urdf",
    )

    try:
        robot_name = _required_attribute(root, "name", "robot")
        resolved_asset_id = asset_id or f"{_slug(robot_name)}-{digest[:12]}"
        global_materials = _parse_global_materials(root)
        links = [
            _parse_link(element, provenance, global_materials)
            for element in root
            if _local_name(element.tag) == "link"
        ]
        joints = [
            _parse_joint(element, provenance)
            for element in root
            if _local_name(element.tag) == "joint"
        ]
        if not links:
            raise InputValidationError("URDF must contain at least one <link>")

        child_links = {joint.child for joint in joints}
        root_link_names = [link.name for link in links if link.name not in child_links]
        mesh_uris = list(
            dict.fromkeys(
                geometry.mesh_uri
                for link in links
                for geometry in (*link.visuals, *link.collisions)
                if geometry.mesh_uri is not None
            )
        )
        asset = AssetIR(
            asset_id=resolved_asset_id,
            name=robot_name,
            source_uri=source_uri,
            source_sha256=digest,
            mesh_uris=mesh_uris,
            provenance=provenance,
            metadata={"robot_name": robot_name},
        )
        rig = RigIR(
            rig_id=f"{resolved_asset_id}:rig",
            asset_id=resolved_asset_id,
            robot_name=robot_name,
            links=links,
            joints=joints,
            root_link_names=root_link_names,
            provenance=provenance,
        )
        return ParsedURDF(asset=asset, rig=rig)
    except InputValidationError:
        raise
    except (ValidationError, ValueError, KeyError) as exc:
        raise InputValidationError(f"invalid URDF semantics: {exc}") from exc


def _parse_link(
    element: ET.Element,
    provenance: Provenance,
    global_materials: dict[str, tuple[float, float, float, float]],
) -> Link:
    name = _required_attribute(element, "name", "link")
    visuals = [
        _parse_geometry_container(child, provenance, global_materials, allow_material=True)
        for child in element
        if _local_name(child.tag) == "visual"
    ]
    collisions = [
        _parse_geometry_container(child, provenance, global_materials, allow_material=False)
        for child in element
        if _local_name(child.tag) == "collision"
    ]
    return Link(name=name, visuals=visuals, collisions=collisions, provenance=provenance)


def _parse_geometry_container(
    element: ET.Element,
    provenance: Provenance,
    global_materials: dict[str, tuple[float, float, float, float]],
    *,
    allow_material: bool,
) -> VisualGeometry:
    element_name = _local_name(element.tag)
    geometry_element = _single_child(element, "geometry", required=True)
    assert geometry_element is not None
    shapes = [
        child
        for child in geometry_element
        if _local_name(child.tag) in {item.value for item in GeometryKind}
    ]
    if len(shapes) != 1:
        raise InputValidationError(
            f"<{element_name}><geometry> must contain exactly one supported shape"
        )
    shape = shapes[0]
    kind = GeometryKind(_local_name(shape.tag))
    values: dict[str, Any] = {
        "name": element.get("name"),
        "kind": kind,
        "origin": _parse_origin(_single_child(element, "origin"), provenance),
        "provenance": provenance,
    }
    if kind == GeometryKind.MESH:
        values["mesh_uri"] = _required_attribute(shape, "filename", "mesh")
        values["mesh_scale"] = _parse_vector_attribute(
            shape, "scale", default=(1.0, 1.0, 1.0), context="mesh"
        )
    elif kind == GeometryKind.BOX:
        values["box_size_m"] = _parse_vector_attribute(shape, "size", context="box")
    elif kind == GeometryKind.CYLINDER:
        values["cylinder_radius_m"] = _parse_float_attribute(shape, "radius", "cylinder")
        values["cylinder_length_m"] = _parse_float_attribute(shape, "length", "cylinder")
    elif kind == GeometryKind.SPHERE:
        values["sphere_radius_m"] = _parse_float_attribute(shape, "radius", "sphere")

    if allow_material:
        material = _single_child(element, "material")
        if material is not None:
            values["material_name"] = material.get("name")
            color = _single_child(material, "color")
            if color is not None:
                values["rgba"] = _parse_n_vector_attribute(color, "rgba", 4, "color")
            elif values["material_name"] in global_materials:
                values["rgba"] = global_materials[values["material_name"]]
    return VisualGeometry(**values)


def _parse_joint(element: ET.Element, provenance: Provenance) -> Joint:
    name = _required_attribute(element, "name", "joint")
    raw_type = _required_attribute(element, "type", f"joint {name!r}")
    try:
        joint_type = JointType(raw_type)
    except ValueError as exc:
        raise InputValidationError(f"joint {name!r} has unsupported type {raw_type!r}") from exc

    parent_element = _single_child(element, "parent", required=True)
    child_element = _single_child(element, "child", required=True)
    assert parent_element is not None and child_element is not None
    parent = _required_attribute(parent_element, "link", f"joint {name!r} parent")
    child = _required_attribute(child_element, "link", f"joint {name!r} child")
    axis_element = _single_child(element, "axis")
    axis = (
        _parse_vector_attribute(axis_element, "xyz", context=f"joint {name!r} axis")
        if axis_element is not None
        else (1.0, 0.0, 0.0)
    )
    limit_element = _single_child(element, "limit")
    limit = _parse_joint_limit(limit_element, joint_type, name, provenance)
    mimic_element = _single_child(element, "mimic")
    mimic = None
    if mimic_element is not None:
        mimic = JointMimic(
            joint=_required_attribute(mimic_element, "joint", f"joint {name!r} mimic"),
            multiplier=_parse_float_attribute(
                mimic_element, "multiplier", f"joint {name!r} mimic", default=1.0
            ),
            offset=_parse_float_attribute(
                mimic_element, "offset", f"joint {name!r} mimic", default=0.0
            ),
            provenance=provenance,
        )
    return Joint(
        name=name,
        joint_type=joint_type,
        parent=parent,
        child=child,
        origin=_parse_origin(_single_child(element, "origin"), provenance),
        axis=axis,
        limit=limit,
        mimic=mimic,
        provenance=provenance,
    )


def _parse_joint_limit(
    element: ET.Element | None,
    joint_type: JointType,
    joint_name: str,
    provenance: Provenance,
) -> JointLimit | None:
    requires_limit = joint_type in {JointType.REVOLUTE, JointType.PRISMATIC}
    if element is None:
        if requires_limit:
            raise InputValidationError(f"joint {joint_name!r} requires a <limit> element")
        return None

    position_unit = PositionUnit.METER if joint_type == JointType.PRISMATIC else PositionUnit.RADIAN
    velocity_unit = (
        VelocityUnit.METER_PER_SECOND
        if joint_type == JointType.PRISMATIC
        else VelocityUnit.RADIAN_PER_SECOND
    )
    effort_unit = (
        EffortUnit.NEWTON if joint_type == JointType.PRISMATIC else EffortUnit.NEWTON_METER
    )
    lower = _optional_float_attribute(element, "lower", f"joint {joint_name!r} limit")
    upper = _optional_float_attribute(element, "upper", f"joint {joint_name!r} limit")
    if requires_limit and (lower is None or upper is None):
        raise InputValidationError(f"joint {joint_name!r} requires lower and upper limit values")
    if joint_type == JointType.CONTINUOUS and (lower is not None or upper is not None):
        raise InputValidationError(f"continuous joint {joint_name!r} cannot be bounded")
    return JointLimit(
        lower=lower,
        upper=upper,
        effort=_optional_float_attribute(element, "effort", f"joint {joint_name!r} limit"),
        velocity=_optional_float_attribute(element, "velocity", f"joint {joint_name!r} limit"),
        acceleration=_optional_float_attribute(
            element, "acceleration", f"joint {joint_name!r} limit"
        ),
        jerk=_optional_float_attribute(element, "jerk", f"joint {joint_name!r} limit"),
        position_unit=position_unit,
        velocity_unit=velocity_unit,
        effort_unit=effort_unit,
        acceleration_unit=("m/s^2" if position_unit == PositionUnit.METER else "rad/s^2"),
        jerk_unit="m/s^3" if position_unit == PositionUnit.METER else "rad/s^3",
        provenance=provenance,
    )


def _parse_origin(element: ET.Element | None, provenance: Provenance) -> Origin:
    if element is None:
        return Origin(provenance=provenance)
    return Origin(
        xyz_m=_parse_vector_attribute(element, "xyz", default=(0.0, 0.0, 0.0), context="origin"),
        rpy_rad=_parse_vector_attribute(element, "rpy", default=(0.0, 0.0, 0.0), context="origin"),
        provenance=provenance,
    )


def _parse_global_materials(root: ET.Element) -> dict[str, tuple[float, float, float, float]]:
    result: dict[str, tuple[float, float, float, float]] = {}
    for material in root:
        if _local_name(material.tag) != "material":
            continue
        name = material.get("name")
        color = _single_child(material, "color")
        if name and color is not None:
            result[name] = _parse_n_vector_attribute(color, "rgba", 4, "material color")
    return result


def _single_child(
    element: ET.Element,
    tag: str,
    *,
    required: bool = False,
) -> ET.Element | None:
    children = [child for child in element if _local_name(child.tag) == tag]
    if len(children) > 1:
        raise InputValidationError(
            f"<{_local_name(element.tag)}> contains multiple <{tag}> elements"
        )
    if required and not children:
        raise InputValidationError(f"<{_local_name(element.tag)}> is missing required <{tag}>")
    return children[0] if children else None


def _parse_vector_attribute(
    element: ET.Element,
    attribute: str,
    *,
    context: str,
    default: tuple[float, float, float] | None = None,
) -> tuple[float, float, float]:
    value = element.get(attribute)
    if value is None:
        if default is not None:
            return default
        raise InputValidationError(f"<{context}> is missing required {attribute!r}")
    return _parse_n_vector(value, 3, f"{context}.{attribute}")  # type: ignore[return-value]


def _parse_n_vector_attribute(
    element: ET.Element,
    attribute: str,
    size: int,
    context: str,
) -> tuple[float, ...]:
    value = element.get(attribute)
    if value is None:
        raise InputValidationError(f"<{context}> is missing required {attribute!r}")
    return _parse_n_vector(value, size, f"{context}.{attribute}")


def _parse_n_vector(value: str, size: int, context: str) -> tuple[float, ...]:
    parts = value.split()
    if len(parts) != size:
        raise InputValidationError(f"{context} must contain exactly {size} numbers")
    try:
        numbers = tuple(float(part) for part in parts)
    except ValueError as exc:
        raise InputValidationError(f"{context} contains a non-numeric value") from exc
    if not all(math.isfinite(number) for number in numbers):
        raise InputValidationError(f"{context} values must be finite")
    return numbers


def _parse_float_attribute(
    element: ET.Element,
    attribute: str,
    context: str,
    *,
    default: float | None = None,
) -> float:
    value = _optional_float_attribute(element, attribute, context)
    if value is None:
        if default is not None:
            return default
        raise InputValidationError(f"<{context}> is missing required {attribute!r}")
    return value


def _optional_float_attribute(
    element: ET.Element,
    attribute: str,
    context: str,
) -> float | None:
    raw = element.get(attribute)
    if raw is None:
        return None
    try:
        value = float(raw)
    except ValueError as exc:
        raise InputValidationError(f"{context}.{attribute} must be numeric") from exc
    if not math.isfinite(value):
        raise InputValidationError(f"{context}.{attribute} must be finite")
    return value


def _required_attribute(element: ET.Element, attribute: str, context: str) -> str:
    value = element.get(attribute)
    if value is None or not value.strip():
        raise InputValidationError(f"<{context}> is missing required {attribute!r}")
    return value.strip()


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _namespace(tag: str) -> str:
    if tag.startswith("{") and "}" in tag:
        return tag[1:].split("}", 1)[0]
    return ""


def _slug(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.casefold()).strip("-")
    return slug or "robot"


__all__ = ["MAX_URDF_BYTES", "ParsedURDF", "parse_urdf", "parse_urdf_text"]

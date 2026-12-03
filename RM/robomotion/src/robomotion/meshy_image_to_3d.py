"""Durable, visual-only Meshy v1 image-to-3D jobs.

The provider persists request fingerprints and provider task IDs, never API keys or
signed download URLs. Successful models are downloaded and validated immediately.
"""

from __future__ import annotations

import argparse
import base64
import copy
import hashlib
import ipaddress
import json
import math
import os
import socket
import struct
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

JOB_SCHEMA = "robomo.meshy-image-to-3d-job/1.0"
ACTIVE_STATES = {
    "submitting",
    "pending",
    "running",
    "download_pending",
    "validating",
    "create_unknown",
    "remote_still_running",
    "delete_pending",
    "delete_failed",
    "abandoned_locally",
}
TERMINAL_STATES = {"succeeded", "failed", "remote_expired", "deleted"}
DELETE_BLOCKED_STATES = {"delete_pending", "delete_failed", "remote_still_running"}
COMPONENT_FORMATS = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
TYPE_WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


@dataclass
class HTTPResponse:
    status: int
    headers: dict[str, str]
    body: bytes


Transport = Callable[[str, str, dict[str, str], bytes | None, float], HTTPResponse]


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _json_bytes(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def _save_state(path: Path, state: dict[str, Any]) -> None:
    state["updatedAt"] = _utcnow().isoformat()
    _atomic_write(
        path, json.dumps(state, ensure_ascii=False, sort_keys=True, indent=2).encode() + b"\n"
    )


def _save_new_state(path: Path, state: dict[str, Any]) -> None:
    state["updatedAt"] = _utcnow().isoformat()
    payload = json.dumps(state, ensure_ascii=False, sort_keys=True, indent=2).encode() + b"\n"
    try:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError as error:
        raise ValueError("job state already exists; use resume") from error
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(payload)
        stream.flush()
        os.fsync(stream.fileno())


def load_state(path: Path) -> dict[str, Any]:
    state = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(state, dict) or state.get("schema") != JOB_SCHEMA:
        raise ValueError(f"unsupported job state: {path}")
    if state.get("status") not in ACTIVE_STATES | TERMINAL_STATES:
        raise ValueError(f"invalid job status: {path}")
    return state


def _image_data_uri(path: Path) -> tuple[str, str]:
    data = path.read_bytes()
    if not data:
        raise ValueError("reference image is empty")
    mime = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
    suffix = path.suffix.lower()
    if suffix not in mime:
        raise ValueError("reference image must be PNG, JPEG, or WebP")
    if len(data) > 20 * 1024 * 1024:
        raise ValueError("reference image exceeds 20 MiB")
    return mime[suffix], sha256_bytes(data)


def _new_state(
    *,
    asset_id: str,
    image: Path,
    footprint: dict[str, float] | None,
    output: Path,
    seed: int,
    auto_size: bool,
) -> dict[str, Any]:
    now = _utcnow()
    mime, image_hash = _image_data_uri(image)
    return {
        "schema": JOB_SCHEMA,
        "localId": uuid.uuid4().hex,
        "assetId": asset_id,
        "status": "pending",
        "provider": "meshy",
        "apiVersion": "v1",
        "capability": "model.image_to_3d",
        "visualOnly": True,
        "providerTaskId": None,
        "createAttempts": 0,
        "pollAttempts": 0,
        "downloadAttempts": 0,
        "createUncertain": False,
        "remoteStatus": None,
        "progress": 0,
        "imageSha256": image_hash,
        "imageMime": mime,
        "referenceFile": f"{asset_id}.reference{image.suffix.lower()}",
        "request": {
            "seed": seed,
            "target_formats": ["glb"],
            "enable_pbr": True,
            "auto_size": auto_size,
        },
        "footprint": footprint,
        "output": str(output.resolve()),
        "glbSha256": None,
        "glbValidation": None,
        "visualNormalization": None,
        "error": None,
        "nextPollAt": None,
        "createdAt": now.isoformat(),
        "updatedAt": now.isoformat(),
        "waitDeadline": (now + timedelta(minutes=60)).isoformat(),
        "expiresAt": (now + timedelta(hours=72)).isoformat(),
    }


def _request(
    transport: Transport,
    method: str,
    url: str,
    headers: dict[str, str],
    body: bytes | None,
    timeout: float,
) -> HTTPResponse:
    return transport(method, url, headers, body, timeout)


def _safe_https_url(value: str) -> bool:
    if not isinstance(value, str) or any(ord(character) < 32 for character in value):
        return False
    try:
        parsed = urllib.parse.urlsplit(value)
        _ = parsed.port
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and bool(parsed.hostname)
        and parsed.username is None
        and parsed.password is None
    )


def _validate_public_https_url(value: str) -> None:
    if not _safe_https_url(value):
        raise ValueError("refusing non-HTTPS or malformed provider URL")
    parsed = urllib.parse.urlsplit(value)
    try:
        addresses = socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)
    except OSError as error:
        raise ValueError("provider URL hostname cannot be resolved") from error
    if not addresses or any(
        not ipaddress.ip_address(address[4][0]).is_global for address in addresses
    ):
        raise ValueError("provider URL resolves to a non-public address")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        del req, fp, code, msg, headers, newurl
        return None


def _default_transport(
    method: str, url: str, headers: dict[str, str], body: bytes | None, timeout: float
) -> HTTPResponse:
    _validate_public_https_url(url)
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.build_opener(_NoRedirect).open(request, timeout=timeout) as response:
            return HTTPResponse(response.status, dict(response.headers.items()), response.read())
    except urllib.error.HTTPError as error:
        return HTTPResponse(error.code, dict(error.headers.items()), error.read())


def _body_json(response: HTTPResponse) -> dict[str, Any]:
    try:
        value = json.loads(response.body)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError(f"invalid provider JSON: {error}") from error
    if not isinstance(value, dict):
        raise ValueError("provider JSON must be an object")
    return value


def _error_detail(response: HTTPResponse) -> str:
    try:
        value = _body_json(response).get("message")
        if isinstance(value, str) and value:
            return value
    except ValueError:
        pass
    return f"HTTP {response.status}"


def _retry_after(response: HTTPResponse, now: datetime) -> datetime:
    value = response.headers.get("Retry-After") or response.headers.get("retry-after")
    if value:
        try:
            return now + timedelta(seconds=max(0, float(value)))
        except ValueError:
            try:
                parsed = parsedate_to_datetime(value)
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=UTC)
                return max(now, parsed.astimezone(UTC))
            except (TypeError, ValueError, OverflowError):
                pass
    return now + timedelta(seconds=5)


def _mat_identity() -> list[float]:
    return [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]


def _mat_mul(a: list[float], b: list[float]) -> list[float]:
    out = [0.0] * 16
    for column in range(4):
        for row in range(4):
            out[column * 4 + row] = sum(a[k * 4 + row] * b[column * 4 + k] for k in range(4))
    return out


def _node_matrix(node: dict[str, Any]) -> list[float]:
    matrix = node.get("matrix")
    if matrix is not None:
        if (
            not isinstance(matrix, list)
            or len(matrix) != 16
            or not all(
                isinstance(value, (int, float))
                and not isinstance(value, bool)
                and math.isfinite(value)
                for value in matrix
            )
        ):
            raise ValueError("node matrix must contain 16 finite numbers")
        return [float(value) for value in matrix]
    translation = node.get("translation", [0, 0, 0])
    rotation = node.get("rotation", [0, 0, 0, 1])
    scale = node.get("scale", [1, 1, 1])
    for name, value, length in (
        ("translation", translation, 3),
        ("rotation", rotation, 4),
        ("scale", scale, 3),
    ):
        if (
            not isinstance(value, list)
            or len(value) != length
            or not all(
                isinstance(item, (int, float))
                and not isinstance(item, bool)
                and math.isfinite(item)
                for item in value
            )
        ):
            raise ValueError(f"node {name} must contain {length} finite numbers")
    x, y, z, w = rotation
    norm = math.sqrt(x * x + y * y + z * z + w * w)
    if norm <= 1e-12:
        raise ValueError("node rotation quaternion is degenerate")
    x, y, z, w = x / norm, y / norm, z / norm, w / norm
    sx, sy, sz = scale
    tx, ty, tz = translation
    return [
        (1 - 2 * (y * y + z * z)) * sx,
        2 * (x * y + z * w) * sx,
        2 * (x * z - y * w) * sx,
        0.0,
        2 * (x * y - z * w) * sy,
        (1 - 2 * (x * x + z * z)) * sy,
        2 * (y * z + x * w) * sy,
        0.0,
        2 * (x * z + y * w) * sz,
        2 * (y * z - x * w) * sz,
        (1 - 2 * (x * x + y * y)) * sz,
        0.0,
        tx,
        ty,
        tz,
        1.0,
    ]


def _transform(
    matrix: list[float], point: tuple[float, float, float]
) -> tuple[float, float, float]:
    x, y, z = point
    return (
        matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
        matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
        matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
    )


def _accessor_values(
    gltf: dict[str, Any], binary: bytes, accessor_index: Any, expected_type: str | None = None
) -> tuple[int, int, int, list[tuple[float, ...]]]:
    accessors = gltf.get("accessors")
    views = gltf.get("bufferViews")
    if (
        not isinstance(accessors, list)
        or not isinstance(accessors, list)
        or not isinstance(views, list)
    ):
        raise ValueError("GLB accessors/bufferViews missing")
    if (
        not isinstance(accessor_index, int)
        or isinstance(accessor_index, bool)
        or not 0 <= accessor_index < len(accessors)
    ):
        raise ValueError("invalid accessor index")
    accessor = accessors[accessor_index]
    if not isinstance(accessor, dict):
        raise ValueError("accessor must be an object")
    count = accessor.get("count")
    accessor_type = accessor.get("type")
    component = accessor.get("componentType")
    if not isinstance(count, int) or isinstance(count, bool) or count <= 0:
        raise ValueError("accessor count must be positive")
    if accessor_type not in TYPE_WIDTHS:
        raise ValueError("unsupported accessor type")
    if expected_type and accessor_type != expected_type:
        raise ValueError(f"expected {expected_type} accessor")
    if component not in COMPONENT_FORMATS:
        raise ValueError("unsupported accessor component type")
    if accessor.get("sparse") is not None:
        raise ValueError("sparse accessors are not supported by the visual validator")
    view_index = accessor.get("bufferView")
    if (
        not isinstance(view_index, int)
        or isinstance(view_index, bool)
        or not 0 <= view_index < len(views)
    ):
        raise ValueError("accessor bufferView missing")
    view = views[view_index]
    if not isinstance(view, dict):
        raise ValueError("bufferView must be an object")
    byte_offset = accessor.get("byteOffset", 0)
    view_offset = view.get("byteOffset", 0)
    stride = view.get(
        "byteStride", TYPE_WIDTHS[accessor_type] * struct.calcsize(COMPONENT_FORMATS[component])
    )
    for name, value in (
        ("accessor byteOffset", byte_offset),
        ("bufferView byteOffset", view_offset),
        ("byteStride", stride),
    ):
        if not isinstance(value, int) or isinstance(value, bool) or value < 0:
            raise ValueError(f"invalid {name}")
    if stride < TYPE_WIDTHS[accessor_type] * struct.calcsize(COMPONENT_FORMATS[component]):
        raise ValueError("accessor byteStride is too small")
    if not 0 <= view_offset <= len(binary):
        raise ValueError("bufferView byteOffset is out of bounds")
    required = (
        byte_offset
        + (count - 1) * stride
        + TYPE_WIDTHS[accessor_type] * struct.calcsize(COMPONENT_FORMATS[component])
    )
    if view_offset + required > len(binary):
        raise ValueError("accessor exceeds BIN chunk")
    fmt = "<" + COMPONENT_FORMATS[component] * TYPE_WIDTHS[accessor_type]
    values = [
        struct.unpack_from(fmt, binary, view_offset + byte_offset + index * stride)
        for index in range(count)
    ]
    if not all(math.isfinite(item) for value in values for item in value):
        raise ValueError("accessor contains NaN or Infinity")
    return count, accessor_type, component, values


def validate_visual_glb(
    data: bytes, footprint: dict[str, float] | None = None
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    if len(data) < 20:
        raise ValueError("GLB is shorter than its container header")
    magic, version, total = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError("expected a GLB version 2 container")
    if total != len(data):
        raise ValueError("GLB declared length does not match file length")
    offset = 12
    document = None
    binary = b""
    while offset < total:
        if offset + 8 > total:
            raise ValueError("truncated GLB chunk header")
        length, chunk_type = struct.unpack_from("<II", data, offset)
        offset += 8
        if length % 4 or offset + length > total:
            raise ValueError("invalid GLB chunk length")
        chunk = data[offset : offset + length]
        if chunk_type == 0x4E4F534A:
            if document is not None:
                raise ValueError("duplicate GLB JSON chunk")
            try:
                document = json.loads(chunk)
            except (UnicodeDecodeError, json.JSONDecodeError) as error:
                raise ValueError(f"invalid GLB JSON chunk: {error}") from error
        elif chunk_type == 0x004E4942:
            binary = chunk
        offset += length
    if not isinstance(document, dict):
        raise ValueError("GLB JSON document must be an object")
    buffers = document.get("buffers")
    if not isinstance(buffers, list) or not buffers:
        raise ValueError("GLB has no buffer")
    if not isinstance(buffers[0], dict) or buffers[0].get("uri") is not None:
        raise ValueError("GLB must use an embedded BIN buffer")
    declared = buffers[0].get("byteLength")
    if (
        not isinstance(declared, int)
        or isinstance(declared, bool)
        or not 0 < declared <= len(binary)
    ):
        raise ValueError("GLB BIN buffer length is invalid")
    binary = binary[:declared]
    nodes = document.get("nodes")
    meshes = document.get("meshes")
    materials = document.get("materials", [])
    textures = document.get("textures", [])
    images = document.get("images", [])
    for name, values in (
        ("nodes", nodes),
        ("meshes", meshes),
        ("materials", materials),
        ("textures", textures),
        ("images", images),
    ):
        if not isinstance(values, list) or any(not isinstance(value, dict) for value in values):
            raise ValueError(f"GLB {name} must be a list of objects")
    if not meshes:
        raise ValueError("GLB has no meshes")
    for material in materials:
        texture_refs = [
            material.get(key) for key in ("normalTexture", "occlusionTexture", "emissiveTexture")
        ]
        pbr = material.get("pbrMetallicRoughness")
        if isinstance(pbr, dict):
            texture_refs.extend([pbr.get("baseColorTexture"), pbr.get("metallicRoughnessTexture")])
        for container in texture_refs:
            if isinstance(container, dict):
                index = container.get("index")
                if (
                    not isinstance(index, int)
                    or isinstance(index, bool)
                    or not 0 <= index < len(textures)
                ):
                    raise ValueError("material texture index is invalid")
    for texture in textures:
        source = texture.get("source")
        if not isinstance(source, int) or isinstance(source, bool) or not 0 <= source < len(images):
            raise ValueError("texture source is invalid")
        image = images[source]
        if image.get("uri") is not None:
            raise ValueError("GLB textures must be embedded")
        view_index = image.get("bufferView")
        if (
            not isinstance(view_index, int)
            or isinstance(view_index, bool)
            or not 0 <= view_index < len(document.get("bufferViews", []))
        ):
            raise ValueError("image bufferView is invalid")
    minimum = [math.inf, math.inf, math.inf]
    maximum = [-math.inf, -math.inf, -math.inf]
    primitive_count = 0
    vertex_count = 0
    triangle_count = 0
    material_names: set[str] = set()
    visited: set[int] = set()

    def walk(index: int, parent: list[float]) -> None:
        nonlocal primitive_count, vertex_count, triangle_count
        if index in visited:
            raise ValueError("GLB node graph contains a cycle")
        visited.add(index)
        node = nodes[index]
        world = _mat_mul(parent, _node_matrix(node))
        mesh_index = node.get("mesh")
        if mesh_index is not None:
            if (
                not isinstance(mesh_index, int)
                or isinstance(mesh_index, bool)
                or not 0 <= mesh_index < len(meshes)
            ):
                raise ValueError("node mesh index is invalid")
            primitives = meshes[mesh_index].get("primitives")
            if not isinstance(primitives, list) or not primitives:
                raise ValueError("mesh has no primitives")
            for primitive in primitives:
                if not isinstance(primitive, dict):
                    raise ValueError("primitive must be an object")
                attributes = primitive.get("attributes")
                if not isinstance(attributes, dict) or "POSITION" not in attributes:
                    raise ValueError("primitive has no POSITION accessor")
                count, _, _, positions = _accessor_values(
                    document, binary, attributes["POSITION"], "VEC3"
                )
                if "NORMAL" in attributes:
                    _accessor_values(document, binary, attributes["NORMAL"], "VEC3")
                indices = primitive.get("indices")
                if indices is not None:
                    index_count, _, component, index_values = _accessor_values(
                        document, binary, indices, "SCALAR"
                    )
                    if index_count % 3:
                        raise ValueError("triangle index count is not divisible by 3")
                    maximum_index = max(value[0] for value in index_values)
                    if maximum_index >= count or any(value[0] < 0 for value in index_values):
                        raise ValueError("primitive index exceeds vertex count")
                    triangle_count += index_count // 3
                else:
                    if count % 3:
                        raise ValueError("non-indexed triangle vertex count is not divisible by 3")
                    triangle_count += count // 3
                for point in positions:
                    transformed = _transform(world, point)
                    blender_point = (
                        transformed[0],
                        -transformed[2],
                        transformed[1],
                    )
                    for axis in range(3):
                        minimum[axis] = min(minimum[axis], blender_point[axis])
                        maximum[axis] = max(maximum[axis], blender_point[axis])
                primitive_count += 1
                vertex_count += count
                material_index = primitive.get("material")
                if material_index is not None:
                    if (
                        not isinstance(material_index, int)
                        or isinstance(material_index, bool)
                        or not 0 <= material_index < len(materials)
                    ):
                        raise ValueError("primitive material index is invalid")
                    material_names.add(
                        materials[material_index].get("name", f"material_{material_index}")
                    )
        children = node.get("children", [])
        if not isinstance(children, list):
            raise ValueError("node children must be a list")
        for child in children:
            if not isinstance(child, int) or isinstance(child, bool) or not 0 <= child < len(nodes):
                raise ValueError("node child index is invalid")
            walk(child, world)

    scenes = document.get("scenes")
    scene_index = document.get("scene", 0)
    roots = nodes
    if isinstance(scenes, list) and scenes:
        if (
            not isinstance(scene_index, int)
            or isinstance(scene_index, bool)
            or not 0 <= scene_index < len(scenes)
        ):
            raise ValueError("default scene index is invalid")
        scene = scenes[scene_index]
        if not isinstance(scene, dict) or not isinstance(scene.get("nodes"), list):
            raise ValueError("default scene has no roots")
        roots = scene["nodes"]
    for root in roots:
        if not isinstance(root, int) or isinstance(root, bool) or not 0 <= root < len(nodes):
            raise ValueError("scene root index is invalid")
        walk(root, _mat_identity())
    if primitive_count == 0:
        raise ValueError("GLB contains no renderable mesh primitive")
    size = [maximum[axis] - minimum[axis] for axis in range(3)]
    if any(not math.isfinite(value) or value <= 1e-9 for value in size):
        raise ValueError("GLB geometry is degenerate")
    report = {
        "nodeCount": len(nodes),
        "meshCount": len(meshes),
        "primitiveCount": primitive_count,
        "vertexCount": vertex_count,
        "triangleCount": triangle_count,
        "materialCount": len(materials),
        "materialNames": sorted(material_names),
        "embeddedTextureCount": len(images),
        "rawBoundsBlender": {"min": minimum, "max": maximum, "size": size},
        "upAxisAssumption": "gltf-y-up.to-blender-z-up",
        "lengthUnitAssumption": "m",
        "visualOnly": True,
    }
    normalization = None
    if footprint is not None:
        if set(footprint) != {"width", "depth", "height"}:
            raise ValueError("footprint requires width, depth, and height")
        target = [footprint["width"], footprint["depth"], footprint["height"]]
        if any(
            not isinstance(value, (int, float))
            or isinstance(value, bool)
            or not math.isfinite(value)
            or value <= 0
            for value in target
        ):
            raise ValueError("footprint values must be finite and positive")
        scale = min(target[axis] / size[axis] for axis in range(3))
        translation = [
            -scale * (minimum[0] + maximum[0]) / 2,
            -scale * (minimum[1] + maximum[1]) / 2,
            -scale * minimum[2],
        ]
        normalization = {
            "source": "visual_fit",
            "visualOnly": True,
            "coordinateSpace": "blender-xy-ground-z-up",
            "scale": [scale, scale, scale],
            "translation": translation,
            "rotationQuaternion": [0, 0, 0, 1],
            "targetFootprintAntara": footprint,
            "axisAssumptionVerified": False,
            "note": (
                "Preserve raw GLB; this transform adapts visual size only "
                "and never writes IR or physics."
            ),
        }
    return report, normalization


class MeshyImageTo3DProvider:
    def __init__(
        self,
        *,
        transport: Transport = _default_transport,
        now: Callable[[], datetime] = _utcnow,
        sleep: Callable[[float], None] = time.sleep,
        request_timeout: float = 30.0,
    ) -> None:
        self.transport = transport
        self.now = now
        self.sleep = sleep
        self.request_timeout = request_timeout

    def _create(self, state: dict[str, Any], state_path: Path, api_key: str, base_url: str) -> None:
        state["createAttempts"] += 1
        state["status"] = "submitting"
        state["error"] = None
        _save_state(state_path, state)
        reference_name = state.get("referenceFile")
        if (
            not isinstance(reference_name, str)
            or not reference_name
            or "\\" in reference_name
            or Path(reference_name).name != reference_name
            or reference_name in {".", ".."}
        ):
            state["status"] = "failed"
            state["error"] = {
                "code": "invalid_state",
                "message": "Persisted reference file must be a safe basename.",
            }
            _save_state(state_path, state)
            return
        reference = state_path.parent / reference_name
        if not reference.is_file():
            state["status"] = "failed"
            state["error"] = {
                "code": "invalid_state",
                "message": "Persisted reference image is missing.",
            }
            _save_state(state_path, state)
            return
        image_hash = sha256_bytes(reference.read_bytes())
        if image_hash != state["imageSha256"]:
            state["status"] = "failed"
            state["error"] = {
                "code": "reference_changed",
                "message": "Reference image hash no longer matches.",
            }
            _save_state(state_path, state)
            return
        image_uri = base64.b64encode(reference.read_bytes()).decode()
        payload = {
            **state["request"],
            "image_url": f"data:{state['imageMime']};base64,{image_uri}",
            "name": state["assetId"],
        }
        try:
            response = _request(
                self.transport,
                "POST",
                f"{base_url}/openapi/v1/image-to-3d",
                {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                _json_bytes(payload),
                self.request_timeout,
            )
        except (OSError, TimeoutError, urllib.error.URLError):
            state["status"] = "create_unknown"
            state["createUncertain"] = True
            state["error"] = {
                "code": "create_unknown",
                "message": "Create response was not received; do not resend automatically.",
            }
            _save_state(state_path, state)
            return
        if response.status == 429:
            state["status"] = "pending"
            state["createUncertain"] = False
            state["nextPollAt"] = _retry_after(response, self.now()).isoformat()
            state["error"] = {"code": "create_retryable", "message": _error_detail(response)}
        elif response.status == 408 or response.status >= 500:
            state["status"] = "create_unknown"
            state["createUncertain"] = True
            state["error"] = {
                "code": "create_unknown",
                "message": "Create acceptance is unknown; do not resend automatically.",
            }
        elif not 200 <= response.status < 300:
            state["status"] = "failed"
            state["error"] = {"code": "create_rejected", "message": _error_detail(response)}
        else:
            try:
                result = _body_json(response)
                task_id = result.get("result", result.get("id"))
                if not isinstance(task_id, str) or not task_id:
                    raise ValueError("provider did not return a task ID")
            except ValueError as error:
                state["status"] = "create_unknown"
                state["createUncertain"] = True
                state["error"] = {"code": "create_unknown", "message": str(error)}
            else:
                state["providerTaskId"] = task_id
                state["createUncertain"] = False
                state["status"] = "pending"
                state["nextPollAt"] = self.now().isoformat()
        _save_state(state_path, state)

    def _poll(self, state: dict[str, Any], state_path: Path, api_key: str, base_url: str) -> None:
        state["pollAttempts"] += 1
        state["status"] = "running"
        _save_state(state_path, state)
        try:
            response = _request(
                self.transport,
                "GET",
                f"{base_url}/openapi/v1/image-to-3d/{state['providerTaskId']}",
                {"Authorization": f"Bearer {api_key}"},
                None,
                self.request_timeout,
            )
        except (OSError, TimeoutError, urllib.error.URLError):
            state["status"] = "pending"
            state["nextPollAt"] = (self.now() + timedelta(seconds=5)).isoformat()
            _save_state(state_path, state)
            return
        if response.status in (408, 429) or response.status >= 500:
            state["status"] = "pending"
            state["nextPollAt"] = _retry_after(response, self.now()).isoformat()
            _save_state(state_path, state)
            return
        if response.status == 404:
            state["status"] = "remote_expired"
            state["remoteStatus"] = "EXPIRED"
            state["error"] = {
                "code": "remote_expired",
                "message": "Provider task no longer exists.",
            }
            _save_state(state_path, state)
            return
        if not 200 <= response.status < 300:
            state["status"] = "failed"
            state["error"] = {"code": "poll_rejected", "message": _error_detail(response)}
            _save_state(state_path, state)
            return
        try:
            result = _body_json(response)
        except ValueError as error:
            state["status"] = "pending"
            state["nextPollAt"] = (self.now() + timedelta(seconds=5)).isoformat()
            state["error"] = {"code": "poll_invalid_response", "message": str(error)}
            _save_state(state_path, state)
            return
        remote_status = result.get("status")
        state["remoteStatus"] = remote_status
        progress = result.get("progress", 0)
        state["progress"] = (
            progress if isinstance(progress, (int, float)) and math.isfinite(progress) else 0
        )
        if remote_status == "SUCCEEDED":
            model_url = (
                (result.get("model_urls") or {}).get("glb")
                if isinstance(result.get("model_urls"), dict)
                else None
            )
            if not isinstance(model_url, str) or not model_url:
                state["status"] = "pending"
                state["nextPollAt"] = (self.now() + timedelta(seconds=5)).isoformat()
                state["error"] = {
                    "code": "missing_model_url",
                    "message": "Succeeded task has no GLB URL; retry status.",
                }
            else:
                self._download(state, state_path, model_url)
        elif remote_status in ("FAILED", "CANCELED", "CANCELLED"):
            error = result.get("task_error")
            message = error.get("message") if isinstance(error, dict) else None
            state["status"] = "failed"
            state["error"] = {
                "code": "remote_failed",
                "message": message or f"Provider status: {remote_status}",
            }
        elif remote_status == "EXPIRED":
            state["status"] = "remote_expired"
            state["error"] = {
                "code": "remote_expired",
                "message": "Provider result expired before local download.",
            }
        else:
            state["status"] = "pending"
            state["nextPollAt"] = (self.now() + timedelta(seconds=5)).isoformat()
        _save_state(state_path, state)

    def _download(self, state: dict[str, Any], state_path: Path, url: str) -> None:
        state["status"] = "download_pending"
        state["downloadAttempts"] += 1
        _save_state(state_path, state)
        if not _safe_https_url(url):
            state["status"] = "pending"
            state["nextPollAt"] = (self.now() + timedelta(seconds=5)).isoformat()
            state["error"] = {
                "code": "download_rejected",
                "message": "Provider GLB URL must be HTTPS without embedded credentials.",
            }
            _save_state(state_path, state)
            return
        try:
            response = _request(self.transport, "GET", url, {}, None, 120.0)
        except (OSError, TimeoutError, urllib.error.URLError):
            response = HTTPResponse(0, {}, b"")
        if response.status == 0 or response.status in (408, 429) or response.status >= 500:
            state["status"] = "pending"
            state["nextPollAt"] = (self.now() + timedelta(seconds=5)).isoformat()
            state["error"] = {
                "code": "download_retryable",
                "message": "Model download did not complete; signed URL was not persisted.",
            }
            _save_state(state_path, state)
            return
        if not 200 <= response.status < 300:
            state["status"] = "pending"
            state["nextPollAt"] = (self.now() + timedelta(seconds=5)).isoformat()
            state["error"] = {
                "code": "download_rejected",
                "message": f"GLB download HTTP {response.status}",
            }
            _save_state(state_path, state)
            return
        state["status"] = "validating"
        _save_state(state_path, state)
        try:
            report, normalization = validate_visual_glb(response.body, state.get("footprint"))
        except ValueError as error:
            state["status"] = "failed"
            state["error"] = {"code": "invalid_glb", "message": str(error)}
            _save_state(state_path, state)
            return
        output = Path(state["output"])
        _atomic_write(output, response.body)
        state["glbSha256"] = sha256_bytes(response.body)
        state["glbValidation"] = report
        state["visualNormalization"] = normalization
        state["status"] = "succeeded"
        state["progress"] = 100
        state["error"] = None
        state["nextPollAt"] = None
        _save_state(state_path, state)

    def submit(
        self,
        *,
        state_path: Path,
        image_path: Path,
        asset_id: str,
        output_path: Path,
        footprint: dict[str, float] | None,
        seed: int,
        auto_size: bool,
        api_key: str,
        base_url: str,
    ) -> dict[str, Any]:
        if not api_key:
            raise ValueError("missing Meshy API key")
        if not re_safe_asset_id(asset_id):
            raise ValueError("asset ID must be a safe file name")
        if state_path.exists():
            raise ValueError("job state already exists; use resume")
        image_path = image_path.resolve()
        if not image_path.is_file():
            raise ValueError("reference image does not exist")
        _image_data_uri(image_path)
        state_path.parent.mkdir(parents=True, exist_ok=True)
        reference = state_path.parent / f"{asset_id}.reference{image_path.suffix.lower()}"
        _atomic_write(reference, image_path.read_bytes())
        state = _new_state(
            asset_id=asset_id,
            image=image_path,
            footprint=copy.deepcopy(footprint),
            output=output_path,
            seed=seed,
            auto_size=auto_size,
        )
        _save_new_state(state_path, state)
        self._create(state, state_path, api_key, base_url)
        return state

    def resume(
        self,
        state_path: Path,
        *,
        api_key: str,
        base_url: str,
        once: bool,
        expected_output: Path | None = None,
        wait_deadline_minutes: int = 60,
    ) -> dict[str, Any]:
        if not api_key:
            raise ValueError("missing Meshy API key")
        state = load_state(state_path)
        output_value = state.get("output")
        if not isinstance(output_value, str) or not output_value:
            raise ValueError("job state has no valid output path")
        if (
            expected_output is not None
            and Path(output_value).resolve() != expected_output.resolve()
        ):
            raise ValueError("job output path does not match the requested asset path")
        if state["status"] in DELETE_BLOCKED_STATES:
            return state
        if state["status"] == "submitting" or state.get("createUncertain"):
            state["status"] = "create_unknown"
            state["createUncertain"] = True
            state["error"] = {
                "code": "create_unknown",
                "message": (
                    "Create may have been accepted before a crash; do not resend automatically."
                ),
            }
            _save_state(state_path, state)
            return state
        if state["status"] == "succeeded":
            output = Path(output_value)
            if output.is_file() and sha256_bytes(output.read_bytes()) == state.get("glbSha256"):
                return state
            state["status"] = "pending"
            state["glbSha256"] = None
            state["error"] = {
                "code": "local_output_missing_or_changed",
                "message": "Re-polling the remote task to recover the local GLB.",
            }
            state["nextPollAt"] = self.now().isoformat()
            _save_state(state_path, state)
        if state["status"] in TERMINAL_STATES:
            return state
        now = self.now()
        deadline = _parse_time(state.get("waitDeadline")) or now + timedelta(
            minutes=wait_deadline_minutes
        )
        if state["status"] == "abandoned_locally":
            state["status"] = "pending"
            state["error"] = None
            _save_state(state_path, state)
        if state["status"] == "create_unknown":
            return state
        while True:
            state = load_state(state_path)
            if state["status"] in TERMINAL_STATES or state["status"] == "create_unknown":
                return state
            now = self.now()
            if now >= deadline:
                state["status"] = "abandoned_locally"
                state["error"] = {
                    "code": "wait_deadline",
                    "message": "Stopped local waiting; remote task was not cancelled.",
                }
                _save_state(state_path, state)
                return state
            if state.get("providerTaskId"):
                self._poll(state, state_path, api_key, base_url)
            elif state.get("status") != "delete_failed":
                self._create(state, state_path, api_key, base_url)
            state = load_state(state_path)
            if once or state["status"] in TERMINAL_STATES or state["status"] == "create_unknown":
                return state
            next_poll = _parse_time(state.get("nextPollAt")) or now
            delay = max(0.0, (next_poll - self.now()).total_seconds())
            self.sleep(delay)

    def stop_waiting(self, state_path: Path) -> dict[str, Any]:
        state = load_state(state_path)
        if (
            state["status"]
            not in TERMINAL_STATES | {"submitting", "create_unknown"} | DELETE_BLOCKED_STATES
        ):
            state["status"] = "abandoned_locally"
            state["error"] = {
                "code": "abandoned_locally",
                "message": "Local waiting stopped; remote task not cancelled.",
            }
            _save_state(state_path, state)
        return state

    def delete_remote(self, state_path: Path, *, api_key: str, base_url: str) -> dict[str, Any]:
        if not api_key:
            raise ValueError("missing Meshy API key")
        state = load_state(state_path)
        if not state.get("providerTaskId"):
            if state.get("createUncertain") or state["status"] in {"submitting", "create_unknown"}:
                state["status"] = "delete_failed"
                state["error"] = {
                    "code": "delete_unknown_task",
                    "message": "Create acceptance is unknown; remote deletion cannot be confirmed.",
                }
            else:
                state["status"] = "deleted"
                state["error"] = None
            _save_state(state_path, state)
            return state
        if state["status"] == "deleted":
            return state
        state["status"] = "delete_pending"
        _save_state(state_path, state)
        try:
            response = _request(
                self.transport,
                "DELETE",
                f"{base_url}/openapi/v1/image-to-3d/{state['providerTaskId']}",
                {"Authorization": f"Bearer {api_key}"},
                None,
                self.request_timeout,
            )
        except (OSError, TimeoutError, urllib.error.URLError):
            state["status"] = "delete_failed"
            state["error"] = {
                "code": "delete_network_error",
                "message": "Remote deletion was not confirmed.",
            }
            _save_state(state_path, state)
            return state
        if response.status == 409:
            state["status"] = "remote_still_running"
            state["error"] = {
                "code": "remote_still_running",
                "message": "Provider refused deletion while task is running.",
            }
        elif 200 <= response.status < 300:
            state["status"] = "deleted"
            state["error"] = None
        else:
            state["status"] = "delete_failed"
            state["error"] = {"code": "delete_rejected", "message": _error_detail(response)}
        _save_state(state_path, state)
        return state


def re_safe_asset_id(value: str) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value.encode("utf-8")) <= 60
        and value.replace("_", "").replace("-", "").isalnum()
    )


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["submit", "resume", "status", "stop", "delete"])
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("--image", type=Path)
    parser.add_argument("--asset-id")
    parser.add_argument("--out", type=Path, help="submit output or resume expected output")
    parser.add_argument("--footprint", help="JSON object with width/depth/height")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--no-auto-size", action="store_true")
    parser.add_argument("--api-key-env", default="ANTARA_MESHY_API_KEY")
    parser.add_argument("--base-url", default="https://api.meshy.ai")
    parser.add_argument(
        "--once", action="store_true", help="Perform at most one create/poll/download attempt"
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        api_key = os.environ.get(args.api_key_env, "") if args.command != "status" else ""
        provider = MeshyImageTo3DProvider()
        if args.command == "submit":
            if not args.image or not args.asset_id or not args.out:
                raise ValueError("submit requires --image, --asset-id, and --out")
            footprint = json.loads(args.footprint) if args.footprint else None
            if footprint is not None and not isinstance(footprint, dict):
                raise ValueError("--footprint must be a JSON object")
            state = provider.submit(
                state_path=args.state,
                image_path=args.image,
                asset_id=args.asset_id,
                output_path=args.out,
                footprint=footprint,
                seed=args.seed,
                auto_size=not args.no_auto_size,
                api_key=api_key,
                base_url=args.base_url,
            )
        elif args.command == "resume":
            state = provider.resume(
                args.state,
                api_key=api_key,
                base_url=args.base_url,
                once=args.once,
                expected_output=args.out,
            )
        elif args.command == "status":
            state = load_state(args.state)
        elif args.command == "stop":
            state = provider.stop_waiting(args.state)
        else:
            state = provider.delete_remote(args.state, api_key=api_key, base_url=args.base_url)
        print(json.dumps(state, ensure_ascii=False, sort_keys=True))
        return 0 if state["status"] not in {"failed", "remote_expired", "delete_failed"} else 1
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())

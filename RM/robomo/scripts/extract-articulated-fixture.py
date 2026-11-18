#!/usr/bin/env python3
"""Extract the structural JSON of an articulated GLB into a committable fixture.

The fixture keeps exactly the fields the importer reads: the node graph with its
transforms, the `joint_motion__` / `joint_frame__` extras, mesh -> POSITION
accessor links and the accessor bounds. Vertex data is dropped so the fixture
stays small enough to review in a diff.

Usage:
    python3 scripts/extract-articulated-fixture.py <input.glb> <output.json> [--url URL]
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import struct
from pathlib import Path

GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A


def read_glb_json(path: Path) -> tuple[dict, int, str]:
    raw = path.read_bytes()
    magic, version, total = struct.unpack_from("<III", raw, 0)
    if magic != GLB_MAGIC:
        raise SystemExit(f"{path}: not a GLB container (magic=0x{magic:08x})")
    if version != 2:
        raise SystemExit(f"{path}: unsupported GLB version {version}")
    if total != len(raw):
        raise SystemExit(f"{path}: header length {total} != file size {len(raw)}")
    offset = 12
    while offset + 8 <= len(raw):
        chunk_length, chunk_type = struct.unpack_from("<II", raw, offset)
        offset += 8
        payload = raw[offset:offset + chunk_length]
        offset += chunk_length
        if chunk_type == CHUNK_JSON:
            return json.loads(payload.decode("utf-8")), len(raw), hashlib.sha256(raw).hexdigest()
    raise SystemExit(f"{path}: missing JSON chunk")


def trim(gltf: dict) -> dict:
    accessors = [
        {"min": accessor.get("min"), "max": accessor.get("max"),
         "count": accessor.get("count"), "type": accessor.get("type")}
        if accessor.get("min") is not None else None
        for accessor in gltf.get("accessors", [])
    ]
    nodes = []
    for node in gltf.get("nodes", []):
        entry = {key: node[key] for key in
                 ("name", "translation", "rotation", "scale", "mesh", "children", "extras")
                 if key in node}
        nodes.append(entry)
    meshes = [{
        "name": mesh.get("name"),
        "primitives": [
            {"attributes": {"POSITION": primitive.get("attributes", {}).get("POSITION")},
             "material": primitive.get("material")}
            for primitive in mesh.get("primitives", [])
        ],
    } for mesh in gltf.get("meshes", [])]
    return {
        "asset": gltf.get("asset", {}),
        "scene": gltf.get("scene", 0),
        "scenes": gltf.get("scenes", []),
        "nodes": nodes,
        "meshes": meshes,
        "accessors": accessors,
        "materials": [{"name": material.get("name")} for material in gltf.get("materials", [])],
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--url", default="")
    parser.add_argument("--asset-id", default="")
    args = parser.parse_args()

    gltf, size, sha256 = read_glb_json(args.source)
    fixture = {
        "fixture_version": 1,
        "source": {
            "file": args.source.name,
            "url": args.url,
            "sha256": sha256,
            "bytes": size,
            "extracted_at": datetime.datetime.now(datetime.timezone.utc)
            .replace(microsecond=0).isoformat(),
        },
        "asset_id": args.asset_id or args.source.stem,
        "gltf": trim(gltf),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(fixture, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{args.source.name}: {len(fixture['gltf']['nodes'])} nodes, "
          f"{len(fixture['gltf']['meshes'])} meshes -> {args.output} "
          f"({args.output.stat().st_size} bytes), sha256={sha256[:16]}…")


if __name__ == "__main__":
    main()

"""Antara room-render contract checks without Blender dependencies."""

from __future__ import annotations

import hashlib
import json
import math
import pathlib
import struct

SCHEMA_FRAMES = "antara.transition.frames/1.0"
SCHEMA_SIDECAR = "deform.assets/1.0"
SCHEMA_SIDECAR_1_1 = "deform.assets/1.1"
SCHEMA_REFERENCES = "antara.deform.references/1.0"
SCHEMA_QA = "antara.deform.qa/1.0"
COORDINATE_CONTRACT = "antara.floor-xz-y-up.to-blender.xy-z-up.rx90.v1"


def _finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _pose_finite(pose):
    return isinstance(pose, dict) and all(_finite(pose.get(k)) for k in ("x", "z", "yaw"))


def _angular_error(a, b):
    return abs(math.atan2(math.sin(a - b), math.cos(a - b)))


def _pose_error(a, b):
    return max(abs(a["x"] - b["x"]), abs(a["z"] - b["z"]), _angular_error(a["yaw"], b["yaw"]))


def _step_window(step):
    verts = step.get("verts") or []
    return (verts[0]["time"], verts[-1]["time"]) if verts else (step["t0"], step["t1"])


def _check(checks, name, passed, detail):
    checks.append({"name": name, "pass": bool(passed), "detail": detail})


def _unique_ids(items):
    if not isinstance(items, list):
        return None
    ids = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
            return None
        ids.append(item["id"])
    return ids if len(ids) == len(set(ids)) else None


def _expected_pose(asset_id, t_sim, base, steps):
    pose = dict(base)
    for step in steps:
        if step["assetId"] != asset_id:
            continue
        verts = step.get("verts") or []
        if verts:
            start, end = verts[0]["time"], verts[-1]["time"]
        else:
            start, end = step["t0"], step["t1"]
        if t_sim < start:
            break
        if t_sim <= end:
            x, z = step["from"]["x"], step["from"]["z"]
            for left, right in zip(verts, verts[1:], strict=False):
                if left["time"] <= t_sim <= right["time"]:
                    span = right["time"] - left["time"]
                    k = (t_sim - left["time"]) / span if span > 0 else 0.0
                    x = left["x"] + (right["x"] - left["x"]) * k
                    z = left["z"] + (right["z"] - left["z"]) * k
                    break
            else:
                if verts:
                    x, z = verts[-1]["x"], verts[-1]["z"]
            span = end - start
            k = (t_sim - start) / span if span > 0 else 1.0
            dy = math.atan2(
                math.sin(step["to"]["yaw"] - step["from"]["yaw"]),
                math.cos(step["to"]["yaw"] - step["from"]["yaw"]),
            )
            return {"x": x, "z": z, "yaw": step["from"]["yaw"] + dy * k}
        pose = {"x": step["to"]["x"], "z": step["to"]["z"], "yaw": step["to"]["yaw"]}
    return pose


def audit_frames(data):
    checks = []
    _check(
        checks,
        "frames_schema",
        isinstance(data, dict) and data.get("schema") == SCHEMA_FRAMES,
        str(data.get("schema") if isinstance(data, dict) else None),
    )
    if not isinstance(data, dict):
        return {"ok": False, "checks": checks, "metrics": {}}

    assets = data.get("assets")
    asset_ids = _unique_ids(assets)
    assets_by_id = {a["id"]: a for a in assets} if asset_ids else {}
    _check(
        checks,
        "asset_ids_unique",
        asset_ids is not None and len(asset_ids) > 0,
        f"count={len(asset_ids) if asset_ids else 0}",
    )

    footprint_ok = isinstance(assets, list)
    base_ok = isinstance(assets, list)
    for asset in assets if isinstance(assets, list) else []:
        if not isinstance(asset, dict):
            footprint_ok = base_ok = False
            continue
        fp = asset.get("footprint")
        footprint_ok &= isinstance(fp, dict) and all(
            _finite(fp.get(k)) and fp[k] > 0 for k in ("width", "depth", "height")
        )
        base_ok &= _pose_finite(asset.get("base"))
    _check(checks, "asset_footprints_finite_positive", footprint_ok, "")
    _check(checks, "asset_bases_finite", base_ok, "")

    steps = data.get("steps")
    steps_ok = isinstance(steps, list)
    for index, step in enumerate(steps if isinstance(steps, list) else []):
        if not isinstance(step, dict):
            steps_ok = False
            continue
        verts = step.get("verts")
        times_ok = isinstance(verts, list) and bool(verts)
        if times_ok:
            times = [v.get("time") for v in verts if isinstance(v, dict)]
            times_ok = len(times) == len(verts) and all(_finite(t) for t in times)
            times_ok &= all(b > a for a, b in zip(times, times[1:], strict=False))
            times_ok &= all(
                _pose_finite({"x": v.get("x"), "z": v.get("z"), "yaw": 0})
                for v in verts
                if isinstance(v, dict)
            )
        steps_ok &= (
            step.get("index") == index
            and step.get("assetId") in assets_by_id
            and _finite(step.get("t0"))
            and _finite(step.get("t1"))
            and step["t1"] >= step["t0"]
            and _pose_finite(step.get("from"))
            and _pose_finite(step.get("to"))
            and times_ok
        )
    _check(checks, "steps_valid", steps_ok, f"count={len(steps) if isinstance(steps, list) else 0}")

    frames = data.get("frames")
    timeline = data.get("timeline")
    frame_count = timeline.get("frameCount") if isinstance(timeline, dict) else None
    _check(
        checks,
        "timeline_frame_count",
        isinstance(frame_count, int)
        and frame_count > 0
        and isinstance(frames, list)
        and frame_count == len(frames),
        f"declared={frame_count}",
    )
    fps = timeline.get("fps") if isinstance(timeline, dict) else None
    duration = timeline.get("durationVideo") if isinstance(timeline, dict) else None
    _check(
        checks,
        "timeline_duration",
        _finite(fps)
        and fps > 0
        and _finite(duration)
        and duration > 0
        and isinstance(frame_count, int)
        and abs(duration - frame_count / fps) <= 1e-6,
        f"fps={fps} duration={duration}",
    )
    duration_sim = timeline.get("durationSim") if isinstance(timeline, dict) else None
    time_scale = timeline.get("timeScale") if isinstance(timeline, dict) else None
    _check(
        checks,
        "timeline_simulation_scale",
        all(_finite(v) and v > 0 for v in (duration, duration_sim, time_scale))
        and abs(duration_sim / duration - time_scale) <= 1e-4,
        f"durationSim={duration_sim} timeScale={time_scale}",
    )
    source = data.get("source")
    _check(
        checks,
        "source_provenance_declared",
        isinstance(source, dict)
        and isinstance(source.get("sceneHash"), str)
        and bool(source["sceneHash"])
        and source.get("sceneHashVerified") is True,
        f"sceneHash={source.get('sceneHash') if isinstance(source, dict) else None}",
    )

    expected_ids = set(asset_ids or [])
    identities_ok = isinstance(frames, list) and bool(frames)
    finite_ok = identities_ok
    indices_ok = identities_ok
    video_time_ok = identities_ok
    sim_time_ok = identities_ok
    prev_video = prev_sim = None
    for position, frame in enumerate(frames if isinstance(frames, list) else []):
        if not isinstance(frame, dict):
            identities_ok = finite_ok = indices_ok = video_time_ok = sim_time_ok = False
            continue
        poses = frame.get("poses")
        pose_ids = _unique_ids(poses) if isinstance(poses, list) else None
        identities_ok &= pose_ids is not None and set(pose_ids) == expected_ids
        finite_ok &= bool(pose_ids) and all(_pose_finite(p) for p in poses)
        indices_ok &= frame.get("i") == position
        tv, ts = frame.get("tVideo"), frame.get("tSim")
        finite_ok &= _finite(tv) and _finite(ts)
        video_time_ok &= (
            _finite(tv)
            and _finite(fps)
            and fps > 0
            and abs(tv - position / fps) <= 1e-4
            and (prev_video is None or tv > prev_video)
        )
        sim_time_ok &= _finite(ts) and (prev_sim is None or ts >= prev_sim)
        if _finite(tv):
            prev_video = tv
        if _finite(ts):
            prev_sim = ts
    _check(
        checks,
        "frame_asset_identity_exact",
        identities_ok,
        f"assets={len(expected_ids)} frames={len(frames) if isinstance(frames, list) else 0}",
    )
    _check(checks, "frame_values_finite", finite_ok, "")
    _check(checks, "frame_indices_sequential", indices_ok, "")
    _check(checks, "video_time_monotonic", video_time_ok, "")
    _check(checks, "sim_time_monotonic", sim_time_ok, "")

    valid_steps = steps if steps_ok else []
    active_step_ok = steps_ok and isinstance(frames, list) and bool(frames)
    for frame in frames if isinstance(frames, list) else []:
        if not isinstance(frame, dict) or not _finite(frame.get("tSim")):
            active_step_ok = False
            continue
        active = frame.get("activeStep")
        if (
            not isinstance(active, int)
            or isinstance(active, bool)
            or not -1 <= active < len(valid_steps)
        ):
            active_step_ok = False
            continue
        containing = [
            index
            for index, step in enumerate(valid_steps)
            if _step_window(step)[0] - 1e-4 <= frame["tSim"] <= _step_window(step)[1] + 1e-4
        ]
        if active >= 0:
            active_step_ok &= active in containing
        else:
            active_step_ok &= not containing
    _check(checks, "active_step_matches_simulation_time", active_step_ok, "")

    base_error = endpoint_error = sample_error = 0.0
    frames_shape_ok = (
        isinstance(frames, list)
        and bool(frames)
        and all(
            isinstance(frame, dict) and isinstance(frame.get("poses"), list) for frame in frames
        )
    )
    comparison_ready = frames_shape_ok and asset_ids and base_ok and steps_ok
    if not comparison_ready:
        base_error = endpoint_error = sample_error = math.inf
    else:
        first = {
            p["id"]: p
            for p in frames[0]["poses"]
            if isinstance(p, dict) and isinstance(p.get("id"), str)
        }
        base_error = max(
            (
                _pose_error(first[aid], assets_by_id[aid]["base"])
                for aid in asset_ids
                if aid in first and _pose_finite(first[aid])
            ),
            default=math.inf,
        )
        last_to = {}
        for step in valid_steps:
            last_to[step["assetId"]] = step["to"]
        last = {
            p["id"]: p
            for p in frames[-1]["poses"]
            if isinstance(p, dict) and isinstance(p.get("id"), str)
        }
        endpoint_error = max(
            (
                _pose_error(last[aid], last_to[aid])
                for aid in last_to
                if aid in last and _pose_finite(last[aid])
            ),
            default=0.0,
        )
        for frame in frames:
            if not _finite(frame.get("tSim")):
                sample_error = math.inf
                continue
            for pose in frame["poses"]:
                if not isinstance(pose, dict) or pose.get("id") not in assets_by_id:
                    sample_error = math.inf
                    continue
                if not _pose_finite(pose):
                    sample_error = math.inf
                    continue
                expected = _expected_pose(
                    pose["id"], frame["tSim"], assets_by_id[pose["id"]]["base"], valid_steps
                )
                sample_error = max(sample_error, _pose_error(pose, expected))
    _check(checks, "first_frame_is_base", base_error <= 1e-6, f"maxErr={base_error:.3e}")
    _check(
        checks, "last_frame_matches_plan_to", endpoint_error <= 1e-3, f"maxErr={endpoint_error:.3e}"
    )
    _check(
        checks, "polyline_and_yaw_resampling", sample_error <= 1e-3, f"maxErr={sample_error:.3e}"
    )

    measured_moving = 0
    label_disagreements = 0
    previous = None
    for frame in frames if isinstance(frames, list) else []:
        if not isinstance(frame, dict) or not isinstance(frame.get("poses"), list):
            previous = None
            continue
        current = {
            p["id"]: p
            for p in frame["poses"]
            if isinstance(p, dict) and isinstance(p.get("id"), str)
        }
        finite_poses = set(current) == expected_ids and all(
            _pose_finite(current[aid]) for aid in expected_ids
        )
        identities_previous = previous is not None and set(previous) == expected_ids
        changed = (
            finite_poses
            and identities_previous
            and all(_pose_finite(previous[aid]) for aid in expected_ids)
            and any(_pose_error(current[aid], previous[aid]) > 1e-9 for aid in expected_ids)
        )
        measured_moving += int(changed)
        labeled = any(isinstance(p, dict) and p.get("state") == "moving" for p in frame["poses"])
        label_disagreements += int(changed != labeled)
        previous = current
    _check(
        checks,
        "motion_measured",
        measured_moving > 0,
        f"movingFrames={measured_moving}/{len(frames or [])} "
        f"labelDisagreements={label_disagreements}",
    )

    return {
        "ok": all(c["pass"] for c in checks),
        "checks": checks,
        "metrics": {
            "movingFrames": measured_moving,
            "frameCount": len(frames or []),
            "movingRatio": round(measured_moving / len(frames), 6) if frames else 0.0,
            "firstFrameBaseMaxErr": base_error,
            "endpointMaxErr": endpoint_error,
            "resamplingMaxErr": sample_error,
            "motionLabelDisagreements": label_disagreements,
        },
    }


def _digest(value):
    return (
        isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value)
    )


def _relative_file(value):
    if (
        not isinstance(value, str)
        or not value
        or "\\" in value
        or pathlib.PurePosixPath(value).is_absolute()
    ):
        return False
    if pathlib.PureWindowsPath(value).is_absolute():
        return False
    return all(part not in {"", ".", ".."} for part in value.split("/"))


def _vector(value, length, positive=False):
    return (
        isinstance(value, list)
        and len(value) == length
        and all(_finite(v) and (not positive or v > 0) for v in value)
    )


def _no_secret_fields(value):
    if isinstance(value, dict):
        forbidden = {"apikey", "authorization", "modelurl", "signedurl", "downloadurl", "token"}
        return all(
            str(key).lower().replace("_", "").replace("-", "") not in forbidden
            and _no_secret_fields(item)
            for key, item in value.items()
        )
    if isinstance(value, list):
        return all(_no_secret_fields(item) for item in value)
    return True


def _audit_visual_sidecar(sidecar, entries, frames_by_id):
    checks = []
    _check(
        checks,
        "sidecar_1_1_visual_only",
        sidecar.get("visualOnly") is True
        and sidecar.get("backend") == "meshy"
        and sidecar.get("provider") == "meshy-image-to-3d-v1"
        and sidecar.get("mock") is False,
        "",
    )
    references = sidecar.get("references")
    _check(
        checks,
        "sidecar_1_1_references",
        isinstance(references, dict)
        and _relative_file(references.get("manifest"))
        and _digest(references.get("sha256")),
        str(references),
    )
    _check(
        checks,
        "sidecar_1_1_no_secret_fields",
        _no_secret_fields(sidecar),
        "API keys, authorization headers and signed model URLs are forbidden",
    )
    _check(
        checks,
        "sidecar_1_1_merged_filename",
        isinstance(sidecar.get("glb"), str)
        and bool(sidecar["glb"])
        and pathlib.PurePosixPath(sidecar["glb"]).name == sidecar["glb"],
        str(sidecar.get("glb")),
    )
    assets_ok = bool(entries)
    for entry in entries:
        if not isinstance(entry, dict):
            assets_ok = False
            continue
        aid = entry.get("id")
        frame_asset = frames_by_id.get(aid)
        glb = entry.get("glb")
        transform = entry.get("localTransform")
        bounds = entry.get("bounds")
        job = entry.get("job")
        request = job.get("request") if isinstance(job, dict) else None
        blender_bounds = bounds.get("blender") if isinstance(bounds, dict) else None
        assets_ok &= (
            isinstance(aid, str)
            and bool(aid)
            and aid not in {".", ".."}
            and "\\" not in aid
            and pathlib.PurePosixPath(aid).name == aid
            and len(aid.encode("utf-8")) <= 60
            and entry.get("node") == aid
            and entry.get("visualOnly") is True
            and frame_asset is not None
            and isinstance(frame_asset.get("footprint"), dict)
            and isinstance(glb, dict)
            and _relative_file(glb.get("uri"))
            and _digest(glb.get("sha256"))
            and isinstance(transform, dict)
            and transform.get("source") == "visual_fit"
            and transform.get("visualOnly") is True
            and transform.get("coordinateSpace") == "blender-xy-ground-z-up"
            and _vector(transform.get("scale"), 3, positive=True)
            and _vector(transform.get("translation"), 3)
            and transform.get("rotationQuaternion") == [0, 0, 0, 1]
            and transform.get("axisAssumptionVerified") is False
            and isinstance(transform.get("targetFootprintAntara"), dict)
            and all(
                _finite(transform["targetFootprintAntara"].get(k))
                and _finite(frame_asset["footprint"].get(k))
                and abs(transform["targetFootprintAntara"][k] - frame_asset["footprint"].get(k))
                <= 1e-9
                for k in ("width", "depth", "height")
            )
            and isinstance(bounds, dict)
            and bounds.get("upAxisAssumption") == "gltf-y-up.to-blender-z-up"
            and bounds.get("lengthUnitAssumption") == "m"
            and isinstance(blender_bounds, dict)
            and _vector(blender_bounds.get("min"), 3)
            and _vector(blender_bounds.get("max"), 3)
            and _vector(blender_bounds.get("size"), 3, positive=True)
            and all(
                abs(
                    blender_bounds["size"][i]
                    - (blender_bounds["max"][i] - blender_bounds["min"][i])
                )
                <= 1e-9
                for i in range(3)
            )
            and isinstance(job, dict)
            and job.get("provider") == "meshy"
            and job.get("api") == "image-to-3d/v1"
            and isinstance(job.get("localId"), str)
            and bool(job["localId"])
            and isinstance(job.get("providerTaskId"), str)
            and bool(job["providerTaskId"])
            and _relative_file(job.get("stateFile"))
            and job.get("status") == "succeeded"
            and _digest(job.get("referenceSha256"))
            and isinstance(request, dict)
            and set(request) <= {"seed", "target_formats", "enable_pbr", "auto_size"}
            and request.get("target_formats") == ["glb"]
            and request.get("enable_pbr") is True
            and isinstance(request.get("seed"), int)
            and not isinstance(request.get("seed"), bool)
            and isinstance(request.get("auto_size"), bool)
        )
    _check(checks, "sidecar_1_1_asset_provenance", assets_ok, f"assets={len(entries)}")
    return checks


def audit_sidecar(sidecar, data):
    checks = []
    schema = sidecar.get("schema") if isinstance(sidecar, dict) else None
    _check(
        checks,
        "sidecar_schema",
        schema in {SCHEMA_SIDECAR, SCHEMA_SIDECAR_1_1},
        str(schema),
    )
    if not isinstance(sidecar, dict):
        return {"ok": False, "checks": checks, "assets": []}

    frame_ids = _unique_ids(data.get("assets")) if isinstance(data, dict) else None
    sidecar_ids = _unique_ids(sidecar.get("assets"))
    _check(
        checks,
        "sidecar_asset_identity_exact",
        frame_ids is not None and sidecar_ids is not None and set(frame_ids) == set(sidecar_ids),
        f"frames={frame_ids} sidecar={sidecar_ids}",
    )

    entries = sidecar.get("assets") if isinstance(sidecar.get("assets"), list) else []
    nodes = [a.get("node") for a in entries if isinstance(a, dict)]
    nodes_ok = (
        bool(nodes)
        and all(isinstance(n, str) and n for n in nodes)
        and len(nodes) == len(set(nodes))
    )
    _check(checks, "sidecar_nodes_unique", nodes_ok, f"nodes={nodes}")
    _check(
        checks,
        "sidecar_furniture_only_scope",
        sidecar.get("contentScope") == "furniture-only",
        str(sidecar.get("contentScope")),
    )
    _check(
        checks,
        "sidecar_coordinate_contract",
        sidecar.get("coordinateContract") == COORDINATE_CONTRACT,
        str(sidecar.get("coordinateContract")),
    )
    _check(
        checks,
        "sidecar_glb_filename",
        isinstance(sidecar.get("glb"), str) and bool(sidecar["glb"]),
        str(sidecar.get("glb")),
    )
    digest = sidecar.get("glbSha256")
    _check(
        checks,
        "sidecar_glb_digest_declared",
        isinstance(digest, str)
        and len(digest) == 64
        and all(c in "0123456789abcdef" for c in digest),
        str(digest),
    )

    frame_assets = data.get("assets") if isinstance(data, dict) else None
    frames_by_id = (
        {a["id"]: a for a in frame_assets}
        if isinstance(frame_assets, list)
        and all(isinstance(a, dict) and isinstance(a.get("id"), str) for a in frame_assets)
        else {}
    )
    footprint_ok = True
    for entry in entries:
        if not isinstance(entry, dict):
            footprint_ok = False
            continue
        frame_asset = frames_by_id.get(entry.get("id"))
        entry_footprint = entry.get("footprint")
        frame_footprint = frame_asset.get("footprint") if isinstance(frame_asset, dict) else None
        footprint_ok &= (
            isinstance(entry_footprint, dict)
            and isinstance(frame_footprint, dict)
            and all(
                _finite(entry_footprint.get(k))
                and _finite(frame_footprint.get(k))
                and abs(entry_footprint[k] - frame_footprint[k]) <= 1e-9
                for k in ("width", "depth", "height")
            )
        )
    _check(checks, "sidecar_footprints_match_frames", footprint_ok, "")
    if schema == SCHEMA_SIDECAR_1_1:
        checks.extend(_audit_visual_sidecar(sidecar, entries, frames_by_id))
    return {"ok": all(c["pass"] for c in checks), "checks": checks, "assets": entries}


def audit_references(path, data):
    checks = []
    manifest_path = pathlib.Path(path)
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        return {
            "ok": False,
            "checks": [{"name": "references_load", "pass": False, "detail": str(error)}],
        }
    _check(
        checks,
        "references_schema",
        isinstance(manifest, dict) and manifest.get("schema") == SCHEMA_REFERENCES,
        str(manifest.get("schema") if isinstance(manifest, dict) else None),
    )
    if not isinstance(manifest, dict):
        return {"ok": False, "checks": checks}
    _check(
        checks,
        "references_coordinate_contract",
        manifest.get("coordinateContract") == COORDINATE_CONTRACT,
        str(manifest.get("coordinateContract")),
    )
    frame_ids = _unique_ids(data.get("assets")) if isinstance(data, dict) else None
    entries = manifest.get("assets")
    reference_ids = _unique_ids(entries)
    _check(
        checks,
        "references_asset_identity_exact",
        frame_ids is not None
        and reference_ids is not None
        and set(frame_ids) == set(reference_ids),
        f"frames={frame_ids} references={reference_ids}",
    )
    entries = entries if isinstance(entries, list) else []
    frame_assets = data.get("assets") if isinstance(data, dict) else None
    expected = (
        {asset["id"]: asset for asset in frame_assets}
        if isinstance(frame_assets, list)
        and all(
            isinstance(asset, dict) and isinstance(asset.get("id"), str) for asset in frame_assets
        )
        else {}
    )
    files_ok = bool(entries)
    for entry in entries:
        if not isinstance(entry, dict):
            files_ok = False
            continue
        image = entry.get("image")
        valid_path = _relative_file(image)
        image_path = manifest_path.parent / image if valid_path else None
        try:
            raw = b""
            if image_path:
                root = manifest_path.parent.resolve()
                resolved = image_path.resolve(strict=True)
                if not resolved.is_relative_to(root):
                    raise OSError("reference image escapes manifest package")
                raw = resolved.read_bytes()
            png_ok = raw.startswith(b"\x89PNG\r\n\x1a\n") and len(raw) > 33
            digest_ok = (
                isinstance(entry.get("sha256"), str)
                and entry["sha256"] == hashlib.sha256(raw).hexdigest()
            )
        except OSError:
            png_ok = False
            digest_ok = False
        footprint = entry.get("footprint")
        frame_asset = expected.get(entry.get("id"))
        frame_footprint = frame_asset.get("footprint") if isinstance(frame_asset, dict) else None
        footprint_ok = (
            isinstance(footprint, dict)
            and isinstance(frame_footprint, dict)
            and all(
                _finite(footprint.get(key))
                and footprint[key] > 0
                and _finite(frame_footprint.get(key))
                and abs(footprint[key] - frame_footprint[key]) <= 1e-9
                for key in ("width", "depth", "height")
            )
        )
        files_ok &= png_ok and digest_ok and footprint_ok and entry.get("visualOnly") is True
    _check(checks, "references_png_hash_footprint", files_ok, f"assets={len(entries)}")
    return {"ok": all(check["pass"] for check in checks), "checks": checks}


def sha256_file(path):
    digest = hashlib.sha256()
    with pathlib.Path(path).open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def inspect_glb(path, sidecar):
    checks = []
    raw = pathlib.Path(path).read_bytes()
    _check(checks, "glb_header", len(raw) >= 20 and raw[:4] == b"glTF", f"bytes={len(raw)}")
    if len(raw) < 20 or raw[:4] != b"glTF":
        return {"ok": False, "checks": checks, "rootNodes": []}
    version, declared = struct.unpack_from("<II", raw, 4)
    _check(
        checks,
        "glb_version_and_length",
        version == 2 and declared == len(raw),
        f"version={version} declared={declared} actual={len(raw)}",
    )
    offset = 12
    json_data = None
    while offset + 8 <= len(raw):
        length, kind = struct.unpack_from("<II", raw, offset)
        offset += 8
        if offset + length > len(raw):
            break
        if kind == 0x4E4F534A and json_data is None:
            json_data = json.loads(raw[offset : offset + length].decode("utf-8"))
        offset += length
    _check(checks, "glb_json_chunk", isinstance(json_data, dict), "")
    if not isinstance(json_data, dict):
        return {"ok": False, "checks": checks, "rootNodes": []}

    nodes = json_data.get("nodes")
    scene_index = json_data.get("scene", 0)
    scenes = json_data.get("scenes")
    scene = (
        scenes[scene_index]
        if isinstance(scenes, list)
        and isinstance(scene_index, int)
        and not isinstance(scene_index, bool)
        and 0 <= scene_index < len(scenes)
        else None
    )
    root_indices = scene.get("nodes") if isinstance(scene, dict) else None
    _check(
        checks,
        "glb_scene_roots",
        isinstance(nodes, list)
        and isinstance(root_indices, list)
        and bool(root_indices)
        and all(isinstance(i, int) and 0 <= i < len(nodes) for i in root_indices),
        f"roots={root_indices}",
    )

    entries = sidecar.get("assets") if isinstance(sidecar, dict) else []
    expected = (
        [a.get("node") for a in entries]
        if isinstance(entries, list)
        and all(isinstance(a, dict) and isinstance(a.get("node"), str) for a in entries)
        else []
    )
    roots = (
        [nodes[i].get("name") if isinstance(nodes[i], dict) else None for i in root_indices]
        if isinstance(nodes, list)
        and isinstance(root_indices, list)
        and all(isinstance(i, int) and 0 <= i < len(nodes) for i in root_indices)
        else []
    )
    _check(
        checks,
        "glb_roots_match_sidecar",
        bool(expected) and len(roots) == len(expected) and set(roots) == set(expected),
        f"glb={roots} sidecar={expected}",
    )
    actual_digest = sha256_file(path)
    expected_digest = sidecar.get("glbSha256") if isinstance(sidecar, dict) else None
    _check(
        checks,
        "glb_digest_matches_sidecar",
        actual_digest == expected_digest,
        f"actual={actual_digest} expected={expected_digest}",
    )
    expected_filename = sidecar.get("glb") if isinstance(sidecar, dict) else None
    _check(
        checks,
        "glb_filename_matches_sidecar",
        isinstance(sidecar, dict) and expected_filename == pathlib.Path(path).name,
        f"actual={pathlib.Path(path).name} expected={expected_filename}",
    )

    mesh_roots_ok = isinstance(nodes, list) and isinstance(root_indices, list)
    meshes = json_data.get("meshes")
    for root_index in root_indices if isinstance(root_indices, list) else []:
        if not isinstance(root_index, int) or not 0 <= root_index < len(nodes):
            mesh_roots_ok = False
            continue
        stack, seen = [root_index], set()
        has_mesh = False
        while stack:
            index = stack.pop()
            if index in seen or not isinstance(index, int) or not 0 <= index < len(nodes):
                continue
            seen.add(index)
            node = nodes[index]
            if not isinstance(node, dict):
                mesh_roots_ok = False
                continue
            mesh_index = node.get("mesh")
            has_mesh |= (
                isinstance(mesh_index, int)
                and not isinstance(mesh_index, bool)
                and isinstance(meshes, list)
                and 0 <= mesh_index < len(meshes)
            )
            children = node.get("children")
            if isinstance(children, list):
                stack.extend(children)
        mesh_roots_ok &= has_mesh
    _check(checks, "glb_furniture_roots_have_meshes", mesh_roots_ok, "")
    return {
        "ok": all(c["pass"] for c in checks),
        "checks": checks,
        "rootNodes": roots,
        "nodeCount": len(nodes) if isinstance(nodes, list) else 0,
        "meshCount": len(meshes) if isinstance(meshes, list) else 0,
    }


def run_contract_qa(data, sidecar_path, glb_path):
    try:
        frames_audit = audit_frames(data)
    except Exception as exc:
        frames_audit = {
            "checks": [{"name": "frames_audit", "pass": False, "detail": str(exc)}],
            "metrics": {},
        }
    checks = list(frames_audit["checks"])
    try:
        sidecar = json.loads(pathlib.Path(sidecar_path).read_text(encoding="utf-8"))
        sidecar_audit = audit_sidecar(sidecar, data)
        checks.extend(sidecar_audit["checks"])
    except (OSError, ValueError, TypeError) as exc:
        sidecar = None
        _check(checks, "sidecar_load", False, str(exc))
    try:
        glb_audit = inspect_glb(glb_path, sidecar if isinstance(sidecar, dict) else {})
        checks.extend(glb_audit["checks"])
    except (OSError, ValueError, TypeError, struct.error) as exc:
        glb_audit = {"rootNodes": [], "nodeCount": 0, "meshCount": 0}
        _check(checks, "glb_load", False, str(exc))
    metrics = frames_audit["metrics"]
    return {
        "schema": SCHEMA_QA,
        "ok": all(c["pass"] for c in checks),
        "checks": checks,
        "movingFrames": metrics.get("movingFrames", 0),
        "frameCount": metrics.get("frameCount", 0),
        "movingRatio": metrics.get("movingRatio", 0.0),
        "endpointMaxErr": metrics.get("endpointMaxErr"),
        "glb": {k: glb_audit.get(k) for k in ("rootNodes", "nodeCount", "meshCount")},
        "note": (
            "渲染侧 QA 只验视觉契约与位姿表消费；判定结论以 Antara furniture_ir.js 为准，"
            "动画非判定证据"
        ),
    }


def video_fps_matches(data, fps):
    timeline = data.get("timeline") if isinstance(data, dict) else None
    declared = timeline.get("fps") if isinstance(timeline, dict) else None
    return (
        isinstance(fps, int)
        and not isinstance(fps, bool)
        and fps > 0
        and isinstance(declared, int)
        and not isinstance(declared, bool)
        and declared == fps
    )


def pose_to_blender(pose):
    return (pose["x"], -pose["z"], 0.0), pose["yaw"]


def blender_pose_to_antara(location, yaw):
    return {"x": location[0], "z": -location[1], "yaw": yaw}

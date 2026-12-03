from __future__ import annotations

import copy
import importlib.util
import json
import math
import pathlib
import struct

import pytest

MODULE_PATH = pathlib.Path(__file__).resolve().parents[2] / "robomo/demo/antara_render_contract.py"
SPEC = importlib.util.spec_from_file_location("antara_render_contract", MODULE_PATH)
CONTRACT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CONTRACT)

FIXTURE_PATH = (
    pathlib.Path(__file__).resolve().parents[2] / "robomo/demo/antara_space_transition_frames.json"
)


def _frames():
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def _glb_document_bytes(document):
    payload = json.dumps(document, separators=(",", ":")).encode("utf-8")
    payload += b" " * (-len(payload) % 4)
    total = 12 + 8 + len(payload)
    return (
        struct.pack("<4sII", b"glTF", 2, total)
        + struct.pack("<II", len(payload), 0x4E4F534A)
        + payload
    )


def _glb_bytes(root_names):
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(root_names)))}],
        "nodes": [{"name": name, "mesh": 0} for name in root_names],
        "meshes": [{"primitives": [{"attributes": {}}]}],
    }
    return _glb_document_bytes(document)


def _sidecar(data, glb_path, node_by_id=None):
    node_by_id = node_by_id or {}
    return {
        "schema": CONTRACT.SCHEMA_SIDECAR,
        "contentScope": "furniture-only",
        "coordinateContract": CONTRACT.COORDINATE_CONTRACT,
        "glb": glb_path.name,
        "glbSha256": CONTRACT.sha256_file(glb_path),
        "assets": [
            {
                "id": asset["id"],
                "node": node_by_id.get(asset["id"], asset["id"]),
                "footprint": copy.deepcopy(asset["footprint"]),
            }
            for asset in data["assets"]
        ],
    }


def _write_package(tmp_path, data, node_by_id=None, extra_roots=()):
    roots = [node_by_id.get(a["id"], a["id"]) if node_by_id else a["id"] for a in data["assets"]]
    glb_path = tmp_path / "refined.glb"
    glb_path.write_bytes(_glb_bytes([*roots, *extra_roots]))
    sidecar = _sidecar(data, glb_path, node_by_id)
    sidecar_path = tmp_path / "deform_assets.json"
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    return sidecar_path, glb_path, sidecar


def _failed(audit, name):
    return [check for check in audit["checks"] if check["name"] == name and not check["pass"]]


def test_golden_fixture_contract_passes():
    audit = CONTRACT.audit_frames(_frames())
    assert audit["ok"], [check for check in audit["checks"] if not check["pass"]]
    assert audit["metrics"]["movingFrames"] == 568
    assert audit["metrics"]["endpointMaxErr"] == 0
    assert audit["metrics"]["resamplingMaxErr"] < 1e-3


def test_identity_check_rejects_same_count_id_swap():
    data = _frames()
    data["frames"][10]["poses"][0]["id"] = data["frames"][10]["poses"][1]["id"]
    audit = CONTRACT.audit_frames(data)
    assert _failed(audit, "frame_asset_identity_exact")
    assert not audit["ok"]


def test_non_finite_pose_is_rejected():
    data = _frames()
    data["frames"][20]["poses"][0]["x"] = math.nan
    audit = CONTRACT.audit_frames(data)
    assert _failed(audit, "frame_values_finite")
    assert not audit["ok"]


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (("assets",), None),
        (("steps",), None),
        (("timeline",), None),
        (("source",), None),
        (("frames",), None),
        (("frames", 10), None),
        (("frames", 10, "poses"), None),
        (("frames", 10, "poses", 0), None),
    ],
)
def test_malformed_frame_containers_fail_closed(path, value):
    data = _frames()
    target = data
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    audit = CONTRACT.audit_frames(data)
    assert not audit["ok"]


@pytest.mark.parametrize("target", ["base", "step_from"])
def test_incomplete_poses_fail_closed_without_qa_exception(tmp_path, target):
    data = _frames()
    if target == "base":
        data["assets"][0]["base"] = {"x": 0.0}
    else:
        data["steps"][0]["from"] = {"x": 0.0}
    sidecar_path, glb_path, _ = _write_package(tmp_path, data)
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert not qa["ok"]
    assert any(
        check["name"] in {"asset_bases_finite", "steps_valid"} and not check["pass"]
        for check in qa["checks"]
    )
    assert any(
        check["name"] == "first_frame_is_base" and not check["pass"] for check in qa["checks"]
    )


def test_active_step_must_match_simulation_time():
    data = _frames()
    data["frames"][100]["activeStep"] = 1
    audit = CONTRACT.audit_frames(data)
    assert _failed(audit, "active_step_matches_simulation_time")
    assert not audit["ok"]


def test_timeline_scale_and_source_hash_are_checked():
    data = _frames()
    data["timeline"]["timeScale"] += 0.01
    data["source"]["sceneHashVerified"] = False
    audit = CONTRACT.audit_frames(data)
    assert _failed(audit, "timeline_simulation_scale")
    assert _failed(audit, "source_provenance_declared")
    assert not audit["ok"]


def test_motion_is_measured_without_state_labels():
    data = _frames()
    for frame in data["frames"]:
        for pose in frame["poses"]:
            pose["state"] = "target"
    audit = CONTRACT.audit_frames(data)
    assert audit["ok"]
    assert audit["metrics"]["movingFrames"] == 568
    assert audit["metrics"]["motionLabelDisagreements"] > 0


def test_first_and_last_yaw_are_checked_with_wrap():
    data = _frames()
    data["frames"][0]["poses"][0]["yaw"] += 2 * math.pi
    data["frames"][-1]["poses"][0]["yaw"] += 0.01
    audit = CONTRACT.audit_frames(data)
    assert not _failed(audit, "first_frame_is_base")
    assert _failed(audit, "last_frame_matches_plan_to")


def test_polyline_resampling_rejects_off_path_pose():
    data = _frames()
    data["frames"][120]["poses"][0]["x"] += 0.01
    audit = CONTRACT.audit_frames(data)
    assert _failed(audit, "polyline_and_yaw_resampling")
    assert not audit["ok"]


def test_sidecar_node_mapping_is_authoritative(tmp_path):
    data = _frames()
    node_by_id = {asset["id"]: f"mesh__{asset['id']}" for asset in data["assets"]}
    sidecar_path, glb_path, _ = _write_package(tmp_path, data, node_by_id)
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert qa["ok"], [check for check in qa["checks"] if not check["pass"]]
    assert set(qa["glb"]["rootNodes"]) == set(node_by_id.values())


def test_same_name_glb_does_not_bypass_sidecar(tmp_path):
    data = _frames()
    sidecar_path, glb_path, sidecar = _write_package(tmp_path, data)
    sidecar["assets"][0]["node"] = "different_node"
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert _failed(qa, "glb_roots_match_sidecar")
    assert not qa["ok"]


def test_environment_root_in_furniture_glb_is_rejected(tmp_path):
    data = _frames()
    sidecar_path, glb_path, _ = _write_package(tmp_path, data, extra_roots=("floor", "wall_S_0"))
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert _failed(qa, "glb_roots_match_sidecar")
    assert not qa["ok"]


def test_glb_digest_mismatch_is_rejected(tmp_path):
    data = _frames()
    sidecar_path, glb_path, sidecar = _write_package(tmp_path, data)
    sidecar["glbSha256"] = "0" * 64
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert _failed(qa, "glb_digest_matches_sidecar")
    assert not qa["ok"]


def test_glb_filename_mismatch_is_rejected(tmp_path):
    data = _frames()
    sidecar_path, glb_path, sidecar = _write_package(tmp_path, data)
    sidecar["glb"] = "other.glb"
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert _failed(qa, "glb_filename_matches_sidecar")
    assert not qa["ok"]


def test_malformed_glb_is_rejected(tmp_path):
    data = _frames()
    sidecar_path, glb_path, sidecar = _write_package(tmp_path, data)
    glb_path.write_bytes(b"not a glb")
    sidecar["glbSha256"] = CONTRACT.sha256_file(glb_path)
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert _failed(qa, "glb_header")
    assert not qa["ok"]


@pytest.mark.parametrize(
    "document",
    [
        {"scene": "bad", "scenes": [], "nodes": []},
        {"scene": 0, "scenes": [{"nodes": [None]}], "nodes": []},
        {"scene": 0, "scenes": [{"nodes": [0]}], "nodes": [None]},
    ],
)
def test_malformed_glb_document_fails_closed(tmp_path, document):
    data = _frames()
    sidecar_path, glb_path, sidecar = _write_package(tmp_path, data)
    glb_path.write_bytes(_glb_document_bytes(document))
    sidecar["glbSha256"] = CONTRACT.sha256_file(glb_path)
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert not qa["ok"]


def test_missing_sidecar_fails_closed(tmp_path):
    data = _frames()
    _, glb_path, _ = _write_package(tmp_path, data)
    qa = CONTRACT.run_contract_qa(data, tmp_path / "missing.json", glb_path)
    assert _failed(qa, "sidecar_load")
    assert not qa["ok"]


def test_sidecar_footprint_mismatch_is_rejected(tmp_path):
    data = _frames()
    sidecar_path, glb_path, sidecar = _write_package(tmp_path, data)
    sidecar["assets"][0]["footprint"]["width"] += 0.001
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert _failed(qa, "sidecar_footprints_match_frames")
    assert not qa["ok"]


@pytest.mark.parametrize(
    "sidecar_value", [None, [], {"schema": CONTRACT.SCHEMA_SIDECAR, "assets": None}]
)
def test_malformed_sidecar_containers_fail_closed(tmp_path, sidecar_value):
    data = _frames()
    _, glb_path, _ = _write_package(tmp_path, data)
    sidecar_path = tmp_path / "deform_assets.json"
    sidecar_path.write_text(json.dumps(sidecar_value), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert not qa["ok"]


def test_sidecar_coordinate_contract_is_mandatory(tmp_path):
    data = _frames()
    sidecar_path, glb_path, sidecar = _write_package(tmp_path, data)
    sidecar["coordinateContract"] = "unverified"
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert _failed(qa, "sidecar_coordinate_contract")
    assert not qa["ok"]


def _write_references(tmp_path, data):
    directory = tmp_path / "references"
    directory.mkdir(exist_ok=True)
    entries = []
    for asset in data["assets"]:
        image = directory / f"{asset['id']}.png"
        image.write_bytes(b"\x89PNG\r\n\x1a\n" + b"reference" * 4)
        entries.append(
            {
                "id": asset["id"],
                "image": str(pathlib.Path("references") / image.name),
                "sha256": CONTRACT.sha256_file(image),
                "footprint": copy.deepcopy(asset["footprint"]),
                "visualOnly": True,
            }
        )
    manifest = {
        "schema": CONTRACT.SCHEMA_REFERENCES,
        "coordinateContract": CONTRACT.COORDINATE_CONTRACT,
        "assets": entries,
    }
    path = tmp_path / "references.json"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    return path, manifest


def test_golden_fixture_references_pass(tmp_path):
    data = _frames()
    path, _ = _write_references(tmp_path, data)
    assert CONTRACT.audit_references(path, data)["ok"]


def test_references_reject_missing_identity_and_changed_image(tmp_path):
    data = _frames()
    path, manifest = _write_references(tmp_path, data)
    manifest["assets"].pop()
    path.write_text(json.dumps(manifest), encoding="utf-8")
    assert _failed(CONTRACT.audit_references(path, data), "references_asset_identity_exact")
    path, manifest = _write_references(tmp_path, data)
    (path.parent / "references" / f"{data['assets'][0]['id']}.png").write_bytes(b"changed")
    assert _failed(CONTRACT.audit_references(path, data), "references_png_hash_footprint")


def test_references_reject_path_traversal(tmp_path):
    data = _frames()
    path, manifest = _write_references(tmp_path, data)
    manifest["assets"][0]["image"] = "../outside.png"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    assert _failed(CONTRACT.audit_references(path, data), "references_png_hash_footprint")


def _visual_sidecar(data):
    return {
        "schema": CONTRACT.SCHEMA_SIDECAR_1_1,
        "backend": "meshy",
        "provider": "meshy-image-to-3d-v1",
        "mock": False,
        "visualOnly": True,
        "contentScope": "furniture-only",
        "coordinateContract": CONTRACT.COORDINATE_CONTRACT,
        "glb": "refined.glb",
        "glbSha256": "0" * 64,
        "references": {"manifest": "references.json", "sha256": "1" * 64},
        "assets": [
            {
                "id": asset["id"],
                "node": asset["id"],
                "footprint": copy.deepcopy(asset["footprint"]),
                "visualOnly": True,
                "glb": {"uri": f"meshy_models/{asset['id']}.glb", "sha256": "2" * 64},
                "localTransform": {
                    "source": "visual_fit",
                    "visualOnly": True,
                    "coordinateSpace": "blender-xy-ground-z-up",
                    "scale": [1.0, 1.0, 1.0],
                    "translation": [0.0, 0.0, 0.0],
                    "rotationQuaternion": [0, 0, 0, 1],
                    "targetFootprintAntara": copy.deepcopy(asset["footprint"]),
                    "axisAssumptionVerified": False,
                },
                "bounds": {
                    "blender": {
                        "min": [0.0, 0.0, 0.0],
                        "max": [
                            asset["footprint"]["width"],
                            asset["footprint"]["depth"],
                            asset["footprint"]["height"],
                        ],
                        "size": [
                            asset["footprint"]["width"],
                            asset["footprint"]["depth"],
                            asset["footprint"]["height"],
                        ],
                    },
                    "upAxisAssumption": "gltf-y-up.to-blender-z-up",
                    "lengthUnitAssumption": "m",
                },
                "job": {
                    "provider": "meshy",
                    "api": "image-to-3d/v1",
                    "localId": f"local-{asset['id']}",
                    "providerTaskId": f"task-{asset['id']}",
                    "stateFile": f"meshy_jobs/{asset['id']}.json",
                    "status": "succeeded",
                    "referenceSha256": "3" * 64,
                    "request": {
                        "seed": 1,
                        "target_formats": ["glb"],
                        "enable_pbr": True,
                        "auto_size": True,
                    },
                },
            }
            for asset in data["assets"]
        ],
    }


def test_visual_sidecar_1_1_passes_merged_glb_qa(tmp_path):
    data = _frames()
    sidecar = _visual_sidecar(data)
    assert CONTRACT.audit_sidecar(sidecar, data)["ok"]
    glb_path = tmp_path / "refined.glb"
    glb_path.write_bytes(_glb_bytes([asset["id"] for asset in data["assets"]]))
    sidecar["glbSha256"] = CONTRACT.sha256_file(glb_path)
    sidecar_path = tmp_path / "deform_assets.json"
    sidecar_path.write_text(json.dumps(sidecar), encoding="utf-8")
    qa = CONTRACT.run_contract_qa(data, sidecar_path, glb_path)
    assert qa["ok"], [check for check in qa["checks"] if not check["pass"]]


@pytest.mark.parametrize(
    "mutation",
    [
        lambda sidecar: sidecar["assets"][0]["job"]["request"].update(prompt="text fallback"),
        lambda sidecar: sidecar["assets"][0]["job"].update(modelUrl="https://signed.invalid/model"),
        lambda sidecar: sidecar.update(apiKey="secret"),
        lambda sidecar: sidecar["assets"][0]["localTransform"].update(visualOnly=False),
        lambda sidecar: sidecar["assets"][0]["glb"].update(uri="../outside.glb"),
        lambda sidecar: sidecar["assets"][0]["job"]["request"].update(target_formats=["gltf"]),
    ],
)
def test_visual_sidecar_1_1_rejects_fallback_secrets_and_unsafe_paths(mutation):
    data = _frames()
    sidecar = _visual_sidecar(data)
    mutation(sidecar)
    audit = CONTRACT.audit_sidecar(sidecar, data)
    assert not audit["ok"]


@pytest.mark.parametrize(
    "mutation",
    [
        lambda sidecar: sidecar["assets"][0].update(glb=None),
        lambda sidecar: sidecar["assets"][0].update(job=None),
        lambda sidecar: sidecar["assets"][0].update(localTransform=None),
        lambda sidecar: sidecar["assets"][0].update(bounds=None),
        lambda sidecar: sidecar.update(references=None),
        lambda sidecar: sidecar["assets"][0]["job"].update(request=None),
    ],
)
def test_visual_sidecar_1_1_malformed_containers_fail_closed(mutation):
    sidecar = _visual_sidecar(_frames())
    mutation(sidecar)
    assert not CONTRACT.audit_sidecar(sidecar, _frames())["ok"]


def test_references_reject_symlink_escape(tmp_path):
    data = _frames()
    path, manifest = _write_references(tmp_path, data)
    outside = tmp_path.parent / f"{tmp_path.name}-outside.png"
    outside.write_bytes(b"\x89PNG\r\n\x1a\n" + b"outside" * 8)
    link = path.parent / "references" / f"{data['assets'][0]['id']}.png"
    link.unlink()
    link.symlink_to(outside)
    manifest["assets"][0]["sha256"] = CONTRACT.sha256_file(outside)
    path.write_text(json.dumps(manifest), encoding="utf-8")
    assert _failed(CONTRACT.audit_references(path, data), "references_png_hash_footprint")


def test_video_fps_must_match_frames_timeline():
    data = _frames()
    assert CONTRACT.video_fps_matches(data, data["timeline"]["fps"])
    assert not CONTRACT.video_fps_matches(data, data["timeline"]["fps"] + 1)
    assert not CONTRACT.video_fps_matches(data, True)
    assert not CONTRACT.video_fps_matches(None, 24)
    data["timeline"] = None
    assert not CONTRACT.video_fps_matches(data, 24)
    data["timeline"] = {"fps": 0}
    assert not CONTRACT.video_fps_matches(data, 0)


def test_room_floor_coordinate_mapping_round_trips():
    assert CONTRACT.pose_to_blender({"x": 0.0, "z": 0.0, "yaw": 0.0}) == ((0.0, 0.0, 0.0), 0.0)
    assert CONTRACT.pose_to_blender({"x": 1.0, "z": 0.0, "yaw": 0.0})[0] == (1.0, 0.0, 0.0)
    assert CONTRACT.pose_to_blender({"x": 0.0, "z": 1.0, "yaw": 0.0})[0] == (0.0, -1.0, 0.0)
    for pose in (
        {"x": 1.25, "z": -2.5, "yaw": 0.0},
        {"x": -0.5, "z": 3.0, "yaw": math.pi - 0.01},
        {"x": 0.0, "z": 0.0, "yaw": -math.pi + 0.01},
    ):
        location, yaw = CONTRACT.pose_to_blender(pose)
        assert location == pytest.approx((pose["x"], -pose["z"], 0.0))
        restored = CONTRACT.blender_pose_to_antara(location, yaw)
        assert restored["x"] == pytest.approx(pose["x"])
        assert restored["z"] == pytest.approx(pose["z"])
        assert math.atan2(
            math.sin(restored["yaw"] - pose["yaw"]), math.cos(restored["yaw"] - pose["yaw"])
        ) == pytest.approx(0.0)

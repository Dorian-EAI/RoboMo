from __future__ import annotations

import json
import struct
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest

import robomotion.meshy_image_to_3d as meshy_provider
from robomotion.meshy_image_to_3d import (
    JOB_SCHEMA,
    HTTPResponse,
    MeshyImageTo3DProvider,
    load_state,
    validate_visual_glb,
)


def glb_bytes(*, indices=(0, 1, 2), position_values=(0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 1.0, 1.0)):
    positions = struct.pack("<9f", *position_values)
    index_data = struct.pack("<3H", *indices)
    binary = positions + index_data + b"\0" * ((-len(positions) - len(index_data)) % 4)
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "furniture"}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3"},
            {"bufferView": 1, "componentType": 5123, "count": 3, "type": "SCALAR"},
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(positions)},
            {"buffer": 0, "byteOffset": len(positions), "byteLength": len(index_data)},
        ],
        "buffers": [{"byteLength": len(binary)}],
    }
    payload = json.dumps(document, separators=(",", ":")).encode()
    payload += b" " * (-len(payload) % 4)
    total = 12 + 8 + len(payload) + 8 + len(binary)
    return (
        struct.pack("<4sII", b"glTF", 2, total)
        + struct.pack("<II", len(payload), 0x4E4F534A)
        + payload
        + struct.pack("<II", len(binary), 0x004E4942)
        + binary
    )


class Clock:
    def __init__(self):
        self.value = datetime(2026, 11, 25, tzinfo=UTC)

    def now(self):
        return self.value

    def sleep(self, seconds):
        self.value += timedelta(seconds=seconds)


class FakeTransport:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, method, url, headers, body, timeout):
        self.calls.append((method, url, headers, body, timeout))
        if not self.responses:
            raise AssertionError("unexpected provider request")
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


def response(status, value=None, headers=None, body=None):
    if body is None:
        body = json.dumps(value or {}).encode()
    return HTTPResponse(status, headers or {}, body)


def setup_job(tmp_path, transport, *, footprint=None, clock=None):
    image = tmp_path / "chair.png"
    image.write_bytes(b"reference-image")
    state_path = tmp_path / "jobs" / "chair.json"
    output = tmp_path / "visuals" / "chair.glb"
    provider = MeshyImageTo3DProvider(
        transport=transport, now=(clock or Clock()).now, sleep=lambda _: None
    )
    state = provider.submit(
        state_path=state_path,
        image_path=image,
        asset_id="chair",
        output_path=output,
        footprint=footprint or {"width": 1.0, "depth": 1.0, "height": 1.0},
        seed=7,
        auto_size=True,
        api_key="test-only-key",
        base_url="https://provider.invalid",
    )
    return provider, state_path, output, state


def test_create_poll_download_validate_and_persist_without_secrets(tmp_path):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(
                200,
                {
                    "status": "SUCCEEDED",
                    "model_urls": {"glb": "https://signed.invalid/model.glb?sig=secret"},
                },
            ),
            response(200, body=glb_bytes()),
        ]
    )
    provider, state_path, output, state = setup_job(tmp_path, transport)
    assert state["providerTaskId"] == "task-1"
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["status"] == "succeeded"
    assert output.read_bytes() == glb_bytes()
    assert state["glbValidation"]["triangleCount"] == 1
    assert state["visualNormalization"]["scale"] == [0.5, 0.5, 0.5]
    serialized = state_path.read_text()
    assert "test-only-key" not in serialized
    assert "signed.invalid" not in serialized
    assert "sig=secret" not in serialized
    create_body = json.loads(transport.calls[0][3])
    assert create_body["image_url"].startswith("data:image/png;base64,")
    assert create_body["target_formats"] == ["glb"]
    assert create_body["seed"] == 7


def test_visual_normalization_matches_blender_gltf_axis_conversion():
    report, normalization = validate_visual_glb(
        glb_bytes(position_values=(1, 2, 3, 3, 2, 5, 1, 6, 7)),
        {"width": 4.0, "depth": 6.0, "height": 8.0},
    )
    assert report["rawBoundsBlender"]["min"] == pytest.approx([1, -7, 2])
    assert report["rawBoundsBlender"]["max"] == pytest.approx([3, -3, 6])
    assert normalization["scale"] == pytest.approx([1.5, 1.5, 1.5])
    assert normalization["translation"] == pytest.approx([-3, 7.5, -3])
    scaled_min = [
        report["rawBoundsBlender"]["min"][axis] * 1.5 + normalization["translation"][axis]
        for axis in range(3)
    ]
    scaled_max = [
        report["rawBoundsBlender"]["max"][axis] * 1.5 + normalization["translation"][axis]
        for axis in range(3)
    ]
    assert scaled_min == pytest.approx([-1.5, -3, 0])
    assert scaled_max == pytest.approx([1.5, 3, 6])


@pytest.mark.parametrize(
    "model_url",
    [
        "file:///etc/passwd",
        "http://signed.invalid/model.glb",
        "https://user:password@signed.invalid/model.glb",
        "https://signed.invalid:invalid/model.glb",
    ],
)
def test_unsafe_model_url_is_never_requested(tmp_path, model_url):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(200, {"status": "SUCCEEDED", "model_urls": {"glb": model_url}}),
        ]
    )
    provider, state_path, output, _ = setup_job(tmp_path, transport)
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["status"] == "pending"
    assert state["error"]["code"] == "download_rejected"
    assert [call[0] for call in transport.calls] == ["POST", "GET"]
    assert not output.exists()
    assert model_url not in state_path.read_text()


@pytest.mark.parametrize(
    "address", ["127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "::1"]
)
def test_default_transport_rejects_private_dns_destinations(monkeypatch, address):
    monkeypatch.setattr(
        meshy_provider.socket,
        "getaddrinfo",
        lambda *args, **kwargs: [(2, 1, 6, "", (address, 443))],
    )
    with pytest.raises(ValueError, match="non-public"):
        meshy_provider._default_transport("GET", "https://cdn.example/model.glb", {}, None, 1)


def test_default_transport_never_follows_redirects():
    assert (
        meshy_provider._NoRedirect().redirect_request(
            None, None, 302, "Found", {}, "http://127.0.0.1/model.glb"
        )
        is None
    )


@pytest.mark.parametrize("status", ["delete_pending", "delete_failed", "remote_still_running"])
def test_delete_states_cannot_be_laundered_by_resume_or_stop(tmp_path, status):
    transport = FakeTransport([response(200, {"result": "task-1"})])
    provider, state_path, _, state = setup_job(tmp_path, transport)
    state["status"] = status
    state_path.write_text(json.dumps(state))
    resumed = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=False
    )
    stopped = provider.stop_waiting(state_path)
    assert resumed["status"] == status
    assert stopped["status"] == status
    assert [call[0] for call in transport.calls] == ["POST"]


def test_concurrent_submit_creates_only_one_provider_job(tmp_path):
    image = tmp_path / "chair.png"
    image.write_bytes(b"reference-image")
    state_path = tmp_path / "jobs" / "chair.json"
    transport = FakeTransport([response(200, {"result": "task-1"})])
    provider = MeshyImageTo3DProvider(transport=transport)
    kwargs = {
        "state_path": state_path,
        "image_path": image,
        "asset_id": "chair",
        "output_path": tmp_path / "visuals" / "chair.glb",
        "footprint": None,
        "seed": 7,
        "auto_size": True,
        "api_key": "test-only-key",
        "base_url": "https://provider.invalid",
    }
    succeeded = rejected = 0
    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(provider.submit, **kwargs) for _ in range(2)]
        for future in futures:
            try:
                future.result()
                succeeded += 1
            except ValueError:
                rejected += 1
    assert (succeeded, rejected) == (1, 1)
    assert [call[0] for call in transport.calls] == ["POST"]


def test_crash_during_submit_is_unknown_and_never_resent(tmp_path):
    transport = FakeTransport([response(200, {"result": "task-1"})])
    provider, state_path, _, _ = setup_job(tmp_path, transport)
    state = load_state(state_path)
    state["status"] = "submitting"
    state["providerTaskId"] = None
    state_path.write_text(json.dumps(state))
    resumed = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert resumed["status"] == "create_unknown"
    assert [call[0] for call in transport.calls] == ["POST"]


def test_resume_rejects_unexpected_output_and_reference_paths(tmp_path):
    transport = FakeTransport([response(200, {"result": "task-1"})])
    provider, state_path, output, _ = setup_job(tmp_path, transport)
    with pytest.raises(ValueError, match="output path"):
        provider.resume(
            state_path,
            api_key="test-only-key",
            base_url="https://provider.invalid",
            once=True,
            expected_output=tmp_path / "other.glb",
        )
    state = load_state(state_path)
    state["providerTaskId"] = None
    state["referenceFile"] = "../outside.png"
    state_path.write_text(json.dumps(state))
    resumed = provider.resume(
        state_path,
        api_key="test-only-key",
        base_url="https://provider.invalid",
        once=True,
        expected_output=output,
    )
    assert resumed["status"] == "failed"
    assert resumed["error"]["code"] == "invalid_state"
    assert [call[0] for call in transport.calls] == ["POST"]


def test_restart_resumes_same_provider_task_without_recreate(tmp_path):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(200, {"status": "IN_PROGRESS", "progress": 40}),
            response(
                200,
                {"status": "SUCCEEDED", "model_urls": {"glb": "https://signed.invalid/model.glb"}},
            ),
            response(200, body=glb_bytes()),
        ]
    )
    provider, state_path, _, _ = setup_job(tmp_path, transport)
    first = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert first["status"] == "pending"
    restarted = MeshyImageTo3DProvider(transport=transport)
    final = restarted.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=False
    )
    assert final["status"] == "succeeded"
    methods = [call[0] for call in transport.calls]
    assert methods == ["POST", "GET", "GET", "GET"]


def test_missing_local_glb_is_recovered_by_repolling_without_recreate(tmp_path):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(
                200,
                {"status": "SUCCEEDED", "model_urls": {"glb": "https://signed.invalid/model.glb"}},
            ),
            response(200, body=glb_bytes()),
        ]
    )
    provider, state_path, output, _ = setup_job(tmp_path, transport)
    provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    output.unlink()
    recovery_transport = FakeTransport(
        [
            response(
                200,
                {"status": "SUCCEEDED", "model_urls": {"glb": "https://signed.invalid/fresh.glb"}},
            ),
            response(200, body=glb_bytes()),
        ]
    )
    restarted = MeshyImageTo3DProvider(transport=recovery_transport)
    state = restarted.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["status"] == "succeeded"
    assert output.read_bytes() == glb_bytes()
    assert [call[0] for call in recovery_transport.calls] == ["GET", "GET"]


@pytest.mark.parametrize("failure", [response(429, headers={"Retry-After": "17"}), response(503)])
def test_poll_429_and_5xx_are_retryable(tmp_path, failure):
    transport = FakeTransport([response(200, {"result": "task-1"}), failure])
    clock = Clock()
    provider, state_path, _, _ = setup_job(tmp_path, transport, clock=clock)
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["status"] == "pending"
    assert state["error"] is None or state["error"]["code"] in {
        "create_retryable",
        "download_retryable",
    }
    if failure.status == 429:
        assert datetime.fromisoformat(state["nextPollAt"]) == clock.now() + timedelta(seconds=17)


def test_poll_network_timeout_is_retryable(tmp_path):
    transport = FakeTransport([response(200, {"result": "task-1"}), TimeoutError("timed out")])
    provider, state_path, _, _ = setup_job(tmp_path, transport)
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["status"] == "pending"
    assert state["providerTaskId"] == "task-1"


def test_deadline_stops_local_waiting_without_remote_cancel(tmp_path):
    clock = Clock()
    transport = FakeTransport(
        [response(200, {"result": "task-1"}), response(200, {"status": "IN_PROGRESS"})]
    )
    provider, state_path, _, _ = setup_job(tmp_path, transport, clock=clock)
    state = load_state(state_path)
    state["waitDeadline"] = clock.now().isoformat()
    state_path.write_text(json.dumps(state))
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=False
    )
    assert state["status"] == "abandoned_locally"
    assert [call[0] for call in transport.calls] == ["POST"]
    assert provider.stop_waiting(state_path)["status"] == "abandoned_locally"


@pytest.mark.parametrize(
    "create_response", [TimeoutError("timeout"), response(503), response(200, {"unexpected": True})]
)
def test_unknown_create_is_never_automatically_resent(tmp_path, create_response):
    transport = FakeTransport([create_response])
    _, state_path, _, state = setup_job(tmp_path, transport)
    assert state["status"] == "create_unknown"
    assert state["providerTaskId"] is None
    provider = MeshyImageTo3DProvider(transport=transport)
    resumed = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=False
    )
    assert resumed["status"] == "create_unknown"
    assert len(transport.calls) == 1
    assert provider.stop_waiting(state_path)["status"] == "create_unknown"
    deleted = provider.delete_remote(
        state_path, api_key="test-only-key", base_url="https://provider.invalid"
    )
    assert deleted["status"] == "delete_failed"
    assert deleted["error"]["code"] == "delete_unknown_task"
    assert len(transport.calls) == 1


def test_create_429_can_retry_without_becoming_unknown(tmp_path):
    transport = FakeTransport(
        [
            response(429, headers={"Retry-After": "0"}),
            response(200, {"result": "task-1"}),
            response(200, {"status": "IN_PROGRESS"}),
        ]
    )
    provider, state_path, _, state = setup_job(tmp_path, transport)
    assert state["status"] == "pending"
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["providerTaskId"] == "task-1"


def test_remote_expired_is_terminal(tmp_path):
    transport = FakeTransport(
        [response(200, {"result": "task-1"}), response(200, {"status": "EXPIRED"})]
    )
    provider, state_path, output, _ = setup_job(tmp_path, transport)
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["status"] == "remote_expired"
    assert not output.exists()


def test_download_failure_repolls_for_fresh_url_and_downloads_immediately(tmp_path):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(
                200,
                {"status": "SUCCEEDED", "model_urls": {"glb": "https://signed.invalid/old.glb"}},
            ),
            response(503),
            response(
                200,
                {"status": "SUCCEEDED", "model_urls": {"glb": "https://signed.invalid/new.glb"}},
            ),
            response(200, body=glb_bytes()),
        ]
    )
    provider, state_path, output, _ = setup_job(tmp_path, transport)
    first = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert first["status"] == "pending"
    assert first["glbSha256"] is None
    final = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=False
    )
    assert final["status"] == "succeeded"
    assert output.exists()
    assert "new.glb" in transport.calls[-1][1]
    assert "old.glb" not in state_path.read_text()


def test_invalid_glb_fails_without_output(tmp_path):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(
                200,
                {"status": "SUCCEEDED", "model_urls": {"glb": "https://signed.invalid/model.glb"}},
            ),
            response(200, body=b"not-glb"),
        ]
    )
    provider, state_path, output, _ = setup_job(tmp_path, transport)
    state = provider.resume(
        state_path, api_key="test-only-key", base_url="https://provider.invalid", once=True
    )
    assert state["status"] == "failed"
    assert state["error"]["code"] == "invalid_glb"
    assert not output.exists()


def test_delete_409_means_remote_still_running_then_delete_succeeds(tmp_path):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(409, {"message": "still running"}),
            response(204),
        ]
    )
    provider, state_path, _, _ = setup_job(tmp_path, transport)
    state = provider.delete_remote(
        state_path, api_key="test-only-key", base_url="https://provider.invalid"
    )
    assert state["status"] == "remote_still_running"
    assert state["providerTaskId"] == "task-1"
    state = provider.delete_remote(
        state_path, api_key="test-only-key", base_url="https://provider.invalid"
    )
    assert state["status"] == "deleted"
    assert [call[0] for call in transport.calls] == ["POST", "DELETE", "DELETE"]


def test_delete_network_failure_preserves_local_model(tmp_path):
    transport = FakeTransport(
        [
            response(200, {"result": "task-1"}),
            response(
                200,
                {"status": "SUCCEEDED", "model_urls": {"glb": "https://signed.invalid/model.glb"}},
            ),
            response(200, body=glb_bytes()),
            TimeoutError("delete timeout"),
        ]
    )
    provider, state_path, output, _ = setup_job(tmp_path, transport)
    assert (
        provider.resume(
            state_path, api_key="test-only-key", base_url="https://provider.invalid", once=False
        )["status"]
        == "succeeded"
    )
    state = provider.delete_remote(
        state_path, api_key="test-only-key", base_url="https://provider.invalid"
    )
    assert state["status"] == "delete_failed"
    assert state["glbSha256"]
    assert output.exists()


def test_missing_key_reference_and_unsafe_identity_fail_closed(tmp_path):
    image = tmp_path / "chair.png"
    image.write_bytes(b"image")
    provider = MeshyImageTo3DProvider(transport=FakeTransport([]))
    kwargs = {
        "state_path": tmp_path / "job.json",
        "image_path": image,
        "asset_id": "chair",
        "output_path": tmp_path / "chair.glb",
        "footprint": None,
        "seed": 0,
        "auto_size": True,
        "api_key": "test-only-key",
        "base_url": "https://provider.invalid",
    }
    with pytest.raises(ValueError, match="API key"):
        provider.submit(**{**kwargs, "api_key": ""})
    with pytest.raises(ValueError, match="reference image"):
        provider.submit(**{**kwargs, "image_path": tmp_path / "missing.png"})
    with pytest.raises(ValueError, match="safe file name"):
        provider.submit(**{**kwargs, "asset_id": "../chair"})
    with pytest.raises(ValueError, match="safe file name"):
        provider.submit(**{**kwargs, "asset_id": "椅" * 31})


def test_glb_validator_rejects_bad_indices_nonfinite_and_degenerate_geometry():
    with pytest.raises(ValueError, match="index exceeds"):
        validate_visual_glb(glb_bytes(indices=(0, 1, 9)))
    with pytest.raises(ValueError, match="NaN"):
        validate_visual_glb(glb_bytes(position_values=(0, 0, 0, float("nan"), 0, 0, 0, 1, 0)))
    with pytest.raises(ValueError, match="degenerate"):
        validate_visual_glb(glb_bytes(position_values=(0, 0, 0, 0, 0, 0, 0, 0, 0)))
    broken = bytearray(glb_bytes())
    struct.pack_into("<I", broken, 8, len(broken) - 4)
    with pytest.raises(ValueError, match="declared length"):
        validate_visual_glb(bytes(broken))


def test_state_schema_and_visual_only_are_explicit(tmp_path):
    _, state_path, _, state = setup_job(
        tmp_path, FakeTransport([response(200, {"result": "task-1"})])
    )
    assert state["schema"] == JOB_SCHEMA
    assert state["visualOnly"] is True
    assert load_state(state_path)["capability"] == "model.image_to_3d"

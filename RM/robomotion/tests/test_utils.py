from robomotion.utils import atomic_write_text, canonical_json, sha256_bytes, sha256_file


def test_canonical_json_is_order_independent() -> None:
    assert canonical_json({"b": 2, "a": 1}) == canonical_json({"a": 1, "b": 2})


def test_atomic_write_and_hash(tmp_path) -> None:
    path = atomic_write_text(tmp_path / "artifact.txt", "robot\n")
    assert path.read_text() == "robot\n"
    assert sha256_file(path) == sha256_bytes(b"robot\n")


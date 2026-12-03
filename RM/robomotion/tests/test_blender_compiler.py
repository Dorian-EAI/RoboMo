from __future__ import annotations

import hashlib
from pathlib import Path

import pytest

from robomotion.blender_compiler import (
    BlenderCompiler,
    compile_blender_script,
    generate_blender_script,
)
from robomotion.errors import CompilationError


def _compiler_spec() -> dict:
    return {
        "schema_version": "1.0.0",
        "fps": 2.0,
        "duration_seconds": 1.0,
        "rig": {
            "coordinate_system": "ros_rep_103_x_forward_y_left_z_up",
            "links": [
                {
                    "name": "base link",
                    "visuals": [
                        {
                            "name": "housing",
                            "kind": "box",
                            "box_size_m": [1.0, 0.8, 0.2],
                            "origin": {"xyz_m": [0.0, 0.0, 0.1], "rpy_rad": [0.0, 0.0, 0.0]},
                            "rgba": [0.1, 0.2, 0.8, 1.0],
                        }
                    ],
                },
                {
                    "name": "arm",
                    "visuals": [
                        {
                            "kind": "cylinder",
                            "cylinder_radius_m": 0.08,
                            "cylinder_length_m": 1.0,
                        }
                    ],
                },
                {
                    "name": "tool",
                    "visuals": [{"kind": "sphere", "sphere_radius_m": 0.12}],
                },
            ],
            "joints": [
                {
                    "name": "shoulder/yaw",
                    "joint_type": "revolute",
                    "parent": "base link",
                    "child": "arm",
                    "origin": {"xyz_m": [0.0, 0.0, 0.2], "rpy_rad": [0.0, 0.0, 0.0]},
                    "axis": [0.0, 1.0, 0.0],
                },
                {
                    "name": "slide",
                    "joint_type": "prismatic",
                    "parent": "arm",
                    "child": "tool",
                    "origin": {"xyz_m": [0.0, 0.0, 1.0], "rpy_rad": [0.0, 0.0, 0.0]},
                    "axis": [0.0, 0.0, -1.0],
                },
            ],
        },
        "joint_trajectory": {
            "fps": 2.0,
            "samples": [
                {"time_seconds": 0.0, "positions": {"shoulder/yaw": 0.0, "slide": 0.0}},
                {"time_seconds": 0.5, "positions": {"shoulder/yaw": 0.2, "slide": 0.1}},
                {"time_seconds": 1.0, "positions": {"shoulder/yaw": 0.4, "slide": 0.2}},
            ],
        },
        "camera_trajectory": {
            "fps": 2.0,
            "keyframes": [
                {
                    "time_seconds": 0.0,
                    "world_from_camera": [
                        [1.0, 0.0, 0.0, 3.0],
                        [0.0, 1.0, 0.0, -3.0],
                        [0.0, 0.0, 1.0, 2.0],
                        [0.0, 0.0, 0.0, 1.0],
                    ],
                    "focal_length_mm": 50.0,
                    "sensor_width_mm": 36.0,
                }
            ],
        },
    }


def test_generated_script_is_standalone_and_contains_required_build_steps() -> None:
    script = generate_blender_script(
        _compiler_spec(),
        blend_path="output/robot.blend",
        render=True,
        render_path="output/preview.mp4",
    )

    compile(script, "build_scene.py", "exec")
    assert "import bpy" in script
    assert "from mathutils import" in script
    assert 'parser.add_argument("--spec", required=True' in script
    assert "ROBOMOTION_OUTPUT_BLEND" in script
    assert "bpy.ops.mesh.primitive_cube_add" in script
    assert "bpy.ops.mesh.primitive_cylinder_add" in script
    assert "bpy.ops.mesh.primitive_uv_sphere_add" in script
    assert '"JR__" + _safe_name(name)' in script
    assert '"JM__" + _safe_name(name)' in script
    assert 'item.keyframe_insert(data_path="rotation_euler"' in script
    assert 'item.keyframe_insert(data_path="location"' in script
    assert "camera.matrix_world = Matrix.Translation(placement) @ conversion @ matrix" in script
    assert "def _display_placement(world_root):" in script
    assert "to_spec = world_root.matrix_world.inverted()" in script
    assert "placement_spec = Vector((-center.x, -center.y, -mins.z))" in script
    assert "world_root.location = placement" in script
    assert "item.data = source.data.copy()" in script
    assert 'item.data.transform(Matrix.Rotation(-math.pi / 2, 4, "X"))' in script
    assert "action_get_channelbag_for_slot" in script
    assert 'getattr(animation_data, "action_slot", None)' in script
    assert 'getattr(action, "fcurves", None)' in script
    assert "_set_linear_interpolation(camera_data)" in script
    assert "animation_data.action.fcurves" not in script
    assert "Runtime SceneSpec SHA-256 differs" in script
    assert "raise RuntimeError" in script
    assert "runtime SceneSpec differs from compiler input" not in script
    assert "bpy.ops.wm.save_as_mainfile" in script
    assert "bpy.ops.render.render(animation=True)" in script
    assert 'DEFAULT_BLEND_PATH = "output/robot.blend"' in script
    assert "DEFAULT_RENDER = True" in script
    assert "def _glb_node_worlds(path):" in script
    assert 'raw[16:20] != b"JSON"' in script
    assert "[values[column * 4 + row] for column in range(4)]" in script
    assert 'link_world = node_worlds.get("link__" + link_name)' in script
    assert "relative = link_world.inverted() @ node_worlds[node_name]" in script
    assert "item.matrix_basis = relative @ Matrix.Diagonal((*scale, 1.0))" in script
    assert 'for vertex in obj.data.vertices if obj.type == "MESH" else ():' in script
    assert "parent.matrix_world.inverted() @ to_spec @ relative" not in script
    assert "_world_conversion(_SPEC)" not in script
    assert "source.matrix_world" not in script


def test_script_generation_is_deterministic_and_pins_spec_hash() -> None:
    spec = _compiler_spec()
    first = generate_blender_script(spec)
    second = generate_blender_script(spec)
    expected = hashlib.sha256(
        __import__("robomotion.utils", fromlist=["canonical_json"])
        .canonical_json(spec)
        .encode("utf-8")
    ).hexdigest()

    assert first == second
    assert f"COMPILED_SPEC_SHA256 = {expected!r}" in first


def test_compile_blender_script_writes_atomically(tmp_path: Path) -> None:
    destination = tmp_path / "nested" / "build_scene.py"
    result = compile_blender_script(_compiler_spec(), destination)

    assert result == destination
    assert destination.is_file()
    assert destination.read_text(encoding="utf-8").endswith("\n")


def test_blender_compiler_facade_accepts_model_dump_duck_type(tmp_path: Path) -> None:
    class SpecLike:
        def model_dump(self, *, mode: str) -> dict:
            assert mode == "json"
            return _compiler_spec()

    compiler = BlenderCompiler(blend_path="artifact.blend")
    destination = compiler.compile(SpecLike(), tmp_path / "build.py")

    assert destination.exists()
    assert 'DEFAULT_BLEND_PATH = "artifact.blend"' in destination.read_text(encoding="utf-8")


@pytest.mark.parametrize("invalid", [None, [], {"rig": {}}, {"rig": {"links": "bad"}}])
def test_invalid_compiler_input_raises_typed_error(invalid: object) -> None:
    with pytest.raises(CompilationError):
        generate_blender_script(invalid)

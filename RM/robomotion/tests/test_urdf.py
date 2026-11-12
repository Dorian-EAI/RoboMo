from __future__ import annotations

import json
from pathlib import Path

import pytest

from robomotion.errors import InputValidationError
from robomotion.models import GeometryKind, JointType, PositionUnit, ProvenanceType
from robomotion.urdf import parse_urdf, parse_urdf_text

FIXTURE = Path(__file__).parent / "fixtures" / "two_link_arm.urdf"


def test_parse_two_link_arm_preserves_geometry_units_and_provenance() -> None:
    parsed = parse_urdf(FIXTURE, asset_id="customer-arm-v1")

    assert parsed.asset.asset_id == "customer-arm-v1"
    assert parsed.asset.name == "two_link_arm"
    assert parsed.asset.length_unit == "m"
    assert parsed.asset.angle_unit == "rad"
    assert parsed.asset.source_uri == FIXTURE.resolve().as_uri()
    assert parsed.asset.source_sha256 == parsed.asset.provenance.source_hash.removeprefix("sha256:")
    assert parsed.asset.provenance.source_type == ProvenanceType.AUTHORITATIVE
    assert parsed.asset.mesh_uris == ["package://demo_robot/meshes/arm.glb"]

    rig = parsed.rig
    assert rig.root_link_names == ["base_link"]
    assert set(rig.link_map) == {"base_link", "arm_link"}
    assert list(rig.joint_map) == ["shoulder_joint"]

    base_visual = rig.link_map["base_link"].visuals[0]
    assert base_visual.kind == GeometryKind.BOX
    assert base_visual.box_size_m == pytest.approx((0.4, 0.3, 0.2))
    assert base_visual.origin.xyz_m == pytest.approx((0.0, 0.0, 0.1))
    assert base_visual.material_name == "robot_red"
    assert base_visual.rgba == pytest.approx((0.8, 0.1, 0.05, 1.0))
    assert rig.link_map["base_link"].collisions[0].sphere_radius_m == pytest.approx(0.15)

    arm_visual = rig.link_map["arm_link"].visuals[0]
    assert arm_visual.kind == GeometryKind.MESH
    assert arm_visual.mesh_uri == "package://demo_robot/meshes/arm.glb"
    assert arm_visual.mesh_scale == pytest.approx((1.0, 1.0, 1.0))
    arm_collision = rig.link_map["arm_link"].collisions[0]
    assert arm_collision.kind == GeometryKind.CYLINDER
    assert arm_collision.cylinder_radius_m == pytest.approx(0.05)
    assert arm_collision.cylinder_length_m == pytest.approx(0.8)

    joint = rig.joint_map["shoulder_joint"]
    assert joint.joint_type == JointType.REVOLUTE
    assert joint.parent == "base_link"
    assert joint.child == "arm_link"
    assert joint.origin.xyz_m == pytest.approx((0.0, 0.0, 0.2))
    assert joint.axis == pytest.approx((0.0, 0.0, 1.0))
    assert joint.limit is not None
    assert joint.limit.position_unit == PositionUnit.RADIAN
    assert joint.limit.lower == pytest.approx(-1.57079632679)
    assert joint.limit.upper == pytest.approx(1.57079632679)
    assert joint.limit.velocity == pytest.approx(2.5)
    assert joint.limit.acceleration == pytest.approx(5.0)
    assert joint.limit.jerk == pytest.approx(40.0)


def test_parsed_result_serializes_as_json() -> None:
    parsed = parse_urdf(FIXTURE)
    payload = json.loads(parsed.model_dump_json())

    assert payload["rig"]["joints"][0]["limit"]["position_unit"] == "rad"
    assert payload["rig"]["links"][0]["visuals"][0]["box_size_m"] == [0.4, 0.3, 0.2]
    assert payload["asset"]["provenance"]["source_type"] == "authoritative"


def test_parse_urdf_text_handles_prismatic_and_mimic_joints() -> None:
    xml = """
    <robot name="slider">
      <link name="world"/>
      <link name="slide_a"/>
      <link name="slide_b"/>
      <joint name="drive" type="prismatic">
        <parent link="world"/><child link="slide_a"/>
        <axis xyz="1 0 0"/>
        <limit lower="0" upper="0.5" effort="12" velocity="0.2"/>
      </joint>
      <joint name="follower" type="prismatic">
        <parent link="slide_a"/><child link="slide_b"/>
        <axis xyz="-1 0 0"/>
        <limit lower="-0.5" upper="0" effort="12" velocity="0.2"/>
        <mimic joint="drive" multiplier="-1" offset="0.05"/>
      </joint>
    </robot>
    """
    parsed = parse_urdf_text(xml, source_uri="memory://customer/slider.urdf")

    drive = parsed.rig.joint_map["drive"]
    follower = parsed.rig.joint_map["follower"]
    assert drive.limit is not None
    assert drive.limit.position_unit == PositionUnit.METER
    assert drive.limit.velocity_unit == "m/s"
    assert follower.mimic is not None
    assert follower.mimic.joint == "drive"
    assert follower.mimic.multiplier == pytest.approx(-1.0)
    assert follower.mimic.offset == pytest.approx(0.05)


@pytest.mark.parametrize(
    "xml, expected_message",
    [
        (
            """<!DOCTYPE robot [<!ENTITY external SYSTEM "file:///etc/passwd">]>
            <robot name="bad"><link name="&external;"/></robot>""",
            "entity declarations are forbidden",
        ),
        (
            """<robot xmlns:xacro="http://www.ros.org/wiki/xacro" name="bad">
            <xacro:property name="n" value="1"/><link name="base"/></robot>""",
            "xacro input is not executed",
        ),
    ],
)
def test_rejects_external_entities_and_xacro(xml: str, expected_message: str) -> None:
    with pytest.raises(InputValidationError, match=expected_message):
        parse_urdf_text(xml)


def test_rejects_nul_encoded_payload_before_xml_parsing() -> None:
    payload = '<robot name="bad"><link name="base"/></robot>'.encode("utf-16")

    with pytest.raises(InputValidationError, match="NUL-free"):
        parse_urdf(payload)


def test_rejects_xacro_file_without_executing_it(tmp_path: Path) -> None:
    source = tmp_path / "robot.xacro"
    source.write_text('<robot name="not_executed"><link name="base"/></robot>')

    with pytest.raises(InputValidationError, match="xacro files are not executed"):
        parse_urdf(source)


@pytest.mark.parametrize(
    "xml, expected_message",
    [
        (
            """<robot name="missing_limit"><link name="a"/><link name="b"/>
            <joint name="j" type="revolute"><parent link="a"/><child link="b"/></joint>
            </robot>""",
            "requires a <limit>",
        ),
        (
            """<robot name="unknown_link"><link name="a"/>
            <joint name="j" type="fixed"><parent link="a"/><child link="missing"/></joint>
            </robot>""",
            "unknown link",
        ),
        (
            """<robot name="forest"><link name="a"/><link name="b"/></robot>""",
            "exactly one root link",
        ),
        (
            """<robot name="bad_number"><link name="a"><visual><geometry>
            <box size="1 nan 2"/></geometry></visual></link></robot>""",
            "values must be finite",
        ),
    ],
)
def test_rejects_invalid_urdf_semantics(xml: str, expected_message: str) -> None:
    with pytest.raises(InputValidationError, match=expected_message):
        parse_urdf_text(xml)

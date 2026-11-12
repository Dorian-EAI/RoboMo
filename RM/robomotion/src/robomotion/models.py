"""Strongly typed intermediate representations used by RoboMotion.

The public models deliberately keep units in field names (``*_m``, ``*_rad``
and ``*_seconds``) or in an adjacent unit field.  Every top-level or nested IR
object also carries :class:`Provenance`, so values can be traced back to an
authoritative file, a user decision, or a computed result.
"""

from __future__ import annotations

import math
from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Vector3 = tuple[float, float, float]
Vector4 = tuple[float, float, float, float]
Matrix4 = tuple[Vector4, Vector4, Vector4, Vector4]


def _finite(value: float, field_name: str) -> float:
    value = float(value)
    if not math.isfinite(value):
        raise ValueError(f"{field_name} must be finite")
    return value


def _finite_vector(
    value: tuple[float, ...] | list[float], size: int, field_name: str
) -> tuple[float, ...]:
    if len(value) != size:
        raise ValueError(f"{field_name} must have {size} values")
    return tuple(_finite(component, field_name) for component in value)


class IRModel(BaseModel):
    """Base configuration shared by serialized IR models."""

    model_config = ConfigDict(
        extra="forbid",
        validate_assignment=True,
        allow_inf_nan=False,
    )


class ProvenanceType(StrEnum):
    AUTHORITATIVE = "authoritative"
    MEASURED = "measured"
    OBSERVED = "observed"
    USER_SUPPLIED = "user_supplied"
    INFERRED = "inferred"
    GENERATED = "generated"
    COMPUTED = "computed"


class Provenance(IRModel):
    """Where an IR object came from and how much it may be trusted."""

    source_type: ProvenanceType
    source_uri: str = Field(min_length=1)
    source_hash: str | None = None
    generator: str | None = None
    generator_version: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    notes: str | None = None


def computed_provenance() -> Provenance:
    """Return an explicit default for values produced inside the pipeline."""

    return Provenance(source_type=ProvenanceType.COMPUTED, source_uri="internal://unspecified")


class CoordinateSystem(StrEnum):
    ROS_REP_103 = "ros_rep_103_x_forward_y_left_z_up"
    BLENDER = "blender_x_right_y_forward_z_up"


class GeometryKind(StrEnum):
    MESH = "mesh"
    BOX = "box"
    CYLINDER = "cylinder"
    SPHERE = "sphere"


class JointType(StrEnum):
    FIXED = "fixed"
    REVOLUTE = "revolute"
    CONTINUOUS = "continuous"
    PRISMATIC = "prismatic"
    PLANAR = "planar"
    FLOATING = "floating"


class PositionUnit(StrEnum):
    RADIAN = "rad"
    METER = "m"
    DIMENSIONLESS = "1"


class VelocityUnit(StrEnum):
    RADIAN_PER_SECOND = "rad/s"
    METER_PER_SECOND = "m/s"
    DIMENSIONLESS_PER_SECOND = "1/s"


class EffortUnit(StrEnum):
    NEWTON_METER = "N*m"
    NEWTON = "N"
    UNSPECIFIED = "unspecified"


class Origin(IRModel):
    """Rigid transform encoded with URDF roll-pitch-yaw convention."""

    xyz_m: Vector3 = (0.0, 0.0, 0.0)
    rpy_rad: Vector3 = (0.0, 0.0, 0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("xyz_m", "rpy_rad", mode="before")
    @classmethod
    def validate_vector(cls, value: Any, info: Any) -> Vector3:
        return _finite_vector(value, 3, info.field_name)  # type: ignore[return-value]


class VisualGeometry(IRModel):
    """A visual or collision geometry with a link-local origin.

    The containing :class:`Link` list decides whether this object is visual or
    collision geometry.  Primitive dimensions are metres; mesh scale is
    dimensionless.
    """

    name: str | None = None
    kind: GeometryKind
    origin: Origin = Field(default_factory=Origin)
    mesh_uri: str | None = None
    mesh_scale: Vector3 = (1.0, 1.0, 1.0)
    box_size_m: Vector3 | None = None
    cylinder_radius_m: float | None = None
    cylinder_length_m: float | None = None
    sphere_radius_m: float | None = None
    material_name: str | None = None
    rgba: Vector4 | None = None
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("mesh_scale", mode="before")
    @classmethod
    def validate_scale(cls, value: Any) -> Vector3:
        result = _finite_vector(value, 3, "mesh_scale")
        if any(component <= 0.0 for component in result):
            raise ValueError("mesh_scale values must be greater than zero")
        return result  # type: ignore[return-value]

    @field_validator("box_size_m", mode="before")
    @classmethod
    def validate_optional_box(cls, value: Any) -> Vector3 | None:
        if value is None:
            return None
        result = _finite_vector(value, 3, "box_size_m")
        if any(component <= 0.0 for component in result):
            raise ValueError("box_size_m values must be greater than zero")
        return result  # type: ignore[return-value]

    @field_validator("rgba", mode="before")
    @classmethod
    def validate_optional_rgba(cls, value: Any) -> Vector4 | None:
        if value is None:
            return None
        result = _finite_vector(value, 4, "rgba")
        if any(component < 0.0 or component > 1.0 for component in result):
            raise ValueError("rgba values must be between zero and one")
        return result  # type: ignore[return-value]

    @field_validator("cylinder_radius_m", "cylinder_length_m", "sphere_radius_m")
    @classmethod
    def validate_positive_dimension(cls, value: float | None, info: Any) -> float | None:
        if value is None:
            return None
        value = _finite(value, info.field_name)
        if value <= 0.0:
            raise ValueError(f"{info.field_name} must be greater than zero")
        return value

    @model_validator(mode="after")
    def validate_geometry_payload(self) -> VisualGeometry:
        required = {
            GeometryKind.MESH: self.mesh_uri,
            GeometryKind.BOX: self.box_size_m,
            GeometryKind.CYLINDER: (
                self.cylinder_radius_m if self.cylinder_length_m is not None else None
            ),
            GeometryKind.SPHERE: self.sphere_radius_m,
        }
        if required[self.kind] is None:
            raise ValueError(
                f"{self.kind.value} geometry is missing its required dimensions or URI"
            )
        if self.kind == GeometryKind.CYLINDER and self.cylinder_length_m is None:
            raise ValueError("cylinder geometry requires cylinder_length_m")
        return self


class Link(IRModel):
    name: str = Field(min_length=1)
    visuals: list[VisualGeometry] = Field(default_factory=list)
    collisions: list[VisualGeometry] = Field(default_factory=list)
    provenance: Provenance = Field(default_factory=computed_provenance)


class JointLimit(IRModel):
    """Joint bounds and derivatives in explicit per-joint units."""

    lower: float | None = None
    upper: float | None = None
    effort: float | None = None
    velocity: float | None = None
    acceleration: float | None = None
    jerk: float | None = None
    position_unit: PositionUnit
    velocity_unit: VelocityUnit
    effort_unit: EffortUnit = EffortUnit.UNSPECIFIED
    acceleration_unit: str | None = None
    jerk_unit: str | None = None
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("lower", "upper", "effort", "velocity", "acceleration", "jerk")
    @classmethod
    def validate_optional_number(cls, value: float | None, info: Any) -> float | None:
        if value is None:
            return None
        value = _finite(value, info.field_name)
        if info.field_name in {"effort", "velocity", "acceleration", "jerk"} and value < 0.0:
            raise ValueError(f"{info.field_name} must be non-negative")
        return value

    @model_validator(mode="after")
    def validate_bounds_and_units(self) -> JointLimit:
        if self.lower is not None and self.upper is not None and self.lower > self.upper:
            raise ValueError("joint lower limit cannot exceed upper limit")
        expected_velocity = {
            PositionUnit.RADIAN: VelocityUnit.RADIAN_PER_SECOND,
            PositionUnit.METER: VelocityUnit.METER_PER_SECOND,
            PositionUnit.DIMENSIONLESS: VelocityUnit.DIMENSIONLESS_PER_SECOND,
        }[self.position_unit]
        if self.velocity_unit != expected_velocity:
            raise ValueError("velocity_unit does not match position_unit")
        return self


class JointMimic(IRModel):
    joint: str = Field(min_length=1)
    multiplier: float = 1.0
    offset: float = 0.0
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("multiplier", "offset")
    @classmethod
    def validate_number(cls, value: float, info: Any) -> float:
        return _finite(value, info.field_name)


class Joint(IRModel):
    name: str = Field(min_length=1)
    joint_type: JointType
    parent: str = Field(min_length=1)
    child: str = Field(min_length=1)
    origin: Origin = Field(default_factory=Origin)
    axis: Vector3 = (1.0, 0.0, 0.0)
    axis_unit: Literal["unit_vector"] = "unit_vector"
    limit: JointLimit | None = None
    mimic: JointMimic | None = None
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("axis", mode="before")
    @classmethod
    def normalize_axis(cls, value: Any) -> Vector3:
        vector = _finite_vector(value, 3, "axis")
        norm = math.sqrt(sum(component * component for component in vector))
        if norm <= 1e-12:
            raise ValueError("joint axis cannot be zero")
        return tuple(component / norm for component in vector)  # type: ignore[return-value]

    @model_validator(mode="after")
    def validate_limit_semantics(self) -> Joint:
        if self.joint_type in {JointType.REVOLUTE, JointType.PRISMATIC} and self.limit is None:
            raise ValueError(f"{self.joint_type.value} joints require a limit")
        if self.joint_type == JointType.REVOLUTE and self.limit is not None:
            if self.limit.position_unit != PositionUnit.RADIAN:
                raise ValueError("revolute joint limits must use radians")
            if self.limit.lower is None or self.limit.upper is None:
                raise ValueError("revolute joints require lower and upper limits")
        if self.joint_type == JointType.CONTINUOUS and self.limit is not None:
            if self.limit.position_unit != PositionUnit.RADIAN:
                raise ValueError("continuous joint limits must use radians")
            if self.limit.lower is not None or self.limit.upper is not None:
                raise ValueError("continuous joints cannot have lower or upper bounds")
        if self.joint_type == JointType.PRISMATIC and self.limit is not None:
            if self.limit.position_unit != PositionUnit.METER:
                raise ValueError("prismatic joint limits must use metres")
            if self.limit.lower is None or self.limit.upper is None:
                raise ValueError("prismatic joints require lower and upper limits")
        return self


class AssetIR(IRModel):
    asset_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    source_uri: str = Field(min_length=1)
    source_sha256: str
    asset_type: Literal["urdf"] = "urdf"
    length_unit: Literal["m"] = "m"
    angle_unit: Literal["rad"] = "rad"
    coordinate_system: CoordinateSystem = CoordinateSystem.ROS_REP_103
    mesh_uris: list[str] = Field(default_factory=list)
    provenance: Provenance
    metadata: dict[str, Any] = Field(default_factory=dict)


class RigIR(IRModel):
    rig_id: str = Field(min_length=1)
    asset_id: str = Field(min_length=1)
    robot_name: str = Field(min_length=1)
    links: list[Link]
    joints: list[Joint] = Field(default_factory=list)
    root_link_names: list[str] = Field(min_length=1)
    length_unit: Literal["m"] = "m"
    angle_unit: Literal["rad"] = "rad"
    coordinate_system: CoordinateSystem = CoordinateSystem.ROS_REP_103
    provenance: Provenance
    metadata: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_kinematic_graph(self) -> RigIR:
        link_names = [link.name for link in self.links]
        if not link_names:
            raise ValueError("rig must contain at least one link")
        if len(set(link_names)) != len(link_names):
            raise ValueError("link names must be unique")
        joint_names = [joint.name for joint in self.joints]
        if len(set(joint_names)) != len(joint_names):
            raise ValueError("joint names must be unique")

        known_links = set(link_names)
        children: set[str] = set()
        graph: dict[str, list[str]] = {name: [] for name in link_names}
        for joint in self.joints:
            if joint.parent not in known_links or joint.child not in known_links:
                raise ValueError(f"joint {joint.name!r} references an unknown link")
            if joint.parent == joint.child:
                raise ValueError(f"joint {joint.name!r} cannot connect a link to itself")
            if joint.child in children:
                raise ValueError(f"link {joint.child!r} has more than one parent joint")
            children.add(joint.child)
            graph[joint.parent].append(joint.child)

        expected_roots = known_links - children
        if set(self.root_link_names) != expected_roots:
            raise ValueError("root_link_names do not match the kinematic graph")
        if len(self.root_link_names) != 1:
            raise ValueError("URDF kinematic graph must have exactly one root link")

        known_joints = set(joint_names)
        for joint in self.joints:
            if joint.mimic is not None:
                if joint.mimic.joint == joint.name:
                    raise ValueError(f"joint {joint.name!r} cannot mimic itself")
                if joint.mimic.joint not in known_joints:
                    raise ValueError(
                        f"joint {joint.name!r} mimics unknown joint {joint.mimic.joint!r}"
                    )

        visiting: set[str] = set()
        visited: set[str] = set()

        def visit(name: str) -> None:
            if name in visiting:
                raise ValueError("kinematic graph contains a cycle")
            if name in visited:
                return
            visiting.add(name)
            for child in graph[name]:
                visit(child)
            visiting.remove(name)
            visited.add(name)

        for root in self.root_link_names:
            visit(root)
        if visited != known_links:
            raise ValueError("kinematic graph is disconnected")
        return self

    @property
    def link_map(self) -> dict[str, Link]:
        return {link.name: link for link in self.links}

    @property
    def joint_map(self) -> dict[str, Joint]:
        return {joint.name: joint for joint in self.joints}


class ParsedURDF(IRModel):
    """Pair of asset metadata and authoritative kinematic data from one URDF."""

    asset: AssetIR
    rig: RigIR

    @model_validator(mode="after")
    def validate_pair(self) -> ParsedURDF:
        if self.asset.asset_id != self.rig.asset_id:
            raise ValueError("parsed asset and rig IDs must match")
        return self


class Intent(IRModel):
    prompt: str = Field(min_length=1)
    language: str = "zh-CN"
    subject: str | None = None
    action: str | None = None
    constraints: list[str] = Field(default_factory=list)
    provenance: Provenance = Field(default_factory=computed_provenance)


class MotionKeyframe(IRModel):
    time_seconds: float = Field(ge=0.0)
    joint_positions: dict[str, float]
    position_units: dict[str, PositionUnit] = Field(default_factory=dict)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("time_seconds")
    @classmethod
    def validate_time(cls, value: float) -> float:
        return _finite(value, "time_seconds")

    @field_validator("joint_positions")
    @classmethod
    def validate_positions(cls, value: dict[str, float]) -> dict[str, float]:
        return {
            name: _finite(position, f"joint_positions.{name}") for name, position in value.items()
        }


class MoveSegment(IRModel):
    segment_type: Literal["move"] = "move"
    duration_seconds: float = Field(gt=0.0)
    target_positions: dict[str, float]
    interpolation: Literal["smooth", "linear"] = "smooth"
    blend_time_seconds: float = Field(default=0.0, ge=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("target_positions")
    @classmethod
    def validate_positions(cls, value: dict[str, float]) -> dict[str, float]:
        return {
            name: _finite(position, f"target_positions.{name}") for name, position in value.items()
        }


class CartesianMoveSegment(IRModel):
    """Move the end-effector to a target pose in Cartesian space.

    The actual joint-space targets are resolved by IK at build time, so the
    segment stores task-space goals plus the IK configuration.  The path
    between start and end is interpolated in joint space (minimum-jerk
    quintic), which does **not** guarantee a straight line in Cartesian space.
    For straight-line motion use :class:`CartesianLinearSegment`.
    """

    segment_type: Literal["cartesian_move"] = "cartesian_move"
    duration_seconds: float = Field(gt=0.0)
    end_link: str = Field(min_length=1)
    target_position_m: Vector3
    target_rotation_matrix: tuple[Vector3, Vector3, Vector3] | None = None
    local_point_m: Vector3 = (0.0, 0.0, 0.0)
    position_weight: float = Field(default=1.0, gt=0.0)
    orientation_weight: float = Field(default=0.0, ge=0.0)
    ik_damping: float = Field(default=0.01, gt=0.0)
    ik_max_iterations: int = Field(default=100, ge=1)
    interpolation: Literal["smooth", "linear"] = "smooth"
    blend_time_seconds: float = Field(default=0.0, ge=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("target_position_m", "local_point_m", mode="before")
    @classmethod
    def validate_vector3(cls, value: Any) -> Vector3:
        return _finite_vector(value, 3, "cartesian position")  # type: ignore[return-value]

    @field_validator("target_rotation_matrix", mode="before")
    @classmethod
    def validate_rotation(cls, value: Any) -> tuple[Vector3, Vector3, Vector3] | None:
        if value is None:
            return None
        if not isinstance(value, (list, tuple)) or len(value) != 3:
            raise ValueError("target_rotation_matrix must be a 3x3 matrix")
        rows = tuple(_finite_vector(row, 3, "rotation row") for row in value)
        return rows  # type: ignore[return-value]


class CartesianLinearSegment(IRModel):
    """Move the end-effector along a straight line in Cartesian space.

    The trajectory is sampled at ``waypoint_count`` equally spaced points along
    the straight path; each waypoint is resolved by IK; the resulting
    joint-space waypoints are connected with quintic blends.  The total motion
    is approximately a straight line — accuracy increases with waypoint count.
    """

    segment_type: Literal["cartesian_linear"] = "cartesian_linear"
    duration_seconds: float = Field(gt=0.0)
    end_link: str = Field(min_length=1)
    target_position_m: Vector3
    target_rotation_matrix: tuple[Vector3, Vector3, Vector3] | None = None
    local_point_m: Vector3 = (0.0, 0.0, 0.0)
    position_weight: float = Field(default=1.0, gt=0.0)
    orientation_weight: float = Field(default=0.0, ge=0.0)
    ik_damping: float = Field(default=0.01, gt=0.0)
    ik_max_iterations: int = Field(default=100, ge=1)
    waypoint_count: int = Field(default=20, ge=3, le=200)
    blend_radius: float = Field(default=0.05, ge=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("target_position_m", "local_point_m", mode="before")
    @classmethod
    def validate_vector3(cls, value: Any) -> Vector3:
        return _finite_vector(value, 3, "cartesian position")  # type: ignore[return-value]

    @field_validator("target_rotation_matrix", mode="before")
    @classmethod
    def validate_rotation(cls, value: Any) -> tuple[Vector3, Vector3, Vector3] | None:
        if value is None:
            return None
        if not isinstance(value, (list, tuple)) or len(value) != 3:
            raise ValueError("target_rotation_matrix must be a 3x3 matrix")
        rows = tuple(_finite_vector(row, 3, "rotation row") for row in value)
        return rows  # type: ignore[return-value]


class CartesianArcSegment(IRModel):
    """Move the end-effector along a circular arc in Cartesian space.

    The arc is defined by a center point, an axis vector, and a sweep angle.
    The trajectory is sampled at ``waypoint_count`` equally spaced angles
    along the arc; each waypoint is resolved by IK; the resulting
    joint-space waypoints are connected with quintic blends.
    """

    segment_type: Literal["cartesian_arc"] = "cartesian_arc"
    duration_seconds: float = Field(gt=0.0)
    end_link: str = Field(min_length=1)
    center_m: Vector3
    """Center point of the arc circle (world frame)."""
    axis: Vector3
    """Rotation axis of the arc (world frame).  Will be normalized internally."""
    sweep_angle_rad: float
    """Total sweep angle in radians.  Positive = counter-clockwise around axis."""
    local_point_m: Vector3 = (0.0, 0.0, 0.0)
    position_weight: float = Field(default=1.0, gt=0.0)
    orientation_weight: float = Field(default=0.0, ge=0.0)
    ik_damping: float = Field(default=0.01, gt=0.0)
    ik_max_iterations: int = Field(default=100, ge=1)
    waypoint_count: int = Field(default=20, ge=3, le=200)
    blend_time_seconds: float = Field(default=0.0, ge=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("center_m", "axis", "local_point_m", mode="before")
    @classmethod
    def validate_vector3(cls, value: Any) -> Vector3:
        return _finite_vector(value, 3, "cartesian position")  # type: ignore[return-value]


class HoldSegment(IRModel):
    segment_type: Literal["hold"] = "hold"
    duration_seconds: float = Field(gt=0.0)
    positions: dict[str, float] = Field(default_factory=dict)
    provenance: Provenance = Field(default_factory=computed_provenance)


class CycleSegment(IRModel):
    segment_type: Literal["cycle"] = "cycle"
    duration_seconds: float = Field(gt=0.0)
    center_positions: dict[str, float] = Field(default_factory=dict)
    amplitudes: dict[str, float]
    cycles: float = Field(default=1.0, gt=0.0)
    phase_rad: float = 0.0
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("cycles", "phase_rad")
    @classmethod
    def validate_scalar(cls, value: float, info: Any) -> float:
        return _finite(value, info.field_name)


MotionSegment = Annotated[
    MoveSegment | HoldSegment | CycleSegment | CartesianMoveSegment | CartesianLinearSegment | CartesianArcSegment,
    Field(discriminator="segment_type"),
]


class MotionKind(StrEnum):
    JOINT_KEYFRAMES = "joint_keyframes"
    SEGMENTS = "segments"
    STATIC = "static"


class Motion(IRModel):
    motion_id: str = "motion"
    kind: MotionKind = MotionKind.JOINT_KEYFRAMES
    duration_seconds: float = Field(gt=0.0)
    keyframes: list[MotionKeyframe] = Field(default_factory=list)
    segments: list[MotionSegment] = Field(default_factory=list)
    loop: bool = False
    provenance: Provenance = Field(default_factory=computed_provenance)

    @model_validator(mode="after")
    def validate_content(self) -> Motion:
        if self.kind == MotionKind.JOINT_KEYFRAMES and not self.keyframes:
            raise ValueError("joint_keyframes motion requires keyframes")
        if self.kind == MotionKind.SEGMENTS and not self.segments:
            raise ValueError("segments motion requires segments")
        times = [keyframe.time_seconds for keyframe in self.keyframes]
        if times != sorted(times) or len(times) != len(set(times)):
            raise ValueError("motion keyframe times must be strictly increasing")
        if times and times[-1] > self.duration_seconds + 1e-9:
            raise ValueError("motion keyframe exceeds duration_seconds")
        return self


class ShotKind(StrEnum):
    STATIC = "static"
    ORBIT = "orbit"
    DOLLY = "dolly"
    TRUCK = "truck"
    CRANE = "crane"
    FOLLOW = "follow"


class Shot(IRModel):
    shot_id: str = "shot"
    kind: ShotKind = ShotKind.STATIC
    duration_seconds: float = Field(gt=0.0)
    target_link: str | None = None
    position_m: Vector3 | None = None
    start_position_m: Vector3 | None = None
    end_position_m: Vector3 | None = None
    target_xyz_m: Vector3 = (0.0, 0.0, 0.0)
    follow_offset_m: Vector3 = (0.0, -3.0, 1.0)
    orbit_radius_m: float | None = Field(default=None, gt=0.0)
    azimuth_rad: float = 0.0
    elevation_rad: float = 0.0
    orbit_sweep_rad: float = 2.0 * math.pi
    focal_length_mm: float = Field(default=50.0, gt=0.0)
    sensor_width_mm: float = Field(default=36.0, gt=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator(
        "position_m",
        "start_position_m",
        "end_position_m",
        "target_xyz_m",
        "follow_offset_m",
        mode="before",
    )
    @classmethod
    def validate_optional_vector(cls, value: Any, info: Any) -> Vector3 | None:
        if value is None:
            return None
        return _finite_vector(value, 3, info.field_name)  # type: ignore[return-value]

    @field_validator("azimuth_rad", "elevation_rad", "orbit_sweep_rad")
    @classmethod
    def validate_angle(cls, value: float, info: Any) -> float:
        return _finite(value, info.field_name)


class TrajectorySample(IRModel):
    time_seconds: float = Field(ge=0.0)
    positions: dict[str, float]
    velocities: dict[str, float] = Field(default_factory=dict)
    accelerations: dict[str, float] = Field(default_factory=dict)
    jerks: dict[str, float] = Field(default_factory=dict)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("time_seconds")
    @classmethod
    def validate_time(cls, value: float) -> float:
        return _finite(value, "time_seconds")

    @field_validator("positions", "velocities", "accelerations", "jerks")
    @classmethod
    def validate_joint_values(cls, value: dict[str, float], info: Any) -> dict[str, float]:
        return {name: _finite(item, f"{info.field_name}.{name}") for name, item in value.items()}


class JointTrajectory(IRModel):
    samples: list[TrajectorySample] = Field(min_length=1)
    position_units: dict[str, PositionUnit]
    fps: float = Field(gt=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @model_validator(mode="after")
    def validate_samples(self) -> JointTrajectory:
        times = [sample.time_seconds for sample in self.samples]
        if times != sorted(times) or len(times) != len(set(times)):
            raise ValueError("trajectory sample times must be strictly increasing")
        position_keys = set(self.samples[0].positions)
        if not position_keys:
            raise ValueError("trajectory samples must contain at least one joint position")
        if position_keys != set(self.position_units):
            raise ValueError("position_units must cover every trajectory joint")
        for sample in self.samples:
            if set(sample.positions) != position_keys:
                raise ValueError("all trajectory samples must contain the same position joints")
            for values in (sample.velocities, sample.accelerations, sample.jerks):
                if values and set(values) != position_keys:
                    raise ValueError(
                        "derivative maps must be empty or cover every trajectory joint"
                    )
        return self


class CameraKeyframe(IRModel):
    time_seconds: float = Field(ge=0.0)
    world_from_camera: Matrix4
    focal_length_mm: float = Field(gt=0.0)
    sensor_width_mm: float = Field(default=36.0, gt=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @field_validator("world_from_camera", mode="before")
    @classmethod
    def validate_matrix(cls, value: Any) -> Matrix4:
        if len(value) != 4:
            raise ValueError("world_from_camera must be a 4x4 matrix")
        rows = tuple(_finite_vector(row, 4, "world_from_camera") for row in value)
        if any(abs(rows[3][index]) > 1e-8 for index in range(3)) or abs(rows[3][3] - 1.0) > 1e-8:
            raise ValueError("world_from_camera must use homogeneous matrix form")
        return rows  # type: ignore[return-value]


class CameraTrajectory(IRModel):
    keyframes: list[CameraKeyframe] = Field(min_length=1)
    fps: float = Field(gt=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @model_validator(mode="after")
    def validate_keyframes(self) -> CameraTrajectory:
        times = [keyframe.time_seconds for keyframe in self.keyframes]
        if times != sorted(times) or len(times) != len(set(times)):
            raise ValueError("camera keyframe times must be strictly increasing")
        return self


class SceneSpec(IRModel):
    schema_version: str = "1.0.0"
    asset: AssetIR
    rig: RigIR
    intent: Intent
    motion: Motion
    shot: Shot
    joint_trajectory: JointTrajectory | None = None
    camera_trajectory: CameraTrajectory | None = None
    fps: float = Field(gt=0.0)
    duration_seconds: float = Field(gt=0.0)
    provenance: Provenance = Field(default_factory=computed_provenance)
    metadata: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_scene_references(self) -> SceneSpec:
        if self.rig.asset_id != self.asset.asset_id:
            raise ValueError("rig.asset_id must match asset.asset_id")
        if self.joint_trajectory and not math.isclose(
            self.joint_trajectory.fps, self.fps, rel_tol=0.0, abs_tol=1e-9
        ):
            raise ValueError("joint_trajectory.fps must match scene fps")
        if self.camera_trajectory and not math.isclose(
            self.camera_trajectory.fps, self.fps, rel_tol=0.0, abs_tol=1e-9
        ):
            raise ValueError("camera_trajectory.fps must match scene fps")
        if self.motion.duration_seconds > self.duration_seconds + 1e-9:
            raise ValueError("motion duration exceeds scene duration")
        if self.shot.duration_seconds > self.duration_seconds + 1e-9:
            raise ValueError("shot duration exceeds scene duration")
        if (
            self.joint_trajectory
            and self.joint_trajectory.samples[-1].time_seconds > self.duration_seconds + 1e-9
        ):
            raise ValueError("joint trajectory exceeds scene duration")
        if (
            self.camera_trajectory
            and self.camera_trajectory.keyframes[-1].time_seconds > self.duration_seconds + 1e-9
        ):
            raise ValueError("camera trajectory exceeds scene duration")
        return self


class QASeverity(StrEnum):
    INFO = "info"
    WARNING = "warning"
    ERROR = "error"


class QAIssue(IRModel):
    code: str = Field(min_length=1)
    severity: QASeverity
    message: str = Field(min_length=1)
    path: str | None = None
    frame_index: int | None = Field(default=None, ge=0)
    joint_name: str | None = None
    details: dict[str, Any] = Field(default_factory=dict)


class QAReport(IRModel):
    passed: bool
    issues: list[QAIssue] = Field(default_factory=list)
    checked_frames: int = Field(default=0, ge=0)
    checked_duration_seconds: float = Field(default=0.0, ge=0.0)
    metrics: dict[str, float | int | bool | str] = Field(default_factory=dict)
    provenance: Provenance = Field(default_factory=computed_provenance)

    @model_validator(mode="after")
    def validate_passed_flag(self) -> QAReport:
        has_error = any(issue.severity == QASeverity.ERROR for issue in self.issues)
        if self.passed == has_error:
            raise ValueError("passed must be false exactly when an error issue exists")
        return self


# Stable semantic aliases used by the motion and Blender pipeline modules.
MotionIntent = Motion
ResolvedTrajectory = JointTrajectory
CameraTrack = CameraTrajectory
CameraSample = CameraKeyframe


__all__ = [
    "AssetIR",
    "CameraKeyframe",
    "CameraSample",
    "CameraTrack",
    "CameraTrajectory",
    "CoordinateSystem",
    "CycleSegment",
    "EffortUnit",
    "GeometryKind",
    "HoldSegment",
    "Intent",
    "Joint",
    "JointLimit",
    "JointMimic",
    "JointTrajectory",
    "JointType",
    "Link",
    "Motion",
    "MotionIntent",
    "MotionKeyframe",
    "MotionKind",
    "MoveSegment",
    "Origin",
    "ParsedURDF",
    "PositionUnit",
    "Provenance",
    "ProvenanceType",
    "QAIssue",
    "QAReport",
    "QASeverity",
    "ResolvedTrajectory",
    "RigIR",
    "SceneSpec",
    "Shot",
    "ShotKind",
    "TrajectorySample",
    "VelocityUnit",
    "VisualGeometry",
]

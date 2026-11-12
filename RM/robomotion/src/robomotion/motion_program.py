"""Motion program export: turn a compiled SceneSpec into executable robot programs.

The video pipeline already produces Blender artifacts; this module adds the
engineering deliverables robotics teams actually run on real hardware:

- ROS 1/2 ``trajectory_msgs/JointTrajectory`` JSON (rad / m, native units)
- UR Script (``.script``, movej waypoint program for UR series, radians)
- KUKA KRL (``.src``, PTP joint targets, degrees)
- ABB RAPID (``.mod``, MoveAbsJ jointtargets, degrees)
- Generic CSV (per-sample, native units)
- Human-readable Markdown program sheet

All exporters share the same waypoint extraction so every program represents
the identical trajectory.
"""

from __future__ import annotations

import csv
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import __version__
from .models import JointTrajectory, SceneSpec
from .utils import atomic_write_text

MAX_WAYPOINTS = 64


@dataclass(frozen=True)
class Waypoint:
    """One executable stop along the trajectory (subset of frames)."""

    time_seconds: float
    positions: dict[str, float]
    velocities: dict[str, float]


def extract_waypoints(
    trajectory: JointTrajectory,
    *,
    max_points: int = MAX_WAYPOINTS,
) -> list[Waypoint]:
    """Pick executable waypoints: endpoints plus every joint direction reversal."""

    samples = trajectory.samples
    if not samples:
        return []

    joint_names = list(samples[0].positions.keys())
    n = len(samples)

    # Direction reversals (local extrema) per joint, union of frame indices.
    key_frames: set[int] = {0, n - 1}
    for name in joint_names:
        prev_delta = 0.0
        for i in range(1, n):
            delta = samples[i].positions[name] - samples[i - 1].positions[name]
            if prev_delta > 0 and delta < 0 or prev_delta < 0 and delta > 0:
                key_frames.add(i - 1)
            if abs(delta) > 1e-12:
                prev_delta = delta

    frames = sorted(key_frames)
    if len(frames) > max_points:
        # Keep endpoints and evenly drop interior reversals.
        keep = {frames[0], frames[-1]}
        step = (len(frames) - 1) / (max_points - 1)
        for k in range(max_points - 2):
            keep.add(frames[1 + int(round((k + 1) * step))])
        frames = sorted(keep)

    return [
        Waypoint(
            time_seconds=sample.time_seconds,
            positions=dict(sample.positions),
            velocities=dict(sample.velocities),
        )
        for sample in (samples[i] for i in frames)
    ]


def _joint_names(spec: SceneSpec) -> list[str]:
    trajectory = spec.joint_trajectory
    if trajectory is not None and trajectory.samples:
        return list(trajectory.samples[0].positions.keys())
    return [joint.name for joint in spec.rig.joints if joint.joint_type.value != "fixed"]


def _is_prismatic(spec: SceneSpec, joint: str) -> bool:
    for j in spec.rig.joints:
        if j.name == joint:
            return j.joint_type.value == "prismatic"
    return False


def _units_map(spec: SceneSpec) -> dict[str, str]:
    trajectory = spec.joint_trajectory
    if trajectory is not None and trajectory.position_units:
        return {name: unit.value for name, unit in trajectory.position_units.items()}
    return {name: ("m" if _is_prismatic(spec, name) else "rad") for name in _joint_names(spec)}


def _deg(value: float) -> float:
    return math.degrees(value)


def _fmt(value: float, digits: int = 4) -> str:
    text = f"{value:.{digits}f}"
    return text.rstrip("0").rstrip(".") if "." in text else text


def export_ros_joint_trajectory(spec: SceneSpec, path: Path) -> Path:
    """ROS 1/2 trajectory_msgs/JointTrajectory, full per-sample resolution."""

    trajectory = spec.joint_trajectory
    assert trajectory is not None, "SceneSpec has no joint trajectory"
    joint_names = _joint_names(spec)
    units = _units_map(spec)

    points = []
    for sample in trajectory.samples:
        seconds = sample.time_seconds
        whole = int(seconds)
        nanos = int(round((seconds - whole) * 1e9))
        point: dict[str, Any] = {
            "time_from_start": {"sec": whole, "nanosec": nanos},
            "positions": [sample.positions.get(name, 0.0) for name in joint_names],
        }
        if sample.velocities:
            point["velocities"] = [sample.velocities.get(name, 0.0) for name in joint_names]
        if sample.accelerations:
            point["accelerations"] = [
                sample.accelerations.get(name, 0.0) for name in joint_names
            ]
        points.append(point)

    payload = {
        "msg_type": "trajectory_msgs/JointTrajectory",
        "compatible_with": ["ROS 1 (noetic)", "ROS 2 (humble+)"],
        "generated_by": f"robomotion-agent {__version__}",
        "robot": spec.asset.name,
        "joint_names": joint_names,
        "joint_units": {name: units.get(name, "rad") for name in joint_names},
        "duration_seconds": spec.duration_seconds,
        "fps": trajectory.fps,
        "sample_count": len(points),
        "header": {"frame_id": "base_link", "stamp": {"sec": 0, "nanosec": 0}},
        "points": points,
    }

    import json

    return atomic_write_text(
        path,
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
    )


def export_ur_script(spec: SceneSpec, path: Path) -> Path:
    """UR Script movej program over extracted waypoints (radians)."""

    trajectory = spec.joint_trajectory
    assert trajectory is not None
    joints = _joint_names(spec)
    units = _units_map(spec)
    waypoints = extract_waypoints(trajectory)

    lines = [
        "# UR Script generated by robomotion-agent "
        f"v{__version__} — robot: {spec.asset.name}",
        f"# Source prompt: {spec.intent.prompt!r}",
        f"# Duration: {_fmt(spec.duration_seconds, 2)} s, "
        f"waypoints: {len(waypoints)} (joint order follows URDF: {', '.join(joints)})",
        "def robomo_motion():",
    ]
    for wp in waypoints:
        values = [wp.positions.get(name, 0.0) for name in joints]
        lines.append(
            "    movej([{v}], a=1.4, v=1.05, t=0, r=0.05)  # t={t}s".format(
                v=", ".join(_fmt(v, 5) for v in values),
                t=_fmt(wp.time_seconds, 2),
            )
        )
    lines.append("end")
    if any(units.get(name, "rad") == "m" for name in joints):
        lines.append("# NOTE: prismatic joints exported in meters; verify mapping on target cell.")

    return atomic_write_text(path, "\n".join(lines) + "\n")


def export_krl(spec: SceneSpec, path: Path) -> Path:
    """KUKA KRL PTP program (degrees, axes A1..A6)."""

    trajectory = spec.joint_trajectory
    assert trajectory is not None
    joints = _joint_names(spec)
    waypoints = extract_waypoints(trajectory)

    lines = [
        f"&ACCESS RVP",
        f"DEF robomo_motion ( )",
        f"; KRL generated by robomotion-agent v{__version__} — robot: {spec.asset.name}",
        f"; Source prompt: {spec.intent.prompt!r}",
        "; Joint order follows URDF; angles in DEGREES",
        "  INI",
        "  PTP HOME Vel=100 % DEFAULT",
    ]
    angular_joints = [name for name in joints if not _is_prismatic(spec, name)]
    if len(angular_joints) > 6:
        lines.append(
            f"; WARNING: robot has {len(angular_joints)} rotational joints; "
            "KRL supports A1..A6 — extra joints omitted."
        )
        angular_joints = angular_joints[:6]

    for index, wp in enumerate(waypoints, start=1):
        axis_pairs = []
        for axis, name in enumerate(angular_joints, start=1):
            value = wp.positions.get(name, 0.0)
            axis_pairs.append(f"A{axis} {_fmt(_deg(value), 2)}")
        body = ", ".join(axis_pairs)
        lines.append(f"  PTP {{{body}}} Vel=50 % C_PTP  ; wp {index} t={_fmt(wp.time_seconds, 2)}s")
    lines.append("  PTP HOME Vel=100 % DEFAULT")
    lines.append("END")

    return atomic_write_text(path, "\n".join(lines) + "\n")


def export_rapid(spec: SceneSpec, path: Path) -> Path:
    """ABB RAPID module with MoveAbsJ jointtargets (degrees)."""

    trajectory = spec.joint_trajectory
    assert trajectory is not None
    joints = _joint_names(spec)
    waypoints = extract_waypoints(trajectory)

    lines = [
        f"MODULE robomo_motion",
        f"    ! RAPID generated by robomotion-agent v{__version__} — robot: {spec.asset.name}",
        f"    ! Source prompt: {spec.intent.prompt!r}",
        "    ! Joint order follows URDF; angles in DEGREES",
        "    CONST jointtarget home := [[0,0,0,0,0,0],[9E9,9E9,9E9,9E9,9E9,9E9]];",
        "    PROC main()",
        "        MoveAbsJ home, v1000, fine, tool0;",
    ]
    angular_joints = [name for name in joints if not _is_prismatic(spec, name)]
    if len(angular_joints) > 6:
        lines.append(
            f"        ! WARNING: {len(angular_joints)} rotational joints found; "
            "RAPID jointtarget supports 6 — extra joints omitted."
        )
        angular_joints = angular_joints[:6]

    for wp in waypoints:
        values = [_fmt(_deg(wp.positions.get(name, 0.0)), 2) for name in angular_joints]
        while len(values) < 6:
            values.append("0")
        joint_list = ", ".join(values)
        lines.append(
            f"        MoveAbsJ [[{joint_list}],[9E9,9E9,9E9,9E9,9E9,9E9]], "
            f"v500, z10, tool0;  ! t={_fmt(wp.time_seconds, 2)}s"
        )
    lines.append("        MoveAbsJ home, v1000, fine, tool0;")
    lines.append("    ENDPROC")
    lines.append("ENDMODULE")

    return atomic_write_text(path, "\n".join(lines) + "\n")


def export_csv(spec: SceneSpec, path: Path) -> Path:
    """Per-sample CSV in native units (rad for revolute, m for prismatic)."""

    trajectory = spec.joint_trajectory
    assert trajectory is not None
    joints = _joint_names(spec)
    units = _units_map(spec)

    header = ["time_s"] + [
        f"{name}_pos_{units.get(name, 'rad')}" for name in joints
    ] + [f"{name}_vel" for name in joints]

    rows = []
    for sample in trajectory.samples:
        row = [f"{sample.time_seconds:.4f}"]
        row.extend(f"{sample.positions.get(name, 0.0):.6f}" for name in joints)
        row.extend(
            f"{(sample.velocities or {}).get(name, 0.0):.6f}" for name in joints
        )
        rows.append(row)

    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        writer.writerows(rows)
    return path


def export_program_sheet(
    spec: SceneSpec,
    artifacts: dict[str, Path],
    path: Path,
) -> Path:
    """Markdown program sheet: what was generated and how to use each file."""

    trajectory = spec.joint_trajectory
    joints = _joint_names(spec)
    units = _units_map(spec)
    waypoints = extract_waypoints(trajectory) if trajectory else []

    lines = [
        "# RoboMotion 运动程序交付单",
        "",
        f"- 机器人：**{spec.asset.name}**（{len(joints)} 个可动关节）",
        f"- 需求：{spec.intent.prompt!r}",
        f"- 时长：{spec.duration_seconds:.2f} s @ {spec.fps:.0f} fps",
        f"- 执行路径点：{len(waypoints)} 个（含方向反转点，可直接下发）",
        "",
        "## 关节与单位",
        "",
        "| 关节 | 类型 | 单位 | 起始 | 结束 |",
        "| --- | --- | --- | --- | --- |",
    ]
    first = trajectory.samples[0] if trajectory else None
    last = trajectory.samples[-1] if trajectory else None
    for name in joints:
        unit = units.get(name, "rad")
        kind = "prismatic" if _is_prismatic(spec, name) else "revolute"
        start = _fmt(first.positions.get(name, 0.0)) if first else "-"
        end = _fmt(last.positions.get(name, 0.0)) if last else "-"
        lines.append(f"| {name} | {kind} | {unit} | {start} | {end} |")

    lines += [
        "",
        "## 交付文件",
        "",
        "| 文件 | 用途 |",
        "| --- | --- |",
    ]
    descriptions = {
        "motion_program_ros.json": "ROS 1/2 JointTrajectory 消息，可直接 rostopic pub / trajectory_goals",
        "motion_program_ur.script": "UR 系列 e-Series/UR5/UR10 程序，PolyScope 运行或 RTDE 下发",
        "motion_program_krl.src": "KUKA KRL PTP 程序（角度制），KRC 控制器加载",
        "motion_program_rapid.mod": "ABB RAPID 模块（角度制），RobotStudio 导入",
        "motion_program.csv": "逐帧轨迹 CSV（原生单位），通用分析 / 自定义控制器",
        "scene_spec.json": "完整场景中间表示（含来源追溯）",
        "build_scene.py": "Blender 自包含脚本，本地 Blender 打开即可渲染",
    }
    for key, description in descriptions.items():
        if key in artifacts:
            lines.append(f"| `{key}` | {description} |")

    lines += [
        "",
        "## 注意事项",
        "",
        "- 运行前请在真机或离线编程环境复核关节限位与奇异点",
        "- waypoint 程序（UR/KRL/RAPID）为关节空间目标点序列，段内由控制器插补",
        "- ROS JSON 为逐帧全分辨率轨迹，适合精确轨迹跟踪",
    ]
    return atomic_write_text(path, "\n".join(lines) + "\n")


def export_motion_programs(spec: SceneSpec, output_dir: Path) -> dict[str, Path]:
    """Export every motion program artifact for a compiled SceneSpec."""

    output_dir.mkdir(parents=True, exist_ok=True)
    artifacts: dict[str, Path] = {
        "motion_program_ros.json": export_ros_joint_trajectory(
            spec, output_dir / "motion_program_ros.json"
        ),
        "motion_program_ur.script": export_ur_script(
            spec, output_dir / "motion_program_ur.script"
        ),
        "motion_program_krl.src": export_krl(spec, output_dir / "motion_program_krl.src"),
        "motion_program_rapid.mod": export_rapid(
            spec, output_dir / "motion_program_rapid.mod"
        ),
        "motion_program.csv": export_csv(spec, output_dir / "motion_program.csv"),
    }
    artifacts["motion_program_sheet.md"] = export_program_sheet(
        spec, artifacts, output_dir / "motion_program_sheet.md"
    )
    return artifacts


__all__ = [
    "MAX_WAYPOINTS",
    "Waypoint",
    "export_csv",
    "export_krl",
    "export_motion_programs",
    "export_program_sheet",
    "export_rapid",
    "export_ros_joint_trajectory",
    "export_ur_script",
    "extract_waypoints",
]

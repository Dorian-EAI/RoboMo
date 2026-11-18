"""Smoke test for the agent orchestration end-to-end path."""

from __future__ import annotations

import time
from pathlib import Path

from robomotion.agent import RoboMotionAgent

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def test_agent_end_to_end(tmp_path: Path, monkeypatch) -> None:
    # Rendering is exercised separately with a short CPU scene.
    monkeypatch.setattr("robomotion.agent.find_blender_windows", lambda: None)
    agent = RoboMotionAgent(runs_root=tmp_path / "runs")
    submitted = agent.submit(
        "机械臂转台旋转展示产品，推拉镜头，8秒",
        EXAMPLES / "demo_robot.urdf",
        template="turntable",
        camera_style="dolly",
        duration_seconds=8.0,
        render=True,
    )
    task_id = submitted["task_id"]

    for _ in range(120):
        task = agent.get_task(task_id)
        assert task is not None
        if task["status"] in ("done", "failed"):
            break
        time.sleep(0.5)

    assert task is not None
    assert task["status"] == "done", task.get("error")
    result = task["result"]
    assert result["qa_passed"] is True
    assert "最大速度" in result["qa_detail"]
    assert "最大加速度" in result["qa_detail"]
    assert "警告" in result["qa_detail"]
    assert result["blender_status"] == "skipped_no_blender"
    assert result["rendered_video"] is False
    assert Path(result["output_dir"]).parent == tmp_path / "runs"

    artifact_names = [a["name"] for a in task["artifacts"]]
    for expected in (
        "build_scene.py",
        "scene_spec.json",
        "qa_report.json",
        "manifest.json",
        "motion_program_ros.json",
        "motion_program_ur.script",
        "motion_program_krl.src",
        "motion_program_rapid.mod",
        "motion_program.csv",
        "motion_program_sheet.md",
        "trajectory_plot.png",
    ):
        assert expected in artifact_names, f"missing artifact {expected}"


def test_agent_rules_fallback(tmp_path: Path) -> None:
    agent = RoboMotionAgent(runs_root=tmp_path / "runs")
    submitted = agent.submit(
        "机械臂挥手打招呼，镜头环绕展示，5秒",
        EXAMPLES / "demo_robot.urdf",
        render=False,
    )
    task_id = submitted["task_id"]

    for _ in range(120):
        task = agent.get_task(task_id)
        assert task is not None
        if task["status"] in ("done", "failed"):
            break
        time.sleep(0.5)

    assert task is not None
    assert task["status"] == "done", task.get("error")
    plan = task["plan"]
    assert plan["method"] in ("rules", "explicit")
    assert plan["template"] in ("wave", None)
    assert plan["camera_style"] in ("orbit", None)

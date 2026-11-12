"""RoboMotion Agent: orchestrates prompt → plan → compile → QA → motion programs.

This is the "agent operates Blender" layer the product is built around:

    user prompt (web, minimal UI)
      → intent understanding  (LLM when configured, deterministic rules otherwise)
      → motion + camera plan  (templates, prompt planner)
      → deterministic compile (SceneSpec + Blender script, real render when
                               a local Blender is found)
      → numerical QA
      → motion program export (ROS / UR Script / KRL / RAPID / CSV)

Every task runs on a background thread, exposes progress + a step log, and
writes all artifacts under ``runs/<task_id>/``.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any

from . import __version__
from .motion_program import export_motion_programs, extract_waypoints
from .pipeline import BuildArtifacts, build_scene, find_blender_binary
from .prompt_planner import plan_prompt_full
from .urdf import parse_urdf
from .utils import atomic_write_text
from .visualize import plot_trajectory

TEMPLATES = ("arm_lift", "wave", "joint_showcase", "swing", "turntable")
CAMERA_STYLES = ("static", "orbit", "dolly", "truck", "crane", "follow")

LLM_BASE_URL = os.environ.get("ROBOMOTION_LLM_BASE_URL", "").rstrip("/")
LLM_API_KEY = os.environ.get("ROBOMOTION_LLM_API_KEY", "")
LLM_MODEL = os.environ.get("ROBOMOTION_LLM_MODEL", "gpt-4o-mini")
LLM_TIMEOUT_SECONDS = float(os.environ.get("ROBOMOTION_LLM_TIMEOUT", "20"))

RUNS_ROOT = Path(__file__).resolve().parents[2] / "runs"


class TaskStatus(str, Enum):
    QUEUED = "queued"
    UNDERSTANDING = "understanding"
    PLANNING = "planning"
    COMPILING = "compiling"
    QA = "qa"
    EXPORTING = "exporting"
    DONE = "done"
    FAILED = "failed"


STATUS_LABELS = {
    TaskStatus.QUEUED: "排队中",
    TaskStatus.UNDERSTANDING: "理解需求",
    TaskStatus.PLANNING: "规划动作与镜头",
    TaskStatus.COMPILING: "编译场景（Blender）",
    TaskStatus.QA: "数值质检",
    TaskStatus.EXPORTING: "导出运动程序",
    TaskStatus.DONE: "完成",
    TaskStatus.FAILED: "失败",
}

STATUS_PROGRESS = {
    TaskStatus.QUEUED: 2,
    TaskStatus.UNDERSTANDING: 10,
    TaskStatus.PLANNING: 25,
    TaskStatus.COMPILING: 55,
    TaskStatus.QA: 75,
    TaskStatus.EXPORTING: 90,
    TaskStatus.DONE: 100,
    TaskStatus.FAILED: 100,
}


@dataclass
class StepLog:
    status: TaskStatus
    message: str
    detail: str = ""
    at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


@dataclass
class AgentPlan:
    """Structured intent produced by the understanding step."""

    template: str | None
    camera_style: str | None
    duration_seconds: float | None
    fps: float | None
    summary: str
    method: str  # "llm" | "rules" | "explicit"
    confidence: float = 1.0


@dataclass
class AgentTask:
    task_id: str
    prompt: str
    urdf_path: Path
    options: dict[str, Any]
    status: TaskStatus = TaskStatus.QUEUED
    progress: int = 0
    steps: list[StepLog] = field(default_factory=list)
    artifacts: list[dict[str, Any]] = field(default_factory=list)
    plan: dict[str, Any] | None = None
    result: dict[str, Any] | None = None
    error: str | None = None
    warnings: list[str] = field(default_factory=list)
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> dict[str, Any]:
        return {
            "task_id": self.task_id,
            "prompt": self.prompt,
            "robot": self.urdf_path.stem,
            "urdf_path": str(self.urdf_path),
            "options": self.options,
            "status": self.status.value,
            "status_label": STATUS_LABELS[self.status],
            "progress": self.progress,
            "steps": [
                {
                    "status": step.status.value,
                    "status_label": STATUS_LABELS[step.status],
                    "message": step.message,
                    "detail": step.detail,
                    "at": step.at,
                }
                for step in self.steps
            ],
            "artifacts": self.artifacts,
            "plan": self.plan,
            "result": self.result,
            "error": self.error,
            "warnings": self.warnings,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


def find_blender_windows(explicit: str | Path | None = None) -> Path | None:
    """Blender discovery that also covers standard Windows install locations."""

    resolved = find_blender_binary(explicit)
    if resolved is not None:
        return resolved
    from_env = os.environ.get("ROBOMOTION_BLENDER")
    if from_env and Path(from_env).is_file():
        return Path(from_env).resolve()
    candidates: list[Path] = []
    for root in (
        Path(os.environ.get("ProgramFiles", "C:\\Program Files")) / "Blender Foundation",
        Path(os.environ.get("ProgramFiles(x86)", "C:\\Program Files (x86)"))
        / "Blender Foundation",
    ):
        if root.is_dir():
            candidates.extend(root.glob("*/blender.exe"))
    return next((c.resolve() for c in candidates if c.is_file()), None)


def _llm_available() -> bool:
    return bool(LLM_BASE_URL and LLM_API_KEY)


def _call_llm_plan(
    prompt: str,
    joints: list[dict[str, Any]],
    *,
    template_hint: str | None,
    camera_hint: str | None,
    duration_hint: float | None,
) -> AgentPlan | None:
    """Ask an OpenAI-compatible chat endpoint for a structured plan."""

    system = (
        "你是 RoboMotion 的运动编排 Agent。把用户的机器人视频/运动需求转成结构化计划。"
        "只输出一个 JSON 对象，不要输出其他文字。字段：\n"
        '{"template": "arm_lift|wave|joint_showcase|swing|turntable 或 null", '
        '"camera_style": "static|orbit|dolly|truck|crane|follow", '
        '"duration_seconds": 数字(2-30), "fps": 30, '
        '"summary": "一句中文说明你计划怎么做", "confidence": 0到1}'
    )
    context = {
        "robot_joints": joints,
        "available_templates": list(TEMPLATES),
        "available_camera_styles": list(CAMERA_STYLES),
        "user_explicit_template": template_hint,
        "user_explicit_camera": camera_hint,
        "user_explicit_duration": duration_hint,
        "user_prompt": prompt,
    }
    body = json.dumps(
        {
            "model": LLM_MODEL,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": json.dumps(context, ensure_ascii=False)},
            ],
            "temperature": 0.2,
        }
    ).encode("utf-8")
    request = urllib.request.Request(
        f"{LLM_BASE_URL}/chat/completions",
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {LLM_API_KEY}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=LLM_TIMEOUT_SECONDS) as response:
            payload = json.loads(response.read().decode("utf-8"))
        content = payload["choices"][0]["message"]["content"]
        match = re.search(r"\{.*\}", content, re.DOTALL)
        if not match:
            return None
        data = json.loads(match.group(0))
    except (urllib.error.URLError, KeyError, IndexError, json.JSONDecodeError, TimeoutError):
        return None

    template = data.get("template")
    if template not in TEMPLATES:
        template = None
    camera = data.get("camera_style")
    if camera not in CAMERA_STYLES:
        camera = None
    try:
        duration = float(data.get("duration_seconds") or 0) or None
    except (TypeError, ValueError):
        duration = None
    try:
        confidence = max(0.0, min(1.0, float(data.get("confidence", 0.8))))
    except (TypeError, ValueError):
        confidence = 0.8
    return AgentPlan(
        template=template or template_hint,
        camera_style=camera or camera_hint,
        duration_seconds=duration or duration_hint,
        fps=30.0,
        summary=str(data.get("summary") or "")[:300],
        method="llm",
        confidence=confidence,
    )


def _rules_plan(
    prompt: str,
    *,
    template_hint: str | None,
    camera_hint: str | None,
    duration_hint: float | None,
) -> AgentPlan:
    """Deterministic fallback: keyword template detection over the prompt."""

    template = template_hint
    if template is None:
        keywords = {
            "wave": ("挥手", "打招呼", "wave"),
            "arm_lift": ("举臂", "抬起", ".lift", "lift"),
            "joint_showcase": ("关节展示", "逐关节", "showcase"),
            "swing": ("摆动", "swing"),
            "turntable": ("转台", "旋转展示", "turntable"),
        }
        lowered = prompt.lower()
        for name, words in keywords.items():
            if any(word.lower() in lowered for word in words):
                template = name
                break
    camera = camera_hint
    if camera is None:
        camera_words = {
            "orbit": ("环绕", "orbit"),
            "dolly": ("推拉", "推近", "dolly"),
            "truck": ("横移", "truck"),
            "crane": ("升降", "crane"),
        }
        lowered = prompt.lower()
        for style, words in camera_words.items():
            if any(word.lower() in lowered for word in words):
                camera = style
                break
    summary = f"规则解析：模板 {template or '默认静止'}，镜头 {camera or 'static'}"
    if template_hint or camera_hint:
        summary = f"按用户显式选择执行：模板 {template_hint or '自动'}，镜头 {camera_hint or '自动'}"
    return AgentPlan(
        template=template,
        camera_style=camera,
        duration_seconds=duration_hint,
        fps=None,
        summary=summary,
        method="rules" if not (template_hint or camera_hint) else "explicit",
        confidence=0.7 if template else 0.4,
    )


class RoboMotionAgent:
    """Thread-safe task orchestrator. One instance per process."""

    def __init__(self, runs_root: Path | None = None) -> None:
        self._runs_root = (runs_root or RUNS_ROOT).resolve()
        self._runs_root.mkdir(parents=True, exist_ok=True)
        self._tasks: dict[str, AgentTask] = {}
        self._lock = threading.Lock()
        self._blender = find_blender_windows()

    # ------------------------------------------------------------------ API

    @property
    def blender_binary(self) -> Path | None:
        return self._blender

    def list_tasks(self) -> list[dict[str, Any]]:
        with self._lock:
            return [task.to_dict() for task in self._tasks.values()]

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            task = self._tasks.get(task_id)
            return task.to_dict() if task else None

    def submit(
        self,
        prompt: str,
        urdf_path: str | Path,
        *,
        template: str | None = None,
        camera_style: str | None = None,
        duration_seconds: float | None = None,
        fps: float = 30.0,
        render: bool = True,
    ) -> dict[str, Any]:
        source = Path(urdf_path).resolve()
        if not source.is_file():
            raise FileNotFoundError(f"URDF not found: {source}")
        if template is not None and template not in TEMPLATES:
            raise ValueError(f"Unknown template {template!r}; options: {TEMPLATES}")
        if camera_style is not None and camera_style not in CAMERA_STYLES:
            raise ValueError(f"Unknown camera {camera_style!r}; options: {CAMERA_STYLES}")

        task_id = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
        task = AgentTask(
            task_id=task_id,
            prompt=prompt.strip() or "机械臂默认展示动作",
            urdf_path=source,
            options={
                "template": template,
                "camera_style": camera_style,
                "duration_seconds": duration_seconds,
                "fps": fps,
                "render": render,
            },
        )
        with self._lock:
            self._tasks[task_id] = task
        thread = threading.Thread(target=self._execute, args=(task,), daemon=True)
        thread.start()
        return task.to_dict()

    # -------------------------------------------------------------- internal

    def _log(self, task: AgentTask, status: TaskStatus, message: str, detail: str = "") -> None:
        with self._lock:
            task.status = status
            task.progress = STATUS_PROGRESS[status]
            task.steps.append(StepLog(status=status, message=message, detail=detail))
            task.updated_at = datetime.now(timezone.utc).isoformat()

    def _finish(self, task: AgentTask, error: str | None = None) -> None:
        with self._lock:
            task.status = TaskStatus.FAILED if error else TaskStatus.DONE
            task.progress = 100
            if error:
                task.error = error
                task.steps.append(
                    StepLog(status=TaskStatus.FAILED, message="任务失败", detail=error)
                )
            else:
                task.steps.append(
                    StepLog(status=TaskStatus.DONE, message="任务完成，产物已生成")
                )
            task.updated_at = datetime.now(timezone.utc).isoformat()
            atomic_write_text(
                task_run_dir(task) / "agent_state.json",
                json.dumps(task.to_dict(), ensure_ascii=False, indent=2) + "\n",
            )

    def _execute(self, task: AgentTask) -> None:
        run_dir = task_run_dir(task)
        try:
            run_dir.mkdir(parents=True, exist_ok=True)

            # 1. Understand ------------------------------------------------
            self._log(task, TaskStatus.UNDERSTANDING, "解析用户需求")
            parsed = parse_urdf(task.urdf_path)
            joints = [
                {"name": joint.name, "type": joint.joint_type.value}
                for joint in parsed.rig.joints
                if joint.joint_type.value != "fixed"
            ]
            plan: AgentPlan
            if _llm_available():
                self._log(task, TaskStatus.UNDERSTANDING, "LLM 意图理解中", f"model={LLM_MODEL}")
                plan = _call_llm_plan(
                    task.prompt,
                    joints,
                    template_hint=task.options.get("template"),
                    camera_hint=task.options.get("camera_style"),
                    duration_hint=task.options.get("duration_seconds"),
                ) or _rules_plan(
                    task.prompt,
                    template_hint=task.options.get("template"),
                    camera_hint=task.options.get("camera_style"),
                    duration_hint=task.options.get("duration_seconds"),
                )
            else:
                plan = _rules_plan(
                    task.prompt,
                    template_hint=task.options.get("template"),
                    camera_hint=task.options.get("camera_style"),
                    duration_hint=task.options.get("duration_seconds"),
                )
            with self._lock:
                task.plan = {
                    "template": plan.template,
                    "camera_style": plan.camera_style,
                    "duration_seconds": plan.duration_seconds,
                    "fps": plan.fps,
                    "summary": plan.summary,
                    "method": plan.method,
                    "confidence": plan.confidence,
                    "joints": joints,
                }
            self._log(
                task,
                TaskStatus.UNDERSTANDING,
                f"意图解析完成（{plan.method}）",
                plan.summary,
            )

            # 2. Plan -----------------------------------------------------
            self._log(task, TaskStatus.PLANNING, "生成动作与镜头规划")
            normalized = _normalize_prompt(task.prompt, plan)
            plan_result = plan_prompt_full(
                normalized,
                parsed.rig,
                default_duration=plan.duration_seconds or 4.0,
                fps=task.options.get("fps") or 30.0,
            )
            request = plan_result.request
            if plan_result.warnings:
                with self._lock:
                    task.warnings.extend(plan_result.warnings)
            self._log(
                task,
                TaskStatus.PLANNING,
                f"规划完成：模板 {plan_result.template_used or '静态'}，"
                f"镜头 {plan_result.camera_style or 'static'}，"
                f"时长 {plan_result.duration_seconds:.1f}s",
            )

            # 3. Compile --------------------------------------------------
            blender_note = (
                f"本地 Blender：{self._blender}" if self._blender else "未检测到 Blender，输出可移植渲染脚本"
            )
            self._log(task, TaskStatus.COMPILING, "编译 SceneSpec 与 Blender 脚本", blender_note)
            use_blender = self._blender is not None and bool(task.options.get("render", True))
            requested_render = bool(task.options.get("render", True))
            artifacts = self._execute_build(task, request, run_dir, use_blender)

            # 4. QA -------------------------------------------------------
            self._log(task, TaskStatus.QA, "数值质检：限位 / 导数 / 碰撞")
            qa = _load_json(run_dir / "qa_report.json") or {}
            qa_summary = _qa_summary(qa)
            if not qa.get("passed", False):
                with self._lock:
                    task.warnings.append("数值质检未通过，运动程序仅供复核，请勿直接上真机")
            self._log(
                task,
                TaskStatus.QA,
                "质检通过" if qa.get("passed", False) else "质检存在告警",
                qa_summary,
            )

            # 5. Export motion programs -----------------------------------
            self._log(task, TaskStatus.EXPORTING, "导出 ROS / UR / KUKA / ABB 运动程序")
            spec = _load_scene_spec(run_dir / "scene_spec.json")
            programs = export_motion_programs(spec, run_dir) if spec else {}
            trajectory_png = None
            if spec is not None and spec.joint_trajectory is not None:
                try:
                    plot_trajectory(
                        spec.joint_trajectory,
                        str(run_dir / "trajectory_plot.png"),
                        title=f"{task.prompt[:40]}",
                    )
                    trajectory_png = run_dir / "trajectory_plot.png"
                except Exception as exc:  # matplotlib optional
                    with self._lock:
                        task.warnings.append(f"轨迹图生成失败: {exc}")

            # 6. Report ---------------------------------------------------
            with self._lock:
                task.artifacts = _artifact_entries(
                    run_dir, artifacts, programs, trajectory_png, task.task_id
                )
                task.result = {
                    "summary": plan.summary,
                    "plan_method": plan.method,
                    "template_used": plan_result.template_used,
                    "camera_style": plan_result.camera_style,
                    "duration_seconds": plan_result.duration_seconds,
                    "fps": request.fps,
                    "qa_passed": qa.get("passed", False),
                    "qa_detail": qa_summary,
                    "waypoints": (
                        len(extract_waypoints(spec.joint_trajectory))
                        if spec is not None and spec.joint_trajectory is not None
                        else 0
                    ),
                    "blender_status": (
                        "skipped_no_blender"
                        if artifacts.blender_status == "not_requested"
                        and requested_render
                        and self._blender is None
                        else artifacts.blender_status
                    ),
                    "rendered_video": bool(artifacts.render_path),
                    "output_dir": str(run_dir),
                }
            _write_agent_report(task, run_dir)
            self._finish(task)
        except Exception as exc:  # noqa: BLE001 — agent must never crash the worker
            self._finish(task, f"{type(exc).__name__}: {exc}")

    def _execute_build(
        self,
        task: AgentTask,
        request: Any,
        run_dir: Path,
        use_blender: bool,
    ) -> BuildArtifacts:
        try:
            return build_scene(
                task.urdf_path,
                request,
                run_dir,
                run_blender=use_blender,
                blender_binary=self._blender,
                render=use_blender,
                render_path=run_dir / "preview.mp4",
            )
        except Exception as exc:  # Blender failures degrade to script-only build
            with self._lock:
                task.warnings.append(f"Blender 渲染失败，已降级为脚本交付: {exc}")
            self._log(
                task,
                TaskStatus.COMPILING,
                "Blender 渲染失败，降级为脚本交付",
                str(exc),
            )
            return build_scene(
                task.urdf_path,
                request,
                run_dir,
                run_blender=False,
                render=False,
            )


def task_run_dir(task: AgentTask) -> Path:
    return Path(task_urdf_root(task)) / task.task_id


def task_urdf_root(task: AgentTask) -> Path:
    return RUNS_ROOT


def _normalize_prompt(prompt: str, plan: AgentPlan) -> str:
    """Fold the structured plan back into planner keywords the rules understand."""

    parts = [prompt]
    template_words = {
        "wave": "挥手 wave",
        "arm_lift": "举臂 arm lift",
        "joint_showcase": "关节展示 joint showcase",
        "swing": "摆动 swing",
        "turntable": "转台旋转 turntable",
    }
    if plan.template and plan.template in template_words:
        parts.append(template_words[plan.template])
    if plan.camera_style:
        parts.append({"orbit": "环绕", "dolly": "推拉", "truck": "横移", "crane": "升降"}.get(
            plan.camera_style, plan.camera_style
        ))
    if plan.duration_seconds:
        parts.append(f"{plan.duration_seconds:.0f}秒")
    return "，".join(parts)


def _load_json(path: Path) -> dict[str, Any] | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def _load_scene_spec(path: Path):
    try:
        from .models import SceneSpec

        return SceneSpec.model_validate_json(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return None


def _qa_summary(qa: dict[str, Any]) -> str:
    issues = qa.get("issues") or []
    errors = [i for i in issues if i.get("severity") == "error"]
    warnings = [i for i in issues if i.get("severity") == "warning"]
    metrics = qa.get("metrics") or {}
    parts = []
    if metrics.get("max_abs_velocity") is not None:
        parts.append(f"最大速度 {metrics['max_abs_velocity']:.2f} rad/s")
    if metrics.get("max_abs_acceleration") is not None:
        parts.append(f"最大加速度 {metrics['max_abs_acceleration']:.2f} rad/s²")
    text = "；".join(parts) if parts else "数值校验完成"
    if errors:
        names = ", ".join(e.get("code", "?") for e in errors[:4])
        text += f"；错误 {len(errors)} 项（{names}）"
    elif warnings:
        text += f"；警告 {len(warnings)} 项"
    return text


def _artifact_entries(
    run_dir: Path,
    artifacts: BuildArtifacts,
    programs: dict[str, Path],
    trajectory_png: Path | None,
    task_id: str,
) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    descriptions = {
        "preview.mp4": "渲染视频预览",
        "build_scene.py": "Blender 自包含脚本（本地 Blender 可直接执行）",
        "scene_spec.json": "场景中间表示（来源可追溯）",
        "qa_report.json": "数值质检报告",
        "manifest.json": "构建清单（哈希校验）",
        "motion_program_ros.json": "ROS JointTrajectory 程序",
        "motion_program_ur.script": "UR Script 运动程序",
        "motion_program_krl.src": "KUKA KRL 运动程序",
        "motion_program_rapid.mod": "ABB RAPID 运动程序",
        "motion_program.csv": "逐帧轨迹 CSV",
        "motion_program_sheet.md": "运动程序交付单",
        "trajectory_plot.png": "关节轨迹图（位置/速度/加速度）",
        "agent_report.json": "Agent 执行报告",
    }
    candidates: list[Path] = [
        run_dir / name for name in descriptions
    ]
    for path in candidates:
        if path.is_file():
            entries.append(
                {
                    "name": path.name,
                    "url": f"/api/tasks/{task_id}/artifacts/{path.name}",
                    "size_bytes": path.stat().st_size,
                    "description": descriptions[path.name],
                }
            )
    return entries


def _write_agent_report(task: AgentTask, run_dir: Path) -> None:
    payload = {
        "agent_version": __version__,
        "llm_enabled": _llm_available(),
        "blender_binary": str(find_blender_windows() or ""),
        "task": task.to_dict(),
    }
    atomic_write_text(
        run_dir / "agent_report.json",
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
    )


__all__ = [
    "AgentPlan",
    "AgentTask",
    "CAMERA_STYLES",
    "RoboMotionAgent",
    "RUNS_ROOT",
    "STATUS_LABELS",
    "TaskStatus",
    "TEMPLATES",
    "find_blender_windows",
]

"""FastAPI service exposing the RoboMotion Agent to a lightweight web client.

Run::

    uvicorn robomotion.server:app --host 127.0.0.1 --port 8300

Endpoints
---------
- ``GET  /``                    → lightweight web console (web/index.html)
- ``GET  /api/health``          → blender / llm availability
- ``GET  /api/robots``          → available robots (examples + uploads)
- ``POST /api/robots``          → upload a URDF (JSON body: name, content)
- ``POST /api/tasks``           → submit an agent task
- ``GET  /api/tasks``           → task list
- ``GET  /api/tasks/{id}``      → task status / progress / artifacts
- ``GET  /api/tasks/{id}/artifacts/{name}`` → download artifact
- ``GET  /api/meta``            → templates / camera styles
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import __version__
from .agent import CAMERA_STYLES, RUNS_ROOT, TEMPLATES, RoboMotionAgent, find_blender_windows

PROJECT_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES_DIR = PROJECT_ROOT / "examples"
UPLOADS_DIR = PROJECT_ROOT / "uploads"
WEB_DIR = PROJECT_ROOT / "web"

app = FastAPI(title="RoboMotion Agent", version=__version__)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

agent = RoboMotionAgent()


class RobotUpload(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    content: str = Field(min_length=1)


class TaskSubmit(BaseModel):
    prompt: str = Field(default="", max_length=2000)
    robot: str = Field(default="demo_robot")
    template: str | None = None
    camera_style: str | None = None
    duration_seconds: float | None = Field(default=None, ge=1.0, le=60.0)
    fps: float = Field(default=30.0, ge=10.0, le=60.0)
    render: bool = True


def _robot_entries() -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for directory, source in ((EXAMPLES_DIR, "示例"), (UPLOADS_DIR, "上传")):
        if not directory.is_dir():
            continue
        for urdf in sorted(directory.glob("*.urdf")):
            entries.append(
                {"id": urdf.stem, "name": urdf.stem, "source": source, "file": urdf.name}
            )
    return entries


def _resolve_robot(robot_id: str) -> Path:
    for directory in (EXAMPLES_DIR, UPLOADS_DIR):
        candidate = directory / f"{robot_id}.urdf"
        if candidate.is_file():
            return candidate
    raise HTTPException(status_code=404, detail=f"Unknown robot: {robot_id}")


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "version": __version__,
        "blender": str(agent.blender_binary) if agent.blender_binary else None,
        "llm_enabled": bool(
            __import__("os").environ.get("ROBOMOTION_LLM_API_KEY")
        ),
    }


@app.get("/api/meta")
def meta() -> dict[str, Any]:
    template_info = {
        "arm_lift": "举臂展示 — 抬起手臂并保持",
        "wave": "挥手打招呼 — 末端左右摆动",
        "joint_showcase": "逐关节展示 — 每个关节依次运动到位",
        "swing": "摆动 — 多关节连续正弦摆动",
        "turntable": "转台展示 — 基座连续旋转",
    }
    camera_info = {
        "static": "固定机位",
        "orbit": "环绕运镜",
        "dolly": "推拉运镜",
        "truck": "横移运镜",
        "crane": "升降运镜",
        "follow": "跟随运镜",
    }
    return {
        "templates": [
            {"id": key, "name": template_info[key]} for key in TEMPLATES
        ],
        "camera_styles": [
            {"id": key, "name": camera_info.get(key, key)} for key in CAMERA_STYLES
        ],
    }


@app.get("/api/robots")
def robots() -> list[dict[str, Any]]:
    return _robot_entries()


@app.post("/api/robots")
def upload_robot(payload: RobotUpload) -> dict[str, Any]:
    safe = "".join(c for c in payload.name if c.isalnum() or c in "-_") or "robot"
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    target = UPLOADS_DIR / f"{safe}.urdf"
    if target.exists():
        raise HTTPException(status_code=409, detail=f"Robot '{safe}' already exists")
    target.write_text(payload.content, encoding="utf-8")
    return {"id": target.stem, "name": target.stem, "file": target.name}


@app.post("/api/tasks")
def submit_task(payload: TaskSubmit) -> dict[str, Any]:
    urdf = _resolve_robot(payload.robot)
    try:
        return agent.submit(
            payload.prompt,
            urdf,
            template=payload.template,
            camera_style=payload.camera_style,
            duration_seconds=payload.duration_seconds,
            fps=payload.fps,
            render=payload.render,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/tasks")
def list_tasks() -> list[dict[str, Any]]:
    return agent.list_tasks()


@app.get("/api/tasks/{task_id}")
def get_task(task_id: str) -> dict[str, Any]:
    task = agent.get_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail=f"Unknown task: {task_id}")
    return task


@app.get("/api/tasks/{task_id}/artifacts/{name}")
def download_artifact(task_id: str, name: str) -> FileResponse:
    agent.get_task(task_id) or _raise_404(task_id)
    run_dir = RUNS_ROOT / task_id
    target = (run_dir / name).resolve()
    if not target.is_file() or run_dir.resolve() not in target.parents:
        raise HTTPException(status_code=404, detail=f"Artifact not found: {name}")
    return FileResponse(target, filename=name)


def _raise_404(task_id: str) -> None:
    raise HTTPException(status_code=404, detail=f"Unknown task: {task_id}")


@app.get("/api/tasks/{task_id}/preview.png")
def preview_png(task_id: str) -> FileResponse:
    return download_artifact(task_id, "trajectory_plot.png")


if WEB_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")
    RUNS_ROOT.mkdir(parents=True, exist_ok=True)
    app.mount("/runs", StaticFiles(directory=RUNS_ROOT), name="runs")

    @app.get("/")
    def index() -> FileResponse:
        return FileResponse(WEB_DIR / "index.html")


def main() -> None:  # python -m robomotion.server
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8300)


if __name__ == "__main__":
    main()

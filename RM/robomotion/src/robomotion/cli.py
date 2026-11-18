"""Command-line interface for the Phase 0 compiler."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from . import __version__
from .errors import RoboMotionError
from .intent import BuildRequest, plan_prompt
from .models import SceneSpec
from .pipeline import build_from_files, build_scene, compile_scene_spec
from .scene_io import load_scene_spec, validate_scene_spec
from .urdf import parse_urdf


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True)


def _add_runtime_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--out", required=True, type=Path, help="Artifact output directory")
    parser.add_argument(
        "--run-blender",
        action="store_true",
        help="Launch Blender after numerical QA passes",
    )
    parser.add_argument("--blender", type=Path, help="Explicit Blender executable")
    parser.add_argument(
        "--render",
        action="store_true",
        help="Render an MP4 after building the scene (implies --run-blender)",
    )
    parser.add_argument(
        "--render-path",
        type=Path,
        help="Render destination; defaults to <out>/preview.mp4",
    )
    parser.add_argument(
        "--approximate-collisions",
        action="store_true",
        help="Run optional primitive/AABB collision approximation",
    )


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="robomotion",
        description="Compile a robot URDF and motion/camera intent into a Blender scene.",
    )
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command", required=True)

    build = commands.add_parser("build", help="Build from a schema-valid JSON request")
    build.add_argument("--urdf", required=True, type=Path)
    build.add_argument("--request", required=True, type=Path)
    _add_runtime_options(build)

    recompile = commands.add_parser("recompile", help="Build a SceneSpec edited in RoboMo Web")
    recompile.add_argument("--scene-spec", required=True, type=Path)
    recompile.add_argument("--asset-root", type=Path, help="Directory for relative mesh references")
    _add_runtime_options(recompile)

    prompt = commands.add_parser(
        "prompt",
        help="Build with the constrained offline prompt planner",
    )
    prompt.add_argument("--urdf", required=True, type=Path)
    prompt.add_argument("--prompt", required=True)
    prompt.add_argument("--duration", type=float, default=4.0)
    prompt.add_argument("--fps", type=float, default=30.0)
    _add_runtime_options(prompt)

    inspect = commands.add_parser("inspect-urdf", help="Parse and summarize a URDF")
    inspect.add_argument("--urdf", required=True, type=Path)
    inspect.add_argument("--full", action="store_true", help="Print complete parsed IR")

    schema = commands.add_parser("schema", help="Print a JSON Schema")
    schema.add_argument("kind", choices=("request", "scene-spec"))
    return parser


def _runtime_kwargs(args: argparse.Namespace) -> dict[str, Any]:
    return {
        "run_blender": args.run_blender,
        "blender_binary": args.blender,
        "render": args.render,
        "render_path": args.render_path,
        "approximate_collisions": args.approximate_collisions,
    }


def _command_build(args: argparse.Namespace) -> int:
    result = build_from_files(
        args.urdf,
        args.request,
        args.out,
        **_runtime_kwargs(args),
    )
    print(_json(result.as_dict()))
    return 0 if result.qa_passed else 2


def _command_prompt(args: argparse.Namespace) -> int:
    parsed = parse_urdf(args.urdf)
    request = plan_prompt(
        args.prompt,
        parsed.rig,
        duration_seconds=args.duration,
        fps=args.fps,
    )
    result = build_scene(args.urdf, request, args.out, **_runtime_kwargs(args))
    print(_json(result.as_dict()))
    return 0 if result.qa_passed else 2


def _command_recompile(args: argparse.Namespace) -> int:
    source = args.scene_spec.resolve()
    spec = load_scene_spec(source)
    validation = validate_scene_spec(spec)
    if validation.errors:
        raise ValueError("; ".join(validation.errors))
    if args.asset_root is not None:
        asset_root = args.asset_root.resolve(strict=True)
        if not asset_root.is_dir():
            raise ValueError("--asset-root must be a directory")
        spec.asset.metadata = {**spec.asset.metadata, "asset_root": str(asset_root)}
    result = compile_scene_spec(spec, args.out, scene_source=source, **_runtime_kwargs(args))
    print(_json(result.as_dict()))
    return 0 if result.qa_passed else 2


def _command_inspect(args: argparse.Namespace) -> int:
    parsed = parse_urdf(args.urdf)
    if args.full:
        payload: Any = parsed.model_dump(mode="json")
    else:
        payload = {
            "asset_id": parsed.asset.asset_id,
            "name": parsed.asset.name,
            "source_sha256": parsed.asset.source_sha256,
            "roots": parsed.rig.root_link_names,
            "links": [link.name for link in parsed.rig.links],
            "joints": [
                {
                    "name": joint.name,
                    "type": joint.joint_type.value,
                    "parent": joint.parent,
                    "child": joint.child,
                    "lower": joint.limit.lower if joint.limit else None,
                    "upper": joint.limit.upper if joint.limit else None,
                    "velocity": joint.limit.velocity if joint.limit else None,
                }
                for joint in parsed.rig.joints
            ],
            "mesh_uris": parsed.asset.mesh_uris,
        }
    print(_json(payload))
    return 0


def _command_schema(args: argparse.Namespace) -> int:
    model = BuildRequest if args.kind == "request" else SceneSpec
    print(_json(model.model_json_schema()))
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = _parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "build":
            return _command_build(args)
        if args.command == "recompile":
            return _command_recompile(args)
        if args.command == "prompt":
            return _command_prompt(args)
        if args.command == "inspect-urdf":
            return _command_inspect(args)
        if args.command == "schema":
            return _command_schema(args)
    except (RoboMotionError, ValidationError, ValueError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    parser.error(f"unknown command: {args.command}")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

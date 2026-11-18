#!/usr/bin/env python3
"""RoboMo infra · 空间转换演示渲染器（独立入口，不碰现有 robot 数据模型）

输入：space 侧导出的 antara.transition.frames/1.0（逐帧家具位姿表）
输出：PNG 帧序列 → 本机 ffmpeg → mp4（成片归 robomo）

设计约束：
- 只消费位姿表，不重算判定链、不读 URDF、不需要 GLB、不需要联网。
- 2.5D 轴测投影，逐帧按 (x,z,yaw) 画带高度的家具盒，保留 plan 的折线航线。
- 画面固定声明「示意动画 / 时间压缩 / 非判定链证据」，避免被当成实测。

用法：
  python space_transition_render.py --frames antara_space_transition_frames.json \
     --out antara-space-transition-720p.mp4 --fps 24
"""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
S = 64.0                 # 每米像素
CX, CY = 640.0, 286.0   # 房间原点投影位置
COS30 = math.cos(math.radians(30))
HEIGHT_K = 0.55          # 高度视觉压缩，避免衣柜顶出画

BG = (11, 15, 26)        # robomo #0B0F1A
FLOOR = (24, 31, 48)
FLOOR_EDGE = (61, 123, 255)   # #3D7BFF
WALL = (70, 92, 140)
GRID = (34, 44, 66)
GREEN = (0, 229, 168)    # #00E5A8
BLUE = (61, 123, 255)
AMBER = (245, 196, 81)
IDLE = (74, 85, 115)
TEXT = (232, 238, 250)
MUTED = (128, 144, 170)

FONT_PATHS = [
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Supplemental/Songti.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
]


def font(size: int):
    for p in FONT_PATHS:
        if pathlib.Path(p).is_file():
            try:
                return ImageFont.truetype(p, size), True
            except OSError:
                continue
    return ImageFont.load_default(), False


F_TITLE, HAS_CJK = font(30)
F_SUB, _ = font(18)
F_SMALL, _ = font(15)
F_TINY, _ = font(13)


def iso(x: float, z: float, y: float = 0.0) -> tuple[float, float]:
    return (CX + (x - z) * COS30 * S, CY + (x + z) * 0.5 * S - y * S * HEIGHT_K)


def rot_corners(x, z, yaw, w, d):
    c, s = math.cos(yaw), math.sin(yaw)
    out = []
    for lx, lz in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)):
        out.append((x + lx * c - lz * s, z + lx * s + lz * c))
    return out


def shade(rgb, k):
    return tuple(max(0, min(255, int(v * k))) for v in rgb)


def dashed(draw, pts, fill, width=2, dash=9, gap=7):
    for a, b in zip(pts, pts[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy)
        if length < 1e-6:
            continue
        ux, uy = dx / length, dy / length
        t = 0.0
        while t < length:
            e = min(t + dash, length)
            draw.line([(a[0] + ux * t, a[1] + uy * t), (a[0] + ux * e, a[1] + uy * e)],
                      fill=fill, width=width)
            t = e + gap


def draw_box(draw, x, z, yaw, fp, color, ghost=False):
    w, d, h = fp["width"], fp["depth"], fp["height"]
    pts = rot_corners(x, z, yaw, w, d)
    ground = [iso(px, pz, 0) for px, pz in pts]
    top = [iso(px, pz, h) for px, pz in pts]
    # 落地阴影（偏移一点，半透明感用暗色实心近似）
    shadow = [(gx + 6, gy + 4) for gx, gy in ground]
    draw.polygon(shadow, fill=(8, 11, 20))
    if ghost:
        draw.line(ground + [ground[0]], fill=shade(color, 0.55), width=2)
        return
    # 只画朝向观察者的两条边（iso 里 sy 更大 = 更近）
    edges = [(i, (i + 1) % 4) for i in range(4)]
    edges.sort(key=lambda e: (ground[e[0]][1] + ground[e[1]][1]), reverse=True)
    for i, j in edges[:2]:
        draw.polygon([ground[i], ground[j], top[j], top[i]], fill=shade(color, 0.52))
        draw.line([top[i], top[j]], fill=shade(color, 0.85), width=1)
    draw.polygon(top, fill=color)
    draw.line(top + [top[0]], fill=shade(color, 1.35), width=2)
    for i in range(4):
        draw.line([ground[i], top[i]], fill=shade(color, 0.72), width=1)


def render_frame(data, fr):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    rw, rd = data["room"]["width"], data["room"]["depth"]

    # 网格（0.5m）
    for gx in [i * 0.5 for i in range(int(rw / 0.5) + 1)]:
        d.line([iso(gx, 0), iso(gx, rd)], fill=GRID, width=1)
    for gz in [i * 0.5 for i in range(int(rd / 0.5) + 1)]:
        d.line([iso(0, gz), iso(rw, gz)], fill=GRID, width=1)

    floor = [iso(0, 0), iso(rw, 0), iso(rw, rd), iso(0, rd)]
    d.polygon(floor, fill=FLOOR)
    d.line(floor + [floor[0]], fill=FLOOR_EDGE, width=2)

    # 已完成 / 当前步的折线航线（体现 A* 多段，不是直连）
    for st in data["steps"]:
        verts = st["verts"] or [{"x": st["from"]["x"], "z": st["from"]["z"]},
                                {"x": st["to"]["x"], "z": st["to"]["z"]}]
        line = [iso(v["x"], v["z"], 0.01) for v in verts]
        if st["index"] == fr["activeStep"]:
            dashed(d, line, AMBER, width=3, dash=11, gap=8)
        elif st["t1"] < fr["tSim"]:
            dashed(d, line, (58, 92, 120), width=2, dash=7, gap=9)

    # 墙体线框（只画高度方向立柱 + 顶线，避免遮挡家具）
    wall_h = 1.15
    for i, j in ((0, 1), (1, 2), (2, 3), (3, 0)):
        a, b = floor[i], floor[j]
        at, bt = (a[0], a[1] - wall_h * S * HEIGHT_K), (b[0], b[1] - wall_h * S * HEIGHT_K)
        d.line([at, bt], fill=WALL, width=2)
    for p in floor:
        d.line([p, (p[0], p[1] - wall_h * S * HEIGHT_K)], fill=WALL, width=2)

    # 门洞（南墙 z=0）
    for o in data["openings"]:
        if o.get("wall") == "S":
            x0, x1 = o["x"] - o["width"] / 2, o["x"] + o["width"] / 2
            d.line([iso(x0, 0), iso(x1, 0)], fill=GREEN, width=6)

    # 家具：按深度远→近排序（画家算法）
    assets = {a["id"]: a for a in data["assets"]}
    items = []
    for p in fr["poses"]:
        a = assets[p["id"]]
        items.append((p["x"] + p["z"], p, a))
    items.sort(key=lambda t: t[0])
    for _, p, a in items:
        color = GREEN if p["state"] == "moving" else (BLUE if p["state"] == "target" else IDLE)
        draw_box(d, p["x"], p["z"], p["yaw"], a["footprint"], color)

    # ---- HUD ----
    title = "念间 · 空间转换" if HAS_CJK else "ANTARA / SPACE TRANSITION"
    d.text((44, 34), title, font=F_TITLE, fill=TEXT)
    sub = f"mode: {data['source']['mode']}   |   {data['room']['name']}   |   {data['source']['sceneHash']}"
    d.text((46, 76), sub, font=F_SUB, fill=MUTED)

    # 进度条
    bx, by, bw = 44, 118, 470
    d.rectangle([bx, by, bx + bw, by + 8], fill=(30, 40, 60))
    ratio = min(1.0, fr["tVideo"] / data["timeline"]["durationVideo"])
    d.rectangle([bx, by, bx + bw * ratio, by + 8], fill=GREEN)
    d.text((bx, by + 16), f"t = {fr['tSim']:6.2f} s (sim)   /   {fr['tVideo']:5.2f} s (video)   x{data['timeline']['timeScale']:.2f}",
           font=F_SMALL, fill=TEXT)

    # 当前步
    d.text((W - 460, 40), fr["activeLabel"] if HAS_CJK else f"step {fr['activeStep'] + 1}",
           font=F_SUB, fill=AMBER)
    moved = sum(1 for p in fr["poses"] if p["state"] != "base")
    d.text((W - 460, 72),
           f"assets {len(fr['poses'])} / conserved   |   moved {moved}" if not HAS_CJK
           else f"物质清单 {len(fr['poses'])} 件守恒   ·   已移动 {moved} 件",
           font=F_SMALL, fill=MUTED)

    # 底部口径声明
    note = "示意动画 · 合成场景 · 时间压缩 · 非判定链证据" if HAS_CJK else \
           "ILLUSTRATIVE ANIMATION / SYNTHETIC SCENE / TIME-COMPRESSED / NOT VALIDATION EVIDENCE"
    d.text((44, H - 42), note, font=F_TINY, fill=MUTED)
    d.text((W - 220, H - 42), f"frame {fr['i'] + 1:04d}/{data['timeline']['frameCount']}",
           font=F_TINY, fill=MUTED)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--fps", type=int, default=24)
    ap.add_argument("--limit", type=int, default=0, help="只渲前 N 帧（调试）")
    args = ap.parse_args()

    data = json.loads(pathlib.Path(args.frames).read_text(encoding="utf-8"))
    if data.get("schema") != "antara.transition.frames/1.0":
        raise SystemExit(f"unsupported schema: {data.get('schema')}")
    out = pathlib.Path(args.out).expanduser().resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="antara_transition_frames_"))
    frames = data["frames"][:args.limit] if args.limit else data["frames"]
    print(f"[1/2] rendering {len(frames)} frames → {tmp}")
    for k, fr in enumerate(frames):
        render_frame(data, fr).save(tmp / f"frame_{k:05d}.png")
        if k and k % 120 == 0:
            print(f"      {k}/{len(frames)}")
    ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    cmd = [ffmpeg, "-y", "-framerate", str(args.fps), "-i", str(tmp / "frame_%05d.png"),
           "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
           "-movflags", "+faststart", str(out)]
    print("[2/2] ffmpeg → mp4")
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(proc.stderr[-2000:])
        raise SystemExit(3)
    shutil.rmtree(tmp, ignore_errors=True)
    print(f"OK {out}  {out.stat().st_size / 1e6:.2f} MB  {len(frames)} frames @ {args.fps}fps")


if __name__ == "__main__":
    main()

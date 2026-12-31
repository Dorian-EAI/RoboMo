#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""念间 Antara × RoboMo · 单房选案「模拟复演」示意成片（俯视 2D，Pillow + ffmpeg）

输入（均由 RoboMo scripts/room-replay.mjs 产出）：
  --job       antara.room-replay-job.v1（初态/目标/步序/房间尺寸与门窗）
  --trace     room-replay.mjs --trace-every N 输出的逐采样帧（来自物理体回读的观测位姿）
  --receipt   robomo.room-replay-receipt.v1（取逐步事件的 tick 区间与 outcome）
  --out       mp4 路径（H.264 / yuv420p / 默认 1280x720 @ 30fps）
  --interrupt 传入时为「中断演练」成片（标题与结论标 INTERRUPTED；末帧不写完成）

⛔ 这是**示意成片**：位姿来自 Rapier 物理体回读的观测帧，不是真机录像；
   合成回归样本，不是实房证据。成片只作展示，不当作判定/验收证据。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Supplemental/Songti.ttc",
]
BG = (239, 234, 226)
CARD = (250, 252, 254)
INK = (23, 21, 28)
MUTED = (107, 101, 114)
FLOOR = (247, 243, 234)
MOVED = (224, 162, 107)
FURN = (207, 199, 185)
FIXED = (142, 154, 166)
TEXTILE = (221, 213, 198)
DOOR = (180, 83, 42)
WIN = (91, 141, 184)
OK_COL = (47, 107, 79)
WARN_COL = (154, 74, 30)
LINE = (216, 210, 198)
ACCENT = (180, 83, 42)


def font(size):
    for c in FONT_CANDIDATES:
        if os.path.exists(c):
            try:
                return ImageFont.truetype(c, size)
            except Exception:
                continue
    return ImageFont.load_default()


def world_to_px(x, z, room, area):
    """(x 东, z 北) → 画布像素；房间占 area=(x0,y0,x1,y1) 内的等比最大矩形。"""
    x0, y0, x1, y1 = area
    W, D = room["width"], room["depth"]
    m = 26
    scale = min((x1 - x0 - 2 * m) / W, (y1 - y0 - 2 * m) / D)
    ox = x0 + (x1 - x0 - W * scale) / 2
    oy = y0 + (y1 - y0 - D * scale) / 2
    return ox + x * scale, oy + (D - z) * scale, scale


def poly_for(asset, pose, room, area):
    w, d = asset["footprint"]["width"], asset["footprint"]["depth"]
    cs, sn = math_cos(pose["yaw"]), math_sin(pose["yaw"])
    pts = []
    for u, v in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)):
        wx = pose["x"] + u * cs + v * sn
        wz = pose["z"] - u * sn + v * cs
        px, py, _ = world_to_px(wx, wz, room, area)
        pts.append((px, py))
    return pts


def math_cos(a):
    import math
    return math.cos(a)


def math_sin(a):
    import math
    return math.sin(a)


def draw_opening(draw, room, area, op, width=7):
    x0, y0, x1, y1 = area
    W, D = room["width"], room["depth"]
    a = op["center"] - op["width"] / 2
    b = op["center"] + op["width"] / 2
    if op["wall"] in ("S", "N"):
        z = 0 if op["wall"] == "S" else D
        p1 = world_to_px(a, z, room, area)
        p2 = world_to_px(b, z, room, area)
    else:
        x = 0 if op["wall"] == "W" else W
        p1 = world_to_px(x, a, room, area)
        p2 = world_to_px(x, b, room, area)
    col = DOOR if op.get("type") == "door" else WIN
    draw.line([(p1[0], p1[1]), (p2[0], p2[1])], fill=col, width=width)


def render(job, trace, receipt, out_path, fps=30, size=(1280, 720), interrupted=False, hold_frames=45):
    W, H = size
    room = job["room"]
    assets = {a["id"]: a for a in job["baseAssets"]}
    area = (48, 104, 900, 650)

    # 逐步区间（tick）：step_start → step_result
    steps = []
    if receipt:
        starts = {}
        for e in receipt.get("events", []):
            if e["kind"] == "step_start":
                starts[e["index"]] = e["tick"]
            elif e["kind"] == "step_result":
                steps.append({"index": e["index"], "assetId": e["assetId"],
                              "t0": starts.get(e["index"], e["tick"]), "t1": e["tick"], "result": e.get("result")})
        steps.sort(key=lambda s: s["index"])

    frames = trace["frames"]
    total_tick = max(frames[-1]["tick"], 1) if frames else 1

    f_title = font(26)
    f_sub = font(14)
    f_lbl = font(12)
    f_panel = font(15)
    f_small = font(12)
    f_big = font(30)
    f_step = font(13)

    tmp = tempfile.mkdtemp(prefix="antara_room_replay_")
    try:
        n = 0
        seq = list(frames) + [frames[-1]] * hold_frames if frames else []
        for fi, fr in enumerate(seq):
            tick = fr["tick"]
            img = Image.new("RGB", (W, H), BG)
            dr = ImageDraw.Draw(img)
            # 标题
            dr.text((48, 26), "念间 Antara × RoboMo · 单房选案 · 模拟复演（Rapier 刚体 · 物理体回读观测）",
                    font=f_title, fill=INK)
            dr.text((48, 66),
                    "任务 %s · 模式 %s · 合成回归样本 · 示意成片（非真机执行、非实房证据）"
                    % (job.get("taskId", "-"), job.get("mode", "-")), font=f_sub, fill=MUTED)

            # 画布卡
            dr.rounded_rectangle([32, 92, 916, 664], radius=18, fill=CARD, outline=LINE)
            # 房间地板与边界
            x0, y0, x1, y1 = area
            dr.rectangle([x0, y0, x1, y1], fill=BG)
            tl = world_to_px(0, room["depth"], room, area)
            br = world_to_px(room["width"], 0, room, area)
            dr.rectangle([tl[0], tl[1], br[0], br[1]], fill=FLOOR, outline=INK, width=3)
            # 固定区
            for fz in room.get("fixedZones") or []:
                r = fz["rect"]
                p1 = world_to_px(r["x0"], r["z1"], room, area)
                p2 = world_to_px(r["x1"], r["z0"], room, area)
                dr.rectangle([p1[0], p1[1], p2[0], p2[1]], fill=(221, 213, 198), outline=MUTED, width=1)
            # 门窗
            for op in room.get("openings") or []:
                draw_opening(dr, room, area, op)

            # 当前进行中的步（用于高亮）
            active_asset = None
            for s in steps:
                if s["t0"] <= tick <= s["t1"]:
                    active_asset = s["assetId"]
                    break

            poses = {p["id"]: p for p in fr["poses"]}
            for aid, p in poses.items():
                a = assets.get(aid)
                if not a:
                    continue
                pts = poly_for(a, p, room, area)
                if not a.get("movable", True):
                    fill = FIXED
                elif a.get("category") == "textile":
                    fill = TEXTILE
                else:
                    fill = MOVED if a.get("category") in ("seating", "bed", "table", "storage") else FURN
                outline = ACCENT if aid == active_asset else INK
                dr.polygon(pts, fill=fill, outline=outline)
                if aid == active_asset:
                    dr.line(pts + [pts[0]], fill=ACCENT, width=3)
                cx, cy, _ = world_to_px(p["x"], p["z"], room, area)
                dr.text((cx, cy), aid, font=f_lbl, fill=INK, anchor="mm")

            # 右侧面板
            px = 940
            dr.rounded_rectangle([px, 92, W - 32, 664], radius=18, fill=CARD, outline=LINE)
            dr.text((px + 20, 112), "执行步骤（计划顺序）", font=f_panel, fill=INK)
            yy = 148
            for s in steps:
                if tick >= s["t1"] and s.get("result") == "ok":
                    tag, col = "完成", OK_COL
                elif s["t0"] <= tick <= s["t1"]:
                    tag, col = "进行中", ACCENT
                else:
                    tag, col = "待执行", MUTED
                dr.text((px + 20, yy), "%d. %s" % (s["index"] + 1, s["assetId"]), font=f_step, fill=INK)
                dr.text((W - 56, yy), tag, font=f_step, fill=col, anchor="ra")
                yy += 26
            if not steps:
                dr.text((px + 20, yy), "（无步骤记录）", font=f_step, fill=MUTED)

            # 用时与进度
            t_sec = tick / 60.0
            dr.text((px + 20, 600), "模拟时间 %.1f s · tick %d" % (t_sec, tick), font=f_small, fill=MUTED)
            prog = min(1.0, tick / total_tick)
            bar_x0, bar_x1 = px + 20, W - 52
            dr.rounded_rectangle([bar_x0, 628, bar_x1, 636], radius=4, fill=(232, 226, 214))
            dr.rounded_rectangle([bar_x0, 628, bar_x0 + (bar_x1 - bar_x0) * prog, 636], radius=4, fill=ACCENT)

            # 底部结论条
            if fi >= len(frames):
                if interrupted or (receipt and receipt.get("outcome") == "interrupted"):
                    dr.text((48, 676), "中断演练 · INTERRUPTED · 未完成（completed=false）", font=f_big, fill=WARN_COL)
                else:
                    dr.text((48, 676), "模拟复演完成 · COMPLETED · 固定件未动 · 观测=物理体回读", font=f_big, fill=OK_COL)
            img.save(os.path.join(tmp, "f_%05d.png" % n))
            n += 1

        ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
        cmd = [ffmpeg, "-y", "-framerate", str(fps), "-i", os.path.join(tmp, "f_%05d.png"),
               "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
               "-movflags", "+faststart", out_path]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            sys.stderr.write(r.stderr[-800:])
            raise SystemExit("ffmpeg 失败")
        return {"ok": True, "out": out_path, "frames": n, "fps": fps, "size": [W, H]}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--job", required=True)
    ap.add_argument("--trace", required=True)
    ap.add_argument("--receipt", default=None)
    ap.add_argument("--out", required=True)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--interrupt", action="store_true")
    a = ap.parse_args()
    job = json.load(open(a.job, encoding="utf-8"))
    trace = json.load(open(a.trace, encoding="utf-8"))
    receipt = json.load(open(a.receipt, encoding="utf-8")) if a.receipt else None
    print(json.dumps(render(job, trace, receipt, a.out, fps=a.fps, interrupted=a.interrupt), ensure_ascii=False))


if __name__ == "__main__":
    main()

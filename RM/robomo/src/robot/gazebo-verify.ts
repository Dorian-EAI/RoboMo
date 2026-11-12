// ===== Gazebo Headless 验证包（闭环运行时部分）=====
// 对应 plan.md「八、演进方向」第 4 条：仿真自动验证闭环
// 产出 zip：可直接 headless 运行的「回放 + 实测比对 + 断言报告」链路
//   robomo_world.sdf            — 复用 Gazebo Adapter 的 world（含控制器）
//   robomo_scene.sdf            — 独立模型文件
//   tools/verify_trajectory.py  — 回放时间线，同时捕获 /world/.../joint_state
//                                 实测关节角，与指令帧比对跟踪误差，写 JSON 报告
//   tools/run_verify.sh         — 一键 headless：gz sim -s 后台起服 → 等待 world
//                                 → 运行验证脚本 → 收报告 → 结束进程
//   verify/robomo_offline_report.json — 前端离线预检报告（verify-oracle.ts）
//   README.md
// 设计要点：指令（期望）与实测（仿真）双向都有 → 这就是 oracle 闭环的
// 「断言」层；解析 gz topic 文本采用宽容正则，解析失败会显式失败而非误报通过。

import type { RobotConfig } from '../store';
import type { PhysicsIR } from './physics-ir';
import type { SceneObject } from '../scene/scene-manager';
import type { RobotTimeline } from './robot-timeline';
import { buildGazeboWorld, buildGazeboReadme } from './gazebo-adapter';
import { buildSDF } from './sdf-export';
import { verifyTimeline, reportToJson, summarizeReport, type VerifyReport } from './verify-oracle';

export interface VerifyBundleInput {
  robot: RobotConfig;
  physics: PhysicsIR;
  sceneObjects: SceneObject[];
  modelName?: string;
  timeline?: RobotTimeline | null;
  sampleFps?: number;
  /** 跟踪误差容忍（弧度），默认 0.15 */
  trackingToleranceRad?: number;
}

const WORLD_NAME = 'robomo_world';
const sanitizeName = (s: string) => (s ?? 'robomo_model').replace(/\s+/g, '_');

/** 复用 gazebo-adapter 的帧采样（弧度帧） */
function sampleFramesRad(input: VerifyBundleInput): number[][] {
  const { robot, timeline } = input;
  const fps = input.sampleFps ?? 30;
  if (!timeline || typeof timeline.getJointStateAtTime !== 'function') return [];
  const keys = robot.joints.map(j => j.key);
  const duration = typeof timeline.duration === 'number' ? timeline.duration : 0;
  const total = Math.ceil(duration * fps);
  const frames: number[][] = [];
  for (let i = 0; i <= total; i++) {
    const state = timeline.getJointStateAtTime(i / fps) as Record<string, number>;
    frames.push(keys.map(k => ((state[k] ?? 0) * Math.PI) / 180));
  }
  return frames;
}

/** tools/verify_trajectory.py：回放 + 实测比对 + JSON 报告 */
export function buildVerifyScript(input: VerifyBundleInput): string {
  const name = sanitizeName(input.modelName ?? input.robot.name);
  const keys = input.robot.joints.map(j => j.key);
  const frames = sampleFramesRad(input);
  const fps = input.sampleFps ?? 30;
  const tol = (input.trackingToleranceRad ?? 0.15).toFixed(3);
  return `#!/usr/bin/env python3
"""RoboMo 轨迹闭环验证（Gazebo headless）

流程：后台线程持续捕获 /world/${WORLD_NAME}/joint_state 实测关节角 →
主循环按 ${fps}fps 发布指令帧（与 play_trajectory.py 同源）→ 每帧取最新
实测快照与指令比对 → 跟踪误差超容忍（${tol} rad）记失败。

输出 verify/gazebo_report.json：
  pass / max_error_per_joint / samples / base_drift_m / frames

注意：gz topic 文本解析为宽容实现；若捕获不到任何实测样本，
将以退出码 2 显式失败（宁可失败也不误报通过）。

依赖：gz sim 已运行本包 world（可用 run_verify.sh 一键完成）。
"""
import argparse
import json
import os
import re
import subprocess
import sys
import threading
import time

MODEL = "${name}"
WORLD = "${WORLD_NAME}"
JOINTS = ${JSON.stringify(keys)}
FPS = ${fps}
FRAMES = ${JSON.stringify(frames)}
DEFAULT_TOL = ${tol}

JOINT_TOPIC = f"/world/{WORLD}/joint_state"
POSE_TOPIC = f"/world/{WORLD}/dynamic_pose/info"


def parse_floats(text: str, field: str) -> list:
    # 宽容解析 protobuf text 中 "field: <num>" 重复字段
    return [float(m) for m in re.findall(field + r":\\s*(-?[\\d.eE+]+)", text)]


def parse_names(text: str) -> list:
    return re.findall(r'name:\\s*"([^"]+)"', text)


def parse_pose_xyz(text: str, model: str):
    # 在 dynamic_pose/info 流里找名为 model 的第一条记录的 position x/y/z
    for block in text.split("name:")[1:]:
        if not block.startswith(f' "{model}"'):
            continue
        m = re.search(r"position:\\s*{\\s*x:\\s*(-?[\\d.eE+]+)\\s*y:\\s*(-?[\\d.eE+]+)\\s*z:\\s*(-?[\\d.eE+]+)", block)
        if m:
            return float(m.group(1)), float(m.group(2)), float(m.group(3))
    return None


class JointStateCapture(threading.Thread):
    """持续捕获 joint_state 快照（线程安全，只保留最新）"""

    def __init__(self):
        super().__init__(daemon=True)
        self.latest = None          # (recv_time, {joint: rad})
        self.samples = 0
        self._lock = threading.Lock()
        self._stop = False

    def run(self):
        try:
            proc = subprocess.Popen(
                ["gz", "topic", "-e", JOINT_TOPIC],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
            )
        except Exception:
            return
        buf = []
        for line in proc.stdout:
            if self._stop:
                proc.kill()
                break
            buf.append(line)
            if line.strip() == "":          # 消息以空行分隔
                text = "".join(buf)
                buf = []
                names = parse_names(text)
                poss = parse_floats(text, "position")
                if poss:
                    js = {}
                    if len(names) >= len(poss):
                        # name 与 position 数量对齐时按名映射
                        js = {n: p for n, p in zip(names[-len(poss):], poss)}
                    else:
                        js = {k: p for k, p in zip(JOINTS, poss)}
                    with self._lock:
                        self.latest = (time.time(), js)
                        self.samples += 1

    def stop(self):
        self._stop = True


def publish(joint_key: str, value_rad: float) -> None:
    subprocess.run(
        ["gz", "topic", "-t", f"/{MODEL}/{joint_key}/cmd",
         "-m", "gz.msgs.Double", "-p", f"data: {value_rad:.5f}"],
        check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tolerance", type=float, default=DEFAULT_TOL, help="跟踪误差容忍（rad）")
    ap.add_argument("--json-out", default="verify/gazebo_report.json")
    args = ap.parse_args()
    if not FRAMES:
        print("时间线为空：无帧可验证", file=sys.stderr)
        return 1
    os.makedirs(os.path.dirname(args.json_out) or ".", exist_ok=True)

    cap = JointStateCapture()
    cap.start()
    time.sleep(0.5)                      # 等捕获流就绪
    base0 = None
    base_drift = 0.0

    dt = 1.0 / FPS
    t0 = time.time()
    max_err = {k: 0.0 for k in JOINTS}
    matched = 0
    for i, frame in enumerate(FRAMES):
        for k, v in zip(JOINTS, frame):
            publish(k, v)
        # 节拍
        target = t0 + (i + 1) * dt
        sleep = target - time.time()
        if sleep > 0:
            time.sleep(sleep)
        # 基座漂移（每 30 帧查一次）
        if i % 30 == 0:
            try:
                out = subprocess.run(
                    ["gz", "topic", "-e", POSE_TOPIC, "--num", "1"],
                    capture_output=True, text=True, timeout=3, check=False,
                ).stdout
                pos = parse_pose_xyz(out, MODEL)
                if pos and base0 is None:
                    base0 = pos
                if pos and base0:
                    base_drift = max(base_drift, ((pos[0]-base0[0])**2 + (pos[1]-base0[1])**2 + (pos[2]-base0[2])**2) ** 0.5)
            except Exception:
                pass
        # 跟踪误差
        with cap._lock:
            snap = cap.latest
        if snap:
            matched += 1
            js = snap[1]
            for k, v in zip(JOINTS, frame):
                actual = js.get(k)
                if actual is None:
                    continue
                err = abs(actual - v)
                if err > max_err[k]:
                    max_err[k] = err

    cap.stop()
    time.sleep(0.3)

    over = {k: v for k, v in max_err.items() if v > args.tolerance}
    report = {
        "pass": bool(cap.samples > 0 and not over),
        "tolerance_rad": args.tolerance,
        "frames": len(FRAMES),
        "fps": FPS,
        "samples": cap.samples,
        "matched_frames": matched,
        "max_error_per_joint": {k: round(v, 5) for k, v in max_err.items()},
        "over_tolerance": {k: round(v, 5) for k, v in over.items()},
        "base_drift_m": round(base_drift, 5),
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }
    with open(args.json_out, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if cap.samples == 0:
        print("未捕获到实测关节状态（gz topic 流为空）——按失败处理", file=sys.stderr)
        return 2
    return 0 if report["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
`;
}

/** tools/run_verify.sh：一键 headless 验证 */
export function buildRunScript(input: VerifyBundleInput): string {
  return `#!/usr/bin/env bash
# RoboMo headless 闭环验证一键脚本
# 用法: bash run_verify.sh   （Gazebo Harmonic+，无需 GUI / 无需 ROS2）
set -u
cd "$(dirname "$0")/.."

LOG=verify/gz_server.log
mkdir -p verify

# 1) 后台启动 server-only 仿真（无渲染）
gz sim -s -r -v 2 robomo_world.sdf >"$LOG" 2>&1 &
GZ_PID=$!
trap 'kill $GZ_PID 2>/dev/null' EXIT

# 2) 等待 world 就绪（最多 30s）
READY=0
for i in $(seq 1 30); do
  if gz topic -l 2>/dev/null | grep -q "joint_state"; then READY=1; break; fi
  sleep 1
done
if [ "$READY" != "1" ]; then
  echo "❌ 30s 内未检测到 joint_state 话题，仿真可能未启动，详见 $LOG" >&2
  exit 3
fi

# 3) 回放 + 比对
python3 tools/verify_trajectory.py "$@"
RC=$?

# 4) 结果
if [ $RC -eq 0 ]; then
  echo "✅ 闭环验证通过：verify/gazebo_report.json"
else
  echo "❌ 闭环验证未通过（退出码 $RC），详见 verify/gazebo_report.json"
fi
exit $RC
`;
}

/** README.md */
export function buildVerifyReadme(input: VerifyBundleInput, offline: VerifyReport): string {
  const name = sanitizeName(input.modelName ?? input.robot.name);
  return `# RoboMo 仿真验证包（headless 闭环）— ${name}

## 这是什么
「生成 → 仿真运行 → 自动判定 → 报告」的验证闭环：先给出**离线预检**
（本机即可跑，无需 Gazebo），再给出一键 **headless 运行时闭环**
（Gazebo server-only 回放时间线，实测关节角与指令比对，超差即失败）。

## 离线预检结果（已随包生成）
\`\`\`
${summarizeReport(offline)}
\`\`\`
明细见 \`verify/robomo_offline_report.json\`。

## 一键运行时验证
\`\`\`bash
bash tools/run_verify.sh                    # 全流程：起服 → 验证 → 报告
# 等价手动步骤：
#   gz sim -s -r robomo_world.sdf &         # server-only，无 GUI
#   python3 tools/verify_trajectory.py      # 回放+比对，退出码即结论
\`\`\`

## 报告
- \`verify/robomo_offline_report.json\` — 离线预检（限位/速度/加速度/FK/可达域）
- \`verify/gazebo_report.json\` — 运行时闭环（跟踪误差/基座漂移/采样数）

退出码约定：0 通过；1 超差；2 无实测样本（环境问题，显式失败）；
3 仿真未就绪。

## 判定阈值
- 跟踪误差：默认 0.15 rad（\`--tolerance\` 可调）
- 基座漂移：仅记录不判定（机械臂桌面场景通常应 < 5mm）
- 离线限位容忍带：0.5°；速度用 PhysicsIR 额定值（默认 180°/s）
`;
}

/** 打包 zip 并触发下载 */
export async function downloadVerifyBundle(input: VerifyBundleInput): Promise<VerifyReport> {
  const JSZip = (await import('jszip')).default;
  const name = sanitizeName(input.modelName ?? input.robot.name);

  // 离线预检（前端即可完成）
  const offline = verifyTimeline({
    robot: input.robot,
    physics: input.physics,
    timeline: input.timeline ?? null,
    sampleFps: input.sampleFps,
  });

  const zip = new JSZip();
  zip.file('robomo_world.sdf', buildGazeboWorld(input));
  zip.file('robomo_scene.sdf', buildSDF({ robot: input.robot, physics: input.physics, sceneObjects: input.sceneObjects, modelName: name }));
  zip.file('tools/verify_trajectory.py', buildVerifyScript(input));
  zip.file('tools/run_verify.sh', buildRunScript(input));
  zip.file('verify/robomo_offline_report.json', reportToJson(offline));
  zip.file('README.md', buildVerifyReadme(input, offline));
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}_verify.zip`;
  a.click();
  URL.revokeObjectURL(url);
  return offline;
}

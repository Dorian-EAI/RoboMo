# P1-4 · Cosmos Sim-Transfer 合成契约预研 r1

日期：2026-11-26。**没有真实模型输出，也没有调用任何真实 API/GPU。** 本轮只交付固定版本的输入契约、双端视频的实际差距数字、五类结构保持指标的操作化定义，以及明确的失败类型清单。

## 1. 固定版本与一手来源

| 项 | 值 |
| --- | --- |
| 模型 | `Cosmos-Transfer2.5-2B`（general + distilled edge） |
| 代码 | `nvidia-cosmos/cosmos-transfer2.5`，Apache-2.0；推理入口 `examples/inference.py -i <spec.json>` |
| 权重 | `nvidia/Cosmos-Transfer2.5-2B`，NVIDIA Open Model License |
| 推理文档 | [`docs/inference.md`](https://github.com/nvidia-cosmos/cosmos-transfer2.5/blob/main/docs/inference.md) |
| 维护状态 | 官方 README 标明 2026-06 起不再活跃开发，新能力转到 Cosmos 3；本轮按 Transfer 2.5 固定版本做可复现契约，不代表最新模型 |

官方推理参数（保留原字段名）：`prompt_path` / `prompt`、`video_path`、`output_dir`、`guidance`、`num_steps`，控制通道 `depth`、`edge`、`seg`、`vis`，每路可用 `control_path`、`control_weight`、`mask_path`。未给 `control_path` 时 depth/seg 会**现场计算**。mask 约定：白=使用该控制，黑=忽略。distilled edge 用 `num_steps: 4`，且严格只接受 93 帧。

性能记录（官方单卡表）：2B 需 **65.4 GB VRAM**；720p/16 fps/93 帧 segmentation，B200 扩散 92.25 s、E2E 186.92 s，H100 PCIe 264.13 / 533.58 s。本机无此 GPU，是「不跑真实模型」的硬约束，不是保守选择。

## 2. RoboMo → Cosmos 桥接契约

契约文件：[`cosmos-bridge-contract.schema.json`](p1-4/cosmos-bridge-contract.schema.json)；合成样件：[`synthetic-manifest.json`](p1-4/synthetic-manifest.json)。

| RoboMo 现有 | 桥接产物 | Cosmos 侧字段 |
| --- | --- | --- |
| `SceneSpec` + `joint_trajectory` | `rgb.mp4` 1280×720 / 16 fps / ≥93 帧 | `video_path` |
| `SceneSpec.rig.links[].name` 稳定 ID + 相机深度 | `seg.mp4` 调色板按 link 名固定、`depth.mp4` 线性米制 | `seg.control_path` / `depth.control_path` |
| 可选时空掩码 | `mask.mp4` | `mask_path` |
| 镜头语义/prompt | `prompt.txt`、`guidance` | `prompt_path` / `guidance` |
| `camera_trajectory` | `camera_audit.json`（**审计用**） | 无对应官方字段；Transfer 2.5 不从 JSON 读相机，只从 RGB/控制帧隐式继承 |

关键判断：**显式输出 depth/seg 比让模型现场算更重要**。现场算的是单目估计，拿它当控制再跟源 SceneSpec 对拍，等于用不可靠代理验证自身；RoboMo 有 link 级 ground truth，必须自己渲染控制通道。

## 3. 现有双端视频与 Cosmos 的实际差距

检查器 `node research/rea/p1-4/check-cosmos-bridge.mjs` 只读 ffprobe 与现有 spec，输出 [`evidence/cosmos-bridge-evidence.json`](p1-4/evidence/cosmos-bridge-evidence.json)。

| 片段 | 现状 | 重采样到 720p/16 fps | 距 93 帧 chunk |
| --- | --- | --- | --- |
| Web `heron-web.mp4` | 1920×1080 / 30 fps / 60 帧 | 缩放 0.6667×、帧率比 0.5333、32 帧 | **缺 61 帧** |
| Blender AABB `preview.mp4` | 640×360 / 12 fps / 25 帧 | 缩放 2×、帧率比 1.3333、33 帧 | **缺 60 帧** |
| Blender 保真 GLB `preview.mp4` | 640×360 / 12 fps / 25 帧 | 同上 | **缺 60 帧** |

三段的时长都只有约 2 s，而 93 帧 @16 fps 是 5.8125 s。要衔接必须先补帧/延长轨迹到至少 93 帧；121 帧输入会被官方管线切成两个 93 帧 chunk，chunk 边界本身是失效高发点。

Web 1080p 要降采样，Blender 360p 要升采样；两者都会改变轮廓像素，所以**同帧号对比必须在统一 720p 后进行**，不能直接拿原始抽帧比 IoU。

## 4. 五类结构保持指标（操作化定义）

全部按重采样后的统一 720p 帧号对齐。阈值不在本轮给定——没有真实模型输出就不能定阈值，先报告实际数值与失效类型。

1. **门板轮廓**：按 link ID 的 seg 掩膜逐帧算 IoU，记录最小帧号与均值；抽屉/门板单独统计。
2. **关节投影**：把 SceneSpec 关节枢轴 `origin.xyz_m` 经 `camera_audit` 投影到像素，跟踪生成视频中对应把手/门边的像素位置，报 RMSE（px）。
3. **手爪位置**：本用例无机械臂，记为 N/A；P1-1/P1-2 的机械臂镜头接上后再启用。
4. **接触时序**：抽屉位移首次超过行程 10% / 90% 的帧号，源片与生成片各算一次，报 Δframes 与是否出现负位移。
5. **重试/失效**：重试次数、chunk 边界、黑帧数、NaN/非有限像素、控制权重变更记录；失败片段按帧号列出。

## 5. 本轮结论与下一步

- 输入契约、控制通道语义、指标定义已经固定，合成样件通过本地 schema 检查；`real_model_output: false` 被显式断言，避免把合成数据当验收证据。
- **阻塞**：① 需要 ≥93 帧 @720p/16 fps 的 RGB + depth + seg + mask 成对输入；② 需要 65.4 GB VRAM 的 GPU 与固定权重版本；③ 需要一次真实 Cosmos 输出。三项都不具备，结构保持未验证。
- 下一步按优先级：先把现有 HERON 镜头延长到 121 帧并渲染 ground-truth depth/seg；再在可用的 GPU 上跑一次固定版本推理；最后按上表五类指标出逐帧误差与失败帧。P2-2 同样卡在真实模型输出，不在此轮推进。

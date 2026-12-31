<p align="center">
  <img src="RM/robomo/public/robomo-logo-circle-van-gogh-yellow.png" width="140" alt="RoboMo">
</p>

<h1 align="center">RoboMo</h1>

<p align="center"><strong>RoboMo — Robotic Motion Movie</strong><br>From Motion to Movie.</p>

> 浏览器里的机器人 3D 动画工作台：导入 URDF，调关节、摆关键帧、定机位，直接出片。

RoboMo 是面向工程可信机器人影片生产的开源编排层，连接机器人资产、运动编排、物理验证、镜头设计与渲染，将结构化机器运动转化为可控、可复现的影片。

RoboMo 以 Apache-2.0 开源。它不做 3D 生成、不做物理仿真引擎、不做渲染器，而是把「机器人模型 → 运动编排 → 渲染出片」这条链路在浏览器里串起来，并把关节限位、物理属性、质检等工程约束带进内容生产。

## 它能做什么

- **导入机器人模型**：URDF（含 STL 网格）与 GLB / GLTF，保留关节层级、轴向与限位
- **关节级动画**：直接拖关节、FK 滑块、IK 求解（DLS + 阻尼 + 奇异处理），多轨道关键帧时间线
- **镜头与机位**：相机关键帧、轨迹可视化、多机位切换
- **工程约束**：限位检查、碰撞检测、物理属性推断与校准、四级质检
- **出片与导出**：WebGL 录制、ffmpeg.wasm 拼接、Blender `.blend` 编译、URDF 轨迹与 MJCF 导出
- **AI 与仿真（可选）**：图像增强/视频插值为 Canvas 模拟；MuJoCo WASM 仿真可用；Atlas 客户端接口就绪，可接自己的模型服务

## 功能状态

> ✅ 真实可用（有验收） · 🧪 模拟实现 · 🔌 接口就绪 · ⚠️ 未验证 · ❌ 未开工
>
> 产品承诺核心：导入模型 → 模板/关键帧 → 机位 → 出片；图片姿态估计与 AI 增强为辅助/实验能力，不承诺一键成片。

| 能力 | 状态 | 说明 |
| --- | :--: | --- |
| URDF / GLB 模型加载 | ✅ | URDF 解析、STL 网格、GLTF/GLB |
| FK 关节编辑 | ✅ | 视口 gizmo + 关节滑块 |
| IK 求解 | ✅ | DLS 阻尼最小二乘 + 奇异处理 |
| 关键帧时间线 | ✅ | 多轨道、slerp 插值、cubic-bezier 缓动 |
| 相机关键帧与轨迹 | ⚠️ | 位置 / FOV / 轨迹预览；缺独立自动化验收 |
| 碰撞检测 | ✅ | Rapier 3D + 碰撞体可视化 |
| 物理属性推断与校准 | ✅ | 质量、惯性、摩擦 |
| 功能语义推断 | ✅ | 工件 / 传送带 / 工作台等角色识别 |
| 质检 | ✅ | 限位 / 碰撞 / 导数检查 |
| 摄像头动作捕捉 | ✅ | MediaPipe Pose Landmarker + 启发式关节映射（非 PnP） |
| 图片姿态估计 | 🧪 | 启发式模拟，未接入视觉模型 |
| 视频导出 | ✅ | WebGL 录制 + ffmpeg.wasm |
| Blender 导出 | ✅ | `.blend` 场景编译 |
| 工程导出 | ✅ | URDF 轨迹、MJCF、SDF、Gazebo 包 |
| 导出预设与范围 | ✅ | 720p30 / 1080p30 / 4K60，独立预览与导出范围、精确帧数、体积估算 |
| 常驻任务中心 | ✅ | 模型任务跨项目跟踪、项目修订绑定、迟到结果保护 |
| 工作台外观与场景布光 | ✅ | 浅色 / 深色 / 系统跟随主题；布光预设与实时调节 |
| 本地项目存储 | ✅ | IndexedDB，含撤销/重做 |
| AI 图像增强 / 视频插值 | 🧪 | Canvas 模拟，真实服务未接入 |
| MuJoCo 仿真 | ✅ | WASM `mj_step`，含抽屉用例 |

> 状态按代码与验收证据标注，不以路线图代替现状。

## 快速开始

要求 Node.js 20+（CI 使用 Node 22）。

```bash
git clone https://github.com/Dorian-EAI/RoboMo.git
cd RoboMo/RM/robomo
npm install
npm run dev
```

打开 http://localhost:5173，在左侧面板导入 URDF / GLB 即可开始。仓库自带 MicroDuck 演示模型（`RM/robomo/public/models/microduck/microduck.urdf`），可直接导入体验完整流程；另有 Robo3D 零件模型在 `assets/model/robo3d/`。

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 本地开发（Vite） |
| `npm run build` | 类型检查 + 生产构建 |
| `npm run preview` | 预览构建产物 |
| `npm test` | 运行测试套件 |

### 其他子项目

| 子项目 | 安装 | 验证 |
| --- | --- | --- |
| `RM/robomo-mcp` | 无独立依赖，构建复用 `RM/robomo/node_modules` 里的 esbuild（先装 Web 依赖） | `npm run build && npm test` |
| `RM/robomotion` | `uv sync --locked` | `uv run --locked pytest` |
| `RM/robomo/desktop` | `npm install`（Electron 45） | `npm test`；`npm run dist:universal` 打包 DMG |

## 工程验收

| 命令 | 覆盖范围 | 当前结果（`npm test` 于 2026-12-31 复验为 31/31；其余为 2026-12-08 / 2026-12-03 记录） |
| --- | --- | --- |
| `npm test` | Web 单元与回归 | 31/31 套件通过 |
| `npm run verify` | 跨端 FK 对拍 + 抓取可达 | 8160 个矩阵元素 0 失败；15 个目标全部可达，最差残差 0.096 mm |
| `npx tsc --noEmit` | 类型检查 | 通过 |
| `npm run smoke:golden-path` | 导入 MicroDuck → 3 关键帧 → 环绕机位 → 720p24 导出 | 25.7s 出片；12 帧可解码；相机轨迹进入导出（先 `npm run build`） |
| `npm run smoke:ui-modes` | 简单/专业模式差异与持久化 | pro 12 / simple 8 个分区；4/5 运镜模板；质检总览/明细切换；导入入口与持久化通过（先 `npm run build`） |
| `npm run smoke:long-render` | 1080p30 长片计时（默认 1s 校准 + 30s 外推） | `ROBOMO_LONG_FULL=1` 实跑 30s：900 帧 / 1920×1080 / 30fps；导出 18.5 分钟；文件 3.0MB |
| `npm run smoke:heron-shot` | Web 录制 → Blender → QA 端到端 | 需本机 Blender；历史通过 |

## Agent 场景回编

1. 在 Python Agent 控制台下载任务的 `scene_spec.json`，用 Web 工作台的「打开」导入。对于非站点内置的 STL，可在文件选择器里同时选中 JSON 和对应 STL，文件名需唯一。
2. 在时间线编辑关节或镜头，用右侧「质检」检查当前项目并下载报告。打开右侧「导出」，下载 `*.scenespec.json`。
3. 在 `RM/robomotion` 安装锁定依赖后，运行：

```bash
uv sync --locked
uv run robomotion recompile --scene-spec /path/edited.scenespec.json --out out/recompiled --render
```

回编会对编辑后的逐帧轨迹重新执行数值 QA，再生成 Blender 场景和视频。回编支持单根 ROS REP-103 URDF 和 STL。移动外部资产后，用 `--asset-root` 指定相对 STL 引用的根目录。在没有可用 GPU 的环境设置 `ROBOMOTION_RENDER_ENGINE=CYCLES`，使用 CPU 渲染。工作台保存到 IndexedDB 时保留随项目导入的 STL，导出为 JSON 后可在打开时重新附上 STL。

## 仓库结构

```
RM/robomo        Web 工作台（React + Vite + Three.js）
RM/robomo/desktop  macOS Electron 壳（可选）
RM/robomotion   Python Agent、SceneSpec 复编与 Blender 渲染
RM/robomo-mcp   物理分析与导出 MCP 服务
assets/model     示例机器人模型
prd.md           产品定义与技术方案
hands-off.md     交接与缺口清单
AGENTS.md        多 agent 协作公约与沟通板
research/        调研与验收证据
```

## 技术栈

React 18 · TypeScript · Vite · Three.js · Zustand · Rapier · MediaPipe · ffmpeg.wasm · MuJoCo（WASM） · Blender

## 状态与路线

项目处于早期开发阶段（0.1.x），接口与数据结构可能变化。产品定义、技术架构与路线图见 [prd.md](./prd.md)。

## 参与贡献

- 需求与 Bug 请先开 Issue，较大改动建议先对齐方案再提 PR
- 提交前请保证 `npm run build` 零错误、`npm test` 通过
- 欢迎补充机器人型号适配、URDF 兼容性问题与模板

## 许可

[Apache-2.0](./LICENSE)

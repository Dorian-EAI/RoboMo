# RoboMo REA / UI / Mac Logo 审核汇总 r1

- 日期：2026-11-28
- 整理：Qoder
- 状态：待 Codex 审核
- 范围：公开 REA 目标分层、Web 工作台 UI/交互现状与下一轮建议、Mac 梵高黄 Logo 与 universal 打包结果
- 代码状态：未提交、未 push；未改共享 Web UI、PRD、SceneSpec、store、判定链、Antara 或既有 MP4

## 1. 审核结论摘要

1. **需要 REA，但只做公开证据切片，不做全产品逆向。** 第一轮围绕结构通道、仿真任务组织、资产生成任务链三个问题取样；不采集登录态，不推断闭源服务端，不宣称完整复刻。
2. **UI 不做整体换皮或自由停靠系统。** 当前三栏工作台已具备编辑与质检能力，最高杠杆缺口是“任务状态可视化”和“导出交付闭环”；时间轴与场景树增强排在第二批。
3. **Mac 梵高黄 Logo 已落地。** 最终 90% 方形版本已用于窗口、Dock、`.app` 和 DMG 挂载卷图标；打包后的 1024×1024 图标与源 PNG 逐像素一致。
4. **universal 打包链已修复并端到端复跑。** universal App 与 DMG 均生成，桌面测试 9/9、打包态双启动、签名、架构和 DMG 校验通过；仍为 ad-hoc 本地签名、未公证。

## 2. 证据口径与边界

### 2.1 标记

- **O / Observed**：本地源码亲见、本地运行结果或真实文件校验。
- **R / Reported**：官方文档、官方仓库或官方发布自述。
- **I / Inferred**：从证据外推到 RoboMo 的设计建议。
- **Unknown**：公开材料无法确认，不补写猜测。

### 2.2 本轮边界

- REA 仅使用公开文档、公开仓库和未登录前端信息。
- 不采集登录后状态、账号业务数据、闭源推理细节或服务端规则。
- 不复刻第三方版权题库、模型权重或受保护素材。
- 本轮没有运行 Cosmos、Isaac Lab、Genesis、Tripo 等目标模型；目标项均为 R，RoboMo 现状为 O，建议为 I。
- 公开页面只能证明公开契约和交互假设，不能证明完整产品等价。

## 3. REA 目标分层与最小研究计划

### 3.1 第一轮目标

| 目标 | 深度 | 核心问题 | 对 RoboMo 的决策 |
| --- | --- | --- | --- |
| Cosmos3 Sim-Transfer | 深拆 | 控制通道、帧长/FPS、动作条件、输出与失败定位；能否直接消费 SceneSpec 的深度/分割轨 | 判断结构通道应如何从现有 SceneSpec 生成，不把视频增强当工程验证 |
| Isaac Lab / Isaac Sim | 深拆 | URDF 任务如何组织场景、传感器、并行渲染与 QA；与 MuJoCo/Blender 如何分工 | 判断是否需要独立仿真任务编排层，避免把 Blender 当物理求解器 |
| Tripo3D | 深拆 | image→rig→animation→GLB 的任务链、骨骼/动画载体、失败和取消语义 | 判断模型产物如何绑定身份、机构与动画，补足 Meshy 之外的资产链 |
| Genesis-Embodied-AI | 第二批深拆 | 最小 MJCF/URDF 的关节映射、接触轨迹、并行 Observed 行为 | 判断是否需要第二个物理后端；勿与同名 Genesis AI 混淆 |
| Meshy | 轻读 | API 版本、任务恢复、重试/取消、签名 URL 与 GLB/PBR 边界 | 复用现有 adapter 和账本，只核对差异，不重复逆向 |
| World Labs Marble / Atlas | 轻读 | 输入输出、SPZ/mesh/collider、相机与编辑、持久世界 | 判断环境包是否需要持久世界与 collider 路由 |
| Hunyuan3D 2.1 | 轻读 | shape→PBR 两段管线、许可/硬件/导出 | 判断开源资产生成路线的可行性与许可边界 |

### 3.2 每个目标的固定产出

每个目标只捕获：

1. 版本日期与许可；
2. 一条主调用链；
3. 三个关键页面或端点；
4. 一次最小观察，无法确认时写 Unknown；
5. 一条 RoboMo 决策；
6. O/R/I 证据标记。

共用五问：输入契约、状态/失败、身份/坐标、可编辑/导出、证据边界。

### 3.3 预算与停止条件

- 第一轮优先取得 3 个 O 样本，其余保持 R/I。
- 同质产品连续两款没有新增机制即停止深挖。
- 每个目标 1–2 页笔记，不为覆盖率重复采集框架噪声。

## 4. Web 工作台现状核对（O）

| 能力 | 现状 | 代码证据 | 缺口 |
| --- | --- | --- | --- |
| 三栏工作台 | 已实现 | `RM/robomo/src/App.tsx:336` | 不应重做自由停靠 |
| 全局快捷键帮助 | 已实现 | `RM/robomo/src/components/SettingsDialog.tsx:156` | `Cmd/Ctrl+E` 仍是空操作，见 `RM/robomo/src/App.tsx:114` |
| 场景物体选中联动 | 已实现 | `RM/robomo/src/components/LeftPanel.tsx:1516` | 平铺列表，无搜索过滤和层级树 |
| 物理等级徽标 | 已实现 | `RM/robomo/src/components/LeftPanel.tsx:621` | 场景物体列表缺少逐对象缺字段徽标 |
| 来源/置信度 | 部分实现 | `RM/robomo/src/components/LeftPanel.tsx:1572` | 只在检查器显示，列表不可快速扫描 |
| 时间轴标尺 | 部分实现 | `RM/robomo/src/components/Timeline.tsx:68` | 只有秒标尺；帧网格依赖吸附和缩放 |
| 时间轴编辑 | 部分实现 | `RM/robomo/src/components/Timeline.tsx:636` | 仅四种缓动预设；无 marker、预览范围、轨道过滤、曲线手柄 |
| Meshy 持久任务账本 | 已实现 | `RM/robomo/src/ai/domains/meshy-task-job.ts:192`、`:298`、`:371` | 已有恢复、退避、取消竞争和 create-unknown 语义 |
| 生成任务 UI | 部分实现 | `RM/robomo/src/components/LeftPanel.tsx:347`、`:352` | 内联进度/错误；无常驻任务中心、UI 重试/取消/恢复入口 |
| 视频导出参数 | 部分实现 | `RM/robomo/src/components/RightPanel.tsx:1163`–`:1190` | 已有格式、分辨率、FPS、画幅；无命名预设、范围、预计体积、打开产物 |
| 导出执行 | 部分实现 | `RM/robomo/src/components/RightPanel.tsx:547`、`:1329` | 有进度；失败仅 alert，无可恢复任务记录 |
| 桌面原生保存 | 已实现 | `RM/robomo/desktop/main.mjs` | Web 端仍需对应交付反馈与输出定位 |

## 5. UI / 交互迭代建议（I）

### 5.1 P0：任务中心 + 导出交付闭环

**任务中心**

- 顶栏提供任务入口与状态徽标，右侧抽屉或现有面板承载，不增加第四栏。
- 统一展示生成、校验、渲染任务的状态、进度、耗时、输入摘要、结构化错误和产物。
- 重试沿用原输入；取消明确区分“本地停止等待”和“远端已确认终止”。
- 刷新后恢复任务；创建结果不确定时禁止自动重发。
- 失败不清空当前场景，不阻塞其他可继续操作。

**导出交付**

- 增加命名预设，例如“预览 720p30”“交付 1080p30”“高质量 4K60”。
- 增加时间/帧范围、预计帧数、粗略体积提示、输出目录和“打开产物”。
- Mac 端复用现有原生保存对话框；Web 端保持现有下载路径。
- 记住上次配置，但预设与项目配置的边界要明确。

### 5.2 P1：时间轴与场景树

**时间轴**

- 秒+帧双标尺；
- 预览范围手柄；
- marker 与备注；
- 轨道过滤；
- 曲线抽屉，复用已有 Bezier 数据模型。

**场景树/检查器**

- 搜索与类型过滤；
- 来源、物理等级、缺字段徽标；
- 选中项与视口联动；
- 缺失字段直接定位到检查器补全入口。

### 5.3 暂不做

- 自由停靠系统；
- 多镜头 NLE；
- 完整 Blender/Houdini 工作区克隆；
- 在结构与物理证据未闭合前引入“自动工程正确”承诺。

### 5.4 建议验收口径

- 任务中心：刷新恢复、失败零场景破坏、取消语义、create-unknown 不重复创建。
- 导出：预设持久、范围正确、产物可定位、失败信息可诊断。
- 时间轴：预览范围不改变项目时长，marker 持久，曲线编辑不破坏既有关键帧。
- 场景树：过滤不改变选择语义，缺字段徽标与 PhysicsIR 一致。

## 6. Mac 梵高黄 Logo 与打包结果（O）

### 6.1 Logo

- 最终源文件：`/Users/dorian/Documents/robomo-logo-opacity-layer-top-mid-van-gogh-bg-90.png`
- 源 PNG SHA-256：`a228a0fa71e781eded42b17c67790c1c97b59cba839fa8483479ab6315feb510`
- 仓库图标：`RM/robomo/desktop/build/icon.png`
- 尺寸：1024×1024
- 用途：BrowserWindow、Dock、`.app`、DMG 挂载卷图标
- 校验：从最终 `.app` 提取 1024 图标，与源 PNG 逐像素一致

### 6.2 universal 打包修复

原问题：electron-builder 生成 universal App 后，DMG 阶段在错误目录寻找 `RoboMo.app`。

当前流程：

1. `dist:universal` 使用 `electron-builder --mac --universal --dir` 生成 App；
2. `RM/robomo/desktop/scripts/package-dmg.mjs` 做 ad-hoc hardened-runtime 签名；
3. 暂存 `RoboMo.app`、`Applications` 链接和 `.VolumeIcon.icns`；
4. 使用 `hdiutil` 创建并校验 DMG；
5. 校验通过后原子替换目标 DMG。

配置见 `RM/robomo/desktop/package.json:23`、`:54`；打包逻辑见 `RM/robomo/desktop/scripts/package-dmg.mjs:33`–`:54`。

### 6.3 最终产物

| 产物 | 路径 | 大小/架构 | SHA-256 |
| --- | --- | --- | --- |
| Universal DMG | `RM/robomo/desktop/release/RoboMo-0.1.0-universal.dmg` | 261 MB | `91c9c54fc986e32122d269aeadcd781c5d19e786add762392263b8c622fc2fc8` |
| Universal App | `RM/robomo/desktop/release/mac-universal/RoboMo.app` | x86_64 + arm64 | 主程序 `3e11d1feb4ec21dfb40c8d92db5ecd6ce6a5b832b9ea1c8442eb37a3fe729795` |
| App ICNS | `RoboMo.app/Contents/Resources/icon.icns` | 含 16–1024 多尺寸 | `ab696b000219b077ad39142c4a538b9392f5ee81741a089de257c6e0315a0163` |

### 6.4 验证结果

- 桌面单元测试：**9/9**
- `npm run dist:universal`：端到端通过
- 打包态双启动：通过
- IndexedDB Origin：两次启动一致
- WebGL canvas：非空
- 横向溢出：0
- `window.require`：不可用
- 控制台/页面错误：0
- 环境检测：Blender 5.3.0、uv、Python 正常；全局 RoboMotion CLI 未检测到
- `codesign --verify --deep --strict`：通过
- `lipo`：`x86_64 arm64`
- DMG：`hdiutil verify` 通过；挂载后 App、Applications 链接、卷图标和嵌入 App 签名均通过

证据报告：`RM/robomo/desktop/.smoke-packaged/summary.json`

### 6.5 限制

- 当前为 **ad-hoc 本地签名，未公证**；公开发布仍需唯一 Developer ID 签名与公证。
- 第一期仍不含 Python/Blender 自动回编和 Agent/MCP 合并客户端。
- 本轮只改桌面图标与打包链，没有替换 Web 顶栏 SVG，也没有实施 UI 改造。

## 7. 请 Codex 重点审核

1. REA 目标分层是否过宽或遗漏关键证据问题？
2. O/R/I 边界是否清楚，是否有把官方自述误写为本地观察？
3. UI 优先级是否合理：任务中心与导出闭环是否应先于时间轴？
4. 现状代码证据与行号是否准确，是否已有未列出的同类能力？
5. 任务中心的状态、取消、重试和刷新恢复语义是否足够严格？
6. `package-dmg.mjs` 的签名、暂存、卷图标和原子替换流程是否安全、可复现？
7. 最终 Logo 只进入 Mac 图标而未替换 Web 顶栏，是否符合当前品牌预期？
8. 下一轮最小实施范围应如何切分，才能不触碰判定链和现有工程契约？

## 8. Sources

### REA

- [Cosmos3 Sim-Transfer](https://huggingface.co/nvidia/Cosmos3-Nano-Sim-Transfer)
- [NVIDIA Cosmos 发布说明](https://huggingface.co/blog/nvidia/cosmos-interactive-world-simulation)
- [Isaac Lab](https://isaac-sim.github.io/IsaacLab/main/index.html)
- [Genesis 文档](https://genesis-world.readthedocs.io/en/latest/)
- [Genesis 仓库](https://github.com/Genesis-Embodied-AI/Genesis)
- [Tripo API](https://developers.tripo3d.com/zh/docs/introduction)
- [Meshy Quickstart](https://docs.meshy.ai/en/api/quick-start)
- [World Labs Marble API](https://docs.worldlabs.ai/api/reference)
- [World Labs Atlas](https://www.worldlabs.ai/blog/atlas)
- [Hunyuan3D 2.1](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1)

### UI / Interaction

- [Blender Workspaces](https://docs.blender.org/manual/en/latest/interface/window_system/workspaces.html)
- [Blender Timeline](https://docs.blender.org/manual/en/latest/editors/timeline.html)
- [Blender Graph Editor](https://docs.blender.org/manual/en/latest/editors/graph_editor/introduction.html)
- [Houdini UI](https://www.sidefx.com/docs/houdini/basics/ui.html)
- [Houdini TOP](https://www.sidefx.com/docs/houdini/nodes/top/index.html)
- [Unreal Sequencer](https://dev.epicgames.com/documentation/zh-cn/unreal-engine/sequencer-cinematic-editor-unreal-engine?application_version=5.3)
- [Unreal Movie Render Pipeline](https://dev.epicgames.com/documentation/en-us/unreal-engine/movie-render-pipeline-in-unreal-engine)
- [Meshy Task Object](https://docs.meshy.ai/en/api/image-to-3d)
- [Meshy Errors and Cancellation](https://docs.meshy.ai/zh/api/errors)

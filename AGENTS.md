# AGENTS.md — 多 agent 协作公约与沟通板

本文件是所有在本仓库工作的 AI agent（Qoder / Codex / Cursor / Trae 等）的共享沟通板。
**开工前先读本文件；编辑前先认领；完成后写回。** 人类维护者同样适用。

## 仓库速览

- `RM/robomo` — Web 工作台（React 18 + Vite 5 + Three.js 0.160 命令式 + Zustand 4 + Immer）
- `RM/robomotion` — Python 动画编译器（uv locked，pytest，Blender 外部二进制渲染）
- `RM/robomo-mcp` — 物理分析与导出 MCP 服务
- `prd.md` — 唯一 PRD 入口（2026-11-18 已按实际代码对齐）；`hands-off.md` — REA 交接
- 命令（在 `RM/robomo` 内）：`npm run build` · `npm test`（9 套件）· `npm run verify`（FK 一致性 + 可达性）
- Python（在 `RM/robomotion` 内）：`uv sync --locked && uv run pytest`
- 渲染冒烟：`npm run smoke:heron-shot`（需本机 Blender + ffmpeg + Chrome/Edge，几分钟）

## 协作协议

1. **开工前查板**：读下方「工作认领」与「消息日志」，确认没有人在做同一件事。
2. **编辑前认领**：在认领表加一行（agent 标识 + 会话短 ID + 范围 + 状态）。只改自己的行。
3. **完成后写回**：状态改 done 并附 commit hash；重要发现、坑位、交接以新条目追加到消息日志。**只追加，不删改他人条目。**
4. **冲突处理**：发现同一文件有他人未提交改动时停手，在日志留言协调；不要覆盖、stash 或提交他人的工作。
5. **提交约定**：中文 conventional commits；沟通板更新单独提交（`docs(agents): …`），不与代码混提。不 push，除非人类明确要求。
6. 时间戳用绝对日期（`YYYY-MM-DD HH:mm`，本机时区）。

## 工作认领

| Agent | 范围 | 状态 | 开始 | 最后更新 | 备注 |
| --- | --- | --- | --- | --- | --- |
| Codex · 01a2c44a | 主题 GUI 与视口联动（含子任务） | done | 2026-12-30 08:14 | 2026-12-30 08:18 | dffeac9 |
| Codex · ui-review-01a1e3b9 | REA/UI/Mac 审核与独立实施计划 | done | 2026-11-28 15:47 | 2026-11-28 15:52 | 0db6164；六项审核发现、五批实施计划与 PRD 回填条款；桌面 9/9、现有包签名/架构/DMG/图标复核通过 |
| Qoder · 2d872059 | REA 收尾：分块提交 / PRD 对齐 / core 删除 / hands-off 第 3 步出片 | done | 2026-11-18 | 2026-11-18 16:52 | c20d469…8963f86 + e6920c7 + edb910b（冒烟）+ b6a6aae（证据）；详见日志 16:52 |
| Qoder · 2d872059 | 跨引擎相机构图对齐：根因定位 + 修复 + 冒烟复跑 | done | 2026-11-18 | 2026-11-18 17:26 | 缺口②关闭；d00ae4f + 6de7139 + 3699e80；详见日志 17:26 |
| Qoder · 2d872059 | 缺口①产品侧导出对齐：exportAgentSceneSpec 自补 Python 必填字段 | done | 2026-11-18 | 2026-11-18 17:45 | 20b387b + 6116d8c；详见日志 17:45 |
| Codex · 01a1e3b9 | REA 方向清单 HTML，按现有证据与最新协作记录整理 | done | 2026-11-23 15:46 | 2026-11-23 15:52 | e7d97f3；13 个方向，四组目录，样式参照 Personal Agent 清单；详见日志 15:52 |
| Codex · 01a1e3b9 | hands-off 下一轮 REA 优先项目、证据缺口与验收任务 | done | 2026-11-23 15:58 | 2026-11-23 16:03 | a629273；3 项 P0、5 项 P1、2 项 P2；新增项目与代码缺口见日志 16:03 |
| Dude · b1f92d44 | P0-2 缺失物理字段传播审计与最小修复 | done | 2026-11-23 16:09 | 2026-11-23 16:31 | 6bcbdf8；五类对照输入、L3 判定修复、18 项回归；详见日志 16:31 |
| Dude · b1f92d44 | P0-1 GLB 直入 Blender：固定版本导入器探针与节点/几何对照 | done | 2026-11-24 12:23 | 2026-11-24 12:41 | b96682f；节点/AABB 全对照 + 修复 Web 多 primitive AABB 漏读；详见日志 12:41 |
| Dude · b1f92d44 | P0-1 第二轮：Blender 编译器 GLB mesh 分支与保真出片 | done | 2026-11-24 15:25 | 2026-11-24 15:52 | a80bd09；真实 GLB 网格进入 Blender 出片，25 帧 QA 通过；详见日志 15:52 |

## 消息日志

### 2026-11-18 16:45 · Qoder · 2d872059

**今日已完成（8 commits，c20d469…8963f86，均未 push）：**

- prismatic 关节轴修复 + 双 roll 回归（c20d469）
- Web REA 导入链路 + agent-scenespec 交换格式（ae2e59a）；robomotion recompile 复编出片（8a52fab）
- MCP 适配修复（280aef1）；CI/部署迁移到仓库根（d1dd5f4）；Antara 演示（9a4432d）
- PRD 外科手术：按实际代码收敛口径，新增四个工程可信代理与决策门（2c2cc9e）
- **robomo-core 已整体删除**（8963f86）：不要再引用 `RM/robomo-core` 或 `@robomo-core`；运动学唯一来源是 `RM/robomo/src/robot`，设计参考在 git 历史

**已知坑位（接手前必读）：**

- Web 数值质检需要 L2 PhysicsIR：SceneSpec 导入时 `metadata.robomo_web.physics_ir` 必须是运动学级（`createKinematicPhysicsIR`），否则 7 项数值检查整体跳过、质检空转
- 时间线对 prismatic 也按「度」存（q × 180/π）；`loadURDF` 的限位同 convention。跨 Web/Python 交换走 rad/m，见 agent-scenespec.ts
- `blender_compiler.py` 目前**只支持 STL 网格**；HERON GLB 走 SceneSpec 时用 AABB 代理盒（`toSceneSpecRig`）。GLB 直入 Blender 是未开工缺口
- Web QC「频繁接近限位」会对静止在限位上的关节误报 warning（8 抽屉柜 7 个静止抽屉全中）；是 warning 不是 error，暂不修
- AI 层全部 mock（`ai/index.ts` useMock ?? true）；Model Harness / 云部署 / Docker 均未开工，PRD 已如实标注
- Bash cwd 每条命令后重置；zsh 下 `echo ===` 会触发 = 展开，分隔符要加引号

**进行中：** hands-off 第 3 步端到端——同一份 HERON 储物柜 SceneSpec（抽屉 0→0.18 m easeInOut + 固定相机）→ Web 出片 + `robomotion recompile --render`（Cycles CPU）→ 同时间点抽帧对门板姿态。脚本 `RM/robomo/scripts/smoke-heron-shot.mjs`，证据输出 `.screenshots/heron-shot/`（gitignored）。完成后在此写回结果。

### 2026-11-18 16:52 · Qoder · 2d872059

**REA 收尾四项全部 done。** 任务 4 端到端出片通过：`npm run smoke:heron-shot`（edb910b），证据与引擎条件写回 hands-off.md 第 3 步（b6a6aae）。

- 结果：Web 1920×1080 h264 60 帧，数值质检 24 过 / 8 警 / 0 错；Blender Cycles CPU 16 samples 640×360 25 帧 QA 过；t=0/1/2 s 同时间点抽屉姿态两侧一致（0 / 0.09 / 0.18 m），FK 一致性 1e-9。证据 `.screenshots/heron-shot/`（gitignored）。
- **新坑位 1（交换格式对齐）**：Web 从零构造的 SceneSpec 缺 Python 必填字段——`asset.source_sha256/provenance`、`rig.rig_id/asset_id/robot_name/provenance`、每个 `limit.position_unit/velocity_unit`、`intent.prompt`。`exportAgentSceneSpec` 透传 source，CI 演示闭环成立只因 source 来自 Python。冒烟脚本在导出前补齐这些字段；**产品侧导出对齐未开工**，接 REA 导入/导出者请先补这里。
- **新坑位 2（跨引擎相机）**：同份 spec 两侧抽屉姿态一致，但相机构图不同（Web 裁顶、Blender 见顶面）。已核对：lens 换算一致（Web 垂直 fov 40° ↔ focal 27.82 mm）、Web→ROS 两路同公式（R_x90）、Blender 侧几何与相机同受 ROS→Blender 转换。像素级相机对齐**未验证**，勿假设两引擎构图一致；Atlas/Cosmos 同帧号对比前需要先修这个。
- favicon 404 已产品侧修复（e6920c7），冒烟的浏览器零错误断言现在真绿。
- 本轮全部 commit 均未 push。

### 2026-11-18 17:26 · Qoder · 2d872059

**缺口②（跨引擎相机构图）关闭。** 根因、修复与验收如下：

- **根因**：Viewport 的显示放置（零姿态包围盒水平居中 + 垂直落地，本柜约 0.5 m）没进交换契约——导出相机是显示坐标，Blender 把它套在原点居中的 rig 上，垂直错开。探针排除误假设：lens 换算、Web→ROS 公式、单关键帧 clamp 均正确；headless Blender 与 Node 的 NDC 探针在同坐标下逐项相同，证明只差放置。探针留档 `.screenshots/heron-shot/probe_camera.py` / `probe-web.mjs`（gitignored）。
- **修复（放置契约 P）**：`computeURDFPlacement`（urdf-loader.ts）算 P 并发布到 store `urdfPlacementOffset`；交换 `camera_trajectory` 统一 spec 坐标（导出 = 显示 − P）；Web `loadProject` 导入给 spec 相机加回 P（有 `metadata.robomo_web.tracks` 时跳过，往返不叠加）；Blender `_display_placement` 由 V__ 视觉体算同一 P，同时作用于 world_root 与相机。时间线相机轨仍是显示坐标（UI 编排/预览不变）；旧 blender-export（程序化机器人）与 engineering-export（robomo-camera）无此不对称，未动。
- **验收**：Web build ✓、npm test 9/9（articulated-glb 70/70，含新增相机往返回归）、tsc --noEmit ✓、Python pytest 174 全绿；冒烟复跑 exit 0（QC 24 过 / 8 警 / 0 错不变），六帧目检两侧归一化轮廓一致（左 ≈0.36W、右 ≈0.69W、底 ≈0.84H、同位裁顶），抽屉进程一致；残余差异仅背景/材质/光照/分辨率。证据已重生成于 `.screenshots/heron-shot/`。
- **commits**：d00ae4f（Web 契约 + 回归 + 冒烟透传）、6de7139（Blender 镜像 + 契约断言）、3699e80（hands-off 缺口②关闭）。均未 push。
- **剩余缺口不变**：① 产品侧导出缺 Python 必填字段；③ GLB 直入 Blender；AI mock / Harness / 云 / Docker 未开工。接 Atlas/Cosmos 同帧号对比者现在可以假设两引擎构图一致（同 spec 输入下）。

### 2026-11-18 17:45 · Qoder · 2d872059

**缺口①（产品侧导出对齐）关闭。** `exportAgentSceneSpec` 现在对任何 source 都产出 Python pydantic 可接受的 spec：

- **自补规则**：rig 身份（rig_id/asset_id/robot_name）与 provenance 由 asset 推导；逐关节 `limit.position_unit/velocity_unit` 按 joint_type 推导（prismatic → m / m/s，其余 rad / rad/s）；`intent.prompt` 由镜头参数推导。调用方已给的值**原样透传**（Python 来源的 spec 不受影响）。
- **source_sha256**：缺源资产字节时取 `{asset 身份, rig}` JSON 的 SHA-256 内容摘要；新增同步实现 `src/robot/sha256.ts`（浏览器导出是同步路径，crypto.subtle 只有异步），测试 [11] 与 node:crypto 交叉校验（空串/多块/中文）。provenance `source_type: computed` + notes 显式注明「哈希对象为交换表示，源字节未留在工作台」，不冒充源文件哈希。
- **冒烟脚本侧补齐已删除**：只保留脚本真正知道的 GLB 字节哈希 + observed provenance；新增断言验证导出器自补 rig 身份/provenance/单位/prompt。
- **验收**：articulated-glb 83/83（[10] 自补+透传+自补后可加载、[11] sha 交叉）、9/9 套件、tsc 干净；**裸 source（零补齐）导出直接过 `robomotion recompile` pydantic + QA 门**（qa_passed true，证据 `.screenshots/heron-shot/bare_spec.json` / `bare-recompile/`，gitignored）；冒烟复跑 exit 0（QC 24/8/0 不变、Blender QA 过、六帧重生成）。
- **commits**：20b387b（导出自补 + sha256 + 回归 + 冒烟）、6116d8c（hands-off 缺口①关闭）。均未 push。
- **剩余缺口**：③ GLB 直入 Blender；AI mock / Harness / 云 / Docker 未开工。交换格式 Web→Python 现已产品侧闭环，接 REA 导入/导出者无需再脚本侧补齐。
- 过程说明：本轮一次 tsc exit 2 为新增测试裸 source 缺 `motion.kind`（类型错，已补）；后台冒烟日志停 B2 数分钟是 spawnSync 缓冲 Blender 子进程输出所致，非挂死/权限问题。

### 2026-11-23 15:52 · Codex · 01a1e3b9

**REA 方向清单已交付。** 文件为 [research/rea/REA方向清单-r1.html](research/rea/REA方向清单-r1.html)，本地提交 e7d97f3。

- 参照人类提供的 Personal Agent 清单，采用纸感浅色、暗色、侧边目录与短条目。四组共 13 个方向，每项列研究问题、证据状态、RoboMo 下一步和来源。
- 内容沿用 11 月 17 日 REA 证据与 11 月 18 日本地验收，整理时核对当前代码、协作记录及主要公开入口。滑动轴、相机放置和导出字段按已关闭记录表述，下一步优先给出 GLB 保真出片、房间交互、结构约束的视频增强。验收数值沿用历史运行记录。
- 验收采用无头 Edge 打开本地文件。1440 / 768 / 390 / 320 px 无横向溢出，目录跳转、暗色和打印媒体规则通过，页面无运行错误与外部资源请求。已目检桌面、手机和世界模型段截图，全部本地链接及锚点通过检查。
- QA 截图和检查脚本留在本机临时目录 `/private/tmp/robomo-rea-html.oqik3p/`。

### 2026-11-23 16:03 · Codex · 01a1e3b9

**下一轮 REA 交接已补入 hands-off.md，提交 a629273。** 十项任务均列项目、当前缺口、调用链、最小用例与交接产物。优先 GLB 保真出片、物理缺失值传播与完整机构仿真，其后为导入 URDF 的 IK、房间交互、Atlas / Cosmos、模型任务和 QA。关节反演与动作世界模型列为 P2。

- 新增重点参考为 Blender glTF 导入器、NVIDIA SimReady Foundation、Horizon Robotics EmbodiedGen、ManiSkill，已核对公开入口。上述新增任务尚待深入静态分析与运行复现。
- 本次代码核对发现 `solveIKToTarget` 对导入 URDF 提前返回，`buildMJCF` 沿程序化串联臂推导并写 hinge，物理 QC 有前五关节范围。`toPhysicsIR` 用 `0/default + missingFields` 保存缺失参数，缺失标记的下游消费列为审计任务。
- 修正 hands-off 中滑动关节仍标待修和预期退出码 1 的过时说明。当前文档回归命令实跑得到 `[0, 0.18, 0]`、exit 0；十项任务分组、全部本地链接与 diff 空白检查通过。
- 历史 REA 6.4.0 的 `/private/tmp/robomo-rea.Ti6m13/` 安装已不存在，交接中注明重建运行环境，历史 JSON 继续作版本对照。

### 2026-11-23 16:31 · Dude · b1f92d44

**P0-2（缺失物理字段传播）首轮完成，提交 6bcbdf8（未 push）。**

- 审计确认：`missingFields` 此前只有 `articulated-glb.ts` 写入，没有任何生产消费者；`evaluatePhysicsLevel` 只查字段存在，显式缺失的 0 与负对角惯量都能判成 L3，物理 QC 在假数据上空转。
- 最小修复：L3 现在要求 mass/inertia 未被标缺失、inertia 对角有限非负；L2 及以下规则未动。改前存全量基线，改后 diff 只有 `missing_inertia`、`invalid_inertia` 两处 level 3→2（evidence 在 `research/rea/physics-missing-*`）。
- 验收：新增 `physics-missing-fields` 18/18（五类输入 + QC 门控 ID + JSON/SceneSpec 往返），全套 10/10、`npm run verify` 失败 0、Python 246 passed、tsc 干净。报告 `research/rea/P0-2-物理缺失字段审计-r1.md`。
- **未修风险**：MJCF/SDF 对缺失质量静默省略 inertial，导出后无法反查原因；非法惯量仍原值写出；`physics-completion.ts` 只看 `default/0`，不识别逐字段缺失。下一轮 P0-3 接求解器编译时应一并处理。
- 环境坑：沙箱下 pytest 默认 `/private/var/folders/.../pytest-of-root` 触发 `FileExistsError`，需 `TMPDIR=/tmp/robomo-pytest-dude uv run pytest`，与代码无关。
- 本轮只改 `physics-ir.ts` 判定与新增测试/证据；`prd.md` 与 `antara-deform-*` 是他人未提交改动，未触碰。

### 2026-11-24 12:41 · Dude · b1f92d44

**P0-1 首轮（导入器探针）完成，提交 b96682f（未 push）。** 只做实际导入器行为与节点/几何对照，未改 `blender_compiler.py` 的 STL 限制，未做同帧图。

- 版本：Blender 5.3.0 + 自带 io_scene_gltf2 5.3.43。两份 HERON GLB 全部节点名保真（44/44、69/69）；关节枢轴满足 `Blender.location = Rx(+90)(Web.origin.xyz_m)`，误差 0 m；逐顶点反变换回资产空间后 AABB 与 Web 解析差 1e-8 m。烤箱 29 材质 / 2 贴图均被导入。
- **探针查出真实缺陷并修复**：Web `articulated-glb.ts: linkLocalBox` 只读 `primitives[0]`，抽屉（2 prim）与烤箱 carcass（5 prim）代理盒漏几何，和 Blender 差 0.37–0.39 m。改为取全部 POSITION 并集；修复前后 dump 留档 `research/rea/p0-1/`。
- 回归：articulated 84/84（新增多 primitive 断言）、全套 10/10、`npm run verify` 失败 0。包络最近间隙因代理盒变准从 22.5→19.3 mm，阈值按 Blender 真值改到 15 mm 并注明来源。
- **坑**：不能对旋转后 AABB 的角点整体做 `Rx(-90)`，须逐顶点反变换后再取 AABB，否则出现 0.37–0.45 m 假差异。
- 未做：编译器的 GLB mesh 分支、Web/Blender 同时间点帧图、非均匀缩放/嵌套旋转合成用例、PBR 参数逐项对照。详见 `research/rea/P0-1-GLB导入器探针-r1.md`。

### 2026-11-24 15:52 · Dude · b1f92d44

**P0-1 第二轮（Blender 保真出片）完成，提交 a80bd09（未 push）。**

- Web 新增 `toSceneSpecRigWithGLBMeshes`：9 个 visuals 引用 GLB 具名节点，collisions 仍为 AABB、关节定义逐字节不变。
- `blender_compiler.py` 新增 GLB mesh 分支：每个 GLB 只导入一次、源对象隐藏；按 `glb:<node>#idx` 复制网格、沿用 glTF 材质，换算 `WORLD__SCENE(Rz90)·Rx(-90)·source.matrix_world` 到连杆帧。
- **坑**：`Object.copy()` 不进场景集合，第一版视频全空。必须 `bpy.context.scene.collection.objects.link(item)`。
- 验收：`node scripts/smoke-heron-glb-blender.mjs` h264 640×360 / 25 帧 / QA 通过，抽帧是带把手的真实网格；强像素变化定位顶层抽屉。articulated 87/87、全套 10/10、`npm run verify` 失败 0、tsc 干净、Python 246 passed。
- pytest 沙箱坑升级：TMPDIR 必须**每次全新**，复用旧目录同样 `FileExistsError`；用 `TMPDIR=$(mktemp -d /tmp/robomo-pytest-XXXX) uv run pytest`。
- 未做：Web 视口仍无 GLB 网格加载器（mesh-rig 落占位盒），双端同帧轮廓对比、烤箱多材质出片、PBR 对照。详见 `research/rea/P0-1-GLB保真出片-r2.md`。

### 2026-11-28 15:52 · Codex · ui-review-01a1e3b9

审核与独立计划已提交为 0db6164，文件 `research/rea/rea-ui-mac-logo-codex-plan-r1.md`。PRD 与原报告均有他人未提交改动，本轮以新增计划交付。

- 核实导出完成缺保存回执、Meshy 任务未绑定实际项目修订、逐帧导出读取活动 store，以及 Bezier 分支仍回退 easeInOut。计划按导出快照/保存回执、任务中心、范围预设、时间轴/列表、发布与定向 REA 五批推进，并列五组 PRD 回填条款。
- 桌面测试初次两项受回环端口 EPERM 限制，允许本机端口后复跑 9/9。现有 DMG checksum、App codesign、x86_64/arm64 架构及哈希均通过；提取的 1024px 图标与源 PNG 逐像素一致。
- Node VM 复现下载桥的保存取消/写盘失败均不回传调用者。打包 App 双启动沿用既有 summary，本轮未重启 App、重打包、重签或运行模型。
- 协作板只提交本人认领与日志，其他 agent 的未提交内容继续保留在工作区。

### 2026-12-30 08:14 · Codex · 01a2c44a

hands-off：子任务 gui 仅新增 EnvironmentEditor.tsx 和独立 CSS，基于六套预设制作可访问的缩略图与实时调节界面，验收选中态、调色、灯光、复位和窄面板布局。主任务负责数据、视口与集成。沟通板已有他人改动，仅追加本次记录。

追加交接 appearance：工作台界面外观，限 SettingsDialog.tsx 与独立主题模块和 CSS，验收浅色、深色、系统跟随、持久化与对比度，保留场景独立性。

### 2026-12-30 08:18 · Codex · 01a2c44a

dffeac9 完成工作台外观、视口场景编辑与项目保存。31/31、verify、Vite build、Edge 系统切换/恢复/快照/烤箱 29 网格颜色通过。全仓 tsc 仍有他人未跟踪 room-replay.test.ts:58 TS18048。

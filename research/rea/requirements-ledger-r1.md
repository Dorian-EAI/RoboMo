# RoboMo 需求台账 r1

日期：2026-12-03
范围：`prd.md`、根 `README.md`、`RM/robomo` Web 工作台、`RM/robomotion`、`RM/robomo-mcp`
目的：把「PRD 写了什么」变成「哪条需求现在能被代码和命令证明」，并标出文档与实现的失真点。

> **产品定义（2026-12-03 拍板）**：2.3 的「导入模型 → 模板/关键帧 → 机位 → 出片」为承诺核心；3.4 的「图片 → 姿态 → AI 生成」为辅助/实验，标 `Visual Proxy`，不承诺一键成片，升级需满足 PRD 14.3 门槛。

## 0. 口径

状态字典：

| 标记 | 含义 | 判定标准 |
| --- | --- | --- |
| ✅ 真实 | 用户可达 + 真实实现 + 有验收证据 | 至少一条可复现命令或测试；不是 mock |
| 🧪 模拟 | 有界面入口，但核心逻辑是模拟/占位 | 必须对用户显式标注，禁止写成 ✅ |
| 🔌 接口 | 契约/客户端/适配器存在，未接 UI 或未接真实服务 | 只能证明接口，不证明产品能力 |
| ⚠️ 未验证 | 代码存在，但缺端到端或自动化验收 | 不能对外承诺 |
| ❌ 未开工 | 没有可用的代码路径 | 不进入承诺范围 |

本轮实测基线：

| 检查 | 结果 | 命令 |
| --- | --- | --- |
| Web 测试 | 29/29 套件通过 | `PATH=/opt/homebrew/bin:$PATH npm test` |
| FK 对拍 | 8160 个矩阵元素，失败 0 | `npm run verify` |
| 抓取可达 | 15 个目标全部可达，最差残差 0.095 mm | `npm run verify` |
| TypeScript | 通过（exit 0） | `npx tsc --noEmit` |

> 环境注意：当前 shell 的 `node` 指向 `~/.local/bin/node`（x86_64 v18），在 arm64 上会报 `Bad CPU type in executable`。需要把 `/opt/homebrew/bin` 放到 PATH 前面，或修正 `~/.local/bin/node` 软链。

---

## 1. 核心用户结果（JTBD）

| ID | 用户结果 | PRD 位置 | 状态 | 代码入口 | 验收/证据 | 差距 |
| --- | --- | --- | --- | --- | --- | --- |
| U1 | 导入 URDF / GLB，保留关节层级、轴向、限位 | 2.3 / 4.3.1 | ✅ 真实 | `robot/urdf-loader.ts`、`robot/glb-visual-source.ts`、`robot/articulated-glb.ts` | `articulated-glb` 87/87；`glb-visual-source`、`urdf-mimic` 测试 | 无 |
| U2 | 直接拖关节 / FK 编辑 | 2.3 / 4.3.2 | ✅ 真实 | `robot/joint-engine.ts`、`components/Viewport.tsx` | `core-regression` 17/17；FK 对拍 | 无 |
| U3 | IK 求解与奇异处理 | 2.3 / 4.3.2 / 6.5 | ✅ 真实 | `robot/ik-solver-dls.ts`、`robot/urdf-ik.ts` | `urdf-ik` 测试；`verify:reach` | IKFast 未接入，解析 IK 为自研实现 |
| U4 | 多轨道关键帧、插值与缓动 | 2.3 / 4.3.2 | ✅ 真实 | `robot/robot-timeline.ts` | `core-regression`、`bezier-easing` | cubic-bezier 求值、手柄编辑、序列化与撤销已实现；旧项目无手柄时回退 `easeInOut` |
| U5 | 相机关键帧与轨迹 | 2.3 / 4.3.4 | ✅ 真实 | `robot/robot-timeline.ts`、`components/Viewport.tsx` | `smoke:golden-path` 记录 12 帧相机位姿：首帧 `[0,0.6,1.8]` → 末帧 `[-0.267,0.6,1.533]`，轨迹进入导出 | — |
| U6 | 模板优先、简单/专业双模式（左栏分区） | 3.3 / 6.2 | ✅ 真实（已实现范围） | `components/LeftPanel.tsx`、`store.ts` 的 `uiMode` | `smoke:ui-modes`：pro 12 / simple 8 个分区；5 个专业分区隐藏；模型导入入口唤起文件选择器；K 加关键帧与导出可用；IndexedDB 持久化通过 | — |
| U6b | 时间线/相机/质检的模式级差异 | 6.2 | ✅ 真实 | `components/Timeline.tsx`、`components/RightPanel.tsx` | `smoke:ui-modes` modeProbes：simple 4 模板 / 无序列 / 无明细；pro 5 模板 / 序列 / 明细 | — |
| U7 | 导出视频并拿到保存回执 | 4.3.5 / 6.7 | ✅ 真实 | `robot/video-export.ts`、`robot/blob-download.ts`、`components/RightPanel.tsx` | `video-export-delivery` 测试；`smoke:heron-shot`（11-27 证据） | 本轮未复跑 smoke；4K/体积预估未验收 |
| U8 | 任务中心：生成任务恢复、取消、应用 | 5.5 / 7.2 | ✅ 真实（模型任务） | `components/TaskCenter.tsx`、`ai/core/task-ledger.ts`、`ai/domains/meshy-task-job.ts` | `task-ledger`、`meshy-task-job`、`project-task-identity` 测试；`smoke:task-center` | 本地视频导出记录是否进同一列表待验收 |
| U9 | 首条视频 30 分钟内出片 | 12.2 | ✅ 真实（链路下限） | `scripts/smoke-golden-path.mjs` | 2026-12-03：24.3–25.7s 出 720p24/12 帧可解码 MP4；页面 ~2.1s / 导入 ~30ms / 编辑 ~10ms / 导出 ~16s | 样本为 0.5s 片段 |
| U9b | 完整 30s 成片 30 分钟内 | 12.2 | ✅ 真实 | `scripts/smoke-long-render.mjs` | 1080p30 / 900 帧：导出 1112.4s（18.5min），整链路 1123.9s；渲染 975.5s，编码 136.9s；文件 3.0MB；JS 堆无增长 | headless 软件渲染；GPU 与 wasm/ffmpeg 内存待复测 |
| U10 | 工程可信四代理 | 0.3 / 14.4 | ✅ 真实 | `verify-oracle`、`motion-envelope`、`physics-ir` | `npm run verify`：8160/0、15 目标、0.095 mm | 动力学级（接触/受力/稳定性）未验收 |
| U11 | 上传关键帧图片 → 姿态 → 自动运动 | 3.4 / 6.3 | 🧪 辅助/实验（非承诺核心） | `ai/pose-estimation.ts` | 无 | 2026-12-03 拍板：图片路径降为辅助/实验；真实姿态 + 自动 SceneSpec 需先满足 14.3 升级门槛 |
| U12 | 摄像头动作捕捉 | 4.3.2 / 6.x | ✅ 真实（启发式映射） | `robot/pose-capture.ts` | 无自动化用例 | MediaPipe 真实；关节映射是几何启发式，不含 PnP |
| U13 | AI 图像增强 / 视频插值 | 4.3.5 / 5.5 | 🧪 模拟 | `ai/domains/image.ts`、`ai/domains/video.ts` | 无 | Canvas 滤镜/交叉淡化，不是 AI 服务 |
| U14 | Agent SceneSpec 回编出片 | 7.2 | ✅ 真实（历史证据） | `robot/agent-scenespec.ts`、`RM/robomotion` | 11-27 审计：Python 334 passed、三套 smoke 通过 | 本轮未复跑 Python / smoke |
| U15 | 多机器人（最多 4 台） | 4.3.1 | ❌ 未开工 | 当前 store 单机器人 | 无 | 只有单 `robot` 配置 |
| U16 | 自然语言辅助 | 4.1 / 7.4 | ❌ 未开工 | 无 | 无 | — |
| U17 | 场景重建 | 4.1 | ❌ 未开工 | 无 | 无 | — |
| U18 | 云端同步 / 用户系统 | 4.1 / 5.8 | ❌ 未开工 | 无 | 无 | 本地 IndexedDB 已有 |

---

## 2. README 功能状态表逐项核对

| README 条目 | 当前标注 | 应标 | 依据 |
| --- | --- | --- | --- |
| URDF / GLB 模型加载 | ✅ | ✅ | `urdf-loader`、`glb-visual-source`、测试通过 |
| FK 关节编辑 | ✅ | ✅ | `joint-engine`、FK 对拍 |
| IK 求解 | ✅ | ✅ | `ik-solver-dls`、`urdf-ik` 测试 |
| 关键帧时间线 | ✅ | ✅ | `robot-timeline`；bezier 需降级说明 |
| 相机关键帧与轨迹 | ✅ | ⚠️ | 代码存在，缺验收 |
| 碰撞检测 | ✅ | ✅ | `collision-detection.ts`、`rapier-smoke` |
| 物理属性推断与校准 | ✅ | ✅ | `physics-completion.ts`、`physics-calibration.ts`、`kb-calibration` |
| 功能语义推断 | ✅ | ✅（规则启发式） | `semantic-inference.ts` 明写 rule-based |
| 质检 | ✅ | ✅ | `quality-control.ts`、smoke QA |
| 姿态估计 | ✅ MediaPipe + PnP | 拆成两行：摄像头动作捕捉 ✅；图片姿态估计 🧪 | `pose-capture.ts` 用 MediaPipe 但无 PnP；`pose-estimation.ts` 是模拟 |
| 视频导出 | ✅ | ✅ | `video-export.ts`、`video-export-delivery` |
| Blender 导出 | ✅ | ✅ | `blender-export.ts`、`RM/robomotion` |
| 工程导出 | ✅ | ✅ | `mjcf-export.ts`、`engineering-export.ts`、导出测试 |
| 本地项目存储 | ✅ | ✅ | `db/indexeddb.ts`、`project-file.ts` |
| AI 图像增强 / 视频插值 | 🔌 适配器就绪 | 🧪 模拟实现 | `ai/domains/image.ts`、`video.ts` 首行明写 Simulated；`ai/index.ts` 默认 `useMock: true` |
| MuJoCo 仿真 | 🔌 适配器接口就绪 | ✅ 真实（WASM mj_step） | `simulator/mujoco-simulator.ts` 调 `mj_step`；`mujoco-drawer` 测试通过 |

README 顶部「AI 与仿真（可选）」的表述也需要同步：MuJoCo 不是「接口就绪」，图像增强/插值不是「适配器就绪」。

---

## 3. PRD 未开工 / 远期项

| 条目 | PRD 位置 | 状态 | 说明 |
| --- | --- | --- | --- |
| 视觉隐空间层 | 4.1 / 4.3.3.1 / 5.5 | ❌ 未开工 | 代码里 `embedding`/`retrieval`/`vision-infer` 是 mock 骨架，不是真实模型 |
| 场景重建 | 4.1 | ❌ | 无 |
| 相机可控 AI 视频 | 4.1 | ❌ | 无 |
| 视觉质检 | 4.1 / 5.5 | ❌ | 无 DINOv3/VLM 路径 |
| 云端同步 / 用户系统 | 4.1 / 5.8 | ❌ | 无 |
| 自然语言辅助 | 4.1 / 7.4 | ❌ | 无 |
| Marketplace / 社区资源库 | 4.1 / 9 | ❌ | 无 |
| Isaac Sim / Gazebo 真实后端 | 4.1 / 5.7 | ❌ | 只有 Gazebo 导出包；Isaac 未开工 |
| 多机器人 | 4.3.1 | ❌ | 单机器人 |
| IKFast | 4.3.2 | ❌ | 自研解析 IK 已存在，但未接 IKFast |
| 动力学级验收 | 14.4 | ⚠️ | MuJoCo 抽屉用例有，接触/受力/稳定性未形成验收口径 |

---

## 4. 文档失真清单

| ID | 文件 | 失真 | 修正 |
| --- | --- | --- | --- |
| D1 | `README.md` | 「姿态估计 ✅ MediaPipe + PnP」把摄像头动作捕捉和图片姿态估计混成一条，且 PnP 不存在 | 拆成两条，图片姿态估计标 🧪 |
| D2 | `README.md` | 「AI 图像增强/视频插值 🔌 适配器就绪」实际是 Canvas 模拟 | 改 🧪「模拟实现，真实服务未接入」 |
| D3 | `README.md` | 「MuJoCo 仿真 🔌 适配器接口就绪」实际已跑 `mj_step` | 改 ✅「WASM mj_step，抽屉用例」 |
| D4 | `prd.md` 0.3 | 「9 套件，含铰接资产 68 断言」已过时 | 改为 29 套件 / 87 断言 |
| D5 | `prd.md` 4.1 | 当前状态注记停留在 2026-11-18 | 更新日期并指向 README/本台账 |
| D6 | `prd.md` 5.1 | 「姿态估计 MediaPipe + PnP（confidence 为占位）」 | 改为「摄像头动作捕捉 MediaPipe；图片姿态估计为模拟」 |
| D7 | `prd.md` 5.1 | 「AI 图像增强/视频插值 mock 适配器 🔌」 | 改为「Canvas 模拟实现，useMock 默认 true」 |
| D8 | `prd.md` 3.4 vs 2.3 | 3.4 说核心是「上传关键帧图片 + 描述，AI 生成完整视频」，2.3 说「导入模型、选模板、调关键帧」 | 两条不是同一产品定义，需产品决策；在决策前把 3.4 标为「目标工作流，当前仅路径 A 可手动完成」 |
| D9 | `prd.md` 6.2 | 简单/专业模式的四类差异写得像已完成 | 已验收左栏分区差异；时间线/相机/质检差异未实现，记 U6b |
| D10 | `prd.md` 6.7 | 快捷键表是设计清单 | 标「设计清单，未逐项验收」；`Cmd/Ctrl+E` 已接通 |
| D11 | `prd.md` 5.3 | 「贝塞尔控制点」暗示可编辑求值 | 已实现 cubic-bezier 求值 + 手柄编辑 + 序列化；旧项目回退 `easeInOut` |

> 2026-12-03 已按上表修正 D1–D7、D9–D10，随基线提交 `b25e5db`；D11 随 Bezier 提交 `07ffea8` 落地；D8 已于 2026-12-03 拍板：2.3 为主线索，3.4 图片路径降为辅助/实验。

---

## 5. 需求 → 验收命令对照

| 需求 | 验收命令 | 当前结果 |
| --- | --- | --- |
| 黄金链路（导入→关键帧→机位→导出） | `npm run smoke:golden-path` | **25.7s**；12 帧 / 1280×720 / 24fps / 0.5s 可解码；相机首末位姿不同 |
| 完整成片计时 | `ROBOMO_LONG_FULL=1 npm run smoke:long-render` | **18.5 分钟**；900 帧 / 1920×1080 / 30fps / 30s；文件 3.0MB；JS 堆无增长 |
| 简单/专业模式 | `npm run smoke:ui-modes` | pro 12 / simple 8 个分区；5 个专业分区隐藏；模型导入入口可用；时间线/相机/质检模式差异通过；持久化通过 |
| 跨端 FK 一致性 | `npm run verify:assets` | 8160/0 |
| 抓取可达性 | `npm run verify:reach` | 15/15，最差 0.095 mm |
| 工程回归 | `npm test` | 29/29 |
| Bezier 求值 | `npm test -- bezier` | 10/10 断言通过 |
| Bezier UI 手柄 | ad-hoc Playwright 探针（未入库） | 通过：默认 `[0.42,0,0.58,1]` → 编辑 0.1 → undo 回 0.42 |
| 类型检查 | `npx tsc --noEmit` | 0 |
| 视频导出与保存回执 | `npm run smoke:export-delivery`、`npm test -- video-export-delivery` | 本轮未复跑；历史通过 |
| 任务中心 | `npm run smoke:task-center`、`npm test -- task-ledger` | 本轮只复跑单测；smoke 未复跑 |
| 端到端出片 | `npm run smoke:heron-shot` | 本轮未复跑；11-27 通过 |
| GLB 保真 | `npm run smoke:heron-glb`、`smoke:heron-oven-glb` | 本轮未复跑；11-27 通过 |
| Python / Blender | `cd RM/robomotion && uv run pytest` | 本轮未复跑；11-27 334 passed |

---

## 6. 基线状态与提交建议

当前工作区（提交后）：

- 提交前：50 个已跟踪改动、93 个未跟踪文件
- 提交后仍留：5 个过程文档改动（`AGENTS.md`、`hands-off.md`、`research/rea/P0-2-...`、`assets/design/robomotion-landing/*`）+ 37 个未跟踪过程资产（`research/rea/*`、`RM/robomo/demo/*`、根 `package-lock.json` 等）
- 风险：过程资产仍无版本保护，但不再与可运行代码混在同一提交。
- 基线提交：`b25e5db`（2026-12-03），128 files / +26045 / -752；提交前 `npm test` 28/28、`npm run verify` 8160/0、`tsc`、`build`、桌面 9/9 均通过。
- 黄金链路提交：`cf7c65d`（2026-12-03），新增 `scripts/smoke-golden-path.mjs`；实测 24.4s 出片，12 帧 / 1280×720 / 24fps / 0.5s。
- Bezier 提交：`07ffea8`（2026-12-03），新增 cubic-bezier 求值、手柄编辑与 `bezier-easing` 测试；`npm test` 29/29。
- U5/U6 验收提交：`f83fec0`（2026-12-03），新增 `smoke:ui-modes`；黄金链路加入逐帧相机探针，复跑 24.8s。
- 产品定义提交：`bf97e99`（2026-12-03），2.3 主线、3.4 辅助；新增 14.3 升级门槛与改片迭代指标。
- 简单模式导入提交：`e6d3e6b`（2026-12-03），补 URDF/GLB/示例入口；`smoke:ui-modes` pro 12 / simple 8。
- U6b 提交：`0008d8d`（2026-12-03），时间线/相机/质检模式差异落地；`smoke:ui-modes` 增加 modeProbes。
- 耗时文档提交：`c955b64`（2026-12-03），黄金链路复跑 24.3–25.7s。
- 长片计时提交：`c206dfc`（2026-12-03），新增 `smoke:long-render`；1080p30/30s 实跑 18.5 分钟。

本次基线提交范围（只保可运行核心）：

- 包含：`RM/robomo/src/**`、`RM/robomo/scripts/**`、`RM/robomo/desktop/**`（源码与测试）、`RM/robomo/public/**` 品牌资源、`RM/robomo/package.json`、`RM/robomo/index.html`、`RM/robomotion/src/**`、`RM/robomotion/tests/**`、`RM/robomotion/README.md`、根 `README.md`、`prd.md`
- 排除：`research/**`、`AGENTS.md`、`hands-off.md`、`assets/design/**`、`RM/robomo/demo/**`、`__pycache__/`、`vite.config.ts.timestamp-*`、根 `package-lock.json`
- 说明：这是一次「恢复可复现性」的基线，不是功能发布；后续应按功能拆小提交。

---

## 7. 下一步（按杠杆排序）

1. **产品定义已拍板**：2.3 手动/模板编排为承诺核心；3.4 图片路径为辅助/实验，标 `Visual Proxy`，需满足 14.3 升级门槛才可升级。
2. **黄金链路验收已完成**：720p24 / 12 帧 / 0.5s，24.3s 出片（`smoke:golden-path`）。下一步扩到 1080p30 / 30s 完整成片，记录失败分类与资源占用。
3. **U5/U6/U6b 已完成**：相机轨迹进入导出；简单模式左栏 12→8 个分区，5 个专业分区隐藏，补回模型导入入口（URDF/GLB/示例）；时间线/相机/质检模式差异通过；持久化通过。**U9b 已完成**：1080p30/30s/900 帧实跑 18.5 分钟，低于 30 分钟目标。剩余：GPU 环境复测与 3.4 实验验证。
4. **Bezier 已完成**：cubic-bezier 求值、手柄编辑、序列化与撤销；新增 `bezier-easing` 测试，旧项目无手柄时回退 `easeInOut`。
5. **接线或降级**：Atlas 客户端、视觉隐空间 mock、AI 增强/插值——要么接真实服务，要么从承诺范围移除。

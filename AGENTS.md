# AGENTS.md — 多 agent 协作公约与沟通板

本文件是所有在本仓库工作的 AI agent（Qoder / Codex / Cursor / Trae 等）的共享沟通板。
**开工前先读本文件；编辑前先认领；完成后写回。** 人类维护者同样适用。

## 仓库速览

- `RM/robomo` — Web 工作台（React 18 + Vite 5 + Three.js 0.160 命令式 + Zustand 4 + Immer）
- `RM/robomotion` — Python 动画编译器（uv locked，pytest，Blender 外部二进制渲染）
- `RM/robomo-mcp` — 物理分析与导出 MCP 服务
- `prd.md` — 唯一 PRD 入口（2026-12-03 已按实际代码对齐）；`hands-off.md` — REA 交接；`research/rea/requirements-ledger-r1.md` — 需求台账
- 命令（在 `RM/robomo` 内）：`npm run build` · `npm test`（29 套件）· `npm run verify`（FK 一致性 + 可达性）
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
| --- | --- | --- | --- | --- | --- | --- |
| Codex · 01a2c44a | 主题 GUI 与视口联动（含子任务） | done | 2026-12-30 08:14 | 2026-12-30 08:18 | dffeac9 |
| Qoder · export-range-presets-20261128 | Codex 第三批：导出预设 / 范围与精确帧数 / 体积估算 / 打开产物 | done | 2026-11-28 | 2026-11-28 21:15 | 28/28 Web、9/9 桌面、真实 12 帧编码、Electron 保存与 IPC 门禁、tsc/build/verify 通过；未重打 DMG、未 commit/push；详见日志 21:15 |
| Qoder · export-range-dmg-20261128 | 第三批代码重新打包 universal DMG 与安装态复验 | done | 2026-11-28 | 2026-11-28 21:27 | DMG SHA-256 409d7980…03cd9；双架构、签名、挂载态双启动与第三批导出范围检查通过；未 commit/push；详见日志 21:27 |
| Qoder · task-center-dmg-20261128 | 第二批代码重新打包 universal DMG 与安装态复验 | done | 2026-11-28 | 2026-11-28 20:48 | DMG SHA-256 289b2c40…f1f767；双架构、签名、挂载态双启动与任务中心检查通过；未 commit/push；详见日志 20:48 |
| Qoder · task-center-20261128 | Codex 第二批：常驻任务中心 / 项目修订绑定 / 跨项目迟到结果保护 | done | 2026-11-28 | 2026-11-28 19:49 | 27/27 Web、任务中心 Web 验收、tsc/build/verify 通过；未重打 DMG、未 commit/push；详见日志 19:49 |
| Qoder · export-snapshot-20261128 | Codex 第一批：导出输入快照 / 可等待保存回执 / Cmd+E | done | 2026-11-28 | 2026-11-28 16:21 | 快照隔离、保存回执与重试、快捷键守卫及 Web/Electron 验收通过；未 commit/push |
| Qoder · export-dmg-20261128 | 第一批代码重新打包 universal DMG 与安装态复验 | done | 2026-11-28 16:25 | 2026-11-28 16:30 | 新 DMG SHA-256 341e4c18…cba507；双架构、ad-hoc 签名、挂载态双启动通过；未 commit/push |
| Codex · ui-review-01a1e3b9 | REA/UI/Mac 审核与独立实施计划 | done | 2026-11-28 15:47 | 2026-11-28 15:52 | 0db6164；六项审核发现、五批实施计划与 PRD 回填条款；桌面 9/9、现有包签名/架构/DMG/图标复核通过 |
| Qoder · 2d872059 | REA 收尾：分块提交 / PRD 对齐 / core 删除 / hands-off 第 3 步出片 | done | 2026-11-18 | 2026-11-18 16:52 | c20d469…8963f86 + e6920c7 + edb910b（冒烟）+ b6a6aae（证据）；详见日志 16:52 |
| Qoder · 2d872059 | 跨引擎相机构图对齐：根因定位 + 修复 + 冒烟复跑 | done | 2026-11-18 | 2026-11-18 17:26 | 缺口②关闭；d00ae4f + 6de7139 + 3699e80；详见日志 17:26 |
| Qoder · 2d872059 | 缺口①产品侧导出对齐：exportAgentSceneSpec 自补 Python 必填字段 | done | 2026-11-18 | 2026-11-18 17:45 | 20b387b + 6116d8c；详见日志 17:45 |
| Codex · 01a1e3b9 | REA 方向清单 HTML，按现有证据与最新协作记录整理 | done | 2026-11-23 15:46 | 2026-11-23 15:52 | e7d97f3；13 个方向，四组目录，样式参照 Personal Agent 清单；详见日志 15:52 |
| Codex · 01a1e3b9 | hands-off 下一轮 REA 优先项目、证据缺口与验收任务 | done | 2026-11-23 15:58 | 2026-11-23 16:03 | a629273；3 项 P0、5 项 P1、2 项 P2；新增项目与代码缺口见日志 16:03 |
| Dude · b1f92d44 | P0-2 缺失物理字段传播审计与最小修复 | done | 2026-11-23 16:09 | 2026-11-23 16:31 | 6bcbdf8；五类对照输入、L3 判定修复、18 项回归；详见日志 16:31 |
| Dude · b1f92d44 | P0-1 GLB 直入 Blender：固定版本导入器探针与节点/几何对照 | done | 2026-11-24 12:23 | 2026-11-24 12:41 | b96682f；节点/AABB 全对照 + 修复 Web 多 primitive AABB 漏读；详见日志 12:41 |
| Dude · b1f92d44 | P0-1 第二轮：Blender 编译器 GLB mesh 分支与保真出片 | done | 2026-11-24 15:25 | 2026-11-24 15:52 | a80bd09；真实 GLB 网格进入 Blender 出片，25 帧 QA 通过；详见日志 15:52 |
| Qoder · 2d872059 | Antara 衔接研究 + REA 相关项目逆向 + PRD/开发建议 | done | 2026-11-24 | 2026-11-24 23:06 | 报告 research/rea/Antara-RoboMo衔接与产品化建议-r1.md；未改生产代码/PRD，未提交；详见日志 23:06 |
| Qoder · 2d872059 | Antara 形变 P0：sidecar 真绑定 / 家具独立 GLB / 契约 QA / 分阶段恢复 | done | 2026-11-24 | 2026-11-24 23:43 | 32 项契约测试 + 278 项全量回归 + Blender/管线冒烟通过；坐标改为 Rx(+90°)；未提交，保留他人成果；详见日志 23:43 |
| Qoder · 2d872059 | Antara 形变 P1：单件参考图 / Meshy v1 持久任务 / GLB 校验与 sidecar 1.1 | done | 2026-11-25 11:49 | 2026-11-25 13:11 | 终审五项边界已关闭；334 项 Python + 12 项 adapter + P0/P1 Blender 回归通过；真实 Meshy API 未调用、未提交；范围含 provider/契约/渲染与 Antara adapter；详见日志 13:11 |
| Qoder · 2d872059 | Antara 形变 P2：独立 Web 只读房间预览 / 跨引擎投影对拍 | done | 2026-11-25 | 2026-11-25 18:14 | 独立 room preview + Web/Blender 投影报告；28 断言、11/11 Web、334 Python、真实 P1 包对拍通过；未提交；详见日志 18:14 |
| Qoder · 2d872059 | Antara 形变 P3/F26：独立资产登记与机构路由契约 | done | 2026-11-25 | 2026-11-25 18:43 | 独立 schema + static/articulated 路由；70 断言、12/12 Web、build/verify 通过；未提交；详见日志 18:43 |
| Qoder · 2d872059 | Antara 形变 P3.1：F26 登记文件字节与哈希实证校验 | done | 2026-11-25 | 2026-11-25 18:53 | 真实文件 SHA-256 + filesVerified 路由门；24 断言、13/13 Web、build/verify 通过；未提交；详见日志 18:53 |
| Qoder · 2d872059 | Antara 形变 P3.2：F26 机构文件内容与登记一致性 | done | 2026-11-25 | 2026-11-25 19:07 | `robomo.asset-mechanism/1.0` 内容解析与规范化对拍；38 断言、13/13 Web、tsc/build/verify 通过；未提交；详见日志 19:07 |
| Qoder · 2d872059 | Antara 形变 P3.3：F26 视觉 GLB 内容与节点绑定 | done | 2026-11-25 | 2026-11-25 19:36 | 共享 GLB 解析 + visualNode 可达/唯一绑定 + 自包含资源校验；70 断言、13/13 Web、tsc/build/verify 通过；仅改 room GLB/登记模块与测试；不改 sidecar/SceneSpec/store/判定链/PRD；不 commit/push |
| Qoder · 2d872059 | Antara 形变 P3.4：F26 GLB 几何访问器与渲染语义 | done | 2026-11-25 | 2026-11-25 20:49 | 严格 buffer/accessor/sparse/primitive/material/morph 语义；174 断言、13/13 Web、334 Python、tsc/build/verify 通过；最终定向复查无剩余问题；未提交；详见日志 20:49 |
| Qoder · p0-3-20261125 | REA P0-3：真实机构 MJCF / MuJoCo 抽屉操作闭环 | done | 2026-11-25 | 2026-11-25 21:38 | 真实 URDF 树、hinge/slide、被动关节、单位/reset 与接触力闭环；33 项运行回归 + 浏览器黄金/失败链路通过；14/14 Web、build/verify 通过；未提交，详见日志 21:38 |
| Qoder · 2d872059 | REA P0-3.1：MuJoCo 逐步轨迹 / 完整接触日志 / 失败帧 | done | 2026-11-25 | 2026-11-25 22:25 | 新 trace 契约 + 物理子步记录 + 40 接触全量日志 + 失败帧与确定性 JSON；抽屉 3720 子步、15/15 Web、tsc/build/verify 通过；详见日志 22:25；不 commit/push |
| Qoder · 2d872059 | REA P1-1：导入 URDF 的通用 IK 与动作修订 | done | 2026-11-26 | 2026-11-26 13:30 | 实际 URDF 树 FK/Jacobian + DLS、endLink/TCP、硬限位与失败零回写；选中关键帧可持久修订/撤销；prismatic 米制贯通。16/16 Web、tsc/build/verify（8160 矩阵 / 0 失败）、Edge 黄金/失败/移动端验收通过；证据 research/rea/p1-1/；未 commit/push |
| Qoder · 2d872059 | REA P1-2：房间布局 / 多物体操作验收 | done | 2026-11-26 | 2026-11-26 14:45 | 独立 room-interaction 五阶段验收 + 五组合成夹具；连续区间包络、基座迁移、失败位置与确定性证据已落。46/46 定向、17/17 Web、tsc/build/verify 通过；证据 research/rea/p1-2/；仅运动学布局，不碰 Antara room/store/SceneSpec/PRD/既有 MP4；未 commit/push |
| Qoder · 2d872059 | REA P1-3：Atlas / Spark 可编辑环境供应入口 | done | 2026-11-26 | 2026-11-26 17:48 | 独立环境包/变换/碰撞代理契约 + Atlas operations 适配器 + 合成验收；19/19 Web、tsc/build/verify 通过；不碰 UI/store/SceneSpec 主结构/判定链/PRD/既有 MP4；未调用真实 API/未接 Spark、未 commit/push；详见日志 17:48 |
| Qoder · 2d872059 | REA P1-5：模型任务持久状态机 / 产物入库 / QA 证据定位 | done | 2026-11-26 | 2026-11-26 19:14 | 持久任务/产物/QA 契约 + IndexedDB；三轮审查与最终快照竞态复核完成，20/20 Web、tsc/build/verify、Edge 刷新恢复/同步打开恢复/原子快照/篡改拒绝通过；合成 provider，不调用真实 API/不读 key；不碰 Antara/UI/store/SceneSpec/判定链/PRD/既有 MP4；未 commit/push；详见日志 19:14 |
| Qoder · 2d872059 | REA P2-1：从运动观测推断旋转/滑动关节候选 | done | 2026-11-26 | 2026-11-26 20:33 | 独立 joint-candidates + 11 组合成夹具 + 确定性证据；57 项定向、25 项证据、21/21 Web、tsc/build/verify 通过；只消费已分件世界对应点，候选不升级为可执行机构；不碰 Antara/UI/store/SceneSpec/判定链/PRD/既有 MP4；未 commit/push；详见日志 20:33 |
| Qoder · 2d872059 | REA P0-1 第三轮：SceneSpec 真实 GLB 节点视觉 / Web-Blender 同帧对拍 | done | 2026-11-26 | 2026-11-26 22:55 | SceneSpec 真实节点子树进入 Web/Blender；17 网格/17 材质，关节 7.15e-9、世界 9.59e-8m、屏幕 2.07e-7；22/22 Web、334 Python、双冒烟通过；visual-only，非工程验证；未 commit/push；详见日志 22:55 |
| Dude · b1f92d44 | P1-4 Cosmos Sim-Transfer 合成契约预研 | done | 2026-11-26 21:30 | 2026-11-26 21:58 | 未提交（工作区含 Qoder 大量未提交改动，不碰shared）；仅 research/rea/p1-4 新文件；详见日志 21:58 |
| Dude · b1f92d44 | P2-2 动作世界模型候选排序契约预研 | done | 2026-11-26 23:52 | 2026-11-27 00:12 | 未提交（工作区含他人未提交改动）；仅 research/rea/p2-2 新文件；无真实模型输出，排序刻意留空；详见日志 00:12 |
| Dude · b1f92d44 | 集成回归审计：未提交合并树全套验收（只读） | done | 2026-11-27 21:18 | 2026-11-27 21:36 | 未提交；24/24 Web、verify 8160/0、tsc、334 Python、三套冒烟全绿；仅新增报告，详见日志 21:36 |
| Dude · b1f92d44 | 第五批 REA 定向调研：Transfer / Isaac Lab / Tripo 接入决定 | done | 2026-11-29 21:52 | 2026-11-29 22:16 | 未提交；只新增 research/rea 两份文件；三项接入决定与 P1-4 契约冲突已记录；详见日志 22:16 |


| Qoder · 2d872059 | REA P0-1 第四轮：烤箱多材质 / 贴图 Web-Blender 实证对拍 | done | 2026-11-27 | 2026-11-27 11:35 | 独立 oven GLB 材质/贴图报告与冒烟；29 材质 / 29 primitive / 2 PNG 全一致；不改储物柜既有证据、关节/限位/PhysicsIR/碰撞代理/判定链/PRD/Antara/既有 MP4；未 commit/push；详见日志 11:35 |
| Qoder · 2d872059 | REA P0-1 第五轮：SceneSpec GLB 严格容器/场景图/几何语义门禁 | done | 2026-11-27 | 2026-11-27 12:02 | 复用 F26 自包含 GLB 校验，补 SceneSpec 视觉源故障与深图回归；22/22 Web、334 Python、build/verify、柜子/烤箱真实 GLB 冒烟通过；未 commit/push；详见日志 12:02 |
| Qoder · 2d872059 | REA P0-2 第二轮：缺失/非法物理字段的 MJCF/SDF 导出与补全传播 | done | 2026-11-27 | 2026-11-27 12:35 | 共享严格字段判定；运动体/动态物体缺动力学 fail-closed，固定体缺失显式注释；补全逐字段且不覆盖实测值；49/49 定向、22/22 Web、334 Python、build/verify 通过；未 commit/push；详见日志 12:35 |
| Qoder · svg-logo-20261127 | RoboMo SVG Logo / favicon / 独立预览页 | done | 2026-11-27 | 2026-11-27 12:21 | 独立 HTML 可双击打开，file:// 与 HTTP、桌面/390px、背景切换均通过；不碰含他人未提交改动的 App.tsx/styles.css；未 commit/push |
| Qoder · svg-logo-bw-20261127 | RoboMo 黑白轴测 Logo 重设计 | done | 2026-11-27 | 2026-11-27 12:49 | D 占上表面、旋转 90° ∠ 占左侧面；纯黑白、无渐变/投影/装饰线；同步 favicon/预览页；file/HTTP 与 1280/390px 验收通过；未 commit/push |
| Qoder · svg-logo-bw-v2-20261127 | RoboMo Logo R 跨面几何修正 | done | 2026-11-27 | 2026-11-27 13:04 | D 逆时针 90° 贴顶面棱；∠ 等宽、竖边贴棱、斜边为左侧面对角线；favicon/预览页同步，file/HTTP 与 1280/390px 验收通过；未 commit/push |
| Qoder · svg-logo-bw-v3-20261127 | RoboMo Logo D 翻转 / ∠ 另一对角线 / 加粗 | done | 2026-11-27 | 2026-11-27 13:12 | D 上下翻转；∠ 保留竖边并切换至另一左侧面对角线；D/∠ 主图 28px、favicon 3.5px 等粗加粗；file/HTTP 与 1280/390px 验收通过；未 commit/push |
| Qoder · svg-logo-bw-v4-20261127 | RoboMo Logo D 左右镜像 / R 竖干左侧连接 | done | 2026-11-27 | 2026-11-27 13:21 | D 左右镜像；∠ 竖线沿左侧面左棱、斜边走另一面对角线；两者在左上顶点连接成 R；favicon/预览页同步，file/HTTP 与 1280/390px 验收通过；未 commit/push |
| Qoder · svg-logo-stroke-v5-20261127 | RoboMo Logo 靠边笔画裁切修复 | done | 2026-11-27 | 2026-11-27 13:30 | 移除 D/∠ 面 clipPath，贴棱笔画不再只显示半宽；保持主图 28px、favicon 3.5px；favicon/预览页同步，file/HTTP 与 1280/390px 验收通过；未 commit/push |
| Qoder · svg-logo-outer-align-v6-20261127 | RoboMo Logo 靠边笔画外边界对齐 | done | 2026-11-27 | 2026-11-27 13:46 | 恢复面外轮廓裁切；D 直边/∠ 竖边对齐棱线外边界，∠ 斜线外边界贴面对角线；28px/3.5px 像素实测、build 与 file/HTTP 验收通过；未 commit/push |
| Qoder · svg-logo-all-edges-v7-20261127 | RoboMo Logo D 全棱接触与交接裁切 | done | 2026-11-27 | 2026-11-27 14:02 | D 顶面局部内切椭圆，直边/碗形/两端外边界贴四棱；D/∠ 共用左上外角并 miter；28px/3.5px、build、file/HTTP 验收通过；未 commit/push |
| Qoder · svg-logo-d-curvature-v8-20261127 | RoboMo Logo D 碗形曲率修正 | done | 2026-11-27 | 2026-11-27 14:20 | 更圆润双三次 D 弧保持四棱接触/等宽/共享外角；修复预览网格背景变量；build、file/HTTP 与桌面/移动端验收通过；未 commit/push |
| Qoder · svg-logo-angle-right-v9-20261127 | RoboMo Logo ∠ 左右镜像至右侧面 | done | 2026-11-27 | 2026-11-27 14:27 | 保留左侧 ∠ 并对称复制到右侧面；主图/favicon/预览页同步，28px/3.5px 等宽与棱线外边界对齐；build 与 file/HTTP 桌面/移动端验收通过；未 commit/push |
| Qoder · svg-logo-diagonal-center-v10-20261127 | RoboMo Logo ∠ 斜线对角线中心线对齐 | done | 2026-11-27 | 2026-11-27 14:29 | 两侧斜线精确使用 `(72,160)→(256,456)` 与 `(440,160)→(256,456)`；favicon 等比同步；build、file/HTTP 与桌面/移动端验收通过；未 commit/push |
| Qoder · svg-logo-edge-cleanup-v11-20261127 | RoboMo Logo 棱线毛刺清理与 favicon 移除 | done | 2026-11-27 | 2026-11-27 14:36 | 两侧斜线 square 改 butt，底面中心尖角消失；删除 favicon.svg 与 index/预览引用；build、file/HTTP、桌面/移动端验收通过；未 commit/push |
| Qoder · svg-favicon-no-cube-v12-20261127 | favicon 去正方体棱线并恢复引用 | done | 2026-11-27 | 2026-11-27 14:45 | 恢复 3.5px favicon，仅保留 D 与双侧 ∠ 字形、移除立方体棱线；恢复 index/预览引用；build、file/HTTP、桌面/移动端验收通过；未 commit/push |
| Qoder · svg-logo-diagonal-edge-v13-20261127 | ∠ 斜线恢复对角线外边界对齐 | done | 2026-11-27 | 2026-11-27 15:06 | 主图/favicon 两侧斜线恢复半描边内移，保留 butt 线帽；同步预览说明；build、file/HTTP、桌面/移动端验收通过；未 commit/push |
| Qoder · svg-logo-brand-color-v14-20261127 | RoboMo Logo 蓝紫品牌色与自然衔接 | done | 2026-11-27 | 2026-11-27 15:24 | D 蓝、右 ∠ 紫、左 ∠ 沿斜线蓝→紫渐变；favicon/预览同步并复验，不 commit/push |
| Qoder · svg-logo-clean-clip-v15-20261127 | RoboMo Logo 去棱线与分面裁切清理 | done | 2026-11-27 | 2026-11-27 15:18 | 主图移除外轮廓/内部棱线，三面笔画独立裁切；竖线改 butt，favicon 同步；渲染/build/浏览器复验通过；不 commit/push |
| Qoder · svg-logo-filled-gradients-v16-20261127 | RoboMo Logo 附件轮廓纯填色与三区独立渐变 | done | 2026-11-27 | 2026-11-27 16:14 | 使用 rm.svg 闭合轮廓作填色遮罩；D 竖向、左 ∠ 斜向、右 ∠ 独立渐变；无描边/棱线；favicon/预览同步，build/浏览器通过；不 commit/push |
| Qoder · svg-logo-open-d-v17-20261127 | RoboMo Logo 顶部 D 镂空修正 | done | 2026-11-27 | 2026-11-27 16:20 | 顶部由实心改为 D 环形填色与透明镂空；左右附件填色与三区渐变保留；favicon/预览同步，build/浏览器通过；不 commit/push |
| Qoder · svg-logo-d-contour-v18-20261127 | RoboMo Logo D 轮廓对齐附件 | done | 2026-11-27 | 2026-11-27 16:28 | 直接使用附件四路径 evenodd 内外轮廓生成 D 环，移除旧中心线近似；三区渐变/分面裁切保留；favicon/预览同步，build/浏览器通过；不 commit/push |
| Qoder · svg-logo-gradient-direction-v19-20261127 | RoboMo Logo 三区渐变方向与中间色修正 | done | 2026-11-27 | 2026-11-27 16:36 | D 30° 蓝→蓝偏紫、左 ∠ 60° 蓝偏紫→紫偏蓝、右 ∠ 30° 紫→紫偏蓝；主图/favicon/预览同步，XML/Edge/build 通过；未提交；详见日志 16:36 |
| Qoder · svg-logo-rainbow-v20-20261127 | RoboMo Logo 蓝→彩虹→紫渐变变体 | done | 2026-11-27 | 2026-11-27 16:42 | 保留 v19，新增独立彩虹主图/favicon；三段沿用 30°/60°/30° 方向，均蓝起紫终；预览增加下载入口，XML/Edge/build 通过；未提交；详见日志 16:42 |
| Qoder · svg-logo-tricolor-v21-20261127 | RoboMo Logo 三组双色渐变修正 | done | 2026-11-27 | 2026-11-27 16:55 | v20 已修正为 D 30° 蓝→黄绿、左 ∠ 60° 黄绿→橙红、右 ∠ 30° 紫→橙红；重命名三色变体并更新预览入口，保留 v19；不碰 App/styles；未 commit/push |
| Qoder · svg-logo-blue-purple-variants-20261127 | RoboMo Logo 两套蓝紫渐变新变体 | done | 2026-11-27 | 2026-11-27 17:06 | 新增明暗蓝紫版与反向蓝紫版；各三段均匀双色渐变，保留现有主图/三色版；仅改 public SVG/预览，不碰 App/styles；未 commit/push |
| Qoder · brand-default-20261127 | 默认明暗蓝紫 Logo 与项目全名 Robot motion movie | done | 2026-11-27 | 2026-11-27 17:20 | 明暗蓝紫版设为默认主图/favicon；顶栏、欢迎页/关于页、index 与预览页全名统一；桌面/390px 验收通过；未 commit/push |
| Qoder · fixed-origin-20261127 | REA P0-3.2：URDF fixed joint origin MJCF 保真与真实求解器回归 | done | 2026-11-27 | 2026-11-27 12:56 | fixed xyz/rpy 写入 pos/quat；嵌套固定帧 MuJoCo/Three 对拍 1.19e-10m / 2.98e-8rad；38/38 定向、22/22 Web、334 Python、build/verify 通过；未 commit/push；详见日志 12:56 |
| Qoder · urdf-mimic-20261127 | REA P0-3.3：URDF mimic 独立自由度收敛与跨引擎约束 | done | 2026-11-27 | 2026-11-27 13:35 | mimic 解析/递归校验；工作台/时间轴/IK/项目恢复排除从动自由度；Three 递归派生 + MJCF equality + 求解器跳过从动 PD；SceneSpec 含 mimic 时拒绝导出；22/22 定向、23/23 Web、334 Python、build/verify、Edge XML/390px 验收通过；未 commit/push；详见日志 13:35 |
| Qoder · meshy-ledger-20261127 | REA P1-5.1：Meshy text-to-3D 持久任务账本生产接入 | done | 2026-11-27 | 2026-11-27 17:02 | 保持 AIJob；POST 前入库、create-unknown 禁重发、显式恢复、GLB 原子入库、取消远端确认/失败分流；24/24 Web、build/verify、Edge 刷新恢复通过；仅合成 transport，未调用真实 API/未 commit/push；详见日志 17:02 |
| Qoder · meshy-retry-20261127 | REA P1-5.2：Meshy 轮询瞬时失败退避恢复 / 取消竞争 | done | 2026-11-27 | 2026-11-27 17:23 | 有界指数退避、可取消等待、迟到回执/下载取消门；24/24 Web、build/verify、Edge 刷新恢复通过；仅合成 transport，未调用真实 API/未 commit/push；详见日志 17:23 |
| Qoder · brand-definition-20261127 | 按已确认品牌定义统一对外命名与文案 | done | 2026-11-27 | 2026-11-27 17:56 | 品牌名 RoboMo、全称 Robotic Motion Movie、Slogan From Motion to Movie.；工作台/官网/README/PRD/Agent 控制台已对齐，技术标识与契约保留；24/24 Web、build 与 Edge 验收通过；未 commit/push；详见日志 17:56 |
| Qoder · logo-gradient-png-20261127 | RoboMo Logo 浅紫→白→浅蓝渐变方形 PNG | done | 2026-11-27 | 2026-11-28 00:02 | 独立 1024×1024 PNG，背景为 #C4B5FD → #FFFFFF → #93C5FD 三段线性渐变，保留透明 SVG 不变；Edge 导出、尺寸/居中/渐变断言与目检通过；未 commit/push；详见日志 00:02 |
| Qoder · logo-solid-png-20261128 | RoboMo Logo 深靛蓝/浅靛蓝纯色背景 PNG | done | 2026-11-28 | 2026-11-28 00:18 | 最终采用 #1E1B4B 并将 Logo 比例定为 85%；1024×1024 断言与目检通过；未 commit/push |
| Qoder · logo-circle-png-20261128 | RoboMo Logo 深靛蓝圆形透明背景 PNG | done | 2026-11-28 | 2026-11-28 00:21 | 导出 1024×1024 圆形版本，保留 85% Logo 与透明四角；Edge 像素断言与目检通过；未 commit/push |
| Qoder · logo-brand-color-png-20261128 | RoboMo Logo 克莱因蓝/蒂芙尼蓝/路易威登棕 PNG | done | 2026-11-28 | 2026-11-28 00:31 | 三款 1024×1024 方形 PNG 已导出，Logo 保持 85%；Edge 断言与目检通过；未 commit/push |
| Qoder · logo-warm-color-png-20261128 | RoboMo Logo 暖色与补充色系 PNG | done | 2026-11-28 | 2026-11-28 00:40 | 七款 1024×1024 方形 PNG 已导出，Logo 保持 85%；Edge 断言与目检通过；未 commit/push |
| Qoder · logo-lemon-png-20261128 | RoboMo Logo 柠檬黄互补色 PNG | done | 2026-11-28 | 2026-11-28 00:45 | #E8E65A 1024×1024 方形 PNG 已导出，Logo 保持 85%；Edge 断言与目检通过；未 commit/push |
| Qoder · logo-vangogh-final-20261128 | RoboMo Logo 梵高黄定稿与圆形 PNG | done | 2026-11-28 | 2026-11-28 00:48 | 保留方形梵高黄，删除其余背景 PNG，导出同款圆形版；Edge 断言与目检通过；未 commit/push |
| Qoder · logo-cube-light-20261128 | v.svg 正方体光影渐变填色 | done | 2026-11-28 | 2026-11-28 12:42 | 默认主图/favicon 三面光影、无描边，保留透明 D 环；预览/build/browser 验收通过；未 commit/push；详见日志 12:42 |
| Qoder · v-cube-light-correction-20261128 | 纠正 v.svg 范围：独立正方体填色 | done | 2026-11-28 | 2026-11-28 12:47 | 已还原现有 RoboMo Logo；独立 v-cube-light.svg 为三面纯渐变正方体，无描边/棱线；Edge 目检与 build 通过；未 commit/push |
| Qoder · v-cube-color-variants-20261128 | v.svg 正方体梵高黄/黑白变体 | done | 2026-11-28 | 2026-11-28 12:49 | 两款独立 SVG 已生成；Edge 渲染目检、XML/3 渐变/0 stroke 校验通过；未 commit/push |
| Qoder · v-cube-opacity-20261128 | 黑白正方体改为透明度渐变 | done | 2026-11-28 | 2026-11-28 12:51 | 黑色三面透明度渐变已完成；透明网格 Edge 目检、XML/0 stroke 校验通过；未 commit/push |
| Qoder · logo-cube-bg-20261128 | 现有 Logo × 正方体背景合成导出 | done | 2026-11-28 | 2026-11-28 13:00 | 蓝紫/梵高黄两组合成 SVG+1024×1024 透明 PNG 已导出；按 rml.svg 坐标对齐；现有 Logo/favicon/预览页未改；未 commit/push |
| Qoder · logo-cube-opacity-bg-20261128 | 现有 Logo × 透明度渐变正方体背景 | done | 2026-11-28 | 2026-11-28 13:05 | 黑色透明度立方体背景合成 SVG+1024×1024 透明 PNG 已导出；Logo 原样叠层；XML/alpha/色标校验通过；未 commit/push |
| Qoder · logo-opacity-cube-yellow-bg-20261128 | 透明度渐变 Logo 下垫梵高黄背景 | done | 2026-11-28 | 2026-11-28 13:09 | #F2C14E 满版底色的独立 SVG/PNG 已导出；Edge 目检、XML/像素/Logo 哈希校验通过；未 commit/push |
| Qoder · logo-opacity-cube-blue-purple-bg-20261128 | 透明度渐变 Logo 下垫蓝紫渐变 | done | 2026-11-28 | 2026-11-28 13:14 | #60A5FA→#7C3AED 135° 满版渐变底 SVG/PNG 已导出；Edge 目检、XML/像素/Logo 哈希校验通过；未 commit/push |
| Qoder · logo-opacity-layer-top-20261128 | 半透明正方体图层置顶实验 | done | 2026-11-28 | 2026-11-28 13:19 | 蓝紫底→Logo→半透明正方体的独立 SVG/PNG 已导出；Edge 目检、XML/层序/Logo 哈希校验通过；未 commit/push |
| Qoder · logo-opacity-layer-top-clear-20261128 | 置顶半透明图层提高透明度实验 | done | 2026-11-28 | 2026-11-28 13:24 | 置顶黑色层不透明度降半的独立 SVG/PNG 已导出；Edge 目检、XML/层序/Logo 哈希校验通过；未 commit/push |
| Qoder · logo-opacity-layer-top-clearer-20261128 | 置顶半透明图层再提高一档透明度 | done | 2026-11-28 | 2026-11-28 13:29 | 当前透明版不透明度再降半的独立 SVG/PNG 已导出；Edge 目检、XML/层序/Logo 哈希校验通过；未 commit/push |
| Qoder · logo-opacity-layer-top-mid-20261128 | 置顶半透明层两档中间值 | done | 2026-11-28 | 2026-11-28 13:36 | 在 clear 与原置顶版之间生成 midpoint SVG/PNG；Edge 目检、XML/层序/像素/Logo 哈希校验通过；不替代既有版本；未 commit/push |
| Qoder · logo-opacity-mid-round-20261128 | 中间档不透明度按 0.05 取整 | done | 2026-11-28 | 2026-11-28 13:39 | midpoint 已取整为 0.05/0.10/0.20/0.40/0.60 并重导 PNG；Edge 目检与 XML/像素/Logo 哈希校验通过；未 commit/push |
| Qoder · logo-opacity-mid-85-circle-20261128 | 中间档 85% 占比与圆形裁切导出 | done | 2026-11-28 | 2026-11-28 13:43 | 新增 85% 方形与透明四角圆形 PNG；Edge 目检、尺寸/角像素/Logo 哈希校验通过；保留现有文件；未 commit/push |
| Qoder · logo-opacity-mid-90-circle-20261128 | 中间档 90% 占比与圆形裁切导出 | done | 2026-11-28 | 2026-11-28 13:45 | 新增 90% 方形与透明四角圆形 PNG；Edge 目检、尺寸/角像素/Logo 哈希校验通过；保留 85% 及现有文件；未 commit/push |
| Qoder · logo-opacity-mid-90-yellow-20261128 | 中间档 90% 梵高黄背景导出 | done | 2026-11-28 | 2026-11-28 13:47 | 新增 90% 梵高黄方形与透明四角圆形 PNG；Edge 目检、尺寸/角像素/Logo 哈希校验通过；保留蓝紫版及现有文件；未 commit/push |
| Qoder · logo-final-cleanup-20261128 | 清理非最终 Logo 实验变体 | done | 2026-11-28 13:44 | 2026-11-28 13:44 | 31 个非最终实验文件已移入废纸篓；保留最终梵高黄 PNG、原始 robomo-logo.svg 与 v/rml 源附件；哈希复核通过；未 commit/push |
| Qoder · logo-opacity-cube-final-sync-20261128 | 独立半透明立方体同步最终参数 | done | 2026-11-28 13:46 | 2026-11-28 13:46 | v-cube-black-white.svg 已同步最终七档透明度；XML 与 Edge 渲染校验通过；未 commit/push |
| Qoder · mac-electron-20261128 | RoboMo Mac Electron 可安装工作台 | done | 2026-11-28 | 2026-11-28 15:12 | 通用 .app/DMG、原生打开/保存、双启动验收通过；ad-hoc 本地签名，未公证；仅新增 RM/robomo/desktop；未 commit/push |
| Qoder · mac-logo-rea-ui-20261128 | REA/UI 交互调研 + Mac 梵高黄 Logo 置入 | done | 2026-11-28 | 2026-11-28 15:33 | 公开证据分层调研完成；最终梵高黄 Logo 已进入 App/DMG 图标，9/9 测试与打包态双启动通过；未改共享 Web UI，未 commit/push |
| Qoder · rea-ui-review-md-20261128 | REA/UI/Mac Logo 审核汇总 MD | done | 2026-11-28 | 2026-11-28 15:40 | 已新增 research/rea/rea-ui-mac-logo-review-r1.md 供 Codex 审核；引用/空白检查通过；不改生产代码；未 commit/push |
| Qoder · repo-hygiene-20261208 | 仓库低风险完善：.gitignore 补齐 / 失效临时文件清理 / README 与依赖清单修正 | done | 2026-12-08 | 2026-12-08 17:11 | 仅 .gitignore、根 README、RM/robomo/package.json、demo/requirements.txt 与两个可再生临时文件；不改生产逻辑、不动他人未提交改动、未 commit/push；详见日志 17:11 |
| Dude · push-20261231 | 全仓归档并推送 GitHub：协作板 / 研究证据 / room-replay / demo 产物 | done | 2026-12-31 16:31 | 2026-12-31 16:45 | 6 个提交推 origin/main；tsc 修复 room-replay.test.ts TS18048；Web 31/31 + build 通过；忽略 123MB 派生证据与 *.blend1；未改生产逻辑；详见日志 16:45 |
| Dude · ci-fix-20261231 | 修复 push 后 CI 与 Pages 部署失败 | done | 2026-12-31 16:36 | 2026-12-31 17:00 | 79e0669 起 CI 全绿、Pages 上线；修 robomo-mcp 构建与 demo 动力学、Pages 启用、CI 固定 ubuntu-24.04、smoke 选择器、Blender 无 OIDN 降噪回退；详见日志 17:00 |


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

### 2026-11-24 23:06 · Qoder · 2d872059

**Antara 衔接研究与产品化建议完成，未改生产代码/PRD、未提交、未 push。** 报告 `research/rea/Antara-RoboMo衔接与产品化建议-r1.md`，证据在 `research/rea/antara-bridge/`。

- 复用既有 84 项目 REA；新增 Antara 形变 4 文件与 RoboMo Meshy/GLTF 2 文件有界 Evidence（均 0 parse failure）。SceneSmith 精确 revision `67cc408…` 的 9 文件因 REA JavaScript 分析器不支持 Python，改为源码行号 + SHA256 证据，未伪称 REA 结果。
- 核心边界：Antara 保留 `furniture_ir.js` 判定与编排；RoboMo 提供独立 RoomRenderPackage 视觉入口。**不要扩 robot SceneSpec**，细化网格 visual-only，动画/渲染 QA 不是工程证据。
- 当前真实缺口：pipeline 未传 `--sidecar`，视频实际靠 asset id 同名找 GLB node；refined GLB 含 `floor` + 5 wall，视频又重建房间，存在重复环境；`--stage X` 会重跑前置阶段；stylized 图当前主要进 provenance，不直接驱动几何。
- 黄金 fixture 审计：7 资产/576 帧 ID 集合完全一致，首末态含 yaw 误差 0，折线/yaw 重采样误差 ≤4.63e-5；实测运动转移 568，labeled moving 565。step/vert 时间精度差最大约 0.448 ms，产品契约需明确容差。
- Meshy 现行图生 3D 是 v1；普通任务无文档化 cancel，DELETE 在 IN_PROGRESS 返回 409，非 Enterprise 最多保留 3 天。建议 submit/get/resume/delete 状态机，SUCCEEDED 立即下载并本地哈希，禁止把“停止等待”叫“远端已取消”。
- 单张整房风格图不能自动保留 7 个家具 ID；需先做 asset-bound mask/ROI 分件，再逐件 refine。SceneSmith 的静态/机构/薄覆盖分流与双表示可复用，默认物理估计/全关自碰撞不可照搬。
- P0 先做 sidecar 真绑定、环境分区、身份/时间/坐标/GLB QA；P1 做真实单件异步 refine；P2 做独立只读房间预览；P3 再做 F26 机构资产登记。本轮未实现这些后续任务。
- 只读他人未提交的 `prd.md`、`antara_deform_render.py`、demo MP4 与 Antara 仓；`robomo-model3d.evidence.json` 是约 123 MB 过期临时件，未删除，**不要提交**。

### 2026-11-24 23:13 · Qoder · 2d872059

**Antara 形变 P0 开工。** 承接 e67d40e0 已 done 的形变模块，保留其未提交代码与成片，不覆盖 `prd.md` 或判定链。

- 范围：`RM/robomo/demo/antara_deform_render.py`、新增 `demo/antara_render_contract.py` 与 `RM/robomotion/tests/test_antara_render_contract.py`、space `Antara/tools/deform/deform_pipeline.js`。
- 目标：refine 仅导出家具；video 必须传并消费 `deform.assets/1.0`；GLB 根集合与 sidecar 精确一致；QA 校验 ID 集合、有限值、时间/首末态/折线/yaw 与实测运动；`--stage X` 只跑指定阶段。
- 验收：黄金 fixture + 故障注入 + Blender 小样出片；不 commit/push，不动 Antara 全量门禁、canonical/baseline/Web 主链/既有 MP4。

### 2026-11-24 23:43 · Qoder · 2d872059

**Antara 形变 P0 完成，全部改动未提交、未 push。**

- `deform.assets/1.0` 现在是 video 必传且实际消费的绑定契约：asset id → sidecar node；GLB 默认场景根集合必须与 sidecar 精确一致，校验文件名、SHA256、版本/长度、JSON chunk 与每根 mesh。refine 只导出 7 个家具根，房间环境只在 video 建一次。
- 纯契约模块 `RM/robomo/demo/antara_render_contract.py` 校验精确 ID 集合、有限值、顺序/单调时间、timeScale、source hash、activeStep、首末 yaw、折线重采样与实测运动；坏容器稳定返回失败 QA，不再抛 `KeyError`/`TypeError`。
- 坐标从旧 `(x,z,0)` 反射口径改为 `B=Rx(+90°)·A`：`(A.x,-A.z,A.y)`、yaw 不变；sidecar 写入 `coordinateContract=antara.floor-xz-y-up.to-blender.xy-z-up.rx90.v1`，房间/相机/灯光同步镜像，原点/轴/yaw round-trip 有回归。
- Antara `--stage X` 现在只跑 X；video 透传 sidecar，package 记录 sidecar SHA256。
- 验收：契约/故障注入 32/32；RoboMotion 全量 278/278（既有中文字体 warning 不涉失败）；Ruff、`node --check`、两仓 `git diff --check` 通过。Blender 5.3 实测 7 roots / 69 nodes / 62 meshes，QA `568/576` 实测运动、endpointMaxErr=0；12 帧与 96 帧小样均出片，首末抽帧目检家具确实移动。
- 证据：`/tmp/robomo-antara-coord-U1x4/`（GLB/sidecar/QA/小样/抽帧）；Antara `data/out/deform_p0_coord_pipeline/`（frames→video 单阶段恢复，sidecarSha256 `95eedeb8cf799828e7e864042fe5ea5f3ae72948800bc16807433f8915245e4b`）。
- 未做：P1 真实单件异步 refine、P2 Web 只读预览与跨引擎投影对拍、F26 资产登记。既有 demo MP4、`prd.md`、Antara 判定链/canonical/baseline 均未改；约 123 MB 过期 Evidence 仍在，**不要提交**。

### 2026-11-25 12:53 · Qoder · 2d872059

**Antara 形变 P1 完成，全部改动未提交、未 push。**

- 白模阶段生成 7 张身份绑定的 768×768 家具参考图；references manifest 校验精确 ID、PNG、SHA256、footprint、visualOnly 与安全相对路径。
- 新增 durable Meshy Image-to-3D v1 provider：submit/resume/poll/download 状态机，成功后立即下载、校验并哈希原始 GLB；无 key fail-closed，不降级 text-to-3D/mock。
- `deform.assets/1.1` 记录逐件 raw GLB URI/hash、`visual_fit` 归一化、bounds、参考图 hash、provider task/request provenance；拒绝 secret、签名 URL、文本 fallback 和不安全路径。
- Blender `assemble` 校验 sidecar、raw GLB、durable job state 与参考图后合并家具；video 用锚点保留导入子对象归一化，房间环境仍只构建一次。
- 最终审查修复四项边界：`O_EXCL` 防并发重复创建；POST 前持久化且崩溃后转 `create_unknown`、绝不自动重发；resume 精确绑定 output/reference 路径；畸形 base/step 返回失败 QA；`--tag` 拒绝路径穿越。停止等待与远端删除保持不同状态。
- 验收：P1 定向 76 项、Antara adapter 10 项、RoboMotion 全量 322 项通过（仅既有 DejaVu CJK 缺字 warning）；Ruff、JS 语法、两仓 `git diff --check` 通过。P0 1.0 与 P1 1.1 最终 12 帧视频均 QA 通过，实测运动 568/576、endpointMaxErr=0。
- 证据：`/tmp/robomo-antara-p1-refs-BzM2/`、`/tmp/robomo-antara-p1-assembly-3bAP/`（merged GLB SHA256 `79ac64994ee24265fa81cffac241fcb5298cd015d0fd39227219619720dd8a8a`）、`/tmp/robomo-antara-p1-final-Ayck/`、`/tmp/robomo-antara-p0-final-Qdj3/`；无 key pipeline 实测 exit 2。
- **限制**：未调用真实 Meshy API；7 个 raw models 来自既有 P0 mock GLB，smoke 只证明真实本地校验/装配/渲染链，不能声称已验证服务兼容性或生成视觉质量。
- 未做：P2 Web 只读预览与跨引擎投影对拍、P3/F26 资产登记。未改 `prd.md`、判定链/门禁/canonical/baseline、Web 主链或既有 demo MP4；大量其他 agent 未提交改动原样保留，约 123 MB 过期 Evidence **不要提交**。

### 2026-11-25 13:11 · Qoder · 2d872059

**P1 终审五项边界关闭，最终验收通过；全部改动仍未提交、未 push。**

- 坐标轴：Blender 5.3 实测 glTF 导入为 `(x,-z,y)`，provider 原有 `(x,z,-y)` 会把真实模型的归一化平移应用到错误朝向；已修正，并新增非对称几何的 bounds/落地/居中回归。
- 删除状态：`delete_pending/delete_failed/remote_still_running` 现在不能被 resume 或 stop 洗成可轮询任务；适配器只自动恢复明确可轮询状态，显式 DELETE 重试仍保留。
- 下载安全：默认 transport 校验 HTTPS 公网 DNS 目标并拒绝重定向，防止 HTTPS→HTTP 降级与内网/回环下载；API key 和签名 URL 仍不持久化。
- 播放速度：pipeline 与 Blender 入口都要求渲染 FPS 精确等于 frames timeline FPS；直接渲染与 pipeline 的 mismatch 分别实测 exit 1/2，且不生成 MP4。
- 文件 containment：参考图 manifest 的 lexical path 之外再做 realpath 归属校验，JS/Python 均拒绝指向包外的 symlink。
- 最终验收：RoboMotion 全量 334 项通过；Antara adapter 12 项通过；Ruff、JS 语法、两仓空白检查通过。P0 1.0/P1 1.1 最终 12 帧视频 QA 均通过，运动 568/576、endpointMaxErr=0。
- 最终证据：`/tmp/robomo-antara-p1-review-final-CIVu/`、`/tmp/robomo-antara-p0-review-final-iTb3/`；轴探针 `/tmp/robomo-axis-probe.glb` 导入顶点为 `(1,-3,2)/(3,-5,2)/(1,-7,6)`。
- **限制不变**：未调用真实 Meshy API；smoke raw models 来自 P0 mock GLB，只验证本地契约/装配/渲染，不证明真实服务兼容性或视觉质量。P2/P3/F26 未开始，其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留。

### 2026-11-25 18:14 · Qoder · 2d872059

**Antara 形变 P2 完成：独立 Web 只读房间预览与 Web/Blender 投影对拍。全部改动未提交、未 push。**

- 新增独立房间包入口：只消费 `antara.transition.frames/1.0`、`deform.assets/1.0|1.1`、家具 merged GLB 与包内 buffer/texture；不导入 robot Zustand store、不扩展 robot SceneSpec、不进入 Antara 判定链。
- `src/room/room-package.ts` 做 fail-closed 校验：安全相对路径、精确家具 ID/顺序/node、GLB SHA256/根集合/mesh、外部依赖 containment、frames 身份/时间/有限值、secret/签名 URL 拒绝、`floor`/`wall_*` 重复环境节点拒绝。P0 refine sidecar 同时补上顶层与逐件 `visualOnly: true`，新 P0 包可直接进入 P2。
- `src/room/room-runtime.ts` 用 frames 单独构建房间环境一次；家具按 sidecar node 绑定独立锚点，GLB 外链只从所选包解析。`RoomPreview.tsx` 提供目录加载、逐帧播放、首/中/尾与 step 边界跳转、投影 JSON 和当前帧 PNG 导出、非空像素检测；关闭时释放 WebGL 与旧画布。
- `App.tsx` 的房间预览为独立 modal；键盘守卫前移至所有 robot undo/redo/save/export/playback/keyframe/delete/reset 快捷键之前，避免弹窗打开时误改机器人状态。
- 新投影契约 `robomo.room-preview.projection/1.0` 输出 `visualOnly: true`、同一 Rx(+90°) 坐标约定、28mm/36mm 相机、家具位姿、Antara 世界 AABB 与左下原点归一化屏幕 AABB。采样固定为首帧、中间帧、末帧和每个 step 的 t0/t1；真实 576 帧 fixture 去重为 `[0,195,197,287,324,326,552,555,573,575]`。
- `demo/antara_room_projection_probe.py` 在 Blender 用同一 frames/sidecar/GLB/相机/采样生成同 schema 报告；真实 P1 包 7 ID 全一致，最大世界 AABB 偏差 `7.304668037111384e-7`、最大屏幕 AABB 偏差 `0.0000065663737505161635`，均低于 `2e-5` 门限。自包含 P0 mock 包最大偏差为 `7.184271897386907e-7` / `2.569367748561646e-7`。
- 浏览器验收：1440×900 与 390×844 无横向溢出，移动端检查器隐藏、单一 Header、画布/时间轴均在视口内；导出 PNG 为 49 色。机器人快捷键未触发下载，项目名、关节值、UI 模式与 localStorage 均不变；缺 GLB 明确失败，控制台/页面/网络错误为 0。视口切换后首帧截图曾出现固定弹窗重复 Header，等待布局稳定并验证真实 DOM 边界后消失，是合成时序伪影，不是重复渲染。
- 回归：room-package 28 断言、Web 11/11 套件、RoboMotion 334/334、Antara adapter 12/12、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败）、Ruff check/format、两仓 `git diff --check` 全部通过。Python 仅有既有 DejaVu CJK 缺字 warning。
- 最终证据：`/var/folders/sc/jgggk7md04s9cv1_hfw6d5nw0000gn/T/robomo-antara-room-p2-ZUHsD3/`（真实 P1 包与最终桌面/移动端截图）；自包含 P0 证据 `/var/folders/sc/jgggk7md04s9cv1_hfw6d5nw0000gn/T/robomo-antara-room-p2-Sa0PRR/`；复跑命令 `npm run smoke:antara-room [packageDir]`。
- **限制**：未调用真实 Meshy API；P1 raw models 仍来自 P0 mock GLB，本轮只证明本地视觉包校验、装配、渲染与几何投影，不证明真实服务兼容性或生成视觉质量。投影/动画 QA 不是工程验证证据。P3/F26 未开始，其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-25 18:43 · Qoder · 2d872059

**Antara 形变 P3/F26 完成：独立资产登记与机构路由契约。全部改动未提交、未 push。**

- 新增 `robomo.asset-registration/1.0`：`static_visual` 只能声明 `visual.render`、`mechanism: null` 且永不进入执行链；`articulated_registered` 必须同时具有独立视觉表示、机构表示、显式执行能力、许可、来源、版本、参考图与模型参数。同一视觉外观可做两种登记，但 `routeAsset` 返回完全不同的 `preview` / `execute` 能力。
- `registerAsset` 与 `routeAsset` 都重新执行完整 fail-closed 校验，登记后的格式篡改不会被信任。机构图校验唯一 link/joint/node 身份、闭合引用、单父、无环、声明根可达与默认关节位置；revolute/prismatic 单位、上下限、continuous 边界、fixed 无 limit、单位轴与正速度均受约束。
- 文件引用只允许包内安全相对路径与小写 SHA-256；拒绝 scheme、签名 URL、查询参数、绝对/Windows 路径、编码及双重编码穿越、密钥字段、非 JSON 值、Date/BigInt/NaN/循环引用。执行路由只使用显式机构 URI，视觉预览与执行保持分离。
- 回归：F26 定向 70/70、Web 12/12 套件、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败）、两仓 `git diff --check` 全部通过。P3 未改 Python/Antara 判定链，故未重复占用 Antara 全量门禁锁。
- **限制**：本轮是纯契约与路由层，不含资产持久化仓库、检索器、UI、URDF/SDF 转换或真实引用文件字节校验，也不证明任何真实模型具备物理/执行能力。未调用真实 Meshy API。未改 visual-only sidecar、robot SceneSpec/store、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-25 18:53 · Qoder · 2d872059

**Antara 形变 P3.1 完成：F26 登记文件字节与哈希实证校验。全部改动未提交、未 push。**

- 新增 `verifyAssetRegistrationFiles(input, resolveFile)`：实际读取 visual、mechanism、license.evidence、provenance.source、referenceImage，用 Web Crypto SHA-256 对真实字节逐一验哈希；缺文件、读取异常、非字节返回或内容损坏均 fail-closed。同一 URI 同哈希只读一次，同 URI 不同哈希在登记时直接拒绝，机构与视觉表示不得共用文件。
- 新增 `routeAssetWithFileVerification`：先验证不可变 JSON 快照的全部引用文件，再执行能力路由；返回 `filesVerified: true`。原 `routeAsset` 保留为纯契约判定并显式返回 `filesVerified: false`，防止调用方把格式登记误当文件已核验。异步读取期间修改原对象不会替换已验证快照。
- 回归：新增文件校验 24/24、F26 原契约 70/70、Web 13/13 套件、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败）、两仓 `git diff --check` 全部通过。
- **限制**：验证的是引用文件字节与声明哈希一致，不解析 GLB/机构格式、不证明物理或执行能力，也不包含持久化仓库、检索器、UI 或 URDF/SDF 转换。未调用真实 Meshy API。未改 sidecar、robot SceneSpec/store、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-25 19:07 · Qoder · 2d872059

**Antara 形变 P3.2 完成：F26 机构文件内容与登记一致性。全部改动未提交、未 push。**

- 机构文件新增 `robomo.asset-mechanism/1.0`，必须含正确 `schema`、`coordinateSystem`、`rootLinkId`、`links`、`joints` 与 `defaultJointPositions`。哈希通过后仍会 fatal UTF-8 解码、JSON 解析、拒绝 secret-like 字段，并复用内联登记的机构图、关节单位/限位/默认位置校验。
- 机构文件与内联登记做递归规范化 JSON 对拍：对象键顺序无关，数组顺序、缺失字段、额外字段及任何值差异均 fail-closed。机构 URI 不得与 visual、许可证据、来源或参考图任一引用共用。
- 文件读取后先复制稳定字节快照，再分别用于 SHA-256 与机构解析，关闭“哈希期间原 Uint8Array 被异步篡改”的 TOCTOU 窗口；纯契约路由仍明确 `filesVerified: false`，只有真实文件验证路由可返回 `true`。
- 回归：文件校验 38/38、F26 原契约 70/70、Web 13/13 套件、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败）、两仓 `git diff --check` 全部通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **限制**：本轮只证明登记、真实字节与机构文件内容一致，不解析 GLB、不证明质量/惯量/接触真实性，也不把视觉资产升级为可执行资产。未调用真实 Meshy API。未改 sidecar、robot SceneSpec/store、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-25 19:36 · Qoder · 2d872059

**Antara 形变 P3.3 完成：F26 视觉 GLB 内容与节点绑定。全部改动未提交、未 push。**

- 新增共享严格 `parseGLB`：校验 v2 magic/版本/声明长度、chunk 头与边界、4 字节对齐、JSON 首块及重复 JSON/BIN、fatal UTF-8、对象根、有限 JSON 值与层级上限；房间包复用该解析器，避免容器校验分叉。
- F26 visual 哈希通过后继续校验 glTF 2.0、非空 nodes/meshes/primitives/scenes、合法 mesh/child/scene 引用、节点名唯一、单父无环、默认根不同时为子节点、默认场景可达可渲染 mesh。机构每个 `visualNode` 必须存在且从默认场景可达，哈希正确但结构非法或绑定漂移仍拒绝执行。
- F26 无外部依赖清单，因此拒绝外部 buffer/image；只接受 BIN chunk 或合法内嵌 data URI，校验 image 恰好一种来源及 bufferView 引用。视觉文件同样覆盖 `static_visual`，不因“只预览”而跳过真实内容校验。
- 故障注入覆盖非 GLB、错误版本/长度、未对齐及越界 chunk、JSON 非首块/重复块、非法 UTF-8/JSON/非有限数/超深层、错版本、重名/缺节点/不可达 visualNode、环/多父/无效 mesh、无可渲染 mesh、外部资源、BIN 不足、多隐式 buffer、secret、歧义 image 与坏 MIME；文件校验 70/70。
- 验收：Web 13/13 套件、room-package 回归、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败，可达性 0 失败）、两仓 `git diff --check` 与未跟踪文件空白检查通过；共享解析器实测读取 HERON 橱柜 44 nodes/9 meshes 与烤箱 69 nodes/14 meshes。
- **限制**：只做容器与结构/绑定校验，不是完整 glTF 几何/贴图语义解码，不证明质量/惯量/接触真实性或实际执行能力。未调用真实 Meshy API。未改 sidecar、robot SceneSpec/store、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-25 20:49 · Qoder · 2d872059

**Antara 形变 P3.4 完成：F26 GLB 几何访问器与渲染语义。全部改动未提交、未 push。**

- 新增 `gltf-geometry.ts` 并接入 F26 visual 校验：覆盖自包含 buffer/data URI 解码长度、bufferView 范围/stride/target、accessor 类型/计数/归一化/对齐/min-max/sparse、primitive 属性语义与顶点数、索引与图元基数、material/morph、texture/source/sampler 与材质纹理引用。
- 终审修复共享 bufferView 的 stride 检查范围为跨全部 primitive 的基础属性与 morph accessor；dense/sparse 同时校验相对 bufferView 的组件对齐和绝对地址对齐，顶点四字节对齐保持相对视图口径。合法非四字节视图偏移、不同 morph 属性集、sparse morph、TEXCOORD/COLOR/自定义 morph、BYTE 矩阵与紧凑末列均保留为正例。
- 故障注入覆盖坏 data URI、越界/错位/stride/target、非法 accessor/sparse、属性/索引/基数/material/morph/texture 引用及共享视图误用；文件校验 174/174、F26 70/70、room-package 28/28、Web 13/13、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败，可达性 0 失败）、RoboMotion 334 passed、两仓空白检查通过。真实 HERON 橱柜与烤箱 GLB 均通过当前严格几何校验。
- 最终定向独立复查按 glTF 2.0 数据对齐与 sparse 规则复核，无剩余具体问题。**限制**：不解码全部索引值或贴图像素，不证明质量/惯量/接触物理或执行能力；投影/动画/渲染 QA 仍不是工程验证证据。未调用真实 Meshy API。未改 sidecar、robot SceneSpec/store、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-25 21:38 · Qoder · p0-3-20261125

**REA P0-3 完成：真实 URDF 机构进入 MuJoCo，并跑通接近→接触→顶开→释放→重置→复现。全部改动未提交、未 push。**

- `buildMJCF` 增加独立真实关节树分支并保留原程序化臂路径：校验根可达、单父无环、支持 fixed/revolute/continuous/prismatic，输出 hinge/slide 与原始 rad/m 限位；MJCF 四元数按 wxyz 输出，URDF 惯性旋转到 body frame。无 effort 的关节导出 `ctrlrange="0 0"`，被动抽屉不会被伺服回拉。
- RightPanel 的 MJCF 导出与预览都传入真实 `urdfRobot`，URDF 预览控制全部关节；`loadURDF` 不再把 prismatic 米制限位转成度。MuJoCo adapter 增加真实接触法向力与 reset，清空时间、关节、速度和碰撞缓存。
- 顺手关闭浏览器验收发现的假 L5：URDF 缺 `inertial` 现在显式标记 mass/inertia 缺失并降级，校准标记不能越过已声明连杆的缺失/非法动力学字段；运动连杆缺质量/惯量、非正定张量、未校准 effort、mesh 碰撞体等均 fail-closed。通用 URDF 的程序化五关节动力学 QC 明确标 skipped，不再假通过。
- 真实 `@mujoco/mujoco 3.12.0` 抽屉回归 **33/33**：接近 0.120m 保留 30mm 间隙；接触最大法向力 0.7647N、最大穿透 1.259mm；抽屉到 0.17999999995m（限位 0.18m）；释放漂移约 -7.9e-9mm；reset 后复现差值 1.19e-11m。证据 `research/rea/p0-3/mujoco-drawer-report.json`。
- 浏览器黄金链路通过：URDF 2 关节、L5、点击“启动真实物理”后显示“真实物理运行中 · 关节 2”；删除 drawer inertial 后降 L2、明确提示缺质量且不启动。Edge 1440×900 截图无溢出、canvas 878×668、页面/控制台/网络错误 0；证据 `research/rea/p0-3/browser-acceptance.json` 与两张 PNG。
- 回归：Web **14/14**、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败，可达性 0 失败）、`git diff --check` 通过。构建仅保留既有 MuJoCo browser externalized 与 urdf-loader 混合导入 warning。
- **剩余边界**：只验证已知参数合成抽屉，未把 HERON 全机构或任意真实 URDF 跑成操作任务；不支持 mimic/planar/floating、mesh 碰撞体需可解析代理；当前只有聚合运行报告，没有完整逐步轨迹/接触日志和失败帧。390px 移动端无横向溢出，但既有双侧栏把中间画布压到 0 宽，不能声称移动端预览可用，本轮未扩改响应式样式。
- 未改 Antara 未提交文件、PRD、Python/判定链或既有 MP4；其他 agent 工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。dev server 保留在 `http://localhost:5204/`。

### 2026-11-25 22:25 · Qoder · 2d872059

**REA P0-3.1 完成：MuJoCo 可回放物理子步轨迹、完整接触日志与失败帧快照。全部改动未提交、未 push。**

- 新增 `robomo.simulator.mujoco-trace/1.0`：逐次 `mj_step` 记录原生 Z-up、rad/m 关节 qpos/qvel、目标/执行器控制、逐 DOF 直接施力、限位及实际求解器时间；不把关节显示层 ×180/π 口径带入轨迹。`timeSeconds` 跨 reset 单调，`simulationTimeSeconds` 如实回退。
- 接触读取完整 `data.ncon`，保留 geom/body 身份、位置、法线、6 维 frame、有符号距离、穿透与法向力；40 球落面全部记录，既有 UI 碰撞事件仍为 32 条，日志不沿用 UI 截断。
- 支持显式非终止失败帧与终止失败；非有限关节/接触、状态读取异常和 `mj_step` 异常自动留下终态失败帧。NaN/±Infinity 以字符串保留，失败证据可确定序列化为合法 JSON；相同模型/控制/步进序列导出字节一致。
- 真实抽屉完整操作记录 **3720 个子步**（MJCF timestep `0.004166667s`），含推进器—抽屉接触与 reset 前后轨迹。逐步位置揭示中间软限位最大 `0.18130550379355853m`，相对 `0.18m` 上冲 **1.3055037935585379mm**；已用 `<0.182m` 受控上冲断言替代此前不准确的“绝不越限”口径。
- 验收：MuJoCo 定向 **2/2 套件**（抽屉 38 项断言）、Web **15/15**、`tsc --noEmit`、production build、`npm run verify`（8160 个矩阵比较 / 0 失败，可达性 0 失败）、两仓 `git diff --check` 通过。证据 `research/rea/p0-3-1/mujoco-drawer-report.json` 与 `mujoco-trace-report.json` 均可解析为 JSON。
- **已知边界**：当前 wasm 读取 `model.jnt_limited` 会抛 BindingError，限位暂以非零 `model.jnt_range` 推断，无法区分刻意设置的零宽限位；`data.nq/nv` 不可用，向量长度按实际 TypedArray 获取。轨迹 API 未接生产 UI/下载入口；只验证已知参数合成抽屉，不证明任意 URDF 或全机构任务。本轮仅 TS/测试/证据，未重跑 Python。
- 只改 simulator/trace/测试与证据，未改 UI、判定链、门禁、canonical/baseline、PRD、SceneSpec 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-26 14:45 · Qoder · 2d872059

**REA P1-2 完成：房间布局、门板扫掠、机器人接近与基座迁移的独立运动学验收。全部改动未提交、未 push。**

- 新增 `src/robot/room-interaction.ts`：稳定资产定义/实例/支撑/障碍/机器人/操作契约，五阶段 `input → placement → door-sweep → approach → grasp-ik`。复用 URDF FK、位置 IK 与 OBB/SAT；关节保持原生 rad/m，世界布局为 Three.js Y-up 米制。
- 门板与滑动关节使用采样 OBB + Lipschitz 区间膨胀，不再把 `samples=2` 的两端无碰当作全程无碰；机器人只验直线平移、恒定 yaw 的基座路径，检查房间、支撑、障碍、静态实例、初态门板与末态门板/footprint。失败保留阶段、对象 ID、采样/关节值及 `positionKind` 标明的位置。
- 五组合成夹具得到预期分流：正常通过；门挡仅 `door-sweep` 失败；路挡仅 `approach` 失败；迁移后可达基座通过；远基座仅 `grasp-ik` 失败。正常 IK 误差约 0.124 mm，远基座误差约 0.557 m。
- 回归覆盖零轴、Map 键/关节身份漂移、循环图、畸形数组/连杆/运动代理、把手越界、固定代理错绑、悬空资产/机器人、末态穿模、稀疏区间漏碰、滑动区间漏碰、撤销式输入不变与确定性。定向 **46/46**、Web **17/17**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵 / 0 失败、可达性 0 失败、最差 **0.096 mm**）通过。
- 证据 `research/rea/p1-2/room-interaction-report.json` 跨进程两次生成逐字节一致，SHA-256 `24bef7aed4a6fafd8d1c927c42f4e2628b0c25bf1dc3cccdb321175cf89fd67b`。报告明确 SAT 数值是分离下界、失败位置不是精确接触点。
- **边界**：全部为合成软件 fixture；只证明保守 OBB 代理下的运动学布局可行性，不证明真实 HERON/任意房间、网格级碰撞、整臂扫掠、动力学、抓取或 Real2Sim。未改 Antara `src/room/*`、robot store/SceneSpec、UI、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作和约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-26 13:30 · Qoder · 2d872059

**REA P1-1 完成：导入 URDF 的通用位置 IK 与动作修订。全部改动未提交、未 push。**

- 新增 `src/robot/urdf-ik.ts`：按实际 URDF 树做 FK/解析 Jacobian + 自适应阻尼最小二乘；支持 revolute/continuous/prismatic、显式 endLink/TCP、硬限位、确定性多起点和结构化失败。图非法、末端路径含不支持关节、目标/TCP 非有限或不可达时 fail-closed；失败不写关节、不压历史。
- store 的 URDF IK 分支先减显示放置偏移，再按 rad/m 求解并转回显示值；成功操作可撤销/重做，撤销后恢复 `RobotTimeline` 原型并清空陈旧 IK/关键帧选择。程序化臂仍走原解析求解器。
- 新增 `RobotTimeline.setKeyframeValue` 与 `updateSelectedKeyframeValue`：编辑器只修改当前选中的关节关键帧，数值持久进入时间轴和实时姿态，支持撤销/重做；锁定轨、非有限值和硬限位均被拒绝/夹紧，continuous 不人工夹到 ±180°。
- 贯通 prismatic 米制：URDF 限位与视口施加、LeftPanel 控件与标签、Timeline 编辑器、SceneSpec 导入导出、`check-asset-fk-parity.mjs` 均不再把滑动关节误当角度。URDF 失败提示移到求解按钮下方，1440×900 视口内可见。
- 验收：定向 `urdf-ik` 套件通过；Web **16/16**、`tsc --noEmit`、production build、`npm run verify`（**8160** 个矩阵比较 / 0 失败，SceneSpec 时间线读数偏差 0，可达性 0 失败，最差残差 **0.096 mm**）通过。Edge/Playwright 实测 6 轴 URDF 示例的可达/不可达、失败姿态不变、撤销/重做、关键帧持久化与撤销/重做、prismatic 0.12 m（误差 **0.0499 mm**，小于 2 mm 求解容差）、390 px 无横向溢出；页面/控制台/失败请求/HTTP 错误均为 0。
- 证据：`research/rea/p1-1/browser-acceptance.json`、可复跑 `browser-acceptance.mjs` 与五张截图。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：本轮仅位置 IK，不含 orientation、避障路径、速度约束轨迹或 CEM；不支持 mimic/planar/floating；只验证浏览器示例和合成 prismatic fixture，不证明任意真实机器人可执行性。`engineering-export.ts` 仍按程序化角度语义，若接 URDF prismatic 需另行审计。未改判定链/门禁/canonical/baseline/PRD/既有 MP4；其他 agent 未提交工作和约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-26 17:48 · Qoder · 2d872059

**REA P1-3 完成：Atlas / Spark 可编辑环境供应入口的独立契约、适配器与合成验收。全部改动未提交、未 push。**

- 新增 `src/robot/environment-package.ts`：米制环境包、显式 scale/origin/quaternion/gravity、visual-only 来源、真实 GLB 字节与 SHA-256 校验、严格节点/几何语义、实际 POSITION 顶点（含 sparse）包围盒、Atlas 共享立方体 collider 提取、世界 OBB 转换、稳定布局/编辑历史、背景换版零实例漂移和 SceneSpec 元数据扩展示例。URI 双重编码穿越、签名参数、secret、共享视觉/碰撞身份与非法变换均 fail-closed。
- 新增 `src/ai/domains/atlas.ts`：按官方 v2 `tasks:splats2Mesh` / operations / cancel 格式适配；稳定幂等键、`done` 唯一终态、迟到 running 不回退、终态冲突拒绝、取消 Operation 身份与真实终态校验、快照深拷贝、`rub/rdf` 及 `coordinate_system` 别名冲突检测。不确定 create 不自动重发；持久包只保存 durable assetId，不保存签名 URL。
- 独立审查高危项已关闭：不能靠篡改 accessor `min/max` 伪造包围盒；空取消回执不能伪装 requested；外部不能改写锁定终态。阻塞 approach 的证据来自 collider GLB 自身的 `atlas_route_box`，不是注入的 route barrier；floor collider 必须先证明与既有 room support 顶面/XZ/底面等价才能去重。
- 验收：定向 2/2，Web **19/19**，`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵 / 0 失败、可达性 0 失败、最差 **0.096 mm**）通过；探针 **9/9**。两次运行的 PNG 逐字节一致，报告除本机计时外一致；固定相机下背景变化 **166** 像素、柜体掩码变化 **0**、柜体可见像素 **2666/2666**。证据 `research/rea/p1-3/environment-report.json`，SHA-256 `88366ea2e145e2e9232afe4c46326c3baa87d8897b8d8ab8982cdaa2ecf6d170`。
- **边界**：只用合成 GLB/注入 transport，未调用真实 Atlas API、未验证公开样本、未下载或绑定真实 Atlas assetId 到字节（resolver 会收到 assetId，实际下载/哈希仍是调用方责任）。Spark 2.4.0 要求 Three ≥0.180，本仓为 0.160，本轮未升级、未集成、未声称 picking/LOD。collider 是粗 OBB 代理，不是网格碰撞或动力学；SceneSpec 只是元数据扩展示例，现有 Web importer 不消费；无生产 UI/durable job store。visual-only 输出和投影/动画 QA 不构成工程验证证据。
- 未改 Antara `src/room/*`、robot store、SceneSpec 主结构、UI、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-26 19:14 · Qoder · 2d872059

**REA P1-5 完成：模型任务持久状态机、产物入库与 QA 证据定位。全部改动未提交、未 push。**

- 新增 `robomo.model-task-ledger/1.0`、`robomo.model-task-artifact/1.0`、`robomo.model-task-qa-evidence/1.0`。任务在联网前持久化 `submitting`；不确定的创建进入 `create-unknown`，禁止自动重发。稳定任务 ID、requestKey、规范化请求摘要与完整 creationSha256 共同约束幂等；任务、产物和证据均有整记录摘要。
- 覆盖成功、失败、本地取消、刷新恢复、重复回执、迟到 running、冲突终态和取消后迟到终态。首个 provider 终态锁定；迟到结果只保留为 provider 证据，不回退状态。本地取消先持久化，远端取消失败不回滚；远端 ack 不冒充远端已停止。
- 必需产物必须同时满足 ID/kind/MIME/声明哈希与真实字节格式；GLB 检查完整 glTF 2.0 容器、JSON/BIN 块边界及合法 JSON，PNG 检查签名。调用方不得用 expectedSha256 覆盖任务声明；字节在读写时复制。可选产物被拒后仍留档，但不进入 `artifactIds` 或 QA 引用；任务引用与新产物通过 IndexedDB 单事务原子写入。
- QA 证据绑定精确 scene project/revision/asset/hash、provider/model version、operation ID、输入/输出哈希，并按 `Math.round(time × fps)` 定位帧与关节/对象。证据明确 `visualOnly: true`、`engineeringValidation: false`；时间点/区间/帧号越界或不一致均拒绝。
- IndexedDB 独立 tasks/artifacts/evidence 存储，revision CAS、version 2、原子快照。所有写入器在首个 `await` 前冻结调用方快照，校验、身份检查和落盘均只使用快照，关闭异步校验期间篡改 taskId/字节/QA 导航的竞态；内存存储同步采用相同规则。三轮独立审查问题均已修复并加回归，最终定向复核确认无剩余可复现问题。
- 验收：Web **20/20**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵 / 0 失败、可达性 0 失败、最差 **0.096 mm**）通过。合成探针 **10/10**、两次逐字节一致；Edge IndexedDB 实测刷新恢复、同步 `indexedDB.open` 抛错后重开、原子快照、任务/产物篡改拒绝均通过，页面/控制台/网络错误 0。
- 证据：`research/rea/p1-5/task-ledger-report.json`，SHA-256 `3ce2e6b7ab566243880a95c934b42b0dd890a48c1a23efd76dee6f93c7af7b29`；`research/rea/p1-5/browser-acceptance.json`，SHA-256 `6c5706de28d77e120f8239a08369b67edfbf6abf3c98b6478aeac4db09022357`；同目录留有浏览器截图。
- **边界**：只用合成 provider/资产与注入 transport，未调用真实 Meshy/Atlas/其他模型 API、未读 key；IndexedDB 只证明持久存储与证据定位行为，不证明视觉或工程正确性。现有 `AIJobImpl`、`createRoboMoAI` 和生产 UI 尚未接入此账本，真实 provider 恢复/取消语义需在实际接入时另验。未改 Antara `src/room/*`、robot store/SceneSpec 主结构、UI、PRD、判定链/门禁/canonical/baseline 或既有 MP4；其他 agent 未提交工作与约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-26 20:33 · Qoder · 2d872059

**REA P2-1 完成：从运动观测推断旋转/滑动关节候选。全部改动未提交、未 push。**

- 新增独立 `robomo.joint-candidates/1.0`：只消费已完成运动分件、跨帧对应与米制世界坐标恢复的点轨迹，输出旋转轴/枢轴/滑动轴、观测行程、拟合残差、重投影误差与人工确认状态；不做图像分割、深度估计、相机标定或真实图像推断。
- 旋转支路采用相邻帧三元刚体旋转轴假设、垂直平面角统计、相邻增量展开与稳健 Gauss–Newton；滑动支路采用稳健平移拟合。覆盖带噪声铰链/滑轨、单/双离群、遮挡、低运动多解、无运动、恰好半圈、共线滑动与 240° 超半圈，共 11 组合成夹具。
- 独立审查问题已关闭：滑动离群按原始点索引筛选；旋转角不再首帧折叠；共线不再误拒滑动；纯平移噪声形成的极远枢轴微旋转伪候选在滑动显著更优时剔除；重投影必须满足内点×帧数样本量且零不可投影样本。
- 验收：定向 **57/57**、证据 **25/25**、Web **21/21**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵 / 0 失败、可达性 0 失败、最差 **0.096 mm**）通过。证据两次运行逐字节一致；报告 SHA-256 `f96d32c7679b9d1e18887aa270325840d372b13311462cec4d5b73d0eb49c2c4`，core SHA-256 `bf5515193e97906aff0f669f6835e6baf459572ee27afeff630274c848c666d2`。
- 数值：铰链轴误差 **0.0148°**、枢轴误差 **0.0855 mm**、世界 RMSE **0.1225 mm**、重投影 RMSE **0.0116 px**；滑动轴误差 **0.0087°**、行程上端误差 **0.0487 mm**、世界 RMSE **0.0821 mm**、重投影 RMSE **0.0070 px**。
- **边界**：全部为已知参数合成世界对应点，只证明观测区间内的运动学候选行为；候选始终 `executionReady:false`、`engineeringValidation:false`、`realImageInference:false`，人工确认不授予执行能力。未接 UI/store/SceneSpec/URDF、未改 Antara/判定链/门禁/canonical/baseline/PRD/既有 MP4；其他 agent 未提交工作和约 123 MB 过期 Evidence 原样保留，**不要提交该 Evidence**。P1-4/P2-2 仍需真实模型输出，不在本轮范围内。

### 2026-11-26 21:58 · Dude · b1f92d44

**P1-4（Cosmos Sim-Transfer）合成契约预研完成。只新增 `research/rea/p1-4/`，未改共享源码，未提交任何 commit。**

- 固定版本：Cosmos-Transfer2.5-2B（官方 README 已注明 2026-06 起不活跃开发、迁移 Cosmos 3），一手来源 `docs/inference.md`；2B 需 65.4 GB VRAM，本机无此 GPU，不跑真实模型。
- 输入契约：`cosmos-bridge-contract.schema.json` + `synthetic-manifest.json`，明确 depth/seg 必须由 RoboMo 从 SceneSpec ground truth 渲染，不能靠模型现场单目估计；`camera_audit` 只审计，不是 Cosmos 字段。
- 现有片段差距（ffprobe 实测）：Web 1920×1080/30fps/60帧 → 16fps 后 32 帧，距 93 帧差 61；Blender AABB 与 GLB 保真片 640×360/12fps/25帧 → 33 帧，差 60。三段都只有 ~2 s，93 帧 @16fps 是 5.8125 s；重采样还涉及 0.6667× / 2× 缩放。
- 五类结构指标已操作化（seg IoU、关节投影 RMSE、手爪位置、接触时序 Δframes、重试/失败），阈值刻意留空：没有真实模型输出不能定阈值。`real_model_output:false` 在检查器里硬断言。
- 验收：检查器 `node research/rea/p1-4/check-cosmos-bridge.mjs` 通过，证据 `research/rea/p1-4/evidence/cosmos-bridge-evidence.json`；报告 `research/rea/P1-4-Cosmos结构通道契约-r1.md`。
- 冲突处理：工作区有 Qoder 约 25 个未提交改动（含 P0-1 第三轮 in_progress 的 agent-scenespec/urdf-loader/Viewport/store 等），按 AGENTS 公约未覆盖、未暂存、未提交；AGENTS.md 只追加本人行与日志，不改他人条目。

### 2026-11-26 22:55 · Qoder · 2d872059

**REA P0-1 第三轮完成：SceneSpec 真实 GLB 节点视觉与 Web/Blender 同帧投影对拍。全部改动未提交、未 push。**

- 新增 `src/robot/glb-visual-source.ts`：经真实 GLTFLoader parser associations 绑定原始 glTF 节点，保留 `glb:<node>#idx`、`link__*` 层级相对 TRS、multi-primitive 网格、材质与贴图；未命名节点统一为 `node_<index>`。显式 GLB visual 不再静默落占位盒，缺源、坏 SHA-256、缺/空节点、重名、外部 buffer/image 均 fail-closed。直接 GLTF/GLB 预览入口未改造。
- SceneSpec→URDFRobot→Viewport 链路已贯通：App 支持 JSON/GLB 同选，store 预加载真实源，放置与相机按真实子树计算，异步取消/重复导入/资源释放有回归。关节、限位、PhysicsIR、AABB 碰撞代理与工程判定语义未改。
- Blender 编译器从原始 GLB JSON 计算节点世界矩阵（含列主序 `matrix`），按 link-relative 矩阵放置复制网格；导入器烘焙的 `Rx(+90°)` 在网格数据上以 `Rx(-90°)` 还原。显示放置与投影探针改用真实顶点，不依赖缓存 bound_box；探针屏幕坐标统一为 Web 的左上原点。
- 真实 HERON mesh-rig 冒烟：Blender 640×360 h264 25 帧 QA 通过，Web 17 个 GLB 网格/17 材质；首/中/尾关节最大误差 **7.152557379708213e-9**、世界 AABB **9.586801757999197e-8 m**、屏幕 AABB **2.0702509972991834e-7**。Edge 导入、End 到 0.18 m、缺 GLB 失败链路与重复导入单 canvas 通过，五张截图已目检。证据 `research/rea/p0-1/web-blender-glb-r3/`，复跑 `npm run smoke:heron-glb -- <outputDir>`。
- 既有 `smoke:heron-shot` 同步修正为当前 prismatic 米制约定（0→0.18 m）并兼容实际 DOM 文本；Web 1920×1080 h264 60 帧、数值 24 过/8 警/0 错，Blender 25 帧 QA 通过，exit 0。
- 回归：Web **22/22**，`glb-visual-source` 定向通过，RoboMotion **334 passed**（仅既有 DejaVu CJK 缺字 warning），Blender 编译器定向 **8 passed**，`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵/0 失败、可达性 0 失败、最差残差 **0.096 mm**）及范围空白检查通过。
- **边界**：本轮是视觉保真与几何投影验收，`visualOnly:true`、`engineeringValidation:false`，不构成工程验证；未做像素级光照一致性、烤箱多材质/贴图逐项 PBR 对照，当前 GLB 校验也不等同 F26 完整 accessor/geometry 严格验证。未改判定链/门禁/canonical/baseline、PRD、Antara 或既有 MP4；其他 agent 未提交工作与过期 Evidence 原样保留。

### 2026-11-27 00:12 · Dude · b1f92d44

**P2-2（动作世界模型候选排序）契约预研完成。只新增 `research/rea/p2-2/`，未改共享源码，未提交任何 commit。**

- 一手模型事实：HERON-WM 吃初始帧+视觉历史+本体状态+任务语言+候选动作，输出视频；评分器是外部组件；博客未披露权重/API、horizon 帧数/FPS。Cosmos3-Nano-Sim-Bimanual V1.0 吃初始图 + `(T,D)` 动作 + 9D 相机轨迹 + 文本，480p/30fps 输出，官方 embodiment 仅 AgiBot，`unified_v1` 59-D；官方自列动作跟随不准/物体形变/物理不可信风险。RoboJEPA 代码 CC BY-NC-SA 4.0，非商用，不能进 RoboMo 产品链路。
- 契约 `action-candidate-contract.schema.json` + 合成 `synthetic-candidates.json`：真实运行前 `prediction` 必须为 `null`，`execution_ready:false`，`real_model_output:false` 硬断言。检查器 `check-action-candidates.mjs` 用 P1-2 求解器真值做确定性基线（normal success=true / 0.3900 m；door-blocked success=false / door-sweep / -0.0582 m），通过但结论为 `undetermined`，刻意不排序。
- 五项指标已操作化：排序一致性、接触事件对齐、门板像素轨迹 RMSE、末端位置误差、失败/重试；阈值留空，等真实模型输出再定。
- 报告 `research/rea/P2-2-动作世界模型候选排序契约-r1.md`，证据 `research/rea/p2-2/evidence/p2-2-evidence.json`。
- 冲突处理：工作区仍有 Qoder 大量未提交改动；AGENTS.md 只追加本人行与日志，不改他人条目，不 commit/push。

### 2026-11-27 11:35 · Qoder · 2d872059

**REA P0-1 第四轮完成：真实烤箱 GLB 的 Web/Blender 多材质与内嵌贴图对拍。全部改动未提交、未 push。**

- 新增独立 `demo/heron_oven_material_probe.py` 与 `scripts/smoke-heron-oven-glb.mjs`（`npm run smoke:heron-oven-glb -- <outputDir>`）。烤箱 fixture 为 14 个 GLB visuals / 29 个 primitive / 29 个材质 / 2 张内嵌 PNG；Web 实际渲染 29 网格/29 材质，Blender 为 14 visible mesh objects/29 material slots。
- 逐材质核对 base color、metallic、roughness、opacity、alpha mode、double-sided 与有效 emissive；29 个材质最大标量误差 **0**。Blender 的 emissive 按 `Emission Color × Emission Strength` 比较，避免把强度 0 的默认白色误报为发光；贴图直接链接 Base Color 时只比较有效乘数 1，并另留 socket default 证据。
- 两张 PNG 均保持源字节哈希：`door_wordmark_panel` 1024×640 / `4da2ff7a…dcff1`，`control_panel` 1024×614 / `f0a2fef8…e49`。Web 将源 PNG 与 GLTFLoader 实际贴图分别解码为 RGBA 后哈希一致，base-color texture 为 sRGB；源 `texCoord=1` 在 Web 保留 channel 1，在 Blender 对应 `UVMap.001`，所有使用贴图的网格均具备该 UV 属性。
- 真实 Blender 5.3 出片 640×360 h264 / 25 帧 / QA 通过；Edge 经生产 App 同时导入 SceneSpec+GLB，门铰链 End 到 85°、缺 GLB fail-closed 且不破坏当前项目。Web/Blender 报告与截图位于 `research/rea/p0-1/web-blender-oven-r4/`，summary 明确 `visualOnly:true`、`engineeringValidation:false`。
- 验收：Web **22/22**、RoboMotion **334 passed**（仅既有 DejaVu CJK 缺字 warning）、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵/0 失败、可达性 0 失败、最差残差 **0.096 mm**）、JS/Python 语法、Ruff check/format 与范围空白检查通过。
- **边界**：本轮关闭烤箱材质/贴图语义对照，但未做像素级光照一致性，也不等同任意 glTF 全特性或 F26 严格 accessor/geometry 验证；材质/渲染 QA 不是工程验证。未改储物柜既有证据、关节/限位/PhysicsIR/碰撞代理、判定链/门禁/canonical/baseline、PRD、Antara 或既有 MP4；其他 agent 未提交工作和过期 Evidence 原样保留。

### 2026-11-27 12:02 · Qoder · 2d872059

**REA P0-1 第五轮完成：SceneSpec GLB 严格容器、场景图与几何语义门禁。全部改动未提交、未 push。**

- 新增共享 `src/room/glb-validation.ts`，把 F26 原有的自包含 GLB 校验抽成纯模块；F26 资产登记与 SceneSpec GLB 视觉源现在复用同一套容器、场景图、accessor/geometry、material/texture、外部依赖与 secret/signature URL 规则，避免两套校验逐渐分叉。
- `loadGLBVisualSources` 在 `GLTFLoader.parseAsync` 前先做严格校验，并要求 `glb:<node>#idx` 引用位于默认场景可达树；保留 `node_<index>` 未命名节点标识，同时拒绝生成名与显式名冲突。原有 GLTFLoader parser association、link-relative TRS、多 primitive、材质/贴图和渲染路径不变。
- 场景图环检测与可达性遍历改为迭代；新增 20,000 节点扁平链回归，避免超长节点图触发调用栈溢出。失败回归覆盖非法 componentType、越界 bufferView、坏 material/texture 引用、外部 buffer、节点环、多父、secret、不可达引用和节点名冲突；合法 `_CUSTOM` 属性作为正例不被误拒。
- 真实 HERON 储物柜与烤箱均通过更严格门禁并重新出片：柜子 Web 17 网格/17 材质，关节误差 **7.152557379708213e-9**、世界 **9.586801757999197e-8 m**、屏幕 **2.0702509972991834e-7**；烤箱 Web/Blender 各 29 材质、2 贴图，最大标量误差 **0**，packed PNG 哈希与 UV 通道一致。证据 `research/rea/p0-1/web-blender-cabinet-r5/` 与 `research/rea/p0-1/web-blender-oven-r5/`，summary 均明确 `visualOnly:true`、`engineeringValidation:false`。
- 验收：Web **22/22**、RoboMotion **334 passed**（仅既有 DejaVu CJK 缺字 warning）、`tsc -b`、production build、`npm run verify`（**8160** 矩阵/0 失败、可达性 0 失败、最差残差 **0.096 mm**）、两组真实 GLB Blender/Web 冒烟与范围空白检查通过。
- **边界**：仍未做像素级光照一致性；严格门禁不等于任意 glTF 全特性兼容，也不解码全部索引值或贴图像素，不证明质量/惯量/接触物理或执行能力。未改关节/限位/PhysicsIR/碰撞代理、判定链/门禁/canonical/baseline、PRD、Antara 或既有 MP4；其他 agent 未提交工作和过期 Evidence 原样保留，**不要提交该 Evidence**。

### 2026-11-27 12:16 · Qoder · svg-logo-20261127

**RoboMo SVG Logo 与 favicon 完成，全部改动未提交、未 push。**

- 新增 `RM/robomo/public/robomo-logo.svg`：512×512 透明背景，保留现有玻璃立方体与立体 R 识别点，以青/蓝/紫渐变、内层玻璃高光和投影重构为纯矢量。
- 新增 `RM/robomo/public/favicon.svg`：64×64 小尺寸专用简化版，减少滤镜与细节，16px 下仍保持立方体和 R 可识别。
- `RM/robomo/index.html` favicon 从 JPEG 切换为 SVG。Edge 实测 favicon 返回 200、四组图片全部解码、页面/控制台错误 0；128/32/16px 目检通过。
- `npm run build` 通过；构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。两个 SVG 均为自包含文件，无外部资源。
- 因 `App.tsx`/`styles.css` 含其他 agent 未提交改动，本轮未替换顶栏 Logo 和样式；独立 SVG 可直接用于后续顶栏接入。未 commit/push。

### 2026-11-27 12:21 · Qoder · svg-logo-20261127

**独立 Logo 预览页补齐，可直接双击打开。**

- 新增 `RM/robomo/public/logo-preview.html`，使用同目录相对路径引用两个 SVG，无 CDN、无框架、无构建依赖；提供 SVG 下载、浅色/深色/透明网格背景切换和 128/32/16px 检查。
- Edge 分别通过 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 打开，图片全部解码、背景切换正常、页面/控制台错误 0；1280px 与 390px 均无横向溢出。
- `npm run build` 再次通过，预览页与 SVG 已进入 `dist/`。工作台 `index.html` 仍需 Vite，不能直接双击；独立预览页不受此限制。未 commit/push。

### 2026-11-27 12:35 · Qoder · 2d872059

**REA P0-2 第二轮完成：缺失/非法物理字段的 MJCF/SDF 导出与补全传播。全部改动未提交、未 push。**

- `physics-ir.ts` 新增共享严格判定：质量有限且为正、质心有限三维、惯量有限且正定；`missingFields` 显式缺失优先于占位值。`evaluatePhysicsLevel` 的 L3 规则未改，因此“达到 L3”不再等同于“可编译真实动力学”。
- MJCF 程序化臂与真实 URDF 树、SDF 运动连杆均接入 fail-closed；缺质量/质心/惯量或非法零质量、负对角/非有限惯量会带对象名拒绝导出。固定体允许缺动力学但写显式 XML 注释，字段存在但非法仍拒绝。
- 删除 MJCF base 硬编码惯量、geom 质量兜底，以及 SDF base 硬编码惯量和“有质量就写 inertial、缺惯量静默省略”的旧分支。动态场景物体缺质量也不再静默退化为无惯量自由体；静态场景物体不要求质量。
- `physics-completion.ts` 改为逐 link/逐字段识别 `missingFields`：不覆盖已实测质量/质心；仅补惯量时按保留质量缩放估计张量；只清除实际补齐的标记；`success` 表示是否实际补全；无几何/有效估计时保持缺失并返回 warning。
- 定向 `physics-missing-fields` **49/49**，`mujoco-drawer` + `core-regression` 3/3 套件通过；Web **22/22**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵/0 失败、可达性 0 失败、最差残差 **0.096 mm**）、RoboMotion **334 passed**、范围 `git diff --check` 通过。Python 仅既有 DejaVu CJK 缺字 warning，使用全新可写 TMPDIR。
- 报告与 hands-off 已更新，明确 r1 快照与 r2 当前行为。**边界**：未引入外部 profile/validator；补全值仍是 estimated；`dynamics.ts` 的非正质量容错未改；未证明任意真实 URDF/全机构任务可执行。未改 PRD、判定链/门禁/canonical/baseline、Antara、UI 或既有 MP4。

### 2026-11-27 12:49 · Qoder · svg-logo-bw-20261127

**RoboMo 黑白轴测 Logo 重设计完成，全部改动未提交、未 push。**

- `RM/robomo/public/robomo-logo.svg` 重绘为 512×512 纯黑白轴测正方体：R 上半部分 D 映射到上表面，下半部分 ∠ 顺时针旋转 90° 后映射到左侧面；仅保留真实立方体棱线，无渐变、投影、发光或装饰线。
- `RM/robomo/public/favicon.svg` 同步为同结构 64×64 简化版；`RM/robomo/public/logo-preview.html` 改为黑白界面并更新 D / ∠ 结构说明，保留浅色、深色、透明网格切换与 128/32/16px 检查。
- Edge 实测 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 均 HTTP 200；所有 SVG 解码正常，背景切换生效，1280×900 与 390×844 无横向溢出，页面/控制台错误 0。
- `npm run build` 通过，预览页与两个 SVG 已进入 `dist/`；范围 `git diff --check` 与 SVG 自包含/无渐变/无外链检查通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`，避免覆盖其他 agent 未提交改动；未 commit/push。

### 2026-11-27 12:56 · Qoder · fixed-origin-20261127

**REA P0-3.2 完成：URDF fixed joint origin 的 MJCF 保真与真实求解器对拍。全部改动未提交、未 push。**

- 根因是 `buildArticulatedMJCF` 只在非 fixed 分支读取 joint origin，固定子 body 直接写不带 `pos/quat` 的空标签，导致固定安装偏移和旋转静默丢失。现在 fixed 与活动关节共用 `finiteVec3` 和 URDF `Rz·Ry·Rx`→wxyz 转换；固定关节仍不生成 MuJoCo joint，非法 xyz/rpy fail-closed。
- `MuJoCoSimulator.getBodyPose` 新增按 body 名读取真实 `xpos/xquat`，先 `mj_kinematics` 再统一转 Web Y-up；不读取时不伪造固定体或未知 body 位姿。
- 新增 root→固定 mount→旋转 shoulder→固定 tool 夹具，两组固定 origin 均非零且含 roll/pitch/yaw。真实 MuJoCo 3.12.0 编译后，对初始和实际运动关节姿态逐连杆对拍 Three FK：最大位置误差 **1.194242217162767e-10m**，最大姿态误差 **2.9802322387695312e-8rad**，阈值 1e-6。
- 定向 `mujoco-drawer` **38/38**、Web **22/22**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵/0 失败、可达性 0 失败、最差残差 **0.096mm**）、RoboMotion **334 passed**、范围空白检查通过。Python 仅既有 DejaVu CJK 缺字 warning，构建仅既有 externalized/mixed-import warning。
- 证据 `research/rea/p0-3/fixed-origin-report.json`，hands-off 的 P0-3 当前状态已更新。**边界**：合成固定帧只证明运动学导出与求解器 FK 一致，不证明任意真实 URDF、网格碰撞、动力学或完整操作任务；mimic/planar/floating 仍未实现。未改 PRD、判定链/门禁/canonical/baseline、Antara、UI 或既有 MP4；未 commit/push。

### 2026-11-27 13:04 · Qoder · svg-logo-bw-v2-20261127

**RoboMo Logo R 跨面几何修正完成，全部改动未提交、未 push。**

- 按反馈重绘 `RM/robomo/public/robomo-logo.svg`：D 在顶面局部坐标逆时针旋转 90°，直边与 `(72,160)→(256,264)` 公共棱重合，外弧触及顶面其余三条棱；左侧 ∠ 从中心棱顶端出发，竖边沿 `(256,264)→(256,456)`，斜边严格沿左侧面对角线 `(256,264)→(72,352)`。
- D 与 ∠ 均使用 20px 主图描边，视觉等宽；只保留真实立方体棱线和 R 字形，无渐变、投影、发光或装饰线。`favicon.svg` 按 1/8 同步为 64×64，二者描边均为 2.5px。
- `logo-preview.html` 更新为“R / 跨面轴测结构”说明。Edge 实测 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 均 200；SVG 全部解码，浅色/深色/透明网格切换正常，1280×900 与 390×844 无横向溢出，页面/控制台错误 0。
- SVG 路径、等宽、纯黑白与自包含检查通过；`npm run build` 通过，预览页与 SVG 已进入 `dist/`；范围 `git diff --check` 通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`，避免覆盖其他 agent 未提交改动；未 commit/push。

### 2026-11-27 13:12 · Qoder · svg-logo-bw-v3-20261127

**RoboMo Logo 第三轮修正完成：D 上下翻转、∠ 切换另一对角线、D/∠ 加粗。全部改动未提交、未 push。**

- `RM/robomo/public/robomo-logo.svg` 的 D 在顶面局部坐标上下翻转：直边改为 `(256,56)→(440,160)` 顶面外棱，碗形朝公共棱方向；左侧 ∠ 保留中心棱竖边 `(256,456)→(256,264)`，斜边改用另一条左侧面对角线 `(256,456)→(72,160)`。
- D 与 ∠ 主图描边从 20px 加粗到 28px，保持等宽；`favicon.svg` 按 1/8 同步为 64×64，描边 3.5px。仍为纯黑白、无渐变/投影/装饰线。
- `logo-preview.html` 同步更新翻转、另一对角线与加粗说明。Edge 实测 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 均 200；图片全部解码，背景切换正常，1280×900 与 390×844 无横向溢出，页面/控制台错误 0。
- D 翻转路径、另一对角线、等粗描边、纯黑白与自包含断言通过；`npm run build` 通过，预览页与 SVG 已进入 `dist/`；范围 `git diff --check` 通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 13:21 · Qoder · svg-logo-bw-v4-20261127

**RoboMo Logo 第四轮修正完成：D 左右镜像、R 竖干移至左侧并在顶点连接。全部改动未提交、未 push。**

- `RM/robomo/public/robomo-logo.svg` 的 D 左右镜像：直边改为顶面左棱 `(256,56)→(72,160)`，碗形朝顶面右侧；左侧 ∠ 竖线沿左侧面左棱 `(72,160)→(72,352)`，斜边沿另一条面对角线 `(72,160)→(256,456)`。D 与 ∠ 在左上顶点 `(72,160)` 连续组成 R。
- D 与 ∠ 保持主图 28px、favicon 3.5px 等粗加粗；仍为纯黑白、无渐变/投影/装饰线。`favicon.svg` 已按 1/8 同步左右镜像和左侧竖棱。
- `logo-preview.html` 更新为左右镜像、左侧竖棱和顶点连接说明。Edge 实测 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 均 200；图片全部解码，背景切换正常，1280×900 与 390×844 无横向溢出，页面/控制台错误 0。
- D 镜像路径、∠ 左侧竖线、另一对角线、等粗描边、纯黑白与自包含断言通过；`npm run build` 通过，预览页与 SVG 已进入 `dist/`；范围 `git diff --check` 通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 13:24 · Qoder · urdf-mimic-20261127

**REA P0-3.3 完成：URDF mimic 独立自由度收敛与跨引擎约束。全部改动未提交、未 push。**

- URDF 解析 `multiplier/offset`（默认 1/0），fail-closed 校验引用、自引用、环、同类型、有限参数、限位与递归可达行程；合法链式 mimic 按实际可达区间而不是中间关节的完整声明限位判定。
- 工作台配置、jointState、时间轴、IK 活跃自由度和项目文件恢复均排除从动关节；Three FK 递归派生直接/链式 mimic，直接设置从动关节无效。派生值溢出时拒绝且不留下半更新姿态。
- MJCF 输出 `joint1=从动、joint2=驱动` 的 joint equality，从动关节不创建 motor；MuJoCo adapter 识别 equality 从动关节并跳过其独立 PD 目标/施力，独立驱动器仍可控制，非有限目标仍进入既有轨迹失败帧链路。
- 消费者审计补两处缺口：旧项目文件不能重新注入从动配置/状态/轨道；房间操作不能直接驱动 mimic 从动关节，非法资产 mimic 在输入阶段拒绝。
- 真实 MuJoCo 3.12.0 两级约束：driver **0.3999995855rad**、follower **0.8999991025rad**、chain **-0.3999995914rad**，两级残差分别 **6.84e-8 / 4.02e-8**。Edge 实测 XML 解析、Three 姿态、单关节 UI/状态/时间轴和 390px 无横向溢出，页面/控制台/网络错误 0。
- 验收：定向 mimic **21/21**、Web **23/23**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵/0 失败、可达性 0 失败、最差残差 **0.096mm**）、RoboMotion **334 passed**、范围空白检查通过。证据 `research/rea/p0-3/urdf-mimic-report.json`、`urdf-mimic-browser.json` 与同名 PNG/mjs。
- **边界**：只验证 revolute/continuous/prismatic 的已知参数合成链，不证明任意真实 URDF、mesh 碰撞、动力学或完整操作任务；planar/floating 仍未实现。未改 PRD、判定链/门禁/canonical/baseline、Antara、UI 或既有 MP4；其他 agent 未提交工作原样保留，未 commit/push。

### 2026-11-27 13:30 · Qoder · svg-logo-stroke-v5-20261127

**RoboMo Logo 靠边笔画裁切修复完成，全部改动未提交、未 push。**

- 根因是 D 直边和 ∠ 竖边的中心线压在面边界上，`clipPath` 将外侧一半描边裁掉，导致靠边笔画看起来只有非靠边笔画的一半粗。
- `RM/robomo/public/robomo-logo.svg` 与 `favicon.svg` 移除 D/∠ 的 `clipPath`，贴棱笔画现在完整显示；D 与 ∠ 仍保持主图 28px、favicon 3.5px 等粗，立方体棱线仍为 12px/1.5px。
- `logo-preview.html` 补充“贴棱笔画完整显示”说明。Edge 实测 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 均 200；图片全部解码，背景切换正常，1280×900 与 390×844 无横向溢出，页面/控制台错误 0。
- 无 `clipPath`、D/∠ 等宽、R 几何、纯黑白与自包含断言通过；`npm run build` 通过，预览页与 SVG 已进入 `dist/`；范围 `git diff --check` 通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 13:35 · Qoder · urdf-mimic-20261127

**P0-3.3 终审补口：本地项目恢复与 SceneSpec 导出不再丢失 mimic 语义。**

- 本地 IndexedDB 项目恢复补做与项目文件相同的从动关节配置、jointState 与轨道剥离，并重新校验 URDF mimic 图，避免旧缓存或篡改状态重新注入独立自由度。
- SceneSpec 当前 schema 不表达 mimic；`exportAgentSceneSpec` 接收真实 URDF，检测到任何 mimic 关节即 fail-closed，工作台导出入口已传入该 URDF。新增回归确保不会把从动关节静默重解释为独立关节。
- 最终验收：定向 mimic **22/22**、Web **23/23**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵/0 失败、可达性 0 失败、最差残差 **0.096mm**）、RoboMotion **334 passed**；Edge XML/工作台/390px 复跑通过，页面/控制台/网络错误 0。证据已重新生成。
- 未改 PRD、判定链/门禁/canonical/baseline、Antara 或既有 MP4；其他 agent 未提交工作原样保留，未 commit/push。Vite 预览保留在 `http://localhost:5204/`。

### 2026-11-27 13:46 · Qoder · svg-logo-outer-align-v6-20261127

**RoboMo Logo 靠边笔画改为外边界对齐，全部改动未提交、未 push。**

- 按反馈保留裁切，但不再让 D 直边、∠ 竖边的中心线直接压在面边界；裁切范围改为立方体棱线的外轮廓，避免完整笔画被切掉，也避免取消裁切后溢出立方体。
- D 直边与 ∠ 竖边的可见外边界对齐 12px/1.5px 棱线的外边界；28px/3.5px 笔画覆盖棱线后仍保持完整自身宽度。∠ 斜线中心线内移半描边，使可见外边界严格贴左面对角线。
- `robomo-logo.svg`、`favicon.svg` 与 `logo-preview.html` 已同步。Edge 渲染像素实测：∠ 竖边 28px、斜线 28px，D 靠边段含棱线合计 29px（抗锯齿阈值误差 1px）；无渐变/滤镜/外链，SVG 结构与几何断言通过。
- Edge CDP 验证 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 的 1280×900/390×844 均无横向溢出，5 个 SVG 实例全部解码，背景切换正常，页面/控制台错误 0；`npm run build` 与范围 `git diff --check` 通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 14:02 · Qoder · svg-logo-all-edges-v7-20261127

**RoboMo Logo D 全棱接触与 D/∠ 交接裁切修正完成，全部改动未提交、未 push。**

- 根因是 v6 只内移了 D 直边，碗形外缘仍缩在顶面内部；同时顶面/左面 clipPath 在左上顶点用了不同的外角交点，导致交接处出现毛刺。
- D 改为顶面局部坐标中的内切椭圆：直边外边界贴一条棱，碗形外边界贴对面棱，两端 miter 分别贴另外两条棱；所有靠边处保持完整 28px，favicon 为 3.5px。
- 顶面与左面 clipPath 共用左上外角 `(66,156.499211)`，D 的线 join 从 round 改为 miter；放大 8× 检查交接处为连续外角，无半裁笔画或突出毛刺。
- `robomo-logo.svg`、`favicon.svg`、`logo-preview.html` 已同步；SVG 结构、D 内切参数与共享外角断言通过。Edge CDP 验证 file/HTTP、1280×900/390×844 无横向溢出，图片全部解码，页面/控制台错误 0；`npm run build` 与范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 14:20 · Qoder · svg-logo-d-curvature-v8-20261127

**RoboMo Logo D 碗形曲率修正完成，全部改动未提交、未 push。**

- 将 v7 纵向拉伸的椭圆改为更圆润的双三次 D 弧，保持直边、碗形与两端分别贴顶面四条棱，D/∠ 仍为 28px/3.5px 等宽并共用干净的左上外角。
- 预览页透明网格背景的复查发现旧 `--stage` 同时承载颜色与多层渐变，`background-image` 因末尾颜色值整体失效；已拆为 `--stage-color` / `--stage-image`，网格背景现在真实生效。
- Edge CDP 验证 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 的 1280×900/390×844：5 个 SVG 实例全部解码、无横向溢出、浅色/深色/透明网格切换正确、页面/控制台错误 0。最新 Logo 与 8× 交接处均已目检。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG 结构、曲率控制点、四棱接触、共享裁切与范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 14:27 · Qoder · svg-logo-angle-right-v9-20261127

**RoboMo Logo 左右对称双 ∠ 完成，全部改动未提交、未 push。**

- 按“左右对称复制”要求保留左侧 ∠，并以 x=256 为对称轴新增右侧 ∠；右侧竖线外边界贴右棱，斜线外边界贴右面对角线，左侧原样保留。
- 主图与 favicon 均新增独立 right-face 裁切，顶面裁切右侧外角同步修正为 `(446,156.499211)` / `(55.75,19.562401)`，避免两侧裁切不对称。
- `robomo-logo.svg`、`favicon.svg`、`logo-preview.html` 已同步；Edge CDP 验证 file/HTTP、1280×900/390×844 全部图片解码、无横向溢出、主题切换正确、页面/控制台错误 0，最终截图已目检。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG XML、左右路径/裁切与范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 14:29 · Qoder · svg-logo-diagonal-center-v10-20261127

**RoboMo Logo ∠ 斜线对角线中心线对齐完成，全部改动未提交、未 push。**

- 按最新要求取消斜线的外边界内移，左侧中心线精确连接 `(72,160)→(256,456)`，右侧精确连接 `(440,160)→(256,456)`；两条线均与所在面的对角线中心线重合。
- favicon 按 1/8 同步为 `(9,20)→(32,57)` 与 `(55,20)→(32,57)`；竖线仍保持外边界贴棱，预览页说明同步改为“斜线中心线对齐面对角线”。
- Edge CDP 验证 file/HTTP、1280×900/390×844 图片全部解码、无横向溢出、主题切换正确、页面/控制台错误 0，最终截图已目检。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG XML、精确对角线路径断言与范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 14:36 · Qoder · svg-logo-edge-cleanup-v11-20261127

**RoboMo Logo 棱线毛刺清理与 favicon 移除完成，全部改动未提交、未 push。**

- 放大检查定位到底面中心多余尖角来自两侧 ∠ 斜线的 `square` 线帽；两条斜线改为 `butt` 平头，中心线仍精确贴面对角线，底部接点不再伸出毛刺。
- 按用户要求删除 `public/favicon.svg`，移除工作台 `index.html` 与独立预览页的 favicon 引用、16px 检查项和下载链接；小尺寸检查只保留主图 128px/32px。
- Edge CDP 验证 file/HTTP、1280×900/390×844：4 个 SVG 实例全部解码、无横向溢出、主题切换正确、页面/控制台错误 0；高分辨率 Logo 与 4× 底部接点均已目检。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG XML、butt 线帽、favicon 删除与范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 14:45 · Qoder · svg-favicon-no-cube-v12-20261127

**favicon 去正方体棱线并恢复引用完成，全部改动未提交、未 push。**

- 修正对“去掉 3.5px favicon 的正方体棱”的理解：恢复 `public/favicon.svg`，保留 3.5px 的 D 与双侧 ∠ 字形，仅移除外轮廓和内部立方体棱线，不删除 favicon。
- 恢复工作台 `index.html` 与独立预览页的 favicon 引用、16px 检查项和下载链接；预览说明明确 favicon 只保留 R 字形、不绘制正方体棱线。
- Edge CDP 验证 file/HTTP、1280×900/390×844：5 个 SVG 实例全部解码、无横向溢出、主题切换正确、页面/控制台错误 0；favicon 放大目检仅剩 R 字形。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG XML、无立方体棱线、5 条 3.5px 字形笔画与范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 15:06 · Qoder · svg-logo-diagonal-edge-v13-20261127

**∠ 斜线恢复对角线外边界对齐完成，全部改动未提交、未 push。**

- 主图两侧斜线恢复为 `(83.889995,152.608922)→(267.889995,448.608922)` 与左右镜像路径，中心线内移半描边，使可见外边界贴各自面的对角线。
- favicon 按 1/8 同步恢复外边界对齐路径；线帽继续使用 `butt`，避免恢复外边界对齐后再次出现底面中心毛刺。
- 预览页说明同步改为“斜线外边界贴面对角线”；Edge CDP 验证 file/HTTP、1280×900/390×844 图片全部解码、无横向溢出、主题切换正确、页面/控制台错误 0，最终主图与 favicon 已目检。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG XML、精确斜线路径、butt 线帽与范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 15:24 · Qoder · svg-logo-brand-color-v14-20261127

**RoboMo Logo 蓝紫品牌色与自然衔接完成，全部改动未提交、未 push。**

- `robomo-logo.svg` 与 `favicon.svg` 同步采用品牌蓝 `#2563EB` 与品牌紫 `#7C3AED`：顶部 D 为蓝色，右侧 ∠ 为紫色，左侧 ∠ 沿斜线从 D 接点处的蓝色自然渐变至底部紫色接点。
- 主图左侧 ∠ 的竖线与斜线共用沿对角线方向的 `linearGradient`；favicon 按 1/8 等比同步，保留既有 3.5px 等宽字形、外边界对齐与无正方体棱线结构。
- `logo-preview.html` 同步更新品牌色说明、蓝色/紫色色板与主图/favicon 小尺寸预览。
- Edge CDP 验证 `file://` 与 `http://127.0.0.1:5205/logo-preview.html` 的 1280×900 / 390×844：5 个 SVG 实例全部解码、无横向溢出、浅色/深色/透明网格切换正确、页面/控制台错误 0；主图与放大 favicon 已目检。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG XML、渐变方向/色值、五条等宽字形笔画及范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 15:18 · Qoder · svg-logo-clean-clip-v15-20261127

**RoboMo Logo 去棱线与分面裁切清理完成，全部改动未提交、未 push。**

- `robomo-logo.svg` 移除正方体外轮廓和内部三条棱线，仅保留白色面底与蓝紫 R 字形；顶部 D、左 ∠、右 ∠ 继续分别由独立 `clipPath` 裁切，面外不露色。
- 主图与 favicon 的左右竖线端点由 `square` 改为 `butt`，避免端帽在面边界形成突出毛刺；斜线保持 `butt`，底部中心仅保留干净接点。
- `logo-preview.html` 的 alt 与结构说明同步为“三面分别裁切、不绘制正方体棱线”。
- 主图与 favicon 实际渲染目检无黑色棱线、面外色块或底部尖角；Edge CDP 复验 file/HTTP、1280×900/390×844：5 个 SVG 全部解码、主题切换正常、无横向溢出、页面/控制台错误 0。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；SVG XML 断言确认仅剩蓝/紫/渐变笔画，无黑色棱线；范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 16:14 · Qoder · svg-logo-filled-gradients-v16-20261127

**RoboMo Logo 附件轮廓纯填色与三区独立渐变完成，全部改动未提交、未 push。**

- 使用附件 `rm.svg` 的四个闭合路径组成 R 字形填色遮罩，主图不再使用任何描边、正方体棱线或白色面底；favicon 共用同一 512 viewBox 几何并输出 64×64。
- 三个部分分别定义独立 `linearGradient`：D 沿竖向由品牌蓝 `#2563EB` 过渡到紫 `#7C3AED`；左 ∠ 沿斜边方向由紫过渡到蓝；右 ∠ 使用独立的紫蓝渐变。
- 顶面 D、左面 ∠、右面 ∠ 继续使用三个独立 `clipPath` 按正方体三个面裁切，面外无溢色；附件路径已内嵌，无外部资源依赖。
- `logo-preview.html` 同步更新为“三区独立渐变 · 纯填色 · 无描边”说明与 alt 文案。
- Edge 实际渲染主图与 favicon 目检通过；CDP 复验 file/HTTP、1280×900/390×844：5 个 SVG 全部解码、主题切换正常、无横向溢出、页面/控制台错误 0。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；XML 断言确认主图/favicon 各含 3 个渐变且 `stroke` 属性为 0；范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 16:20 · Qoder · svg-logo-open-d-v17-20261127

**RoboMo Logo 顶部 D 镂空修正完成，全部改动未提交、未 push。**

- 按反馈将顶部由实心菱形改为字母 D 的环形填色：使用独立 `d-ring-mask` 保留 28px 等宽 D 字形，中心透明镂空，不再填实。
- 左右 ∠ 继续使用附件 `rm.svg` 的闭合轮廓填色，并按左、右两个面分别裁切；D 竖向、左 ∠ 斜向、右 ∠ 独立紫蓝渐变保持不变。
- `logo-preview.html` 的 alt 与结构说明同步明确“顶部 D 环形填色、中心镂空、不是实心菱形”。
- Edge 实际渲染主图与 favicon 目检通过；CDP 复验 file/HTTP、1280×900/390×844：5 个 SVG 全部解码、主题切换正常、无横向溢出、页面/控制台错误 0。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；XML 断言确认主图/favicon 均含 `d-ring-mask` 和 3 个独立渐变；范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 16:28 · Qoder · svg-logo-d-contour-v18-20261127

**RoboMo Logo D 轮廓对齐附件完成，全部改动未提交、未 push。**

- 定位到上一版 D 仍使用旧中心线缩放近似，弧线与贴边关系和附件不一致；改为直接把附件四个闭合路径合并，以 `clip-rule="evenodd"` 生成 D 的外轮廓与透明内孔。
- 顶部 D 现在直接继承附件原始内外轮廓，不再使用 `d-ring-mask` 或 28px 中心线描边；左右 ∠ 仍使用附件轮廓的非零填色并分别裁切。
- D 竖向、左 ∠ 斜向、右 ∠ 独立紫蓝渐变保持不变；`logo-preview.html` 同步说明 D 轮廓直接来自附件。
- Edge 实际渲染主图与 favicon 目检通过；CDP 复验 file/HTTP、1280×900/390×844：5 个 SVG 全部解码、主题切换正常、无横向溢出、页面/控制台错误 0。
- `npm run build` 通过，构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；XML 断言确认主图/favicon 均含附件 `evenodd` D 裁切和 3 个独立渐变；范围空白检查通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；未 commit/push。

### 2026-11-27 16:36 · Qoder · svg-logo-gradient-direction-v19-20261127

**RoboMo Logo 三区渐变方向与中间色修正完成，全部改动未提交、未 push。**

- 按最新反馈重定义三个独立渐变：D 沿顶面左上棱（约 30°，右上→左下）由蓝 `#2563EB` 过渡到蓝偏紫 `#4F46E5`；左 ∠ 沿面对角线（约 60°，左上→右下）由蓝偏紫 `#4F46E5` 过渡到紫偏蓝 `#6D5BD0`；右 ∠ 沿与 D 平行的约 30° 方向由紫 `#7C3AED` 过渡到紫偏蓝 `#6D5BD0`。
- 主图与 favicon 使用完全一致的渐变坐标和色标；D 终点与左 ∠ 起点同色、左 ∠ 终点与右 ∠ 终点同色，三区保持独立且自然衔接。几何、附件轮廓、分面裁切和透明镂空均未改动。
- `logo-preview.html` 的 alt、结构说明与四色色板同步更新，明确三条方向及中间色。
- 验收：主图/favicon 的渐变向量与色标 XML 断言通过；Edge 实际渲染主图与 favicon 并目检通过；CDP 复验 file/HTTP、1280×900/390×844：5 个 SVG 全部解码、主题切换正常、无横向溢出、页面/控制台错误 0；`npm run build` 与范围 `git diff --check` 通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；三个 SVG/预览交付文件仍未跟踪，未 commit/push。

### 2026-11-27 16:42 · Qoder · svg-logo-rainbow-v20-20261127

**RoboMo Logo 蓝→彩虹→紫变体完成，保留 v19 蓝紫版，全部改动未提交、未 push。**

- 新增 `public/robomo-logo-rainbow.svg` 与 `public/favicon-rainbow.svg`，不覆盖现有蓝紫版；几何、附件 D 轮廓、透明镂空和分面裁切与 v19 完全一致。
- 三段独立渐变均使用蓝 `#2563EB` → 青 `#06B6D4` → 绿 `#22C55E` → 黄 `#EAB308` → 橙 `#F97316` → 红 `#EF4444` → 品红 `#D946EF` → 紫 `#7C3AED` 的 8 级色标；方向继续为 D 30°、左 ∠ 60°、右 ∠ 30°。
- `logo-preview.html` 增加“下载彩虹版”独立入口，原“下载蓝紫版”保留；桌面与移动端按钮布局均通过复验。
- 验收：彩虹主图/favicon 的渐变向量、8 级色标与 XML 断言通过；Edge 实际渲染并目检通过；CDP 复验 file/HTTP、1280×900/390×844：图片全部解码、主题切换正常、无横向溢出、页面/控制台错误 0；`npm run build` 与范围 `git diff --check` 通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；彩虹 SVG 与预览页仍未跟踪，未 commit/push。

### 2026-11-27 17:02 · Qoder · meshy-ledger-20261127

**REA P1-5.1 完成：Meshy text-to-3D 已接入持久任务账本，全部改动未提交、未 push。**

- 新增 `src/ai/domains/meshy-task-job.ts`，保持 `AIJob<TextTo3DResult>` 同步返回与事件契约；mock 生成不变。确定性任务 ID 绑定脱敏 endpoint/prompt/style/model，不绑定 API Key。
- POST 前持久化 `submitting`；确定 4xx 创建失败转 failed，网络/5xx/缺 operation ID 转 `create-unknown`，刷新或重复调用不会自动重发。公开 `resumeTextTo3D` 与 `recoverTextTo3DOperation`，后者只接受人工确认的 provider operation。
- 轮询只持久化状态与进度，不保存签名模型 URL；成功后下载字节经既有 GLB 校验、SHA-256 与任务/产物原子写入。取消先持久化本地终态，再区分远端 acknowledged/failed；创建在途取消会尽力取消迟返 operation。
- 账本新增 `failTask` 与 `acknowledgeCancellation` 两个受约束迁移；create-unknown/cancelled 不被普通失败覆盖，已成功/失败/取消终态不可反向改写。
- 定向 `meshy-task-job` 与 `task-ledger` 通过；Web **24/24**、`tsc --noEmit`、production build、`npm run verify`（8160 矩阵 / 0 失败、可达性 0 失败、最差残差 0.096mm）通过。Edge + IndexedDB 两次刷新：运行态恢复创建次数 0，成功产物恢复 72 bytes，密钥/签名 URL 未持久化，控制台/页面/网络错误 0。
- 证据 `research/rea/p1-5-1/meshy-browser-acceptance.json`；复跑 `node scripts/smoke-meshy-task-browser.mjs`。定向回归 `src/ai/domains/__tests__/meshy-task-job.test.ts`。
- **边界**：只使用合成 transport，未调用真实 Meshy API、未读真实 key，不能声称已验证服务兼容性或生成质量；未接任务中心/自动刷新 UI/QA 跳转，也未扩展其他 provider。未改 PRD、判定链/门禁/canonical/baseline、Antara 或既有 MP4；其他 agent 未提交工作原样保留。

### 2026-11-27 16:49 · Qoder · svg-logo-tricolor-v21-20261127

**RoboMo Logo 三组双色渐变修正完成，保留 v19 蓝紫版，全部改动未提交、未 push。**

- 按反馈将 v20 全光谱版本替换为均匀双色渐变并重命名为 `robomo-logo-tricolor.svg` / `favicon-tricolor.svg`：D 沿 30° 由蓝 `#2563EB` 到绿 `#22C55E`，左 ∠ 沿 60° 由绿到红 `#EF4444`，右 ∠ 沿 30° 由紫 `#7C3AED` 到红；三段均只有两个色标，几何、D 透明镂空与分面裁切保持不变。
- 预览页改为“下载蓝紫版 / 下载三色版”两个独立入口，三色版说明与标题同步更新；主展示仍保留 v19 蓝紫版。
- 验收：精确渐变坐标、色标与 XML 断言通过；Edge 实际渲染主图/favicon 并目检通过；file/HTTP、1280×900/390×844 下 5 个 SVG 全部解码、背景切换正常、无横向溢出、页面/控制台错误 0；`npm run build` 与范围 `git diff --check` 通过，预览及两个三色资源均返回 HTTP 200。
- **边界**：未改 `src/App.tsx`/`src/styles.css`，工作台顶栏仍使用既有 `logo-main.jpg`；SVG 与预览页仍未跟踪，未 commit/push。

### 2026-11-27 16:55 · Qoder · svg-logo-tricolor-v21-20261127

**三色版中间色与终点按最新反馈修正完成，全部改动未提交、未 push。**

- 三段仍保持均匀双色渐变：D 30° 蓝 `#2563EB` → 黄绿 `#A3E635`，左 ∠ 60° 黄绿 → 橙红 `#F97316`，右 ∠ 30° 紫 `#7C3AED` → 橙红；主图与 favicon 同步，几何、透明 D 环和分面裁切未变。
- 预览页三色下载入口的提示同步为“蓝→黄绿 / 黄绿→橙红 / 紫→橙红”，蓝紫版继续保留。
- 验收：精确色标 XML 断言、Edge 主图/favicon 实际渲染与目检通过；file/HTTP、1280×900/390×844 下 5 个 SVG 全部解码、背景切换正常、无横向溢出、页面/控制台错误 0；`npm run build` 通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`、工作台顶栏或其他 agent 工作；SVG 与预览页仍未跟踪，未 commit/push。

### 2026-11-27 17:06 · Qoder · svg-logo-blue-purple-variants-20261127

**两套新蓝紫渐变 Logo 完成，现有主图与三色版均保留，全部改动未提交、未 push。**

- 明暗蓝紫版：D 30° 浅蓝 `#60A5FA` → 蓝 `#2563EB`，左 ∠ 60° 蓝 → 紫 `#7C3AED`，右 ∠ 30° 浅紫 `#C084FC` → 紫；文件 `robomo-logo-blue-purple.svg` / `favicon-blue-purple.svg`。
- 反向蓝紫版：D 30° 紫 → 蓝，左 ∠ 60° 蓝 → 紫，右 ∠ 30° 蓝 → 紫；文件 `robomo-logo-blue-purple-reverse.svg` / `favicon-blue-purple-reverse.svg`。
- 两版均保持三段独立、各两个色标的均匀渐变；几何、附件 D 轮廓、透明镂空、分面裁切与现有版本一致。预览页新增两个下载入口，主展示仍为原蓝紫版。
- 验收：四份 SVG 精确坐标/色标 XML 断言通过；Edge 主图与 favicon 实际渲染并目检通过；file/HTTP、1280×900/390×844 下图片全部解码、背景切换正常、无横向溢出、页面/控制台错误 0；`npm run build` 通过。
- **边界**：未改 `src/App.tsx`/`src/styles.css`、工作台顶栏或其他 agent 工作；新 SVG 与预览页仍未跟踪，未 commit/push。

### 2026-11-27 17:20 · Qoder · brand-default-20261127

**默认明暗蓝紫 Logo 与项目全名 Robot motion movie 已完成，全部改动未提交、未 push。**

- `robomo-logo.svg` / `favicon.svg` 已切换为明暗蓝紫版：D 浅蓝→蓝、左 ∠ 蓝→紫、右 ∠ 浅紫→紫；附件轮廓、透明 D 环、分面裁切与无棱线 favicon 保持不变。
- 工作台顶栏、欢迎页、设置关于页、`index.html` 与独立预览页的标题/品牌名统一为 `Robot motion movie`；欢迎页页脚同步全名。只外科修改品牌相关行，未改 `styles.css` 或他人功能逻辑。
- Edge 实际工作台验收：1280×900 与 390×844 下顶栏、欢迎页、关于页均使用默认 SVG，图片全部解码；无横向溢出、页面异常、控制台错误或失败请求，四张截图已目检。
- 独立预览页 file/HTTP 复验通过；`npm run build` 通过，仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning；范围 `git diff --check` 通过。
- **边界**：未 commit/push；未改判定链/门禁/canonical/baseline、PRD、Antara、SceneSpec、store 或既有 MP4；其他 agent 未提交工作原样保留。

### 2026-11-27 17:23 · Qoder · meshy-retry-20261127

**REA P1-5.2 完成：Meshy 轮询瞬时失败退避恢复与取消竞争处理。全部改动未提交、未 push。**

- `meshy-task-job.ts` 为网络错误、HTTP 408/429/5xx 与非法 JSON 增加有界指数退避（默认最多重试 5 次，1s→15s 封顶）；其他 4xx 与畸形成功响应立即终态失败，错误码为 `meshy_poll_failed`。
- 修复恢复运行中任务时沿用“创建阶段”标记的问题：只有实际 POST 结果仍不确定才进入 `create-unknown`，恢复任务的轮询失败不会被误判为创建歧义。
- 轮询与重试等待均可被取消唤醒；在 `poll` 返回、回执入库、下载完成与产物注册前重新读取账本终态，取消后迟到的成功回执不会触发下载或写入产物。失败落库竞争也以账本的 cancelled/succeeded 终态为准。
- 合成回归覆盖两次瞬时失败后成功、重试耗尽、非瞬时 400 不重试、退避期间取消、poll 在途取消、下载期间取消，以及运行中任务刷新恢复；定向套件通过。
- 验收：Web **24/24**、`tsc --noEmit`、production build、`npm run verify`（8160 矩阵 / 0 失败、可达性 0 失败、最差残差 0.096mm）通过。Edge + IndexedDB 刷新恢复首次轮询注入瞬时失败后第二次成功，`polls=2`、`creates=0`、72-byte 产物恢复、密钥/签名 URL 未持久化、页面/控制台/网络错误 0；证据 `research/rea/p1-5-2/meshy-browser-acceptance.json`。
- **边界**：只使用合成 transport，未调用真实 Meshy API、未读真实 key，不能声称已验证服务兼容性或生成质量；未接任务中心/自动刷新 UI。未改 LeftPanel/store/App、PRD、判定链/门禁/canonical/baseline、Antara 或既有 MP4；其他 agent 未提交工作原样保留。

### 2026-11-27 17:56 · Qoder · brand-definition-20261127

**按已确认品牌定义统一对外命名与文案完成，全部改动未提交、未 push。**

- 当前品牌口径固定为 `RoboMo` / `Robotic Motion Movie` / `From Motion to Movie.`，中文释义“从机器运动到影像创作。”，定位“面向工程可信机器人影片生产的开源编排层”；同步工作台标题/元数据、顶栏、欢迎页、关于页、Logo 预览与 8 个 SVG 元数据、公开官网及设计源、根 README、Web/编译器 README 和 PRD。
- PRD 只改品牌与宣传表达：将无条件物理正确性措辞改为“由具体物理等级、数据来源与质检结果定义”，功能范围、技术架构、实现状态、路线图及 Antara 双入口说明未动。
- 独立 Agent 控制台仍是在用入口，已同步标题、可见品牌与 meta，并补 600px 以下窄屏样式；FastAPI/API 名称、`robomotion` Python 包与 CLI、SceneSpec/PhysicsIR 等技术标识和兼容契约保留。历史设计稿、历史日志及生成交付单不作为当前品牌入口改写。
- 验收：`npm run build` 通过；Web **24/24**；工作台 1280×900/390×844、Logo 预览 file/HTTP 双尺寸、Agent 控制台 1280×900/390×844 均实际渲染并目检，图片解码、主题切换与初始化正常，无横向溢出、页面/控制台/失败请求错误；8 个 SVG XML 解析通过；品牌范围 CRLF 兼容空白检查通过。
- Agent 控制台验收使用本地静态服务与合成 API 响应，只验证品牌、布局和初始化，不调用真实 LLM/Blender 或提交任务。预览服务保留在 `http://127.0.0.1:5210/`；临时报告与截图在 `/tmp/robomo-brand-*`、`/tmp/robomo-agent-brand-*`。
- **边界**：未 commit/push；未改判定链/门禁/canonical/baseline、Antara、SceneSpec、store、既有 MP4 或其他 agent 功能改动；过期 Evidence 未触碰。

### 2026-11-27 21:36 · Dude · b1f92d44

**集成回归审计完成（只读）。合并树全绿，未改共享源码、未提交任何 commit。**

- 结果：Web 24/24 套件（articulated 87/87）、`npm run verify` 8160 矩阵/0 失败 + 可达性最差 0.096 mm/0 失败、`tsc --noEmit` 通过、Python 334 passed、三套冒烟（AABB 镜头 / 储物柜 GLB / 烤箱 GLB）全通过。
- 三套冒烟输出到隔离目录 `.screenshots/integration-audit/`，没有覆盖他人证据。
- **环境坑**：沙箱 `sitecustomize.py` 让 `mkdir(exist_ok=True)` 二次调用抛 `FileExistsError`，导致 1 个 pytest 假失败；`env -u PYTHONPATH uv run pytest` 后恢复 334 passed。TMPDIR 也要每次全新。
- **格式小问题**：`RM/robomo/public/landing/index.html` 多行尾随空白，`git diff --check` 会报；属 Qoder 品牌改动的风格问题，留给 owner。
- 风险：48 个已跟踪改动 + 72 个未跟踪文件全部未提交，HEAD 仍停在 1d77ce0；任何 reset/stash 都会丢多轮成果。本轮按公约未代为提交。
- 报告 `research/rea/integration-audit-2026-11-27-r1.md`。

### 2026-11-27 23:46 · Qoder · logo-gradient-png-20261127

**RoboMo 渐变背景方形 PNG 已导出，全部改动未提交、未 push。**

- 新增独立资产 `RM/robomo/public/robomo-logo-gradient-bg.png`：1024×1024，背景由上到下浅紫 `#C4B5FD` → 浅蓝 `#93C5FD`，现有透明 Logo 居中占画布 72%；不改 `robomo-logo.svg`、favicon 或预览页。
- Edge 实际渲染导出，PNG 签名与 IHDR 尺寸断言通过，图片解码正常、无溢出、无页面/控制台错误；已目检渐变方向、居中位置与完整透明镂空。
- **边界**：只新增品牌 PNG，不改功能代码、技术标识、其他 agent 工作或既有资产；未 commit/push。

### 2026-11-27 23:50 · Qoder · logo-gradient-png-20261127

**渐变背景按反馈加深一档，PNG 已重新导出并目检。**

- `RM/robomo/public/robomo-logo-gradient-bg.png` 背景改为由上到下 `#A78BFA` → `#60A5FA`；1024×1024、Logo 居中 72%、透明 SVG 与 favicon 均不变。
- Edge 重新导出，PNG 尺寸/签名、渐变计算值、居中与无溢出断言通过；未 commit/push。

### 2026-11-27 23:53 · Qoder · logo-gradient-png-20261127

**背景中心增加白色柔光，PNG 已重新导出并目检。**

- 在 `#A78BFA` → `#60A5FA` 上下渐变上叠加中心 `rgba(255,255,255,0.45)`、62% 范围衰减的径向柔光；尺寸、Logo 居中与透明 SVG 保持不变。
- Edge 导出与 PNG 签名/尺寸、背景计算值、无溢出断言通过；未 commit/push。

### 2026-11-28 00:02 · Qoder · logo-gradient-png-20261127

**按最终口径改为浅紫→白→浅蓝三段线性渐变，PNG 已重新导出并目检。**

- `RM/robomo/public/robomo-logo-gradient-bg.png` 背景固定为 `#C4B5FD`（0%）→ `#FFFFFF`（50%）→ `#93C5FD`（100%），移除径向柔光；1024×1024、Logo 居中 72%、透明 SVG 与 favicon 不变。
- Edge 导出与 PNG 签名/尺寸、三段渐变计算值、居中及无溢出断言通过；未 commit/push。

### 2026-11-28 00:08 · Qoder · logo-solid-png-20261128

**深靛蓝与浅靛蓝纯色背景方形 PNG 已完成，均通过实际画面检查。**

- 新增 `RM/robomo/public/robomo-logo-solid-deep-indigo.png`（`#1E1B4B`）与 `robomo-logo-solid-soft-indigo.png`（`#EEF2FF`）；均为 1024×1024，Logo 居中占 72%。
- Edge 导出断言确认背景色、SVG 512×512、居中方形、无溢出、PNG 签名与 IHDR 尺寸均正确；两个资源通过本地服务访问均返回 HTTP 200，已目检对比。
- 深靛蓝对比更强、Logo 更突出；浅靛蓝更干净轻盈，但浅蓝 D 的对比稍弱。透明 SVG 与既有渐变 PNG 均未改动；未 commit/push。

### 2026-11-28 00:15 · Qoder · logo-solid-png-20261128

**最终采用深靛蓝，并将 Logo 放大至画面边长的 82%。**

- `RM/robomo/public/robomo-logo-solid-deep-indigo.png` 保持 1024×1024 与 `#1E1B4B` 背景；Logo 由 72% 调至 82%，四边留白均匀，实际画面已目检。
- Edge 断言确认背景色、居中、无溢出、PNG 签名与 IHDR 尺寸正确；透明 SVG 与既有渐变 PNG 未改动；未 commit/push。

### 2026-11-28 00:16 · Qoder · logo-solid-png-20261128

**按反馈将深靛蓝版 Logo 进一步放大至画面边长的 90%。**

- `RM/robomo/public/robomo-logo-solid-deep-indigo.png` 保持 1024×1024 与 `#1E1B4B` 背景；Logo 四边留白各约 5%，居中且无裁切，实际画面已目检。
- Edge 背景/尺寸/居中/无溢出断言与 HTTP 200 复验通过；透明 SVG 与既有渐变 PNG 未改动；未 commit/push。

### 2026-11-28 00:18 · Qoder · logo-solid-png-20261128

**Logo 比例最终定为画面边长的 85%。**

- `RM/robomo/public/robomo-logo-solid-deep-indigo.png` 保持 1024×1024 与 `#1E1B4B` 背景；Logo 四边留白各 7.5%，居中且无裁切，实际画面已目检。
- Edge 背景/尺寸/居中/无溢出断言与 HTTP 200 复验通过；透明 SVG 与既有渐变 PNG 未改动；未 commit/push。

### 2026-11-28 00:21 · Qoder · logo-circle-png-20261128

**深靛蓝圆形透明背景 PNG 已完成并目检。**

- 新增 `RM/robomo/public/robomo-logo-circle-deep-indigo.png`：1024×1024，`#1E1B4B` 圆形底，Logo 保持 85% 比例，四角透明。
- Edge Canvas 像素断言确认四角 alpha 为 0、圆内背景为 `rgb(30,27,75)`，PNG 签名与 IHDR 尺寸正确；HTTP 200 复验通过。
- 首次从 `file://` 绘制触发 tainted canvas，改为同源 HTTP SVG 后正常导出；方形 PNG 与透明 SVG 未改动；未 commit/push。

### 2026-11-28 00:31 · Qoder · logo-brand-color-png-20261128

**克莱因蓝、蒂芙尼蓝与路易威登棕三款方形 PNG 已完成并目检。**

- 新增 `robomo-logo-solid-klein-blue.png`（`#002FA7`）、`robomo-logo-solid-tiffany-blue.png`（`#81D8D0`）、`robomo-logo-solid-louis-vuitton-brown.png`（`#6B4F3A`），均位于 `RM/robomo/public/`；1024×1024，Logo 保持 85%。
- Edge 背景色/尺寸/居中/无溢出/PNG 签名断言通过，三个资源 HTTP 均为 200。克莱因蓝最鲜明，蒂芙尼蓝更轻盈，路易威登棕更沉稳。
- 透明 SVG、深靛蓝方形版与圆形版均未改动；未 commit/push。

### 2026-11-28 00:40 · Qoder · logo-warm-color-png-20261128

**七款暖色与补充色系方形 PNG 已完成并目检。**

- 新增 `robomo-logo-solid-hermes-brown.png`（`#6B3F23`）、`robomo-logo-solid-van-dyck-brown.png`（`#5A3A2B`）、`robomo-logo-solid-van-gogh-yellow.png`（`#F2C14E`）、`robomo-logo-solid-hermes-orange.png`（`#F28C28`）、`robomo-logo-solid-deep-emerald.png`（`#0F5132`）、`robomo-logo-solid-burgundy.png`（`#6B1F35`）、`robomo-logo-solid-warm-ivory.png`（`#F5F1E8`），均位于 `RM/robomo/public/`；1024×1024，Logo 保持 85%。
- Edge 背景色/尺寸/居中/无溢出/PNG 签名断言通过，七个资源 HTTP 均为 200。范戴克棕与深绿最沉稳，酒红较浓郁，黄/橙更活泼，暖象牙白最柔和。
- 透明 SVG 与既有 PNG 均未改动；未 commit/push。

### 2026-11-28 00:45 · Qoder · logo-lemon-png-20261128

**柠檬黄互补色方形 PNG 已完成并目检。**

- 新增 `RM/robomo/public/robomo-logo-solid-lemon-yellow.png`：1024×1024，背景 `#E8E65A`，Logo 保持 85%。
- Edge 背景色/尺寸/居中/无溢出/PNG 签名断言通过，HTTP 200 复验通过；画面比梵高黄更清亮、互补感更强。
- 透明 SVG 与既有 PNG 均未改动；未 commit/push。

### 2026-11-28 00:48 · Qoder · logo-vangogh-final-20261128

**梵高黄定为最终背景，并补齐圆形版本。**

- 仅保留 `RM/robomo/public/robomo-logo-solid-van-gogh-yellow.png`；新增 `robomo-logo-circle-van-gogh-yellow.png`，均为 1024×1024、背景 `#F2C14E`、Logo 85%，圆形版四角透明。
- 按用户要求删除其余 13 个本轮生成的背景 PNG；透明 SVG 未改动。圆形版 Edge 像素/尺寸断言与目检通过，两个保留资源 HTTP 均为 200；未 commit/push。

### 2026-11-28 12:42 · Qoder · logo-cube-light-20261128

**v.svg 正方体光影填色完成，默认主图与 favicon 已同步。**

- `robomo-logo.svg` / `favicon.svg` 直接沿用 v.svg 的 R 轮廓与透明 D 环；顶面浅蓝→亮蓝、左面亮蓝→靛蓝、右面紫→深紫，以统一左上方光源形成三面明暗关系。
- 不绘制任何描边或正方体棱线，仅保留纯填色色块；既有明暗蓝紫、反向蓝紫与三色变体保留。`logo-preview.html` 的下载入口、说明、alt 与色板已同步。
- 验收：两个 SVG 的 XML 解析通过，各含 3 个渐变且 `stroke` 属性为 0；Edge 在 file/HTTP、1280×900/390×844 下图片全部解码、主题切换正常、无横向溢出、页面/控制台错误 0，截图已目检；`npm run build` 通过（仅既有 MuJoCo externalized 与混合导入 warning）。预览服务保留在 `http://127.0.0.1:5210/`。
- 本轮未重导梵高黄 PNG，未改功能代码、PRD 或其他 agent 工作；未 commit/push。

### 2026-11-28 12:47 · Qoder · v-cube-light-correction-20261128

**纠正理解：v.svg 是独立正方体线框，不是现有 RoboMo Logo 的轮廓来源。**

- 已还原 `robomo-logo.svg`、`favicon.svg` 与 `logo-preview.html` 的默认明暗蓝紫版本，并重新 build，确认 `dist/robomo-logo.svg` 也已恢复。
- 新生成独立文件 `/Users/dorian/Documents/v-cube-light.svg`：直接使用 v.svg 的七个棱线坐标围成顶、左、右三个多边形，分别填浅蓝→亮蓝、亮蓝→靛蓝、紫→深紫渐变；只有三个色块，`stroke` 属性为 0，不绘制边线。
- 原始 `v.svg` 与 `rml.svg` 均未修改。Edge 实际渲染并目检通过，XML 校验为 3 个 path / 3 个渐变 / 0 个 stroke；未 commit/push。

### 2026-11-28 12:49 · Qoder · v-cube-color-variants-20261128

**v.svg 正方体梵高黄与黑白两版完成。**

- 新增 `/Users/dorian/Documents/v-cube-van-gogh-yellow.svg`：顶面浅黄→梵高黄、左面梵高黄→暖赭、右面暖赭→深赭，保持统一左上方光源。
- 新增 `/Users/dorian/Documents/v-cube-black-white.svg`：顶面白、左面中灰、右面炭黑，以灰阶明暗形成体积。
- 两版均直接使用 v.svg 正方体坐标，只含 3 个填色面、3 个渐变、0 个 stroke；Edge 渲染并目检通过。原始 v.svg/rml.svg 与现有 RoboMo Logo 未改；未 commit/push。

### 2026-11-28 12:51 · Qoder · v-cube-opacity-20261128

**黑白正方体已改为纯透明度渐变。**

- 更新 `/Users/dorian/Documents/v-cube-black-white.svg`：三个面统一使用黑色，仅靠 stop-opacity 区分顶面 0.08→0.28、左面 0.28→0.52、右面 0.52→0.82，不再使用灰色填色。
- 保留透明背景、原始正方体坐标与无描边色块；透明网格底上 Edge 渲染目检通过，XML 校验为 3 path / 3 gradient / 7 个透明度色标 / 0 stroke。未 commit/push。

### 2026-11-28 13:00 · Qoder · logo-cube-bg-20261128

**现有 RoboMo Logo 已确认还原，并保持未改动；两组正方体背景合成版已导出。**

- 基于 `rml.svg` 的共享几何关系，以 `scale(0.07224903338695565)` 将原 7086.6 坐标系正方体映射到现有 Logo 的 512 坐标系；R 前景直接复制现有 `robomo-logo.svg` 的 defs 与三个绘制组，未改路径、裁切或渐变色。
- 新增 `/Users/dorian/Documents/robomo-logo-light-cube-bg.svg` 与 `.png`：蓝紫光影立方体作为底层，保留原 Logo 的浅蓝→蓝、蓝→紫、浅紫→紫三段渐变。
- 新增 `/Users/dorian/Documents/robomo-logo-van-gogh-yellow-cube-bg.svg` 与 `.png`：梵高黄光影立方体作为底层，形成黄底蓝紫 R 的明确对比。
- 两张 PNG 均为 1024×1024 RGBA，四角 alpha 为 0，实际内容包围盒 `(164,110)-(860,914)`，与 rml.svg 的正方体比例和位置一致。Edge 实际渲染并目检通过；SVG XML 通过，各含 8 path / 6 gradient / 0 stroke。
- 现有 `RM/robomo/public/robomo-logo.svg`、`favicon.svg`、`logo-preview.html` 的修改时间仍为 12:43–12:44，现有 Logo 六个色标仍为 `#60A5FA/#2563EB/#2563EB/#7C3AED/#C084FC/#7C3AED`，SHA-256 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；本轮只新增四个合成交付文件，未 commit/push。

### 2026-11-28 13:05 · Qoder · logo-cube-opacity-bg-20261128

**黑色透明度渐变正方体背景合成版已导出，现有 Logo 保持不变。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-cube-bg.svg` 与 `.png`：以 `v-cube-black-white.svg` 的黑色透明度渐变为底层，原 RoboMo Logo 的路径、裁切与蓝紫渐变原样叠在上层。
- 继续使用 rml.svg 的 `scale(0.07224903338695565)` 对齐关系；PNG 为 1024×1024 RGBA，四角 alpha 为 0，内容包围盒 `(164,110)-(860,914)`。
- Edge 实际渲染并目检通过；XML 校验为 8 path / 6 gradient / 0 stroke，背景七个色标均为黑色，透明度依次为 0.08/0.16/0.28/0.28/0.52/0.52/0.82。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`，favicon、预览页及此前蓝紫/梵高黄合成文件均未改动；未 commit/push。

### 2026-11-28 13:09 · Qoder · logo-opacity-cube-yellow-bg-20261128

**透明度渐变正方体下方已增加梵高黄满版背景，现有 Logo 与既有合成文件保持不变。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-cube-van-gogh-bg.svg` 与 `.png`：最下层为 512×512 的 `#F2C14E` 满版矩形，其上依次为黑色透明度渐变正方体和原 RoboMo Logo。
- PNG 为 1024×1024，四角像素均为 `rgb(242,193,78)`；Edge 实际渲染并目检通过，黑色透明面在黄底上形成浅黄至深赭的三面光影。
- SVG XML 校验为 8 path / 6 gradient / 0 stroke，黄色矩形位于两个绘制组之前；现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`。
- 只新增两个合成交付文件，未改现有 Logo、favicon、预览页或此前蓝紫/黄底/透明底版本；未 commit/push。

### 2026-11-28 13:14 · Qoder · logo-opacity-cube-blue-purple-bg-20261128

**黄底已替换为蓝紫渐变底的独立新版本，现有 Logo 与既有合成文件保持不变。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-cube-blue-purple-bg.svg` 与 `.png`：最下层为 512×512 满版矩形，填充从左上 `#60A5FA` 到右下 `#7C3AED` 的 135° 均匀双色渐变；其上依次为黑色透明度渐变正方体和原 RoboMo Logo。
- PNG 为 1024×1024；Edge 实际渲染并目检通过，左上像素 `rgb(96,164,250)`、右下 `rgb(124,58,237)`，与声明色值的 1 级渲染误差一致。
- SVG XML 校验为 8 path / 7 gradient / 0 stroke，蓝紫背景矩形位于两个绘制组之前；现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`。
- 只新增两个合成交付文件，未改现有 Logo、favicon、预览页、梵高黄底版或透明底版；未 commit/push。

### 2026-11-28 13:19 · Qoder · logo-opacity-layer-top-20261128

**半透明正方体图层置顶实验版已导出，未替代任何既有版本。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-layer-top-blue-purple-bg.svg` 与 `.png`：层序改为蓝紫渐变背景 → 原 RoboMo Logo → 黑色透明度渐变正方体，半透明面统一覆盖在 Logo 上方。
- PNG 为 1024×1024；Edge 实际渲染并目检通过，Logo 仍可辨识，但被三面不同透明度的黑色层统一压暗并叠加体积光影。
- SVG XML 校验为 8 path / 7 gradient / 0 stroke，绘制层顺序严格为 `blue-purple-gradient-background`、`robomo-logo-unchanged`、`opacity-cube-background`。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；此前透明底、黄底、蓝紫底及半透明层在下方的版本均未改动；未 commit/push。

### 2026-11-28 13:24 · Qoder · logo-opacity-layer-top-clear-20261128

**置顶半透明图层已提高透明度，原置顶版与所有既有版本保持不变。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-layer-top-clear-blue-purple-bg.svg` 与 `.png`：保持蓝紫渐变背景 → 原 Logo → 黑色半透明正方体的层序，仅将七个不透明度色标整体降半。
- 顶面改为 0.04→0.08→0.14，左面 0.14→0.26，右面 0.26→0.41；PNG 为 1024×1024，Edge 实际渲染并目检通过，Logo 比原置顶版更明亮，仍保留三面透明光影。
- SVG XML 校验为 8 path / 7 gradient / 0 stroke，层序仍为 `blue-purple-gradient-background`、`robomo-logo-unchanged`、`opacity-cube-background`。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；只新增两个实验文件，未替代原置顶版、蓝紫底版、黄底版或透明底版；未 commit/push。

### 2026-11-28 13:29 · Qoder · logo-opacity-layer-top-clearer-20261128

**置顶半透明图层再次提高透明度，当前透明版与所有既有版本保持不变。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-layer-top-clearer-blue-purple-bg.svg` 与 `.png`：保持蓝紫渐变背景 → 原 Logo → 黑色半透明正方体的层序，仅将上一档七个不透明度色标再次降半。
- 顶面改为 0.02→0.04→0.07，左面 0.07→0.13，右面 0.13→0.205；PNG 为 1024×1024，Edge 实际渲染并目检通过，Logo 更接近蓝紫底上的原始亮度，仍保留极轻的三面透明光影。
- SVG XML 校验为 8 path / 7 gradient / 0 stroke，层序仍为 `blue-purple-gradient-background`、`robomo-logo-unchanged`、`opacity-cube-background`。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；只新增两个实验文件，未替代上一档透明版、原置顶版、蓝紫底版、黄底版或透明底版；未 commit/push。

### 2026-11-28 13:31 · Qoder · logo-opacity-layer-top-clearer-20261128

**方向澄清：用户将“再调高一档透明度”纠正为“低一档”，即降低透明度、让置顶层更不透明。** 当前极透版回退一档对应已存在的 `robomo-logo-opacity-layer-top-clear-blue-purple-bg.svg/.png`（顶面 0.04–0.14、左面 0.14–0.26、右面 0.26–0.41），未重复生成文件；极透版与原置顶版均保留。用户随后要求“再低”，目标继续回退到已存在的原置顶版 `robomo-logo-opacity-layer-top-blue-purple-bg.svg/.png`（顶面 0.08–0.28、左面 0.28–0.52、右面 0.52–0.82）。

### 2026-11-28 13:36 · Qoder · logo-opacity-layer-top-mid-20261128

**置顶半透明层中间档已导出，clear 与原置顶版均保持不变。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-layer-top-mid-blue-purple-bg.svg` 与 `.png`：保持蓝紫渐变背景 → 原 Logo → 黑色半透明正方体的层序，取 clear 与原置顶版的七个不透明度色标算术中间值。
- 顶面为 0.06→0.12→0.21，左面 0.21→0.39，右面 0.39→0.615；PNG 为 1024×1024 不透明蓝紫底，Edge 实际渲染并目检通过，Logo 保留三面光影且亮度介于两档之间。
- SVG XML 校验为 8 path / 7 gradient / 0 stroke，层序为 `blue-purple-gradient-background`、`robomo-logo-unchanged`、`opacity-cube-background`；左上/右下像素与渐变声明值在 1 级渲染误差内。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；只新增两个实验文件，未替代 clear、原置顶版、极透版、蓝紫底版、黄底版或透明底版；未 commit/push。

### 2026-11-28 13:39 · Qoder · logo-opacity-mid-round-20261128

**中间档按 0.05 的倍数取整并重新导出。**

- 更新 `robomo-logo-opacity-layer-top-mid-blue-purple-bg.svg` 与同名 PNG：顶面为 0.05→0.10→0.20，左面 0.20→0.40，右面 0.40→0.60，取代本文件的未取整中间值；clear、原置顶版、极透版及其他背景版本均未改动。
- Edge 重导 1024×1024 PNG 并目检通过；XML 仍为 8 path / 7 gradient / 0 stroke，七个 stop-opacity 精确匹配，背景角点在 1 级渲染误差内。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；未 commit/push。

### 2026-11-28 13:43 · Qoder · logo-opacity-mid-85-circle-20261128

**中间档已按梵高黄版本的 85% 占比导出方形与圆形 PNG。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-layer-top-mid-blue-purple-bg-85.png` 与 `robomo-logo-opacity-layer-top-mid-circle-blue-purple-bg.png`：前景以 `translate(38.4 38.4) scale(0.85)` 等比居中，蓝紫渐变底保持满版；圆形版用 512 半径圆形裁切，四角透明。
- 两张均为 1024×1024；Edge 实际渲染并目检通过。方形版满版不透明且渐变角点正确，圆形版四角 alpha 为 0、圆心 alpha 为 255。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；未覆盖原中间档、梵高黄版本或其他实验文件；未 commit/push。

### 2026-11-28 13:45 · Qoder · logo-opacity-mid-90-circle-20261128

**中间档 90% 占比方形与圆形 PNG 已导出，85% 版本保留。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-layer-top-mid-blue-purple-bg-90.png` 与 `robomo-logo-opacity-layer-top-mid-circle-blue-purple-bg-90.png`：前景以 `translate(25.6 25.6) scale(0.9)` 等比居中，蓝紫渐变底满版；圆形版四角透明。
- 两张均为 1024×1024；Edge 实际渲染并目检通过。方形版满版不透明且渐变角点正确，圆形版四角 alpha 为 0、圆心 alpha 为 255。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；未覆盖 85%、原中间档、梵高黄版本或其他实验文件；未 commit/push。

### 2026-11-28 13:47 · Qoder · logo-opacity-mid-90-yellow-20261128

**90% 中间档已换梵高黄满版背景，蓝紫版保留。**

- 新增 `/Users/dorian/Documents/robomo-logo-opacity-layer-top-mid-van-gogh-bg-90.png` 与 `robomo-logo-opacity-layer-top-mid-circle-van-gogh-bg-90.png`：前景继续以 `translate(25.6 25.6) scale(0.9)` 等比居中，背景固定为 `#F2C14E`；圆形版四角透明。
- 两张均为 1024×1024；Edge 实际渲染并目检通过。方形版满版不透明，圆形版四角 alpha 为 0，背景采样点为 `rgb(242,193,78)`。
- 现有 `robomo-logo.svg` SHA-256 仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；未覆盖 90% 蓝紫版、85% 版本、既有梵高黄 Logo 或其他实验文件；未 commit/push。

### 2026-11-28 13:44 · Qoder · logo-final-cleanup-20261128

**最终选定梵高黄 90% 方形与圆形版本，非最终实验变体已清理。**

- `/Users/dorian/Documents` 仅保留 `robomo-logo-opacity-layer-top-mid-van-gogh-bg-90.png` 与 `robomo-logo-opacity-layer-top-mid-circle-van-gogh-bg-90.png`；31 个本轮生成的中间 SVG/PNG 与临时渲染文件已移入废纸篓，未永久抹除，便于误操作恢复。
- 原始 `/Users/dorian/Documents/troe_projects2/robomo/RM/robomo/public/robomo-logo.svg` 保留，SHA-256 复核仍为 `c1bfc744c598050f24b0ae42ac1e94f6d9fa80a5c2512fc712e794fa9ccd2f19`；源附件 `v.svg`、`rml.svg` 保留。
- 项目 public 内其他既有资产未改；未 commit/push。

### 2026-11-28 13:45 · Qoder · logo-final-cleanup-20261128

**按补充要求恢复半透明立方体 SVG。** 已从废纸篓恢复 `/Users/dorian/Documents/v-cube-black-white.svg`；XML 校验为 3 path / 3 gradient / 0 stroke，保留黑色透明度渐变与透明背景。最终梵高黄 PNG、原始 RoboMo Logo SVG 与源附件均保持不变；未 commit/push。

### 2026-11-28 13:46 · Qoder · logo-opacity-cube-final-sync-20261128

**独立半透明立方体已同步最终参数。** `/Users/dorian/Documents/v-cube-black-white.svg` 的顶面改为 0.05→0.10→0.20，左面 0.20→0.40，右面 0.40→0.60；XML 校验为 3 path / 3 gradient / 0 stroke，Edge 透明底渲染目检通过。最终梵高黄 PNG 与原始 RoboMo Logo SVG 未改动；未 commit/push。

### 2026-11-28 15:12 · Qoder · mac-electron-20261128

**RoboMo Mac Electron 可安装工作台完成，全部改动未提交、未 push。**

- 仅新增 `RM/robomo/desktop/`：Electron 45.5.0 沙箱壳、上下文隔离 preload、loopback 静态服务与持久 Origin、CSP/导航/权限限制、离线桌面入口、原生打开/保存/项目文件夹/最近文档/Finder 与命令行打开/单实例转发、环境检测。
- Blob 导出通过受信任 IPC 传输字节并在主进程原子写入；独立早期 bridge 拦截 detached anchor，避免 Electron 45 报告下载完成却不落盘。未改现有 Web/PRD/SceneSpec/store/判定链/Antara/既有 MP4 或其他 agent 未提交成果。
- 交付：`RM/robomo/desktop/release/RoboMo-0.1.0-universal.dmg`（260 MB，SHA-256 `0caa58bf994a6509cb514871f8e12d4ef1b630e11164c0c9c09eddd4b580e634`）与 `release/mac-universal/RoboMo.app`（x86_64 + arm64，macOS 11+）。
- 验收：桌面单元测试 **8/8**、语法/依赖检查通过；开发态与最终打包态均双启动通过。打包态项目恢复、IndexedDB Origin 稳定、WebGL 非空、无横向溢出、`window.require` 不可用、Blender 5.3.0/uv/Python 检测、控制台/页面错误 0；截图与报告在 `desktop/.smoke*/`。
- `.app` 通过 `codesign --verify --deep --strict`，DMG 通过 `hdiutil verify` 和只读挂载Contents校验。**当前为 ad-hoc 本地签名，未公证**；本机两张同名 Apple Development 证书令 electron-builder 自动签名歧义，公开发布需改用唯一 Developer ID 签名并公证。
- 打包坑：`mac.target` 原固定 arm64/x64 会让 `--universal` 重复构建并导致 DMG 找不到 `RoboMo.app`，已改为由 dist 命令选架构并加回归；CDP 验收需等待首个 Electron page，且先终止子进程再关浏览器，否则 Origin 漂移。
- 第一期不含 Python/Blender 自动回编、Agent/MCP 合并客户端；当前环境未检测到全局 RoboMotion CLI。未 commit/push。

### 2026-11-28 15:33 · Qoder · mac-logo-rea-ui-20261128

**REA/UI 公开调研与 Mac 梵高黄 Logo 接入完成，全部改动未提交、未 push。**

- REA 采用 O/R/I 证据口径，只做公开文档、公开仓库和未登录前端的可验证切片，不采集登录态、不推断闭源服务端，也不宣称完整复刻。第一轮建议深拆 Cosmos3 Sim-Transfer、Isaac Lab、Tripo 的任务/结构通道，轻读 Meshy、World Labs Marble/Atlas、Hunyuan3D 与 Genesis；每个目标只记录版本/许可、1 条主链、3 个页面/端点、1 次最小观察或 unknown、1 条 RoboMo 决策。
- UI 现状核对：已有三栏工作台、快捷键帮助、物理等级徽标和 Meshy 持久任务账本；缺常驻任务中心、时间轴预览范围/marker/轨道过滤/曲线编辑、导出预设/范围/体积估计/打开产物、场景树搜索与缺字段徽标。建议先做“任务中心 + 导出交付闭环”，再做时间轴与树/检查器；保留现有布局，不做自由停靠、多镜头 NLE 或整套 Blender 式工作区。
- 最终 90% 梵高黄方形 Logo（SHA-256 `a228a0fa71e781eded42b17c67790c1c97b59cba839fa8483479ab6315feb510`）已写入 `desktop/build/icon.png`，用于窗口、Dock、`.app` 与 DMG 挂载卷图标；打包后 1024×1024 图标与源 PNG 逐像素一致。
- 修复 universal DMG 打包链：`dist:universal` 先以 `--dir` 生成 App，再由 `scripts/package-dmg.mjs` ad-hoc 签名、暂存 App/Applications、写入 `.VolumeIcon.icns`、校验并原子替换 DMG，避免 electron-builder 在 universal 架构下找不到 `RoboMo.app`。
- 最终交付：`desktop/release/RoboMo-0.1.0-universal.dmg`（261 MB，SHA-256 `91c9c54fc986e32122d269aeadcd781c5d19e786add762392263b8c622fc2fc8`）与 `release/mac-universal/RoboMo.app`（x86_64 + arm64）。桌面测试 **9/9**、production build、端到端 universal 打包、打包态双启动、Origin 稳定、WebGL/无溢出/零控制台错误、codesign、DMG 校验与挂载内容检查全部通过。
- **限制**：仍为 ad-hoc 本地签名、未公证；本轮未改共享 Web UI、PRD、SceneSpec、store、判定链、Antara 或既有 MP4。REA/UI 仅交付公开证据与迭代建议，尚未实施界面改造。

### 2026-11-28 15:40 · Qoder · rea-ui-review-md-20261128

**REA/UI/Mac Logo 审核汇总已交付，供 Codex 审核；未改生产代码、未 commit/push。**

- 新增 `research/rea/rea-ui-mac-logo-review-r1.md`，共 225 行；包含执行摘要、O/R/I/Unknown 证据口径、REA 目标分层与最小采集计划、Web UI 现状及代码行号、P0/P1 建议与验收口径、Mac Logo/universal 打包结果、产物哈希、限制和 Codex 审核清单。
- 复核 14 处本地文件/行号引用，全部存在且在文件范围内；文档 `git diff --check` 通过。
- 协作板仅更新本人 `rea-ui-review-md-20261128` 行并追加本日志；其他 agent 的未提交工作、PRD、判定链、Antara、既有 MP4 与过期 Evidence 均未触碰。

### 2026-11-28 15:52 · Codex · ui-review-01a1e3b9

审核与独立计划已提交为 0db6164，文件 `research/rea/rea-ui-mac-logo-codex-plan-r1.md`。PRD 与原报告均有他人未提交改动，本轮以新增计划交付。

- 核实导出完成缺保存回执、Meshy 任务未绑定实际项目修订、逐帧导出读取活动 store，以及 Bezier 分支仍回退 easeInOut。计划按导出快照/保存回执、任务中心、范围预设、时间轴/列表、发布与定向 REA 五批推进，并列五组 PRD 回填条款。
- 桌面测试初次两项受回环端口 EPERM 限制，允许本机端口后复跑 9/9。现有 DMG checksum、App codesign、x86_64/arm64 架构及哈希均通过；提取的 1024px 图标与源 PNG 逐像素一致。
- Node VM 复现下载桥的保存取消/写盘失败均不回传调用者。打包 App 双启动沿用既有 summary，本轮未重启 App、重打包、重签或运行模型。
- 协作板只提交本人认领与日志，其他 agent 的未提交内容继续保留在工作区。

### 2026-11-28 16:21 · Qoder · export-snapshot-20261128

**Codex 第一批导出交付闭环已完成，全部改动未提交、未 push。**

- 新增 `export-scene-snapshot.ts`：提交导出时一次性克隆场景、相机、时间轴及程序化/URDF/铰接 GLB rig 引用；逐帧只修改快照并恢复 renderer 尺寸/像素比，不再读取或改写活动 store、机器人姿态。撤销/编辑与导出期间新增场景对象不会混入已提交影片。
- `downloadBlob` 改为直接等待 Electron `saveDownload` IPC，区分 `saved` / `cancelled` / `failed` / `download-started`；取消或写盘失败保留已编码 Blob 与文件名，“重试保存”不重新编码。导出入口同步保护并发双击。
- Cmd/Ctrl+E 打开导出页；输入框、选择器、可编辑区、对话框、欢迎页和设置弹窗均不触发。面板展示编码、等待保存、已保存、已取消、失败及浏览器下载状态，已保存时显示实际路径。
- 生产浏览器验收 `research/rea/export-delivery-r1/report.json`：快捷键守卫通过；双击仅捕获 **1** 次场景、渲染 **48** 帧；提交关节 **0**，捕获后实时改为 **170**，首帧仍为 **0**；取消→失败→成功三次保存均为同一 **23741-byte** Blob，SHA-256 `b0601d6df97a2037ea7b6b0a763f314c830226d097e228a96a2c686de5614103`。
- 真实 Electron smoke `desktop/.smoke/summary.json`：经 IPC 原子落盘 **23921-byte MP4**；项目重启恢复、Origin 稳定、IndexedDB 持久、WebGL 非空、无横向溢出，页面/控制台错误 0。
- 验收：Web **26/26**（新增快照与保存回执套件）、桌面 **9/9**、production/desktop build、导出交付 smoke、Electron smoke、`npm run verify`（**8160** 矩阵 / 0 失败、可达性 0 失败、最差残差 **0.096mm**）全部通过。构建仅保留既有 MuJoCo externalized 与 urdf-loader 混合导入 warning。
- **边界**：未重打 universal DMG、未重新签名；现有 release 安装包仍是本批代码修改前版本。未 commit/push，未改 PRD、判定链、门禁、Antara 或既有 MP4；他人未提交工作与过期 Evidence 原样保留。

### 2026-11-28 16:30 · Qoder · export-dmg-20261128

**第一批导出交付代码已重新打包进 universal DMG，并从安装镜像完成双启动复验。**

- 新交付：`desktop/release/RoboMo-0.1.0-universal.dmg`，约 261 MB，SHA-256 `341e4c18d46a4791d3e0f5753753101c4975c777122aba23665b8611d9cba507`；App 位于 `desktop/release/mac-universal/RoboMo.app`。
- `lipo -archs` 确认可执行文件为 `x86_64 arm64`；`codesign --verify --deep --strict` 与 `hdiutil verify` 通过。DMG 含 `RoboMo.app`、`Applications` 链接与 `.VolumeIcon.icns`。
- 从只读挂载的 DMG 运行 `smoke:packaged`，连续两次启动均恢复 “Mac Desktop Smoke” 项目；Origin 均为 `http://127.0.0.1:60863`，WebGL 画布 791×617、无横向溢出，Blender/uv/Python 检测正常，`window.require` 不可用，零页面/控制台错误。
- 直接读取打包 App 的 `app.asar`，确认主 bundle 含 `__captureExportScene`、`__renderExportFrame`、保存取消重试文案与 `robomo:open-export`；bundle SHA-256 `97708999ed7bc069421f9f2d604d345c7c3da1410db44e817b7095a15b3754c3`。
- **边界**：仍为 ad-hoc 本地签名、未公证；未 commit/push。临时挂载已卸载，打包前旧 DMG 备份已在验收成功后清理；他人未提交工作与过期 Evidence 未触碰。

### 2026-11-28 19:49 · Qoder · task-center-20261128

**Codex 第二批（常驻任务中心 / 项目修订绑定 / 跨项目迟到结果保护）完成，全部改动未提交、未 push。**

- 新增稳定项目 ID、单调修订与场景摘要；Meshy 请求身份绑定项目/修订/场景，同 prompt 跨项目使用不同 task/artifact ID。生成结果只入账本，不自动污染活动项目。
- 常驻任务中心展示来源项目、提交修订、状态、Operation、取消与错误；支持跨项目确认、过期修订确认、撤销/重做及在新项目打开。`create-unknown` 不提供自动恢复，必须显式绑定已确认 Operation；取消失败与远端确认分别呈现。
- 项目 JSON 保存模型产物引用，模型字节存 IndexedDB；恢复时按 artifactId 或随项目选择的 GLB 读取并验 SHA-256。模型与物理/语义/校准状态纳入撤销历史。Agent SceneSpec 导入创建新项目身份。
- 修复 GLB 2.0 标准容器校验（20-byte header、JSON/BIN 长度在前类型在后）；兼容 Three r160 的非标准 12-byte 导出头，仅在 mock 导出边界修复，不放松账本门禁。
- 验收：Web **27/27**、`tsc --noEmit`、production build、`npm run verify`（**8160** 矩阵 / 0 失败、可达性 0 失败、最差残差 **0.096mm**）通过。`npm run smoke:task-center` 全链路通过：生成入库、刷新恢复、跨项目拒绝/确认、撤销重做、新项目打开、create-unknown/取消失败/迟到回执锁定；390px 溢出 **0**、浏览器错误 **0**。证据 `research/rea/task-center-r2/report.json` 与桌面/移动端截图。
- **边界**：只使用程序化 mock 与合成边界任务，未调用真实 Meshy API、未读真实 key；本批未重打 universal DMG，现有安装包仍为第一批版本。未改 PRD、判定链/门禁、Antara 或既有 MP4；他人未提交工作与过期 Evidence 原样保留，未 commit/push。

### 2026-11-28 20:48 · Qoder · task-center-dmg-20261128

**第二批任务中心代码已重新打包进 universal DMG，并从只读挂载镜像完成双启动复验。**

- 新交付：`desktop/release/RoboMo-0.1.0-universal.dmg`，273257874 bytes，SHA-256 `289b2c4057f11c7da45940c9c4e82147945863bdd108e63139b1528856f1f767`；App 位于 `desktop/release/mac-universal/RoboMo.app`。
- `lipo -archs` 确认 `x86_64 arm64`；`codesign --verify --deep --strict` 与 `hdiutil verify` 通过。桌面单元测试 **9/9** 通过。
- 从 DMG 挂载态连续启动两次：均恢复 “Mac Desktop Smoke”，Origin 均为 `http://127.0.0.1:60653`；WebGL 791×617、无横向溢出、Blender 5.3.0/uv/Python 检测正常，`window.require` 不可用。任务中心弹窗、持久结果提示与 Escape 关闭均通过，页面/控制台错误 0。证据 `desktop/.smoke-packaged/summary.json` 与 `packaged.png`。
- 打包态 ASAR 的 `app/assets/index-DEqupeJp.js` 同时包含“结果只入库”、显式应用入口与标准 GLB BIN 校验；SHA-256 `52458649bde1fbc0c16ba932a2771d50690190caa82b5b15a781a16fa69ddfdd`。
- **边界**：仍为 ad-hoc 本地签名、未公证；验收未调用真实 Meshy API。未 commit/push；临时镜像已卸载，他人未提交工作与过期 Evidence 未触碰。

### 2026-11-28 21:15 · Qoder · export-range-presets-20261128

**Codex 第三批（导出预设 / 独立范围 / 精确帧数 / 体积估算 / 打开产物）完成，全部改动未提交、未 push。**

- 新增共享 `export-plan.ts`，统一尺寸、范围校验、结束时间排他、`ceil(duration × outputFps - ε)` 帧数与按显式码率的体积估算；普通导出和 AI 补帧共用该计划，采样时间改为 `range.start + i / outputFps`，项目时长与项目 FPS 不被预设改写。
- 导出面板新增 720p30 / 1080p30 / 4K60 预设、独立预览与导出范围、项目/输出帧率说明、首末帧时间、精确帧数和估算假设；非法、空或越界范围禁导。预览播放使用独立范围，设置随既有 exportSettings 持久化。
- Electron 新增受信 IPC 的打开与 Finder 定位，只允许本次成功保存且仍保留在最近 20 条记录中的产物；Web 下载完成态显示文件名。保存取消/失败后原编码重试逻辑保持不变。
- 真实浏览器/编码验收：0.5–1 秒、720p、输出 24 fps，渲染时间从 0.5 到 0.958333s 共 **12 帧**；ffprobe 确认 1280×720 / 24 fps / 0.5 秒 / **12 个可解码帧**。取消→失败→成功三次保存字节与 SHA-256 完全一致；导出期间活动关节 0→170 未污染提交帧。证据 `research/rea/export-range-r3/report.json`、MP4 与截图。
- Electron 开发态实际保存 MP4、重启恢复与零控制台错误通过；`openSavedFile` / `revealSavedFile` preload 方法存在，主进程对未保存任意路径的 open/reveal 请求均拒绝。证据 `desktop/.smoke/summary.json`。
- 验收：Web **28/28**、桌面 **9/9**、`tsc --noEmit`、production/desktop build、真实导出 smoke、Electron smoke、`npm run verify`（**8160** 矩阵 / 0 失败、可达性 0 失败、最差残差 **0.096mm**）及范围空白检查通过。
- **边界**：打开/定位的 UI 回调用合成 bridge 验证，真实 Electron 只验证 IPC 方法与未保存路径拒绝，未自动拉起播放器或 Finder；未重打 universal DMG，现有安装包仍为第二批版本。未改 PRD、判定链/门禁、Antara 或既有 MP4；他人未提交工作与过期 Evidence 原样保留。

### 2026-11-28 21:27 · Qoder · export-range-dmg-20261128

**第三批代码已重新打包进 universal DMG，并从只读挂载镜像完成双启动复验。**

- 新交付：`desktop/release/RoboMo-0.1.0-universal.dmg`，273259365 bytes，SHA-256 `409d7980fa03e97f9d009b0b78f05132ec459739cb450afc90f680f7a4f03cd9`；App 位于 `desktop/release/mac-universal/RoboMo.app`。
- `lipo -archs` 确认 `x86_64 arm64`；`codesign --verify --deep --strict` 与 `hdiutil verify` 通过。DMG 含 `RoboMo.app`、`Applications` 链接与 `.VolumeIcon.icns`。
- 从挂载态连续启动两次：均恢复 “Mac Desktop Smoke”，Origin 均为 `http://127.0.0.1:54661`；WebGL 791×617、无横向溢出、Blender 5.3.0/uv/Python 检测正常、`window.require` 不可用、零页面/控制台错误。720p/24 fps 与 0.5–1 秒范围显示 12 帧，任务中心、打开/定位桥接方法及未保存路径拒绝均通过。
- 直接读取 ASAR 确认 `app/assets/index-Bp348I8D.js` 含独立预览/导出范围、帧数、打开产物与 Finder 定位代码；bundle SHA-256 `667abc4f971951e437d2a5626e033e39b2e785dfe0f978f683aaaae44a94029a`。证据 `desktop/.smoke-packaged/summary.json` 与 `packaged.png`。
- **边界**：仍为 ad-hoc 本地签名、未公证；未自动拉起播放器或 Finder。未 commit/push；临时镜像已卸载，他人未提交工作与过期 Evidence 未触碰。

### 2026-11-29 22:16 · Dude · b1f92d44

**第五批定向 REA 完成。只新增 `research/rea/rea-batch5-targeted-r1.md` 与 `rea-batch5-decisions.json`，未改共享源码、未调用模型/API、未提交。**

- Transfer：Cosmos3-Nano-Sim-Transfer V1.0 输入仿真器渲染的 depth/seg/edge/blur 控制视频 + 文本，输出 480p/30fps/最多 600 帧，16B，Blackwell/Hopper，OpenMDW1.1。决定条件采纳。
- **新发现的契约冲突**：P1-4 按 Transfer 2.5 写的是 720p/16fps/93 帧 chunk；Cosmos 3 Transfer 是 480p/30fps/600 帧。depth/seg ground-truth 原则不变，但接入前必须另出契约。
- Isaac Lab：Direct（六个下划线方法）与 Manager-based（action→physics→render→reward/termination→reset→observation）两种任务组织方式，官方单臂操作示例为 SO-101 vial-placement；工作流选择不决定物理后端。决定暂不接后端，保留 MuJoCo P0-3 判据。
- Tripo v3：生成→rig-check→rig→retarget→task query 链路已核对；状态有 cancelled，但官方 endpoint overview 没有取消接口，取消保证继续记 Unknown。决定仅作视觉资产来源，机构轴/限位/刚体树仍由 RoboMo 契约负责。
- 决定表 `research/rea/rea-batch5-decisions.json`。工作区他人未提交改动原样保留。

### 2026-12-08 17:11 · Qoder · repo-hygiene-20261208

**仓库低风险完善完成（不改生产逻辑、不动他人未提交改动、未 commit/push）。**

- 体检：git 早已初始化（main 领先 origin/main 43 个提交）；依赖清单齐全（`RM/robomo/package.json`+lock、`RM/robomotion/pyproject.toml`+`uv.lock`、`RM/robomo-mcp/package.json`、`RM/robomo/desktop/package.json`）；CI 与 Pages 部署工作流存在且引用的脚本/示例文件均在。复验：Web `npm test` **29/29 套件**、`npm run verify` 失败 **0** / 最差残差 **0.096 mm**。
- `.gitignore` 补齐：Python 缓存（`__pycache__/`、`*.py[cod]`、`.pytest_cache/`）、构建缓存与工具临时文件（`*.tsbuildinfo`、`vite.config.ts.timestamp-*`、`.trae-html-share-packages/`）；逐条用 `git check-ignore` 验证生效。
- 清理两个可再生失效文件：根目录空 `package-lock.json`（根无 package.json，内容仅 `{"name":"robomo","lockfileVersion":3,"requires":true,"packages":{}}`）、`RM/robomo/vite.config.ts.timestamp-1795785556338-1d736f1efb285.mjs`（Vite 配置临时快照）。
- 文档与清单：`RM/robomo/package.json` 增加 `engines.node >=20`（与 README、desktop 一致）；根 README 补「其他子项目」命令表、仓库结构补 desktop/hands-off/AGENTS/research、Node 版本与验收日期说明（`verify` 最差残差按实测改 0.095→0.096 mm）；新增 `RM/robomo/demo/requirements.txt`（仅 Pillow；bpy/mathutils 由 Blender 自带 Python 提供，ffmpeg 需本机安装）。
- **环境坑**：PATH 中的 `/Users/dorian/.local/bin/node` 是 x86_64 二进制，子进程报 `env: node: Bad CPU type in executable`（`npm test` 静默不跑）；验证要用 `PATH=/opt/homebrew/bin:$PATH npm test`（arm64 Node）。与仓库代码无关，但会让「测试通过」假绿。
- **未做（建议）**：`RM/robomo/tsconfig.tsbuildinfo` 已被 git 跟踪，新忽略规则需 `git rm --cached` 才生效（未动共享 index，避免影响他人提交）；`RM/robomo-mcp` 构建隐式依赖 `RM/robomo/node_modules` 的 esbuild 但自身无依赖声明；`research/` 与 `runs/` 证据里的本机绝对路径属历史记录，未改。

### 2026-12-30 08:14 · Codex · 01a2c44a

hands-off：子任务 gui 仅新增 EnvironmentEditor.tsx 和独立 CSS，基于六套预设制作可访问的缩略图与实时调节界面，验收选中态、调色、灯光、复位和窄面板布局。主任务负责数据、视口与集成。沟通板已有他人改动，仅追加本次记录。

追加交接 appearance：工作台界面外观，限 SettingsDialog.tsx 与独立主题模块和 CSS，验收浅色、深色、系统跟随、持久化与对比度，保留场景独立性。

### 2026-12-30 08:18 · Codex · 01a2c44a

dffeac9 完成工作台外观、视口场景编辑与项目保存。31/31、verify、Vite build、Edge 系统切换/恢复/快照/烤箱 29 网格颜色通过。全仓 tsc 仍有他人未跟踪 room-replay.test.ts:58 TS18048。

### 2026-12-31 16:45 · Dude · push-20261231

**全仓归档推送 GitHub：本地 45 个历史提交 + 本次 6 个提交推到 `origin/main`。**

- 修复 `RM/robomo/src/room/__tests__/room-replay.test.ts:58` TS18048（`r.trace` 先落局部变量 `?? []` 再断言），全仓 `tsc --noEmit` 干净。
- 归档范围：`AGENTS.md` 协作板消息（`docs(agents)` 单提）、`research/rea/` 全部未跟踪证据与报告、`RM/robomo/src/room/room-replay.ts` + CLI + 测试、`RM/robomo/demo/` Antara 渲染脚本与产物、`public/logo-preview.html`、README/hands-off/package.json/设计稿修订。
- `.gitignore` 追加：`research/rea/antara-bridge/robomo-model3d.evidence.json`（123MB，超 GitHub 单文件 100MB 上限）、`*.blend1`；`git rm --cached RM/robomo/tsconfig.tsbuildinfo` 让既有忽略规则生效。
- 验收：Web `npm test` **31/31 套件**、`tsc --noEmit`、`npm run build` 通过。未跑 Python / 冒烟 / DMG 重打。

### 2026-12-31 16:45 · Dude · ci-fix-20261231

**push 后首次 CI 与 Pages 部署双双失败，已定位并修复。**

- CI 失败点不是 Web，而是 `Build and test MCP`：`RM/robomo-mcp/build.mjs` 通过 esbuild 打包 `RM/robomo/src`，其中 `mujoco-wasm-url.ts` 的 Vite 专用 `@mujoco/mujoco/mujoco.wasm?url` 在 esbuild 下无 loader（自 ae2e59a 引入后一直坏，CI 首次跑到才暴露）。build.mjs 加 `stub-url-imports` 插件，把 `?url` 与 `mujoco-wasm-url` 替换为空字符串存根（与 `scripts/run-tests.mjs` 的 stub 一致）。
- 修掉构建后暴露第二个问题：MCP 冒烟 `export_mjcf` 报 `link_1 缺少可用质量`。`RM/robomo-mcp/src/state.ts` 的 gravity-test demo 只填了 link_2 且惯量全 0，被 P0-2 之后的严格 `assertLinkDynamicsUsable` 拒绝。补全 link_1（2kg / CoM [0,0.1,0] / 正定惯量）并把 link_2 惯量改为正定，物理等级仍为 L3，力矩锚点 4.905 N·m 不变。MCP `npm run build && npm test` **37 通过 / 0 失败**。
- Pages 部署失败是 `Get Pages site failed ... Not Found`：仓库未启用 Pages。已通过 API 启用，`build_type=workflow`，地址 https://dorian-eai.github.io/RoboMo/ 。
- 后续 CI 步骤（Python pytest、Playwright/Blender/ffmpeg 冒烟）此前被 MCP 步骤挡住，本次 push 才第一次真正执行。

### 2026-12-31 17:00 · Dude · ci-fix-20261231

**push 后的连锁 CI 问题全部修完：`79e0669` 上 CI 全绿、Pages 部署成功，https://dorian-eai.github.io/RoboMo/ 返回 200。**

- `ci: 固定运行环境为 ubuntu-24.04`（5c92f19）：`ubuntu-latest` 已切 26.04，`playwright-core@1.60` 报 `Playwright does not support chromium on ubuntu26.04-x64`，安装依赖即失败；固定 24.04 并注释原因。
- `fix(smoke): 修正导入文件选择器`（daef621）：`smoke-video.mjs` 用 `input[accept$=".stl"]`，而 App.tsx 的全局导入 input 已改为 `accept=".robomo.json,.json,.stl,.glb"` → 改 `input[type="file"][multiple][accept*=".stl"]`。本地 Edge 实跑通过：SceneSpec 导入 / 质检 / 关键帧修订 / 导出 + MicroDuck 720p 48 帧可解码。
- `ci: Blender 重编译失败时输出 blender.log 尾部`（66feff0）：诊断用，保留。
- `fix(robomotion): Cycles 无降噪器构建时关闭降噪重试`（79e0669）：Ubuntu apt 的 Blender 4.0.2 未编译 OpenImageDenoise，Cycles 默认降噪在首帧抛 `Build without OpenImageDenoiser` / `No device available to denoise on`。生成的 `build_scene.py` 在 `_render_video` 捕获含 `denois` 的 `RuntimeError` → `scene.cycles.use_denoising = False` 重试一次；本地 Blender 5.3 行为不变。`RM/robomotion` 本地 pytest 通过（唯一失败 `test_antara_render_contract.py::test_references_reject_missing_identity_and_changed_image` 是本机沙箱 shim 的 mkdir EEXIST，与代码无关）。
- 最终 CI（run 52934929089）全步骤通过：Web 31/31 + build、MCP build + 37/37、Python pytest、Playwright/Blender/ffmpeg 安装、SceneSpec 生成、浏览器 MP4、Blender 重编译 + ffmpeg 解码。
- **环境坑**：本机 `git push` 有一次 TLS connect error，重试即成功；`gh run list -w CI` 可用。

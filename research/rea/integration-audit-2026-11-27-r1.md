# 集成回归审计 r1（2026-11-27）

范围：只读验收当前**未提交合并树**。不改共享源码、不提交任何 commit、不覆盖他人证据。三套冒烟输出到隔离目录 `.screenshots/integration-audit/`。

## 结论

合并树是绿的。全部 24 套 Web 测试、FK/可达性验收、TypeScript、Python 334 项、三套端到端出片冒烟都通过。没有发现需要我改动代码的集成错误。

## 工作区状态

| 项 | 值 |
| --- | --- |
| HEAD | `1d77ce0`（11-24 我最后一次协作板提交） |
| 已跟踪文件改动 | 48 |
| 未跟踪文件 | 72 |
| 状态 | 多 agent 的成果全部未提交；`AGENTS.md` 认领表里大量 done 项都没有 commit hash |

风险：这堆改动没有单一提交保护。任何人执行 `reset --hard`、`stash` 或清理未跟踪文件都会丢失多轮成果。建议各 owner 按 `AGENTS.md` 约定分批提交；本轮不做这件事。

## 验收结果

| 检查 | 结果 |
| --- | --- |
| `npm test` | **24/24 套件**通过；articulated-glb **87/87** |
| `npm run verify` | FK 对齐 **8160** 个矩阵元素 / 0 失败；可达性最差残差 **0.096 mm** / 0 失败 |
| `npx tsc --noEmit` | 通过（exit 0） |
| `uv run pytest` | **334 passed**, 64 warnings（CJK 字体缺字，既有） |
| `npm run smoke:heron-shot` | AABB 代理链路：Web 1920×1080 h264 60 帧、Blender 640×360 25 帧、QA 通过，同时间点帧图在隔离目录 |
| `npm run smoke:heron-glb` | 储物柜真实 GLB：Web 17 网格 / 17 材质；关节 7.15e-9、世界 9.59e-8 m、屏幕 2.07e-7；QA 通过 |
| `npm run smoke:heron-oven-glb` | 烤箱真实 GLB：14 视觉 / 29 primitive / 29 材质 / 2 贴图；Web 与 Blender 材质最大标量误差 0，UV 通道与 packed PNG 哈希一致 |

## 两个环境/格式问题（都不是代码错误）

1. **pytest 假失败**：沙箱注入的 `sitecustomize.py` 对已存在目录的 `mkdir(exist_ok=True)` 仍抛 `FileExistsError`，导致 `test_antara_render_contract.py::test_references_reject_missing_identity_and_changed_image` 单独失败。用 `env -u PYTHONPATH uv run pytest` 去掉注入后该用例通过，全套恢复 334 passed。TMPDIR 也必须每次全新。
2. **`git diff --check` 报尾随空白**：`RM/robomo/public/landing/index.html` 第 6、7、1066 行等（Qoder 品牌改动）。属既有 CRLF/空白风格问题，不影响构建和测试；留给该文件 owner 清理。

## 代码路径共存说明

我早前 P0-1 r2 引入的 `toSceneSpecRigWithGLBMeshes` 仍被 `smoke-heron-glb-blender.mjs`、`smoke-heron-oven-glb.mjs` 和测试 [12] 使用；Qoder 后续又加入更严格的 `glb-visual-source.ts` 路径。两套路径共存且都被冒烟覆盖，本轮不改任一方。

## 边界

只读审计。未改任何生产代码、契约、判定链、PRD、品牌资源或既有 MP4；未覆盖、暂存、提交任何他人改动；三套冒烟只写 gitignored 的隔离目录。

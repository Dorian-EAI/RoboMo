# 第五批定向 REA r1：Transfer / Isaac Lab / Tripo 接入决定

日期：2026-11-29。对应 [Codex 审核计划第五批](rea-ui-mac-logo-codex-plan-r1.md) 的 F6 三项。**本轮没有调用任何真实模型、没有读 key、没有改产品代码。** 证据类别：R=官方公开材料，I=本轮建议。

## 1. Cosmos3-Nano-Sim-Transfer

**R（model card V1.0，2026-10-20）**：16B，Cosmos3-Nano 后训练 + causal distillation，MoT。输入是**仿真器渲染的控制视频**（depth / segmentation / edge / blur 四选，形状 3D: time×H×W）加文本 prompt；输出 MP4 或流帧，最长 **600 帧、480p、30 fps**。物理、场景状态和 ground-truth 标注仍归仿真器，模型只生成视觉外观。设计目标是与 Isaac Lab 实时闭环集成；GB200 单卡最多 8 个并行环境，480p 吞吐 GB200 24.5 fps、H100 14.6 fps、RTX PRO 6000 8.3 fps。硬件：Blackwell / Hopper，Linux，PyTorch / vLLM-Omni / SGLang。许可证 OpenMDW1.1（可商用）。

官方 quick start 用 `POST /v1/videos/sync`，字段含 `prompt`、`size`、`num_frames`、`fps`、`seed`、`extra_params.depth.control_path`；SGLang 路径用 `control_hint` + `control_path` 并轮询 `GET /v1/videos/{id}`，状态有 `completed / failed / cancelled`。manifest 的 hints 为 `["edge","blur","depth","seg"]`，`mode: control_video`。

**与 P1-4 契约的冲突（本轮新发现）**：[P1-4 契约](P1-4-Cosmos结构通道契约-r1.md)按 **Transfer 2.5** 写的是 720p/16 fps/93 帧 chunk；Cosmos 3 Sim-Transfer 是 **480p/30 fps/最多 600 帧**。两者不能混用。P1-4 的 depth/seg ground-truth 原则仍然成立，但尺寸、帧率、chunk 规则必须在真正接入前另出一版契约。

**I 决定：条件采纳。** 先复用 RoboMo 已有的 Web/Blender 渲染链路生成 depth/seg/edge/blur 控制视频，按 480p/30fps 重采样，再接一次固定版本的真实生成；同帧号对比门板轮廓、关节投影与接触时序。阈值沿用 P1-4 五类指标。没有 GPU 前只保留契约，不宣称视觉质量。

来源：[model card](https://huggingface.co/nvidia/Cosmos3-Nano-Sim-Transfer) · [blog](https://huggingface.co/blog/nvidia/cosmos-interactive-world-simulation)

## 2. Isaac Lab 单任务调用链

**R（官方文档）**：任务 MDP 可用两种组织方式，**选择哪种不决定物理后端**。

- Direct：继承 `envs.DirectRLEnv` + `DirectRLEnvCfg`，在类里实现 `_pre_physics_step()`（处理动作）、`_apply_action()`、`_get_observations()`、`_get_rewards()`、`_get_dones()`、`_reset_idx()`；基类负责仿真循环。
- Manager-based：`envs.ManagerBasedRLEnv` + `ManagerBasedRLEnvCfg`，用 `ObservationsCfg` / `ActionsCfg` / `RewardsCfg` / `TerminationsCfg` / `EventCfg` 等 term 组合任务，manager 负责执行与合并。`step(action)` 的顺序是：处理动作 → 物理步进 →（GUI 开启时）渲染 → 计数/奖励/终止 → 重置终止环境 → 计算观测 → 返回 `(obs, reward, terminated, truncated, extras)`。`reset()` 返回观测；`reset_to(state, env_ids, ...)` 可指定状态；`render(recompute=False)` 单独渲染，`rgb_array` 返回 H×W×3。
- 官方给的单臂操作示例是 **SO-101 vial-placement** manager-based 教程（场景、MDP terms、reset curriculum、agent 配置）；Cartpole 有 direct 与 manager 两种实现作对照。

**与 RoboMo 现有 P0-3 的关系**：P0-3/P0-3.1 已用 MuJoCo 完成真实 URDF 抽屉操作，含 3720 子步与完整接触日志。Isaac Lab 新增的是**批量并行 reset/step、传感器与渲染闭环**，不是关节语义或接触判据本身；引入它等于引入 Isaac Sim/PhysX 第二后端和 GPU 环境。

**I 决定：暂不接后端。** 保留为 P1-4 控制视频生成的参考运行循环；只有当「同一抽屉用例在 Isaac Lab 上跑出比 MuJoCo 更可信的接触/成功判据」或「需要批量并行生成训练数据」时才立项。当前不替换 MuJoCo。

来源：[task workflows](https://isaac-sim.github.io/IsaacLab/main/source/overview/core-concepts/task_workflows.html) · [env API](https://isaac-sim.github.io/IsaacLab/v2.1.1/source/api/lab/isaaclab.envs.html)

## 3. Tripo v3 生成→动画链

**R（官方 v3 文档）**：基础 URL `https://openapi.tripo3d.com/v3`，异步任务模式。链路为：

1. 生成：`POST /v3/generation/text-to-model` / `image-to-model` / `multiview-to-model`，返回 `task_id`；quick start 的模型标识形如 `v3.1-20260211`。
2. 可动性检查：`POST /v3/animations/rig-check`，输入 `task_id` / `file_token` / URL 三选一，GLB/FBX/OBJ/STL，≤150 MB；返回 `riggable` 与 `rig_type`（biped/quadruped/hexapod/octopod/avian/serpentine/aquatic）。
3. 绑定：`POST /v3/animations/rig`。
4. 动画重定向：`POST /v3/animations/retarget`，输入为已绑定模型的 task_id，加 `animation` 或 `animations` 预设与 `out_format`（glb/fbx）；`bake_animation` 已废弃并被忽略。预设按 rig 版本/类型区分，biped v3.0 有 idle/walk/run/dive/climb/jump 等。
5. 查询：`GET /v3/tasks/{task_id}`、`POST /v3/tasks/list`（最多 100 个）；状态 `queued/running/success/failed/cancelled`，另有 `banned/expired/unknown` 需按终态或限时排查处理。`output.model_url` 给出 GLB，处理类任务还返回 `normalize_scale` / `normalize_translation`，用于还原尺寸和位置。
6. Webhook：`POST` 到用户 HTTPS，事件 `task.completed / task.failed / balance.low`，需用 signing secret 验签并去重。

**取消能力（F6 留的 Unknown）**：官方 endpoint overview 列出了生成、处理、动画、任务查询、文件、账户接口，**没有取消任务的接口**。状态枚举里有 `cancelled`，但公开文档没有给出触发取消的请求；不能保证「提交取消后远端真的终止」。这一项继续记 Unknown。

**I 决定：仅作视觉资产来源。** 生成的 GLB 与骨骼动画进入 F26 视觉/几何校验和渲染；关节轴、限位、刚体树仍由 RoboMo 机构契约与 `SceneSpec` 负责，不能因 `rig_type` 或 retarget 成功就升级为可执行机构。任务状态、迟到回执、取消歧义复用已落地的 P1-5 账本；`cancelled` 只能作为远端已报的终态，不能由本地取消请求保证。

来源：[API 介绍](https://developers.tripo3d.com/zh/docs) · [rig-check](https://developers.tripo3d.com/en/docs/animations-rig-check) · [retarget](https://developers.tripo3d.com/en/docs/animations-retarget) · [task query](https://developers.tripo3d.com/en/docs/task-query) · [webhooks](https://developers.tripo3d.com/en/docs/webhooks)

## 4. 汇总决定

| 方向 | 决定 | 下一步门槛 |
| --- | --- | --- |
| Sim-Transfer | 条件采纳 | 先按 480p/30fps 重写 P1-4 控制通道契约；拿到 Blackwell/Hopper GPU 与一次真实输出 |
| Isaac Lab | 暂不接后端 | 同一抽屉用例上跑出一个可对照的接触/成功判据，或有批量并行数据需求 |
| Tripo | 仅视觉来源 | 真实 API 一次生成→rig-check→rig→retarget 端到端样件；取消端点保持 Unknown |

本轮全部结论是 R + I。没有真实响应、没有模型推理、没有生成质量数值，也没有提交任何 commit。

# Antara ↔ RoboMo 衔接与产品化建议 r1

2026-11-24。研究结论与开发建议；未修改生产代码、Antara 仓或他人未提交的 `prd.md`。

## 0. 结论先行

**应该衔接，但不要把 Antara 房间场景塞进机器人 SceneSpec。** 推荐边界是：

1. **Antara 持有决策与编排**：`spatial/furniture_ir.js` 是唯一判定事实源；资产集合、布局计划、判定 verdict、风格模型选择、任务编排仍归 Antara。
2. **RoboMo 持有视觉生产基础设施**：白模、风格参考消费、单件视觉资产细化、房间渲染、渲染工件 QA。
3. **跨仓只传不可变文件包**：现有 `antara.transition.frames/1.0` + `deform.assets/1.0` + 本地 GLB/贴图 + provenance。先把这个包做实，不新增运行时耦合。
4. **细化网格永远是 visual-only**：不进判定链，不自动获得关节、质量、惯性或执行能力；动画与渲染 QA 都不是工程放行证据。
5. **当前 demo 不能直接产品化**：sidecar 实际未被视频渲染消费、GLB 含重复房间环境、时间/坐标/身份契约不足、QA 主要信任标签、真实图生 3D 异步任务尚未实现。

一句话方案：**Antara 出“同一批资产 + 同一版计划 + 视觉绑定”，RoboMo 出“忠实渲染 + 可审计视觉工件”；两边不共享判定实现，也不共享 robot store。**

---

## 1. 证据范围与方法

### 1.1 复用既有 REA，不重复全量逆向

既有报告 [念间_调研_REA项目逆向与PRD映射_v0.1.md](../../../space/md/report/research/念间_调研_REA项目逆向与PRD映射_v0.1.md) 已覆盖 84 个项目/产品族：

| 组 | 数量 | 本轮用途 |
| --- | ---: | --- |
| 采集与房间 IR | 14 | 房间尺寸、UUID、来源与版本边界 |
| 设计与候选生成 | 18 | 生成器/评估器分离、PhyScene 引导 |
| 实体换景与机器人 | 26 | 任务状态、取消、实测与仿真分工 |
| 观测评测与资产 | 14 | 静态/机构资产、视觉与物理证据分离 |
| 记忆授权与交易 | 12 | 不直接进入形变桥，保留背景 |

本轮没有重跑 84 项，只对“Antara 文件契约如何落到 RoboMo”补做有界证据。

### 1.2 新增 REA 与源码证据

| 对象 | 方法 | 结果与边界 |
| --- | --- | --- |
| Antara 形变编排 4 文件 | REA 6.8.0 `analyze-javascript-application` | 23,987 文本字节、3,589 AST 节点、33 findings、0 parse failure；semantic coverage 仍为 unknown |
| RoboMo Meshy/GLTF 2 文件 | 同上，最小源码快照 | 23,428 文本字节、3,491 AST 节点、39 findings、0 parse failure；样例内 application graph complete |
| SceneSmith 9 文件 | 精确 revision 直接读源码 | REA JavaScript 分析器不接受 Python 源目录，generic inspector 也不接受裸目录；未伪造 REA 结果，保留文件 SHA256 与行号证据 |
| Meshy 官方 API | 官方文档 | 核对 v1 图生 3D、轮询、删除、保留期；未用真实 key 调用 |
| PhyScene | 官方摘要 | 仅确认 collision/layout/reachability guidance；未把摘要当成公式或实现证据 |
| 黄金 fixture + GLB | 独立静态审计 | 7 资产、576 帧、ID/首末态/折线/GLB 节点绑定可复现 |

证据口径：**【观察】**本地源码/工件直接可见；**【报告】**官方文档或论文陈述；**【推断】**本轮架构建议。

### 1.3 新增 Evidence ID

- Antara：parent `ev_bac375938d18c99b195092da185c7d81367b22380b7a66304fec90e8a64c0a5f`；summary `ev_3cbaa65e6690c468eebd9fdffbe7717b9b3c6a7b65176a42f30ba0036bd52bd7`。
- RoboMo：parent `ev_ecd8b4fb7c68333d1af7b8b049bd8456fa8705311205b218dfc09d5846de8ace`；summary `ev_95172f5fba3c17c4d656bc2d318e0fd21d7f1ed452040a34e5d5ee6599c360ad`。
- 文件：[antara-deform.evidence.json](antara-bridge/antara-deform.evidence.json)、[robomo-model3d-small.evidence.json](antara-bridge/robomo-model3d-small.evidence.json)。
- `robomo-model3d.evidence.json` 是全树误分析产生的约 123 MB 临时件，已被小快照替代，**不作为证据或提交内容**。

---

## 2. 当前真实调用链

```text
Antara scene.json + plan.json
  └─ furniture_ir.js：判定、路径、扫掠、终态（唯一决策事实源）
      └─ export_transition_frames.js：frames/1.0
          └─ deform_pipeline.js
              ├─ RoboMo whitebox
              ├─ stylize_adapter：agent / api / mock
              ├─ refine_adapter：agent-blender / mock / meshy(fail-closed)
              │    └─ refined.glb + deform_assets.json
              └─ RoboMo video
                   ├─ 重新 build_room()
                   ├─ 导入整个 refined.glb
                   ├─ 按 asset id 精确找 GLB node
                   └─ MP4 + qa_report.json
```

### 2.1 已成立的部分

- frames 导出前检查 `scene.scene_hash === plan.sceneHash`，见 [export_transition_frames.js:62](../../../space/Antara/tools/export_transition_frames.js#L62)。
- 导出器保留规划折线，而不是把 from→to 拉成直线，见 [export_transition_frames.js:97](../../../space/Antara/tools/export_transition_frames.js#L97)。
- 最短 yaw 插值已实现。
- 成片带“非判定链证据”HUD，见 [antara_deform_render.py:44](../../RM/robomo/demo/antara_deform_render.py#L44)。
- Antara 判定链与渲染链没有运行时互相 import。

### 2.2 尚未成立的部分

| 问题 | 直接证据 | 后果 |
| --- | --- | --- |
| sidecar 是“死契约” | pipeline 只传 `--assets refined.glb`，未传 `--sidecar`，[deform_pipeline.js:173](../../../space/Antara/tools/deform/deform_pipeline.js#L173) | `deform.assets/1.0` 没有决定实际绑定 |
| 实际绑定靠同名节点 | 渲染器 `bpy.data.objects.get(a["id"])`，[antara_deform_render.py:492](../../RM/robomo/demo/antara_deform_render.py#L492) | 改名、重名、嵌套节点、导入重命名都会破坏身份 |
| 房间环境重复 | 渲染器先 `build_room()` 再导入完整 GLB，[antara_deform_render.py:482](../../RM/robomo/demo/antara_deform_render.py#L482)、[:489](../../RM/robomo/demo/antara_deform_render.py#L489) | 当前 GLB 含 `floor` + 5 个 wall 根，画面出现双地面/双墙 |
| QA 信任标签与数量 | 守恒只比 poses 数量；motion 只数 `state=="moving"`，[antara_deform_render.py:402](../../RM/robomo/demo/antara_deform_render.py#L402) | 同数量不同 ID、假 moving 标签也可通过 |
| 风格图未真正驱动几何 | refine 用 palette 参数化家具，stylized 仅写进 provenance，[antara_deform_render.py:434](../../RM/robomo/demo/antara_deform_render.py#L434) | “风格化图→细化模型”目前不是几何消费链 |
| 单张房间图不等于 7 个身份资产 | 当前 agent 路自行分件；Meshy 路尚未实现 | 直接调用一次图生 3D 只能得到房间级/单件级结果，不能自动保留 7 个家具 ID |
| `--stage` 会重跑前置阶段 | `active = order.slice(0, upto)`，[deform_pipeline.js:102](../../../space/Antara/tools/deform/deform_pipeline.js#L102) | 与“只跑 video/refine”的恢复预期冲突 |
| 真实模型任务无持久生命周期 | meshy 分支直接 fail-closed，[refine_adapter.js:31](../../../space/Antara/tools/deform/refine_adapter.js#L31) | 崩溃、超时、重启、迟到结果、远端删除都无法恢复 |

---

## 3. 黄金样例独立审计

审计文件：[golden-fixture-audit.json](antara-bridge/golden-fixture-audit.json)。

| 检查 | 结果 |
| --- | --- |
| fixture | `antara.transition.frames/1.0`，7 资产、576 帧、24 fps |
| fixture SHA256 | `ce204a2fb2be6fd953c10c022970d89327e394327f41b0a933f8472964b43291` |
| 资产/帧 ID 重复 | 0 |
| 每帧 ID 集合与资产集合不一致 | 0 |
| 非有限数值 | 0 |
| 视频/仿真时间单调 | 通过 |
| 首帧对 base（含 yaw）最大误差 | 0 |
| 末帧对最后 `plan.to`（含 yaw）最大误差 | 0 |
| 独立折线 + yaw 重采样最大误差 | x/z 约 `7.45e-6 m`，yaw `4.63e-5 rad` |
| 实测位姿变化帧转移 | 568 |
| 现有 labeled moving frames | 565 |
| sidecar 7 个 ID 与帧资产集合 | 一致 |
| sidecar node 缺失/歧义 | 0 |
| GLB | 490,216 bytes，76 nodes，68 meshes，21 materials |
| GLB 内额外环境根 | `floor`、5 个 wall；无 camera/light 节点 |

**两个需要写进契约的细节：**

1. `step.t0/t1` 保留 3 位小数，`verts.time` 保留更高精度，端点最大差约 `0.448 ms`。这不是当前 demo 的渲染错误，但产品契约必须规定统一精度或明确容差；不能默认所有实现都用未写明的 `1e-6`。
2. “运动占比”用实测位姿变化与 `state` 标签会得到不同结果。门禁应使用实测值，标签只作诊断。

---

## 4. 推荐接口：RoomRenderPackage，而不是 robot SceneSpec

### 4.1 为什么不能复用 SceneSpec

- `agent-scenespec` 是单根机器人交换格式，要求 ROS REP-103 且 `root_link_names.length === 1`，见 [agent-scenespec.ts:134](../../RM/robomo/src/robot/agent-scenespec.ts#L134)。
- Antara 是房间尺度、多资产、带墙/开口、资产集合守恒的布局动画。
- Web 主链把 SceneSpec 转成 URDF 并进入 robot store；没有房间位姿导入路径。
- 现有 Three.js 场景主要支持刚体变换/材质；GLTF loader 没有 skin/morph 播放。

**结论：保留 SceneSpec 作为机器人契约；新增独立的房间视觉适配面。** 第一版甚至不需要再造一个大 JSON：把现有版本化文件组织成一个输入包即可。

### 4.2 P0 包结构

```text
room-render/
├─ transition_frames.json       # antara.transition.frames/1.0
├─ deform_assets.json          # deform.assets/1.0，实际绑定契约
├─ visuals/
│  └─ refined.glb              # P0 可暂时合并；P1 推荐按 asset id 分件
├─ provenance.json             # 或复用 antara.deform.package/1.0
└─ render_settings.json        # 分辨率、fps、engine、camera、HUD
```

P0 不发明第三份重复清单。产品化后若需要不可变发布/缓存，再引入 `robomo.room-render/1.0` **索引清单**，只引用 frames/sidecar/GLB 的内容哈希，不复制资产身份或位姿。

### 4.3 `deform.assets` 必须成为真契约

当前 1.0 已含 `id/node/category/footprint/materials`。P0 先修行为：渲染器必须接收 sidecar，按 sidecar 解析，不再靠同名节点猜测。

产品化字段建议放入 **`deform.assets/1.1`**，不要静默改变 1.0：

| 字段 | 要求 | 用途 |
| --- | --- | --- |
| `id` | 与 frames 资产 ID 一一对应 | 身份守恒 |
| `kind` | `furniture` / `environment` / `camera_target` | 环境不计入家具守恒 |
| `node` / `node_path` | 精确节点名/路径，全包唯一 | 无同名猜测 |
| `glb.uri` + `glb.sha256` | 包内相对路径 + 本地字节哈希 | 防换版 |
| `local_transform` | 显式矩阵或 TRS | 网格归一化不污染 frames 位姿 |
| `bounds` | 实测尺寸、轴、原点、归一化前后值 | 防止厘米/米和朝向漂移 |
| `materials` | 从实际 GLB material slots 读取 | 不写死 palette 列表 |
| `provenance` | backend、模型、参数、参考图哈希、时间 | 可复现与审计 |
| `visual_only: true` | 必填 | 阻止误入执行链 |

`footprint` 可继续引用 Antara IR 作为**视觉适配目标**，但必须标明它不是 GLB 实测，也不是物理真值。

### 4.4 环境几何分区

当前 GLB 同时含家具、地面、墙和 `cam_target`。允许两种实现，任选其一并写入契约：

- **P0 合并 GLB + sidecar 分区**：视频渲染只实例化 `kind=furniture` 的节点；房间墙地由 frames 重建。
- **P1 分件导出**：`visuals/<asset_id>.glb` 仅含该家具；`environment.glb` 可选且不参与资产守恒。

禁止“导入完整 GLB 后又 build_room”而不做分区。相机与灯光属于渲染设置，不应被当成家具资产。

### 4.5 坐标契约

建议房间内部坐标记为 `A`：x–z 地面、y 向上、米；yaw 绕 +Y。Blender 记为 `B`：x–y 地面、z 向上。

候选确定变换：

```text
B = Rx(+90°) · A
B.x =  A.x
B.y = -A.z
B.z =  A.y
yaw_B = yaw_A
```

当前渲染器使用 `root.location=(x,z,0)`、yaw 绕 Blender +Z，见 [antara_deform_render.py:337](../../RM/robomo/demo/antara_deform_render.py#L337)。这可能是既有 demo 的约定，也可能是反射/符号约定，不能直接当成通用真理。

**落地前必须过坐标测试**：原点、+x/+y/+z 三轴、yaw=0/±π/±π/2、跨 ±π 最短插值、家具局部变换、相机位置与 target。Web/Blender 对同一 frames 的屏幕投影或归一化物体包围盒要一致。

不要复用机器人的 `toRos/toWeb`：数值形式可能相似，但资产局部轴、根节点语义和机器人 REP-103 约定不同。

---

## 5. 真实图生 3D：先分件，再做异步任务

### 5.1 先解决“一张房图→七个身份”

完整风格化房图是一个合成结果。单次 Image-to-3D 不会自动返回七件带 Antara ID 的家具。推荐：

1. 白模阶段输出每件资产的 ROI/mask 或独立白模图。
2. 风格化阶段既出整房图，也产出与 asset id 绑定的分件参考图/裁剪图。
3. refine 阶段按 asset id 逐件提交；每件结果写回同一 sidecar。
4. 整房图用于构图确认；分件图用于几何生成。二者都保留参考哈希。

这正是 SceneSmith 给可复用设计：静态生成、机构检索、薄覆盖走不同路线；不能要求一个生成器承担所有资产语义。

### 5.2 Meshy 现行 API 边界

官方文档核对结果：

- `POST /openapi/v1/image-to-3d`，JSON `image_url` 支持公网 URL 或 base64 data URI。
- 可请求 `target_formats:["glb"]`、PBR、remesh、目标面数；`auto_size` 可估计真实高度并选 bottom/center origin。
- 轮询 `GET /openapi/v1/image-to-3d/:id`。
- 普通 Image-to-3D **没有文档化的 cancel endpoint**。
- `DELETE /openapi/v1/image-to-3d/:id` 是永久删除；`IN_PROGRESS` 时返回 409，任务继续。
- 非 Enterprise 结果最多保留 3 天；签名 URL 会过期，不能作为持久资产引用。
- 未找到普通图生 3D 的幂等键或输出轴/单位保证。

因此不能把本仓 v2 text-to-3D 的 `/cancel` 与 10 分钟超时直接复制到 v1 image-to-3D，见 [model3d.ts:242](../../RM/robomo/src/ai/domains/model3d.ts#L242)、[:363](../../RM/robomo/src/ai/domains/model3d.ts#L363)。

### 5.3 推荐任务状态

```text
submitted → pending → in_progress → download_pending → validating → succeeded
     │          │           │              │               └→ failed
     │          └───────────┴──────────────┴→ expired
     └→ create_unknown（不得自动重发）

任意非终态 → abandoned_locally（仅停止等待，不等于远端取消）
succeeded / failed / expired → delete_pending → deleted
delete_pending + 409 → remote_still_running
```

规则：

- 无 key、无有效分件参考图、输出不合法：fail-closed；不静默降级成 text-to-3D 或 mock。
- 本地持久化 `provider_task_id`、`created_at`、`expires_at`、请求参数与输入哈希；不存 key、不存签名下载 URL。
- 轮询遵循 `Retry-After`，否则 5 秒；429/5xx/状态请求超时按下一轮重试，不直接判任务失败。
- 至少等待 60 分钟再决定放弃；停止等待后保留 task id，之后可恢复查询。
- `SUCCEEDED` 立即下载到本地并计算 SHA256，然后验证；不能等用户下次打开再下载。
- create 请求超时且不知道是否已接收时进入 `create_unknown`，禁止盲目重发造成重复计费。
- `stop waiting`、`remote delete`、`remote task still running` 是三个结果，UI/API 不得都叫“已取消”。

### 5.4 输出验证与归一化

下载后必须：

1. 解析 GLB magic/version/chunk，确认 JSON/BIN 完整。
2. 检查 mesh/primitive/accessor 非空、索引合法、POSITION/NORMAL 无 NaN/Inf。
3. 记录实际 AABB、up/front 轴、底部原点、material slots、纹理是否打包。
4. 保留原始 GLB 与原始尺寸；另存视觉归一化变换。
5. 若按 Antara footprint 做视觉适配，标记 `normalization_source=visual_fit`，不得回写 IR 或物理字段。
6. 单件输出写入 sidecar 的 `asset id → glb → node_path` 绑定。

---

## 6. QA 分三条lane，禁止互相冒充

| Lane | Owner | 能证明什么 | 不能证明什么 |
| --- | --- | --- | --- |
| A 工程判定 | Antara | 守恒、几何、通行、扫掠、终态等 verdict | 画面是否好看、模型是否生成成功 |
| B 契约/资产 QA | 双方适配器 | 文件可解析、身份/时间/坐标/哈希/GLB 合法 | 真实家具可执行、路径安全 |
| C 渲染工件 QA | RoboMo | 画面非空、对象出现、运动发生、无重复环境、首中尾帧可检 | 工程放行、物理正确性 |

现有 `run_qa()` 只覆盖少量 B 类检查，且主要验证位姿表，不验证最终像素。产品化至少增加：

| ID | 门禁 |
| --- | --- |
| B01 | schema/version 精确匹配；必填字段、有限数、正整数 fps/frameCount |
| B02 | asset ID 全表唯一；每帧 ID 集合与资产集合完全一致 |
| B03 | `tVideo=i/fps`、时间严格递增；step/vert 时间精度与容差成文 |
| B04 | 首帧含 yaw 匹配 base；末帧含 yaw 匹配最后 plan.to，位置/角误差 ≤1e-3 |
| B05 | 每个 moving pose 对 timed polyline + 最短 yaw 重采样误差 ≤1e-3 |
| B06 | sidecar 与 frames 一对一；node/path 唯一；GLB 哈希匹配 |
| B07 | furniture/environment/camera_target 分区；禁止非预期环境根进入家具守恒 |
| B08 | GLB 可解码、几何非退化、无 NaN/Inf、材质/贴图引用完整 |
| B09 | provenance 覆盖 scene/plan/frames/sidecar/GLB/参考图/模型参数 |
| C01 | 首/中/尾及每个 step 边界抽帧非全黑、非空白、非缺件 |
| C02 | 预期家具节点确实参与渲染；重复 floor/wall 检测 |
| C03 | 运动用实测位姿或渲染变化证明，不信任 `state` 标签 |
| C04 | 相机裁切、资产尺度、坐标轴与 yaw round-trip 通过 |
| C05 | MP4 可解码、帧数/时长/fps 与 manifest 一致，HUD/水印存在 |

A lane 的 verdict 只做透传和哈希绑定。RoboMo 的 B/C 失败可以拒绝出片，但 B/C 通过不能把 Antara 的拒绝变成放行。

---

## 7. PRD 精确修改建议

**本轮只给建议，不直接修改**：[prd.md](../../prd.md) 与 [Antara PRD v1.5 §4.18](../../../space/md/prd/念间_PRD_v1.5.md#L457) 均有他人未提交内容或跨仓所有权，需由对应 owner 合并。

### 7.1 RoboMo PRD

| 位置 | 当前问题 | 建议修改 |
| --- | --- | --- |
| 开篇 Antara 定位注记，第 17 行 | 只说 frames + sidecar，未说明 sidecar 当前未被消费 | 改成“双入口：robot SceneSpec 主链 + RoomRenderPackage 视觉链”；写明 sidecar 是实际绑定、环境分区、visual-only、渲染 QA 不等于工程判定 |
| §4.3.5 视频生成与导出 | 只有通用 MP4/GLB/SceneSpec 导出 | 增加 RoomRenderPackage 输入、furniture/environment 分区、render manifest 与 QA 附件；不把房间包导成单根 SceneSpec |
| §4.5 质检引擎 | 四级都围绕机器人；视觉 QA 未开工 | 增加独立“契约/资产 QA + 渲染工件 QA”lane；明确不参与 Antara verdict，不反向覆盖工程判定 |
| §5.2/5.3 SceneSpec | “SceneSpec + PhysicsIR 唯一真相源”容易被误读为全项目唯一 | 限定为 robot 主链；新增 RoomRenderPackage 与 `deform.assets`，说明坐标、身份、内容哈希和版本边界 |
| §5.5 AI Model Harness | 状态写“仅 Job 雏形与 mock”，但已有真实 Meshy v2 text-to-3D | 更新真实状态；新增 `model.generate_image` 的 submit/get/resume/delete；区分本地停止、远端删除、409 仍在运行 |
| §5.7.1 能力矩阵 | `model.generate_image` 只写 Meshy/Instant3D、RC | 增加真实/规划状态、输入约束、GLB 验证与视觉归一化；禁止跨模态静默 fallback |
| §5.7.2 适配器接口 | 只有 `call/cancel/getJob` 的笼统 Promise 模型 | 长任务增加 `submit/get/resume/delete`，返回 provider task id、created/expires、可恢复性与远端状态；cancel 改为能力声明 |
| §5.7.6 Blender 适配器 | 输入只有 SceneSpec | 改为 `RobotSceneSpec | RoomRenderPackage` 两个编译入口；Blender 房间编译不经过 URDF |
| §8 竞品分析 | 对 Meshy/SceneSmith 的机制着墨少 | 增加“单件图生 3D ≠ 房间身份资产”“静态生成 ≠ 机构检索”“签名 URL ≠ 持久资产” |
| §10 路线图 | Antara 产品化没有独立轨道 | 增加 P0 契约闭环 → P1 真实 refine → P2 只读房间预览 → P3 F26 资产登记；与暂缓的视觉隐空间层解耦 |
| §11 测试策略 | 主要是 FK/机器人链路 | 增加跨仓 golden contract tests、ID 守恒、yaw/坐标 round-trip、GLB 绑定、异步任务恢复、重复环境检测、首中尾抽帧 |

建议替换开篇定位注记的核心句：

> RoboMo 对 Antara 提供独立的房间视觉生产入口，输入为版本化 frames、visual asset sidecar、本地 GLB/贴图与 provenance；Robot SceneSpec 不被扩展为房间多资产格式。Antara 保留判定与编排，RoboMo 只消费其 verdict 与视觉输入，产出渲染工件及视觉 QA；细化网格永不进入判定链，动画不是工程证据。

### 7.2 Antara PRD v1.5 §4.18

| 位置 | 建议修改 |
| --- | --- |
| 阶段④“现状” | 更新陈旧描述：已有 `demo/antara_deform_render.py` 的 GLB 视频入口；robot Blender compiler 的 STL 限制也已不是当前事实 |
| sidecar 契约 | 从“设计上绑定”改成“渲染器必须消费的唯一绑定”；补 node/path、GLB 哈希、kind、local_transform、bounds、provenance；1.0 与 1.1 分版 |
| 四阶段管线 | 在②③之间增加“分件/掩膜”步骤：整房风格图用于确认，asset-bound 分件图用于逐件 refine |
| 真实 refine | 增加 v1 Image-to-3D 异步状态、恢复、删除、3 天保留期与立即本地下载；无 key fail-closed，不降级 text-to-3D |
| 环境资产 | 明确 floor/walls/openings/camera/light 不属于家具 asset set；导出 GLB 必须分区 |
| 时间契约 | 规定 `tVideo/tSim/step/vert` 的精度与容差；补有限数、单调、frameCount、ID 集合检查 |
| 验收 | 保留首末态与 1e-3 口径，同时加入 sidecar 绑定、坐标 round-trip、GLB 合法性、实测运动和最终像素抽帧 |
| 阶段恢复 | 明确 `--stage X` 是“从头跑到 X”还是“只跑 X”；二者命令分开，避免隐式重跑 |
| D37 | 冻结 stylize/refine 适配器输入输出与 provenance；模型对比只替换后端，不改资产身份和判定链 |

---

## 8. 分期开发与最小验收

### P0：契约闭环与去重（先做，不碰 Web 主链）

**范围**

- pipeline 把 `--sidecar` 传给视频渲染器。
- 渲染器按 sidecar 绑定节点，校验 ID 集合、唯一 node、GLB 哈希。
- GLB 环境分区，禁止重复 floor/wall。
- 统一时间精度/容差；首帧 QA 加入 yaw；守恒改为精确 ID 集合。
- 输出独立 contract/asset QA 报告。
- 明确 `--stage` 语义。

**最小验收**

- 现有 7 资产/576 帧 fixture：0 缺绑定、0 ID 差异、0 非预期环境家具、首末态误差 0、折线/yaw 误差 ≤1e-3。
- 故障注入：删一个 sidecar node、重命名节点、替换 GLB、重复资产 ID、NaN、倒序时间，均 fail-closed。
- 不新增真实 API 依赖，不需要 key。

### P1：真实单件 Image-to-3D

**范围**

- 白模导出 asset ROI/mask。
- 在 RoboMo 实现 v1 Image-to-3D provider；Antara adapter 只做编排与 provenance。
- 持久化异步 job、恢复查询、立即下载、GLB 验证、视觉归一化、sidecar 1.1。
- 每件资产独立任务，不把整房一次生成冒充七件资产。

**最小验收**

- 先用一个家具参考图跑通 create→poll→download→validate→sidecar。
- 模拟 429、5xx、轮询超时、进程重启、结果过期、下载失败、删除 409。
- 无 key、无参考图、text-to-3D 不可作为静默替代。
- 最终包不含签名 URL 或 key，只有本地内容哈希。

### P2：只读房间预览与渲染 QA

**范围**

- 独立 room preview 入口/模块，直接消费 RoomRenderPackage。
- 不写入 robot Zustand store，不进入机器人时间线。
- Three.js 按 sidecar 加载家具，frames 驱动刚体位姿；环境单独加载。
- 首/中/尾/step 边界抽帧、非空检测、重复环境检测、跨引擎坐标对拍。

**最小验收**

- 同一 frames 下 Web/Blender 的家具 ID、位姿、yaw、相机投影/归一化包围盒一致。
- 只读预览不能修改 Antara 资产集合或制造 verdict。
- 浏览器控制台无错误；缺 GLB/缺贴图/缺 sidecar 明确失败。

### P3：资产登记与机构路由

**范围**

- 静态生成资产与 articulated retrieval 分路。
- 进入 F26 时单独登记 link/joint/limit/能力/许可/版本。
- 复用原始机构表示与默认姿态视觉表示分离的设计。
- 生成视觉资产仍默认 `visual_only`，不会因“看起来能开门”获得执行能力。

**最小验收**

- 同一视觉外观可分别标记 static visual 与 articulated registered，下游能力完全不同。
- 缺关节/限位/能力声明时拒绝进入执行链。
- 许可、来源、资产版本、参考图与模型参数完整。

---

## 9. SceneSmith 可复用设计与不能照搬之处

精确 revision：`67cc408fd38334b4a926efef45e284302ed5055b`；九文件清单与 SHA256 见 [scenesmith-source-manifest.json](antara-bridge/scenesmith-source-manifest.json)。

### 可复用

1. **双表示**：articulated 原始 SDF 保留 link/joint；另合并默认姿态视觉网格供吸附/碰撞检查，见 `asset_manager.py:1464-1525`。
2. **静态/机构/薄覆盖分流**：不同资产不硬塞同一个生成器。
3. **显式 canonicalization**：Y-up GLTF→Blender Z-up，家具底部 z=0、XY 居中；壁挂/吊顶另有规则，见 `mesh_canonicalization.py:34-50`。
4. **机构检索**：type 过滤→CLIP top-k→有尺寸时按 bbox L1 重排，见 `retrieval.py:127-204`。
5. **来源与候选验证**：保留 dataset/object ID，逐候选做视觉验证，失败有界重试。

### 不能照搬

- 实际 canonicalization 矩阵在快照外 BlenderServer；源码声明还存在 Y-up/Z-up 注释冲突，必须自己测。
- articulated 默认质量/材料、无质量守恒校验、无惯量估计，不能用于可信物理。
- 视觉凸分解不等于真实空心/接触结构。
- 同对象全部 link 关闭自碰撞过宽，见 `sdf_generator.py:435-494`。
- 验证 suggestions 只记日志，没有回灌下一轮；转换失败不重试。
- 论文/设计报告与精确源码实现要分开，不能把论文声称的机制当成当前 revision 已实现。

---

## 10. 非目标与风险

### 非目标

- 不在 RoboMo 重写 Antara 的几何、通行、扫掠、终态或安全判定。
- 不把细化 GLB、PBR、动画或视觉 QA 当作物理/执行证据。
- 不把房间包伪装成单根 robot SceneSpec。
- 不在无 key/无参考图时静默换模型、换模态或输出 mock。
- 不在本轮重跑全部 84 项目，也不把 marketing 页当实现证据。
- 不在未核对许可前把外部 3D 资产库直接用于生产。

### 主要风险

| 风险 | 缓解 |
| --- | --- |
| 分件参考图丢失身份 | mask/ROI 与 asset id 绑定；整房图与分件图分别存哈希 |
| 坐标/轴/原点漂移 | 显式矩阵、原始+归一化双记录、round-trip 测试 |
| 异步任务重复计费 | create_unknown 不自动重发；持久 task id；只有明确终态才删除 |
| 3 天后结果失效 | SUCCEEDED 立即下载；本地内容哈希；签名 URL 不入库 |
| GLB 混入环境/相机 | sidecar kind 分区；渲染白名单实例化 |
| 视觉模型被误当机构资产 | visual_only 默认；F26 单独能力登记 |
| 跨仓 PRD 口径漂移 | 以 Antara §4.18 为形变定义源；RoboMo 只写基础设施边界与状态 |
| 多 agent 覆盖未提交文件 | 先在 AGENTS/AGENT_BOARD 认领；只改自己的行；不 stash/覆盖/代提交 |

---

## 11. 证据索引

### 本地证据

- [Antara REA Evidence](antara-bridge/antara-deform.evidence.json)
- [RoboMo REA Evidence](antara-bridge/robomo-model3d-small.evidence.json)
- [SceneSmith 精确源码清单](antara-bridge/scenesmith-source-manifest.json)
- [黄金 fixture/GLB 审计](antara-bridge/golden-fixture-audit.json)
- [既有 84 项目 REA 报告](../../../space/md/report/research/念间_调研_REA项目逆向与PRD映射_v0.1.md)

### 关键源码哈希（2026-11-24 采样）

| 文件 | SHA256 |
| --- | --- |
| Antara `export_transition_frames.js` | `903eb74f54146346eb90e92411ad9b15fa6a1fc694248ec6b5ab2c7736319e6d` |
| Antara `deform_pipeline.js` | `29677e620ab081e4cb739a2f149646a795060d21b6ffa4ed5631eb9b224c9c53` |
| Antara `refine_adapter.js` | `05d983ce21f21b9346c5bb41d25baae05c1805c7fefb4ab9bf2f85f0869e6ecf` |
| RoboMo `antara_deform_render.py`（他人未提交） | `087eaa987004fbb57987ccee165514646d995f89c648490351ab45c186cb4a89` |
| RoboMo `model3d.ts` | `e7a56c5b1ec7bf0f7e213449df87352ddd6952fa65ebddc3a6da9b2421652d45` |
| `refined.glb` | `aabcdebf5328e3c6065ac2325912e2aa4f17cd0c94a09b8b0c6cc169756e95d9` |

### 官方外部来源

- [Meshy Image to 3D API](https://docs.meshy.ai/en/api/image-to-3d)
- [Meshy Task Lifecycle](https://docs.meshy.ai/en/api/task-lifecycle)
- [Meshy Asset Retention](https://docs.meshy.ai/en/api/asset-retention)
- [SceneSmith 源码仓库](https://github.com/nepfaff/scenesmith)
- [SceneSmith 论文](https://arxiv.org/html/2602.09153v2)
- [PhyScene 官方摘要](https://openaccess.thecvf.com/content/CVPR2024/html/Yang_PhyScene_Physically_Interactable_3D_Scene_Synthesis_for_Embodied_AI_CVPR_2024_paper.html)

**交付状态**：研究报告与证据已落地；未改生产代码、未改 PRD、未提交、未 push。

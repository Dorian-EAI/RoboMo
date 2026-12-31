# RoboMo REA 交接

目标是打通一个可重放的机器人镜头。机器人进入房间，接近柜子，开门或拉抽屉，再从同一份 `SceneSpec` 在 Web 预览并导出视频。先打通一件外部关节资产的导入和验收，再扩展房间生成与世界模型接入。

## 接手状态 · 2026-11-23

下一轮优先深入 **GLB 保真出片、物理字段与缺失值、真实机构的仿真编译**。这三项直接决定已有 HERON 资产能否从运动学演示继续成为可编辑、可验收的内容与仿真工程。完整方向索引见 [REA 方向清单 HTML](research/rea/REA方向清单-r1.html)，本文后半部列出十项可接手的研究任务。

已有滑动轴修复、HERON 储物柜 / 烤箱导入、跨端 FK、名义机械臂可达性、运动包络、相机放置与导出字段验收。11 月 18 日的同源出片采用包围盒代理，动力学接触和稳定性仍待实测。已有运行数值沿用当日记录，本次新增内容是代码核对与下一轮研究安排。

本轮补入的重点项目包括 Blender glTF 导入器、NVIDIA SimReady Foundation、Horizon Robotics EmbodiedGen 和 ManiSkill。它们分别帮助追查资产保真、规则验证、生成资产的物理来源，以及任务状态和接触验收。新项目目前完成公开入口核对，后续需取得固定版本源码、样件和实际运行证据。

## 已验证的证据

- **Scalabot HERON-Spatial Intelligence / URDream**。REA 跟到官网查看器的实际加载路径。查看器用 `joint_frame__` 节点确定坐标系，从 `joint_motion__` 节点的 `extras` 读取类型、轴向和限位。储物柜有 8 个 0–0.18 m 的滑动关节，烤箱门铰链为 0–85°。已检查两份预览 GLB 和查看器，生成器内部及完整 URDF 的物理参数待验证。[技术说明](https://scalabot.noetixrobotics.com/en/blog/spatial-intelligence) · [储物柜 GLB](https://scalabot-cdn.noetixrobotics.com/glb/models/t0059/articulated-web.glb) · [烤箱 GLB](https://scalabot-cdn.noetixrobotics.com/glb/models/t0195/articulated-web.glb)
- **NVIDIA USDCraft**。两份 USDZ 均有刚体、碰撞体和质量 schema。微波炉门 0–105°，书架双抽屉 0–0.20 m。转换坐标和单位后，可动关节的父子链接、轴线、枢轴和限位与浏览器 JSON 一致。微波炉的浏览器 JSON 额外有一个电源线固定连接，可作为格式转换验收时的差异样例。[公开代码](https://github.com/NVlabs/USDCraft/tree/46fec187bdce40845c30863a56143047edc4a263) · [样件](https://nvlabs.github.io/USDCraft/v1/)
- **PhyScene**。由平面图生成布局，用碰撞、边界、机器人可达性引导采样，再从 GAPartNet 检索关节资产。代码用扩张包围盒近似开门净空。RoboMo 可以直接以实际关节扫掠和规划结果做验收。[PhyScene 优化器](https://github.com/PhyScene/PhyScene/blob/50a32af9b114448d89e002b2d06e86bccdcec202/models/optimizer/collision.py#L218)
- **World Labs Atlas / Spark 和 NVIDIA Cosmos**。Atlas 适合接背景、相机路径和粗碰撞代理，Spark 适合 Web splat 浏览。Cosmos Sim-Transfer 适合用深度、分割约束视频增强。HERON-WM 和 Cosmos Bimanual 适合在候选动作阶段预演，再交给求解器与质量检查验收。[Atlas API](https://docs.atlas.worldlabs.ai/task-overview) · [Spark](https://github.com/sparkjsdev/spark) · [Cosmos](https://research.nvidia.com/labs/cosmos-lab/cosmos-simulation/) · [HERON-WM](https://scalabot.noetixrobotics.com/en/blog/wm)

11 月 17 日的证据包含 REA 静态结果、公开源码、GLB/OpenUSD 字段与本地运动学回放。外部样件在物理求解器里的接触、受力和稳定性待实测。接手时先读 `AGENTS.md` 与 `git status --short`，确认当前认领及工作区改动。

## 已修复的滑动关节与回归入口

已在 c20d469 修复。原 prismatic 分支把关节局部轴直接用于父坐标系的平移，现已先应用关节原点的旋转。URDF 的正确顺序是 `parent_from_child = joint_origin × joint_motion(q)`。当 `origin.rpy = [π/2, 0, 0]`、局部轴为 `[0, 1, 0]`、位移为 `0.18 m` 时，Three.js 坐标应得到 `[0, 0.18, 0]`，历史故障值约为 `[0, 0, -0.18]`。已有本例及零原点旋转的回归，对照 Python 变换顺序。[Web 实现](RM/robomo/src/robot/urdf-loader.ts) · [Python 正向运动学](RM/robomotion/src/robomotion/kinematics.py)

在仓库根目录运行以下回归，依赖现有 Web `node_modules` 中的 `esbuild`。当前预期退出码为 `0`。

```bash
(
  set -eu
  repro_dir=$(mktemp -d)
  trap 'rm -rf "$repro_dir"' EXIT
  RM/robomo/node_modules/.bin/esbuild --loader=ts --bundle --platform=node \
    --log-level=error --outfile="$repro_dir/repro.cjs" <<'TS'
import { buildURDFRobot, setURDFJointAngle } from './RM/robomo/src/robot/urdf-loader.ts';
import type { URDFJoint, URDFLink } from './RM/robomo/src/robot/urdf-loader.ts';

const joint: URDFJoint = {
  name: 'slide', type: 'prismatic', parent: 'cabinet', child: 'drawer',
  origin: { xyz: [0, 0, 0], rpy: [Math.PI / 2, 0, 0] },
  axis: [0, 1, 0],
};
const links = new Map<string, URDFLink>(['cabinet', 'drawer'].map(name => [
  name, { name, visuals: [], collisions: [] },
]));
const rig = buildURDFRobot({
  name: 'cabinet', rootLink: 'cabinet', links, materials: new Map(),
  joints: new Map([[joint.name, joint]]),
});
setURDFJointAngle(rig, joint.name, 0.18);
const actual = rig.joints.get(joint.name)!.object.position.toArray();
const expected = [0, 0.18, 0];
console.log({ actual, expected });
process.exitCode = actual.every((value, i) => Math.abs(value - expected[i]) < 1e-8) ? 0 : 1;
TS
  node "$repro_dir/repro.cjs"
)
```

## 接着做的三步

1. **导入一个资产。** 优先用一份可公开下载的 USDCraft 样件验证关节语义和物理字段，或用最小 URDF 固定回归数据。归一化长度与角度单位、父子链、枢轴、轴向和限位。`PhysicsIR` 记录质量、惯量、碰撞体和来源，保留缺失字段的状态。HERON GLB 可作为额外的运动学测试输入。[SceneSpec PRD](prd.md#53-scenespec-数据模型) · [Python SceneSpec](RM/robomotion/src/robomotion/models.py#L753) · [Web 交换格式](RM/robomo/src/robot/agent-scenespec.ts#L42) · [PhysicsIR](RM/robomo/src/robot/physics-ir.ts#L44)
2. **跑通一次交互。** 在小场景里做同一条开门或拉抽屉轨迹。验收 Web 与 Python 在闭合、中间、限位三处的姿态一致，运动包络没有非预期碰撞，机器人能接近并够到把手。需要动力学时再验证接触和稳定性，记录引擎、测试条件与结果。
3. **从同一状态导出镜头。** 复用关节轨迹和 `camera_trajectory` 输出原始视频。后续加入 Atlas 背景或 Cosmos 增强时，用同一帧号比较门板姿态、手爪位置和接触时序。候选动作预测和房间批量生成放到这个用例验收后。
   - **2026-11-18 验收通过**：`npm run smoke:heron-shot`（[smoke-heron-shot.mjs](RM/robomo/scripts/smoke-heron-shot.mjs)）。同一份 HERON 储物柜 SceneSpec（`drawer_r1c1_slide` 0→0.18 m、2 s @ 12 fps、easeInOut、固定相机）喂两侧。
     - Web：Three.js WebGL（SwiftShader）离线逐帧导出 1920×1080 h264 60 帧；数值质检 24 过 / 8 警 / 0 错（L2 运动学 PhysicsIR；警告为静止抽屉的「频繁接近限位」误报）。
     - Python：`robomotion recompile --render` → Blender Cycles CPU 16 samples、640×360 h264 25 帧，QA 通过（GLB 源缺速度/加速度/jerk 限位，如实记警告）。
     - 同时间点 t=0/1/2 s 抽帧（Web n0/n30/n59，Blender n0/n12/n24）：抽屉姿态两侧一致，闭→半开 0.09 m→全开 0.18 m；FK 一致性 1e-9（`npm run verify:assets`）。证据在 `.screenshots/heron-shot/`（gitignored）：scene_spec.json、两侧视频、web-qa.json、blender/qa_report.json、6 张帧图、summary.json。
     - 已知缺口：③ Blender 仅 STL/AABB 代理盒，GLB 直入未开工（该缺口已在 2026-11-24 第二轮及 2026-11-26 第三轮关闭，见下文 P0-1）。
     - **2026-11-18 缺口①关闭（产品侧导出对齐）**：`exportAgentSceneSpec` 按契约自补缺失必填字段——rig 身份/provenance 由 asset 推导、逐关节 limit 单位按类型推导、intent.prompt 由镜头参数推导；`asset.source_sha256` 缺源字节时取交换表示（asset+rig）的 SHA-256 内容摘要（同步实现 [sha256.ts](RM/robomo/src/robot/sha256.ts)，测试与 node:crypto 交叉校验），provenance 显式注明摘要对象；调用方已给的值原样透传。冒烟脚本只给它真正知道的 GLB 字节哈希，删除脚本侧补齐。验收：articulated-glb 83/83（[10] 自补/透传、[11] sha 交叉校验）、tsc 干净；裸 source（零补齐）导出直接过 `robomotion recompile` 的 pydantic + QA 门（qa_passed true）；冒烟复跑 exit 0（脚本侧零补齐，QC 24 过 / 8 警 / 0 错不变，Blender QA 过）。
     - **2026-11-18 缺口②关闭（相机放置契约）**：根因是 Viewport 的显示放置（零姿态包围盒水平居中 + 垂直落地，本柜约 0.5 m）没进交换契约——导出相机是显示坐标，Blender 却把它套在原点居中的 rig 上。修复：`computeURDFPlacement` 把放置 P 发布到 store；交换 `camera_trajectory` 统一 spec 坐标（导出 = 显示 − P）；Web `loadProject` 导入时给 spec 相机加回 P（仅当无 `metadata.robomo_web.tracks`，往返不叠加）；Blender `_display_placement` 算同一 P 并同时作用于 world_root 与相机。验证：headless Blender 与 Node 的 NDC 探针逐项相同（转换链本就正确，只差放置）；回归 articulated-glb 70/70（含相机往返）、Python 174 全绿；冒烟复跑 exit 0、QC 24/8/0 不变，六帧目检两侧归一化轮廓一致（左 ≈0.36W、右 ≈0.69W、底 ≈0.84H、同位裁顶），抽屉闭→半开→全开进程一致；残余差异仅背景/材质/光照/分辨率。

## 本机证据索引

[本轮 REA 证据、各仓库提交、样件 URL 与 SHA-256、坐标回放结果](/Users/dorian/.codex/visualizations/2026/11/16/01a1e3b9-24e8-74e1-adf7-aaea6a67c350/robomo-sim-ready-evidence.json) · [此前 REA 项目全景证据](/Users/dorian/.codex/visualizations/2026/11/16/01a1e3b9-24e8-74e1-adf7-aaea6a67c350/robomo-rea-evidence.json)。索引位于本机 Codex 会话目录，换环境可从上面的公开来源重新获取样件。

## 下一轮深入 REA 的十项任务

P0 优先解决当前导入、编译和验收缺口。P1 在同一个机器人操作场景上增加交互、环境与模型服务。P2 适合在有观测真值和基线之后做方法实验。以下优先级是本轮建议，每项都可先交付研究证据和最小复现，再决定产品实现范围。

### P0-1 · 原始 GLB 从 Web 到 Blender 的保真出片

- **深入项目**　Blender 官方 glTF 导入器、USDCraft 的 USD / URDF 导出模块。RoboDK 的录制与 Blender 导出作为交付体验对照。[Blender 导入器源码](https://github.com/KhronosGroup/glTF-Blender-IO) · [USDCraft](https://github.com/NVlabs/USDCraft) · [RoboDK→Blender](https://robodk.com/doc/en/Blender-Exporting-RoboDK-simulation-Blender.html)
- **当前状态（2026-11-27）**　SceneSpec 的显式 GLB visual 已贯通 Web 视口与 Blender 编译器，按原始节点身份和 link-relative TRS 渲染真实网格；AABB 仍只作碰撞代理。HERON 首/中/尾关节、世界 AABB、屏幕 AABB 与烤箱 29 材质/2 贴图均已完成双端对拍。SceneSpec 视觉源现已复用 F26 的严格自包含 GLB 校验，容器、场景图、几何/材质/贴图语义、外部依赖与 secret 均在 `GLTFLoader` 前 fail-closed。剩余是像素级光照一致性，以及任意 glTF 全特性兼容（严格门禁不等于完整特性支持）。[GLB 视觉源](RM/robomo/src/robot/glb-visual-source.ts) · [共享严格校验](RM/robomo/src/room/glb-validation.ts) · [Blender 编译器](RM/robomotion/src/robomotion/blender_compiler.py) · [第五轮烤箱证据](research/rea/p0-1/web-blender-oven-r5/summary.json)
- **要追的链路**　GLB 分件与节点标识 → 关节父子关系 → 网格 / 材质 / 纹理 → Blender 对象 → 重编译。重点追嵌套变换、单位、非均匀缩放和节点重命名时的对应关系。
- **最小验证**　用现有柜子和烤箱，在闭合、中间、全开三处比较连杆矩阵、轮廓和相机构图。搬动项目目录后重新打开，再导出一次，核对资源是否完整。
- **交接产物**　一份资源引用与坐标映射说明、可重放的导入用例、双端同时间点帧图，以及明确列出未支持材质特性的报告。
- **2026-11-24 P0-1 首轮完成（导入器探针，未做同帧图）**。Blender 5.3.0 / 自带 glTF 5.3.43 实际载入两份 HERON GLB：节点名 44/44 与 69/69 全保真，枢轴满足 `Blender = Rx(+90)(Web)` 且误差 0 m，逐顶点反变换后 AABB 与 Web 解析差 1e-8 m；烤箱 2 张贴图、29 材质被导入。探针同时查出 Web `linkLocalBox` 只读 `primitives[0]`，抽屉/烤箱 AABB 漏几何（差 0.37–0.39 m），已修复并留修复前后 dump。报告与命令见 [P0-1 探针 r1](research/rea/P0-1-GLB导入器探针-r1.md)。剩余：`blender_compiler.py` 仍只收 STL，真实网格未进出片链路；同时间点帧图与非均匀缩放/材质参数对照未做。
- **2026-11-24 P0-1 第二轮完成（Blender 保真出片）**。`toSceneSpecRigWithGLBMeshes` 让 SceneSpec 的 9 个 visuals 直接引用 HERON GLB 节点，`blender_compiler.py` 增加 GLB mesh 分支（一次导入、按节点名复制、带原材质）；`node scripts/smoke-heron-glb-blender.mjs` 出片通过：h264 640×360 / 25 帧 / QA 通过，抽帧可见带把手的真实网格，像素强变化定位在顶层抽屉。修复 `Object.copy()` 未 link 到场景集合导致空视频的 bug。报告见 [P0-1 保真出片 r2](research/rea/P0-1-GLB保真出片-r2.md)。当时剩余：Web 视口仍无 GLB 网格加载器（显示占位盒），双端同帧轮廓对比、烤箱多材质出片、PBR 参数对照未做。
- **2026-11-26 P0-1 第三轮完成（Web 真实节点视觉与双端同帧对拍）**。新增 [glb-visual-source.ts](RM/robomo/src/robot/glb-visual-source.ts)，通过 GLTFLoader parser associations 保留 `glb:<node>#idx` 与 `link__*` 相对 TRS、multi-primitive、材质/贴图；SceneSpec→URDFRobot→Viewport 不再落占位盒。放置/相机按真实子树计算，缺源、坏哈希、缺/空节点、重名与外部资源 fail-closed。Blender 从原始 GLB JSON 求节点世界矩阵，并还原导入器烘焙的 `Rx(+90°)`。`npm run smoke:heron-glb -- research/rea/p0-1/web-blender-glb-r3` 通过：17 网格/17 材质，关节最大误差 `7.152557379708213e-9`、世界 AABB `9.586801757999197e-8 m`、屏幕 AABB `2.0702509972991834e-7`，Blender 25 帧 QA 通过；[summary.json](research/rea/p0-1/web-blender-glb-r3/summary.json) 明确 `visualOnly:true`、`engineeringValidation:false`。Web 22/22、Python 334 passed、tsc/build/verify 与既有 AABB 冒烟均通过；未提交、未 push。剩余边界与“当前状态”一致。
- **2026-11-27 P0-1 第四轮完成（烤箱多材质/贴图实证对拍）**。新增 `npm run smoke:heron-oven-glb -- <outputDir>` 与 Blender 材质探针；真实烤箱 14 visuals / 29 primitive / 29 材质 / 2 PNG 在 Web 与 Blender 全部一致，base color、metallic、roughness、opacity、alpha mode、double-sided、有效 emissive 最大标量误差 **0**。Web 实际贴图与源 PNG 分别解码后的 RGBA 哈希一致且为 sRGB；Blender packed PNG 保持源字节哈希，`texCoord=1` 对应 `UVMap.001`。Blender 640×360 h264/25 帧 QA 通过，Edge 导入、85° 开门与缺 GLB 失败链路通过；证据 [summary.json](research/rea/p0-1/web-blender-oven-r4/summary.json) 明确 `visualOnly:true`、`engineeringValidation:false`。Web 22/22、Python 334 passed、tsc/build/verify 与 Ruff 均通过；未提交、未 push。仍未做像素级光照一致性与任意 glTF 全特性验证。
- **2026-11-27 P0-1 第五轮完成（SceneSpec GLB 严格语义门禁）**。新增 [glb-validation.ts](RM/robomo/src/room/glb-validation.ts)，把 F26 的自包含 GLB 校验抽成共享纯模块；`loadGLBVisualSources` 现在在 `GLTFLoader.parseAsync` 前校验容器、默认场景可达性、唯一节点名、单父无环、buffer/accessor/primitive/material/texture/morph、外部依赖与 secret/signature URL，并要求 `glb:<node>#idx` 位于可达树。保留 `node_<index>` 生成名但拒绝与显式名冲突；场景图遍历改为迭代，新增 20,000 节点深链回归。柜子与烤箱真实 GLB 均重新通过 Web/Blender 冒烟，柜子关节/世界/屏幕误差仍为 `7.152557379708213e-9` / `9.586801757999197e-8 m` / `2.0702509972991834e-7`，烤箱 29 材质/2 贴图最大标量误差仍为 **0**；证据 [柜子 summary](research/rea/p0-1/web-blender-cabinet-r5/summary.json) 与 [烤箱 summary](research/rea/p0-1/web-blender-oven-r5/summary.json) 均明确 `visualOnly:true`、`engineeringValidation:false`。Web 22/22、Python 334 passed、tsc/build/verify（8160 矩阵/0 失败）与范围空白检查通过；未提交、未 push。严格门禁仍不等于完整 glTF 特性支持，也不证明物理或执行能力。

### P0-2 · 缺失物理字段怎样贯穿验证与格式转换

- **深入项目**　NVIDIA SimReady Foundation 的 profile → requirement → validator，USDCraft 的物理完整性检查，EmbodiedGen 的尺度、质量、摩擦估计与碰撞代理生成。[SimReady Foundation](https://github.com/NVIDIA/simready-foundation) · [验证流程](https://github.com/NVIDIA/simready-foundation/blob/main/nv_core/sr_specs/docs/guides/validate_workflow.md) · [EmbodiedGen](https://github.com/HorizonRobotics/EmbodiedGen)
- **当前状态（2026-11-27 第二轮已收口）**　`toPhysicsIR` 用 `value: 0, source: default` 加 `missingFields` 表示缺失质量、质心和惯量。首轮已让显式缺失/非法惯量不再判 L3；第二轮把同一字段规则接入 MJCF/SDF 导出与物理补全：运动连杆和动态场景物体缺质量、质心或正定惯量时拒绝导出，固定体缺动力学写显式注释，补全按字段执行且不覆盖实测值。[共享字段判定](RM/robomo/src/robot/physics-ir.ts) · [MJCF 导出](RM/robomo/src/robot/mjcf-export.ts) · [SDF 导出](RM/robomo/src/robot/sdf-export.ts) · [物理补全](RM/robomo/src/robot/physics-completion.ts)
- **要追的链路**　资产原值或模型估计 → 来源与单位 → 字段检查 → profile 结果 → 导出后再次检查。特别核对估计值、缺失值、实际为零的值和碰撞代理如何各自保留。
- **最小验证**　准备正常资产、缺惯量、缺速度上限、零质量和不合法惯量的对照输入。检查每个状态如何进入报告，以及导出后能否定位到原字段。
- **交接产物**　字段与规则对照、五类输入的实际报告、缺失值消费路径清单。记录所选 profile 和版本，以及哪些检查属于静态规则、哪些需要实际求解。
- **2026-11-23 P0-2 首轮完成（未引入外部 profile）**。审计确认 `missingFields` 此前只有写入方、没有生产消费者；`evaluatePhysicsLevel` 只按字段存在判 L3，显式缺失的 0 与负惯量都能冒充动力学级，让物理 QC 在假数据上空转。已最小修复：L3 要求质量/惯量未被标缺失且惯量对角有限非负，L2 及以下判定未动。五类对照输入改前(level 3,3,3,3,3)→改后(3,2,3,3,2)，全量序列化 diff 仅两处 level，基线/修复快照与 20 行 diff 留档 `research/rea/physics-missing-*.json|diff`。回归新增 18 项、全套 10/10、`npm run verify` 失败 0、Python 246 passed。字段规则对照、消费路径清单与未修风险见 [P0-2 审计报告](research/rea/P0-2-物理缺失字段审计-r1.md)。剩余：MJCF/SDF 静默省略 inertial 无法反查原因、非法惯量仍原值导出、补全模块不识别逐字段缺失；均未在本轮修复。
- **2026-11-27 P0-2 第二轮完成（导出与补全传播）**。新增共享严格字段判定：质量必须有限且为正、质心必须有限三维、惯量必须有限且正定。MJCF 程序化臂与真实 URDF 树、SDF 运动连杆均 fail-closed；固定体允许缺动力学但写显式 XML 注释，字段存在但非法仍拒绝。动态场景物体缺质量不再静默退化为无惯量自由体。物理补全改为逐 link/逐字段处理 `missingFields`，保留已实测质量/质心，只补缺失或非法字段；仅补惯量时按保留质量缩放估计张量，并只清除已补标记。定向 `physics-missing-fields` 49/49、Web 22/22、Python 334 passed、tsc/build、`npm run verify`（8160 矩阵/0 失败、最差残差 0.096 mm）与范围空白检查通过。详见 [P0-2 审计报告 r2 收口](research/rea/P0-2-物理缺失字段审计-r1.md)。未引入外部 profile，估计值仍标 estimated；本轮未 commit/push。

### P0-3 · 真实机构怎样编译进求解器并完成一次操作

- **深入项目**　MuJoCo 模型语义、ManiSkill 的柜门 / 抽屉任务，以及 EmbodiedGen 的抓取质量评估入口。先选一个运行时完成最小用例。[MuJoCo XML](https://mujoco.readthedocs.io/en/stable/XMLreference.html) · [ManiSkill 移动操作任务](https://maniskill.readthedocs.io/en/latest/tasks/mobile_manipulation/index.html) · [EmbodiedGen](https://github.com/HorizonRobotics/EmbodiedGen)
- **当前状态（2026-11-27）**　真实 URDF 关节树分支已进入 `buildMJCF`，支持 fixed/revolute/continuous/prismatic，保留原程序化臂路径；fixed 关节的局部 `xyz/rpy` 已写入子 body 的 `pos/quat`，不再静默落回父连杆原点。RightPanel 导出/预览传入真实 URDF 并控制全部独立关节。已知参数抽屉已在 MuJoCo 3.12.0 跑通完整操作闭环，P0-3.1 已补 3720 子步轨迹、完整接触日志与失败帧；P0-3.3 已贯通 mimic 独立自由度收敛、Three 递归派生与 MJCF equality。剩余是任意真实 URDF、planar/floating 与 mesh 碰撞体等复杂语义。[MJCF 导出](RM/robomo/src/robot/mjcf-export.ts) · [物理 QC](RM/robomo/src/robot/quality-control.ts)
- **要追的链路**　真实关节树与局部帧 → 碰撞与惯性 → actuator / controller → step / reset → 接触与成功判据。核对关节状态、单位和对象身份从工作台到求解器的对应关系。
- **最小验证**　用含已知惯性参数的简单柜门或抽屉，在求解器中完成接近、接触、打开、松开及重置。记录驱动力、接触对、穿透、限位违例、静置漂移和重置后的状态。
- **交接产物**　一个可重复运行的操作任务、运行时版本与参数、轨迹和接触日志、失败帧。物理参数的来源随样件一起保存，现有 HERON 预览资产可继续用于运动学对照。
- **2026-11-25 P0-3 最小闭环完成（未提交）**。`@mujoco/mujoco 3.12.0` 已知抽屉回归 33/33：接近 0.120m 无接触，接触法向力 0.7647N、穿透 1.259mm，顶开至 0.17999999995m（限位 0.18m），释放漂移约 -7.9e-9mm，reset 后复现差值 1.19e-11m。真实树导出、米制 slide、wxyz 四元数、被动关节零权限、reset 与接触力均已接入产品预览；URDF 缺 inertial 会显式降级并拒绝编译，校准标记不再制造假 L5。运行证据见 [mujoco-drawer-report.json](research/rea/p0-3/mujoco-drawer-report.json)，浏览器黄金/失败链路与截图见 [browser-acceptance.json](research/rea/p0-3/browser-acceptance.json)。Web 14/14、tsc/build/verify 通过。**未完成**：HERON/任意真实 URDF 操作任务、mimic/planar/floating、mesh 碰撞体、完整逐步轨迹/接触日志与失败帧；390px 移动端中间画布仍被既有双侧栏压至 0 宽。
- **2026-11-27 P0-3.2 固定帧保真完成（未提交）**。修复 articulated MJCF 丢弃 fixed joint `xyz/rpy` 的静默错误：固定子 body 与活动关节 body 使用同一有限数校验和 URDF `Rz·Ry·Rx`→wxyz 转换，非法固定原点拒绝导出。`MuJoCoSimulator.getBodyPose` 可按 body 名读取真实 `xpos/xquat` 并转到 Web Y-up。新增根→固定 mount→旋转 shoulder→固定 tool 的非零/嵌套夹具，MuJoCo 编译后对拍初始与运动姿态：四个连杆最大位置误差 **1.19e-10m**、最大姿态误差 **2.98e-8rad**。定向 **38/38**、Web **22/22**、tsc/build、`npm run verify`（8160 矩阵/0 失败、最差残差 0.096mm）、Python **334 passed** 与范围空白检查通过；证据 [fixed-origin-report.json](research/rea/p0-3/fixed-origin-report.json)。**边界**：只验证合成固定帧运动学，不证明任意真实 URDF、mesh 碰撞、动力学或完整操作任务；mimic/planar/floating 仍未实现，未改 PRD/判定链/UI/Antara/既有 MP4，未 commit/push。
- **2026-11-27 P0-3.3 mimic 独立自由度收敛完成（未提交）**。URDF 解析 `multiplier/offset` 并校验引用、自引用、环、类型、有限参数与递归可达行程；工作台配置、jointState、时间轴、IK 和项目文件恢复均排除从动自由度。Three FK 递归派生直接/链式 mimic，派生溢出时 fail-closed 且不留下半更新姿态；MJCF 输出 `joint1=从动、joint2=驱动` 的 equality，从动关节不创建 motor，求解器跳过其独立 PD 目标和施力。真实 MuJoCo 3.12.0 两级约束收敛到 driver **0.400000rad**、follower **0.900000rad**、chain **-0.400000rad**，残差小于 1e-6；独立驱动器的非有限目标仍进入既有轨迹失败帧链路。定向 mimic **22/22**、Web **23/23**、tsc/build、`npm run verify`（8160 矩阵/0 失败、最差残差 0.096mm）、Python **334 passed** 与 Edge XML/工作台/390px 验收通过；证据 [urdf-mimic-report.json](research/rea/p0-3/urdf-mimic-report.json)、[urdf-mimic-browser.json](research/rea/p0-3/urdf-mimic-browser.json)。SceneSpec 尚不表达 mimic 约束，真实 URDF 含从动关节时导出明确 fail-closed，避免静默重解释为独立自由度。**边界**：只验证 revolute/continuous/prismatic 的已知参数合成链，不证明任意真实 URDF、mesh 碰撞、动力学或完整操作任务；planar/floating 仍未实现，未改 PRD/判定链/UI/Antara/既有 MP4，未 commit/push。

### P1-1 · 导入 URDF 后，IK 与动作编辑如何真正可用

- **深入项目**　Project Instinct 的 RobotModel / IK / CartesianInterpolation，urdf-loader 的 mimic 语义，MoveIt 2 / Ruckig 的路径与重定时。[Instinct](https://github.com/project-instinct/robot_trajectory_editor) · [urdf-loader](https://github.com/gkjohnson/urdf-loaders) · [MoveIt 时间参数化](https://moveit.picknik.ai/main/doc/examples/time_parameterization/time_parameterization_tutorial.html) · [Ruckig](https://github.com/pantor/ruckig)
- **当前缺口**　工作台 `solveIKToTarget` 在 `robotMode !== procedural` 时直接返回。现有可达性脚本采用名义机械臂与资产交互点，任意导入机器人和完整动作规划需要另验。[工作台 IK 入口](RM/robomo/src/store.ts) · [现有可达性脚本](RM/robomo/scripts/check-grasp-reach.mjs)
- **要追的链路**　导入关节树 → 活动自由度 / mimic 展开 → FK / Jacobian → IK → 避障路径 → 时间参数化 → 时间线修订。关注失败定位、关键帧锚点和撤销。
- **最小验证**　一台真实 URDF 机械臂，配可达、不可达和靠近限位的目标。比末端位置与朝向误差、整段碰撞和速度上限，导出重载后再对拍一次。
- **交接产物**　通用机构输入契约、失败用例、关键帧修订记录、同任务对照结果。交互成本可用同一镜头在 RoboMo 与一个现成编辑器中的实际操作步骤记录。

### P1-2 · 从单资产扩展到房间与多物体交互

- **深入项目**　先追 PhyScene 的布局、开门空间和可达性，再追 SceneSmith 的分层布置与铰接资产检索。真实视频重建作为后续分支，参考 SimFoundry / LiteReality-Agent 的阶段产物与重试。[PhyScene](https://physcene.github.io/) · [SceneSmith](https://scenesmith.github.io/) · [SimFoundry](https://github.com/NVlabs/SimFoundry) · [LiteReality-Agent](https://github.com/LiteReality/LiteReality-Agent)
- **当前缺口**　已有运动包络与名义臂接近检查主要围绕单资产。房间坐标、多实例、障碍物、支撑关系以及机器人进入操作位置后的整段运动还需合在一起验收。
- **要追的链路**　房间与资产实例 → 稳定 ID / 放置 → 门板扫掠 → 接近路径 → 抓取点 → 操作成功。重建分支再增加原观察、分件、尺度与位姿修订的对应。
- **最小验证**　同一个柜子放进三种房间布置，分别为可正常操作、开门被挡和接近路线被挡。改变机器人基座位置后重验，并保存失败位置。
- **交接产物**　三份场景及通过 / 失败报告、一套资产与实例引用约定、机器人操作路径。优先完成布局用例，再决定是否运行完整 Real2Sim 管线。

### P1-3 · Atlas / Spark 怎样成为可编辑环境供应入口

- **深入项目**　Atlas 的相机位姿、RGBD、splats2Mesh 与 Spark 的加载、拾取和分级细节。重点读实际响应格式及浏览器消费路径。[Atlas 任务接口](https://docs.atlas.worldlabs.ai/task-overview) · [网格与碰撞盒](https://docs.atlas.worldlabs.ai/api-reference/splats2-mesh) · [Spark](https://github.com/sparkjsdev/spark)
- **当前缺口**　已有官方接口研究与 Spark 静态分析，RoboMo 中生成环境和可动机构的实际组合待接入。
- **要追的链路**　输入观察和相机 → 环境资产 → 尺度 / 原点 / 重力方向 → 可视资产与碰撞代理 → 机器人及家具实例。背景重生成时，追踪实例身份和编辑记录能否延续。
- **最小验证**　同一份背景放入现有柜子，沿固定镜头检查遮挡与尺度，粗碰撞盒用于接近检查。替换一次背景版本，保存机器人和柜子的放置变化。
- **交接产物**　一个带环境来源和变换的 SceneSpec 用例、性能记录、同镜头帧图和碰撞代理适用范围。优先用公开样件验证格式，随后再评估真实生成调用。

### P1-4 · Cosmos Sim-Transfer 怎样增强画面而保留结构

- **深入项目**　Cosmos Sim-Transfer 的空间控制输入与生成管线。选定版本后追预处理、相机约定、帧率、分块生成与重试。[Cosmos 交互仿真](https://research.nvidia.com/labs/cosmos-lab/cosmos-simulation/)
- **当前缺口**　双端原始片已有验收，AI 增强适配器默认 mock。需要先得到一段真实模型输出，才能评估结构保持能力。
- **要追的链路**　SceneSpec → RGB / depth / segmentation / camera → 模型输入 → 生成视频 → 时序对齐与漂移检查。输入尺度、深度约定、裁剪和重采样均应能追到转换步骤。
- **最小验证**　同一段两秒开门动作，包含一次遮挡。比较门板轮廓、关节投影、手爪位置、接触发生时刻及重试结果，保存原始视频和结构通道。
- **交接产物**　成对输入输出、模型与运行条件、逐帧误差和失效片段。具体阈值按所选模型和真实任务确定，先报告实际数值与失败类型。

### P1-5 · 模型任务与 QA 证据如何可靠进入工作台

- **深入项目**　Atlas Operations 的任务状态、错误、取消与重试，Foxglove / Rerun 的对象和时间轴关联。[Atlas Operations](https://docs.atlas.worldlabs.ai/operations) · [Foxglove 3D](https://docs.foxglove.dev/docs/visualization/panels/3d) · [Rerun](https://rerun.io/docs)
- **当前缺口**　P1-5 的持久账本、产物原子入库与 QA 证据契约已建立；P1-5.1 已将 Meshy text-to-3D 接入该账本，支持 POST 前持久化、创建歧义禁重发、显式 operation 恢复、刷新恢复、GLB 校验入库与取消确认/失败分流。P1-5.2 已补瞬时轮询失败的有界指数退避、可取消等待，以及迟到成功回执/下载与取消竞争时的终态门。仍缺任务中心/自动刷新 UI、真实 provider 运行与其他 provider 接入。[AI 入口](RM/robomo/src/ai/index.ts) · [Meshy 适配器](RM/robomo/src/ai/domains/meshy-task-job.ts) · [Job 实现](RM/robomo/src/ai/core/job.ts)
- **要追的链路**　用户意图 → provider operation ID → 任务终态 → 产物校验与入库 → 场景版本。单独核对取消、重复请求、迟到回执和部分产物失败时的状态。
- **最小验证**　选一个模型调用，覆盖成功、失败、取消、刷新恢复和重复回执。QA 中的一个问题能跳到指定帧与关节，再追到当次输入资产和模型版本。
- **交接产物**　任务状态与产物接收约定、上述五种情况的运行记录、一个 QA 跳转用例。按已接入能力选择所需机制，再扩展 Model Harness。

### P2-1 · 从图像或运动观测推断关节候选

- **深入项目**　PARIS、Ditto、Articulate-Anything、URDFormer。先选两状态或短视频输入，URDream 后续公开生成器也可继续跟踪。[PARIS](https://3dlg-hcvc.github.io/paris/) · [Ditto](https://ut-austin-rpl.github.io/Ditto/) · [Articulate-Anything](https://arxiv.org/abs/2410.13882) · [URDFormer](https://urdformer.github.io/) · [URDream](https://github.com/URDream-project/URDream)
- **起点与方法**　现有资料为论文、公开说明和预览资产。先在已知真值的门铰链、滑轨上追分件、相对运动、轴线、枢轴与候选筛选。记录遮挡、对称、纹理不足时的多个可行解。
- **最小验证与产物**　先各做一个旋转和滑动样本，保存轴线方向误差、枢轴距离误差、行程和重投影误差。交付可试转的候选、观察来源和确认记录，后续再扩类目。

### P2-2 · 动作世界模型能否帮助选择下一步

- **深入项目**　HERON-WM、Cosmos Bimanual 与 RoboJEPA。Genie 3 继续作为实时探索交互参考。[HERON-WM](https://scalabot.noetixrobotics.com/en/blog/wm) · [Cosmos Bimanual](https://huggingface.co/nvidia/Cosmos3-Nano-Sim-Bimanual) · [RoboJEPA](https://github.com/facebookresearch/robo_jepa) · [Genie 3](https://deepmind.google/blog/genie-3-a-new-frontier-for-world-models/)
- **起点与方法**　当前有官方说明与模型卡，待取得本地预测结果。先追每个模型接受的动作空间、机器人构型、相机条件与时间步，再看它能支持哪种候选比较。
- **最小验证与产物**　同一初始场景给两条候选动作，包含一次被障碍物挡住的失败动作。对照实际求解器的状态与任务判据，报告预测排序、接触事件和成功判断的一致程度，保存预测及确定性基线。

## 执行顺序与交接格式

建议先完成 P0-1 的保真镜头，P0-2 的字段审计可以独立推进，然后用 P0-3 的求解器任务验证物理能力。导入 URDF 的 IK 缺口由 P1-1 承接。再围绕同一操作场景增加房间、环境背景与视觉增强，P1-5 随第一个真实模型调用一起落地。P2 在获得相应观察或动作真值后启动。

每项先留下四类结果，便于下一位接手。

1. 固定版本的来源、输入样件、哈希和所用工具。JS / TS 可用 REA 静态分析，Python 代码用源码与运行证据，GLB / USD / URDF 用对应格式解析器核对。
2. 一条能从输入走到产物的调用链，以及已知失败分支。公开介绍、静态路径、真实样件与实际运行在报告中各自标注。
3. 可重放的最小用例、原始输出、失败帧和数值。将新增用例接到现有入口，新增断言覆盖本项发现的具体退化。
4. 对 RoboMo 的接入位置、尚未支持的输入、复现资源和下一步决定。真实宣发 brief 与资产交付成本可继续按当前 PRD 的验证安排记录。

现有入口为 `RM/robomo` 内的 `npm test`、`npm run verify` 和 `npm run smoke:heron-shot`，以及 `RM/robomotion` 内的 `uv sync --locked && uv run pytest`。按改动和研究用例选择检查范围，报告中保存实际运行条件。`research/rea/` 可保存新增研究产物，原始视频与大样件的路径和哈希写进索引。

**环境交接。** 11 月 17 日 REA 使用 6.4.0，原 `/private/tmp/robomo-rea.Ti6m13/` 安装在 11 月 23 日检查时已不存在。下次执行先重建运行环境并记版本，已有证据 JSON 仍可作为历史对照。协作认领与完成记录继续写回 `AGENTS.md`。

# RoboMo REA 交接

目标是打通一个可重放的机器人镜头。机器人进入房间，接近柜子，开门或拉抽屉，再从同一份 `SceneSpec` 在 Web 预览并导出视频。先打通一件外部关节资产的导入和验收，再扩展房间生成与世界模型接入。

## 已验证的证据

- **Scalabot HERON-Spatial Intelligence / URDream**。REA 跟到官网查看器的实际加载路径。查看器用 `joint_frame__` 节点确定坐标系，从 `joint_motion__` 节点的 `extras` 读取类型、轴向和限位。储物柜有 8 个 0–0.18 m 的滑动关节，烤箱门铰链为 0–85°。已检查两份预览 GLB 和查看器，生成器内部及完整 URDF 的物理参数待验证。[技术说明](https://scalabot.noetixrobotics.com/en/blog/spatial-intelligence) · [储物柜 GLB](https://scalabot-cdn.noetixrobotics.com/glb/models/t0059/articulated-web.glb) · [烤箱 GLB](https://scalabot-cdn.noetixrobotics.com/glb/models/t0195/articulated-web.glb)
- **NVIDIA USDCraft**。两份 USDZ 均有刚体、碰撞体和质量 schema。微波炉门 0–105°，书架双抽屉 0–0.20 m。转换坐标和单位后，可动关节的父子链接、轴线、枢轴和限位与浏览器 JSON 一致。微波炉的浏览器 JSON 额外有一个电源线固定连接，可作为格式转换验收时的差异样例。[公开代码](https://github.com/NVlabs/USDCraft/tree/46fec187bdce40845c30863a56143047edc4a263) · [样件](https://nvlabs.github.io/USDCraft/v1/)
- **PhyScene**。由平面图生成布局，用碰撞、边界、机器人可达性引导采样，再从 GAPartNet 检索关节资产。代码用扩张包围盒近似开门净空。RoboMo 可以直接以实际关节扫掠和规划结果做验收。[PhyScene 优化器](https://github.com/PhyScene/PhyScene/blob/50a32af9b114448d89e002b2d06e86bccdcec202/models/optimizer/collision.py#L218)
- **World Labs Atlas / Spark 和 NVIDIA Cosmos**。Atlas 适合接背景、相机路径和粗碰撞代理，Spark 适合 Web splat 浏览。Cosmos Sim-Transfer 适合用深度、分割约束视频增强。HERON-WM 和 Cosmos Bimanual 适合在候选动作阶段预演，再交给求解器与质量检查验收。[Atlas API](https://docs.atlas.worldlabs.ai/task-overview) · [Spark](https://github.com/sparkjsdev/spark) · [Cosmos](https://research.nvidia.com/labs/cosmos-lab/cosmos-simulation/) · [HERON-WM](https://scalabot.noetixrobotics.com/en/blog/wm)

本轮证据包含 REA 静态结果、公开源码、GLB/OpenUSD 字段与本地运动学回放。外部样件在物理求解器里的接触、受力和稳定性待实测。这次交接只新增文档，工作区已有其他开发改动，接手时先看 `git status --short`。

## 先修 Web 滑动关节

已复现。`setURDFJointAngle` 的 prismatic 分支把关节局部轴直接用于父坐标系的平移。URDF 的正确顺序是 `parent_from_child = joint_origin × joint_motion(q)`。当 `origin.rpy = [π/2, 0, 0]`、局部轴为 `[0, 1, 0]`、位移为 `0.18 m` 时，Three.js 坐标期望得到 `[0, 0.18, 0]`，当前得到约 `[0, 0, -0.18]`。修复后用此用例及零原点旋转用例回归，对照 Python 现有的变换顺序。[Web 实现](RM/robomo/src/robot/urdf-loader.ts#L463) · [Python 正向运动学](RM/robomotion/src/robomotion/kinematics.py#L135)

在仓库根目录运行以下最小复现，依赖现有 Web `node_modules` 中的 `esbuild`。当前预期退出码为 `1`，修复后应为 `0`。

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
     - 已知缺口：③ Blender 仅 STL/AABB 代理盒，GLB 直入未开工。
     - **2026-11-18 缺口①关闭（产品侧导出对齐）**：`exportAgentSceneSpec` 按契约自补缺失必填字段——rig 身份/provenance 由 asset 推导、逐关节 limit 单位按类型推导、intent.prompt 由镜头参数推导；`asset.source_sha256` 缺源字节时取交换表示（asset+rig）的 SHA-256 内容摘要（同步实现 [sha256.ts](RM/robomo/src/robot/sha256.ts)，测试与 node:crypto 交叉校验），provenance 显式注明摘要对象；调用方已给的值原样透传。冒烟脚本只给它真正知道的 GLB 字节哈希，删除脚本侧补齐。验收：articulated-glb 83/83（[10] 自补/透传、[11] sha 交叉校验）、tsc 干净；裸 source（零补齐）导出直接过 `robomotion recompile` 的 pydantic + QA 门（qa_passed true）；冒烟复跑 exit 0（脚本侧零补齐，QC 24 过 / 8 警 / 0 错不变，Blender QA 过）。
     - **2026-11-18 缺口②关闭（相机放置契约）**：根因是 Viewport 的显示放置（零姿态包围盒水平居中 + 垂直落地，本柜约 0.5 m）没进交换契约——导出相机是显示坐标，Blender 却把它套在原点居中的 rig 上。修复：`computeURDFPlacement` 把放置 P 发布到 store；交换 `camera_trajectory` 统一 spec 坐标（导出 = 显示 − P）；Web `loadProject` 导入时给 spec 相机加回 P（仅当无 `metadata.robomo_web.tracks`，往返不叠加）；Blender `_display_placement` 算同一 P 并同时作用于 world_root 与相机。验证：headless Blender 与 Node 的 NDC 探针逐项相同（转换链本就正确，只差放置）；回归 articulated-glb 70/70（含相机往返）、Python 174 全绿；冒烟复跑 exit 0、QC 24/8/0 不变，六帧目检两侧归一化轮廓一致（左 ≈0.36W、右 ≈0.69W、底 ≈0.84H、同位裁顶），抽屉闭→半开→全开进程一致；残余差异仅背景/材质/光照/分辨率。

## 本机证据索引

[本轮 REA 证据、各仓库提交、样件 URL 与 SHA-256、坐标回放结果](/Users/dorian/.codex/visualizations/2026/11/16/01a1e3b9-24e8-74e1-adf7-aaea6a67c350/robomo-sim-ready-evidence.json) · [此前 REA 项目全景证据](/Users/dorian/.codex/visualizations/2026/11/16/01a1e3b9-24e8-74e1-adf7-aaea6a67c350/robomo-rea-evidence.json)。索引位于本机 Codex 会话目录，换环境可从上面的公开来源重新获取样件。

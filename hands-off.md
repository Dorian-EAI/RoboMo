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

## 本机证据索引

[本轮 REA 证据、各仓库提交、样件 URL 与 SHA-256、坐标回放结果](/Users/dorian/.codex/visualizations/2026/11/16/01a1e3b9-24e8-74e1-adf7-aaea6a67c350/robomo-sim-ready-evidence.json) · [此前 REA 项目全景证据](/Users/dorian/.codex/visualizations/2026/11/16/01a1e3b9-24e8-74e1-adf7-aaea6a67c350/robomo-rea-evidence.json)。索引位于本机 Codex 会话目录，换环境可从上面的公开来源重新获取样件。

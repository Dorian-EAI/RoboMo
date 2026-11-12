# RoboMo

> 浏览器里的机器人 3D 动画工作台：导入 URDF，调关节、摆关键帧、定机位，直接出片。

RoboMo 是一个 Apache-2.0 开源的机器人内容生产工具。它不做 3D 生成、不做物理仿真引擎、不做渲染器，而是把「机器人模型 → 运动编排 → 渲染出片」这条链路在浏览器里串起来，并把关节限位、物理属性、质检等工程约束带进内容生产。

## 它能做什么

- **导入机器人模型**：URDF（含 STL 网格）与 GLB / GLTF，保留关节层级、轴向与限位
- **关节级动画**：直接拖关节、FK 滑块、IK 求解（DLS + 阻尼 + 奇异处理），多轨道关键帧时间线
- **镜头与机位**：相机关键帧、轨迹可视化、多机位切换
- **工程约束**：限位检查、碰撞检测、物理属性推断与校准、四级质检
- **出片与导出**：WebGL 录制、ffmpeg.wasm 拼接、Blender `.blend` 编译、URDF 轨迹与 MJCF 导出
- **AI 与仿真（可选）**：图像增强、视频插值、MuJoCo 仿真的适配器接口已就绪，可接自己的模型服务

## 功能状态

| 能力 | 状态 | 说明 |
| --- | :--: | --- |
| URDF / GLB 模型加载 | ✅ | URDF 解析、STL 网格、GLTF/GLB |
| FK 关节编辑 | ✅ | 视口 gizmo + 关节滑块 |
| IK 求解 | ✅ | DLS 阻尼最小二乘 + 奇异处理 |
| 关键帧时间线 | ✅ | 多轨道、slerp 插值、缓动曲线 |
| 相机关键帧与轨迹 | ✅ | 位置 / FOV / 轨迹预览 |
| 碰撞检测 | ✅ | Rapier 3D + 碰撞体可视化 |
| 物理属性推断与校准 | ✅ | 质量、惯性、摩擦 |
| 功能语义推断 | ✅ | 工件 / 传送带 / 工作台等角色识别 |
| 质检 | ✅ | 限位 / 碰撞 / 导数检查 |
| 姿态估计 | ✅ | MediaPipe + PnP |
| 视频导出 | ✅ | WebGL 录制 + ffmpeg.wasm |
| Blender 导出 | ✅ | `.blend` 场景编译 |
| 工程导出 | ✅ | URDF 轨迹、MJCF |
| 本地项目存储 | ✅ | IndexedDB，含撤销/重做 |
| AI 图像增强 / 视频插值 | 🔌 | 适配器就绪，需接入服务 |
| MuJoCo 仿真 | 🔌 | 适配器接口就绪 |

> ✅ 已实现 · 🔌 接口就绪待接入

## 快速开始

要求 Node.js 20+。

```bash
git clone https://github.com/Dorian-EAI/RoboMo.git
cd RoboMo/RM/robomo
npm install
npm run dev
```

打开 http://localhost:5173，在左侧面板导入 URDF / GLB 即可开始。仓库自带 MicroDuck 演示模型（`RM/robomo/public/models/microduck/microduck.urdf`），可直接导入体验完整流程；另有 Robo3D 零件模型在 `assets/model/robo3d/`。

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 本地开发（Vite） |
| `npm run build` | 类型检查 + 生产构建 |
| `npm run preview` | 预览构建产物 |
| `npm test` | 运行测试套件 |

## 仓库结构

```
RM/robomo        Web 工作台（React + Vite + Three.js）
RM/robomo-core   核心引擎（TypeScript：关节 / 运动学 / 时间线 / 渲染管线）
assets/model     示例机器人模型
prd.md           产品定义与技术方案
```

## 技术栈

React 18 · TypeScript · Vite · Three.js · Zustand · Rapier · MediaPipe · ffmpeg.wasm · MuJoCo（WASM） · Blender

## 状态与路线

项目处于早期开发阶段（0.1.x），接口与数据结构可能变化。产品定义、技术架构与路线图见 [prd.md](./prd.md)。

## 参与贡献

- 需求与 Bug 请先开 Issue，较大改动建议先对齐方案再提 PR
- 提交前请保证 `npm run build` 零错误、`npm test` 通过
- 欢迎补充机器人型号适配、URDF 兼容性问题与模板

## 许可

[Apache-2.0](./LICENSE)

# RoboMo 机器人 AI 动画工作台

> 从机器人模型 → 物理理解 → 运动编排 → AI 渲染出片 的完整技术栈。

## 项目概览

本仓库包含机器人 3D 动画的全套自研工具链，以及相关的设计、调研、模型和开源参考项目。核心产品是 **RoboMo**（Web 工作台），基于 SceneSpec 底层描述，配合 robomo-core 核心引擎，提供从模型导入到视频出片的全链路能力。

**战略定位**：物体级 3D 生成（Meshy 等）与世界级时空生成（Atlas / Marble 等）之间的**物理理解层与运动编排引擎**——机器人内容生产的操作系统。不做 3D 生成模型、不做物理仿真引擎、不做渲染器，而是做最佳外部工具的编排器 + 物理语义注入层。

```
                    ┌─────────────────────────────┐
                    │     RoboMo Web 工作台        │
                    │    (React + Vite + Three)   │
                    │  物理理解层 + 运动编排 + 质检   │
                    └───────────────┬─────────────┘
                                    │ 调用
                    ┌───────────────▼─────────────┐
                    │      robomo-core TS         │
                    │  关节 / 运动学 / 渲染管线      │
                    │  SceneSpec + PhysicsIR      │
                    └───────────────┬─────────────┘
                                    │
                    ┌───────────────▼─────────────┐
                    │      外部工具 Adapter 层      │
                    │  Meshy · Veo · MuJoCo       │
                    │  Blender · Rapier           │
                    └─────────────────────────────┘
```

***

## 目录结构

> **文件归置规则**：新增文件/文件夹时，请按以下分类归置，保持根目录干净。
>
> * 根目录只允许出现三个文件夹与两份文档：`RM/`、`assets/`、`reports/`、`prd.md`、`README.md`
>
> * 核心 PRD 放在根目录（入口文档），且**不使用版本号**；子项目文档放入对应项目内
>
> * 自研项目统一放在 `RM/` 下（含开发路线图 `RM/plan.md`）
>
> * 设计资源、3D 模型、开源参考项目统一放在 `assets/` 下
>
> * **公开仓库只包含能跑起来的 RoboMo**：`RM/` 源码、`prd.md`、`README.md`、`assets/model/`。标记 🚫 的目录是本地过程资产，已写入 `.gitignore`，不推送。

```
robomo/
├── .trae/                    TRAE 本地配置与技能（工具目录）
├── .workbuddy/               🚫 本地工具记忆
├── assets/                   素材与参考
│   ├── design/               设计资源
│   │   ├── identity/         品牌识别页（随仓库发布）
│   │   ├── robomotion-landing/  落地页（随仓库发布）
│   │   └── .design_library/  🚫 设计库（内部）
│   ├── GitHub/               🚫 开源参考项目（poseforge）
│   └── model/                3D 模型资源（随仓库发布，跑 demo 需要）
│       └── robo3d/           Robo3D 机器人 STL 模型（50+ 零件）
├── reports/                  🚫 HTML 报告与调研（18+ 份，含分享 zip）
├── RM/                       自研项目（RoboMo）
│   ├── robomo/               RoboMo Web 工作台（React + Vite + Three.js）
│   ├── robomo-core/          RoboMo 核心引擎（独立 TypeScript 库）
│   └── plan.md               🚫 开发路线图与进度追踪（内部台账）
├── prd.md                    产品需求文档（唯一入口，无版本号）
└── README.md                 本文件
```

***

## assets/design/ — 设计资源

设计文件、组件库和品牌资产。

```
assets/design/
├── .design_library/              玻璃拟态设计系统（组件库）
│   └── glass-neumorphism/
│       ├── components/           7 个核心组件定义（JSON）
│       ├── preview/              组件预览页（HTML）
│       ├── specs/source-spec.md  设计规范源文件
│       ├── ui_kits/dashboard/    Dashboard UI Kit 示例
│       ├── SKILL.md              设计系统使用指南
│       ├── colors_and_type.css   颜色与字体变量
│       ├── components.css        组件样式
│       └── metadata.json         库元数据
├── identity/                     品牌识别设计
│   ├── assets/                   Logo 方案（v12 / v17）
│   └── index.html                Logo 预览页
├── robomotion-landing/           落地页设计
│   ├── assets/                   英雄图 / Logo SVG
│   ├── pages/                    页面预览（cyber-bright / robomo-v3 / agent-console 等）
│   ├── robomotion-landing.design 设计源文件
│   └── validation-report.json    设计同步验证报告
└── cyber-glass-skill.md          赛博玻璃风格设计指南
```

***

## assets/GitHub/ — 开源参考项目

从外部引入的开源项目，用于参考学习，**不属于自研代码**。

```
assets/GitHub/
└── poseforge/                    Poseforge — AI 角色姿势生成器
    ├── app/                      Next.js App Router 页面与 API
    │   └── api/                  Gemini / Meshy / Veo / download 等 API 路由
    ├── components/               React 组件（15+）
    │   ├── Workspace.tsx         主工作区
    │   ├── Viewport.tsx          3D 视口
    │   ├── Timeline.tsx          时间轴
    │   ├── PoseSketch.tsx        2D 姿势草图
    │   ├── AssetsPanel.tsx       资源面板
    │   ├── BonePanel.tsx         骨骼面板
    │   ├── SettingsModal.tsx     设置弹窗
    │   └── ...
    ├── lib/                      核心逻辑
    │   ├── pipeline.ts           AI 处理管线
    │   ├── meshy.ts              Meshy API 封装
    │   ├── gemini.ts             Gemini API 封装
    │   ├── veo.ts                Veo 视频生成封装
    │   ├── pose.ts / pose2d.ts   姿势引擎
    │   ├── mocap/                CMU 动捕数据打包
    │   └── ...
    ├── integration/              核心姿势引擎提取版（可独立集成）
    │   ├── pose-core.ts          姿势引擎（无 React 依赖）
    │   ├── PoseViewer.ts         Three.js 查看器组件
    │   ├── index.html            使用示例
    │   └── README.md             集成指南
    ├── scripts/                  构建 / 动捕数据处理脚本
    ├── design_handoff_workspace_redesign/  设计交付文件
    ├── docs/media/               文档截图
    ├── POSEFORGE-INTEGRATION-PLAN.md  集成方案
    ├── DESIGN.md / ROADMAP.md    设计文档 / 路线图
    ├── README.md                 项目说明
    └── package.json
```

***

## assets/model/ — 3D 模型资源

```
assets/model/
└── robo3d/                       Robo3D 机器人 STL 模型（53 个零件）
    ├── 头部：top_head_shell, bottom_head_shell, face_part, jaw, jaw_soft,
    │       lens, m12_lens_holder, neck, neck_pitch, speaker, rim...
    ├── 躯干：trunk_base, trunk_shell_left, trunk_shell_right,
    │       left_shell, right_shell, power_support, motor_support...
    ├── 手臂：yaw2roll, yaw_roll_motion, xl330 (舵机)...
    ├── 腿部：hip_l, leg, upper_leg_left/right, left/right_upper_leg,
    │       upper_leg_rigidity_plate, ankle_left/right, foot_left/right,
    │       sole_left/right, roller_blade, tire, bearing_roll...
    └── 电子件：pcb__raspberry_pi_zero_2_w, elec_rpi_robot_hat_pcb,
            np_f970 (电池), banana_pcb_locker, seeed_bearing_*...
```

***

## reports/ — HTML 报告与调研

所有调研报告、产品分析、PRD 展示版等 HTML 格式的产出物。每份报告是独立文件夹，可直接打开 `index.html`（或同名 html）查看。

```
reports/
├── .trae-html-share-packages/        分享用 zip 压缩包（同名报告对应）
│
├── 品牌与设计类
│   ├── robomo-brand-evaluation/      RoboMo 品牌评估
│   ├── robomo-identity/              品牌识别设计
│   └── robomo-visual-style/          视觉风格定义
│
├── 产品与技术类
│   ├── robomotion-prd-v2/            RoboMotion PRD v2（展示版）
│   ├── robomo-prd-v3/                RoboMo PRD v3（展示版）
│   ├── robomo-deep-research/         深度调研报告
│   ├── robomo-open-source-landscape/ 开源格局分析
│   ├── robot-ai-video-playbook/      机器人 AI 视频玩法手册
│   ├── embodied-video-learning/      具身视频学习调研
│   ├── physics-understanding-api-demo/ 物理理解 API 演示
│   ├── ami-labs-latent-learning/     AMI Labs 隐空间表征学习与机器人世界模型
│   └── physicsir-latent-integration/ PhysicsIR 视觉隐空间层集成技术方案
│   └── latent-learning-applications/ 隐空间表征学习全模块应用潜力分析
│
├── UX 设计类
│   └── robomo-ux-design/             UX 设计专题（5 份）
│       ├── robomo-ux-design.html     总览
│       ├── competitive-analysis.html 竞品分析
│       ├── keyframe-workflow.html    关键帧工作流
│       ├── ik-singularity-handling.html  IK 奇异处理
│       └── joint-interaction-detail.html  关节交互细节
│
├── 3D 工具对比类
│   ├── meshy-vs-traditional-3d/      Meshy vs 传统 3D 工作流对比
│   └── poseforge-vs-meshy/           Poseforge vs Meshy 对比
│
└── requirements-conflict-check.html  需求冲突检查表
```

***

## RM/ — 自研项目

所有自主研发的项目都放在这里。

### RM/robomo/ — RoboMo Web 工作台

**技术栈**：React 18 + TypeScript + Vite + Three.js + Zustand + Rapier

Web 端机器人动画编辑器，支持模型加载（URDF/GLB）、姿势编辑、关键帧动画、物理理解、碰撞检测、AI 渲染出片、工程格式导出。

```
RM/robomo/
├── src/
│   ├── components/                  UI 组件
│   │   ├── Viewport.tsx             3D 视口
│   │   ├── LeftPanel.tsx            左侧面板
│   │   ├── RightPanel.tsx           右侧面板
│   │   ├── Timeline.tsx             时间轴
│   │   ├── WelcomeScreen.tsx        欢迎页
│   │   └── SettingsDialog.tsx       设置弹窗
│   ├── robot/                       机器人核心模块
│   │   ├── joint-engine.ts          关节引擎
│   │   ├── ik-solver.ts             IK 求解器（抽象层）
│   │   ├── ik-solver-dls.ts         DLS 阻尼最小二乘 IK
│   │   ├── motion-library.ts        动作库
│   │   ├── robot-model.ts           机器人模型封装
│   │   ├── robot-timeline.ts        时间轴状态
│   │   ├── gltf-loader.ts           GLTF 加载器
│   │   ├── urdf-loader.ts           URDF 加载器
│   │   ├── physics-engine.ts        物理引擎接口
│   │   ├── physics-ir.ts            PhysicsIR 物理理解层
│   │   ├── physics-calibration.ts   物理校准
│   │   ├── physics-completion.ts    物理补全
│   │   ├── collision-detection.ts   碰撞检测
│   │   ├── collider-visualization.ts 碰撞体可视化
│   │   ├── dynamics.ts              动力学
│   │   ├── grasp-quality.ts         抓取质量评估
│   │   ├── pose-capture.ts          姿势捕获
│   │   ├── environment-presets.ts   环境预设
│   │   ├── promo-templates.ts       宣发模板
│   │   ├── quality-control.ts       质量控制/质检
│   │   ├── scenespec.ts             SceneSpec 数据模型
│   │   ├── semantic-inference.ts    语义推断
│   │   ├── project-file.ts          项目文件读写
│   │   ├── blender-export.ts        Blender 导出
│   │   ├── engineering-export.ts    工程格式导出
│   │   ├── mjcf-export.ts           MJCF 导出
│   │   ├── video-export.ts          视频导出
│   │   └── mesh-utils.ts            网格工具
│   ├── ai/                          AI 能力层
│   │   ├── index.ts                 AI 入口
│   │   ├── types.ts                 类型定义
│   │   ├── pose-estimation.ts       姿态估计
│   │   ├── core/job.ts              任务调度
│   │   └── domains/                 image / video / model3d 领域实现
│   ├── scene/
│   │   └── scene-manager.ts         场景管理器
│   ├── simulator/                   仿真器适配
│   │   ├── simulator-manager.ts     仿真器管理
│   │   ├── simulator-adapter.ts     仿真器适配器接口
│   │   ├── rapier-simulator.ts      Rapier 物理仿真
│   │   └── mujoco-simulator.ts      MuJoCo 仿真适配
│   ├── db/
│   │   └── indexeddb.ts             IndexedDB 本地存储
│   ├── store/                       状态管理
│   │   ├── project-store.ts         项目存储
│   │   ├── store.ts                 根 store
│   │   └── history.ts               历史记录（撤销/重做）
│   ├── App.tsx                      根组件
│   ├── main.tsx                     入口
│   └── styles.css                   全局样式
├── dist/                            构建产物
├── public/                          静态资源
│   └── landing/                     落地页
├── package.json / package-lock.json
├── tsconfig.json
├── vite.config.ts
├── index.html
└── README.md
```

### RM/robomo-core/ — RoboMo 核心引擎

**技术栈**：TypeScript + Three.js（无 React 依赖，可独立集成）

从 RoboMo 中抽离的核心运动学与渲染库，可用于任何 Three.js 项目。

```
RM/robomo-core/
├── joint-engine.ts                 关节引擎（旋转、约束、FK）
├── motion-library.ts               动作库（预设姿势、插值）
├── render-pipeline.ts              渲染管线（场景、光照、后期）
├── robot-timeline.ts               时间轴（关键帧、缓动）
├── package.json
├── package-lock.json
└── tsconfig.json
```

导出模块：
- `robomo-core/joint-engine` — 关节引擎
- `robomo-core/robot-timeline` — 时间轴
- `robomo-core/render-pipeline` — 渲染管线
- `robomo-core/motion-library` — 动作库

***

## 归置口诀

| 内容类型                                       | 去哪里               |
| ------------------------------------------ | ----------------- |
| `.design` 文件 / 设计稿 / 设计系统                  | `assets/design/`  |
| 3D 模型（stl / obj / glb / gltf / fbx / urdf） | `assets/model/`   |
| HTML 报告 / 调研 / 分析文档                        | `reports/`        |
| `.trae-html-share-packages/`               | 始终放在 `reports/` 下 |
| RoboMo / 自研项目                             | `RM/` 下           |
| 开发路线图 / 进度追踪                             | `RM/plan.md`      |
| 开源参考项目 / fork 的仓库 / 第三方代码                  | `assets/GitHub/`  |
| 子模块 / 集成版 / 提取版                            | 放入对应主项目内          |
| 核心 PRD（唯一入口，无版本号）                        | 根目录 `prd.md`      |
| 子项目 PRD / 技术方案 / 设计规范                      | 放入对应项目目录内         |
| `README.md`                                | 根目录               |
| `.trae/` 技能与本地配置                         | 根目录（工具目录）         |
| macOS `._*` 文件 / `.DS_Store`               | **直接删除**          |

***

## 快速开始

### RoboMo Web（React 工作台）

```bash
cd RM/robomo
npm install
npm run dev
# 打开 http://localhost:5173
```

### robomo-core（核心库）

```bash
cd RM/robomo-core
npm install
# 可被 robomo 或其他 Three.js 项目直接引用
```

### Poseforge（本地开源参考，不随仓库发布）

```bash
cd assets/GitHub/poseforge
npm install
npm run dev
# 打开 http://localhost:3000
```

***

## 核心能力速览

| 能力模块 | 状态 | 说明 |
| ------- | :--: | ---- |
| URDF / GLB 模型加载 | ✅ | 支持 URDF 解析、GLTF/GLB 加载 |
| FK 关节编辑 | ✅ | 直接操作 gizmo、关节滑块 |
| IK 求解器 | ✅ | DLS 阻尼最小二乘 + 奇异处理 |
| 关键帧时间线 | ✅ | 多轨道、slerp 插值、缓动曲线 |
| 碰撞检测 | ✅ | 基于 Rapier 3D + 碰撞体可视化 |
| PhysicsIR 物理理解层 | ✅ | 物理语义数据模型 |
| 物理补全与校准 | ✅ | 质量、惯性、摩擦推断 |
| 语义推断 | ✅ | 功能级语义识别 |
| 质量控制（质检） | ✅ | 限位 / 碰撞 / 导数检查 |
| 姿态估计 | ✅ | MediaPipe + PnP |
| 宣发模板 | ✅ | 预设动作 + 镜头模板 |
| Blender 导出 | ✅ | .blend 场景编译 |
| 工程导出 | ✅ | URDF 轨迹、MJCF |
| 视频导出 | ✅ | WebGL 录制 + ffmpeg.wasm |
| AI 图像增强 | 🔌 | 可接入 Nano Banana / Flux |
| AI 视频插值 | 🔌 | 可接入 Veo / Kling |
| MuJoCo 仿真 | 🔌 | 适配器接口就绪 |
| 本地 IndexedDB 存储 | ✅ | 项目持久化 |
| 撤销 / 重做 | ✅ | 历史记录 |

> ✅ = 已实现 · 🔌 = 接口就绪待接入

***

## 相关文档

| 文档                | 位置                                               |
| ----------------- | ------------------------------------------------ |
| 产品 PRD（唯一入口，开源优先） | `prd.md`                                           |
| RoboMo 子项目说明      | `RM/robomo/README.md`                             |
| 开发路线图与进度（本地）      | 🚫 `RM/plan.md`                                    |
| Poseforge 集成方案（本地）   | 🚫 `assets/GitHub/poseforge/POSEFORGE-INTEGRATION-PLAN.md` |
| Poseforge 设计文档（本地）   | 🚫 `assets/GitHub/poseforge/DESIGN.md`             |
| Poseforge 路线图（本地）     | 🚫 `assets/GitHub/poseforge/ROADMAP.md`            |
| 玻璃拟态设计系统指南（本地）  | 🚫 `assets/design/.design_library/glass-neumorphism/SKILL.md` |

<br />

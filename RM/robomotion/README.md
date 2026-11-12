# RoboMo 机器人 AI 动画工作台

> 从机器人模型 → 姿势编辑 → 动画生成 → AI 渲染出片 的完整技术栈。

## 项目概览

本仓库包含机器人 3D 动画的全套自研工具链，以及相关的设计、调研、模型和开源参考项目。核心产品是 **RoboMo**（Web 工作台）和 **RoboMotion**（Python 动画编译器），两者共享底层运动学逻辑。

```
                    ┌─────────────────────┐
                    │     RoboMo Web      │
                    │  (React + Vite)     │
                    └─────────┬───────────┘
                              │ 调用
                    ┌─────────▼───────────┐
                    │   robomo-core TS    │
                    │  关节 / 动作 / 渲染  │
                    └─────────────────────┘

                    ┌─────────────────────┐
                    │    RoboMotion       │
                    │  (Python 编译器)    │
                    │ URDF → SceneSpec    │
                    │ → Blender / QA      │
                    └─────────────────────┘
```

***

## 目录结构

> **文件归置规则**：新增文件/文件夹时，请按以下分类归置，保持根目录干净。
>
> * 根目录只允许出现：`design/`、`GitHub/`、`model/`、`reports/`、`RM/`、`prd-v5.0.md`、`plan.md`、`README.md`
>
> * 核心 PRD 与总体规划放在根目录（入口文档），子项目文档放入对应项目内
>
> * 自研项目统一放在 `RM/` 下
>
> * 开源参考项目统一放在 `GitHub/` 下

```
robomo/
├── design/                  设计资源（设计库 / 落地页 / 品牌识别）
├── GitHub/                  开源参考项目
│   └── poseforge/           Poseforge — AI 角色姿势生成器（Next.js）
├── model/                   3D 模型资源
│   └── robo3d/              Robo3D 机器人 STL 模型（50+ 零件）
├── reports/                 HTML 报告与调研（12+ 份）
│   └── .trae-html-share-packages/  分享用 zip 包
├── RM/                      自研项目（RoboMo / RoboMotion）
│   ├── robomo/              RoboMo Web 工作台（React + Vite + Three.js）
│   ├── robomo-core/         RoboMo 核心引擎（独立 TypeScript 库）
│   └── robomotion/          RoboMotion — 机器人动画编译器（Python）
├── prd-v5.0.md              产品需求文档 v5.0（唯一真相文档）
├── plan.md                  清理与开发规划（路线图 + 优先级）
└── README.md                本文件
```

***

## design/ — 设计资源

设计文件、组件库和品牌资产。

```
design/
├── .design_library/              玻璃拟态设计系统（组件库）
│   └── glass-neumorphism/
│       ├── components/           7 个核心组件定义（JSON）
│       │   ├── badge.json
│       │   ├── button.json
│       │   ├── glass-card.json
│       │   ├── icon-chip.json
│       │   ├── index.json
│       │   ├── input.json
│       │   └── tab-bar.json
│       ├── preview/              组件预览页（HTML）
│       ├── specs/source-spec.md  设计规范源文件
│       ├── ui_kits/dashboard/    Dashboard UI Kit 示例
│       ├── SKILL.md              设计系统使用指南
│       ├── colors_and_type.css   颜色与字体变量
│       ├── components.css        组件样式
│       └── metadata.json         库元数据
├── identity/                    品牌识别设计
│   ├── assets/                   Logo 方案（v12 / v17）
│   └── index.html                Logo 预览页
├── robomotion-landing/           落地页设计
│   ├── assets/                   英雄图 / Logo SVG
│   ├── pages/                    页面预览（cyber-bright / robomo-v3）
│   ├── robomotion-landing.design 设计源文件
│   └── validation-report.json    设计同步验证报告
└── cyber-glass-skill.md          赛博玻璃风格设计指南
```

***

## GitHub/ — 开源参考项目

从外部引入的开源项目，用于参考学习，**不属于自研代码**。

```
GitHub/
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

## model/ — 3D 模型资源

```
model/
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
│   └── embodied-video-learning/      具身视频学习调研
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

**技术栈**：React 19 + TypeScript + Vite + Three.js + Zustand

Web 端机器人动画编辑器，支持模型加载、姿势编辑、关键帧动画、AI 渲染出片。

```
RM/robomo/
├── src/
│   ├── components/                  UI 组件
│   │   ├── Viewport.tsx             3D 视口
│   │   ├── LeftPanel.tsx            左侧面板
│   │   ├── RightPanel.tsx           右侧面板
│   │   ├── Timeline.tsx             时间轴
│   │   └── SettingsDialog.tsx       设置弹窗
│   ├── robot/                       机器人核心模块
│   │   ├── joint-engine.ts          关节引擎
│   │   ├── ik-solver.ts             IK 求解器
│   │   ├── motion-library.ts        动作库
│   │   ├── robot-model.ts           机器人模型封装
│   │   ├── robot-timeline.ts        时间轴状态
│   │   ├── gltf-loader.ts           GLTF 加载器
│   │   ├── urdf-loader.ts           URDF 加载器
│   │   ├── physics-engine.ts        物理引擎
│   │   ├── pose-capture.ts          姿势捕获
│   │   ├── environment-presets.ts   环境预设
│   │   └── video-export.ts          视频导出
│   ├── ai/                          AI 能力层
│   │   ├── index.ts                 AI 入口
│   │   ├── types.ts                 类型定义
│   │   ├── core/job.ts              任务调度
│   │   └── domains/                 image / video 领域实现
│   ├── scene/
│   │   └── scene-manager.ts         场景管理器
│   ├── store/                       状态管理
│   │   ├── project-store.ts         项目存储
│   │   └── history.ts               历史记录（撤销/重做）
│   ├── App.tsx                      根组件
│   └── main.tsx                     入口
├── dist/                            构建产物
├── AI-MODEL-HARNESS-DESIGN.md       AI 模型接入设计
├── PRD-robomo-v3.md                 产品需求文档 v3
├── TECH-IMPLEMENTATION-PLAN.md      技术实现方案
├── uiux.md                          UI/UX 交互设计规范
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

### RM/robomotion/ — 机器人动画编译器

**技术栈**：Python 3.11 + uv + NumPy + Matplotlib

确定性的机器人产品动画编译器。将 URDF 与动作/运镜意图编译为 SceneSpec、逐帧状态、QA 报告和 Blender 建场脚本。

```
RM/robomotion/
├── src/robomotion/                 核心模块（24 个）
│   ├── cli.py                      命令行入口
│   ├── pipeline.py                 编译主管线
│   ├── models.py                   SceneSpec / BuildRequest 数据模型
│   ├── urdf.py                     URDF 解析
│   ├── kinematics.py               正/逆运动学
│   ├── motion.py                   动作生成（minimum-jerk）
│   ├── planning.py                 轨迹规划
│   ├── camera.py                   相机轨迹（static/orbit/dolly...）
│   ├── intent.py                   意图描述
│   ├── intent_parser.py            意图解析器
│   ├── prompt_planner.py           自然语言 → 动作规划
│   ├── providers.py                AI Provider 接口（Meshy / Gemini 等）
│   ├── qa.py                       数值 QA（限位 / 导数 / 碰撞）
│   ├── collision.py                碰撞检测
│   ├── blender_compiler.py         Blender 场景编译器
│   ├── scene_io.py                 SceneSpec 读写
│   ├── editing.py                  编辑操作
│   ├── preview.py                  预览生成
│   ├── joint_inspector.py          关节检查工具
│   ├── templates.py                模板渲染
│   ├── visualize.py                可视化绘图
│   ├── errors.py                   错误定义
│   ├── utils.py                    工具函数
│   └── __init__.py
├── tests/                          测试（19 个测试文件）
│   ├── fixtures/                   测试夹具（URDF 等）
│   ├── test_pipeline.py
│   ├── test_kinematics.py
│   ├── test_motion.py
│   ├── test_qa.py
│   ├── test_blender_compiler.py
│   ├── test_urdf.py
│   ├── test_camera.py
│   └── ...
├── examples/                       示例
│   ├── demo_robot.urdf             示例机器人
│   └── demo_request.json           示例构建请求
├── old/                            旧版 PRD 存档
│   ├── PRD-robot-3d-image-to-video-agent-v0.1.md
│   ├── PRD-robot-3d-image-to-video-agent-v0.1-robomotion-copy.md
│   └── TECHNICAL-PIPELINE-v0.1.md
├── out/                            构建输出（运行时生成）
├── .venv/                          Python 虚拟环境
├── pyproject.toml                  项目配置
├── uv.lock                         依赖锁定
├── .gitignore
├── params.json                     参数配置
├── cartesian_path.png              笛卡尔路径图（示例输出）
├── trajectory_plot.png             轨迹图（示例输出）
└── README.md                       项目说明（同根目录）
```

***

## 归置口诀

| 内容类型                                       | 去哪里               |
| ------------------------------------------ | ----------------- |
| `.design` 文件 / 设计稿 / 设计系统                  | `design/`         |
| 3D 模型（stl / obj / glb / gltf / fbx / urdf） | `model/`          |
| HTML 报告 / 调研 / 分析文档                        | `reports/`        |
| `.trae-html-share-packages/`               | 始终放在 `reports/` 下 |
| RoboMo / RoboMotion 自研项目                   | `RM/` 下           |
| 开源参考项目 / fork 的仓库 / 第三方代码                  | `GitHub/`         |
| 子模块 / 集成版 / 提取版                            | 放入对应主项目内          |
| 核心 PRD / 总体规划                              | 根目录（仅限入口级文档）      |
| 子项目 PRD / 技术方案 / 设计规范                      | 放入对应项目目录内         |
| `README.md`                                | 根目录               |
| macOS `._*` 文件 / `.DS_Store`               | **直接删除**          |

***

## 快速开始

### RoboMotion（Python 编译器）

```bash
cd RM/robomotion
uv sync --python 3.11
uv run robomotion inspect-urdf --urdf examples/demo_robot.urdf
uv run robomotion build \
  --urdf examples/demo_robot.urdf \
  --request examples/demo_request.json \
  --out out/demo \
  --approximate-collisions
```

### RoboMo Web（React 工作台）

```bash
cd RM/robomo
npm install
npm run dev
```

### robomo-core（核心库）

```bash
cd RM/robomo-core
npm install
# 可被 robomo 或其他 Three.js 项目直接引用
```

***

## 相关文档

| 文档                | 位置                                               |
| ----------------- | ------------------------------------------------ |
| RoboMo PRD v3     | `RM/robomo/PRD-robomo-v3.md`                     |
| RoboMo 技术实现方案     | `RM/robomo/TECH-IMPLEMENTATION-PLAN.md`          |
| RoboMo UI/UX 设计规范 | `RM/robomo/uiux.md`                              |
| AI 模型接入设计         | `RM/robomo/AI-MODEL-HARNESS-DESIGN.md`           |
| Poseforge 集成方案    | `GitHub/poseforge/POSEFORGE-INTEGRATION-PLAN.md` |
| 旧版 RoboMotion PRD | `RM/robomotion/old/`                             |


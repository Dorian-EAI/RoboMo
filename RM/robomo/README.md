# RoboMo — Robotic Motion Movie

| 项目 | 内容 |
| --- | --- |
| 产品名称 | RoboMo |
| 英文全称 | Robotic Motion Movie |
| 品牌 Slogan | From Motion to Movie. |
| 版本 | **v6.1（隐空间表征学习升级）** |
| 状态 | Web 工作台 MVP 开发中 |
| 核心定位 | 面向工程可信机器人影片生产的开源编排层 |
| 技术栈 | React 18 + TypeScript + Vite + Three.js + Zustand + Rapier |

> 本文档是 RoboMo Web 工作台的子项目 README。
> 完整产品需求与总体规划请参考根目录 [`prd.md`](../../prd.md)

***

## 产品定位

RoboMo 是**面向工程可信机器人影片生产的开源编排层**，连接机器人资产、运动编排、物理验证、镜头设计与渲染，将结构化机器运动转化为可控、可复现的影片。

导入机器人模型（URDF / GLB），调关键帧，系统自动补全物理属性、运行全链路质检，输出影片和工程数据；工程可信度与具体物理等级、数据来源及质检结果绑定。

**核心原则**：不做 3D 生成、不做物理仿真、不做渲染器，而是做**外部工具的编排层 + 物理语义的注入层**。

技术底座：SceneSpec 唯一真相源（扩展 PhysicsIR 物理理解层 + VisualLatent 视觉隐空间层）、物理理解体系、运动学确定性求解、四级质检防线、外部工具 Adapter 架构、隐空间表征学习基础设施。

***

## 快速开始

> **本机要求**：Node.js ≥ 20（推荐 22），npm ≥ 9。Rapier3D / MuJoCo 的物理内核通过 WASM 运行时加载，无需额外安装系统库。

```bash
# 安装依赖
npm install

# 启动开发服务器
npm run dev
# 打开 http://localhost:5173

# 类型检查 + 生产构建（CI 的构建门禁）
npm run build

# 预览构建结果
npm run preview

# 运行全部测试套件（29 套，esbuild 打包后于 node 子进程运行）
npm test

# 黄金链路：导入 MicroDuck → 3 关键帧 → 机位 → 720p24 出片（需先 build）
npm run smoke:golden-path

# 简单/专业模式分区与持久化验收（需先 build）
npm run smoke:ui-modes

# 长片计时：默认 1s 校准 + 30s 外推；ROBOMO_LONG_FULL=1 实跑 30s（需先 build）
npm run smoke:long-render
```

- **构建产物已配置 `base: './'`**：`dist/` 可直接丢到任意静态托管（GitHub Pages 子目录、Netlify Drop、对象存储），无需改配置。
- **CI**：`.github/workflows/ci.yml` 在 push / PR 时跑 `tsc -b && vite build` + `npm test`，任一失败即阻断合并。
- **自动部署**：`.github/workflows/deploy.yml` 在推送到主分支时自动构建并发布到 GitHub Pages。

***

## 项目结构

```
src/
├── components/             # UI 组件层
│   ├── Viewport.tsx        # 3D 视口（主视图）
│   ├── LeftPanel.tsx       # 左侧面板（层级 / 属性）
│   ├── RightPanel.tsx      # 右侧面板
│   ├── Timeline.tsx        # 时间轴编辑器
│   ├── WelcomeScreen.tsx   # 欢迎页 / 项目选择
│   └── SettingsDialog.tsx  # 设置弹窗
├── robot/                  # 机器人核心层（最重要的目录）
│   ├── 核心引擎
│   │   ├── joint-engine.ts       # 关节引擎（旋转、约束、FK）
│   │   ├── ik-solver.ts          # IK 求解器抽象接口
│   │   ├── ik-solver-dls.ts      # DLS 阻尼最小二乘 IK 实现
│   │   ├── motion-library.ts     # 动作库（预设姿势、插值）
│   │   ├── robot-model.ts        # 机器人模型封装
│   │   └── robot-timeline.ts     # 时间轴状态管理
│   ├── 加载器
│   │   ├── gltf-loader.ts        # GLTF/GLB 加载器
│   │   └── urdf-loader.ts        # URDF 解析加载器
│   ├── 物理理解层（PhysicsIR）
│   │   ├── physics-engine.ts     # 物理引擎接口
│   │   ├── physics-ir.ts         # PhysicsIR 数据模型
│   │   ├── physics-calibration.ts # 物理参数校准
│   │   ├── physics-completion.ts # 物理属性补全（质量/惯性/摩擦）
│   │   ├── collision-detection.ts # 碰撞检测
│   │   ├── collider-visualization.ts # 碰撞体可视化
│   │   ├── dynamics.ts           # 动力学计算
│   │   ├── grasp-quality.ts      # 抓取质量评估
│   │   └── semantic-inference.ts # 功能语义推断
│   ├── 场景与环境
│   │   ├── scene-manager.ts      # 场景管理器（scene 目录）
│   │   ├── environment-presets.ts # 环境预设（HDR / 光照）
│   │   └── mesh-utils.ts         # 网格处理工具
│   ├── 数据模型
│   │   ├── scenespec.ts          # SceneSpec 核心数据模型
│   │   └── project-file.ts       # 项目文件读写 (.robomo.json)
│   ├── 质检与模板
│   │   ├── quality-control.ts    # 质量控制 / 质检引擎
│   │   └── promo-templates.ts    # 宣发模板库
│   ├── 导出
│   │   ├── video-export.ts       # 视频导出（WebGL 录制 + ffmpeg）
│   │   ├── blender-export.ts     # Blender 场景导出
│   │   ├── engineering-export.ts # 工程格式导出
│   │   └── mjcf-export.ts        # MJCF 格式导出
│   └── 交互
│       └── pose-capture.ts       # 姿势捕获
├── ai/                     # AI 能力层（隐空间模块为 mock 骨架）
│   ├── index.ts            # AI 入口（createRoboMoAI）
│   ├── types.ts            # 类型定义
│   ├── pose-estimation.ts  # 图片姿态估计（模拟）
│   ├── core/
│   │   └── job.ts          # 异步任务调度
│   └── domains/
│       ├── image.ts        # 图像增强 / 风格化
│       ├── video.ts        # 视频插值 / 扩展
│       ├── model3d.ts      # 3D 模型生成
│       ├── embedding.ts    # ⭐ 语义编码器（mock，规划 DINOv2/CLIP/V-JEPA）
│       ├── retrieval.ts    # ⭐ 向量检索引擎（本地实现，未接 UI）
│       └── vision-infer.ts # ⭐ 视觉推断任务头（mock）
├── scene/                  # 场景管理
│   └── scene-manager.ts    # 场景管理器
├── simulator/              # 仿真器适配层
│   ├── simulator-manager.ts   # 仿真器管理器
│   ├── simulator-adapter.ts   # 仿真器适配器接口
│   ├── rapier-simulator.ts    # Rapier 3D 物理仿真
│   └── mujoco-simulator.ts    # MuJoCo 仿真适配
├── db/                     # 数据持久化
│   └── indexeddb.ts        # IndexedDB 本地存储
├── store/                  # 状态管理
│   ├── project-store.ts    # 项目状态
│   ├── store.ts            # 根 store
│   └── history.ts          # 撤销 / 重做历史
├── App.tsx                 # 根组件
├── main.tsx                # 应用入口
└── styles.css              # 全局样式
```

***

## 核心模块说明

### 1. 关节与运动学

- **joint-engine.ts** — 关节引擎，负责 FK（正向运动学）计算、关节限位、旋转约束
- **ik-solver.ts / ik-solver-dls.ts** — IK 求解器，采用 DLS（阻尼最小二乘法），含奇异处理
- **motion-library.ts** — 动作库，预设姿势、动作片段、插值算法
- **robot-timeline.ts** — 时间轴管理，关键帧、缓动曲线、轨道

### 2. 物理理解层（PhysicsIR）

v6.0 核心新增。从纯几何层面上升到物理语义层面：

- **physics-ir.ts** — PhysicsIR 数据模型，描述物理属性（质量、惯性、摩擦、碰撞对）
- **physics-completion.ts** — 物理属性补全，从几何推断质量、惯性张量、摩擦系数
- **physics-calibration.ts** — 物理校准，用 URDF 等权威数据校准推断值
- **collision-detection.ts** — 基于 Rapier 的碰撞检测
- **semantic-inference.ts** — 功能语义推断（这是什么关节、有什么功能）

### 3. SceneSpec 数据模型

SceneSpec 是唯一真相源，所有端（Web / Blender / 仿真器）从 SceneSpec 编译而来。

核心结构（详见 `scenespec.ts`）：

- **AssetIR** — 资产（网格、材质、纹理）
- **RigIR** — 骨架（link 层级、joint 类型/轴/限位）
- **PhysicsIR** — 物理（质量、惯性、碰撞体、摩擦）
- **MotionIR** — 运动（关键帧、轨迹、约束）
- **ShotIR** — 镜头（相机轨迹、构图）
- **TimelineIR** — 时间轴（时基、轨道、事件）

### 4. 仿真器适配层

统一的仿真器接口，支持多后端：

- **simulator-adapter.ts** — 适配器接口定义
- **rapier-simulator.ts** — Rapier 3D（Web 原生，用于实时碰撞检测）
- **mujoco-simulator.ts** — MuJoCo 适配（工程级仿真，接口就绪）

### 5. 质量控制（质检）

**quality-control.ts** — 四级质检防线：

1. 限位检查（关节角度是否在范围内）
2. 碰撞检查（自碰撞 / 环境碰撞）
3. 导数检查（速度 / 加速度 / jerk 是否平滑）
4. 语义检查（动作是否符合功能语义）

***

## 已实现能力

| 模块 | 能力 | 状态 |
| --- | --- | :--: |
| **模型加载** | URDF 解析与加载 | ✅ |
| | GLTF/GLB 加载 | ✅ |
| **关节编辑** | FK 正向运动学 | ✅ |
| | 直接操作 gizmo | ✅ |
| | 关节限位约束 | ✅ |
| **IK** | DLS 阻尼最小二乘 IK | ✅ |
| | 奇异处理（渐进阻尼） | ✅ |
| **时间线** | 关键帧管理 | ✅ |
| | slerp / lerp 插值 | ✅ |
| | 多轨道 | ✅ |
| **物理** | Rapier 碰撞检测 | ✅ |
| | 碰撞体可视化 | ✅ |
| | PhysicsIR 数据模型 | ✅ |
| | 物理补全（质量/惯性） | ✅ |
| | 动力学计算 | ✅ |
| **语义** | 功能语义推断 | ✅ |
| **质检** | 限位检查 | ✅ |
| | 碰撞检查 | ✅ |
| **导出** | 视频导出（WebGL 录制） | ✅ |
| | Blender 导出 | ✅ |
| | MJCF 导出 | ✅ |
| | 工程格式导出 | ✅ |
| **AI** | 摄像头动作捕捉（MediaPipe，启发式映射） | ✅ |
| | 图片姿态估计（模拟） | 🧪 |
| | AI 任务调度框架 | ✅ |
| | 图像 / 视频增强（Canvas 模拟） | 🧪 |
| | 3D 模型生成（Meshy，无 Key 走模拟） | ✅ / 🧪 |
| **存储** | IndexedDB 本地持久化 | ✅ |
| | 项目文件导入导出 | ✅ |
| **交互** | 撤销 / 重做 | ✅ |
| | 宣发模板 | ✅ |
| | 环境预设 | ✅ |

> ✅ = 已实现 · 🧪 = 模拟实现 · 🔌 = 接口就绪待接入

***

## 研究参考：隐空间表征学习

### AMI Labs 与 V-JEPA 路线

**AMI Labs**（Yann LeCun + 谢赛宁创立，10.3 亿美元种子轮）代表的隐空间表征学习路线，是 PhysicsIR 物理理解层的重要技术参考。其核心思想 **JEPA（Joint Embedding Predictive Architecture）** 主张：在抽象隐空间而非像素空间中预测未来、规划动作，这与 RoboMo "结构化表征优先于像素生成"的理念高度一致。

### 对 RoboMo 的启示

| 方向 | 说明 | 优先级 |
| --- | --- | :--: |
| **语义推断增强** | 用 DINOv2 / V-JEPA 等语义编码器辅助 `semantic-inference.ts`，从规则匹配升级为"视觉表征 + 规则校验" | 中 |
| **物理补全校准** | 视觉隐表征提供材料/质量先验，结合几何信息提升物理属性推断精度，URDF 作为权威校准源 | 高 |
| **隐空间姿态估计** | 在隐空间中做姿态匹配再映射到关节角度，比纯 PnP 更鲁棒 | 高（远期） |
| **隐空间运动插值** | 关键帧在隐空间中插值再解码回关节轨迹，生成更自然的运动 | 中高（远期） |

### 实施原则

- **AI 是增强，不是替代** — 隐空间表征始终标记为 Visual Proxy 来源等级，不冒充工程数据
- **确定性算法是底线** — 所有关键几何和运动学结论必须经过确定性算法校验
- **渐进引入** — 从语义推断增强开始，逐步向物理补全、姿态估计、运动规划推进

详细调研报告见：[`reports/ami-labs-latent-learning/`](../../reports/ami-labs-latent-learning/)

***

## 技术依赖

| 依赖 | 版本 | 用途 |
| --- | --- | --- |
| React | 18.x | UI 框架 |
| TypeScript | 5.x | 类型系统 |
| Vite | 5.x | 构建工具 |
| Three.js | 0.160.x | 3D 渲染 |
| Zustand | 4.x | 状态管理 |
| Immer | 11.x | 不可变状态更新 |
| Rapier 3D | 0.20.x | 物理 / 碰撞检测 |
| ffmpeg.wasm | 0.12.x | 视频处理 |
| MediaPipe Tasks Vision | 1.x | 姿态估计 |

***

## 物理等级体系与 L5 校准路径

RoboMo 用 6 级物理理解体系（L0 视觉 → L1 几何 → L2 运动学 → L3 动力学 → L4 语义 → L5 校准）描述机器人物理可信度。L5 此前是「死路」，现已打通两条可达路径：

1. **URDF 官方数据导入**（`calibratePhysicsFromURDF`）：从 URDF 的 `inertial` / `effort` / `velocity` / `dynamics` 写入 `source: 'urdf'` 字段。
2. **实测数据导入**（`calibratePhysicsFromMeasured`）：上传逐台实测 JSON，写入最高可信 `source: 'measured'`。
3. **模型族知识库 → L5 桥接**（新增）：物理补全若识别出官方机型（UR5e / Panda / xArm6 / KUKA iiwa / myCobot / Dobot MG400 等），左侧面板会出现「采纳为校准源（L5）」按钮。点击后将官方数据手册参数标记为校准源，物理等级升至 **L5**，并在校准报告中诚实标注为「官方数据手册级」准校准（可信度低于逐台实测，但高于纯 AI 估计）。
   - 识别逻辑见 `src/robot/robot-knowledge-base.ts`；校准桥接见 `src/robot/physics-calibration.ts` 的 `calibrateFromKnowledgeBase`。

***

## 最近工程改进

为提升项目健康度与可维护性，已完成以下 5 项改进：

| # | 改进 | 说明 |
| --- | --- | :--: |
| 1 | 清理假实现 | 内置 Rapier 引擎的关节伺服（`setJointTarget` / `getJointPosition` / `getJointVelocity`）从「恒返回 0 的存根」改为真实马达控制 + 角度/速度回读；删除未使用的 `VisualLatentIR` 死类型 |
| 2 | Rapier 懒加载 | Rapier（内嵌 ~2.85MB WASM）与 MuJoCo 均改为按需动态加载，首屏入口从含 2.8MB 降至 ~463KB（gzip ~140KB） |
| 3 | CI | 新增 GitHub Actions：类型检查 + 8 套测试 + 构建门禁 |
| 4 | L5 可达 | 如上，模型族知识库可一键桥接为 L5 校准 |
| 5 | 可分享 | `base: './'` 静态托管 + GitHub Pages 自动部署 + 本 README 上手指南 |

验证：8 套测试全部通过，生产构建成功（`vendor-rapier` 2.85MB 已独立为懒加载 chunk）。

***

## 部署（静态托管）

```bash
# 本地生成可托管产物
npm run build          # → dist/

# dist/ 即纯静态站点，可：
#   - 直接拖到 Netlify Drop / Vercel
#   - 上传到对象存储（OSS / S3 / COS）并开启静态网站
#   - 推送到 GitHub 主分支，由 deploy.yml 自动发布到 GitHub Pages
```

> 因已设 `base: './'`，产物在任意子路径下均可正确加载相对资源，无需为不同托管改配置。

***

## 相关文档

| 文档 | 位置 |
| --- | --- |
| 产品 PRD（唯一入口，开源优先） | [`prd.md`](../../prd.md) |
| 开发路线图 | [`plan.md`](../plan.md) |
| 根目录 README | [`README.md`](../../README.md) |
| Poseforge 集成方案 | [`POSEFORGE-INTEGRATION-PLAN.md`](../../assets/GitHub/poseforge/POSEFORGE-INTEGRATION-PLAN.md) |

***

*RoboMo — Robotic Motion Movie · From Motion to Movie.*

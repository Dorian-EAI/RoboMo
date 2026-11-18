// ===== MCP 工具注册表 =====
// 每个 agent 工具直接复用 robomo web 端的计算模块（同源同实现，保证双端一致）
// 所有对 ../store 的依赖均为 type-only，打包时擦除，Node 环境无 React/zustand 依赖

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as THREE from 'three';
import type { RobotConfig } from '../../robomo/src/store';
import type { PhysicsIR } from '../../robomo/src/robot/physics-ir';
import { PHYSICS_LEVELS } from '../../robomo/src/robot/physics-ir';
import { computeInverseDynamics, computeTorqueEnvelope } from '../../robomo/src/robot/dynamics';
import { computeGraspQuality } from '../../robomo/src/robot/grasp-quality';
import { inferSceneSemantics, ROLE_META } from '../../robomo/src/robot/semantic-inference';
import { runQualityControl } from '../../robomo/src/robot/quality-control';
import type { QCLevel } from '../../robomo/src/robot/quality-control';
import {
  calibrateFromURDF,
  calibrateFromMeasured,
  type MeasuredCalibrationData,
} from '../../robomo/src/robot/physics-calibration';
import type { URDFLink, URDFRobot } from '../../robomo/src/robot/urdf-loader';
import { buildMJCF } from '../../robomo/src/robot/mjcf-export';
import { buildBlenderScript } from '../../robomo/src/robot/blender-export';
import type { ServerState } from './state';
import { loadFromProject, loadInline, loadDemo } from './state';

// ============================================================
// 类型
// ============================================================

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, any>; // JSON Schema
  handler: (args: any, state: ServerState) => Promise<any> | any;
}

function requireRobot(state: ServerState): RobotConfig {
  if (!state.robot) throw new Error('未加载状态：请先调用 load_state');
  return state.robot;
}
function requirePhysics(state: ServerState): PhysicsIR {
  if (!state.physics) throw new Error('未加载物理数据：请先调用 load_state');
  return state.physics;
}

const deg2rad = (d: number) => d * Math.PI / 180;

// ============================================================
// 工具定义
// ============================================================

export const TOOLS: ToolDef[] = [
  // ----------------------------------------------------------
  {
    name: 'load_state',
    description:
      '加载机器人状态。三种来源：{ "demo": "gravity-test" } 内置重力验证夹具（两轴臂+工件盒）；' +
      '{ "path": "/abs/path/project.robomo.json" } 读取 RoboMo 项目文件；' +
      '{ "inline": { robot, physicsIR?, sceneObjects?, timeline?, jointState? } } 内联状态。' +
      '后续所有工具都作用于加载后的状态。',
    inputSchema: {
      type: 'object',
      properties: {
        demo: { type: 'string', description: '内置夹具名：gravity-test' },
        path: { type: 'string', description: '.robomo.json 绝对路径' },
        inline: { type: 'object', description: '内联状态对象' },
      },
    },
    handler: (args, state) => {
      const loaded =
        args.demo ? loadDemo(args.demo)
        : args.path ? loadFromProject(JSON.parse(fs.readFileSync(path.resolve(args.path), 'utf-8')))
        : args.inline ? loadInline(args.inline)
        : null;
      if (!loaded) throw new Error('必须提供 demo / path / inline 之一');
      Object.assign(state, loaded);
      const s = state as ServerState;
      return {
        loadedFrom: s.loadedFrom,
        robot: s.robot?.name,
        joints: s.robot?.joints.map(j => j.key) ?? [],
        physicsLevel: s.physics?.level,
        physicsLevelName: PHYSICS_LEVELS[s.physics?.level ?? 0]?.name,
        sceneObjectCount: s.sceneObjects.length,
        timelineDuration: s.timeline?.duration,
      };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'physics_status',
    description:
      '查询当前 PhysicsIR 状态：物理等级（六级体系）、各连杆质量/质心/惯量及来源（urdf/estimated/measured/manual）、' +
      '各关节限位/力矩上限/阻尼、场景物体功能角色、校准信息。agent 判断"这个模型可信到什么程度"的入口。',
    inputSchema: { type: 'object', properties: {} },
    handler: (_args, state) => {
      const physics = requirePhysics(state);
      const robot = state.robot;
      return {
        level: physics.level,
        levelName: PHYSICS_LEVELS[physics.level]?.name,
        totalMass: physics.robot?.totalMass?.value ?? null,
        payload: physics.robot?.payload?.value ?? null,
        calibration: physics.calibration?.calibrated
          ? { method: physics.calibration.method, date: physics.calibration.calibrationDate, accuracy: physics.calibration.accuracy }
          : null,
        links: Object.fromEntries(Object.entries(physics.links).map(([name, l]) => [
          name,
          {
            mass: l.mass?.value ?? null,
            massSource: l.mass?.source,
            com: l.centerOfMass?.value ?? null,
            inertiaSum: l.inertia?.value
              ? l.inertia.value.ixx + l.inertia.value.iyy + l.inertia.value.izz
              : null,
            colliderCount: l.colliders?.length ?? 0,
          },
        ])),
        joints: Object.fromEntries(Object.entries(physics.joints).map(([name, j]) => [
          name,
          {
            lowerLimit: j.lowerLimit?.value ?? null,
            upperLimit: j.upperLimit?.value ?? null,
            velocityLimit: j.velocityLimit?.value ?? null,
            torqueLimit: j.torqueLimit?.value ?? null,
            torqueSource: j.torqueLimit?.source,
            damping: j.damping?.value ?? null,
            friction: j.friction?.value ?? null,
          },
        ])),
        sceneObjects: Object.fromEntries(Object.entries(physics.objects ?? {}).map(([id, o]) => [
          id,
          {
            role: o.functional?.role.value ?? 'unknown',
            roleSource: o.functional?.role.source,
            confidence: o.functional?.confidence ?? null,
            mass: o.mass?.value ?? null,
            isStatic: o.isStatic,
          },
        ])),
        robotJointKeys: robot?.joints.map(j => j.key) ?? [],
        warnings: physics.level < 3
          ? ['物理等级低于 L3：力矩/负载类计算不可用，请先在 Web 端补全或通过 load_state 提供含质量/惯量的 physicsIR']
          : [],
      };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'inverse_dynamics',
    description:
      '数值逆动力学（L3+）：给定关节状态计算各关节所需力矩。输出总力矩、纯重力矩分量、纯动态分量（惯量+离心科氏+阻尼摩擦）。' +
      '单位：角度 deg、角速度 deg/s、角加速度 deg/s²、力矩 N·m。静态（只给 jointState）即得重力负载。',
    inputSchema: {
      type: 'object',
      properties: {
        jointState: { type: 'object', description: '{关节名: 角度deg}，缺省用已加载状态的当前关节角' },
        jointVelocity: { type: 'object', description: '{关节名: deg/s}，缺省全 0（静态）' },
        jointAcceleration: { type: 'object', description: '{关节名: deg/s²}，缺省全 0' },
        gravity: { type: 'number', description: '重力加速度 m/s²，默认 9.81；设 0 只看动态项' },
        includeCentrifugal: { type: 'boolean', description: '是否计算离心/科氏项，默认 true' },
        includeJointFriction: { type: 'boolean', description: '是否叠加关节阻尼/摩擦，默认 true' },
      },
    },
    handler: (args, state) => {
      const robot = requireRobot(state);
      const physics = requirePhysics(state);
      const result = computeInverseDynamics({
        robotConfig: robot,
        physics,
        jointState: args.jointState ?? state.jointState ?? {},
        jointVelocity: args.jointVelocity,
        jointAcceleration: args.jointAcceleration,
        gravity: args.gravity,
        includeCentrifugal: args.includeCentrifugal,
        includeJointFriction: args.includeJointFriction,
      });
      const out: any = {
        method: result.method,
        totalMass: result.totalMass,
        torques: result.torques,
        gravityTorques: result.gravityTorques,
        dynamicTorques: result.dynamicTorques,
      };
      if (result.warnings.length) out.warnings = result.warnings;
      // 顺带输出负载比（若有力矩上限）
      const ratios: Record<string, number> = {};
      for (const [k, tau] of Object.entries(result.torques)) {
        const limit = physics.joints[k]?.torqueLimit?.value;
        if (limit && limit > 0) ratios[k] = Number((Math.abs(tau) / limit).toFixed(3));
      }
      if (Object.keys(ratios).length) out.loadRatios = ratios;
      return out;
    },
  },

  // ----------------------------------------------------------
  {
    name: 'torque_envelope',
    description:
      '轨迹力矩包络（L3+）：输入采样序列 [{time, jointState}]，逐点逆动力学后输出各关节峰值力矩与限值比。' +
      '用于验证一条轨迹在运动过程中是否始终在电机能力范围内。',
    inputSchema: {
      type: 'object',
      required: ['samples'],
      properties: {
        samples: {
          type: 'array',
          description: '采样序列，如 [{"time":0,"jointState":{"joint_2":0}},{"time":1,"jointState":{"joint_2":90}}]',
          items: {
            type: 'object',
            properties: {
              time: { type: 'number' },
              jointState: { type: 'object' },
            },
          },
        },
        gravity: { type: 'number' },
      },
    },
    handler: (args, state) => {
      const robot = requireRobot(state);
      const physics = requirePhysics(state);
      if (!Array.isArray(args.samples) || args.samples.length < 2) {
        throw new Error('samples 至少 2 个采样点');
      }
      const { peakTorques, warnings } = computeTorqueEnvelope(robot, physics, args.samples, args.gravity ?? 9.81);
      const peaks: Record<string, any> = {};
      for (const [k, v] of Object.entries(peakTorques)) {
        const limit = physics.joints[k]?.torqueLimit?.value;
        peaks[k] = {
          peakTorque: Number(v.toFixed(3)),
          torqueLimit: limit ?? null,
          loadRatio: limit ? Number((v / limit).toFixed(3)) : null,
        };
      }
      return { peaks, warnings };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'grasp_quality',
    description:
      '抓取质量评估（L4+）：给定末端位置，自动锁定最近的工件（或指定 targetId），输出五维评分' +
      '（接触点 20% / 力封闭 30% / 重心 25% / 摩擦 15% / 稳定性 10%）、总分、等级（优秀/良好/合格/不合格）与改进建议。',
    inputSchema: {
      type: 'object',
      required: ['endEffectorPosition'],
      properties: {
        endEffectorPosition: {
          type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3,
          description: '末端执行器世界坐标 [x,y,z]（米）',
        },
        targetId: { type: 'string', description: '指定评估的物体 id，缺省自动找最近工件' },
        gripperRadius: { type: 'number', description: '夹爪指间距半径 m，默认 0.03' },
      },
    },
    handler: (args, state) => {
      const robot = requireRobot(state);
      const physics = requirePhysics(state);
      const result = computeGraspQuality({
        endEffectorPos: new THREE.Vector3(...args.endEffectorPosition),
        sceneObjects: state.sceneObjects,
        physics,
        robotConfig: robot,
        jointState: state.jointState ?? {},
        targetId: args.targetId,
        gripperRadius: args.gripperRadius,
      });
      return {
        target: result.targetId ? { id: result.targetId, name: result.targetName } : null,
        score: result.score,
        grade: result.grade,
        gradeLabel: result.gradeLabel,
        manipulability: Number(result.manipulability.toFixed(5)),
        distance: Number.isFinite(result.distance) ? Number(result.distance.toFixed(4)) : null,
        dimensions: Object.fromEntries(Object.entries(result.dimensions).map(([k, d]) => [
          k, { score: Number(d.score.toFixed(3)), weight: d.weight, detail: d.detail },
        ])),
        notes: result.notes,
      };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'infer_semantics',
    description:
      '功能语义推断（几何规则+场景上下文）：对已加载场景物体识别功能角色（工件/工作台/传送带/料仓/夹具/障碍物/传感器），' +
      '给出置信度、推断依据、估算质量与材料，并写入 PhysicsIR（L3→L4）。',
    inputSchema: { type: 'object', properties: {} },
    handler: (_args, state) => {
      const robot = requireRobot(state);
      const physics = requirePhysics(state);
      const { physics: next, result } = inferSceneSemantics(state.sceneObjects, physics, {
        robotBase: [0, 0, 0],
        workspaceRadius: physics.robot?.reach?.value ?? 0.85,
      });
      state.physics = next;
      return {
        inferredCount: result.inferredCount,
        totalObjectCount: Object.keys(result.objects).length,
        levelAfter: result.newLevel,
        objects: Object.fromEntries(Object.entries(result.objects).map(([id, o]) => [
          id,
          { role: o.role, roleLabel: ROLE_META[o.role].label, confidence: Number(o.confidence.toFixed(2)), mass: Number(o.estimatedMass.toFixed(3)), material: o.estimatedMaterial, reasons: o.reasons },
        ])),
      };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'run_qc',
    description:
      '四级质检：数值（限位/速度/加速度）→ 物理（碰撞/力矩/负载，需 L3）→ AI 结构 → 视觉。' +
      '输出按严重度统计与非通过项明细（含 fixHint 修复建议）。结构化 JSON 报告，供 agent 自动纠错循环使用。',
    inputSchema: {
      type: 'object',
      properties: {
        levels: { type: 'array', items: { type: 'string', enum: ['numerical', 'physics', 'ai_structure', 'visual'] } },
        sampleFps: { type: 'number', description: '采样率，默认 30' },
        warningThreshold: { type: 'number', description: '警告阈值比例，默认 0.8' },
      },
    },
    handler: (args, state) => {
      const robot = requireRobot(state);
      const physics = requirePhysics(state);
      if (!state.timeline) throw new Error('状态中没有时间线，无法运行质检');
      const report = runQualityControl({
        robot,
        timeline: state.timeline,
        physics,
        sceneObjects: state.sceneObjects,
        options: {
          levels: args.levels as QCLevel[] | undefined,
          sampleFps: args.sampleFps,
          warningThreshold: args.warningThreshold,
        },
      });
      return {
        summary: {
          error: report.errorCount,
          warning: report.warningCount,
          pass: report.passCount,
          skipped: report.skippedCount,
        },
        issues: report.issues
          .filter(i => i.severity !== 'pass')
          .map(i => ({
            id: i.id, severity: i.severity, category: i.category, type: i.type,
            joint: i.joint, message: i.message, detail: i.detail,
            fixHint: (i as any).fixHint, autoFixAvailable: (i as any).autoFixAvailable,
          })),
        torqueData: report.torqueData,
      };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'calibrate_measured',
    description:
      '实测数据校准（L5 路径，最高可信）：导入实测 JSON（robot 整机 / links 质量-质心-惯量 / joints 力矩-速度-阻尼），' +
      '字段级覆盖并标记 source=measured，输出逐字段校准前后对比与相对偏差。',
    inputSchema: {
      type: 'object',
      required: ['data'],
      properties: {
        data: {
          type: 'object',
          description: 'MeasuredCalibrationData：{ robot?: {totalMass?,payload?,reach?,repeatability?}, links?: {name:{mass?,com?,inertia?}}, joints?: {name:{torqueLimit?,velocityLimit?,damping?,friction?}} }',
        },
      },
    },
    handler: (args, state) => {
      const physics = requirePhysics(state);
      const { physics: next, report } = calibrateFromMeasured(physics, args.data as MeasuredCalibrationData);
      state.physics = next;
      return {
        fieldsCalibrated: report.fields.length,
        levelAfter: report.levelAfter,
        topDeviations: report.fields
          .filter(f => f.deviation != null)
          .sort((a, b) => (b.deviation ?? 0) - (a.deviation ?? 0))
          .slice(0, 10)
          .map(f => ({ path: f.path, from: f.oldValue, to: f.newValue, unit: f.unit, deviation: Number(((f.deviation ?? 0) * 100).toFixed(1)) + '%' })),
        warnings: report.warnings,
      };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'calibrate_urdf',
    description:
      'URDF 官方数据校准（L5 路径）：传入 URDFRobot 形状的 JSON（links 含 inertial 质量/质心/惯量，joints 含 limit effort/velocity 与 dynamics 阻尼/摩擦），' +
      '以 source=urdf 覆盖估计值。注意：Node 端不做 URDF XML 解析（无 DOMParser），请传解析后的结构。',
    inputSchema: {
      type: 'object',
      required: ['urdf'],
      properties: {
        urdf: {
          type: 'object',
          description: '{ name, links: {linkName: {inertial: {mass, origin?, inertia{ixx..izz}}, collisions?[]}}, joints: {jointName: {limit?{effort,velocity}, dynamics?{damping,friction}, type}} }',
        },
      },
    },
    handler: (args, state) => {
      const physics = requirePhysics(state);
      const u = args.urdf;
      // JSON 对象 → Map 适配（URDFRobot 使用 Map）
      const urdfRobot = {
        name: u.name ?? 'urdf',
        links: new Map(Object.entries<Partial<URDFLink>>(u.links ?? {}).map(
          ([name, link]) => [name, { ...link, collisions: link.collisions ?? [], visuals: link.visuals ?? [] }],
        )),
        joints: new Map(Object.entries(u.joints ?? {})),
        materials: new Map(),
        rootLink: '',
      } as unknown as URDFRobot;
      const { physics: next, report } = calibrateFromURDF(physics, urdfRobot);
      state.physics = next;
      return {
        linksCalibrated: report.linksCalibrated,
        jointsCalibrated: report.jointsCalibrated,
        fieldsCalibrated: report.fields.length,
        totalMass: Number(report.totalMass.toFixed(3)),
        levelAfter: report.levelAfter,
        warnings: report.warnings,
      };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'export_mjcf',
    description: '导出 MuJoCo MJCF XML（含限位/阻尼/惯量/执行器/场景物体）。写文件（给 outPath）或直接返回 XML 文本。',
    inputSchema: {
      type: 'object',
      properties: {
        outPath: { type: 'string', description: '输出绝对路径（.xml）；缺省返回内容' },
        modelName: { type: 'string' },
      },
    },
    handler: (args, state) => {
      const robot = requireRobot(state);
      const physics = requirePhysics(state);
      const xml = buildMJCF({
        robot, physics,
        sceneObjects: state.sceneObjects,
        modelName: args.modelName,
      });
      if (args.outPath) {
        fs.writeFileSync(path.resolve(args.outPath), xml, 'utf-8');
        return { written: path.resolve(args.outPath), bytes: xml.length };
      }
      return { xml };
    },
  },

  // ----------------------------------------------------------
  {
    name: 'export_blender',
    description:
      '导出自包含 Blender bpy 脚本（关节层级 + 关键帧动画 + 场景物体 + Track-To 相机 + Cycles 设置），在 Blender 中运行即可重建场景离线渲染。' +
      '这是 agent 的确定性动作端点：修改 SceneSpec/时间线后由 RoboMo 编译，不盲写 bpy。',
    inputSchema: {
      type: 'object',
      properties: {
        outPath: { type: 'string', description: '输出绝对路径（.py）；缺省返回内容' },
        fps: { type: 'number', description: '帧率，默认 30' },
        projectName: { type: 'string' },
      },
    },
    handler: (args, state) => {
      const robot = requireRobot(state);
      const physics = requirePhysics(state);
      if (!state.timeline) throw new Error('状态中没有时间线');
      const script = buildBlenderScript({
        robot,
        timeline: state.timeline,
        sceneObjects: state.sceneObjects,
        projectName: args.projectName,
        fps: args.fps,
      });
      if (args.outPath) {
        fs.writeFileSync(path.resolve(args.outPath), script, 'utf-8');
        return { written: path.resolve(args.outPath), bytes: script.length };
      }
      return { script };
    },
  },
];

export function getTool(name: string): ToolDef | undefined {
  return TOOLS.find(t => t.name === name);
}

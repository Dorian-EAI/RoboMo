// ===== 物理校准模块（Level 4 → Level 5 路径）=====
// 对应 PRD v6.0 第 4.4.4 节：等级提升路径「Functional → Calibrated：导入实测数据校准」
// 两个数据源：
//   1. URDF 官方数据（source: 'urdf'，蓝色权威）— inertial / effort / velocity / dynamics
//   2. 实测校准数据 JSON（source: 'measured'，绿色最高可信）
// 所有校准写入字段级来源追踪，并生成字段级对比报告

import * as THREE from 'three';
import type { URDFRobot, URDFCollision, URDFGeometry } from './urdf-loader';
import type { ColliderDef, JointPhysics, LinkPhysics, PhysicsIR, PhysicsProperty } from './physics-ir';
import { evaluatePhysicsLevel } from './physics-ir';

// ============================================================
// 类型
// ============================================================

export interface CalibrationFieldReport {
  path: string;             // 如 links.link_1.mass
  oldValue?: number;        // 校准前值（估计/默认）
  newValue: number;         // 校准后值
  unit?: string;
  deviation?: number;       // 相对偏差 0-1（新旧差 / max(|新|, ε)）
}

export interface CalibrationReport {
  method: 'urdf' | 'measured' | 'model-kb';
  calibratedAt: string;
  fields: CalibrationFieldReport[];
  linksCalibrated: string[];
  jointsCalibrated: string[];
  totalMass: number;
  warnings: string[];
  levelAfter: number;
}

export interface CalibrationResult {
  physics: PhysicsIR;
  report: CalibrationReport;
}

/** 实测校准数据格式（可整体或按字段部分提供） */
export interface MeasuredCalibrationData {
  robot?: {
    totalMass?: number;      // kg，整机称重
    payload?: number;        // kg，额定负载
    reach?: number;          // m，工作半径
    repeatability?: number;  // mm，重复定位精度
  };
  links?: Record<string, {
    mass?: number;           // kg
    com?: [number, number, number];  // m，质心（link 坐标系）
    inertia?: { ixx: number; ixy: number; ixz: number; iyy: number; iyz: number; izz: number }; // kg·m²
  }>;
  joints?: Record<string, {
    torqueLimit?: number;    // N·m
    velocityLimit?: number;  // °/s
    damping?: number;        // N·m·s/rad
    friction?: number;       // N·m
  }>;
}

const now = () => new Date().toISOString();

function prop<T>(value: T, source: PhysicsProperty['source'], extra?: Partial<PhysicsProperty<T>>): PhysicsProperty<T> {
  return { value, source, ...extra };
}

function deviation(oldV: number | undefined, newV: number): number | undefined {
  if (oldV == null || !Number.isFinite(oldV)) return undefined;
  const denom = Math.max(Math.abs(newV), 1e-9);
  return Math.abs(newV - oldV) / denom;
}

// ============================================================
// URDF collision geometry → ColliderDef
// ============================================================

function rpyToQuaternion(rpy: [number, number, number] | undefined): [number, number, number, number] {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rpy?.[0] ?? 0, rpy?.[1] ?? 0, rpy?.[2] ?? 0));
  return [q.x, q.y, q.z, q.w];
}

function collisionToCollider(coll: URDFCollision, index: number): ColliderDef | null {
  const g: URDFGeometry = coll.geometry;
  const position = coll.origin?.xyz ?? [0, 0, 0];
  const baseRot = rpyToQuaternion(coll.origin?.rpy);
  let rotation: [number, number, number, number] = baseRot;
  let size: number | [number, number, number];
  let volume: number;

  switch (g.type) {
    case 'box': {
      size = [g.size[0], g.size[1], g.size[2]];
      volume = g.size[0] * g.size[1] * g.size[2];
      break;
    }
    case 'sphere': {
      size = g.radius;
      volume = (4 / 3) * Math.PI * Math.pow(g.radius, 3);
      break;
    }
    case 'cylinder': {
      // URDF 圆柱沿 Z 轴，ColliderDef 约定沿 Y 轴：追加绕 X 轴 -90°
      const alignZtoY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
      const q = new THREE.Quaternion(baseRot[0], baseRot[1], baseRot[2], baseRot[3]).multiply(alignZtoY);
      rotation = [q.x, q.y, q.z, q.w];
      size = [g.radius * 2, g.length, g.radius * 2];
      volume = Math.PI * g.radius * g.radius * g.length;
      break;
    }
    case 'mesh': {
      // 网格碰撞体无法离线解析，返回 null 由调用方兜底
      return null;
    }
    default:
      return null;
  }

  return {
    id: `urdf-col-${index}`,
    shape: g.type === 'box' ? 'box' : g.type === 'sphere' ? 'sphere' : 'cylinder',
    position: [position[0], position[1], position[2]],
    rotation,
    size,
    source: 'urdf',
    volume: { value: volume, source: 'urdf' },
  };
}

// ============================================================
// URDF 官方数据校准（source: 'urdf'）
// ============================================================

export function calibrateFromURDF(physics: PhysicsIR, urdf: URDFRobot): CalibrationResult {
  const next: PhysicsIR = JSON.parse(JSON.stringify(physics));
  const fields: CalibrationFieldReport[] = [];
  const warnings: string[] = [];
  const linksCalibrated: string[] = [];
  const jointsCalibrated: string[] = [];

  const oldLinkMass = (l: LinkPhysics) => l.mass?.value;
  const oldJointTorque = (j: JointPhysics) => j.torqueLimit?.value;

  // ---- 连杆：inertial → mass / CoM / inertia，collision → colliders ----
  let totalMass = 0;
  urdf.links.forEach((link, name) => {
    const target: LinkPhysics = next.links[name] ?? {
      id: name, name,
      mass: prop(0, 'default'),
      centerOfMass: prop<[number, number, number]>([0, 0, 0], 'default'),
      inertia: prop({ ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, 'default'),
      colliders: [], material: prop('aluminum', 'default'),
    };
    next.links[name] = target;
    const inertial = link.inertial;
    if (inertial && Number.isFinite(inertial.mass) && inertial.mass > 0) {
      fields.push({
        path: `links.${name}.mass`,
        oldValue: oldLinkMass(target),
        newValue: inertial.mass, unit: 'kg',
        deviation: deviation(oldLinkMass(target), inertial.mass),
      });
      target.mass = prop(inertial.mass, 'urdf');

      if (inertial.origin) {
        fields.push({
          path: `links.${name}.com`,
          newValue: inertial.origin.xyz[1], unit: 'm',
          deviation: deviation(target.centerOfMass?.value?.[1], inertial.origin.xyz[1]),
        });
        target.centerOfMass = prop<[number, number, number]>(
          [...inertial.origin.xyz], 'urdf',
        );
      } else {
        target.centerOfMass = prop<[number, number, number]>([0, 0, 0], 'default');
      }

      const i = inertial.inertia;
      const components = [i.ixx, i.ixy, i.ixz, i.iyy, i.iyz, i.izz];
      const inertiaUsable = components.every(Number.isFinite)
        && i.ixx > 0 && i.iyy > 0 && i.izz > 0;
      if (inertiaUsable) {
        fields.push({ path: `links.${name}.inertia`, newValue: i.ixx + i.iyy + i.izz, unit: 'kg·m²' });
        target.inertia = prop({ ...i }, 'urdf');
      } else {
        target.inertia = prop({ ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, 'default');
        warnings.push(`${name} 的 URDF 惯量缺失或非法，未标记为校准`);
      }
      target.missingFields = Array.from(new Set([
        ...(target.missingFields ?? []).filter(field => field !== 'mass' && field !== 'inertia'),
        ...(inertiaUsable ? [] : ['inertia']),
      ]));

      linksCalibrated.push(name);
      totalMass += inertial.mass;
    } else {
      target.mass = prop(0, 'default');
      target.centerOfMass = prop<[number, number, number]>([0, 0, 0], 'default');
      target.inertia = prop({ ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, 'default');
      target.missingFields = Array.from(new Set([...(target.missingFields ?? []), 'mass', 'inertia']));
      warnings.push(`${name} 缺少有效 URDF inertial，未标记为动力学校准`);
    }

    const colliders: ColliderDef[] = [];
    let meshCount = 0;
    link.collisions.forEach((coll, idx) => {
      const c = collisionToCollider(coll, idx);
      if (c) colliders.push(c);
      else meshCount++;
    });
    if (meshCount > 0) {
      warnings.push(`${name} 有 ${meshCount} 个 mesh 碰撞体未转换，保留估算碰撞体`);
    }
    if (colliders.length > 0) {
      target.colliders = colliders;
    }
  });

  // ---- 关节：effort → torqueLimit，velocity → velocityLimit，dynamics ----
  urdf.joints.forEach((joint, name) => {
    if (joint.type === 'fixed') return;
    const rec = next.joints[name];
    const target: JointPhysics = rec ?? {
      id: name, name,
      position: prop(0, 'default'), velocity: prop(0, 'default'),
    };
    let touched = false;

    if (joint.limit?.effort != null && joint.limit.effort > 0) {
      fields.push({
        path: `joints.${name}.torqueLimit`,
        oldValue: oldJointTorque(target),
        newValue: joint.limit.effort, unit: 'N·m',
        deviation: deviation(oldJointTorque(target), joint.limit.effort),
      });
      target.torqueLimit = prop(joint.limit.effort, 'urdf');
      touched = true;
    }
    if (joint.limit?.velocity != null && joint.limit.velocity > 0) {
      // URDF 单位 rad/s → 界面单位 °/s
      const degPerSec = joint.limit.velocity * 180 / Math.PI;
      fields.push({
        path: `joints.${name}.velocityLimit`,
        oldValue: target.velocityLimit?.value,
        newValue: degPerSec, unit: '°/s',
        deviation: deviation(target.velocityLimit?.value, degPerSec),
      });
      target.velocityLimit = prop(degPerSec, 'urdf');
      touched = true;
    }
    if (joint.dynamics?.damping != null) {
      fields.push({ path: `joints.${name}.damping`, newValue: joint.dynamics.damping, unit: 'N·m·s/rad' });
      target.damping = prop(joint.dynamics.damping, 'urdf');
      touched = true;
    }
    if (joint.dynamics?.friction != null) {
      fields.push({ path: `joints.${name}.friction`, newValue: joint.dynamics.friction, unit: 'N·m' });
      target.friction = prop(joint.dynamics.friction, 'urdf');
      touched = true;
    }
    if (touched) jointsCalibrated.push(name);
    next.joints[name] = target;
  });

  // ---- 整机 ----
  if (totalMass > 0) {
    next.robot = { ...(next.robot ?? {}) };
    fields.push({
      path: 'robot.totalMass',
      oldValue: next.robot.totalMass?.value,
      newValue: totalMass, unit: 'kg',
      deviation: deviation(next.robot.totalMass?.value, totalMass),
    });
    next.robot.totalMass = prop(totalMass, 'urdf');
  }

  next.calibration = {
    calibrated: true,
    calibrationDate: now(),
    method: 'urdf-import（URDF 官方数据）',
    accuracy: 0.95, // URDF 官方数据可信度高，但非实测
  };
  next.level = evaluatePhysicsLevel(next);

  return {
    physics: next,
    report: {
      method: 'urdf',
      calibratedAt: now(),
      fields,
      linksCalibrated,
      jointsCalibrated,
      totalMass,
      warnings,
      levelAfter: next.level,
    },
  };
}

// ============================================================
// 实测数据校准（source: 'measured'，最高可信）
// ============================================================

export function calibrateFromMeasured(physics: PhysicsIR, data: MeasuredCalibrationData): CalibrationResult {
  const next: PhysicsIR = JSON.parse(JSON.stringify(physics));
  const fields: CalibrationFieldReport[] = [];
  const warnings: string[] = [];
  const linksCalibrated: string[] = [];
  const jointsCalibrated: string[] = [];

  // ---- 整机 ----
  if (data.robot) {
    next.robot = { ...(next.robot ?? {}) };
    const r = data.robot;
    if (r.totalMass != null) {
      fields.push({
        path: 'robot.totalMass',
        oldValue: next.robot.totalMass?.value, newValue: r.totalMass, unit: 'kg',
        deviation: deviation(next.robot.totalMass?.value, r.totalMass),
      });
      next.robot.totalMass = prop(r.totalMass, 'measured', { confirmedBy: '实测称重', calibrationDate: now() });
    }
    if (r.payload != null) {
      fields.push({ path: 'robot.payload', oldValue: next.robot.payload?.value, newValue: r.payload, unit: 'kg' });
      next.robot.payload = prop(r.payload, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    if (r.reach != null) {
      fields.push({ path: 'robot.reach', oldValue: next.robot.reach?.value, newValue: r.reach, unit: 'm' });
      next.robot.reach = prop(r.reach, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    if (r.repeatability != null) {
      fields.push({ path: 'robot.repeatability', oldValue: next.robot.repeatability?.value, newValue: r.repeatability, unit: 'mm' });
      next.robot.repeatability = prop(r.repeatability, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
  }

  // ---- 连杆 ----
  for (const [name, ld] of Object.entries(data.links ?? {})) {
    const target: LinkPhysics = next.links[name] ?? {
      id: name, name,
      mass: prop(0, 'default'),
      centerOfMass: prop<[number, number, number]>([0, 0, 0], 'default'),
      inertia: prop({ ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, 'default'),
      colliders: [], material: prop('aluminum', 'default'),
    };
    if (ld.mass != null) {
      fields.push({
        path: `links.${name}.mass`, oldValue: target.mass?.value, newValue: ld.mass, unit: 'kg',
        deviation: deviation(target.mass?.value, ld.mass),
      });
      target.mass = prop(ld.mass, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    if (ld.com) {
      fields.push({ path: `links.${name}.com`, newValue: ld.com[1], unit: 'm' });
      target.centerOfMass = prop<[number, number, number]>([...ld.com], 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    if (ld.inertia) {
      const sum = ld.inertia.ixx + ld.inertia.iyy + ld.inertia.izz;
      fields.push({ path: `links.${name}.inertia`, newValue: sum, unit: 'kg·m²' });
      target.inertia = prop({ ...ld.inertia }, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    next.links[name] = target;
    linksCalibrated.push(name);
  }

  // ---- 关节 ----
  for (const [name, jd] of Object.entries(data.joints ?? {})) {
    const target: JointPhysics = next.joints[name] ?? {
      id: name, name,
      position: prop(0, 'default'), velocity: prop(0, 'default'),
    };
    if (jd.torqueLimit != null) {
      fields.push({
        path: `joints.${name}.torqueLimit`, oldValue: target.torqueLimit?.value, newValue: jd.torqueLimit, unit: 'N·m',
        deviation: deviation(target.torqueLimit?.value, jd.torqueLimit),
      });
      target.torqueLimit = prop(jd.torqueLimit, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    if (jd.velocityLimit != null) {
      fields.push({
        path: `joints.${name}.velocityLimit`, oldValue: target.velocityLimit?.value, newValue: jd.velocityLimit, unit: '°/s',
        deviation: deviation(target.velocityLimit?.value, jd.velocityLimit),
      });
      target.velocityLimit = prop(jd.velocityLimit, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    if (jd.damping != null) {
      fields.push({ path: `joints.${name}.damping`, oldValue: target.damping?.value, newValue: jd.damping, unit: 'N·m·s/rad' });
      target.damping = prop(jd.damping, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    if (jd.friction != null) {
      fields.push({ path: `joints.${name}.friction`, oldValue: target.friction?.value, newValue: jd.friction, unit: 'N·m' });
      target.friction = prop(jd.friction, 'measured', { confirmedBy: '实测', calibrationDate: now() });
    }
    next.joints[name] = target;
    jointsCalibrated.push(name);
  }

  if (fields.length === 0) {
    warnings.push('实测数据中没有可识别的字段（期望 robot / links / joints）');
  }

  next.level = evaluatePhysicsLevel(next);
  next.calibration = {
    calibrated: true,
    calibrationDate: now(),
    method: 'measured-import（实测校准数据）',
    accuracy: 1.0,
  };

  return {
    physics: next,
    report: {
      method: 'measured',
      calibratedAt: now(),
      fields,
      linksCalibrated,
      jointsCalibrated,
      totalMass: next.robot?.totalMass?.value ?? 0,
      warnings,
      levelAfter: next.level,
    },
  };
}

// ============================================================
// 模型族知识库 → Level 5 校准桥接
// ------------------------------------------------------------
// 让 L5（Calibrated）不再是死路：物理补全若识别出官方机型并写入知识库先验
// （source='estimated' + estimatedBy='robot-kb:<model>'），可在此「采纳」为校准源。
// 诚实标注：这是「官方数据手册级」准校准，可信度低于逐台实测，但高于纯 AI 估计。
// ============================================================

export function calibrateFromKnowledgeBase(
  physics: PhysicsIR,
  kb: NonNullable<PhysicsIR['kbMatch']>,
): CalibrationResult {
  // 防御：无机型匹配信息时不伪造校准
  if (!kb) {
    return {
      physics,
      report: {
        method: 'model-kb',
        calibratedAt: now(),
        fields: [],
        linksCalibrated: [],
        jointsCalibrated: [],
        totalMass: 0,
        warnings: ['未检测到机型匹配信息（kbMatch 为空）'],
        levelAfter: evaluatePhysicsLevel(physics),
      },
    };
  }

  const next: PhysicsIR = JSON.parse(JSON.stringify(physics));
  const fields: CalibrationFieldReport[] = [];
  const warnings: string[] = [];
  const linksCalibrated: string[] = [];
  const jointsCalibrated: string[] = [];
  const confirmedBy = `官方数据手册 ${kb.brand} ${kb.model}`;

  // 把知识库填充的字段（estimated + robot-kb）标记为「官方机型参数校准」
  for (const [name, link] of Object.entries(next.links)) {
    if (link.mass.source === 'estimated' && (link.mass.estimatedBy ?? '').startsWith('robot-kb')) {
      link.mass = { ...link.mass, confirmedBy, calibrationDate: now() };
      fields.push({ path: `links.${name}.mass`, newValue: link.mass.value, unit: 'kg' });
      linksCalibrated.push(name);
    }
  }
  for (const [name, joint] of Object.entries(next.joints)) {
    for (const key of ['torqueLimit', 'velocityLimit', 'lowerLimit', 'upperLimit'] as const) {
      const p = joint[key] as PhysicsProperty | undefined;
      if (p && p.source === 'estimated' && (p.estimatedBy ?? '').startsWith('robot-kb')) {
        joint[key] = { ...p, confirmedBy, calibrationDate: now() };
        fields.push({ path: `joints.${name}.${key}`, newValue: p.value, unit: '' });
        if (!jointsCalibrated.includes(name)) jointsCalibrated.push(name);
      }
    }
  }
  if (next.robot) {
    for (const key of ['totalMass', 'payload', 'reach', 'repeatability'] as const) {
      const p = next.robot[key] as PhysicsProperty | undefined;
      if (p && p.source === 'estimated' && (p.estimatedBy ?? '').startsWith('robot-kb')) {
        (next.robot as Record<string, unknown>)[key] = { ...p, confirmedBy, calibrationDate: now() };
        fields.push({ path: `robot.${key}`, newValue: p.value, unit: '' });
      }
    }
  }

  next.calibration = {
    calibrated: true,
    calibrationDate: now(),
    method: `model-kb-official（${kb.brand} ${kb.model} 官方数据手册）`,
    accuracy: kb.confidence,
    calibratedBy: `${kb.brand} ${kb.model}`,
  };
  next.level = evaluatePhysicsLevel(next); // 因 calibration.calibrated=true → Level 5

  if (fields.length === 0) {
    warnings.push('未检测到知识库填充的官方字段（请先运行物理补全以匹配官方机型）');
  }

  return {
    physics: next,
    report: {
      method: 'model-kb',
      calibratedAt: now(),
      fields,
      linksCalibrated,
      jointsCalibrated,
      totalMass: next.robot?.totalMass?.value ?? 0,
      warnings,
      levelAfter: next.level,
    },
  };
}

// ============================================================
// 校准报告模板（下载用）
// ============================================================

export function calibrationReportToMarkdown(report: CalibrationReport, robotName: string): string {
  const lines: string[] = [];
  lines.push(`# 物理校准报告 — ${robotName}`);
  lines.push('');
  lines.push(`- 校准方式：**${report.method === 'urdf' ? 'URDF 官方数据导入' : report.method === 'model-kb' ? '官方机型数据手册（模型族知识库）' : '实测数据导入'}**`);
  lines.push(`- 校准时间：${report.calibratedAt}`);
  lines.push(`- 校准后物理等级：Level ${report.levelAfter}`);
  lines.push(`- 整机质量：${report.totalMass.toFixed(3)} kg`);
  lines.push(`- 连杆校准：${report.linksCalibrated.length} 个，关节校准：${report.jointsCalibrated.length} 个`);
  lines.push('');
  lines.push('## 字段级对比');
  lines.push('');
  lines.push('| 字段 | 校准前 | 校准后 | 单位 | 相对偏差 |');
  lines.push('| --- | ---: | ---: | --- | ---: |');
  for (const f of report.fields) {
    const oldV = f.oldValue != null ? f.oldValue.toPrecision(4) : '—';
    const dev = f.deviation != null ? `${(f.deviation * 100).toFixed(1)}%` : '—';
    lines.push(`| ${f.path} | ${oldV} | ${f.newValue.toPrecision(4)} | ${f.unit ?? ''} | ${dev} |`);
  }
  if (report.warnings.length > 0) {
    lines.push('');
    lines.push('## 警告');
    lines.push('');
    for (const w of report.warnings) lines.push(`- ⚠️ ${w}`);
  }
  lines.push('');
  return lines.join('\n');
}

// URDF 解析器 - 轻量级 URDF → Three.js 转换
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import {
  createGLBVisualObject,
  disposeGLBVisualSources,
  loadGLBVisualSources,
  type GLBVisualSourceRegistry,
} from './glb-visual-source';

export interface URDFMimic {
  joint: string;
  multiplier: number;
  offset: number;
}

export interface URDFJoint {
  name: string;
  type: 'revolute' | 'prismatic' | 'fixed' | 'continuous' | 'floating' | 'planar';
  parent: string;
  child: string;
  origin?: { xyz: [number, number, number]; rpy: [number, number, number] };
  axis?: [number, number, number];
  limit?: { lower: number; upper: number; effort?: number; velocity?: number };
  dynamics?: { damping?: number; friction?: number };
  mimic?: URDFMimic;
}

export interface URDFInertial {
  origin?: { xyz: [number, number, number]; rpy: [number, number, number] };
  mass: number;                                  // kg
  inertia: {                                     // kg·m²，惯量张量六分量
    ixx: number; ixy: number; ixz: number;
    iyy: number; iyz: number; izz: number;
  };
}

export type URDFCollision = {
  name?: string;
  origin?: { xyz: [number, number, number]; rpy: [number, number, number] };
  geometry: URDFGeometry;
};

export interface URDFLink {
  name: string;
  visuals: Array<{
    origin?: { xyz: [number, number, number]; rpy: [number, number, number] };
    geometry: URDFGeometry;
    material?: URDFMaterial;
  }>;
  collisions: URDFCollision[];
  inertial?: URDFInertial;
}

export type URDFGeometry =
  | { type: 'box'; size: [number, number, number] }
  | { type: 'cylinder'; radius: number; length: number }
  | { type: 'sphere'; radius: number }
  | { type: 'mesh'; filename: string; scale?: [number, number, number];
      glb_node?: string; glb_source_sha256?: string };

export interface URDFMaterial {
  name: string;
  color?: [number, number, number, number]; // rgba
  texture?: string;
}

export interface URDFRobot {
  name: string;
  links: Map<string, URDFLink>;
  joints: Map<string, URDFJoint>;
  materials: Map<string, URDFMaterial>;
  rootLink: string;
  meshFiles?: Map<string, File>;
}

export function validateURDFMimics(urdf: URDFRobot): void {
  const resolved = new Map<string, { lower: number; upper: number }>();
  const visiting = new Set<string>();
  const visit = (name: string): { lower: number; upper: number } => {
    const cached = resolved.get(name);
    if (cached) return cached;
    if (visiting.has(name)) throw new Error(`URDF mimic 存在循环: ${name}`);
    visiting.add(name);
    const joint = urdf.joints.get(name);
    if (!joint) throw new Error(`URDF mimic 引用了不存在的关节: ${name}`);
    const mimic = joint.mimic;
    let range: { lower: number; upper: number };
    if (!mimic) {
      range = joint.type === 'continuous' || !joint.limit
        || !Number.isFinite(joint.limit.lower) || !Number.isFinite(joint.limit.upper)
        || joint.limit.lower > joint.limit.upper
        ? { lower: -Infinity, upper: Infinity }
        : { lower: joint.limit.lower, upper: joint.limit.upper };
    } else {
      const driver = urdf.joints.get(mimic.joint);
      if (!driver) throw new Error(`关节 ${name} 的 mimic 引用了不存在的关节: ${mimic.joint}`);
      if (mimic.joint === name) throw new Error(`关节 ${name} 不能 mimic 自身`);
      if (!['revolute', 'continuous', 'prismatic'].includes(joint.type)
        || driver.type !== joint.type) {
        throw new Error(`关节 ${name} 的 mimic 必须与驱动器同为 revolute/continuous/prismatic`);
      }
      if (!Number.isFinite(mimic.multiplier) || !Number.isFinite(mimic.offset)) {
        throw new Error(`关节 ${name} 的 mimic 参数必须是有限数`);
      }
      const driverRange = visit(mimic.joint);
      if (joint.type !== 'continuous'
        && (!joint.limit || !Number.isFinite(joint.limit.lower) || !Number.isFinite(joint.limit.upper)
          || joint.limit.lower > joint.limit.upper)) {
        throw new Error(`关节 ${name} 缺少有效限位`);
      }
      if (!Number.isFinite(driverRange.lower) || !Number.isFinite(driverRange.upper)) {
        if (driver.type !== 'continuous') {
          throw new Error(`关节 ${name} 的 mimic 驱动器缺少有效限位`);
        }
        if (joint.type !== 'continuous' && mimic.multiplier !== 0) {
          throw new Error(`关节 ${name} 的 mimic 行程无法由 continuous 驱动器证明`);
        }
        range = mimic.multiplier === 0
          ? { lower: mimic.offset, upper: mimic.offset }
          : { lower: -Infinity, upper: Infinity };
      } else {
        const endpoints = [driverRange.lower, driverRange.upper]
          .map(value => mimic.multiplier * value + mimic.offset);
        if (endpoints.some(value => !Number.isFinite(value))) {
          throw new Error(`关节 ${name} 的 mimic 行程必须是有限数`);
        }
        range = { lower: Math.min(...endpoints), upper: Math.max(...endpoints) };
      }
      if (joint.type !== 'continuous') {
        if (range.lower < joint.limit!.lower || range.upper > joint.limit!.upper) {
          throw new Error(`关节 ${name} 的 mimic 行程与驱动器限位不兼容`);
        }
      }
    }
    visiting.delete(name);
    resolved.set(name, range);
    return range;
  };
  for (const name of urdf.joints.keys()) visit(name);
}

/**
 * 解析 URDF XML 字符串
 */
export function parseURDF(xml: string): URDFRobot {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const robotEl = doc.querySelector('robot');
  if (!robotEl) throw new Error('Invalid URDF: no <robot> element');

  const name = robotEl.getAttribute('name') || 'robot';
  const links = new Map<string, URDFLink>();
  const joints = new Map<string, URDFJoint>();
  const materials = new Map<string, URDFMaterial>();

  // 解析 materials（机器人级别）
  robotEl.querySelectorAll(':scope > material').forEach(el => {
    const m = parseMaterial(el);
    materials.set(m.name, m);
  });

  // 解析 links
  robotEl.querySelectorAll(':scope > link').forEach(el => {
    const link = parseLink(el, materials);
    links.set(link.name, link);
  });

  // 解析 joints
  robotEl.querySelectorAll(':scope > joint').forEach(el => {
    const joint = parseJoint(el);
    joints.set(joint.name, joint);
  });

  // 找根 link（没有任何 joint 的 child 指向它）
  const childLinks = new Set<string>();
  joints.forEach(j => childLinks.add(j.child));
  let rootLink = '';
  for (const linkName of links.keys()) {
    if (!childLinks.has(linkName)) { rootLink = linkName; break; }
  }
  if (!rootLink && links.size > 0) rootLink = links.keys().next().value ?? '';

  const robot = { name, links, joints, materials, rootLink };
  validateURDFMimics(robot);
  return robot;
}

function parseLink(el: Element, globalMaterials: Map<string, URDFMaterial>): URDFLink {
  const name = el.getAttribute('name') || '';
  const visuals: URDFLink['visuals'] = [];

  el.querySelectorAll(':scope > visual').forEach(vEl => {
    const origin = parseOrigin(vEl.querySelector('origin'));
    const geomEl = vEl.querySelector('geometry');
    const geometry = geomEl ? parseGeometry(geomEl) : { type: 'box' as const, size: [0.1, 0.1, 0.1] as [number, number, number] };
    const matEl = vEl.querySelector('material');
    let material: URDFMaterial | undefined;
    if (matEl) {
      const matName = matEl.getAttribute('name');
      if (matName && globalMaterials.has(matName)) {
        material = globalMaterials.get(matName);
      } else {
        material = parseMaterial(matEl);
      }
    }
    visuals.push({ origin, geometry, material });
  });

  // 碰撞几何（Level 1 校准数据源）
  const collisions: URDFCollision[] = [];
  el.querySelectorAll(':scope > collision').forEach(cEl => {
    const origin = parseOrigin(cEl.querySelector('origin'));
    const geomEl = cEl.querySelector('geometry');
    if (geomEl) {
      collisions.push({
        name: cEl.getAttribute('name') || undefined,
        origin,
        geometry: parseGeometry(geomEl),
      });
    }
  });

  return { name, visuals, collisions, inertial: parseInertial(el.querySelector('inertial')) };
}

function parseInertial(el: Element | null): URDFInertial | undefined {
  if (!el) return undefined;
  const massEl = el.querySelector('mass');
  const mass = massEl ? parseFloat(massEl.getAttribute('value') || '0') : 0;
  const inertiaEl = el.querySelector('inertia');
  const num = (attr: string) => (inertiaEl ? parseFloat(inertiaEl.getAttribute(attr) || '0') || 0 : 0);
  return {
    origin: parseOrigin(el.querySelector('origin')),
    mass,
    inertia: {
      ixx: num('ixx'), ixy: num('ixy'), ixz: num('ixz'),
      iyy: num('iyy'), iyz: num('iyz'), izz: num('izz'),
    },
  };
}

function parseJoint(el: Element): URDFJoint {
  const name = el.getAttribute('name') || '';
  const type = (el.getAttribute('type') || 'fixed') as URDFJoint['type'];
  const parent = el.querySelector('parent')?.getAttribute('link') || '';
  const child = el.querySelector('child')?.getAttribute('link') || '';
  const origin = parseOrigin(el.querySelector('origin'));
  const axisEl = el.querySelector('axis');
  const axis = axisEl ? parseXYZ(axisEl.getAttribute('xyz')) : [1, 0, 0] as [number, number, number];
  const limitEl = el.querySelector('limit');
  let limit: URDFJoint['limit'];
  if (limitEl) {
    limit = {
      lower: parseFloat(limitEl.getAttribute('lower') || '0'),
      upper: parseFloat(limitEl.getAttribute('upper') || '0'),
      effort: parseFloat(limitEl.getAttribute('effort') || '') || undefined,
      velocity: parseFloat(limitEl.getAttribute('velocity') || '') || undefined,
    };
  }

  // 关节动力学参数（阻尼/摩擦，Level 3 校准数据源）
  const dynamicsEl = el.querySelector('dynamics');
  let dynamics: URDFJoint['dynamics'];
  if (dynamicsEl) {
    dynamics = {
      damping: parseFloat(dynamicsEl.getAttribute('damping') || '') || undefined,
      friction: parseFloat(dynamicsEl.getAttribute('friction') || '') || undefined,
    };
  }

  const mimicEl = el.querySelector('mimic');
  let mimic: URDFMimic | undefined;
  if (mimicEl) {
    const driver = mimicEl.getAttribute('joint');
    if (!driver) throw new Error(`关节 ${name} 的 mimic 缺少 joint 引用`);
    const multiplier = mimicEl.hasAttribute('multiplier')
      ? parseFloat(mimicEl.getAttribute('multiplier') ?? '') : 1;
    const offset = mimicEl.hasAttribute('offset')
      ? parseFloat(mimicEl.getAttribute('offset') ?? '') : 0;
    if (!Number.isFinite(multiplier) || !Number.isFinite(offset)) {
      throw new Error(`关节 ${name} 的 mimic 参数必须是有限数`);
    }
    mimic = { joint: driver, multiplier, offset };
  }

  return { name, type, parent, child, origin, axis, limit, dynamics, mimic };
}

function parseOrigin(el: Element | null): { xyz: [number, number, number]; rpy: [number, number, number] } | undefined {
  if (!el) return undefined;
  return {
    xyz: parseXYZ(el.getAttribute('xyz')),
    rpy: parseRPY(el.getAttribute('rpy')),
  };
}

function parseXYZ(s: string | null): [number, number, number] {
  if (!s) return [0, 0, 0];
  const parts = s.trim().split(/\s+/).map(parseFloat);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function parseRPY(s: string | null): [number, number, number] {
  if (!s) return [0, 0, 0];
  const parts = s.trim().split(/\s+/).map(parseFloat);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function parseGeometry(el: Element): URDFGeometry {
  const box = el.querySelector('box');
  if (box) return { type: 'box', size: parseXYZ(box.getAttribute('size')) };
  const cyl = el.querySelector('cylinder');
  if (cyl) return {
    type: 'cylinder',
    radius: parseFloat(cyl.getAttribute('radius') || '0.1'),
    length: parseFloat(cyl.getAttribute('length') || '0.2'),
  };
  const sph = el.querySelector('sphere');
  if (sph) return { type: 'sphere', radius: parseFloat(sph.getAttribute('radius') || '0.1') };
  const mesh = el.querySelector('mesh');
  if (mesh) {
    const filename = mesh.getAttribute('filename') || '';
    const scaleStr = mesh.getAttribute('scale');
    return { type: 'mesh', filename, scale: scaleStr ? parseXYZ(scaleStr) : undefined };
  }
  return { type: 'box', size: [0.1, 0.1, 0.1] };
}

function parseMaterial(el: Element): URDFMaterial {
  const name = el.getAttribute('name') || 'material';
  const colorEl = el.querySelector('color');
  let color: [number, number, number, number] | undefined;
  if (colorEl) {
    const rgba = colorEl.getAttribute('rgba');
    if (rgba) {
      const parts = rgba.trim().split(/\s+/).map(parseFloat);
      color = [parts[0] || 0, parts[1] || 0, parts[2] || 0, parts[3] ?? 1];
    }
  }
  const texture = el.querySelector('texture')?.getAttribute('filename') || undefined;
  return { name, color, texture };
}

// ============ Mesh 资源加载 ============

/**
 * URDF 是 Z-up 坐标系，渲染器是 Y-up。转换是绕 X 轴 -90°（正交旋转，不产生镜像）。
 * 所有位置 / 旋转 / 关节轴 / 网格顶点都必须经过同一个变换。
 */
const URDF_TO_THREE = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
const Q_URDF_TO_THREE = new THREE.Quaternion().setFromRotationMatrix(URDF_TO_THREE);
const Q_THREE_TO_URDF = Q_URDF_TO_THREE.clone().invert();

/** URDF rpy（Rz(yaw)·Ry(pitch)·Rx(roll)）→ 渲染坐标下的四元数 */
function urdfOriginQuaternion(rpy: [number, number, number]): THREE.Quaternion {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rpy[0], rpy[1], rpy[2], 'ZYX'),
  );
  return Q_URDF_TO_THREE.clone().multiply(q).multiply(Q_THREE_TO_URDF);
}

/** URDF 位置 → 渲染坐标 */
function urdfPoint(xyz: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(xyz[0], xyz[1], xyz[2]).applyMatrix4(URDF_TO_THREE);
}

/** URDF 关节轴 → 渲染坐标 */
function urdfAxis(axis: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(axis[0], axis[1], axis[2]).applyQuaternion(Q_URDF_TO_THREE).normalize();
}

/** mesh 文件名 → 已就绪的几何体（坐标已转换到本项目的 Y-up 约定） */
export type URDFMeshCache = Map<string, THREE.BufferGeometry>;

/** 解析 URDF 中的 mesh 资源地址：支持绝对 URL，其余按站点根目录解析 */
export function resolveURDFMeshUrl(filename: string): string {
  const clean = filename.replace(/^package:\/\//, '');
  if (/^(https?:|data:|blob:|\/)/.test(clean)) return clean;
  const base = (import.meta as any).env?.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}${clean}`;
}

/**
 * 预加载 URDF 引用的全部 STL 网格。
 * 失败的文件会跳过（渲染时回退为占位盒），不阻塞整机加载。
 */
export async function loadURDFMeshGeometries(
  urdf: URDFRobot,
  resolve: (filename: string) => string = resolveURDFMeshUrl,
): Promise<URDFMeshCache> {
  const cache: URDFMeshCache = new Map();
  const filenames = new Set<string>();
  urdf.links.forEach(link => {
    link.visuals.forEach(visual => {
      if (visual.geometry.type === 'mesh') {
        const geometry = visual.geometry;
        if (!geometry.glb_node) filenames.add(geometry.filename);
      }
    });
  });

  await Promise.all(Array.from(filenames).map(async filename => {
    const url = resolve(filename);
    try {
      if (!/\.stl(?:[?#].*)?$/i.test(filename)) {
        console.warn('[urdf] 暂不支持的网格格式，已跳过：', url);
        return;
      }
      const file = urdf.meshFiles?.get(filename.split(/[\\/]/).pop()!);
      const buffer = file ? await file.arrayBuffer() : await (async () => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.arrayBuffer();
      })();
      const geometry = new STLLoader().parse(buffer);
      geometry.applyMatrix4(URDF_TO_THREE);
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      cache.set(filename, geometry);
    } catch (err) {
      console.warn('[urdf] 网格加载失败，将使用占位盒：', url, err);
    }
  }));

  return cache;
}

export interface URDFVisualResources {
  meshCache: URDFMeshCache;
  glbSources: GLBVisualSourceRegistry;
}

export async function loadURDFVisualResources(urdf: URDFRobot): Promise<URDFVisualResources> {
  const [meshCache, glbSources] = await Promise.all([
    loadURDFMeshGeometries(urdf),
    loadGLBVisualSources(urdf),
  ]);
  return { meshCache, glbSources };
}

export function disposeURDFVisualResources(resources: URDFVisualResources): void {
  for (const geometry of resources.meshCache.values()) geometry.dispose();
  resources.meshCache.clear();
  disposeGLBVisualSources(resources.glbSources);
}

// ============ Three.js 构建 ============

export interface URDFRig {
  urdf: URDFRobot;
  root: THREE.Group;
  joints: Map<string, { object: THREE.Object3D; joint: URDFJoint; value: number }>;
  linkMeshes: Map<string, THREE.Object3D>;
}

/**
 * 将 URDF 机器人构建为 Three.js 对象
 */
export function buildURDFRobot(
  urdf: URDFRobot,
  meshCache?: URDFMeshCache,
  glbSources?: GLBVisualSourceRegistry,
): URDFRig {
  validateURDFMimics(urdf);
  const root = new THREE.Group();
  root.name = urdf.name;
  const joints = new Map<string, { object: THREE.Object3D; joint: URDFJoint; value: number }>();
  const linkMeshes = new Map<string, THREE.Object3D>();

  // 建立 parent → children 关系
  const childrenMap = new Map<string, string[]>(); // parent link -> joint names
  urdf.joints.forEach((joint, jName) => {
    if (!childrenMap.has(joint.parent)) childrenMap.set(joint.parent, []);
    childrenMap.get(joint.parent)!.push(jName);
  });

  // 递归构建
  const buildLink = (linkName: string, parentObj: THREE.Object3D) => {
    const link = urdf.links.get(linkName);
    if (!link) return;

    const linkGroup = new THREE.Group();
    linkGroup.name = `link_${linkName}`;
    parentObj.add(linkGroup);
    linkMeshes.set(linkName, linkGroup);

    // 视觉元素
    for (const visual of link.visuals) {
      const mesh = createVisualMesh(visual, meshCache, glbSources, linkName);
      if (mesh) linkGroup.add(mesh);
    }

    // 子关节
    const childJoints = childrenMap.get(linkName) || [];
    for (const jName of childJoints) {
      const joint = urdf.joints.get(jName);
      if (!joint) continue;

      const jointGroup = new THREE.Group();
      jointGroup.name = `joint_${jName}`;

      // 应用 origin（Z-up → Y-up 的统一变换）
      if (joint.origin) {
        jointGroup.position.copy(urdfPoint(joint.origin.xyz));
        jointGroup.quaternion.copy(urdfOriginQuaternion(joint.origin.rpy));
      }

      linkGroup.add(jointGroup);
      joints.set(jName, { object: jointGroup, joint, value: 0 });

      // 递归子 link
      buildLink(joint.child, jointGroup);
    }
  };

  buildLink(urdf.rootLink, root);
  for (const [name, entry] of joints) {
    if (!entry.joint.mimic) setURDFJointAngle({ urdf, root, joints, linkMeshes }, name, 0);
  }
  return { urdf, root, joints, linkMeshes };
}

function createVisualMesh(
  visual: URDFLink['visuals'][number],
  meshCache?: URDFMeshCache,
  glbSources?: GLBVisualSourceRegistry,
  linkName?: string,
): THREE.Object3D | null {
  const g = visual.geometry;
  if (g.type === 'mesh' && g.glb_node) {
    const source = glbSources?.get(g.filename);
    if (!source) throw new Error(`GLB 视觉源未加载：${g.filename}`);
    const object = createGLBVisualObject(source, g.glb_node, g.scale, linkName);
    if (visual.origin) {
      object.applyMatrix4(new THREE.Matrix4().compose(
        urdfPoint(visual.origin.xyz),
        urdfOriginQuaternion(visual.origin.rpy),
        new THREE.Vector3(1, 1, 1),
      ));
    }
    return object;
  }
  let geometry: THREE.BufferGeometry | null = null;

  switch (g.type) {
    case 'box':
      geometry = new THREE.BoxGeometry(g.size[0], g.size[2], g.size[1]);
      break;
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(g.radius, g.radius, g.length, 24);
      break;
    case 'sphere':
      geometry = new THREE.SphereGeometry(g.radius, 24, 24);
      break;
    case 'mesh': {
      const cached = meshCache?.get(g.filename);
      if (!cached) {
        // 网格未加载：保留占位盒，避免整机不可见
        geometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
        break;
      }
      if (g.scale) {
        geometry = cached.clone();
        geometry.applyMatrix4(new THREE.Matrix4().makeScale(
          g.scale[0], g.scale[2], g.scale[1],
        ));
      } else {
        geometry = cached;
      }
      break;
    }
  }

  if (!geometry) return null;

  let color = 0x4a4a7e;
  if (visual.material?.color) {
    const c = visual.material.color;
    color = new THREE.Color(c[0], c[1], c[2]).getHex();
  }

  const material = new THREE.MeshStandardMaterial({
    color,
    metalness: 0.4,
    roughness: 0.5,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  // 应用 origin
  if (visual.origin) {
    mesh.position.copy(urdfPoint(visual.origin.xyz));
    mesh.quaternion.copy(urdfOriginQuaternion(visual.origin.rpy));
  }

  return mesh;
}

function applyURDFJointValue(entry: NonNullable<ReturnType<URDFRig['joints']['get']>>, angle: number) {
  const joint = entry.joint;
  const obj = entry.object;
  if (joint.type === 'fixed') return;

  const axisVec = urdfAxis(joint.axis || [1, 0, 0]);
  if (joint.type === 'revolute' || joint.type === 'continuous') {
    const originQuat = joint.origin
      ? urdfOriginQuaternion(joint.origin.rpy)
      : new THREE.Quaternion();
    const jointQuat = new THREE.Quaternion().setFromAxisAngle(axisVec, angle);
    obj.quaternion.copy(originQuat).multiply(jointQuat);
  } else if (joint.type === 'prismatic') {
    const base = joint.origin ? urdfPoint(joint.origin.xyz) : new THREE.Vector3();
    if (joint.origin) axisVec.applyQuaternion(urdfOriginQuaternion(joint.origin.rpy));
    obj.position.copy(base).addScaledVector(axisVec, angle);
  }
}

/**
 * 设置独立关节位置（旋转为弧度，平移为米）；mimic 从动关节由驱动器递归派生。
 */
export function setURDFJointAngle(rig: URDFRig, jointName: string, angle: number) {
  const entry = rig.joints.get(jointName);
  if (!entry || entry.joint.mimic || !Number.isFinite(angle)) return;

  const derived: Array<[NonNullable<ReturnType<URDFRig['joints']['get']>>, number]> = [];
  const derivedValues = new Map<string, number>([[jointName, angle]]);
  const visited = new Set<string>([jointName]);
  const pending = [jointName];
  while (pending.length) {
    const driverName = pending.shift()!;
    const driverValue = derivedValues.get(driverName)!;
    for (const [name, candidate] of rig.joints) {
      if (candidate.joint.mimic?.joint !== driverName || visited.has(name)) continue;
      const value = candidate.joint.mimic.multiplier * driverValue + candidate.joint.mimic.offset;
      if (!Number.isFinite(value)) {
        throw new Error(`关节 ${name} 的 mimic 派生值必须是有限数`);
      }
      derived.push([candidate, value]);
      derivedValues.set(name, value);
      visited.add(name);
      pending.push(name);
    }
  }

  applyURDFJointValue(entry, angle);
  entry.value = angle;
  for (const [candidate, value] of derived) {
    applyURDFJointValue(candidate, value);
    candidate.value = value;
  }
}

/**
 * 生成示例 URDF（6轴机械臂）用于测试
 */
/**
 * 渲染放置约定：水平居中、垂直落地（零姿态包围盒）。
 * 交换格式里的相机是 spec 坐标；Web 显示与 Blender 渲染都在此放置后的坐标系里看相机。
 */
export function computeURDFPlacement(rig: URDFRig): [number, number, number] {
  rig.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rig.root);
  const center = box.getCenter(new THREE.Vector3());
  return [-center.x, -box.min.y, -center.z];
}

export function generateSampleURDF(): string {
  // 各连杆惯量参数按均质圆柱解析惯量估算（密度 ~2700 kg/m³ 铝）
  return `<?xml version="1.0"?>
<robot name="sample_arm">
  <material name="base_color"><color rgba="0.16 0.16 0.24 1"/></material>
  <material name="link_color"><color rgba="0.29 0.29 0.49 1"/></material>
  <material name="joint_color"><color rgba="0.10 0.10 0.18 1"/></material>

  <link name="base_link">
    <visual>
      <geometry><cylinder radius="0.12" length="0.1"/></geometry>
      <material name="base_color"/>
    </visual>
    <inertial>
      <origin xyz="0 0 0" rpy="0 0 0"/>
      <mass value="2.35"/>
      <inertia ixx="0.011" ixy="0" ixz="0" iyy="0.011" iyz="0" izz="0.017"/>
    </inertial>
  </link>

  <joint name="joint_1" type="revolute">
    <parent link="base_link"/>
    <child link="link_1"/>
    <origin xyz="0 0 0.05" rpy="0 0 0"/>
    <axis xyz="0 0 1"/>
    <limit lower="-3.14" upper="3.14" effort="100" velocity="1.0"/>
    <dynamics damping="0.12" friction="0.05"/>
  </joint>

  <link name="link_1">
    <visual>
      <geometry><cylinder radius="0.04" length="0.28"/></geometry>
      <material name="link_color"/>
    </visual>
    <inertial>
      <origin xyz="0 0 0.14" rpy="0 0 0"/>
      <mass value="0.95"/>
      <inertia ixx="0.0063" ixy="0" ixz="0" iyy="0.0063" iyz="0" izz="0.00057"/>
    </inertial>
  </link>

  <joint name="joint_2" type="revolute">
    <parent link="link_1"/>
    <child link="link_2"/>
    <origin xyz="0 0 0.28" rpy="0 1.5708 0"/>
    <axis xyz="0 1 0"/>
    <limit lower="-2.09" upper="2.09" effort="100" velocity="1.0"/>
    <dynamics damping="0.10" friction="0.04"/>
  </joint>

  <link name="link_2">
    <visual>
      <geometry><cylinder radius="0.035" length="0.26"/></geometry>
      <material name="link_color"/>
    </visual>
    <inertial>
      <origin xyz="0 0 0.13" rpy="0 0 0"/>
      <mass value="0.72"/>
      <inertia ixx="0.0044" ixy="0" ixz="0" iyy="0.0044" iyz="0" izz="0.00035"/>
    </inertial>
  </link>

  <joint name="joint_3" type="revolute">
    <parent link="link_2"/>
    <child link="link_3"/>
    <origin xyz="0 0 0.26" rpy="0 1.5708 0"/>
    <axis xyz="0 1 0"/>
    <limit lower="-2.62" upper="2.62" effort="100" velocity="1.0"/>
    <dynamics damping="0.08" friction="0.03"/>
  </joint>

  <link name="link_3">
    <visual>
      <geometry><cylinder radius="0.03" length="0.24"/></geometry>
      <material name="link_color"/>
    </visual>
    <inertial>
      <origin xyz="0 0 0.12" rpy="0 0 0"/>
      <mass value="0.46"/>
      <inertia ixx="0.0023" ixy="0" ixz="0" iyy="0.0023" iyz="0" izz="0.00021"/>
    </inertial>
  </link>

  <joint name="joint_4" type="revolute">
    <parent link="link_3"/>
    <child link="link_4"/>
    <origin xyz="0 0 0.24" rpy="0 -1.5708 0"/>
    <axis xyz="0 1 0"/>
    <limit lower="-3.14" upper="3.14" effort="100" velocity="1.0"/>
    <dynamics damping="0.06" friction="0.02"/>
  </joint>

  <link name="link_4">
    <visual>
      <geometry><cylinder radius="0.025" length="0.12"/></geometry>
      <material name="link_color"/>
    </visual>
    <inertial>
      <origin xyz="0 0 0.06" rpy="0 0 0"/>
      <mass value="0.18"/>
      <inertia ixx="0.00046" ixy="0" ixz="0" iyy="0.00046" iyz="0" izz="0.000056"/>
    </inertial>
  </link>

  <joint name="joint_5" type="revolute">
    <parent link="link_4"/>
    <child link="link_5"/>
    <origin xyz="0 0 0.12" rpy="0 1.5708 0"/>
    <axis xyz="0 1 0"/>
    <limit lower="-2.09" upper="2.09" effort="100" velocity="1.0"/>
    <dynamics damping="0.05" friction="0.02"/>
  </joint>

  <link name="link_5">
    <visual>
      <geometry><sphere radius="0.03"/></geometry>
      <material name="joint_color"/>
    </visual>
    <inertial>
      <origin xyz="0 0 0" rpy="0 0 0"/>
      <mass value="0.08"/>
      <inertia ixx="0.000029" ixy="0" ixz="0" iyy="0.000029" iyz="0" izz="0.000029"/>
    </inertial>
  </link>

  <joint name="joint_6" type="revolute">
    <parent link="link_5"/>
    <child link="end_effector"/>
    <origin xyz="0 0 0.03" rpy="0 0 0"/>
    <axis xyz="0 0 1"/>
    <limit lower="-6.28" upper="6.28" effort="50" velocity="1.5"/>
    <dynamics damping="0.03" friction="0.01"/>
  </joint>

  <link name="end_effector">
    <visual>
      <geometry><box size="0.04 0.015 0.04"/></geometry>
      <material name="link_color"/>
    </visual>
    <inertial>
      <origin xyz="0 0 0" rpy="0 0 0"/>
      <mass value="0.05"/>
      <inertia ixx="0.000011" ixy="0" ixz="0" iyy="0.000017" iyz="0" izz="0.000011"/>
    </inertial>
  </link>
</robot>`;
}

// ===== 外部铰接资产导入（GLB / URDream HERON 约定） =====
//
// 目标：把一份公开的铰接 GLB 归一化成 RoboMo 能验收的运动学 rig，
// 记录每个字段的来源，并把缺失的物理字段显式保留为「缺失」而不是 0。
//
// 已实测的资产约定（t0059 储物柜 / t0195 烤箱）：
//   - 节点空间是 Z-up 公制（柜体 mesh AABB = 0.589 × 0.285 × 1.003 m，
//     最大跨度在第三轴，抽屉沿第三轴分层）。glTF 规范默认 Y-up，
//     但这批资产是在 Z-up 下导出的，因此不做 Y-up → Z-up 旋转。
//   - 每个刚体是 `link__<name>` 容器；枢轴在 `joint_frame__<joint>` 的
//     translation 上，运动量在子节点 `joint_motion__<joint>` 的 extras 上：
//     { joint_name, joint_type, joint_axis, joint_lower, joint_upper }。
//   - `visual__<name>` 是枢轴的反向偏移，网格节点挂在它下面。
//
// 关节约定与 URDF 一致：parent_from_child = origin × motion(q)，
// motion 在关节自身坐标系内作用（prismatic 沿 axis 平移、revolute 绕 axis 旋转）。

import * as THREE from 'three';
import type { AgentSceneSpec } from './agent-scenespec';
import type { PhysicsIR, PropertySource } from './physics-ir';
import { evaluatePhysicsLevel } from './physics-ir';

type Vec3 = [number, number, number];

export const ROS_COORDINATE_SYSTEM = 'ros_rep_103_x_forward_y_left_z_up';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;

export type ArticulatedJointType = 'fixed' | 'revolute' | 'continuous' | 'prismatic';

export interface ArticulatedGLBNode {
  name?: string;
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  mesh?: number;
  children?: number[];
  extras?: Record<string, unknown> | null;
}

export interface ArticulatedGLTF {
  asset?: { version?: string; generator?: string };
  scene?: number;
  scenes?: Array<{ name?: string; nodes?: number[] }>;
  nodes?: ArticulatedGLBNode[];
  meshes?: Array<{ name?: string; primitives?: Array<{ attributes?: Record<string, number> }> }>;
  accessors?: Array<{ min?: number[]; max?: number[]; count?: number; type?: string } | null>;
  materials?: Array<{ name?: string }>;
}

/** GLB 容器头（12 字节）+ JSON chunk。浮点数据（BIN chunk）本模块不读。 */
export interface ParsedGLB {
  gltf: ArticulatedGLTF;
  jsonBytes: number;
  binBytes: number;
}

export function parseArticulatedGLB(buffer: ArrayBuffer): ParsedGLB {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20) throw new Error('GLB 文件过短，缺少容器头');
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) throw new Error(`不是 GLB 容器（magic=0x${magic.toString(16)}）`);
  const version = view.getUint32(4, true);
  if (version !== 2) throw new Error(`不支持的 GLB 版本 ${version}`);
  const total = view.getUint32(8, true);
  if (total > buffer.byteLength) throw new Error('GLB 头部长度超过实际字节数');

  let offset = 12;
  let gltf: ArticulatedGLTF | null = null;
  let jsonBytes = 0;
  let binBytes = 0;
  while (offset + 8 <= total) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLength > total) throw new Error('GLB chunk 越界');
    if (chunkType === CHUNK_JSON) {
      const text = new TextDecoder('utf-8').decode(new Uint8Array(buffer, offset, chunkLength));
      try {
        gltf = JSON.parse(text) as ArticulatedGLTF;
      } catch (error) {
        throw new Error(`GLB JSON chunk 解析失败：${(error as Error).message}`);
      }
      jsonBytes = chunkLength;
    } else {
      binBytes += chunkLength;
    }
    offset += chunkLength;
  }
  if (!gltf) throw new Error('GLB 缺少 JSON chunk');
  return { gltf, jsonBytes, binBytes };
}

export interface AssetAABB {
  min: Vec3;
  max: Vec3;
}

export interface AssetGeometryRef {
  /** 挂载网格的节点名（`visual__*` 下的 mesh 节点） */
  node_name: string;
  mesh_index: number;
  /** link 局部坐标系下的轴对齐包围盒；accessor 缺 min/max 时为 null */
  aabb: AssetAABB | null;
}

export interface ArticulatedLink {
  name: string;
  parent_joint: string | null;
  geometries: AssetGeometryRef[];
  aabb: AssetAABB | null;
}

export interface ArticulatedJoint {
  name: string;
  type: ArticulatedJointType;
  parent: string;
  child: string;
  origin: { xyz_m: Vec3; rpy_rad: Vec3 };
  axis: Vec3;
  limit: { lower: number | null; upper: number | null } | null;
  frame_node: string;
  motion_node: string;
}

export interface ArticulatedRigReport {
  /** 长度单位是推断值：glTF 没有单位语义，这里按公制验收 */
  length_unit_inference: string;
  angle_unit: 'rad';
  joint_count: number;
  movable_joint_count: number;
  fixed_joint_count: number;
  /** 资产里没有声明、必须在下游显式补齐的物理字段 */
  missing_physics_fields: string[];
  /** 节点图里被发现但未参与 rig 的命名（保留可见性，不静默丢弃） */
  ignored_nodes: string[];
  warnings: string[];
}

export interface ArticulatedRig {
  asset_id: string;
  name: string;
  source_uri: string;
  source_sha256: string;
  coordinate_system: typeof ROS_COORDINATE_SYSTEM;
  length_unit: 'm';
  angle_unit: 'rad';
  root_link_names: string[];
  links: ArticulatedLink[];
  joints: ArticulatedJoint[];
  report: ArticulatedRigReport;
}

export interface ArticulatedImportOptions {
  asset_id?: string;
  source_uri?: string;
  source_sha256?: string;
}

const LINK_PREFIX = 'link__';
const FRAME_PREFIX = 'joint_frame__';
const MOTION_PREFIX = 'joint_motion__';

function vec3(value: number[] | undefined, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (!value) return fallback;
  if (value.length < 3) throw new Error(`向量维度不足：${JSON.stringify(value)}`);
  const out: Vec3 = [value[0], value[1], value[2]];
  if (!out.every(Number.isFinite)) throw new Error(`向量包含非有限值：${JSON.stringify(value)}`);
  return out;
}

/** 四元数 → URDF 的 rpy（R = Rz(yaw)·Ry(pitch)·Rx(roll)）。 */
function quaternionToRpy(quaternion: number[] | undefined): Vec3 {
  if (!quaternion) return [0, 0, 0];
  const [x, y, z, w] = quaternion;
  if (![x, y, z, w].every(Number.isFinite)) throw new Error('四元数包含非有限值');
  const sinPitch = THREE.MathUtils.clamp(2 * (w * y - z * x), -1, 1);
  return [
    Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
    Math.asin(sinPitch),
    Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)),
  ];
}

function nodeMatrix(node: ArticulatedGLBNode): THREE.Matrix4 {
  const position = new THREE.Vector3(...vec3(node.translation));
  const quaternion = node.rotation
    ? new THREE.Quaternion(node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3]).normalize()
    : new THREE.Quaternion();
  const scale = new THREE.Vector3(...vec3(node.scale, [1, 1, 1]));
  return new THREE.Matrix4().compose(position, quaternion, scale);
}

function aabbCorners(box: AssetAABB): THREE.Vector3[] {
  const corners: THREE.Vector3[] = [];
  for (let index = 0; index < 8; index++) {
    corners.push(new THREE.Vector3(
      index & 1 ? box.max[0] : box.min[0],
      index & 2 ? box.max[1] : box.min[1],
      index & 4 ? box.max[2] : box.min[2],
    ));
  }
  return corners;
}

function unionAABB(boxes: AssetAABB[]): AssetAABB | null {
  if (boxes.length === 0) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const box of boxes) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], box.min[axis]);
      max[axis] = Math.max(max[axis], box.max[axis]);
    }
  }
  return { min, max };
}

/**
 * 把一份已解析的 glTF 场景图归一化成铰接 rig。
 *
 * 只接受单一根、`link__` / `joint_frame__` / `joint_motion__` 命名完整的资产：
 * 任何无法无歧义映射的节点图都会直接报错，而不是猜一个结构。
 */
export function extractArticulatedRig(
  gltf: ArticulatedGLTF,
  options: ArticulatedImportOptions = {},
): ArticulatedRig {
  const nodes = gltf.nodes ?? [];
  if (nodes.length === 0) throw new Error('glTF 没有节点，无法提取铰接结构');

  const parentOf = new Map<number, number>();
  nodes.forEach((node, index) => {
    for (const child of node.children ?? []) {
      if (parentOf.has(child)) throw new Error(`节点 ${child} 有多个父节点`);
      parentOf.set(child, index);
    }
  });

  const sceneRoots = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? [];
  const roots = sceneRoots.length ? sceneRoots : nodes
    .map((_, index) => index)
    .filter(index => !parentOf.has(index));
  if (roots.length === 0) throw new Error('glTF 场景没有根节点');

  const linkNodeByName = new Map<string, number>();
  const frameNodeByName = new Map<string, number>();
  const motionNodeByName = new Map<string, number>();
  const ignored: string[] = [];
  const warnings: string[] = [];

  nodes.forEach((node, index) => {
    const name = node.name ?? '';
    if (name.startsWith(LINK_PREFIX)) {
      const linkName = name.slice(LINK_PREFIX.length);
      if (linkNodeByName.has(linkName)) throw new Error(`连杆重名：${linkName}`);
      linkNodeByName.set(linkName, index);
    } else if (name.startsWith(FRAME_PREFIX)) {
      frameNodeByName.set(name.slice(FRAME_PREFIX.length), index);
    } else if (name.startsWith(MOTION_PREFIX)) {
      motionNodeByName.set(name.slice(MOTION_PREFIX.length), index);
    } else if (name.startsWith('visual__')) {
      // 视觉偏移节点，属于其所在 link，不需要单独登记
    } else if (!name.endsWith('_Articulated_Asset') && name !== '') {
      ignored.push(name);
    }
  });
  if (linkNodeByName.size === 0) throw new Error('glTF 里没有 `link__` 节点，不支持该资产');
  for (const jointName of motionNodeByName.keys()) {
    if (!frameNodeByName.has(jointName)) {
      throw new Error(`关节 ${jointName} 缺少 joint_frame__ 节点`);
    }
  }

  const nearestLinkAncestor = (index: number): string | null => {
    let cursor = parentOf.get(index);
    while (cursor !== undefined) {
      const name = nodes[cursor].name ?? '';
      if (name.startsWith(LINK_PREFIX)) return name.slice(LINK_PREFIX.length);
      cursor = parentOf.get(cursor);
    }
    return null;
  };

  const nearestLinkDescendant = (index: number): string | null => {
    const pending = [...(nodes[index].children ?? [])];
    while (pending.length) {
      const current = pending.shift()!;
      const name = nodes[current].name ?? '';
      if (name.startsWith(LINK_PREFIX)) return name.slice(LINK_PREFIX.length);
      pending.push(...(nodes[current].children ?? []));
    }
    return null;
  };

  /** 从 link 节点到网格节点的累计变换，用来把 accessor 包围盒搬到 link 局部系。 */
  const linkLocalBox = (linkIndex: number, meshIndex: number): AssetAABB | null => {
    const chain: number[] = [];
    let cursor: number | undefined = meshIndex;
    const guard = new Set<number>();
    while (cursor !== undefined && cursor !== linkIndex) {
      if (guard.has(cursor)) throw new Error('节点图存在环');
      guard.add(cursor);
      chain.unshift(cursor);
      cursor = parentOf.get(cursor);
    }
    if (cursor !== linkIndex) return null;
    const matrix = new THREE.Matrix4();
    for (const nodeIndex of chain) matrix.multiply(nodeMatrix(nodes[nodeIndex]));

    const primitives = nodes[meshIndex].mesh !== undefined
      ? gltf.meshes?.[nodes[meshIndex].mesh!]?.primitives ?? []
      : [];
    // 多 primitive 网格必须取全部 POSITION 的并集：HERON 烤箱 carcass 有 5 个
    // primitive，只读 primitives[0] 会让代理盒漏掉大半几何。
    const localBoxes: AssetAABB[] = [];
    for (const primitive of primitives) {
      const accessorIndex = primitive?.attributes?.POSITION;
      if (accessorIndex === undefined) continue;
      const accessor = gltf.accessors?.[accessorIndex];
      if (!accessor?.min || !accessor.max) {
        warnings.push(`网格节点 ${nodes[meshIndex].name ?? meshIndex} 的 POSITION 缺少 min/max，跳过部分包围盒`);
        continue;
      }
      localBoxes.push({ min: vec3(accessor.min), max: vec3(accessor.max) });
    }
    const local = unionAABB(localBoxes);
    if (!local) return null;
    const transformed = aabbCorners(local).map(corner => corner.applyMatrix4(matrix));
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const corner of transformed) {
      min[0] = Math.min(min[0], corner.x); max[0] = Math.max(max[0], corner.x);
      min[1] = Math.min(min[1], corner.y); max[1] = Math.max(max[1], corner.y);
      min[2] = Math.min(min[2], corner.z); max[2] = Math.max(max[2], corner.z);
    }
    return { min, max };
  };

  const links: ArticulatedLink[] = [];
  for (const [linkName, linkIndex] of linkNodeByName) {
    const geometries: AssetGeometryRef[] = [];
    const pending = [...(nodes[linkIndex].children ?? [])];
    const guard = new Set<number>();
    while (pending.length) {
      const current = pending.shift()!;
      if (guard.has(current)) throw new Error('节点图存在环');
      guard.add(current);
      const node = nodes[current];
      if (node.name?.startsWith(LINK_PREFIX)) continue; // 子连杆由它自己的 joint 处理
      if (node.mesh !== undefined) {
        const aabb = linkLocalBox(linkIndex, current);
        if (aabb) {
          const scale = node.scale;
          if (scale && (Math.abs(scale[0] - 1) > 1e-9 || Math.abs(scale[1] - 1) > 1e-9 || Math.abs(scale[2] - 1) > 1e-9)) {
            warnings.push(`网格节点 ${node.name ?? current} 带缩放，包围盒按缩放后结果记录`);
          }
        }
        geometries.push({ node_name: node.name ?? `node_${current}`, mesh_index: node.mesh, aabb });
      }
      pending.push(...(node.children ?? []));
    }
    links.push({
      name: linkName,
      parent_joint: null,
      geometries,
      aabb: unionAABB(geometries.map(geometry => geometry.aabb).filter((box): box is AssetAABB => !!box)),
    });
  }
  links.sort((a, b) => a.name.localeCompare(b.name));

  const joints: ArticulatedJoint[] = [];
  const jointNames = new Set<string>();
  for (const [jointName, frameIndex] of frameNodeByName) {
    const motionIndex = motionNodeByName.get(jointName);
    if (motionIndex === undefined) throw new Error(`关节 ${jointName} 缺少 joint_motion__ 节点`);
    if (parentOf.get(motionIndex) !== frameIndex) {
      throw new Error(`关节 ${jointName} 的 joint_motion__ 不在 joint_frame__ 之下`);
    }
    const frameNode = nodes[frameIndex];
    const motionNode = nodes[motionIndex];
    const extras = motionNode.extras ?? {};
    const declaredName = typeof extras.joint_name === 'string' ? extras.joint_name : undefined;
    if (declaredName && declaredName !== jointName) {
      throw new Error(`关节 ${jointName} 的 extras.joint_name 是 ${declaredName}，命名不一致`);
    }
    const rawType = typeof extras.joint_type === 'string' ? extras.joint_type : '';
    if (!['fixed', 'revolute', 'continuous', 'prismatic'].includes(rawType)) {
      throw new Error(`关节 ${jointName} 的类型 ${rawType || '(缺失)'} 不受支持`);
    }
    const jointType = rawType as ArticulatedJointType;

    const parentLink = nearestLinkAncestor(frameIndex);
    const childLink = nearestLinkDescendant(motionIndex);
    if (!parentLink || !childLink) {
      throw new Error(`关节 ${jointName} 无法确定父/子连杆`);
    }
    if (jointNames.has(jointName)) throw new Error(`关节重名：${jointName}`);
    jointNames.add(jointName);

    const rawAxis = extras.joint_axis;
    if (!Array.isArray(rawAxis)) throw new Error(`关节 ${jointName} 缺少 joint_axis`);
    const axis = vec3(rawAxis as number[]);
    const axisLength = Math.hypot(axis[0], axis[1], axis[2]);
    if (axisLength <= 1e-12) throw new Error(`关节 ${jointName} 的轴为零向量`);
    const unitAxis: Vec3 = [axis[0] / axisLength, axis[1] / axisLength, axis[2] / axisLength];
    if (Math.abs(axisLength - 1) > 1e-6) warnings.push(`关节 ${jointName} 的轴未归一化（|axis|=${axisLength.toFixed(6)}）`);

    const lower = typeof extras.joint_lower === 'number' ? extras.joint_lower : null;
    const upper = typeof extras.joint_upper === 'number' ? extras.joint_upper : null;
    if (jointType !== 'fixed' && (lower === null || upper === null)) {
      throw new Error(`关节 ${jointName}（${jointType}）缺少限位`);
    }
    if (lower !== null && upper !== null && lower > upper) {
      throw new Error(`关节 ${jointName} 的限位下界大于上界`);
    }
    if (jointType === 'fixed' && lower !== null && upper !== null) {
      warnings.push(`固定关节 ${jointName} 声明了 ±π 限位（生成器默认值），已忽略`);
    }
    if (motionNode.translation || motionNode.rotation || motionNode.scale) {
      warnings.push(`关节 ${jointName} 的 joint_motion__ 带初始变换，motion 只取 extras 的轴与 q`);
    }

    joints.push({
      name: jointName,
      type: jointType,
      parent: parentLink,
      child: childLink,
      origin: {
        xyz_m: vec3(frameNode.translation),
        rpy_rad: quaternionToRpy(frameNode.rotation),
      },
      axis: unitAxis,
      limit: jointType === 'fixed' ? null : { lower, upper },
      frame_node: frameNode.name ?? `${FRAME_PREFIX}${jointName}`,
      motion_node: motionNode.name ?? `${MOTION_PREFIX}${jointName}`,
    });
  }
  joints.sort((a, b) => a.name.localeCompare(b.name));

  const childLinks = new Map<string, string>();
  for (const joint of joints) {
    if (childLinks.has(joint.child)) throw new Error(`连杆 ${joint.child} 有多个父关节`);
    childLinks.set(joint.child, joint.name);
  }
  const rootLinkNames = links.map(link => link.name).filter(name => !childLinks.has(name));
  if (rootLinkNames.length !== 1) {
    throw new Error(`资产必须只有一个根连杆，实际 ${rootLinkNames.length} 个：${rootLinkNames.join(', ')}`);
  }
  for (const link of links) link.parent_joint = childLinks.get(link.name) ?? null;

  // 可达性：从根沿关节走一遍，必须覆盖全部连杆且无重复（= 无环）
  const childrenByLink = new Map<string, string[]>();
  for (const joint of joints) {
    const list = childrenByLink.get(joint.parent) ?? [];
    list.push(joint.child);
    childrenByLink.set(joint.parent, list);
  }
  const visited = new Set<string>();
  const pendingLinks = [rootLinkNames[0]];
  while (pendingLinks.length) {
    const current = pendingLinks.pop()!;
    if (visited.has(current)) throw new Error(`连杆 ${current} 在层级中出现两次（存在环）`);
    visited.add(current);
    pendingLinks.push(...(childrenByLink.get(current) ?? []));
  }
  const unreachable = links.map(link => link.name).filter(name => !visited.has(name));
  if (unreachable.length) throw new Error(`连杆不可达：${unreachable.join(', ')}`);

  const sizes = links.map(link => link.aabb).filter((box): box is AssetAABB => !!box)
    .map(box => Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]));
  const maxExtent = sizes.length ? Math.max(...sizes) : 0;

  return {
    asset_id: options.asset_id ?? 'articulated-glb',
    name: rootLinkNames[0],
    source_uri: options.source_uri ?? '',
    source_sha256: options.source_sha256 ?? '',
    coordinate_system: ROS_COORDINATE_SYSTEM,
    length_unit: 'm',
    angle_unit: 'rad',
    root_link_names: rootLinkNames,
    links,
    joints,
    report: {
      length_unit_inference: `按公制验收：最大连杆跨度 ${maxExtent.toFixed(3)} m，与家具实际尺寸量级一致`,
      angle_unit: 'rad',
      joint_count: joints.length,
      movable_joint_count: joints.filter(joint => joint.type !== 'fixed').length,
      fixed_joint_count: joints.filter(joint => joint.type === 'fixed').length,
      missing_physics_fields: ['mass', 'inertia', 'centerOfMass', 'jointEffortLimit', 'jointVelocityLimit'],
      ignored_nodes: ignored,
      warnings,
    },
  };
}

const SOURCE_ASSET: PropertySource = 'asset';

/**
 * 导出 SceneSpec 的 `rig` 段（ROS REP-103、米、弧度）。
 * 可视与碰撞几何都用连杆包围盒代理：GLB 的网格内嵌在容器里，
 * 不在这里伪造外部 mesh URI；几何精度标记在 PhysicsIR 的 isProxy 上。
 */
export function toSceneSpecRig(rig: ArticulatedRig): AgentSceneSpec['rig'] {
  return {
    coordinate_system: ROS_COORDINATE_SYSTEM,
    root_link_names: [...rig.root_link_names],
    links: rig.links.map(link => {
      const box = link.aabb;
      const geometry = box ? [{
        kind: 'box' as const,
        name: `${link.name}_aabb`,
        origin: {
          xyz_m: [
            (box.min[0] + box.max[0]) / 2,
            (box.min[1] + box.max[1]) / 2,
            (box.min[2] + box.max[2]) / 2,
          ] as Vec3,
          rpy_rad: [0, 0, 0] as Vec3,
        },
        mesh_scale: [1, 1, 1] as Vec3,
        box_size_m: [
          box.max[0] - box.min[0],
          box.max[1] - box.min[1],
          box.max[2] - box.min[2],
        ] as Vec3,
      }] : [];
      return { name: link.name, visuals: geometry, collisions: geometry };
    }),
    joints: rig.joints.map(joint => ({
      name: joint.name,
      parent: joint.parent,
      child: joint.child,
      axis: [...joint.axis] as Vec3,
      joint_type: joint.type,
      origin: { xyz_m: [...joint.origin.xyz_m] as Vec3, rpy_rad: [...joint.origin.rpy_rad] as Vec3 },
      limit: joint.limit
        ? { lower: joint.limit.lower, upper: joint.limit.upper }
        : undefined,
    })),
  };
}

/**
 * 保真版 rig：visuals 改为直接引用 GLB 里的具名网格节点，碰撞仍用 AABB 盒。
 *
 * `name` 用 `glb:<node>#<index>` 携带节点名（Python VisualGeometry 不允许额外字段），
 * Blender 编译器据此从一次性导入的 GLB 中取对应网格；Web 侧仍会因为没有 STL
 * 而回退占位盒，运动学/质检走既有路径。
 */
export function toSceneSpecRigWithGLBMeshes(
  rig: ArticulatedRig,
  glbUri: string,
): AgentSceneSpec['rig'] {
  const base = toSceneSpecRig(rig);
  return {
    ...base,
    links: base.links.map((link, index) => {
      const source = rig.links[index];
      const visuals = source.geometries.map((geometry, geometryIndex) => ({
        kind: 'mesh' as const,
        name: `glb:${geometry.node_name}#${geometryIndex}`,
        origin: { xyz_m: [0, 0, 0] as Vec3, rpy_rad: [0, 0, 0] as Vec3 },
        mesh_uri: glbUri,
        mesh_scale: [1, 1, 1] as Vec3,
      }));
      return {
        ...link,
        visuals: visuals.length ? visuals : link.visuals,
      };
    }),
  };
}

/**
 * 写入 PhysicsIR：能从资产里读到的字段标 `asset`，
 * 读不到的显式列进 `missingFields`，值保留 0 但绝不当成实测。
 */
export function toPhysicsIR(rig: ArticulatedRig): PhysicsIR {
  const physics: PhysicsIR = {
    version: '1.0',
    level: 0,
    links: {},
    joints: {},
    simulator: { engine: 'builtin', gravity: [0, -9.81, 0], timestep: 1 / 60, isRunning: false },
  };

  for (const link of rig.links) {
    const box = link.aabb;
    const colliders = box ? [{
      id: `${link.name}_aabb`,
      shape: 'box' as const,
      position: [
        (box.min[0] + box.max[0]) / 2,
        (box.min[1] + box.max[1]) / 2,
        (box.min[2] + box.max[2]) / 2,
      ] as [number, number, number],
      rotation: [0, 0, 0, 1] as [number, number, number, number],
      size: [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]] as Vec3,
      source: SOURCE_ASSET,
      isProxy: true,
    }] : [];
    physics.links[link.name] = {
      id: link.name,
      name: link.name,
      mass: { value: 0, source: 'default' },
      centerOfMass: { value: [0, 0, 0], source: 'default' },
      inertia: { value: { ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, source: 'default' },
      colliders,
      material: { value: 'aluminum', source: 'default' },
      missingFields: ['mass', 'centerOfMass', 'inertia'].concat(colliders.length ? [] : ['colliders']),
    };
  }

  for (const joint of rig.joints) {
    const missing = ['velocity', 'velocityLimit', 'torqueLimit', 'damping', 'friction'];
    // fixed 关节的真实行程就是 0：写成 0–0 而不是留空，
    // 否则「可选关节都有限位」的运动学判定会被一个固定件拖成几何级。
    const bounds = joint.limit
      ? { lower: joint.limit.lower as number, upper: joint.limit.upper as number }
      : { lower: 0, upper: 0 };
    physics.joints[joint.name] = {
      id: joint.name,
      name: joint.name,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
      lowerLimit: { value: bounds.lower, source: SOURCE_ASSET },
      upperLimit: { value: bounds.upper, source: SOURCE_ASSET },
      missingFields: missing,
    };
  }

  physics.level = evaluatePhysicsLevel(physics);
  return physics;
}

// ============================================================
// Three.js 侧：节点树与位姿施加
// ============================================================

/**
 * 用 rig 建一棵和 GLB 同名同结构的节点树（Z-up 原始坐标）。
 * 真实资产可以直接用 GLB 场景树（同名节点），这个构造器用于无文件回归测试
 * 和没有 GLB 时的占位预览。
 */
export function buildArticulatedRigNodes(rig: ArticulatedRig): THREE.Group {
  const root = new THREE.Group();
  root.name = rig.asset_id;
  const linkGroups = new Map<string, THREE.Group>();
  for (const link of rig.links) {
    const group = new THREE.Group();
    group.name = `${LINK_PREFIX}${link.name}`;
    linkGroups.set(link.name, group);
  }
  for (const link of rig.links) {
    const group = linkGroups.get(link.name)!;
    const parentJoint = link.parent_joint ? rig.joints.find(joint => joint.name === link.parent_joint) : undefined;
    if (parentJoint) {
      const frame = new THREE.Group();
      frame.name = parentJoint.frame_node;
      frame.position.set(...parentJoint.origin.xyz_m);
      frame.quaternion.setFromEuler(new THREE.Euler(
        parentJoint.origin.rpy_rad[0], parentJoint.origin.rpy_rad[1], parentJoint.origin.rpy_rad[2], 'ZYX',
      ));
      const motion = new THREE.Group();
      motion.name = parentJoint.motion_node;
      frame.add(motion);
      motion.add(group);
      linkGroups.get(parentJoint.parent)!.add(frame);
    } else {
      root.add(group);
    }
  }
  return root;
}

/**
 * 把关节值写进 `joint_motion__*` 节点：parent_from_child = origin × motion(q)。
 * origin 已经在 `joint_frame__*` 节点上，这里只写 motion 部分。
 */
export function applyArticulatedJointPose(
  root: THREE.Object3D,
  rig: ArticulatedRig,
  values: Record<string, number>,
): { applied: string[]; skipped: string[] } {
  root.updateMatrixWorld(true);
  const applied: string[] = [];
  const skipped: string[] = [];
  for (const joint of rig.joints) {
    const motion = root.getObjectByName(joint.motion_node);
    if (!motion) {
      skipped.push(joint.name);
      continue;
    }
    const raw = values[joint.name];
    const value = raw === undefined ? 0 : raw;
    if (!Number.isFinite(value)) throw new Error(`关节 ${joint.name} 的位置不是有限值`);
    const axis = new THREE.Vector3(...joint.axis);
    if (joint.type === 'prismatic') {
      motion.position.copy(axis).multiplyScalar(value);
      motion.quaternion.identity();
    } else if (joint.type === 'revolute' || joint.type === 'continuous') {
      motion.position.set(0, 0, 0);
      motion.quaternion.setFromAxisAngle(axis, value);
    } else {
      motion.position.set(0, 0, 0);
      motion.quaternion.identity();
    }
    applied.push(joint.name);
  }
  root.updateMatrixWorld(true);
  return { applied, skipped };
}

/** 取某个连杆的世界矩阵（ROS/Z-up 坐标，未施加渲染器旋转）。 */
export function linkWorldMatrix(root: THREE.Object3D, linkName: string): THREE.Matrix4 {
  const node = root.getObjectByName(`${LINK_PREFIX}${linkName}`);
  if (!node) throw new Error(`找不到连杆节点 ${linkName}`);
  node.updateMatrixWorld(true);
  return node.matrixWorld.clone();
}

/** 资产里所有关节的限位三元组：闭合 / 中间 / 限位。 */
export function jointPoseSamples(
  rig: ArticulatedRig,
  jointName: string,
): Array<{ label: 'closed' | 'mid' | 'limit'; value: number }> {
  const joint = rig.joints.find(item => item.name === jointName);
  if (!joint) throw new Error(`rig 里没有关节 ${jointName}`);
  if (!joint.limit) return [{ label: 'closed', value: 0 }];
  const { lower, upper } = joint.limit;
  if (lower === null || upper === null) return [{ label: 'closed', value: 0 }];
  return [
    { label: 'closed', value: lower },
    { label: 'mid', value: (lower + upper) / 2 },
    { label: 'limit', value: upper },
  ];
}

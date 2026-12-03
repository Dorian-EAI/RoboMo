import * as THREE from 'three';
import { buildURDFRobot, setURDFJointAngle, validateURDFMimics, type URDFJoint, type URDFRobot } from './urdf-loader';

export type URDFIKFailure = 'invalid-target' | 'invalid-graph' | 'unsupported-joint' | 'no-active-joint' | 'unreachable';

export interface URDFIKOptions {
  endLink?: string;
  tcp?: [number, number, number];
  maxIterations?: number;
  tolerance?: number;
  damping?: number;
}

export interface URDFIKResult {
  success: boolean;
  jointPositions: Record<string, number>;
  endLink: string;
  error: number;
  iterations: number;
  singularityScore: number;
  failure?: URDFIKFailure;
  message?: string;
}

interface ActiveJoint {
  joint: URDFJoint;
  lower: number;
  upper: number;
}

const R2D = 180 / Math.PI;
const finiteVector = (v: THREE.Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

function failed(result: Omit<URDFIKResult, 'success'>, failure: URDFIKFailure, message: string): URDFIKResult {
  return { ...result, success: false, failure, message };
}

function solve3(matrix: number[][], rhs: number[]): number[] | null {
  const a = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    for (let i = col; i < 4; i++) a[col][i] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let i = col; i < 4; i++) a[row][i] -= factor * a[col][i];
    }
  }
  return a.map(row => row[3]);
}

function singularValues(jacobian: number[][]): number[] {
  const values = jacobian.map(row => [...row]);
  for (let iteration = 0; iteration < 30; iteration++) {
    let p = 0, q = 1;
    for (let i = 0; i < 2; i++) for (let j = i + 1; j < 3; j++) {
      if (Math.abs(values[i][j]) > Math.abs(values[p][q])) { p = i; q = j; }
    }
    if (Math.abs(values[p][q]) < 1e-12) break;
    const theta = 0.5 * Math.atan2(2 * values[p][q], values[q][q] - values[p][p]);
    const c = Math.cos(theta), s = Math.sin(theta);
    const app = values[p][p], aqq = values[q][q], apq = values[p][q];
    values[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    values[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    values[p][q] = values[q][p] = 0;
    for (let i = 0; i < 3; i++) {
      if (i === p || i === q) continue;
      const aip = values[i][p], aiq = values[i][q];
      values[i][p] = values[p][i] = c * aip - s * aiq;
      values[i][q] = values[q][i] = s * aip + c * aiq;
    }
  }
  return [values[0][0], values[1][1], values[2][2]].sort((a, b) => b - a).map(v => Math.sqrt(Math.max(0, v)));
}

export function solveURDFIK(
  urdf: URDFRobot,
  target: THREE.Vector3,
  initialPositions: Record<string, number>,
  options: URDFIKOptions = {},
): URDFIKResult {
  const base = {
    jointPositions: { ...initialPositions }, endLink: options.endLink ?? '',
    error: Infinity, iterations: 0, singularityScore: 1,
  };
  if (!finiteVector(target)) return failed(base, 'invalid-target', 'IK 目标必须是有限三维坐标');
  try {
    validateURDFMimics(urdf);
  } catch (error) {
    return failed(base, 'invalid-graph', error instanceof Error ? error.message : 'URDF mimic 校验失败');
  }

  const parents = new Map<string, URDFJoint>();
  const children = new Map<string, string[]>();
  for (const joint of urdf.joints.values()) {
    if (!urdf.links.has(joint.parent) || !urdf.links.has(joint.child)) {
      return failed(base, 'invalid-graph', `关节 ${joint.name} 引用了不存在的连杆`);
    }
    if (parents.has(joint.child)) return failed(base, 'invalid-graph', `连杆 ${joint.child} 有多个父关节`);
    parents.set(joint.child, joint);
    const list = children.get(joint.parent) ?? [];
    list.push(joint.child);
    children.set(joint.parent, list);
  }
  if (!urdf.links.has(urdf.rootLink) || parents.has(urdf.rootLink)) {
    return failed(base, 'invalid-graph', 'URDF 根连杆无效或存在父关节');
  }
  const reached = new Set<string>();
  const pending = [urdf.rootLink];
  while (pending.length) {
    const link = pending.pop()!;
    if (reached.has(link)) return failed(base, 'invalid-graph', 'URDF 连杆层级存在循环');
    reached.add(link);
    pending.push(...(children.get(link) ?? []));
  }
  if (reached.size !== urdf.links.size) return failed(base, 'invalid-graph', 'URDF 包含不可达连杆');

  let endLink = options.endLink;
  if (!endLink) {
    let bestDepth = -1;
    for (const link of urdf.links.keys()) {
      if (children.has(link)) continue;
      let depth = 0, cursor: string | undefined = link;
      while (cursor && cursor !== urdf.rootLink) {
        depth++;
        cursor = parents.get(cursor)?.parent;
      }
      if (depth > bestDepth || (depth === bestDepth && link < (endLink ?? ''))) {
        bestDepth = depth;
        endLink = link;
      }
    }
  }
  if (!endLink || !urdf.links.has(endLink)) return failed(base, 'invalid-graph', '指定的末端连杆不存在');
  base.endLink = endLink;

  const chain: URDFJoint[] = [];
  let cursor: string | undefined = endLink;
  while (cursor !== urdf.rootLink) {
    const parent = parents.get(cursor!);
    if (!parent) return failed(base, 'invalid-graph', '末端到根的路径不完整');
    chain.push(parent);
    cursor = parent.parent;
  }
  chain.reverse();
  const active: ActiveJoint[] = chain.filter(joint => joint.type !== 'fixed' && !joint.mimic).map(joint => ({
    joint,
    lower: joint.type === 'continuous' ? -Infinity : joint.limit?.lower ?? -Infinity,
    upper: joint.type === 'continuous' ? Infinity : joint.limit?.upper ?? Infinity,
  }));
  if (!active.length) return failed(base, 'no-active-joint', '末端路径没有可动关节');
  for (const { joint, lower, upper } of active) {
    if (joint.type !== 'revolute' && joint.type !== 'continuous' && joint.type !== 'prismatic') {
      return failed(base, 'unsupported-joint', `暂不支持末端路径上的 ${joint.type} 关节`);
    }
    if ((joint.type !== 'continuous' && (!Number.isFinite(lower) || !Number.isFinite(upper))) || lower > upper) {
      return failed(base, 'invalid-graph', `关节 ${joint.name} 缺少可用限位`);
    }
    if ((joint.type === 'revolute' || joint.type === 'prismatic') && !joint.limit) {
      return failed(base, 'invalid-graph', `关节 ${joint.name} 缺少限位`);
    }
    const axis = joint.axis ?? [1, 0, 0];
    if (!axis.every(Number.isFinite) || Math.hypot(...axis) < 1e-12) {
      return failed(base, 'invalid-graph', `关节 ${joint.name} 的轴向无效`);
    }
  }

  const positions = Object.fromEntries(Object.entries(initialPositions)
    .filter(([name]) => !urdf.joints.get(name)?.mimic));
  base.jointPositions = { ...positions };
  for (const { joint, lower, upper } of active) {
    const value = positions[joint.name] ?? 0;
    if (!Number.isFinite(value)) return failed(base, 'invalid-target', `关节 ${joint.name} 初值不是有限数`);
    positions[joint.name] = THREE.MathUtils.clamp(value, lower, upper);
  }
  base.jointPositions = { ...positions };

  const rig = buildURDFRobot(urdf);
  const apply = () => {
    for (const { joint } of active) setURDFJointAngle(rig, joint.name, positions[joint.name]);
    rig.root.updateMatrixWorld(true);
  };
  const endObject = rig.linkMeshes.get(endLink);
  if (!endObject) return failed(base, 'invalid-graph', '无法构造末端连杆');
  const tcp = options.tcp ?? [0, 0, 0];
  if (tcp.length !== 3 || !tcp.every(Number.isFinite)) {
    return failed(base, 'invalid-target', 'TCP 必须是有限三维坐标');
  }
  const tcpLocal = new THREE.Vector3(...tcp).applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const endPosition = () => endObject.localToWorld(tcpLocal.clone());
  const requestedIterations = options.maxIterations ?? 100;
  const requestedTolerance = options.tolerance ?? 0.002;
  const requestedDamping = options.damping ?? 0.05;
  const maxIterations = Number.isFinite(requestedIterations)
    ? Math.max(1, Math.floor(requestedIterations))
    : 100;
  const tolerance = Number.isFinite(requestedTolerance)
    ? Math.max(1e-6, requestedTolerance)
    : 0.002;
  const damping = Number.isFinite(requestedDamping)
    ? Math.max(1e-5, requestedDamping)
    : 0.05;
  const measure = () => {
    const current = endPosition();
    const jacobian = [0, 1, 2].map(() => active.map(() => 0));
    for (let col = 0; col < active.length; col++) {
      const { joint } = active[col];
      const object = rig.joints.get(joint.name)!.object;
      const axis = new THREE.Vector3(...(joint.axis ?? [1, 0, 0]))
        .applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2).normalize()
        .applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()));
      if (joint.type === 'prismatic') {
        jacobian[0][col] = axis.x;
        jacobian[1][col] = axis.y;
        jacobian[2][col] = axis.z;
      } else {
        axis.cross(current.clone().sub(object.getWorldPosition(new THREE.Vector3())));
        jacobian[0][col] = axis.x;
        jacobian[1][col] = axis.y;
        jacobian[2][col] = axis.z;
      }
    }
    const jjt = [0, 1, 2].map(row => [0, 1, 2].map(col =>
      jacobian[row].reduce((sum, value, i) => sum + value * jacobian[col][i], 0)));
    const singular = singularValues(jjt);
    const taskRank = Math.min(3, active.length);
    const singularity = singular[0] <= 1e-12 ? 1 : 1 - singular[taskRank - 1] / singular[0];
    return { current, jacobian, jjt, singularity };
  };
  const seeds = [Object.fromEntries(active.map(({ joint }) => [joint.name, positions[joint.name]]))];
  if (maxIterations > 1) {
    const restartCount = Math.min(8, active.length * 2);
    for (let seed = 0; seed < restartCount; seed++) {
      seeds.push(Object.fromEntries(active.map(({ joint, lower, upper }, index) => {
        if (!Number.isFinite(lower) || !Number.isFinite(upper)) return [joint.name, positions[joint.name]];
        const fraction = seed === 0 ? 0.5 : ((seed + 1) * 0.61803398875 + index * 0.41421356237) % 1;
        return [joint.name, lower + (upper - lower) * fraction];
      })));
    }
  }

  let bestError = Infinity;
  let bestSingularity = 1;
  let bestIterations = 0;
  let bestPositions = { ...positions };
  for (const seed of seeds) {
    for (const { joint } of active) positions[joint.name] = seed[joint.name];
    apply();
    let error = endPosition().distanceTo(target);
    let measurement = measure();
    let singularity = measurement.singularity;
    let iterations = 0;
    for (let iteration = 0; iteration < maxIterations && error > tolerance; iteration++) {
      iterations = iteration + 1;
      const { current, jacobian, jjt } = measurement;
      const lambda = damping * (1 + singularity * singularity);
      const normal = jjt.map((row, i) => row.map((value, j) => value + (i === j ? lambda * lambda : 0)));
      const delta3 = solve3(normal, target.clone().sub(current).toArray());
      if (!delta3) break;
      const deltas = active.map((_, col) => jacobian.reduce((sum, row, i) => sum + row[col] * delta3[i], 0));
      const maxScale = Math.max(...deltas.map((delta, i) =>
        Math.abs(delta) / (active[i].joint.type === 'prismatic' ? 0.05 : 0.25)), 1);
      for (let i = 0; i < active.length; i++) {
        const { joint, lower, upper } = active[i];
        positions[joint.name] = THREE.MathUtils.clamp(positions[joint.name] + deltas[i] / maxScale, lower, upper);
      }
      apply();
      error = endPosition().distanceTo(target);
      measurement = measure();
      singularity = measurement.singularity;
    }
    if (error <= tolerance) {
      return { ...base, success: true, jointPositions: { ...positions }, error, iterations, singularityScore: singularity };
    }
    if (error < bestError) {
      bestError = error;
      bestSingularity = singularity;
      bestIterations = iterations;
      bestPositions = { ...positions };
    }
  }
  return failed({
    ...base, jointPositions: bestPositions, error: bestError,
    singularityScore: bestSingularity, iterations: bestIterations,
  }, 'unreachable', `目标不可达或未收敛（末端误差 ${(bestError * 1000).toFixed(1)} mm）`);
}

export function nativeToDisplayJointValue(jointType: URDFJoint['type'], value: number): number {
  return jointType === 'prismatic' ? value : value * R2D;
}

export function displayToNativeJointValue(jointType: URDFJoint['type'], value: number): number {
  return jointType === 'prismatic' ? value : value / R2D;
}

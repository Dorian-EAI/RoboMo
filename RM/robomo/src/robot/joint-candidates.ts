import * as THREE from 'three';

export const JOINT_CANDIDATE_SCHEMA = 'robomo.joint-candidates/1.0';
export const JOINT_CANDIDATE_COORDINATES = 'right-handed-metre-y-up';

export type JointCandidateType = 'revolute' | 'prismatic';
export type Vec3 = [number, number, number];

export interface JointCandidateCamera {
  position: Vec3;
  target: Vec3;
  up?: Vec3;
  verticalFovDegrees: number;
  resolution: [number, number];
}

export interface JointCandidateObservation {
  schema: typeof JOINT_CANDIDATE_SCHEMA;
  coordinateSystem: typeof JOINT_CANDIDATE_COORDINATES;
  source: {
    id: string;
    kind: 'synthetic-world-tracks' | 'tracked-world-correspondences' | 'reconstructed-world-correspondences';
    segmentationRef?: string;
    trackingRef?: string;
  };
  frames: Array<{
    timeSeconds: number;
    points: Array<{ id: string; position: Vec3; confidence?: number }>;
  }>;
  camera?: JointCandidateCamera;
}

export interface JointCandidateConfirmation {
  status: 'unconfirmed';
}

export interface JointCandidateDecision {
  status: 'confirmed' | 'rejected';
  reviewer: string;
  note?: string;
  decidedAt: string;
}

export interface JointCandidateReprojection {
  projectedSamples: number;
  unprojectableSamples: number;
  rmsePixels: number;
  maxPixels: number;
}

interface JointCandidateBase {
  id: string;
  axis: Vec3;
  axisSignAmbiguous: true;
  range: { lower: number; upper: number; unit: 'rad' | 'm'; observedOnly: true };
  samples: Array<{ timeSeconds: number; value: number }>;
  fit: {
    method: 'robust-hinge-linear-fit' | 'robust-translation-fit';
    rmseMetres: number;
    maxResidualMetres: number;
    inlierPointIds: string[];
    outlierPointIds: string[];
  };
  reprojection?: JointCandidateReprojection;
  confirmation: JointCandidateConfirmation | JointCandidateDecision;
  executionReady: false;
  engineeringValidation: false;
  uncertainties: string[];
}

export interface RevoluteJointCandidate extends JointCandidateBase {
  type: 'revolute';
  pivot: Vec3;
  pivotConstraint: 'stationary-point' | 'minimum-norm-line-point';
  stationaryPointId?: string;
  pivotLineUnobservable: boolean;
}

export interface PrismaticJointCandidate extends JointCandidateBase {
  type: 'prismatic';
  referencePointAtStart: Vec3;
  jointOriginLineUnobservable: boolean;
}

export type JointCandidate = RevoluteJointCandidate | PrismaticJointCandidate;

export interface JointCandidateReport {
  schema: typeof JOINT_CANDIDATE_SCHEMA;
  success: boolean;
  status: 'inferred' | 'ambiguous' | 'insufficient';
  observation: {
    sourceId: string;
    sourceKind: JointCandidateObservation['source']['kind'];
    coordinateSystem: typeof JOINT_CANDIDATE_COORDINATES;
    frameCount: number;
    commonPointCount: number;
    droppedPointIds: string[];
  };
  candidates: JointCandidate[];
  failures: Array<{ code: string; message: string }>;
  realImageInference: false;
  limitations: string[];
}

export interface JointCandidateOptions {
  noiseSigmaM?: number;
  residualToleranceM?: number;
  minConfidence?: number;
  maxHypotheses?: number;
}

export class JointCandidateError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'JointCandidateError';
  }
}

interface FrameData {
  timeSeconds: number;
  positions: THREE.Vector3[];
}

interface FitResult {
  axis: THREE.Vector3;
  pivot?: THREE.Vector3;
  values: number[];
  rmse: number;
  maxResidual: number;
  inliers: boolean[];
}

const vector = (value: Vec3): THREE.Vector3 => new THREE.Vector3(value[0], value[1], value[2]);
const tuple = (value: THREE.Vector3): Vec3 => [value.x, value.y, value.z];
const dot = (a: THREE.Vector3, b: THREE.Vector3): number => a.dot(b);
const cross = (a: THREE.Vector3, b: THREE.Vector3): number => a.clone().cross(b).length();
const finiteVector = (value: unknown): value is Vec3 => Array.isArray(value)
  && value.length === 3 && value.every(item => typeof item === 'number' && Number.isFinite(item));

function canonicalAxis(axis: THREE.Vector3): THREE.Vector3 {
  const normalized = axis.clone().normalize();
  let index = 0;
  for (let i = 1; i < 3; i++) {
    if (Math.abs(normalized.getComponent(i)) > Math.abs(normalized.getComponent(index))) index = i;
  }
  if (normalized.getComponent(index) < 0) normalized.negate();
  return normalized;
}

function perpendicularBasis(axis: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const reference = Math.abs(axis.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const first = axis.clone().cross(reference).normalize();
  return [first, axis.clone().cross(first).normalize()];
}

function solveLinear(matrix: number[][], rhs: number[]): number[] | null {
  const size = rhs.length;
  const augmented = matrix.map((row, index) => [...row, rhs[index]]);
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-12) return null;
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    const divisor = augmented[column][column];
    for (let i = column; i <= size; i++) augmented[column][i] /= divisor;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (factor === 0) continue;
      for (let i = column; i <= size; i++) augmented[row][i] -= factor * augmented[column][i];
    }
  }
  return augmented.map(row => row[size]);
}

function leastSquares(rows: number[][], values: number[], variables: number): number[] | null {
  const normal = Array.from({ length: variables }, () => Array<number>(variables).fill(0));
  const rhs = Array<number>(variables).fill(0);
  let scale = 0;
  rows.forEach((row, index) => {
    for (let i = 0; i < variables; i++) {
      rhs[i] += row[i] * values[index];
      for (let j = 0; j < variables; j++) normal[i][j] += row[i] * row[j];
    }
    scale = Math.max(scale, ...row.map(value => value * value));
  });
  if (!Number.isFinite(scale) || scale === 0) return null;
  for (let i = 0; i < variables; i++) normal[i][i] += Math.max(1e-12, scale * 1e-10);
  return solveLinear(normal, rhs);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function pointResiduals(
  frames: FrameData[],
  predict: (pointIndex: number, frameIndex: number) => THREE.Vector3,
): number[] {
  return frames[0].positions.map((_, pointIndex) => Math.sqrt(mean(
    frames.map((frame, frameIndex) => frame.positions[pointIndex].distanceToSquared(predict(pointIndex, frameIndex))),
  )));
}

function robustInliers(residuals: number[], noiseSigma: number): boolean[] {
  const center = median(residuals);
  const threshold = Math.max(1e-5, noiseSigma * 4, center * 3);
  return residuals.map(value => value <= threshold);
}

function triangleRotationAxis(rest: THREE.Vector3[], moved: THREE.Vector3[]): {
  axis: THREE.Vector3;
  angle: number;
} | null {
  const basis = (points: THREE.Vector3[]) => {
    const first = points[1].clone().sub(points[0]);
    const second = points[2].clone().sub(points[0]);
    if (cross(first, second) < 1e-8) return null;
    const u = first.normalize();
    const v = second.addScaledVector(u, -dot(second, u)).normalize();
    return new THREE.Matrix4().makeBasis(u, v, u.clone().cross(v));
  };
  const restBasis = basis(rest);
  const movedBasis = basis(moved);
  if (!restBasis || !movedBasis) return null;
  const rotation = movedBasis.multiply(restBasis.transpose());
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(rotation);
  const axis = new THREE.Vector3(quaternion.x, quaternion.y, quaternion.z);
  if (axis.lengthSq() < 1e-14) return null;
  const angle = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(quaternion.w), 0, 1));
  return { axis: canonicalAxis(axis), angle };
}

function hingeMotionStats(
  rest: THREE.Vector3[],
  moved: THREE.Vector3[],
  axis: THREE.Vector3,
): { cosine: number; sine: number } {
  const restCenter = rest.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / rest.length);
  const movedCenter = moved.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / moved.length);
  const perpendicular = (point: THREE.Vector3, center: THREE.Vector3) => {
    const relative = point.clone().sub(center);
    return relative.addScaledVector(axis, -dot(relative, axis));
  };
  let skew = 0;
  let product = 0;
  let restEnergy = 0;
  let movedEnergy = 0;
  for (let i = 0; i < rest.length; i++) {
    const a = perpendicular(rest[i], restCenter);
    const b = perpendicular(moved[i], movedCenter);
    skew += dot(axis, a.clone().cross(b));
    product += dot(a, b);
    restEnergy += a.lengthSq();
    movedEnergy += b.lengthSq();
  }
  const energy = Math.sqrt(restEnergy * movedEnergy);
  return {
    cosine: energy > 1e-15 ? THREE.MathUtils.clamp(product / energy, -1, 1) : 1,
    sine: energy > 1e-15 ? skew / energy : 0,
  };
}

function initialAngles(frames: FrameData[], indices: number[], axis: THREE.Vector3): number[] {
  let unwrapped = 0;
  return frames.map((frame, frameIndex) => {
    if (frameIndex === 0) return 0;
    const rest = indices.map(index => frames[frameIndex - 1].positions[index]);
    const moved = indices.map(index => frame.positions[index]);
    const stats = hingeMotionStats(rest, moved, axis);
    unwrapped += Math.atan2(stats.sine, stats.cosine);
    return unwrapped;
  });
}

function hingeLinearStep(
  frames: FrameData[],
  indices: number[],
  axis: THREE.Vector3,
  basis: [THREE.Vector3, THREE.Vector3],
  previousPivot: THREE.Vector3,
  previousValues: number[],
): { pivot: THREE.Vector3; values: number[] } | null {
  const rows: number[][] = [];
  const values: number[] = [];
  for (let frameIndex = 1; frameIndex < frames.length; frameIndex++) {
    const angle = previousValues[frameIndex];
    const rotatedBasisFirst = basis[0].clone().applyAxisAngle(axis, angle);
    const rotatedBasisSecond = basis[1].clone().applyAxisAngle(axis, angle);
    const pivotDerivativeFirst = basis[0].clone().sub(rotatedBasisFirst);
    const pivotDerivativeSecond = basis[1].clone().sub(rotatedBasisSecond);
    for (const pointIndex of indices) {
      const rest = frames[0].positions[pointIndex];
      const moved = frames[frameIndex].positions[pointIndex];
      const rotated = rest.clone().sub(previousPivot).applyAxisAngle(axis, angle);
      const residual = moved.clone().sub(previousPivot).sub(rotated);
      const angleDerivative = axis.clone().cross(rotated);
      for (let component = 0; component < 3; component++) {
        const row = Array<number>(2 + frames.length - 1).fill(0);
        row[0] = pivotDerivativeFirst.getComponent(component);
        row[1] = pivotDerivativeSecond.getComponent(component);
        row[2 + frameIndex - 1] = angleDerivative.getComponent(component);
        rows.push(row);
        values.push(residual.getComponent(component));
      }
    }
  }
  const solution = leastSquares(rows, values, 2 + frames.length - 1);
  if (!solution || !solution.every(Number.isFinite)) return null;
  return {
    pivot: previousPivot.clone().addScaledVector(basis[0], solution[0]).addScaledVector(basis[1], solution[1]),
    values: previousValues.map((value, index) => index === 0 ? 0 : value + solution[2 + index - 1]),
  };
}

function fitHinge(
  frames: FrameData[],
  axis: THREE.Vector3,
  startingValues: number[],
  noiseSigma: number,
): FitResult | null {
  const basis = perpendicularBasis(axis);
  let indices = frames[0].positions.map((_, index) => index);
  const center = frames[0].positions.reduce((sum, point) => sum.add(point), new THREE.Vector3())
    .multiplyScalar(1 / frames[0].positions.length);
  let pivot: THREE.Vector3 = center.clone().addScaledVector(axis, -dot(center, axis));
  let values = startingValues;
  for (let iteration = 0; iteration < 5; iteration++) {
    const step = hingeLinearStep(frames, indices, axis, basis, pivot, values);
    if (!step) return null;
    pivot = step.pivot;
    values = step.values;
  }
  const predict = (pointIndex: number, frameIndex: number) => {
    const relative = frames[0].positions[pointIndex].clone().sub(pivot!);
    relative.applyAxisAngle(axis, values[frameIndex]);
    return relative.add(pivot!);
  };
  let residuals = pointResiduals(frames, predict);
  let inliers = robustInliers(residuals, noiseSigma);
  if (inliers.filter(Boolean).length < Math.max(3, Math.ceil(indices.length / 2))) return null;
  indices = indices.filter((_, index) => inliers[index]);
  for (let iteration = 0; iteration < 3; iteration++) {
    const step = hingeLinearStep(frames, indices, axis, basis, pivot, values);
    if (!step) return null;
    pivot = step.pivot;
    values = step.values;
  }
  residuals = pointResiduals(frames, predict);
  return {
    axis,
    pivot,
    values,
    rmse: Math.sqrt(mean(indices.map(index => residuals[index] ** 2))),
    maxResidual: Math.max(...indices.map(index => residuals[index])),
    inliers: frames[0].positions.map((_, index) => indices.includes(index)),
  };
}

function fitPrismatic(frames: FrameData[], noiseSigma: number): FitResult | null {
  const pointCount = frames[0].positions.length;
  const displacements = frames.map(frame => frame.positions.map((point, index) => point.clone().sub(frames[0].positions[index])));
  const medians = displacements.map(frame => new THREE.Vector3(
    median(frame.map(point => point.x)),
    median(frame.map(point => point.y)),
    median(frame.map(point => point.z)),
  ));
  const referenceIndex = medians.map((value, index) => ({ index, length: value.length() }))
    .sort((a, b) => b.length - a.length)[0]?.index ?? 0;
  if (medians[referenceIndex].length() < 1e-9) return null;
  let axis = canonicalAxis(medians[referenceIndex]);
  let values = displacements.map(frame => median(frame.map(point => dot(point, axis))));
  let indices = Array.from({ length: pointCount }, (_, index) => index);
  for (let iteration = 0; iteration < 3; iteration++) {
    const predict = (pointIndex: number, frameIndex: number) => frames[0].positions[pointIndex].clone()
      .addScaledVector(axis, values[frameIndex]);
    let residuals = pointResiduals(frames, predict);
    let inliers = robustInliers(residuals, noiseSigma);
    if (inliers.filter(Boolean).length < Math.max(2, Math.ceil(pointCount / 2))) return null;
    indices = indices.filter(index => inliers[index]);
    let axisSum = new THREE.Vector3();
    let energy = 0;
    values = frames.map((_, frameIndex) => {
      const projections = indices.map(index => dot(displacements[frameIndex][index], axis));
      const value = mean(projections);
      if (frameIndex > 0) {
        for (const index of indices) axisSum.addScaledVector(displacements[frameIndex][index], value);
        energy += value * value * indices.length;
      }
      return value;
    });
    if (energy > 1e-15) axis = canonicalAxis(axisSum.multiplyScalar(1 / energy));
    values = frames.map((_, frameIndex) => mean(indices.map(index => dot(displacements[frameIndex][index], axis))));
    residuals = pointResiduals(frames, predict);
  }
  const predict = (pointIndex: number, frameIndex: number) => frames[0].positions[pointIndex].clone()
    .addScaledVector(axis, values[frameIndex]);
  const residuals = pointResiduals(frames, predict);
  return {
    axis,
    values,
    rmse: Math.sqrt(mean(indices.map(index => residuals[index] ** 2))),
    maxResidual: Math.max(...indices.map(index => residuals[index])),
    inliers: frames[0].positions.map((_, index) => indices.includes(index)),
  };
}

function tripleAtRank(pointCount: number, rank: number): [number, number, number] {
  let remaining = rank;
  let first = 0;
  for (; first < pointCount - 2; first++) {
    const count = (pointCount - first - 1) * (pointCount - first - 2) / 2;
    if (remaining < count) break;
    remaining -= count;
  }
  let second = first + 1;
  for (; second < pointCount - 1; second++) {
    const count = pointCount - second - 1;
    if (remaining < count) break;
    remaining -= count;
  }
  return [first, second, second + 1 + remaining];
}

function hingeHypotheses(frames: FrameData[], maxHypotheses: number): Array<{
  axis: THREE.Vector3;
  values: number[];
}> {
  if (frames.length < 3) return [];
  const pointCount = frames[0].positions.length;
  const hypotheses: Array<{ axis: THREE.Vector3; values: number[] }> = [];
  const tripleCount = pointCount * (pointCount - 1) * (pointCount - 2) / 6;
  const limit = Math.max(1, Math.min(maxHypotheses, tripleCount));
  for (let sample = 0; sample < limit; sample++) {
    const tripleRank = limit === 1 ? 0 : Math.floor(sample * (tripleCount - 1) / (limit - 1));
    const indices = tripleAtRank(pointCount, tripleRank);
    let best: { axis: THREE.Vector3; values: number[]; angle: number } | null = null;
    for (let frameIndex = 1; frameIndex < frames.length; frameIndex++) {
      const rest = indices.map(index => frames[frameIndex - 1].positions[index]);
      const moved = indices.map(index => frames[frameIndex].positions[index]);
      const rotation = triangleRotationAxis(rest, moved);
      if (!rotation || rotation.angle < 1e-6 || rotation.angle > Math.PI - 1e-6) continue;
      if (!best || rotation.angle > best.angle) {
        best = { axis: rotation.axis, values: initialAngles(frames, indices, rotation.axis), angle: rotation.angle };
      }
    }
    if (best) hypotheses.push({ axis: best.axis, values: best.values });
  }
  return hypotheses;
}

function validateCamera(camera: JointCandidateCamera): THREE.PerspectiveCamera {
  if (!camera || !finiteVector(camera.position) || !finiteVector(camera.target)
      || (camera.up !== undefined && !finiteVector(camera.up))
      || !Number.isFinite(camera.verticalFovDegrees) || camera.verticalFovDegrees <= 0
      || camera.verticalFovDegrees >= 180 || !Array.isArray(camera.resolution)
      || camera.resolution.length !== 2 || !camera.resolution.every(value => Number.isInteger(value) && value > 0)) {
    throw new JointCandidateError('invalid-camera', '候选重投影相机参数无效');
  }
  const result = new THREE.PerspectiveCamera(
    camera.verticalFovDegrees,
    camera.resolution[0] / camera.resolution[1],
    0.001,
    10000,
  );
  result.position.fromArray(camera.position);
  result.up.fromArray(camera.up ?? [0, 1, 0]);
  result.lookAt(vector(camera.target));
  result.updateMatrixWorld(true);
  result.updateProjectionMatrix();
  return result;
}

function reprojection(
  frames: FrameData[],
  candidate: { axis: THREE.Vector3; pivot?: THREE.Vector3; values: number[]; inliers: boolean[] },
  cameraValue: JointCandidateCamera | undefined,
): JointCandidateReprojection | undefined {
  if (!cameraValue) return undefined;
  const camera = validateCamera(cameraValue);
  const errors: number[] = [];
  let unprojectable = 0;
  frames.forEach((frame, frameIndex) => {
    frame.positions.forEach((observed, pointIndex) => {
      if (!candidate.inliers[pointIndex]) return;
      const predicted = candidate.pivot
        ? frames[0].positions[pointIndex].clone().sub(candidate.pivot)
          .applyAxisAngle(candidate.axis, candidate.values[frameIndex]).add(candidate.pivot)
        : frames[0].positions[pointIndex].clone().addScaledVector(candidate.axis, candidate.values[frameIndex]);
      const observedNdc = observed.clone().project(camera);
      const predictedNdc = predicted.clone().project(camera);
      if (![observedNdc.x, observedNdc.y, observedNdc.z, predictedNdc.x, predictedNdc.y, predictedNdc.z].every(Number.isFinite)
          || Math.abs(observedNdc.z) > 1 || Math.abs(predictedNdc.z) > 1) {
        unprojectable++;
        return;
      }
      errors.push(Math.hypot(
        (predictedNdc.x - observedNdc.x) * cameraValue.resolution[0] / 2,
        (predictedNdc.y - observedNdc.y) * cameraValue.resolution[1] / 2,
      ));
    });
  });
  return {
    projectedSamples: errors.length,
    unprojectableSamples: unprojectable,
    rmsePixels: errors.length ? Math.sqrt(mean(errors.map(error => error ** 2))) : 0,
    maxPixels: errors.length ? Math.max(...errors) : 0,
  };
}

function emptyReport(
  observation: JointCandidateObservation,
  commonIds: string[],
  droppedPointIds: string[],
  code: string,
  message: string,
): JointCandidateReport {
  return {
    schema: JOINT_CANDIDATE_SCHEMA,
    success: false,
    status: 'insufficient',
    observation: {
      sourceId: observation.source.id,
      sourceKind: observation.source.kind,
      coordinateSystem: observation.coordinateSystem,
      frameCount: observation.frames.length,
      commonPointCount: commonIds.length,
      droppedPointIds,
    },
    candidates: [],
    failures: [{ code, message }],
    realImageInference: false,
    limitations: [
      '输入必须已完成运动分件、跨帧对应与米制世界坐标恢复；本模块不做图像分割、深度估计或相机标定。',
      '输出是观测区间内的运动学候选，不是 URDF/SDF、物理参数、碰撞体或可执行机构。',
      '旋转轴符号与未观测的枢轴线/滑动原点线位置存在固有歧义。',
    ],
  };
}

export function inferJointCandidates(
  observation: JointCandidateObservation,
  options: JointCandidateOptions = {},
): JointCandidateReport {
  if (!observation || observation.schema !== JOINT_CANDIDATE_SCHEMA
      || observation.coordinateSystem !== JOINT_CANDIDATE_COORDINATES
      || !observation.source || typeof observation.source.id !== 'string' || !observation.source.id.trim()
      || (observation.source.segmentationRef !== undefined && typeof observation.source.segmentationRef !== 'string')
      || (observation.source.trackingRef !== undefined && typeof observation.source.trackingRef !== 'string')
      || !['synthetic-world-tracks', 'tracked-world-correspondences', 'reconstructed-world-correspondences'].includes(observation.source.kind)
      || !Array.isArray(observation.frames) || observation.frames.length < 2 || observation.frames.length > 256) {
    throw new JointCandidateError('invalid-observation', '关节候选观测契约或坐标系无效');
  }
  const noiseSigma = options.noiseSigmaM ?? 0;
  const tolerance = options.residualToleranceM ?? 0.003;
  const minConfidence = options.minConfidence ?? 0;
  const maxHypotheses = options.maxHypotheses ?? 256;
  if (![noiseSigma, tolerance, minConfidence, maxHypotheses].every(value => Number.isFinite(value) && value >= 0)
      || minConfidence > 1 || !Number.isInteger(maxHypotheses) || maxHypotheses < 1 || maxHypotheses > 1024) {
    throw new JointCandidateError('invalid-options', '关节候选拟合参数无效');
  }
  if (observation.camera) validateCamera(observation.camera);
  const seenFrameIds = new Set<string>();
  observation.frames.forEach((frame, frameIndex) => {
    if (!frame || !Number.isFinite(frame.timeSeconds) || frame.timeSeconds < 0
        || (frameIndex > 0 && frame.timeSeconds <= observation.frames[frameIndex - 1].timeSeconds)
        || !Array.isArray(frame.points) || frame.points.length < 1 || frame.points.length > 512) {
      throw new JointCandidateError('invalid-observation', '观测帧时间或点数无效');
    }
    const ids = new Set<string>();
    frame.points.forEach(point => {
      if (!point || typeof point.id !== 'string' || !point.id.trim() || ids.has(point.id) || !finiteVector(point.position)
          || (point.confidence !== undefined && (!Number.isFinite(point.confidence) || point.confidence < 0 || point.confidence > 1))) {
        throw new JointCandidateError('invalid-observation', '观测点身份、坐标或置信度无效');
      }
      ids.add(point.id);
      seenFrameIds.add(point.id);
    });
  });
  const firstFrame = observation.frames[0];
  const commonIds = firstFrame.points.map(point => point.id).filter(id => observation.frames.every(frame =>
    frame.points.some(point => point.id === id && (point.confidence ?? 1) >= minConfidence)));
  const droppedPointIds = [...seenFrameIds].filter(id => !commonIds.includes(id));
  if (commonIds.length < 4) {
    return emptyReport(observation, commonIds, droppedPointIds, 'insufficient-points', '跨帧共同可见点少于 4 个');
  }
  const frames: FrameData[] = observation.frames.map(frame => ({
    timeSeconds: frame.timeSeconds,
    positions: commonIds.map(id => vector(frame.points.find(point => point.id === id)!.position)),
  }));
  const maxMotion = Math.max(...frames.slice(1).flatMap((frame, frameOffset) => frame.positions.map((point, index) =>
    point.distanceTo(frames[0].positions[index]))));
  if (maxMotion <= Math.max(1e-7, noiseSigma * 2)) {
    return emptyReport(observation, commonIds, droppedPointIds, 'no-motion', '观测区间内没有可辨识的相对运动');
  }

  const prismatic = fitPrismatic(frames, noiseSigma);
  const acceptable = (fit: FitResult | null): fit is FitResult => fit !== null
    && fit.inliers.filter(Boolean).length >= Math.ceil(commonIds.length * 0.6)
    && fit.rmse <= Math.max(tolerance, noiseSigma * 5);
  let hinge: FitResult | null = null;
  for (const hypothesis of hingeHypotheses(frames, maxHypotheses)) {
    const fitted = fitHinge(frames, hypothesis.axis, hypothesis.values, noiseSigma);
    if (!acceptable(fitted)) continue;
    const fittedInliers = fitted.inliers.filter(Boolean).length;
    const hingeInliers = hinge?.inliers.filter(Boolean).length ?? 0;
    if (!hinge || fittedInliers > hingeInliers
        || (fittedInliers === hingeInliers && fitted.rmse < hinge.rmse)) hinge = fitted;
  }

  const hingeOK = acceptable(hinge);
  const prismaticOK = acceptable(prismatic);
  // 纯平移噪声可被极远枢轴的微角度旋转拟合；仅在滑动显著更优时消除该伪候选。
  const hingeDominated = hingeOK && prismaticOK && hinge!.rmse > prismatic!.rmse * 1.5;
  const emitHinge = hingeOK && !hingeDominated;
  if (!emitHinge && !prismaticOK) {
    return emptyReport(observation, commonIds, droppedPointIds, 'no-plausible-candidate', '观测无法在容差内由单一旋转或滑动模型解释');
  }

  const candidates: JointCandidate[] = [];
  const makeBase = (id: string, fit: FitResult, unit: 'rad' | 'm') => ({
    id,
    axis: tuple(fit.axis),
    axisSignAmbiguous: true as const,
    range: {
      lower: Math.min(...fit.values),
      upper: Math.max(...fit.values),
      unit,
      observedOnly: true as const,
    },
    samples: frames.map((frame, index) => ({ timeSeconds: frame.timeSeconds, value: fit.values[index] })),
    fit: {
      method: unit === 'rad' ? 'robust-hinge-linear-fit' as const : 'robust-translation-fit' as const,
      rmseMetres: fit.rmse,
      maxResidualMetres: fit.maxResidual,
      inlierPointIds: commonIds.filter((_, index) => fit.inliers[index]),
      outlierPointIds: commonIds.filter((_, index) => !fit.inliers[index]),
    },
    reprojection: reprojection(frames, fit, observation.camera),
    confirmation: { status: 'unconfirmed' as const },
    executionReady: false as const,
    engineeringValidation: false as const,
    uncertainties: ['axis-sign'],
  });

  if (emitHinge && hinge) {
    const pivot = hinge.pivot!;
    const observedDisplacements = commonIds.map((_, pointIndex) => Math.max(...frames.slice(1).map(frame =>
      frame.positions[pointIndex].distanceTo(frames[0].positions[pointIndex]))));
    const stationaryThreshold = Math.max(1e-4, noiseSigma * 4, maxMotion * 1e-4);
    let stationaryIndex = -1;
    let stationaryDistance = Infinity;
    commonIds.forEach((_, pointIndex) => {
      if (!hinge.inliers[pointIndex] || observedDisplacements[pointIndex] > stationaryThreshold) return;
      const distance = cross(hinge.axis, frames[0].positions[pointIndex].clone().sub(pivot)) / hinge.axis.length();
      if (distance < stationaryDistance) {
        stationaryDistance = distance;
        stationaryIndex = pointIndex;
      }
    });
    let finalPivot = pivot;
    let finalValues = hinge.values;
    let pivotConstraint: RevoluteJointCandidate['pivotConstraint'] = 'minimum-norm-line-point';
    let stationaryPointId: string | undefined;
    if (stationaryIndex >= 0 && stationaryDistance <= Math.max(1e-3, noiseSigma * 8)) {
      finalPivot = frames[0].positions[stationaryIndex].clone();
      pivotConstraint = 'stationary-point';
      stationaryPointId = commonIds[stationaryIndex];
    }
    const anchoredFit: FitResult = { ...hinge, pivot: finalPivot, values: finalValues };
    const anchoredResiduals = pointResiduals(frames, (pointIndex, frameIndex) =>
      frames[0].positions[pointIndex].clone().sub(finalPivot)
        .applyAxisAngle(hinge.axis, finalValues[frameIndex]).add(finalPivot));
    const anchoredIndices = commonIds.map((_, index) => index).filter(index => hinge.inliers[index]);
    anchoredFit.rmse = Math.sqrt(mean(anchoredIndices.map(index => anchoredResiduals[index] ** 2)));
    anchoredFit.maxResidual = Math.max(...anchoredIndices.map(index => anchoredResiduals[index]));
    const emittedFit = acceptable(anchoredFit) ? anchoredFit : hinge;
    const emittedPivot = emittedFit === anchoredFit ? finalPivot : pivot;
    const emittedConstraint = emittedFit === anchoredFit ? pivotConstraint : 'minimum-norm-line-point';
    const emittedStationaryPointId = emittedFit === anchoredFit ? stationaryPointId : undefined;
    const candidate: RevoluteJointCandidate = {
      ...makeBase('candidate-revolute-1', emittedFit, 'rad'),
      type: 'revolute',
      pivot: tuple(emittedPivot),
      pivotConstraint: emittedConstraint,
      ...(emittedStationaryPointId !== undefined ? { stationaryPointId: emittedStationaryPointId } : {}),
      pivotLineUnobservable: emittedConstraint !== 'stationary-point',
    };
    if (candidate.pivotLineUnobservable) candidate.uncertainties.push('pivot-line');
    candidates.push(candidate);
  }
  if (prismaticOK && prismatic) {
    const inlierIndices = commonIds.map((_, index) => index).filter(index => prismatic.inliers[index]);
    const referencePoint = inlierIndices.map(index => frames[0].positions[index])
      .reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / inlierIndices.length);
    const candidate: PrismaticJointCandidate = {
      ...makeBase('candidate-prismatic-1', prismatic, 'm'),
      type: 'prismatic',
      referencePointAtStart: tuple(referencePoint),
      jointOriginLineUnobservable: true,
    };
    candidate.uncertainties.push('joint-origin-line');
    candidates.push(candidate);
  }

  return {
    schema: JOINT_CANDIDATE_SCHEMA,
    success: true,
    status: candidates.length > 1 ? 'ambiguous' : 'inferred',
    observation: {
      sourceId: observation.source.id,
      sourceKind: observation.source.kind,
      coordinateSystem: observation.coordinateSystem,
      frameCount: frames.length,
      commonPointCount: commonIds.length,
      droppedPointIds,
    },
    candidates,
    failures: [],
    realImageInference: false,
    limitations: [
      '输入必须已完成运动分件、跨帧对应与米制世界坐标恢复；本模块不做图像分割、深度估计或相机标定。',
      '输出是观测区间内的运动学候选，不是 URDF/SDF、物理参数、碰撞体或可执行机构。',
      '旋转轴符号与未观测的枢轴线/滑动原点线位置存在固有歧义。',
      ...(candidates.length > 1 ? ['当前观测同时支持旋转与滑动模型，必须人工确认或补充几何/遮挡证据。'] : []),
    ],
  };
}

export function reviewJointCandidate(
  report: JointCandidateReport,
  candidateId: string,
  decision: JointCandidateDecision,
): JointCandidateReport {
  if (!report || report.schema !== JOINT_CANDIDATE_SCHEMA || !Array.isArray(report.candidates)
      || !report.candidates.some(candidate => candidate.id === candidateId)) {
    throw new JointCandidateError('unknown-candidate', '待确认的关节候选不存在');
  }
  if (!decision || !['confirmed', 'rejected'].includes(decision.status)
      || typeof decision.reviewer !== 'string' || !decision.reviewer.trim()
      || (decision.note !== undefined && typeof decision.note !== 'string')
      || typeof decision.decidedAt !== 'string' || !Number.isFinite(Date.parse(decision.decidedAt))) {
    throw new JointCandidateError('invalid-confirmation', '候选确认记录无效');
  }
  const snapshot = structuredClone(report);
  const candidate = snapshot.candidates.find(item => item.id === candidateId)!;
  if (candidate.confirmation.status !== 'unconfirmed') {
    throw new JointCandidateError('candidate-already-reviewed', '候选已有确认记录，不能静默改写');
  }
  candidate.confirmation = {
    status: decision.status,
    reviewer: decision.reviewer.trim(),
    ...(decision.note !== undefined ? { note: decision.note } : {}),
    decidedAt: decision.decidedAt,
  };
  return snapshot;
}

import * as THREE from 'three';
import {
  JOINT_CANDIDATE_SCHEMA,
  type JointCandidateObservation,
  type JointCandidateOptions,
  type Vec3,
} from './joint-candidates';

export interface JointCandidateFixture {
  name: string;
  observation: JointCandidateObservation;
  truth: {
    type: 'revolute' | 'prismatic';
    axis: Vec3;
    pivot?: Vec3;
    values: number[];
  };
  options?: JointCandidateOptions;
}

const camera = {
  position: [2.4, 1.8, 3.2] as Vec3,
  target: [0.2, 0.6, 0] as Vec3,
  up: [0, 1, 0] as Vec3,
  verticalFovDegrees: 42,
  resolution: [640, 360] as [number, number],
};

function seededNoise(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function noisyObservation(
  name: string,
  restPoints: Vec3[],
  times: number[],
  values: number[],
  type: 'revolute' | 'prismatic',
  axis: Vec3,
  pivot: Vec3 | undefined,
  noiseSigma: number,
  seed: number,
): JointCandidateObservation {
  const random = seededNoise(seed);
  const axisVector = new THREE.Vector3(...axis);
  const pivotVector = pivot ? new THREE.Vector3(...pivot) : undefined;
  return {
    schema: JOINT_CANDIDATE_SCHEMA,
    coordinateSystem: 'right-handed-metre-y-up',
    source: {
      id: name,
      kind: 'synthetic-world-tracks',
      segmentationRef: `synthetic:${name}:moving-part`,
      trackingRef: `synthetic:${name}:stable-ids`,
    },
    camera: structuredClone(camera),
    frames: times.map((timeSeconds, frameIndex) => ({
      timeSeconds,
      points: restPoints.map((point, pointIndex) => {
        const world = new THREE.Vector3(...point);
        if (type === 'revolute') {
          world.sub(pivotVector!).applyAxisAngle(axisVector, values[frameIndex]).add(pivotVector!);
        } else {
          world.addScaledVector(axisVector, values[frameIndex]);
        }
        if (noiseSigma > 0) {
          world.x += (random() * 2 - 1) * noiseSigma;
          world.y += (random() * 2 - 1) * noiseSigma;
          world.z += (random() * 2 - 1) * noiseSigma;
        }
        return { id: `point-${pointIndex}`, position: [world.x, world.y, world.z] as Vec3, confidence: 0.99 };
      }),
    })),
  };
}

export function createHingeCandidateFixture(): JointCandidateFixture {
  const pivot: Vec3 = [0, 0.9, 0];
  const restPoints: Vec3[] = [pivot];
  for (let i = 0; i < 11; i++) {
    restPoints.push([0.08 + i * 0.052, 0.22 + (i % 4) * 0.21, i % 2 === 0 ? -0.035 : 0.035]);
  }
  const values = [0, 0.35, 0.7];
  return {
    name: 'synthetic-door-hinge',
    observation: noisyObservation('synthetic-door-hinge', restPoints, [0, 0.5, 1], values, 'revolute', [0, 1, 0], pivot, 0.00012, 17),
    truth: { type: 'revolute', axis: [0, 1, 0], pivot, values },
    options: { noiseSigmaM: 0.00012, residualToleranceM: 0.001 },
  };
}

export function createPrismaticCandidateFixture(): JointCandidateFixture {
  const restPoints: Vec3[] = [];
  for (let i = 0; i < 12; i++) restPoints.push([-0.24 + (i % 4) * 0.16, 0.12 + Math.floor(i / 4) * 0.2, 0]);
  const values = [0, 0.08, 0.16];
  return {
    name: 'synthetic-drawer-slide',
    observation: noisyObservation('synthetic-drawer-slide', restPoints, [0, 0.4, 0.8], values, 'prismatic', [0, 0, 1], undefined, 0.00008, 29),
    truth: { type: 'prismatic', axis: [0, 0, 1], values },
    options: { noiseSigmaM: 0.00008, residualToleranceM: 0.001 },
  };
}

export function createAmbiguousCandidateFixture(): JointCandidateFixture {
  const pivot: Vec3 = [0, 0.5, 0];
  const restPoints: Vec3[] = [pivot];
  for (let i = 0; i < 9; i++) restPoints.push([0.12 + (i % 3) * 0.06, 0.2 + (i % 4) * 0.18, i % 2 ? 0.12 : -0.12]);
  const values = [0, 0.01, 0.02];
  return {
    name: 'synthetic-low-motion-ambiguity',
    observation: noisyObservation('synthetic-low-motion-ambiguity', restPoints, [0, 0.5, 1], values, 'revolute', [0, 1, 0], pivot, 0.00005, 43),
    truth: { type: 'revolute', axis: [0, 1, 0], pivot, values },
    options: { noiseSigmaM: 0.00005, residualToleranceM: 0.01 },
  };
}

export function createOutlierCandidateFixture(): JointCandidateFixture {
  const fixture = createHingeCandidateFixture();
  const observation = structuredClone(fixture.observation);
  observation.source.id = 'synthetic-door-hinge-one-outlier';
  const outlier = observation.frames[1].points[5];
  outlier.position[0] += 0.14;
  outlier.position[1] += 0.06;
  outlier.position[2] -= 0.03;
  const second = observation.frames[2].points[5];
  second.position[0] += 0.14;
  second.position[1] += 0.06;
  second.position[2] -= 0.03;
  return { ...fixture, name: 'synthetic-door-hinge-one-outlier', observation };
}

export function createPrismaticOutlierCandidateFixture(outlierIndices: number[] = [2]): JointCandidateFixture {
  const fixture = createPrismaticCandidateFixture();
  const observation = structuredClone(fixture.observation);
  observation.source.id = `synthetic-drawer-slide-${outlierIndices.length}-outliers`;
  for (const pointIndex of outlierIndices) {
    for (const frame of observation.frames.slice(1)) {
      frame.points[pointIndex].position[0] += 0.03;
      frame.points[pointIndex].position[1] -= 0.02;
      frame.points[pointIndex].position[2] += 0.04;
    }
  }
  return { ...fixture, name: observation.source.id, observation };
}

export function createCollinearPrismaticCandidateFixture(): JointCandidateFixture {
  const restPoints: Vec3[] = [[0, 0.2, 0], [0, 0.4, 0], [0, 0.6, 0], [0, 0.8, 0]];
  const values = [0, 0.08, 0.16];
  return {
    name: 'synthetic-collinear-drawer-slide',
    observation: noisyObservation('synthetic-collinear-drawer-slide', restPoints, [0, 0.4, 0.8], values, 'prismatic', [0, 0, 1], undefined, 0, 97),
    truth: { type: 'prismatic', axis: [0, 0, 1], values },
    options: { noiseSigmaM: 0, residualToleranceM: 0.001 },
  };
}

export function createOccludedCandidateFixture(): JointCandidateFixture {
  const fixture = createHingeCandidateFixture();
  const observation = structuredClone(fixture.observation);
  observation.source.id = 'synthetic-door-hinge-occluded';
  observation.frames[1].points = observation.frames[1].points.filter(point => point.id !== 'point-4');
  return { ...fixture, name: 'synthetic-door-hinge-occluded', observation };
}

export function createNoMotionCandidateFixture(): JointCandidateFixture {
  const pivot: Vec3 = [0, 0.5, 0];
  const restPoints: Vec3[] = [pivot, [0.2, 0.2, 0.1], [0.3, 0.8, -0.1], [0.5, 0.5, 0.15], [0.15, 0.35, -0.12], [0.4, 0.7, 0.2]];
  return {
    name: 'synthetic-static-no-motion',
    observation: noisyObservation('synthetic-static-no-motion', restPoints, [0, 0.5, 1], [0, 0, 0], 'revolute', [0, 1, 0], pivot, 0, 61),
    truth: { type: 'revolute', axis: [0, 1, 0], pivot, values: [0, 0, 0] },
    options: { noiseSigmaM: 0, residualToleranceM: 0.001 },
  };
}

export function createHalfTurnCandidateFixture(): JointCandidateFixture {
  const pivot: Vec3 = [0, 0.5, 0];
  const restPoints: Vec3[] = [pivot, [0.3, 0.2, 0.1], [0.3, 0.8, -0.1], [0.5, 0.5, 0.15], [0.15, 0.35, -0.12]];
  return {
    name: 'synthetic-half-turn-unobservable-axis',
    observation: noisyObservation('synthetic-half-turn-unobservable-axis', restPoints, [0, 1], [0, Math.PI], 'revolute', [0, 1, 0], pivot, 0, 73),
    truth: { type: 'revolute', axis: [0, 1, 0], pivot, values: [0, Math.PI] },
    options: { noiseSigmaM: 0, residualToleranceM: 0.001 },
  };
}

export function createOvershootCandidateFixture(): JointCandidateFixture {
  const pivot: Vec3 = [0, 0.5, 0];
  const restPoints: Vec3[] = [pivot, [0.3, 0.2, 0.1], [0.3, 0.8, -0.1], [0.5, 0.5, 0.15], [0.15, 0.35, -0.12], [0.42, 0.72, 0.08]];
  const values = [0, Math.PI / 2, Math.PI, Math.PI * 4 / 3];
  return {
    name: 'synthetic-door-hinge-over-half-turn',
    observation: noisyObservation('synthetic-door-hinge-over-half-turn', restPoints, [0, 1, 2, 3], values, 'revolute', [0, 1, 0], pivot, 0, 101),
    truth: { type: 'revolute', axis: [0, 1, 0], pivot, values },
    options: { noiseSigmaM: 0, residualToleranceM: 0.001 },
  };
}

export function createJointCandidateFixtures(): JointCandidateFixture[] {
  return [
    createHingeCandidateFixture(),
    createPrismaticCandidateFixture(),
    createPrismaticOutlierCandidateFixture(),
    createPrismaticOutlierCandidateFixture([2, 5]),
    createCollinearPrismaticCandidateFixture(),
    createAmbiguousCandidateFixture(),
    createOutlierCandidateFixture(),
    createOccludedCandidateFixture(),
    createNoMotionCandidateFixture(),
    createHalfTurnCandidateFixture(),
    createOvershootCandidateFixture(),
  ];
}

#!/usr/bin/env node
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outputArg = process.argv[2];
const outputDir = outputArg ? resolve(outputArg) : resolve(root, '..', '..', 'research', 'rea', 'p2-1');
const workDir = mkdtempSync(join(tmpdir(), 'robomo-joint-candidates-'));
const bundlePath = join(workDir, 'probe.mjs');

await build({
  stdin: {
    contents: `
      import * as THREE from 'three';
      import { inferJointCandidates } from ${JSON.stringify(join(root, 'src/robot/joint-candidates.ts'))};
      import {
        createAmbiguousCandidateFixture,
        createHalfTurnCandidateFixture,
        createHingeCandidateFixture,
        createNoMotionCandidateFixture,
        createOccludedCandidateFixture,
        createOutlierCandidateFixture,
        createPrismaticCandidateFixture,
        createPrismaticOutlierCandidateFixture,
        createCollinearPrismaticCandidateFixture,
        createOvershootCandidateFixture,
      } from ${JSON.stringify(join(root, 'src/robot/joint-candidate-fixtures.ts'))};

      function axisErrorDegrees(candidate, truth) {
        const axis = new THREE.Vector3(...candidate.axis);
        const expected = new THREE.Vector3(...truth.axis).normalize();
        return Math.acos(THREE.MathUtils.clamp(Math.abs(axis.dot(expected)), 0, 1)) * 180 / Math.PI;
      }

      function replay(candidate, observation) {
        const axis = new THREE.Vector3(...candidate.axis);
        const pivot = candidate.type === 'revolute' ? new THREE.Vector3(...candidate.pivot) : null;
        const inliers = new Set(candidate.fit.inlierPointIds);
        const errors = [];
        observation.frames.forEach((frame, frameIndex) => {
          frame.points.forEach(point => {
            if (!inliers.has(point.id)) return;
            const rest = new THREE.Vector3(...observation.frames[0].points.find(item => item.id === point.id).position);
            const value = candidate.samples[frameIndex].value;
            const predicted = pivot
              ? rest.clone().sub(pivot).applyAxisAngle(axis, value).add(pivot)
              : rest.clone().addScaledVector(axis, value);
            errors.push(predicted.distanceTo(new THREE.Vector3(...point.position)));
          });
        });
        return { sampleCount: errors.length, maxErrorMetres: Math.max(...errors), rmseMetres: Math.sqrt(errors.reduce((sum, value) => sum + value * value, 0) / errors.length) };
      }

      function runCore() {
        const fixtures = [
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
        return fixtures.map(fixture => {
          const before = JSON.stringify(fixture.observation);
          const report = inferJointCandidates(fixture.observation, fixture.options);
          const candidate = report.candidates[0];
          return {
            name: fixture.name,
            truth: fixture.truth,
            observationUnchanged: JSON.stringify(fixture.observation) === before,
            report,
            metrics: candidate ? {
              type: candidate.type,
              axisErrorDegrees: axisErrorDegrees(candidate, fixture.truth),
              pivotErrorMetres: candidate.type === 'revolute' && fixture.truth.pivot
                ? new THREE.Vector3(...candidate.pivot).distanceTo(new THREE.Vector3(...fixture.truth.pivot)) : null,
              rangeLowerError: candidate.range.lower - fixture.truth.values[0],
              rangeUpperError: candidate.range.upper - fixture.truth.values[fixture.truth.values.length - 1],
              replay: replay(candidate, fixture.observation),
            } : null,
          };
        });
      }

      export async function run() { return runCore(); }
    `,
    resolveDir: root,
    loader: 'ts',
    sourcefile: 'joint-candidates-probe.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
  logLevel: 'error',
});

try {
  const { run } = await import(pathToFileURL(bundlePath).href);
  const first = await run();
  const second = await run();
  const firstJson = JSON.stringify(first);
  const secondJson = JSON.stringify(second);
  const deterministic = firstJson === secondJson;
  const byName = Object.fromEntries(first.map(item => [item.name, item]));
  const hinge = byName['synthetic-door-hinge'];
  const prismatic = byName['synthetic-drawer-slide'];
  const prismaticOutlier = byName['synthetic-drawer-slide-1-outliers'];
  const prismaticTwoOutliers = byName['synthetic-drawer-slide-2-outliers'];
  const collinearPrismatic = byName['synthetic-collinear-drawer-slide'];
  const overshoot = byName['synthetic-door-hinge-over-half-turn'];
  const ambiguous = byName['synthetic-low-motion-ambiguity'];
  const outlier = byName['synthetic-door-hinge-one-outlier'];
  const occluded = byName['synthetic-door-hinge-occluded'];
  const noMotion = byName['synthetic-static-no-motion'];
  const halfTurn = byName['synthetic-half-turn-unobservable-axis'];
  const allCandidates = first.flatMap(item => item.report.candidates);
  const assertions = {
    deterministic,
    observationsUnchanged: first.every(item => item.observationUnchanged),
    hingeSingleCandidate: hinge.report.success && hinge.report.status === 'inferred' && hinge.report.candidates.length === 1,
    hingeAxisAccuracy: hinge.metrics.axisErrorDegrees < 0.2,
    hingePivotAccuracy: hinge.metrics.pivotErrorMetres < 0.001,
    hingeRangeAccuracy: Math.abs(hinge.metrics.rangeLowerError) < 0.005 && Math.abs(hinge.metrics.rangeUpperError) < 0.005,
    hingeWorldFit: hinge.report.candidates[0].fit.rmseMetres < 0.001 && hinge.metrics.replay.maxErrorMetres < 0.001,
    hingeReprojection: hinge.report.candidates[0].reprojection.projectedSamples === 36
      && hinge.report.candidates[0].reprojection.unprojectableSamples === 0
      && hinge.report.candidates[0].reprojection.rmsePixels < 1,
    prismaticSingleCandidate: prismatic.report.success && prismatic.report.status === 'inferred' && prismatic.report.candidates.length === 1,
    prismaticAxisAccuracy: prismatic.metrics.axisErrorDegrees < 0.2,
    prismaticRangeAccuracy: Math.abs(prismatic.metrics.rangeLowerError) < 0.002 && Math.abs(prismatic.metrics.rangeUpperError) < 0.002,
    prismaticWorldFit: prismatic.report.candidates[0].fit.rmseMetres < 0.001 && prismatic.metrics.replay.maxErrorMetres < 0.001,
    prismaticReprojection: prismatic.report.candidates[0].reprojection.projectedSamples === 36
      && prismatic.report.candidates[0].reprojection.unprojectableSamples === 0
      && prismatic.report.candidates[0].reprojection.rmsePixels < 1,
    prismaticOutlierExcluded: prismaticOutlier.report.success && prismaticOutlier.report.candidates.length === 1
      && prismaticOutlier.report.candidates[0].type === 'prismatic'
      && prismaticOutlier.report.candidates[0].fit.outlierPointIds.length === 1
      && prismaticOutlier.report.candidates[0].fit.outlierPointIds[0] === 'point-2'
      && prismaticOutlier.report.candidates[0].fit.inlierPointIds.includes('point-3')
      && prismaticOutlier.report.candidates[0].fit.inlierPointIds.includes('point-4')
      && prismaticOutlier.metrics.axisErrorDegrees < 0.5
      && Math.abs(prismaticOutlier.metrics.rangeUpperError) < 0.002,
    twoPrismaticOutliersExcluded: prismaticTwoOutliers.report.success
      && prismaticTwoOutliers.report.candidates[0].type === 'prismatic'
      && prismaticTwoOutliers.report.candidates[0].fit.outlierPointIds.length === 2,
    collinearPrismaticObservable: collinearPrismatic.report.success
      && collinearPrismatic.report.candidates.length === 1
      && collinearPrismatic.report.candidates[0].type === 'prismatic'
      && collinearPrismatic.metrics.axisErrorDegrees < 0.2
      && Math.abs(collinearPrismatic.metrics.rangeUpperError) < 0.002,
    overshootUnwrapped: overshoot.report.success && overshoot.report.candidates.length === 1
      && overshoot.report.candidates[0].type === 'revolute'
      && overshoot.report.candidates[0].samples[3].value > Math.PI
      && Math.abs(overshoot.metrics.rangeUpperError) < 0.005
      && overshoot.metrics.replay.maxErrorMetres < 0.001,
    lowMotionAmbiguityPreserved: ambiguous.report.success && ambiguous.report.status === 'ambiguous' && ambiguous.report.candidates.length === 2,
    outlierExcluded: outlier.report.success && outlier.report.candidates[0].fit.outlierPointIds.includes('point-5') && outlier.metrics.axisErrorDegrees < 0.5,
    occlusionIntersectionRecorded: occluded.report.success && occluded.report.observation.commonPointCount === 11 && occluded.report.observation.droppedPointIds.includes('point-4'),
    noMotionRejected: !noMotion.report.success && noMotion.report.failures[0]?.code === 'no-motion',
    halfTurnRejected: !halfTurn.report.success && halfTurn.report.failures[0]?.code === 'no-plausible-candidate',
    reprojectionSamplesComplete: first.every(item => item.report.candidates.every(candidate =>
      candidate.reprojection.projectedSamples === candidate.fit.inlierPointIds.length * item.report.observation.frameCount
      && candidate.reprojection.unprojectableSamples === 0)),
    candidatesRemainNonExecutable: allCandidates.every(candidate => !candidate.executionReady && !candidate.engineeringValidation && candidate.axisSignAmbiguous),
    noRealImageInferenceClaim: first.every(item => item.report.realImageInference === false),
  };
  const report = {
    schema: 'robomo.joint-candidate-evidence/1.0',
    scope: 'synthetic-world-correspondence-kinematic-candidates',
    syntheticFixtures: true,
    realImageInference: false,
    engineeringValidation: false,
    deterministic,
    coreSha256: createHash('sha256').update(firstJson).digest('hex'),
    assertions,
    limitations: [
      '输入是已完成运动分件、跨帧对应与米制世界坐标恢复的合成点轨迹；不执行图像分割、深度估计、相机标定或真实图像推断。',
      '只输出观测区间内的旋转/滑动运动学候选，不生成 URDF/SDF、质量惯量、碰撞体或可执行机构。',
      '旋转轴符号、枢轴沿轴位置与滑动原点沿轴位置仍存在观测歧义；人工确认不授予工程执行能力。',
      '当前回归证明已知参数合成夹具上的数值行为，不证明任意真实机器人、网格级接触或物理可执行性。',
    ],
    fixtures: first,
  };
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'joint-candidate-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  for (const [name, passed] of Object.entries(assertions)) console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
  console.log(`hingeAxisErrorDegrees=${hinge.metrics.axisErrorDegrees} hingePivotErrorMetres=${hinge.metrics.pivotErrorMetres} hingeRangeUpperError=${hinge.metrics.rangeUpperError}`);
  console.log(`hingeRmseMetres=${hinge.report.candidates[0].fit.rmseMetres} hingeReprojectionRmsePixels=${hinge.report.candidates[0].reprojection.rmsePixels}`);
  console.log(`prismaticAxisErrorDegrees=${prismatic.metrics.axisErrorDegrees} prismaticRangeUpperError=${prismatic.metrics.rangeUpperError}`);
  console.log(`prismaticRmseMetres=${prismatic.report.candidates[0].fit.rmseMetres} prismaticReprojectionRmsePixels=${prismatic.report.candidates[0].reprojection.rmsePixels}`);
  console.log(`report: ${join(outputDir, 'joint-candidate-report.json')}`);
  process.exitCode = Object.values(assertions).every(Boolean) ? 0 : 1;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

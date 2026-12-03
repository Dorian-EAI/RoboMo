#!/usr/bin/env node
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outputArg = process.argv[2];
const outputPath = outputArg
  ? resolve(outputArg)
  : resolve(root, '..', '..', 'research', 'rea', 'p1-2', 'room-interaction-report.json');
const workDir = mkdtempSync(join(tmpdir(), 'robomo-room-interaction-'));
const bundlePath = join(workDir, 'probe.mjs');

await build({
  stdin: {
    contents: `
      import { createRoomInteractionFixtures } from ${JSON.stringify(join(root, 'src/robot/room-interaction-fixtures.ts'))};
      import { validateRoomInteraction } from ${JSON.stringify(join(root, 'src/robot/room-interaction.ts'))};
      export function run() {
        return createRoomInteractionFixtures().map(scene => validateRoomInteraction(scene));
      }
    `,
    resolveDir: root,
    loader: 'ts',
    sourcefile: 'room-interaction-probe.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
  logLevel: 'error',
});

try {
  const { run } = await import(pathToFileURL(bundlePath).href);
  const first = run();
  const second = run();
  const deterministic = JSON.stringify(first) === JSON.stringify(second);
  const byId = new Map(first.map(result => [result.scenarioId, result]));
  const failedStages = (id) => byId.get(id).checks.filter(check => !check.passed).map(check => check.stage);
  const expectations = [
    { scenarioId: 'normal', passed: true, stages: [] },
    { scenarioId: 'door-blocked', passed: false, stages: ['door-sweep'] },
    { scenarioId: 'approach-blocked', passed: false, stages: ['approach'] },
    { scenarioId: 'base-relocated-reachable', passed: true, stages: [] },
    { scenarioId: 'base-relocated-unreachable', passed: false, stages: ['grasp-ik'] },
  ];
  const assertions = expectations.map(expected => {
    const result = byId.get(expected.scenarioId);
    const stages = result ? failedStages(expected.scenarioId) : ['missing'];
    return {
      scenarioId: expected.scenarioId,
      passed: Boolean(result) && result.success === expected.passed && JSON.stringify(stages) === JSON.stringify(expected.stages),
      expectedStatus: expected.passed ? 'passed' : 'failed',
      actualStatus: result?.status ?? 'missing',
      expectedFailedStages: expected.stages,
      actualFailedStages: stages,
    };
  });
  const report = {
    schema: 'robomo.room-interaction-evidence/1.0',
    scope: 'kinematic-layout',
    syntheticFixtures: true,
    deterministic,
    sweepMethod: 'sampled-obb-with-lipschitz-inflation',
    collisionMetric: 'SAT separation lower bound; negative values are approximate OBB overlap',
    failurePositionSemantics: 'sample base, proxy center, or grasp point; not an exact contact point',
    limitations: [
      'synthetic fixtures only; not HERON or arbitrary real-room evidence',
      'OBB proxies and conservative interval envelopes; not mesh-accurate collision',
      'straight translated robot-base route with constant yaw only',
      'position IK reachability only; no arm swept-collision, dynamics, grasping, or Real2Sim proof',
    ],
    assertions,
    results: first,
  };
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const result of first) {
    const failed = result.checks.filter(check => !check.passed).map(check => check.stage);
    console.log(`${result.success ? 'PASS' : 'FAIL'} ${result.scenarioId}: ${failed.length ? failed.join(', ') : 'all checks'}`);
  }
  const ok = deterministic && assertions.every(assertion => assertion.passed);
  console.log(`report: ${outputPath}`);
  process.exitCode = ok ? 0 : 1;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

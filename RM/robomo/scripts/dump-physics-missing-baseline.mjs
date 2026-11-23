#!/usr/bin/env node
/**
 * 审计用：把五类物理字段状态的等级判定与序列化结果全量落 JSON。
 * 改判定链前跑一次存档，改后再跑一次 diff；除预期字段外必须逐字节一致。
 */
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const irPath = join(packageRoot, 'src', 'robot', 'physics-ir.ts');
const entry = `
import { evaluatePhysicsLevel, createDefaultPhysicsIR } from ${JSON.stringify(irPath)};

const I = { ixx: 0.01, ixy: 0, ixz: 0, iyy: 0.01, iyz: 0, izz: 0.01 };
const BAD_I = { ixx: -0.01, ixy: 0, ixz: 0, iyy: 0.01, iyz: 0, izz: 0.01 };
function link(mass, inertia, missingFields, source = 'measured') {
  return {
    id: 'link_1', name: 'link_1',
    mass: { value: mass, source },
    centerOfMass: { value: [0, 0, 0], source },
    inertia: { value: inertia, source },
    colliders: [],
    material: { value: 'steel', source: 'manual' },
    missingFields,
  };
}
const joint = (extra) => ({
  id: 'joint_1', name: 'joint_1',
  position: { value: 0, source: 'default' },
  velocity: { value: 0, source: 'default' },
  lowerLimit: { value: -1, source: 'urdf' },
  upperLimit: { value: 1, source: 'urdf' },
  torqueLimit: { value: 10, source: 'urdf' },
  ...(extra ?? {}),
});

const cases = {
  normal: {
    ...createDefaultPhysicsIR(),
    links: { link_1: link(1.0, I, undefined) },
    joints: { joint_1: joint() },
  },
  missing_inertia: {
    ...createDefaultPhysicsIR(),
    links: { link_1: link(0, { ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, ['mass', 'inertia'], 'default') },
    joints: { joint_1: joint() },
  },
  missing_velocity_limit: {
    ...createDefaultPhysicsIR(),
    links: { link_1: link(1.0, I, undefined) },
    joints: { joint_1: joint({ velocityLimit: undefined, missingFields: ['velocityLimit'] }) },
  },
  zero_mass: {
    ...createDefaultPhysicsIR(),
    links: { link_1: link(0, I, undefined, 'manual') },
    joints: { joint_1: joint() },
  },
  invalid_inertia: {
    ...createDefaultPhysicsIR(),
    links: { link_1: link(1.0, BAD_I, undefined) },
    joints: { joint_1: joint() },
  },
};

export const dump = Object.fromEntries(Object.entries(cases).map(([name, physics]) => [name, {
  level: evaluatePhysicsLevel(physics),
  physics: JSON.parse(JSON.stringify(physics)),
}]));
`;

const workDir = mkdtempSync(join(tmpdir(), 'robomo-physics-baseline-'));
const outfile = join(workDir, 'dump.mjs');
await build({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'dump.ts' },
  bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error',
});
const { dump } = await import(pathToFileURL(outfile).href);
console.log(JSON.stringify(dump, null, 2));
rmSync(workDir, { recursive: true, force: true });

#!/usr/bin/env node
/**
 * 真实 URDF 栈验收：把工作台示例 6 轴 URDF 交给 Python 的
 * parse_urdf_text / inverse_kinematics / check_environment_collision，
 * 对着铰接资产的抓取点求解，并检查整臂碰撞球是否撞到柜体。
 *
 * 这是**站位研究**，不是门禁：单一地面站位无法同时满足「够到全部目标」
 * 和「整臂不碰柜体」，默认站位下报失败是预期结论。换站位用
 *   ROBOMO_GRASP_STANDOFF=0.35 npm run study:urdf-placement
 * 对照 0.20 / 0.35 / 0.50 m 三档的残差与穿透，决定是否需要移动底盘/升降柱。
 */
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const standoff = Number(process.env.ROBOMO_GRASP_STANDOFF ?? 0.2);
const assetFiles = [
  join(packageRoot, 'public', 'models', 'heron-t0059-cabinet.glb'),
  join(packageRoot, 'public', 'models', 'heron-t0195-oven.glb'),
];

const modules = {
  articulated: join(packageRoot, 'src', 'robot', 'articulated-glb.ts'),
  interaction: join(packageRoot, 'src', 'robot', 'interaction-targets.ts'),
  urdf: join(packageRoot, 'src', 'robot', 'urdf-loader.ts'),
};

const entry = `
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseArticulatedGLB, extractArticulatedRig, buildArticulatedRigNodes, linkWorldMatrix } from ${JSON.stringify(modules.articulated)};
import { computeInteractionTargets } from ${JSON.stringify(modules.interaction)};
import { generateSampleURDF } from ${JSON.stringify(modules.urdf)};

const floorOf = (rig) => Math.min(...rig.links
  .filter(link => link.aabb).map(link => link.aabb.min[2]));

function withCollisions(source) {
  const open = '<visual>';
  const close = '</visual>';
  let out = '';
  let cursor = 0;
  while (true) {
    const start = source.indexOf(open, cursor);
    if (start < 0) { out += source.slice(cursor); break; }
    const end = source.indexOf(close, start);
    if (end < 0) { out += source.slice(cursor); break; }
    out += source.slice(cursor, end + close.length);
    const body = source.slice(start + open.length, end).replace(/<material[^>]*>/g, '');
    out += '<collision>' + body + '</collision>';
    cursor = end + close.length;
  }
  return out;
}

export function buildJob(filePath, standoff = 0.2) {
  const bytes = readFileSync(filePath);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { gltf } = parseArticulatedGLB(buffer);
  const rig = extractArticulatedRig(gltf, { asset_id: filePath.split('/').pop() });
  const floor = floorOf(rig);
  const targets = computeInteractionTargets(rig);
  const root = buildArticulatedRigNodes(rig);

  // 资产连杆 AABB → 世界空间 OBB；用「球 vs OBB」精确判定，
  // 不再把柜体膨胀成单个大球（那会在 0.2 m 站位下制造大量假碰撞）。
  const obstacles = rig.links.filter(link => link.aabb).map(link => {
    const m = linkWorldMatrix(root, link.name);
    const box = link.aabb;
    const center = new THREE.Vector3(
      (box.min[0] + box.max[0]) / 2,
      (box.min[1] + box.max[1]) / 2,
      (box.min[2] + box.max[2]) / 2,
    ).applyMatrix4(m);
    const rotation = new THREE.Matrix4().extractRotation(m);
    const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(axis =>
      new THREE.Vector3(axis[0], axis[1], axis[2]).applyMatrix4(rotation).normalize().toArray());
    return {
      link: link.name,
      center: center.toArray(),
      half: [(box.max[0] - box.min[0]) / 2, (box.max[1] - box.min[1]) / 2, (box.max[2] - box.min[2]) / 2],
      axes,
    };
  });

  const jobs = [];
  for (const target of targets) {
    const point = [...target.point];
    point[2] -= floor;                       // 资产地面挪到 0
    // point 已经把地面挪到 0，基座 z 也必须是 0（不是原始 floor 值）
    const base = [point[0] + target.normal[0] * standoff,
                  point[1] + target.normal[1] * standoff, 0];
    const armPoint = [point[0] - base[0], point[1] - base[1], point[2] - base[2]];
    const armObstacles = obstacles.map(item => ({
      link: item.link,
      center: [item.center[0] - base[0], item.center[1] - base[1], item.center[2] - base[2]],
      half: item.half,
      axes: item.axes,
    }));
    jobs.push({
      joint: target.joint, link: target.link, source: target.source,
      arm_point: armPoint, obstacles: armObstacles,
      reach_m: Math.hypot(...armPoint),
    });
  }
  return {
    asset_id: filePath.split('/').pop(),
    // 示例 URDF 只有 visual 没有 collision：按 visual 几何 1:1 补碰撞体用于验收，
    // 素材来源仍是同一个 URDF，不凭空编尺寸。
    urdf_text: withCollisions(generateSampleURDF()),
    end_link: 'end_effector',
    floor,
    jobs,
  };
}
`;

const workDir = mkdtempSync(join(tmpdir(), 'robomo-urdf-grasp-'));
const bundlePath = join(workDir, 'job-entry.mjs');
await build({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'job-entry.ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: bundlePath, logLevel: 'error',
});
const { buildJob } = await import(pathToFileURL(bundlePath).href);

const pythonScript = join(here, 'urdf_grasp_check.py');
let failures = 0;
for (const asset of assetFiles) {
  const name = asset.split('/').pop();
  const job = buildJob(asset, standoff);
  const jobPath = join(workDir, `${name}.json`);
  writeFileSync(jobPath, JSON.stringify(job));
  const python = spawnSync('python3', [pythonScript, '--input', jobPath], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONPATH: join(packageRoot, '..', 'robomotion', 'src') },
  });
  if (python.status !== 0) {
    failures++;
    console.error(`❌ ${name}: ${python.stderr || python.stdout}`);
    continue;
  }
  process.stdout.write(python.stdout);
  if (python.stdout.includes('❌')) failures++;
}
rmSync(workDir, { recursive: true, force: true });
console.log(`\n站位 ${standoff} m：失败 ${failures}。这是研究脚本，不接入 npm run verify。`);
process.exit(failures === 0 ? 0 : 1);

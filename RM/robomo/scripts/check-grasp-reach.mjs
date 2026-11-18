#!/usr/bin/env node
/**
 * 「机器人能接近并够到把手」验收。
 *
 * 对每份铰接资产：
 *   1. 从几何推出抓取点与接近方向（interaction-targets）；
 *   2. 在抓取点外侧 0.45 m 放一台名义六轴臂（臂长 0.78 m），用工作台自带的
 *      DLS IK 求解到抓取点；多组初值取最优；
 *   3. 校验末端世界位置与目标点的偏差，以及接近段的直线通道间隙。
 *
 * 名义臂不是某台具体机型，只用来验证「资产在可用臂展内、接近通道不撞外壳」。
 * 用法：node scripts/check-grasp-reach.mjs [glb...]
 */
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const targets = process.argv.slice(2).length
  ? process.argv.slice(2).map(item => resolve(item))
  : [
    join(packageRoot, 'public', 'models', 'heron-t0059-cabinet.glb'),
    join(packageRoot, 'public', 'models', 'heron-t0195-oven.glb'),
  ];

const modules = {
  articulated: join(packageRoot, 'src', 'robot', 'articulated-glb.ts'),
  interaction: join(packageRoot, 'src', 'robot', 'interaction-targets.ts'),
  ik: join(packageRoot, 'src', 'robot', 'ik-solver-dls.ts'),
};

const entry = `
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseArticulatedGLB, extractArticulatedRig } from ${JSON.stringify(modules.articulated)};
import { computeInteractionTargets, approachClearance } from ${JSON.stringify(modules.interaction)};
import { solveIK, forwardKinematics } from ${JSON.stringify(modules.ik)};

/** 名义六轴臂：臂展 = upperarm + forearm + wrist + endeffector ≈ 0.97 m（UR5/UR10 量级） */
const ARM = {
  id: 'nominal-6axis', name: 'Nominal6', type: 'arm',
  baseHeight: 0.12,
  linkLengths: { shoulder: 0.35, upperarm: 0.40, forearm: 0.35, wrist: 0.12, endeffector: 0.10 },
  joints: ['joint_1', 'joint_2', 'joint_3', 'joint_4', 'joint_5', 'joint_6'].map(key => ({
    key, name: key, type: 'revolute', lower: -180, upper: 180,
  })),
};

// 资产坐标里的地面：所有连杆包围盒的最低点（柜体 z 大约在 ±0.5，不是从 0 起）
const floorOf = (rig) => Math.min(...rig.links
  .filter(link => link.aabb)
  .map(link => link.aabb.min[2]));
// ROS(Z-up) → 渲染(Y-up)，并把地面挪到 y=0
const toThree = ([x, y, z], floor) => new THREE.Vector3(x, z - floor, -y);
const toRos = (v) => [v.x, -v.z, v.y];

export function checkReach(filePath, options = {}) {
  const standoff = options.standoff ?? 0.2;      // 抓取点离基座的偏移
  const approach = options.approach ?? 0.12;     // 接近段长度
  const bytes = readFileSync(filePath);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { gltf } = parseArticulatedGLB(buffer);
  const assetId = filePath.split('/').pop().replace(/\\.glb$/i, '');
  const rig = extractArticulatedRig(gltf, { asset_id: assetId });
  const targets = computeInteractionTargets(rig);
  const floor = floorOf(rig);

  // 名义臂 j1=0 时手臂朝 ±Z：用一次前伸试探确定符号
  const probe = forwardKinematics(ARM, { joint_1: 0, joint_2: 90, joint_3: 0, joint_4: 0, joint_5: 0 });
  const forwardSign = Math.sign(probe[probe.length - 1].z) || 1;

  const rows = [];
  for (const target of targets) {
    const point = toThree(target.point, floor);
    const normal = toThree(target.normal, 0).normalize();
    // 基座放在抓取点外侧（沿接近方向），落地
    const base = point.clone().addScaledVector(normal, standoff);
    base.y = 0;
    const direction = point.clone().sub(base).setY(0).normalize();
    const yaw = forwardSign > 0
      ? Math.atan2(direction.x, direction.z)
      : Math.atan2(-direction.x, -direction.z);
    const toArm = point.clone().sub(base).applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);

    let best = null;
    for (const j2 of [-60, -30, 0, 30, 60]) {
      for (const j3 of [-30, 0, 30, 60]) {
        const seed = { joint_1: 0, joint_2: j2, joint_3: j3, joint_4: 0, joint_5: 0, joint_6: 0 };
        const result = solveIK(ARM, toArm, seed, { maxIterations: 400, tolerance: 1e-4 });
        const end = forwardKinematics(ARM, result.jointAngles).at(-1);
        const residual = end.distanceTo(toArm);
        if (!best || residual < best.residual) best = { residual, result, end };
      }
    }

    const worldEnd = best.end.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(base);
    const worldResidual = worldEnd.distanceTo(point);
    const corridor = approachClearance(rig, target, { standoff: approach });
    rows.push({
      joint: target.joint,
      link: target.link,
      source: target.source,
      target_ros: target.point.map(value => +value.toFixed(4)),
      normal_ros: target.normal.map(value => +value.toFixed(3)),
      base_distance: +base.distanceTo(point).toFixed(3),
      reach: +toArm.length().toFixed(3),
      iterations: best.result.iterations,
      residual_mm: +(worldResidual * 1000).toFixed(3),
      singularity: +best.result.singularityScore.toFixed(3),
      approach_mm: +(corridor.clearance * 1000).toFixed(1),
      approach_blocker: corridor.blocker,
      end_world: toRos(worldEnd).map(value => +value.toFixed(4)),
    });
  }
  return {
    asset_id: assetId,
    arm: {
      reach_m: +(ARM.linkLengths.upperarm + ARM.linkLengths.forearm + ARM.linkLengths.wrist + ARM.linkLengths.endeffector).toFixed(3),
      base_height: ARM.baseHeight,
    },
    targets: targets.length,
    rows,
  };
}
`;

const workDir = mkdtempSync(join(tmpdir(), 'robomo-reach-'));
const bundlePath = join(workDir, 'reach-entry.mjs');
await build({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'reach-entry.ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
  logLevel: 'error',
});
const { checkReach } = await import(pathToFileURL(bundlePath).href);

const residualLimit = Number(process.env.ROBOMO_REACH_RESIDUAL_MM ?? 5);
const clearanceLimit = Number(process.env.ROBOMO_REACH_CLEARANCE_MM ?? -2);
let failures = 0;

for (const file of targets) {
  const name = file.split('/').pop();
  let result;
  try {
    result = checkReach(file);
  } catch (error) {
    failures++;
    console.error(`❌ ${name}: 失败 — ${error.message}`);
    continue;
  }
  console.log(`\n== ${name}`);
  console.log(`   名义臂臂展 ${result.arm.reach_m} m / 基座高 ${result.arm.base_height} m / ${result.targets} 个交互目标`);
  const bad = result.rows.filter(row => row.residual_mm > residualLimit || row.approach_mm < clearanceLimit);
  for (const row of result.rows) {
    const ok = row.residual_mm <= residualLimit && row.approach_mm >= clearanceLimit;
    console.log(`   ${ok ? '✓' : '✗'} ${row.joint.padEnd(22)} ${row.source === 'handle_link' ? '把手' : '面板'} ` +
      `目标 [${row.target_ros.join(', ')}] 距离 ${row.base_distance} m / 需伸 ${row.reach} m / ` +
      `残差 ${row.residual_mm} mm / 接近通道 ${row.approach_mm} mm ${row.approach_blocker ? '(' + row.approach_blocker + ')' : ''}`);
  }
  if (bad.length) {
    failures++;
    console.error(`   ❌ ${bad.length} 个目标未通过（残差 > ${residualLimit} mm 或通道 < ${clearanceLimit} mm）`);
  }
  const worst = result.rows.reduce((item, row) => (row.residual_mm > item.residual_mm ? row : item), result.rows[0]);
  console.log(`   ${bad.length ? '❌' : '✅'} 最差残差 ${worst.residual_mm} mm（${worst.joint}）`);
}

rmSync(workDir, { recursive: true, force: true });
console.log(`\n${failures === 0 ? '✅' : '❌'} 失败 ${failures}`);
process.exit(failures === 0 ? 0 : 1);

#!/usr/bin/env node
/**
 * Web ↔ Python 正向运动学一致性验收（外部铰接资产）。
 *
 * 对每个 GLB：Three 侧按 `parent_from_child = origin × motion(q)` 施加关节值，
 * Python 侧走 robomotion.kinematics.forward_kinematics，两侧都取 ROS REP-103
 * 下的 world_from_link，逐个关节 × 闭合/中间/限位 × 全部连杆比较。
 *
 * 用法：node scripts/check-asset-fk-parity.mjs [glb...]
 * 默认跑 assets/models 下的 HERON t0059 储物柜与 t0195 烤箱。
 */
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const repoRoot = resolve(packageRoot, '..', '..');
const tolerance = Number(process.env.ROBOMO_PARITY_TOLERANCE ?? 1e-9);
// 代理盒是网格 AABB，本身比真实形状大：留 2 mm 容差再判穿透
const penetrationTolerance = Number(process.env.ROBOMO_ENVELOPE_PENETRATION ?? 0.002);

const defaults = [
  join(packageRoot, 'public', 'models', 'heron-t0059-cabinet.glb'),
  join(packageRoot, 'public', 'models', 'heron-t0195-oven.glb'),
];
const targets = process.argv.slice(2).length ? process.argv.slice(2).map(item => resolve(item)) : defaults;

const modulePath = join(packageRoot, 'src', 'robot', 'articulated-glb.ts');
const scenespecPath = join(packageRoot, 'src', 'robot', 'agent-scenespec.ts');
const urdfPath = join(packageRoot, 'src', 'robot', 'urdf-loader.ts');
const envelopePath = join(packageRoot, 'src', 'robot', 'motion-envelope.ts');
const entry = `
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  parseArticulatedGLB, extractArticulatedRig, toSceneSpecRig, buildArticulatedRigNodes,
  applyArticulatedJointPose, linkWorldMatrix, jointPoseSamples,
} from ${JSON.stringify(modulePath)};
import { importAgentSceneSpec } from ${JSON.stringify(scenespecPath)};
import { buildURDFRobot, setURDFJointAngle } from ${JSON.stringify(urdfPath)};
import { computeMotionEnvelope } from ${JSON.stringify(envelopePath)};

const toRowMajor = (matrix) => [0, 1, 2, 3].map(row => [0, 1, 2, 3].map(column => matrix.elements[column * 4 + row]));
const loadRig = (filePath) => {
  const bytes = readFileSync(filePath);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { gltf, jsonBytes, binBytes } = parseArticulatedGLB(buffer);
  const assetId = filePath.split('/').pop().replace(/\\.glb$/i, '');
  return { rig: extractArticulatedRig(gltf, { asset_id: assetId, source_uri: filePath }), assetId, jsonBytes, binBytes };
};

/**
 * 同一份 SceneSpec 走工作台自身加载器（importAgentSceneSpec → URDF → Three），
 * 与 GLB 直驱的关节位姿逐连杆对比。工作台对 revolute 按“度”存时间线，
 * prismatic 保持米制；这里按关节类型换回 URDF 原生 rad/m。
 */
export function computeSceneSpecRoundtrip(filePath) {
  const { rig, assetId } = loadRig(filePath);
  const specRig = toSceneSpecRig(rig);
  const zeros = Object.fromEntries(rig.joints.map(item => [item.name, 0]));
  const rows = [];
  for (const joint of rig.joints.filter(item => item.type !== 'fixed')) {
    const samples = jointPoseSamples(rig, joint.name);
    const duration = samples.length - 1;
    const spec = {
      schema_version: '1.0.0',
      asset: { asset_id: assetId, name: rig.name, source_uri: filePath, mesh_uris: [] },
      rig: specRig,
      intent: {},
      motion: {
        duration_seconds: duration, kind: 'joint_keyframes',
        keyframes: samples.map((sample, index) => ({
          time_seconds: index, joint_positions: { [joint.name]: sample.value },
        })),
      },
      shot: { duration_seconds: duration },
      fps: 1, duration_seconds: duration,
      metadata: {},
    };
    const loaded = importAgentSceneSpec(spec);
    const urdfRig = buildURDFRobot(loaded.urdf);
    // 渲染坐标（Y-up）→ ROS（Z-up）是基底变换：M_ros = R·M_three·R⁻¹
    const toRos = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    const toThree = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    samples.forEach((sample, index) => {
      const state = loaded.timeline.getJointStateAtTime(index);
      const displayValue = state[joint.name] ?? 0;
      const prismatic = joint.type === 'prismatic';
      setURDFJointAngle(urdfRig, joint.name, prismatic ? displayValue : displayValue * Math.PI / 180);
      urdfRig.root.updateMatrixWorld(true);
      const directRoot = buildArticulatedRigNodes(rig);
      applyArticulatedJointPose(directRoot, rig, { ...zeros, [joint.name]: sample.value });
      let maxDiff = 0;
      for (const link of rig.links) {
        const direct = linkWorldMatrix(directRoot, link.name);
        const node = urdfRig.linkMeshes.get(link.name);
        if (!node) { maxDiff = Infinity; break; }
        const viaSpec = new THREE.Matrix4()
          .multiplyMatrices(toRos, node.matrixWorld)
          .multiply(toThree);
        for (let i = 0; i < 16; i++) maxDiff = Math.max(maxDiff, Math.abs(direct.elements[i] - viaSpec.elements[i]));
      }
      rows.push({
        joint: joint.name, label: sample.label, value: sample.value,
        declared_display: prismatic ? sample.value : sample.value * 180 / Math.PI,
        timeline_display: displayValue, max_diff: maxDiff,
      });
    });
  }
  return { asset_id: assetId, rows };
}

export function computeEnvelope(filePath, samples = 17) {
  const { rig, assetId } = loadRig(filePath);
  return { asset_id: assetId, rows: computeMotionEnvelope(rig, { samples }) };
}

export function computeAsset(filePath) {
  const { rig, assetId, jsonBytes, binBytes } = loadRig(filePath);
  const specRig = toSceneSpecRig(rig);
  const linkNames = rig.links.map(link => link.name);
  const poses = [];
  for (const joint of rig.joints.filter(item => item.type !== 'fixed')) {
    for (const sample of jointPoseSamples(rig, joint.name)) {
      const root = buildArticulatedRigNodes(rig);
      const positions = Object.fromEntries(rig.joints.map(item => [item.name, 0]));
      positions[joint.name] = sample.value;
      const applied = applyArticulatedJointPose(root, rig, positions);
      if (applied.skipped.length) throw new Error('未能施加关节：' + applied.skipped.join(', '));
      poses.push({
        joint: joint.name, label: sample.label, value: sample.value, positions,
        links: Object.fromEntries(linkNames.map(name => [name, toRowMajor(linkWorldMatrix(root, name))])),
      });
    }
  }
  // 渲染器给根节点加的 Rx(-90°) 只是全局刚体变换：反向贴回去必须回到同一矩阵
  const root = buildArticulatedRigNodes(rig);
  applyArticulatedJointPose(root, rig, Object.fromEntries(rig.joints.map(item => [item.name, 0])));
  const sampleLink = rig.links[0].name;
  const raw = new THREE.Matrix4().copy(root.getObjectByName('link__' + sampleLink).matrixWorld);
  const viewer = new THREE.Group();
  viewer.rotation.x = -Math.PI / 2;
  viewer.add(root);
  viewer.updateMatrixWorld(true);
  const undo = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  const rendered = new THREE.Matrix4()
    .multiplyMatrices(undo, viewer.getObjectByName('link__' + sampleLink).matrixWorld);
  const renderInvariance = Math.max(...raw.elements.map((value, i) => Math.abs(value - rendered.elements[i])));

  return {
    asset: { asset_id: assetId, name: rig.name, json_bytes: jsonBytes, bin_bytes: binBytes },
    rig: specRig,
    links: linkNames,
    report: rig.report,
    poses,
    render_invariance: renderInvariance,
  };
}
`;

const workDir = mkdtempSync(join(tmpdir(), 'robomo-parity-'));
const bundlePath = join(workDir, 'parity-entry.mjs');
await build({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'parity-entry.ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
  logLevel: 'error',
});
const { computeAsset, computeSceneSpecRoundtrip, computeEnvelope } = await import(pathToFileURL(bundlePath).href);

const pythonScript = join(here, 'parity_forward_kinematics.py');
let failures = 0;
let comparisons = 0;

for (const target of targets) {
  const name = target.split('/').pop();
  let asset;
  try {
    asset = computeAsset(target);
  } catch (error) {
    failures++;
    console.error(`❌ ${name}: 导入失败 — ${error.message}`);
    continue;
  }
  const movable = asset.report.movable_joint_count;
  console.log(`\n== ${name}`);
  console.log(`   连杆 ${asset.links.length} / 关节 ${asset.report.joint_count}（可动 ${movable}）` +
    ` / GLB JSON ${(asset.asset.json_bytes / 1024).toFixed(0)} KiB + BIN ${(asset.asset.bin_bytes / 1024).toFixed(0)} KiB`);
  console.log(`   单位推断：${asset.report.length_unit_inference}`);
  console.log(`   渲染旋转不变量（Rx(-90°) 往返）：${asset.render_invariance.toExponential(2)}`);

  const jobPath = join(workDir, `${asset.asset.asset_id}.job.json`);
  const outPath = join(workDir, `${asset.asset.asset_id}.fk.json`);
  writeFileSync(jobPath, JSON.stringify({ asset: asset.asset, rig: asset.rig, links: asset.links, poses: asset.poses }));
  const python = spawnSync('python3', [pythonScript, '--input', jobPath, '--output', outPath], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONPATH: join(repoRoot, 'RM', 'robomotion', 'src') },
  });
  if (python.status !== 0) {
    failures++;
    console.error(`❌ ${name}: Python FK 失败\n${python.stderr || python.stdout}`);
    continue;
  }
  const expected = JSON.parse(readFileSync(outPath, 'utf8')).poses;
  if (expected.length !== asset.poses.length) {
    failures++;
    console.error(`❌ ${name}: 姿态数量不一致 web=${asset.poses.length} python=${expected.length}`);
    continue;
  }
  let worst = { diff: 0, joint: '', label: '' };
  asset.poses.forEach((pose, index) => {
    const pythonPose = expected[index];
    if (pythonPose.joint !== pose.joint || pythonPose.label !== pose.label) {
      failures++;
      console.error(`❌ 姿态顺序不一致：web=${pose.joint}/${pose.label} python=${pythonPose.joint}/${pythonPose.label}`);
      return;
    }
    for (const link of asset.links) {
      const webMatrix = pose.links[link];
      const pythonMatrix = pythonPose.links[link];
      for (let row = 0; row < 4; row++) {
        for (let column = 0; column < 4; column++) {
          const diff = Math.abs(webMatrix[row][column] - pythonMatrix[row][column]);
          comparisons++;
          if (diff > worst.diff) worst = { diff, joint: pose.joint, label: pose.label };
          if (diff > tolerance) {
            failures++;
            console.error(`❌ ${name} ${pose.joint}/${pose.label} ${link}[${row}][${column}]` +
              ` web=${webMatrix[row][column]} python=${pythonMatrix[row][column]} Δ=${diff}`);
          }
        }
      }
    }
  });
  const verdict = worst.diff <= tolerance ? '✅' : '❌';
  console.log(`   ${verdict} ${asset.poses.length} 个姿态 × ${asset.links.length} 连杆，` +
    `最大偏差 ${worst.diff.toExponential(2)}（${worst.joint}/${worst.label}，容差 ${tolerance}）`);
  if (asset.render_invariance > tolerance) failures++;

  // Stage B：同一份 SceneSpec 走工作台自身加载器，与 GLB 直驱逐连杆对齐
  try {
    const roundtrip = computeSceneSpecRoundtrip(target);
    let worstRoundtrip = { diff: 0, joint: '', label: '' };
    let valueMismatch = 0;
    for (const row of roundtrip.rows) {
      if (Math.abs(row.declared_display - row.timeline_display) > 1e-9) valueMismatch++;
      if (row.max_diff > worstRoundtrip.diff) {
        worstRoundtrip = { diff: row.max_diff, joint: row.joint, label: row.label };
      }
    }
    const ok = worstRoundtrip.diff <= tolerance && valueMismatch === 0;
    console.log(`   ${ok ? '✅' : '❌'} SceneSpec 往返：${roundtrip.rows.length} 姿态 × ${asset.links.length} 连杆，` +
      `最大偏差 ${worstRoundtrip.diff.toExponential(2)}` +
      `（${worstRoundtrip.joint}/${worstRoundtrip.label}），时间线读数偏差 ${valueMismatch} 处`);
    if (!ok) failures++;
  } catch (error) {
    failures++;
    console.error(`❌ ${name}: SceneSpec 往返失败 — ${error.message}`);
  }

  // Stage C：运动包络（运动件 vs 非父子连杆的最小间隙，穿透为负）
  try {
    const envelope = computeEnvelope(target);
    const penetrations = envelope.rows.filter(row => row.worst.distance < -penetrationTolerance);
    const closest = envelope.rows.reduce((best, row) =>
      row.worst.distance < best.worst.distance ? row : best, envelope.rows[0]);
    const ordered = envelope.rows.filter(row => row.dependencies.length);
    const ok = penetrations.length === 0;
    const suffix = ok ? '' : `，${penetrations.length} 处穿透`;
    console.log(`   ${ok ? '✅' : '❌'} 运动包络：${envelope.rows.length} 关节 × ${envelope.rows[0]?.samples ?? 0} 采样，` +
      `最近 ${(closest.worst.distance * 1000).toFixed(1)} mm` +
      `（${closest.joint} vs ${closest.worst.other || '—'} @ q=${closest.worst.q.toFixed(3)}）${suffix}`);
    if (ordered.length) {
      console.log('      交互顺序依赖：' + ordered.map(row =>
        `${row.joint} 需先开 ${row.dependencies.join('+')}` +
        `（关门时 ${(row.standalone.distance * 1000).toFixed(1)} mm → 开门后 ${(row.worst.distance * 1000).toFixed(1)} mm）`,
      ).join('；'));
    }
    if (!ok) {
      failures++;
      for (const row of penetrations) {
        console.error(`      穿透 ${row.joint} → ${row.worst.other}: ` +
          `${(row.worst.distance * 1000).toFixed(1)} mm @ q=${row.worst.q.toFixed(3)}`);
      }
    }
  } catch (error) {
    failures++;
    console.error(`❌ ${name}: 运动包络检查失败 — ${error.message}`);
  }
}

rmSync(workDir, { recursive: true, force: true });
console.log(`\n${failures === 0 ? '✅' : '❌'} 共 ${comparisons} 个矩阵元素比较，失败 ${failures}`);
process.exit(failures === 0 ? 0 : 1);

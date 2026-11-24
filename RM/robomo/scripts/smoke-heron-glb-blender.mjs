#!/usr/bin/env node
/**
 * P0-1 第二轮：同一条 HERON 抽屉轨迹，Blender 用**真实 GLB 网格**出片。
 *
 * 本脚本只跑 Blender 侧：生成 mesh-rig SceneSpec → robomotion recompile --render
 * → QA / ffprobe / 同时间点抽帧。Web 侧仍使用 AABB 代理，双方的关节姿态由
 * `npm run smoke:heron-shot` 的既有证据保证一致；这里验收的是「保真网格能进出片链路」。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const repoRoot = resolve(packageRoot, '..', '..');
const output = resolve(process.argv[2] ?? join(repoRoot, '.screenshots', 'heron-glb'));
await mkdir(output, { recursive: true });

const glbPath = join(packageRoot, 'public', 'models', 'heron-t0059-cabinet.glb');
const specPath = join(output, 'scene_spec.json');

const entry = `
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  parseArticulatedGLB, extractArticulatedRig, toSceneSpecRig, toSceneSpecRigWithGLBMeshes,
} from ${JSON.stringify(join(packageRoot, 'src/robot/articulated-glb.ts'))};
import { importAgentSceneSpec, exportAgentSceneSpec } from ${JSON.stringify(join(packageRoot, 'src/robot/agent-scenespec.ts'))};
import { buildURDFRobot, computeURDFPlacement } from ${JSON.stringify(join(packageRoot, 'src/robot/urdf-loader.ts'))};
import { createDefaultTimeline } from ${JSON.stringify(join(packageRoot, 'src/robot/robot-timeline.ts'))};
import { createKinematicPhysicsIR } from ${JSON.stringify(join(packageRoot, 'src/robot/physics-ir.ts'))};

export function buildSpec(glbPath, outPath) {
  const bytes = readFileSync(glbPath);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { gltf } = parseArticulatedGLB(buffer);
  const assetId = glbPath.split('/').pop().replace(/\\.glb$/i, '');
  const rig = extractArticulatedRig(gltf, { asset_id: assetId, source_uri: glbPath });
  const movable = rig.joints.filter(j => j.type !== 'fixed').map(j => j.name);
  const fps = 12, duration = 2;
  const timeline = createDefaultTimeline(movable, assetId);
  timeline.duration = duration;
  timeline.fps = fps;
  const drawer = 'drawer_r1c1_slide';
  timeline.tracks.find(t => t.targetId === drawer).keyframes = [
    { id: 'closed', time: 0, value: 0, easing: 'linear' },
    { id: 'open', time: duration, value: 0.18 * 180 / Math.PI, easing: 'easeInOut' },
  ];
  const cameraState = { position: [0.45, 0.55, 1.3], target: [0, 0.3, 0.14], up: [0, 1, 0], fov: 40 };
  timeline.getTracksByType('camera')[0].keyframes = [
    { id: 'cam', time: 0, value: cameraState, easing: 'linear' },
  ];
  const sha = createHash('sha256').update(bytes).digest('hex');
  const meshRig = toSceneSpecRigWithGLBMeshes(rig, glbPath);
  const source = {
    schema_version: '1.0.0',
    asset: {
      asset_id: assetId, name: rig.name, source_uri: glbPath,
      source_sha256: sha, mesh_uris: [glbPath],
      provenance: { source_type: 'observed', source_uri: glbPath, source_hash: 'sha256:' + sha },
      metadata: { asset_root: glbPath.slice(0, glbPath.lastIndexOf('/')) },
    },
    rig: meshRig,
    intent: {},
    motion: { duration_seconds: duration },
    shot: { duration_seconds: duration, sensor_width_mm: 36 },
    fps, duration_seconds: duration,
    metadata: { resolution: [640, 360], render_engine: 'CYCLES', render_samples: 16 },
  };
  // 放置契约仍按 AABB rig 计算：mesh 视觉在 Web 侧会回退占位盒，不能拿来算 P。
  const placementSource = { ...source, rig: toSceneSpecRig(rig) };
  const placement = computeURDFPlacement(buildURDFRobot(importAgentSceneSpec(placementSource).urdf));
  const spec = exportAgentSceneSpec(source, timeline,
    Object.fromEntries(movable.map(name => [name, 0])), cameraState, {
      physics_ir: createKinematicPhysicsIR(
        rig.joints.filter(j => j.type !== 'fixed').map(j => ({
          key: j.name, name: j.name,
          lower: j.limit.lower * 180 / Math.PI, upper: j.limit.upper * 180 / Math.PI,
        })), rig.links.map(l => l.name)),
      environment_preset: 'minimal-white', scene_objects: [], effects: [],
    }, placement);
  const meshVisuals = spec.rig.links.reduce((total, link) =>
    total + link.visuals.filter(v => v.kind === 'mesh' && v.mesh_uri?.endsWith('.glb')).length, 0);
  if (meshVisuals !== 9) throw new Error('GLB mesh 视觉数量不是 9: ' + meshVisuals);
  writeFileSync(outPath, JSON.stringify(spec, null, 2));
  return { drawer, fps, duration, meshVisuals };
}
`;

const bundlePath = join(output, 'glb-spec-entry.mjs');
await esbuild({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'glb-spec-entry.ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: bundlePath, logLevel: 'error',
});
const { buildSpec } = await import(pathToFileURL(bundlePath).href);
const shot = buildSpec(glbPath, specPath);
console.log(`A. mesh-rig SceneSpec: ${shot.meshVisuals} 个 GLB 视觉 / ${shot.duration}s @ ${shot.fps}fps`);

const blenderOut = join(output, 'blender');
const recompile = spawnSync('uv', [
  'run', 'robomotion', 'recompile',
  '--scene-spec', specPath,
  '--out', blenderOut,
  '--render',
], { cwd: join(repoRoot, 'RM', 'robomotion'), encoding: 'utf8', timeout: 600_000 });
if (recompile.status !== 0) {
  console.error(recompile.stdout);
  console.error(recompile.stderr);
  throw new Error('recompile 失败，退出码 ' + recompile.status);
}
const qa = JSON.parse(await readFile(join(blenderOut, 'qa_report.json'), 'utf8'));
assert.ok(qa.passed, 'Blender 侧数值 QA 未通过');
const video = join(blenderOut, 'preview.mp4');
const info = JSON.parse(execFileSync('ffprobe', [
  '-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'json', video,
], { encoding: 'utf8' })).streams[0];
assert.equal(info.codec_name, 'h264');
assert.ok(Number(info.nb_frames) >= 24);
const hashes = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', video, '-f', 'framemd5', '-'],
  { encoding: 'utf8' }).split('\n').filter(line => line && !line.startsWith('#'));
assert.ok(new Set(hashes.map(line => line.split(',').at(-1).trim())).size > 1, '视频帧无变化');

for (const [label, index] of [['closed', 0], ['mid', 12], ['open', Number(info.nb_frames) - 1]]) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `select=eq(n\\,${index})`,
    '-frames:v', '1', join(output, `blender-glb-${label}.png`)], { stdio: 'ignore' });
}
await writeFile(join(output, 'summary.json'), JSON.stringify({
  spec: specPath, video, qa_passed: qa.passed,
  codec: info.codec_name, width: info.width, height: info.height, frames: Number(info.nb_frames),
  mesh_visuals: shot.meshVisuals,
}, null, 2));
console.log(`✅ Blender 保真出片：${info.width}x${info.height} ${info.codec_name} ${info.nb_frames} 帧，QA 通过，抽帧在 ${output}`);

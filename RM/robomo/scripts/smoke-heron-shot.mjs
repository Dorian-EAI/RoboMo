#!/usr/bin/env node
/**
 * REA 交接第 3 步端到端：同一份 SceneSpec 两侧出片，同时间点对门板姿态。
 *
 * HERON 储物柜 GLB → AABB 代理 rig + 抽屉轨迹（0→0.18 m，easeInOut）+ 固定相机：
 *   A. 走真实导出器 exportAgentSceneSpec 生成唯一输入 scene_spec.json
 *   B. Web 工作台：导入 → 四级质检 → 离线逐帧导出 heron-web.mp4
 *   C. robomotion recompile --render：数值 QA 门 → Blender Cycles CPU → preview.mp4
 *   D. 两侧视频按相同时间点（0 s / 1 s / 末尾）抽帧，供门板姿态比对
 *
 * 用法：cd RM/robomo && node scripts/smoke-heron-shot.mjs [输出目录]
 * 依赖：Blender.app（或 PATH 中的 blender）、ffmpeg/ffprobe、Chrome/Edge（或 ROBOMO_CHROMIUM）、uv
 * 输出默认 <repo>/.screenshots/heron-shot（gitignored），summary.json 记录引擎与测试条件。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const repoRoot = resolve(packageRoot, '..', '..');
const output = resolve(process.argv[2] ?? join(repoRoot, '.screenshots', 'heron-shot'));
await mkdir(output, { recursive: true });

const glbPath = join(packageRoot, 'public', 'models', 'heron-t0059-cabinet.glb');
const specPath = join(output, 'scene_spec.json');
const blenderOut = join(output, 'blender');

// ===== A. 生成 SceneSpec（与工作台同一导出器）=====
const entry = `
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseArticulatedGLB, extractArticulatedRig, toSceneSpecRig } from ${JSON.stringify(join(packageRoot, 'src/robot/articulated-glb.ts'))};
import { exportAgentSceneSpec, importAgentSceneSpec } from ${JSON.stringify(join(packageRoot, 'src/robot/agent-scenespec.ts'))};
import { buildURDFRobot, computeURDFPlacement } from ${JSON.stringify(join(packageRoot, 'src/robot/urdf-loader.ts'))};
import { createDefaultTimeline } from ${JSON.stringify(join(packageRoot, 'src/robot/robot-timeline.ts'))};
import { createKinematicPhysicsIR } from ${JSON.stringify(join(packageRoot, 'src/robot/physics-ir.ts'))};

export function buildShotSpec(glbPath, outPath) {
  const bytes = readFileSync(glbPath);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { gltf } = parseArticulatedGLB(buffer);
  const assetId = glbPath.split('/').pop().replace(/\\.glb$/i, '');
  const rig = extractArticulatedRig(gltf, { asset_id: assetId, source_uri: glbPath });
  const movable = rig.joints.filter(joint => joint.type !== 'fixed').map(joint => joint.name);
  const fps = 12;
  const duration = 2;
  const timeline = createDefaultTimeline(movable, assetId);
  timeline.duration = duration;
  timeline.fps = fps;
  const drawer = 'drawer_r1c1_slide';
  const drawerTrack = timeline.tracks.find(track => track.targetId === drawer);
  if (!drawerTrack) throw new Error('缺少抽屉关节：' + drawer);
  // 时间线对 prismatic 按“度”存：0.18 m ↔ 10.31°
  drawerTrack.keyframes = [
    { id: 'drawer-closed', time: 0, value: 0, easing: 'linear' },
    { id: 'drawer-open', time: duration, value: 0.18 * 180 / Math.PI, easing: 'easeInOut' },
  ];
  const cameraState = {
    position: [0.45, 0.55, 1.3],
    target: [0, 0.3, 0.14],
    up: [0, 1, 0],
    fov: 40,
  };
  const cameraTrack = timeline.getTracksByType('camera')[0];
  cameraTrack.keyframes = [{ id: 'cam-static', time: 0, value: cameraState, easing: 'linear' }];
  // Python SceneSpec（pydantic extra=forbid）必填字段：身份 / provenance / 逐关节单位。
  // toSceneSpecRig 只给运动学代理，这里补齐交换格式契约。
  const sha = createHash('sha256').update(bytes).digest('hex');
  const provenance = { source_type: 'observed', source_uri: glbPath, source_hash: sha };
  const specRig = toSceneSpecRig(rig);
  specRig.rig_id = assetId + '-rig';
  specRig.asset_id = assetId;
  specRig.robot_name = rig.name;
  specRig.provenance = provenance;
  for (const joint of specRig.joints) {
    if (!joint.limit) continue;
    joint.limit.position_unit = joint.joint_type === 'prismatic' ? 'm' : 'rad';
    joint.limit.velocity_unit = joint.joint_type === 'prismatic' ? 'm/s' : 'rad/s';
  }
  const source = {
    schema_version: '1.0.0',
    asset: {
      asset_id: assetId, name: rig.name, source_uri: glbPath,
      source_sha256: sha, mesh_uris: [], provenance,
    },
    rig: specRig,
    intent: { prompt: 'HERON 储物柜抽屉开合镜头：drawer_r1c1_slide 从闭合拉到 0.18 m，固定相机' },
    motion: { duration_seconds: duration },
    shot: { duration_seconds: duration, sensor_width_mm: 36 },
    fps,
    duration_seconds: duration,
    metadata: { resolution: [640, 360], render_engine: 'CYCLES', render_samples: 16 },
  };
  // 显示坐标 → spec 坐标：与 Viewport 同一放置约定（盒代理资产下与浏览器实测一致）
  const placement = computeURDFPlacement(buildURDFRobot(importAgentSceneSpec(source).urdf));
  const spec = exportAgentSceneSpec(
    source, timeline,
    Object.fromEntries(movable.map(name => [name, 0])),
    cameraState,
    {
      // 与 loadURDF 同 convention：限位按“度”存，prismatic 也 ×180/π；
      // 运动学级（L2）PhysicsIR 让 Web 数值质检真正运行而非整体跳过
      physics_ir: createKinematicPhysicsIR(
        rig.joints.filter(joint => joint.type !== 'fixed').map(joint => {
          if (!joint.limit) throw new Error('关节缺少限位：' + joint.name);
          return {
            key: joint.name, name: joint.name,
            lower: joint.limit.lower * 180 / Math.PI,
            upper: joint.limit.upper * 180 / Math.PI,
          };
        }),
        rig.links.map(link => link.name),
      ),
      environment_preset: 'minimal-white', scene_objects: [], effects: [],
    },
    placement,
  );
  writeFileSync(outPath, JSON.stringify(spec, null, 2));
  return { assetName: spec.asset.name, drawer, fps, duration, movable: movable.length };
}
`;
const bundlePath = join(output, 'shot-entry.mjs');
await esbuild({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'shot-entry.ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: bundlePath, logLevel: 'error',
});
const { buildShotSpec } = await import(pathToFileURL(bundlePath).href);
const shot = buildShotSpec(glbPath, specPath);
const spec = JSON.parse(await readFile(specPath, 'utf8'));
const midSample = spec.joint_trajectory.samples.find(sample => Math.abs(sample.time_seconds - 1) < 1e-9);
assert.ok(Math.abs(midSample.positions[shot.drawer] - 0.09) < 1e-9, 'easeInOut 中点应为 0.09 m');
console.log(`A. SceneSpec 已生成：${shot.assetName} · ${shot.movable} 个可动关节 · ${shot.duration}s @ ${shot.fps}fps`);

// ===== B. Web 导入 + 质检 + 出片 =====
const browsers = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = browsers.find(path => existsSync(path));

await build({ root: packageRoot, logLevel: 'warn' });
const server = await preview({ root: packageRoot, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
const origin = server.resolvedUrls.local[0];
const webVideo = join(output, 'heron-web.mp4');
const webQaPath = join(output, 'web-qa.json');
let browser;
let qcTitle;
let webQa;
const errors = [];
try {
  browser = await chromium.launch({
    executablePath,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  context.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`); });
  context.on('requestfailed', request => errors.push(`REQFAIL ${request.url()} ${request.failure()?.errorText ?? ''}`));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') {
      const location = message.location();
      errors.push(`${message.text()} @ ${location.url ?? 'unknown'}:${location.lineNumber ?? 0}`);
    }
  });
  await page.goto(origin);
  await page.locator('.welcome-overlay').getByTitle('关闭').click();
  await page.locator('input[accept$=".stl"][multiple]').setInputFiles({
    name: 'heron.scenespec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(spec)),
  });
  await page.locator('.project-name').filter({ hasText: shot.assetName }).waitFor({ timeout: 60_000 });
  const drawerRow = page.locator('.joint-row').filter({ hasText: shot.drawer });
  await drawerRow.locator('.joint-row__value').getByText('0.0°').waitFor({ timeout: 30_000 });

  await page.getByRole('button', { name: '质检', exact: true }).click();
  await page.locator('.qc-title').waitFor({ timeout: 60_000 });
  qcTitle = await page.locator('.qc-title').innerText();
  assert.notEqual(qcTitle, '存在错误', 'Web 质检存在阻断级错误');
  const qcDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载报告', exact: true }).click();
  await (await qcDownload).saveAs(webQaPath);
  webQa = JSON.parse(await readFile(webQaPath, 'utf8'));
  assert.equal(webQa.byLevel.numerical.errors, 0);
  // 限位/速度/加速度/加加速度 × 全部可动关节必须真正运行；
  // 奇异性等机械臂专属检查对柜体允许跳过
  assert.ok(webQa.byLevel.numerical.passed + webQa.byLevel.numerical.warnings >= 4 * shot.movable,
    '数值质检核心检查必须真正运行（需要 L2 物理数据）');
  console.log(`B1. Web 质检：${qcTitle} · 数值 ${webQa.byLevel.numerical.passed} 通过 / ${webQa.byLevel.numerical.warnings} 警告 / 0 错误`);

  await page.locator('.right-tabs').getByRole('button', { name: '导出', exact: true }).click();
  const videoDownload = page.waitForEvent('download', { timeout: 300_000 });
  await page.getByRole('button', { name: '导出视频', exact: true }).click();
  await (await videoDownload).saveAs(webVideo);
  console.log('B2. Web 视频已导出');
} finally {
  await browser?.close();
  await server.close();
}
if (errors.length) console.error('浏览器错误明细：', JSON.stringify(errors, null, 2));
assert.deepEqual(errors, [], '浏览器页面/控制台错误');

function probe(video) {
  return JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,nb_frames',
    '-of', 'json', video,
  ], { encoding: 'utf8' })).streams[0];
}
const webInfo = probe(webVideo);
assert.equal(webInfo.codec_name, 'h264');
assert.ok(Number(webInfo.nb_frames) >= 48, 'Web 视频帧数不足');
const webHashes = execFileSync('ffmpeg', [
  '-v', 'error', '-xerror', '-i', webVideo, '-f', 'framemd5', '-',
], { encoding: 'utf8' }).split('\n').filter(line => line && !line.startsWith('#'));
assert.ok(new Set(webHashes.map(line => line.split(',').at(-1).trim())).size > 1, 'Web 视频帧无变化');

// ===== C. Python recompile --render（数值 QA 门 + Blender）=====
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
const blenderQa = JSON.parse(await readFile(join(blenderOut, 'qa_report.json'), 'utf8'));
assert.ok(blenderQa.passed, 'Blender 侧数值 QA 未通过');
const blenderVideo = join(blenderOut, 'preview.mp4');
const blenderInfo = probe(blenderVideo);
assert.equal(blenderInfo.codec_name, 'h264');
console.log(`C. Blender 出片：QA 通过 · ${blenderInfo.width}x${blenderInfo.height} · ${blenderInfo.nb_frames} 帧`);

// ===== D. 同时间点抽帧（Web 30fps / Blender 12fps，帧号按时间换算）=====
const frameTargets = [
  { label: 't0', time: 0, drawer_m: 0, web: 0, blender: 0 },
  { label: 't1', time: 1, drawer_m: 0.09, web: 30, blender: 12 },
  { label: 'end', time: 2, drawer_m: 0.18, web: Number(webInfo.nb_frames) - 1, blender: Number(blenderInfo.nb_frames) - 1 },
];
for (const target of frameTargets) {
  for (const [video, index, prefix] of [[webVideo, target.web, 'web'], [blenderVideo, target.blender, 'blender']]) {
    execFileSync('ffmpeg', [
      '-v', 'error', '-i', video,
      '-vf', `select=eq(n\\,${index})`, '-frames:v', '1', '-y',
      join(output, `${prefix}-${target.label}.png`),
    ]);
  }
}

const summary = {
  date: new Date().toISOString(),
  asset: { asset_id: spec.asset.asset_id, name: spec.asset.name },
  input: specPath,
  trajectory: { joint: shot.drawer, closed_m: 0, open_m: 0.18, duration_s: shot.duration, fps: shot.fps, easing: 'easeInOut' },
  web: {
    video: webVideo, codec: webInfo.codec_name, width: webInfo.width, height: webInfo.height,
    nb_frames: Number(webInfo.nb_frames), export_fps: 30, quality: '1080p',
    qa: qcTitle, numerical_errors: 0, numerical_passed: webQa.byLevel.numerical.passed,
    numerical_warnings: webQa.byLevel.numerical.warnings, renderer: 'WebGL (SwiftShader)',
  },
  blender: {
    video: blenderVideo, codec: blenderInfo.codec_name, width: blenderInfo.width, height: blenderInfo.height,
    nb_frames: Number(blenderInfo.nb_frames), fps: shot.fps,
    engine: 'CYCLES', device: 'CPU', samples: 16, qa_passed: true,
  },
  frames: frameTargets.map(target => ({
    ...target,
    web_png: join(output, `web-${target.label}.png`),
    blender_png: join(output, `blender-${target.label}.png`),
  })),
  parity_basis: '同一份 scene_spec.json 输入；FK 一致性 1e-9 见 npm run verify:assets',
};
await writeFile(join(output, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.log(`✅ 端到端完成：同时间点帧图在 ${output}，对比 web-*.png 与 blender-*.png 的门板姿态`);
#!/usr/bin/env node
/**
 * P0-1 第三轮：同一条 HERON 抽屉轨迹，Blender 用**真实 GLB 网格**出片。
 *
 * 本脚本同时验收 Web 与 Blender：生成 mesh-rig SceneSpec → 两端加载同一真实 GLB
 * → Blender recompile --render → 首/中/尾世界与屏幕投影对拍。投影/动画 QA 不是工程验证证据。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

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
  parseArticulatedGLB, extractArticulatedRig, toSceneSpecRigWithGLBMeshes,
} from ${JSON.stringify(join(packageRoot, 'src/robot/articulated-glb.ts'))};
import { importAgentSceneSpec, exportAgentSceneSpec } from ${JSON.stringify(join(packageRoot, 'src/robot/agent-scenespec.ts'))};
import {
  buildURDFRobot, computeURDFPlacement, loadURDFVisualResources, disposeURDFVisualResources,
} from ${JSON.stringify(join(packageRoot, 'src/robot/urdf-loader.ts'))};
import { createDefaultTimeline } from ${JSON.stringify(join(packageRoot, 'src/robot/robot-timeline.ts'))};
import { createKinematicPhysicsIR } from ${JSON.stringify(join(packageRoot, 'src/robot/physics-ir.ts'))};

export async function buildSpec(glbPath, outPath) {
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
    { id: 'open', time: duration, value: 0.18, easing: 'easeInOut' },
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
  // 放置与相机偏移必须来自真实 GLB 子树，不能用代理盒代替。
  const loaded = importAgentSceneSpec(source).urdf;
  const filename = glbPath.split(/[\\/]/).pop();
  loaded.meshFiles = new Map([[filename, new File([bytes], filename)]]);
  const resources = await loadURDFVisualResources(loaded);
  let placement;
  try {
    placement = computeURDFPlacement(buildURDFRobot(loaded, resources.meshCache, resources.glbSources));
  } finally {
    disposeURDFVisualResources(resources);
  }
  const spec = exportAgentSceneSpec(source, timeline,
    Object.fromEntries(movable.map(name => [name, 0])), cameraState, {
      physics_ir: createKinematicPhysicsIR(
        rig.joints.filter(j => j.type !== 'fixed').map(j => ({
          key: j.name, name: j.name,
          lower: j.type === 'prismatic' ? j.limit.lower : j.limit.lower * 180 / Math.PI,
          upper: j.type === 'prismatic' ? j.limit.upper : j.limit.upper * 180 / Math.PI,
        })), rig.links.map(l => l.name)),
      environment_preset: 'minimal-white', scene_objects: [], effects: [],
    }, placement);
  const meshVisuals = spec.rig.links.reduce((total, link) =>
    total + link.visuals.filter(v => v.kind === 'mesh' && v.mesh_uri?.endsWith('.glb')).length, 0);
  if (meshVisuals !== 9) throw new Error('GLB mesh 视觉数量不是 9: ' + meshVisuals);
  const nodesByName = new Map(gltf.nodes.map((node, index) => [node.name || \`node_\${index}\`, node]));
  const referencedNodes = new Set();
  const collectNodes = name => {
    const node = nodesByName.get(name);
    if (!node || referencedNodes.has(name)) return;
    referencedNodes.add(name);
    for (const child of node.children ?? []) {
      const childNode = gltf.nodes[child];
      collectNodes(childNode.name || \`node_\${child}\`);
    }
  };
  for (const link of spec.rig.links) for (const visual of link.visuals) {
    if (visual.kind === 'mesh' && visual.name?.startsWith('glb:')) {
      collectNodes(visual.name.slice(4).replace(/#\\d+$/, ''));
    }
  }
  const expectedMeshCount = [...referencedNodes].reduce((total, name) =>
    total + (nodesByName.get(name).mesh === undefined ? 0 : gltf.meshes[nodesByName.get(name).mesh].primitives.length), 0);
  writeFileSync(outPath, JSON.stringify(spec, null, 2));
  return { spec, expectedMeshCount, drawer, drawerLink: rig.joints.find(joint => joint.name === drawer).child, fps, duration, meshVisuals };
}
`;

const bundlePath = join(output, 'glb-spec-entry.mjs');
await esbuild({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'glb-spec-entry.ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: bundlePath, logLevel: 'error',
});
const { buildSpec } = await import(pathToFileURL(bundlePath).href);
const shot = await buildSpec(glbPath, specPath);
const { spec } = shot;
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

// ===== D. Web 真实 GLB 导入与双端投影对拍 =====
const blender = [
  process.env.ROBOMO_BLENDER,
  '/Applications/Blender.app/Contents/MacOS/Blender',
  'blender',
].filter(Boolean).find(path => path === 'blender' || existsSync(path));
assert.ok(blender, '需要 Blender 投影探针');
const blenderProjectionPath = join(output, 'blender-projection.json');
execFileSync(blender, [
  '-b', '--python-exit-code', '1', '--python', join(packageRoot, 'demo', 'heron_glb_projection_probe.py'), '--',
  '--blend', join(blenderOut, 'scene.blend'),
  '--drawer', shot.drawer,
  '--drawer-link', shot.drawerLink,
  '--out', blenderProjectionPath,
], { cwd: packageRoot, encoding: 'utf8', timeout: 300_000, maxBuffer: 20_000_000 });

const server = await createServer({ root: packageRoot, server: { host: '127.0.0.1', port: 0, strictPort: true }, logLevel: 'warn' });
await server.listen();
const origin = server.resolvedUrls.local[0];
const browsers = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = browsers.find(path => existsSync(path));
const browserErrors = [];
let browser;
let webProjection;
try {
  browser = await chromium.launch({
    executablePath,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  context.on('response', response => { if (response.status() >= 400) browserErrors.push(`HTTP ${response.status()} ${response.url()}`); });
  context.on('requestfailed', request => browserErrors.push(`REQFAIL ${request.url()} ${request.failure()?.errorText ?? ''}`));
  const page = await context.newPage();
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text()); });
  await page.goto(origin);
  await page.locator('.welcome-overlay').getByTitle('关闭').click();
  const fileInput = page.locator('input[accept$=".glb"][multiple]');
  await fileInput.setInputFiles([
    { name: 'heron.scenespec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(spec)) },
    { name: glbPath.split(/[\\/]/).pop(), mimeType: 'model/gltf-binary', buffer: await readFile(glbPath) },
  ]);
  await page.locator('.project-name').filter({ hasText: shot.assetName }).waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const group = document.querySelector('canvas')?.parentElement;
    return group && group.querySelectorAll('canvas').length === 1;
  }, null, { timeout: 60_000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: join(output, 'web-glb-closed.png'), fullPage: true });

  webProjection = await page.evaluate(async ({ drawer, drawerLink }) => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const { useAppStore } = await import('/src/store.ts');
    const {
      buildURDFRobot, loadURDFVisualResources, disposeURDFVisualResources,
      setURDFJointAngle,
    } = await import('/src/robot/urdf-loader.ts');
    const state = useAppStore.getState();
    const urdf = state.urdfRobot;
    if (!urdf) throw new Error('SceneSpec URDF 未导入');
    const resources = await loadURDFVisualResources(urdf);
    try {
      const rig = buildURDFRobot(urdf, resources.meshCache, resources.glbSources);
      const placement = state.urdfPlacementOffset;
      if (!placement) throw new Error('真实 GLB 放置偏移缺失');
      rig.root.position.set(...placement);
      let meshCount = 0;
      let glbMeshCount = 0;
      let materialCount = 0;
      const materials = new Set();
      rig.root.traverse(object => {
        if (!object.isMesh) return;
        meshCount++;
        let ancestor = object.parent;
        while (ancestor && !ancestor.userData.robomo_glb_node) ancestor = ancestor.parent;
        if (ancestor) glbMeshCount++;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
      });
      materialCount = materials.size;
      const bounds = root => {
        root.updateWorldMatrix(true, true);
        const box = new THREE.Box3().setFromObject(root);
        return { min: box.min.toArray(), max: box.max.toArray() };
      };
      const screen = root => {
        const box = new THREE.Box3().setFromObject(root);
        const camera = new THREE.PerspectiveCamera(state.cameraState.fov, 640 / 360, 0.01, 100);
        camera.position.set(...state.cameraState.position);
        camera.up.set(...(state.cameraState.up ?? [0, 1, 0]));
        camera.lookAt(...state.cameraState.target);
        camera.updateMatrixWorld(true);
        camera.updateProjectionMatrix();
        const points = [];
        for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
          points.push(new THREE.Vector3(x, y, z).project(camera));
        }
        return {
          min: [Math.min(...points.map(point => (point.x + 1) / 2)), Math.min(...points.map(point => (1 - point.y) / 2))],
          max: [Math.max(...points.map(point => (point.x + 1) / 2)), Math.max(...points.map(point => (1 - point.y) / 2))],
        };
      };
      const reportSamples = [];
      for (const time of [0, state.timeline.duration / 2, state.timeline.duration]) {
        const positions = state.timeline.getJointStateAtTime(time);
        for (const [name, value] of Object.entries(positions)) {
          setURDFJointAngle(rig, name, urdf.joints.get(name)?.type === 'prismatic' ? value : value * Math.PI / 180);
        }
        rig.root.updateMatrixWorld(true);
        reportSamples.push({
          timeSeconds: time,
          jointPosition: positions[drawer],
          robot: { world: bounds(rig.root), screen: screen(rig.root) },
          drawer: { world: bounds(rig.linkMeshes.get(drawerLink)), screen: screen(rig.linkMeshes.get(drawerLink)) },
        });
      }
      return {
        schema: 'robomo.heron-glb.projection/1.0', visualOnly: true, engineeringValidation: false,
        resolution: [640, 360], meshCount, glbMeshCount, materialCount,
        camera: state.cameraState, placement, samples: reportSamples,
      };
    } finally {
      disposeURDFVisualResources(resources);
    }
  }, { drawer: shot.drawer, drawerLink: shot.drawerLink });
  assert.equal(webProjection.meshCount, shot.expectedMeshCount, 'Web 渲染网格数必须等于引用节点子树的 glTF primitive 总数');
  assert.equal(webProjection.glbMeshCount, webProjection.meshCount, '所有网格必须来自真实 GLB');
  assert.ok(webProjection.materialCount >= 2, '真实 GLB 多材质必须保留');
  await writeFile(join(output, 'web-projection.json'), JSON.stringify(webProjection, null, 2));

  const drawerInput = page.locator('.joint-row').filter({ hasText: shot.drawer }).locator('input[type="range"]');
  await drawerInput.focus();
  await drawerInput.press('End');
  await page.waitForFunction(drawer => {
    const row = [...document.querySelectorAll('.joint-row')].find(item => item.textContent?.includes(drawer));
    return /0\.180\s*m/.test(row?.textContent ?? '');
  }, shot.drawer);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(output, 'web-glb-open.png'), fullPage: true });

  const before = await page.locator('.project-name').innerText();
  const failureDialog = page.waitForEvent('dialog');
  await fileInput.setInputFiles({
    name: 'heron.scenespec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(spec)),
  });
  const dialog = await failureDialog;
  assert.match(dialog.message(), /缺少 SceneSpec GLB 视觉源文件/);
  await dialog.accept();
  assert.equal(await page.locator('.project-name').innerText(), before, '缺 GLB 失败不得破坏当前项目');
  await fileInput.setInputFiles([
    { name: 'heron.scenespec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(spec)) },
    { name: glbPath.split(/[\\/]/).pop(), mimeType: 'model/gltf-binary', buffer: await readFile(glbPath) },
  ]);
  await page.waitForTimeout(600);
  assert.equal(await page.locator('canvas').count(), 1, '重复导入不得残留额外画布');
} finally {
  await browser?.close();
  await server.close();}
assert.deepEqual(browserErrors, [], `浏览器错误：${JSON.stringify(browserErrors, null, 2)}`);

const blenderProjection = JSON.parse(await readFile(blenderProjectionPath, 'utf8'));
assert.equal(webProjection.schema, blenderProjection.schema);
assert.equal(webProjection.visualOnly, true);
assert.equal(webProjection.engineeringValidation, false);
assert.deepEqual(webProjection.resolution, blenderProjection.resolution);
let maxWorldError = 0;
let maxScreenError = 0;
let maxJointError = 0;
for (let index = 0; index < webProjection.samples.length; index++) {
  const web = webProjection.samples[index];
  const blender = blenderProjection.samples[index];
  maxJointError = Math.max(maxJointError, Math.abs(web.jointPosition - blender.jointPosition));
  for (const part of ['robot', 'drawer']) {
    for (const kind of ['world', 'screen']) {
      for (const edge of ['min', 'max']) {
        const dimensions = kind === 'world' ? 3 : 2;
        for (let axis = 0; axis < dimensions; axis++) {
          const error = Math.abs(web[part][kind][edge][axis] - blender[part][kind][edge][axis]);
          if (kind === 'world') maxWorldError = Math.max(maxWorldError, error);
          else maxScreenError = Math.max(maxScreenError, error);
        }
      }
    }
  }
}
assert.ok(maxJointError < 1e-8, `关节对拍失败：${maxJointError}`);
assert.ok(maxWorldError < 2e-5, `世界 AABB 对拍失败：${maxWorldError} m`);
assert.ok(maxScreenError < 2e-5, `屏幕 AABB 对拍失败：${maxScreenError}`);
await writeFile(join(output, 'summary.json'), JSON.stringify({
  spec: specPath, video, qa_passed: qa.passed,
  codec: info.codec_name, width: info.width, height: info.height, frames: Number(info.nb_frames),
  mesh_visuals: shot.meshVisuals,
  web: { meshCount: webProjection.meshCount, glbMeshCount: webProjection.glbMeshCount, materialCount: webProjection.materialCount },
  maxJointError, maxWorldError, maxScreenError,
  visualOnly: true, engineeringValidation: false,
}, null, 2));
console.log(`✅ Web/Blender GLB 同帧对拍：Web ${webProjection.glbMeshCount} 网格 / ${webProjection.materialCount} 材质；关节误差 ${maxJointError}，世界 ${maxWorldError}m，屏幕 ${maxScreenError}`);

#!/usr/bin/env node
/**
 * P0-1 第四轮：真实 HERON 烤箱 GLB 的 Web/Blender 材质与内嵌贴图对拍。
 * 视觉 QA 只证明加载与渲染语义，不构成工程验证。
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
const output = resolve(process.argv[2] ?? join(repoRoot, '.screenshots', 'heron-oven-glb'));
await mkdir(output, { recursive: true });
const glbPath = join(packageRoot, 'public', 'models', 'heron-t0195-oven.glb');
const specPath = join(output, 'scene_spec.json');

const entry = `
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  parseArticulatedGLB, extractArticulatedRig, toSceneSpecRigWithGLBMeshes,
} from ${JSON.stringify(join(packageRoot, 'src/robot/articulated-glb.ts'))};
import { importAgentSceneSpec, exportAgentSceneSpec } from ${JSON.stringify(join(packageRoot, 'src/robot/agent-scenespec.ts'))};
import { createDefaultTimeline } from ${JSON.stringify(join(packageRoot, 'src/robot/robot-timeline.ts'))};
import { createKinematicPhysicsIR } from ${JSON.stringify(join(packageRoot, 'src/robot/physics-ir.ts'))};

export async function buildSpec(glbPath, outPath, placement = null) {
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
  const door = 'door_hinge';
  const doorLimit = rig.joints.find(j => j.name === door).limit;
  timeline.tracks.find(t => t.targetId === door).keyframes = [
    { id: 'closed', time: 0, value: 0, easing: 'linear' },
    { id: 'open', time: duration, value: doorLimit.upper * 180 / Math.PI, easing: 'easeInOut' },
  ];
  const cameraState = { position: [1.15, 0.78, -1.65], target: [0, 0.18, -0.08], up: [0, 1, 0], fov: 40 };
  timeline.getTracksByType('camera')[0].keyframes = [{ id: 'cam', time: 0, value: cameraState, easing: 'linear' }];
  const sha = createHash('sha256').update(bytes).digest('hex');
  const source = {
    schema_version: '1.0.0',
    asset: {
      asset_id: assetId, name: rig.name, source_uri: glbPath,
      source_sha256: sha, mesh_uris: [glbPath],
      provenance: { source_type: 'observed', source_uri: glbPath, source_hash: 'sha256:' + sha },
      metadata: { asset_root: glbPath.slice(0, glbPath.lastIndexOf('/')) },
    },
    rig: toSceneSpecRigWithGLBMeshes(rig, glbPath),
    intent: {}, motion: { duration_seconds: duration },
    shot: { duration_seconds: duration, sensor_width_mm: 36 }, fps, duration_seconds: duration,
    metadata: { resolution: [640, 360], render_engine: 'CYCLES', render_samples: 16 },
  };
  if (placement === null) return { source, glbBase64: bytes.toString('base64') };
  const spec = exportAgentSceneSpec(source, timeline,
    Object.fromEntries(movable.map(name => [name, 0])), cameraState, {
      physics_ir: createKinematicPhysicsIR(rig.joints.filter(j => j.type !== 'fixed').map(j => ({
        key: j.name, name: j.name,
        lower: j.type === 'prismatic' ? j.limit.lower : j.limit.lower * 180 / Math.PI,
        upper: j.type === 'prismatic' ? j.limit.upper : j.limit.upper * 180 / Math.PI,
      })), rig.links.map(l => l.name)),
      environment_preset: 'minimal-white', scene_objects: [], effects: [],
    }, placement);
  const meshVisuals = spec.rig.links.reduce((total, link) =>
    total + link.visuals.filter(v => v.kind === 'mesh' && v.mesh_uri?.endsWith('.glb')).length, 0);
  if (meshVisuals !== 14) throw new Error('GLB mesh 视觉数量不是 14: ' + meshVisuals);
  const jsonLength = bytes.readUInt32LE(12);
  const binStart = 20 + jsonLength + 8;
  const uses = new Map();
  let primitiveCount = 0;
  for (const mesh of gltf.meshes ?? []) for (const primitive of mesh.primitives ?? []) {
    uses.set(primitive.material, (uses.get(primitive.material) ?? 0) + 1);
    primitiveCount++;
  }
  const textures = (gltf.images ?? []).map((image, index) => {
    const view = gltf.bufferViews[image.bufferView];
    const textureBytes = bytes.subarray(binStart + view.byteOffset, binStart + view.byteOffset + view.byteLength);
    const textureIndex = gltf.textures.findIndex(texture => texture.source === index);
    return {
      name: image.name, mimeType: image.mimeType, width: null, height: null,
      sha256: createHash('sha256').update(textureBytes).digest('hex'),
      bytes: textureBytes.toString('base64'), textureIndex,
    };
  });
  const materials = (gltf.materials ?? []).map((material, index) => {
    const pbr = material.pbrMetallicRoughness ?? {};
    const textureIndex = pbr.baseColorTexture?.index;
    return {
      name: material.name, index, useCount: uses.get(index) ?? 0,
      baseColor: [...(pbr.baseColorFactor ?? [1, 1, 1, 1])],
      metallic: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1,
      opacity: (pbr.baseColorFactor ?? [1, 1, 1, 1])[3],
      alphaMode: material.alphaMode ?? 'OPAQUE', doubleSided: material.doubleSided ?? false,
      emissive: [...(material.emissiveFactor ?? [0, 0, 0])],
      textureIndex: textureIndex ?? null, texCoord: pbr.baseColorTexture?.texCoord ?? 0,
    };
  });
  if (primitiveCount !== 29 || materials.length !== 29 || textures.length !== 2) {
    throw new Error('oven 材质夹具结构发生变化');
  }
  writeFileSync(outPath, JSON.stringify(spec, null, 2));
  return { spec, assetName: rig.name, door, doorLink: rig.joints.find(j => j.name === door).child,
    fps, duration, meshVisuals, primitiveCount, materials, textures, sourceSha256: sha };
}
`;

const bundlePath = join(output, 'oven-spec-entry.mjs');
await esbuild({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'oven-spec-entry.ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: bundlePath, logLevel: 'error',
});
const { buildSpec } = await import(pathToFileURL(bundlePath).href);
const executablePath = [process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean).find(path => existsSync(path));
async function computeWebPlacement(source, glbBase64) {
  const server = await createServer({ root: packageRoot, server: { host: '127.0.0.1', port: 0, strictPort: true }, logLevel: 'warn' });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    await page.goto(server.resolvedUrls.local[0]);
    return await page.evaluate(async ({ source, glbBase64 }) => {
      const { importAgentSceneSpec } = await import('/src/robot/agent-scenespec.ts');
      const { buildURDFRobot, computeURDFPlacement, loadURDFVisualResources, disposeURDFVisualResources } =
        await import('/src/robot/urdf-loader.ts');
      const bytes = Uint8Array.from(atob(glbBase64), char => char.charCodeAt(0));
      const urdf = importAgentSceneSpec(source).urdf;
      urdf.meshFiles = new Map([['heron-t0195-oven.glb', new File([bytes], 'heron-t0195-oven.glb')]]);
      const resources = await loadURDFVisualResources(urdf);
      try {
        return computeURDFPlacement(buildURDFRobot(urdf, resources.meshCache, resources.glbSources));
      } finally {
        disposeURDFVisualResources(resources);
      }
    }, { source, glbBase64 });
  } finally {
    await browser?.close();
    await server.close();
  }
}
const input = await buildSpec(glbPath, specPath);
const placement = await computeWebPlacement(input.source, input.glbBase64);
const shot = await buildSpec(glbPath, specPath, placement);
const { spec } = shot;
console.log(`A. oven mesh-rig SceneSpec：${shot.meshVisuals} 个 GLB 视觉 / ${shot.primitiveCount} 个 primitive`);

const blenderOut = join(output, 'blender');
const recompile = spawnSync('uv', ['run', 'robomotion', 'recompile', '--scene-spec', specPath,
  '--out', blenderOut, '--render'], { cwd: join(repoRoot, 'RM', 'robomotion'), encoding: 'utf8', timeout: 600_000 });
if (recompile.status !== 0) {
  console.error(recompile.stdout);
  console.error(recompile.stderr);
  throw new Error('oven recompile 失败，退出码 ' + recompile.status);
}
const qa = JSON.parse(await readFile(join(blenderOut, 'qa_report.json'), 'utf8'));
assert.ok(qa.passed, 'Blender 侧数值 QA 未通过');
const video = join(blenderOut, 'preview.mp4');
const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'json', video], { encoding: 'utf8' })).streams[0];
assert.equal(info.codec_name, 'h264');
assert.ok(Number(info.nb_frames) >= 24);
const hashes = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', video, '-f', 'framemd5', '-'],
  { encoding: 'utf8' }).split('\n').filter(line => line && !line.startsWith('#'));
assert.ok(new Set(hashes.map(line => line.split(',').at(-1).trim())).size > 1, '烤箱视频帧无变化');
for (const [label, index] of [['closed', 0], ['mid', 12], ['open', Number(info.nb_frames) - 1]]) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `select=eq(n\\,${index})`,
    '-frames:v', '1', join(output, `blender-oven-${label}.png`)], { stdio: 'ignore' });
}
console.log(`✅ Blender 烤箱出片：${info.width}x${info.height} ${info.codec_name} ${info.nb_frames} 帧，QA 通过`);

const blender = [process.env.ROBOMO_BLENDER, '/Applications/Blender.app/Contents/MacOS/Blender', 'blender']
  .filter(Boolean).find(path => path === 'blender' || existsSync(path));
assert.ok(blender, '需要 Blender 材质探针');
const blenderMaterialPath = join(output, 'blender-materials.json');
execFileSync(blender, ['-b', '--python-exit-code', '1', '--python',
  join(packageRoot, 'demo', 'heron_oven_material_probe.py'), '--', '--blend', join(blenderOut, 'scene.blend'),
  '--out', blenderMaterialPath], { cwd: packageRoot, encoding: 'utf8', timeout: 300_000, maxBuffer: 20_000_000 });

const server = await createServer({ root: packageRoot, server: { host: '127.0.0.1', port: 0, strictPort: true }, logLevel: 'warn' });
await server.listen();
const origin = server.resolvedUrls.local[0];
const browserErrors = [];
let browser;
let webMaterials;
try {
  browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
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
    { name: 'oven.scenespec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(spec)) },
    { name: glbPath.split(/[\\/]/).pop(), mimeType: 'model/gltf-binary', buffer: await readFile(glbPath) },
  ]);
  await page.locator('.project-name').filter({ hasText: shot.assetName }).waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => document.querySelectorAll('canvas').length === 1, null, { timeout: 60_000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: join(output, 'web-oven-closed.png'), fullPage: true });
  webMaterials = await page.evaluate(async ({ materials, textures, sourceSha256 }) => {
    const { useAppStore } = await import('/src/store.ts');
    const { buildURDFRobot, loadURDFVisualResources, disposeURDFVisualResources } = await import('/src/robot/urdf-loader.ts');
    const state = useAppStore.getState();
    const resources = await loadURDFVisualResources(state.urdfRobot);
    const decodeHash = async bytes => {
      const blob = new Blob([Uint8Array.from(atob(bytes), char => char.charCodeAt(0))]);
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const hash = await crypto.subtle.digest('SHA-256', pixels);
      bitmap.close();
      return { width: canvas.width, height: canvas.height,
        pixelSha256: [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('') };
    };
    const textureHash = async image => {
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const hash = await crypto.subtle.digest('SHA-256', pixels);
      return { width: canvas.width, height: canvas.height,
        pixelSha256: [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('') };
    };
    try {
      const rig = buildURDFRobot(state.urdfRobot, resources.meshCache, resources.glbSources);
      const actual = new Map();
      let renderedMeshCount = 0;
      rig.root.traverse(object => {
        if (!object.isMesh) return;
        renderedMeshCount++;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          const entry = actual.get(material.name) ?? { ...material, useCount: 0 };
          entry.useCount++;
          actual.set(material.name, entry);
        }
      });
      const expectedTextures = new Map(textures.map(texture => [texture.textureIndex, texture]));
      const reports = [];
      for (const expected of materials) {
        const material = actual.get(expected.name);
        if (!material) throw new Error('Web 缺少材质：' + expected.name);
        const expectedTexture = expectedTextures.get(expected.textureIndex);
        let texture = null;
        if (expectedTexture) {
          if (!material.map) throw new Error('Web 缺少 baseColorTexture：' + expected.name);
          const source = await decodeHash(expectedTexture.bytes);
          const loaded = await textureHash(material.map.image);
          if (JSON.stringify(source) !== JSON.stringify(loaded)) throw new Error('Web 贴图解码像素不一致：' + expectedTexture.name);
          texture = { ...loaded, channel: material.map.channel, colorSpace: material.map.colorSpace };
        } else if (material.map) {
          throw new Error('Web 出现源资产没有的 baseColorTexture：' + expected.name);
        }
        reports.push({
          name: material.name, useCount: material.useCount,
          baseColor: material.color.toArray(), metallic: material.metalness, roughness: material.roughness,
          opacity: material.opacity, alphaMode: material.transparent ? 'BLEND' : 'OPAQUE',
          doubleSided: material.side === 2, emissive: material.emissive.toArray(), texture,
        });
      }
      return { schema: 'robomo.heron-oven.materials/1.0', visualOnly: true, engineeringValidation: false,
        sourceSha256,
        meshCount: renderedMeshCount, materialCount: actual.size, materials: reports };
    } finally {
      disposeURDFVisualResources(resources);
    }
  }, { materials: shot.materials, textures: shot.textures, sourceSha256: shot.sourceSha256 });
  assert.equal(webMaterials.meshCount, 29, 'Web 渲染网格数必须等于 29 个 primitive');
  assert.equal(webMaterials.materialCount, 29, 'Web 材质数必须等于 29 个 primitive');
  await writeFile(join(output, 'web-materials.json'), JSON.stringify(webMaterials, null, 2));
  const doorInput = page.locator('.joint-row').filter({ hasText: shot.door }).locator('input[type="range"]');
  await doorInput.focus();
  await doorInput.press('End');
  await page.waitForFunction(door => {
    const row = [...document.querySelectorAll('.joint-row')].find(item => item.textContent?.includes(door));
    return /85(?:\.0+)?\s*°/.test(row?.textContent ?? '');
  }, shot.door);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(output, 'web-oven-open.png'), fullPage: true });
  const before = await page.locator('.project-name').innerText();
  const failureDialog = page.waitForEvent('dialog');
  await fileInput.setInputFiles({ name: 'oven.scenespec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(spec)) });
  const dialog = await failureDialog;
  assert.match(dialog.message(), /缺少 SceneSpec GLB 视觉源文件/);
  await dialog.accept();
  assert.equal(await page.locator('.project-name').innerText(), before, '缺 GLB 失败不得破坏当前项目');
} finally {
  await browser?.close();
  await server.close();
}
assert.deepEqual(browserErrors, [], `浏览器错误：${JSON.stringify(browserErrors, null, 2)}`);

const blenderMaterials = JSON.parse(await readFile(blenderMaterialPath, 'utf8'));
assert.equal(blenderMaterials.schema, webMaterials.schema);
assert.equal(blenderMaterials.visibleMeshObjects, 14);
assert.equal(blenderMaterials.materialSlots, 29);
assert.equal(blenderMaterials.materials.length, 29);
const expectedByName = new Map(shot.materials.map(material => [material.name, material]));
const blenderByName = new Map(blenderMaterials.materials.map(material => [material.name, material]));
const webByName = new Map(webMaterials.materials.map(material => [material.name, material]));
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1e-6,
  `${label} 不一致：${actual} != ${expected}`);
let maxScalarError = 0;
for (const expected of shot.materials) {
  for (const [engine, report] of [['Web', webByName.get(expected.name)], ['Blender', blenderByName.get(expected.name)]]) {
    assert.ok(report, `${engine} 缺少材质 ${expected.name}`);
    assert.equal(report.useCount, expected.useCount, `${engine} 材质槽数量不一致：${expected.name}`);
    for (let axis = 0; axis < 3; axis++) {
      const error = Math.abs(report.baseColor[axis] - expected.baseColor[axis]);
      maxScalarError = Math.max(maxScalarError, error);
      close(report.baseColor[axis], expected.baseColor[axis], `${engine} ${expected.name} baseColor[${axis}]`);
    }
    for (const key of ['metallic', 'roughness', 'opacity']) {
      const error = Math.abs(report[key] - expected[key]);
      maxScalarError = Math.max(maxScalarError, error);
      close(report[key], expected[key], `${engine} ${expected.name} ${key}`);
    }
    assert.equal(report.alphaMode, expected.alphaMode, `${engine} alphaMode 不一致：${expected.name}`);
    assert.equal(report.doubleSided, expected.doubleSided, `${engine} doubleSided 不一致：${expected.name}`);
    for (let axis = 0; axis < 3; axis++) close(report.emissive[axis], expected.emissive[axis],
      `${engine} ${expected.name} emissive[${axis}]`);
    const expectedTexture = shot.textures.find(texture => texture.textureIndex === expected.textureIndex);
    if (engine === 'Blender') {
      assert.equal(report.baseColorLinked, Boolean(expectedTexture), `Blender ${expected.name} baseColor 链接语义不一致`);
    }
    if (!expectedTexture) {
      assert.equal(report.texture, null, `${engine}  unexpected texture：${expected.name}`);
      continue;
    }
    assert.ok(report.texture, `${engine} 缺少贴图：${expected.name}`);
    assert.equal(report.texture.channel ?? report.texture.uvSetIndex, expected.texCoord,
      `${engine} 贴图 UV 通道不一致：${expected.name}`);
    if (engine === 'Web') {
      assert.equal(report.texture.colorSpace, 'srgb', 'Web baseColorTexture 必须使用 sRGB');
    } else {
      assert.equal(report.texture.sha256, expectedTexture.sha256, 'Blender packed PNG 字节哈希不一致');
      assert.equal(report.uvSetPresentOnAllUsers, true, 'Blender 使用贴图的网格缺少对应 UV 属性');
    }
  }
}
await writeFile(join(output, 'summary.json'), JSON.stringify({
  spec: specPath, video, qa_passed: qa.passed, codec: info.codec_name,
  width: info.width, height: info.height, frames: Number(info.nb_frames),
  sourceSha256: shot.sourceSha256, meshVisuals: shot.meshVisuals, primitiveCount: shot.primitiveCount,
  web: { meshCount: webMaterials.meshCount, materialCount: webMaterials.materialCount },
  blender: { visibleMeshObjects: blenderMaterials.visibleMeshObjects,
    materialSlots: blenderMaterials.materialSlots, materialCount: blenderMaterials.materials.length },
  textures: shot.textures.map(({ bytes, ...texture }) => {
    const material = shot.materials.find(item => item.textureIndex === texture.textureIndex);
    const webTexture = webByName.get(material.name)?.texture;
    const blenderTexture = blenderMaterials.textures.find(item => item.sha256 === texture.sha256);
    return { ...texture, width: blenderTexture.width, height: blenderTexture.height,
      webPixelSha256: webTexture.pixelSha256 };
  }),
  maxScalarError, visualOnly: true, engineeringValidation: false,
}, null, 2));
console.log(`✅ 烤箱材质对拍：Web/Blender 各 29 材质、2 贴图；最大标量误差 ${maxScalarError}，UV 通道与 packed PNG 哈希一致`);

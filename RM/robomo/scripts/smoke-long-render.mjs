#!/usr/bin/env node
/**
 * 完整成片计时：1080p30，默认先跑 1s 校准并外推 30s；ROBOMO_LONG_FULL=1 时实跑 30s。
 *
 * 目的：回答「30 分钟内能否出 30s 成片」，同时把渲染与编码耗时分开。
 * 依赖：Chrome/Edge、ffprobe。
 * 用法：
 *   cd RM/robomo && npm run build
 *   node scripts/smoke-long-render.mjs                 # 1s 校准 + 30s 外推
 *   ROBOMO_LONG_FULL=1 node scripts/smoke-long-render.mjs  # 实跑 30s
 * 输出默认 research/rea/long-render-r1。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(process.env.ROBOMO_LONG_OUTPUT_DIR ?? join(root, '../../research/rea/long-render-r1'));
mkdirSync(outputDir, { recursive: true });
const full = process.env.ROBOMO_LONG_FULL === '1';
const seconds = Number(process.env.ROBOMO_LONG_SECONDS ?? (full ? 30 : 1));
const fps = 30;
const targetSeconds = 30;
const targetFrames = targetSeconds * fps;
assert.ok(Number.isFinite(seconds) && seconds > 0, 'ROBOMO_LONG_SECONDS 必须是正数');
assert.ok(existsSync(join(root, 'dist/index.html')), '缺少 dist，请先运行 npm run build');
assert.ok(existsSync(join(root, 'public/models/microduck/microduck.urdf')), '缺少 MicroDuck 模型');

const executablePath = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find(path => existsSync(path));
assert.ok(executablePath, '需要 Edge 或 Chrome');

const server = await preview({
  build: { outDir: 'dist' },
  preview: { host: '127.0.0.1', port: 0, strictPort: true },
});
const origin = server.resolvedUrls.local[0];
const errors = [];
let browser;

try {
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.on('response', response => {
    if (response.status() >= 400 && !response.url().includes('favicon')) {
      errors.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('dialog', async dialog => {
    errors.push(`dialog: ${dialog.message()}`);
    await dialog.dismiss();
  });
  await page.route('https://fonts.gstatic.com/**', route => route.fulfill({ status: 204 }));
  await page.addInitScript(() => {
    try { localStorage.setItem('robomo-welcome-seen', '1'); } catch {}
    window.__saveCalls = [];
    const toBase64 = bytes => {
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(binary);
    };
    window.robomoDesktop = {
      saveDownload: async ({ filename, data }) => {
        const bytes = new Uint8Array(data);
        window.__savedBytes = bytes;
        window.__savedBase64 = toBase64(bytes);
        window.__saveCalls.push({ filename, byteLength: bytes.byteLength });
        return `/tmp/${filename}`;
      },
      openSavedFile: async () => {},
      revealSavedFile: async () => {},
    };
  });

  const sessionStart = Date.now();
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('.app').waitFor();
  await page.waitForFunction(() => typeof window.__robomo_store?.getState === 'function');
  await page.waitForFunction(() => typeof window.__captureExportScene === 'function' && typeof window.__renderExportFrame === 'function');
  const pageReadyMs = Date.now() - sessionStart;

  const importStart = Date.now();
  await page.locator('input[type="file"][accept=".urdf,.xml"]').setInputFiles(join(root, 'public/models/microduck/microduck.urdf'));
  await page.waitForFunction(() => {
    const state = window.__robomo_store.getState();
    return state.robot?.type === 'urdf' && state.robot.joints.length > 0;
  }, null, { timeout: 120000 });
  await page.locator('.joint-row__slider').first().waitFor({ timeout: 120000 });
  const importMs = Date.now() - importStart;

  const editStart = Date.now();
  const edit = await page.evaluate((duration) => {
    const store = window.__robomo_store.getState();
    const joint = store.robot.joints.find(item =>
      Number.isFinite(item.lower) && Number.isFinite(item.upper) && item.upper > item.lower
    );
    if (!joint) throw new Error('没有带有限限位的关节');
    const low = joint.lower + (joint.upper - joint.lower) * 0.2;
    const high = joint.lower + (joint.upper - joint.lower) * 0.8;
    const setAt = (time, value) => {
      store.setCurrentTime(time);
      store.setJointValue(joint.key, value);
      store.addKeyframeAtCurrent();
    };
    setAt(0, low);
    setAt(duration / 2, high);
    setAt(duration, low);
    store.applyCameraShot('orbit', duration);
    const next = window.__robomo_store.getState();
    const jointTrack = next.timeline.getTracksByType('joint').find(track => track.targetId === joint.key);
    const cameraTrack = next.timeline.getTracksByType('camera')[0];
    next.setCurrentTime(0);
    return {
      joint: joint.key,
      jointKeyframes: jointTrack?.keyframes.length ?? 0,
      cameraKeyframes: cameraTrack?.keyframes.length ?? 0,
      duration: next.timeline.duration,
    };
  }, seconds);
  const editMs = Date.now() - editStart;
  assert.ok(edit.jointKeyframes >= 3, `关节关键帧不足：${edit.jointKeyframes}`);
  assert.ok(edit.cameraKeyframes >= 4, `相机关键帧不足：${edit.cameraKeyframes}`);

  await page.keyboard.press('Control+e');
  await page.locator('.right-tabs .panel-tab.active').filter({ hasText: '导出' }).waitFor();
  await page.getByRole('button', { name: '1080P', exact: true }).click();
  await page.getByRole('button', { name: '30 fps', exact: true }).click();
  await page.getByLabel('导出开始秒数').fill('0');
  await page.getByLabel('导出结束秒数').fill(String(seconds));
  const frameCountText = await page.getByTestId('export-frame-count').innerText();
  const frameCount = Number(frameCountText);
  assert.equal(frameCount, Math.round(seconds * fps), `导出帧数应为 ${Math.round(seconds * fps)}，实际 ${frameCount}`);

  // 逐帧记录相机与渲染耗时
  await page.evaluate(() => {
    const original = window.__renderExportFrame;
    window.__longProbe = { frames: [], renderMs: [] };
    window.__renderExportFrame = (...args) => {
      const start = performance.now();
      const result = original(...args);
      window.__longProbe.renderMs.push(performance.now() - start);
      window.__longProbe.frames.push({
        time: args[5],
        position: [...args[2].position],
        fov: args[2].fov,
      });
      return result;
    };
  });

  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const memoryBefore = await cdp.send('Performance.getMetrics');
  const memoryBeforePage = await page.evaluate(() => window.performance.memory?.usedJSHeapSize ?? null);
  const exportStart = Date.now();
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(candidate => candidate.textContent?.includes('导出视频'));
    if (!button) throw new Error('找不到导出按钮');
    button.click();
  });
  await page.waitForFunction(() => window.__saveCalls.length === 1, null, {
    timeout: full ? 3_600_000 : 600_000,
  });
  await page.getByText('视频已保存', { exact: true }).waitFor({ timeout: 30000 });
  const exportMs = Date.now() - exportStart;
  const totalMs = Date.now() - sessionStart;
  const memoryAfter = await cdp.send('Performance.getMetrics');
  const memoryAfterPage = await page.evaluate(() => window.performance.memory?.usedJSHeapSize ?? null);

  const result = await page.evaluate(() => ({
    saveCalls: window.__saveCalls,
    savedBase64: window.__savedBase64,
    probe: window.__longProbe,
  }));
  assert.equal(result.saveCalls.length, 1, '一次导出应只保存一次');
  assert.ok(result.savedBase64, '没有拿到保存的视频字节');
  assert.equal(result.probe.frames.length, frameCount, `相机采样帧数应为 ${frameCount}，实际 ${result.probe.frames.length}`);

  const videoPath = join(outputDir, `long-${seconds}s-1080p30.mp4`);
  writeFileSync(videoPath, Buffer.from(result.savedBase64, 'base64'));
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate,duration',
    '-of', 'json', videoPath,
  ], { encoding: 'utf8' }));
  const stream = probe.streams?.[0];
  assert.ok(stream, 'ffprobe 没有读到视频流');
  assert.equal(Number(stream.nb_read_frames), frameCount, `可解码帧数应为 ${frameCount}，实际 ${stream.nb_read_frames}`);
  assert.equal(stream.width, 1920, `宽度应为 1920，实际 ${stream.width}`);
  assert.equal(stream.height, 1080, `高度应为 1080，实际 ${stream.height}`);
  assert.ok(Math.abs(Number(stream.duration) - seconds) < 0.2, `时长应接近 ${seconds}s，实际 ${stream.duration}`);

  const renderMs = result.probe.renderMs.reduce((sum, value) => sum + value, 0);
  const perFrameMs = exportMs / frameCount;
  const projectedMs = perFrameMs * targetFrames;
  const first = result.probe.frames[0];
  const mid = result.probe.frames[Math.floor(result.probe.frames.length / 4)];
  const last = result.probe.frames[result.probe.frames.length - 1];
  const distance = (a, b) => Math.hypot(
    a.position[0] - b.position[0],
    a.position[1] - b.position[1],
    a.position[2] - b.position[2],
  );
  const maxCameraDistance = Math.max(...result.probe.frames.map(frame => distance(frame, first)));
  // 完整环绕会回到起点，不能用首末位姿判断；用轨迹上的最大位移
  assert.ok(maxCameraDistance > 1e-3, `相机轨迹没有进入导出帧（最大位移 ${maxCameraDistance}）`);

  const metricMap = metrics => Object.fromEntries((metrics.metrics ?? []).map(item => [item.name, item.value]));
  const before = metricMap(memoryBefore);
  const after = metricMap(memoryAfter);

  await page.screenshot({ path: join(outputDir, `long-${seconds}s-1080p30.png`), fullPage: true });
  assert.deepEqual(errors, [], `浏览器错误：\n${errors.join('\n')}`);

  const report = {
    passed: true,
    mode: full ? 'full' : 'calibration',
    origin,
    asset: 'public/models/microduck/microduck.urdf',
    settings: { seconds, fps, width: 1920, height: 1080, frames: frameCount },
    timings: { pageReadyMs, importMs, editMs, exportMs, totalMs, renderMs, encodeMs: exportMs - renderMs, perFrameMs },
    projection: {
      targetSeconds,
      targetFrames,
      projectedMs,
      projectedMinutes: projectedMs / 60000,
      under30Minutes: projectedMs < 30 * 60000,
    },
    camera: { keyframes: edit.cameraKeyframes, first, mid, last, maxDistance: maxCameraDistance },
    memory: {
      jsHeapBeforeMb: (before.JSHeapUsedSize ?? memoryBeforePage ?? 0) / 1024 / 1024,
      jsHeapAfterMb: (after.JSHeapUsedSize ?? memoryAfterPage ?? 0) / 1024 / 1024,
      heapDeltaMb: ((after.JSHeapUsedSize ?? memoryAfterPage ?? 0) - (before.JSHeapUsedSize ?? memoryBeforePage ?? 0)) / 1024 / 1024,
      nodesBefore: before.Nodes,
      nodesAfter: after.Nodes,
    },
    export: { frameCountText, saveCalls: result.saveCalls, stream },
    video: videoPath,
    errors,
  };
  writeFileSync(join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);

  console.log(`长片${full ? '实跑' : '校准'}通过：${seconds}s / ${frameCount} 帧 / 1080p30`);
  console.log(`导出 ${(exportMs / 1000).toFixed(1)}s，单帧 ${perFrameMs.toFixed(0)}ms；30s 外推 ${(projectedMs / 60000).toFixed(1)} 分钟（${projectedMs < 30 * 60000 ? '在 30 分钟内' : '超过 30 分钟'}）`);
  console.log(`产物：${videoPath}`);
} finally {
  await browser?.close();
  await server.close();
}

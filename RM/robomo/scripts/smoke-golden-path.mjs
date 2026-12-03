#!/usr/bin/env node
/**
 * 黄金链路验收：导入模型 → 调 3 个关键帧 → 设机位 → 导出 720p24 → 文件可解码。
 *
 * 目标不是再测一个导出参数，而是回答 PRD 12.2 的「首条视频出片时间」：
 * 从打开工作台到拿到可播放文件，实际用了多久、卡在哪一段。
 *
 * 依赖：Chrome/Edge、ffprobe。
 * 用法：cd RM/robomo && node scripts/smoke-golden-path.mjs [输出目录]
 * 输出默认 research/rea/golden-path-r1（gitignored/过程资产），含 report.json、golden-path.mp4、截图。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(process.env.ROBOMO_GOLDEN_OUTPUT_DIR ?? join(root, '../../research/rea/golden-path-r1'));
mkdirSync(outputDir, { recursive: true });

const urdfPath = join(root, 'public/models/microduck/microduck.urdf');
assert.ok(existsSync(urdfPath), '缺少 MicroDuck 演示模型');
assert.ok(existsSync(join(root, 'dist/index.html')), '缺少 dist，请先运行 npm run build');

const executablePath = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find(path => existsSync(path));
assert.ok(executablePath, '需要 Edge 或 Chrome');

// 用 preview 而不是 dev server：导出链路依赖 ffmpeg worker，dev 的依赖优化会破坏 worker 路径
const server = await preview({
  build: { outDir: 'dist' },
  preview: { host: '127.0.0.1', port: 0, strictPort: true },
});
const origin = server.resolvedUrls.local[0];

const errors = [];
const modelErrors = [];
let browser;

try {
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.on('response', response => {
    if (response.status() >= 400) {
      const entry = `HTTP ${response.status()} ${response.url()}`;
      if (response.url().includes('/models/')) modelErrors.push(entry);
      else errors.push(entry);
    }
  });
  context.on('requestfailed', request => {
    if (request.url().includes('/models/')) modelErrors.push(`REQFAIL ${request.url()} ${request.failure()?.errorText}`);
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
    window.__savedBytes = null;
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

  // 1. 导入：走真实文件输入，而不是直接改 store
  const importStart = Date.now();
  await page.locator('input[type="file"][accept=".urdf,.xml"]').setInputFiles(urdfPath);
  await page.waitForFunction(() => {
    const state = window.__robomo_store.getState();
    return state.robot?.type === 'urdf' && state.robot.joints.length > 0;
  }, null, { timeout: 120000 });
  await page.locator('.joint-row__slider').first().waitFor({ timeout: 120000 });
  const importMs = Date.now() - importStart;

  // 2. 编辑：0s / 0.25s / 0.5s 三个关节关键帧 + 环绕机位
  const editStart = Date.now();
  const edit = await page.evaluate(() => {
    const store = window.__robomo_store.getState();
    const joint = store.robot.joints.find(item =>
      Number.isFinite(item.lower) && Number.isFinite(item.upper) && item.upper > item.lower
    );
    if (!joint) throw new Error('没有带有限限位的关节，无法生成关键帧');
    const low = joint.lower + (joint.upper - joint.lower) * 0.2;
    const high = joint.lower + (joint.upper - joint.lower) * 0.8;
    const setAt = (time, value) => {
      store.setCurrentTime(time);
      store.setJointValue(joint.key, value);
      store.addKeyframeAtCurrent();
    };
    setAt(0, low);
    setAt(0.25, high);
    setAt(0.5, low);
    store.applyCameraShot('orbit', 0.5);

    const next = window.__robomo_store.getState();
    const jointTrack = next.timeline.getTracksByType('joint').find(track => track.targetId === joint.key);
    const cameraTrack = next.timeline.getTracksByType('camera')[0];
    next.setCurrentTime(0);
    return {
      joint: joint.key,
      low,
      high,
      jointKeyframes: jointTrack?.keyframes.length ?? 0,
      cameraKeyframes: cameraTrack?.keyframes.length ?? 0,
      duration: next.timeline.duration,
    };
  });
  const editMs = Date.now() - editStart;
  assert.ok(edit.jointKeyframes >= 3, `关节关键帧不足：${edit.jointKeyframes}`);
  assert.ok(edit.cameraKeyframes >= 4, `相机关键帧不足：${edit.cameraKeyframes}`);

  // 3. 导出：720p / 24fps / 0-0.5s（12 帧，与现有导出冒烟同一量级）
  await page.keyboard.press('Control+e');
  await page.locator('.right-tabs .panel-tab.active').filter({ hasText: '导出' }).waitFor();
  await page.getByRole('button', { name: '720P', exact: true }).click();
  await page.getByRole('button', { name: '24 fps', exact: true }).click();
  await page.getByLabel('导出开始秒数').fill('0');
  await page.getByLabel('导出结束秒数').fill('0.5');
  const frameCountText = await page.getByTestId('export-frame-count').innerText();
  assert.equal(frameCountText, '12', `导出帧数应为 12，实际 ${frameCountText}`);

  // U5：记录导出每帧实际使用的相机，证明相机关键帧进入导出
  await page.evaluate(() => {
    const original = window.__renderExportFrame;
    window.__goldenCameraProbe = [];
    window.__renderExportFrame = (...args) => {
      const camera = args[2];
      window.__goldenCameraProbe.push({
        time: args[5],
        position: [...camera.position],
        fov: camera.fov,
      });
      return original(...args);
    };
  });

  const exportStart = Date.now();
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(candidate => candidate.textContent?.includes('导出视频'));
    if (!button) throw new Error('找不到导出按钮');
    button.click();
  });
  await page.waitForFunction(() => window.__saveCalls.length === 1, null, { timeout: 600000 });
  await page.getByText('视频已保存', { exact: true }).waitFor({ timeout: 30000 });
  const exportMs = Date.now() - exportStart;
  const totalMs = Date.now() - sessionStart;

  // 4. 验收：文件存在、可解码、帧数与分辨率正确
  const result = await page.evaluate(() => ({
    saveCalls: window.__saveCalls,
    savedBase64: window.__savedBase64,
    cameraProbe: window.__goldenCameraProbe,
    delivery: document.querySelector('[role="status"]')?.textContent,
    activeTab: document.querySelector('.right-tabs .panel-tab.active')?.textContent,
  }));
  assert.equal(result.saveCalls.length, 1, '一次导出应只保存一次');
  assert.ok(result.saveCalls[0].byteLength > 1000, '导出的视频为空');
  assert.ok(result.savedBase64, '没有拿到保存的视频字节');

  assert.equal(result.cameraProbe.length, 12, `相机采样帧数应为 12，实际 ${result.cameraProbe.length}`);
  const firstCamera = result.cameraProbe[0];
  const lastCamera = result.cameraProbe[result.cameraProbe.length - 1];
  const cameraMoved = firstCamera.position.some((value, index) => Math.abs(value - lastCamera.position[index]) > 1e-3);
  assert.ok(cameraMoved, '相机轨迹没有进入导出帧');
  assert.ok(Math.abs(firstCamera.time) < 1e-9, `首帧时间应为 0，实际 ${firstCamera.time}`);
  assert.ok(Math.abs(lastCamera.time - 11 / 24) < 1e-9, `末帧时间应为 11/24，实际 ${lastCamera.time}`);

  const videoPath = join(outputDir, 'golden-path.mp4');
  writeFileSync(videoPath, Buffer.from(result.savedBase64, 'base64'));
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate,duration',
    '-of', 'json', videoPath,
  ], { encoding: 'utf8' }));
  const stream = probe.streams?.[0];
  assert.ok(stream, 'ffprobe 没有读到视频流');
  assert.equal(Number(stream.nb_read_frames), 12, `可解码帧数应为 12，实际 ${stream.nb_read_frames}`);
  assert.equal(stream.width, 1280, `宽度应为 1280，实际 ${stream.width}`);
  assert.equal(stream.height, 720, `高度应为 720，实际 ${stream.height}`);
  assert.ok(Math.abs(Number(stream.duration) - 0.5) < 0.2, `时长应接近 0.5s，实际 ${stream.duration}`);

  await page.screenshot({ path: join(outputDir, 'golden-path.png'), fullPage: true });

  assert.deepEqual(modelErrors, [], `模型资源加载失败：\n${modelErrors.join('\n')}`);
  assert.deepEqual(errors, [], `浏览器错误：\n${errors.join('\n')}`);
  assert.ok(totalMs < 10 * 60 * 1000, `黄金链路超过 10 分钟：${totalMs}ms`);

  const report = {
    passed: true,
    origin,
    asset: 'public/models/microduck/microduck.urdf',
    timings: { pageReadyMs, importMs, editMs, exportMs, totalMs },
    edit,
    camera: {
      keyframes: edit.cameraKeyframes,
      first: firstCamera,
      last: lastCamera,
      moved: cameraMoved,
    },
    export: { frameCountText, saveCalls: result.saveCalls, stream },
    video: videoPath,
    errors,
  };
  writeFileSync(join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`黄金链路通过：${totalMs}ms（页面 ${pageReadyMs}ms / 导入 ${importMs}ms / 编辑 ${editMs}ms / 导出 ${exportMs}ms）`);
  console.log(`产物：${videoPath}`);
} finally {
  await browser?.close();
  await server.close();
}

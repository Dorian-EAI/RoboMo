#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const repoRoot = resolve(packageRoot, '..', '..');
const output = await mkdtemp(join(tmpdir(), 'robomo-antara-room-p2-'));
const framesPath = join(packageRoot, 'demo', 'antara_space_transition_frames.json');
const renderScript = join(packageRoot, 'demo', 'antara_deform_render.py');
const probeScript = join(packageRoot, 'demo', 'antara_room_projection_probe.py');
const blender = [
  process.env.ROBOMO_BLENDER,
  '/Applications/Blender.app/Contents/MacOS/Blender',
  'blender',
].filter(Boolean).find(path => path === 'blender' || existsSync(path));
assert.ok(blender, '需要 Blender 才能生成本地 P2 验收包');

let packageDir;
if (process.argv[2]) {
  packageDir = resolve(process.argv[2]);
  assert.ok(existsSync(join(packageDir, 'deform_assets.json')), '验收包缺少 deform_assets.json');
  assert.ok(existsSync(join(packageDir, 'frames.json')), '验收包缺少 frames.json');
} else {
  packageDir = join(output, 'package');
  await mkdir(packageDir, { recursive: true });
  await copyFile(framesPath, join(packageDir, 'frames.json'));
  execFileSync(blender, [
    '-b', '--python-exit-code', '1', '--python', renderScript, '--',
    'refine', '--frames', join(packageDir, 'frames.json'),
    '--out', join(packageDir, 'refined.glb'),
    '--sidecar', join(packageDir, 'deform_assets.json'), '--mock',
  ], { cwd: packageRoot, encoding: 'utf8', timeout: 300_000, maxBuffer: 20_000_000 });
}
const sidecar = JSON.parse(await readFile(join(packageDir, 'deform_assets.json'), 'utf8'));
const glbPath = join(packageDir, sidecar.glb);
assert.ok(existsSync(glbPath), '验收包缺少 sidecar GLB');
const blenderReportPath = join(output, 'blender-projection.json');
execFileSync(blender, [
  '-b', '--python-exit-code', '1', '--python', probeScript, '--',
  '--frames', join(packageDir, 'frames.json'),
  '--sidecar', join(packageDir, 'deform_assets.json'),
  '--out', blenderReportPath,
], { cwd: packageRoot, encoding: 'utf8', timeout: 300_000, maxBuffer: 20_000_000 });

const missingDir = join(output, 'missing-glb');
await mkdir(missingDir, { recursive: true });
await copyFile(join(packageDir, 'frames.json'), join(missingDir, 'frames.json'));
await copyFile(join(packageDir, 'deform_assets.json'), join(missingDir, 'deform_assets.json'));

await build({ root: packageRoot, logLevel: 'warn' });
const server = await preview({ root: packageRoot, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
const origin = server.resolvedUrls.local[0];
const browsers = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = browsers.find(path => existsSync(path));
const errors = [];
let browser;
let webReport;
let captureColors;
try {
  browser = await chromium.launch({
    executablePath,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  context.on('response', response => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  context.on('requestfailed', request => errors.push(`REQFAIL ${request.url()} ${request.failure()?.errorText ?? ''}`));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`${message.text()} @ ${message.location().url ?? 'unknown'}`);
  });
  await page.goto(origin);
  const welcomeClose = page.locator('.welcome-overlay').getByTitle('关闭');
  if (await welcomeClose.isVisible().catch(() => false)) await welcomeClose.click();
  const robotProjectName = await page.locator('.project-name').innerText();
  const robotJointValues = await page.locator('.joint-row__value').allInnerTexts();
  const robotMode = await page.locator('.mode-toggle__btn--active').innerText();
  const storageBefore = await page.evaluate(() => JSON.stringify(localStorage));

  await page.getByTitle('Antara 房间预览', { exact: true }).click();
  await page.getByRole('dialog', { name: 'Antara 房间只读预览' }).waitFor();
  const directoryInput = page.locator('input[webkitdirectory]');
  await directoryInput.setInputFiles(packageDir);
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="room-preview-canvas"]')
    || document.querySelector('.room-preview-empty--error'), null, { timeout: 120_000 });
  const loadFailure = page.locator('.room-preview-empty--error');
  if (await loadFailure.isVisible().catch(() => false)) {
    await page.screenshot({ path: join(output, 'load-failure.png'), fullPage: true });
    throw new Error(`Web 房间包加载失败：${await loadFailure.innerText()}；证据 ${output}`);
  }
  await page.locator('[data-testid="room-preview-canvas"]').waitFor({ timeout: 30_000 });
  await page.getByText('精确匹配', { exact: true }).waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('[data-testid="room-preview-status"]').count(), 0);

  const reportDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '投影报告', exact: true }).click();
  const webReportPath = join(output, 'web-projection.json');
  await (await reportDownload).saveAs(webReportPath);
  webReport = JSON.parse(await readFile(webReportPath, 'utf8'));
  assert.equal(webReport.schema, 'robomo.room-preview.projection/1.0');
  assert.equal(webReport.visualOnly, true);
  assert.equal(webReport.assetIds.length, 7);
  assert.equal(webReport.samples.length, 10);
  assert.equal(await page.locator('.room-preview-frame-label').innerText(), '1 / 576');

  const sampleButtons = page.locator('.room-preview-samples button');
  assert.equal(await sampleButtons.count(), 10);
  await sampleButtons.filter({ hasText: /中/ }).click();
  assert.equal(await page.locator('.room-preview-frame-label').innerText(), '288 / 576');
  await sampleButtons.filter({ hasText: /尾/ }).click();
  assert.equal(await page.locator('.room-preview-frame-label').innerText(), '576 / 576');
  await sampleButtons.filter({ hasText: /首/ }).click();
  assert.equal(await page.locator('.room-preview-frame-label').innerText(), '1 / 576');

  const captureDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出当前帧', exact: true }).click();
  const capturePath = join(output, 'room-frame-0000.png');
  await (await captureDownload).saveAs(capturePath);
  await page.locator('.room-preview-inspector').getByText(/色 · 通过/).waitFor();
  captureColors = await page.locator('.room-preview-inspector dl').nth(1).locator('dd').nth(2).innerText();
  await page.screenshot({ path: join(output, 'room-preview.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const dialog = document.querySelector('.room-preview-dialog')?.getBoundingClientRect();
    return dialog && Math.abs(dialog.height - window.innerHeight) < 1 && Math.abs(dialog.width - window.innerWidth) < 1;
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const mobileLayout = await page.evaluate(() => {
    const bounds = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null;
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      inspectorVisible: getComputedStyle(document.querySelector('.room-preview-inspector')).display !== 'none',
      headerCount: document.querySelectorAll('.room-preview-header').length,
      dialog: bounds('.room-preview-dialog'),
      header: bounds('.room-preview-header'),
      stage: bounds('.room-preview-stage'),
      canvas: bounds('.room-preview-canvas canvas'),
      timeline: bounds('.room-preview-timeline'),
      scroll: { x: window.scrollX, y: window.scrollY },
      visualViewport: window.visualViewport ? { offsetTop: window.visualViewport.offsetTop, pageTop: window.visualViewport.pageTop, height: window.visualViewport.height } : null,
    };
  });
  await page.screenshot({ path: join(output, 'room-preview-mobile.png') });
  assert.ok(mobileLayout.scrollWidth <= mobileLayout.viewport.width, `390px 房间预览不得横向溢出：${JSON.stringify(mobileLayout)}`);
  assert.equal(mobileLayout.inspectorVisible, false, `390px 隐藏检查器：${JSON.stringify(mobileLayout)}`);
  assert.equal(mobileLayout.headerCount, 1, `移动端只能有一个弹窗 Header：${JSON.stringify(mobileLayout)}`);
  assert.ok(mobileLayout.header.y >= 0 && mobileLayout.header.y <= 1, `移动端 Header 必须位于视口顶部：${JSON.stringify(mobileLayout)}`);
  assert.ok(mobileLayout.timeline.y + mobileLayout.timeline.height <= mobileLayout.viewport.height + 1, `移动端时间轴不得溢出视口：${JSON.stringify(mobileLayout)}`);
  assert.ok(mobileLayout.canvas.width > 0 && mobileLayout.canvas.height > 0, `移动端画布必须有有效尺寸：${JSON.stringify(mobileLayout)}`);
  await page.setViewportSize({ width: 1440, height: 900 });

  const downloads = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Space');
  await page.keyboard.press('k');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(100);
  assert.deepEqual(downloads, [], '房间预览中的机器人快捷键不得触发导出下载');
  assert.equal(await page.locator('.project-name').innerText(), robotProjectName, '项目名不得被房间预览修改');
  assert.deepEqual(await page.locator('.joint-row__value').allInnerTexts(), robotJointValues, '关节值不得被房间预览修改');
  assert.equal(await page.locator('.mode-toggle__btn--active').innerText(), robotMode, '机器人 UI 模式不得被房间预览修改');
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), storageBefore, '机器人本地状态不得被房间预览修改');

  await page.getByTitle('关闭房间预览', { exact: true }).click();
  await page.getByTitle('Antara 房间预览', { exact: true }).click();
  await page.getByText('选择一个 Antara 房间包', { exact: true }).waitFor();
  assert.equal(await page.locator('.room-preview-canvas canvas').count(), 0, '关闭后必须释放旧画布');

  await directoryInput.setInputFiles(missingDir);
  await page.getByText('房间包加载失败', { exact: true }).waitFor({ timeout: 30_000 });
  await page.getByText(/缺少 sidecar 指定的 GLB/, { exact: false }).waitFor();
  await page.screenshot({ path: join(output, 'missing-glb.png'), fullPage: true });
} finally {
  await browser?.close();
  await server.close();
}
assert.deepEqual(errors, [], `浏览器错误：${JSON.stringify(errors, null, 2)}`);

const blenderReport = JSON.parse(await readFile(blenderReportPath, 'utf8'));
assert.deepEqual(webReport.assetIds, blenderReport.assetIds, 'Web/Blender 家具 ID 必须精确一致');
assert.deepEqual(webReport.sampleIndices, blenderReport.sampleIndices, 'Web/Blender 采样帧必须精确一致');
assert.deepEqual(webReport.camera, blenderReport.camera, 'Web/Blender 相机模型必须精确一致');
let maxWorldError = 0;
let maxScreenError = 0;
for (let sampleIndex = 0; sampleIndex < webReport.samples.length; sampleIndex++) {
  const webSample = webReport.samples[sampleIndex];
  const blenderSample = blenderReport.samples[sampleIndex];
  assert.equal(webSample.i, blenderSample.i);
  assert.equal(webSample.tVideo, blenderSample.tVideo);
  assert.equal(webSample.activeStep, blenderSample.activeStep);
  for (let assetIndex = 0; assetIndex < webSample.assets.length; assetIndex++) {
    const webAsset = webSample.assets[assetIndex];
    const blenderAsset = blenderSample.assets[assetIndex];
    assert.equal(webAsset.id, blenderAsset.id);
    assert.deepEqual(webAsset.pose, blenderAsset.pose);
    for (const bound of ['min', 'max']) {
      for (let axis = 0; axis < 3; axis++) {
        maxWorldError = Math.max(maxWorldError, Math.abs(webAsset.worldBoundsAntara[bound][axis] - blenderAsset.worldBoundsAntara[bound][axis]));
      }
      for (let axis = 0; axis < 2; axis++) {
        maxScreenError = Math.max(maxScreenError, Math.abs(webAsset.screenBounds[bound][axis] - blenderAsset.screenBounds[bound][axis]));
      }
    }
  }
}
assert.ok(maxWorldError <= 2e-5, `世界 AABB 偏差过大：${maxWorldError}`);
assert.ok(maxScreenError <= 2e-5, `屏幕 AABB 偏差过大：${maxScreenError}`);

const summary = {
  date: new Date().toISOString(),
  packageDir,
  glbSha256: sidecar.glbSha256,
  fixture: sidecar.mock ? 'local-mock-visual' : 'visual-package',
  assets: webReport.assetIds.length,
  sampleIndices: webReport.sampleIndices,
  maxWorldError,
  maxScreenError,
  captureColors,
  robotReadOnly: true,
  missingGlbFailClosed: true,
  browserErrors: errors,
  artifacts: output,
};
await writeFile(join(output, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));

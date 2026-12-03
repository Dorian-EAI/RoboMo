#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(process.env.ROBOMO_EXPORT_OUTPUT_DIR ?? join(root, '../../research/rea/export-delivery-r1'));
mkdirSync(outputDir, { recursive: true });
const executablePath = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find(path => existsSync(path));
assert.ok(executablePath, '需要 Edge 或 Chrome');

const server = await preview({
  build: { outDir: process.env.ROBOMO_DIST || 'dist' },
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
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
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
  await page.addInitScript(() => {
    try { localStorage.setItem('robomo-welcome-seen', '1'); } catch {}
    window.__saveMode = 'cancel';
    window.__saveCalls = [];
    window.__artifactActions = [];
    window.robomoDesktop = {
      saveDownload: async ({ filename, data }) => {
        const bytes = new Uint8Array(data);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const sha256 = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
        window.__saveCalls.push({ filename, byteLength: bytes.byteLength, sha256, mode: window.__saveMode });
        if (window.__saveMode === 'saved') window.__savedBytes = bytes;
        if (window.__saveMode === 'cancel') return null;
        if (window.__saveMode === 'fail') throw new Error('synthetic disk full');
        return `/tmp/${filename}`;
      },
      openSavedFile: async path => { window.__artifactActions.push({ action: 'open', path }); },
      revealSavedFile: async path => { window.__artifactActions.push({ action: 'reveal', path }); },
    };
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('.app').waitFor();
  await page.waitForFunction(() => typeof window.__captureExportScene === 'function' && typeof window.__renderExportFrame === 'function');
  await page.locator('body').click({ position: { x: 700, y: 300 } });
  await page.waitForTimeout(300);

  const activeTab = () => page.locator('.right-tabs .panel-tab.active').innerText();
  await page.evaluate(() => {
    window.__keyProbe = [];
    window.addEventListener('keydown', event => window.__keyProbe.push({ key: event.key, ctrl: event.ctrlKey, meta: event.metaKey, target: event.target?.tagName }));
  });
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(100);
  assert.match(await activeTab(), /导出/, `Cmd+E did not open the export tab: ${JSON.stringify(await page.evaluate(() => window.__keyProbe))}`);

  await page.locator('.right-tabs').getByRole('button', { name: '动作库', exact: true }).click();
  await page.locator('.project-name').click();
  await page.locator('.project-name-input').press('Meta+e');
  assert.match(await activeTab(), /动作库/, 'Cmd+E leaked into a text input');
  await page.locator('.project-name-input').press('Escape');

  await page.getByTitle('设置', { exact: true }).click();
  await page.locator('.modal-overlay').waitFor();
  await page.keyboard.press('Control+e');
  assert.match(await activeTab(), /动作库/, 'Cmd+E leaked into a modal');
  await page.locator('.modal-close').click();

  await page.keyboard.press('Control+e');
  await page.getByRole('button', { name: '720P', exact: true }).click();
  await page.getByRole('button', { name: '24 fps', exact: true }).click();
  await page.getByRole('button', { name: '720P', exact: true }).click();
  await page.getByLabel('导出开始秒数').fill('0.5');
  await page.getByLabel('导出结束秒数').fill('1');
  assert.equal(await page.getByTestId('export-frame-count').innerText(), '12', 'UI frame count must reflect export range');
  await page.getByLabel('预览开始秒数').fill('0.25');
  await page.getByLabel('预览结束秒数').fill('0.75');
  assert.equal(await page.evaluate(() => window.__robomo_store.getState().exportState.previewRange.start), 0.25);
  await page.getByLabel('导出开始秒数').fill('2');
  assert.equal(await page.getByRole('button', { name: '导出视频', exact: true }).isDisabled(), true, 'Empty range must disable export');
  await page.getByLabel('导出开始秒数').fill('0.5');

  await page.evaluate(() => {
    const originalCapture = window.__captureExportScene;
    const originalRender = window.__renderExportFrame;
    const slider = document.querySelector('.joint-row__slider');
    if (!slider) throw new Error('Joint slider not found');
    const initialValue = Number(slider.value);
    const editedValue = Number(slider.max);
    window.__exportProbe = {
      captures: 0,
      renders: 0,
      renderTimes: [],
      initialValue,
      editedValue,
      firstJointState: null,
      edited: false,
    };
    window.__captureExportScene = (...args) => {
      window.__exportProbe.captures++;
      const snapshot = originalCapture(...args);
      if (window.__exportProbe.captures === 1) {
        slider.value = String(editedValue);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        window.__exportProbe.edited = true;
      }
      return snapshot;
    };
    window.__renderExportFrame = (...args) => {
      window.__exportProbe.renders++;
      window.__exportProbe.renderTimes.push(args[5]);
      if (window.__exportProbe.renders === 1) {
        window.__exportProbe.firstJointState = { ...args[1] };
      }
      return originalRender(...args);
    };
  });

  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(candidate => candidate.textContent?.includes('导出视频'));
    if (!button) throw new Error('Export button not found');
    button.click();
    button.click();
  });
  await page.waitForFunction(() => window.__saveCalls.length === 1, null, { timeout: 180000 });
  await page.getByText('已取消保存，编码结果已保留，可重试保存。', { exact: true }).waitFor();

  await page.evaluate(() => { window.__saveMode = 'fail'; });
  await page.getByRole('button', { name: '重试保存', exact: true }).click();
  await page.waitForFunction(() => window.__saveCalls.length === 2);
  await page.getByText('保存失败：synthetic disk full', { exact: true }).waitFor();

  await page.evaluate(() => { window.__saveMode = 'saved'; });
  await page.getByRole('button', { name: '重试保存', exact: true }).click();
  await page.waitForFunction(() => window.__saveCalls.length === 3);
  await page.getByText('视频已保存', { exact: true }).waitFor();

  const result = await page.evaluate(() => ({
    probe: window.__exportProbe,
    saveCalls: window.__saveCalls,
    liveValue: Number(document.querySelector('.joint-row__slider')?.value),
    activeTab: document.querySelector('.right-tabs .panel-tab.active')?.textContent,
    delivery: document.querySelector('[role="status"]')?.textContent,
  }));
  const firstJointValue = Object.values(result.probe.firstJointState)[0];
  assert.equal(result.probe.captures, 1, 'Concurrent clicks captured more than one export scene');
  assert.equal(result.probe.renders, 12, 'Export did not render exactly 12 frames');
  assert.ok(Math.abs(result.probe.renderTimes[0] - 0.5) < 1e-12, 'First frame must honor nonzero start');
  assert.ok(Math.abs(result.probe.renderTimes.at(-1) - (0.5 + 11 / 24)) < 1e-12, 'Last frame must follow output fps');
  assert.equal(result.probe.edited, true, 'Live project was not edited during export');
  assert.equal(firstJointValue, result.probe.initialValue, 'Export used live state after submission');
  assert.equal(result.liveValue, result.probe.editedValue, 'Live project edit did not apply');
  assert.equal(result.saveCalls.length, 3);
  assert.deepEqual(result.saveCalls.map(call => call.mode), ['cancel', 'fail', 'saved']);
  assert.equal(new Set(result.saveCalls.map(call => call.sha256)).size, 1, 'Retry re-encoded the video');
  assert.ok(result.saveCalls.every(call => call.byteLength > 1000), 'Encoded blob is empty');
  assert.match(result.delivery, /视频已保存/);

  await page.getByRole('button', { name: '打开产物', exact: true }).click();
  await page.getByRole('button', { name: 'Finder 定位', exact: true }).click();
  await page.waitForFunction(() => window.__artifactActions.length === 2);
  const savedBytes = await page.evaluate(() => [...window.__savedBytes]);
  const videoPath = join(outputDir, 'export-range.mp4');
  writeFileSync(videoPath, Buffer.from(savedBytes));
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate,duration', '-of', 'json', videoPath], { encoding: 'utf8' }));
  assert.equal(Number(probe.streams[0].nb_read_frames), 12, 'Encoded video must contain exactly 12 decodable frames');
  assert.equal(probe.streams[0].width, 1280);
  assert.equal(probe.streams[0].height, 720);
  const artifactActions = await page.evaluate(() => window.__artifactActions);
  assert.deepEqual(artifactActions.map(action => action.action), ['open', 'reveal']);
  await page.screenshot({ path: join(outputDir, 'export-delivery.png'), fullPage: true });
  const report = {
    passed: true,
    origin,
    shortcutGuards: true,
    concurrentCaptureCount: result.probe.captures,
    renderedFrames: result.probe.renders,
    renderTimes: result.probe.renderTimes,
    encodedProbe: probe,
    artifactActions,
    editedDuringExport: result.probe.edited,
    submittedJointValue: result.probe.initialValue,
    firstRenderedJointValue: firstJointValue,
    liveJointValueAfterEdit: result.liveValue,
    saveCalls: result.saveCalls,
    errors,
  };
  writeFileSync(join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  assert.deepEqual(errors, [], `Browser errors:\n${errors.join('\n')}`);
  console.log(`Export delivery smoke passed: ${join(outputDir, 'report.json')}`);
} finally {
  await browser?.close();
  await server.close();
}

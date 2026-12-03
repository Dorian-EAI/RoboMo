import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const smokeRoot = resolve(desktopRoot, '.smoke');
const downloadDirectory = join(smokeRoot, 'downloads');
const profileDirectory = join(smokeRoot, 'profile');
const screenshots = join(smokeRoot, 'screenshots');

async function waitFor(check, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  throw new Error('Timed out waiting for desktop condition');
}

async function launch(port, projectPath) {
  const args = ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDirectory}`];
  if (projectPath) args.push(projectPath);
  const child = spawn(electronBinary, args, {
    cwd: desktopRoot,
    env: {
      ...process.env,
      ROBOMO_DESKTOP_TEST_DOWNLOAD_DIR: downloadDirectory,
      ROBOMO_WORKSPACE: downloadDirectory,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const browser = await waitFor(async () => {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Electron exited early (${child.exitCode ?? child.signalCode})\n${logs}`);
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      return null;
    }
  });
  const page = await waitFor(() => browser.contexts()[0]?.pages()[0]);
  await page.waitForSelector('.app', { timeout: 30000 });
  return { child, browser, page, logs: () => logs };
}

async function stop(session) {
  if (!session) return;
  const child = session.child;
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise(resolveExit => child.once('exit', resolveExit)),
      new Promise(resolveWait => setTimeout(resolveWait, 1500)),
    ]);
  }
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise(resolveExit => child.once('exit', resolveExit));
  }
  await session.browser.close().catch(() => {});
}

async function inspectPage(page) {
  await page.waitForFunction(() => Boolean(window.robomoDesktop));
  const result = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      title: document.title,
      platform: window.robomoDesktop.platform,
      workspace: null,
      requireType: typeof window.require,
      downloadBridge: window.__robomoDesktopDownloadBridge === true,
      webAssembly: typeof WebAssembly,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      origin: window.location.origin,
    };
  });
  result.workspace = await page.evaluate(() => window.robomoDesktop.getWorkspace());
  assert.match(result.title, /RoboMo/);
  assert.equal(result.platform, 'darwin');
  assert.equal(result.workspace, downloadDirectory);
  assert.equal(result.requireType, 'undefined');
  assert.equal(result.downloadBridge, true);
  assert.equal(result.webAssembly, 'object');
  assert.ok(result.canvas?.width > 0 && result.canvas.height > 0, 'WebGL canvas is empty');
  assert.ok(result.overflow <= 1, `Horizontal overflow: ${result.overflow}`);
  assert.match(result.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  return result;
}

async function writePersistenceProbe(page) {
  await page.evaluate(() => new Promise((resolveProbe, rejectProbe) => {
    const request = indexedDB.open('robomo-desktop-smoke', 1);
    request.onerror = () => rejectProbe(request.error);
    request.onupgradeneeded = () => request.result.createObjectStore('probe');
    request.onsuccess = () => {
      const transaction = request.result.transaction('probe', 'readwrite');
      transaction.objectStore('probe').put('persisted', 'desktop');
      transaction.oncomplete = () => { request.result.close(); resolveProbe(); };
      transaction.onerror = () => rejectProbe(transaction.error);
    };
  }));
}

async function readPersistenceProbe(page) {
  return page.evaluate(() => new Promise((resolveProbe, rejectProbe) => {
    const request = indexedDB.open('robomo-desktop-smoke', 1);
    request.onerror = () => rejectProbe(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction('probe', 'readonly');
      const get = transaction.objectStore('probe').get('desktop');
      get.onsuccess = () => { request.result.close(); resolveProbe(get.result); };
      get.onerror = () => rejectProbe(get.error);
    };
  }));
}

await rm(smokeRoot, { recursive: true, force: true });
await mkdir(downloadDirectory, { recursive: true });
await mkdir(screenshots, { recursive: true });

let session;
const errors = [];
const summary = { platform: process.platform, arch: process.arch, phases: [] };
try {
  session = await launch(9333);
  const page = session.page;
  page.on('pageerror', error => errors.push(`phase1: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`phase1 console: ${message.text()}`);
  });
  await page.locator('.welcome-close').click().catch(() => {});
  summary.phases.push({ phase: 'workbench', ...(await inspectPage(page)) });
  await writePersistenceProbe(page);

  await page.locator('.project-name').click();
  await page.locator('.project-name-input').fill('Mac Desktop Smoke');
  await page.locator('.project-name-input').press('Enter');
  await page.evaluate(() => window.robomoDesktop.requestSave());
  const savedPath = await waitFor(async () => {
    const files = await readdir(downloadDirectory);
    return files.find(name => name.endsWith('.robomo.json'));
  });
  const projectPath = join(downloadDirectory, savedPath);
  const savedProject = JSON.parse(await readFile(projectPath, 'utf8'));
  assert.equal(savedProject.meta.name, 'Mac Desktop Smoke');
  await page.screenshot({ path: join(screenshots, 'workbench.png') });
  await access(projectPath);
  await access(join(screenshots, 'workbench.png'));
  summary.savedProject = projectPath;

  await page.keyboard.press('Control+e');
  await page.getByRole('button', { name: '720P', exact: true }).click();
  await page.getByRole('button', { name: '24 fps', exact: true }).click();
  await page.getByLabel('导出开始秒数').fill('0.5');
  await page.getByLabel('导出结束秒数').fill('1');
  assert.equal(await page.getByTestId('export-frame-count').innerText(), '12');
  const artifactGuards = await page.evaluate(async () => {
    const desktop = window.robomoDesktop;
    const reject = async action => {
      try { await desktop[action]('/tmp/not-a-saved-robomo-artifact.mp4'); return false; }
      catch (error) { return String(error.message).includes('已保存'); }
    };
    return {
      open: typeof desktop.openSavedFile,
      reveal: typeof desktop.revealSavedFile,
      openRejected: await reject('openSavedFile'),
      revealRejected: await reject('revealSavedFile'),
    };
  });
  assert.deepEqual(artifactGuards, { open: 'function', reveal: 'function', openRejected: true, revealRejected: true });
  summary.artifactGuards = artifactGuards;
  await page.getByRole('button', { name: '导出视频', exact: true }).click();
  await page.getByText('视频已保存', { exact: true }).waitFor({ timeout: 180000 });
  const exportedVideo = await waitFor(async () => {
    const files = await readdir(downloadDirectory);
    return files.find(name => name.endsWith('.mp4'));
  });
  const videoPath = join(downloadDirectory, exportedVideo);
  const videoBytes = await readFile(videoPath);
  assert.ok(videoBytes.byteLength > 1000, 'Desktop exported video is empty');
  summary.exportedVideo = { path: videoPath, byteLength: videoBytes.byteLength };
  await page.screenshot({ path: join(screenshots, 'exported.png') });

  const beforeNavigation = page.url();
  await page.evaluate(() => { window.location.href = 'https://example.com/'; });
  await page.waitForTimeout(300);
  assert.equal(page.url(), beforeNavigation, 'External navigation was not blocked');
  await stop(session);
  session = null;
  await access(projectPath);

  session = await launch(9334, projectPath);
  const reopened = session.page;
  reopened.on('pageerror', error => errors.push(`phase2: ${error.message}`));
  reopened.on('console', message => {
    if (message.type() === 'error') errors.push(`phase2 console: ${message.text()}`);
  });
  await reopened.waitForFunction(() => document.querySelector('.project-name')?.textContent === 'Mac Desktop Smoke');
  assert.equal(await reopened.locator('.welcome-overlay').count(), 0, 'Welcome overlay did not close after native open');
  const reopenedInspection = await inspectPage(reopened);
  assert.equal(reopenedInspection.origin, summary.phases[0].origin, 'IndexedDB origin changed between launches');
  assert.equal(await readPersistenceProbe(reopened), 'persisted', 'IndexedDB data did not survive restart');
  summary.phases.push({ phase: 'reopen', ...reopenedInspection, projectName: 'Mac Desktop Smoke' });
  await reopened.screenshot({ path: join(screenshots, 'reopened.png') });

  assert.deepEqual(errors, [], `Desktop console errors:\n${errors.join('\n')}`);
  summary.passed = true;
  summary.errors = errors;
  await writeFile(join(smokeRoot, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`RoboMo desktop smoke passed: ${join(smokeRoot, 'summary.json')}`);
} catch (error) {
  summary.passed = false;
  summary.error = error.stack;
  summary.errors = errors;
  await writeFile(join(smokeRoot, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.error(error);
  if (session) console.error(session.logs());
  process.exitCode = 1;
} finally {
  await stop(session);
}

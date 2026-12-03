import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const appPath = resolve(process.argv[2] ?? '');
const projectPath = resolve(process.argv[3] ?? '');
const executable = join(appPath, 'Contents', 'MacOS', 'RoboMo');
const outputRoot = join(desktopRoot, '.smoke-packaged');
const profileDirectory = join(outputRoot, 'profile');

async function waitFor(check, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  throw new Error('Timed out waiting for packaged desktop condition');
}

async function launch(debugPort) {
  const child = spawn(executable, [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDirectory}`,
    projectPath,
  ], { cwd: desktopRoot, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const browser = await waitFor(async () => {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Packaged app exited early (${child.exitCode ?? child.signalCode})\n${logs}`);
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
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

async function inspect(page) {
  await page.waitForFunction(() => document.querySelector('.project-name')?.textContent === 'Mac Desktop Smoke');
  await page.waitForFunction(() => document.querySelectorAll('.welcome-overlay').length === 0);
  await page.waitForFunction(() => Boolean(window.robomoDesktop));
  const result = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas');
    return {
      title: document.title,
      projectName: document.querySelector('.project-name')?.textContent,
      platform: window.robomoDesktop.platform,
      version: window.robomoDesktop.version,
      environment: await window.robomoDesktop.getEnvironment(),
      origin: window.location.origin,
      requireType: typeof window.require,
      downloadBridge: window.__robomoDesktopDownloadBridge === true,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      welcomeOverlays: document.querySelectorAll('.welcome-overlay').length,
    };
  });
  assert.match(result.title, /RoboMo/);
  assert.equal(result.projectName, 'Mac Desktop Smoke');
  assert.equal(result.platform, 'darwin');
  assert.equal(result.environment.platform, 'darwin');
  assert.ok(result.environment.electron);
  assert.ok(result.environment.blender.path, 'Bundled environment detection did not find Blender');
  assert.equal(result.requireType, 'undefined');
  assert.equal(result.downloadBridge, true);
  assert.match(result.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(result.canvas?.width > 0 && result.canvas.height > 0, 'WebGL canvas is empty');
  assert.ok(result.overflow <= 1, `Horizontal overflow: ${result.overflow}`);
  assert.equal(result.welcomeOverlays, 0);
  await page.getByTitle('任务中心', { exact: true }).click();
  await page.getByRole('dialog', { name: '任务中心' }).waitFor();
  assert.match(await page.getByRole('dialog', { name: '任务中心' }).innerText(), /结果只入库/);
  result.taskCenter = { visible: true, persistentNotice: true };
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: '任务中心' }).waitFor({ state: 'detached' });
  await page.keyboard.press('Control+e');
  await page.getByRole('button', { name: '720P', exact: true }).click();
  await page.getByRole('button', { name: '24 fps', exact: true }).click();
  await page.getByLabel('导出开始秒数').fill('0.5');
  await page.getByLabel('导出结束秒数').fill('1');
  assert.equal(await page.getByTestId('export-frame-count').innerText(), '12');
  const artifactBridge = await page.evaluate(async () => ({
    open: typeof window.robomoDesktop.openSavedFile,
    reveal: typeof window.robomoDesktop.revealSavedFile,
    rejectedUnsavedPath: await window.robomoDesktop.revealSavedFile('/tmp/not-saved-by-robomo.mp4').then(() => false, () => true),
  }));
  assert.deepEqual(artifactBridge, { open: 'function', reveal: 'function', rejectedUnsavedPath: true });
  result.exportDelivery = { preset: true, independentRange: true, frameCount: 12, artifactBridge };
  return result;
}

await access(executable, constants.X_OK);
await access(projectPath, constants.R_OK);
await rm(outputRoot, { recursive: true, force: true });
await mkdir(profileDirectory, { recursive: true });

let session;
const errors = [];
const summary = { appPath, projectPath, platform: process.platform, arch: process.arch, launches: [] };
try {
  session = await launch(9341);
  session.page.on('pageerror', error => errors.push(`launch1: ${error.message}`));
  session.page.on('console', message => {
    if (message.type() === 'error') errors.push(`launch1 console: ${message.text()}`);
  });
  const welcome = session.page.locator('.welcome-overlay');
  if (await welcome.count()) await welcome.click({ position: { x: 4, y: 4 } });
  await welcome.waitFor({ state: 'detached' });
  summary.launches.push(await inspect(session.page));
  await session.page.screenshot({ path: join(outputRoot, 'packaged.png') });
  await stop(session);
  session = null;

  session = await launch(9342);
  session.page.on('pageerror', error => errors.push(`launch2: ${error.message}`));
  session.page.on('console', message => {
    if (message.type() === 'error') errors.push(`launch2 console: ${message.text()}`);
  });
  summary.launches.push(await inspect(session.page));
  assert.equal(summary.launches[1].origin, summary.launches[0].origin, 'Packaged IndexedDB origin changed');
  assert.deepEqual(errors, [], `Packaged console errors:\n${errors.join('\n')}`);
  summary.passed = true;
  await writeFile(join(outputRoot, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`Packaged RoboMo smoke passed: ${join(outputRoot, 'summary.json')}`);
} catch (error) {
  summary.passed = false;
  summary.error = error.stack;
  summary.errors = errors;
  await writeFile(join(outputRoot, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.error(error);
  if (session) console.error(session.logs());
  process.exitCode = 1;
} finally {
  await stop(session);
}

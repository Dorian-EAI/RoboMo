#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(process.env.ROBOMO_TASK_CENTER_OUTPUT_DIR ?? join(root, '../../research/rea/task-center-r2'));
mkdirSync(outputDir, { recursive: true });
const executablePath = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find(path => existsSync(path));
assert.ok(executablePath, '需要 Edge 或 Chrome');

const server = await createServer({ root, server: { host: '127.0.0.1', port: Number(process.env.ROBOMO_TASK_CENTER_PORT ?? 5197), strictPort: true } });
await server.listen();
const origin = server.resolvedUrls.local[0];
const errors = [];
const confirmQueue = [];
let dialogShift = 0;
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
  context.on('requestfailed', request => errors.push(`REQFAIL ${request.url()} ${request.failure()?.errorText}`));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('https://fonts.gstatic.com/**', route => route.fulfill({ status: 204 }));
  await page.addInitScript(() => {
    localStorage.setItem('robomo-welcome-seen', '1');
    localStorage.removeItem('robomo_meshy_api_key');
  });
  page.on('dialog', async dialog => {
    const response = confirmQueue[dialogShift++] ?? 'dismiss';
    if (response === 'accept') await dialog.accept();
    else await dialog.dismiss();
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('.app').waitFor();
  await page.waitForFunction(() => typeof window.__robomo_store?.getState === 'function');

  const source = await page.evaluate(() => {
    const store = window.__robomo_store.getState();
    store.newProject();
    store.setProjectName('任务中心来源项目');
    return { projectId: window.__robomo_store.getState().currentProjectId, revision: window.__robomo_store.getState().projectRevision };
  });
  await page.getByRole('button', { name: '生成模型', exact: true }).click();
  await page.getByText('模拟模型已生成；请打开任务中心显式应用到当前项目。', { exact: true }).waitFor({ timeout: 30000 }).catch(async error => {
    console.error(JSON.stringify({ errors, text: (await page.locator('body').innerText()).slice(-5000) }, null, 2));
    throw error;
  });
  const generated = await page.evaluate(async () => {
    const { ModelTaskLedger } = await import('/src/ai/core/task-ledger.ts');
    const { createIndexedDBTaskLedgerStore } = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const tasks = await new ModelTaskLedger(createIndexedDBTaskLedgerStore()).listTasks();
    return {
      task: tasks[0],
      gltfAsset: window.__robomo_store.getState().gltfAsset,
      projectId: window.__robomo_store.getState().currentProjectId,
    };
  });
  assert.equal(generated.task.scene.projectId, source.projectId);
  assert.equal(generated.task.scene.revision, source.revision);
  assert.equal(generated.task.status, 'succeeded');
  assert.equal(generated.gltfAsset, null, '生成结果自动污染了当前项目');
  const taskId = generated.task.id;

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.__robomo_store?.getState === 'function');
  await page.getByTitle('任务中心', { exact: true }).click();
  const taskCard = page.locator(`[data-task-id="${taskId}"]`);
  await taskCard.waitFor();
  assert.match(await taskCard.innerText(), /已完成/);
  assert.match(await taskCard.innerText(), /来源项目/);
  await page.screenshot({ path: join(outputDir, 'task-center-desktop.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await taskCard.waitFor({ state: 'detached' });

  const target = await page.evaluate(() => {
    const store = window.__robomo_store.getState();
    store.newProject();
    store.setProjectName('任务中心目标项目');
    const next = window.__robomo_store.getState();
    return { projectId: next.currentProjectId, revision: next.projectRevision };
  });
  assert.notEqual(target.projectId, source.projectId);
  await page.getByTitle('任务中心', { exact: true }).click();
  await taskCard.waitFor();

  confirmQueue.push('dismiss');
  await taskCard.getByRole('button', { name: '应用到当前项目', exact: true }).click();
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.__robomo_store.getState().gltfAsset), null, '取消跨项目确认后仍应用了模型');

  confirmQueue.push('accept');
  await taskCard.getByRole('button', { name: '应用到当前项目', exact: true }).click();
  await page.waitForFunction(id => window.__robomo_store.getState().gltfAsset?.taskId === id, taskId);
  const applied = await page.evaluate(() => ({
    projectId: window.__robomo_store.getState().currentProjectId,
    revision: window.__robomo_store.getState().projectRevision,
    taskId: window.__robomo_store.getState().gltfAsset?.taskId,
  }));
  assert.equal(applied.projectId, target.projectId);
  assert.equal(applied.revision, target.revision + 1);

  await page.evaluate(() => window.__robomo_store.getState().undo());
  assert.equal(await page.evaluate(() => window.__robomo_store.getState().gltfAsset), null);
  await page.evaluate(() => window.__robomo_store.getState().redo());
  await page.waitForFunction(id => window.__robomo_store.getState().gltfAsset?.taskId === id, taskId);

  confirmQueue.push('accept', 'accept');
  await taskCard.getByRole('button', { name: '在新项目打开', exact: true }).click();
  await page.waitForFunction(previous => window.__robomo_store.getState().currentProjectId !== previous, target.projectId);
  const opened = await page.evaluate(() => ({
    projectId: window.__robomo_store.getState().currentProjectId,
    revision: window.__robomo_store.getState().projectRevision,
    taskId: window.__robomo_store.getState().gltfAsset?.taskId,
  }));
  assert.equal(opened.taskId, taskId);
  assert.equal(opened.revision, 2);

  const edgeStates = await page.evaluate(async () => {
    const { ModelTaskLedger } = await import('/src/ai/core/task-ledger.ts');
    const { createIndexedDBTaskLedgerStore } = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const ledger = new ModelTaskLedger(createIndexedDBTaskLedgerStore());
    const scene = window.__robomo_store.getState().getTaskSceneContext();
    const common = {
      capability: 'model.text_to_3d',
      requestKey: 'synthetic-edge-states',
      provider: { name: 'synthetic', model: 'edge-fixture', version: '1' },
      request: { prompt: 'synthetic edge states' },
      scene,
      inputs: [],
      expectedArtifacts: [],
    };
    const unknownId = 'edge-create-unknown';
    await ledger.createTask({ ...common, id: unknownId });
    await ledger.markCreateUnknown(unknownId);

    const cancelId = 'edge-cancel-failed';
    await ledger.createTask({ ...common, id: cancelId });
    await ledger.bindOperation(cancelId, 'edge-cancel-operation');
    await ledger.requestCancellation(cancelId, { requestId: 'edge-cancel-request', reason: 'synthetic' }, async () => {
      throw new Error('synthetic remote cancel failure');
    });

    const receiptId = 'edge-duplicate-receipt';
    await ledger.createTask({ ...common, id: receiptId });
    await ledger.bindOperation(receiptId, 'edge-receipt-operation');
    await ledger.ingestReceipt(receiptId, { operationId: 'edge-receipt-operation', state: 'succeeded' });
    await ledger.ingestReceipt(receiptId, { operationId: 'edge-receipt-operation', state: 'succeeded' });
    await ledger.ingestReceipt(receiptId, { operationId: 'edge-receipt-operation', state: 'running' });
    const tasks = await ledger.listTasks();
    return {
      unknown: tasks.find(task => task.id === unknownId),
      cancel: tasks.find(task => task.id === cancelId),
      receipt: tasks.find(task => task.id === receiptId),
      sceneRevision: scene.revision,
    };
  });
  assert.equal(edgeStates.unknown.status, 'create-unknown');
  assert.equal(edgeStates.unknown.operationId, null);
  assert.equal(edgeStates.cancel.cancellation.kind, 'failed');
  assert.match(edgeStates.cancel.cancellation.error.message, /synthetic remote cancel failure/);
  assert.equal(edgeStates.receipt.status, 'succeeded');
  assert.equal(edgeStates.receipt.providerTerminal.state, 'succeeded');
  assert.equal(edgeStates.receipt.scene.revision, edgeStates.sceneRevision);

  const unknownCard = page.locator(`[data-task-id="${edgeStates.unknown.id}"]`);
  const cancelCard = page.locator(`[data-task-id="${edgeStates.cancel.id}"]`);
  const receiptCard = page.locator(`[data-task-id="${edgeStates.receipt.id}"]`);
  await unknownCard.waitFor();
  await cancelCard.waitFor();
  await receiptCard.waitFor();
  assert.match(await unknownCard.innerText(), /禁止自动重发/);
  assert.equal(await unknownCard.getByRole('button', { name: '恢复', exact: true }).count(), 0);
  assert.match(await cancelCard.innerText(), /远端取消失败/);
  assert.match(await receiptCard.innerText(), /已完成/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `任务中心移动端横向溢出 ${overflow}px`);
  await page.screenshot({ path: join(outputDir, 'task-center-mobile.png'), fullPage: true });
  await page.keyboard.press('Escape');

  assert.deepEqual(errors, [], `Browser errors:\n${errors.join('\n')}`);
  const report = {
    passed: true,
    origin,
    realProviderCalled: false,
    source,
    target,
    generatedTask: { id: taskId, status: generated.task.status, projectId: generated.task.scene.projectId, revision: generated.task.scene.revision },
    autoApplied: generated.gltfAsset !== null,
    refreshRestored: true,
    crossProjectDeclinePreservedProject: true,
    applied,
    undoRedoRestored: true,
    openedInNewProject: opened,
    edgeStates: {
      createUnknown: { status: edgeStates.unknown.status, operationId: edgeStates.unknown.operationId, autoResumeButton: false },
      cancellation: { status: edgeStates.cancel.status, kind: edgeStates.cancel.cancellation.kind, error: edgeStates.cancel.cancellation.error.message },
      duplicateAndLateReceipt: { status: edgeStates.receipt.status, terminal: edgeStates.receipt.providerTerminal.state, revision: edgeStates.receipt.revision },
    },
    mobileOverflowPx: overflow,
    errors,
  };
  writeFileSync(join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Task center smoke passed: ${join(outputDir, 'report.json')}`);
} finally {
  await browser?.close();
  await server.close();
}


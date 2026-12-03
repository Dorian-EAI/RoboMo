#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(process.env.ROBOMO_MESHY_OUTPUT_DIR ?? join(root, '../../research/rea/p1-5-1'));
mkdirSync(outputDir, { recursive: true });
const executablePath = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find(path => existsSync(path));
assert.ok(executablePath, '需要 Edge 或 Chrome');
const server = await createServer({ root, server: { host: '127.0.0.1', port: Number(process.env.ROBOMO_MESHY_PORT ?? 5198), strictPort: true } });
await server.listen();
const origin = server.resolvedUrls.local[0];
const errors = [];
let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  context.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`); });
  context.on('requestfailed', request => errors.push(`REQFAIL ${request.url()} ${request.failure()?.errorText}`));
  const page = await context.newPage();
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  await page.route('https://fonts.gstatic.com/**', route => route.fulfill({ status: 204 }));
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.setContent('<title>Meshy durable task acceptance</title>');
  await page.evaluate(async () => {
    const { MeshyTextTo3DJob } = await import('/src/ai/domains/meshy-task-job.ts');
    const encoder = new TextEncoder();
    const json = encoder.encode('{"asset":{"version":"2.0"},"scene":0,"scenes":[{}]}');
    const bytes = new Uint8Array(28 + Math.ceil(json.length / 4) * 4);
    const view = new DataView(bytes.buffer);
    bytes.set(encoder.encode('glTF'));
    view.setUint32(4, 2, true);
    view.setUint32(8, bytes.length, true);
    view.setUint32(20, bytes.length - 28, true);
    view.setUint32(24, 0x4e4f534a, true);
    bytes.fill(0x20, 28);
    bytes.set(json, 28);
    window.__meshyFixture = bytes;
    window.__meshyCreates = 0;
    window.__meshyJob = MeshyTextTo3DJob.create({
      prompt: 'browser durable cabinet', apiKey: 'synthetic-only', baseUrl: 'https://meshy.example',
      pollIntervalMs: 5,
      transport: {
        create: async () => { window.__meshyCreates++; return { taskId: 'browser-operation' }; },
        poll: async () => ({ status: 'RUNNING', progress: 25 }),
        download: async () => window.__meshyFixture.slice(),
        cancel: async () => {},
      },
    });
    window.__meshyTaskId = window.__meshyJob.id;
  });
  const taskId = await page.evaluate(() => window.__meshyJob.id);
  assert.ok(taskId);
  await page.waitForFunction(() => window.__meshyJob?.status === 'running');
  await page.reload({ waitUntil: 'domcontentloaded' });
  const resumed = await page.evaluate(async (taskId) => {
    const { MeshyTextTo3DJob } = await import('/src/ai/domains/meshy-task-job.ts');
    const encoder = new TextEncoder();
    const json = encoder.encode('{"asset":{"version":"2.0"},"scene":0,"scenes":[{}]}');
    const bytes = new Uint8Array(28 + Math.ceil(json.length / 4) * 4);
    const view = new DataView(bytes.buffer);
    bytes.set(encoder.encode('glTF'));
    view.setUint32(4, 2, true);
    view.setUint32(8, bytes.length, true);
    view.setUint32(20, bytes.length - 28, true);
    view.setUint32(24, 0x4e4f534a, true);
    bytes.fill(0x20, 28);
    bytes.set(json, 28);
    window.__meshyCreates = 0;
    window.__meshyPolls = 0;
    const job = await MeshyTextTo3DJob.resume(taskId, {
      prompt: 'ignored', apiKey: 'synthetic-only', baseUrl: 'https://meshy.example', pollIntervalMs: 1,
      pollRetryLimit: 2, pollRetryBaseMs: 1, pollRetryMaxMs: 1,
      transport: {
        create: async () => { window.__meshyCreates++; return { taskId: 'wrong' }; },
        poll: async () => {
          window.__meshyPolls++;
          if (window.__meshyPolls === 1) throw new TypeError('synthetic transient poll failure');
          return { status: 'SUCCEEDED', progress: 100, modelUrl: 'https://cdn.example/model.glb?sig=secret' };
        },
        download: async () => bytes,
        cancel: async () => {},
      },
    });
    const result = await job.wait();
    return { id: job.id, status: job.status, bytes: result.glbBuffer.byteLength, creates: window.__meshyCreates, polls: window.__meshyPolls };
  }, taskId);
  assert.equal(resumed.status, 'succeeded');
  assert.equal(resumed.creates, 0);
  assert.equal(resumed.polls, 2);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const restored = await page.evaluate(async (taskId) => {
    const { MeshyTextTo3DJob } = await import('/src/ai/domains/meshy-task-job.ts');
    const job = await MeshyTextTo3DJob.resume(taskId, {
      prompt: 'ignored', apiKey: 'synthetic-only', baseUrl: 'https://meshy.example',
      transport: { create: async () => { throw new Error('must not create'); }, poll: async () => { throw new Error('must not poll'); }, download: async () => { throw new Error('must not download'); }, cancel: async () => {} },
    });
    const result = await job.wait();
    const { ModelTaskLedger } = await import('/src/ai/core/task-ledger.ts');
    const { createIndexedDBTaskLedgerStore } = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const tasks = await new ModelTaskLedger(createIndexedDBTaskLedgerStore()).listTasks();
    return { status: job.status, bytes: result.glbBuffer.byteLength, tasks: tasks.length, serialized: JSON.stringify(tasks) };
  }, taskId);
  assert.equal(restored.status, 'succeeded');
  assert.equal(restored.tasks, 1);
  assert.ok(!restored.serialized.includes('synthetic-only') && !restored.serialized.includes('sig=secret'));
  assert.deepEqual(errors, []);
  const report = { status: 'passed', browser: 'Microsoft Edge headless', realProviderCalled: false, refreshResume: resumed, persistedArtifactRestore: { status: restored.status, bytes: restored.bytes, tasks: restored.tasks }, secretsPersisted: false, errors };
  writeFileSync(join(outputDir, 'meshy-browser-acceptance.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await browser?.close();
  await server.close();
}

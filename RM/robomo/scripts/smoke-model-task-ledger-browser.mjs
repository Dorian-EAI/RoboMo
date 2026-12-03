#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outputDir = resolve(root, '..', '..', 'research', 'rea', 'p1-5');
const browsers = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = browsers.find(path => existsSync(path));
assert.ok(executablePath, '需要 Edge 或 Chrome 执行 IndexedDB 验收');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 0, strictPort: true } });
await server.listen();
const origin = server.resolvedUrls.local[0];
const errors = [];
let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  context.on('response', response => {
    if (response.status >= 400) errors.push(`HTTP ${response.status} ${response.url()}`);
  });
  context.on('requestfailed', request => errors.push(`REQFAIL ${request.url()} ${request.failure()?.errorText ?? ''}`));
  await context.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`${message.text()} @ ${message.location().url ?? 'unknown'}`);
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.setContent('<title>RoboMo task ledger IndexedDB acceptance</title><main id="result">running</main>');

  const first = await page.evaluate(async () => {
    const taskModule = await import('/src/ai/core/task-ledger.ts');
    const qaModule = await import('/src/ai/core/qa-evidence.ts');
    const storageModule = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const encoder = new TextEncoder();
    const sceneHash = await taskModule.sha256Bytes(encoder.encode('browser-scene-v1'));
    const inputHash = await taskModule.sha256Bytes(encoder.encode('browser-input-v1'));
    const glbJson = encoder.encode('{"asset":{"version":"2.0"},"scene":0,"scenes":[{}]}');
    const glbJsonLength = Math.ceil(glbJson.length / 4) * 4;
    const bytes = new Uint8Array(20 + glbJsonLength);
    const glbView = new DataView(bytes.buffer);
    bytes.set(encoder.encode('glTF'), 0);
    glbView.setUint32(4, 2, true);
    glbView.setUint32(8, bytes.length, true);
    glbView.setUint32(12, 0x4e4f534a, true);
    glbView.setUint32(16, glbJsonLength, true);
    bytes.fill(0x20, 20);
    bytes.set(glbJson, 20);
    const ledger = new taskModule.ModelTaskLedger(storageModule.createIndexedDBTaskLedgerStore(), () => 1000);
    await ledger.createTask({
      id: 'browser-success',
      capability: 'model.generate',
      provider: { name: 'synthetic', model: 'browser-model', version: '2.3.4' },
      requestKey: 'browser-request-key',
      request: { prompt: 'browser fixture', seed: 11 },
      scene: { projectId: 'browser-project', revision: 5, assetId: 'browser-scene', assetSha256: sceneHash },
      inputs: [{ id: 'browser-input', role: 'scene', sha256: inputHash }],
      expectedArtifacts: [{ id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', required: true }],
    });
    await ledger.bindOperation('browser-success', 'op-browser');
    await ledger.ingestReceipt('browser-success', {
      operationId: 'op-browser', state: 'succeeded', observedAt: 1100, response: { assetId: 'browser-asset' },
    });
    await ledger.registerArtifact('browser-success', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes });
    const evidence = await qaModule.createQAEvidence(ledger, {
      id: 'browser-qa',
      taskId: 'browser-success',
      generatedAt: 1200,
      scene: {
        projectId: 'browser-project', revision: 5, assetId: 'browser-scene', assetSha256: sceneHash,
        durationSeconds: 1, fps: 10, frameCount: 11, joints: ['door_hinge'],
      },
      report: {
        duration: 1, generatedAt: 1150, overall: 'error',
        issues: [{ id: 'door-issue', type: 'joint_limit', severity: 'error', joint: 'door_hinge', time: 0.6, message: 'fixture' }],
      },
      issueId: 'door-issue',
    });
    const evidenceStore = new qaModule.InMemoryQAEvidenceStore();
    await evidenceStore.saveEvidence(0, evidence);
    const durableEvidenceStore = storageModule.createIndexedDBQAEvidenceStore();
    await durableEvidenceStore.saveEvidence(0, evidence);
    return {
      status: (await ledger.getTask('browser-success')).status,
      artifactSha256: (await ledger.getArtifact('model')).sha256,
      expectedArtifactSha256: await taskModule.sha256Bytes(bytes),
      evidenceId: evidence.id,
    };
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.setContent('<title>RoboMo task ledger reload acceptance</title><main id="result">reloaded</main>');
  const openRecovery = await page.evaluate(async () => {
    const storageModule = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const originalOpen = indexedDB.open.bind(indexedDB);
    let calls = 0;
    Object.defineProperty(indexedDB, 'open', {
      configurable: true,
      value: (...args) => {
        if (calls++ === 0) throw new Error('synthetic synchronous open failure');
        return originalOpen(...args);
      },
    });
    try {
      const store = storageModule.createIndexedDBTaskLedgerStore();
      let rejectedMessage = '';
      try { await store.listTasks(); } catch (error) { rejectedMessage = error.message; }
      const recovered = await store.listTasks();
      return { rejectedMessage, recoveredTaskCount: recovered.length };
    } finally {
      delete indexedDB.open;
    }
  });
  assert.equal(openRecovery.rejectedMessage, 'synthetic synchronous open failure');
  assert.equal(openRecovery.recoveredTaskCount, 1);
  const recovered = await page.evaluate(async () => {
    const taskModule = await import('/src/ai/core/task-ledger.ts');
    const storageModule = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const ledger = new taskModule.ModelTaskLedger(storageModule.createIndexedDBTaskLedgerStore(), () => 1300);
    const task = await ledger.getTask('browser-success');
    const artifact = await ledger.getArtifact('model');
    const evidence = await storageModule.createIndexedDBQAEvidenceStore().getEvidence('browser-qa');
    return {
      status: task.status,
      operationId: task.operationId,
      modelVersion: task.provider.version,
      artifactSha256: artifact.sha256,
      artifactBytes: artifact.bytes.length,
      evidenceFrame: evidence.navigation.frameIndex,
      evidenceJoint: evidence.navigation.jointId,
    };
  });
  assert.equal(first.status, 'succeeded');
  assert.equal(first.artifactSha256, first.expectedArtifactSha256);
  assert.equal(recovered.status, 'succeeded');
  assert.equal(recovered.operationId, 'op-browser');
  assert.equal(recovered.modelVersion, '2.3.4');
  assert.equal(recovered.artifactSha256, first.artifactSha256);
  assert.equal(recovered.evidenceFrame, 6);
  assert.equal(recovered.evidenceJoint, 'door_hinge');

  const atomicSnapshot = await page.evaluate(async () => {
    const taskModule = await import('/src/ai/core/task-ledger.ts');
    const storageModule = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const store = storageModule.createIndexedDBTaskLedgerStore();
    const ledger = new taskModule.ModelTaskLedger(store, () => 1250);
    const source = await ledger.getTask('browser-success');
    await ledger.createTask({
      id: 'browser-atomic', capability: 'model.generate', provider: source.provider,
      requestKey: 'browser-atomic-key', request: { prompt: 'atomic snapshot fixture' },
      scene: source.scene, inputs: source.inputs,
      expectedArtifacts: [{ id: 'atomic-model', kind: 'glb', mediaType: 'model/gltf-binary', required: true }],
    });
    await ledger.bindOperation('browser-atomic', 'op-atomic');
    await ledger.ingestReceipt('browser-atomic', { operationId: 'op-atomic', state: 'succeeded', observedAt: 1260 });
    const task = await ledger.getTask('browser-atomic');
    task.artifactIds = ['atomic-model'];
    const { recordSha256: _taskSha, ...taskPayload } = task;
    task.recordSha256 = await taskModule.sha256Json(taskPayload);
    const model = await store.getArtifact('model');
    const artifact = {
      schema: 'robomo.model-task-artifact/1.0', id: 'atomic-model', taskId: 'browser-atomic',
      kind: 'glb', mediaType: 'model/gltf-binary', sha256: model.sha256,
      byteLength: model.byteLength, recordSha256: '', status: 'verified', bytes: model.bytes,
    };
    const { recordSha256: _artifactSha, bytes: _bytes, ...artifactPayload } = artifact;
    artifact.recordSha256 = await taskModule.sha256Json(artifactPayload);
    const write = store.saveTaskWithArtifact(task.revision, task, artifact);
    artifact.taskId = 'wrong-task';
    const result = await write;
    const stored = await store.getArtifact('atomic-model');
    return { result, storedTaskId: stored.taskId, storedTaskReference: (await store.getTask('browser-atomic')).artifactIds[0] };
  });
  assert.equal(atomicSnapshot.result, 'saved');
  assert.equal(atomicSnapshot.storedTaskId, 'browser-atomic');
  assert.equal(atomicSnapshot.storedTaskReference, 'atomic-model');

  const tamper = await page.evaluate(async () => {
    const taskModule = await import('/src/ai/core/task-ledger.ts');
    const storageModule = await import('/src/ai/core/task-ledger-indexeddb.ts');
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('robomo-model-task-ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const mutate = (storeName, id, change) => new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.get(id);
      request.onsuccess = () => {
        const value = request.result;
        change(value);
        store.put(value);
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    await mutate('tasks', 'browser-success', task => { task.request.seed = 999; });
    await mutate('artifacts', 'model', artifact => { artifact.bytes[0] ^= 0xff; });
    const ledger = new taskModule.ModelTaskLedger(storageModule.createIndexedDBTaskLedgerStore(), () => 1400);
    let taskCode = '';
    let artifactCode = '';
    try { await ledger.getTask('browser-success'); } catch (error) { taskCode = error.code; }
    try { await ledger.getArtifact('model'); } catch (error) { artifactCode = error.code; }
    db.close();
    return { taskCode, artifactCode };
  });
  assert.equal(tamper.taskCode, 'invalid-record');
  assert.equal(tamper.artifactCode, 'invalid-record');
  assert.deepEqual(errors, []);

  const report = {
    schema: 'robomo.model-task-ledger-browser-evidence/1.0',
    browser: browser.version(),
    viewport: { width: 1280, height: 720 },
    indexedDB: true,
    persistedAcrossReload: true,
    firstWrite: first,
    recovered,
    synchronousOpenRecovery: openRecovery,
    atomicSnapshot,
    tamperRejected: tamper,
    pageConsoleNetworkErrors: errors,
    realApiCalled: false,
    limitations: ['browser storage and evidence locator only; no production UI or model provider integration'],
  };
  mkdirSync(outputDir, { recursive: true });
  const reportPath = join(outputDir, 'browser-acceptance.json');
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  await page.setContent(`<title>RoboMo task ledger acceptance</title><main id="result"><h1>IndexedDB task ledger</h1><pre>${JSON.stringify(report, null, 2)}</pre></main>`);
  await page.screenshot({ path: join(outputDir, 'browser-acceptance.png'), fullPage: true });
  console.log('浏览器 IndexedDB 刷新恢复与篡改拒绝通过');
  console.log(reportPath);
  console.log(createHash('sha256').update(readFileSync(reportPath)).digest('hex'));
} finally {
  if (browser) await browser.close();
  await server.close();
}

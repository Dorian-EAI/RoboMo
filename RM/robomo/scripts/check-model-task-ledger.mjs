#!/usr/bin/env node
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outputDir = process.argv[2] ? resolve(process.argv[2]) : resolve(root, '..', '..', 'research', 'rea', 'p1-5');
const workDir = mkdtempSync(join(tmpdir(), 'robomo-task-ledger-'));
const bundlePath = join(workDir, 'probe.mjs');
const coreFiles = [
  'src/ai/core/task-ledger.ts',
  'src/ai/core/qa-evidence.ts',
  'src/ai/core/task-ledger-indexeddb.ts',
];

await build({
  stdin: {
    contents: `
      import {
        InMemoryTaskLedgerStore, ModelTaskLedger, TaskLedgerError, sha256Bytes,
      } from ${JSON.stringify(join(root, 'src/ai/core/task-ledger.ts'))};
      import {
        InMemoryQAEvidenceStore, createQAEvidence,
      } from ${JSON.stringify(join(root, 'src/ai/core/qa-evidence.ts'))};

      export async function runProbe() {
      const encoder = new TextEncoder();
      const sceneHash = await sha256Bytes(encoder.encode('scene-v1'));
      const inputHash = await sha256Bytes(encoder.encode('input-v1'));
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
      const modelHash = await sha256Bytes(bytes);
      const base = id => ({
        id,
        capability: 'model.generate',
        provider: { name: 'synthetic', model: 'fixture-model', version: '1.0.0' },
        requestKey: 'request-' + id,
        request: { prompt: 'synthetic cabinet', seed: 7 },
        scene: { projectId: 'project-1', revision: 3, assetId: 'scene-v1', assetSha256: sceneHash },
        inputs: [{ id: 'scene-input', role: 'scene', uri: 'scene.glb', sha256: inputHash }],
        expectedArtifacts: [{ id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', required: true }],
      });
      const receipt = (operationId, state, observedAt = 500) => ({
        operationId,
        state,
        observedAt,
        ...(state === 'succeeded' ? { response: { assetId: 'asset-1' } } : {}),
        ...(state === 'failed' ? { error: { code: 'provider_failed', message: 'synthetic failure' } } : {}),
      });
      const scene = {
        projectId: 'project-1', revision: 3, assetId: 'scene-v1', assetSha256: sceneHash,
        durationSeconds: 2, fps: 24, frameCount: 49, joints: ['door_hinge', 'base_yaw'],
      };
      const report = {
        duration: 2, generatedAt: 1000, overall: 'error',
        issues: [{
          id: 'issue-door', type: 'joint_limit', severity: 'error', joint: 'door_hinge',
          object: 'cabinet-door', timeRange: [1.01, 1.25], message: 'door exceeds limit',
        }],
      };
      const assertions = {};
      const check = (name, value) => { assertions[name] = Boolean(value); if (!value) throw new Error(name); };

      const successStore = new InMemoryTaskLedgerStore();
      let now = 100;
      const firstLedger = new ModelTaskLedger(successStore, () => now++);
      await firstLedger.createTask(base('success'));
      check('persistedBeforeRequest', (await firstLedger.getTask('success')).status === 'submitting');
      const refreshedLedger = new ModelTaskLedger(successStore, () => now++);
      await refreshedLedger.bindOperation('success', 'op-success');
      await refreshedLedger.ingestReceipt('success', receipt('op-success', 'succeeded'));
      check('awaitsRequiredArtifact', (await refreshedLedger.getTask('success')).status === 'validating');
      await refreshedLedger.registerArtifact('success', { id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes });
      check('verifiedArtifactSucceeds', (await refreshedLedger.getTask('success')).status === 'succeeded');
      const evidence = await createQAEvidence(refreshedLedger, {
        id: 'qa-door', taskId: 'success', report, issueId: 'issue-door', scene, generatedAt: 1300,
      });
      check('qaFrameJointAndVersion', evidence.navigation.frameIndex === 24
        && evidence.navigation.jointId === 'door_hinge' && evidence.provider.version === '1.0.0');
      const evidenceStore = new InMemoryQAEvidenceStore();
      await evidenceStore.saveEvidence(0, evidence);
      check('qaEvidencePersisted', (await evidenceStore.getEvidence('qa-door')).reportSha256 === evidence.reportSha256);

      const failureStore = new InMemoryTaskLedgerStore();
      const failureLedger = new ModelTaskLedger(failureStore, () => 200);
      await failureLedger.createTask(base('failure'));
      await failureLedger.bindOperation('failure', 'op-failure');
      await failureLedger.ingestReceipt('failure', receipt('op-failure', 'failed', 300));
      await failureLedger.ingestReceipt('failure', receipt('op-failure', 'running', 301));
      check('failureTerminalLocked', (await failureLedger.getTask('failure')).status === 'failed');

      const cancelStore = new InMemoryTaskLedgerStore();
      const cancelLedger = new ModelTaskLedger(cancelStore, () => 400);
      await cancelLedger.createTask(base('cancelled'));
      await cancelLedger.bindOperation('cancelled', 'op-cancelled');
      await cancelLedger.ingestReceipt('cancelled', receipt('op-cancelled', 'running'));
      await cancelLedger.requestCancellation('cancelled', { requestId: 'cancel-1', reason: 'user stop' }, async () => {});
      const late = await cancelLedger.ingestReceipt('cancelled', receipt('op-cancelled', 'succeeded', 600));
      check('lateSuccessEvidenceOnly', late.reason === 'late-provider-result' && late.task.status === 'cancelled'
        && late.task.providerTerminal?.state === 'succeeded');

      const duplicateStore = new InMemoryTaskLedgerStore();
      const duplicateLedger = new ModelTaskLedger(duplicateStore, () => 700);
      await duplicateLedger.createTask(base('duplicate'));
      await duplicateLedger.bindOperation('duplicate', 'op-duplicate');
      const runReceipt = receipt('op-duplicate', 'running');
      const runFirst = await duplicateLedger.ingestReceipt('duplicate', runReceipt);
      const runSecond = await duplicateLedger.ingestReceipt('duplicate', runReceipt);
      check('duplicateReceiptIdempotent', runFirst.applied && !runSecond.applied
        && runFirst.task.revision === runSecond.task.revision);

      const partialStore = new InMemoryTaskLedgerStore();
      const partialLedger = new ModelTaskLedger(partialStore, () => 800);
      await partialLedger.createTask(base('partial'));
      await partialLedger.bindOperation('partial', 'op-partial');
      await partialLedger.ingestReceipt('partial', receipt('op-partial', 'succeeded'));
      const rejected = await partialLedger.registerArtifact('partial', {
        id: 'model', kind: 'glb', mediaType: 'model/gltf-binary', bytes, expectedSha256: '0'.repeat(64),
      });
      check('partialArtifactFailure', rejected.status === 'rejected'
        && (await partialLedger.getTask('partial')).status === 'failed');

      const unknownStore = new InMemoryTaskLedgerStore();
      const unknownLedger = new ModelTaskLedger(unknownStore, () => 900);
      await unknownLedger.createTask(base('unknown'));
      await unknownLedger.markCreateUnknown('unknown');
      let autoRetryRejected = false;
      try { await unknownLedger.bindOperation('unknown', 'op-unknown'); } catch (error) {
        autoRetryRejected = error instanceof TaskLedgerError && error.code === 'invalid-transition';
      }
      check('createUnknownNoAutoRetry', autoRetryRejected);

      return {
        schema: 'robomo.model-task-ledger-evidence/1.0',
        scope: 'durable-task-artifact-and-qa-navigation',
        syntheticFixtures: true,
        realApiCalled: false,
        realCredentialsRead: false,
        deterministic: true,
        assertions,
        success: {
          status: (await refreshedLedger.getTask('success')).status,
          operationId: evidence.operationId,
          requestSha256: evidence.requestSha256,
          artifactSha256: modelHash,
          model: evidence.provider,
          qa: evidence.navigation,
          scene: evidence.scene,
        },
        failure: { status: (await failureLedger.getTask('failure')).status },
        cancellation: late.task,
        duplicate: { firstRevision: runFirst.task.revision, secondRevision: runSecond.task.revision },
        partialArtifact: { status: (await partialLedger.getTask('partial')).status, artifact: rejected.status },
        createUnknown: { status: (await unknownLedger.getTask('unknown')).status },
        qaEvidence: evidence,
        limitations: [
          'synthetic provider and bytes only; no real model API or production UI integration',
          'IndexedDB adapter is exercised separately by the browser smoke; this core report uses the same interface with memory storage',
          'QA navigation is an evidence locator, not proof of visual correctness or engineering validity',
          'remote cancellation acknowledgement does not imply the provider stopped; late terminal receipts remain evidence-only',
        ],
      };
      }
    `,
    resolveDir: root,
    sourcefile: 'model-task-ledger-probe.ts',
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
  logLevel: 'silent',
});

try {
  const { runProbe } = await import(pathToFileURL(bundlePath).href);
  const first = await runProbe();
  const second = await runProbe();
  const deterministic = JSON.stringify(first) === JSON.stringify(second);
  if (!deterministic) throw new Error('两次任务账本证据不一致');
  const coreSha256 = Object.fromEntries(coreFiles.map(file => [
    file,
    createHash('sha256').update(readFileSync(join(root, file))).digest('hex'),
  ]));
  const result = { ...first, deterministic, coreSha256 };
  mkdirSync(outputDir, { recursive: true });
  const reportPath = join(outputDir, 'task-ledger-report.json');
  writeFileSync(reportPath, `${JSON.stringify(result, null, 2)}\n`);
  const passed = Object.values(result.assertions).filter(Boolean).length;
  console.log(`任务账本证据通过（${passed}/${Object.keys(result.assertions).length} 断言，两次逐字节一致）`);
  console.log(reportPath);
  console.log(createHash('sha256').update(readFileSync(reportPath)).digest('hex'));
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

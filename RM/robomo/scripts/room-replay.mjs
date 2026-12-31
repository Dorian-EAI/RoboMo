#!/usr/bin/env node
/**
 * RoboMo · Antara 单房选案模拟复演 CLI
 * 用法：node scripts/room-replay.mjs job.json [--out receipt.json] [--interrupt N] [--pos-tol 0.02]
 *   job.json   = Antara 导出的 antara.room-replay-job.v1（同一 taskId / 初态 / 目标 / 计划）
 *   receipt    = robomo.room-replay-receipt.v1（逐步事件 / 实际模拟终态 / 独立复检 / 同 taskId）
 * ⛔ 只跑模拟（Rapier），不接真机、不写设备指令。
 */
import { build } from 'esbuild';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const jobFile = args.find((a) => !a.startsWith('--'));
if (!jobFile) { console.error('用法：node scripts/room-replay.mjs job.json [--out receipt.json] [--interrupt N]'); process.exit(2); }
const optVal = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const outFile = optVal('--out', jobFile.replace(/\.json$/, '') + '.receipt.json');
const interrupt = optVal('--interrupt', null);
const posTol = Number(optVal('--pos-tol', '0.02'));
const traceEvery = optVal('--trace-every', null);
const traceOut = optVal('--trace-out', null);

const tmp = mkdtempSync(join(tmpdir(), 'robomo-room-replay-'));
const bundle = join(tmp, 'room-replay.mjs');
await build({ entryPoints: [join(root, 'src/room/room-replay.ts')], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'silent' });
const mod = await import(pathToFileURL(bundle).href);
const job = JSON.parse(readFileSync(jobFile, 'utf8'));
const options = { posTolM: posTol };
if (interrupt != null && interrupt !== '') options.interruptAtStep = Number(interrupt);
if (traceEvery != null && traceEvery !== '') options.traceEvery = Number(traceEvery);
const receipt = await mod.runRoomReplay(job, options);
if (!existsSync(dirname(outFile))) mkdirSync(dirname(outFile), { recursive: true });
if (receipt.trace) {
  const frames = receipt.trace; delete receipt.trace;
  if (traceOut) {
    if (!existsSync(dirname(traceOut))) mkdirSync(dirname(traceOut), { recursive: true });
    writeFileSync(traceOut, JSON.stringify({ taskId: receipt.taskId, mode: receipt.mode, dt: options.dt || 1 / 60,
      frames }, null, 0) + '\n');
  }
}
writeFileSync(outFile, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({
  ok: true, out: outFile, taskId: receipt.taskId, outcome: receipt.outcome,
  completed: receipt.completed, executedStepCount: receipt.executedStepCount,
  expectedSteps: receipt.expected.steps, recheckOk: receipt.recheck.ok,
  movedMaxPosM: receipt.recheck.movedMaxPosM, movedMaxYawDeg: receipt.recheck.movedMaxYawDeg,
  fixedUnchanged: receipt.recheck.fixedUnchanged, deviceDispatched: receipt.deviceDispatched,
}, null, 1));
rmSync(tmp, { recursive: true, force: true });

#!/usr/bin/env node
/**
 * P2-2 合成候选排序检查（无真实模型输出）。
 *
 * 用 P1-2 的运动学基线当确定性真值：同一初始场景两个候选，一个成功、
 * 一个开门扫掠被挡。契约要求模型的 prediction 在真实运行前保持 null，
 * 检查器因此只出基线表，不出「哪个候选更好」的结论。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const manifestPath = join(here, 'synthetic-candidates.json');
const reportPath = join(repoRoot, 'research', 'rea', 'p1-2', 'room-interaction-report.json');

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const source = JSON.parse(readFileSync(reportPath, 'utf8'));
const baseline = manifest.deterministic_baseline;

for (const key of ['contract_version', 'task', 'candidates', 'deterministic_baseline', 'metrics', 'provenance']) {
  assert.ok(key in manifest, `manifest 缺字段 ${key}`);
}
assert.equal(manifest.contract_version, '1.0');
assert.ok(manifest.candidates.length >= 2);
assert.ok(manifest.metrics.length >= 4);
assert.equal(manifest.provenance.real_model_output, false, '不得宣称真实模型输出');
assert.ok(manifest.candidates.every(candidate => candidate.execution_ready === false),
  '候选不得标记为可执行');

const sourceHash = createHash('sha256').update(readFileSync(reportPath)).digest('hex');
assert.ok(baseline.source.endsWith('room-interaction-report.json'));
assert.equal(manifest.task.initial_scene_ref, 'robomo.room-interaction-evidence/1.0:' + sourceHash.slice(0, 12),
  '源证据摘要不一致');

const byId = Object.fromEntries(source.results.map(result => [result.scenarioId, result]));
const rows = baseline.scenario_ids.map((id, index) => {
  const result = byId[id];
  assert.ok(result, `基线里缺场景 ${id}`);
  assert.equal(result.success, baseline.ground_truth_success[index], `${id} 真值不一致`);
  const checks = result.checks ?? [];
  const actualFailed = checks.filter(check => !check.passed).map(check => check.stage);
  assert.deepEqual(actualFailed, baseline.failed_stages[index], `${id} 失败阶段不一致`);
  return {
    scenario: id,
    ground_truth_success: result.success,
    failed_stages: actualFailed,
    worst_separation_m: baseline.worst_separation_m[index],
    source_stage_count: checks.length,
  };
});
assert.ok(rows.some(row => row.ground_truth_success) && rows.some(row => !row.ground_truth_success),
  '基线必须同时包含成功和失败候选');

const hasPredictions = manifest.candidates.every(candidate => candidate.prediction !== null);
const verdict = hasPredictions
  ? 'predictions-present: need real model artifacts before ranking'
  : 'undetermined: no real model output; ranking intentionally withheld';

const evidence = {
  task: manifest.task,
  candidates: manifest.candidates.map(candidate => ({
    id: candidate.id, model: candidate.model, action_space: candidate.action_space,
    prediction: candidate.prediction,
  })),
  deterministic_baseline: { source_sha256: sourceHash, rows },
  ranking_verdict: verdict,
  real_model_output: false,
  structure_or_action_quality_verified: false,
};
writeFileSync(join(here, 'evidence', 'p2-2-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify({
  rows: rows.map(row => `${row.scenario}: success=${row.ground_truth_success} ` +
    `failed=[${row.failed_stages.join(',')}] worst=${row.worst_separation_m.toFixed(4)}m`),
  ranking_verdict: verdict,
  evidence: join(here, 'evidence', 'p2-2-evidence.json'),
}, null, 2));

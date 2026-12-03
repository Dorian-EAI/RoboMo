#!/usr/bin/env node
/**
 * 统一测试入口：发现并运行 src 下所有 __tests__ 目录中的 .test.ts
 * 用法: npm test  （等价 node scripts/run-tests.mjs [文件名过滤...]）
 *
 * 每个测试文件独立 esbuild bundle 后以子进程运行，汇总 pass/fail，
 * 任一失败整体退出码非 0（可接 CI）。
 */
import { build } from 'esbuild';
import { readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const filters = process.argv.slice(2);

function findTests(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist') continue;
      out.push(...findTests(p));
    } else if (e.name.endsWith('.test.ts')) {
      out.push(p);
    }
  }
  return out;
}

const allTests = findTests(join(root, 'src'))
  .filter(p => filters.length === 0 || filters.some(f => p.includes(f)));

if (allTests.length === 0) {
  console.error('未找到匹配的测试文件');
  process.exit(1);
}

const tmp = mkdtempSync(join(root, 'node_modules', '.robomo-tests-'));
const results = [];
let failed = 0;

const stubMujocoWasmUrl = {
  name: 'stub-mujoco-wasm-url',
  setup(build) {
    build.onResolve({ filter: /mujoco-wasm-url$/ }, () => ({ path: 'mujoco-wasm-url', namespace: 'test-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'test-stub' }, () => ({ contents: 'export default "";', loader: 'js' }));
  },
};

for (const test of allTests) {
  const name = basename(test, '.test.ts');
  const outfile = join(tmp, `${name}.mjs`);
  const t0 = Date.now();
  try {
    await build({
      entryPoints: [test],
      bundle: true,
      platform: 'node',
      format: 'esm',
      external: ['@mujoco/mujoco', '@mujoco/mujoco/*'],
      plugins: [stubMujocoWasmUrl],
      outfile,
      logLevel: 'silent',
    });
  } catch (e) {
    results.push({ name, ok: false, ms: 0, output: `esbuild 失败: ${e.message}` });
    failed++;
    continue;
  }
  const r = spawnSync(process.execPath, [outfile], { encoding: 'utf8', timeout: 60_000, cwd: tmp });
  const ok = r.status === 0;
  if (!ok) failed++;
  const output = [r.stdout, r.stderr].filter(Boolean).join('\n').trim();
  results.push({ name, ok, ms: Date.now() - t0, output });
}

console.log('\n========== 测试汇总 ==========');
for (const r of results) {
  const last = r.output.split('\n').filter(l => /通过$/.test(l.trim())).pop();
  console.log(`${r.ok ? '✅' : '❌'} ${r.name} (${r.ms}ms)${last ? ' — ' + last.trim() : ''}`);
  if (!r.ok) console.log(r.output.split('\n').slice(-25).join('\n'));
}
const passed = results.length - failed;
console.log(`\n套件: ${passed}/${results.length} 通过`);
rmSync(tmp, { recursive: true, force: true });
process.exit(failed > 0 ? 1 : 0);

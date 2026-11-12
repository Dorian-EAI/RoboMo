// ===== 构建脚本 =====
// 复用兄弟项目 robomo 的 esbuild（无需为本包单独安装依赖）
// src/index.ts → dist/index.mjs（Node ESM 单文件，three 等依赖一并打包）

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const outfile = path.join(root, 'dist', 'index.mjs');
mkdirSync(path.dirname(outfile), { recursive: true });

const candidates = [
  path.join(root, '..', 'robomo', 'node_modules', '.bin', 'esbuild'),
];

let bin = candidates.find(c => existsSync(c));
let cmd: string;
let args: string[];
if (bin) {
  cmd = bin;
  args = [];
} else {
  // 兜底：npx esbuild（可能触发下载）
  cmd = 'npx';
  args = ['esbuild'];
}

const esbuildArgs = [
  path.join(root, 'src', 'index.ts'),
  '--bundle',
  '--platform=node',
  '--format=esm',
  `--outfile=${outfile}`,
  '--log-level=warning',
];

console.log(`[robomo-mcp] build: ${cmd} ${args.concat(esbuildArgs).join(' ')}`);
const res = spawnSync(cmd, args.concat(esbuildArgs), { stdio: 'inherit' });
if (res.status !== 0) {
  console.error(`[robomo-mcp] 构建失败（exit ${res.status}）`);
  process.exit(res.status ?? 1);
}
console.log(`[robomo-mcp] 构建完成：${outfile}`);

#!/usr/bin/env node
/**
 * 打包产物回归守卫：确保首屏不预加载 vendor-rapier（2.85MB）。
 *
 * 懒加载优化后，vendor-rapier 应是「按需异步加载」的独立 chunk，
 * 绝不该出现在 index.html 的 <link rel="modulepreload"> 中。
 * 一旦某处重新把 Rapier 静态 import 回去，首屏会静默背上 2.8MB——
 * 普通 `vite build` 不报错、肉眼难发现，故用本脚本在 CI 锁死。
 *
 * 用法: node scripts/check-bundle.mjs   （需先 npm run build 产出 dist/）
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const indexPath = resolve(root, 'dist', 'index.html');

if (!existsSync(indexPath)) {
  console.error('[check-bundle] ❌ 未找到 dist/index.html，请先执行 vite build');
  process.exit(1);
}

const html = readFileSync(indexPath, 'utf8');

// 提取所有 modulepreload 的 href（首屏会预加载的同步依赖）
const preloads = [
  ...html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g),
].map((m) => m[1]);

const rapierPreloads = preloads.filter((h) => /rapier/i.test(h));

if (rapierPreloads.length > 0) {
  console.error('[check-bundle] ❌ 首屏 modulepreload 含 vendor-rapier，2.8MB 懒加载优化回归！');
  console.error('  当前预加载列表:', preloads.join(', '));
  console.error('  原因：某处重新静态 import 了 @dimforge/rapier3d-compat，请改回动态 import。');
  process.exit(1);
}

console.log(
  `[check-bundle] ✅ 首屏未预加载 vendor-rapier（共 ${preloads.length} 个 modulepreload：${preloads.join(', ') || '无'}）`,
);

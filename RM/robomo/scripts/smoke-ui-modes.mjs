#!/usr/bin/env node
/**
 * U6 验收：简单/专业模式的实际差异、持久化与核心动作可用性。
 *
 * 当前实现范围（2026-12-03）：
 *  - 简单模式隐藏左栏 5 个专业分区：模型源 / 逆运动学 IK / 动作捕捉 / 关节控制 / 模型信息
 *  - 保留宣发模板、数据特效、场景物体、环境风格等模板优先入口
 *  - 模式随项目保存到 IndexedDB，并在重新载入项目后恢复
 *  - 时间线、相机、质检的模式级差异仍为设计目标，不在本用例内
 *
 * 用法：cd RM/robomo && npm run build && node scripts/smoke-ui-modes.mjs
 * 输出默认 research/rea/ui-modes-r1，含 report.json 与截图。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(process.env.ROBOMO_UI_MODES_OUTPUT_DIR ?? join(root, '../../research/rea/ui-modes-r1'));
mkdirSync(outputDir, { recursive: true });
assert.ok(existsSync(join(root, 'dist/index.html')), '缺少 dist，请先运行 npm run build');

const executablePath = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean).find(path => existsSync(path));
assert.ok(executablePath, '需要 Edge 或 Chrome');

const PRO_ONLY = ['模型源', '逆运动学 IK', '动作捕捉', '关节控制', '模型信息'];
const server = await preview({
  build: { outDir: 'dist' },
  preview: { host: '127.0.0.1', port: 0, strictPort: true },
});
const origin = server.resolvedUrls.local[0];
const errors = [];
let browser;

const readSections = page => page.evaluate(() => {
  return [...document.querySelectorAll('.left-panel .section__title')]
    .filter(el => el.offsetParent !== null)
    .map(el => el.textContent?.trim() || '')
    .filter(Boolean);
});

try {
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.on('response', response => {
    if (response.status() >= 400 && !response.url().includes('favicon')) {
      errors.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('dialog', async dialog => {
    errors.push(`dialog: ${dialog.message()}`);
    await dialog.dismiss();
  });
  await page.route('https://fonts.gstatic.com/**', route => route.fulfill({ status: 204 }));
  await page.addInitScript(() => {
    try { localStorage.setItem('robomo-welcome-seen', '1'); } catch {}
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('.app').waitFor();
  await page.waitForFunction(() => typeof window.__robomo_store?.getState === 'function');

  // 专业模式：5 个分区可见
  await page.evaluate(() => window.__robomo_store.getState().setUIMode('pro'));
  await page.locator('.left-panel.pro-mode').waitFor();
  const proTitles = await readSections(page);
  for (const title of PRO_ONLY) {
    assert.ok(proTitles.includes(title), `专业模式缺少分区「${title}」：${proTitles.join(' / ')}`);
  }

  // Tab → 简单模式：5 个分区隐藏，模板入口保留
  await page.locator('body').click({ position: { x: 700, y: 300 } });
  await page.keyboard.press('Tab');
  await page.locator('.left-panel.simple-mode').waitFor();
  const simpleTitles = await readSections(page);
  for (const title of PRO_ONLY) {
    assert.ok(!simpleTitles.includes(title), `简单模式仍显示专业分区「${title}」：${simpleTitles.join(' / ')}`);
  }
  assert.ok(simpleTitles.includes('模型导入'), `简单模式缺少模型导入入口：${simpleTitles.join(' / ')}`);
  assert.equal(proTitles.length - simpleTitles.length, PRO_ONLY.length - 1, '专业分区隐藏 5 个、补回 1 个模型导入入口');
  assert.ok(simpleTitles.includes('宣发模板'), `简单模式应保留宣发模板：${simpleTitles.join(' / ')}`);

  // 简单模式的导入入口必须真的能唤起文件选择器
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 URDF', exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles([]);

  // 简单模式下核心动作仍可用：K 加关键帧、Cmd/Ctrl+E 打开导出
  const keyframesBefore = await page.evaluate(() =>
    window.__robomo_store.getState().timeline.getTracksByType('joint')
      .reduce((sum, track) => sum + track.keyframes.length, 0));
  await page.keyboard.press('k');
  await page.waitForTimeout(150);
  const keyframesAfter = await page.evaluate(() =>
    window.__robomo_store.getState().timeline.getTracksByType('joint')
      .reduce((sum, track) => sum + track.keyframes.length, 0));
  assert.ok(keyframesAfter > keyframesBefore, '简单模式下 K 键没有添加关键帧');

  // U6b：时间线在简单模式只给提示，专业模式才出现缓动编辑
  await page.evaluate(() => {
    const store = window.__robomo_store.getState();
    const track = store.timeline.getTracksByType('joint').find(item => item.keyframes.length > 0);
    if (!track) throw new Error('没有可选的关节关键帧');
    store.selectKeyframe(track.id, track.keyframes[0].id);
  });
  await page.locator('.kf-editor').filter({ hasText: '简单模式只显示关键帧标记' }).waitFor();
  assert.equal(await page.getByText('缓动', { exact: true }).count(), 0, '简单模式不应出现缓动编辑');
  await page.keyboard.press('Tab');
  await page.locator('.left-panel.pro-mode').waitFor();
  await page.getByText('缓动', { exact: true }).waitFor();
  await page.keyboard.press('Tab');
  await page.locator('.left-panel.simple-mode').waitFor();

  // U6b：相机在简单模式 4 个模板、无镜头序列；专业模式 5 个模板 + 序列
  const rightPanel = page.locator('.panel--right');
  await page.locator('.right-tabs').getByRole('button', { name: '运镜', exact: true }).click();
  await rightPanel.locator('.tpl-card').first().waitFor();
  const simpleShotTemplates = await rightPanel.locator('.tpl-card').count();
  assert.equal(simpleShotTemplates, 4, `简单模式运镜模板应为 4，实际 ${simpleShotTemplates}`);
  assert.equal(await rightPanel.getByText('镜头序列', { exact: true }).count(), 0, '简单模式不应出现镜头序列');
  await page.keyboard.press('Tab');
  await page.locator('.left-panel.pro-mode').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.panel--right .tpl-card').length === 5);
  await rightPanel.getByText('镜头序列', { exact: true }).waitFor();
  const proShotTemplates = await rightPanel.locator('.tpl-card').count();
  await page.keyboard.press('Tab');
  await page.locator('.left-panel.simple-mode').waitFor();

  // U6b：质检在简单模式只给总览，专业模式才有明细与 MuJoCo 预览
  await page.locator('.right-tabs').getByRole('button', { name: '质检', exact: true }).click();
  await page.waitForTimeout(150);
  assert.equal(await rightPanel.getByText('检查项说明', { exact: true }).count(), 0, '简单模式不应出现检查项说明');
  assert.equal(await rightPanel.getByText('MuJoCo 仿真预览', { exact: true }).count(), 0, '简单模式不应出现 MuJoCo 预览');
  await page.keyboard.press('Tab');
  await page.locator('.left-panel.pro-mode').waitFor();
  await rightPanel.getByText('检查项说明', { exact: true }).waitFor();
  await rightPanel.getByText('MuJoCo 仿真预览', { exact: true }).waitFor();
  await page.keyboard.press('Tab');
  await page.locator('.left-panel.simple-mode').waitFor();

  await page.keyboard.press('Control+e');
  await page.locator('.right-tabs .panel-tab.active').filter({ hasText: '导出' }).waitFor();

  // 模式持久化：保存到 IndexedDB → 重新载入项目 → 仍为简单模式
  const projectId = await page.evaluate(async () => {
    const store = window.__robomo_store.getState();
    store.setUIMode('simple');
    await store.saveProjectToLocal(null);
    return window.__robomo_store.getState().currentProjectId;
  });
  assert.ok(projectId, '项目没有写入 IndexedDB');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.__robomo_store?.getState === 'function');
  await page.evaluate(async id => {
    await window.__robomo_store.getState().loadProjectFromLocal(id);
  }, projectId);
  await page.waitForFunction(() => window.__robomo_store.getState().uiMode === 'simple');
  await page.locator('.left-panel.simple-mode').waitFor();
  const restoredTitles = await readSections(page);
  assert.deepEqual(restoredTitles, simpleTitles, '重新载入后简单模式分区不一致');

  await page.screenshot({ path: join(outputDir, 'simple-mode.png'), fullPage: true });

  assert.deepEqual(errors, [], `浏览器错误：\n${errors.join('\n')}`);
  const report = {
    passed: true,
    origin,
    proOnly: PRO_ONLY,
    proTitles,
    simpleTitles,
    restoredTitles,
    keyframesBefore,
    keyframesAfter,
    modeProbes: {
      simpleTimelineHint: true,
      proTimelineEditor: true,
      simpleShotTemplates,
      proShotTemplates,
      simpleShotSequence: false,
      proShotSequence: true,
      simpleQcDetails: false,
      proQcDetails: true,
    },
    projectId,
    errors,
  };
  writeFileSync(join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`UI modes passed: pro ${proTitles.length} sections / simple ${simpleTitles.length} sections / persist ${projectId}`);
} finally {
  await browser?.close();
  await server.close();
}

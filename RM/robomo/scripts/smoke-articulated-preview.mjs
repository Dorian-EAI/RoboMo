#!/usr/bin/env node
/**
 * 铰接资产预览冒烟：真实构建产物里载入内置储物柜 GLB，
 * 截「全部闭合」与「第一层抽屉拉开」两张图，确认导入器接进视口后关节确实驱动几何。
 *
 * 用法：node scripts/smoke-articulated-preview.mjs [输出目录]
 */
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

const output = resolve(process.argv[2] ?? '../../.screenshots/articulated');
await mkdir(output, { recursive: true });

const browsers = [
  process.env.ROBOMO_CHROMIUM,
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = browsers.find(path => existsSync(path));

await build({ logLevel: 'warn' });
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } });
const origin = server.resolvedUrls.local[0];

let browser;
const errors = [];
try {
  browser = await chromium.launch({
    executablePath,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') {
      const location = message.location();
      errors.push(`${message.text()} @ ${location.url ?? 'unknown'}:${location.lineNumber ?? 0}`);
    }
  });
  page.on('requestfailed', request => errors.push(`REQFAIL ${request.url()}`));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  await page.goto(origin);
  await page.locator('.welcome-overlay').getByTitle('关闭').click();

  await page.getByRole('button', { name: /载入铰接示例/ }).click();
  try {
    await page.getByText(/铰接关节 · /).waitFor({ timeout: 60_000 });
  } catch (error) {
    await page.screenshot({ path: join(output, 'cabinet-load-failure.png') });
    const panelText = await page.locator('body').innerText();
    console.error(JSON.stringify({ stage: 'load', errors, panelText: panelText.slice(0, 2000) }, null, 2));
    throw error;
  }

  const rigSummary = await page.locator('text=/铰接关节 · /').innerText();
  const rows = await page.locator('.joint-row').count();
  const closed = join(output, 'cabinet-closed.png');
  await page.waitForTimeout(700);
  await page.screenshot({ path: closed });

  // 时间线按“度”驱动：0.18 m ↔ 10.31°
  const drawerSlider = page.locator('.joint-row').filter({ hasText: 'drawer_r1c1_slide' }).locator('input[type=range]');
  const drawerValueText = page.locator('.joint-row').filter({ hasText: 'drawer_r1c1_slide' })
    .locator('.joint-row__value');
  await drawerSlider.evaluate((input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, 0.18 * 180 / Math.PI);
  await page.waitForTimeout(700);
  const open = join(output, 'cabinet-drawer-open.png');
  await page.screenshot({ path: open });
  const sliderValue = await drawerValueText.innerText();

  // 开合动画：写轨道 → 播放 → 中途读数应在限位附近 → 收尾回零
  await page.getByRole('button', { name: /开合动画/ }).click();
  await page.waitForTimeout(200);
  await page.getByTitle(/播放 \(Space\)/).first().click();
  await page.waitForTimeout(1000);
  const midAnimation = await drawerValueText.innerText();
  await page.waitForTimeout(1400);
  const endAnimation = await drawerValueText.innerText();

  // 同一个时间线直接导出视频（这段镜头只有抽屉在动，帧全同就说明没驱动）
  await page.locator('.right-tabs').getByRole('button', { name: '导出', exact: true }).click();
  const quality720 = page.getByRole('button', { name: '720p', exact: true });
  if (await quality720.count()) await quality720.first().click();
  const videoDownload = page.waitForEvent('download', { timeout: 300_000 });
  await page.getByRole('button', { name: '导出视频', exact: true }).click();
  const video = join(output, 'cabinet-drawer-open.mp4');
  await (await videoDownload).saveAs(video);
  const info = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'json', video,
  ], { encoding: 'utf8' })).streams[0];
  const hashes = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', video, '-f', 'framemd5', '-'],
    { encoding: 'utf8' }).split('\n').filter(line => line && !line.startsWith('#'));
  const distinctFrames = new Set(hashes.map(line => line.split(',').at(-1).trim())).size;

  console.log(JSON.stringify({
    origin,
    rigSummary,
    jointRows: rows,
    sliderValue,
    midAnimation,
    endAnimation,
    video: { codec: info.codec_name, size: `${info.width}x${info.height}`, frames: Number(info.nb_frames), distinctFrames },
    screenshots: { closed, open },
    pageErrors: errors,
  }, null, 2));

  const metres = (text) => Number.parseFloat(text);
  const problems = [];
  if (!(metres(sliderValue) > 0.179)) problems.push(`滑块读数未到限位：${sliderValue}`);
  const mid = metres(midAnimation);
  if (!(mid > 0.10 && mid <= 0.181)) problems.push(`动画中途读数异常：${midAnimation}`);
  if (!(metres(endAnimation) < 0.01)) problems.push(`动画未回到闭合：${endAnimation}`);
  if (info.codec_name !== 'h264' || Number(info.nb_frames) < 24) {
    problems.push(`导出视频异常：${info.codec_name} / ${info.nb_frames} 帧`);
  }
  if (distinctFrames < 8) problems.push(`导出视频里抽屉没有动（不同帧 ${distinctFrames}）`);
  // favicon 缺失是应用既有的无关 404，不计入失败
  const blocking = errors.filter(error => !/favicon\.ico/.test(error));
  if (blocking.length) problems.push(`页面报错：${blocking.join(' | ')}`);
  if (problems.length) {
    console.error(`❌ ${problems.join('；')}`);
    process.exitCode = 1;
  }
} finally {
  await browser?.close();
  await server.close();
}

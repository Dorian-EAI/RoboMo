import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const [agentSource, requestedOutput] = process.argv.slice(2);
const output = requestedOutput ? resolve(requestedOutput) : await mkdtemp(join(tmpdir(), 'robomo-video-'));
await mkdir(output, { recursive: true });

const server = await preview({
  build: { outDir: process.env.ROBOMO_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0, strictPort: true },
});
const origin = server.resolvedUrls.local[0];
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.ROBOMO_CHROMIUM || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => {
    errors.push(dialog.message());
    await dialog.dismiss();
  });
  // The browser must be able to export with only its own static build.
  await page.route('**/*', route => route.request().url().startsWith(origin)
    ? route.continue() : route.abort());
  await page.goto(origin);
  await page.locator('.welcome-overlay').getByTitle('关闭').click();
  const projectPicker = page.locator('input[type="file"][multiple][accept*=".stl"]');
  const uploadJSON = (name, data) => projectPicker.setInputFiles({
    name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });

  if (agentSource) {
    const source = JSON.parse(await readFile(agentSource, 'utf8'));
    const previous = source.joint_trajectory.samples[0].positions.shoulder_joint;
    const invalid = structuredClone(source);
    invalid.joint_trajectory.samples[0].positions.shoulder_joint = 12;
    await uploadJSON('invalid.scenespec.json', invalid);
    await page.locator('.project-name').filter({ hasText: source.asset.name }).waitFor();
    await page.getByRole('button', { name: '质检', exact: true }).click();
    await page.getByText('存在错误', { exact: true }).waitFor();
    const qcDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: '下载报告', exact: true }).click();
    const qaPath = join(output, 'web-qa.json');
    await (await qcDownload).saveAs(qaPath);
    const report = JSON.parse(await readFile(qaPath, 'utf8'));
    assert.ok(report.byLevel.numerical.errors > 0);
    assert.ok(report.issues.some(issue => issue.severity === 'error' && issue.joint === 'shoulder_joint'));

    await uploadJSON('agent.scenespec.json', source);
    const shoulder = page.locator('.joint-row').filter({ hasText: 'shoulder_joint' });
    await shoulder.locator('.joint-row__value').getByText('0.0°').waitFor();
    const slider = shoulder.locator('input[type="range"]');
    await slider.focus();
    await slider.press('ArrowRight');
    const editedDegrees = Number(await slider.inputValue());
    await page.getByTitle('添加关节关键帧 (K)').click();
    await page.locator('.right-tabs').getByRole('button', { name: '导出', exact: true }).click();
    const sceneDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'SceneSpec JSON（完整中间表示）' }).click();
    const editedPath = join(output, 'edited.scenespec.json');
    await (await sceneDownload).saveAs(editedPath);
    const edited = JSON.parse(await readFile(editedPath, 'utf8'));
    const position = edited.joint_trajectory.samples[0].positions.shoulder_joint;
    assert.ok(Math.abs(position - editedDegrees * Math.PI / 180) < 1e-10 && position !== previous);
    assert.deepEqual(edited.asset, source.asset);
    assert.deepEqual(edited.rig, source.rig);
    assert.equal(edited.metadata.robomo_web.version, 1);
    assert.ok(edited.camera_trajectory.keyframes[0].world_from_camera.flat().every((value, index) =>
      Math.abs(value - source.camera_trajectory.keyframes[0].world_from_camera.flat()[index]) < 1e-9));
    console.log('SceneSpec import, QC, and keyframe edit verified');
  }

  const project = JSON.parse(await readFile(new URL('../demo/microduck-demo.robomo.json', import.meta.url), 'utf8'));
  project.timeline.duration = 2;
  for (const track of project.timeline.tracks) {
    track.keyframes = track.keyframes.filter(keyframe => keyframe.time <= 1.5);
  }
  project.exportSettings.quality = '720p';
  project.exportSettings.fps = 24;
  const meshResponse = page.waitForResponse(response =>
    response.ok() && response.url().endsWith('/models/microduck/trunk_base.stl'));
  await uploadJSON('microduck.robomo.json', project);
  await page.locator('.project-name').filter({ hasText: project.meta.name }).waitFor();
  await (await meshResponse).finished();
  await page.waitForFunction(() => {
    const meshes = performance.getEntriesByType('resource').filter(resource =>
      resource.name.includes('/models/microduck/') && resource.name.endsWith('.stl')
      && resource.decodedBodySize > 0);
    return new Set(meshes.map(resource => resource.name)).size >= 10;
  });
  await page.locator('.right-tabs').getByRole('button', { name: '导出', exact: true }).click();
  const videoDownload = page.waitForEvent('download', { timeout: 180_000 });
  await page.getByRole('button', { name: '导出视频', exact: true }).click();
  const video = join(output, 'microduck.mp4');
  await (await videoDownload).saveAs(video);
  const info = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,nb_frames',
    '-of', 'json', video,
  ], { encoding: 'utf8' })).streams[0];
  assert.deepEqual([info.codec_name, info.width, info.height], ['h264', 1280, 720]);
  assert.ok(Number(info.nb_frames) >= 24);
  const hashes = execFileSync('ffmpeg', [
    '-v', 'error', '-xerror', '-i', video, '-f', 'framemd5', '-',
  ], { encoding: 'utf8' }).split('\n').filter(line => line && !line.startsWith('#'));
  assert.ok(new Set(hashes.map(line => line.split(',').at(-1).trim())).size > 1, 'Video has changing frames');
  assert.deepEqual(errors, []);
  console.log('MicroDuck MP4 decoded:', JSON.stringify(info));
} finally {
  await browser?.close();
  await server.close();
  if (!requestedOutput) await rm(output, { recursive: true, force: true });
}

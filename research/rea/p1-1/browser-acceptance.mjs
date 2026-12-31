import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../../RM/robomo/node_modules/playwright-core/index.mjs';

const outputDir = fileURLToPath(new URL('.', import.meta.url));
const pageUrl = process.env.ROBOMO_P11_URL ?? 'http://127.0.0.1:5204/';
const browser = await chromium.launch({
  executablePath: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
const badResponses = [];
page.on('console', message => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', error => pageErrors.push(error.stack ?? String(error)));
page.on('requestfailed', request => failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));
page.on('response', response => {
  if (response.status() >= 400) badResponses.push({ url: response.url(), status: response.status() });
});

const sleep = ms => page.waitForTimeout(ms);
const clickButton = async text => {
  const button = page.getByRole('button', { name: text, exact: true });
  await button.waitFor({ state: 'visible' });
  await button.click();
};
const state = () => page.evaluate(() => {
  const value = window.__robomo_store.getState();
  return {
    robotMode: value.robotMode,
    jointState: { ...value.jointState },
    ikError: value.ikError,
    ikTarget: value.ikTarget,
    ikSingularityScore: value.ikSingularityScore,
    urdfPlacementOffset: value.urdfPlacementOffset,
    selectedKeyframe: value.selectedKeyframe,
    robot: value.robot,
    timelineTracks: value.timeline.tracks,
  };
});
const setInput = async (label, value) => {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(String(value));
};
const poseDistance = (left, right) => Math.max(
  ...Object.keys(left).map(key => Math.abs(left[key] - right[key])),
);

try {
  await page.goto(pageUrl, { waitUntil: 'networkidle' });
  await page.locator('.welcome-close').click();
  await page.locator('.welcome-overlay').waitFor({ state: 'detached' });
  await clickButton('URDF 示例');
  await page.waitForFunction(() => window.__robomo_store?.getState().robotMode === 'urdf');
  await page.evaluate(() => window.__robomo_store.getState().resetJoints());
  await sleep(150);
  const initial = await state();
  assert.equal(initial.robot.joints.length, 6);
  assert.equal(initial.ikError, null);

  const target = await page.evaluate(async () => {
    const { buildURDFRobot, setURDFJointAngle } = await import('/src/robot/urdf-loader.ts');
    const THREE = await import('/node_modules/.vite/deps/three.js');
    const store = window.__robomo_store;
    const rig = buildURDFRobot(store.getState().urdfRobot);
    const pose = { joint_1: 0.2, joint_2: -0.3, joint_3: 0.35, joint_4: -0.2, joint_5: 0.3, joint_6: 0 };
    for (const [name, value] of Object.entries(pose)) setURDFJointAngle(rig, name, value);
    rig.root.updateMatrixWorld(true);
    const tcp = new THREE.Vector3(0, 0, 0.12)
      .applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    const world = rig.linkMeshes.get('end_effector').localToWorld(tcp);
    const placement = store.getState().urdfPlacementOffset ?? [0, 0, 0];
    return [world.x + placement[0], world.y + placement[1], world.z + placement[2]];
  });

  await clickButton('开启 IK 模式');
  await setInput('IK 末端连杆', 'end_effector');
  await setInput('IK TCP X', 0);
  await setInput('IK TCP Y', 0);
  await setInput('IK TCP Z', 0.12);
  await setInput('IK 目标 X', target[0].toFixed(6));
  await setInput('IK 目标 Y', target[1].toFixed(6));
  await setInput('IK 目标 Z', target[2].toFixed(6));
  await clickButton('求解坐标目标');
  await sleep(2200);
  const solved = await state();
  assert.equal(solved.ikError, null);
  assert.ok(poseDistance(initial.jointState, solved.jointState) > 1e-5, 'reachable IK must change the pose');
  await page.screenshot({ path: `${outputDir}/arm-reachable.png` });

  await setInput('IK 目标 X', 50);
  await setInput('IK 目标 Y', 50);
  await setInput('IK 目标 Z', 50);
  await clickButton('求解坐标目标');
  await sleep(2200);
  const failed = await state();
  assert.match(failed.ikError ?? '', /目标不可达/);
  assert.ok(poseDistance(solved.jointState, failed.jointState) < 1e-12, 'failed IK must not change the pose');
  const alert = page.getByRole('alert').filter({ hasText: '目标不可达' });
  assert.ok(await alert.isVisible());
  const alertBox = await alert.boundingBox();
  assert.ok(alertBox && alertBox.y >= 0 && alertBox.y + alertBox.height <= 900, 'IK failure must be visible in the viewport');
  await page.screenshot({ path: `${outputDir}/arm-unreachable.png` });

  await page.locator('button[title^="撤销"]').click();
  await sleep(250);
  assert.ok(poseDistance(initial.jointState, (await state()).jointState) < 1e-9, 'undo must restore the pre-IK pose');
  await page.locator('button[title^="重做"]').click();
  await sleep(250);
  assert.ok(poseDistance(solved.jointState, (await state()).jointState) < 1e-9, 'redo must restore the solved pose');

  await page.locator('button[title^="添加关节关键帧"]').click();
  await sleep(250);
  await page.locator('.keyframe-diamond[title^="joint_1:"]').last().click();
  await sleep(200);
  const selected = await page.evaluate(() => {
    const store = window.__robomo_store;
    const selected = store.getState().selectedKeyframe;
    const track = store.getState().timeline.getTrack(selected.trackId);
    return {
      trackId: selected.trackId,
      keyframeId: selected.keyframeId,
      value: track.keyframes.find(keyframe => keyframe.id === selected.keyframeId).value,
    };
  });
  await page.screenshot({ path: `${outputDir}/keyframe-editor.png` });
  await setInput('选中关键帧关节值', Number(selected.value) + 5);
  await sleep(250);
  const edited = await page.evaluate(({ trackId, keyframeId }) => {
    const store = window.__robomo_store;
    const track = store.getState().timeline.getTrack(trackId);
    return {
      value: track.keyframes.find(keyframe => keyframe.id === keyframeId).value,
      live: store.getState().jointState.joint_1,
    };
  }, selected);
  assert.ok(Math.abs(edited.value - (selected.value + 5)) < 1e-9);
  assert.ok(Math.abs(edited.live - edited.value) < 1e-9);
  await page.locator('button[title^="撤销"]').click();
  await sleep(250);
  const undoneValue = await page.evaluate(({ trackId, keyframeId }) =>
    window.__robomo_store.getState().timeline.getTrack(trackId).keyframes.find(keyframe => keyframe.id === keyframeId).value,
  selected);
  assert.ok(Math.abs(undoneValue - selected.value) < 1e-9);
  await page.locator('button[title^="重做"]').click();
  await sleep(250);
  const redoneValue = await page.evaluate(({ trackId, keyframeId }) =>
    window.__robomo_store.getState().timeline.getTrack(trackId).keyframes.find(keyframe => keyframe.id === keyframeId).value,
  selected);
  assert.ok(Math.abs(redoneValue - edited.value) < 1e-9);

  await page.evaluate(async () => {
    const { parseURDF } = await import('/src/robot/urdf-loader.ts');
    const xml = `<?xml version="1.0"?><robot name="p11_slider"><link name="base"><visual><geometry><box size="0.4 0.4 0.05"/></geometry></visual></link><link name="tray"><visual><origin xyz="0 0 0.025"/><geometry><box size="0.2 0.2 0.05"/></geometry></visual></link><joint name="slider" type="prismatic"><parent link="base"/><child link="tray"/><origin xyz="0 0 0.1" rpy="0 0 0"/><axis xyz="0 0 1"/><limit lower="0" upper="0.18" effort="10" velocity="1"/></joint></robot>`;
    const parsed = parseURDF(xml);
    if (!parsed) throw new Error('prismatic URDF parse failed');
    window.__robomo_store.getState().loadURDF(parsed);
  });
  await sleep(250);
  await clickButton('开启 IK 模式');
  const sliderRow = page.locator('.joint-row').filter({ hasText: 'slider' });
  assert.match(await sliderRow.innerText(), /0\.000m/);
  const sliderRange = sliderRow.locator('input[type="range"]');
  assert.equal(await sliderRange.getAttribute('step'), '0.001');
  assert.equal(await sliderRange.getAttribute('min'), '0');
  assert.equal(await sliderRange.getAttribute('max'), '0.18');

  const sliderTarget = await page.evaluate(async () => {
    const { buildURDFRobot, setURDFJointAngle } = await import('/src/robot/urdf-loader.ts');
    const THREE = await import('/node_modules/.vite/deps/three.js');
    const store = window.__robomo_store;
    const rig = buildURDFRobot(store.getState().urdfRobot);
    setURDFJointAngle(rig, 'slider', 0.12);
    rig.root.updateMatrixWorld(true);
    const world = rig.linkMeshes.get('tray').localToWorld(new THREE.Vector3());
    const placement = store.getState().urdfPlacementOffset ?? [0, 0, 0];
    return [world.x + placement[0], world.y + placement[1], world.z + placement[2]];
  });
  await setInput('IK 末端连杆', 'tray');
  await setInput('IK TCP X', 0);
  await setInput('IK TCP Y', 0);
  await setInput('IK TCP Z', 0);
  await setInput('IK 目标 X', sliderTarget[0].toFixed(6));
  await setInput('IK 目标 Y', sliderTarget[1].toFixed(6));
  await setInput('IK 目标 Z', sliderTarget[2].toFixed(6));
  await clickButton('求解坐标目标');
  await sleep(1600);
  const slider = await state();
  assert.equal(slider.ikError, null);
  assert.ok(Math.abs(slider.jointState.slider - 0.12) <= 0.002, 'prismatic IK must remain in metres within solver tolerance');
  assert.match(await sliderRow.innerText(), /0\.120m/);
  await page.screenshot({ path: `${outputDir}/prismatic-meter-ui.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(500);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false);
  await page.screenshot({ path: `${outputDir}/mobile-390.png` });

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(failedRequests, []);
  assert.deepEqual(badResponses, []);
  const report = {
    status: 'passed',
    url: pageUrl,
    browser: 'Microsoft Edge headless via Playwright',
    checks: {
      parsedSampleJointCount: initial.robot.joints.length,
      reachablePoseChanged: true,
      unreachablePoseUnchanged: true,
      visibleFailure: true,
      undoRedo: true,
      selectedKeyframePersisted: true,
      keyframeUndoRedo: true,
      prismaticMetreValue: slider.jointState.slider,
      prismaticTargetMetres: 0.12,
      prismaticErrorMetres: Math.abs(slider.jointState.slider - 0.12),
      prismaticRange: { min: 0, max: 0.18, step: 0.001 },
      mobile390NoHorizontalOverflow: !overflow,
    },
    consoleErrors,
    pageErrors,
    failedRequests,
    badResponses,
  };
  writeFileSync(`${outputDir}/browser-acceptance.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}

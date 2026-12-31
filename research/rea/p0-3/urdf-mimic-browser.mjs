import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../../RM/robomo/node_modules/playwright-core/index.mjs';

const outputDir = fileURLToPath(new URL('.', import.meta.url));
const pageUrl = process.env.ROBOMO_P0_3_MIMIC_URL ?? 'http://localhost:5204/';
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

try {
  await page.goto(pageUrl, { waitUntil: 'networkidle' });
  await page.locator('.welcome-close').click();
  await page.locator('.welcome-overlay').waitFor({ state: 'detached' });

  const parsed = await page.evaluate(async () => {
    const { parseURDF, buildURDFRobot, setURDFJointAngle } = await import('/src/robot/urdf-loader.ts');
    const xml = `<?xml version="1.0"?>
      <robot name="mimic_browser">
        <link name="base"><visual><geometry><box size="0.2 0.2 0.1"/></geometry></visual></link>
        <link name="driver_link"><visual><origin xyz="0 0 0.05"/><geometry><box size="0.08 0.08 0.1"/></geometry></visual></link>
        <link name="follower_link"><visual><origin xyz="0 0 0.05"/><geometry><box size="0.08 0.08 0.1"/></geometry></visual></link>
        <link name="chain_link"><visual><origin xyz="0 0 0.05"/><geometry><box size="0.08 0.08 0.1"/></geometry></visual></link>
        <joint name="driver" type="revolute">
          <parent link="base"/><child link="driver_link"/><origin xyz="0 0 0.1" rpy="0 0 0"/>
          <axis xyz="0 0 1"/><limit lower="-1" upper="1" effort="5" velocity="2"/>
        </joint>
        <joint name="follower" type="revolute">
          <parent link="driver_link"/><child link="follower_link"/><origin xyz="0 0 0.1" rpy="0 0 0"/>
          <axis xyz="0 0 1"/><limit lower="-2" upper="3" effort="5" velocity="2"/>
          <mimic joint="driver" multiplier="2" offset="0.1"/>
        </joint>
        <joint name="chain" type="revolute">
          <parent link="follower_link"/><child link="chain_link"/><origin xyz="0 0 0.1" rpy="0 0 0"/>
          <axis xyz="0 0 1"/><limit lower="-1" upper="1" effort="5" velocity="2"/>
          <mimic joint="follower" multiplier="-0.5" offset="0.05"/>
        </joint>
      </robot>`;
    const urdf = parseURDF(xml);
    const rig = buildURDFRobot(urdf);
    setURDFJointAngle(rig, 'driver', 0.4);
    setURDFJointAngle(rig, 'follower', 9);
    const pose = {
      driver: rig.joints.get('driver').value,
      follower: rig.joints.get('follower').value,
      chain: rig.joints.get('chain').value,
    };
    window.__robomo_store.getState().loadURDF(urdf);
    return { pose, mimic: urdf.joints.get('follower').mimic };
  });
  await page.waitForTimeout(300);

  const state = await page.evaluate(() => {
    const value = window.__robomo_store.getState();
    return {
      joints: value.robot.joints.map(joint => joint.key),
      jointState: { ...value.jointState },
      tracks: value.timeline.tracks.filter(track => track.type === 'joint').map(track => track.name),
      rows: [...document.querySelectorAll('.joint-row__name')].map(node => node.textContent),
    };
  });
  assert.ok(Math.abs(parsed.pose.driver - 0.4) < 1e-12);
  assert.ok(Math.abs(parsed.pose.follower - 0.9) < 1e-12);
  assert.ok(Math.abs(parsed.pose.chain + 0.4) < 1e-12);
  assert.deepEqual(parsed.mimic, { joint: 'driver', multiplier: 2, offset: 0.1 });
  assert.deepEqual(state.joints, ['driver']);
  assert.deepEqual(Object.keys(state.jointState), ['driver']);
  assert.deepEqual(state.tracks, ['driver']);
  assert.ok(!state.rows.includes('follower') && !state.rows.includes('chain'));

  await page.evaluate(() => window.__robomo_store.getState().setJointValue('driver', 0.4 * 180 / Math.PI));
  await page.waitForTimeout(150);
  const driverState = await page.evaluate(() => window.__robomo_store.getState().jointState);
  assert.ok(Math.abs(driverState.driver - 0.4 * 180 / Math.PI) < 1e-9);
  assert.ok(!('follower' in driverState) && !('chain' in driverState));
  await page.screenshot({ path: `${outputDir}/urdf-mimic-browser.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false);

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(failedRequests, []);
  assert.deepEqual(badResponses, []);
  const report = {
    status: 'passed',
    url: pageUrl,
    browser: 'Microsoft Edge headless via Playwright',
    checks: {
      xmlMimicParsed: parsed.mimic,
      threePoseRadians: parsed.pose,
      workbenchJoints: state.joints,
      workbenchJointStateKeys: Object.keys(state.jointState),
      timelineJointTracks: state.tracks,
      renderedJointRows: state.rows,
      mobile390NoHorizontalOverflow: !overflow,
    },
    consoleErrors,
    pageErrors,
    failedRequests,
    badResponses,
  };
  writeFileSync(`${outputDir}/urdf-mimic-browser.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}

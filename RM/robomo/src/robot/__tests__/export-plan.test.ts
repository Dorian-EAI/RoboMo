import { buildExportPlan, formatBytes, getExportDimensions } from '../export-plan';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const base = { quality: '1080p', orientation: 'landscape', format: 'mp4', outputFps: 30, projectDuration: 5 } as const;

{
  const plan = buildExportPlan({ ...base, range: { start: 1, end: 2 } });
  assert(plan.frameCount === 30, 'one second at 30fps must be 30 frames');
  assert(plan.range.start === 1 && plan.range.end === 2, 'range must be preserved');
  assert(plan.estimatedBytes === 1_250_000, 'size estimate must use declared bitrate');
}
{
  const plan = buildExportPlan({ ...base, range: { start: 2, end: 2 + 1 / 30 } });
  assert(plan.frameCount === 1, 'single-frame range');
}
{
  const plan = buildExportPlan({ ...base, outputFps: 60, range: { start: 0.25, end: 1.1 } });
  assert(plan.frameCount === 51, 'ceil(0.85 * 60)');
  const first = plan.range.start;
  const last = first + (plan.frameCount - 1) / plan.outputFps;
  assert(Math.abs(first - 0.25) < 1e-12 && Math.abs(last - 1.0833333333333333) < 1e-12, 'sample endpoints');
}
{
  const plan = buildExportPlan({ ...base, outputFps: 24, range: null });
  assert(plan.frameCount === 120 && plan.range.start === 0 && plan.range.end === 5, 'full range');
}
{
  const plan = buildExportPlan({ ...base, range: { start: 0, end: 1 / 30 } });
  assert(plan.frameCount === 1, 'floating epsilon must not add a frame');
}
for (const range of [{ start: -1, end: 1 }, { start: 0, end: 6 }, { start: 2, end: 2 }, { start: 3, end: 2 }, { start: NaN, end: 2 }]) {
  let rejected = false;
  try { buildExportPlan({ ...base, range }); } catch { rejected = true; }
  assert(rejected, `invalid range must fail: ${JSON.stringify(range)}`);
}
for (const outputFps of [0, 29.5, 121, NaN]) {
  let rejected = false;
  try { buildExportPlan({ ...base, outputFps }); } catch { rejected = true; }
  assert(rejected, `invalid fps must fail: ${outputFps}`);
}
assert(getExportDimensions('4k', 'portrait').width === 2160, 'portrait swaps dimensions');
assert(getExportDimensions('720p', 'square').height === 720, 'square dimensions');
assert(formatBytes(1024 ** 3) === '1.00 GB', 'GB formatting');
console.log('导出计划测试通过');

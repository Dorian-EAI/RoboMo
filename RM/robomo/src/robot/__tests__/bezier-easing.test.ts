import assert from 'node:assert/strict';
import { RobotTimeline, cubicBezierEasing } from '../robot-timeline';

let passed = 0;
let failed = 0;

function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ✗ ${name}: ${(error as Error).message}`);
  }
}

function close(actual: number, expected: number, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);
}

check('贝塞尔端点精确为 0 / 1', () => {
  const handle: [number, number, number, number] = [0.42, 0, 0.58, 1];
  close(cubicBezierEasing(0, handle), 0);
  close(cubicBezierEasing(1, handle), 1);
});

check('对称手柄在中点返回 0.5', () => {
  close(cubicBezierEasing(0.5, [0.42, 0, 0.58, 1]), 0.5, 0.01);
});

check('慢起手柄中点低于线性', () => {
  const value = cubicBezierEasing(0.5, [0.42, 0, 1, 1]);
  assert.ok(value < 0.5, `expected < 0.5, got ${value}`);
});

check('快起手柄中点高于线性', () => {
  const value = cubicBezierEasing(0.5, [0, 0, 0.58, 1]);
  assert.ok(value > 0.5, `expected > 0.5, got ${value}`);
});

check('非法手柄回退到 easeInOut', () => {
  close(cubicBezierEasing(0.25, [Number.NaN, 0, 1, 1]), 0.0625);
});

check('关节轨道 bezier 手柄改变采样值', () => {
  const timeline = new RobotTimeline('bezier-joint');
  timeline.duration = 1;
  const track = timeline.addTrack({ id: 'joint-a', type: 'joint', name: 'joint-a', targetId: 'joint-a' });
  timeline.addKeyframe(track.id, 0, 0, 'linear');
  const end = timeline.addKeyframe(track.id, 1, 10, 'bezier');
  assert.ok(end);
  timeline.setKeyframeBezierHandle(track.id, end!.id, [0.42, 0, 1, 1]);

  const sampled = timeline.getValueAtTime<number>(track.id, 0.5);
  assert.ok(sampled !== null);
  assert.ok(Math.abs(sampled! - 10 * cubicBezierEasing(0.5, [0.42, 0, 1, 1])) < 1e-9);
  assert.ok(sampled! < 5, `expected < 5, got ${sampled}`);
});

check('无手柄的 bezier 保持旧行为 easeInOut', () => {
  const timeline = new RobotTimeline('legacy-bezier');
  timeline.duration = 1;
  const track = timeline.addTrack({ id: 'joint-b', type: 'joint', name: 'joint-b', targetId: 'joint-b' });
  timeline.addKeyframe(track.id, 0, 0, 'linear');
  timeline.addKeyframe(track.id, 1, 10, 'bezier');
  close(timeline.getValueAtTime<number>(track.id, 0.5)!, 5);
});

check('相机轨道消费 bezier 手柄', () => {
  const timeline = new RobotTimeline('bezier-camera');
  timeline.duration = 1;
  const track = timeline.addTrack({ id: 'camera-a', type: 'camera', name: 'camera-a', targetId: 'camera-a' });
  timeline.addKeyframe(track.id, 0, { position: [0, 0, 0], target: [0, 0, 0], fov: 40 }, 'linear');
  const end = timeline.addKeyframe(track.id, 1, { position: [10, 0, 0], target: [0, 0, 0], fov: 50 }, 'bezier');
  timeline.setKeyframeBezierHandle(track.id, end!.id, [0.42, 0, 1, 1]);
  const camera = timeline.getCameraStateAtTime(0.5);
  assert.ok(camera);
  assert.ok(camera!.position[0] < 5, `expected x < 5, got ${camera!.position[0]}`);
});

check('序列化往返保留手柄与采样值', () => {
  const timeline = new RobotTimeline('bezier-serialize');
  timeline.duration = 1;
  const track = timeline.addTrack({ id: 'joint-c', type: 'joint', name: 'joint-c', targetId: 'joint-c' });
  timeline.addKeyframe(track.id, 0, 0, 'linear');
  const end = timeline.addKeyframe(track.id, 1, 10, 'bezier');
  timeline.setKeyframeBezierHandle(track.id, end!.id, [0.1, 0, 0.9, 1]);

  const restored = RobotTimeline.fromJSON(JSON.parse(JSON.stringify(timeline.toJSON())));
  const restoredTrack = restored.getTrack('joint-c');
  assert.deepEqual(restoredTrack?.keyframes[1].bezierHandle, [0.1, 0, 0.9, 1]);
  close(restored.getValueAtTime<number>('joint-c', 0.37)!, timeline.getValueAtTime<number>('joint-c', 0.37)!);
});

check('手柄 x 被夹到 [0,1]，非法值拒绝', () => {
  const timeline = new RobotTimeline('bezier-clamp');
  timeline.duration = 1;
  const track = timeline.addTrack({ id: 'joint-d', type: 'joint', name: 'joint-d', targetId: 'joint-d' });
  const kf = timeline.addKeyframe(track.id, 0, 0, 'bezier');
  assert.ok(kf);
  assert.equal(timeline.setKeyframeBezierHandle(track.id, kf!.id, [-1, 0, 2, 1]), true);
  assert.deepEqual(kf!.bezierHandle, [0, 0, 1, 1]);
  assert.equal(timeline.setKeyframeBezierHandle(track.id, kf!.id, [Number.NaN, 0, 1, 1]), false);
});

console.log(`\nbezier easing: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;

// 轨迹精度校验测试：trajectory-precision.ts
import { analyzePrecision } from '../trajectory-precision';
import { createDefaultTimeline } from '../robot-timeline';
import { createDefaultPhysicsIR } from '../physics-ir';
import type { RobotConfig } from '../../store';

let passed = 0, failed = 0;
function assert(cond: boolean, name: string) {
  if (cond) { passed++; console.log('  ✓', name); }
  else { failed++; console.error('  ✗', name); }
}

const robot: RobotConfig = {
  id: 'r1', name: 'PrecisionArm', type: 'arm',
  joints: [
    { key: 'joint_1', name: '腰转', type: 'revolute', lower: -170, upper: 170 },
    { key: 'joint_2', name: '大臂', type: 'revolute', lower: -60, upper: 60 },
    { key: 'joint_3', name: '小臂', type: 'revolute', lower: -120, upper: 120 },
  ],
  baseHeight: 0.1,
  linkLengths: { shoulder: 0.28, upperarm: 0.26, forearm: 0.24, wrist: 0.12, endeffector: 0.08 },
};
const physics = createDefaultPhysicsIR();

function makeTl(duration: number) {
  const tl = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  tl.duration = duration;
  return tl;
}

async function main() {
  console.log('== 1. 平缓轨迹：高分、余量充足 ==');
  // 注意：全 0 姿态（手臂竖直沿腰转轴）是真实奇异位形——腰转不产生末端
  // 位移，可操作度 m=0。平缓用例需从非奇异姿态出发。
  const tl1 = makeTl(4);
  const t2 = tl1.getTracksByType('joint').find(t => t.targetId === 'joint_2')!;
  const t3a = tl1.getTracksByType('joint').find(t => t.targetId === 'joint_3')!;
  tl1.addKeyframe(t2.id, 0, 40);
  tl1.addKeyframe(t2.id, 4, 25);
  tl1.addKeyframe(t3a.id, 0, -25);
  tl1.addKeyframe(t3a.id, 4, -15);
  const r1 = analyzePrecision({ robot, physics, timeline: tl1 });
  assert(r1.score >= 80, `高分（${r1.score}）`);
  assert(r1.perJoint.length === 3, '每关节精度条目齐全');
  const j2 = r1.perJoint.find(j => j.key === 'joint_2')!;
  assert(j2.marginDeg > 15, `joint_2 余量 ${j2.marginDeg.toFixed(1)}° 充足`);
  assert(j2.velocityPct < 10, `速度占比 ${j2.velocityPct.toFixed(1)}% 低`);
  assert(!j2.limitViolation, '无限位违规');
  assert(r1.manipulability.length === 121, `可操作度曲线 121 点（${r1.manipulability.length}）`);
  assert(r1.minManipulability > 0.15, `最低可操作度 ${(r1.minManipulability * 100).toFixed(0)}% 未达奇异阈值`);
  assert(r1.tcp.jitterPct < 25, `末端抖动 ${r1.tcp.jitterPct.toFixed(0)}% 正常`);
  assert(r1.tcp.avgStep > 0, 'TCP 有位移');

  console.log('== 2. 逼近限位：应触发 near-limit 且扣分 ==');
  const tl2 = makeTl(4);
  const b2 = tl2.getTracksByType('joint').find(t => t.targetId === 'joint_2')!;
  tl2.addKeyframe(b2.id, 0, 0);
  tl2.addKeyframe(b2.id, 4, 58); // 上限 60，仅剩 2°
  const r2 = analyzePrecision({ robot, physics, timeline: tl2 });
  assert(r2.issues.some(i => i.kind === 'near-limit'), 'near-limit 告警');
  assert(r2.score < r1.score, `分数下降（${r1.score} → ${r2.score}）`);
  const m2 = r2.perJoint.find(j => j.key === 'joint_2')!;
  assert(m2.marginDeg < 3, `余量仅 ${m2.marginDeg.toFixed(1)}°`);

  console.log('== 3. 超速轨迹：应触发 overspeed ==');
  const tl3 = makeTl(0.3);
  const b3 = tl3.getTracksByType('joint').find(t => t.targetId === 'joint_3')!;
  tl3.addKeyframe(b3.id, 0, 0);
  tl3.addKeyframe(b3.id, 0.3, 100); // ≈333°/s > 180
  const r3 = analyzePrecision({ robot, physics, timeline: tl3 });
  assert(r3.issues.some(i => i.kind === 'overspeed'), 'overspeed 告警');
  assert(r3.perJoint.find(j => j.key === 'joint_3')!.velocityPct > 100, '速度占比 >100%');
  assert(r3.score < 80, `超速扣分（${r3.score}）`);

  console.log('== 4. 空时间线：显式失败不崩 ==');
  const tl4 = makeTl(4); // 有轨道无关键帧
  const r4 = analyzePrecision({ robot, physics, timeline: tl4 });
  assert(r4.issues.some(i => i.kind === 'empty'), 'empty 告警');
  assert(r4.score === 0, `空轨迹 0 分（${r4.score}）`);
  assert(r4.manipulability.length === 0, '无可操作度曲线');

  console.log('== 5. 数值健壮性 ==');
  const allFinite = r1.perJoint.every(j => [j.marginDeg, j.marginPct, j.velocityPct, j.maxAccel].every(Number.isFinite));
  assert(allFinite, '无 NaN/Infinity');
  assert(r1.manipulability.every(p => Number.isFinite(p.m) && p.m >= 0 && p.m <= 1), '可操作度归一在 [0,1]');

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });

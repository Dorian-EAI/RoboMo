// 仿真验证闭环测试：verify-oracle.ts + gazebo-verify.ts
// 运行：node /tmp/verify-oracle-test.mjs（由 esbuild 打包本文件生成）
import {
  verifyTimeline, reportToJson, summarizeReport, sampleTimelineDeg,
} from '../verify-oracle';
import { buildVerifyScript, buildRunScript, buildVerifyReadme } from '../gazebo-verify';
import { createDefaultTimeline } from '../robot-timeline';
import { createDefaultPhysicsIR } from '../physics-ir';
import type { RobotConfig } from '../../store';

let passed = 0, failed = 0;
function assert(cond: boolean, name: string) {
  if (cond) { passed++; console.log('  ✓', name); }
  else { failed++; console.error('  ✗', name); }
}

const robot: RobotConfig = {
  id: 'r1', name: 'TestArm', type: 'arm',
  joints: [
    { key: 'joint_1', name: '腰转', type: 'revolute', lower: -170, upper: 170 },
    { key: 'joint_2', name: '大臂', type: 'revolute', lower: -60, upper: 60 },
    { key: 'joint_3', name: '小臂', type: 'revolute', lower: -120, upper: 120 },
    { key: 'joint_4', name: '腕摆', type: 'revolute', lower: -90, upper: 90 },
    { key: 'joint_5', name: '腕转', type: 'revolute', lower: -180, upper: 180 },
  ],
  baseHeight: 0.1,
  linkLengths: { shoulder: 0.28, upperarm: 0.26, forearm: 0.24, wrist: 0.12, endeffector: 0.08 },
};

const physics = createDefaultPhysicsIR();

async function main() {
  console.log('== 1. 合规轨迹应通过 ==');
  const tl1 = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  tl1.duration = 2;
  // 缓慢小幅度动作（2s 内 20°，远低于 180°/s）
  for (const j of ['joint_2', 'joint_3']) {
    const track = tl1.getTracksByType('joint').find(t => t.targetId === j);
    tl1.addKeyframe(track!.id, 0, 0, 'easeInOut');
    tl1.addKeyframe(track!.id, 2, j === 'joint_2' ? 20 : -15, 'easeInOut');
  }
  const r1 = verifyTimeline({ robot, physics, timeline: tl1 });
  assert(r1.pass, '合规轨迹 pass=true');
  assert(r1.metrics.frames === 61, `帧数 61（2s@30fps），实际 ${r1.metrics.frames}`);
  assert(!r1.issues.some(i => i.severity === 'error'), '无 error 级问题');
  assert(r1.metrics.maxVelocityByJoint['joint_2'] > 0, '速度统计非零');
  assert(r1.metrics.maxTcpRadius > 0.3 && r1.metrics.maxTcpRadius < 1.2, `TCP 半径合理 (${r1.metrics.maxTcpRadius.toFixed(2)}m)`);

  console.log('== 2. 超限位应报 error ==');
  const tl2 = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  tl2.duration = 1;
  const t2 = tl2.getTracksByType('joint').find(t => t.targetId === 'joint_2')!;
  tl2.addKeyframe(t2.id, 0, 0);
  tl2.addKeyframe(t2.id, 1, 100); // 上限 60
  const r2 = verifyTimeline({ robot, physics, timeline: tl2 });
  assert(!r2.pass, '超限位 pass=false');
  const limErrs = r2.issues.filter(i => i.kind === 'joint-limit' && i.severity === 'error');
  assert(limErrs.length > 0 && limErrs[0].joint === 'joint_2', `joint-limit error 命中 joint_2（${limErrs.length} 条）`);

  console.log('== 3. 速度超限应报 error ==');
  const tl3 = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  tl3.duration = 0.2;
  const t3 = tl3.getTracksByType('joint').find(t => t.targetId === 'joint_3')!;
  tl3.addKeyframe(t3.id, 0, 0);
  tl3.addKeyframe(t3.id, 0.2, 90); // 0.2s 内 90° → ≥450°/s > 180
  const r3 = verifyTimeline({ robot, physics, timeline: tl3 });
  assert(!r3.pass, '速度超限 pass=false');
  assert(r3.issues.some(i => i.kind === 'velocity-limit' && i.severity === 'error'), 'velocity-limit error 存在');

  console.log('== 4. 空时间线应显式失败 ==');
  const tl4 = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  const r4 = verifyTimeline({ robot, physics, timeline: tl4 });
  assert(!r4.pass, '空时间线 pass=false');
  assert(r4.issues.some(i => i.kind === 'empty'), 'empty issue 存在');

  console.log('== 5. 报告序列化与摘要 ==');
  const json = reportToJson(r1);
  const parsed = JSON.parse(json);
  assert(parsed.pass === true && typeof parsed.metrics.frames === 'number', 'reportToJson 可解析');
  const summary = summarizeReport(r2);
  assert(summary.includes('❌'), '摘要含失败标记');

  console.log('== 6. Gazebo 验证脚本生成 ==');
  const input = { robot, physics, sceneObjects: [], modelName: 'TestArm', timeline: tl1 };
  const py = buildVerifyScript(input);
  assert(py.includes('JOINT_STATE') || py.includes('joint_state'), '脚本含 joint_state 捕获');
  assert(py.includes('FRAMES = [[0'), '脚本内嵌弧度帧');
  assert(py.includes('/world/robomo_world/joint_state'), '话题名正确');
  assert(!py.includes('self_lock'), '已移除笔误残留');
  const sh = buildRunScript(input);
  assert(sh.includes('gz sim -s -r'), 'sh 含 headless 启动');
  assert(sh.includes('verify_trajectory.py'), 'sh 调用验证脚本');
  const readme = buildVerifyReadme(input, r1);
  assert(readme.includes('robomo_offline_report.json'), 'README 引用离线报告');
  assert(readme.includes('✅'), 'README 内嵌预检结论');

  console.log('== 7. 采样函数稳定性 ==');
  const frames = sampleTimelineDeg({ robot, physics, timeline: tl1 });
  assert(frames.length === 61, `采样帧数一致（${frames.length}）`);
  assert(Math.abs(frames[0]['joint_2']) < 1e-6, '首帧角度为 0');

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });

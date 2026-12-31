import { runRoomReplay, REPLAY_JOB_SCHEMA, type ReplayJob } from '../room-replay';

let passed = 0;
let failed = 0;
function assert(cond: boolean, message: string) {
  if (cond) { passed++; console.log(`  ✓ ${message}`); }
  else { failed++; console.error(`  ✗ ${message}`); }
}

function job(overrides: Partial<ReplayJob> = {}): ReplayJob {
  const baseAssets = [
    { id: 'sofa', category: 'seating', footprint: { width: 1.6, depth: 0.8, height: 0.75 }, mass: 60, movable: true,
      pose: { x: 1.0, z: 1.0, yaw: 0 } },
    { id: 'desk', category: 'table', footprint: { width: 1.2, depth: 0.6, height: 0.75 }, mass: 30, movable: true,
      pose: { x: 3.8, z: 3.2, yaw: 0 } },
    { id: 'cabinet', category: 'storage', footprint: { width: 1.0, depth: 0.4, height: 1.8 }, mass: 50, movable: false,
      pose: { x: 0.3, z: 3.4, yaw: Math.PI / 2 } },
  ];
  const moved = [
    { ...baseAssets[0], pose: { x: 2.0, z: 1.0, yaw: Math.PI / 2 } },
    { ...baseAssets[1], pose: { x: 2.2, z: 3.2, yaw: 0 } },
    baseAssets[2],
  ];
  return {
    schema: REPLAY_JOB_SCHEMA, taskId: 'task-test0001', pkgId: 'mpkg-test', candidateId: 'option-work-test', mode: 'work',
    coordinateContract: 'floor-xz-y-up/m/rad',
    room: { id: 'room-test', width: 5, depth: 4, ceilingHeight: 2.7 },
    baseAssets, targetAssets: moved,
    steps: [
      { assetId: 'sofa', from: baseAssets[0].pose, to: moved[0].pose },
      { assetId: 'desk', from: baseAssets[1].pose, to: moved[1].pose },
    ],
    ...overrides,
  };
}

async function main() {
  console.log('\n[1] 正常完成：物理体回读终态到位、固定件不动、同 taskId 回执');
  {
    const r = await runRoomReplay(job());
    assert(r.taskId === 'task-test0001', '回执共享同一 taskId');
    assert(r.simulated === true && r.deviceDispatched === false, '只跑模拟、未下发设备');
    assert(r.roundTrip.ok === true, `坐标往返 ok（maxPos=${r.roundTrip.maxPosM.toFixed(4)}m maxYaw=${r.roundTrip.maxYawDeg.toFixed(3)}deg）`);
    assert(r.completed === true && r.outcome === 'completed', 'outcome=completed');
    assert(r.executedStepCount === 2 && r.expected.steps === 2, '两步全部执行');
    assert(r.recheck.ok === true && r.recheck.movedMaxPosM <= 0.02 && r.recheck.movedMaxYawDeg <= 1,
      `独立复检通过（movedMaxPos=${r.recheck.movedMaxPosM.toFixed(4)}m movedMaxYaw=${r.recheck.movedMaxYawDeg.toFixed(3)}deg）`);
    assert(r.recheck.fixedUnchanged === true && r.recheck.fixedMaxDriftM <= 1e-6, '固定件位姿不动');
    assert(r.observedFinal.some((o) => o.id === 'sofa') && r.observedFinal.length === 3, '终态观测覆盖全部资产');
    assert(r.events.some((e) => e.kind === 'step_start' && e.index === 0)
      && r.events.filter((e) => e.kind === 'step_result').every((e) => e.result === 'ok'), '逐步事件含 step_start / step_result=ok');
  }

  console.log('\n[1b] 轨迹采样（traceEvery）：逐采样 tick 的物理体观测帧');
  {
    const r = await runRoomReplay(job(), { traceEvery: 30 });
    const trace = r.trace ?? [];
    assert(trace.length > 2, `trace 帧数 ${trace.length}`);
    assert(trace.every((f) => f.tick % 30 === 0 && f.poses.length === 3), '每帧 tick 间隔 30 且覆盖全部资产');
    const noTrace = await runRoomReplay(job());
    assert(noTrace.trace === undefined, '未开 traceEvery 时回执不带 trace（默认路径不变）');
  }

  console.log('\n[2] 中断注入：完成第 1 步后停住，不得误报完成');
  {
    const r = await runRoomReplay(job(), { interruptAtStep: 1 });
    assert(r.outcome === 'interrupted' && r.completed === false, 'outcome=interrupted，completed=false');
    assert(r.interruptedAtStep === 1 && r.executedStepCount === 1, '记录中断发生在第 1 步、已执行 1 步');
    assert(r.recheck.ok === false && r.recheck.mismatches.length > 0, '复检不通过（未完成不得当完成）');
    assert(r.events.filter((e) => e.kind === 'step_result').length === 1, '事件只到第 1 步');
    const desk = r.observedFinal.find((o) => o.id === 'desk')!;
    assert(Math.hypot(desk.x - 3.8, desk.z - 3.2) < 0.03, '第 2 步未执行：desk 仍在初态附近');
  }

  console.log('\n[3] 路径被固定件挡住：不得报完成');
  {
    const blockedJob = job();
    // desk 往 cabinet 里推
    blockedJob.targetAssets[1] = { ...blockedJob.targetAssets[1], pose: { x: 0.3, z: 3.4, yaw: 0 } };
    blockedJob.steps[1] = { assetId: 'desk', from: blockedJob.baseAssets[1].pose, to: { x: 0.3, z: 3.4, yaw: 0 } };
    const r = await runRoomReplay(blockedJob);
    assert(r.outcome === 'blocked' && r.completed === false, '碰撞致位移受阻 → outcome=blocked');
    assert(r.recheck.ok === false && r.recheck.mismatches.length > 0, '复检列出未到位项');
  }

  console.log('\n[4] 缺 taskId / 非法 schema 拒绝');
  {
    let e1 = false, e2 = false;
    try { await runRoomReplay({ ...job(), taskId: '' }); } catch { e1 = true; }
    try { await runRoomReplay({ ...job(), schema: 'nope' }); } catch { e2 = true; }
    assert(e1 && e2, 'taskId 缺失与未知 schema 均抛错');
  }

  console.log(`\n通过 ${passed} / 失败 ${failed}`);
  if (failed > 0) process.exit(1);
  console.log('room-replay：全部通过');
}

main().catch((e) => { console.error(e); process.exit(1); });

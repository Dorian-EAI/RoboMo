/**
 * 模型族知识库 → Level 5 校准桥接测试
 * 验证「识别出官方机型并采纳为校准源」可真正解锁 L5（此前 L5 是死路）。
 */
import { createDefaultPhysicsIR, evaluatePhysicsLevel } from '../physics-ir';
import { applyKnowledgeBase } from '../robot-knowledge-base';
import { calibrateFromKnowledgeBase } from '../physics-calibration';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('[kb-calibration] 知识库 → L5 校准桥接');
{
  // 构造一个已补全到 L2（有关节与限位、来源 default）的机器人
  const physics = createDefaultPhysicsIR();
  for (let i = 1; i <= 6; i++) {
    const key = `joint_${i}`;
    physics.joints[key] = {
      id: key, name: key,
      position: { value: 0, source: 'default' },
      velocity: { value: 0, source: 'default' },
      lowerLimit: { value: -180, source: 'default' },
      upperLimit: { value: 180, source: 'default' },
    };
  }
  assert(evaluatePhysicsLevel(physics) === 2, '补全前置：Level 2（仅运动学/限位）');

  // 物理补全阶段会识别官方机型并写入知识库先验
  const kb = applyKnowledgeBase(physics, 'ur5e_robot', { dof: 6 });
  assert(kb !== null, '知识库识别到 UR5e 机型');
  assert(!!kb!.physics.kbMatch, '写入 kbMatch（识别结果）');
  assert(kb!.physics.joints['joint_1'].torqueLimit?.source === 'estimated', '关节力矩来源为 estimated（知识库先验）');

  // —— 关键：采纳为校准源，应解锁 L5 ——
  const { physics: calibrated, report } = calibrateFromKnowledgeBase(kb!.physics, kb!.physics.kbMatch!);
  assert(calibrated.calibration?.calibrated === true, 'calibration.calibrated = true');
  assert(calibrated.level === 5, `采纳后物理等级升级到 Level 5（实际 L${calibrated.level}）`);
  assert(evaluatePhysicsLevel(calibrated) === 5, 'evaluatePhysicsLevel 亦返回 5');
  assert(report.method === 'model-kb', '报告标记为 model-kb 路径');
  assert((calibrated.calibration?.accuracy ?? 0) > 0.5, '校准精度取自机型识别置信度');

  // 字段应被标记为「官方数据手册」确认来源
  const m = calibrated.joints['joint_1'].torqueLimit!;
  assert(!!m.confirmedBy && m.confirmedBy.includes('数据手册'), `力矩字段确认来源写入『${m.confirmedBy}』`);

  // 无 kbMatch 时不应凭空校准
  const noKb = calibrateFromKnowledgeBase(physics, null as any);
  assert(noKb.report.fields.length === 0, '无机型匹配时字段为空（不伪造校准）');
}

console.log(`\n结果: ${passed} 过 / ${failed} 败`);
if (failed > 0) process.exit(1);

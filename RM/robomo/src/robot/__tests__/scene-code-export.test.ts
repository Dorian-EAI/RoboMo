// 场景代码化导出测试：scene-code-export.ts
import { buildSceneCodeHtml } from '../scene-code-export';
import { createDefaultTimeline } from '../robot-timeline';
import type { RobotConfig } from '../../store';
import type { SceneObject } from '../../scene/scene-manager';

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
  ],
  baseHeight: 0.1,
  linkLengths: { shoulder: 0.28, upperarm: 0.26, forearm: 0.24, wrist: 0.12, endeffector: 0.08 },
};

const sceneObjects: SceneObject[] = [
  {
    id: 'o1', name: '桌子', type: 'box',
    position: [1, 0.4, 0], rotation: [0, 0, 0], scale: [0.8, 0.8, 0.8],
    material: { color: '#aa7744', roughness: 0.6, metalness: 0.1, opacity: 1, transparent: false },
    visible: true, castShadow: true, receiveShadow: true,
  },
  {
    id: 'o2', name: '隐形体', type: 'sphere',
    position: [0, 1, 0], rotation: [0, 0, 0], scale: [0.5, 0.5, 0.5],
    material: { color: '#ff0000', roughness: 0.5, metalness: 0, opacity: 0.5, transparent: true },
    visible: false, castShadow: false, receiveShadow: false, // 应被过滤
  },
];

async function main() {
  console.log('== 1. 生成内容断言 ==');
  const tl = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  tl.duration = 3;
  const t2 = tl.getTracksByType('joint').find(t => t.targetId === 'joint_2')!;
  tl.addKeyframe(t2.id, 0, 0);
  tl.addKeyframe(t2.id, 3, 30);
  const html = buildSceneCodeHtml({ robot, sceneObjects, timeline: tl });

  assert(html.includes('importmap') && html.includes('three@0.170.0'), 'importmap + three CDN');
  assert(html.includes('"joint_1","joint_2"'), '机器人关节数据内嵌');
  assert(html.includes('"shoulder":0.28'), '连杆长度参数内嵌');
  assert(html.includes('"targetId": "joint_2"'), '关节轨道数据内嵌');
  assert(!html.includes('隐形体'), '不可见物体被过滤');
  assert(html.includes('function forwardKinematics'), 'FK 函数生成');
  assert(html.includes('function applyEasing'), 'easing 函数生成');
  assert(html.includes('function sampleJointState'), '采样函数生成');
  assert(html.includes('updateSkeleton'), '骨骼更新逻辑');
  assert(html.includes("code === 'Space'"), '空格播放控制');
  assert(html.includes('requestAnimationFrame'), '播放循环');
  assert(html.includes('DURATION = 3'), '时长数据');

  console.log('== 2. 抽出 module script 做语法校验 ==');
  const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert(!!m, 'module script 块存在');
  if (m) {
    const { writeFileSync } = await import('fs');
    const { execFileSync } = await import('child_process');
    const tmp = '/tmp/scene-code-gen-check.mjs';
    writeFileSync(tmp, m[1]);
    try {
      execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
      assert(true, '生成 JS 语法合法（node --check 通过）');
    } catch (e: any) {
      assert(false, '生成 JS 语法合法：' + String(e.stderr || e.message).slice(0, 160));
    }
  }

  console.log('== 3. 空时间线/空场景鲁棒性 ==');
  const tl2 = createDefaultTimeline(robot.joints.map(j => j.key), robot.id);
  const html2 = buildSceneCodeHtml({ robot, sceneObjects: [], timeline: tl2 });
  assert(html2.includes('"kfs": []'), '无关键帧轨道输出空 kfs');
  assert(html2.includes('SCENE_OBJECTS = []'), '空场景输出空数组');
  assert(html2.includes('PlaneGeometry(20, 20)'), '无 plane 物体时补地面');

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });

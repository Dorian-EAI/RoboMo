/**
 * P0-2 审计回归：缺失物理字段不得冒充动力学级数据。
 *
 * 五类对照输入：正常 / 缺惯量 / 缺速度上限 / 零质量 / 非法惯量。
 * 判定链改动前的全量基线在 research/rea/physics-missing-baseline.json，
 * 改后 diff 只应出现「缺惯量、非法惯量」两处 level 3→2。
 */
import { createDefaultPhysicsIR, evaluatePhysicsLevel, type PhysicsIR } from '../physics-ir';
import { runQualityControl } from '../quality-control';
import { createDefaultTimeline } from '../robot-timeline';
import { exportAgentSceneSpec } from '../agent-scenespec';
import { buildMJCF } from '../mjcf-export';
import { buildSDF } from '../sdf-export';
import { runPhysicsCompletion } from '../physics-completion';
import * as THREE from 'three';
import type { RobotConfig } from '../../store';
import type { SceneObject } from '../../scene/scene-manager';

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

const I = { ixx: 0.01, ixy: 0, ixz: 0, iyy: 0.01, iyz: 0, izz: 0.01 };
const BAD_I = { ixx: -0.01, ixy: 0, ixz: 0, iyy: 0.01, iyz: 0, izz: 0.01 };

function link(mass: number, inertia: any, missingFields?: string[], source = 'measured') {
  return {
    id: 'link_1', name: 'link_1',
    mass: { value: mass, source },
    centerOfMass: { value: [0, 0, 0], source },
    inertia: { value: inertia, source },
    colliders: [],
    material: { value: 'steel', source: 'manual' },
    missingFields,
  } as PhysicsIR['links'][string];
}

function joint(extra: Record<string, unknown> = {}) {
  return {
    id: 'joint_1', name: 'joint_1',
    position: { value: 0, source: 'default' },
    velocity: { value: 0, source: 'default' },
    lowerLimit: { value: -1, source: 'urdf' },
    upperLimit: { value: 1, source: 'urdf' },
    torqueLimit: { value: 10, source: 'urdf' },
    ...extra,
  } as PhysicsIR['joints'][string];
}

const exportRobot = {
  id: 'p02_robot', name: 'P02', type: 'arm',
  joints: [{ key: 'joint_1', name: 'j1', type: 'revolute', lower: -90, upper: 90 }],
  baseHeight: 0.1,
  linkLengths: { shoulder: 0.28, upperarm: 0.26, forearm: 0.24, wrist: 0.12, endeffector: 0.08 },
} as unknown as RobotConfig;

function finalize(physics: PhysicsIR): PhysicsIR {
  physics.level = evaluatePhysicsLevel(physics);
  return physics;
}

function fixture(name: string): PhysicsIR {
  const base = createDefaultPhysicsIR();
  switch (name) {
    case 'normal':
      return finalize({ ...base, links: { link_1: link(1, I) }, joints: { joint_1: joint() } });
    case 'missing_inertia':
      return finalize({
        ...base,
        links: { link_1: link(0, { ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, ['mass', 'inertia'], 'default') },
        joints: { joint_1: joint() },
      });
    case 'missing_velocity_limit':
      return finalize({
        ...base,
        links: { link_1: link(1, I) },
        joints: { joint_1: joint({ velocityLimit: undefined, missingFields: ['velocityLimit'] }) },
      });
    case 'zero_mass':
      return finalize({ ...base, links: { link_1: link(0, I, undefined, 'manual') }, joints: { joint_1: joint() } });
    case 'invalid_inertia':
      return finalize({ ...base, links: { link_1: link(1, BAD_I) }, joints: { joint_1: joint() } });
    default:
      throw new Error('未知用例 ' + name);
  }
}

console.log('[1] 五类对照输入的物理等级');
{
  const expected = {
    normal: 3,
    missing_inertia: 2,
    missing_velocity_limit: 3,
    zero_mass: 3,
    invalid_inertia: 2,
  };
  for (const [name, level] of Object.entries(expected)) {
    assert(evaluatePhysicsLevel(fixture(name)) === level, `${name} → Level ${level}`);
  }
  // 真实零质量 ≠ 缺失：缺速度上限也不该连累动力学级
  assert(evaluatePhysicsLevel(fixture('zero_mass')) !== evaluatePhysicsLevel(fixture('missing_inertia')),
    '真实零质量与显式缺失被区分');
  const calibratedButMissing = {
    ...fixture('missing_inertia'),
    calibration: {
      calibrated: true,
      calibrationDate: '2026-11-25T00:00:00.000Z',
      method: 'urdf-import',
      accuracy: 0.95,
    },
  };
  assert(evaluatePhysicsLevel(calibratedButMissing) === 2,
    '校准标记不能把缺失惯量的资产继续提升到 L5');
}

console.log('[2] 等级变化真的改变 QC 门控');
{
  const robot = {
    id: 'r', name: 'T', type: 'arm',
    joints: [{ key: 'joint_1', name: 'j1', type: 'revolute', lower: -90, upper: 90 }],
    baseHeight: 0.1,
    linkLengths: { shoulder: 0.28, upperarm: 0.26, forearm: 0.24, wrist: 0.12, endeffector: 0.08 },
  } as unknown as RobotConfig;
  const timeline = createDefaultTimeline(['joint_1'], 'r');
  const countSkipped = (physics: PhysicsIR) => runQualityControl({
    robot, timeline, physics, options: { levels: ['physics'] },
  }).issues.filter(issue => issue.severity === 'skipped' && issue.requiredPhysicsLevel === 3).length;

  assert(countSkipped(fixture('missing_inertia')) === 8, '缺惯量：8 项物理质检按 L3 未达标跳过');
  // 门控跳过 ID 为 skip-physics-*；正常资产的 phy-*-skip 是结构性跳过，不能混算。
  const gatedCount = (physics: PhysicsIR) => runQualityControl({
    robot, timeline, physics, options: { levels: ['physics'] },
  }).issues.filter(issue => issue.id.startsWith('skip-physics-')).length;
  assert(gatedCount(fixture('missing_inertia')) === 8, '缺惯量：8 项物理质检被 L3 门控跳过');
  assert(gatedCount(fixture('normal')) === 0, '正常资产：物理质检实际运行，不再在假数据上空转');
}

console.log('[3] 缺失标记与来源在序列化往返后保留');
{
  for (const name of ['normal', 'missing_inertia', 'missing_velocity_limit', 'zero_mass', 'invalid_inertia']) {
    const original = fixture(name);
    const roundtrip = JSON.parse(JSON.stringify(original)) as PhysicsIR;
    assert(JSON.stringify(roundtrip) === JSON.stringify(original), `${name} JSON 往返逐字节一致`);
  }
  const physics = fixture('missing_inertia');
  assert(physics.links.link_1.missingFields?.join(',') === 'mass,inertia',
    'link 的 missingFields 可定位到原字段');
  assert(physics.joints.joint_1.missingFields === undefined &&
    fixture('missing_velocity_limit').joints.joint_1.missingFields?.[0] === 'velocityLimit',
    'joint 的 missingFields 按具体字段记录');
}


console.log('[4] SceneSpec 导出后仍能定位到原缺失字段');
{
  const physics = fixture('missing_inertia');
  const source = {
    schema_version: '1.0.0' as const,
    asset: { asset_id: 'p02', name: 'P02', source_uri: 'test://p02', mesh_uris: [] },
    rig: {
      coordinate_system: 'ros_rep_103_x_forward_y_left_z_up',
      root_link_names: ['link_1'],
      links: [{ name: 'link_1', visuals: [], collisions: [] }],
      joints: [],
    },
    intent: {},
    motion: { duration_seconds: 1, kind: 'static' },
    shot: { duration_seconds: 1 },
    fps: 24,
    duration_seconds: 1,
    metadata: {},
  };
  const tl = createDefaultTimeline([], 'p02');
  const cam = {
    position: [1, 1, 1] as [number, number, number],
    target: [0, 0, 0] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    fov: 40,
  };
  const exported = exportAgentSceneSpec(source, tl, {}, cam, {
    physics_ir: physics, environment_preset: 'minimal-white', scene_objects: [], effects: [],
  });
  const carried = (exported.metadata.robomo_web as any)?.physics_ir as PhysicsIR;
  assert(carried?.links.link_1.missingFields?.join(',') === 'mass,inertia',
    'SceneSpec.metadata.robomo_web.physics_ir 保留 link 缺失标记');
  assert(carried?.links.link_1.mass.source === 'default' && carried.level === 2,
    '来源与降级后的等级一起写入交换表示');
}

console.log('[5] MJCF/SDF 对缺失与非法动力学字段 fail-closed');
{
  const build = (physics: PhysicsIR) => [
    () => buildMJCF({ robot: exportRobot, physics, sceneObjects: [] }),
    () => buildSDF({ robot: exportRobot, physics, sceneObjects: [] }),
  ];
  const rejected = (physics: PhysicsIR, pattern: RegExp, label: string) => {
    for (const exportFn of build(physics)) {
      let message = '';
      try { exportFn(); } catch (err) { message = String(err); }
      assert(pattern.test(message), `${label}: ${message || '未拒绝'}`);
    }
  };

  const normal = build(fixture('normal'));
  assert(normal.every(exportFn => exportFn().includes('<inertial')), '正常动力学在 MJCF/SDF 均写 inertial');
  rejected(fixture('missing_inertia'), /缺少可用质量|缺少可用惯量/, '显式缺失质量/惯量');
  rejected({
    ...fixture('normal'),
    links: { link_1: link(1, I, ['centerOfMass']) },
  }, /缺少可用质心/, '显式缺失质心');
  rejected(fixture('invalid_inertia'), /惯量不是正定有限张量/, '负对角惯量');
  rejected({
    ...fixture('normal'),
    links: { link_1: link(1, { ...I, ixx: Number.POSITIVE_INFINITY }) },
  }, /惯量不是正定有限张量/, '非有限惯量');
  rejected(fixture('zero_mass'), /质量必须为有限正数/, '真实零质量不能冒充可编译动力学');

  const optionalFixed = fixture('normal');
  optionalFixed.links.base = { ...link(0, I, ['mass', 'inertia'], 'default'), id: 'base', name: 'base' };
  assert(build(optionalFixed).every(exportFn => exportFn().includes('固定体不写 inertial')),
    '固定体缺动力学时显式注释而不是静默省略');
  optionalFixed.links.base = { ...link(1, BAD_I), id: 'base', name: 'base' };
  rejected(optionalFixed, /惯量不是正定有限张量/, '固定体非法惯量也不能静默降级');

  const dynamicObject: SceneObject = {
    id: 'cube', name: 'dynamic cube', type: 'box', position: [0, 1, 0], rotation: [0, 0, 0],
    scale: [0.1, 0.1, 0.1], material: { color: '#fff', roughness: 0.5, metalness: 0, opacity: 1, transparent: false },
    visible: true, castShadow: true, receiveShadow: true,
  };
  const withObject = (mass: number | undefined, isStatic = false) => {
    const physics = fixture('normal');
    physics.objects = {
      cube: {
        mass: { value: mass as number, source: 'default' }, colliders: [],
        material: { value: 'steel', source: 'default' }, isStatic,
      },
    };
    return physics;
  };
  const objectBuild = (physics: PhysicsIR) => [
    () => buildMJCF({ robot: exportRobot, physics, sceneObjects: [dynamicObject] }),
    () => buildSDF({ robot: exportRobot, physics, sceneObjects: [dynamicObject] }),
  ];
  const validObject = objectBuild(withObject(2));
  assert(validObject[0]().includes('mass="2"') && validObject[1]().includes('<mass>2</mass>'),
    '动态场景物体质量进入 MJCF/SDF 惯性');
  for (const [mass, label, pattern] of [
    [undefined, '动态场景物体缺质量', /缺少可用质量/],
    [0, '动态场景物体零质量', /质量必须为有限正数/],
    [Number.NaN, '动态场景物体非有限质量', /质量必须为有限正数/],
  ] as const) {
    for (const exportFn of objectBuild(withObject(mass))) {
      let message = '';
      try { exportFn(); } catch (err) { message = String(err); }
      assert(pattern.test(message), `${label}: ${message || '未拒绝'}`);
    }
  }
  assert(objectBuild(withObject(undefined, true)).every(exportFn => exportFn().length > 0),
    '静态场景物体不要求质量');
}

console.log('[6] 物理补全逐字段识别 missingFields 且不覆盖可用值');
{
  const collider = {
    id: 'box', shape: 'box' as const, position: [0, 0, 0] as [number, number, number],
    rotation: [0, 0, 0, 1] as [number, number, number, number],
    size: [0.1, 0.2, 0.3] as [number, number, number], source: 'estimated' as const,
  };
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.3));
  const mixed = fixture('normal');
  mixed.links.link_1.mass = { value: 2, source: 'measured' };
  mixed.links.link_1.centerOfMass = { value: [0.01, 0.02, 0.03], source: 'measured' };
  mixed.links.link_1.inertia = { value: { ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, source: 'default' };
  mixed.links.link_1.colliders = [collider];
  mixed.links.link_1.missingFields = ['inertia', 'custom'];
  const mixedResult = runPhysicsCompletion(mixed, { link_1: mesh });
  assert(mixedResult.success && mixedResult.physics.links.link_1.mass.value === 2,
    '质量已实测时补全仍成功且质量不被覆盖');
  assert(JSON.stringify(mixedResult.physics.links.link_1.centerOfMass.value) === '[0.01,0.02,0.03]',
    '质心已实测时不被覆盖');
  assert(mixedResult.physics.links.link_1.inertia.value.ixx > 0
    && mixedResult.physics.links.link_1.inertia.value.iyy > 0
    && mixedResult.physics.links.link_1.inertia.value.izz > 0,
    '仅缺惯量时补出正定张量');
  assert(mixedResult.physics.links.link_1.missingFields?.join(',') === 'custom',
    '只清除已补字段，保留无关缺失标记');

  const allMissing = fixture('missing_inertia');
  allMissing.links.link_1.colliders = [collider];
  const filled = runPhysicsCompletion(allMissing, { link_1: mesh });
  assert(filled.success && filled.physics.links.link_1.mass.value > 0
    && filled.physics.links.link_1.inertia.value.ixx > 0,
    '质量与惯量都缺失时可同时补齐');
  assert(filled.physics.links.link_1.missingFields === undefined,
    '全部动力学字段补齐后移除 missingFields');

  const noGeometry = fixture('normal');
  noGeometry.links.link_1.inertia = { value: { ixx: 0, ixy: 0, ixz: 0, iyy: 0, iyz: 0, izz: 0 }, source: 'default' };
  noGeometry.links.link_1.missingFields = ['inertia'];
  const unresolved = runPhysicsCompletion(noGeometry, {});
  assert(!unresolved.success && unresolved.physics.links.link_1.missingFields?.includes('inertia') === true,
    '无几何可推断时保持缺失并返回未改变');
  assert(unresolved.warnings.some(warning => warning.includes('保持缺失')),
    '无法补齐时给出可定位警告');
}

console.log(`\n${passed}/${passed + failed} 通过`);
if (failed > 0) process.exit(1);

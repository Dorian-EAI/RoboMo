import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHash } from 'node:crypto';
import {
  createGLBVisualObject,
  disposeGLBVisualSources,
  loadGLBVisualSources,
} from '../glb-visual-source';
import { buildURDFRobot } from '../urdf-loader';
import { importAgentSceneSpec } from '../agent-scenespec';
import { validateSelfContainedGLB } from '../../room/glb-validation';
import type { URDFRobot } from '../urdf-loader';

let passed = 0;
function check(condition: unknown, message: string): void {
  assert.ok(condition, message);
  passed++;
}

function buildGLB(json: unknown, bin = new Uint8Array()): ArrayBuffer {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.length / 4) * 4;
  const binLength = Math.ceil(bin.length / 4) * 4;
  const buffer = new ArrayBuffer(12 + 8 + jsonLength + (binLength ? 8 + binLength : 0));
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, buffer.byteLength, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  const jsonPadding = new Uint8Array(jsonLength - text.length).fill(0x20);
  new Uint8Array(buffer, 20, jsonLength).set(text);
  new Uint8Array(buffer, 20 + text.length, jsonPadding.length).set(jsonPadding);
  if (binLength) {
    view.setUint32(20 + jsonLength, binLength, true);
    view.setUint32(24 + jsonLength, 0x004e4942, true);
    new Uint8Array(buffer, 28 + jsonLength, binLength).set(bin);
  }
  return buffer;
}

const positions = new Float32Array([
  0, 0, 0, 1, 0, 0, 0, 1, 0,
  0, 0, 1, 1, 0, 1, 0, 1, 1,
]);
const bin = new Uint8Array(positions.buffer);
const fixtureJson = {
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [
    { name: 'root', translation: [2, 3, 4], children: [1] },
    {
      name: 'visual', translation: [0.5, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
      scale: [2, 3, 4], mesh: 0, children: [2],
    },
    { name: 'child', translation: [0, 1, 0], mesh: 1 },
  ],
  meshes: [
    { name: 'multi', primitives: [{ attributes: { POSITION: 0 }, material: 0 }, { attributes: { POSITION: 1 }, material: 1 }] },
    { name: 'child-mesh', primitives: [{ attributes: { POSITION: 0 }, material: 0 }] },
  ],
  materials: [
    { name: 'red', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0.8, roughnessFactor: 0.2 } },
    { name: 'blue', pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1], metallicFactor: 0.1, roughnessFactor: 0.9 } },
  ],
  buffers: [{ byteLength: bin.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
    { buffer: 0, byteOffset: 36, byteLength: 36, target: 34962 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
    { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 1], max: [1, 1, 1] },
  ],
};
const bytes = buildGLB(fixtureJson, bin);
const hash = createHash('sha256').update(new Uint8Array(bytes)).digest('hex');
const file = new File([bytes], 'fixture.glb');

function robot(sourceSha256 = hash, nodeName = 'visual'): URDFRobot {
  return {
    name: 'fixture', rootLink: 'base', materials: new Map(), joints: new Map(),
    links: new Map([['base', {
      name: 'base', collisions: [],
      visuals: [{
        geometry: {
          type: 'mesh', filename: 'fixture.glb', scale: [1, 1, 1],
          glb_node: nodeName, glb_source_sha256: sourceSha256,
        },
      }],
    }]]),
  };
}

console.log('[1] 真实 GLTFLoader 解析、多 primitive 与节点子树');
{
  const sources = await loadGLBVisualSources(robot(), new Map([['fixture.glb', file]]));
  check(sources.size === 1, '一个源文件只解析一次');
  const source = sources.get('fixture.glb')!;
  check(source.sourceSha256 === hash, '真实字节 SHA-256 与 Node crypto 一致');
  const visual = createGLBVisualObject(source, 'visual');
  const meshes: THREE.Mesh[] = [];
  visual.traverse(object => { if (object instanceof THREE.Mesh) meshes.push(object); });
  check(meshes.length === 3, '多 primitive 与子节点网格全部保留');
  check(new Set(meshes.map(mesh => mesh.material)).size === 2, '两种 glTF 材质保留');
  const materials = meshes.map(mesh => mesh.material as THREE.MeshStandardMaterial);
  check(materials.some(material => material.metalness === 0.8 && material.roughness === 0.2), '金属度/粗糙度保留');
  check(meshes.every(mesh => mesh.castShadow && mesh.receiveShadow), '克隆网格继承渲染标志');
  visual.updateMatrixWorld(true);
  const point = new THREE.Vector3(1, 1, 1).applyMatrix4(meshes[2].matrixWorld);
  const expected = new THREE.Vector3(1, 1, 1)
    .applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(0, 1, 0), new THREE.Quaternion(),
      new THREE.Vector3(1, 1, 1),
    ))
    .applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(0.5, 0, 0),
      new THREE.Quaternion(0, 0, Math.SQRT1_2, Math.SQRT1_2),
      new THREE.Vector3(2, 3, 4),
    ))
    .applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  check(point.distanceTo(expected) < 1e-6, `嵌套旋转/非均匀缩放/子节点矩阵一致（actual=${point.toArray()} expected=${expected.toArray()}）`);
  const rig = buildURDFRobot(robot(), new Map(), sources);
  check(rig.root.children[0].children[0].userData.robomo_glb_node === 'visual', 'URDF 构建使用指定 GLB 节点而非占位盒');
  disposeGLBVisualSources(sources);
  check(sources.size === 0, '释放后注册表清空');

  const linkedBytes = buildGLB({
    ...fixtureJson,
    nodes: fixtureJson.nodes.map((node, index) => index === 0 ? { ...node, name: 'link__base' } : node),
  }, bin);
  const linkedHash = createHash('sha256').update(new Uint8Array(linkedBytes)).digest('hex');
  const linkedSources = await loadGLBVisualSources(robot(linkedHash), new Map([
    ['fixture.glb', new File([linkedBytes], 'fixture.glb')],
  ]));
  const linkedSource = linkedSources.get('fixture.glb')!;
  check(linkedSource.links.get('base') === linkedSource.nodes.get('link__base'), '原始 link 节点身份进入注册表');
  const linkedVisual = createGLBVisualObject(linkedSource, 'visual', [1, 1, 1], 'base');
  const linkedMeshes: THREE.Mesh[] = [];
  linkedVisual.traverse(object => { if (object instanceof THREE.Mesh) linkedMeshes.push(object); });
  linkedVisual.updateMatrixWorld(true);
  const linkedPoint = new THREE.Vector3(1, 1, 1).applyMatrix4(linkedMeshes[2].matrixWorld);
  const linkedExpected = new THREE.Vector3(1, 1, 1)
    .applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(0, 1, 0), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1),
    ))
    .applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(0.5, 0, 0),
      new THREE.Quaternion(0, 0, Math.SQRT1_2, Math.SQRT1_2),
      new THREE.Vector3(2, 3, 4),
    ))
    .applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  check(linkedPoint.distanceTo(linkedExpected) < 1e-6, '视觉按 link 相对位姿组合 URDF→Three 坐标转换，不重复叠加资产根平移');
  const originRobot = robot(linkedHash);
  originRobot.links.get('base')!.visuals[0].origin = { xyz: [0.2, 0.3, 0.4], rpy: [0, 0, 0] };
  const originRig = buildURDFRobot(originRobot, new Map(), linkedSources);
  const originWrapper = originRig.linkMeshes.get('base')!.children[0];
  check(
    originWrapper.position.distanceTo(new THREE.Vector3(0.7, 0.4, -0.3)) < 1e-6,
    `visual origin 与 GLB 相对位姿组合，不覆盖已有平移（actual=${originWrapper.position.toArray()}）`,
  );
  disposeGLBVisualSources(linkedSources);
}

console.log('[2] SceneSpec 节点标识传播');
{
  const spec = {
    schema_version: '1.0.0', asset: { asset_id: 'a', name: 'a', source_uri: 'fixture.glb', source_sha256: hash, mesh_uris: ['fixture.glb'] },
    rig: {
      coordinate_system: 'ros_rep_103_x_forward_y_left_z_up', root_link_names: ['base'],
      links: [{ name: 'base', collisions: [], visuals: [{
        kind: 'mesh', name: 'glb:visual#0', origin: { xyz_m: [0, 0, 0], rpy_rad: [0, 0, 0] },
        mesh_uri: 'fixture.glb', mesh_scale: [1, 1, 1],
      }] }], joints: [],
    },
    intent: {}, motion: { duration_seconds: 1, kind: 'static' }, shot: { duration_seconds: 1 },
    fps: 24, duration_seconds: 1, metadata: {},
  };
  const loaded = importAgentSceneSpec(spec);
  const geometry = loaded.urdf.links.get('base')!.visuals[0].geometry;
  check(geometry.type === 'mesh' && geometry.glb_node === 'visual' && geometry.glb_source_sha256 === hash,
    'glb:<node>#idx 与源哈希传入 URDF 几何');
  let malformed = '';
  try { importAgentSceneSpec({ ...spec, rig: { ...spec.rig, links: [{ ...spec.rig.links[0], visuals: [{ ...spec.rig.links[0].visuals[0], name: 'glb:visual#x' }] }] } }); } catch (error) { malformed = (error as Error).message; }
  check(malformed.includes('节点标识'), '畸形节点标识 fail-closed');
  let missingHash = '';
  try { importAgentSceneSpec({ ...spec, asset: { ...spec.asset, source_sha256: undefined } }); } catch (error) { missingHash = (error as Error).message; }
  check(missingHash.includes('SHA-256'), 'GLB 视觉不能无源哈希导入');
}

console.log('[3] 缺源、坏哈希、缺节点与外部依赖拒绝');
{
  let missing = '';
  try { await loadGLBVisualSources(robot()); } catch (error) { missing = (error as Error).message; }
  check(missing.includes('缺少'), '缺少所选 GLB 文件时拒绝');
  let badHash = '';
  try { await loadGLBVisualSources(robot('0'.repeat(64)), new Map([['fixture.glb', file]])); } catch (error) { badHash = (error as Error).message; }
  check(badHash.includes('SHA-256'), '源字节哈希不符时拒绝');
  let badNode = '';
  try { await loadGLBVisualSources(robot(hash, 'absent'), new Map([['fixture.glb', file]])); } catch (error) { badNode = (error as Error).message; }
  check(badNode.includes('找不到视觉节点'), '缺节点时拒绝');
  const empty = buildGLB({ ...fixtureJson, nodes: [{ name: 'empty', translation: [0, 0, 0] }], scenes: [{ nodes: [0] }] }, bin);
  const emptyHash = createHash('sha256').update(new Uint8Array(empty)).digest('hex');
  let emptyError = '';
  try { await loadGLBVisualSources(robot(emptyHash, 'empty'), new Map([['fixture.glb', new File([empty], 'fixture.glb')]])); } catch (error) { emptyError = (error as Error).message; }
  check(emptyError.includes('没有可渲染 mesh'), '空视觉节点不能静默显示为空');
  const external = buildGLB({ ...fixtureJson, images: [{ uri: 'https://example.invalid/texture.png' }] }, bin);
  const externalHash = createHash('sha256').update(new Uint8Array(external)).digest('hex');
  let externalError = '';
  try { await loadGLBVisualSources(robot(externalHash), new Map([['fixture.glb', new File([external], 'fixture.glb')]])); } catch (error) { externalError = (error as Error).message; }
  check(externalError.includes('外部 image'), '外部 image 不进入 GLTFLoader 网络路径');
  const duplicate = buildGLB({ ...fixtureJson, nodes: [...fixtureJson.nodes, { name: 'visual', mesh: 0 }] }, bin);
  const duplicateHash = createHash('sha256').update(new Uint8Array(duplicate)).digest('hex');
  let duplicateError = '';
  try { await loadGLBVisualSources(robot(duplicateHash), new Map([['fixture.glb', new File([duplicate], 'fixture.glb')]])); } catch (error) { duplicateError = (error as Error).message; }
  check(duplicateError.includes('节点名重复'), '重复节点名不能靠加载器后缀消歧');
  let placeholder = '';
  try { buildURDFRobot(robot()); } catch (error) { placeholder = (error as Error).message; }
  check(placeholder.includes('未加载'), '显式 GLB 视觉静默回退占位盒');
  const unnamed = buildGLB({
    ...fixtureJson,
    nodes: fixtureJson.nodes.map((node, index) => index === 1 ? { ...node, name: undefined } : node),
  }, bin);
  const unnamedHash = createHash('sha256').update(new Uint8Array(unnamed)).digest('hex');
  const unnamedSources = await loadGLBVisualSources(robot(unnamedHash, 'node_1'), new Map([
    ['fixture.glb', new File([unnamed], 'fixture.glb')],
  ]));
  const unnamedVisual = createGLBVisualObject(unnamedSources.get('fixture.glb')!, 'node_1');
  let unnamedMeshes = 0;
  unnamedVisual.traverse(object => { if (object instanceof THREE.Mesh) unnamedMeshes++; });
  check(unnamedMeshes === 3, '未命名节点使用与提取器一致的 node_<index> 标识');
  disposeGLBVisualSources(unnamedSources);
}

console.log('[4] 严格 glTF 场景图与几何语义拒绝');
{
  function fixtureFile(mutate: (json: any) => void): { file: File; hash: string } {
    const json = JSON.parse(JSON.stringify(fixtureJson));
    mutate(json);
    const bytes = buildGLB(json, bin);
    return {
      file: new File([bytes], 'fixture.glb'),
      hash: createHash('sha256').update(new Uint8Array(bytes)).digest('hex'),
    };
  }

  const cases: Array<{ name: string; mutate: (json: any) => void; pattern: RegExp }> = [
    {
      name: '非法 accessor.componentType',
      mutate: json => { json.accessors[0].componentType = 1234; },
      pattern: /accessor\.componentType 无效/,
    },
    {
      name: '越界 bufferView',
      mutate: json => { json.bufferViews[0].byteLength = 999; },
      pattern: /bufferView 超出范围/,
    },
    {
      name: '非法 primitive.material 引用',
      mutate: json => { json.meshes[0].primitives[0].material = 99; },
      pattern: /primitive\.material 引用无效/,
    },
    {
      name: '非法 texture.source 引用',
      mutate: json => { json.textures = [{ source: 0 }]; },
      pattern: /textures\[0\]\.source 引用无效/,
    },
    {
      name: '外部 buffer',
      mutate: json => { json.buffers[0].uri = 'https://example.invalid/mesh.bin'; },
      pattern: /外部 buffer/,
    },
    {
      name: '节点环',
      mutate: json => {
        json.nodes.push(
          { name: 'cycle_a', children: [4] },
          { name: 'cycle_b', children: [3] },
        );
      },
      pattern: /节点图含环/,
    },
    {
      name: '节点多父',
      mutate: json => {
        json.nodes.push({ name: 'other_root', children: [1] });
        json.scenes[0].nodes = [0, 3];
      },
      pattern: /多个父节点/,
    },
    {
      name: 'secret 字段',
      mutate: json => { json.nodes[0].extras = { apiKey: 'secret' }; },
      pattern: /禁止的密钥/,
    },
  ];
  for (const testCase of cases) {
    const fixture = fixtureFile(testCase.mutate);
    let message = '';
    try {
      await loadGLBVisualSources(robot(fixture.hash), new Map([['fixture.glb', fixture.file]]));
    } catch (error) {
      message = (error as Error).message;
    }
    check(testCase.pattern.test(message), `${testCase.name} 在 GLTFLoader 前 fail-closed（actual=${message}）`);
  }

  const unreachable = fixtureFile(json => {
    json.nodes.push({ name: 'hidden', mesh: 0 });
  });
  let unreachableMessage = '';
  try {
    await loadGLBVisualSources(robot(unreachable.hash, 'hidden'), new Map([['fixture.glb', unreachable.file]]));
  } catch (error) {
    unreachableMessage = (error as Error).message;
  }
  check(unreachableMessage.includes('找不到视觉节点'), '引用默认场景不可达节点时拒绝');

  const collision = fixtureFile(json => {
    json.nodes[1].name = undefined;
    json.nodes.push({ name: 'node_1', mesh: 0 });
  });
  let collisionMessage = '';
  try {
    await loadGLBVisualSources(robot(collision.hash), new Map([['fixture.glb', collision.file]]));
  } catch (error) {
    collisionMessage = (error as Error).message;
  }
  check(collisionMessage.includes('节点名重复'), '未生成名与显式 node_<index> 冲突时拒绝');

  const custom = fixtureFile(json => {
    json.meshes[0].primitives[0].attributes._CUSTOM = 2;
    json.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 });
    json.accessors.push({
      bufferView: 2, componentType: 5126, count: 3, type: 'VEC3',
      min: [0, 0, 0], max: [1, 1, 0],
    });
  });
  const customSources = await loadGLBVisualSources(robot(custom.hash), new Map([['fixture.glb', custom.file]]));
  const customVisual = createGLBVisualObject(customSources.get('fixture.glb')!, 'visual');
  let customMeshes = 0;
  customVisual.traverse(object => { if (object instanceof THREE.Mesh) customMeshes++; });
  check(customMeshes === 3, '合法自定义属性不被严格语义门禁误拒');
  disposeGLBVisualSources(customSources);

  const deepNodeCount = 20_000;
  const deepNodes = Array.from({ length: deepNodeCount }, (_, index) => ({
    name: index === deepNodeCount - 1 ? 'deep_visual' : `deep_${index}`,
    ...(index < deepNodeCount - 1 ? { children: [index + 1] } : { mesh: 0 }),
  }));
  const deepBytes = buildGLB({
    ...fixtureJson,
    nodes: deepNodes,
    scenes: [{ nodes: [0] }],
  }, bin);
  let deepError = '';
  try {
    const validated = validateSelfContainedGLB(deepBytes);
    check(validated.reachableNodeIndices.size === deepNodeCount, '深节点图完整可达');
  } catch (error) {
    deepError = (error as Error).message;
  }
  check(deepError === '', `深节点图使用迭代遍历，不触发调用栈溢出（actual=${deepError}）`);
}

console.log(`glb-visual-source 回归通过（${passed} 项断言）`);

import { parseGLB, type ParsedGLB } from './glb';
import { validateGltfGeometry } from './gltf-geometry';

export interface ValidatedGLTF {
  asset: { version: string };
  scene?: number;
  scenes: Array<{ nodes: number[] }>;
  nodes: Array<{ name?: string; mesh?: number; children?: number[] }>;
  meshes: unknown[];
  [key: string]: unknown;
}

export interface ValidatedGLB extends ParsedGLB {
  gltf: ValidatedGLTF;
  nodeIndicesByName: ReadonlyMap<string, number>;
  reachableNodeIndices: ReadonlySet<number>;
}

function fail(message: string): never {
  throw new Error(message);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasForbiddenSecrets(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasForbiddenSecrets);
  if (!record(value)) {
    return typeof value === 'string'
      && /(x-amz-signature|x-goog-signature|[?&](sig|signature|token)=)/i.test(value);
  }
  const forbidden = /^(apikey|password|authorization|token|accesstoken|refreshtoken|secret|clientsecret|privatekey|credential|credentials|signedurl|downloadurl|modelurl|awsaccesskeyid|secretaccesskey)$/i;
  return Object.entries(value).some(([key, item]) =>
    forbidden.test(key.replace(/[_-]/g, '')) || hasForbiddenSecrets(item));
}

export function validateSelfContainedGLB(input: ArrayBuffer | Uint8Array): ValidatedGLB {
  const { gltf: rawGltf, binaryByteLength } = parseGLB(input);
  if (hasForbiddenSecrets(rawGltf)) fail('视觉 GLB 含禁止的密钥或签名 URL');
  if (!record(rawGltf.asset) || rawGltf.asset.version !== '2.0') fail('视觉 GLB asset.version 无效');

  const nodes = rawGltf.nodes;
  const meshes = rawGltf.meshes;
  const scenes = rawGltf.scenes;
  if (!Array.isArray(nodes) || nodes.length === 0 || !nodes.every(record)) fail('视觉 GLB 节点无效');
  if (!Array.isArray(meshes) || meshes.length === 0 || !meshes.every(mesh =>
    record(mesh) && Array.isArray(mesh.primitives) && mesh.primitives.length > 0
    && mesh.primitives.every(record))) {
    fail('视觉 GLB mesh 无效');
  }
  if (!Array.isArray(scenes) || scenes.length === 0 || !scenes.every(scene =>
    record(scene) && Array.isArray(scene.nodes) && scene.nodes.length > 0
    && scene.nodes.every(index => Number.isInteger(index) && index >= 0 && index < nodes.length))) {
    fail('视觉 GLB 场景无效');
  }
  const rawSceneIndex = rawGltf.scene === undefined ? 0 : rawGltf.scene;
  if (typeof rawSceneIndex !== 'number' || !Number.isInteger(rawSceneIndex)
    || rawSceneIndex < 0 || rawSceneIndex >= scenes.length) {
    fail('视觉 GLB 默认场景无效');
  }
  const sceneIndex = rawSceneIndex;

  const nodeIndicesByName = new Map<string, number>();
  const parents = new Array<number>(nodes.length).fill(0);
  nodes.forEach((node, index) => {
    if (node.name !== undefined) {
      if (typeof node.name !== 'string' || node.name.trim() === '') fail('视觉 GLB 节点名无效');
      if (nodeIndicesByName.has(node.name)) fail(`视觉 GLB 节点名重复：${node.name}`);
      nodeIndicesByName.set(node.name, index);
    }
    if (node.mesh !== undefined) {
      const meshIndex = node.mesh;
      if (typeof meshIndex !== 'number' || !Number.isInteger(meshIndex)
        || meshIndex < 0 || meshIndex >= meshes.length) {
        fail(`视觉 GLB 节点 mesh 引用无效：${index}`);
      }
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children) || node.children.some(child =>
        !Number.isInteger(child) || child < 0 || child >= nodes.length)) {
        fail(`视觉 GLB 节点 children 引用无效：${index}`);
      }
      for (const child of node.children as number[]) parents[child]++;
    }
  });
  if (parents.some(count => count > 1)) fail('视觉 GLB 节点存在多个父节点');
  const defaultRoots = (scenes[sceneIndex] as Record<string, unknown>).nodes as number[];
  if (defaultRoots.some(index => parents[index] !== 0)) fail('视觉 GLB 默认场景根节点不能同时是子节点');

  const state = new Uint8Array(nodes.length);
  for (let start = 0; start < nodes.length; start++) {
    if (state[start] !== 0) continue;
    state[start] = 1;
    const stack: Array<{ index: number; nextChild: number }> = [{ index: start, nextChild: 0 }];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const children = nodes[frame.index].children as number[] | undefined;
      if (!children || frame.nextChild >= children.length) {
        state[frame.index] = 2;
        stack.pop();
        continue;
      }
      const child = children[frame.nextChild++];
      if (state[child] === 1) fail('视觉 GLB 节点图含环');
      if (state[child] === 0) {
        state[child] = 1;
        stack.push({ index: child, nextChild: 0 });
      }
    }
  }

  const reachableNodeIndices = new Set<number>();
  const pending = [...defaultRoots];
  while (pending.length > 0) {
    const index = pending.pop()!;
    if (reachableNodeIndices.has(index)) continue;
    reachableNodeIndices.add(index);
    const children = nodes[index].children as number[] | undefined;
    if (children) {
      for (const child of children) pending.push(child);
    }
  }
  let hasRenderableMesh = false;
  for (const index of reachableNodeIndices) {
    if (nodes[index].mesh !== undefined) {
      hasRenderableMesh = true;
      break;
    }
  }
  if (!hasRenderableMesh) {
    fail('视觉 GLB 默认场景没有可渲染 mesh');
  }

  validateGltfGeometry(rawGltf, binaryByteLength);
  return {
    gltf: rawGltf as ValidatedGLTF,
    binaryByteLength,
    nodeIndicesByName,
    reachableNodeIndices,
  };
}

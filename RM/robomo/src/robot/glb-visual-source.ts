import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { validateSelfContainedGLB } from '../room/glb-validation';
import { sha256Bytes } from './sha256';
import type { URDFRobot } from './urdf-loader';

export interface GLBVisualSource {
  scene: THREE.Group;
  nodes: Map<string, THREE.Object3D>;
  links: Map<string, THREE.Object3D>;
  sourceSha256: string;
}

export type GLBVisualSourceRegistry = Map<string, GLBVisualSource>;

interface GLBReference {
  filename: string;
  nodeName: string;
  sourceSha256?: string;
}

export function collectGLBVisualReferences(urdf: URDFRobot): GLBReference[] {
  const references: GLBReference[] = [];
  for (const link of urdf.links.values()) {
    for (const visual of link.visuals) {
      const geometry = visual.geometry;
      if (geometry.type === 'mesh' && geometry.glb_node) {
        references.push({
          filename: geometry.filename,
          nodeName: geometry.glb_node,
          sourceSha256: geometry.glb_source_sha256,
        });
      }
    }
  }
  return references;
}

export async function loadGLBVisualSources(
  urdf: URDFRobot,
  files: Map<string, File> = urdf.meshFiles ?? new Map(),
): Promise<GLBVisualSourceRegistry> {
  const references = collectGLBVisualReferences(urdf);
  const byFile = new Map<string, GLBReference[]>();
  for (const reference of references) {
    const list = byFile.get(reference.filename) ?? [];
    list.push(reference);
    byFile.set(reference.filename, list);
  }

  const loader = new GLTFLoader();
  const registry: GLBVisualSourceRegistry = new Map();
  try {
    for (const [filename, fileReferences] of byFile) {
      const file = files.get(filename.split(/[\\/]/).pop()!);
      if (!file) throw new Error(`缺少 SceneSpec GLB 视觉源文件：${filename}`);
      const bytes = await file.arrayBuffer();
      const sourceSha256 = sha256Bytes(new Uint8Array(bytes));
      for (const reference of fileReferences) {
        if (reference.sourceSha256 && reference.sourceSha256 !== sourceSha256) {
          throw new Error(`GLB 视觉源 SHA-256 不匹配：${filename}`);
        }
      }
      const { gltf, reachableNodeIndices } = validateSelfContainedGLB(bytes);
      const named = new Map<string, number>();
      gltf.nodes.forEach((node, index) => {
        const name = node.name || `node_${index}`;
        if (named.has(name)) throw new Error(`GLB 节点名重复，无法唯一定位：${name}`);
        named.set(name, index);
      });
      for (const reference of fileReferences) {
        const index = named.get(reference.nodeName);
        if (index === undefined || !reachableNodeIndices.has(index)) {
          throw new Error(`GLB 中找不到视觉节点：${reference.nodeName}`);
        }
      }
      const result = await loader.parseAsync(bytes, '');
      const nodes = new Map<string, THREE.Object3D>();
      result.scene.traverse(object => {
        const association = result.parser.associations.get(object) as { nodes?: number } | undefined;
        if (!association || !Number.isInteger(association.nodes)) return;
        const index = association.nodes!;
        const name = gltf.nodes?.[index]?.name || `node_${index}`;
        nodes.set(name, object);
      });
      const links = new Map<string, THREE.Object3D>();
      for (const [name, index] of named) {
        if (!name.startsWith('link__')) continue;
        const object = nodes.get(name);
        if (object) links.set(name.slice('link__'.length), object);
      }
      for (const reference of fileReferences) {
        const node = nodes.get(reference.nodeName);
        if (!named.has(reference.nodeName) || !node) {
          throw new Error(`GLB 中找不到视觉节点：${reference.nodeName}`);
        }
        let renderable = false;
        node.traverse(object => { if (object instanceof THREE.Mesh) renderable = true; });
        if (!renderable) throw new Error(`GLB 视觉节点不含可渲染网格：${reference.nodeName}`);
      }
      registry.set(filename, { scene: result.scene, nodes, links, sourceSha256 });
    }
  } catch (error) {
    disposeGLBVisualSources(registry);
    throw error;
  }
  return registry;
}

const GLB_TO_URDF_RENDER = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

export function createGLBVisualObject(
  source: GLBVisualSource,
  nodeName: string,
  scale: [number, number, number] = [1, 1, 1],
  linkName?: string,
): THREE.Object3D {
  const node = source.nodes.get(nodeName);
  if (!node) throw new Error(`GLB 视觉注册表缺少节点：${nodeName}`);
  source.scene.updateMatrixWorld(true);
  const link = linkName ? source.links.get(linkName) : undefined;
  const relative = link
    ? link.matrixWorld.clone().invert().multiply(node.matrixWorld)
    : new THREE.Matrix4();
  const wrapper = new THREE.Group();
  wrapper.name = `glb-visual_${nodeName}`;
  wrapper.userData.robomo_glb_node = nodeName;
  wrapper.userData.robomo_glb_sha256 = source.sourceSha256;
  wrapper.matrix.copy(GLB_TO_URDF_RENDER.clone().multiply(relative)).multiply(
    link
      ? new THREE.Matrix4().makeScale(...scale)
      : new THREE.Matrix4().makeScale(scale[0], scale[2], scale[1]),
  );
  wrapper.matrix.decompose(wrapper.position, wrapper.quaternion, wrapper.scale);
  const clone = node.clone(true);
  if (link) {
    clone.position.set(0, 0, 0);
    clone.quaternion.identity();
    clone.scale.set(1, 1, 1);
  }
  clone.traverse(object => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  wrapper.add(clone);
  return wrapper;
}

export function disposeGLBVisualSources(registry: GLBVisualSourceRegistry): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  for (const source of registry.values()) {
    source.scene.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures.add(value);
        }
      }
    });
  }
  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  geometries.forEach(geometry => geometry.dispose());
  registry.clear();
}

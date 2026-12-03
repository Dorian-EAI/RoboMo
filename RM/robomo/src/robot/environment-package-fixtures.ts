import type { EnvironmentFileBytes, EnvironmentLayout, EnvironmentPackage, Vec3 } from './environment-package';
import { ENVIRONMENT_PACKAGE_SCHEMA, ENVIRONMENT_LAYOUT_SCHEMA } from './environment-package';
import type { RoomInteractionInput } from './room-interaction';
import { cloneRoomInteractionInput, createRoomInteractionFixtures } from './room-interaction-fixtures';

interface FixtureNode {
  name: string;
  translation?: Vec3;
  rotation?: [number, number, number, number];
  scale?: Vec3;
}

function align4(length: number): number { return (length + 3) & ~3; }

export function fixtureGLB(nodes: FixtureNode[]): Uint8Array {
  const positions = new Float32Array([
    -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
    -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5,
    -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5,
    -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5,
    0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5,
    -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7,
    8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15,
    16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23,
  ]);
  const binary = new Uint8Array(positions.byteLength + indices.byteLength);
  binary.set(new Uint8Array(positions.buffer), 0);
  binary.set(new Uint8Array(indices.buffer), positions.byteLength);
  const gltf = {
    asset: { version: '2.0', generator: 'robomo-p1-3-synthetic' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, index) => index), name: 'synthetic_environment' }],
    nodes: nodes.map(node => ({ ...node, mesh: 0 })),
    meshes: [{ name: 'shared_cube', primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [
      { name: 'position', bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { name: 'indices', bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR', min: [0], max: [23] },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength, target: 34963 },
    ],
    buffers: [{ byteLength: binary.byteLength }],
  };
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = align4(json.byteLength);
  const total = 12 + 8 + jsonLength + 8 + binary.byteLength;
  const result = new Uint8Array(total);
  const view = new DataView(result.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  result.set(json, 20);
  result.fill(0x20, 20 + json.byteLength, 20 + jsonLength);
  view.setUint32(20 + jsonLength, binary.byteLength, true);
  view.setUint32(24 + jsonLength, 0x004e4942, true);
  result.set(binary, 28 + jsonLength);
  return result;
}

function visualNodes(revision: number): FixtureNode[] {
  const angle = Math.PI / 8;
  const yaw = Math.sin(angle / 2);
  return [
    { name: 'floor', translation: [0.25, -0.1, 1], scale: [4.5, 0.2, 4] },
    { name: 'back_wall', translation: [0, 1.5, -1.4], scale: [4, 3, 0.2] },
    { name: 'display_column', translation: [-1.2, 0.9, 0.4], scale: [0.7, 1.8, 0.7], rotation: [0, yaw, 0, Math.cos(angle / 2)] },
    { name: 'decorative_panel', translation: [revision === 1 ? 1.2 : 1.7, 1.7, -1.26] as Vec3, scale: [0.8, 0.6, 0.06] as Vec3 },
  ];
}

function colliderNodes(): FixtureNode[] {
  return [
    { name: 'floor', translation: [0.25, -0.1, 1], scale: [4.5, 0.2, 4] },
    { name: 'back_wall', translation: [0, 1.5, -1.4], scale: [4, 3, 0.2] },
    { name: 'display_column', translation: [-1.2, 0.9, 0.4], scale: [0.7, 1.8, 0.7], rotation: [0, Math.sin(Math.PI / 16), 0, Math.cos(Math.PI / 16)] },
  ];
}

async function digest(bytes: EnvironmentFileBytes): Promise<string> {
  const data = bytes instanceof Uint8Array ? bytes.slice() : bytes.slice(0);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
}

export interface EnvironmentFixture {
  environmentPackage: EnvironmentPackage;
  files: Record<string, Uint8Array>;
  layout: EnvironmentLayout;
}

export async function createEnvironmentFixture(revision = 1): Promise<EnvironmentFixture> {
  const visual = fixtureGLB(visualNodes(revision));
  const colliders = fixtureGLB(colliderNodes());
  const environmentPackage: EnvironmentPackage = {
    schema: ENVIRONMENT_PACKAGE_SCHEMA,
    environmentId: 'synthetic-atlas-room',
    revision,
    replacesRevision: revision === 1 ? null : revision - 1,
    source: { provider: 'synthetic', task: 'splats2Mesh-format-fixture', visualOnly: true },
    transform: {
      sourceCoordinateSystem: 'atlas-threejs-rub-v1',
      targetCoordinateSystem: 'robomo-threejs-y-up-v1',
      scale: 1,
      origin: [0, 0, 0],
      quaternion: [0, 0, 0, 1],
      gravity: [0, -9.81, 0],
    },
    visual: { uri: 'visual.glb', sha256: await digest(visual) },
    colliders: { uri: 'colliders.glb', sha256: await digest(colliders) },
  };
  const layout: EnvironmentLayout = {
    schema: ENVIRONMENT_LAYOUT_SCHEMA,
    environmentId: environmentPackage.environmentId,
    revision,
    instances: [
      { id: 'cabinet-target', kind: 'furniture', assetId: 'synthetic-cabinet-v1', assetVersion: 'sha256:synthetic-1', supportId: 'floor', position: [0, 0, 0], yaw: 0 },
      { id: 'cabinet-passive', kind: 'furniture', assetId: 'synthetic-cabinet-v1', assetVersion: 'sha256:synthetic-1', supportId: 'floor', position: [1.4, 0, 0], yaw: 0 },
      { id: 'synthetic-arm', kind: 'robot', assetId: 'synthetic-arm-v1', assetVersion: 'sha256:synthetic-1', supportId: 'floor', position: [0.06, 0, 1.3], yaw: Math.PI / 2 },
    ],
    edits: [
      { id: 'edit-place-cabinet', revision: 1, instanceId: 'cabinet-target', kind: 'place', before: null, after: { position: [0, 0, 0], yaw: 0 } },
      { id: 'edit-place-robot', revision: 1, instanceId: 'synthetic-arm', kind: 'place', before: null, after: { position: [0.06, 0, 1.3], yaw: Math.PI / 2 } },
    ],
  };
  return { environmentPackage, files: { 'visual.glb': visual, 'colliders.glb': colliders }, layout };
}

export function environmentFileResolver(files: Record<string, Uint8Array>): (uri: string) => Uint8Array {
  return (uri: string) => {
    const bytes = files[uri];
    if (!bytes) throw new Error(`missing ${uri}`);
    return bytes;
  };
}

export function withEnvironmentApproachObstacles(input: RoomInteractionInput, obstacles: RoomInteractionInput['obstacles']): RoomInteractionInput {
  const result = cloneRoomInteractionInput(input);
  const remaining: RoomInteractionInput['obstacles'] = [];
  for (const obstacle of obstacles) {
    if (obstacle.id !== 'floor') {
      remaining.push(obstacle);
      continue;
    }
    const support = result.supports.find(item => item.id === obstacle.id);
    if (!support) throw new Error('环境地面碰撞盒缺少同身份 room support');
    const epsilon = 1e-7;
    const covers =
      Math.abs(support.bounds.max[1] - obstacle.bounds.max[1]) <= epsilon &&
      support.bounds.min[0] <= obstacle.bounds.min[0] + epsilon &&
      support.bounds.min[2] <= obstacle.bounds.min[2] + epsilon &&
      support.bounds.max[0] >= obstacle.bounds.max[0] - epsilon &&
      support.bounds.max[2] >= obstacle.bounds.max[2] - epsilon &&
      support.bounds.min[1] <= obstacle.bounds.min[1] + epsilon;
    if (!covers) throw new Error('环境地面碰撞盒与 room support 不等价，不能静默丢弃');
  }
  result.obstacles = [...result.obstacles, ...remaining];
  return result;
}

export function roomScenarioWithRouteBarrier(): RoomInteractionInput {
  const result = cloneRoomInteractionInput(createRoomInteractionFixtures()[0]);
  result.scenarioId = 'atlas-collider-route';
  result.obstacles.push({ id: 'route_barrier', bounds: { min: [-0.09, 0, 1.45], max: [0.21, 0.25, 1.75] } });
  return result;
}

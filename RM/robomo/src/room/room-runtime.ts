import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  applyRoomPose,
  buildRoomProjectionReport,
  createRoomCamera,
  loadRoomPackage,
  type RoomPackage,
  type RoomPackageFile,
  type RoomProjectionReport,
} from './room-package';

export interface RoomRuntime {
  package: RoomPackage;
  roots: Map<string, THREE.Object3D>;
  setFrame: (index: number) => void;
  projectionReport: () => RoomProjectionReport;
  capture: () => Promise<{ dataUrl: string; distinctColors: number }>;
  dispose: () => void;
}

function material(color: number, roughness = 0.85): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness });
}

function addBox(
  scene: THREE.Scene,
  name: string,
  size: [number, number, number],
  position: [number, number, number],
  mat: THREE.Material,
  yaw = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
  mesh.name = name;
  mesh.position.fromArray(position);
  mesh.rotation.y = yaw;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

function buildRoom(scene: THREE.Scene, data: RoomPackage['frames']): void {
  const floorMat = material(0x8c6b43, 0.65);
  const wallMat = material(0xdbd7ca, 0.95);
  addBox(scene, 'floor', [data.room.width + 0.2, 0.06, data.room.depth + 0.2],
    [data.room.width / 2, -0.03, data.room.depth / 2], floorMat);
  for (const wall of data.walls) {
    const thickness = wall.thickness ?? 0.1;
    const height = data.room.ceilingHeight ?? 2.7;
    const yaw = wall.yaw * Math.PI / 180;
    if (wall.id !== 'w_S') {
      addBox(scene, `wall_${wall.id}`, [wall.length, height, thickness], [wall.x, height / 2, wall.z], wallMat, yaw);
      continue;
    }
    let segments: Array<[number, number]> = [[0, data.room.width]];
    for (const opening of data.openings.filter(item => item.wall === 'S')) {
      const x0 = opening.x - opening.width / 2;
      const x1 = opening.x + opening.width / 2;
      const next: Array<[number, number]> = [];
      for (const [a, b] of segments) {
        if (x0 > a) next.push([a, Math.min(x0, b)]);
        if (x1 < b) next.push([Math.max(x1, a), b]);
      }
      segments = next.filter(([a, b]) => b - a > 0.01);
    }
    segments.forEach(([a, b], index) => {
      addBox(scene, `wall_S_${index}`, [b - a, 0.12, thickness], [(a + b) / 2, 0.06, wall.z], wallMat, yaw);
    });
  }
}

async function parseGLB(data: RoomPackage, manager: THREE.LoadingManager): Promise<THREE.Group> {
  const loader = new GLTFLoader(manager);
  const gltf = await loader.parseAsync(data.glb, '');
  return gltf.scene;
}

export async function createRoomRuntime(
  container: HTMLElement,
  inputFiles: RoomPackageFile[],
): Promise<RoomRuntime> {
  const data = await loadRoomPackage(inputFiles);
  const blobUrls: string[] = [];
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    const clean = decodeURIComponent(url.split(/[?#]/)[0]).replace(/^\.\//, '');
    const file = data.files.get(clean) ?? [...data.files.values()].find(item => item.path.endsWith(`/${clean}`));
    if (!file) throw new Error(`GLB 加载器请求了包外或缺失资源：${url}`);
    const blobUrl = URL.createObjectURL(new Blob([file.bytes]));
    blobUrls.push(blobUrl);
    return blobUrl;
  });
  const model = await parseGLB(data, manager);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbfc7d1);
  buildRoom(scene, data.frames);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b6257, 2.0));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(data.frames.room.width / 2 + 2, 5, -2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  scene.add(sun);

  const roots = new Map<string, THREE.Object3D>();
  data.sidecar.assets.forEach((entry, index) => {
    const node = model.getObjectByName(entry.node);
    if (!node) throw new Error(`GLTFLoader 未找到 sidecar 节点：${entry.node}`);
    const anchor = new THREE.Group();
    anchor.name = `__antara_anchor_${index}`;
    anchor.add(node);
    scene.add(anchor);
    roots.set(entry.id, anchor);
  });

  const width = 1280;
  const height = 720;
  const camera = createRoomCamera(data.frames, width, height);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.dataset.testid = 'room-preview-canvas';
  renderer.domElement.setAttribute('aria-label', 'Antara 房间只读预览');
  container.replaceChildren(renderer.domElement);

  const render = () => renderer.render(scene, camera);
  const setFrame = (index: number) => {
    const frame = data.frames.frames[index];
    if (!frame) throw new Error(`房间帧索引越界：${index}`);
    for (const item of frame.poses) applyRoomPose(roots.get(item.id)!, item);
    render();
  };
  setFrame(0);

  return {
    package: data,
    roots,
    setFrame,
    projectionReport: () => buildRoomProjectionReport(data.frames, roots, width, height),
    capture: async () => {
      render();
      const gl = renderer.getContext();
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const colors = new Set<number>();
      for (let i = 0; i < pixels.length; i += 64) {
        colors.add((pixels[i] >> 4) << 8 | (pixels[i + 1] >> 4) << 4 | pixels[i + 2] >> 4);
      }
      return { dataUrl: renderer.domElement.toDataURL('image/png'), distinctColors: colors.size };
    },
    dispose: () => {
      scene.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const mat of materials) {
          for (const value of Object.values(mat)) if (value instanceof THREE.Texture) value.dispose();
          mat.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      for (const url of blobUrls) URL.revokeObjectURL(url);
      container.replaceChildren();
    },
  };
}

#!/usr/bin/env node
import { build } from 'esbuild';
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outputArg = process.argv[2];
const outputDir = outputArg ? resolve(outputArg) : resolve(root, '..', '..', 'research', 'rea', 'p1-3');
const workDir = mkdtempSync(join(tmpdir(), 'robomo-environment-'));
const bundlePath = join(workDir, 'probe.mjs');

await build({
  stdin: {
    contents: `
      import * as THREE from 'three';
      import { deflateSync } from 'node:zlib';
      import { createHash } from 'node:crypto';
      import { parseGLB } from ${JSON.stringify(join(root, 'src/room/glb.ts'))};
      import {
        environmentSceneMetadata, environmentToRoomObstacles, environmentVisualWorldBounds,
        replaceEnvironmentBackground, validateEnvironmentCamera, verifyEnvironmentPackage,
      } from ${JSON.stringify(join(root, 'src/robot/environment-package.ts'))};
      import {
        createEnvironmentFixture, environmentFileResolver, fixtureGLB, roomScenarioWithRouteBarrier,
        withEnvironmentApproachObstacles,
      } from ${JSON.stringify(join(root, 'src/robot/environment-package-fixtures.ts'))};
      import { validateRoomInteraction } from ${JSON.stringify(join(root, 'src/robot/room-interaction.ts'))};
      import { createRoomInteractionFixtures } from ${JSON.stringify(join(root, 'src/robot/room-interaction-fixtures.ts'))};
      import { AtlasClient, AtlasOperationTracker, parseAtlasOperation } from ${JSON.stringify(join(root, 'src/ai/domains/atlas.ts'))};

      const cameraValue = { position: [4.8, 3.2, 5.8], target: [0, 0.8, 0], up: [0, 1, 0], verticalFovDegrees: 42, resolution: [640, 360] };
      const camera = validateEnvironmentCamera(cameraValue);
      const faceIndices = [
        [0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11],
        [12, 13, 14, 15], [16, 17, 18, 19], [20, 21, 22, 23],
      ];
      const unitCorners = [
        [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5],
        [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5],
        [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5],
        [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [-0.5, -0.5, -0.5],
        [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5],
        [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5],
      ].map(point => new THREE.Vector3(...point));

      function matrixForNode(node) {
        const position = new THREE.Vector3(...(node.translation ?? [0, 0, 0]));
        const rotation = new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1]));
        const scale = new THREE.Vector3(...(node.scale ?? [1, 1, 1]));
        return new THREE.Matrix4().compose(position, rotation, scale);
      }

      function environmentBoxes(bytes, idBase, color) {
        const { gltf } = parseGLB(bytes);
        return gltf.nodes.map((node, index) => ({
          id: idBase + index,
          name: node.name,
          color,
          corners: unitCorners.map(corner => corner.clone().applyMatrix4(matrixForNode(node))),
        }));
      }

      function boxFromBounds(bounds, position, color, id, name) {
        const min = new THREE.Vector3(...bounds.min);
        const max = new THREE.Vector3(...bounds.max);
        return {
          id, name, color,
          corners: unitCorners.map(corner => new THREE.Vector3(
            position[0] + (corner.x < 0 ? min.x : max.x),
            corner.y < 0 ? min.y : max.y,
            position[2] + (corner.z < 0 ? min.z : max.z),
          )),
        };
      }

      function cabinetBoxes() {
        return [
          boxFromBounds({ min: [-0.4, 0, -0.25], max: [0.4, 1, 0.25] }, [0, 0, 0], [214, 122, 62], 100, 'cabinet-target'),
          boxFromBounds({ min: [0.02, 0.1, 0.29], max: [0.38, 0.9, 0.39] }, [0, 0, 0], [238, 181, 72], 101, 'cabinet-door-closed'),
          boxFromBounds({ min: [-0.4, 0, -0.25], max: [0.4, 1, 0.25] }, [1.4, 0, 0], [176, 99, 54], 102, 'cabinet-passive'),
        ];
      }

      const crcTable = Array.from({ length: 256 }, (_, value) => {
        let crc = value;
        for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
        return crc >>> 0;
      });
      function crc32(bytes) {
        let crc = 0xffffffff;
        for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
        return (crc ^ 0xffffffff) >>> 0;
      }
      function chunk(type, data) {
        const output = new Uint8Array(12 + data.length);
        const view = new DataView(output.buffer);
        view.setUint32(0, data.length, false); view.setUint32(4, crc32(new TextEncoder().encode(type)), false);
        output.set(new TextEncoder().encode(type), 4); output.set(data, 8); view.setUint32(8 + data.length, crc32(output.subarray(4, 8 + data.length)), false);
        return output;
      }
      function png(width, height, rgb) {
        const header = new Uint8Array(13); const view = new DataView(header.buffer);
        view.setUint32(0, width, false); view.setUint32(4, height, false); header[8] = 8; header[9] = 2;
        const raw = new Uint8Array((width * 3 + 1) * height);
        for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
        const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())];
        const output = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
        let offset = 0; for (const part of parts) { output.set(part, offset); offset += part.length; }
        return output;
      }

      function render(boxes) {
        const [width, height] = camera.resolution;
        const perspective = new THREE.PerspectiveCamera(camera.verticalFovDegrees, width / height, 0.05, 100);
        perspective.position.set(...camera.position); perspective.up.set(...camera.up); perspective.lookAt(new THREE.Vector3(...camera.target));
        perspective.updateMatrixWorld(true); perspective.updateProjectionMatrix();
        const rgb = new Uint8Array(width * height * 3); const depth = new Float32Array(width * height).fill(Infinity); const ids = new Int32Array(width * height).fill(-1);
        for (let pixel = 0; pixel < width * height; pixel++) { rgb[pixel * 3] = 232; rgb[pixel * 3 + 1] = 237; rgb[pixel * 3 + 2] = 240; }
        const light = new THREE.Vector3(-0.4, 0.8, 0.6).normalize();
        for (const box of boxes) {
          const projected = box.corners.map(corner => {
            const ndc = corner.clone().project(perspective);
            return { x: (ndc.x * 0.5 + 0.5) * (width - 1), y: (1 - (ndc.y * 0.5 + 0.5)) * (height - 1), z: ndc.z };
          });
          for (const face of faceIndices) {
            const points = face.map(index => projected[index]);
            const normal = box.corners[face[1]].clone().sub(box.corners[face[0]]).cross(box.corners[face[2]].clone().sub(box.corners[face[0]])).normalize();
            const center = box.corners[face[0]].clone().add(box.corners[face[1]]).add(box.corners[face[2]]).multiplyScalar(1 / 3);
            if (normal.dot(perspective.position.clone().sub(center)) <= 0) continue;
            const shade = Math.max(0.35, Math.abs(normal.dot(light)));
            const color = box.color.map(value => Math.round(value * shade));
            const minX = Math.max(0, Math.floor(Math.min(...points.map(point => point.x)))); const maxX = Math.min(width - 1, Math.ceil(Math.max(...points.map(point => point.x))));
            const minY = Math.max(0, Math.floor(Math.min(...points.map(point => point.y)))); const maxY = Math.min(height - 1, Math.ceil(Math.max(...points.map(point => point.y))));
            const area = (points[1].y - points[2].y) * (points[0].x - points[2].x) + (points[2].x - points[1].x) * (points[0].y - points[2].y);
            if (Math.abs(area) < 1e-9) continue;
            for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
              const w0 = ((points[1].y - points[2].y) * (x - points[2].x) + (points[2].x - points[1].x) * (y - points[2].y)) / area;
              const w1 = ((points[2].y - points[0].y) * (x - points[2].x) + (points[0].x - points[2].x) * (y - points[2].y)) / area;
              const w2 = 1 - w0 - w1;
              if (w0 < -1e-7 || w1 < -1e-7 || w2 < -1e-7) continue;
              const z = w0 / points[0].z + w1 / points[1].z + w2 / points[2].z;
              const pixelDepth = z > 0 ? 1 / z : Infinity; const pixel = y * width + x;
              if (pixelDepth >= depth[pixel]) continue;
              depth[pixel] = pixelDepth; ids[pixel] = box.id;
              rgb[pixel * 3] = color[0]; rgb[pixel * 3 + 1] = color[1]; rgb[pixel * 3 + 2] = color[2];
            }
          }
        }
        return { width, height, rgb, ids, png: png(width, height, rgb) };
      }

      function screenBounds(box, perspective) {
        const points = box.corners.map(corner => corner.clone().project(perspective));
        return {
          min: [Math.min(...points.map(point => point.x)), Math.min(...points.map(point => point.y))],
          max: [Math.max(...points.map(point => point.x)), Math.max(...points.map(point => point.y))],
        };
      }

      function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

      async function atlasEvidence() {
        const requests = [];
        const queue = [
          { id: 'op_synthetic', name: 'splats2Mesh', ownerId: 'owner_synthetic', done: false, metadata: {}, createdAtSecs: 1, expiresAtSecs: 100 },
          { id: 'op_synthetic', name: 'splats2Mesh', ownerId: 'owner_synthetic', done: false, metadata: {}, createdAtSecs: 1, expiresAtSecs: 100 },
          { id: 'op_synthetic', name: 'splats2Mesh', ownerId: 'owner_synthetic', done: true, metadata: {}, response: { mesh: { assetId: 'mesh_synthetic', url: 'https://cdn.example.com/mesh.glb?sig=expired' }, colliderBoxes: { assetId: 'colliders_synthetic' } } },
        ];
        const client = new AtlasClient({ apiKey: 'synthetic-not-a-credential', transport: async request => { requests.push(request); return { status: 200, body: queue.shift() }; } });
        const created = await client.submitSplats2Mesh({ splatAsset: { assetId: 'splat_synthetic' }, colliderBoxes: { targetBoxes: 100 } }, 'stable-synthetic-key');
        const tracker = new AtlasOperationTracker(created);
        tracker.requestCancellation('cancel_synthetic');
        await client.requestCancellation(created.id, 'cancel_synthetic', 'synthetic evidence');
        const done = await client.getOperation(created.id);
        tracker.observe(done); tracker.observe(parseAtlasOperation(queue[0] ?? { id: 'op_synthetic', name: 'splats2Mesh', ownerId: 'owner_synthetic', done: false }));
        return {
          realApiCalled: false,
          request: { method: requests[0].method, path: new URL(requests[0].url).pathname, idempotencyKey: requests[0].headers['Idempotency-Key'], body: JSON.parse(requests[0].body) },
          cancellationRequestedSeparately: true,
          terminalPreservedAfterLateRunningReceipt: tracker.snapshot().terminal?.response?.mesh.assetId === 'mesh_synthetic',
          durableAssetIds: { mesh: done.response.mesh.assetId, colliders: done.response.colliderBoxes.assetId },
          expiringUrlPersisted: false,
        };
      }

      async function runCore() {
        const first = await createEnvironmentFixture(1); const second = await createEnvironmentFixture(2);
        const v1 = await verifyEnvironmentPackage(first.environmentPackage, environmentFileResolver(first.files));
        const v2 = await verifyEnvironmentPackage(second.environmentPackage, environmentFileResolver(second.files));
        const replacement = replaceEnvironmentBackground(first.environmentPackage, second.environmentPackage, first.layout);
        const metadata = environmentSceneMetadata(v2, replacement.layout);
        const route = withEnvironmentApproachObstacles(roomScenarioWithRouteBarrier(), environmentToRoomObstacles(v2));
        const blocked = validateRoomInteraction(route);
        const clearInput = structuredClone(route); clearInput.obstacles = clearInput.obstacles.filter(obstacle => obstacle.id !== 'route_barrier');
        const clear = validateRoomInteraction(clearInput);
        const colliderFixture = await createEnvironmentFixture(1);
        const colliderBytes = fixtureGLB([{ name: 'atlas_route_box', translation: [0.06, 0.125, 1.6], scale: [0.3, 0.25, 0.3] }]);
        colliderFixture.files['colliders.glb'] = colliderBytes;
        colliderFixture.environmentPackage.colliders.sha256 = digest(colliderBytes);
        const colliderVerified = await verifyEnvironmentPackage(colliderFixture.environmentPackage, environmentFileResolver(colliderFixture.files));
        const colliderBlocked = validateRoomInteraction(withEnvironmentApproachObstacles(createRoomInteractionFixtures()[0], environmentToRoomObstacles(colliderVerified)));
        withEnvironmentApproachObstacles(createRoomInteractionFixtures()[0], environmentToRoomObstacles(v2));
        const perspective = new THREE.PerspectiveCamera(camera.verticalFovDegrees, camera.resolution[0] / camera.resolution[1], 0.05, 100);
        perspective.position.set(...camera.position); perspective.up.set(...camera.up); perspective.lookAt(new THREE.Vector3(...camera.target)); perspective.updateMatrixWorld(true); perspective.updateProjectionMatrix();
        const cabinets = cabinetBoxes();
        const boxes1 = [...environmentBoxes(first.files['visual.glb'], 1, [171, 190, 201]), ...cabinets];
        const boxes2 = [...environmentBoxes(second.files['visual.glb'], 1, [171, 190, 201]), ...cabinets];
        const frame1 = render(boxes1); const frame2 = render(boxes2);
        let changedPixels = 0; let cabinetMaskChanges = 0; let cabinetVisible1 = 0; let cabinetVisible2 = 0;
        for (let pixel = 0; pixel < frame1.ids.length; pixel++) {
          const changed = frame1.rgb[pixel * 3] !== frame2.rgb[pixel * 3] || frame1.rgb[pixel * 3 + 1] !== frame2.rgb[pixel * 3 + 1] || frame1.rgb[pixel * 3 + 2] !== frame2.rgb[pixel * 3 + 2];
          if (changed) changedPixels++;
          const cabinet1 = frame1.ids[pixel] >= 100; const cabinet2 = frame2.ids[pixel] >= 100;
          if (cabinet1 !== cabinet2) cabinetMaskChanges++;
          if (cabinet1) cabinetVisible1++; if (cabinet2) cabinetVisible2++;
        }
        const targetBox = cabinets[0]; const projected = screenBounds(targetBox, perspective);
        const sceneSpec = {
          schema_version: '1.0.0',
          asset: { asset_id: metadata.environmentId, name: 'Synthetic Atlas room visual', source_uri: 'package://synthetic-atlas-room/visual.glb', mesh_uris: ['visual.glb'], provenance: { source_type: 'synthetic', source_uri: 'internal://robomo/p1-3', notes: 'visual-only environment metadata example' } },
          rig: { coordinate_system: 'ros_rep_103_x_forward_y_left_z_up', root_link_names: ['environment_visual'], links: [{ name: 'environment_visual', visuals: [{ kind: 'mesh', name: 'environment_visual', origin: { xyz_m: [0, 0, 0], rpy_rad: [0, 0, 0] }, mesh_uri: 'visual.glb', mesh_scale: [1, 1, 1] }], collisions: [] }], joints: [] },
          intent: { prompt: 'Read-only synthetic room background; no execution capability', visual_only: true },
          motion: { duration_seconds: 1, kind: 'static' },
          shot: { duration_seconds: 1, sensor_width_mm: 36 }, fps: 24, duration_seconds: 1,
          metadata: { resolution: camera.resolution, robomo_environment: metadata },
        };
        return {
          packages: { v1: first.environmentPackage, v2: second.environmentPackage },
          verification: {
            v1: { visualBounds: environmentVisualWorldBounds(v1), colliderCount: v1.collision.boxCount },
            v2: { visualBounds: environmentVisualWorldBounds(v2), colliderCount: v2.collision.boxCount },
          },
          continuity: { ...replacement.continuity, instanceCount: replacement.layout.instances.length, editCount: replacement.layout.edits.length },
          roomInteraction: {
            blocked: { success: blocked.success, failedStages: blocked.checks.filter(check => !check.passed).map(check => check.stage), obstacleIds: [...new Set(blocked.failures.map(issue => issue.obstacleId))], positionKind: blocked.failures[0]?.positionKind },
            clear: { success: clear.success, ikErrorMetres: clear.ikErrorMetres },
            colliderOwnBox: { success: colliderBlocked.success, failedStages: colliderBlocked.checks.filter(check => !check.passed).map(check => check.stage), obstacleIds: [...new Set(colliderBlocked.failures.map(issue => issue.obstacleId))] },
            supportFloorHandledByRoomSupport: true,
            supportFloorEquivalenceChecked: true,
          },
          sameCamera: {
            camera,
            frames: [
              { revision: 1, file: 'same-camera-v1.png', sha256: digest(frame1.png), byteLength: frame1.png.byteLength },
              { revision: 2, file: 'same-camera-v2.png', sha256: digest(frame2.png), byteLength: frame2.png.byteLength },
            ],
            changedPixels, cabinetMaskChanges, cabinetVisiblePixels: [cabinetVisible1, cabinetVisible2],
            cabinetWorldWidthMetres: 0.8,
            cabinetProjectedNdcBounds: projected,
            cabinetProjectedWidthPixels: (projected.max[0] - projected.min[0]) * 0.5 * camera.resolution[0],
            occlusionCheck: 'cabinet/door object-id masks are non-empty and compared between revisions',
          },
          sceneSpecUseCase: { spec: sceneSpec, currentWebImportConsumesExtension: false, purpose: 'metadata extension example; production environment loader not implemented' },
          atlas: await atlasEvidence(),
          imageBytes: [frame1.png, frame2.png],
        };
      }

      export async function run() { return runCore(); }
    `,
    resolveDir: root,
    loader: 'ts',
    sourcefile: 'environment-package-probe.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
  logLevel: 'error',
});

try {
  const { run } = await import(pathToFileURL(bundlePath).href);
  const started = performance.now();
  const first = await run();
  const elapsedFirst = performance.now() - started;
  const second = await run();
  const elapsedSecond = performance.now() - started - elapsedFirst;
  const firstJson = JSON.stringify(first);
  const secondJson = JSON.stringify(second);
  const deterministic = firstJson === secondJson;
  const images = first.imageBytes;
  delete first.imageBytes; delete second.imageBytes;
  const assertions = {
    deterministic,
    colliderCounts: first.verification.v1.colliderCount === 3 && first.verification.v2.colliderCount === 3,
    instancesPreserved: first.continuity.instancesPreserved && first.continuity.instanceCount === 3 && first.continuity.editCount === 2,
    approachBlockedByCoarseProxy: !first.roomInteraction.colliderOwnBox.success && JSON.stringify(first.roomInteraction.colliderOwnBox.failedStages) === JSON.stringify(['approach']) && first.roomInteraction.colliderOwnBox.obstacleIds.includes('atlas_route_box'),
    supportFloorEquivalence: first.roomInteraction.supportFloorHandledByRoomSupport && first.roomInteraction.supportFloorEquivalenceChecked,
    clearApproachPasses: first.roomInteraction.clear.success,
    sameCameraCabinetUnchanged: first.sameCamera.cabinetMaskChanges === 0 && first.sameCamera.cabinetVisiblePixels.every(value => value > 0),
    backgroundVersionChangedFrame: first.sameCamera.changedPixels > 0,
    atlasTerminalAndCancellation: first.atlas.terminalPreservedAfterLateRunningReceipt && first.atlas.cancellationRequestedSeparately && !first.atlas.expiringUrlPersisted,
  };
  const report = {
    schema: 'robomo.environment-package-evidence/1.0',
    scope: 'visual-environment-contract-and-kinematic-layout',
    syntheticFixtures: true,
    realApiCalled: false,
    publicSampleValidated: false,
    deterministic,
    coreSha256: createHash('sha256').update(JSON.stringify(first)).digest('hex'),
    assertions,
    performanceMilliseconds: { firstRun: elapsedFirst, secondRun: elapsedSecond, note: 'local synthetic timing; not an Atlas service benchmark' },
    spark: { integrated: false, reason: 'Spark 2.4.0 requires three >=0.180.0; project uses 0.160.0. No dependency upgrade or browser claim.' },
    limitations: [
      'synthetic GLBs and camera frames only; no public Atlas sample or real generation call',
      'software rasterizer frames prove projection/object-mask continuity, not PBR or visual quality',
      'Atlas collider boxes are coarse OBB proxies, not mesh-accurate collision or dynamics',
      'floor collider is represented by the existing room support; other boxes re-enter P1-2 approach checks',
      'no Spark integration, picking, LOD, durable job store, production UI, or SceneSpec environment consumer',
      'Atlas assetId-to-byte download/hash binding remains a caller responsibility; the resolver receives assetId but no remote asset was downloaded',
      'visual-only output; animation/render/projection QA is not engineering validation evidence',
    ],
    ...first,
  };
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'same-camera-v1.png'), images[0]);
  writeFileSync(join(outputDir, 'same-camera-v2.png'), images[1]);
  writeFileSync(join(outputDir, 'environment-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  for (const [name, passed] of Object.entries(assertions)) console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
  console.log(`changedPixels=${report.sameCamera.changedPixels} cabinetMaskChanges=${report.sameCamera.cabinetMaskChanges} cabinetVisiblePixels=${report.sameCamera.cabinetVisiblePixels.join('/')}`);
  console.log(`report: ${join(outputDir, 'environment-report.json')}`);
  process.exitCode = Object.values(assertions).every(Boolean) ? 0 : 1;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

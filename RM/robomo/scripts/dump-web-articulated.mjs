#!/usr/bin/env node
/** P0-1 对照用：把 Web 解析器看到的铰接 rig / 网格统计落 JSON。 */
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const modulePath = join(packageRoot, 'src', 'robot', 'articulated-glb.ts');
const entry = `
import { readFileSync } from 'node:fs';
import { parseArticulatedGLB, extractArticulatedRig } from ${JSON.stringify(modulePath)};
export function dump(filePath) {
  const bytes = readFileSync(filePath);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { gltf } = parseArticulatedGLB(buffer);
  const rig = extractArticulatedRig(gltf, { asset_id: filePath.split('/').pop() });
  return {
    asset_id: filePath.split('/').pop(),
    nodes: (gltf.nodes ?? []).map((node, index) => ({
      index, name: node.name ?? null, translation: node.translation ?? null, mesh: node.mesh ?? null,
    })),
    meshes: rig.links.flatMap(link => link.geometries.map(geometry => ({
      link: link.name, node: geometry.node_name, mesh_index: geometry.mesh_index, aabb: geometry.aabb,
    }))),
    joints: rig.joints.map(joint => ({
      name: joint.name, parent: joint.parent, child: joint.child, type: joint.type,
      origin_xyz: joint.origin.xyz_m, axis: joint.axis, limit: joint.limit,
    })),
    links: rig.links.map(link => ({ name: link.name, aabb: link.aabb })),
  };
}
`;
const workDir = mkdtempSync(join(tmpdir(), 'robomo-web-dump-'));
const outfile = join(workDir, 'dump.mjs');
await build({
  stdin: { contents: entry, resolveDir: packageRoot, loader: 'ts', sourcefile: 'dump.ts' },
  bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error',
});
const { dump } = await import(pathToFileURL(outfile).href);
for (const file of process.argv.slice(2)) {
  console.log(JSON.stringify(dump(file)));
}
rmSync(workDir, { recursive: true, force: true });

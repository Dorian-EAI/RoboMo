import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const requireFromWeb = createRequire(new URL('../robomo/package.json', import.meta.url));
const { build } = requireFromWeb('esbuild');

await build({
  entryPoints: [fileURLToPath(new URL('./src/index.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('./dist/index.mjs', import.meta.url)),
  nodePaths: [fileURLToPath(new URL('../robomo/node_modules', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
});

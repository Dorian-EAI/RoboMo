import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const requireFromWeb = createRequire(new URL('../robomo/package.json', import.meta.url));
const { build } = requireFromWeb('esbuild');

// 复用自 RM/robomo/src 的模块里有 Vite 专用的 `?url` 资产导入（MuJoCo wasm、ffmpeg core），
// esbuild/Node 下没有对应 loader → 与 Web 测试运行器一致，替换为空字符串存根。
const stubUrlImports = {
  name: 'stub-url-imports',
  setup(build) {
    build.onResolve({ filter: /\?url$|(^|\/)mujoco-wasm-url(\.ts)?$/ }, (args) => ({ path: args.path, namespace: 'url-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'url-stub' }, () => ({ contents: 'export default "";', loader: 'js' }));
  },
};

await build({
  entryPoints: [fileURLToPath(new URL('./src/index.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('./dist/index.mjs', import.meta.url)),
  nodePaths: [fileURLToPath(new URL('../robomo/node_modules', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  plugins: [stubUrlImports],
});

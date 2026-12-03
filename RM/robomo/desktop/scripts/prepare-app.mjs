import { copyFile, cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const webDist = resolve(desktopRoot, '..', 'dist');
const output = resolve(desktopRoot, 'app');

try {
  const entry = await stat(resolve(webDist, 'index.html'));
  if (!entry.isFile()) throw new Error('缺少 Web 构建入口');
} catch (error) {
  throw new Error('请先在 RM/robomo 执行 npm run build', { cause: error });
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(webDist, output, { recursive: true });
await copyFile(resolve(desktopRoot, 'download-bridge.js'), resolve(output, 'desktop-download-bridge.js'));
const entryPath = resolve(output, 'index.html');
const html = await readFile(entryPath, 'utf8');
const offlineHtml = html
  .replace(/\s*<link\s+rel="preconnect"[^>]*>\s*/g, '\n    ')
  .replace(/\s*<link\s+href="https:\/\/fonts\.googleapis\.com[^>]*>\s*/g, '\n    ')
  .replace('<head>', '<head>\n    <script src="./desktop-download-bridge.js"></script>');
if (offlineHtml.includes('fonts.googleapis.com') || offlineHtml.includes('fonts.gstatic.com')) {
  throw new Error('Desktop entry still references online fonts');
}
await writeFile(entryPath, offlineHtml);
console.log(`Prepared RoboMo desktop assets: ${output}`);

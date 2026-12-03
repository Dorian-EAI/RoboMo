import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.glb', 'model/gltf-binary'],
  ['.gltf', 'model/gltf+json'],
  ['.urdf', 'application/xml'],
  ['.xml', 'application/xml'],
  ['.stl', 'model/stl'],
  ['.mp4', 'video/mp4'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
]);

const CSP = [
  "default-src 'self'",
  "script-src 'self' blob: 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: http: https:",
  "media-src 'self' data: blob:",
  "connect-src 'self' data: blob: http: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function resolveStaticPath(root, requestPath) {
  const rootPath = resolve(root);
  const decoded = decodeURIComponent(requestPath);
  if (decoded.includes('\0')) throw new Error('Invalid path');
  const relative = decoded.replace(/^\/+/, '');
  const candidate = resolve(rootPath, relative || 'index.html');
  if (candidate !== rootPath && !candidate.startsWith(rootPath + sep)) {
    throw new Error('Path outside static root');
  }
  return candidate;
}

export async function readStaticAsset(root, requestPath) {
  let filePath = resolveStaticPath(root, requestPath);
  let info = await stat(filePath).catch(() => null);
  if (info?.isDirectory()) {
    filePath = resolve(filePath, 'index.html');
    info = await stat(filePath).catch(() => null);
  }
  if (!info?.isFile()) return null;
  return {
    body: await readFile(filePath),
    contentType: MIME_TYPES.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream',
  };
}

export function createStaticServer(root) {
  return createServer(async (request, response) => {
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', CSP);
    response.setHeader('Cache-Control', 'no-store');

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }

    try {
      const requestPath = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      const asset = await readStaticAsset(root, requestPath);
      if (!asset) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Not found');
        return;
      }
      response.writeHead(200, {
        'Content-Type': asset.contentType,
        'Content-Length': asset.body.length,
      });
      response.end(request.method === 'HEAD' ? undefined : asset.body);
    } catch {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Bad request');
    }
  });
}

export async function startStaticServer(root, preferredPort = 0) {
  if (!Number.isInteger(preferredPort) || preferredPort < 0 || preferredPort > 65535) {
    throw new Error('静态服务端口无效');
  }
  const server = createStaticServer(root);
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(preferredPort, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Static server did not bind a TCP port');
  }
  return {
    server,
    port: address.port,
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolveClose, reject) => {
      server.close(error => error ? reject(error) : resolveClose());
    }),
  };
}

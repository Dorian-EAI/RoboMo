import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readStaticAsset, resolveStaticPath, startStaticServer } from '../static-server.mjs';

test('static server serves the SPA and rejects traversal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'robomo-static-'));
  const service = await startStaticServer(root);
  try {
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'index.html'), '<h1>RoboMo</h1>');
    await writeFile(join(root, 'assets', 'app.wasm'), new Uint8Array([0, 97, 115, 109]));
    const response = await fetch(`${service.origin}/`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /RoboMo/);
    assert.match(response.headers.get('content-security-policy'), /object-src 'none'/);
    const wasm = await fetch(`${service.origin}/assets/app.wasm`);
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.equal((await fetch(`${service.origin}/missing.js`)).status, 404);
    assert.equal((await fetch(`${service.origin}/`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${service.origin}/%2e%2e%2fpackage.json`)).status, 400);
    assert.throws(() => resolveStaticPath(root, '/../package.json'), /outside static root/);
    assert.equal(await readStaticAsset(root, '/missing'), null);
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('static server reuses the persisted origin and rejects port conflicts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'robomo-static-port-'));
  let service;
  try {
    service = await startStaticServer(root);
    const { port, origin } = service;
    await service.close();
    service = await startStaticServer(root, port);
    assert.equal(service.port, port);
    assert.equal(service.origin, origin);
    await assert.rejects(startStaticServer(root, port), { code: 'EADDRINUSE' });
    await assert.rejects(startStaticServer(root, 65536), /端口无效/);
  } finally {
    if (service) await service.close();
    await rm(root, { recursive: true, force: true });
  }
});

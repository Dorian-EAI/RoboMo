import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { findExecutable } from '../environment.mjs';
import { readSettings, writeSettings } from '../settings.mjs';

test('workspace and origin port persist atomically and tolerate invalid settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'robomo-settings-'));
  const path = join(root, 'settings.json');
  const fallback = { workspace: '/Documents', port: null };
  try {
    assert.deepEqual(await readSettings(path, fallback), fallback);
    await writeSettings(path, { workspace: '/Projects/RoboMo', port: 52137 });
    assert.deepEqual(await readSettings(path, fallback), { workspace: '/Projects/RoboMo', port: 52137 });
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { workspace: '/Projects/RoboMo', port: 52137 });
    await assert.rejects(writeSettings(path, { workspace: '', port: null }), /不能为空/);
    await assert.rejects(writeSettings(path, { workspace: '/Projects/RoboMo', port: 80 }), /端口无效/);
    await writeFile(path, '{broken');
    assert.deepEqual(await readSettings(path, fallback), fallback);
    await writeFile(path, JSON.stringify({ workspace: '/Projects/RoboMo', port: '52137' }));
    assert.deepEqual(await readSettings(path, fallback), { workspace: '/Projects/RoboMo', port: null });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('macOS packaging leaves architecture selection to the dist command', async () => {
  const config = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(config.build.mac.target, 'dmg');
  assert.equal(config.build.appId, 'com.robomo.desktop');
  assert.equal(config.build.mac.minimumSystemVersion, '11.0');
});

test('universal packaging stages the app before creating the DMG', async () => {
  const config = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(config.scripts['dist:universal'], /electron-builder --mac --universal --dir/);
  assert.match(config.scripts['dist:universal'], /node scripts\/package-dmg\.mjs/);
});

test('executable discovery supports absolute overrides and standard Homebrew paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'robomo-bin-'));
  const executable = join(root, 'robomo-test-command');
  const previousPath = process.env.PATH;
  try {
    await writeFile(executable, '#!/bin/sh\nexit 0\n');
    await chmod(executable, 0o755);
    process.env.PATH = root;
    assert.equal(findExecutable('robomo-test-command'), executable);
    process.env.PATH = '';
    assert.equal(findExecutable('robomo-test-command'), null);
  } finally {
    process.env.PATH = previousPath;
    await rm(root, { recursive: true, force: true });
  }
});

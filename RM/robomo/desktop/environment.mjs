import { accessSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { delimiter, isAbsolute, join } from 'node:path';

function isExecutable(path) {
  if (!path) return false;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findExecutable(name) {
  const override = process.env[`ROBOMO_${name.toUpperCase().replaceAll('-', '_')}`];
  if (override && isAbsolute(override) && isExecutable(override)) return override;
  const searchPath = [...new Set([
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ])];
  for (const directory of searchPath) {
    const candidate = join(directory, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

export function findBlender() {
  const explicit = process.env.ROBOMOTION_BLENDER;
  if (explicit) return isExecutable(explicit) ? explicit : null;
  const fromPath = findExecutable('blender');
  if (fromPath) return fromPath;
  const candidates = [
    '/Applications/Blender.app/Contents/MacOS/Blender',
    join(process.env.HOME ?? '', 'Applications/Blender.app/Contents/MacOS/Blender'),
  ];
  return candidates.find(isExecutable) ?? null;
}

function commandVersion(path, args) {
  if (!path) return null;
  const result = spawnSync(path, args, { encoding: 'utf8', timeout: 4000, windowsHide: true });
  if (result.error || result.status !== 0) return null;
  return `${result.stdout || result.stderr}`.trim().split('\n')[0] || null;
}

export function detectEnvironment() {
  const uv = findExecutable('uv');
  const python = findExecutable('python3');
  const robomotion = findExecutable('robomotion');
  const blender = findBlender();
  return {
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    electron: process.versions.electron,
    uv: { path: uv, version: commandVersion(uv, ['--version']) },
    python: { path: python, version: commandVersion(python, ['--version']) },
    robomotion: { path: robomotion, version: commandVersion(robomotion, ['--version']) },
    blender: { path: blender, version: commandVersion(blender, ['--version']) },
  };
}

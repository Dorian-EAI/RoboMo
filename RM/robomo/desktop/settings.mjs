import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function defaultWorkspace(documentsPath) {
  return process.env.ROBOMO_WORKSPACE?.trim() || documentsPath;
}

export function normalizeSettings(value, fallback) {
  const port = Number.isInteger(value?.port) && value.port >= 1024 && value.port <= 65535
    ? value.port
    : null;
  return {
    workspace: typeof value?.workspace === 'string' && value.workspace.trim()
      ? value.workspace
      : fallback.workspace,
    port,
  };
}

export async function readSettings(settingsPath, fallback) {
  try {
    return normalizeSettings(JSON.parse(await readFile(settingsPath, 'utf8')), fallback);
  } catch {
    return normalizeSettings({}, fallback);
  }
}

export async function writeSettings(settingsPath, settings) {
  if (typeof settings.workspace !== 'string' || !settings.workspace.trim()) throw new Error('项目文件夹不能为空');
  if (settings.port !== null && (!Number.isInteger(settings.port) || settings.port < 1024 || settings.port > 65535)) {
    throw new Error('桌面端口无效');
  }
  const temporaryPath = `${settingsPath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await rename(temporaryPath, settingsPath);
}

export function settingsFile(userDataPath) {
  return join(userDataPath, 'desktop-settings.json');
}

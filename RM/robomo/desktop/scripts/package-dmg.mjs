import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const releaseRoot = resolve(desktopRoot, 'release');
const appPath = resolve(releaseRoot, 'mac-universal', 'RoboMo.app');
const { version } = JSON.parse(await readFile(resolve(desktopRoot, 'package.json'), 'utf8'));
const dmgPath = resolve(releaseRoot, `RoboMo-${version}-universal.dmg`);
const workRoot = await mkdtemp(join(tmpdir(), 'robomo-dmg-'));
const stagingRoot = join(workRoot, 'stage');
const candidatePath = join(workRoot, `RoboMo-${version}-universal.dmg`);

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

try {
  const executable = await stat(join(appPath, 'Contents', 'MacOS', 'RoboMo'));
  if (!executable.isFile()) throw new Error('通用应用可执行文件缺失');

  const entitlements = resolve(
    desktopRoot,
    'node_modules',
    'app-builder-lib',
    'templates',
    'entitlements.mac.plist'
  );
  run('codesign', [
    '--force', '--deep', '--sign', '-', '--options', 'runtime',
    '--entitlements', entitlements, appPath,
  ]);
  run('codesign', ['--verify', '--deep', '--strict', appPath]);

  await mkdir(stagingRoot, { recursive: true });
  await cp(appPath, join(stagingRoot, 'RoboMo.app'), {
    recursive: true,
    verbatimSymlinks: true,
  });
  await copyFile(
    resolve(appPath, 'Contents', 'Resources', 'icon.icns'),
    join(stagingRoot, '.VolumeIcon.icns')
  );
  await symlink('/Applications', join(stagingRoot, 'Applications'), 'dir');
  run('hdiutil', [
    'create', '-volname', `RoboMo ${version}`, '-srcfolder', stagingRoot,
    '-format', 'UDZO', '-ov', candidatePath,
  ]);
  run('hdiutil', ['verify', candidatePath]);
  await rename(candidatePath, dmgPath);
  console.log(`Created verified universal DMG: ${dmgPath}`);
} finally {
  await rm(workRoot, { recursive: true, force: true });
}

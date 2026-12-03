import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron';
import { readFile, mkdir, rename, writeFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './static-server.mjs';
import { selectProjectFiles, sanitizeDownloadFilename } from './file-selection.mjs';
import { readSettings, defaultWorkspace, settingsFile, writeSettings } from './settings.mjs';
import { detectEnvironment } from './environment.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
app.setName('RoboMo');
const preloadPath = join(directory, 'preload.cjs');
const iconPath = join(directory, 'build', 'icon.png');
const staticRoot = join(directory, 'app');
const workspacePath = settingsFile(app.getPath('userData'));

let mainWindow = null;
let staticService = null;
let serverOrigin = null;
let workspace = defaultWorkspace(app.getPath('documents'));
let settings = { workspace, port: null };
let windowReady = false;
let pendingOpenTimer = null;
const pendingOpenPaths = [];
const savedArtifacts = new Set();

function trustedSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || !serverOrigin) return false;
  try {
    return new URL(event.senderFrame?.url ?? '').origin === serverOrigin;
  } catch {
    return false;
  }
}

function showError(title, error) {
  dialog.showErrorBox(title, error instanceof Error ? error.message : String(error));
}

async function sendProjectPaths(paths) {
  const selection = selectProjectFiles(paths);
  const files = await Promise.all(selection.ordered.map(async path => ({
    name: basename(path),
    path,
    type: extname(path).toLowerCase() === '.json' ? 'application/json' : 'application/octet-stream',
    data: await readFile(path),
  })));
  if (!mainWindow || mainWindow.isDestroyed() || !windowReady) {
    pendingOpenPaths.push(...paths);
    return false;
  }
  app.addRecentDocument(selection.project);
  if (!app.isPackaged) console.log('RoboMo sending project:', selection.project);
  mainWindow.webContents.send('desktop:open-files', files);
  return true;
}

async function openProjectPaths(paths) {
  try {
    await sendProjectPaths(paths);
  } catch (error) {
    showError('无法打开 RoboMo 项目', error);
  }
}

function queueProjectPaths(paths) {
  clearTimeout(pendingOpenTimer);
  pendingOpenPaths.push(...paths);
  pendingOpenTimer = setTimeout(() => {
    const queued = pendingOpenPaths.splice(0);
    if (queued.length) void openProjectPaths(queued);
  }, 350);
}

async function chooseProject() {
  if (!mainWindow) return false;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '打开 RoboMo 项目',
    buttonLabel: '打开',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'RoboMo 项目与网格', extensions: ['json', 'stl', 'glb'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return false;
  await openProjectPaths(result.filePaths);
  return true;
}

async function chooseWorkspace() {
  if (!mainWindow) return workspace;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '设置项目文件夹',
    buttonLabel: '使用此文件夹',
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: workspace,
  });
  if (result.canceled || !result.filePaths[0]) return workspace;
  workspace = result.filePaths[0];
  settings = { ...settings, workspace };
  await writeSettings(workspacePath, settings);
  return workspace;
}

function downloadDialogOptions(filename) {
  const extension = extname(filename).toLowerCase();
  const filterName = extension === '.mp4' ? 'MP4 视频' : extension === '.json' ? 'JSON 文件' : '文件';
  return {
    title: '保存 RoboMo 导出',
    buttonLabel: '保存',
    defaultPath: join(workspace, filename),
    filters: [{ name: filterName, extensions: [extension.slice(1) || '*'] }],
  };
}

async function writeFileAtomically(filePath, bytes) {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, bytes, { mode: 0o600 });
    await rename(temporaryPath, filePath);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

async function saveDownload(event, payload) {
  if (!trustedSender(event)) throw new Error('Untrusted desktop save request');
  const data = payload?.data;
  if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
    throw new Error('保存内容无效');
  }
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const filename = sanitizeDownloadFilename(payload.filename);
  const testDirectory = !app.isPackaged ? process.env.ROBOMO_DESKTOP_TEST_DOWNLOAD_DIR : null;
  if (testDirectory) {
    await mkdir(testDirectory, { recursive: true });
    const savePath = join(testDirectory, `${Date.now()}-${filename}`);
    await writeFileAtomically(savePath, bytes);
    rememberSavedArtifact(savePath);
    return savePath;
  }
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('工作台窗口不可用');
  const result = await dialog.showSaveDialog(mainWindow, downloadDialogOptions(filename));
  if (result.canceled || !result.filePath) return null;
  await writeFileAtomically(result.filePath, bytes);
  rememberSavedArtifact(result.filePath);
  return result.filePath;
}

function rememberSavedArtifact(filePath) {
  savedArtifacts.add(filePath);
  if (savedArtifacts.size > 20) savedArtifacts.delete(savedArtifacts.values().next().value);
}

function savedArtifact(event, filePath) {
  if (!trustedSender(event)) throw new Error('Untrusted desktop artifact request');
  if (typeof filePath !== 'string' || !savedArtifacts.has(filePath)) throw new Error('只能打开本次已保存的导出产物');
  return filePath;
}

function handleDownload(item) {
  try {
    const filename = sanitizeDownloadFilename(item.getFilename());
    const testDirectory = !app.isPackaged ? process.env.ROBOMO_DESKTOP_TEST_DOWNLOAD_DIR : null;
    if (testDirectory) {
      const savePath = join(testDirectory, `${Date.now()}-${filename}`);
      item.savePath = savePath;
      if (!app.isPackaged) item.on('done', (_event, state) => {
        console.log('RoboMo test download state:', state, 'path:', item.getSavePath(), 'bytes:', item.getReceivedBytes());
      });
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      item.cancel();
      return;
    }
    item.setSaveDialogOptions(downloadDialogOptions(filename));
  } catch (error) {
    item.cancel();
    console.error('RoboMo download failed:', error);
    throw error;
  }
}

async function configureDownloads() {
  const testDirectory = !app.isPackaged ? process.env.ROBOMO_DESKTOP_TEST_DOWNLOAD_DIR : null;
  if (testDirectory) await mkdir(testDirectory, { recursive: true });
  session.defaultSession.on('will-download', (_event, item) => {
    try {
      handleDownload(item);
    } catch (error) {
      showError('无法保存导出文件', error);
    }
  });
}

function registerIPC() {
  ipcMain.handle('desktop:save-download', saveDownload);
  ipcMain.handle('desktop:open-saved-file', async (event, filePath) => {
    const error = await shell.openPath(savedArtifact(event, filePath));
    if (error) throw new Error(error);
  });
  ipcMain.handle('desktop:reveal-saved-file', (event, filePath) => {
    shell.showItemInFolder(savedArtifact(event, filePath));
  });
  ipcMain.handle('desktop:open-project', async event => {
    if (!trustedSender(event)) throw new Error('Untrusted desktop request');
    return chooseProject();
  });
  ipcMain.handle('desktop:choose-workspace', async event => {
    if (!trustedSender(event)) throw new Error('Untrusted desktop request');
    return chooseWorkspace();
  });
  ipcMain.handle('desktop:get-workspace', event => {
    if (!trustedSender(event)) throw new Error('Untrusted desktop request');
    return workspace;
  });
  ipcMain.handle('desktop:get-environment', event => {
    if (!trustedSender(event)) throw new Error('Untrusted desktop request');
    return detectEnvironment();
  });
}

function sendToWorkbench(channel) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel);
}

function environmentText(environment) {
  const format = value => value.path ? `${value.path}${value.version ? ` · ${value.version}` : ''}` : '未检测到';
  return [
    `RoboMo Desktop 0.1.0`,
    `Electron ${environment.electron} · Node ${environment.node} · ${environment.arch}`,
    '',
    `Blender：${format(environment.blender)}`,
    `uv：${format(environment.uv)}`,
    `Python：${format(environment.python)}`,
    `RoboMotion CLI：${format(environment.robomotion)}`,
    '',
    `项目文件夹：${workspace}`,
    '',
    '第一期 Mac 工作台不自动启动 Python / Blender；高级回编功能将在后续版本接入。',
  ].join('\n');
}

function createMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: '环境与项目文件夹…', click: async () => {
          try {
            dialog.showMessageBox(mainWindow, { type: 'info', title: 'RoboMo 桌面环境', message: environmentText(detectEnvironment()), buttons: ['好'] });
          } catch (error) {
            showError('环境检测失败', error);
          }
        } },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: '文件',
      submenu: [
        { label: '新建项目', accelerator: 'CmdOrCtrl+N', click: () => sendToWorkbench('desktop:new-project') },
        { label: '打开项目…', accelerator: 'CmdOrCtrl+O', click: () => { void chooseProject(); } },
        { label: '保存 / 导出项目…', accelerator: 'CmdOrCtrl+S', click: () => sendToWorkbench('desktop:save-project') },
        { type: 'separator' },
        { label: '设置项目文件夹…', click: () => { void chooseWorkspace(); } },
        ...(isMac ? [{ role: 'recentDocuments', submenu: [{ role: 'clearRecentDocuments' }] }] : []),
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: '视图',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
      ],
    },
    { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] },
    {
      label: '帮助',
      submenu: [{
        label: '快捷键',
        click: () => dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: 'RoboMo 快捷键',
          message: 'Cmd+N 新建项目\nCmd+O 打开项目\nCmd+S 保存 / 导出项目\nCmd+Z 撤销\nCmd+Shift+Z 重做\n空格 播放 / 暂停',
          buttons: ['好'],
        }),
      }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'RoboMo — Robotic Motion Movie',
    icon: iconPath,
    backgroundColor: '#0b1020',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 17, y: 16 },
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== serverOrigin) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('did-finish-load', () => {
    windowReady = true;
    if (!app.isPackaged) console.log('RoboMo window ready, queued files:', pendingOpenPaths);
    if (pendingOpenPaths.length) {
      const queued = pendingOpenPaths.splice(0);
      void openProjectPaths(queued);
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    windowReady = false;
  });
  mainWindow.on('close', event => {
    if (process.platform === 'darwin' && !app.isQuitting && mainWindow?.isFullScreen()) {
      event.preventDefault();
      mainWindow.setFullScreen(false);
    }
  });

  await mainWindow.loadURL(serverOrigin);
  if (!app.isPackaged && process.env.ROBOMO_DESKTOP_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

async function initialize() {
  app.name = 'RoboMo';
  settings = await readSettings(workspacePath, settings);
  workspace = settings.workspace;
  staticService = await startStaticServer(staticRoot, settings.port ?? 0);
  settings = { ...settings, port: staticService.port };
  await writeSettings(workspacePath, settings);
  serverOrigin = staticService.origin;
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  await configureDownloads();
  registerIPC();
  createMenu();

  if (process.platform === 'darwin') {
    app.setAboutPanelOptions({
      applicationName: 'RoboMo',
      applicationVersion: app.getVersion(),
      version: '0.1.0',
      copyright: 'RoboMo — Robotic Motion Movie',
    });
  }

  const startupFiles = process.argv.slice(1).filter(path => ['.json', '.stl', '.glb'].includes(extname(path).toLowerCase()));
  if (!app.isPackaged) console.log('RoboMo startup files:', startupFiles);
  if (startupFiles.length) pendingOpenPaths.push(...startupFiles);
  await createWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const files = argv.filter(path => ['.json', '.stl', '.glb'].includes(extname(path).toLowerCase()));
    if (files.length) queueProjectPaths(files);
  });

  app.on('open-file', (event, path) => {
    event.preventDefault();
    queueProjectPaths(path);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && staticService) void createWindow();
  });

  app.on('before-quit', () => {
    app.isQuitting = true;
    clearTimeout(pendingOpenTimer);
    if (staticService) void staticService.close();
  });

  app.whenReady().then(initialize).catch(error => {
    console.error('RoboMo startup failed:', error);
    showError('RoboMo 启动失败', error);
    app.exit(1);
  });
}

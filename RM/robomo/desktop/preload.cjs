const { contextBridge, ipcRenderer } = require('electron');

function closeWelcome() {
  document.querySelector('.welcome-close')?.click();
}

function projectInput() {
  return document.querySelector('input[type="file"][multiple][accept*=".robomo.json"]');
}

function dispatchOpenFiles(files) {
  const input = projectInput();
  if (!input) throw new Error('工作台尚未就绪，请稍后重试。');
  closeWelcome();
  const transfer = new DataTransfer();
  for (const file of files) {
    transfer.items.add(new File([new Uint8Array(file.data)], file.name, {
      type: file.type || 'application/octet-stream',
      lastModified: Date.now(),
    }));
  }
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function requestSave() {
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 's',
    code: 'KeyS',
    bubbles: true,
    cancelable: true,
    metaKey: isMac,
    ctrlKey: !isMac,
  }));
}

ipcRenderer.on('desktop:open-files', (_event, files) => {
  try {
    dispatchOpenFiles(files);
  } catch (error) {
    console.error('[RoboMo desktop] 打开项目失败:', error);
  }
});

ipcRenderer.on('desktop:new-project', () => {
  closeWelcome();
  document.querySelector('button[title="新建项目"]')?.click();
});

ipcRenderer.on('desktop:save-project', requestSave);

contextBridge.exposeInMainWorld('robomoDesktop', Object.freeze({
  platform: process.platform,
  version: process.versions.electron,
  openProject: () => ipcRenderer.invoke('desktop:open-project'),
  requestSave,
  saveDownload: payload => ipcRenderer.invoke('desktop:save-download', payload),
  openSavedFile: path => ipcRenderer.invoke('desktop:open-saved-file', path),
  revealSavedFile: path => ipcRenderer.invoke('desktop:reveal-saved-file', path),
  chooseWorkspace: () => ipcRenderer.invoke('desktop:choose-workspace'),
  getWorkspace: () => ipcRenderer.invoke('desktop:get-workspace'),
  getEnvironment: () => ipcRenderer.invoke('desktop:get-environment'),
}));

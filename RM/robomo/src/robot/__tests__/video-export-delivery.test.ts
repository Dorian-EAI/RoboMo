import { downloadBlob } from '../blob-download';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const globals = globalThis as any;
const originalWindow = globals.window;
const originalDocument = globals.document;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalSetTimeout = globals.setTimeout;

try {
  const captured: { payload?: { filename: string; data: ArrayBuffer } } = {};
  globals.window = {
    robomoDesktop: {
      saveDownload: async (payload: { filename: string; data: ArrayBuffer }) => {
        captured.payload = payload;
        return '/tmp/robomo-export.mp4';
      },
    },
  };
  const saved = await downloadBlob(new Blob(['video'], { type: 'video/mp4' }), 'robomo.mp4');
  assert(saved.status === 'saved' && saved.path === '/tmp/robomo-export.mp4', '桌面保存成功回执不正确');
  assert(captured.payload?.filename === 'robomo.mp4', '桌面保存文件名丢失');
  assert(new TextDecoder().decode(captured.payload!.data) === 'video', '桌面保存字节不一致');

  globals.window.robomoDesktop.saveDownload = async () => null;
  const cancelled = await downloadBlob(new Blob(['video']), 'robomo.mp4');
  assert(cancelled.status === 'cancelled', '桌面取消保存回执不正确');

  globals.window.robomoDesktop.saveDownload = async () => { throw new Error('disk full'); };
  const failed = await downloadBlob(new Blob(['video']), 'robomo.mp4');
  assert(failed.status === 'failed' && failed.error === 'disk full', '桌面保存失败回执不正确');

  let clicked = false;
  globals.window = {};
  globals.document = {
    createElement: () => ({
      href: '', download: '',
      click() { clicked = true; },
    }),
  };
  URL.createObjectURL = () => 'blob:robomo-test';
  URL.revokeObjectURL = () => {};
  globals.setTimeout = (callback: () => void) => { callback(); return 0; };
  const web = await downloadBlob(new Blob(['video']), 'robomo.webm');
  assert(web.status === 'download-started', 'Web 下载回执不正确');
  assert(clicked, 'Web 下载锚点未点击');
  console.log('导出保存回执回归通过');
} finally {
  globals.window = originalWindow;
  globals.document = originalDocument;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  globals.setTimeout = originalSetTimeout;
}

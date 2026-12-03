(() => {
  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (...args) {
    if (this.download && this.href.startsWith('blob:')) {
      const href = this.href;
      const filename = this.download;
      void (async () => {
        try {
          const response = await fetch(href);
          if (!response.ok) throw new Error('无法读取导出内容');
          const data = await response.arrayBuffer();
          await window.robomoDesktop.saveDownload({ filename, data });
        } catch (error) {
          console.error('[RoboMo desktop] 保存导出失败:', error);
          alert('保存失败：' + (error instanceof Error ? error.message : String(error)));
        }
      })();
      return;
    }
    return nativeAnchorClick.apply(this, args);
  };
  window.__robomoDesktopDownloadBridge = true;
})();

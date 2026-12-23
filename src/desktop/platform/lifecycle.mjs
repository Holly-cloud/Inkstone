// 退出与关窗生命周期：区分关闭窗口和退出应用；macOS 退出需在保存后真正退出。
export function createAppLifecycle({ app, platform }) {
  let quitting = false;
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { if (platform.lifecycle.quitOnAllWindowsClosed) app.quit(); });
  return {
    get quitting() { return quitting; },
    cancelQuit() { quitting = false; },
  };
}

export function createCloseController({ app, window, home, sendPrepareClose, confirmUnsaved, isQuitting, cancelQuit }) {
  let closePending = false;
  let closeApproved = false;
  window.on('close', (event) => {
    if (closeApproved || window.webContents.getURL() !== home || window.webContents.isCrashed()) return;
    event.preventDefault();
    if (closePending) return;
    closePending = true;
    sendPrepareClose();
  });
  return {
    ready(saved) {
      if (!closePending) return;
      closePending = false;
      if (saved !== true && !confirmUnsaved()) { cancelQuit(); return; }
      closeApproved = true;
      window.close();
      if (isQuitting()) app.quit();
    },
  };
}

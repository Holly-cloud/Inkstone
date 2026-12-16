const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('inkstoneInstaller', {
  init: () => ipcRenderer.invoke('installer:init'),
  action: (action) => ipcRenderer.invoke('installer:action', action),
  chooseFolder: (current) => ipcRenderer.invoke('installer:choose-folder', String(current ?? '')),
  launchApp: (installDir) => ipcRenderer.invoke('installer:launch', String(installDir ?? '')),
  close: () => ipcRenderer.invoke('installer:close'),
  onState: (handler) => {
    if (typeof handler !== 'function') return;
    ipcRenderer.on('installer:state', (_event, state) => handler(state));
  },
  onCloseRequest: (handler) => {
    if (typeof handler !== 'function') return;
    ipcRenderer.on('installer:close-request', () => handler());
  },
});

const { contextBridge, ipcRenderer } = require('electron');

let prepareClose;
ipcRenderer.on('workspace:prepare-close', async () => {
  let saved = false;
  try { saved = prepareClose ? await prepareClose() : true; } catch {}
  await ipcRenderer.invoke('workspace:close-ready', saved).catch(() => {});
});

contextBridge.exposeInMainWorld('zhijianDesktop', {
  load: () => ipcRenderer.invoke('workspace:load'),
  canClearData: () => ipcRenderer.invoke('workspace:can-clear-data'),
  clearData: (confirmation) => ipcRenderer.invoke('workspace:clear-data', confirmation),
  onPrepareClose: (callback) => { prepareClose = callback; },
  save: (snapshot) => ipcRenderer.invoke('workspace:save', snapshot),
  modelStatus: () => ipcRenderer.invoke('model:status'),
  configure: (action, key) => ipcRenderer.invoke('model:configure', action, key),
  generate: (requestId, task, input) => ipcRenderer.invoke('model:generate', requestId, task, input),
  cancel: (requestId) => ipcRenderer.invoke('model:cancel', requestId),
  exportFile: (format, title, text) => ipcRenderer.invoke('workspace:export', format, title, text),
  importFile: () => ipcRenderer.invoke('workspace:import'),
  migrateBrowser: (host, port) => ipcRenderer.invoke('workspace:migrate', host, port),
  cancelMigration: () => ipcRenderer.invoke('workspace:cancel-migration'),
});

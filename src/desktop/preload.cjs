const { contextBridge, ipcRenderer } = require('electron');

let prepareClose;
const revisions = new Map();
let pending = Promise.resolve();

// The existing workbench retains its loaded revision; advance only after a successful save ACK.
function inOrder(action) {
  const result = pending.then(action);
  pending = result.catch(() => {});
  return result;
}
ipcRenderer.on('workspace:prepare-close', async () => {
  let saved = false;
  try { saved = prepareClose ? await prepareClose() : true; } catch {}
  await ipcRenderer.invoke('workspace:close-ready', saved).catch(() => {});
});

contextBridge.exposeInMainWorld('zhijianDesktop', {
  testTransports: process.argv.includes('--inkstone-test-transports'),
  load: (scope) => inOrder(async () => {
    const result = await ipcRenderer.invoke('workspace:load', scope);
    if (result.ok) {
      const revision = result.value === null ? 0 : JSON.parse(result.value).revision;
      revisions.set(scope, { loaded: revision, current: revision });
    }
    return result;
  }),
  canClearData: () => ipcRenderer.invoke('workspace:can-clear-data'),
  dataPath: () => ipcRenderer.invoke('workspace:data-path'),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  onUpdate: (callback) => { ipcRenderer.removeAllListeners('update:state'); ipcRenderer.on('update:state', (_event, state) => callback(state)); },
  clearData: (scope, confirmation) => ipcRenderer.invoke('workspace:clear-data', scope, confirmation),
  onPrepareClose: (callback) => { prepareClose = callback; },
  save: (snapshot, expectedRevision, scope, changes) => inOrder(async () => {
    const embedded = JSON.parse(snapshot)?.revision;
    const tracked = revisions.get(scope);
    const expected = expectedRevision ?? (embedded === undefined || embedded === tracked?.loaded ? tracked?.current : embedded);
    if (expected === undefined) return { ok: false, error: '请先读取工作区，再保存修改。' };
    const result = await ipcRenderer.invoke('workspace:save', snapshot, expected, scope, changes);
    if (!result.ok) return result;
    revisions.set(scope, { loaded: tracked?.loaded, current: result.value });
    return { ok: true, value: true };
  }),
  changes: (projectId, chapterId, limit, scope) => ipcRenderer.invoke('workspace:changes', projectId, chapterId, limit, scope),
  developerStatus: () => ipcRenderer.invoke('developer:status'),
  setDeveloperMode: (enabled) => ipcRenderer.invoke('developer:set', enabled),
  modelTraces: () => ipcRenderer.invoke('developer:traces'),
  clearModelTraces: () => ipcRenderer.invoke('developer:clear-traces'),
  copyModelTrace: (id) => ipcRenderer.invoke('developer:copy-trace', id),
  developerRuntime: () => ipcRenderer.invoke('developer:runtime'),
  assistantSession: (projectId) => ipcRenderer.invoke('assistant:session', projectId),
  saveAssistantSession: (projectId, session) => ipcRenderer.invoke('assistant:session-save', projectId, session),
  modelStatus: () => ipcRenderer.invoke('model:status'),
  modelCatalog: () => ipcRenderer.invoke('model:catalog'),
  modelDiagnosis: (line) => ipcRenderer.invoke('model:diagnosis', line),
  checkModelLine: (line) => ipcRenderer.invoke('model:check-line', line),
  copyModelDiagnosis: (line) => ipcRenderer.invoke('model:copy-diagnosis', line),
  copyDiagnosticText: (text) => ipcRenderer.invoke('model:copy-diagnostic-text', text),
  modelRoles: () => ipcRenderer.invoke('model:roles'),
  setRoleLine: (roleId, lineId) => ipcRenderer.invoke('model:set-role-line', roleId, lineId),
  setLineModel: (lineId, model) => ipcRenderer.invoke('model:set-line-model', lineId, model),
  resetModelSettings: () => ipcRenderer.invoke('model:reset-settings'),
  cloudLogin: (baseUrl, username, password) => ipcRenderer.invoke('model:login', baseUrl, username, password),
  cloudLogout: () => ipcRenderer.invoke('model:logout'),
  configure: (action, key, gateway) => ipcRenderer.invoke('model:configure', action, key, gateway),
  importModelKeys: () => ipcRenderer.invoke('model:import-keys'),
  generate: (requestId, task, input, options) => ipcRenderer.invoke('model:generate', requestId, task, input, options),
  cancel: (requestId) => ipcRenderer.invoke('model:cancel', requestId),
  exportFile: (format, title, text) => ipcRenderer.invoke('workspace:export', format, title, text),
  importFile: () => ipcRenderer.invoke('workspace:import'),
  migrateBrowser: (host, port) => ipcRenderer.invoke('workspace:migrate', host, port),
  cancelMigration: () => ipcRenderer.invoke('workspace:cancel-migration'),
  migrationChooseSource: () => ipcRenderer.invoke('migration:choose-source'),
  migrationImportText: (fileName, bytes) => ipcRenderer.invoke('migration:import-text', fileName, bytes),
  migrationDiscardStage: (token) => ipcRenderer.invoke('migration:discard-stage', token),
  migrationSaveSource: (payload) => ipcRenderer.invoke('migration:save-source', payload),
  migrationSaveIndex: (projectId, chapters) => ipcRenderer.invoke('migration:save-index', projectId, chapters),
  migrationIndex: (projectId) => ipcRenderer.invoke('migration:index', projectId),
  migrationSourceStatus: (projectId) => ipcRenderer.invoke('migration:source-status', projectId),
  migrationReadChapter: (projectId, sourceId, chapterIndex) => ipcRenderer.invoke('migration:read-chapter', projectId, sourceId, chapterIndex),
  migrationReadRange: (projectId, sourceId, start, end) => ipcRenderer.invoke('migration:read-range', projectId, sourceId, start, end),
  migrationClearSource: (projectId) => ipcRenderer.invoke('migration:clear-source', projectId),
  migrationCacheGet: (projectId, sourceId, key) => ipcRenderer.invoke('migration:cache-get', projectId, sourceId, key),
  migrationCacheSet: (projectId, sourceId, key, value) => ipcRenderer.invoke('migration:cache-set', projectId, sourceId, key, value),
  migrationWriteForbidden: (projectId, sourceId, terms) => ipcRenderer.invoke('migration:forbidden-write', projectId, sourceId, terms),
  migrationGuard: (projectId) => ipcRenderer.invoke('migration:guard', projectId),
  techniqueChooseSourceFile: () => ipcRenderer.invoke('techniques:choose-source-file'),
  techniqueSaveSource: (payload) => ipcRenderer.invoke('techniques:save-source', payload),
  techniqueListSources: (projectId) => ipcRenderer.invoke('techniques:list-sources', projectId),
  techniqueReadSource: (projectId, sourceId) => ipcRenderer.invoke('techniques:read-source', projectId, sourceId),
  techniqueDeleteSource: (projectId, sourceId) => ipcRenderer.invoke('techniques:delete-source', projectId, sourceId),
  techniqueChunkPlan: (projectId, sourceId) => ipcRenderer.invoke('techniques:chunk-plan', projectId, sourceId),
  techniqueEvidence: (projectId, cardIds) => ipcRenderer.invoke('techniques:evidence', projectId, cardIds),
  techniqueDeleteCardEvidence: (projectId, cardId) => ipcRenderer.invoke('techniques:delete-card-evidence', projectId, cardId),
  techniqueSourceTexts: (projectId, sourceIds) => ipcRenderer.invoke('techniques:source-texts', projectId, sourceIds),
});

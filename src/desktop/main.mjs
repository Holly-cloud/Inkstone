import { failureCode, transportFailureCopy } from '../model-access/failures.js';
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, screen, session, shell, clipboard } from 'electron';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkModelLine, runModel } from '../model-access/service.mjs';
import { baseLine, gateways, isLineModel, isRoleLine, lineFor, lineLabel, lineModel, lines, lineConfig, roleCatalog, setLineModels, setRoleLines } from '../model-access/routes.js';
import * as credentials from '../model-access/credentials/index.mjs';
import { resetModelSettings } from '../model-access/reset.mjs';
import { maxBuiltinKeyFileBytes, parseBuiltinKeys, readBuiltinKeys } from '../model-access/credentials/builtin-key.mjs';
import { createAppConfig } from './config/app-config.mjs';
import { openCloudSession } from './storage/cloud-session.mjs';
import { openStore } from './storage/store.mjs';
import { clearPendingData, scheduleClearData } from './storage/clear-data.mjs';
import { cacheGet, cacheSet, clearSourceData, commitStagedSource, discardStaged, migrationRoot, readForbidden, readSourceChapter, readSourceIndex, readSourceRange, readSourceText, removeProjectData, sourceStatus, stageSourceBytes, stageSourceFile, updateSourceIndex, writeForbidden } from './storage/migration-sidecar.mjs';
import { migrationNeedsMapping } from '../book-migration/migration-model.mjs';
import { decodeSourceBytes } from '../book-migration/source-parse.mjs';
import { MAX_SOURCE_CHARS, normalizeTechniqueCard } from '../techniques/model.mjs';
import { chunkPlan, chunkPromptInput, sourceChunks, validateTechniqueExtraction } from '../techniques/extract.mjs';
import { setTechniqueSourceTexts } from '../techniques/source-cache.mjs';
import { createModelTrace, traceLimits } from './storage/model-trace.mjs';
import { readAssistantSession, removeAssistantSession, writeAssistantSession } from './storage/assistant-session.mjs';
import { browserMigration } from '../project-transfer/migrate.mjs';
import { maxBackup, parseBackup } from '../project-transfer/backup.js';
import { assetFor } from '../workspace/assets.mjs';
import { trialDirectory, trialInput, trialTask } from '../project/trial-production.js';
import { formalBasis, formalInput, formalTask, inspectFormalReply, isFormal, nextFormalRequest } from '../project/formal-production.js';
import { preparationSaveViolation } from './preparation-guard.mjs';
import { applyProseRepair, formalHandoffInput, formalWritingInput, handoffCurrent as formalHandoffCurrent, proseRepairInput, writingFingerprint, PROSE_REPAIR_ROUNDS } from '../project/formal-writing.js';
import { prepRereadInput, prepReferenceInput } from '../project/prep-reread.js';
import { appendInput, nextAppendBatch } from '../project/formal-append.js';
import { inspectTrialPath } from './trial/files.mjs';
import { applyTrialGuard, verifyTrialStorage } from './trial/guard.mjs';
import { DATA_DIR_NAME, LIVE_TRIAL_FLAG, PRODUCT_DISPLAY_NAME, PRODUCT_NAME, officialDataDir, samePath } from './trial/paths.mjs';
import { checkDataLocation, writeLocation } from './storage/data-location.mjs';
import { resolveUpdateSource, updateChannel } from './update/config.mjs';
import { createUpdateManager } from './update/manager.mjs';
import { editContextMenuTemplate } from './edit-menu.mjs';
import { currentPlatform } from './platform/index.mjs';
import { applyApplicationMenu } from './platform/menu.mjs';
import { createAppLifecycle, createCloseController } from './platform/lifecycle.mjs';
import { inAppUpdateEnabled, updateActionError, updateStatusFor } from './platform/update.mjs';

// 受保护的试用启动：在任何数据、配置、数据库初始化之前核对隔离目录；正常启动（没有 --zhijian-trial）不受影响。
const trial = applyTrialGuard({ app });
const offlineTrial = trial && !process.argv.includes(LIVE_TRIAL_FLAG);
const platform = currentPlatform();
const lifecycle = createAppLifecycle({ app, platform });

const home = 'zhijian://workspace/';
protocol.registerSchemesAsPrivileged([{ scheme: 'zhijian', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.setName(PRODUCT_NAME);
app.setAppUserModelId('com.inkstone.write');
// 数据目录显式指定，不再由应用名推导；--user-data-dir（含试用隔离）指到别处时不动它。
if (!process.argv.some((arg) => arg.startsWith('--user-data-dir'))) {
  const dataDir = officialDataDir(app.getPath('appData'));
  app.setPath('userData', dataDir);
  app.setPath('sessionData', dataDir);
}
const injected = globalThis[Symbol.for('inkstone.testTransports')];
const isolatedTestProfile = Boolean(injected) && !app.isPackaged && !trial && process.argv.includes('--inkstone-test-transports') && process.argv.some(arg => arg.startsWith('--user-data-dir=')) && !samePath(app.getPath('userData'), officialDataDir(app.getPath('appData')));
const allowTestProviders = isolatedTestProfile || (!app.isPackaged && offlineTrial && process.argv.includes('--inkstone-test-transports'));
const testTransports = isolatedTestProfile ? injected : null;
const requests = new Map();
const usedFormalAttempts = new Set();
const usedWritingAttempts = new Set();
const completedWritingParts = new Map();
const repairedWritingAttempts = new Set();
const usedHandoffAttempts = new Set();
// 基础岗位回退只允许对已用过一次的同一次尝试再发一次，避免重复计费或绕过检查点。
const baseFormalAttempts = new Set();
const baseWritingAttempts = new Set();
const baseHandoffAttempts = new Set();
function attemptAvailable(used, retried, id, base) {
  return base ? used.has(id) && !retried.has(id) : !used.has(id);
}
function markAttempt(used, retried, id, base) {
  const set = base ? retried : used;
  set.add(id);
  if (set.size > 1000) set.delete(set.values().next().value);
}
let store;
let appConfig;
let trialStore;
let trialTrace;
let updates;
// 本机已知的作品 ID，用来在保存时发现「作品没了」并删掉它的助手会话。
const knownProjects = { normal: null, trial: null };
const projectIds = (snapshot) => { try { return new Set((JSON.parse(snapshot ?? 'null')?.projects ?? []).map((item) => item.id)); } catch { return new Set(); } };

async function openTrialStore(create = false) {
  if (trialStore) return trialStore;
  const root = app.getPath('userData');
  const directory = join(root, trialDirectory);
  const before = inspectTrialPath(root, directory);
  if (!before.ok) fail('试用目录不安全。');
  if (!samePath(before.existing, directory) && !create) return null;
  if (create) await mkdir(directory, { recursive: true });
  if (!inspectTrialPath(root, directory).ok) fail('试用目录不安全。');
  if (trialStore) return trialStore;
  trialStore = openStore(join(directory, 'writing.sqlite'));
  trialTrace = createModelTrace(directory, modelTrace.enabled);
  return trialStore;
}

function traceRows() {
  return [...modelTrace.list(), ...(trialTrace?.list() ?? [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, traceLimits.maxEntries);
}
let win;
let migration;
let modelTrace;

function abortAll() {
  for (const request of requests.values()) request.abort();
  requests.clear();
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!win || event.sender !== win.webContents || !event.senderFrame || event.sender.mainFrame !== event.senderFrame || event.senderFrame.url !== home) return { ok: false, error: '无权限执行此操作。' };
    try { return { ok: true, value: await handler(...args) }; }
    catch (error) { return { ok: false, error: error?.publicMessage || (channel.startsWith('migration:') && error?.message ? error.message : '桌面应用无法完成此操作。'), ...(channel === 'model:generate' && { failureCode: failureCode(error?.failureCode), transportHint: error?.transportHint, ...(error?.authorDetail && { authorDetail: error.authorDetail }), ...(error?.diagnostic && { diagnostic: error.diagnostic }), ...(error?.modelRoute && { modelRoute: error.modelRoute }) }) }; }
  });
}

let checkingLine = false;
function recordDiagnosis(line, result) {
  try { store.recordLineDiagnosis(line, { ...result, at: new Date().toISOString() }); }
  catch { console.warn('纸间：线路诊断未能保存。'); }
}

function lineDiagnosis(line) {
  if (typeof line !== 'string' || !Object.hasOwn(lines, line)) fail('找不到对应的模型设置。');
  const { model, endpoint, protocol } = lineConfig(line, '');
  const key = offlineTrial ? { selected: 'builtin', mode: 'unavailable' } : credentials.localKeyStatus(lines[line].gateway);
  const { last, successAt } = store.lineDiagnosis(line);
  return { label: lineLabel(line), model, endpoint, protocol, source: key.selected === 'user' ? '自定义密钥' : key.mode === 'unavailable' ? '未保存' : '内置密钥',
    available: key.mode === 'live', state: key.mode === 'live' ? '密钥已配置 · 连通性见最近调用' : key.mode === 'invalid' ? '密钥无效' : '无可用密钥', last, successAt };
}

function fail(publicMessage, failureCode, transportHint, authorDetail, diagnostic, extra) { throw Object.assign(new Error(publicMessage), { publicMessage, failureCode, transportHint, authorDetail, diagnostic, ...extra }); }

// 这次的数据目录名和上次不同就停下来问作者：状态文件在 appData 根下、数据目录之外，跟着目录走就永远看不出变化。
// 只提示，不搬家、不切换、不删除——旧目录原样留着，怎么处理由作者决定。提示出现在打开数据库与建窗口之前。
function confirmDataLocation() {
  const appData = app.getPath('appData');
  const official = officialDataDir(appData);
  // 试用与 --user-data-dir 自己管数据目录，这里不插话。
  if (!official || !samePath(app.getPath('userData'), official)) return;
  const location = checkDataLocation({ appData, current: DATA_DIR_NAME });
  if (location.read === 'unreadable' || location.read === 'corrupt') console.error('纸间上次的数据目录记录' + (location.read === 'corrupt' ? '内容无法识别' : '读取失败') + '，按首次启动处理。');
  if (location.changed && !location.hasData) console.error('纸间数据目录变更（旧目录已无数据）：' + location.previousDir + ' → ' + location.currentDir);
  if (location.changed && location.hasData) {
    const choice = dialog.showMessageBoxSync({
      type: 'warning', title: PRODUCT_DISPLAY_NAME, noLink: true,
      message: '数据目录换了，旧目录里还有作品。',
      detail: [
        '上次使用：' + location.previousDir,
        '这次使用：' + location.currentDir,
        '',
        '旧目录里还有作品数据。纸间不会自动搬过来，也不会自动删除；继续就用这次的新目录打开，旧目录原样保留。',
      ].join('\n'),
      buttons: ['退出', '用新目录打开'], defaultId: 0, cancelId: 0,
    });
    if (choice !== 1) { app.exit(0); return; }
    console.error('纸间数据目录变更（作者确认继续）：' + location.previousDir + ' → ' + location.currentDir);
  }
  if (!location.changed && !location.first) return;
  const written = writeLocation(location.file, location.current, new Date().toISOString());
  if (!written.ok) console.error('纸间数据目录记录未能写入（' + (written.error?.code || written.error?.message) + '），下次启动可能再提示一次。');
}

function registerHandlers() {
  handle('workspace:can-clear-data', () => !trial);
  handle('workspace:clear-data', (scope, confirmation) => {
    if (trial || confirmation !== '清除') fail('请从正常桌面入口启动，并输入「清除」。');
    if (scope === 'developer' && !modelTrace.enabled()) fail('请先开启开发者模式。');
    try { scheduleClearData(app, scope); }
    catch (error) { fail('无法登记清除请求：' + error.message); }
    app.relaunch();
    abortAll();
    migration?.abort();
    store.close();
    trialStore?.close();
    app.exit(0);
  });
  handle('workspace:load', async (scope) => scope === trialDirectory && !trial ? (isolatedTestProfile ? (await openTrialStore())?.getSnapshot() : null) ?? null : scope === undefined ? store.getSnapshot() : fail('此入口不支持试用生产。'));
  handle('workspace:data-path', () => join(app.getPath('userData'), 'writing.sqlite'));
  handle('developer:status', () => ({ enabled: modelTrace.enabled(), limits: traceLimits, writeFailed: (modelTrace.writeFailed() || trialTrace?.writeFailed() === true) }));
  handle('developer:set', (enabled) => { if (typeof enabled !== 'boolean') fail('开发者模式设置无效。'); return modelTrace.setEnabled(enabled); });
  handle('developer:copy-trace', async (id) => {
    const row = modelTrace.enabled() && traceRows().find((entry) => entry.id === id);
    if (!row) return false;
    await clipboard.writeText(JSON.stringify(row, null, 2));
    return true;
  });
  handle('developer:runtime', () => modelTrace.enabled() ? { directory: app.getPath('userData'), version: app.getVersion(), electron: process.versions.electron, trial: Boolean(trial), offline: Boolean(offlineTrial) } : null);
  handle('assistant:session', (projectId) => readAssistantSession(app.getPath('userData'), projectId));
  handle('assistant:session-save', (projectId, session) => {
    if (typeof session !== 'string' || Buffer.byteLength(session) > 4 * 1024 * 1024) fail('助手会话格式无效。');
    writeAssistantSession(app.getPath('userData'), projectId, JSON.parse(session));
    return true;
  });
  handle('developer:traces', () => modelTrace.enabled() ? traceRows() : []);
  handle('developer:clear-traces', () => { if (!modelTrace.enabled()) return false; modelTrace.clear(); trialTrace?.clear(); return true; });
  // 改动日志只读：读的是同一张表，试用作品的记录也只从试用库出。
  handle('workspace:changes', async (projectId, chapterId, limit, scope) => {
    if (typeof projectId !== 'string' || typeof chapterId !== 'string' || typeof limit !== 'number') fail('改动记录查询无效。');
    const isolated = scope === trialDirectory && isolatedTestProfile;
    if (scope !== undefined && !isolated) fail('此入口不支持试用生产。');
    const target = isolated ? await openTrialStore(false) : store;
    return target?.listChanges(projectId, chapterId, limit) ?? [];
  });
  handle('workspace:save', async (snapshot, expectedRevision, scope, changes) => {
    if (typeof snapshot !== 'string' || Buffer.byteLength(snapshot) > 64 * 1024 * 1024) fail('工作区快照无效。');
    const data = JSON.parse(snapshot);
    const isolated = scope === trialDirectory && isolatedTestProfile;
    if (scope !== undefined && !isolated) fail('此入口不支持试用生产。');
    if (!Array.isArray(data?.projects) || data.projects.some((book) => (book?.production?.mode === trialDirectory) !== isolated)) fail('试用作品必须保存在隔离目录。');
    const target = isolated ? await openTrialStore(true) : store;
    const key = isolated ? 'trial' : 'normal';
    if (!knownProjects[key]) knownProjects[key] = projectIds(target.getSnapshot());
    const before = knownProjects[key];
    const previousRaw = target.getSnapshot();
    if (previousRaw) {
      const activeKindsByBook = {};
      for (const active of requests.values()) {
        if (active.taskBook && active.taskKind) (activeKindsByBook[active.taskBook] ??= []).push(active.taskKind);
      }
      const violation = preparationSaveViolation(JSON.parse(previousRaw), data, activeKindsByBook);
      if (violation) fail(violation);
    }
    const revision = target.putSnapshot(snapshot, expectedRevision, changes);
    // 作品从保存里消失就一并删掉它的助手会话；保存失败时不动会话文件。
    knownProjects[key] = projectIds(snapshot);
    for (const id of before) if (!knownProjects[key].has(id)) { removeAssistantSession(app.getPath('userData'), id); if (!isolated) removeProjectData(migrationRoot(app.getPath('userData')), id); target.deleteTechniqueData(id); }
    return revision;
  });
  handle('workspace:import', async () => {
    const choice = await dialog.showOpenDialog(win, { title: '选择纸间 JSON 备份', filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
    if (choice.canceled) return null;
    const file = await open(choice.filePaths[0], 'r');
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > maxBackup) fail('请选择不超过 32 MB 的纸间 JSON 文件。');
      const bytes = Buffer.alloc(info.size + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== info.size) fail('读取时备份文件发生变化，请重试。');
      return bytes.subarray(0, bytesRead).toString('utf8');
    } finally { await file.close(); }
  });
  handle('workspace:migrate', async (host, port) => {
    if (migration) fail('已有一项浏览器迁移正在进行。');
    const controller = new AbortController();
    migration = controller;
    try { return await browserMigration(shell.openExternal, { host, port, signal: controller.signal }); }
    catch (error) { fail(error.message); }
    finally { migration = null; }
  });
  handle('workspace:cancel-migration', () => migration?.abort());
  handle('workspace:export', async (format, title, text) => {
    if (!['json', 'txt'].includes(format) || typeof text !== 'string' || Buffer.byteLength(text) > 64 * 1024 * 1024 || typeof title !== 'string') fail('导出内容格式不适用或过长。');
    if (format === 'json') {
      try { parseBackup(text); } catch (error) { fail(error.message); }
    }
    const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').replace(/[. ]+$/u, '').slice(0, 100) || '作品';
    const result = await dialog.showSaveDialog(win, { title: '导出作品', defaultPath: `${name}.${format}`, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
    if (result.canceled) return false;
    await writeFile(result.filePath, text, 'utf8');
    return true;
  });
  const migrationBook = (projectId) => {
    const book = JSON.parse(store?.getSnapshot() ?? 'null')?.projects.find((item) => item.id === projectId);
    if (!book?.migration) fail('当前作品不是参考旧书作品。');
    return book;
  };
  const migrationSourceId = (value) => { if (typeof value !== 'string' || !/^[a-f0-9-]{8,64}$/iu.test(value)) fail('旧书来源标识无效。'); return value; };
  const mRoot = () => migrationRoot(app.getPath('userData'));
  handle('migration:choose-source', async () => {
    const choice = await dialog.showOpenDialog(win, { title: '选择旧书 TXT', filters: [{ name: 'TXT 文本', extensions: ['txt', 'md'] }], properties: ['openFile'] });
    if (choice.canceled || !choice.filePaths?.length) return null;
    return stageSourceFile(mRoot(), choice.filePaths[0]);
  });
  handle('migration:import-text', (fileName, bytes) => {
    if (!bytes || typeof bytes !== 'object' || typeof bytes.length !== 'number') fail('读取的文件无效。');
    return stageSourceBytes(mRoot(), new Uint8Array(bytes), { fileName: typeof fileName === 'string' ? fileName.slice(0, 200) : '旧书.txt' });
  });
  handle('migration:discard-stage', (token) => { discardStaged(mRoot(), token); return true; });
  handle('migration:save-source', (payload) => {
    if (!payload || typeof payload !== 'object') fail('切章结果无效。');
    const book = migrationBook(payload.projectId);
    const sourceId = migrationSourceId(payload.sourceId);
    const existing = book.migration.source;
    const expectedSha = existing?.sha256 && ['stored', 'cleared'].includes(existing.copyState) ? existing.sha256 : '';
    return commitStagedSource(mRoot(), { projectId: book.id, sourceId, token: payload.token, chapters: payload.chapters, expectedSha });
  });
  handle('migration:save-index', (projectId, chapters) => {
    const book = migrationBook(projectId);
    if (book.production?.plan) fail('写作计划已可使用，参考旧书资料只能查看。');
    const sourceId = migrationSourceId(book.migration.source?.sourceId);
    return updateSourceIndex(mRoot(), book.id, sourceId, chapters);
  });
  handle('migration:index', (projectId) => {
    const book = migrationBook(projectId);
    if (!book.migration.source?.sourceId) return null;
    const stored = readSourceIndex(mRoot(), book.id, book.migration.source.sourceId);
    return stored ? { chapters: stored.chapters, updatedAt: stored.updatedAt ?? '' } : null;
  });
  handle('migration:source-status', (projectId) => {
    const book = migrationBook(projectId);
    if (!book.migration.source?.sourceId) return { exists: false, verified: false };
    const status = sourceStatus(mRoot(), book.id, book.migration.source.sourceId);
    return { exists: status.exists, verified: status.verified, directory: status.directory };
  });
  handle('migration:read-chapter', (projectId, sourceId, chapterIndex) => {
    const book = migrationBook(projectId);
    return readSourceChapter(mRoot(), book.id, migrationSourceId(sourceId), chapterIndex);
  });
  handle('migration:read-range', (projectId, sourceId, start, end) => {
    const book = migrationBook(projectId);
    return readSourceRange(mRoot(), book.id, migrationSourceId(sourceId), start, end);
  });
  handle('migration:clear-source', (projectId) => {
    const book = migrationBook(projectId);
    const sourceId = migrationSourceId(book.migration.source?.sourceId);
    clearSourceData(mRoot(), book.id, sourceId);
    return true;
  });
  handle('migration:cache-get', (projectId, sourceId, key) => {
    const book = migrationBook(projectId);
    return cacheGet(mRoot(), book.id, migrationSourceId(sourceId), key);
  });
  handle('migration:cache-set', (projectId, sourceId, key, value) => {
    const book = migrationBook(projectId);
    return cacheSet(mRoot(), book.id, migrationSourceId(sourceId), key, value);
  });
  handle('migration:forbidden-write', (projectId, sourceId, terms) => {
    const book = migrationBook(projectId);
    return writeForbidden(mRoot(), book.id, migrationSourceId(sourceId), terms);
  });
  handle('migration:guard', (projectId) => {
    const book = migrationBook(projectId);
    const source = book.migration.source;
    if (!source?.sourceId || source.copyState === 'cleared') return { available: false, sourceText: '', forbidden: [] };
    const text = readSourceText(mRoot(), book.id, source.sourceId);
    if (text === null) return { available: false, sourceText: '', forbidden: [] };
    return { available: true, sourceText: text, forbidden: readForbidden(mRoot(), book.id, source.sourceId) };
  });
  // 范本原文与证据短引只走这些本机接口；不进作品快照、导出、备份或助手。
  const techniqueBook = (projectId) => {
    if (typeof projectId !== 'string' || !projectId) fail('作品标识无效。');
    const book = JSON.parse(store?.getSnapshot() ?? 'null')?.projects?.find((item) => item.id === projectId);
    if (!book) fail('作品不存在或尚未保存。');
    return book;
  };
  const techniqueSourceId = (value) => { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(value)) fail('范本标识无效。'); return value; };
  const countSourceChars = (text) => [...text.replace(/\s/gu, '')].length;
  // 主进程做形式校验/修复指纹时按作品临时取入范本原文；不落日志、不进输入。
  const primeTechniqueSources = (projectId) => {
    try {
      const book = JSON.parse(store?.getSnapshot() ?? 'null')?.projects?.find((item) => item.id === projectId);
      const ids = [...new Set((book?.techniques?.cards ?? []).map((card) => card.sourceId).filter(Boolean))];
      const texts = {};
      for (const id of ids) { const row = store.getReferenceSource(projectId, id); if (row) texts[id] = row.text; }
      setTechniqueSourceTexts(projectId, texts);
    } catch { /* 原文不可用时只做禁用清单检查 */ }
  };
  handle('techniques:choose-source-file', async () => {
    const choice = await dialog.showOpenDialog(win, { title: '选择范本 TXT', filters: [{ name: 'TXT 文本', extensions: ['txt', 'md'] }], properties: ['openFile'] });
    if (choice.canceled || !choice.filePaths?.length) return null;
    try {
      const bytes = await readFile(choice.filePaths[0]);
      const decoded = decodeSourceBytes(bytes);
      const text = decoded.text.replace(/^\ufeff/u, '');
      return { fileName: basename(choice.filePaths[0]).slice(0, 200), encoding: decoded.encoding, text, chars: countSourceChars(text) };
    } catch (error) { fail('读取范本文件失败：' + (error?.message || '编码无法识别或文件过大。')); }
  });
  handle('techniques:save-source', (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('范本内容无效。');
    techniqueBook(payload.projectId);
    const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 80) : '';
    const genre = typeof payload.genre === 'string' ? payload.genre.trim().slice(0, 40) : '';
    const note = typeof payload.note === 'string' ? payload.note.trim().slice(0, 500) : '';
    if (!name) fail('请填写范本名称。');
    const text = typeof payload.text === 'string' ? payload.text.replace(/^\ufeff/u, '') : '';
    if (!text.trim()) fail('范本原文为空。');
    const chars = countSourceChars(text);
    if (chars > MAX_SOURCE_CHARS) fail('范本超过 ' + MAX_SOURCE_CHARS + ' 字上限，请分片段录入。');
    const now = new Date().toISOString();
    return store.putReferenceSource({ id: 'ref-' + randomUUID(), bookId: payload.projectId, name, genre, note, text, chars,
      hash: createHash('sha256').update(text).digest('hex'), extracted: [], createdAt: now, updatedAt: now });
  });
  handle('techniques:list-sources', (projectId) => { techniqueBook(projectId); return store.listReferenceSources(projectId); });
  handle('techniques:read-source', (projectId, sourceId) => {
    techniqueBook(projectId);
    const row = store.getReferenceSource(projectId, techniqueSourceId(sourceId));
    if (!row) fail('范本原文不存在，可能已删除。');
    return row;
  });
  handle('techniques:delete-source', (projectId, sourceId) => {
    techniqueBook(projectId);
    return store.deleteReferenceSource(projectId, techniqueSourceId(sourceId));
  });
  handle('techniques:chunk-plan', (projectId, sourceId) => {
    techniqueBook(projectId);
    const row = store.getReferenceSource(projectId, techniqueSourceId(sourceId));
    if (!row) fail('范本原文不存在，可能已删除。');
    return { chunks: chunkPlan(row.text), extracted: row.extracted };
  });
  handle('techniques:evidence', (projectId, cardIds) => { techniqueBook(projectId); return store.cardEvidence(projectId, cardIds); });
  handle('techniques:delete-card-evidence', (projectId, cardId) => {
    techniqueBook(projectId);
    if (typeof cardId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(cardId)) fail('技法卡标识无效。');
    store.deleteCardEvidence(projectId, cardId);
    return true;
  });
  handle('techniques:source-texts', (projectId, sourceIds) => {
    techniqueBook(projectId);
    if (!Array.isArray(sourceIds) || sourceIds.length > 200) fail('范本标识列表无效。');
    const texts = {};
    for (const raw of sourceIds) {
      if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(raw)) continue;
      const row = store.getReferenceSource(projectId, raw);
      if (row) texts[raw] = row.text;
    }
    return texts;
  });
  handle('update:status', () => updateStatusFor(platform, app.getVersion(), updates));
  handle('update:check', () => updates ? updates.check({ manual: true }) : fail(updateActionError(platform, 'check')));
  handle('update:download', () => updates ? updates.download() : fail(updateActionError(platform, 'download')));
  handle('update:install', () => updates ? updates.install() : fail(updateActionError(platform, 'install')));
  const modelStatusSnapshot = () => offlineTrial ? { mode: 'unavailable' } : { ...credentials.status(), ...(testTransports?.revisionTransport && { mode: 'live' }), localKey: credentials.localKeyStatus(), localKeys: credentials.localKeyStatuses(), missingLines: credentials.localMissingLines() };
  handle('model:status', modelStatusSnapshot);
  handle('model:catalog', () => credentials.catalog());
  handle('model:diagnosis', lineDiagnosis);
  handle('model:check-line', async (line) => {
    if (checkingLine) fail('已有检查正在进行。');
    if (!lineDiagnosis(line).available) fail('没有可用的本机密钥。');
    checkingLine = true;
    try {
      const config = credentials.resolveLocalLine(line);
      const result = await checkModelLine(config, testTransports?.lineCheckTransport);
      recordDiagnosis(line, { ...result, check: true });
      return lineDiagnosis(line);
    } finally { checkingLine = false; }
  });
  handle('model:copy-diagnostic-text', async (text) => {
    if (typeof text !== 'string' || Buffer.byteLength(text) > 32 * 1024) fail('诊断内容格式无效。');
    await clipboard.writeText(text);
    return true;
  });
  handle('model:copy-diagnosis', async (line) => {
    const { label, model, endpoint, protocol, source, state, last, successAt } = lineDiagnosis(line);
    await clipboard.writeText([
      label, '请求端点：' + endpoint, '协议：' + protocol, '密钥来源：' + source, '当前状态：' + state,
      '最近调用：' + (last ? last.at + ' · ' + (last.ok ? '成功' : '失败') : '尚无调用记录'),
      ...(last && !last.ok ? ['错误：' + (last.httpStatus ? 'HTTP ' + last.httpStatus + ' · ' : '') + last.reason] : []),
      '最近成功：' + (successAt ?? '尚未成功'),
    ].join('\n'));
    return true;
  });
  handle('model:roles', () => roleCatalog());
  handle('model:set-role-line', (roleId, lineId) => {
    if (!isRoleLine(roleId, lineId)) fail('模型岗位或线路不存在。');
    // 只记作者明确选过的岗位，其余沿用默认，默认以后改动也不会被旧文件钉住。
    const roleLines = setRoleLines({ ...appConfig.get().roleLines, [roleId]: lineId });
    appConfig.update({ roleLines });
    return roleCatalog();
  });
  handle('model:set-line-model', (lineId, model) => {
    if (!isLineModel(lineId, model)) fail('模型设置里找不到这个模型。');
    const lineModels = setLineModels({ ...appConfig.get().lineModels, [lineId]: model });
    appConfig.update({ lineModels });
    return roleCatalog();
  });
  handle('model:reset-settings', () => {
    abortAll();
    const roles = resetModelSettings({ config: appConfig, clearKeys: credentials.clearLocalKeys });
    return { status: modelStatusSnapshot(), roles };
  });
  handle('model:login', async (baseUrl, username, password) => {
    if (offlineTrial) fail('离线试用不登录云端线路；如需真实使用，请运行 npm run trial -- --live。');
    if (trial) fail('试用入口不登录云端线路。');
    if (typeof baseUrl !== 'string' || typeof username !== 'string' || typeof password !== 'string') fail('登录信息不完整。');
    return credentials.login(baseUrl.slice(0, 200), username.slice(0, 64), password.slice(0, 200));
  });
  handle('model:logout', async () => { await credentials.logout(); return true; });
  handle('model:configure', async (action, key, gateway = 'pa') => {
    if (offlineTrial) fail('离线试用不保存模型密钥；如需真实使用，请运行 npm run trial -- --live。');
    if (!Object.hasOwn(gateways, gateway)) fail('找不到对应的模型设置。');
    const setKeySource = (source) => {
      if (gateway === 'pa') appConfig.update({ localKeySource: source });
      else appConfig.update({ gatewayKeySources: { ...appConfig.get().gatewayKeySources, [gateway]: source } });
    };
    if (action === 'builtin' || action === 'user') {
      if (!gateways[gateway].builtin) fail('这条线路没有内置密钥。');
      setKeySource(action);
      return true;
    }
    if (action === 'clear') {
      abortAll();
      await credentials.clear('local', gateway);
      if (gateways[gateway].builtin) setKeySource('auto');
      return true;
    }
    if (action !== 'save' || typeof key !== 'string' || !/^[\x21-\x7e]{8,1024}$/u.test(key)) fail('请输入有效的 API 密钥。');
    try { credentials.saveLocalKey(gateway, key); }
    catch { fail('密钥未能保存，请检查本机数据目录。'); }
    if (gateways[gateway].builtin) setKeySource('user');
    return true;
  });
  handle('model:import-keys', async () => {
    if (offlineTrial) fail('离线试用不保存模型密钥；如需真实使用，请运行 npm run trial -- --live。');
    const choice = await dialog.showOpenDialog(win, { title: '选择密钥文件', filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
    if (choice.canceled || !choice.filePaths?.length) return null;
    const file = await open(choice.filePaths[0], 'r');
    let text;
    try {
      const info = await file.stat();
      if (!info.isFile()) fail('请选择 builtin-key.json 文件。');
      if (info.size > maxBuiltinKeyFileBytes) fail('密钥文件不能超过 64 KB。');
      const bytes = Buffer.alloc(info.size + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== info.size) fail('读取时密钥文件发生变化，请重试。');
      text = bytes.subarray(0, bytesRead).toString('utf8');
    } finally { await file.close(); }
    const { keys, skipped } = parseBuiltinKeys(text);
    const valid = Object.entries(keys);
    if (!valid.length) {
      const detail = skipped.map((item) => `${gateways[item.id]?.name ?? item.id}：${item.reason}`).join('；');
      fail('没有导入任何密钥' + (detail ? '：' + detail + '。' : '：文件中没有可用的线路密钥。'));
    }
    try { for (const [gateway, key] of valid) credentials.saveLocalKey(gateway, key); }
    catch { fail('密钥未能保存，请检查本机数据目录。'); }
    for (const [gateway] of valid) {
      if (!gateways[gateway].builtin) continue;
      if (gateway === 'pa') appConfig.update({ localKeySource: 'user' });
      else appConfig.update({ gatewayKeySources: { ...appConfig.get().gatewayKeySources, [gateway]: 'user' } });
    }
    return {
      imported: valid.map(([gateway]) => ({ id: gateway, name: gateways[gateway].name })),
      skipped: skipped.map((item) => ({ id: item.id, label: gateways[item.id]?.name ?? item.id, reason: item.reason })),
    };
  });
  handle('model:generate', async (requestId, task, input, options) => {
    if (offlineTrial && task !== trialTask) fail('离线试用不调用真实模型；如需真实使用，请运行 npm run trial -- --live。');
    if (options != null && (typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some((key) => !['base', 'withRoute'].includes(key)))) fail('模型任务无法启动。');
    const baseFallback = options?.base === true;
    const withRoute = options?.withRoute === true;
    const line = baseFallback ? baseLine : lineFor(task);
    if (!line || typeof requestId !== 'string' || !/^[a-f\d-]{36}$/u.test(requestId) || requests.has(requestId) || requests.size >= 3) fail('模型任务无法启动。');
    const route = { line, model: lineModel(line), lineLabel: lineLabel(line), baseLine, baseModel: lineModel(baseLine), baseLabel: lineLabel(baseLine), base: baseFallback };
    const stub = task === trialTask;
    if (stub) {
      if (!isolatedTestProfile) fail('此入口不支持试用生产。');
      const snapshot = JSON.parse(trialStore?.getSnapshot() ?? 'null');
      const book = snapshot?.projects.find((item) => item.id === input?.projectId);
      const plan = book?.production;
      const chapter = book?.chapters[plan?.next];
      if (!chapter || !plan.cursorChapterId || chapter.id !== input?.chapterId || plan.cursorChapterId !== chapter.id || plan.sessionState !== 'running' || chapter.body || [...requests.values()].some((item) => item.trialChapter === chapter.id)) fail('试用任务未到已保存的生成检查点。');
      input = trialInput(book, chapter);
    }
    const formal = task === formalTask;
    const formalChapter = task === 'formal-chapter';
    const formalRepair = task === 'formal-prose-repair';
    const formalHandoff = task === 'formal-handoff';
    const inputBookId = input?.projectId;
    let inspectReply, completedWriting, completedRepair, technique = null;
    if (formalChapter) {
      const fields = ['projectId', 'batchId', 'attemptId'];
      if (trial || !input || Object.keys(input).length !== fields.length || fields.some(key => !Object.hasOwn(input, key) || typeof input[key] !== 'string' || !input[key])) fail('正式正文输入格式无效。');
      const book = JSON.parse(store.getSnapshot() ?? 'null')?.projects.find(item => item.id === input.projectId);
      const p = book?.production, batch = p?.writingBatch;
      const attempt = batch?.attempt;
      if (!isFormal(book) || !['ready', 'writing'].includes(p.phase) || p.plan?.status !== 'confirmed' || p.plan.planVersion !== p.planVersion || batch?.planVersion !== p.planVersion || batch.id !== input.batchId || batch.state !== 'running' || !Array.isArray(batch.chapterIds) || !Number.isSafeInteger(batch.cursor) || batch.cursor < 0 || batch.cursor >= batch.chapterIds.length || !Array.isArray(batch.parts) || !batch.parts.every(part => typeof part === 'string' && part.trim())) fail('正式正文未到已保存的批次检查点。');
      const chapter = book.chapters.find(item => item.id === batch.chapterIds[batch.cursor]);
      if (chapter?.imported?.locked === true) fail('本章是作者导入的已有正文，受保护，不能让 AI 重写。');
      if (!chapter || chapter.planVersion !== batch.planVersion || !attempt || attempt.id !== input.attemptId || !attemptAvailable(usedWritingAttempts, baseWritingAttempts, attempt.id, baseFallback) || [...requests.values()].some(r => r.formalBook === book.id)) fail('正式正文调用无效或已使用。');
      const { usedCalls, chapterUsed } = batch;
      if (![usedCalls, chapterUsed].every(Number.isSafeInteger) || chapterUsed < 1 || chapterUsed > usedCalls || attempt.used !== usedCalls || batch.parts.length >= chapterUsed) fail('正式正文未到已保存的调用检查点。');
      input = formalWritingInput(book, chapter, batch);
      if (writingFingerprint(input) !== attempt.fingerprint || attempt.revision !== chapter.version) fail('正式正文输入已变化，请重新确认后再试。', 'stale');
      markAttempt(usedWritingAttempts, baseWritingAttempts, attempt.id, baseFallback);
      if (input.part === input.parts) completedWriting = { book, batch, chapter, attempt };
    }

    if (formalRepair) {
      if (trial || !input || typeof input !== 'object' || Array.isArray(input)) fail('正文修复输入格式无效。');
      const book = JSON.parse(store.getSnapshot() ?? 'null')?.projects.find(item => item.id === input.projectId);
      if (isFormal(book)) {
        const fields = ['projectId', 'batchId', 'attemptId'];
        if (Object.keys(input).length !== fields.length || fields.some(key => !Object.hasOwn(input, key) || typeof input[key] !== 'string' || !input[key])) fail('正文修复输入格式无效。');
        const p = book.production, batch = p?.writingBatch, repair = batch?.repair;
        if (!['ready', 'writing'].includes(p.phase) || p.plan?.status !== 'confirmed' || p.plan.planVersion !== p.planVersion || batch?.planVersion !== p.planVersion || batch.id !== input.batchId || batch.state !== 'running' || !Array.isArray(batch.chapterIds) || !Number.isSafeInteger(batch.cursor) || batch.cursor < 0 || batch.cursor >= batch.chapterIds.length || !Array.isArray(batch.parts)) fail('正文修复未到已保存的批次检查点。');
        const chapter = book.chapters.find(item => item.id === batch.chapterIds[batch.cursor]);
        if (chapter?.imported?.locked === true) fail('本章是作者导入的已有正文，受保护，不能让 AI 重写。');
        if (!chapter || chapter.planVersion !== batch.planVersion || !batch.attempt || !repair || repair.id !== input.attemptId || !attemptAvailable(usedWritingAttempts, baseWritingAttempts, repair.id, baseFallback) || [...requests.values()].some(r => r.formalBook === book.id)) fail('正文修复调用无效或已使用。');
        const { usedCalls, chapterUsed } = batch;
        if (![usedCalls, chapterUsed].every(Number.isSafeInteger) || chapterUsed < 1 || chapterUsed > usedCalls || repair.used !== usedCalls || batch.parts.length >= chapterUsed || !Number.isSafeInteger(repair.round) || repair.round < 1 || repair.round > PROSE_REPAIR_ROUNDS || typeof repair.body !== 'string') fail('正文修复未到已保存的调用检查点。');
        if (completedWritingParts.get(batch.attempt.id) !== writingFingerprint([book.id, batch.id, chapter.id, repair.body])) fail('正文修复依据已变化，请重新确认后再试。', 'stale');
        primeTechniqueSources(book.id);
        input = proseRepairInput(book, chapter, repair.body, repair.round);
        if (writingFingerprint(input) !== repair.fingerprint || repair.revision !== chapter.version) fail('正文修复输入已变化，请重新确认后再试。', 'stale');
        markAttempt(usedWritingAttempts, baseWritingAttempts, repair.id, baseFallback);
        completedRepair = { book, batch, chapter, repair };
      } else {
        const fields = ['projectId', 'chapterId', 'body'];
        if (!book || Object.keys(input).length !== fields.length || fields.some(key => !Object.hasOwn(input, key) || typeof input[key] !== 'string' || !input[key]) || input.body.length > 4000000) fail('正文修复输入格式无效。');
        const chapter = book.chapters?.find(item => item.id === input.chapterId);
        if (!chapter || chapter.imported?.locked === true) fail('正文修复输入格式无效。');
        if ([...requests.values()].some(r => r.formalBook === book.id)) fail('已有模型任务正在进行，请稍后再试。');
        input = proseRepairInput(book, chapter, input.body, 1);
      }
    }

    if (formal) {
      const book = JSON.parse(store.getSnapshot() ?? 'null')?.projects.find(item => item.id === input?.projectId);
      const p = book?.production, attempt = p?.attempt;
      const appendBatch = isFormal(book) && p?.append ? nextAppendBatch(book) : null;
      const batch = appendBatch ?? ((p?.phase === 'plan' || p?.pendingPlan) ? nextFormalRequest(book) : null);
      const basis = appendBatch ? p?.append?.basis : p?.pendingPlan?.basis;
      if (migrationNeedsMapping(book)) fail('请先在「写作准备」的「参考旧书写新书」里确认新书设定，再开始准备。');
      if (trial || !batch || !['plan', 'ready', 'writing'].includes(p.phase) || basis !== formalBasis(book) || !attempt || attempt.id !== input?.attemptId || attempt.used !== p.usedCalls || JSON.stringify(batch) !== JSON.stringify(attempt.batch) || [...requests.values()].some(r => r.formalBook === book.id)) fail('正式准备未到已确认并保存的批次检查点。');
      input = appendBatch ? appendInput(book, appendBatch) : formalInput(book, batch);
      if (!appendBatch) inspectReply = text => inspectFormalReply(book, batch, text);
      if (!attemptAvailable(usedFormalAttempts, baseFormalAttempts, attempt.id, baseFallback)) fail('此批次调用已使用。');
      markAttempt(usedFormalAttempts, baseFormalAttempts, attempt.id, baseFallback);
    }
    if (formalHandoff) {
      const prepUpdate = input?.mode === 'prep-update';
      const entityReconcile = input?.mode === 'entity-reconcile';
      if (entityReconcile) {
        const allowed = ['projectId', 'attemptId', 'mode'];
        if (trial || !input || Object.keys(input).some(key => !allowed.includes(key)) || typeof input.projectId !== 'string' || !input.projectId
            || typeof input.attemptId !== 'string' || !input.attemptId) fail('实体核对输入格式无效。');
        const book = JSON.parse(store.getSnapshot() ?? 'null')?.projects.find(item => item.id === input.projectId);
        if (!book) fail('作品不存在。');
        const p = book.production;
        const attempt = book.prepAttempts?.[input.attemptId];
        if (!attempt || attempt.id !== input.attemptId || attempt.mode !== 'entity-reconcile' || !attempt.input
            || !attemptAvailable(usedHandoffAttempts, baseHandoffAttempts, attempt.id, baseFallback)
            || [...requests.values()].some(r => r.formalBook === book.id)) fail('实体核对调用无效或已使用。');
        if (p?.writingBatch?.state === 'paused') fail('有暂停的正文批次，请先继续或取消批次。');
        if (p?.writingBatch?.state === 'running' || p?.preparation?.state === 'running' || p?.importedHandoff?.state === 'running' || p?.append?.running === true) fail('AI 正在运行其他任务，请稍后再试。');
        if ((book.prepProposals ?? []).some(row => row?.status === 'pending')) fail('还有待确认的写作准备更新，请先处理后再开始新的重读。');
        input = attempt.input;
        if (writingFingerprint(input) !== attempt.fingerprint || (attempt.planVersion ?? 0) !== (book.production?.planVersion ?? 0)) fail('实体核对输入已变化，请重新确认后再试。', 'stale');
        markAttempt(usedHandoffAttempts, baseHandoffAttempts, attempt.id, baseFallback);
      } else if (prepUpdate) {
        const allowed = ['projectId', 'attemptId', 'mode', 'chunkIndex', 'chapterId', 'referenceId'];
        const hasChapter = typeof input?.chapterId === 'string' && input.chapterId;
        const hasReference = typeof input?.referenceId === 'string' && input.referenceId;
        if (trial || !input || Object.keys(input).some(key => !allowed.includes(key)) || typeof input.projectId !== 'string' || !input.projectId
            || typeof input.attemptId !== 'string' || !input.attemptId || !Number.isSafeInteger(input.chunkIndex) || input.chunkIndex < 0 || hasChapter === hasReference) fail('写作准备重读输入格式无效。');
        const book = JSON.parse(store.getSnapshot() ?? 'null')?.projects.find(item => item.id === input.projectId);
        if (!book) fail('作品不存在。');
        const p = book.production;
        const attempt = book.prepAttempts?.[input.attemptId];
        if (!attempt || attempt.id !== input.attemptId || attempt.mode !== 'prep-update' || attempt.chunkIndex !== input.chunkIndex
            || !attemptAvailable(usedHandoffAttempts, baseHandoffAttempts, attempt.id, baseFallback)
            || [...requests.values()].some(r => r.formalBook === book.id)) fail('写作准备重读调用无效或已使用。');
        if (p?.writingBatch?.state === 'paused') fail('有暂停的正文批次，请先继续或取消批次，再开始 AI 重读。');
        if (p?.writingBatch?.state === 'running' || p?.preparation?.state === 'running' || p?.importedHandoff?.state === 'running' || p?.append?.running === true) fail('AI 正在运行其他任务，请稍后再试。');
        if ((book.prepProposals ?? []).some(row => row?.status === 'pending')) fail('还有待确认的写作准备更新，请先处理后再开始新的重读。');
        if (hasChapter) {
          const chapter = book.chapters?.find(item => item.id === input.chapterId);
          if (!chapter || !String(chapter.body ?? '').trim() || chapter.version !== attempt.revision || attempt.sourceType !== 'chapter' || attempt.sourceId !== chapter.id) fail('写作准备重读未到已保存的检查点。');
          if (chapter.recheck?.some(row => row.hard)) fail('本章还有未处理的硬性重核，请先处理后再重读。');
          try { input = prepRereadInput(book, chapter, input.chunkIndex); } catch (error) { fail(error.message, error.failureCode); }
        } else {
          const reference = (book.references ?? []).find(row => row.id === input.referenceId);
          if (!reference || reference.updatedAt !== attempt.revision || attempt.sourceType !== 'reference' || attempt.sourceId !== reference.id) fail('范文分析未到已保存的检查点。');
          try { input = prepReferenceInput(book, reference.id, input.chunkIndex); } catch (error) { fail(error.message, error.failureCode); }
        }
        if (writingFingerprint(input) !== attempt.fingerprint || (attempt.planVersion ?? 0) !== (book.production?.planVersion ?? 0)) fail('写作准备重读输入已变化，请重新确认后再试。', 'stale');
        markAttempt(usedHandoffAttempts, baseHandoffAttempts, attempt.id, baseFallback);
      } else {
        const fields = ['projectId', 'chapterId', 'attemptId'];
        if (trial || !input || Object.keys(input).length !== fields.length || fields.some(key => !Object.hasOwn(input, key) || typeof input[key] !== 'string' || !input[key])) fail('正式交接输入格式无效。');
        const book = JSON.parse(store.getSnapshot() ?? 'null')?.projects.find(item => item.id === input.projectId);
        const p = book?.production, plan = p?.plan;
        const chapter = book?.chapters.find(item => item.id === input.chapterId);
        const batch = p?.writingBatch;
        const generating = batch?.state === 'running';
        const attempt = chapter?.handoffAttempt;
        if (!isFormal(book) || plan?.status !== 'confirmed' || plan.planVersion !== p.planVersion || !chapter) fail('正式交接未到已保存的检查点。');
        if (!attempt || attempt.id !== input.attemptId || !attemptAvailable(usedHandoffAttempts, baseHandoffAttempts, attempt.id, baseFallback) || [...requests.values()].some(r => r.formalBook === book.id)) fail('正式交接调用无效或已使用。');
        if (generating) {
          if (!['ready', 'writing'].includes(p.phase) || batch.planVersion !== plan.planVersion || batch.chapterIds?.[batch.cursor] !== chapter.id ||
              chapter.planVersion !== batch.planVersion || chapter.state !== '已完成' || chapter.version !== attempt.revision) fail('正式交接正文尚未自动应用。');
          const { usedCalls, chapterUsed } = batch;
          if (![usedCalls, chapterUsed].every(Number.isSafeInteger) || chapterUsed < 1 || chapterUsed > usedCalls) fail('正式交接未到已保存的调用检查点。');
        } else if (formalHandoffCurrent(book, chapter) || chapter.recheck?.some(row => row.hard) || !chapter.body.trim()) {
          fail('正式交接未到已保存的检查点，或本次调用已使用。');
        }
        try { input = formalHandoffInput(book, chapter, chapter.body); } catch (error) { fail(error.message, error.failureCode); }
        if (attempt.revision !== chapter.version || writingFingerprint(input) !== attempt.fingerprint) fail('正式交接输入已变化，请重新确认后再试。', 'stale');
        markAttempt(usedHandoffAttempts, baseHandoffAttempts, attempt.id, baseFallback);
      }
    }
    const techniqueTask = task === 'technique-extract';
    if (techniqueTask) {
      const fields = ['projectId', 'sourceId', 'chunkIndex'];
      if (trial || !input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== fields.length
          || fields.some((key) => !Object.hasOwn(input, key)) || typeof input.projectId !== 'string' || !input.projectId
          || typeof input.sourceId !== 'string' || !input.sourceId || !Number.isSafeInteger(input.chunkIndex) || input.chunkIndex < 0) fail('范本拆解请求无效。');
      techniqueBook(input.projectId);
      if ([...requests.values()].some((item) => item.formalBook || item.technique)) fail('已有正式任务或范本提取正在进行，请稍后再试。');
      const source = store.getReferenceSource(input.projectId, input.sourceId);
      if (!source) fail('范本原文不存在，可能已删除；请重新导入范本。');
      const chunks = sourceChunks(source.text);
      const chunk = chunks[input.chunkIndex];
      if (!chunk) fail('要提取的范本分块不存在。');
      technique = { projectId: input.projectId, sourceId: input.sourceId, chunkIndex: input.chunkIndex, source, chunk, chunks };
      input = chunkPromptInput(chunk, chunks.length);
    }
    const migrationTask = typeof task === 'string' && task.startsWith('migration-');
    if (migrationTask) {
      const allowed = ['migration-extract', 'migration-merge', 'migration-abstract', 'migration-map', 'migration-settings', 'migration-review'];
      if (!allowed.includes(task) || trial || !input || typeof input !== 'object' || Array.isArray(input) || typeof input.projectId !== 'string') fail('AI 读书模型请求无效。');
      const book = JSON.parse(store?.getSnapshot() ?? 'null')?.projects.find(item => item.id === input.projectId);
      if (!book?.migration) fail('当前作品不是参考旧书作品。');
      if (['migration-map', 'migration-settings', 'migration-review'].includes(task) && !book.migration.profile?.confirmedAt) fail('旧书结构尚未确认。');
      if (task === 'migration-review' && !book.production?.plan) fail('写作计划应用后才能点评正文。');
    }
    const transport = stub ? testTransports.trialTransport
      : task === 'material-chapter-split' ? testTransports?.materialTransport : techniqueTask ? testTransports?.techniqueTransport : migrationTask ? testTransports?.migrationTransport : task === 'draft' ? testTransports?.draftTransport : task === 'assistant' ? testTransports?.assistantTransport : formal ? testTransports?.formalTransport : formalChapter || formalRepair ? testTransports?.formalWritingTransport : formalHandoff ? testTransports?.formalHandoffTransport : task === 'revise' ? testTransports?.revisionTransport : undefined;
    let connection;
    try { connection = transport ? null : await credentials.resolveLine(line); }
    catch (error) { if (withRoute) error.modelRoute = route; throw error; }
    const controller = new AbortController();
    if (stub) controller.trialChapter = input.chapterId;
    if (formal || formalChapter || formalRepair || formalHandoff) controller.formalBook = inputBookId;
    const taskBookId = inputBookId ?? (typeof input?.projectId === 'string' ? input.projectId : '');
    const taskKind = formal ? 'prepare' : formalChapter || formalRepair ? 'writing' : formalHandoff ? 'handoff'
      : migrationTask ? (['migration-map', 'migration-settings', 'migration-review'].includes(task) ? 'migration-map' : 'migration-analysis')
        : task === 'assistant' ? 'assistant' : '';
    if (taskBookId && taskKind) { controller.taskBook = taskBookId; controller.taskKind = taskKind; }
    if (techniqueTask) controller.technique = true;
    requests.set(requestId, controller);
    const config = stub ? { mode: 'live', model: testTransports.trialModel } : transport ? { mode: 'live', model: testTransports.formalModel, line } : connection;
    // Same record path; the trial archive is owned by the trial directory.
    const trace = stub ? { ...trialTrace, enabled: modelTrace.enabled, warn: () => { trialTrace.warn(); modelTrace.warn(); } } : modelTrace;
    const routed = result => withRoute ? { __inkstoneModelRoute: true, value: result, route } : result;
    const finish = result => {
      if (completedWriting && typeof result?.text === 'string' && result.text.trim() && !result.report?.trim?.()) {
        const { book, batch, chapter, attempt } = completedWriting;
        completedWritingParts.set(attempt.id, writingFingerprint([book.id, batch.id, chapter.id, [...batch.parts, result.text.trim()].join('\n\n')]));
        if (completedWritingParts.size > 1000) completedWritingParts.delete(completedWritingParts.keys().next().value);
      }
      if (completedRepair && Array.isArray(result?.paragraphs)) {
        const { book, batch, chapter, repair } = completedRepair;
        primeTechniqueSources(book.id);
        const body = applyProseRepair(repair.body, result, book, chapter);
        completedWritingParts.set(batch.attempt.id, writingFingerprint([book.id, batch.id, chapter.id, body]));
        repairedWritingAttempts.add(batch.attempt.id);
      }
      return result;
    };
    const finalizeTechnique = (result) => {
      const check = validateTechniqueExtraction(result, technique.chunk);
      if (check.errors.length) return { errors: check.errors };
      const now = new Date().toISOString();
      const cards = [];
      for (const item of check.items) {
        const { evidence, ...fields } = item;
        const cardId = 'tech-' + randomUUID();
        const card = normalizeTechniqueCard({ ...fields, id: cardId, revision: 1, status: 'draft', enabled: true, provenance: 'extracted', sourceId: technique.sourceId, createdAt: now, updatedAt: now });
        if (!card) continue;
        store.putCardEvidence(technique.projectId, cardId, technique.sourceId, evidence);
        cards.push(card);
      }
      store.markSourceExtracted(technique.projectId, technique.sourceId, technique.chunkIndex);
      return { value: { items: cards, rejected: check.rejected, chunkIndex: technique.chunkIndex, ...(Array.isArray(check.rejectedReasons) && check.rejectedReasons.length ? { rejectedReasons: check.rejectedReasons.slice(0, 5) } : {}) } };
    };
    const callModel = (modelInput) => runModel(config, task, modelInput, controller.signal, trace, transport ?? testTransports?.lineCheckTransport, !transport && connection?.source !== 'cloud' ? (record) => recordDiagnosis(config.line, record) : undefined, inspectReply);
    try {
      let result, corrected = false;
      try { result = await callModel(input); }
      catch (firstError) {
        if (!techniqueTask || !['syntax', 'structure'].includes(firstError?.failureCode)) throw firstError;
        corrected = true;
        const reason = firstError.failureCode === 'syntax' ? '回包不是合法 JSON，请按契约修正格式后重发完整 JSON' : '回包结构不符合契约，请修正字段后重发完整 JSON';
        result = await callModel(chunkPromptInput(technique.chunk, technique.chunks.length, [reason]));
      }
      if (techniqueTask) {
        let finalized = finalizeTechnique(result);
        if (finalized.errors && !corrected) {
          corrected = true;
          result = await callModel(chunkPromptInput(technique.chunk, technique.chunks.length, finalized.errors.slice(0, 4)));
          finalized = finalizeTechnique(result);
        }
        if (finalized.errors) fail('范本拆解结果未通过校验：' + finalized.errors.slice(0, 3).join('；') + '。已保留此前完成的块，可重试本块或剩余块。', 'structure');
        return routed(finalized.value);
      }
      return routed(finish(result));
    }
    catch (error) {
      let failure = error;
      // 凭据过期或服务端轮换后，换一次新密钥重试，不要求作者重新登录。
      if (connection?.source === 'cloud' && [401, 403].includes(error?.upstreamStatus) && !controller.signal.aborted) {
        try {
          credentials.invalidate();
          const retry = await credentials.resolveLine(line);
          const retried = await runModel(retry, task, input, controller.signal, trace, undefined, retry.source !== 'cloud' ? (result) => recordDiagnosis(retry.line, result) : undefined, inspectReply);
          if (techniqueTask) {
            const finalized = finalizeTechnique(retried);
            if (finalized.errors) fail('范本拆解结果未通过校验：' + finalized.errors.slice(0, 3).join('；'), 'structure');
            return routed(finalized.value);
          }
          return routed(finish(retried));
        } catch (retryError) { failure = retryError; }
      }
      const name = connection?.name ?? credentials.catalog().lines.find((item) => item.lineId === line)?.name;
      if (typeof task === 'string' && (task.startsWith('migration-') || task === 'technique-extract')) {
        const code = failure.failureCode;
        const reason = failure.transportHint ? transportFailureCopy(code, failure.transportHint)[0] : failure.message;
        const lineName = line && Object.hasOwn(lines, line) ? lineLabel(line) : name;
        const formatLabel = task === 'technique-extract' ? '范本拆解' : 'AI 读书';
        const detailText = ['syntax', 'structure', 'incomplete'].includes(code) ? '模型回包未通过' + formatLabel + '格式校验（去内容化诊断）。' : '';
        const cleanDiagnostic = { failureCode: code, code, task, lineLabel: lineName, model: lineModel(line), httpStatus: failure.diagnostic?.httpStatus ?? null, responseBytes: failure.diagnostic?.responseBytes ?? null, redacted: true };
        fail(lineName ? `${lineName}：${reason}` : reason, code, failure.transportHint, detailText, cleanDiagnostic, withRoute ? { modelRoute: route } : undefined);
      }
      const message = failure.transportHint ? transportFailureCopy(failure.failureCode, failure.transportHint).join(' ') : failure.message;
      const detail = failure.authorDetail && failure.failureCode === 'rejected' ? lineLabel(line) + '：' + failure.authorDetail : failure.authorDetail;
      const lineName = line && Object.hasOwn(lines, line) ? lineLabel(line) : name;
      const diagnostic = failure.diagnostic && lineName && !failure.diagnostic.lineLabel
        ? { ...failure.diagnostic, lineLabel: lineName } : failure.diagnostic;
      fail(name ? `${name}：${message}` : message, failure.failureCode, failure.transportHint, detail, diagnostic, withRoute ? { modelRoute: route } : undefined);
    }
    finally { requests.delete(requestId); }
  });
  handle('model:cancel', (requestId) => requests.get(requestId)?.abort());
}

function createWindow() {
  const { width, height } = platform.window.defaultSize(screen.getPrimaryDisplay().workAreaSize);
  win = new BrowserWindow({ title: PRODUCT_DISPLAY_NAME + ' · Inkstone 写作工作台', width, height, minWidth: 490, minHeight: 480, show: false, autoHideMenuBar: true, backgroundColor: '#eeecec',
    // 打包后窗口与任务栏图标由 exe 自带图标承担；design/ 不进 asar，故只在开发态传路径。
    ...(app.isPackaged ? {} : { icon: fileURLToPath(new URL('../../design/icon/inkstone-icon-512.png', import.meta.url)) }),
    webPreferences: { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)), additionalArguments: allowTestProviders ? ['--inkstone-test-transports'] : [], contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  const current = win;
  const closeController = createCloseController({
    app, window: current, home,
    sendPrepareClose: () => current.webContents.send('workspace:prepare-close'),
    confirmUnsaved: () => dialog.showMessageBoxSync(current, {
      type: 'warning', title: PRODUCT_DISPLAY_NAME, message: '有修改未能保存到本地。',
      detail: '可以留在工作台导出备份。如果直接退出，未保存的修改会丢失。',
      buttons: ['留在工作台', '不保存并退出'], defaultId: 0, cancelId: 0,
    }) === 1,
    isQuitting: () => lifecycle.quitting,
    cancelQuit: () => lifecycle.cancelQuit(),
  });
  ipcMain.removeHandler('workspace:close-ready');
  handle('workspace:close-ready', (saved) => closeController.ready(saved));
  current.webContents.on('context-menu', (_event, params) => {
    const template = editContextMenuTemplate(params);
    if (template.length) Menu.buildFromTemplate(template).popup({ window: current });
  });
  current.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  current.webContents.on('will-navigate', (event, url) => { if (url !== home) event.preventDefault(); });
  current.webContents.on('will-attach-webview', (event) => event.preventDefault());
  current.on('closed', () => { abortAll(); migration?.abort(); win = null; });
  current.once('ready-to-show', () => current.show());
  void current.loadURL(home).catch(() => { dialog.showErrorBox(PRODUCT_DISPLAY_NAME, '无法加载写作工作台。'); app.quit(); });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  let cleared;
  try { cleared = !trial && clearPendingData(app); }
  catch (error) {
    console.error(error.message);
    dialog.showErrorBox(PRODUCT_DISPLAY_NAME + ' · 清除数据未完成', error.message + '\n\n未打开工作台。请解除占用或修正权限后重新启动纸间。');
    app.exit(1);
  }
  if (cleared !== undefined) app.whenReady().then(async () => {
    // 数据目录换了先问作者，再碰数据库；只提示，不搬家。
    confirmDataLocation();
    // 试用启动：打开数据库之前再核对一次（数据目录没变、路径上没有链接、数据库与旁路文件不是链接或硬链接）。
    if (trial && !verifyTrialStorage(trial, { app }).ok) { app.exit(1); return; }
    const directory = app.getPath('userData');
    try {
      const database = join(directory, 'writing.sqlite');
      store = openStore(database);
      appConfig = createAppConfig(directory);
      // 岗位选用的线路与线路模型只从本机配置来；文件里不认识的键值在校验里被丢掉。
      setRoleLines(appConfig.get().roleLines);
      setLineModels(appConfig.get().lineModels);
      // 安装包自带的模型密钥：在数据目录之外，清除数据不会删它；作者填过自己的密钥就以自己的为准。
      // 试用与自动化用 --user-data-dir 指向隔离目录：那里只跑合成数据、不调真实模型，因此不注入内置密钥。
      const isolated = process.argv.some((arg) => arg.startsWith('--user-data-dir'));
      const builtinKeys = isolated ? {} : readBuiltinKeys({ packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath });
      if (app.isPackaged && !isolated && Object.entries(gateways).some(([id, gateway]) => gateway.builtin && !builtinKeys[id])) console.error('纸间：安装包里缺少线路内置密钥，需要作者自己填密钥。');
      credentials.attach({
        config: appConfig,
        local: { store, builtin: builtinKeys, keySource: () => appConfig.get().localKeySource, gatewayKeySources: () => appConfig.get().gatewayKeySources },
        cloud: {
          secrets: openCloudSession({ file: join(directory, 'account.bin') }),
          fetch: globalThis.fetch,
        },
      });
      modelTrace = createModelTrace(directory);
      // 更新管理器：清单来自公开更新仓库（环境变量仅用于测试覆盖），离线试用与不支持应用内更新的平台不查。只检查，下载与安装由作者点击触发。
      const updateSource = resolveUpdateSource(process.env, platform.id);
      updates = offlineTrial || !inAppUpdateEnabled(platform) ? null : createUpdateManager({
        version: app.getVersion(), manifestUrl: updateSource.manifestUrl, allowLoopback: updateSource.allowLoopback,
        channel: updateChannel, platform: platform.id, arch: process.arch,
        directory: join(directory, 'updates'), openPath: (path) => shell.openPath(path),
        notify: (state) => { if (win && !win.isDestroyed()) win.webContents.send('update:state', state); },
      });
      if (isolatedTestProfile) await openTrialStore();
    } catch (error) {
      dialog.showErrorBox(PRODUCT_DISPLAY_NAME + ' · 无法打开工作区', [error?.publicMessage || '无法安全打开数据库。请检查目录是否可写、数据库是否被占用。', '数据目录：' + directory, '未打开其他工作区。请关闭纸间，并保留现有数据库、旁路文件和升级快照。'].join('\n\n'));
      app.exit(1);
      return;
    }
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    protocol.handle('zhijian', async (request) => {
      const url = new URL(request.url);
      const asset = url.hostname === 'workspace' && request.method === 'GET' ? assetFor(url.pathname) : null;
      if (!asset) return new Response(null, { status: 404 });
      const bytes = await readFile(asset[0]);
      return new Response(bytes, { headers: {
        'Content-Type': `${asset[1]}; charset=utf-8`,
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
      } });
    });
    registerHandlers();
    applyApplicationMenu({ platform, Menu, appName: PRODUCT_DISPLAY_NAME });
    createWindow();
    // 启动后静默直连检查一次：不弹窗、不阻塞窗口、不进入备用多 IP 流程，失败只在日志里留一条。
    void updates?.check({ manual: false });
    if (!offlineTrial && appConfig.get().modelSource === 'cloud') void credentials.refresh();
    app.on('activate', () => { if (!win) createWindow(); });
  }).catch(() => { dialog.showErrorBox(PRODUCT_DISPLAY_NAME, '无法打开本地工作区数据库。'); app.quit(); });
  app.on('will-quit', () => { abortAll(); store?.close(); trialStore?.close(); });
}

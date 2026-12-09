import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, session, shell } from 'electron';
import { open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModel } from '../model-access/service.mjs';
import { lineFor, lines, packyModelConfig } from '../model-access/routes.js';
import { openStore } from './storage/store.mjs';
import { desktopDatabasePath } from './storage/data-path.mjs';
import { clearPendingData, scheduleClearData } from './storage/clear-data.mjs';
import { browserMigration } from '../project-transfer/migrate.mjs';
import { maxBackup } from '../project-transfer/backup.js';
import { assetFor } from '../workspace/assets.mjs';
import { applyTrialGuard, verifyTrialStorage } from './trial/guard.mjs';
import { LIVE_TRIAL_FLAG, OFFICIAL_APP_NAME } from './trial/paths.mjs';

// 受保护的试用启动：在任何数据、配置、数据库初始化之前核对隔离目录；正常启动（没有 --zhijian-trial）不受影响。
const trial = applyTrialGuard({ app });
const offlineTrial = trial && !process.argv.includes(LIVE_TRIAL_FLAG);

const home = 'zhijian://workspace/';
protocol.registerSchemesAsPrivileged([{ scheme: 'zhijian', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const initialAppName = app.getName();
app.setName(OFFICIAL_APP_NAME);
app.setAppUserModelId('app.zhijian.writing');
const requests = new Map();
let store;
let win;
let migration;

function credential() {
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) return null;
  const encrypted = store.getCredential();
  return encrypted ? safeStorage.decryptString(Buffer.from(encrypted)) : null;
}

function abortAll() {
  for (const request of requests.values()) request.abort();
  requests.clear();
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!win || event.sender !== win.webContents || !event.senderFrame || event.sender.mainFrame !== event.senderFrame || event.senderFrame.url !== home) return { ok: false, error: '无权限执行此操作。' };
    try { return { ok: true, value: await handler(...args) }; }
    catch (error) { return { ok: false, error: error?.publicMessage || '桌面应用无法完成此操作。' }; }
  });
}

function fail(publicMessage) { throw Object.assign(new Error(publicMessage), { publicMessage }); }

function registerHandlers() {
  handle('workspace:can-clear-data', () => !trial);
  handle('workspace:clear-data', (confirmation) => {
    if (trial || confirmation !== '清除') fail('请从正常桌面入口启动，并输入「清除」。');
    try { scheduleClearData(app); }
    catch (error) { fail('无法登记清除请求：' + error.message); }
    app.relaunch();
    abortAll();
    migration?.abort();
    store.close();
    app.exit(0);
  });
  handle('workspace:load', () => store.getSnapshot());
  handle('workspace:save', (snapshot) => { store.putSnapshot(snapshot); return true; });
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
    const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').replace(/[. ]+$/u, '').slice(0, 100) || '作品';
    const result = await dialog.showSaveDialog(win, { title: '导出作品', defaultPath: `${name}.${format}`, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
    if (result.canceled) return false;
    await writeFile(result.filePath, text, 'utf8');
    return true;
  });
  handle('model:status', () => {
    if (offlineTrial) return { mode: 'demo', lines };
    try { return { mode: credential() ? 'live' : store.getCredential() ? 'invalid' : 'demo', lines }; }
    catch { return { mode: 'invalid', lines }; }
  });
  handle('model:configure', (action, key) => {
    if (offlineTrial) fail('离线试用不保存模型密钥；如需真实使用，请运行 npm run trial -- --live。');
    if (action === 'clear') { abortAll(); store.removeCredential(); return true; }
    if (action !== 'save' || typeof key !== 'string' || !/^[\x21-\x7e]{8,1024}$/u.test(key)) fail('请输入有效的 API 密钥。');
    if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) fail('系统无法加密保存密钥。');
    store.putCredential(safeStorage.encryptString(key));
    return true;
  });
  handle('model:generate', async (requestId, task, input) => {
    if (offlineTrial) fail('离线试用不调用真实模型；如需真实使用，请运行 npm run trial -- --live。');
    const line = lineFor(task);
    if (!line || typeof requestId !== 'string' || !/^[a-f\d-]{36}$/u.test(requestId) || requests.has(requestId) || requests.size >= 3) fail('模型任务无法启动。');
    const key = credential();
    if (!key) fail('请先在「模型线路」中保存 API 密钥。');
    const controller = new AbortController();
    requests.set(requestId, controller);
    try { return await runModel(packyModelConfig(line, key), task, input, controller.signal); }
    catch (error) { fail(`${lines[line].name}：${error.message}`); }
    finally { requests.delete(requestId); }
  });
  handle('model:cancel', (requestId) => requests.get(requestId)?.abort());
}

function createWindow() {
  win = new BrowserWindow({ title: '纸间', width: 1440, height: 960, minWidth: 490, minHeight: 480, show: false, autoHideMenuBar: true, backgroundColor: '#eeecec',
    webPreferences: { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  const current = win;
  let closePending = false;
  let closeApproved = false;
  current.on('close', (event) => {
    if (closeApproved || current.webContents.getURL() !== home || current.webContents.isCrashed()) return;
    event.preventDefault();
    if (closePending) return;
    closePending = true;
    current.webContents.send('workspace:prepare-close');
  });
  ipcMain.removeHandler('workspace:close-ready');
  handle('workspace:close-ready', (saved) => {
    if (!closePending) return;
    closePending = false;
    if (saved !== true && dialog.showMessageBoxSync(current, {
      type: 'warning', title: '纸间', message: '有修改未能保存到本地。',
      detail: '可以留在工作台导出备份。如果直接退出，未保存的修改会丢失。',
      buttons: ['留在工作台', '不保存并退出'], defaultId: 0, cancelId: 0,
    }) !== 1) return;
    closeApproved = true;
    current.close();
  });
  current.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  current.webContents.on('will-navigate', (event, url) => { if (url !== home) event.preventDefault(); });
  current.webContents.on('will-attach-webview', (event) => event.preventDefault());
  current.on('closed', () => { abortAll(); migration?.abort(); win = null; });
  current.once('ready-to-show', () => current.show());
  void current.loadURL(home).catch(() => { dialog.showErrorBox('纸间', '无法加载写作工作台。'); app.quit(); });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  let cleared;
  try { cleared = !trial && clearPendingData(app); }
  catch (error) {
    console.error(error.message);
    dialog.showErrorBox('纸间 · 清除数据未完成', error.message + '\n\n未打开工作台。请解除占用或修正权限后重新启动纸间。');
    app.exit(1);
  }
  app.whenReady().then(() => {
    // 试用启动：打开数据库之前再核对一次（数据目录没变、路径上没有链接、数据库与旁路文件不是链接或硬链接）。
    if (trial && !verifyTrialStorage(trial, { app }).ok) { app.exit(1); return; }
    const directory = app.getPath('userData');
    try {
      const database = trial || cleared ? join(directory, 'writing.sqlite') : desktopDatabasePath(directory, app.getPath('appData'), initialAppName);
      store = openStore(database);
    } catch (error) {
      dialog.showErrorBox('纸间 · 无法打开工作区', [error?.publicMessage || '无法安全打开数据库。请检查目录是否可写、数据库是否被占用。', '数据目录：' + directory, '未切换到示例工作区。请关闭纸间，并保留现有数据库、旁路文件和升级快照。'].join('\n\n'));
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
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  }).catch(() => { dialog.showErrorBox('纸间', '无法打开本地工作区数据库。'); app.quit(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => { abortAll(); store?.close(); });
}

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statfsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_GUID,
  buildNsisArgs,
  defaultInstallDir,
  formatBytes,
  formatFreeSpace,
  initialInstallState,
  normalizeInstallDir,
  parseLaunchArgs,
  parseRegQueryValue,
  reduce,
} from './core.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const launch = parseLaunchArgs(process.argv.slice(1));
const meta = readMeta();
let win = null;
let child = null;
let aborting = false;
let allowClose = false;
let state = null;
let demoTimers = [];
const ALLOWED_ACTIONS = new Set(['NEXT', 'BACK', 'SET_PATH', 'START', 'RETRY', 'BACK_TO_LOCATION', 'SET_RUN_OPEN', 'CANCEL_INSTALL']);

function readMeta() {
  try {
    return JSON.parse(readFileSync(path.join(__dirname, 'installer-meta.json'), 'utf8'));
  } catch {
    return {};
  }
}

function version() {
  return typeof meta.version === 'string' && meta.version ? meta.version : '0.3.10';
}

function installSizeBytes() {
  const value = Number(meta.installSizeBytes);
  return Number.isFinite(value) && value > 0 ? value : 326 * 1024 * 1024;
}

function innerSetupPath() {
  if (launch.innerSetup) return launch.innerSetup;
  if (process.env.INKSTONE_INNER_SETUP) return process.env.INKSTONE_INNER_SETUP;
  return path.join(process.resourcesPath, 'inkstone-inner-setup.exe');
}

function queryReg(root, name) {
  try {
    const result = spawnSync('reg.exe', ['query', root + '\\Software\\' + APP_GUID, '/v', name], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) return '';
    return parseRegQueryValue(result.stdout, name);
  } catch {
    return '';
  }
}

function existingInstallDir() {
  for (const root of ['HKCU', 'HKLM']) {
    const value = queryReg(root, 'InstallLocation');
    if (value) {
      const normalized = normalizeInstallDir(value);
      if (normalized.ok) return normalized.value;
    }
  }
  return '';
}

function driveRoot(target) {
  const match = /^([A-Za-z]:)\\/u.exec(String(target ?? ''));
  return match ? match[1] + '\\' : null;
}

function freeSpaceText(target) {
  const root = driveRoot(target);
  if (!root) return '';
  try {
    const stats = statfsSync(root);
    return formatFreeSpace(Number(stats.bavail) * Number(stats.bsize));
  } catch {
    return '';
  }
}

function publish(next) {
  state = next;
  if (win && !win.isDestroyed()) win.webContents.send('installer:state', state);
  return state;
}

function clearDemoTimers() {
  for (const timer of demoTimers) clearTimeout(timer);
  demoTimers = [];
}

function runDemoInstall() {
  clearDemoTimers();
  const schedule = (ms, run) => demoTimers.push(setTimeout(run, ms));
  schedule(420, () => { if (state?.page === 'installing' && !state.failure) publish(reduce(state, { type: 'PHASE', phase: 'write' })); });
  schedule(1080, () => { if (state?.page === 'installing' && !state.failure) publish(reduce(state, { type: 'PHASE', phase: 'finish' })); });
  schedule(1500, () => { if (state?.page === 'installing' && !state.failure) publish(reduce(state, { type: 'COMPLETE', verified: true })); });
}

function beginStart() {
  if (launch.demo) {
    runDemoInstall();
    return;
  }
  const started = startInstall(state.installDir);
  if (!started.ok) publish(reduce(state, { type: 'FAIL', message: started.message }));
}

function startInstall(installDir) {
  if (child) return { ok: false, message: '安装正在进行，请稍候。' };
  let args;
  let normalized;
  try {
    normalized = normalizeInstallDir(installDir);
    if (!normalized.ok) return { ok: false, message: normalized.error };
    args = buildNsisArgs(normalized.value);
  } catch (error) {
    return { ok: false, message: error.message };
  }
  const setup = innerSetupPath();
  if (!existsSync(setup)) return { ok: false, message: '找不到安装内核程序，请重新下载完整的安装包。' };
  aborting = false;
  let finished = false;
  const process = spawn(setup, args, { windowsHide: true, stdio: 'ignore' });
  child = process;
  process.once('spawn', () => {
    if (!finished && state?.page === 'installing' && !state.failure) publish(reduce(state, { type: 'PHASE', phase: 'write' }));
  });
  process.once('error', (error) => {
    if (finished) return;
    finished = true;
    child = null;
    publish(reduce(state, { type: 'FAIL', message: '无法启动安装程序：' + (error?.message || '未知错误') + '。' }));
  });
  process.once('exit', (code) => {
    if (finished) return;
    finished = true;
    child = null;
    if (aborting) {
      aborting = false;
      publish(reduce(state, { type: 'FAIL', cancelled: true, message: '已取消安装。已写入的文件可能不完整，请重新运行安装程序完成安装。' }));
      return;
    }
    if (code !== 0) {
      publish(reduce(state, { type: 'FAIL', message: '安装未能完成（退出码 ' + String(code) + '）。请关闭 Inkstone 后重试，或重新运行安装程序。' }));
      return;
    }
    const exe = path.join(normalized.value, 'Inkstone.exe');
    if (!existsSync(exe)) {
      publish(reduce(state, { type: 'FAIL', message: '安装进程已结束，但没有在目标文件夹找到 Inkstone.exe。请检查安装位置或磁盘空间后重试。' }));
      return;
    }
    publish(reduce(state, { type: 'PHASE', phase: 'finish' }));
    setTimeout(() => {
      if (state?.page === 'installing' && !state.failure) publish(reduce(state, { type: 'COMPLETE', verified: true }));
    }, 180);
  });
  return { ok: true };
}

function cancelInstall() {
  if (!child || child.exitCode !== null) return { ok: false };
  aborting = true;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    try { child.kill(); } catch {}
  }
  return { ok: true };
}

function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 720,
    height: 480,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: launch.demo || !app.isPackaged,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('close', (event) => {
    if (allowClose) return;
    if (child && child.exitCode === null && !child.killed) {
      event.preventDefault();
      win.webContents.send('installer:close-request');
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

ipcMain.handle('installer:init', () => {
  const existing = launch.demo ? '' : existingInstallDir();
  const fallback = defaultInstallDir();
  const installDir = existing || (fallback.ok ? fallback.value : '');
  const sizeText = formatBytes(installSizeBytes());
  const freeText = launch.demo && launch.demoPage ? '62.3 GB' : freeSpaceText(installDir);
  state = initialInstallState({
    installDir,
    demo: launch.demo,
    demoPage: launch.demoPage,
    sizeText,
    freeText,
    version: version(),
  });
  return { state, version: version() };
});

ipcMain.handle('installer:action', async (_event, rawAction) => {
  if (!rawAction || typeof rawAction !== 'object' || !ALLOWED_ACTIONS.has(rawAction.type)) return state;
  const action = { type: rawAction.type };
  if (rawAction.type === 'SET_PATH' || rawAction.type === 'START') action.path = typeof rawAction.path === 'string' ? rawAction.path.slice(0, 500) : '';
  if (rawAction.type === 'SET_RUN_OPEN') action.value = Boolean(rawAction.value);

  if (rawAction.type === 'CANCEL_INSTALL') {
    if (state.page !== 'installing' || state.failure) return state;
    if (launch.demo) {
      clearDemoTimers();
      return publish(reduce(state, { type: 'FAIL', cancelled: true, message: '已取消安装。已写入的文件可能不完整，请重新运行安装程序完成安装。' }));
    }
    if (!cancelInstall()) return publish(reduce(state, { type: 'FAIL', message: '当前没有正在进行的安装。' }));
    return state;
  }

  const beforeAttempt = state.attempt;
  let next = reduce(state, action);
  if (action.type === 'SET_PATH' && next.page === 'location') {
    const freeText = launch.demo ? next.freeText : freeSpaceText(next.installDir);
    if (freeText && freeText !== next.freeText) next = { ...next, freeText };
  }
  publish(next);
  if ((action.type === 'START' || action.type === 'RETRY') && state.page === 'installing' && !state.failure && state.attempt !== beforeAttempt) {
    clearDemoTimers();
    beginStart();
  }
  return state;
});

ipcMain.handle('installer:choose-folder', async (_event, current) => {
  if (!win) return { canceled: true };
  const result = await dialog.showOpenDialog(win, {
    title: '选择安装位置',
    defaultPath: current || undefined,
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: '选择此文件夹',
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const normalized = normalizeInstallDir(result.filePaths[0]);
  return { canceled: false, path: normalized.ok ? normalized.value : result.filePaths[0] };
});

ipcMain.handle('installer:launch', (_event, installDir) => {
  if (launch.demo) return { ok: true, demo: true };
  try {
    const normalized = normalizeInstallDir(installDir);
    if (!normalized.ok) return { ok: false, message: normalized.error };
    const exe = path.join(normalized.value, 'Inkstone.exe');
    if (!existsSync(exe)) return { ok: false, message: '没有找到已安装的 Inkstone.exe。' };
    spawn(exe, [], { detached: true, stdio: 'ignore', cwd: normalized.value }).unref();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: '无法打开纸间：' + (error?.message || '未知错误') };
  }
});

ipcMain.handle('installer:close', () => {
  allowClose = true;
  clearDemoTimers();
  app.quit();
  return { ok: true };
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  clearDemoTimers();
  if (child && child.exitCode === null) cancelInstall();
});

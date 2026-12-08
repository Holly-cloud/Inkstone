// 隔离预检用的无害探针应用：它自己的默认数据目录是 %APPDATA%\zhijian-trial-probe，
// 永远不是纸间的正式数据目录；用的是与纸间完全相同的启动参数和同一份启动前保护。
// 它会真的开一个窗口、写一次本地存储与 Cookie，让 Chromium 往 profile 里落文件，
// 这样报告里才能看出「Chromium 的文件落在哪个目录」。报告写到工作区里。
import { app, BrowserWindow, session } from 'electron';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTrialGuard } from '../../../../src/desktop/trial/guard.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const reportPath = process.env.ZHIJIAN_TRIAL_PROBE_REPORT;
const report = {
  argv: process.argv,
  appData: null,
  userDataBefore: null,
  userDataAfter: null,
  guard: null,
  guardStderr: '',
  guardExitCode: null,
  actualEntries: null,
  afterEntries: null,
  declaredEntries: null,
  window: null,
  storage: null,
  error: null,
};
let exitCode = 0;

try {
  report.appData = app.getPath('appData');
  report.userDataBefore = app.getPath('userData');
  // 这里把退出与报错换成记录：探针要活到 ready，才能看到 Chromium 的启动写入落在哪里。
  report.guard = applyTrialGuard({
    app,
    stderr: { write: (line) => { report.guardStderr += line; } },
    exit: (code) => { report.guardExitCode = code; },
  });
  if (!report.guard || !report.guard.ok) exitCode = report.guardExitCode ?? 1;
  report.userDataAfter = app.getPath('userData');
} catch (error) {
  report.error = String(error?.stack || error);
  exitCode = 1;
}

const list = (dir) => {
  if (!dir) return null;
  try { return readdirSync(dir); } catch (error) { return `（读不到：${error?.code || error?.message}）`; }
};

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, width: 480, height: 320, webPreferences: { contextIsolation: true, sandbox: true } });
    await win.loadFile(join(here, 'probe.html'));
    await win.webContents.executeJavaScript('localStorage.setItem("zhijian-trial-probe", "1")');
    await session.defaultSession.cookies.set({ url: 'https://example.invalid/', name: 'zhijian-trial-probe', value: '1' });
    report.window = 'loaded';
    report.storage = 'written';
  } catch (error) {
    report.window = `（失败：${error?.message || error}）`;
  }
  await new Promise((done) => setTimeout(done, 1500));
  report.actualEntries = list(report.userDataBefore);
  report.afterEntries = list(report.userDataAfter);
  report.declaredEntries = list(process.env.ZHIJIAN_TRIAL_FALLBACK);
  try {
    if (reportPath) {
      mkdirSync(dirname(reportPath), { recursive: true });
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }
  } catch (error) {
    report.error = String(error?.stack || error);
    exitCode = 1;
  }
  app.exit(exitCode);
});

// 隔离预检：在启动纸间之前，先用一个默认数据目录无害的探针应用确认两件事：
//   1. 启动器拼的 --user-data-dir 真的被 Chromium 采纳（Chromium 自己的文件落在工作区的假目录里）；
//   2. 同一份启动前保护在这条启动路径上判定合格，并把应用数据目录切到隔离目录。
// 反例（声明的兜底目录与实际不一致）也在工作区内的假目录里跑，用来确认保护会拒绝、且写入不会外溢。
// 探针即使失败也只会写到 %APPDATA%\zhijian-trial-probe，不会碰纸间的正式数据目录。
// 这道预检不通过，就不要启动纸间。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../../../tests/fixtures/trial-temp.mjs';
import { launchTrial, trialBinary } from '../../trial-launch.mjs';
import { MARKER_FILE, TRIAL_FLAG, TRIAL_FALLBACK_ENV, TRIAL_PROFILE_FLAG, appDataDir, samePath } from '../../../src/desktop/trial/paths.mjs';

const ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const APP = fileURLToPath(new URL('./app', import.meta.url));
const BINARY = trialBinary(ROOT);
const ARTIFACTS = join(ROOT, 'tests', 'artifacts');
const PROBE_DEFAULT = join(appDataDir(), 'zhijian-trial-probe');
const CHROMIUM_ENTRIES = ['GPUPersistentCache', 'ShaderCache', 'DawnCache', 'GrShaderCache', 'GraphiteDawnCache', 'Code Cache', 'Local Storage', 'Session Storage', 'Network', 'Cookies', 'Cookies-journal', 'Crashpad', 'Local State', 'Preferences', 'DIPS', 'blob_storage', 'IndexedDB', 'Service Worker', 'shared_proto_db', 'WebStorage', 'databases', 'Cache', 'Cache_Data', 'component_crx_cache', 'Trust Tokens'];

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail == null ? '' : String(detail) });
  console.log(`${ok ? '  ✓ ' : '  ✗ '}${name}${!ok && detail != null ? ' — ' + detail : ''}`);
}

const chromiumIn = (entries) => (Array.isArray(entries) ? entries.filter((name) => CHROMIUM_ENTRIES.includes(name)) : []);
const hasSqlite = (entries) => Array.isArray(entries) && entries.includes('writing.sqlite');

function runProbe({ args, env, reportPath, timeout = 90000 }) {
  return new Promise((done) => {
    const child = spawn(BINARY, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    child.on('close', (code) => { clearTimeout(timer); done({ code, timedOut, stdout, stderr }); });
    child.on('error', (error) => { clearTimeout(timer); done({ code: null, timedOut: false, error: String(error?.message || error), stdout, stderr }); });
  });
}

if (!existsSync(BINARY)) {
  console.error(`隔离预检：找不到 Electron 可执行文件 ${BINARY}，请先在工作区里安装依赖。`);
  process.exit(1);
}

const defaultExistedBefore = existsSync(PROBE_DEFAULT);
const scenarios = [];

// 场景一：与启动器完全相同的启动方式（launchTrial），期望保护判定合格。
const { dir: baseA, cleanup: cleanA } = trialTemp(ROOT, 'trial-probe-a-');
const profileA = join(baseA, 'profile');
const fallbackA = join(baseA, 'fallback');
const reportA = join(baseA, 'report.json');
console.log(`[场景一] 正常试用启动`);
console.log(`  兜底目录 ${fallbackA}`);
console.log(`  隔离目录 ${profileA}`);
const childA = launchTrial({ binary: BINARY, root: APP, profile: profileA, fallback: fallbackA, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ZHIJIAN_TRIAL_PROBE_REPORT: reportA } });
let outA = '';
let errA = '';
childA.stdout.on('data', (chunk) => { outA += chunk; });
childA.stderr.on('data', (chunk) => { errA += chunk; });
const exitA = await new Promise((done) => {
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; childA.kill(); }, 90000);
  childA.on('close', (code) => { clearTimeout(timer); done({ code, timedOut }); });
  childA.on('error', (error) => { clearTimeout(timer); done({ code: null, error: String(error?.message || error) }); });
});
const report = existsSync(reportA) ? JSON.parse(readFileSync(reportA, 'utf8')) : null;
scenarios.push({ name: '正常试用启动', base: baseA, exit: exitA, report });
check('探针正常退出', exitA.code === 0 && !exitA.timedOut, `code=${exitA.code} timedOut=${exitA.timedOut} stderr=${errA.slice(0, 400)}`);
check('探针写出了报告', report !== null, reportA);
if (report) {
  const argv = report.argv.map(String);
  check('参数没有被拆开：--user-data-dir 完整落在一个参数里', argv.filter((arg) => arg === `--user-data-dir=${fallbackA}`).length === 1 && !argv.includes('--user-data-dir='), JSON.stringify(argv));
  check('参数没有被拆开：隔离目录完整落在一个参数里', argv.filter((arg) => arg === `${TRIAL_PROFILE_FLAG}=${profileA}`).length === 1 && !argv.includes(TRIAL_PROFILE_FLAG), JSON.stringify(argv));
  check('试用标记原样到达', argv.filter((arg) => arg === TRIAL_FLAG).length === 1, JSON.stringify(argv));
  check('Chromium 采纳了兜底目录（应用启动时 userData 就是它）', samePath(report.userDataBefore, fallbackA), `userDataBefore=${report.userDataBefore}`);
  check('启动前保护判定合格', report.guard?.ok === true && report.guardExitCode === null, `guard=${JSON.stringify(report.guard)} stderr=${report.guardStderr}`);
  check('数据目录已切到隔离目录', samePath(report.userDataAfter, profileA), `userDataAfter=${report.userDataAfter}`);
  check('探针真的开了窗口并写了存储', report.window === 'loaded' && report.storage === 'written', `window=${report.window} storage=${report.storage}`);
  const chromium = [...chromiumIn(report.actualEntries), ...chromiumIn(report.afterEntries)];
  check('Chromium 自己的文件落在工作区内的假目录里', chromium.length > 0, `启动目录=${JSON.stringify(report.actualEntries)} 切换后目录=${JSON.stringify(report.afterEntries)}`);
  check('两个假目录里都没有数据库（保护本身不初始化数据）', !hasSqlite(report.actualEntries) && !hasSqlite(report.afterEntries), JSON.stringify({ actual: report.actualEntries, after: report.afterEntries }));
  check('隔离目录里有保护留下的标记', Array.isArray(report.afterEntries) && report.afterEntries.includes(MARKER_FILE), JSON.stringify(report.afterEntries));
  check('探针没有报错', report.error === null, String(report.error));
  console.log(`  启动目录内容：${JSON.stringify(report.actualEntries)}`);
  console.log(`  切换后目录内容：${JSON.stringify(report.afterEntries)}`);
}

// 场景二（反例）：声明的兜底目录与实际不一致，两个目录都在工作区里；保护必须拒绝，且写入不外溢。
cleanA();
const { dir: baseB } = trialTemp(ROOT, 'trial-probe-b-');
const profileB = join(baseB, 'profile');
const actualB = join(baseB, 'actual');
const declaredB = join(baseB, 'declared');
const reportB = join(baseB, 'report.json');
console.log(`[场景二] 声明与实际不一致（反例）`);
console.log(`  实际目录 ${actualB}`);
console.log(`  声明目录 ${declaredB}`);
const exitB = await runProbe({
  args: [APP, `--user-data-dir=${actualB}`, TRIAL_FLAG, `${TRIAL_PROFILE_FLAG}=${profileB}`],
  env: { ...process.env, [TRIAL_FALLBACK_ENV]: declaredB, ZHIJIAN_TRIAL_PROBE_REPORT: reportB },
  reportPath: reportB,
});
const reportBData = existsSync(reportB) ? JSON.parse(readFileSync(reportB, 'utf8')) : null;
scenarios.push({ name: '声明与实际不一致', base: baseB, exit: exitB, report: reportBData });
check('反例：探针按保护给出的退出码退出', exitB.code === 1 && !exitB.timedOut, `code=${exitB.code} timedOut=${exitB.timedOut} stderr=${exitB.stderr?.slice(0, 300)}`);
if (reportBData) {
  check('反例：保护判定为隔离参数未生效', reportBData.guard?.ok === false && reportBData.guard?.code === 'fallback-ineffective' && reportBData.guardExitCode === 1, `guard=${JSON.stringify(reportBData.guard)}`);
  check('反例：没有切换数据目录', samePath(reportBData.userDataAfter, actualB), `userDataAfter=${reportBData.userDataAfter}`);
  check('反例：Chromium 的写入仍留在工作区的实际目录里', chromiumIn(reportBData.actualEntries).length > 0, JSON.stringify(reportBData.actualEntries));
  check('反例：声明目录里什么都没有', !Array.isArray(reportBData.declaredEntries) || reportBData.declaredEntries.length === 0, JSON.stringify(reportBData.declaredEntries));
  check('反例：没有初始化数据库', !hasSqlite(reportBData.actualEntries) && !hasSqlite(reportBData.declaredEntries), JSON.stringify({ actual: reportBData.actualEntries, declared: reportBData.declaredEntries }));
  console.log(`  实际目录内容：${JSON.stringify(reportBData.actualEntries)}`);
  console.log(`  声明目录内容：${JSON.stringify(reportBData.declaredEntries)}`);
}

check('探针自己的默认数据目录始终没有被创建（隔离参数确实被采纳）', existsSync(PROBE_DEFAULT) === defaultExistedBefore, `${PROBE_DEFAULT} 之前存在=${defaultExistedBefore} 现在存在=${existsSync(PROBE_DEFAULT)}`);

try {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, 'trial-probe-summary.json'), `${JSON.stringify({ probeDefault: PROBE_DEFAULT, defaultExistedBefore, scenarios, results }, null, 2)}\n`, 'utf8');
} catch {}

const failed = results.filter((item) => !item.ok);
console.log(`\n隔离预检：${results.length - failed.length}/${results.length} 通过`);
if (failed.length > 0) {
  console.error('隔离预检未通过：不要启动纸间，先查清兜底目录为什么没被采纳。');
  process.exitCode = 1;
}

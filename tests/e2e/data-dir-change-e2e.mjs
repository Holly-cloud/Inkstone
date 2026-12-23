// 数据目录改名演练：在隔离的临时 appData 下造旧目录与旧状态文件，用新目录名启动真正的 main.mjs。
// 提示是原生阻塞对话框，这里用 Windows UI Automation 读它的文字、按它的按钮——不改产品代码、不加测试开关。
// 临时 appData 由包装脚本在 main.mjs 之前 app.setPath('appData') 注入：Electron 的 appData 取自系统已知文件夹，不认 APPDATA 环境变量。
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { locationFile } from '../../src/desktop/storage/data-location.mjs';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { DATA_DIR_NAME } from '../../src/desktop/trial/paths.mjs';
import { skipUnless } from './helpers/platform.mjs';

if (skipUnless('win32', '依赖 Windows PowerShell UI Automation（data-dir-dialog.ps1）读取原生对话框；macOS 请手工验证数据目录变更提示。')) process.exit(0);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HELPER = path.join(ROOT, 'tests', 'e2e', 'data-dir-dialog.ps1');
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');
const ELECTRON = (await import('electron')).default;
fs.mkdirSync(ARTIFACTS, { recursive: true });

const { dir: BASE, cleanup } = trialTemp(ROOT, 'data-dir-drill-');
const APPDATA = path.join(BASE, 'appdata');
const OLD_NAME = '纸间';
const OLD = path.join(APPDATA, OLD_NAME);
const NEW = path.join(APPDATA, DATA_DIR_NAME);
const WRAPPER = path.join(BASE, 'main.mjs');
const STATE = locationFile(APPDATA);
const ENV = { ...process.env, INKSTONE_DRILL_APP_DATA: APPDATA };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail == null ? '' : String(detail) });
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (!ok && detail != null ? ' — ' + detail : ''));
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bytes = (file) => fs.readFileSync(file).toString('base64');
const state = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const launch = () => electron.launch({ executablePath: ELECTRON, args: [WRAPPER], cwd: ROOT, env: ENV, timeout: 120000 });

function helper(...args) {
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER, ...args], { encoding: 'utf8', maxBuffer: 4 << 20 }).trim();
}
function readDialog() {
  const out = helper('-List');
  return out === 'NO_DIALOG' ? null : JSON.parse(out);
}
const pressButton = (label) => helper('-Press', label);
async function waitDialog(timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const dialog = readDialog();
    if (dialog) return dialog;
    await sleep(400);
  }
  return null;
}

function prepare() {
  fs.mkdirSync(APPDATA, { recursive: true });
  seedDesktopFixture(OLD);
  fs.writeFileSync(STATE, JSON.stringify({ dir: OLD_NAME, at: '2026-12-01T00:00:00.000Z' }) + '\n');
  fs.writeFileSync(WRAPPER, [
    "import { app } from 'electron';",
    "app.setPath('appData', process.env.INKSTONE_DRILL_APP_DATA);",
    'await import(' + JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'desktop', 'main.mjs')).href) + ');',
    '',
  ].join('\n'));
}

let child = null;
let opened = null;
try {
  prepare();
  const before = { old: bytes(path.join(OLD, 'writing.sqlite')), state: state() };
  check('演练起点：旧目录有一本作品，状态文件记的是旧目录名', fs.existsSync(path.join(OLD, 'writing.sqlite')) && before.state.dir === OLD_NAME && !fs.existsSync(path.join(NEW, 'writing.sqlite')), JSON.stringify(before.state));

  // 第一次启动：应停在提示上，不建新库、不搬旧数据。
  child = spawn(ELECTRON, [WRAPPER], { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += String(chunk); });
  const dialog = await waitDialog();
  fs.writeFileSync(path.join(ARTIFACTS, 'data-dir-prompt.json'), JSON.stringify({ dialog, stderr }, null, 2), 'utf8');
  const texts = dialog ? dialog.items.map((item) => item.name) : [];
  const joined = texts.join('\n');
  check('启动时出现阻塞提示', Boolean(dialog) && dialog.title === '纸间', dialog ? dialog.title : '没有出现对话框');
  check('提示写清上次与这次的目录', joined.includes(OLD) && joined.includes(NEW), joined.replace(/\n/g, ' / ').slice(0, 300));
  check('提示写清旧目录里还有数据、不会自动搬也不会自动删', joined.includes('旧目录里还有作品数据') && joined.includes('不会自动搬') && joined.includes('不会自动删除'), joined.slice(0, 300));
  check('提示只给「退出」与「用新目录打开」两个选择', texts.includes('退出') && texts.includes('用新目录打开') && texts.filter((name) => name === '退出' || name === '用新目录打开').length === 2, texts.join(' / '));
  // Electron 在 ready 前就会把 userData 目录建出来，所以看的是主库：提示期间新目录里不能有库，旧库也要原样。
  check('提示期间没有建新库、没有搬旧数据', !fs.existsSync(path.join(NEW, 'writing.sqlite')) && bytes(path.join(OLD, 'writing.sqlite')) === before.old, fs.readdirSync(NEW).join(', '));

  const quit = pressButton('退出');
  const exited = await new Promise((resolve) => { child.once('exit', (code) => resolve(code)); setTimeout(() => resolve(null), 20000); });
  check('选择「退出」后应用直接退出，不进入界面', quit === 'CLICKED' && exited === 0, quit + ' / exit=' + exited);
  check('选择「退出」后状态文件不变，下次仍会提示', JSON.stringify(state()) === JSON.stringify(before.state) && bytes(path.join(OLD, 'writing.sqlite')) === before.old, JSON.stringify(state()));
  child = null;

  // 第二次启动：同一状态文件，选择继续。
  const launching = launch();
  const again = await waitDialog();
  check('第二次启动仍然先提示', Boolean(again), again ? again.title : '没有出现对话框');
  check('按下「用新目录打开」', pressButton('用新目录打开') === 'CLICKED', 'press');
  opened = await launching;
  const page = await opened.firstWindow();
  await page.waitForSelector('.home', { timeout: 60000 });
  check('确认后进入工作台', await page.locator('.home').isVisible());
  check('进入的是新目录的空书库，旧作品没有跟过来', await page.locator('.home-empty.home-first').isVisible() && (await page.locator('.home-card').count()) === 0, '卡片 ' + await page.locator('.home-card').count());
  await page.screenshot({ path: path.join(ARTIFACTS, 'data-dir-new-empty-home.png') });
  check('状态文件已更新为这次的目录名', state().dir === DATA_DIR_NAME && typeof state().at === 'string', JSON.stringify(state()));
  check('旧目录与旧主库原样保留', fs.existsSync(path.join(OLD, 'writing.sqlite')) && bytes(path.join(OLD, 'writing.sqlite')) === before.old, OLD);
  check('新目录有了自己的主库', fs.existsSync(path.join(NEW, 'writing.sqlite')), NEW);
  await opened.close();
  opened = null;

  const fresh = openStore(path.join(NEW, 'writing.sqlite'));
  try { check('新库是空的：旧作品没有被迁移', fresh.getSnapshot() === null); }
  finally { fresh.close(); }
  const old = openStore(path.join(OLD, 'writing.sqlite'));
  try { check('旧库里的作品仍在', JSON.parse(old.getSnapshot()).projects.length === 1); }
  finally { old.close(); }

  // 第三次启动：目录名已一致，不再打扰。
  opened = await launch();
  const quiet = await opened.firstWindow();
  await quiet.waitForSelector('.home', { timeout: 60000 });
  const lingering = readDialog();
  check('目录名一致后不再提示，也不改记录', lingering === null && (await quiet.locator('.home').isVisible()) && state().dir === DATA_DIR_NAME, '对话框：' + JSON.stringify(lingering));
} catch (error) {
  check('演练步骤执行完成', false, String(error && error.stack ? error.stack : error).split('\n').slice(0, 3).join(' | '));
} finally {
  try { await opened?.close(); } catch {}
  try { child?.kill(); } catch {}
  if (child) await sleep(2000);
  try { cleanup(); } catch {}
}

const failed = results.filter((item) => !item.ok);
fs.writeFileSync(path.join(ARTIFACTS, 'data-dir-drill.json'), JSON.stringify(results, null, 2), 'utf8');
console.log('\n==== ' + (results.length - failed.length) + '/' + results.length + ' 通过 ====');
process.exit(failed.length ? 1 : 0);

// 受保护试用启动的端到端。
//   反例：缺参、空值、拆参、重复、无效路径、兜底缺失、兜底未生效、标记非法 → 必须先于任何初始化失败（退出码 1、没有数据库、没有标记）；
//   对照：不带试用标记的启动照常工作（保护不介入）；
//   正例：正常试用能渲染、能用写作规则，重启后规则仍在，数据落在隔离目录；
//   启动器：自己先校验，不合格不启动；合格则真的把应用跑起来。
// 所有目录都建在工作区里；每个进程都带 --user-data-dir=<工作区兜底目录>，默认落点永远是工作区内的假 profile。
// 正式数据目录只作为「无效路径」参数出现一次（保护在碰文件系统之前就拒绝），本文件从不读、写或检查它。
import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialBinary } from '../../tools/trial-launch.mjs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { importDesktopFixture, openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { MARKER_FILE, TRIAL_FALLBACK_ENV, TRIAL_FLAG, TRIAL_PROFILE_FLAG, appDataDir, officialDataDir, samePath } from '../../src/desktop/trial/paths.mjs';
import { trialCount, trialDirectory } from '../../src/project/trial-production.js';
import { launchDesktop, readSnapshot, stopApp } from './helpers/desktop-session.mjs';
import { countProcesses, killProcessTree } from './helpers/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ELECTRON = trialBinary(ROOT);
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');
const OFFICIAL = officialDataDir(appDataDir());
fs.mkdirSync(ARTIFACTS, { recursive: true });

const { dir: BASE, cleanup } = trialTemp(ROOT, 'trial-e2e-run-');
const trialDir = (prefix) => fs.mkdtempSync(path.join(BASE, prefix));

const results = [];
const consoleErrors = [];
let step = '';
function check(name, ok, detail) {
  results.push({ step, name, ok: Boolean(ok), detail: detail == null ? '' : String(detail) });
  console.log(`${ok ? '  ✓ ' : '  ✗ '}${name}${!ok && detail != null ? ' — ' + detail : ''}`);
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function walkSqlite(dir) {
  const found = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.startsWith('writing.sqlite')) found.push(full);
    }
  }
  return found;
}

const electronCount = () => countProcesses('electron');

async function runNegative({ name, expectCode, extra, env, dropFallbackEnv = false, flag = TRIAL_FLAG, expectNoDir = null }) {
  step = `反例：${name}`;
  console.log(`\n[${step}]`);
  const base = trialDir('trial-e2e-neg-');
  const fallback = path.join(base, 'fallback');
  const profile = path.join(base, 'profile');
  const context = { base, fallback, profile };
  const args = [ROOT, `--user-data-dir=${fallback}`, flag, ...(extra ? extra(context) : [])];
  const environment = { ...process.env };
  if (dropFallbackEnv) delete environment[TRIAL_FALLBACK_ENV];
  else environment[TRIAL_FALLBACK_ENV] = fallback;
  if (env) Object.assign(environment, env(context));

  const started = Date.now();
  const child = spawn(ELECTRON, args, { cwd: ROOT, env: environment, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const exit = await new Promise((done) => {
    const timer = setTimeout(() => { child.kill(); done({ code: null, timedOut: true }); }, 60000);
    child.on('exit', (code) => { clearTimeout(timer); done({ code, timedOut: false }); });
    child.on('error', (error) => { clearTimeout(timer); done({ code: null, error: String(error?.message || error) }); });
  });
  const elapsed = Date.now() - started;
  check('退出码是 1', exit.code === 1 && !exit.timedOut, `code=${exit.code} timedOut=${exit.timedOut} stderr=${stderr.slice(0, 300)}`);
  check(`报错指明 ${expectCode}`, stderr.includes(`（${expectCode}）`), stderr.slice(0, 300));
  check('启动即失败，不是跑起来以后才失败', elapsed < 30000, `${elapsed}ms`);
  check('没有初始化数据库', walkSqlite(base).length === 0, JSON.stringify(walkSqlite(base)));
  check('没有留下试用标记（保护没有通过）', !fs.existsSync(path.join(fallback, MARKER_FILE)) && !fs.existsSync(path.join(profile, MARKER_FILE)));
  if (expectNoDir) check('没有创建不该建的目录', !fs.existsSync(expectNoDir), expectNoDir);
  return { name, expectCode, base, args, exit, elapsed, stdout, stderr };
}

const CASES = [
  { name: '缺参（只有试用标记）', expectCode: 'profile-missing', extra: () => [] },
  { name: '空值（--zhijian-trial-profile=）', expectCode: 'profile-empty', extra: () => [`${TRIAL_PROFILE_FLAG}=`] },
  { name: '拆参（参数与目录分成两个参数）', expectCode: 'profile-split', extra: ({ profile }) => [TRIAL_PROFILE_FLAG, profile] },
  { name: '拆参（空值后面跟着目录）', expectCode: 'profile-split', extra: ({ profile }) => [`${TRIAL_PROFILE_FLAG}=`, profile] },
  { name: '重复（两个隔离目录）', expectCode: 'profile-duplicate', extra: ({ base }) => [`${TRIAL_PROFILE_FLAG}=${path.join(base, 'a')}`, `${TRIAL_PROFILE_FLAG}=${path.join(base, 'b')}`] },
  { name: '无效路径（相对路径）', expectCode: 'profile-invalid', extra: () => [`${TRIAL_PROFILE_FLAG}=trial-relative-dir`], expectNoDir: path.join(ROOT, 'trial-relative-dir') },
  { name: '无效路径（含非法字符）', expectCode: 'profile-unusable', extra: ({ base }) => [`${TRIAL_PROFILE_FLAG}=${path.join(base, 'bad*dir')}`] },
  { name: '无效路径（父级是个文件）', expectCode: 'profile-unusable', extra: ({ base }) => { const blocker = path.join(base, 'blocker'); fs.writeFileSync(blocker, 'x', 'utf8'); return [`${TRIAL_PROFILE_FLAG}=${path.join(blocker, 'sub')}`]; } },
  { name: '无效路径（正式数据目录）', expectCode: 'profile-official', extra: () => [`${TRIAL_PROFILE_FLAG}=${OFFICIAL}`] },
  { name: '无效路径（正式数据目录的子目录）', expectCode: 'profile-official', extra: () => [`${TRIAL_PROFILE_FLAG}=${path.join(OFFICIAL, 'sub')}`] },
  { name: '兜底缺失（没有环境变量）', expectCode: 'fallback-missing', dropFallbackEnv: true, extra: ({ profile }) => [`${TRIAL_PROFILE_FLAG}=${profile}`] },
  { name: '兜底未生效（声明与实际不一致）', expectCode: 'fallback-ineffective', extra: ({ profile }) => [`${TRIAL_PROFILE_FLAG}=${profile}`], env: ({ base }) => ({ [TRIAL_FALLBACK_ENV]: path.join(base, 'declared') }) },
  { name: '标记非法（--zhijian-trial=1）', expectCode: 'flag-invalid', flag: `${TRIAL_FLAG}=1`, extra: ({ profile }) => [`${TRIAL_PROFILE_FLAG}=${profile}`] },
];

async function plainLaunch() {
  step = '对照：不带试用标记的启动';
  console.log(`\n[${step}]`);
  const base = trialDir('trial-e2e-plain-');
  const data = path.join(base, 'data');
  const launched = await launchDesktop({ root: ROOT, profile: data, mode: 'app', executablePath: ELECTRON, timeout: 90000, consoleErrors });
  const app = launched.app;
  try {
    const page = launched.page;
    await page.waitForSelector('.home', { timeout: 30000 });
    check('照常启动并渲染首次使用首页', await page.locator('.home').getByText('首次使用').isVisible() && (await page.locator('button.home-card').count()) === 0);
    check('数据落在启动参数指定的目录', fs.existsSync(path.join(data, 'writing.sqlite')));
    check('没有试用标记（保护没有介入）', !fs.existsSync(path.join(data, MARKER_FILE)));
  } finally {
    await stopApp(app);
  }
}

async function normalTrial() {
  step = '正例：正常试用';
  console.log(`\n[${step}]`);
  const base = trialDir('trial-e2e-ok-');
  const profile = path.join(base, 'profile');
  const fallback = path.join(base, 'fallback');
  const openRules = async (page) => {
    await page.locator('.wb-prep [data-action="wb-group"][data-value="rules"]').click();
    await page.locator('.wb-prep [data-action="rules-open"]').click();
  };
  const launchNormal = () => launchDesktop({ root: ROOT, profile, mode: 'trial', fallback, executablePath: ELECTRON, timeout: 90000, consoleErrors });
  seedDesktopFixture(profile);
  let launched = await launchNormal();
  let app = launched.app;
  try {
    let page = launched.page;
    await openHomeProject(page, '雾港来信');
    await page.locator('.nav [data-value="workbench"]').click();
    check('试用启动后看到顶栏与章节目录', (await page.locator('.chapter-nav .chapter-tab').count()) === 4);
    check('载入的是合成工作区', (await readBody(page)).includes('雾是从海上来的'));
    const marker = JSON.parse(fs.readFileSync(path.join(profile, MARKER_FILE), 'utf8'));
    check('标记记录了兜底目录与隔离目录', samePath(marker.fallback, fallback) && samePath(marker.profile, profile) && samePath(marker.userDataAfter, profile), JSON.stringify(marker));
    check('数据库在隔离目录里', fs.existsSync(path.join(profile, 'writing.sqlite')));
    check('兜底目录里没有数据库', !fs.existsSync(path.join(fallback, 'writing.sqlite')));
    await importDesktopFixture(app, page, base, (book) => {
      book.rules = { version: 1, counters: { rule: 1 }, settings: { autoSuggest: false, provider: 'fake' }, items: [{ id: 'rule-1', text: '备份中的旧规则', enabled: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }] };
    });
    await openRules(page);
    await page.waitForSelector('#rules-dialog[open]');
    check('备份恢复的已存规则无需理解即可显示', (await page.textContent('.rules-card .rules-text')) === '备份中的旧规则');
    await page.click('[data-action="rule-new"]');
    await page.fill('#rule-draft', '离线模式也能直接保存的规则');
    check('离线/无模型时手写规则保存按钮直接可用', await page.locator('[data-action="rule-save"]').isEnabled());
    await page.click('[data-action="rule-polish"]');
    check('点理解直接发送，不再弹同意框', (await page.locator('#dialog[open]').count()) === 0);
    await page.waitForFunction(() => document.getElementById('rules-hint').textContent.includes('助手未能理解'));
    check('离线试用不产出建议：草稿逐字保留，没有可采用的建议', (await page.inputValue('#rule-draft')) === '离线模式也能直接保存的规则' && (await page.locator('.rules-polish').count()) === 0);
    await page.click('[data-action="rule-save"]');
    await page.locator('#toast').filter({ hasText: '规则已保存并启用' }).waitFor();
    const offlineTexts = await page.locator('.rules-card .rules-text').allTextContents();
    check('离线手写规则直接保存成功', offlineTexts.join('|') === '备份中的旧规则|离线模式也能直接保存的规则', offlineTexts.join(' | '));
    await page.screenshot({ path: path.join(ARTIFACTS, 'trial-01-normal.png') });
    await stopApp(app);
    app = null;
    await wait(1500);
    launched = await launchNormal();
    app = launched.app;
    page = launched.page;
    await openHomeProject(page, '桌面验收 · 潮汐档案');
    await openRules(page);
    await page.waitForSelector('#rules-dialog[open]', { state: 'visible', timeout: 8000 });
    const texts = await page.locator('.rules-card .rules-text').allTextContents();
    check('重启后规则仍在（数据确实落在隔离目录）', texts.join('|') === '备份中的旧规则|离线模式也能直接保存的规则', texts.join(' | '));
  } finally {
    if (app) await stopApp(app);
  }
}

async function launcherChecks() {
  step = '启动器';
  console.log(`\n[${step}]`);
  const before = electronCount();
  const bad = [
    ['空值', [`${TRIAL_PROFILE_FLAG}=`], 'profile-empty'],
    ['拆参', [TRIAL_PROFILE_FLAG, path.join(ROOT, '.trial-e2e-launcher-x')], 'profile-split'],
    ['相对路径', [`${TRIAL_PROFILE_FLAG}=relative-dir`], 'profile-invalid'],
    ['正式数据目录', [`${TRIAL_PROFILE_FLAG}=${OFFICIAL}`], 'profile-official'],
  ];
  for (const [label, args, code] of bad) {
    const run = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'trial.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
    check(`启动器自己拒绝${label}（${code}）`, run.status === 1 && String(run.stderr).includes(`（${code}）`) && !String(run.stdout).includes('已启动'), `status=${run.status} stdout=${run.stdout} stderr=${run.stderr}`);
  }
  check('被拒绝时没有拉起 Electron', electronCount() === before, `${before} → ${electronCount()}`);

  const base = path.join(trialDir('trial-e2e-launcher-'), 'workspace');
  fs.mkdirSync(base);
  // Give the actual launcher its own workspace so its default fallback cannot touch a user's trial.
  for (const dir of ['src', 'tools']) fs.cpSync(path.join(ROOT, dir), path.join(base, dir), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(base, 'package.json'));
  const binaryDir = path.dirname(trialBinary(base));
  fs.mkdirSync(path.dirname(binaryDir), { recursive: true });
  fs.symlinkSync(path.dirname(ELECTRON), binaryDir, process.platform === 'win32' ? 'junction' : 'dir');
  const profile = path.join(base, 'profile');
  const fallback = path.join(base, '.trial-fallback');
  const child = spawn(process.execPath, [path.join(base, 'tools', 'trial.mjs'), `${TRIAL_PROFILE_FLAG}=${profile}`], { cwd: base, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const markerPath = path.join(profile, MARKER_FILE);
  const deadline = Date.now() + 60000;
  while ((!fs.existsSync(markerPath) || !fs.existsSync(path.join(profile, 'writing.sqlite'))) && Date.now() < deadline) await wait(300);
  check('启动器把应用跑起来了（隔离目录里出现标记）', fs.existsSync(markerPath), `stdout=${stdout} stderr=${stderr}`);
  const pid = Number((stdout.match(/pid=(\d+)/) || [])[1]);
  check('启动器报出了子进程号', Number.isInteger(pid) && pid > 0, stdout);
  check('数据库在隔离目录里', fs.existsSync(path.join(profile, 'writing.sqlite')));
  check('兜底目录里没有数据库', !fs.existsSync(path.join(fallback, 'writing.sqlite')));
  if (Number.isInteger(pid) && pid > 0) killProcessTree(pid);
  await wait(1000);
}

// 合并自 trial-production-e2e：试用中断恢复、自动应用与取消仅保留整章。
async function runTrialProduction() {
  step = '试用生产';
  console.log(`\n[${step}]`);
  const { dir, cleanup } = trialTemp(ROOT, 'trial-production-e2e-');
  const profile = path.join(dir, 'Inkstone');
  let app;
  let page;
  async function start() {
    const launched = await launchDesktop({ root: ROOT, profile, mode: 'transport', blockFetch: '试用不允许联网', executablePath: ELECTRON, timeout: 90000, consoleErrors });
    app = launched.app;
    page = launched.page;
    page.setDefaultTimeout(5000);
    await page.waitForSelector('.home');
  }
  const action = (name) => page.locator('[data-action="' + name + '"]');
  const openConsole = async () => {
    if (await page.locator('.wb-console-open').count()) return;
    await page.locator('[data-action="wb-console-toggle"]').click();
    await page.locator('.ai-control').waitFor();
  };
  const load = (scope) => readSnapshot(profile, scope);
  const traces = () => page.evaluate(async () => (await window.zhijianDesktop.modelTraces()).value);
  async function create(title) {
    await action('switcher').click();
    await action('new-project').click();
    const dialog = page.locator('#dialog');
    await dialog.waitFor();
    assert.equal(await dialog.locator('[name="modeFamily"]').count(), 4, '工作台内存在试用数据时显示第 4 张开发试用档卡');
    const measure = () => dialog.evaluate((node) => {
      const r = node.getBoundingClientRect();
      const rr = (sel) => { const b = node.querySelector(sel).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), Math.round(b.height)]; };
      return { rect: [Math.round(r.width), Math.round(r.height), Math.round(r.top)], cards: rr('[data-mode-cards]'), spec: rr('[data-spec-slot]'), aux: rr('[data-aux-slot]') };
    });
    const baseLayout = await measure();
    for (const family of ['free', 'migration', 'plan', 'migration']) {
      await dialog.locator('[name="modeFamily"][value="' + family + '"]').check();
      if (family === 'migration') await dialog.locator('[data-migration-counts] input[value="migrationSource"]').check();
      assert.deepEqual(await measure(), baseLayout, family + ' 切换时各块位置与高度应稳定');
    }
    await dialog.locator('[name="modeFamily"][value="trial"]').check();
    assert.deepEqual(await measure(), baseLayout, '切到开发试用档时各块位置与高度应稳定');
    assert.match(await dialog.locator('[data-spec-label]').innerText(), /章节数量/u);
    assert.match(await dialog.locator('[data-spec-static]').innerText(), /固定 20 章/u);
    assert.equal(await dialog.locator('[data-aux-note]').isVisible(), false);
    assert.equal(await dialog.locator('[name="materialEnabled"]').isVisible(), false);
    await page.locator('#dialog [data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.locator('#dialog [name="title"]').fill(title);
    await page.locator('#dialog [type="submit"]').click();
    await page.locator('.nav [data-value="workbench"]').click();
    await openConsole();
    await action('trial-cancel').waitFor();
  }
  async function saved() {
    await page.waitForFunction(() => !document.querySelector('[data-saved]').textContent.includes('正在保存'));
    assert.match(await page.locator('[data-saved]').innerText(), /已保存到本地/);
  }
  try {
  seedDesktopFixture(profile);
  await start();
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="workbench"]').click();
  const normalBefore = load();
  await action('model-settings').click();
  await page.locator('#developer-mode').check();
  await action('model-traces').waitFor();
  await page.locator('.dialog-head [data-action="close-dialog"]').click();
  await create('断点试用');
  await page.waitForFunction(() => document.querySelectorAll('.chapter-nav [data-state="已完成"]').length >= 2, null, { polling: 15 });
  await stopApp(app, { force: true });
  app = null;
  await start();
  assert.equal(await page.locator('.home button.home-card', { hasText: '断点试用' }).count(), 0);
  assert.deepEqual(load(), normalBefore);
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="workbench"]').click();
  const normalAfterOpen = load();
  await action('switcher').click();
  await action('pick-project').filter({ hasText: '断点试用' }).click();
  await page.locator('.nav [data-value="workbench"]').click();
  await openConsole();
  await action('trial-resume').waitFor();
  const before = (await load(trialDirectory)).projects[0];
  assert.ok(before.production.next >= 2 && before.production.next < trialCount);
  assert.ok(before.chapters.slice(before.production.next).every((chapter) => !Object.hasOwn(chapter, 'pendingDraft') && !chapter.body));
  assert.ok(before.chapters.slice(0, before.production.next).every((chapter) => chapter.body.length >= 100 && chapter.state === '已完成'));
  assert.deepEqual(load(), normalAfterOpen);
  assert.ok(fs.existsSync(path.join(profile, trialDirectory, 'writing.sqlite')));
  console.log('✓ 真实进程中断，隔离库恢复已保存检查点，无半章');
  check('试用生产：真实进程中断后恢复已保存检查点，无半章', true);
  await action('trial-resume').click();
  await page.getByText('已生成完毕', { exact: true }).waitFor();
  const book = (await load(trialDirectory)).projects[0];
  assert.equal(book.chapters.length, trialCount);
  assert.ok(book.chapters.every((chapter) => chapter.body.length >= 100 && chapter.state === '已完成' && !Object.hasOwn(chapter, 'pendingDraft')));
  const completed = (await traces()).filter((row) => row.task === 'trial-chapter' && row.status === 'ok').map((row) => JSON.parse(row.user).chapterId);
  assert.deepEqual(new Set(completed), new Set(book.chapters.map((chapter) => chapter.id)));
  for (const chapter of before.chapters.slice(0, before.production.next)) assert.equal(completed.filter((id) => id === chapter.id).length, 1);
  await action('model-settings').click();
  await action('model-traces').click();
  await page.locator('.trace-list summary').first().waitFor();
  assert.match(await page.locator('.trace-list').innerText(), /trial20-stub|trial-chapter/);
  await page.locator('.dialog-head [data-action="close-dialog"]').click();
  console.log('✓ 足量自动应用与固定线路记录；已落盘章未重复请求');
  check('试用生产：固定线路记录与已落盘章不重复请求', true);
  for (let i = 0; i < trialCount; i++) {
    const row = page.locator('.chapter-nav .chapter-tab').nth(i);
    await row.click();
    await bodyIncludes(page, '许灯');
    assert.match(await row.innerText(), /已完成/);
    assert.equal(await action('approve-chapter').count(), 0, '不再提供逐章审批入口');
  }
  await saved();
  assert.ok((await load(trialDirectory)).projects[0].chapters.every((chapter) => chapter.body && chapter.version === 1 && chapter.history.length === 0 && chapter.state === '已完成' && !Object.hasOwn(chapter, 'pendingDraft')));
  console.log('✓ 二十章均可打开且自动应用完成，无待审稿');
  check('试用生产：二十章自动应用完成并保留整章', true);
  await create('取消试用');
  await page.waitForFunction(() => Boolean(document.querySelector('.chapter-nav [data-state="已完成"]')), null, { polling: 15 });
  await action('trial-cancel').click();
  await action('trial-resume').waitFor();
  await saved();
  const cancelled = (await load(trialDirectory)).projects.find((item) => item.title === '取消试用');
  assert.equal(cancelled.production.sessionState, 'paused');
  assert.ok(cancelled.production.next > 0 && cancelled.production.next < trialCount);
  assert.ok(cancelled.chapters.slice(0, cancelled.production.next).every((chapter) => chapter.body.length >= 100 && chapter.state === '已完成' && !Object.hasOwn(chapter, 'pendingDraft')));
  assert.ok(cancelled.chapters.slice(cancelled.production.next).every((chapter) => !chapter.body && !Object.hasOwn(chapter, 'pendingDraft')));
  console.log('✓ 取消仅保留先前存好的整章，没有残留半章');
  check('试用生产：取消仅保留先前存好的整章，没有残留半章', true);
  await stopApp(app);
  app = null;

  } catch (error) {
    check('试用生产：场景执行完成', false, String(error?.message ?? error).split('\n')[0]);
  } finally {
    if (app) { try { await stopApp(app, { force: true }); } catch {} }
    cleanup();
  }
}

const negatives = [];
for (const item of CASES) negatives.push(await runNegative(item));
await plainLaunch();
await normalTrial();
await launcherChecks();
await runTrialProduction();

step = '控制台';
check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

const failed = results.filter((item) => !item.ok);
fs.writeFileSync(path.join(ARTIFACTS, 'trial-e2e-report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), total: results.length, passed: results.length - failed.length, failed: failed.length, consoleErrors, negatives: negatives.map((item) => ({ name: item.name, expectCode: item.expectCode, exit: item.exit, elapsed: item.elapsed, stderr: item.stderr.slice(0, 400) })), results }, null, 2), 'utf8');
console.log(`\n==== ${results.length - failed.length}/${results.length} 通过，失败 ${failed.length} ====`);
cleanup();
process.exit(failed.length ? 1 : 0);

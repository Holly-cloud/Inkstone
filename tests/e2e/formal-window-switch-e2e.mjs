import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPrepCard, openWorkbenchDrawer, closeWorkbenchDrawer, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject } from '../../src/project/formal-production.js';

// 筹备运行中仍可自由切换窗口/作品/设置/规则，只保留运行作品的局部写锁与单飞。
// 隔离 userData + 主进程合成桩（slow 每批 1.5s），不读 .env、不连真实模型、不碰 %APPDATA%\Inkstone。
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const shots = join(root, 'tests', 'artifacts', 'formal-window-switch');
mkdirSync(shots, { recursive: true });
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|ZHIJIAN_FORMAL_STUB|WRITING_AI_.*)$/iu.test(key)));
const stopApp = async (app) => {
  if (app?.process().exitCode !== null) return;
  const exit = once(app.process(), 'exit');
  await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 0); });
  await exit;
};

async function launch(dir) {
  const profile = join(dir, 'Inkstone');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'app-config.json'), JSON.stringify({ roleLines: { plan: 'deepseek' } }), 'utf8');
  const app = await electron.launch({ executablePath: (await import('electron')).default, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env: cleanEnv(), cwd: root });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile, '数据库与用户数据都在隔离目录里');
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('专项验收禁止联网'); }; });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(460, 480); w.setContentSize(1424, 921); });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
  const book = (title) => {
    const store = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
    try {
      const data = JSON.parse(store.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
      const item = data.projects.find(entry => entry.title === title);
      return item ? { phase: item.production.phase, usedCalls: item.production.usedCalls, plan: item.production.plan ?? null, preparation: item.production.preparation ? { state: item.production.preparation.state, index: item.production.preparation.index } : null } : null;
    } finally { store.close(); }
  };
  const until = async (probe, message, timeout = 120000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (probe()) return;
      if (Date.now() > deadline) throw new Error(message);
      await page.waitForTimeout(120);
    }
  };
  const dialogOpen = () => page.waitForFunction(() => document.querySelector('#dialog')?.open === true);
  const dialogClosed = () => page.waitForFunction(() => document.querySelector('#dialog')?.open !== true);
  return { app, page, profile, book, until, dialogOpen, dialogClosed };
}

test('筹备运行中可切换首页/作品/设置/规则/模型岗位，仅运行作品写锁与暂停后应用计划', { timeout: 180000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-window-switch-');
  let app;
  try {
    const titleA = '潮门 · 筹备切窗复现', titleB = '潮门 · 另一作品';
    const bookA = formalProject({ title: titleA, genre: '悬疑', premise: '选择的代价', defaultGoal: 2600 }, 'formal20');
    const bookB = formalProject({ title: titleB, genre: '悬疑', premise: '选择的代价' }, 'formal20');
    const profile = join(dir, 'Inkstone');
    seedDesktopFixture(profile, [bookA, bookB]);
    const view = await launch(dir);
    ({ app } = view);
    const { page, book, until, dialogOpen, dialogClosed } = view;
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
    await openHomeProject(page, titleA);
    await openPrepCard(page);

    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await page.locator('#toast').filter({ hasText: '已开始：准备第 1/' }).waitFor();
    await page.locator('.prep-live').waitFor();
    await page.screenshot({ path: join(shots, '改后-01-筹备运行中-1424x921.png') });
    assert.equal(book(titleA).phase, 'plan');

    // 1) 运行中回首页：不被拦，后台任务继续。
    await closeWorkbenchDrawer(page);
    await page.locator('.topbar .brand').click();
    await page.locator('.home-scroll').waitFor();
    await page.screenshot({ path: join(shots, '改后-02-运行中回首页-1424x921.png') });
    await until(() => book(titleA).usedCalls >= 1, '首页停留期间筹备没有跑起来');
    await openHomeProject(page, titleA);
    await openPrepCard(page);
    await page.locator('#formal-preparation-card .prep-live').waitFor();
    const callsBeforeB = book(titleA).usedCalls;

    // 2) 切换作品：弹窗打开，切到另一作品；另一作品不显示运行中进度、可编辑作品但不能重复发起任务。
    await closeWorkbenchDrawer(page);
    await page.locator('.project-switch').click();
    await dialogOpen();
    assert.equal(await page.locator('#dialog-title').innerText(), '切换作品');
    await page.screenshot({ path: join(shots, '改后-03-切换作品弹窗-1424x921.png') });
    await page.locator('#dialog [data-action="pick-project"]').filter({ hasText: titleB }).click();
    await page.waitForFunction((title) => document.querySelector('.project-switch')?.textContent.includes(title), titleB);
    await openPrepCard(page);
    assert.equal(await page.locator('#formal-preparation-card [data-prep-live]').count(), 0, '另一作品不误显运行中进度');
    assert.match(await page.locator('#formal-preparation-card').innerText(), /尚未开始/u);
    await page.screenshot({ path: join(shots, '改后-04-切到另一作品-1424x921.png') });
    // 另一作品写操作不被连坐（编辑作品窗口可打开）。
    await openWorkbenchDrawer(page, 'basics');
    await page.getByRole('button', { name: '编辑作品', exact: true }).click();
    await dialogOpen();
    assert.equal(await page.locator('#dialog-title').innerText(), '编辑作品');
    await page.locator('#dialog [data-action="close-dialog"]').first().click();
    await dialogClosed();
    // 另一作品不能重复发起筹备（单飞），给出另一作品运行中提示。
    await openWorkbenchDrawer(page, 'prep');
    await page.locator('#formal-preparation-card [data-action="production-chain"]').click();
    await page.locator('#toast').filter({ hasText: '另一作品的任务正在运行' }).waitFor();
    assert.equal(book(titleB).usedCalls, 0);
    assert.equal(book(titleB).phase, 'setup');
    // 切回原作品：运行中进度仍在、调用继续增长。
    await closeWorkbenchDrawer(page);
    await page.locator('.project-switch').click();
    await dialogOpen();
    await page.locator('#dialog [data-action="pick-project"]').filter({ hasText: titleA }).click();
    await page.waitForFunction((title) => document.querySelector('.project-switch')?.textContent.includes(title), titleA);
    await openPrepCard(page);
    await page.locator('#formal-preparation-card .prep-live').waitFor();
    await until(() => book(titleA).usedCalls > callsBeforeB, '切到另一作品后筹备没有继续推进');
    assert.equal(book(titleA).phase, 'plan');

    // 3) 高级设置弹窗、写作规则窗口、导出入口均可打开。
    await closeWorkbenchDrawer(page);
    await page.locator('.topbar [data-action="model-settings"]').click();
    await dialogOpen();
    assert.equal(await page.locator('#dialog-title').innerText(), '高级设置');
    await page.screenshot({ path: join(shots, '改后-05-高级设置弹窗-1424x921.png') });
    await page.locator('#dialog [data-action="close-dialog"]').first().click();
    await dialogClosed();
    await openWorkbenchDrawer(page, 'basics');
    assert.equal(await page.locator('[data-action="dock"][data-value="rules"]').isDisabled(), true, '准备运行中写作规则入口锁定禁用');
    await page.screenshot({ path: join(shots, '改后-06-写入锁-1424x921.png') });
    await closeWorkbenchDrawer(page);
    await page.locator('.topbar [data-action="export"]').click();
    await dialogOpen();
    assert.equal(await page.locator('#dialog-title').innerText(), '导出作品');
    await page.locator('#dialog [data-action="close-dialog"]').first().click();
    await dialogClosed();

    // 4) 模型设置页内切到岗位模型页签。
    await page.locator('.nav [data-value="models"]').click();
    await page.locator('#main .page-rail-item[data-value="roles"]').click();
    await page.waitForFunction(() => document.querySelector('#main .page-rail-item[aria-current="true"]')?.dataset.value === 'roles');
    await page.screenshot({ path: join(shots, '改后-07-模型岗位页签-1424x921.png') });
    await page.locator('.nav [data-value="workbench"]').click();
    await openWorkbenchDrawer(page, 'basics');

    // 5) 运行作品的局部写锁仍在：筹备编辑入口禁用并显示锁提示。
    assert.equal(await page.getByRole('button', { name: '编辑作品', exact: true }).isDisabled(), true, '运行中筹备编辑入口禁用');
    await page.locator('[data-prep-lock-hint]').first().waitFor();
    assert.match(await page.locator('[data-prep-lock-hint]').first().innerText(), /AI 正在生成或改写/u);
    assert.equal(await page.locator('#dialog').evaluate((node) => node.open), false, '写操作弹窗不应打开');
    await page.screenshot({ path: join(shots, '改后-08-运行中写锁提示-1424x921.png') });
    await closeWorkbenchDrawer(page);
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    await page.locator('.task-panel .task-view[data-task-state="running"] [data-action="task-pause"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-prep-live]'), null, { timeout: 20000 });
    await until(() => book(titleA).preparation?.state === 'paused', '暂停后没有保存现场');
    const paused = book(titleA);
    await page.locator('.task-panel [data-action="close-task-panel"]').click().catch(() => {});
    await page.locator('.topbar .brand').click();
    await page.locator('.home-scroll').waitFor();
    await openHomeProject(page, titleA);
    await openPrepCard(page);
    await page.locator('#formal-preparation-card .preparation-state').filter({ hasText: '已暂停' }).waitFor();
    await openWorkbenchDrawer(page, 'basics');
    assert.equal(await page.locator('[data-action="dock"][data-value="rules"]').isEnabled(), true, '暂停后写作规则恢复可编辑');
    await page.locator('[data-action="dock"][data-value="rules"]').click();
    await page.waitForFunction(() => document.querySelector('#rules-dialog')?.open === true);
    await page.locator('#rules-dialog [data-action="rules-close"]').click();
    await page.waitForFunction(() => document.querySelector('#rules-dialog')?.open !== true);
    await openWorkbenchDrawer(page, 'prep');
    await page.locator('#formal-preparation-card .button.primary').click();
    assert.equal(await page.locator('#dialog').evaluate((node) => node.open), false, '继续准备不再弹确认框');
    await page.locator('#formal-preparation-card .prep-live').waitFor();
    assert.ok(book(titleA).usedCalls >= paused.usedCalls, '继续后从已保存批次接上');

    // 7) 离页（回首页）等后台跑完：不强制跳页，完成后回到作品可见计划已应用与完整计划。
    await closeWorkbenchDrawer(page);
    await page.locator('.topbar .brand').click();
    await page.locator('.home-scroll').waitFor();
    await until(() => book(titleA).phase === 'ready', '离页后连续筹备没有跑完自动应用', 150000);
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.home-scroll').count(), 1, '后台完成后不抢走首页');
    const done = book(titleA);
    assert.ok(done.usedCalls >= 9 && done.usedCalls <= 30, '暂停中止的在途调用可能多计一次，但仍在额度内');
    assert.equal(done.plan?.outlines?.length, 20);
    await openHomeProject(page, titleA);
    await openPrepCard(page);
    await page.locator('#formal-preparation-card .preparation-state').filter({ hasText: '准备完成' }).waitFor();
    await page.screenshot({ path: join(shots, '改后-09-完成后自动应用-1424x921.png') });
  } catch (error) { console.error(error.message); throw error; }
  finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

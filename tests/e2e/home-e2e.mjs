import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { seed } from '../../src/project/example-project.js';
import { trialDirectory, trialProject } from '../../src/project/trial-production.js';
import { formalProject } from '../../src/project/formal-production.js';
import { migrationProject } from '../../src/book-migration/migration-model.mjs';
import { addRule } from '../../src/writing-rules/rules-model.mjs';
import { cleanEnv, launchDesktop, readSnapshot, stopApp } from './helpers/desktop-session.mjs';
import { openWorkbenchDrawer, closeWorkbenchDrawer } from '../fixtures/desktop-work.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
const executablePath = (await import('electron')).default;
const env = cleanEnv();
mkdirSync(artifacts, { recursive: true });
const run = mkdtempSync(join(artifacts, 'home-e2e-'));
const settingsShots = join(artifacts, 'settings-global');
mkdirSync(settingsShots, { recursive: true });
const empty = { projects: [], projectId: '', chapterId: '' };
const stamp = '2024-01-02T03:04:05.000Z';
const cards = '.home button.home-card[data-action="open-project"][data-value]';
const action = (page, name) => page.locator('[data-action="' + name + '"]');
// Inspect disk without resetting the renderer's tracked save revision via load().
const snapshot = (dir) => readSnapshot(dir);
const timeout = { timeout: 60000 };

function store(dir, data) {
  mkdirSync(dir, { recursive: true });
  const db = openStore(join(dir, 'writing.sqlite'));
  try { db.putSnapshot(JSON.stringify(data), 0); } finally { db.close(); }
}

async function desktop(name, data, check, trial) {
  const dir = join(run, name);
  mkdirSync(dir);
  if (data) store(dir, data);
  if (trial) store(join(dir, trialDirectory), { projects: [trial], projectId: trial.id, chapterId: trial.chapters[0].id });
  const start = performance.now();
  const launched = await launchDesktop({
    root,
    profile: dir,
    mode: trial ? 'transport' : 'app',
    env,
    timeout: 30000,
    beforePage: async (app) => {
      assert.deepEqual(await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged })), { profile: dir, packaged: false });
    },
  });
  const app = launched.app;
  try {
    const page = launched.page;
    page.setDefaultTimeout(10000);
    await page.locator('.home').waitFor();
    const ready = performance.now() - start;
    assert.equal(await page.evaluate(async () => (await window.zhijianDesktop.modelStatus()).value.mode), trial ? 'live' : 'unavailable');
    await check(page, app, dir, ready);
  } finally { await stopApp(app); }
}

for (const [name, data, caption] of [['first-use', null, '首次使用'], ['stored-empty', empty, '暂无作品']]) {
  test(caption + '：正常桌面首页无样稿，只呈现新建动作', timeout, async () => {
    await desktop(name, data, async (page, _app, dir) => {
      const home = page.locator('.home');
      await home.getByText(caption, { exact: true }).waitFor();
      assert.equal(await page.locator(cards).count(), 0);
      assert.deepEqual(await home.locator('[data-action]').evaluateAll((nodes) => nodes.map((node) => node.dataset.action)), ['model-settings', 'new-project']);
      const loaded = snapshot(dir);
      if (data) {
        const { projects, projectId, chapterId } = loaded;
        assert.deepEqual({ projects, projectId, chapterId }, data);
      } else assert.equal(loaded, null);
      await action(page, 'new-project').click();
      const form = page.locator('dialog[open]');
      await form.getByRole('heading', { name: '新建作品', exact: true }).waitFor();
      await form.getByRole('button', { name: '取消' }).click();
      await home.getByText(caption, { exact: true }).waitFor();
      assert.deepEqual(snapshot(dir), loaded);
      await action(page, 'new-project').click();
      await form.getByRole('radio', { name: '自由写作', exact: true }).check();
      await form.locator('[data-create-next]').click();
      await form.locator('.step[data-step="info"]').waitFor();
      await form.getByLabel('书名').fill('新建隔离作品');
      await form.getByRole('button', { name: '新建作品' }).click();
      await page.locator('.wb').waitFor();
      assert.equal(await page.locator('.page-title, .page-head').count(), 0);
      assert.deepEqual(await page.locator('.wb [aria-label="写作准备"], .wb [aria-label="正文"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), ['写作准备', '正文']);
      await openWorkbenchDrawer(page, 'basics');
      await page.getByText('作品信息还没填；可在「编辑作品」里补齐').waitFor();
      if (!data) await page.screenshot({ path: join(run, 'empty-writing-preparation.png') });
      await closeWorkbenchDrawer(page);
      const saved = snapshot(dir);
      assert.equal(saved.projects[0].id, saved.projectId);
      assert.equal(saved.projects[0].title, '新建隔离作品');
      assert.equal(saved.projects[0].lastChapterId, '');
      assert.ok(Number.isFinite(Date.parse(saved.projects[0].updatedAt)));
    });
  });
}

test('损坏主库走桌面致命错误，不启动工作台或覆盖文件', timeout, () => {
  const dir = join(run, 'corrupt');
  mkdirSync(dir);
  const db = join(dir, 'writing.sqlite');
  const corrupt = '不可覆盖的故意损坏数据库';
  const report = join(dir, 'fatal.json');
  const harness = join(dir, 'startup.mjs');
  writeFileSync(db, corrupt);
  writeFileSync(harness, [
    "import { app, dialog, BrowserWindow } from 'electron';",
    "import { writeFileSync } from 'node:fs';",
    'dialog.showErrorBox = (title, message) => writeFileSync(' + JSON.stringify(report) + ', JSON.stringify({ title, message, windows: BrowserWindow.getAllWindows().length, profile: app.getPath("userData") }));',
    'await import(' + JSON.stringify(pathToFileURL(join(root, 'src/desktop/main.mjs')).href) + ');',
  ].join('\n'));
  const result = spawnSync(executablePath, [harness, '--user-data-dir=' + dir], { cwd: root, env, timeout: 15000, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr || String(result.error ?? ''));
  const { title, message, windows, profile } = JSON.parse(readFileSync(report, 'utf8'));
  assert.match(title, /无法打开工作区/);
  assert.match(message, /未打开其他工作区/);
  assert.equal(profile, dir);
  assert.equal(windows, 0);
  assert.equal(readFileSync(db, 'utf8'), corrupt);
  assert.equal(existsSync(db + '.initialized'), false);
});

const book = structuredClone(seed.projects[0]);
Object.assign(book, { id: 'shelf-main', title: 'Ａlpha 潮汐档案', genre: '悬疑', updatedAt: stamp, lastChapterId: 'vanished-chapter', premise: '隔离夹具的全书走向。' });
book.chapters[1].body = '潮 汐\n😀6';
book.chapters[1].state = '已完成';
book.chapters[1].writingBrief = '可选的章节写作要求';
book.chapters[1].povId = 'lin';
addRule(book, '保留选填的本地规则');
const noChapters = { ...book, id: 'outline-only', title: '无章节夹具', lastChapterId: '', chapters: [], entries: [], relations: [], threads: [] };
const small = { projects: [book, noChapters], projectId: book.id, chapterId: 'vanished-chapter' };
const pick = (page, id) => page.locator(cards + '[data-value="' + id + '"]');

test('默认首页、卡片信息、失效续写位置与空章节大纲', timeout, async () => {
  await desktop('navigation', small, async (page, _app, dir) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await page.locator('.topbar').count(), 0);
    assert.equal(await page.locator('.home-topbar .home-continue, .home-topbar [data-action="open-project"]').count(), 0);
    assert.equal(await page.locator('.home-intro').innerText(), '＋ 新建作品');
    assert.equal(await page.locator('.home-intro h1, .home-intro p, .home-intro input, .home-intro select').count(), 0);
    const card = pick(page, book.id);
    const words = [...book.chapters.map(({ body }) => body).join('').replace(/\s/gu, '')].length;
    const wordLabel = new RegExp(words.toLocaleString('en-US') + '\\s*字');
    await card.getByText(wordLabel).waitFor();
    const details = await card.innerText();
    for (const text of [book.title, book.genre, '写作中', '4 章']) assert.ok(details.includes(text), details);
    assert.match(details, /雾抵达之前|无人认领的信/);
    assert.match(details, /2024/);
    for (const [width, columns] of [[1440, 3], [800, 2], [360, 1]]) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await page.locator('.home-grid').evaluate((grid) => ({
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        width: grid.getBoundingClientRect().width,
        overflow: ['.home-topbar', '.home-scroll'].some((selector) => {
          const node = document.querySelector(selector);
          return node.scrollWidth > node.clientWidth;
        }),
      }));
      assert.equal(layout.columns, columns);
      assert.equal(layout.overflow, false);
      if (width === 1440) assert.equal(layout.width, 1160);
    }
    const firstCard = page.locator(cards).first();
    await page.locator('.home-new').focus();
    await page.keyboard.press('Tab');
    assert.deepEqual(await firstCard.evaluate((node) => {
      const { outlineWidth, outlineStyle } = getComputedStyle(node);
      return [document.activeElement === node, outlineWidth, outlineStyle];
    }), [true, '2px', 'solid']);
    await card.focus();
    await page.keyboard.press('Enter');
    await page.locator('.wb').waitFor();
    assert.equal(await page.locator('.wb').evaluate(node => node === document.activeElement), true);
    await page.locator('.nav [data-value="workbench"]').click();
    assert.match(await page.locator('#chapter-heading').innerText(), /雾抵达之前/);
    assert.equal((snapshot(dir)).projects[0].updatedAt, stamp);
    await action(page, 'home').click();
    await card.waitFor();
    assert.equal(await card.evaluate((node) => node === document.activeElement), true);
    await pick(page, noChapters.id).click();
    await page.locator('.nav [data-value="workbench"][aria-current="page"]').waitFor();
    assert.equal(await page.locator('#manuscript').count(), 0);
    assert.equal((snapshot(dir)).chapterId, '');
  });
});

test('全局设置：首页常驻入口、空库打开不报错、同一弹窗与模型设置入口', timeout, async () => {
  await desktop('settings-empty', null, async (page, _app, dir) => {
    await page.setViewportSize({ width: 1424, height: 900 });
    const entry = page.locator('.home-topbar [data-action="model-settings"]');
    assert.equal(await entry.count(), 1, '空库首页只渲染一份设置入口');
    assert.equal(await entry.isVisible(), true);
    assert.equal(await entry.getAttribute('aria-label'), '设置');
    assert.equal(await entry.getAttribute('title'), '设置');
    await page.screenshot({ path: join(settingsShots, 'home-empty-settings-1424.png'), animations: 'disabled' });
    await entry.click();
    const settings = page.locator('#dialog[open]');
    await settings.getByRole('heading', { name: '高级设置', exact: true }).waitFor();
    assert.equal(await settings.locator('[data-action="open-model-page"]').count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    assert.equal(await page.locator('.home').count(), 1, '关闭后回到首页');
    assert.equal(snapshot(dir), null, '空库打开设置不写入数据');
    await entry.click();
    await settings.locator('[data-action="open-model-page"]').click();
    await page.locator('#toast', { hasText: '先新建或打开作品' }).waitFor();
    assert.equal(await page.locator('.home').count(), 1);
    assert.equal(await page.locator('#dialog[open]').count(), 1, '无作品时保留设置弹窗并给出提示');
    await page.keyboard.press('Escape');
    for (const width of [1100, 960, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(80);
      const fit = await page.locator('.home-topbar').evaluate((bar) => {
        const btn = bar.querySelector('[data-action="model-settings"]');
        const b = btn.getBoundingClientRect();
        return { visible: b.width > 0 && b.height > 0 && b.left >= 0 && b.right <= innerWidth + 0.5, overflow: bar.scrollWidth > bar.clientWidth + 1, label: getComputedStyle(btn.querySelector('span')).display !== 'none' };
      });
      assert.ok(fit.visible && !fit.overflow, width + 'px 首页设置入口可见且不溢出：' + JSON.stringify(fit));
      assert.equal(fit.label, width === 1100, width + 'px 设置文字显隐');
    }
  });
  await desktop('settings-home', small, async (page, _app, _dir) => {
    await page.setViewportSize({ width: 1424, height: 900 });
    const entry = page.locator('.home-topbar [data-action="model-settings"]');
    assert.equal(await entry.count(), 1);
    assert.equal(await page.locator('[data-action="model-settings"]').count(), 1, '首页全页只有一份设置入口');
    assert.equal((await entry.innerText()).trim(), '设置');
    await page.screenshot({ path: join(settingsShots, 'home-settings-1424.png'), animations: 'disabled' });
    await entry.click();
    const settings = page.locator('#dialog[open]');
    await settings.getByRole('heading', { name: '高级设置', exact: true }).waitFor();
    assert.equal(await settings.locator('[data-action="open-model-page"]').count(), 1);
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    assert.equal(await page.locator('.home').count(), 1);
    await entry.click();
    await settings.locator('[data-action="open-model-page"]').click();
    await page.locator('.model-page').waitFor();
    assert.equal(await page.locator('.nav [data-value="models"]').getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('[data-action="model-settings"]').count(), 1, '模型设置页只有一份设置入口');
    await page.locator('.topbar .brand').click();
    await page.locator('.home').waitFor();
    assert.equal(await page.locator('[data-action="model-settings"]').count(), 1);
  });
});

test('首页删除按钮与 Delete 共用确认框：取消不删，确认才删，列表与库同步', timeout, async () => {
  await desktop('delete-card', small, async (page, _app, dir) => {
    const guards = page.locator('.home button.home-card');
    const ids = () => guards.evaluateAll((nodes) => nodes.map((node) => node.dataset.value));
    const [firstId, secondId] = await ids();
    const firstTitle = await guards.first().locator('.home-book-name').innerText();
    mkdirSync(join(dir, 'assistant'));
    writeFileSync(join(dir, 'assistant', firstId + '.json'), JSON.stringify({ messages: [] }));
    await page.locator('.home-new').focus();
    await page.keyboard.press('Tab');
    assert.equal(await guards.first().evaluate((node) => node === document.activeElement), true);
    assert.deepEqual(await guards.first().evaluate((node) => [node.dataset.selected, getComputedStyle(node).outlineWidth, getComputedStyle(node).outlineStyle]), ['true', '2px', 'solid']);
    await page.keyboard.press('ArrowRight');
    assert.equal(await guards.nth(1).evaluate((node) => node === document.activeElement), true);
    assert.equal(await guards.nth(1).getAttribute('data-selected'), 'true');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await guards.first().evaluate((node) => node === document.activeElement), true);
    await page.locator('.home-new').focus();
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.deepEqual(await ids(), [firstId, secondId]);
    const before = snapshot(dir);
    const firstRow = page.locator('.home-grid li').filter({ has: page.locator('.home-book-name', { hasText: firstTitle }) });
    const deletion = firstRow.getByRole('button', { name: '删除作品', exact: true });
    assert.equal(await deletion.isVisible(), true);
    assert.equal(await deletion.getAttribute('title'), '删除作品');
    assert.equal((await deletion.innerText()).trim(), '');
    assert.equal(await deletion.evaluate((node) => {
      const card = node.closest('li').querySelector('.home-card').getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return box.left >= card.left && box.right <= card.right && box.top >= card.top && box.bottom <= card.bottom && box.height >= 36 && box.width >= 36;
    }), true);
    await deletion.click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByRole('heading', { name: '删除作品' }).waitFor();
    const text = await dialog.innerText();
    assert.ok(text.includes(firstTitle), text);
    assert.match(text, /没有撤销或回收站/);
    assert.doesNotMatch(text, /writing\.sqlite/);
    assert.match(await dialog.locator('.dialog-details').textContent(), /writing\.sqlite/);
    await page.screenshot({ path: join(dir, 'home-delete-confirmation.png') });
    assert.equal(await dialog.evaluate((node) => node.querySelector('.dialog-actions button') === document.activeElement), true);
    await dialog.getByRole('button', { name: '取消' }).click();
    assert.deepEqual(await ids(), [firstId, secondId]);
    assert.equal((snapshot(dir)).projects.length, 2);
    assert.equal(existsSync(join(dir, 'assistant', firstId + '.json')), true);
    assert.deepEqual(snapshot(dir), before);
    await page.screenshot({ path: join(dir, 'home-delete-after-cancel.png') });
    await guards.first().focus();
    await page.keyboard.press('Delete');
    await dialog.getByRole('heading', { name: '删除作品' }).waitFor();
    assert.equal(await dialog.innerText(), text);
    await page.locator('dialog[open]').getByRole('button', { name: '删除作品' }).click();
    await page.locator('#toast', { hasText: '已删除' }).waitFor();
    assert.deepEqual(await ids(), [secondId]);
    assert.equal(await page.locator('.home [data-value="' + firstId + '"]').count(), 0);
    const saved = snapshot(dir);
    assert.deepEqual(saved.projects.map((item) => item.id), [secondId]);
    assert.ok(saved.projectId === '' || saved.projects.some((item) => item.id === saved.projectId));
    assert.equal(existsSync(join(dir, 'assistant', firstId + '.json')), false);
    await page.waitForFunction((id) => document.activeElement?.closest?.('.home-card')?.dataset.value === id, secondId);
    await page.keyboard.press('Delete');
    await page.locator('dialog[open]').getByRole('button', { name: '删除作品' }).click();
    await page.locator('.home-first').getByText('暂无作品', { exact: true }).waitFor();
    assert.equal(await guards.count(), 0);
    const cleared = snapshot(dir);
    assert.deepEqual({ projects: cleared.projects, projectId: cleared.projectId, chapterId: cleared.chapterId }, empty);
  });
});

test('焦点在输入框或弹窗里时 Delete 只删字，不会删作品', timeout, async () => {
  await desktop('delete-guard', small, async (page, _app, dir) => {
    const before = snapshot(dir);
    await page.locator('.home button.home-card').first().focus();
    await page.locator('.home-new').click();
    const dialog = page.locator('dialog[open]');
    await dialog.locator('[data-create-next]').click();
    await dialog.locator('.step[data-step="info"]').waitFor();
    const title = dialog.getByLabel('书名');
    await title.fill('临时书稿');
    await title.press('End');
    await page.keyboard.press('Delete');
    assert.equal(await title.inputValue(), '临时书稿');
    await page.keyboard.press('Backspace');
    assert.equal(await title.inputValue(), '临时书');
    await title.press('Control+a');
    await page.keyboard.press('Delete');
    assert.equal(await title.inputValue(), '');
    await dialog.getByRole('button', { name: '取消' }).focus();
    await page.keyboard.press('Delete');
    assert.equal(await dialog.count(), 1);
    assert.equal(await page.locator('.home-card').count(), 2);
    assert.deepEqual(snapshot(dir), before);
    await dialog.getByRole('button', { name: '取消' }).click();
    assert.equal(await page.locator('.home-card').count(), 2);
    assert.deepEqual(snapshot(dir), before);
  });
});

test('现有切换器导入真实备份文件，保留可选字段', timeout, async () => {
  await desktop('export', small, async (page, app, dir) => {
    const file = join(dir, 'round-trip.json');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, file);
    await pick(page, book.id).click();
    await page.locator('.export-button').click();
    await page.locator('dialog[open] [data-action="download"][data-value="json"]').click();
    await page.locator('#toast', { hasText: '导出已完成' }).waitFor();
    const exported = JSON.parse(readFileSync(file, 'utf8'));
    const { lastChapterId, updatedAt, premise, rules } = exported;
    assert.deepEqual({ lastChapterId, updatedAt, premise, rules }, { lastChapterId: book.chapters[0].id, updatedAt: stamp, premise: book.premise, rules: book.rules });
    const incoming = { ...exported, title: '导入往返夹具', lastChapterId: exported.chapters[1].id };
    writeFileSync(file, JSON.stringify(incoming));
    await action(page, 'switcher').click();
    await page.locator('dialog[open] [data-action="import"]').click();
    await page.locator('dialog[open] [data-action="import-file"]').click();
    await page.getByRole('button', { name: '导入为新作品', exact: true }).click();
    await page.locator('.project-switch', { hasText: incoming.title }).waitFor();
    const { projects } = snapshot(dir);
    const imported = projects.find((item) => item.title === incoming.title);
    assert.equal(projects.length, 3);
    assert.notEqual(imported.id, exported.id);
    for (const key of ['lastChapterId', 'updatedAt', 'premise', 'rules']) assert.deepEqual(imported[key], incoming[key], key);
    for (const key of ['writingBrief', 'povId']) assert.equal(imported.chapters[1][key], incoming.chapters[1][key], key);
    await page.locator('.nav [data-value="workbench"]').click();
    assert.match(await page.locator('#chapter-heading').innerText(), /无人认领的信/);
  });
});

test('保存失败阻止回首页，持久化正文和作品时间都不变', timeout, async () => {
  await desktop('save-failure', small, async (page, app, dir) => {
    await pick(page, book.id).click();
    await page.locator('.nav [data-value="workbench"]').click();
    const text = '未保存的隔离正文';
    await app.evaluate(({ dialog, ipcMain }, unsaved) => {
      dialog.showMessageBoxSync = () => 1;
      const channel = 'workspace:save';
      const save = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (event, raw, ...args) => raw.includes(unsaved) ? { ok: false, error: 'synthetic write failure' } : save(event, raw, ...args));
    }, text);
    await page.locator('#manuscript').fill(text);
    await action(page, 'home').click();
    await page.locator('#toast', { hasText: '未能保存，请留在工作台' }).waitFor();
    assert.equal(await page.locator('.home').count(), 0);
    assert.equal(await page.locator('#manuscript').evaluate((el) => el.innerText.trim()), text);
    const saved = (snapshot(dir)).projects[0];
    assert.equal(saved.chapters[0].body, book.chapters[0].body);
    assert.equal(saved.updatedAt, stamp);
  });
});

test('开发者开关不向首页引入入口，试用作品只在工作台切换器；生成时阻止返回', timeout, async () => {
  const trial = trialProject({ title: '仅试用目录的作品', genre: '', intro: '', guide: '' }, 1);
  await desktop('trial', small, async (page, app) => {
    const homeActions = () => page.locator('.home [data-action]').evaluateAll((nodes) => [...new Set(nodes.map((node) => node.dataset.action))].sort());
    const actions = await homeActions();
    assert.equal(await pick(page, trial.id).count(), 0);
    await pick(page, book.id).click();
    await action(page, 'model-settings').click();
    await page.locator('#developer-mode').check();
    await action(page, 'model-traces').waitFor();
    await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
    await action(page, 'home').click();
    await pick(page, book.id).waitFor();
    assert.deepEqual(await homeActions(), actions);
    assert.equal(await pick(page, trial.id).count(), 0);
    await pick(page, book.id).click();
    await action(page, 'switcher').click();
    await page.locator('dialog[open] [data-action="pick-project"][data-scope="' + trialDirectory + '"]').click();
    assert.match(await page.locator('.project-switch').innerText(), /仅试用目录的作品/);
    await page.locator('.nav [data-value="workbench"]').click();
    await page.click('[data-action="wb-console-toggle"]');
    await page.locator('.ai-control').waitFor();
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('model:generate');
      ipcMain.removeHandler('model:cancel');
      ipcMain.handle('model:generate', () => new Promise((resolve) => { globalThis.releaseHomeFixture = resolve; }));
      ipcMain.handle('model:cancel', () => { globalThis.releaseHomeFixture?.({ ok: false, error: 'cancelled offline fixture' }); return { ok: true, value: true }; });
    });
    try {
      await action(page, 'trial-resume').click();
      await action(page, 'trial-cancel').waitFor();
      await action(page, 'home').click();
      await page.locator('#toast', { hasText: '正在生成' }).waitFor();
      assert.equal(await page.locator('.home').count(), 0);
      await action(page, 'trial-cancel').click();
      await action(page, 'trial-cancel').waitFor({ state: 'hidden' });
    } finally {
      await app.evaluate(() => globalThis.releaseHomeFixture?.({ ok: false, error: 'offline fixture cleanup' }));
    }
    await action(page, 'home').click();
    await pick(page, book.id).waitFor();
    assert.equal(await pick(page, trial.id).count(), 0);
  }, trial);
});

test('作品类型标签：首页卡片、作品页、顶栏切换器与切换弹窗显示迁书/规划/自由，试用保留试用', timeout, async () => {
  const migration = { ...migrationProject({ title: '迁书类型夹具', genre: '悬疑', intro: '', guide: '', updatedAt: stamp }, 'migration20') };
  const plan = formalProject({ title: '规划类型夹具的超长书名用来检查省略显示是否正常', genre: '悬疑 / 都市奇幻 / 历史 / 科幻 / 言情', intro: '', guide: '', premise: '主线', updatedAt: stamp }, 'formal20');
  const free = { id: 'free-kind-fixture', title: '自由类型夹具', genre: '都市', intro: '', guide: '', chapters: [], entries: [], relations: [], threads: [], updatedAt: stamp };
  const trial = trialProject({ title: '试用类型夹具', genre: '', intro: '', guide: '' }, 1);
  const data = { projects: [migration, plan, free], projectId: plan.id, chapterId: '' };
  await desktop('kind-labels', data, async (page) => {
    const tagInfo = async (locator) => ({
      kind: await locator.getAttribute('data-kind'),
      text: await locator.innerText(),
      sr: await locator.locator('.sr-only').textContent(),
      title: await locator.getAttribute('title'),
    });
    const expected = [
      [migration, 'migration', '迁书'],
      [plan, 'plan', '规划'],
      [free, 'free', '自由'],
    ];

    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [book, kind, label] of expected) {
      const tag = pick(page, book.id).locator('.kind-tag');
      await tag.waitFor();
      const info = await tagInfo(tag);
      assert.equal(info.kind, kind);
      assert.ok(info.text.includes(label), JSON.stringify(info));
      assert.equal(info.sr, '作品类型：');
      assert.equal(info.title, '作品类型：' + label);
      const layout = await pick(page, book.id).evaluate((card) => {
        const top = card.querySelector('.home-card-top');
        const tag = top.querySelector('.kind-tag');
        const pill = top.querySelector('.home-pill');
        const meta = top.querySelector('.home-meta');
        const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width, height: b.height, scroll: el.scrollWidth, client: el.clientWidth }; };
        return { tag: box(tag), pill: box(pill), meta: meta ? box(meta) : null, topScroll: top.scrollWidth, topClient: top.clientWidth, children: [...top.children].map((node) => node.className) };
      });
      assert.ok(layout.tag.scroll <= layout.tag.client + 1, '标签不应被截断: ' + JSON.stringify(layout));
      assert.ok(layout.tag.right <= layout.pill.left + 1, '标签应在状态 pill 左侧: ' + JSON.stringify(layout));
      assert.ok(layout.topScroll <= layout.topClient + 1, '卡片顶部不应横向溢出: ' + JSON.stringify(layout));
      assert.ok(layout.children.includes('kind-tag'), JSON.stringify(layout));
    }

    await page.setViewportSize({ width: 360, height: 900 });
    const narrow = await pick(page, plan.id).evaluate((card) => {
      const top = card.querySelector('.home-card-top');
      const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width, scroll: el.scrollWidth, client: el.clientWidth }; };
      const meta = top.querySelector('.home-meta');
      const grid = document.querySelector('.home-grid');
      const scroll = document.querySelector('.home-scroll');
      return { top: box(top), tag: box(top.querySelector('.kind-tag')), pill: box(top.querySelector('.home-pill')), meta: meta ? box(meta) : null, gridOverflow: grid.scrollWidth > grid.clientWidth + 1, scrollOverflow: scroll.scrollWidth > scroll.clientWidth + 1, cardOverflow: card.scrollWidth > card.clientWidth + 1 };
    });
    assert.ok(narrow.tag.scroll <= narrow.tag.client + 1, JSON.stringify(narrow));
    assert.ok(narrow.pill.right <= narrow.top.right + 1, JSON.stringify(narrow));
    assert.equal(narrow.gridOverflow || narrow.scrollOverflow || narrow.cardOverflow, false, JSON.stringify(narrow));
    await page.setViewportSize({ width: 1440, height: 900 });

    const checkTopbar = async (kind, label) => {
      const tag = page.locator('.project-switch .kind-tag');
      const info = await tagInfo(tag);
      assert.equal(info.kind, kind);
      assert.ok(info.text.includes(label), JSON.stringify(info));
      assert.match(await page.locator('.project-switch').getAttribute('aria-label'), new RegExp('切换作品：.*' + label, 'u'));
      const fit = await page.locator('.project-switch').evaluate((button) => {
        const tag = button.querySelector('.kind-tag');
        const title = button.querySelector('span');
        return { button: [button.scrollWidth, button.clientWidth], tag: [tag.scrollWidth, tag.clientWidth], title: title ? [title.scrollWidth, title.clientWidth] : null };
      });
      assert.ok(fit.tag[0] <= fit.tag[1] + 1, JSON.stringify(fit));
      assert.ok(fit.button[0] <= fit.button[1] + 1, JSON.stringify(fit));
    };
    const checkProject = async (book, kind, label) => {
      await checkTopbar(kind, label);
    };

    await pick(page, plan.id).click();
    await page.locator('.wb').waitFor();
    await checkProject(plan, 'plan', '规划');

    await page.locator('.project-switch').click();
    const dialog = page.locator('dialog[open] .switch-list');
    await dialog.waitFor();
    const buttonText = async (book) => dialog.locator('.button[data-value="' + book.id + '"]').innerText();
    assert.match(await buttonText(migration), /迁书类型夹具 · 迁书/u);
    assert.match(await buttonText(plan), /· 规划/u);
    assert.match(await buttonText(free), /自由类型夹具 · 自由/u);
    assert.match(await buttonText(trial), /试用类型夹具 · 试用/u);
    await dialog.locator('.button[data-value="' + trial.id + '"]').waitFor();

    await dialog.locator('.button[data-value="' + migration.id + '"]').click();
    await page.locator('.project-switch', { hasText: '迁书类型夹具' }).waitFor();
    await checkProject(migration, 'migration', '迁书');

    await page.locator('.project-switch').click();
    await page.locator('dialog[open] .switch-list').waitFor();
    await page.locator('dialog[open] .button[data-value="' + free.id + '"]').click();
    await page.locator('.project-switch', { hasText: '自由类型夹具' }).waitFor();
    await checkProject(free, 'free', '自由');

    await page.setViewportSize({ width: 620, height: 900 });
    assert.equal(await page.locator('.topbar').evaluate((bar) => bar.scrollWidth <= bar.clientWidth + 1), true, '窄窗口顶栏不应横向溢出');
    await page.locator('.project-switch').click();
    await page.locator('dialog[open] .switch-list').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
  }, trial);
});

test('300 本作品：首页分页、最近编辑顺序与往返保留位置；记录首屏耗时', timeout, async () => {
  const body = '潮汐 😀\n'.repeat(1200);
  const projects = Array.from({ length: 300 }, (_, index) => {
    const n = String(index).padStart(3, '0');
    const chapter = { id: 'first', title: '夹具第一章', body: body + '潮'.repeat(index), goal: 2500,
      history: [{ id: 'old', at: stamp, label: '合成历史', body }, { id: 'older', at: stamp, label: '早期历史', body }], version: 2, state: index < 75 ? '已完成' : '写作中', referenceIds: [], beat: '' };
    return { id: 'bulk-' + n, title: 'ＢuLk 合成作品 ' + n, genre: '科幻', createdAt: new Date(Date.UTC(2023, 0, index + 1)).toISOString(),
      updatedAt: new Date(Date.UTC(2024, 0, 300 - index)).toISOString(), chapters: [chapter], entries: [], relations: [], threads: [], intro: '', guide: '' };
  });
  const data = { projects, projectId: projects[0].id, chapterId: 'first' };
  await desktop('bulk', data, async (page, _app, _dir, ready) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const list = page.locator(cards);
    const more = page.locator('.home').getByRole('button', { name: '加载更多' });
    const ids = () => list.evaluateAll((nodes) => nodes.map((node) => node.dataset.value));
    assert.equal(await list.count(), 24);
    const firstPage = await ids();
    // updatedAt 越新越靠前；这批夹具的创建时间正好相反，能区分排序键。
    assert.deepEqual(firstPage.slice(0, 2), ['bulk-000', 'bulk-001']);
    assert.equal(firstPage[23], 'bulk-023');
    const targets = await page.locator('.home [data-action]').evaluateAll((nodes) => [...new Set(nodes.map((node) => node.dataset.action))]);
    assert.deepEqual([...targets].sort(), ['home-more', 'model-settings', 'new-project', 'open-project']);
    assert.equal(await page.locator('.home input, .home select').count(), 0);
    assert.equal(await page.locator('.home').getByText(/\d+\s*本作品/u).count(), 0);
    assert.equal(await page.locator('.home [aria-haspopup="menu"], .home [role="menu"], .home details').count(), 0);
    console.log('300 books: Electron launch to visible home ' + ready.toFixed(1) + ' ms');
    await more.click();
    assert.equal(await list.count(), 48);
    assert.equal((await ids())[47], 'bulk-047');
    const before = await ids();
    assert.equal(before.length, 48);
    const chosen = list.nth(29);
    await chosen.scrollIntoViewIfNeeded();
    const scroll = page.locator('.home-scroll');
    const offset = await scroll.evaluate((node) => node.scrollTop);
    assert.ok(offset > 0, 'home scroll must be exercised');
    await chosen.focus();
    await page.keyboard.press('Enter');
    await page.locator('.nav [data-value="workbench"]').click();
    await page.locator('#chapter-heading').waitFor();
    const layout = await page.evaluate(() => {
      const box = (selector) => { const b = document.querySelector(selector).getBoundingClientRect(); return { x: b.x, width: b.width, right: b.right }; };
      return { prep: box('.wb-prep'), axis: box('.wb-axis'), body: box('.wb-body'), stageCols: getComputedStyle(document.querySelector('.writing-stage')).gridTemplateColumns.split(' ').length };
    });
    assert.equal(layout.stageCols, 1, '正文舞台只剩正文列：' + JSON.stringify(layout));
    assert.ok(layout.prep.width >= 140 && layout.prep.width <= 200 && layout.axis.width >= 150 && layout.axis.width <= 220 && layout.body.width > 600, String(JSON.stringify(layout)));
    assert.ok(layout.body.x > layout.axis.right && layout.axis.x > layout.prep.right, '三栏有序排列：' + JSON.stringify(layout));
    await action(page, 'home').click();
    await chosen.waitFor();
    assert.deepEqual(await ids(), before);
    assert.equal(await chosen.evaluate((node) => node === document.activeElement), true);
    assert.equal(await scroll.evaluate((node) => node.scrollTop), offset);
  });
});
test('新建作品：方案 A 固定 760×768、分步向导、第 1 步稳定布局、就地校验与编辑隔离', timeout, async () => {
  const dir = join(run, 'project-premise');
  mkdirSync(dir);
  const launched = await launchDesktop({
    root, profile: dir, mode: 'app',
    env: cleanEnv({ INKSTONE_UPDATE_BASE_URL: 'http://127.0.0.1:1' }),
    beforePage: async (app) => { assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir); },
  });
  const { app, page } = launched;
  page.setDefaultTimeout(8000);
  const geometry = () => page.locator('#dialog').evaluate((node) => {
    const r = node.getBoundingClientRect();
    const body = node.querySelector('.dialog-body');
    const rr = (sel) => {
      const el = node.querySelector(sel);
      if (!el || !el.getClientRects().length) return null;
      const b = el.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) };
    };
    return {
      rect: { w: Math.round(r.width), h: Math.round(r.height), cx: Math.round((r.left + r.right) / 2), cy: Math.round((r.top + r.bottom) / 2), l: Math.round(r.left), top: Math.round(r.top) },
      cards: rr('[data-mode-cards]'), spec: rr('[data-spec-slot]'), aux: rr('[data-aux-slot]'),
      step: [...node.querySelectorAll('.step[data-step]')].find(s => !s.hidden)?.dataset.step,
      counter: node.querySelector('[data-step-counter]')?.textContent,
      next: node.querySelector('[data-create-next]')?.textContent,
      backHidden: node.querySelector('[data-create-back]')?.hidden,
      body: { w: body.clientWidth, sw: body.scrollWidth, h: body.clientHeight, sh: body.scrollHeight },
      anims: node.getAnimations().length,
    };
  });
  const visibleFields = () => page.locator('#dialog').evaluate((node) => [...node.querySelectorAll('input:not([type="radio"]):not([type="hidden"]), textarea')].filter(el => el.getClientRects().length > 0 && el.closest('.step') && !el.closest('.step').hidden).map(el => el.name));
  try {
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.locator('.home [data-action="new-project"]').click();
    const dialog = page.getByRole('dialog', { name: '新建作品' });
    await dialog.waitFor();
    const base = await geometry();
    assert.equal(base.rect.w, 760);
    assert.equal(base.rect.h, 768);
    assert.ok(Math.abs(base.rect.cx - 712) <= 1 && Math.abs(base.rect.cy - 461) <= 1, JSON.stringify(base.rect));
    assert.equal(base.step, 'mode');
    assert.equal(base.counter, '第 1 步，共 2 步');
    assert.equal(base.next, '下一步');
    assert.equal(base.backHidden, true);
    assert.equal(base.anims, 0);
    assert.equal(await dialog.locator('[name="modeFamily"]').count(), 3, '首页环境不出现开发试用档，只有 3 张写法卡');
    assert.equal(await dialog.locator('[name="modeFamily"][value="plan"]').isChecked(), true);
    assert.equal(await dialog.locator('[data-plan-counts] input[value="formal60"]').isChecked(), true);
    const step1Text = await dialog.innerText();
    assert.match(step1Text, /选择写作方式/u);
    assert.doesNotMatch(step1Text, /建项方式|特殊规格|准备批次|扩展项|推荐预设/u);
    assert.match(step1Text, /先生成写作计划和每章安排，再开始写正文。/u);
    assert.match(step1Text, /不用先做全书计划，自己添加章节，随时开始写。/u);
    assert.match(step1Text, /从旧书 TXT 整理出故事结构/u);
    assert.deepEqual(await visibleFields(), ['materialEnabled']);
    assert.match(step1Text, /我有自备内容[\s\S]*我有现成的大纲、正文或剧本，下一步可以直接带进来。/u);
    assert.doesNotMatch(step1Text, /使用已有内容|勾选后，下一步可粘贴/u);
    await page.screenshot({ path: join(settingsShots, 'create-step1-new-copy-1424.png'), animations: 'disabled' });
    const assertStable = (g, label) => {
      assert.deepEqual({ cards: g.cards, spec: g.spec, aux: g.aux }, { cards: base.cards, spec: base.spec, aux: base.aux }, label + ' 块位置变化: ' + JSON.stringify({ base, g }));
      assert.equal(g.rect.w, base.rect.w, label);
      assert.equal(g.rect.h, base.rect.h, label);
      assert.equal(g.rect.top, base.rect.top, label);
      assert.ok(g.body.sw <= g.body.w, label + ' 横向溢出');
    };

    // 计划 20/80、自由写作、参考旧书四档来回切换：块位置与弹窗稳定
    for (const value of ['formal20', 'formal80', 'formal60']) {
      await dialog.locator('[data-plan-counts] input[value="' + value + '"]').check();
      assertStable(await geometry(), '计划 ' + value);
    }
    await dialog.locator('[name="modeFamily"][value="free"]').check();
    assertStable(await geometry(), '自由写作');
    assert.match(await dialog.locator('[data-spec-label]').innerText(), /章节安排/u);
    assert.match(await dialog.locator('[data-spec-static]').innerText(), /不设固定章数，按需添加章节/u);
    assert.equal(await dialog.locator('[data-aux-note]').isVisible(), false);
    assert.equal(await dialog.locator('[name="materialEnabled"]').isVisible(), true);
    await dialog.locator('[name="modeFamily"][value="migration"]').check();
    assertStable(await geometry(), '参考旧书 60 章');
    assert.match(await dialog.locator('[data-spec-label]').innerText(), /计划总章数/u);
    assert.equal(await dialog.locator('[data-migration-counts] input[value="migration60"]').isChecked(), true);
    assert.equal(await dialog.locator('[name="materialEnabled"]').isVisible(), false);
    assert.match(await dialog.locator('[data-aux-note]').innerText(), /创建作品后，再导入旧书 TXT。/u);
    assert.equal(await dialog.locator('[data-migration-cost-hint]').isVisible(), false);
    await dialog.locator('[data-migration-counts] input[value="migrationSource"]').check();
    assertStable(await geometry(), '参考旧书遵循旧书规模');
    assert.equal(await dialog.locator('[data-migration-cost-hint]').isVisible(), true);
    assert.match(await dialog.locator('[data-migration-cost-hint]').innerText(), /章数随原稿.*费用更高/u);
    for (const value of ['migration20', 'migration80', 'migration60']) {
      await dialog.locator('[data-migration-counts] input[value="' + value + '"]').check();
      assertStable(await geometry(), '参考旧书 ' + value);
    }

    // 记住各类上次章数；切到参考旧书/自由写作不增删卡、不动布局
    await dialog.locator('[name="modeFamily"][value="plan"]').check();
    await dialog.locator('[data-plan-counts] input[value="formal80"]').check();
    await dialog.locator('[name="modeFamily"][value="free"]').check();
    await dialog.locator('[name="modeFamily"][value="plan"]').check();
    assert.equal(await dialog.locator('[data-plan-counts] input[value="formal80"]').isChecked(), true);
    assert.equal(await dialog.locator('input[type="hidden"][name="mode"]').inputValue(), 'formal80');

    // 第 1 步勾选已有内容：主按钮显式进入已有内容，总步数变 3；切到参考旧书自动取消并隐藏
    await dialog.locator('[name="materialEnabled"]').check();
    let g = await geometry();
    assert.equal(g.counter, '第 1 步，共 3 步');
    assert.equal(g.next, '下一步：带入已有内容');
    assertStable(g, '计划勾选已有内容');
    await page.screenshot({ path: join(settingsShots, 'create-step1-checked-1424.png'), animations: 'disabled' });
    await dialog.locator('[data-create-next]').click();
    await dialog.locator('.step[data-step="material"]').waitFor();
    const materialStep = await geometry();
    assert.equal(materialStep.step, 'material');
    assert.equal(materialStep.counter, '第 2 步，共 3 步');
    assert.equal(materialStep.next, '下一步');
    assert.match(await dialog.locator('[data-step="material"] .step-head').innerText(), /带入已有内容[\s\S]*不带入已有内容/u);
    assert.doesNotMatch(await dialog.locator('[data-step="material"]').innerText(), /带入后会识别类型和章节|粘贴|我知道|我已核对/u);
    assert.equal(await dialog.locator('[name="materialText"]').isVisible(), true);
    await dialog.locator('[data-create-back]').click();
    await dialog.locator('.step[data-step="mode"]').waitFor();
    assert.equal(await dialog.locator('[name="materialEnabled"]').isChecked(), true, '返回第 1 步保留勾选');
    await dialog.locator('[name="modeFamily"][value="migration"]').check();
    g = await geometry();
    assert.equal(await dialog.locator('[name="materialEnabled"]').isChecked(), false);
    assert.equal(g.counter, '第 1 步，共 2 步');
    assert.equal(g.next, '下一步');
    assertStable(g, '参考旧书取消已有内容');
    await dialog.locator('[name="modeFamily"][value="plan"]').check();
    assert.equal(await dialog.locator('[name="materialEnabled"]').isChecked(), false);
    await dialog.locator('[data-plan-counts] input[value="formal60"]').check();
    assert.match(await dialog.locator('[data-aux-slot]').innerText(), /我有自备内容[\s\S]*我有现成的大纲、正文或剧本，下一步可以直接带进来。/u);

    // 未勾选已有内容：2 步进入作品信息
    await dialog.locator('[data-create-next]').click();
    await dialog.locator('.step[data-step="info"]').waitFor();
    let info = await geometry();
    assert.equal(info.step, 'info');
    assert.equal(info.counter, '第 2 步，共 2 步');
    assert.equal(info.next, '新建作品');
    assert.equal(info.backHidden, false);
    assert.equal(await dialog.locator('[data-mode-summary]').innerText(), '计划写作 · 60 章');
    assert.match(await dialog.locator('[data-next-strip]').innerText(), /创建后进入写作准备，可开始生成写作计划。/u);
    assert.deepEqual(await visibleFields(), ['title', 'genre', 'premise', 'guide']);
    assert.equal(await dialog.locator('[data-examples-panel]').isVisible(), false);
    const alertText = () => dialog.locator('[data-form-alert]').evaluate(node => node.textContent);

    // 就地校验：一次显示全部错误并聚焦第一处，不写进底栏全局错误
    await dialog.locator('[data-create-next]').click();
    const errorFor = (key) => dialog.locator('[data-error-for="' + key + '"]');
    await errorFor('title').waitFor();
    assert.equal(await errorFor('title').innerText(), '请填写书名。');
    assert.equal(await errorFor('genre').innerText(), '请填写题材。');
    assert.equal(await errorFor('premise').innerText(), '请用两三句话介绍故事主线和结局。');
    assert.equal(await alertText(), '请检查标出的 3 项。');
    assert.equal(await dialog.locator('.form-error:not([hidden])').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'title');
    assert.equal(await dialog.locator('[name="title"]').getAttribute('aria-invalid'), 'true');
    assert.match(await dialog.locator('[name="premise"]').getAttribute('aria-describedby'), /create-err-premise/u);
    await dialog.locator('[name="title"]').fill('潮门档案');
    assert.equal(await errorFor('title').isVisible(), false);

    // 题材组合框键盘：Esc 先关候选（不关弹窗），方向键 + Enter 选中
    const genre = dialog.locator('[name="genre"]');
    await genre.focus();
    await genre.fill('');
    await dialog.locator('#create-genre-options').waitFor();
    assert.equal(await dialog.locator('[data-genre-option]:visible').count(), 10);
    await page.keyboard.press('Escape');
    assert.equal(await dialog.locator('#create-genre-options').isVisible(), false);
    assert.equal(await page.locator('#dialog[open]').count(), 1, 'Esc 只关候选不关弹窗');
    await genre.fill('悬');
    assert.equal(await dialog.locator('[data-genre-option]:visible').count(), 1);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await genre.inputValue(), '悬疑');
    assert.equal(await errorFor('genre').isVisible(), false);
    assert.equal(await page.locator('#dialog[open]').count(), 1);

    // 推荐示例默认折叠，展开后点一句填入，可修改
    const candidates = dialog.locator('[data-premise-option]');
    assert.equal(await candidates.count(), 3);
    assert.equal(await dialog.locator('[data-examples-panel]').isVisible(), false);
    await dialog.locator('[data-examples-toggle]').click();
    assert.equal(await dialog.locator('[data-examples-panel]').isVisible(), true);
    assert.match(await dialog.locator('[data-examples-panel]').innerText(), /点一句填入，可修改；若已手写主线，会替换为所选示例。/u);
    await candidates.first().click();
    assert.match(await dialog.locator('[name="premise"]').inputValue(), /^实习记者林岚为了查清洪灾真相/u);
    assert.equal(await candidates.first().getAttribute('data-selected'), 'true');
    assert.match(await candidates.first().innerText(), /已填入/u);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'premise');
    assert.equal(await page.locator('#dialog[open]').count(), 1, '点选示例不应提交');
    await dialog.locator('[name="premise"]').fill('选择的代价');
    assert.equal(await errorFor('premise').isVisible(), false);
    assert.equal(await candidates.first().getAttribute('data-selected'), 'false');
    await dialog.getByRole('textbox', { name: '全书写作指导' }).fill('第三人称限知，克制留白。');

    // 提交：正式档默认值落库
    await dialog.locator('[data-create-next]').click();
    await page.locator('.wb').waitFor();
    const saved = snapshot(dir).projects.find(book => book.title === '潮门档案');
    assert.ok(saved, '作品应写入隔离库');
    assert.equal(saved.genre, '悬疑');
    assert.equal(saved.premise, '选择的代价');
    assert.equal(saved.intro, '');
    assert.equal(saved.guide, '第三人称限知，克制留白。');
    assert.equal(saved.production.mode, 'formal60');
    assert.equal(saved.production.defaultGoal, 2500);
    assert.equal(Object.hasOwn(saved.production, 'callLimit'), false, '新计划不再设置本地调用上限');

    // 编辑作品窗口未被带偏：宽度仍 544、无固定页脚占位，校验错误仍在 .dialog-body 内
    await openWorkbenchDrawer(page, 'basics');
    await page.locator('.wb-secondary-drawer [data-action="edit-project"]').first().click();
    const editDialog = page.getByRole('dialog', { name: '编辑作品' });
    await editDialog.waitFor();
    const editInfo = await editDialog.evaluate((node) => {
      const r = node.getBoundingClientRect();
      return {
        width: Math.round(r.width), height: Math.round(r.height),
        foot: node.querySelectorAll('.dialog-foot').length,
        errorParent: node.querySelector('.form-error')?.parentElement?.className,
        createGrid: node.querySelectorAll('.create-grid').length,
        intro: !!node.querySelector('[name="intro"]'),
        guide: !!node.querySelector('[name="guide"]'),
        details: node.querySelectorAll('details, summary').length,
        body: node.querySelector('.dialog-body').scrollHeight,
      };
    });
    assert.ok(Math.abs(editInfo.width - 544) <= 1, JSON.stringify(editInfo));
    assert.equal(editInfo.foot, 0, '编辑窗口不渲染固定页脚');
    assert.equal(editInfo.errorParent, 'dialog-body', '编辑校验错误仍在正文区');
    assert.equal(editInfo.createGrid, 0);
    assert.equal(editInfo.details, 0);
    assert.ok(editInfo.intro && editInfo.guide);
    const beforeErrHeight = editInfo.height;
    await editDialog.locator('[name="title"]').fill('   ');
    await editDialog.locator('button[type="submit"]').click();
    await editDialog.getByRole('alert').waitFor();
    const editErr = await editDialog.evaluate((node) => {
      const err = node.querySelector('.form-error');
      const body = node.querySelector('.dialog-body');
      return { foot: node.querySelectorAll('.dialog-foot').length, parent: err.parentElement.className, inBody: body.contains(err), visible: !err.hidden && err.getClientRects().length > 0, height: Math.round(node.getBoundingClientRect().height), width: Math.round(node.getBoundingClientRect().width) };
    });
    assert.deepEqual({ foot: editErr.foot, parent: editErr.parent, inBody: editErr.inBody, visible: editErr.visible }, { foot: 0, parent: 'dialog-body', inBody: true, visible: true });
    assert.ok(Math.abs(editErr.width - 544) <= 1);
    assert.ok(editErr.height >= beforeErrHeight, JSON.stringify({ beforeErrHeight, editErr }));
    await editDialog.getByRole('button', { name: '取消', exact: true }).click();
    console.log('新建作品方案 A：固定外框、第 1 步稳定布局、2/3 步、就地校验、组合框键盘、示例折叠、落库与编辑窗口隔离：通过');
  } finally {
    await stopApp(app);
  }
});

test('新建作品：矮屏与最小视口无横向溢出、就地主线错误、Esc 先关候选再关弹窗并返回焦点', timeout, async () => {
  const dir = join(run, 'project-responsive');
  mkdirSync(dir);
  const launched = await launchDesktop({
    root, profile: dir, mode: 'app',
    env: cleanEnv({ INKSTONE_UPDATE_BASE_URL: 'http://127.0.0.1:1' }),
    beforePage: async (app) => { assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir); },
  });
  const { app, page } = launched;
  page.setDefaultTimeout(8000);
  try {
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.locator('.home [data-action="new-project"]').click();
    const dialog = page.getByRole('dialog', { name: '新建作品' });
    await dialog.waitFor();
    await dialog.locator('[data-create-next]').click();
    await dialog.locator('.step[data-step="info"]').waitFor();
    await dialog.getByRole('textbox', { name: '书名' }).fill('矮屏校验');
    await dialog.locator('[name="genre"]').fill('悬疑');
    await dialog.locator('[data-create-next]').click();
    const premiseError = dialog.locator('[data-error-for="premise"]');
    await premiseError.waitFor();
    assert.equal(await premiseError.innerText(), '请用两三句话介绍故事主线和结局。');
    assert.equal(await dialog.locator('[data-form-alert]').evaluate(node => node.textContent), '请检查标出的 1 项。');
    assert.equal(await dialog.locator('.form-error:not([hidden])').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'premise');

    const win = await app.browserWindow(page);
    const probe = () => dialog.evaluate((node) => {
      const r = node.getBoundingClientRect();
      const body = node.querySelector('.dialog-body');
      const actions = node.querySelector('.dialog-actions');
      const err = node.querySelector('[data-error-for="premise"]');
      const nodes = [node, body, actions, ...node.querySelectorAll('.step:not([hidden]) *')].filter(el => el.getClientRects().length);
      return {
        win: [innerWidth, innerHeight], rect: [r.left, r.right, r.width, r.height, r.top, r.bottom],
        doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
        dialogScroll: [node.scrollWidth, node.clientWidth],
        body: [body.scrollWidth, body.clientWidth, body.scrollHeight, body.clientHeight],
        overflow: nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.name || el.id || el.tagName),
        errorVisible: !!err && !err.hidden && err.getClientRects().length > 0,
        actionsBottom: actions.getBoundingClientRect().bottom,
        actionsInside: actions.getBoundingClientRect().bottom <= innerHeight + 1,
      };
    });
    const checkNoX = (info, label) => {
      assert.equal(info.overflow.length, 0, label + ' 节点横向溢出: ' + JSON.stringify(info.overflow));
      assert.ok(info.doc[0] <= info.doc[1], label + ' 文档横向溢出: ' + JSON.stringify(info.doc));
      assert.ok(info.dialogScroll[0] <= info.dialogScroll[1], label + ' 弹窗横向溢出: ' + JSON.stringify(info.dialogScroll));
      assert.ok(info.body[0] <= info.body[1], label + ' 内容区横向溢出: ' + JSON.stringify(info.body));
      assert.ok(info.rect[0] >= -1 && info.rect[1] <= info.win[0] + 1, label + ' 弹窗超出视口: ' + JSON.stringify(info.rect));
      assert.ok(info.rect[4] >= -1 && info.rect[5] <= info.win[1] + 1, label + ' 弹窗纵向超出视口: ' + JSON.stringify(info.rect));
      assert.ok(Math.abs((info.rect[0] + info.rect[1]) / 2 - info.win[0] / 2) <= 1, label + ' 未居中: ' + JSON.stringify(info.rect));
      assert.equal(info.errorVisible, true, label + ' 错误提示应可见');
      assert.ok(info.actionsInside, label + ' 操作栏超出视口: ' + JSON.stringify({ win: info.win, bottom: info.actionsBottom }));
      assert.ok(info.rect[2] <= 760 + 1 && info.rect[3] <= 768 + 1, label + ' 超过固定外框: ' + JSON.stringify(info.rect));
    };
    let info = await probe();
    checkNoX(info, '1424x921');
    assert.ok(Math.abs(info.rect[2] - 760) <= 1 && Math.abs(info.rect[3] - 768) <= 1, JSON.stringify(info.rect));

    for (const [w, h] of [[900, 740], [900, 600], [1424, 600]]) {
      await win.evaluate((wnd, size) => wnd.setContentSize(size.w, size.h), { w, h });
      await page.waitForFunction((size) => innerWidth === size.w && innerHeight === size.h, { w, h });
      await page.waitForTimeout(100);
      info = await probe();
      checkNoX(info, w + 'x' + h);
      if (h === 600) assert.ok(info.body[2] > info.body[3], w + 'x' + h + ' 应可纵向滚动: ' + JSON.stringify(info.body));
    }
    // 最小外框（490×480）与 490×740：单列、可纵向滚动、不横向溢出
    for (const [label, h] of [['490x480', 480], ['490x740', 740]]) {
      await win.evaluate((wnd, height) => { wnd.setSize(wnd.getMinimumSize()[0], height); }, h);
      await page.waitForFunction((height) => innerWidth <= 490 && innerHeight <= height, h);
      await page.waitForTimeout(100);
      info = await probe();
      checkNoX(info, label);
      assert.ok(info.rect[2] <= info.win[0] - 31, label + ' 应保留左右 16px 边距: ' + JSON.stringify({ rect: info.rect, win: info.win }));
      assert.ok(info.body[2] > info.body[3], label + ' 应可纵向滚动: ' + JSON.stringify(info.body));
      if (h === 480) await page.screenshot({ path: join(artifacts, 'project-premise-error-min-490x480.png'), animations: 'disabled' });
    }

    // Esc：先把候选列表关掉，再关弹窗并把焦点送回触发按钮
    await win.evaluate((wnd) => wnd.setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    const genre = dialog.locator('[name="genre"]');
    await genre.focus();
    await genre.fill('');
    await dialog.locator('#create-genre-options').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await dialog.locator('#create-genre-options').isVisible(), false);
    assert.equal(await page.locator('#dialog[open]').count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    await page.waitForTimeout(50);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), 'new-project');
    assert.equal(snapshot(dir), null, 'Esc 取消不保存作品');
    console.log('矮屏/最小视口无横向溢出、就地主线错误、Esc 返回链与焦点回收：通过');
  } finally {
    await stopApp(app);
  }
});

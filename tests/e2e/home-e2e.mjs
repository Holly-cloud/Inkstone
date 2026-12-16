import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { seed } from '../../src/project/example-project.js';
import { trialDirectory, trialProject } from '../../src/project/trial-production.js';
import { addRule } from '../../src/writing-rules/rules-model.mjs';
import { cleanEnv, launchDesktop, readSnapshot, stopApp } from './helpers/desktop-session.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
const executablePath = (await import('electron')).default;
const env = cleanEnv();
mkdirSync(artifacts, { recursive: true });
const run = mkdtempSync(join(artifacts, 'home-e2e-'));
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
      assert.deepEqual(await home.locator('[data-action]').evaluateAll((nodes) => nodes.map((node) => node.dataset.action)), ['new-project']);
      const loaded = snapshot(dir);
      if (data) {
        const { projects, projectId, chapterId } = loaded;
        assert.deepEqual({ projects, projectId, chapterId }, data);
      } else assert.equal(loaded, null);
      await action(page, 'new-project').click();
      const form = page.locator('dialog[open]');
      await form.getByRole('heading', { name: '创建作品', exact: true }).waitFor();
      await form.getByRole('button', { name: '取消' }).click();
      await home.getByText(caption, { exact: true }).waitFor();
      assert.deepEqual(snapshot(dir), loaded);
      await action(page, 'new-project').click();
      await form.getByLabel('书名').fill('新建隔离作品');
      await form.getByRole('button', { name: '创建作品' }).click();
      await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
      assert.equal(await page.locator('.page-title, .page-head').count(), 0);
      await page.getByText('先在「编辑作品」里填写简介').waitFor();
      assert.deepEqual(await page.getByRole('navigation', { name: '工作台导航' }).getByRole('button').allTextContents().then(items => items.slice(0, 2)), ['写作准备', '正文']);
      if (!data) await page.screenshot({ path: join(run, 'empty-writing-preparation.png') });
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
    await page.locator('.page-main').waitFor();
    assert.equal(await page.locator('.page-main').evaluate(node => node === document.activeElement), true);
    await page.locator('.nav [data-value=write]').click();
    assert.match(await page.locator('#chapter-heading').innerText(), /雾抵达之前/);
    assert.equal((snapshot(dir)).projects[0].updatedAt, stamp);
    await action(page, 'home').click();
    await card.waitFor();
    assert.equal(await card.evaluate((node) => node === document.activeElement), true);
    await pick(page, noChapters.id).click();
    await page.locator('.nav [data-value="project"][aria-current="page"]').waitFor();
    assert.equal(await page.locator('#manuscript').count(), 0);
    assert.equal((snapshot(dir)).chapterId, '');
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
    await page.locator('.nav [data-value=write]').click();
    assert.match(await page.locator('#chapter-heading').innerText(), /无人认领的信/);
  });
});

test('保存失败阻止回首页，持久化正文和作品时间都不变', timeout, async () => {
  await desktop('save-failure', small, async (page, app, dir) => {
    await pick(page, book.id).click();
    await page.locator('.nav [data-value=write]').click();
    await page.getByRole('button', { name: '手动微调' }).click();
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
    assert.equal(await page.locator('#manuscript').inputValue(), text);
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
    await page.locator('.nav [data-value=write]').click();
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
    assert.deepEqual([...targets].sort(), ['home-more', 'new-project', 'open-project']);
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
    await page.locator('.nav [data-value=write]').click();
    await page.locator('#chapter-heading').waitFor();
    const widths = await page.locator('.writing-stage').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').map(parseFloat));
    assert.equal(widths.length, 3, String(widths));
    for (const [i, expected] of [206, 826, 344].entries()) assert.ok(Math.abs(widths[i] - expected) < 6, String(widths));
    await action(page, 'home').click();
    await chosen.waitFor();
    assert.deepEqual(await ids(), before);
    assert.equal(await chosen.evaluate((node) => node === document.activeElement), true);
    assert.equal(await scroll.evaluate((node) => node.scrollTop), offset);
  });
});
test('创建作品：建项方式按钮、题材候选、主线引导与必填提示与最小窗口无横溢出', timeout, async () => {
  const dir = join(run, 'project-premise');
  mkdirSync(dir);
  const launched = await launchDesktop({
    root,
    profile: dir,
    mode: 'app',
    env: cleanEnv({ INKSTONE_UPDATE_BASE_URL: 'http://127.0.0.1:1' }),
    beforePage: async (app) => {
      assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir);
    },
  });
  const { app, page } = launched;
  page.setDefaultTimeout(5000);
  try {
    await page.locator('.home [data-action="new-project"]').click();
    const dialog = page.getByRole('dialog', { name: '创建作品' });
    const mode = dialog.locator('fieldset.mode-options');
    assert.equal(await dialog.locator('select[name="mode"]').count(), 0, '建项方式不再使用下拉框');
    assert.equal(await mode.getByRole('radio', { name: '自由写作', exact: true }).isChecked(), true);
    assert.equal(await dialog.getByText('自由写作（章节自己加）').count(), 0);
    assert.equal(await mode.getByRole('radio').count(), 4);
    assert.equal(await mode.getByRole('radio', { name: '计划写作 · 20 章' }).count(), 1);
    const genre = dialog.getByRole('textbox', { name: '题材' });
    await genre.focus();
    const genreOption = dialog.locator('[data-genre-option]');
    assert.ok(await genreOption.count() >= 5);
    await genre.fill('悬');
    assert.equal(await dialog.locator('[data-genre-option]:visible').count(), 1);
    await dialog.locator('[data-genre-option]:visible').click();
    assert.equal(await genre.inputValue(), '悬疑');

    const premise = dialog.getByRole('textbox', { name: '这是个什么故事？' });
    assert.equal(await premise.isVisible(), false);
    await mode.locator('label', { hasText: '计划写作 · 60 章' }).click();
    await premise.waitFor();
    assert.equal(await premise.inputValue(), '');
    const example = dialog.locator('#premise-example');
    assert.match(await example.innerText(), /林岚.*市长.*代价.*失去了父亲的信任/u);
    const candidates = dialog.locator('[data-premise-option]');
    assert.equal(await candidates.count(), 3);
    await candidates.first().click();
    assert.match(await premise.inputValue(), /^实习记者林岚为了查清洪灾真相/u);
    await premise.fill('');
    assert.equal(await dialog.locator('[name="formalConsent"]').count(), 0, '不再出现素材范围勾选项');
    mkdirSync(artifacts, { recursive: true });
    await page.screenshot({ path: join(artifacts, 'project-premise-planned.png'), animations: 'disabled' });

    await dialog.getByRole('textbox', { name: '书名' }).fill('潮门档案');
    await dialog.getByRole('textbox', { name: '题材' }).fill('悬疑');
    await dialog.getByRole('button', { name: '创建作品' }).click();
    const error = dialog.getByRole('alert');
    await error.waitFor();
    assert.equal(await error.innerText(), '请填写这是个什么故事？');
    const window = await app.browserWindow(page);
    await window.evaluate(win => { win.setSize(win.getMinimumSize()[0], 740); });
    await page.waitForFunction(() => innerWidth <= 490);
    assert.ok(await dialog.evaluate(node => [node, ...node.querySelectorAll('.dialog-body, .dialog-foot, [name="premise"], #premise-example')].every(el => el.scrollWidth <= el.clientWidth)));
    await example.scrollIntoViewIfNeeded();
    const layout = await example.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const body = el.closest('.dialog-body').getBoundingClientRect();
      return { top: rect.top - body.top, bottom: body.bottom - rect.bottom, width: innerWidth, height: innerHeight };
    });
    assert.ok(layout.top >= -1 && layout.bottom >= -1, JSON.stringify(layout));
    await page.screenshot({ path: join(artifacts, 'project-premise-required-narrow.png'), animations: 'disabled' });

    console.log('题材候选、建项方式按钮、无勾选项、主线新标题与候选及最小窗口宽度无横溢出：通过');
  } finally {
    await stopApp(app);
  }
});

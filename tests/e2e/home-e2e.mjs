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
      await form.getByRole('heading', { name: '新建作品', exact: true }).waitFor();
      await form.getByRole('button', { name: '取消' }).click();
      await home.getByText(caption, { exact: true }).waitFor();
      assert.deepEqual(snapshot(dir), loaded);
      await action(page, 'new-project').click();
      await form.getByLabel('书名').fill('新建隔离作品');
      await form.getByRole('radio', { name: '自由写作', exact: true }).check();
      await form.getByRole('button', { name: '新建作品' }).click();
      await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
      assert.equal(await page.locator('.page-title, .page-head').count(), 0);
      await page.getByText('作品信息还没填；可在「编辑作品」里补齐').waitFor();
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
test('新建作品：居中紧凑/完整布局、推荐预设、宽高动效边界、窄窗与默认值', timeout, async () => {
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
  page.setDefaultTimeout(8000);
  const rectOf = () => page.locator('#dialog').evaluate((node) => {
    const r = node.getBoundingClientRect();
    return { w: r.width, h: r.height, l: r.left, r: r.right, cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2 };
  });
  const settle = async () => {
    await page.waitForFunction(() => {
      const node = document.getElementById('dialog');
      return node && node.open && !node.classList.contains('is-resizing') && !node.classList.contains('is-entering') && !node.style.width && !node.style.height;
    });
  };
  const startSampler = () => page.evaluate(() => {
    window.__creationSamples = [];
    window.__creationSampling = true;
    window.__creationStart = 0;
    const tick = () => {
      const node = document.getElementById('dialog');
      const anims = node ? node.getAnimations().filter(a => a.playState === 'running') : [];
      if (anims.length) {
        const r = node.getBoundingClientRect();
        const now = performance.now();
        if (!window.__creationStart) window.__creationStart = now;
        window.__creationSamples.push({ t: Math.round(now - window.__creationStart), w: r.width, h: r.height, l: r.left, r: r.right, cx: (r.left + r.right) / 2, anim: [anims[0].effect.getTiming().duration, anims[0].effect.getTiming().easing] });
      }
      if (window.__creationSampling) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const stopSampler = () => page.evaluate(() => { window.__creationSampling = false; return window.__creationSamples; });
  const visibleFields = () => page.locator('#dialog').evaluate((node) => [...node.querySelectorAll('input:not([type="radio"]), textarea')].filter(el => el.getClientRects().length > 0).map(el => el.name));

  try {
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.locator('.home [data-action="new-project"]').click();
    const dialog = page.getByRole('dialog', { name: '新建作品' });
    await dialog.waitFor();
    const mode = dialog.locator('fieldset.mode-options');
    const freeRadio = mode.getByRole('radio', { name: '自由写作', exact: true });
    const freeLabel = mode.locator('label', { hasText: '自由写作' });
    assert.equal(await dialog.locator('select[name="mode"]').count(), 0, '建项方式不再使用下拉框');
    assert.equal(await mode.getByRole('radio', { name: '计划写作 · 60 章', exact: true }).isChecked(), true, '默认回到正式规格默认档');
    assert.equal(await freeRadio.isChecked(), false, '自由写作默认不选中');
    assert.equal(await dialog.getByText('自由写作（章节自己加）').count(), 0);
    assert.equal(await mode.getByRole('radio').count(), 8, '常规 3 档 + 自由写作 + 迁书 4 档');
    assert.equal(await mode.getByRole('radio', { name: '计划写作 · 20 章' }).count(), 1);
    // 自由写作是特殊规格：独立分区、虚线样式，与正式规格分开
    assert.equal(await mode.locator('.mode-list .mode-option').count(), 3);
    assert.match(await mode.locator('.mode-special').innerText(), /特殊规格[\s\S]*自由写作/u);
    assert.equal(await mode.locator('.mode-option-special').count(), 1);
    assert.equal(await freeLabel.evaluate((node) => getComputedStyle(node).borderTopStyle), 'dashed');
    assert.equal(await freeLabel.evaluate((node) => node.classList.contains('mode-option-special')), true);

    // 默认计划写作 60 章：完整 840px 居中；书名、题材、主线与右栏全书写作指导可见
    let rect = await rectOf();
    assert.ok(Math.abs(rect.w - 840) <= 1, JSON.stringify(rect));
    assert.ok(Math.abs(rect.cx - 712) <= 1 && Math.abs(rect.l - 292) <= 1 && Math.abs(rect.r - 1132) <= 1, JSON.stringify(rect));
    assert.deepEqual(await visibleFields(), ['title', 'genre', 'materialEnabled', 'premise', 'guide']);
    assert.equal(await dialog.locator('.create-ext').isVisible(), true);
    assert.equal(await dialog.locator('details, summary').count(), 0);
    assert.equal(await dialog.locator('[name="defaultGoal"], [name="callLimit"], [name="intro"]').count(), 0);
    const defaultText = await dialog.innerText();
    assert.doesNotMatch(defaultText, /更多设置|内容简介|默认目标字数|调用上限|直接建一本空书|两三句话就够|不会发正文|目标字数和调用上限|自动放行/u);
    const wideHeight = rect.h;

    const genre = dialog.getByRole('textbox', { name: '题材' });
    await genre.focus();
    const genreOption = dialog.locator('[data-genre-option]');
    assert.ok(await genreOption.count() >= 5);
    await genre.fill('悬');
    assert.equal(await dialog.locator('[data-genre-option]:visible').count(), 1);
    await dialog.locator('[data-genre-option]:visible').click();
    assert.equal(await genre.inputValue(), '悬疑');

    // 切到特殊规格自由写作：300ms ease-out 从完整窗收为紧凑 570px 居中，高度同步收缩；只显示书名、题材
    await startSampler();
    await freeLabel.click();
    await settle();
    const shrinkSamples = await stopSampler();
    rect = await rectOf();
    assert.ok(Math.abs(rect.w - 570) <= 1 && Math.abs(rect.cx - 712) <= 1 && Math.abs(rect.l - 427) <= 1 && Math.abs(rect.r - 997) <= 1, JSON.stringify(rect));
    assert.ok(rect.h < wideHeight - 100, JSON.stringify({ wideHeight, h: rect.h }));
    const smallHeight = rect.h;
    assert.ok(shrinkSamples.length >= 8, '动效中间采样不足：' + shrinkSamples.length);
    assert.deepEqual([...new Set(shrinkSamples.map(s => s.anim[0]))], [300]);
    assert.deepEqual([...new Set(shrinkSamples.map(s => s.anim[1]))], ['ease-out']);
    assert.ok(shrinkSamples.every(s => Math.abs(s.cx - 712) <= 1 && s.l >= 292 - 1 && s.l <= 427 + 1 && s.r >= 997 - 1 && s.r <= 1132 + 1 && Math.abs(s.l + s.r - 1424) <= 2), JSON.stringify(shrinkSamples.slice(0, 5)));
    assert.ok(shrinkSamples.some(s => s.w > 580 && s.w < 830 && s.h > smallHeight + 5 && s.h < wideHeight - 5), '没有捕获到宽高同步中间态');
    assert.equal(await dialog.evaluate(node => node.style.width + '|' + node.style.height + '|' + node.getAnimations().length), '||0');
    assert.equal(await dialog.locator('.create-ext').isVisible(), false);
    assert.deepEqual(await visibleFields(), ['title', 'genre', 'materialEnabled']);
    assert.equal(await dialog.locator('details, summary').count(), 0);
    assert.equal(await dialog.locator('[name="defaultGoal"], [name="callLimit"], [name="intro"]').count(), 0);
    const freeText = await dialog.innerText();
    assert.doesNotMatch(freeText, /更多设置|内容简介|默认目标字数|调用上限|直接建一本空书|两三句话就够|不会发正文|目标字数和调用上限|自动放行/u);

    // 切回计划写作 60 章：300ms ease-out 宽度 + 高度以中心为轴同步外扩；右栏直接显示全书写作指导
    await startSampler();
    await mode.locator('label', { hasText: '计划写作 · 60 章' }).click();
    await settle();
    const growSamples = await stopSampler();
    rect = await rectOf();
    assert.ok(Math.abs(rect.w - 840) <= 1 && Math.abs(rect.cx - 712) <= 1 && Math.abs(rect.l - 292) <= 1 && Math.abs(rect.r - 1132) <= 1, JSON.stringify(rect));
    assert.ok(rect.h > smallHeight + 100, JSON.stringify({ smallHeight, h: rect.h }));
    assert.ok(growSamples.length >= 8, '动效中间采样不足：' + growSamples.length);
    assert.deepEqual([...new Set(growSamples.map(s => s.anim[0]))], [300]);
    assert.deepEqual([...new Set(growSamples.map(s => s.anim[1]))], ['ease-out']);
    assert.ok(growSamples.every(s => Math.abs(s.cx - 712) <= 1 && s.l >= 292 - 1 && s.l <= 427 + 1 && s.r >= 997 - 1 && s.r <= 1132 + 1 && Math.abs(s.l + s.r - 1424) <= 2), JSON.stringify(growSamples.slice(0, 5)));
    assert.ok(growSamples.some(s => s.w > 580 && s.w < 830 && s.h > smallHeight + 5 && s.h < rect.h - 5), '没有捕获到宽高同步中间态');
    assert.equal(await dialog.evaluate(node => node.style.width + '|' + node.style.height + '|' + node.getAnimations().length), '||0');
    assert.ok(await dialog.locator('.create-ext').isVisible());
    assert.ok(await dialog.getByRole('textbox', { name: '全书写作指导' }).isVisible());
    assert.equal(await dialog.locator('details, summary').count(), 0);
    assert.equal(await dialog.locator('[name="defaultGoal"], [name="callLimit"], [name="intro"]').count(), 0);
    assert.equal(await dialog.locator('[name="formalConsent"]').count(), 0, '不再出现素材范围勾选项');
    assert.deepEqual(await visibleFields(), ['title', 'genre', 'materialEnabled', 'premise', 'guide']);
    const creationCols = await dialog.evaluate((node) => {
      const grid = node.querySelector('.create-grid');
      return {
        cols: getComputedStyle(grid).gridTemplateColumns.split(' ').map(value => Math.round(parseFloat(value))),
        grid: Math.round(grid.getBoundingClientRect().width),
        main: Math.round(node.querySelector('.create-main').getBoundingClientRect().width),
        ext: Math.round(node.querySelector('.create-ext').getBoundingClientRect().width),
      };
    });
    assert.equal(creationCols.cols[1], 248);
    assert.equal(creationCols.ext, 248);
    assert.equal(creationCols.main, creationCols.cols[0]);
    assert.equal(creationCols.cols[0] + 22 + 248, creationCols.grid, '双栏占满创建窗口宽度：' + JSON.stringify(creationCols));
    const formalText = await dialog.innerText();
    assert.match(formalText, /推荐预设/u);
    assert.match(formalText, /点一句填入，可修改/u);
    assert.doesNotMatch(formalText, /更多设置|内容简介|默认目标字数|调用上限|两三句话就够|不会发正文|目标字数和调用上限/u);

    const premise = dialog.getByRole('textbox', { name: '这是个什么故事？' });
    const candidates = dialog.locator('[data-premise-option]');
    assert.equal(await candidates.count(), 3);
    await candidates.first().click();
    assert.match(await premise.inputValue(), /^实习记者林岚为了查清洪灾真相/u);
    assert.equal(await candidates.first().getAttribute('data-selected'), 'true');
    assert.match(await candidates.first().innerText(), /已填入/u);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'premise');
    assert.equal(await dialog.isVisible(), true, '点选预设不应提交表单');
    await premise.fill('');
    await candidates.first().click();
    await premise.fill('');
    mkdirSync(artifacts, { recursive: true });
    await page.screenshot({ path: join(artifacts, 'project-premise-planned.png'), animations: 'disabled' });

    // 计划写作各档互切不播动画
    await mode.locator('label', { hasText: '计划写作 · 20 章' }).click();
    assert.equal(await dialog.evaluate(node => node.getAnimations().length), 0);
    await settle();

    // 校验：计划写作主线必填，错误固定在底部页脚
    await dialog.getByRole('textbox', { name: '书名' }).fill('潮门档案');
    await dialog.getByRole('textbox', { name: '题材' }).fill('悬疑');
    await dialog.getByRole('button', { name: '新建作品' }).click();
    const error = dialog.getByRole('alert');
    await error.waitFor();
    assert.equal(await error.innerText(), '请填写这是个什么故事？');

    // prefers-reduced-motion: reduce 跳过宽度/高度动画，直接到位
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    await mode.locator('label', { hasText: '计划写作 · 60 章' }).click();
    assert.equal(await dialog.evaluate(node => node.getAnimations().length), 0);
    rect = await rectOf();
    assert.ok(Math.abs(rect.w - 840) <= 1 && Math.abs(rect.cx - 712) <= 1 && Math.abs(rect.l - 292) <= 1, JSON.stringify(rect));
    assert.equal(await dialog.evaluate(node => node.classList.contains('is-resizing') || node.classList.contains('is-entering')), false);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // 快速连点：从当前视觉边界接续；淡入 class 不被最后一次切换清掉，透明度平滑续播不跳成 1
    await page.evaluate(() => {
      window.__rapidSnaps = [];
      const snap = (tag) => {
        const node = document.getElementById('dialog');
        const premise = node.querySelector('.premise-block');
        const ext = node.querySelector('.create-ext');
        window.__rapidSnaps.push({
          tag, cls: node.className, layout: node.dataset.creationLayout,
          op: Number(getComputedStyle(premise).opacity), extOp: Number(getComputedStyle(ext).opacity),
          anims: node.getAnimations().map(a => ({ state: a.playState, dur: a.effect.getTiming().duration, easing: a.effect.getTiming().easing })),
        });
      };
      const pick = (value) => document.querySelector('#dialog input[name="mode"][value="' + value + '"]').click();
      pick('manual');
      setTimeout(() => { pick('formal20'); snap('after20'); }, 30);
      setTimeout(() => { snap('before60'); pick('formal60'); snap('after60'); }, 55);
      setTimeout(() => snap('later'), 145);
    });
    await page.waitForTimeout(230);
    const rapidSnaps = Object.fromEntries((await page.evaluate(() => window.__rapidSnaps)).map(item => [item.tag, item]));
    assert.match(rapidSnaps.after20.cls, /is-entering/u, '进入计划写作应开始淡入');
    assert.equal(rapidSnaps.after20.layout, 'wide');
    assert.match(rapidSnaps.after60.cls, /is-entering/u, '连点到 60 章后淡入 class 仍应保留：' + JSON.stringify(rapidSnaps.after60));
    assert.ok(rapidSnaps.after60.op >= 0 && rapidSnaps.after60.op < 0.98, JSON.stringify(rapidSnaps.after60));
    assert.ok(rapidSnaps.after60.extOp >= 0 && rapidSnaps.after60.extOp < 0.98, JSON.stringify(rapidSnaps.after60));
    assert.ok(rapidSnaps.after60.op >= rapidSnaps.before60.op - 0.02, JSON.stringify({ before60: rapidSnaps.before60, after60: rapidSnaps.after60 }));
    if (rapidSnaps.after60.cls.includes('is-resizing')) {
      assert.ok(rapidSnaps.after60.anims.some(a => a.dur === 300 && ['running', 'pending'].includes(a.state)), JSON.stringify(rapidSnaps.after60.anims));
    }
    assert.ok(rapidSnaps.later.op >= rapidSnaps.after60.op - 0.02 && rapidSnaps.later.op <= 1, JSON.stringify({ after60: rapidSnaps.after60, later: rapidSnaps.later }));
    await settle();
    await page.waitForFunction(() => document.getElementById('dialog').classList.contains('is-entering') === false);
    rect = await rectOf();
    assert.equal(await mode.getByRole('radio', { name: '计划写作 · 60 章' }).isChecked(), true);
    assert.ok(Math.abs(rect.w - 840) <= 1 && Math.abs(rect.cx - 712) <= 1, JSON.stringify(rect));
    assert.equal(await dialog.evaluate(node => [node.style.width, node.style.height, node.classList.contains('is-resizing'), node.classList.contains('is-entering'), node.getAnimations().length].join('|')), '||false|false|0');
    assert.equal(await dialog.evaluate(node => [Number(getComputedStyle(node.querySelector('.premise-block')).opacity), Number(getComputedStyle(node.querySelector('.create-ext')).opacity)].join('|')), '1|1');
    assert.deepEqual(await visibleFields(), ['title', 'genre', 'materialEnabled', 'premise', 'guide']);

    // 草稿在切回自由写作时隐藏且不采集，切回计划写作恢复
    await candidates.first().click();
    const draft = await premise.inputValue();
    await dialog.getByRole('textbox', { name: '全书写作指导' }).fill('第三人称限知，克制留白。');
    await mode.locator('label', { hasText: '自由写作' }).click();
    await settle();
    assert.deepEqual(await visibleFields(), ['title', 'genre', 'materialEnabled']);
    rect = await rectOf();
    assert.ok(Math.abs(rect.w - 570) <= 1 && Math.abs(rect.cx - 712) <= 1, JSON.stringify(rect));
    await mode.locator('label', { hasText: '计划写作 · 60 章' }).click();
    await settle();
    assert.equal(await premise.inputValue(), draft);
    assert.equal(await dialog.getByRole('textbox', { name: '全书写作指导' }).inputValue(), '第三人称限知，克制留白。');

    // 窄窗 490×740：居中、无横向溢出、双栏改单列、操作栏在视口内
    await page.getByRole('textbox', { name: '这是个什么故事？' }).fill('');
    await dialog.getByRole('button', { name: '新建作品' }).click();
    await error.waitFor();
    const win = await app.browserWindow(page);
    await win.evaluate(w => { w.setSize(w.getMinimumSize()[0], 740); });
    await page.waitForFunction(() => innerWidth <= 490);
    await page.waitForTimeout(120);
    const overflow = await dialog.evaluate((node) => {
      const nodes = [node, ...node.querySelectorAll('.dialog-body, .dialog-actions, .dialog-foot, [name="title"], [name="genre"], [name="premise"], .premise-presets, .create-ext, [name="guide"]')];
      const r = node.getBoundingClientRect();
      const main = node.querySelector('.create-main').getBoundingClientRect();
      const ext = node.querySelector('.create-ext').getBoundingClientRect();
      const actions = node.querySelector('.dialog-actions').getBoundingClientRect();
      const cols = getComputedStyle(node.querySelector('.create-grid')).gridTemplateColumns;
      const body = node.querySelector('.dialog-body');
      return {
        win: [innerWidth, innerHeight], rect: [r.left, r.right, r.width],
        failures: nodes.filter(el => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.name || el.id || el.tagName),
        cols, mainBottom: main.bottom, extTop: ext.top, actionsBottom: actions.bottom,
        body: [body.scrollWidth, body.clientWidth],
        layout: node.dataset.creationLayout,
      };
    });
    assert.ok(overflow.win[0] <= 490 && overflow.win[1] <= 740, JSON.stringify(overflow.win));
    assert.equal(overflow.failures.length, 0, JSON.stringify(overflow));
    assert.ok(overflow.rect[0] >= -1 && overflow.rect[1] <= overflow.win[0] + 1, JSON.stringify(overflow));
    assert.ok(Math.abs((overflow.rect[0] + overflow.rect[1]) / 2 - overflow.win[0] / 2) <= 1, JSON.stringify(overflow.rect));
    assert.equal(overflow.cols.split(' ').length, 1, '窄窗双栏应改单列');
    assert.ok(overflow.extTop >= overflow.mainBottom - 1);
    assert.ok(overflow.actionsBottom <= overflow.win[1] + 1, JSON.stringify(overflow));
    assert.ok(overflow.body[0] <= overflow.body[1] + 1);
    const premiseExample = dialog.locator('.premise-presets');
    await premiseExample.scrollIntoViewIfNeeded();
    const planLayout = await premiseExample.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const body = el.closest('.dialog-body').getBoundingClientRect();
      return { top: rect.top - body.top, bottom: body.bottom - rect.bottom, width: innerWidth, height: innerHeight };
    });
    assert.ok(planLayout.top >= -1 && planLayout.bottom >= -1, JSON.stringify(planLayout));
    await page.screenshot({ path: join(artifacts, 'project-premise-required-narrow.png'), animations: 'disabled' });

    // 窄窗下宽度被视口钳制、两种模式同宽且居中；切回自由写作仍保留高度动效与不裁切
    const narrowFormal = await rectOf();
    await mode.locator('label', { hasText: '自由写作' }).click();
    const narrowAnims = await dialog.evaluate(node => node.getAnimations().filter(a => a.playState === 'running').map(a => [a.effect.getTiming().duration, a.effect.getTiming().easing]));
    assert.equal(narrowAnims.length, 1);
    assert.deepEqual(narrowAnims[0], [300, 'ease-out']);
    await settle();
    const narrowManual = await rectOf();
    assert.ok(Math.abs(narrowManual.w - narrowFormal.w) <= 1 && Math.abs(narrowManual.cx - narrowFormal.cx) <= 1 && Math.abs(narrowManual.cx - overflow.win[0] / 2) <= 1, JSON.stringify({ narrowFormal, narrowManual, win: overflow.win }));
    assert.deepEqual(await visibleFields(), ['title', 'genre', 'materialEnabled']);
    assert.equal(await dialog.locator('.create-ext').isVisible(), false);
    assert.equal(await dialog.evaluate(node => node.dataset.creationLayout), 'compact');
    assert.ok(narrowManual.h < narrowFormal.h, JSON.stringify({ narrowFormal, narrowManual }));
    await mode.locator('label', { hasText: '计划写作 · 60 章' }).click();
    await settle();

    // 恢复 1424×921，提交计划写作 60 章，核对真实落库默认值与隐藏字段
    await win.evaluate(w => { w.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await settle();
    await dialog.getByRole('textbox', { name: '这是个什么故事？' }).fill('选择的代价');
    await dialog.getByRole('textbox', { name: '全书写作指导' }).fill('第三人称限知，克制留白。');
    await dialog.getByRole('button', { name: '新建作品' }).click();
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    const saved = snapshot(dir).projects.find(book => book.title === '潮门档案');
    assert.ok(saved, '作品应写入隔离库');
    assert.equal(saved.genre, '悬疑');
    assert.equal(saved.premise, '选择的代价');
    assert.equal(saved.intro, '');
    assert.equal(saved.guide, '第三人称限知，克制留白。');
    assert.equal(saved.production.mode, 'formal60');
    assert.equal(saved.production.defaultGoal, 2500);
    assert.equal(saved.production.callLimit, 90);

    // 编辑作品窗口未被带偏：宽度仍 544、无固定页脚占位，校验错误仍在 .dialog-body 内
    await page.locator('.page-rail-item[data-value="basics"]').click();
    await page.locator('[data-action="edit-project"]').first().click();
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
    // 无错误时正文区底部不留空页脚：显示错误前后高度差只来自错误文本本身，不在动作栏外额外常驻 12px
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

    console.log('开书居中布局、推荐预设、宽高动效、reduce/快速切换连点淡入、窄窗、默认值与编辑窗口隔离：通过');
  } finally {
    await stopApp(app);
  }
});

test('新建作品：矮屏滚动条、主线校验错误与最小视口下无横向溢出', timeout, async () => {
  const dir = join(run, 'project-responsive');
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
  page.setDefaultTimeout(8000);
  try {
    await page.locator('.home [data-action="new-project"]').click();
    const dialog = page.getByRole('dialog', { name: '新建作品' });
    await dialog.waitFor();
    await dialog.getByRole('radio', { name: '计划写作 · 60 章' }).check();
    await page.waitForFunction(() => {
      const node = document.getElementById('dialog');
      return node && !node.classList.contains('is-resizing') && !node.classList.contains('is-entering') && node.dataset.creationLayout === 'wide';
    });
    await dialog.getByRole('textbox', { name: '书名' }).fill('矮屏校验');
    await dialog.getByRole('textbox', { name: '题材' }).fill('悬疑');
    await dialog.getByRole('button', { name: '新建作品' }).click();
    const error = dialog.getByRole('alert');
    await error.waitFor();
    assert.equal(await error.innerText(), '请填写这是个什么故事？');
    const win = await app.browserWindow(page);
    const probe = () => dialog.evaluate((node) => {
      const body = node.querySelector('.dialog-body');
      const grid = node.querySelector('.create-grid');
      const main = node.querySelector('.create-main');
      const ext = node.querySelector('.create-ext');
      const actions = node.querySelector('.dialog-actions');
      const err = node.querySelector('.form-error');
      const r = node.getBoundingClientRect();
      const nodes = [node, body, grid, main, ext, actions, node.querySelector('.dialog-foot'), ...node.querySelectorAll('[name="title"], [name="genre"], [name="premise"], [name="guide"], .premise-preset')].filter(Boolean);
      return {
        win: [innerWidth, innerHeight],
        rect: [r.left, r.right, r.width, r.height],
        doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
        dialogScroll: [node.scrollWidth, node.clientWidth],
        body: [body.scrollWidth, body.clientWidth, body.scrollHeight, body.clientHeight],
        cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        mainW: Math.round(main.getBoundingClientRect().width), extW: Math.round(ext.getBoundingClientRect().width),
        overflow: nodes.filter(el => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.name || el.id || el.tagName),
        errorVisible: !err.hidden && err.getClientRects().length > 0,
        actionsBottom: actions.getBoundingClientRect().bottom,
        actionsInside: actions.getBoundingClientRect().bottom <= innerHeight + 1,
        bodyTop: body.scrollTop,
      };
    });
    const checkNoX = (info, label) => {
      assert.equal(info.overflow.length, 0, label + ' 节点横向溢出: ' + JSON.stringify(info));
      assert.ok(info.doc[0] <= info.doc[1], label + ' 文档横向溢出: ' + JSON.stringify(info.doc));
      assert.ok(info.dialogScroll[0] <= info.dialogScroll[1], label + ' 弹窗横向溢出: ' + JSON.stringify(info.dialogScroll));
      assert.ok(info.body[0] <= info.body[1], label + ' 内容区横向溢出: ' + JSON.stringify(info.body));
      assert.ok(info.rect[0] >= -1 && info.rect[1] <= info.win[0] + 1, label + ' 弹窗超出视口: ' + JSON.stringify(info.rect));
      assert.ok(Math.abs((info.rect[0] + info.rect[1]) / 2 - info.win[0] / 2) <= 1, label + ' 未居中: ' + JSON.stringify({ rect: info.rect, win: info.win }));
      assert.equal(info.errorVisible, true, label + ' 错误提示应可见');
      assert.ok(info.actionsInside, label + ' 操作栏超出视口: ' + JSON.stringify({ win: info.win, actionsBottom: info.actionsBottom }));
    };

    // 900×740、900×600、1424×600：错误提示 + 自然内容高于可用高度，触发纵向滚动条，不得再挤出横向滚动条
    for (const [w, h] of [[900, 740], [900, 600], [1424, 600]]) {
      await win.evaluate((win, size) => win.setContentSize(size.w, size.h), { w, h });
      await page.waitForFunction((size) => innerWidth === size.w && innerHeight === size.h, { w, h });
      await page.waitForTimeout(120);
      const info = await probe();
      const label = w + 'x' + h;
      checkNoX(info, label);
      assert.ok(info.body[2] > info.body[3], label + ' 应出现纵向滚动条场景: ' + JSON.stringify(info.body));
      assert.equal(info.cols, 2, label + ' 应保持双栏');
      assert.ok(info.mainW >= 300 && info.extW === 248, label + ' 双栏比例/右栏宽度异常: ' + JSON.stringify({ mainW: info.mainW, extW: info.extW }));
      assert.ok(info.mainW + info.extW + 22 <= info.body[1], label + ' 两栏超出可用内宽: ' + JSON.stringify({ mainW: info.mainW, extW: info.extW, body: info.body }));
      if (h === 600 && w === 900) await page.screenshot({ path: join(artifacts, 'project-premise-error-900x600.png'), animations: 'disabled' });
    }

    // 最小窗口（490×480 外框）与 490×740：单列堆叠、错误提示可见、无横向溢出
    for (const [mode, w, h] of [['size', 490, 480], ['content', 490, 740]]) {
      await win.evaluate((win, size) => {
        if (size.mode === 'size') win.setSize(size.w, size.h);
        else win.setContentSize(size.w, size.h);
      }, { mode, w, h });
      await page.waitForFunction((size) => innerWidth <= size.w && innerHeight <= size.h, { w, h });
      await page.waitForTimeout(120);
      const info = await probe();
      const label = mode + '-' + info.win.join('x');
      checkNoX(info, label);
      assert.equal(info.cols, 1, label + ' 应堆叠为单列');
      assert.ok(info.body[2] > info.body[3], label + ' 应可纵向滚动: ' + JSON.stringify(info.body));
      assert.ok(info.extW > 0 && info.extW <= info.body[1], label + ' 右栏应适配单列宽度: ' + JSON.stringify(info));
      if (w === 490 && h === 480) await page.screenshot({ path: join(artifacts, 'project-premise-error-min-490x480.png'), animations: 'disabled' });
    }
    console.log('矮屏/纵向滚动条/错误提示/最小视口无横向溢出：通过');
  } finally {
    await stopApp(app);
  }
});

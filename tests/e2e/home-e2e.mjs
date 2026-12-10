import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { seed } from '../../src/project/example-project.js';
import { trialDirectory, trialProject } from '../../src/project/trial-production.js';
import { addRule } from '../../src/writing-rules/rules-model.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
const executablePath = (await import('electron')).default;
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (/^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/i.test(name)) delete env[name];
}
mkdirSync(artifacts, { recursive: true });
const run = mkdtempSync(join(artifacts, 'home-e2e-'));
const empty = { projects: [], projectId: '', chapterId: '' };
const stamp = '2024-01-02T03:04:05.000Z';
const cards = '.home button.home-card[data-action="open-project"][data-value]';
const action = (page, name) => page.locator('[data-action="' + name + '"]');
function snapshot(dir) {
  // Inspect disk without resetting the renderer's tracked save revision via load().
  const db = new DatabaseSync(join(dir, 'writing.sqlite'), { readOnly: true });
  try { return JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? 'null'); }
  finally { db.close(); }
}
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
  const app = await electron.launch({ executablePath, args: [root, '--user-data-dir=' + dir], env, cwd: root, timeout: 30000 });
  try {
    assert.deepEqual(await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged })), { profile: dir, packaged: false });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await page.locator('.home').waitFor();
    const ready = performance.now() - start;
    assert.equal(await page.evaluate(async () => (await window.zhijianDesktop.modelStatus()).value.mode), 'demo');
    await check(page, app, dir, ready);
  } finally { await app.close(); }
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
      await form.getByText('新建作品', { exact: true }).waitFor();
      await form.getByRole('button', { name: '取消' }).click();
      await home.getByText(caption, { exact: true }).waitFor();
      assert.deepEqual(snapshot(dir), loaded);
      await action(page, 'new-project').click();
      await form.getByLabel('书名').fill('新建隔离作品');
      await form.getByRole('button', { name: '创建作品' }).click();
      await page.getByRole('heading', { name: '剧情大纲' }).waitFor();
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
  assert.match(message, /未切换到示例工作区/);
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
    await page.locator('.home-sort').focus();
    await page.keyboard.press('Tab');
    assert.deepEqual(await firstCard.evaluate((node) => {
      const { outlineWidth, outlineStyle } = getComputedStyle(node);
      return [document.activeElement === node, outlineWidth, outlineStyle];
    }), [true, '2px', 'solid']);
    await card.focus();
    await page.keyboard.press('Enter');
    await page.locator('#chapter-heading').waitFor();
    assert.match(await page.locator('#chapter-heading').innerText(), /雾抵达之前/);
    assert.equal(await page.locator('#chapter-heading').evaluate((node) => node === document.activeElement), true);
    assert.equal((snapshot(dir)).projects[0].updatedAt, stamp);
    await action(page, 'home').click();
    await card.waitFor();
    assert.equal(await card.evaluate((node) => node === document.activeElement), true);
    await pick(page, noChapters.id).click();
    await page.locator('.nav [data-value="outline"][aria-current="page"]').waitFor();
    assert.equal(await page.locator('#manuscript').count(), 0);
    assert.equal((snapshot(dir)).chapterId, '');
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
    assert.match(await page.locator('#chapter-heading').innerText(), /无人认领的信/);
  });
});

test('保存失败阻止回首页，持久化正文和作品时间都不变', timeout, async () => {
  await desktop('save-failure', small, async (page, app, dir) => {
    await pick(page, book.id).click();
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

test('300 本作品：首页分页、搜索、排序和往返保留状态；分别记录首屏与输入耗时', timeout, async () => {
  const body = '正文排除标记 ' + '潮汐 😀\n'.repeat(1200);
  const projects = Array.from({ length: 300 }, (_, index) => {
    const n = String(index).padStart(3, '0');
    const chapter = { id: 'first', title: index === 17 ? '独有章节 Needle' : '夹具第一章', body: body + '潮'.repeat(index), goal: 2500,
      history: [{ id: 'old', at: stamp, label: '合成历史', body }, { id: 'older', at: stamp, label: '早期历史', body }], version: 2, state: index < 75 ? '已完成' : '写作中', referenceIds: [], beat: '' };
    return { id: 'bulk-' + n, title: 'ＢuLk 合成作品 ' + n, genre: '科幻', createdAt: new Date(Date.UTC(2023, 0, index + 1)).toISOString(),
      updatedAt: new Date(Date.UTC(2024, 0, 300 - index)).toISOString(), chapters: [chapter], entries: [], relations: [], threads: [], intro: '', guide: '' };
  });
  const data = { projects, projectId: projects[0].id, chapterId: 'first' };
  await desktop('bulk', data, async (page, _app, _dir, ready) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const list = page.locator(cards);
    const search = page.locator('.home input[type="search"]');
    const filter = page.locator('.home-filter');
    const sort = page.locator('.home-sort');
    const more = page.locator('.home').getByRole('button', { name: '加载更多' });
    const ids = () => list.evaluateAll((nodes) => nodes.map((node) => node.dataset.value));
    assert.equal(await list.count(), 24);
    assert.equal((await ids())[0], 'bulk-000');
    await page.locator('.home').getByText(/300\s*(本|部)(作品)?/u).waitFor();
    const targets = await page.locator('.home [data-action]').evaluateAll((nodes) => [...new Set(nodes.map((node) => node.dataset.action))]);
    assert.ok(targets.every((name) => ['new-project', 'open-project', 'home-more', 'home-reset'].includes(name)), targets.join(', '));
    assert.equal(await page.locator('.home [aria-haspopup="menu"], .home [role="menu"], .home details').count(), 0);
    await more.click();
    assert.equal(await list.count(), 48);
    const inputMs = await search.evaluate((input) => {
      input.focus();
      input.value = 'bUlK';
      const start = performance.now();
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      return new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now() - start)));
    });
    console.log('300 books: Electron launch to visible home ' + ready.toFixed(1) + ' ms; search input to next frame ' + inputMs.toFixed(1) + ' ms');
    assert.equal(await list.count(), 24);
    const retainedInputFocus = await search.evaluate((node) => node === document.activeElement);
    await search.fill('ＮＥＥＤＬＥ');
    assert.deepEqual(await ids(), ['bulk-017']);
    await search.fill('正文排除标记');
    assert.equal(await list.count(), 0);
    await search.fill('科幻');
    assert.equal(await list.count(), 24);
    await more.click();
    assert.equal(await list.count(), 48);
    await sort.selectOption('createdAt');
    assert.equal(await list.count(), 24);
    assert.equal((await ids())[0], 'bulk-299');
    await search.fill('ｂｕｌｋ');
    await filter.selectOption('已完成');
    assert.equal((await ids())[0], 'bulk-074');
    await more.click();
    const before = await ids();
    assert.equal(before.length, 48);
    const chosen = list.nth(29);
    await chosen.scrollIntoViewIfNeeded();
    const scroll = page.locator('.home-scroll');
    const offset = await scroll.evaluate((node) => node.scrollTop);
    assert.ok(offset > 0, 'home scroll must be exercised');
    await chosen.focus();
    await page.keyboard.press('Enter');
    await page.locator('#chapter-heading').waitFor();
    const widths = await page.locator('.writing-stage').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').map(parseFloat));
    assert.equal(widths.length, 3, String(widths));
    for (const [i, expected] of [206, 826, 344].entries()) assert.ok(Math.abs(widths[i] - expected) < 6, String(widths));
    await action(page, 'home').click();
    await chosen.waitFor();
    assert.deepEqual(await ids(), before);
    assert.equal(await search.inputValue(), 'ｂｕｌｋ');
    assert.equal(await filter.inputValue(), '已完成');
    assert.equal(await sort.inputValue(), 'createdAt');
    assert.equal(await chosen.evaluate((node) => node === document.activeElement), true);
    assert.equal(await scroll.evaluate((node) => node.scrollTop), offset);
    assert.equal(retainedInputFocus, true, 'search input should retain focus while results update');
  });
});

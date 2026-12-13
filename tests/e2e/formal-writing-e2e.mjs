import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'formal-writing-e2e-');
const profile = join(dir, 'Inkstone');
const artifacts = join(root, 'tests', 'artifacts');
const executablePath = (await import('electron')).default;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/iu.test(key)));
let app;
let page;

function load() {
  const db = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
  try {
    const snapshot = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
    return snapshot.projects.find((book) => book.id === snapshot.projectId);
  } finally { db.close(); }
}
const consolePanel = () => page.getByRole('complementary', { name: '写作控制台' });
const proof = async name => {
  const folder = join(root, '.tmp', 'writing-console');
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' });
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const action = (name) => page.locator('[data-action="' + name + '"]');
const dialog = () => page.locator('#dialog');
const submit = () => page.locator('#dialog button[type="submit"]');
const saved = () => page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();

// 生成、交接、采纳都在对话框关闭后继续跑，界面文案会先于任务完成出现；
// 只有已落盘的检查点才能作为“这一步做完了”的依据。
async function until(what, done, timeout = 120000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let book = null;
    try { book = load(); } catch { /* 读写撞车：下一轮再读 */ }
    if (book && done(book)) return book;
    if (Date.now() > deadline) {
      throw new Error('等待超时：' + what + ' · ' + JSON.stringify(book?.production?.writingBatch ?? null));
    }
    await sleep(40);
  }
}
const batchDone = (book, count) => {
  const batch = book.production.writingBatch;
  return Boolean(batch && batch.chapterIds.length === count && batch.cursor === count && batch.state === 'done');
};
async function confirmAction(name, fields = {}) {
  await action(name).click();
  const open = dialog();
  for (const [field, value] of Object.entries(fields)) await open.locator('[name="' + field + '"]').fill(String(value));
  if (name === 'production-range') await open.getByRole('button', { name: '预览范围' }).click();
  await open.locator('[data-action="production-writing-confirm"]').click();
}
async function openChapter(index) {
  await page.locator('.chapter-nav .chapter-tab').nth(index).click();
}
async function launch() {
  app = await electron.launch({ executablePath, args: [join(root, "tests/fixtures/transport-entry.mjs"), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  assert.equal(await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData')), profile);
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('正式写作专项禁止联网'); }; });
  page = await app.firstWindow();
  page.setDefaultTimeout(5000);
}

try {
  seedDesktopFixture(profile);
  mkdirSync(artifacts, { recursive: true });
  await launch();
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="library"]').click();
  await action('edit-entry').filter({ hasNotText: '新建' }).first().click();
  await dialog().getByRole('heading', { name: '编辑人物' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-character-edit.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '新建人物' }).click();
  await dialog().getByRole('heading', { name: '新建人物' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-character-new.png') });
  await page.keyboard.press('Escape');
  await page.locator('.nav [data-value="threads"]').click();
  await action('edit-thread').last().click();
  await dialog().getByRole('heading', { name: '编辑伏笔' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-thread.png') });
  await page.keyboard.press('Escape');
  await page.locator('.nav [data-value="write"]').click();
  assert.equal(await page.getByText('这是正式档：请用下面的「采纳本章」「定稿本章」或「重写本章」按钮。', { exact: true }).count(), 0);
  await page.getByRole('button', { name: '章节资料', exact: true }).click();
  const context = page.getByRole('complementary', { name: '章节资料', exact: true });
  await context.getByRole('heading', { name: '雾抵达之前' }).waitFor();
  assert.doesNotMatch(await context.innerText(), /正文档|右侧「正式正文」/u);
  await context.getByRole('heading', { name: '本章伏笔' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(artifacts, 'entry-hint-free-context.png'), animations: 'disabled' });
  await context.getByRole('button', { name: '编辑章纲', exact: true }).click();
  await dialog().locator('[name="beat"]').waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-outline-edit.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '返回首页' }).click();
  await page.click('.home [data-action="new-project"]');
  await page.selectOption('[name="mode"]', 'formal60');
  await page.fill('[name="title"]', '潮门正文专项');
  await page.fill('[name="genre"]', '悬疑');
  await page.fill('[name="premise"]', '选择的代价');
  await page.check('[name="formalConsent"]');
  await page.getByRole('button', { name: '创建作品', exact: true }).click();
  await saved();

  await page.getByRole('button', { name: '启动筹备', exact: true }).click();
  await until('连续筹备跑到放行', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
  await action('model-settings').click();
  await page.locator('#developer-mode').check();
  await action('model-traces').waitFor();
  await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
  await page.getByRole('region', { name: '正文生产进度', exact: true }).getByRole('heading', { name: '正式正文 · 计划版本 1', exact: true }).waitFor();

  const published = load();
  for (const [view, editor, message] of [
    ['threads', 'edit-thread', /伏笔的埋设和回收已随计划发布/u],
    ['chapters', 'add-chapter', /正式档不能直接插章/u],
    ['outline', 'edit-chapter', /章纲已随计划发布/u],
  ]) {
    await page.locator('.nav [data-value="' + view + '"]').click();
    const content = page.locator('.page');
    assert.equal(await content.locator('[data-action="edit-entry"], [data-action="edit-thread"], [data-action="add-chapter"], [data-action="edit-chapter"], [data-action^="reorder-"]').count(), 0);
    await content.getByText(/「编辑作品」可修改故事主线与结局/u).waitFor();
    await content.getByRole('button', { name: '编辑作品', exact: true }).press('Enter');
    assert.equal(await dialog().locator('[name="premise"]').inputValue(), '选择的代价');
    await page.keyboard.press('Escape');
    // Simulate a stale renderer control, not a click on a hidden app button.
    await content.evaluate((node, action) => {
      const button = document.createElement('button');
      button.dataset.action = action;
      node.append(button);
      button.click();
      button.remove();
    }, editor);
    await page.locator('#toast').filter({ hasText: message }).waitFor();
    await dialog().waitFor({ state: 'hidden' });
  }
  assert.deepEqual(load(), published);
  await page.locator('.nav [data-value="write"]').click();

  await openChapter(0);
  const panel = consolePanel();
  await panel.getByText('尾章定稿后可用', { exact: true }).waitFor();
  assert.equal(await panel.locator('details[open]').count(), 0);
  assert.match(await panel.getByRole('region', { name: '全书' }).innerText(), /全书 0\/60 章 · 计划 v1 已放行/u);
  const help = panel.locator('summary[aria-label="本章操作说明"]');
  await help.focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'production-single');
  await proof('01-unstarted');
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
  await confirmAction('production-single');
  await panel.getByText('生成中', { exact: true }).waitFor();
  await proof('02-running');
  await app.evaluate(() => { delete process.env.ZHIJIAN_FORMAL_STUB; });
  const generated = await until('正本与事实同时写入', book => batchDone(book, 1));
  await panel.getByText('已生成', { exact: true }).waitFor();
  await proof('03-generated');
  const [first, other] = generated.chapters;
  assert.ok(first.body && !first.pendingDraft && !first.previousBody);
  assert.ok(generated.facts.some(row => row.chapterId === first.id && row.revision === first.version));
  assert.ok(first.characterStates.entries.length);
  assert.equal(await action('production-adopt').count(), 0);
  assert.equal(await action('review-toggle').count(), 0);

  for (const suffix of ['她在门口等候。', '她锁好门窗。']) {
    const previous = load().chapters[0].body;
    await confirmAction('production-body', { text: first.body + '\n\n' + suffix });
    const saved = await until('手改已保存', book => book.chapters[0].body.endsWith(suffix));
    assert.equal(saved.chapters[0].previousBody, previous);
    assert.deepEqual(saved.chapters[1], other);
    await page.getByText('事实与角色状态未更新；过期结果不会用于后续起稿。').waitFor();
    await action('previous-body').click();
    const old = dialog().getByRole('textbox', { name: '旧稿' });
    assert.equal(await old.inputValue(), previous);
    assert.equal(await old.getAttribute('readonly'), '');
    assert.equal(await submit().count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#manuscript').inputValue(), saved.chapters[0].body);
  }
  await confirmAction('production-handoff');
  await until('手改后重新提取', book => book.chapters[0].characterStates.revision === book.chapters[0].version);
  const beforeEdit = load();
  const marker = '银蓝印泥仅在夜班领用';
  const newMarker = '后港巡检社负责每晚交收凭证';
  await page.locator('.nav [data-value="library"]').click();
  await page.getByText(/不会改动已发布计划、章纲或已写正文/u).waitFor();
  await page.getByRole('button', { name: '编辑许灯', exact: true }).click();
  await dialog().locator('[name="description"]').fill(marker);
  await submit().click();
  await until('人物编辑保存', book => book.entries.find(row => row.id === 'lead').description === marker);
  await page.getByRole('button', { name: '组织', exact: true }).click();
  await page.getByRole('button', { name: '新建组织', exact: true }).click();
  await dialog().locator('[name="name"]').fill('后港巡检社');
  await dialog().locator('[name="description"]').fill(newMarker);
  await submit().click();
  const edited = await until('新建组织保存', book => book.entries.some(row => row.description === newMarker));
  assert.deepEqual(edited.production.plan, beforeEdit.production.plan);
  assert.deepEqual(edited.chapters, beforeEdit.chapters);
  await page.locator('.nav [data-value="write"]').click();
  await openChapter(1);
  await confirmAction('production-single');
  await until('第二章正文生成完毕', book => batchDone(book, 1) && book.chapters[1].body);
  const traces = () => JSON.parse(readFileSync(join(profile, 'developer', 'model-traces.json'), 'utf8'));
  for (const task of ['formal-chapter', 'formal-handoff']) {
    const calls = traces().filter(row => row.task === task && JSON.parse(row.user).chapterId === edited.chapters[1].id);
    assert.ok(calls.length, task);
    for (const call of calls) {
      assert.equal(call.user.split(marker).length, 2);
      assert.equal(call.user.split(newMarker).length, 2);
      assert.doesNotMatch(call.user, /港务抄写员，想保住失联船员的交接记录/u);
    }
  }
  await openChapter(0);
  await confirmAction('production-rewrite');
  await action('production-write-pause').click();
  await submit().click();
  const paused = await until('重写暂停', book => book.production.writingBatch.state === 'paused');
  assert.match(paused.chapters[0].body, /她锁好门窗。$/u);
  assert.ok(paused.chapters[1].body);
  await confirmAction('production-close');
  await until('批次收口', book => book.production.writingBatch.state === 'closed');
  await confirmAction('production-finalize');
  await until('作者定稿', book => book.chapters[0].state === '已完成');
  await panel.getByText('已定稿', { exact: true }).waitFor();
  await proof('04-finalized');
  assert.equal(await action('production-body').count(), 0);
  await action('previous-body').waitFor();
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = '429'; });
  await openChapter(2);
  await confirmAction('production-single');
  await panel.getByText(/此前已保存的章节和检查点仍在/u).waitFor();
  await proof('05-failed');
  await app.evaluate(() => { delete process.env.ZHIJIAN_FORMAL_STUB; });
  await confirmAction('production-close');
  await until('失败批次已收口', book => book.production.writingBatch.state === 'closed');
  const preRebuild = load();
  await page.locator('.nav [data-value="library"]').click();
  await action('production-restart').click();
  await submit().click();
  await until('重建故事骨架完成', book => book.production.pendingPlan?.story && !book.production.attempt);
  await page.locator('#formal-preparation-details summary').click();
  await action('production-run').click();
  await submit().click();
  const prepared = await until('下一批世界设定完成', book => book.production.pendingPlan?.world && !book.production.attempt);
  assert.deepEqual(prepared.production.plan, preRebuild.production.plan);
  assert.deepEqual(prepared.chapters, preRebuild.chapters);
  for (const kind of ['story', 'world']) {
    const call = traces().find(row => row.task === 'formal-prepare' && JSON.parse(row.user).kind === kind && JSON.parse(row.user).worldIncludesLibraryEdits);
    assert.ok(call, kind);
    assert.equal(call.user.split(marker).length, 2);
    assert.equal(call.user.split(newMarker).length, 2);
  }
  console.log('PASS formal writing: editable library, four model inputs, stable published plan, and read-only outlines/threads');
} finally {
  if (app?.process().exitCode === null) {
    const exit = once(app.process(), 'exit');
    await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
    await exit;
  }
  cleanup();
}

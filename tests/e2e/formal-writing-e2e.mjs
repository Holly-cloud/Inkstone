import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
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

  // 正式档建完就自己连续筹备到放行（逐批退路见 formal-production-e2e）：这里只等它就绪，再开开发者模式。
  await until('连续筹备跑到放行', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
  await action('model-settings').click();
  await page.locator('#developer-mode').check();
  await action('model-traces').waitFor();
  await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
  await page.getByRole('region', { name: '正文生产进度', exact: true }).getByRole('heading', { name: '正式正文 · 计划版本 1', exact: true }).waitFor();

  const published = load();
  for (const [view, editor, message] of [
    ['library', 'edit-entry', /故事资料已随计划发布/u],
    ['threads', 'edit-thread', /伏笔的埋设和回收已随计划发布/u],
    ['chapters', 'add-chapter', /正式档不能直接插章/u],
    ['outline', 'edit-chapter', /章纲已随计划发布/u],
  ]) {
    await page.locator('.nav [data-value="' + view + '"]').click();
    const content = page.locator('.page');
    assert.equal(await content.locator('[data-action="edit-entry"], [data-action="edit-thread"], [data-action="add-chapter"], [data-action="edit-chapter"], [data-action^="reorder-"]').count(), 0);
    await content.getByText(/作者能填写的筹备素材只有.*故事主线与结局/u).waitFor();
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
  await confirmAction('production-single');
  await until('本章候选已保存', (book) => batchDone(book, 1) && book.chapters[0].pendingDraft);
  await page.getByText('候选尚未写入正文。采纳不等于定稿。', { exact: true }).waitFor();
  assert.equal(load().chapters[0].body, '');
  await page.getByRole('complementary', { name: 'AI 控制区' })
    .getByRole('region', { name: '正文生产进度' })
    .getByText('这是正式档：请用下面的「采纳本章」「定稿本章」或「重写本章」按钮。', { exact: true }).waitFor();
  await page.locator('#toast').waitFor({ state: 'hidden' });
  await page.screenshot({ path: join(artifacts, 'entry-hint-formal-writing.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '章节资料', exact: true }).click();
  await context.waitFor();
  assert.doesNotMatch(await context.innerText(), /正文档|右侧「正式正文」/u);
  assert.equal(await context.locator('[data-action="edit-chapter"], [data-action="edit-thread"]').count(), 0);
  await context.getByRole('button', { name: '编辑作品', exact: true }).press('Enter');
  assert.equal(await dialog().locator('[name="premise"]').inputValue(), '选择的代价');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await context.waitFor({ state: 'hidden' });

  await openChapter(1);
  await confirmAction('production-range', { count: 2 });
  await until('连续两章候选已保存', (book) => batchDone(book, 2) &&
    book.chapters.slice(1, 3).every((chapter) => chapter.pendingDraft && !chapter.body));
  assert.deepEqual(load().production.writingBatch.chapterIds, load().chapters.slice(1, 3).map((chapter) => chapter.id));

  await openChapter(3);
  await action('production-all').click();
  await dialog().locator('button[type="submit"]').click();
  await action('production-write-pause').waitFor();
  await action('production-write-pause').click();
  await dialog().locator('[data-action="production-writing-confirm"]').click();
  await action('production-resume').waitFor();
  const paused = load().production.writingBatch;
  assert.ok(['paused', 'interrupted'].includes(paused.state));
  assert.ok(paused.cursor < paused.chapterIds.length);

  await confirmAction('production-resume');
  const inFlight = (await until('生成中的检查点已保存', (book) => {
    const batch = book.production.writingBatch;
    return batch.state === 'running' && batch.cursor >= 1 && Boolean(batch.attempt);
  }, 60000)).production.writingBatch;
  const persisted = load().chapters.filter((chapter) => chapter.pendingDraft).map((chapter) => [chapter.id, chapter.pendingDraft.id]);
  const crashed = once(app.process(), 'exit');
  if (process.platform === 'win32') assert.equal(spawnSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { encoding: 'utf8' }).status, 0);
  else app.process().kill('SIGKILL');
  await crashed;
  app = null;
  await launch();
  await openHomeProject(page, '潮门正文专项');
  await action('production-resume').waitFor();
  assert.equal(load().production.writingBatch.usedCalls, inFlight.usedCalls);
  assert.equal(await action('production-write-pause').count(), 0);

  await confirmAction('production-resume');
  await until('全书候选已保存', (book) => batchDone(book, inFlight.chapterIds.length) &&
    book.chapters.every((chapter) => chapter.pendingDraft && !chapter.body), 180000);
  await page.getByText('全书已生成或定稿 60/60 章', { exact: true }).waitFor();
  await saved();
  const generated = load();
  assert.ok(generated.chapters.every((chapter) => chapter.pendingDraft && !chapter.body));
  for (const [chapterId, draftId] of persisted) assert.equal(generated.chapters.find((chapter) => chapter.id === chapterId).pendingDraft.id, draftId);
  assert.ok(generated.chapters.some((chapter) => chapter.pendingDraft.inputs.some((input) => input.source === 'plan')));
  assert.ok(generated.chapters.every((chapter) => chapter.pendingDraft.inputs.every((input) => input.source !== 'tail')));
  assert.ok(generated.threads.every((thread) => !thread.actualId));
  assert.equal(generated.facts, undefined);

  await action('production-adopt-all').click();
  await submit().click();
  await until('整批候选已采纳', (book) => book.chapters.slice(3).every((chapter) => chapter.adoption && chapter.body && !chapter.pendingDraft));
  for (let i = 0; i < 3; i++) {
    await openChapter(i);
    await confirmAction('production-adopt');
    await until('第 ' + (i + 1) + ' 章采纳已保存', (book) => book.chapters[i].adoption && book.chapters[i].body && !book.chapters[i].pendingDraft);
  }
  const adopted = load();
  assert.ok(adopted.chapters.every((chapter) => chapter.adoption && chapter.body && !chapter.pendingDraft));

  await openChapter(0);
  await action('production-rollback').click();
  await submit().click();
  await until('回退已保存', (book) => book.chapters[0].body === '' && !book.chapters[0].adoption);
  assert.ok(load().chapters.slice(1).every((chapter) => chapter.body === adopted.chapters.find((row) => row.id === chapter.id).body));

  // 定稿不再逐条填写交接：先确认定稿，再由模型提取候选，最后由作者勾选确认。
  await openChapter(1);
  await action('production-finalize').click();
  assert.equal(await dialog().locator('select[name^="status"], input[name^="status"], textarea[name^="quote"]').count(), 0, '定稿确认不应再要求逐条填写交接');
  await submit().click();
  await dialog().waitFor({ state: 'hidden' });
  await until('第 2 章已定稿', (book) => book.chapters[1].state === '已完成');

  await action('production-handoff').click();
  await submit().click();
  const reviewed = (await until('交接候选已保存', (book) => Boolean(book.chapters[1].handoffReview?.rows?.length && book.chapters[1].handoffReview?.facts?.length), 30000)).chapters[1].handoffReview;
  assert.ok(reviewed.rows.every((row) => row.key && ['same', 'different', 'missing', 'unknown'].includes(row.status)));
  assert.ok(reviewed.facts.every((fact) => fact.kind && fact.claim && fact.quote));
  assert.ok(reviewed.facts.length >= 2, '至少两条事实候选才能验证采纳与拒绝');

  await action('production-confirm-handoff').click();
  const checks = dialog().locator('input[name="handoff"]');
  const factChecks = dialog().locator('input[name="fact"]');
  assert.equal(await checks.count(), reviewed.rows.length);
  assert.equal(await factChecks.count(), reviewed.facts.length);
  const values = (boxes) => boxes.evaluateAll((nodes) => nodes.map((node) => node.value));
  assert.deepEqual(await values(checks), reviewed.rows.map((row, index) => String(index)));
  assert.deepEqual(await values(factChecks), reviewed.facts.map((fact, index) => String(index)));
  for (const box of await checks.all()) assert.equal(await box.isChecked(), false, '交接候选默认不勾选');
  for (const box of await factChecks.all()) assert.equal(await box.isChecked(), false, '事实候选默认不勾选');
  await checks.nth(0).check();
  await factChecks.nth(0).check();
  assert.equal(await factChecks.nth(1).isChecked(), false);
  await submit().click();
  await dialog().waitFor({ state: 'hidden' });
  const confirmation = (await until('交接确认已保存', (book) => Boolean(book.chapters[1].confirmedHandoff?.rows?.length), 30000)).chapters[1];
  assert.equal(confirmation.confirmedHandoff.revision, confirmation.version);
  assert.deepEqual(confirmation.confirmedHandoff.rows.map((row) => row.key), [reviewed.rows[0].key]);
  assert.equal(confirmation.confirmedHandoff.rows[0].value, reviewed.rows[0].value);
  assert.deepEqual((confirmation.confirmedHandoff.facts ?? []).map((fact) => fact.claim), [reviewed.facts[0].claim]);
  const rejectedClaim = reviewed.facts[1].claim;

  await openChapter(2);
  await action('production-rewrite').click();
  await submit().click();
  const written = (await until('下一章候选已按确认交接生成', (book) => batchDone(book, 1) && book.chapters[2].pendingDraft?.inputs, 60000)).chapters[2].pendingDraft;
  const handoffKey = confirmation.confirmedHandoff.rows[0].key;
  assert.ok(written.inputs.some((input) => input.key === handoffKey && input.source === 'confirmed' && input.value === reviewed.rows[0].value), '确认交接必须以确认值进入下一章');
  assert.ok(!written.inputs.some((input) => input.key === handoffKey && input.source === 'plan'), '确认交接不得退回同键计划假设');
  const forwarded = JSON.stringify(written.inputs);
  assert.ok(forwarded.includes(reviewed.facts[0].claim), '采纳的事实应进入下一章');
  assert.ok(!forwarded.includes(rejectedClaim), '未采纳的事实不得进入下一章');

  // 末章没有出向交接，定稿应接受空列表。
  await openChapter(59);
  await action('production-finalize').click();
  assert.equal(await dialog().locator('select[name^="status"], input[name^="status"], textarea[name^="quote"]').count(), 0, '末章定稿无需交接字段');
  await submit().click();
  await dialog().waitFor({ state: 'hidden' });
  await until('末章已定稿', (book) => book.chapters[59].state === '已完成' && !book.chapters[59].confirmedHandoff?.rows?.length);

  await openChapter(1);
  await action('production-reopen').click();
  await submit().click();
  await until('第 2 章已重开', (book) => book.chapters[1].state === '写作中');
  await action('production-rewrite').click();
  await submit().click();
  await until('重写候选已保存', (book) => batchDone(book, 1) && book.chapters[1].pendingDraft);
  await page.getByText('候选尚未写入正文。采纳不等于定稿。', { exact: true }).waitFor();

  await action('model-settings').click();
  await action('model-traces').click();
  await page.locator('.trace-list').waitFor();
  const traces = await page.locator('.trace-list').innerText();
  assert.match(traces, /formal-chapter/);
  assert.match(traces, /formal-handoff/);
  await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();

  await openChapter(1);
  await action('production-adopt').click();
  await submit().click();
  await until('重写候选已采纳', (book) => book.chapters[1].body && !book.chapters[1].pendingDraft);
  await action('production-close').click();
  await submit().click();
  await until('批次已收口', (book) => book.production.writingBatch.state === 'closed');
  await saved();
} catch (error) {
  if (page && !page.isClosed()) console.error((await page.locator('.workflow-card, #toast, #dialog .form-error').allTextContents()).join(' / '));
  throw error;
} finally {
  if (app?.process().exitCode === null) {
    const exit = once(app.process(), 'exit');
    await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
    await exit;
  }
  cleanup();
}

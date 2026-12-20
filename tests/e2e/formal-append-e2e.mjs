import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject } from '../fixtures/desktop-work.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts', 'formal-append-e2e');
mkdirSync(artifacts, { recursive: true });
const { dir, cleanup } = trialTemp(root, 'formal-append-e2e-');
const profile = join(dir, 'Inkstone');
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

async function until(what, done, timeout = 120000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let book = null;
    try { book = load(); } catch { /* 读写撞车：下一轮再读 */ }
    if (book && done(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + what + ' · ' + JSON.stringify(book?.production?.append ?? null));
    await sleep(40);
  }
}
async function openChapter(index) {
  await page.locator('.chapter-nav .chapter-tab').nth(index).click();
}
async function confirmAction(name, fields = {}) {
  await action(name).click();
  const open = dialog();
  for (const [field, value] of Object.entries(fields)) await open.locator('[name="' + field + '"]').fill(String(value));
  await open.locator('[data-action="production-writing-confirm"]').click();
}
async function launch() {
  app = await electron.launch({ executablePath, args: [join(root, "tests/fixtures/transport-entry.mjs"), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  assert.equal(await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData')), profile);
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('续篇专项禁止联网'); }; });
  page = await app.firstWindow();
  page.setDefaultTimeout(5000);
}

try {
  await launch();
  await page.click('.home [data-action="new-project"]');
  await page.locator('[name="chapterCount"][value="formal80"]').check();
  await page.locator('[data-create-next]').click();
  await page.locator('.step[data-step="info"]').waitFor();
  await page.fill('[name="title"]', '潮门续篇专项');
  await page.fill('[name="genre"]', '悬疑');
  await page.fill('[name="premise"]', '选择的代价');
  await page.getByRole('button', { name: '新建作品', exact: true }).click();
  await saved();

  await page.getByRole('button', { name: '开始准备', exact: true }).click();
  const released = await until('连续筹备跑到放行', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
  await page.locator('.page-rail-item[data-value="results"]').click();
  await page.getByRole('button', { name: '去写正文', exact: true }).click();
  const originalIds = released.chapters.map((chapter) => chapter.id);

  // 尾章定稿：续写基线只读取最后定稿章及版本。
  await openChapter(79);
  await confirmAction('production-single');
  await until('第 80 章正本已写入', (book) => book.chapters[79].body && !book.chapters[79].pendingDraft);
  await action('production-finalize').click();
  await submit().click();
  const tail = await until('第 80 章已定稿', (book) => book.chapters[79].state === '已完成');
  const tailBody = tail.chapters[79].body;
  const tailVersion = tail.chapters[79].version;

  // 追加章纲进入任务面板：运行中可见进度与取消，停止后候选保留，取消追加即可重新发起。
  await app.evaluate((_, value) => { process.env.ZHIJIAN_FORMAL_STUB = value; }, 'slow');
  await consolePanel().locator('#writing-continuation > summary').click();
  await consolePanel().locator('#writing-continuation').getByText('追加章节 · 续篇段', { exact: true }).waitFor();
  await action('production-append').click();
  await dialog().locator('[name="count"]').fill('1');
  await dialog().locator('[name="purpose"]').fill('先验证追加任务取消。');
  await dialog().getByRole('button', { name: '追加章节到原作品', exact: true }).click();
  await page.locator('.task-trigger .task-count').waitFor();
  await page.locator('.task-trigger').click();
  const runningAppend = page.locator('.task-panel .task-view[data-task-state="running"]').filter({ hasText: '追加章节' });
  await runningAppend.waitFor();
  assert.match(await runningAppend.innerText(), /本批 0\/1 章/u);
  await runningAppend.locator('[data-action="task-cancel"]').click();
  await page.locator('#toast').filter({ hasText: '已按你的操作停止' }).waitFor();
  const cancelledAppend = page.locator('.task-panel .task-view[data-task-state="cancelled"]').filter({ hasText: '追加章节' });
  await cancelledAppend.waitFor();
  assert.match(await cancelledAppend.innerText(), /已停止追加；已生成的候选仍保留/u);
  await cancelledAppend.locator('[data-action="task-jump"]').click();
  await page.locator('.task-panel').waitFor({ state: 'detached' });
  const cancelledContinuation = consolePanel().locator('#writing-continuation');
  await page.waitForFunction(() => document.querySelector('#writing-continuation')?.open === true);
  await app.evaluate((_, value) => { if (value) process.env.ZHIJIAN_FORMAL_STUB = value; else delete process.env.ZHIJIAN_FORMAL_STUB; }, '');
  await until('取消后追加候选保留', (book) => book.production.append?.status === 'draft' && !book.production.attempt && book.chapters.length === 81);
  await action('production-append-cancel').click();
  await dialog().locator('button[type="submit"]').click();
  await until('取消追加清理候选', (book) => !book.production.append && book.chapters.length === 80);
  await saved();
  if (await cancelledContinuation.evaluate((el) => el.open)) await cancelledContinuation.locator('summary').first().click();

  const continuation = consolePanel().locator('#writing-continuation');
  await continuation.getByText('可追加章节', { exact: true }).waitFor();
  assert.equal(await continuation.evaluate(el => el.open), false);
  assert.equal(await action('production-append').isVisible(), false);
  await continuation.locator('summary').first().press('Enter');
  await continuation.getByText('追加章节 · 续篇段', { exact: true }).waitFor();
  await proof('06-continuation');

  // 追加 20 章：先确认基线，再生成续篇段与章纲，最后发布新计划版。
  await action('production-append').click();
  assert.match(await dialog().innerText(), /第 80 章 · 潮门重开已定稿/u);
  assert.doesNotMatch(await dialog().innerText(), /正文 v\d+/u);
  assert.match(await dialog().locator('.dialog-details').textContent(), /正文 v\d+/u);
  assert.match(await dialog().locator('.dialog-details').textContent(), /开放伏笔 1 条/u);
  await dialog().locator('[name="count"]').fill('20');
  await dialog().locator('[name="purpose"]').fill('续篇段：航标员的下落与旧印章的收束。');
  await dialog().getByRole('button', { name: '追加章节到原作品', exact: true }).click();
  const staged = await until('20 章续篇候选已保存', (book) => book.production.append?.status === 'review' && book.production.append.outlines.length === 20, 120000);
  assert.equal(staged.production.append.segments.length, 1);
  assert.equal(staged.production.append.baseline.relativeTime, 80);
  assert.equal(staged.production.append.baseTailVersion, tailVersion);
  assert.equal(staged.chapters.length, 100);
  assert.deepEqual(staged.chapters.slice(0, 80).map((chapter) => chapter.id), originalIds);
  assert.equal(staged.chapters[79].body, tailBody);
  assert.ok(staged.chapters.slice(80).every((chapter) => !chapter.body && chapter.state === '已规划'));

  await action('production-append-release').click();
  await dialog().getByRole('button', { name: '定稿新写作计划', exact: true }).click();
  const published = await until('计划 v2 已发布', (book) => book.production.planVersion === 2 && !book.production.append);
  assert.equal(published.production.plan.kind, 'append');
  assert.equal(published.production.plan.outlines.length, 100);
  assert.equal(published.production.plan.segments.length, 5);
  assert.equal(published.production.targetCount, 100);
  assert.deepEqual(published.chapters.slice(0, 80).map((chapter) => chapter.id), originalIds);
  assert.equal(published.chapters[79].body, tailBody);
  assert.ok(published.chapters.slice(80).every((chapter) => chapter.planVersion === 2 && chapter.planMeta && !chapter.body));
  await saved();
  await page.screenshot({ path: join(artifacts, 'append-20-release.png') });

  // 续篇段末章定稿后，再追加 1 章：不新建续篇段。
  await openChapter(99);
  await confirmAction('production-single');
  await until('第 100 章正本已写入', (book) => book.chapters[99].body && !book.chapters[99].pendingDraft);
  await action('production-finalize').click();
  await submit().click();
  await until('第 100 章已定稿', (book) => book.chapters[99].state === '已完成');

  await consolePanel().locator('#writing-continuation > summary').click();
  await action('production-append').click();
  await dialog().locator('[name="count"]').fill('1');
  await dialog().getByRole('button', { name: '追加章节到原作品', exact: true }).click();
  const single = await until('追加 1 章候选已保存', (book) => book.production.append?.status === 'review' && book.production.append.outlines.length === 1);
  assert.equal(single.production.append.segments.length, 0);
  assert.equal(single.chapters.length, 101);
  await action('production-append-release').click();
  await dialog().getByRole('button', { name: '定稿新写作计划', exact: true }).click();
  const final = await until('计划 v3 已发布', (book) => book.production.planVersion === 3 && !book.production.append);
  assert.equal(final.production.plan.outlines.length, 101);
  assert.equal(final.production.plan.segments.length, 5);
  assert.equal(final.production.targetCount, 101);
  assert.deepEqual(final.chapters.slice(0, 80).map((chapter) => chapter.id), originalIds);
  assert.equal(final.chapters[79].body, tailBody);
  assert.ok(final.chapters[100].planVersion === 3 && final.chapters[100].planMeta && !final.chapters[100].body);
  await saved();
  await page.screenshot({ path: join(artifacts, 'append-1-release.png') });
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

import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import { formalWritingInput } from '../../src/project/formal-writing.js';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import { transportFailureCases } from '../fixtures/transport-failures.mjs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPage, openPrepCard, openWorkbenchDrawer, closeWorkbenchDrawer, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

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
  await page.locator('[data-action="' + name + '"]').last().click();
  if (name === 'production-body') {
    const open = dialog();
    for (const [field, value] of Object.entries(fields)) await open.locator('[name="' + field + '"]').fill(String(value));
    await open.locator('[data-action="production-writing-confirm"]').click();
    return;
  }
  if (name === 'production-range') {
    const open = dialog();
    for (const [field, value] of Object.entries(fields)) await open.locator('[name="' + field + '"]').fill(String(value));
    await open.getByRole('button', { name: '预览范围' }).click();
    return;
  }
  assert.equal(await page.locator('#dialog[open]').count(), 0, name + ' 不再弹确认框');
}
const directoryRow = (index) => page.locator('.chapter-nav .chapter-tab').nth(index);
const staleFlag = (index) => directoryRow(index).locator('.chapter-row-flag');
async function openChapter(index) {
  await directoryRow(index).click();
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
  await openPage(page, 'library');
  await action('edit-entry').filter({ hasNotText: '新建' }).first().click();
  await dialog().getByRole('heading', { name: '编辑人物' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-character-edit.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '新建人物' }).click();
  await dialog().getByRole('heading', { name: '新建人物' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-character-new.png') });
  await page.keyboard.press('Escape');
  await openPage(page, 'threads');
  await action('edit-thread').last().click();
  await dialog().getByRole('heading', { name: '编辑伏笔' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-thread.png') });
  await page.keyboard.press('Escape');
  await page.locator('.nav [data-value="workbench"]').click();
  assert.equal(await page.getByText('这是正式档：请用下面的「采纳本章」「定稿本章」或「重写本章」按钮。', { exact: true }).count(), 0);
  await page.locator('.wb-body-tools [data-action="dock"][data-value="context"]').click();
  const context = page.getByRole('complementary', { name: '章节资料', exact: true });
  await context.getByRole('heading', { name: '雾抵达之前' }).waitFor();
  assert.doesNotMatch(await context.innerText(), /正文档|右侧「正式正文」/u);
  await context.getByRole('heading', { name: '本章伏笔' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(artifacts, 'entry-hint-free-context.png'), animations: 'disabled' });
  await context.getByRole('button', { name: '编辑写作安排', exact: true }).click();
  await dialog().locator('[name="beat"]').waitFor();
  await page.screenshot({ path: join(artifacts, 'entry-free-outline-edit.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '返回首页' }).click();
  await page.click('.home [data-action="new-project"]');
  await page.locator('[data-create-next]').click();
  await page.locator('.step[data-step="info"]').waitFor();
  await page.fill('[name="title"]', '潮门正文专项');
  await page.fill('[name="genre"]', '悬疑');
  await page.fill('[name="premise"]', '选择的代价');
  await page.getByRole('button', { name: '新建作品', exact: true }).click();
  await saved();

  await openPrepCard(page);
  await page.getByRole('button', { name: '开始准备', exact: true }).click();
  await until('连续筹备跑到自动应用', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
  await closeWorkbenchDrawer(page);
  await action('model-settings').click();
  await page.locator('#developer-mode').check();
  await action('model-traces').waitFor();
  await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
  await openWorkbenchDrawer(page, 'results');
  await page.getByRole('button', { name: '去写正文', exact: true }).click();

  const published = load();
  await openPage(page, 'threads');
  {
    const content = page.locator('.page');
    assert.equal(await content.locator('[data-action="add-chapter"], [data-action="edit-chapter"], [data-action^="reorder-"]').count(), 0);
    assert.ok(await content.locator('[data-action="edit-thread"]').count() >= 1, '正式档伏笔可编辑');
    await content.locator('[data-action="edit-thread"]').first().click();
    await dialog().getByRole('heading', { name: '编辑伏笔' }).waitFor();
    await page.keyboard.press('Escape');
    await content.getByRole('button', { name: '编辑作品', exact: true }).press('Enter');
    assert.equal(await dialog().locator('[name="premise"]').inputValue(), '选择的代价');
    await page.keyboard.press('Escape');
  }
  await openPage(page, 'outline');
  {
    const content = page.locator('.page');
    assert.equal(await content.locator('[data-action="edit-entry"], [data-action="edit-thread"], [data-action="add-chapter"], [data-action="edit-chapter"], [data-action^="reorder-"]').count(), 0);
    await content.getByRole('button', { name: '编辑作品', exact: true }).press('Enter');
    assert.equal(await dialog().locator('[name="premise"]').inputValue(), '选择的代价');
    await page.keyboard.press('Escape');
    // Simulate a stale renderer control, not a click on a hidden app button.
    await content.evaluate((node) => {
      const button = document.createElement('button');
      button.dataset.action = 'edit-chapter';
      node.append(button);
      button.click();
      button.remove();
    });
    await page.locator('#toast').filter({ hasText: /正式档每章写作安排请在「写作台」的写作准备里直接编辑/u }).waitFor();
    await dialog().waitFor({ state: 'hidden' });
  }
  assert.deepEqual(load(), published);
  await page.locator('.nav [data-value="workbench"]').click();
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();

  await openChapter(0);
  assert.equal(await page.locator('.chapter-nav .chapter-row-flag').count(), 0, '未改正文前不显示重新提取标记');
  const panel = consolePanel();
  await panel.getByText('尾章完成后可用', { exact: true }).waitFor();
  assert.equal(await panel.locator('details[open]').count(), 0);
  const bookLine = await panel.getByRole('region', { name: '全书' }).innerText();
  assert.match(bookLine, /全书 0\/60 章/u);
  assert.doesNotMatch(bookLine, /计划|放行/u, '正文页不再夹筹备信息');
  const help = panel.locator('summary[aria-label="本章操作说明"]');
  await help.focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'production-single');
  await proof('01-unstarted');
  const uniqueReasons = new Set();
  let failureCalls = 0;
  for (const [mode, failureCode, transportStage, transportCode, httpStatus, happened, next] of transportFailureCases) {
    await app.evaluate((_, mode) => { process.env.ZHIJIAN_FORMAL_STUB = 'transport-' + mode; }, mode);
    // 首个失败从新的单章批次开始；失败批次暂停后可继续重试，累计消耗本批调用。
    await confirmAction(failureCalls === 0 ? 'production-single' : 'production-resume');
    failureCalls += mode === 'html' ? 3 : 1;
    const failed = await until('传输失败：' + mode, book => book.production.writingBatch?.state === 'paused');
    const { reason, usedCalls } = failed.production.writingBatch;
    const retried = mode === 'html';
    assert.equal(usedCalls, failureCalls);
    assert.equal(failed.chapters[0].body, '');
    assert.equal(reason, retried
      ? happened + ' 网关返回了网页或 HTML 错误页；已自动重试 2 次仍失败。 此前已保存的章节和检查点仍在。 ' + next
      : happened + ' 此前已保存的章节和检查点仍在。 ' + next);
    await panel.getByText(reason, { exact: true }).waitFor();
    if (retried) {
      assert.equal(failed.production.writingBatch.failureCode, 'envelope');
      assert.equal(failed.production.writingBatch.transportHint, 'invalid-response');
      assert.equal(failed.production.writingBatch.diagnostic.code, 'invalid-response');
      assert.equal(failed.production.writingBatch.diagnostic.httpStatus, 200);
      await page.locator('.task-trigger').click();
      const taskItem = page.locator('.task-panel .task-view[data-task-state="failed"]').filter({ hasText: '继续正文生成' }).first();
      await taskItem.getByText('错误码：invalid-response', { exact: true }).waitFor();
      await taskItem.getByRole('button', { name: '复制诊断', exact: true }).waitFor();
      await taskItem.locator('details.failure-diagnostic summary').click();
      assert.match(await taskItem.locator('details.failure-diagnostic pre').innerText(), /HTTP 状态：200/u);
      await page.locator('.task-panel [data-action="close-task-panel"]').click();
    }
    assert.doesNotMatch(await panel.innerText(), /\b(?:502|503)\b|ENOTFOUND|ECONNRESET|SELF_SIGNED_CERT_IN_CHAIN/u);
    uniqueReasons.add(reason);
    const rows = JSON.parse(readFileSync(join(profile, 'developer', 'model-traces.json'), 'utf8'));
    const row = rows.findLast(row => row.task === 'formal-chapter');
    assert.deepEqual([row.failureCode, row.transportStage, row.transportCode, row.httpStatus], [failureCode, transportStage, transportCode, httpStatus]);
    assert.doesNotMatch(JSON.stringify(row), /fixture-(?:url|header)-secret|diagnostic\.invalid|FIXTURE_UNKNOWN_SECRET|arbitrary_param/u);
  }
  assert.equal(uniqueReasons.size, 6);
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'provider-400'; });
  await confirmAction('production-resume');
  failureCalls += 1;
  const rejected = await until('线路拒绝请求', book => book.production.writingBatch?.state === 'paused');
  assert.equal(rejected.production.writingBatch.failureCode, 'rejected');
  assert.equal(rejected.production.writingBatch.usedCalls, failureCalls);
  assert.match(rejected.production.writingBatch.reason, /模型服务拒绝了本次请求/u);
  assert.match(rejected.production.writingBatch.reason, /Pa 线路 · DeepSeek · deepseek-flash：线路拒绝请求（HTTP 400 · invalid_request_error · 请求被拒绝）/u);
  assert.match(rejected.production.writingBatch.reason, /更换岗位所用线路/u);
  assert.doesNotMatch(rejected.production.writingBatch.reason, /没有提供有效响应/u);
  await panel.getByText(/请求被拒绝/u).waitFor();
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'bad-json'; });
  // 不再有本地调用上限：失败批次保持可继续，直接重试同一批。
  await confirmAction('production-resume');
  const syntaxFailed = await until('语法解析失败', book => book.production.writingBatch?.state === 'paused');
  assert.equal(syntaxFailed.production.writingBatch.failureCode, 'syntax');
  assert.match(syntaxFailed.production.writingBatch.reason, /回包 JSON 语法错误：JSON 不完整/u);
  assert.match(syntaxFailed.production.writingBatch.reason, /第 \d+ 个字符附近/u);
  await panel.getByText(/回包 JSON 语法错误：JSON 不完整/u).waitFor();
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
  await confirmAction('production-resume');
  await panel.getByText('生成中', { exact: true }).waitFor();
  await proof('02-running');
  await app.evaluate(() => { delete process.env.ZHIJIAN_FORMAL_STUB; });
  const generated = await until('正文自动应用并完成自动提取', book => batchDone(book, 1) && book.chapters[0].state === '已完成' && Boolean(book.chapters[0].body) && book.chapters[0].confirmedHandoff?.revision === book.chapters[0].version && book.facts?.some(row => row.chapterId === book.chapters[0].id) && book.chapters[0].characterStates?.entries?.length);
  await panel.getByText('已完成', { exact: true }).first().waitFor();
  await proof('03-applied');
  const [first, other] = generated.chapters;
  assert.ok(first.body && !Object.hasOwn(first, 'pendingDraft') && !first.previousBody);
  assert.ok(generated.facts.some(row => row.chapterId === first.id && row.revision === first.version));
  assert.ok(first.characterStates.entries.length);
  const successRow = JSON.parse(readFileSync(join(profile, 'developer', 'model-traces.json'), 'utf8')).findLast(row => row.task === 'formal-chapter');
  assert.deepEqual([successRow.status, successRow.transportStage, successRow.transportCode], ['ok', null, null]);
  console.log('PASS transport diagnosis: 6 distinct renderer failures, 1 successful response');
  assert.equal(await action('production-adopt').count(), 0);
  assert.equal(await action('review-toggle').count(), 1);


  // 正式审阅：模型桩只在收到同一批注的拒绝理由后改变用词。
  await action('review-toggle').click();
  const paragraph = page.locator('[data-review="text"]');
  const count = await paragraph.count();
  assert.ok(count >= 2);
  const addAnnotation = async (note, multiple = false) => {
    await page.evaluate((across) => {
      const els = [...document.querySelectorAll('[data-review="text"]')];
      els[0].scrollIntoView({ block: 'center' });
      const start = els[0].firstChild;
      const end = (across ? els[1] : els[0]).firstChild;
      const range = document.createRange();
      range.setStart(start, 0);
      range.setEnd(end, Math.min(across ? 8 : 12, end.textContent.length));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      els[0].closest('[data-para-id]').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }, multiple);
    await page.waitForSelector('#review-composer');
    await page.locator('#review-composer-note').fill(note);
    await page.locator('#review-composer-note').press('Enter');
    return page.locator('.review-card').filter({ hasText: note });
  };
  const stale = await addAnnotation('这一段的原文批注');
  await stale.waitFor();
  const annotation = await addAnnotation('保留语气，调整两个段落', true);
  await annotation.locator('[data-action="review-generate"]').click();
  const changes = page.locator('.review-dock .review-change');
  await changes.nth(1).waitFor();
  assert.equal(await changes.count(), 2);
  assert.equal(await action('review-accept-all-open').count(), 0);
  assert.equal(load().chapters[0].body, first.body);
  for (let i = 0; i < 2; i++) {
    await changes.nth(i).locator('[data-action="review-reject-open"]').click();
    await page.locator('#review-reject-reason').fill('保留原意');
    await action('review-reject-confirm').click();
  }
  assert.equal(load().chapters[0].body, first.body);
  await annotation.getByRole('button', { name: '重新生成修订' }).click();
  await changes.nth(1).waitFor();
  assert.match(await changes.first().innerText(), /已采纳拒绝反馈/u);
  await changes.first().locator('[data-action="review-accept"]').click();
  const reviewed = await until('第一段修订已保存', book => book.chapters[0].version === first.version + 1);
  assert.equal(reviewed.chapters[0].previousBody, first.body);
  assert.equal(reviewed.chapters[0].history.length, 1);
  assert.equal(reviewed.chapters[0].history[0].body, first.body);
  assert.equal(reviewed.chapters[0].state, '已完成');
  assert.notEqual(reviewed.chapters[0].confirmedHandoff.revision, reviewed.chapters[0].version);
  assert.notEqual(reviewed.chapters[0].characterStates.revision, reviewed.chapters[0].version);
  assert.deepEqual(reviewed.chapters[1], other);
  const nextInput = formalWritingInput(reviewed, other, { planVersion: reviewed.production.planVersion, parts: [] });
  assert.ok(!nextInput.inputs.some(row => row.chapterId === first.id && ['fact', 'confirmed'].includes(row.source)));
  assert.ok(nextInput.inputs.filter(row => row.chapterId === first.id && row.source === 'character-state').every(row => row.revision === reviewed.chapters[0].version && !JSON.parse(row.value).when));
  await stale.getByText('已失效', { exact: true }).waitFor();
  const changedText = await paragraph.first().innerText();
  assert.equal(reviewed.chapters[0].body, first.body.replace(changedText.replace('［已采纳拒绝反馈］', ''), () => changedText));
  await page.locator('.wb-alert.is-stale').waitFor();
  await staleFlag(0).waitFor();
  assert.match(await directoryRow(0).innerText(), /已完成[\s\S]*需 AI 重读/u);
  assert.equal(await directoryRow(0).getAttribute('aria-current'), 'page');
  assert.match(await staleFlag(0).getAttribute('title'), /这章的正文被修改了，可点顶部「AI 重读」了解新设定/u);
  assert.equal(await staleFlag(1).count(), 0, '普通章节不显示重新提取标记');
  await changes.nth(1).locator('[data-action="review-accept"]').waitFor();
  for (const width of [1280, 850]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.evaluate(() => {
      const dock = document.querySelector('.dock[data-dock="review"]');
      const stage = document.querySelector('.wb-body-stage');
      const box = dock?.getBoundingClientRect();
      const close = dock?.querySelector('[data-action="close-dock"]')?.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, dock: box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width } : null, close: close ? { right: close.right, bottom: close.bottom } : null, overflow: stage.scrollWidth - stage.clientWidth, position: dock ? getComputedStyle(dock).position : '' };
    });
    assert.ok(layout.dock && layout.position === 'absolute' && layout.dock.width >= 300, width + 'px 批注面板保持可读浮层：' + JSON.stringify(layout));
    assert.ok(layout.dock.left >= 0 && layout.dock.right <= width + 1 && layout.dock.top >= 0 && layout.dock.bottom <= 901 && layout.overflow <= 1, width + 'px 批注面板完整落在窗口内且不横向溢出：' + JSON.stringify(layout));
    assert.ok(layout.close && layout.close.right <= width + 1 && layout.close.bottom <= 901, width + 'px 关闭按钮可见：' + JSON.stringify(layout));
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await proof('formal-review-accepted');
  await changes.first().locator('[data-action="review-undo"]').click();
  const undone = await until('撤销已保存', book => book.chapters[0].version === first.version + 2);
  assert.equal(undone.chapters[0].body, first.body);
  assert.equal(undone.chapters[0].previousBody, reviewed.chapters[0].body);
  assert.equal(undone.chapters[0].history.length, 2);
  assert.equal(undone.chapters[0].state, '已完成');
  await proof('formal-review-undone');
  await action('review-toggle').click();
  await staleFlag(0).waitFor();
  await openChapter(1);
  await directoryRow(1).getByText('未生成', { exact: true }).waitFor();
  assert.equal(await directoryRow(1).getAttribute('aria-current'), 'page');
  assert.equal(await staleFlag(0).count(), 1, '切换章节后原章节标记仍在');
  assert.equal(await staleFlag(1).count(), 0);
  await openChapter(0);
  await staleFlag(0).waitFor();
  assert.equal(await directoryRow(0).getAttribute('aria-current'), 'page');
  for (const suffix of ['她在门口等候。', '她锁好门窗。']) {
    const previous = load().chapters[0].body;
    if (!(await page.locator('.wb-console-open').count())) {
      await page.click('[data-action="wb-console-toggle"]');
      await page.locator('.ai-control').waitFor();
    }
    await confirmAction('production-body', { text: first.body + '\n\n' + suffix });
    const saved = await until('手改已保存', book => book.chapters[0].body.endsWith(suffix));
    assert.equal(saved.chapters[0].previousBody, previous);
    assert.deepEqual(saved.chapters[1], other);
    await panel.getByText('这章的正文被修改了，可点顶部「AI 重读」了解新设定。').waitFor();
    await staleFlag(0).waitFor();
    assert.match(await directoryRow(0).innerText(), /已完成[\s\S]*需 AI 重读/u);
    assert.equal(await staleFlag(1).count(), 0);
    await page.click('[data-action="wb-console-close"]');
    await page.waitForFunction(() => !document.querySelector('.wb-console-open'));
    await action('previous-body').click();
    const old = dialog().getByRole('textbox', { name: '旧稿' });
    assert.equal(await old.inputValue(), previous);
    assert.equal(await old.getAttribute('readonly'), '');
    assert.equal(await submit().count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await readBody(page), saved.chapters[0].body);
  }
  await page.locator('.topbar [data-action="prep-reread"]').click();
  await until('手改后重新提取', book => book.chapters[0].characterStates.revision === book.chapters[0].version && Boolean(book.chapters[0].prepReread));
  await page.locator('.prep-upd-overlay').waitFor();
  await page.locator('.prep-upd-close').click();
  await page.locator('.prep-upd-overlay').waitFor({ state: 'detached' });
  await staleFlag(0).waitFor({ state: 'detached' });
  assert.equal(await page.locator('.chapter-nav .chapter-row-flag').count(), 0);
  const beforeEdit = load();
  const marker = '银蓝印泥仅在夜班领用';
  const newMarker = '后港巡检社负责每晚交收凭证';
  await openPage(page, 'library');
  await page.getByRole('button', { name: '编辑许灯', exact: true }).click();
  await dialog().locator('[name="description"]').fill(marker);
  await submit().click();
  await until('人物编辑保存', book => book.entries.find(row => row.id === 'lead').description === marker);
  await page.locator('.page').getByRole('button', { name: '世界观', exact: true }).click();
  await page.getByRole('button', { name: '编辑潮门港', exact: true }).click();
  await dialog().locator('[name="description"]').fill(newMarker);
  await submit().click();
  const edited = await until('世界设定编辑保存并应用', book => book.entries.some(row => row.description === newMarker));
  assert.equal(edited.production.planVersion, beforeEdit.production.planVersion + 2);
  assert.ok(edited.production.plan.world.entries.some(row => row.description === marker));
  assert.ok(edited.production.plan.world.entries.some(row => row.description === newMarker));
  assert.deepEqual(edited.chapters.map(chapter => [chapter.body, chapter.state, chapter.version, chapter.history]), beforeEdit.chapters.map(chapter => [chapter.body, chapter.state, chapter.version, chapter.history]));
  await page.locator('.nav [data-value="workbench"]').click();
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();
  await openChapter(1);
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'raw-prose'; });
  await confirmAction('production-single');
  await until('第二章正文自动应用并自动提取', book => batchDone(book, 1) && book.chapters[1].state === '已完成' && Boolean(book.chapters[1].body) && !Object.hasOwn(book.chapters[1], 'pendingDraft') && book.chapters[1].confirmedHandoff?.revision === book.chapters[1].version);
  await app.evaluate(() => { delete process.env.ZHIJIAN_FORMAL_STUB; });
  const traces = () => JSON.parse(readFileSync(join(profile, 'developer', 'model-traces.json'), 'utf8'));
  for (const task of ['formal-chapter', 'formal-handoff']) {
    const calls = traces().filter(row => row.task === task && JSON.parse(row.user).chapterId === edited.chapters[1].id);
    assert.ok(calls.length, task);
    for (const call of calls) {
      assert.ok(call.user.includes(marker), '编辑后的人物设定进入生成输入');
      assert.ok(call.user.includes(newMarker), '编辑后的世界设定进入生成输入');
      assert.doesNotMatch(call.user, /港务抄写员，想保住失联船员的交接记录/u);
    }
  }
  await openChapter(0);
  const beforeRewrite = load().chapters[0].body;
  await confirmAction('production-rewrite');
  const rewritten = await until('重写自动应用并保留旧稿', book => batchDone(book, 1) && book.chapters[0].state === '已完成' && book.chapters[0].body !== beforeRewrite && book.chapters[0].body.includes('她把两处记号分别抄下来') && !book.chapters[0].body.endsWith('她锁好门窗。') && book.chapters[0].previousBody === beforeRewrite && book.chapters[0].history?.[0]?.body === beforeRewrite && !Object.hasOwn(book.chapters[0], 'pendingDraft'));
  assert.ok(rewritten.chapters[1].body);
  await panel.getByText('已完成', { exact: true }).first().waitFor();
  await proof('04-rewritten');
  assert.equal(await action('production-finalize').count(), 0);
  assert.equal(await action('production-reopen').count(), 0);
  assert.equal(await action('production-close').count(), 0);
  assert.equal(await action('approve-chapter').count(), 0);
  await action('production-body').waitFor();
  await action('previous-body').waitFor();
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = '429'; });
  await openChapter(2);
  await confirmAction('production-single');
  await panel.getByText(/此前已保存的章节和检查点仍在/u).waitFor();
  await proof('05-failed');
  await app.evaluate(() => { delete process.env.ZHIJIAN_FORMAL_STUB; });
  await confirmAction('production-resume');
  await until('重试后第二章自动应用并完成提取', book => batchDone(book, 1) && book.chapters[2].state === '已完成' && Boolean(book.chapters[2].body) && !Object.hasOwn(book.chapters[2], 'pendingDraft') && book.chapters[2].confirmedHandoff?.revision === book.chapters[2].version);
  const preRebuild = load();
  await openPage(page, 'library');
  await action('production-restart').click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '用当前资料重新生成不再弹确认框');
  await until('重建故事骨架完成', book => book.production.pendingPlan?.story && !book.production.attempt);
  await page.locator('.nav [data-value="workbench"]').click();
  await openPrepCard(page);
  await page.locator('#formal-preparation-card [data-action="production-run"]').click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '准备下一批不再弹确认框');
  const prepared = await until('下一批世界设定完成', book => book.production.pendingPlan?.world && !book.production.attempt);
  assert.deepEqual(prepared.production.plan, preRebuild.production.plan);
  assert.deepEqual(prepared.chapters, preRebuild.chapters);
  const storyCall = traces().filter(row => row.task === 'formal-prepare' && JSON.parse(row.user).kind === 'story').at(-1);
  assert.ok(storyCall, 'story');
  assert.ok(storyCall.user.includes(marker), '重新生成故事主线时使用当前资料');
  assert.ok(storyCall.user.includes(newMarker), '重新生成故事主线时使用当前世界设定');
  console.log('PASS formal writing: editable library, four model inputs, stable published plan, and read-only outlines/threads');
} finally {
  if (app?.process().exitCode === null) {
    const exit = once(app.process(), 'exit');
    await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
    await exit;
  }
  cleanup();
}

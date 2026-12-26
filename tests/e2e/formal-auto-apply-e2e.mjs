import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, nextFormalRequest, validateSegmentRequest, validateBatch, formalInput, formalTask, releaseFormalPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'formal-auto-apply-e2e-');
const profile = join(dir, 'Inkstone');
mkdirSync(join(root, 'tests', 'artifacts'), { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|ZHIJIAN_FORMAL_STUB|WRITING_AI_.*)$/iu.test(key)));
let app;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function load() {
  const db = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
  try {
    const snapshot = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
    return snapshot.projects.find((book) => book.id === snapshot.projectId);
  } finally { db.close(); }
}
async function until(what, done, timeout = 120000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let book = null;
    try { book = load(); } catch { /* retry */ }
    if (book && done(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + what + ' · ' + JSON.stringify(book?.production?.writingBatch ?? null));
    await sleep(50);
  }
}
async function readyBook() {
  const book = formalProject({ title: '自动应用验收', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalRequest(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls += 1;
    if (batch.kind === 'segments') {
      assert.deepEqual(validateSegmentRequest(book, batch, result), []);
      (p.pendingPlan.segmentDraft ??= []).push(...result);
      if (batch.end !== 20) continue;
      assert.deepEqual(validateBatch(book, 'segments', p.pendingPlan.segmentDraft), []);
      p.pendingPlan.segments = p.pendingPlan.segmentDraft;
      delete p.pendingPlan.segmentDraft;
    } else p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  releaseFormalPlan(book, JSON.stringify(p.pendingPlan));
  book.lastChapterId = book.chapters[0].id;
  // 旧数据：正式档「写作中」且已有正文的章节，升级后直接视为已完成。
  Object.assign(book.chapters[2], { state: '写作中', body: '雨停了，她把登记簿放回柜中。', version: 1 });
  return book;
}
const action = (name) => page.locator('[data-action="' + name + '"]');
const dialog = () => page.locator('#dialog');
const consolePanel = () => page.getByRole('complementary', { name: '写作控制台' });
let page;
try {
  const book = await readyBook();
  seedDesktopFixture(profile, [book]);
  app = await electron.launch({ executablePath: electronPath, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('自动应用专项禁止联网'); }; });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 1424, height: 921 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '自动应用验收');
  await page.locator('.nav [data-value="workbench"]').click();
  await action('wb-console-toggle').click();
  await page.locator('.ai-control').waitFor();
  for (const name of ['approve-chapter', 'return-draft', 'tweak-draft', 'production-close']) {
    assert.equal(await action(name).count(), 0, name + ' 旧审批入口已移除');
  }
  assert.doesNotMatch(await consolePanel().innerText(), /待审稿|待审阅|通过审阅|退回重写|微调待审稿|收口本批/u);

  // 1) 生成完成自动校验、应用正文并自动提取事实与交接
  await action('production-single').click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
  const applied0 = await until('第一章自动应用并提取', (b) => b.production.writingBatch?.state === 'done' && b.chapters[0].state === '已完成' && b.chapters[0].body.length > 0 && !Object.hasOwn(b.chapters[0], 'pendingDraft'));
  assert.ok(applied0.chapters[0].confirmedHandoff, '正文应用后自动提取交接');
  assert.ok(applied0.facts?.some((row) => row.chapterId === applied0.chapters[0].id), '正文应用后自动提取事实');
  assert.equal(applied0.production.writingBatch.cursor, 1);
  await page.waitForFunction(() => document.querySelector('.chapter-state')?.textContent.includes('已完成'));
  assert.doesNotMatch(await consolePanel().innerText(), /待审稿|通过审阅|退回重写/u);
  await page.screenshot({ path: join(root, 'tests', 'artifacts', 'formal-auto-apply-chapter1.png'), animations: 'disabled' });

  // 2) 第二章同样自动应用
  await page.locator('.chapter-nav .chapter-tab').nth(1).click();
  await action('production-single').click();
  const applied1 = await until('第二章自动应用并提取', (b) => b.production.writingBatch?.state === 'done' && b.chapters[1].state === '已完成' && b.chapters[1].body.length > 0 && !Object.hasOwn(b.chapters[1], 'pendingDraft'));
  assert.ok(applied1.chapters[1].confirmedHandoff);

  // 3) 旧「写作中」章节加载后已视为完成，保留正文与重新提取入口，不再需要人工通过
  await page.locator('.chapter-nav .chapter-tab').nth(2).click();
  const legacy = load().chapters[2];
  assert.equal(legacy.state, '已完成');
  assert.equal(legacy.body, '雨停了，她把登记簿放回柜中。');
  assert.equal(Object.hasOwn(legacy, 'pendingDraft'), false);
  await page.waitForFunction(() => document.querySelector('.chapter-state')?.textContent.includes('已完成'));
  await page.locator('.wb-alert.is-stale').waitFor();
  await page.locator('.topbar [data-action="prep-reread"]').click();
  const reextracted = await until('旧章重新提取', (b) => b.chapters[2].confirmedHandoff?.revision === b.chapters[2].version && Boolean(b.chapters[2].prepReread));
  assert.equal(reextracted.chapters[2].body, '雨停了，她把登记簿放回柜中。');
  await page.locator('.prep-upd-overlay').waitFor();
  await page.locator('.prep-upd-close').click();
  await page.locator('.prep-upd-overlay').waitFor({ state: 'detached' });

  // 4) 已应用章节直接手改：保持已完成，旧正文进查看旧稿与版本历史，事实与交接标需重新提取
  await action('production-body').click();
  await dialog().locator('textarea').fill('雨停了，她把登记簿放回柜中。\n\n她把伞靠在门边。');
  await dialog().locator('button[type="submit"]').click();
  const edited = await until('手改自动保存为已完成', (b) => b.chapters[2].body.endsWith('她把伞靠在门边。') && b.chapters[2].state === '已完成');
  assert.equal(edited.chapters[2].previousBody, '雨停了，她把登记簿放回柜中。');
  assert.equal(edited.chapters[2].confirmedHandoff.revision === edited.chapters[2].version, false, '改版后事实与交接需重新提取');
  assert.equal(Object.hasOwn(edited.chapters[2], 'pendingDraft'), false);
  await page.locator('.wb-alert.is-stale').waitFor();
  assert.equal(await action('approve-chapter').count(), 0);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(root, 'tests', 'artifacts', 'formal-auto-apply-manual-edit.png'), animations: 'disabled' });
  console.log('PASS formal auto apply: 生成自动应用并自动提取 → 第二章自动应用 → 旧写作中章节直接完成并可重新提取 → 手改保持已完成且旧稿保留');
} finally {
  try { if (app?.process().exitCode === null) { const exit = once(app.process(), 'exit'); await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); }); await exit; } } finally { cleanup(); }
}

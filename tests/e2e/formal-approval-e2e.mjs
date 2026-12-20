import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPage, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, nextFormalRequest, validateSegmentRequest, validateBatch, formalInput, formalTask, releaseFormalPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'formal-approval-e2e-');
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
async function until(what, done, timeout = 90000) {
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
  const book = formalProject({ title: '审批验收', genre: '悬疑', premise: '选择的代价' }, 'formal20');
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
  Object.assign(book.chapters[2], { state: '写作中', body: '雨停了，她把登记簿放回柜中。', version: 1 });
  return book;
}
const action = (name) => page.locator('[data-action="' + name + '"]');
const dialog = () => page.locator('#dialog');
const consolePanel = () => page.getByRole('complementary', { name: '写作控制台' });
let page;
try {
  const book = await readyBook();
  const writingBrief0 = book.chapters[0].writingBrief;
  seedDesktopFixture(profile, [book]);
  app = await electron.launch({ executablePath: electronPath, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('审批专项禁止联网'); }; });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 1424, height: 921 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '审批验收');
  await page.locator('.nav [data-value="write"]').click();

  // 1) 生成先进入待审稿；修改故事资料使候选过期，通过禁用，退回意见写入独立字段
  await action('production-single').click();
  await dialog().locator('[data-action="production-writing-confirm"]').click();
  await until('第一章候选进入待审稿', (b) => b.production.writingBatch?.state === 'paused' && Boolean(b.chapters[0].pendingDraft?.body));
  assert.equal(load().chapters[0].body, '');
  await openPage(page, 'library');
  await action('edit-entry').filter({ hasNotText: '新建' }).first().click();
  await dialog().locator('[name="description"]').fill('审批期间修改的人物资料，用来验证候选过期。');
  await dialog().locator('button[type="submit"]').click();
  await until('人物资料保存', (b) => b.entries.some((row) => row.description.includes('验证候选过期')));
  await page.locator('.nav [data-value="write"]').click();
  await consolePanel().getByText(/候选已过期/u).waitFor();
  assert.equal(await consolePanel().getByRole('button', { name: '通过审阅' }).isDisabled(), true, '过期候选不能通过');
  await consolePanel().getByRole('button', { name: '退回重写' }).click();
  await dialog().locator('[name="brief"]').fill('请换成更克制的写法');
  await dialog().locator('button[type="submit"]').click();
  const returned = await until('退回意见落库', (b) => !b.chapters[0].pendingDraft && b.chapters[0].reviewFeedback === '请换成更克制的写法');
  assert.equal(returned.chapters[0].writingBrief, writingBrief0, '退回意见不改写章纲写作要求');
  assert.equal(returned.chapters[0].body, '', '退回保留原正文');

  // 2) 准备编辑使旧批次失效；重新生成并通过审阅：校验、提取与写正本一次提交
  await action('production-single').click();
  await dialog().locator('[data-action="production-writing-confirm"]').click();
  await until('重新生成候选', (b) => b.production.writingBatch?.state === 'paused' && Boolean(b.chapters[0].pendingDraft?.body));
  await consolePanel().getByRole('button', { name: '通过审阅' }).click();
  const approved0 = await until('第一章通过审阅', (b) => b.production.writingBatch?.state === 'done' && b.chapters[0].state === '已完成' && b.chapters[0].body.length > 0 && !b.chapters[0].pendingDraft);
  assert.ok(approved0.chapters[0].confirmedHandoff, '通过审阅时应用交接');
  assert.ok(approved0.facts?.some((row) => row.chapterId === approved0.chapters[0].id), '通过审阅时提取并应用事实');

  // 3) 第二章：微调候选后仍待审，通过审阅后写入含微调内容的正文
  await page.locator('.chapter-nav .chapter-tab').nth(1).click();
  await action('production-single').click();
  await dialog().locator('[data-action="production-writing-confirm"]').click();
  const pending1 = await until('第二章候选', (b) => b.production.writingBatch?.state === 'paused' && Boolean(b.chapters[1].pendingDraft?.body));
  await consolePanel().getByRole('button', { name: '微调待审稿' }).click();
  await dialog().locator('textarea').fill(pending1.chapters[1].pendingDraft.body + '\n\n她把钥匙收进抽屉。');
  await dialog().locator('button[type="submit"]').click();
  await until('微调保存仍待审', (b) => b.chapters[1].pendingDraft?.edited === true && b.chapters[1].pendingDraft.body.endsWith('她把钥匙收进抽屉。') && b.chapters[1].body === '');
  await consolePanel().getByRole('button', { name: '通过审阅' }).click();
  const approved1 = await until('第二章通过审阅', (b) => b.chapters[1].state === '已完成' && b.chapters[1].body.endsWith('她把钥匙收进抽屉。'));
  assert.equal(approved1.chapters[1].pendingDraft, undefined);

  // 4) 旧「写作中」章节通过当前正文完成；已通过章节直接手改保持已通过
  await page.locator('.chapter-nav .chapter-tab').nth(2).click();
  await consolePanel().getByRole('button', { name: '通过当前正文' }).click();
  await dialog().getByRole('heading', { name: '通过当前正文' }).waitFor();
  await dialog().locator('button[type="submit"]').click();
  const legacy = await until('旧写作中章节通过当前正文', (b) => b.chapters[2].state === '已完成' && b.chapters[2].body === '雨停了，她把登记簿放回柜中。');
  assert.ok(legacy.chapters[2].confirmedHandoff);
  await action('production-body').click();
  await dialog().locator('textarea').fill('雨停了，她把登记簿放回柜中。\n\n她把伞靠在门边。');
  await dialog().locator('button[type="submit"]').click();
  const edited = await until('已通过章节手改保存', (b) => b.chapters[2].body.endsWith('她把伞靠在门边。'));
  assert.equal(edited.chapters[2].state, '已完成', '手改后保持已通过');
  assert.equal(edited.chapters[2].previousBody, '雨停了，她把登记簿放回柜中。');
  assert.equal(edited.chapters[2].confirmedHandoff.revision === edited.chapters[2].version, false, '事实与交接按现有过期标记提示重新提取');
  assert.deepEqual(errors, []);
  console.log('PASS formal approval: 过期禁用与退回意见独立 → 通过审阅原子写正本抽取 → 微调仍待审 → 旧写作中通过当前正文 → 手改保持已通过');
} finally {
  try { if (app?.process().exitCode === null) { const exit = once(app.process(), 'exit'); await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); }); await exit; } } finally { cleanup(); }
}

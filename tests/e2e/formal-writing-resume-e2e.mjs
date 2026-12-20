import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, nextFormalRequest, validateSegmentRequest, validateBatch, formalInput, formalTask, releaseFormalPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

// 提取失败续跑：已通过校验/修复的正文检查点落盘；继续时只再调用一次提取并写入正本，不重新起草。
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'formal-resume-e2e-');
const profile = join(dir, 'Inkstone');
const artifacts = join(root, 'tests', 'artifacts');
mkdirSync(artifacts, { recursive: true });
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
    try { book = load(); } catch { /* 读写撞车：下一轮再读 */ }
    if (book && done(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + what + ' · ' + JSON.stringify(book?.production?.writingBatch ?? null));
    await sleep(40);
  }
}
async function launch(extraEnv = {}) {
  app = await electron.launch({ executablePath: electronPath, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env: { ...env, ...extraEnv }, cwd: root });
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('禁止联网'); }; });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.setViewportSize({ width: 1424, height: 921 });
  return page;
}
async function stop() {
  if (app?.process().exitCode !== null) return;
  const exit = once(app.process(), 'exit');
  await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
  await exit;
}

async function readyBook() {
  const book = formalProject({ title: '断点续提取验收', genre: '悬疑', premise: '选择的代价' }, 'formal60');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalRequest(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls += 1;
    if (batch.kind === 'segments') {
      assert.deepEqual(validateSegmentRequest(book, batch, result), []);
      (p.pendingPlan.segmentDraft ??= []).push(...result);
      if (batch.end !== 60) continue;
      assert.deepEqual(validateBatch(book, 'segments', p.pendingPlan.segmentDraft), []);
      p.pendingPlan.segments = p.pendingPlan.segmentDraft;
      delete p.pendingPlan.segmentDraft;
    } else {
      p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
    }
  }
  p.pendingPlan.status = 'review';
  releaseFormalPlan(book, JSON.stringify(p.pendingPlan));
  return book;
}

try {
  seedDesktopFixture(profile, [await readyBook()]);
  writeFileSync(join(profile, 'app-config.json'), JSON.stringify({ roleLines: { extract: 'deepseek' } }), 'utf8');
  let page = await launch({ ZHIJIAN_FORMAL_STUB: 'prose-repair-handoff-fail-once' });
  await openHomeProject(page, '断点续提取验收');
  await page.locator('.nav [data-value="write"]').click();
  await page.locator('[data-action="production-single"]').click();
  await page.locator('#dialog [data-action="production-writing-confirm"]').click();
  const staged = await until('修复后进入待审稿', (book) => book.production.writingBatch?.state === 'paused' && Boolean(book.chapters[0].pendingDraft?.body));
  assert.equal(staged.production.writingBatch.usedCalls, 3, '2 段正文 + 1 次修复；生成阶段不提取');
  assert.ok(staged.chapters[0].pendingDraft.body.includes('他收起账本，转身往外走。'));
  assert.equal(staged.chapters[0].body, '', '通过审阅前不写正本');
  await page.getByRole('complementary', { name: '写作控制台' }).getByRole('button', { name: '通过审阅' }).click();
  const failed = await until('审批提取失败保留候选', (book) => book.production.writingBatch?.state === 'paused' && book.production.writingBatch.usedCalls === 4 && !book.chapters[0].approvalAttempt);
  const batch = failed.production.writingBatch;
  assert.equal(failed.chapters[0].body, '', '提取失败不写正本');
  assert.ok(failed.chapters[0].pendingDraft.body.includes('他收起账本，转身往外走。'));
  await page.locator('#toast').filter({ hasText: '网关返回了网页或 HTML 错误页' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'formal-resume-extract-failed-1424x921.png'), animations: 'disabled' });
  await stop();

  page = await launch();
  await openHomeProject(page, '断点续提取验收');
  await page.locator('.nav [data-value="write"]').click();
  await page.getByRole('complementary', { name: '写作控制台' }).getByRole('button', { name: '通过审阅' }).click();
  const done = await until('重试审批提取并写正本', (book) => book.production.writingBatch?.state === 'done' && Boolean(book.chapters[0].body));
  assert.equal(done.production.writingBatch.usedCalls, 5, '重启后只多占一次提取调用，不重新起草或修复');
  assert.equal(done.production.writingBatch.extraction, undefined);
  assert.equal(done.chapters[0].pendingDraft, undefined);
  assert.equal(done.chapters[0].state, '已完成');
  assert.ok(done.chapters[0].body.includes('他收起账本，转身往外走。'));
  assert.ok(done.chapters[0].body.includes('把账本合上，屋里静了下来。'));
  assert.doesNotMatch(done.chapters[0].body, /不是来道歉的，是来收账的/u);
  await page.getByText('本章', { exact: true }).waitFor();
  await page.screenshot({ path: join(artifacts, 'formal-resume-extract-done-1424x921.png'), animations: 'disabled' });
  console.log('PASS formal resume: 审批提取失败保留候选，重启继续只重试提取并写正本（4→5 次）');
} finally {
  try { try { await stop(); } catch {} } finally { cleanup(); }
}

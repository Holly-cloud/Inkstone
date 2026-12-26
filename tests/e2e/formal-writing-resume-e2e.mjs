import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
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

// 自动提取失败重试：正文自动应用后提取失败，正文保持最新版并保留重新提取入口；重启后手动重试只调用提取，不重新起草。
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
  await page.locator('.nav [data-value="workbench"]').click();
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();
  await page.locator('[data-action="production-single"]').click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
  const failed = await until('正文自动应用但提取失败', (book) => book.production.writingBatch?.state === 'done' && book.production.writingBatch.usedCalls === 4 && book.chapters[0].body.includes('他收起账本，转身往外走。') && !book.chapters[0].handoffAttempt && !book.chapters[0].confirmedHandoff);
  assert.equal(failed.chapters[0].state, '已完成', '提取失败不影响正文已应用');
  assert.equal(Object.hasOwn(failed.chapters[0], 'pendingDraft'), false);
  assert.ok(failed.chapters[0].body.includes('把账本合上，屋里静了下来。'));
  assert.doesNotMatch(failed.chapters[0].body, /不是来道歉的，是来收账的/u);
  assert.equal(failed.production.writingBatch.cursor, 1);
  const failedText = await page.getByRole('complementary', { name: '写作控制台' }).innerText();
  assert.match(failedText, /正文已自动写入，但提取事实与角色状态未完成/u);
  await page.locator('.wb-alert.is-stale').waitFor();
  await page.screenshot({ path: join(artifacts, 'formal-resume-extract-failed-1424x921.png'), animations: 'disabled' });
  await stop();

  page = await launch();
  await openHomeProject(page, '断点续提取验收');
  await page.locator('.nav [data-value="workbench"]').click();
  await bodyIncludes(page, '他收起账本，转身往外走。');
  await page.locator('.topbar [data-action="prep-reread"]').click();
  const done = await until('重试提取并写入资料', (book) => book.chapters[0].confirmedHandoff?.revision === book.chapters[0].version && Boolean(book.chapters[0].body));
  await page.locator('.prep-upd-overlay').waitFor();
  await page.locator('.prep-upd-close').click();
  await page.locator('.prep-upd-overlay').waitFor({ state: 'detached' });
  assert.equal(done.production.writingBatch.usedCalls, 4, '手动重新提取不再额外消耗批次生成额度');
  assert.equal(done.production.writingBatch.extraction, undefined);
  assert.equal(Object.hasOwn(done.chapters[0], 'pendingDraft'), false);
  assert.equal(done.chapters[0].state, '已完成');
  assert.ok(done.chapters[0].body.includes('他收起账本，转身往外走。'));
  assert.ok(done.chapters[0].body.includes('把账本合上，屋里静了下来。'));
  assert.doesNotMatch(done.chapters[0].body, /不是来道歉的，是来收账的/u);
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();
  await page.locator('.ai-control').getByText('本章', { exact: true }).waitFor();
  await page.screenshot({ path: join(artifacts, 'formal-resume-extract-done-1424x921.png'), animations: 'disabled' });
  console.log('PASS formal resume: 正文自动应用、提取失败保留最新正文与重新提取入口，重启重试只提取（批次调用仍 4 次）');
} finally {
  try { try { await stop(); } catch {} } finally { cleanup(); }
}

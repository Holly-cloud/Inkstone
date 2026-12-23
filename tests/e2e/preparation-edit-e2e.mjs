import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPrepCard, openWorkbenchDrawer, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, nextFormalRequest, formalInput, formalTask, applyPreparation } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'preparation-edit-e2e-');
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
async function until(what, done, timeout = 60000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let book = null;
    try { book = load(); } catch {}
    if (book && done(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + what + ' · ' + JSON.stringify(book?.production ?? null).slice(0, 300));
    await sleep(60);
  }
}
async function seedPrepared() {
  const book = formalProject({ title: '筹备编辑验收', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  const batches = [];
  for (let batch; (batch = nextFormalRequest(book));) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    batches.push({ batch, result });
    if (batch.kind === 'segments') {
      (p.pendingPlan.segmentDraft ??= []).push(...result);
      if (batch.end !== 20) continue;
      p.pendingPlan.segments = p.pendingPlan.segmentDraft;
      delete p.pendingPlan.segmentDraft;
    } else p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  // 回退最后一批 outlines，留下一个慢批次给锁定与自动应用验收。
  const last = batches.at(-1);
  p.pendingPlan.outlines = p.pendingPlan.outlines.slice(0, -last.result.length);
  p.phase = 'plan';
  p.usedCalls = batches.length - 1;
  return book;
}
const action = (name) => page.locator('[data-action="' + name + '"]');
const dialog = () => page.locator('#dialog');
let page;
try {
  const book = await seedPrepared();
  seedDesktopFixture(profile, [book]);
  app = await electron.launch({ executablePath: electronPath, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('筹备编辑验收禁止联网'); }; });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 1424, height: 921 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '筹备编辑验收');
  await openPrepCard(page);
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
  await page.getByRole('button', { name: '继续准备', exact: true }).first().click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '继续准备不再弹确认框');
  await until('连续准备运行', (b) => b.production.preparation?.state === 'running' && b.production.plan == null);

  // 运行中：筹备编辑入口禁用并显示统一提示。
  await openWorkbenchDrawer(page, 'results');
  await page.locator('.prep-tab[data-value="story"]').click();
  await page.locator('#formal-results-card [data-prep-lock-hint]').filter({ hasText: 'AI 正在生成或改写，本批结束后即可编辑筹备内容' }).waitFor();
  assert.equal(await page.locator('#formal-results-card [data-action="prep-edit"][data-kind="story"]').isDisabled(), true, '准备运行中编辑入口禁用');
  // 绕过界面直接保存筹备改动：主进程差异保护拒绝，原书名不变。
  const raw = (() => { const db = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true }); try { return db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot; } finally { db.close(); } })();
  const tampered = JSON.parse(raw);
  tampered.projects.find((item) => item.id === book.id).title = '绕过锁定改书名';
  const bypass = await page.evaluate(async (snapshot) => window.zhijianDesktop.save(snapshot), JSON.stringify(tampered));
  assert.equal(bypass.ok, false);
  assert.match(bypass.error, /不能改动作品信息/);
  assert.equal(load().title, '筹备编辑验收');

  // 运行结束自动应用。
  const applied = await until('最后一批自动应用', (b) => b.production.planVersion === 1 && b.production.phase === 'ready' && b.production.pendingPlan === null, 60000);
  assert.equal(applied.production.plan.outlines.length, 20);
  await page.locator('#formal-results-card [data-prep-lock-hint]').waitFor({ state: 'hidden' });

  // 编辑故事主线：保存即应用并更新计划版本。
  await page.locator('#formal-results-card [data-action="prep-edit"][data-kind="story"]').click();
  await page.locator('#dialog[open] textarea[name="proposition"]').fill('新的核心主题：在潮门关闭前决定是否承担越权代价');
  await page.locator('#dialog[open] button[type="submit"]').click();
  await page.locator('#toast').filter({ hasText: '已保存并应用' }).waitFor();
  const storyEdited = await until('故事主线编辑应用', (b) => b.production.planVersion === 2 && b.production.plan.story.proposition.startsWith('新的核心主题'));
  assert.equal(storyEdited.production.pendingPlan, null);

  // 编辑每章写作安排：章节只更新筹备字段，不产生正文。
  await page.locator('.prep-tab[data-value="outlines"]').click();
  await page.locator('#formal-results-card [data-action="prep-edit"][data-kind="outline"]').first().click();
  await page.locator('#dialog[open] [name="beat"]').fill('新章纲：许灯核对潮门记录并发现被涂改的签章时间');
  await page.locator('#dialog[open] [name="writingBrief"]').fill('保持克制的悬疑节奏，写清核对受阻与章尾发现');
  await page.locator('#dialog[open] button[type="submit"]').click();
  await page.locator('#toast').filter({ hasText: '已保存并应用' }).filter({ hasText: '第 3 版' }).waitFor();
  const outlineEdited = await until('章纲编辑应用', (b) => b.production.planVersion === 3 && b.chapters[0].beat.startsWith('新章纲'));
  assert.equal(outlineEdited.chapters[0].body, '');
  assert.equal(outlineEdited.production.plan.outlines[0].beat, outlineEdited.chapters[0].beat);
  const bodyText = await page.locator('body').innerText();
  assert.doesNotMatch(bodyText, /定稿并使用|等待定稿|待定稿|发布放行/u);
  assert.deepEqual(errors, []);
  console.log('PASS preparation edit: 运行中锁与主进程拒绝绕过 → 自动应用 → 编辑故事主线/章纲即时应用并更新投影');
} finally {
  try { if (app?.process().exitCode === null) { const exit = once(app.process(), 'exit'); await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); }); await exit; } } finally { cleanup(); }
}

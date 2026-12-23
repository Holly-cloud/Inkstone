import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { launchDesktop, readProject, stopApp, until as waitUntil } from './helpers/desktop-session.mjs';
import { formalProject, formalBasis, nextFormalRequest, validateSegmentRequest, validateBatch, formalInput, formalTask, releaseFormalPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'handoff-adopt-e2e-');
const profile = join(dir, 'Inkstone');
const artifacts = join(root, 'tests', 'artifacts');
mkdirSync(artifacts, { recursive: true });
let app;

async function readyBook() {
  const book = formalProject({ title: '交接裁决验收', genre: '悬疑', premise: '选择的代价' }, 'formal60');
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

function prepareConflict(book) {
  const p = book.production;
  p.phase = 'writing';
  const source = book.chapters[2];
  const target = book.chapters[3];
  source.title = '旧纹现形';
  source.body = '旧纹在灯下显出双环。老坊主改口称新描伪造。';
  source.version += 1;
  source.state = '已完成';
  source.confirmedHandoff = { revision: source.version, rows: [{ key: source.id + ':章尾预定结果', status: 'different',
    value: '旧纹显出双环；老坊主改口称伪造。', quote: '旧纹在灯下显出双环。老坊主改口称新描伪造。' }] };
  target.title = '源流断点';
  target.body = '';
  target.state = '已规划';
  book.lastChapterId = target.id;
  return { source, target };
}

try {
  const book = await readyBook();
  const { source, target } = prepareConflict(book);
  const planBefore = JSON.stringify(book.production.plan);
  seedDesktopFixture(profile, [book]);
  const started = await launchDesktop({ profile });
  app = started.app;
  const { page } = started;
  page.setDefaultTimeout(10000);
  await page.setViewportSize({ width: 1424, height: 921 });
  await openHomeProject(page, '交接裁决验收');
  await page.locator('.nav [data-value="workbench"]').click();
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();
  await page.locator('#chapter-heading', { hasText: '源流断点' }).waitFor();
  const panel = page.getByRole('complementary', { name: '写作控制台' });
  const load = () => readProject(profile);

  // 生成第 4 章：在调用前被硬性交接冲突拦下（桩环境也不会有真实调用）
  await page.locator('[data-action="production-single"]').click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
  const paused = await waitUntil('第 4 章暂停在 author-review', (current) => current.production.writingBatch?.state === 'paused' && current.production.writingBatch?.failureCode === 'author-review', { read: load });
  assert.equal(paused.production.writingBatch.usedCalls, 0, '冲突在调用前拦下');
  assert.match(paused.production.writingBatch.reason, /章尾预定结果/u);
  assert.match(paused.production.writingBatch.reason, /计划值：确认一个可复查的证据/u);
  assert.match(paused.production.writingBatch.reason, /正文实际：旧纹显出双环；老坊主改口称伪造。/u);
  assert.equal(paused.production.writingBatch.conflict.canAdopt, true);
  assert.equal(paused.production.writingBatch.authorDetail, paused.production.writingBatch.conflict.message);

  const conflictBox = panel.locator('[data-handoff-conflict]');
  await conflictBox.waitFor();
  const conflictText = await conflictBox.innerText();
  assert.match(conflictText, /需要你裁决的硬性交接冲突/u);
  assert.match(conflictText, /章尾预定结果 · 硬性/u);
  assert.match(conflictText, /第 3 章 · 旧纹现形/u);
  assert.match(conflictText, /计划值[\s\S]*确认一个可复查的证据/u);
  assert.match(conflictText, /正文实际[\s\S]*旧纹显出双环；老坊主改口称伪造。/u);
  assert.match(conflictText, /旧纹在灯下显出双环。老坊主改口称新描伪造。/u);
  assert.match(conflictText, /采信正文实际/u);
  assert.match(conflictText, /去上一章处理/u);
  const resumeBefore = panel.locator('[data-action="production-resume"]');
  await resumeBefore.waitFor();
  assert.equal(await resumeBefore.isDisabled(), true, '未裁决时继续生成被挡住');
  await page.screenshot({ path: join(artifacts, 'handoff-conflict-blocked-1424x921.png'), animations: 'disabled' });

  // 任务面板同样给出具体冲突与处理提示
  await page.locator('.task-trigger').click();
  const taskPanel = page.locator('.task-panel');
  await taskPanel.waitFor();
  const taskConflict = taskPanel.locator('[data-handoff-conflict]');
  await taskConflict.waitFor();
  const taskText = await taskPanel.innerText();
  assert.match(taskText, /章尾预定结果/u);
  assert.match(taskText, /计划值：确认一个可复查的证据/u);
  assert.match(taskText, /旧纹在灯下显出双环/u);
  assert.match(taskText, /采信正文实际/u);
  await page.screenshot({ path: join(artifacts, 'handoff-conflict-task-detail-1424x921.png'), animations: 'disabled' });
  await page.locator('.task-panel [data-action="close-task-panel"]').click();
  await taskPanel.waitFor({ state: 'detached' });

  // 不采信实际的另一条路：跳到上一章处理
  await panel.getByRole('button', { name: '去上一章处理' }).click();
  await page.locator('#chapter-heading', { hasText: '旧纹现形' }).waitFor();
  await page.locator('.chapter-nav .chapter-tab').nth(3).click();
  await page.locator('#chapter-heading', { hasText: '源流断点' }).waitFor();
  await panel.locator('[data-handoff-conflict]').waitFor();

  // 作者裁决：采信正文实际
  await panel.locator('[data-action="production-handoff-adopt"]').click();
  const dialog = page.locator('#dialog');
  await dialog.getByRole('heading', { name: '采信正文实际' }).waitFor();
  const dialogText = await dialog.innerText();
  assert.match(dialogText, /不改已应用的写作计划，也不改上一章正文/u);
  assert.match(dialogText, /计划值[\s\S]*确认一个可复查的证据/u);
  assert.match(dialogText, /旧纹显出双环；老坊主改口称伪造。/u);
  await page.screenshot({ path: join(artifacts, 'handoff-conflict-decision-1424x921.png'), animations: 'disabled' });
  await dialog.locator('[data-action="production-writing-confirm"]').click();

  const decided = await waitUntil('裁决落盘且暂停错误清除', (current) => {
    const chapter = current.chapters[2];
    const batch = current.production.writingBatch;
    return chapter.handoffDecisions?.length === 1 && batch?.state === 'paused' && !batch.failureCode && !batch.conflict;
  }, { read: load });
  const decision = decided.chapters[2].handoffDecisions[0];
  assert.equal(decision.decision, 'adopt-actual');
  assert.equal(decision.chapterId, source.id);
  assert.equal(decision.key, source.id + ':章尾预定结果');
  assert.equal(decision.revision, source.version);
  assert.equal(decision.handoffRevision, source.version);
  assert.equal(decision.value, '旧纹显出双环；老坊主改口称伪造。');
  assert.equal(decision.quote, '旧纹在灯下显出双环。老坊主改口称新描伪造。');
  assert.equal(decided.chapters[2].body, '旧纹在灯下显出双环。老坊主改口称新描伪造。', '来源章正文不改');
  assert.equal(decided.chapters[2].version, source.version, '来源章版本不改');
  assert.equal(JSON.stringify(decided.production.plan), planBefore, '已应用计划不改');
  assert.equal(decided.chapters[3].body, '', '裁决本身不发起生成');

  const adoptedBox = panel.locator('[data-handoff-adopted]');
  await adoptedBox.waitFor();
  const adoptedText = await adoptedBox.innerText();
  assert.match(adoptedText, /已按你的决定采信正文实际/u);
  assert.match(adoptedText, /第 3 章 · 旧纹现形 · 章尾预定结果：旧纹显出双环；老坊主改口称伪造。/u);
  assert.equal(await panel.locator('[data-handoff-conflict]').count(), 0, '冲突详情不再显示');
  const resumeAfter = panel.locator('[data-action="production-resume"]');
  await resumeAfter.waitFor();
  assert.equal(await resumeAfter.isDisabled(), false, '裁决后可继续生成');
  await page.screenshot({ path: join(artifacts, 'handoff-conflict-resolved-1424x921.png'), animations: 'disabled' });

  // 继续生成第 4 章：下游把作者采信的实际值作为已确认输入；生成完成自动应用并自动提取
  await resumeAfter.click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '继续正文生成不再弹确认框');
  const done = await waitUntil('第 4 章自动应用并完成', (current) => current.production.writingBatch?.state === 'done' && current.chapters[3].body.trim().length > 0 && current.chapters[3].state === '已完成' && !Object.hasOwn(current.chapters[3], 'pendingDraft'), { read: load, timeout: 60000 });
  assert.equal(await panel.getByRole('button', { name: '通过审阅' }).count(), 0, '不再提供通过审阅入口');
  const next = done.chapters[3];
  assert.ok(next.writingInputs.some((row) => row.key === source.id + ':章尾预定结果' && row.source === 'confirmed' && row.value === '旧纹显出双环；老坊主改口称伪造。' && row.revision === source.version), '第 4 章写作输入含作者采信的实际值');
  assert.equal(done.chapters[2].body, '旧纹在灯下显出双环。老坊主改口称新描伪造。');
  assert.equal(JSON.stringify(done.production.plan), planBefore);
  await page.screenshot({ path: join(artifacts, 'handoff-conflict-generated-1424x921.png'), animations: 'disabled' });
  console.log('PASS handoff adopt: 硬交接冲突详情透传 → 作者采信正文实际 → 解除阻断并继续生成（0 次真实调用）');
} finally {
  try { await stopApp(app, { viaExit: true }); } catch { try { await app?.close(); } catch {} } finally { cleanup(); }
}

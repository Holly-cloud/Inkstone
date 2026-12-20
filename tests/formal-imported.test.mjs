import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalBatch, validateFormalPlan, releaseFormalPlan, validateReleasedPlan, importedHandoffPending, importedHandoffIssues, importedHandoffReady, sendingScope, formalInputProblem } from '../src/project/formal-production.js';
import { materialFromInput, formalImportRows, materialFingerprint } from '../src/project/material.js';
import { writeBody } from '../src/chapters/chapter-model.js';
import { formalWritingInput, formalHandoffInput, stageHandoff, applyFormalHandoff, canAdoptFormal, rollbackFormal, finalizeFormal, replaceFormalManually, writingFingerprint } from '../src/project/formal-writing.js';
import { rangeBudget } from '../src/project/formal-writing-queue.js';
import { capabilityPolicy, capabilityState } from '../src/workspace/capability-policy.js';
import { runModel } from '../src/model-access/service.mjs';
import { formalTransport } from '../src/model-access/formal-stub.mjs';

const chapterText = (count) => Array.from({ length: count }, (_, i) => '第' + (i + 1) + '章 原稿' + (i + 1) + '\n第' + (i + 1) + '章已有正文，确认一个可复查的证据。').join('\n\n');
const importedBook = ({ usage = 'continuation', count = 3 } = {}) => {
  const book = formalProject({ title: '导入续写', genre: '悬疑', premise: '查清旧案。' }, 'formal20');
  book.material = materialFromInput({ rawText: chapterText(count), kind: 'manuscript', usage, summary: '作者摘要', createdAt: '2026-12-18T00:00:00.000Z' });
  if (usage === 'continuation') {
    for (const [index, row] of formalImportRows(book.material, 20).entries()) {
      const chapter = book.chapters[index];
      chapter.title = row.title;
      writeBody(chapter, row.body);
      chapter.state = '已完成';
      chapter.imported = { sourceId: row.sourceId, locked: true, initialFingerprint: row.initialFingerprint };
    }
  }
  return book;
};
async function prepare(book, release = true) {
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalBatch(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  if (release) releaseFormalPlan(book, JSON.stringify(p.pendingPlan));
  return book;
}
const releasedBook = async () => prepare(importedBook());

test('正文续写：正式筹备输入发送已导入章完整正文，不重复发送素材摘要；批次按范围携带', () => {
  const book = importedBook();
  book.production.pendingPlan = {};
  const story = formalInput(book, { kind: 'story' });
  assert.deepEqual(story.writtenChapterIds, book.chapters.slice(0, 3).map((chapter) => chapter.id));
  assert.equal(story.importedCount, 3);
  assert.equal(story.writtenChapters.length, 3);
  assert.equal(story.writtenChapters[0].text, book.chapters[0].body);
  assert.equal(Object.hasOwn(story, 'authorMaterial'), false, '正文续写不把原始素材再按摘要片段发送');
  assert.ok(Buffer.byteLength(JSON.stringify(story)) <= 184 * 1024);
  const early = formalInput(book, { kind: 'outlines', start: 0, end: 5 });
  assert.equal(early.writtenChapters.length, 3, '覆盖前 3 章的章纲批收到对应完整正文');
  const later = formalInput(book, { kind: 'outlines', start: 5, end: 10 });
  assert.equal(later.writtenChapters, undefined);
  assert.equal(later.writtenChapterIds.length, 3);
  const volumes = formalInput(book, { kind: 'volumes' });
  assert.equal(volumes.writtenChapters, undefined);
  assert.equal(volumes.importedCount, 3);
  assert.match(sendingScope(book, 'prepare'), /已导入前 3 章已有正文.*共 \d+ 字节，不截断/u);
  assert.match(sendingScope(book, 'writing'), /已导入的前 3 章已有正文作为前情/u);
  // 范本参考仍走摘要与片段，不因导入章节改变。
  const refBook = importedBook({ usage: 'reference' });
  refBook.production.pendingPlan = {};
  const ref = formalInput(refBook, { kind: 'story' });
  assert.ok(ref.authorMaterial);
  assert.equal(ref.writtenChapterIds, undefined);
  assert.match(sendingScope(refBook, 'prepare'), /作者摘要与相关原文片段/u);
  // 完整历史不截断：基础資料过大时预检明确阻止。
  const huge = structuredClone(book);
  huge.production.pendingPlan = { story: { proposition: '字'.repeat(70000) } };
  assert.match(formalInputProblem(huge, { kind: 'story' }), /不会截断历史.*未扣调用额度/u);
});

test('正文续写：依据纳入导入章正文/版本/状态/确认事实，应用后保留原章名正文版本历史与状态', async () => {
  const custom = importedBook();
  custom.chapters[1].title = '作者自定章名';
  custom.chapters[1].body += '作者补写一句。';
  custom.chapters[1].version = 2;
  custom.chapters[1].history = [{ id: 'snap-1', at: '2026-12-01T00:00:00.000Z', label: '作者快照', body: custom.chapters[1].body }];
  custom.chapters[1].state = '写作中';
  const before = formalBasis(custom);
  const changed = structuredClone(custom);
  changed.chapters[0].body += '改';
  assert.notEqual(formalBasis(changed), before, '导入章正文变化会改变依据');
  const versioned = structuredClone(custom);
  versioned.chapters[0].version = 2;
  assert.notEqual(formalBasis(versioned), before, '导入章版本变化会改变依据');
  await prepare(custom, false);
  assert.deepEqual(validateFormalPlan(custom), []);
  releaseFormalPlan(custom, JSON.stringify(custom.production.pendingPlan));
  assert.deepEqual(validateReleasedPlan(custom, custom.production.plan), []);
  const chapter = custom.chapters[1];
  assert.equal(chapter.title, '作者自定章名');
  assert.ok(chapter.body.endsWith('作者补写一句。'));
  assert.equal(chapter.version, 2);
  assert.equal(chapter.history.length, 1);
  assert.equal(chapter.history[0].id, 'snap-1');
  assert.equal(chapter.state, '写作中');
  assert.equal(chapter.imported.locked, true);
  assert.equal(chapter.planVersion, 1);
  assert.ok(chapter.planMeta && chapter.segmentId !== undefined);
  assert.equal(custom.chapters[0].title, '第1章 原稿1');
  assert.equal(custom.chapters[3].title !== undefined, true);
});

test('正文续写：导入章受保护不可 AI 重写/采纳/回退；作者可手改、改回写作中与通过审阅', async () => {
  const book = await releasedBook();
  const [imported, planned] = [book.chapters[0], book.chapters[3]];
  assert.throws(() => formalWritingInput(book, imported, { planVersion: 1, parts: [] }), /导入的已有正文.*不能让 AI 重写/u);
  assert.equal(canAdoptFormal(book, imported), false);
  assert.throws(() => rollbackFormal(book, imported), /受保护/u);
  const budget = rangeBudget(book, book.chapters[0].id, 'all', 0);
  assert.equal(budget.chapterIds.includes(imported.id), false);
  assert.equal(budget.skippedIds.includes(imported.id), true);
  assert.equal(budget.chapterIds.length, 17);
  const state = capabilityState(book, imported, { desktop: true, canStart: false, canStartAny: true });
  for (const name of ['production-single', 'production-rewrite']) assert.equal(capabilityPolicy(name, state, 'formal').visible, false, name);
  assert.equal(capabilityPolicy('production-reopen', state, 'formal').visible, false);
  assert.equal(capabilityPolicy('production-handoff', state, 'formal').allowed, true);
  // 待提取前计划章节生成被阻止并给出原因。
  const plannedState = capabilityState(book, planned, { desktop: true, canStart: true, canStartAny: true });
  const blocked = capabilityPolicy('production-single', plannedState, 'formal');
  assert.equal(blocked.allowed, false);
  assert.match(blocked.message, /先完成已导入前 3 章的事实与交接提取.*第 4 章续写/u);
  // 作者手改导入章：版本递增，依据仍受保护。
  replaceFormalManually(book, imported, imported.body + '作者手改。');
  assert.equal(imported.version, 2);
  assert.equal(imported.imported.locked, true);
  // 改回写作中后再通过审阅仍可用。
  imported.state = '写作中';
  finalizeFormal(book, imported);
  assert.equal(imported.state, '已完成');
  assert.equal(imported.imported.locked, true);
});

const extractImported = (book, { unknownHardFor = null } = {}) => {
  for (const chapter of book.chapters.filter((item) => item.imported?.locked)) {
    const rows = (book.production.plan.handoffs ?? []).filter((row) => row.chapterId === chapter.id).map((row) => {
      if (row.chapterId === unknownHardFor && row.hard) return { key: row.key, status: 'unknown', value: '', quote: '' };
      const quote = chapter.body.slice(0, Math.min(12, chapter.body.length));
      return { key: row.key, status: 'same', value: row.value, quote };
    });
    const review = stageHandoff(book, chapter, { handoffs: rows, facts: [], characters: [], mentions: [] });
    applyFormalHandoff(book, chapter, review);
  }
};

test('正文续写：提取全部成功前阻止续写；成功后第 K+1 章输入含前章交接，必需交接证据不足需作者核对', async () => {
  const book = await releasedBook();
  assert.equal(importedHandoffPending(book).length, 3);
  assert.equal(importedHandoffReady(book), false);
  const planned = book.chapters[3];
  const blockedState = capabilityState(book, planned, { desktop: true, canStart: true, canStartAny: true });
  assert.equal(capabilityPolicy('production-single', blockedState, 'formal').allowed, false);
  assert.equal(capabilityPolicy('production-range', blockedState, 'formal').allowed, false);
  assert.equal(capabilityPolicy('production-all', blockedState, 'formal').allowed, false);
  extractImported(book);
  assert.equal(importedHandoffPending(book).length, 0);
  assert.equal(importedHandoffIssues(book).length, 0);
  assert.equal(importedHandoffReady(book), true);
  const readyState = capabilityState(book, planned, { desktop: true, canStart: true, canStartAny: true });
  assert.equal(capabilityPolicy('production-single', readyState, 'formal').allowed, true);
  const input = formalWritingInput(book, planned, { planVersion: 1, parts: [] });
  assert.equal(Object.hasOwn(input, 'sourceExcerpt'), false, '正文续写不再把原始素材作为对应片段发送');
  assert.ok(input.inputs.some((row) => row.chapterId === book.chapters[2].id), '第 4 章输入带入第 3 章的交接依据');
  // 未获可靠证据的必需交接：标为需核对并阻止续写。
  const issued = await releasedBook();
  extractImported(issued, { unknownHardFor: issued.chapters[2].id });
  assert.equal(importedHandoffPending(issued).length, 0);
  const issues = importedHandoffIssues(issued);
  assert.ok(issues.length > 0);
  assert.equal(importedHandoffReady(issued), false);
  assert.throws(() => formalWritingInput(issued, issued.chapters[3], { planVersion: 1, parts: [] }), /必需交接证据不足.*作者核对/u);
  // 导入正文包含未到揭示时点的伏笔真相：提取时提示修正计划。
  const conflict = await releasedBook();
  const secret = conflict.threads[0].secret;
  replaceFormalManually(conflict, conflict.chapters[0], conflict.chapters[0].body + '真相是' + secret + '。');
  assert.throws(() => formalHandoffInput(conflict, conflict.chapters[0]), /伏笔揭示时点冲突.*修正计划/u);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, validateFormalPlan, validateReleasedPlan, releaseFormalPlan } from '../src/project/formal-production.js';
import { beginAppend, nextAppendBatch, appendInput, stageAppendBatch, validateAppendPlan, releaseAppendPlan } from '../src/project/formal-append.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { writeBody } from '../src/chapters/chapter-model.js';
import { finalizeFormal } from '../src/project/formal-writing.js';
import { parseBackup } from '../src/project-transfer/backup.js';

// 走真实批次序列：先卷、再段、最后章纲，模型用本地桩。
async function prepare(count) {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal' + count);
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  const kinds = [];
  let batch;
  while ((batch = nextFormalBatch(book))) {
    kinds.push(batch.kind);
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  return { book, kinds };
}

const finishTail = (book) => { const tail = book.chapters.at(-1); writeBody(tail, '尾章正文：潮门重开，失联船返港。'); finalizeFormal(book, tail); };

async function append(book, count) {
  beginAppend(book, count, '续篇：航标员的下落');
  const kinds = [];
  let batch;
  while ((batch = nextAppendBatch(book))) {
    kinds.push(batch.kind);
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, appendInput(book, batch), undefined, undefined, formalTransport));
    stageAppendBatch(book, batch, result);
  }
  return kinds;
}

test('准备批次先出卷再出段，卷覆盖全部章且段挂在卷下', async () => {
  const { book, kinds } = await prepare(60);
  assert.deepEqual(kinds.slice(0, 5), ['story', 'world', 'timeline', 'volumes', 'segments']);
  const plan = book.production.pendingPlan;
  assert.equal(plan.volumes.length, 2);
  assert.equal(plan.volumes[0].firstChapterId, book.chapters[0].id);
  assert.equal(plan.volumes.at(-1).lastChapterId, book.chapters.at(-1).id);
  assert.ok(plan.segments.every(segment => plan.volumes.some(volume => volume.id === segment.volumeId)));
  assert.ok(plan.segments.every(segment => segment.readerExpectation && segment.beats.quarter && segment.arc.length));
  assert.deepEqual(validateFormalPlan(book), []);
});

test('20 章档筹备为 1 卷 1 段 9 批，候选与应用结构同 60/80 档', async () => {
  const { book, kinds } = await prepare(20);
  assert.deepEqual(kinds, ['story', 'world', 'timeline', 'volumes', 'segments', 'outlines', 'outlines', 'outlines', 'outlines']);
  const plan = book.production.pendingPlan;
  assert.equal(book.chapters.length, 20);
  assert.equal(plan.volumes.length, 1);
  assert.deepEqual([plan.volumes[0].firstChapterId, plan.volumes[0].lastChapterId], [book.chapters[0].id, book.chapters[19].id]);
  assert.equal(plan.segments.length, 1);
  assert.equal(plan.segments[0].volumeId, plan.volumes[0].id);
  assert.equal(plan.outlines.length, 20);
  assert.equal(book.production.usedCalls, 9);
  assert.deepEqual(validateFormalPlan(book), []);
  releaseFormalPlan(book, JSON.stringify(plan));
  assert.equal(book.production.phase, 'ready');
  assert.equal(book.production.planVersion, 1);
  assert.ok(book.chapters.every(chapter => chapter.writingBrief && !chapter.body && chapter.planVersion === 1));
});

test('拦住：段越出卷区间，并指到段与卷', async () => {
  const { book } = await prepare(60);
  const plan = book.production.pendingPlan;
  plan.segments[0].lastChapterId = book.chapters[40].id;
  assert.ok(validateFormalPlan(book).some(error => /第 1 段「疑案开局」.*越出第 1 卷「潮门开局」/.test(error)));
});

test('拦住：卷未覆盖全部章，并指到具体章', async () => {
  const { book } = await prepare(60);
  book.production.pendingPlan.volumes.pop();
  assert.ok(validateFormalPlan(book).some(error => /卷未覆盖全部章：第 41 章/.test(error)));
});

test('拦住：每卷缺 1/4 落点，并指到卷', async () => {
  const { book } = await prepare(60);
  const plan = book.production.pendingPlan;
  for (const segment of plan.segments.filter(item => item.volumeId === plan.volumes[0].id)) delete segment.beats.quarter;
  assert.ok(validateFormalPlan(book).some(error => /第 1 卷「潮门开局」缺少 1\/4 落点/.test(error)));
});

test('拦住：每卷缺卷末高潮，并指到卷与章', async () => {
  const { book } = await prepare(60);
  const plan = book.production.pendingPlan;
  plan.segments.at(-1).beats.climax = book.chapters[40].id;
  assert.ok(validateFormalPlan(book).some(error => /第 2 卷「潮门收束」缺少卷末高潮落点（第 60 章）/.test(error)));
});

test('六类齐备才自动应用；已应用的无卷老计划仍可校验、导出导入与续篇段照旧', async () => {
  const { book } = await prepare(60);
  const p = book.production;
  delete p.pendingPlan.volumes;
  assert.deepEqual(validateFormalPlan(book), ['六类筹备内容尚未齐备。']);
  assert.throws(() => releaseFormalPlan(book, JSON.stringify(p.pendingPlan)), /六类筹备内容尚未齐备/);
  const { book: legacy } = await prepare(60);
  releaseFormalPlan(legacy, JSON.stringify(legacy.production.pendingPlan));
  delete legacy.production.plan.volumes;
  for (const segment of legacy.production.plan.segments) for (const key of ['volumeId', 'readerExpectation', 'openNow', 'holdNow', 'beats', 'arc']) delete segment[key];
  assert.deepEqual(validateReleasedPlan(legacy, legacy.production.plan), []);
  const restored = parseBackup(JSON.stringify(legacy)).projects[0];
  assert.equal(restored.production.plan.volumes, undefined);
  assert.ok(restored.production.plan.segments.every(segment => !('beats' in segment) && !('volumeId' in segment)));
  finishTail(legacy);
  assert.deepEqual((await append(legacy, 20)).slice(0, 1), ['segments']);
  assert.deepEqual(validateAppendPlan(legacy), []);
});

test('续篇段追加章节时先定卷，新段不越出卷边界', async () => {
  const { book } = await prepare(60);
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  finishTail(book);
  const p = book.production;
  assert.deepEqual((await append(book, 20)).slice(0, 2), ['volumes', 'segments']);
  const candidate = p.append;
  assert.equal(candidate.volumes.length, 1);
  assert.equal(candidate.volumes[0].firstChapterId, book.chapters[60].id);
  assert.equal(candidate.volumes[0].lastChapterId, book.chapters[79].id);
  assert.equal(candidate.segments[0].volumeId, candidate.volumes[0].id);
  assert.deepEqual(validateAppendPlan(book), []);
  releaseAppendPlan(book, JSON.stringify(candidate));
  assert.equal(p.plan.volumes.length, 3);
  assert.equal(p.plan.segments.at(-1).volumeId, p.plan.volumes[2].id);
  assert.deepEqual(validateReleasedPlan(book, p.plan), []);
});

test('导出导入往返保留卷与段上的期待、揭与不揭和情绪弧线', async () => {
  const { book } = await prepare(60);
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  const restored = parseBackup(JSON.stringify(book)).projects[0];
  assert.deepEqual(restored.production.plan.volumes, book.production.plan.volumes);
  const fields = ({ volumeId, readerExpectation, openNow, holdNow, beats, arc }) => ({ volumeId, readerExpectation, openNow, holdNow, beats, arc });
  assert.deepEqual(restored.production.plan.segments.map(fields), book.production.plan.segments.map(fields));
  assert.deepEqual(validateReleasedPlan(restored, restored.production.plan), []);
});

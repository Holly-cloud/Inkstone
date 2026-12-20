import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, releaseFormalPlan } from '../src/project/formal-production.js';
import { beginAppend, nextAppendBatch, appendInput, stageAppendBatch, validateAppendPlan, releaseAppendPlan, cancelAppend } from '../src/project/formal-append.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { writeBody } from '../src/chapters/chapter-model.js';
import { finalizeFormal } from '../src/project/formal-writing.js';
import { parseBackup } from '../src/project-transfer/backup.js';

async function prepared(count) {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal' + count);
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalBatch(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  releaseFormalPlan(book, JSON.stringify(p.pendingPlan));
  const tail = book.chapters.at(-1);
  writeBody(tail, '尾章正文：潮门重开，失联船返港。');
  finalizeFormal(book, tail);
  return book;
}

async function generate(book, count) {
  beginAppend(book, count, '续篇：航标员的下落');
  let batch;
  while ((batch = nextAppendBatch(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, appendInput(book, batch), undefined, undefined, formalTransport));
    book.production.usedCalls++;
    stageAppendBatch(book, batch, result);
  }
  return book;
}

test('追加 20 章作为续篇段：基线、候选、应用新计划版，旧正文与 ID 不变', async () => {
  const book = await prepared(80);
  const ids = book.chapters.map(chapter => chapter.id);
  const bodies = book.chapters.map(chapter => chapter.body);
  await generate(book, 20);
  const append = book.production.append;
  assert.equal(append.outlines.length, 20);
  assert.equal(append.segments.length, 1);
  assert.equal(append.status, 'review');
  assert.equal(append.baseline.openThreadIds.length, 1);
  assert.equal(append.baseline.relativeTime, 80);
  assert.deepEqual(validateAppendPlan(book), []);
  const version = releaseAppendPlan(book, JSON.stringify(append));
  const p = book.production;
  assert.equal(version, 2);
  assert.equal(p.append, null);
  assert.equal(p.targetCount, 100);
  assert.equal(p.planVersion, 2);
  assert.equal(p.plan.kind, 'append');
  assert.equal(p.plan.outlines.length, 100);
  assert.equal(p.plan.segments.length, 5);
  assert.deepEqual(book.chapters.slice(0, 80).map(chapter => chapter.id), ids);
  assert.deepEqual(book.chapters.slice(0, 80).map(chapter => chapter.body), bodies);
  assert.ok(book.chapters.slice(80).every(chapter => chapter.planVersion === 2 && chapter.planMeta && !chapter.body && chapter.state === '已规划'));
  assert.ok(book.chapters.slice(80).every(chapter => chapter.segmentId === p.plan.segments[4].id));
  assert.equal(book.threads[0].actualId, '');
  assert.equal(book.threads[0].status, '待埋设');
});

test('追加 1 章不新建续篇段；取消后旧计划与章节完全不变', async () => {
  const book = await prepared(60);
  const plan = JSON.stringify(book.production.plan);
  const ids = book.chapters.map(chapter => chapter.id);
  await generate(book, 1);
  assert.equal(book.production.append.segments.length, 0);
  assert.equal(book.production.append.outlines.length, 1);
  assert.equal(book.chapters.length, 61);
  assert.equal(book.production.targetCount, 61);
  assert.deepEqual(validateAppendPlan(book), []);
  cancelAppend(book);
  assert.equal(book.chapters.length, 60);
  assert.equal(book.production.targetCount, 60);
  assert.equal(book.production.append, null);
  assert.equal(JSON.stringify(book.production.plan), plan);
  assert.deepEqual(book.chapters.map(chapter => chapter.id), ids);
});

test('尾章版本变化让续篇基线失效，不能应用', async () => {
  const book = await prepared(60);
  await generate(book, 1);
  book.chapters[59].version++;
  assert.ok(validateAppendPlan(book).some(error => /基线失效/.test(error)));
  assert.throws(() => releaseAppendPlan(book, JSON.stringify(book.production.append)), /基线失效/);
  assert.equal(book.production.planVersion, 1);
});

test('已关闭伏笔不能重新作为续篇未揭晓计划', async () => {
  const book = await prepared(60);
  book.threads[0].status = '已回收';
  book.threads[0].actualId = book.chapters[59].id;
  await generate(book, 1);
  assert.ok(validateAppendPlan(book).some(error => /已关闭伏笔/.test(error)));
});

test('伏笔不得早于回收章在续篇中揭示', async () => {
  const book = await prepared(60);
  await generate(book, 20);
  const p = book.production;
  p.plan.timeline.threads[0].payoffId = book.chapters[79].id;
  book.threads[0].payoffId = book.chapters[79].id;
  p.append.segments[0].payoffIds = ['stamp'];
  p.append.outlines[0].beat += '航标员保留了另一半。';
  assert.ok(validateAppendPlan(book).some(error => /不得早于回收章揭示/.test(error)));
});

test('尚未应用的续篇候选可随作品备份往返，不丢章纲与基线', async () => {
  const book = await prepared(60);
  await generate(book, 20);
  const restored = parseBackup(JSON.stringify(book)).projects[0];
  assert.equal(restored.chapters.length, 80);
  assert.equal(restored.production.targetCount, 80);
  assert.equal(restored.production.append.outlines.length, 20);
  assert.equal(restored.production.append.segments.length, 1);
  assert.equal(restored.production.append.baseline.relativeTime, 60);
  assert.deepEqual(validateAppendPlan(restored), []);
  releaseAppendPlan(restored, JSON.stringify(restored.production.append));
  assert.equal(restored.production.planVersion, 2);
  assert.equal(restored.production.plan.outlines.length, 80);
});

test('尾章未通过审阅时不能开始追加', async () => {
  const book = await prepared(60);
  book.chapters[59].state = '写作中';
  assert.throws(() => beginAppend(book, 1), /尾章尚未通过审阅/);
});

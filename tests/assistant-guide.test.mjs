import test from 'node:test';
import assert from 'node:assert/strict';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, releaseFormalPlan } from '../src/project/formal-production.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { guideStep, announceGuide } from '../src/assistant/guide.js';

const live = { mode: 'live' };
const step = (book, model = live, options = { desktop: true }) => guideStep(book, model, options);

async function prepare() {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalBatch(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  return book;
}

test('空作品先说第一件：准备第一批故事主线', () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  const now = step(book);
  assert.equal(now.key, 'batch:story:');
  assert.match(now.text, /^现在先做：准备「故事主线」/);
  assert.match(now.text, /为什么先做它：/);
});

test('准备批次推进后建议随之变化', async () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  const batch = nextFormalBatch(book);
  const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
  p.pendingPlan[batch.kind] = result;
  const next = step(book);
  assert.equal(next.key, 'batch:world:');
  assert.match(next.text, /人物与世界设定/);
  assert.notEqual(next.text, '现在先做：准备「故事主线」。');
});

test('准备调用用完时不再催下一批', () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  book.production.usedCalls = book.production.callLimit = 3;
  const now = step(book);
  assert.equal(now.key, 'plan:limit');
  assert.match(now.text, /已经用完（3\/3）/);
});

test('准备内容齐备后提示自动应用，应用后转起稿第一章', async () => {
  const book = await prepare();
  assert.equal(step(book).key, 'plan:apply');
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  const now = step(book);
  assert.equal(now.key, 'write:' + book.chapters[0].id);
  assert.match(now.text, /可以开写第 1 章/);
});

test('旧待审稿不再转成审阅建议，重核标记仍优先于起稿', async () => {
  const book = await prepare();
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  book.chapters[0].pendingDraft = { id: 'draft-1' };
  const write = step(book);
  assert.equal(write.key, 'write:' + book.chapters[0].id);
  assert.doesNotMatch(write.text, /待审稿|通过审阅/);
  book.chapters[1].recheck = [{ key: '角色状态', reason: '角色状态对应正文已改版，需复核。', hard: true }];
  const recheck = step(book);
  assert.equal(recheck.key, 'recheck:' + book.chapters[1].id);
  assert.match(recheck.text, /先处理需重核的第 2 章（阻塞）/);
});

test('全书完成后只剩续篇或收尾', async () => {
  const book = await prepare();
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  for (const chapter of book.chapters) chapter.state = '已完成';
  const done = step(book);
  assert.equal(done.key, 'done');
  assert.match(done.text, /续篇/);
});

test('线路没通时先引导配置，而不是让作者去准备资料', () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  for (const mode of ['demo', 'invalid', 'unavailable']) {
    assert.equal(step(book, { mode }).key, 'model');
  }
  // 浏览器演示没有配置入口，不提示；模型检查中也不猜。
  assert.notEqual(step(book, { mode: 'demo' }, { desktop: false }).key, 'model');
  assert.equal(step(book, { mode: 'loading' }), null);
});

test('自由作品先说建章，再补基本内容', () => {
  const empty = { chapters: [], entries: [], relations: [], threads: [] };
  assert.equal(step(empty).key, 'manual:chapter');
  assert.match(step(empty).text, /点顶部「写作台」/);
  assert.doesNotMatch(step(empty).text, /「大纲」/);
  const book = { chapters: [{ id: 'a', title: '第一章', body: '', state: '已规划' }], entries: [] };
  const now = step(book);
  assert.equal(now.key, 'manual:prepare');
  assert.match(now.text, /先把基本内容补齐/);
  assert.match(now.text, /写作准备.*故事资料/);
});

test('同一状态只念一次，状态变了才更新', () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  const session = { messages: [] };
  const first = step(book);
  assert.match(announceGuide(session, first), /故事主线/);
  assert.equal(announceGuide(session, step(book)), '');
  book.production.pendingPlan = { story: {} };
  assert.match(announceGuide(session, step(book)), /人物与世界设定/);
  assert.equal(announceGuide(session, step(book)), '');
});

test('给建议不改变作品数据，只记一个步标记', () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  const before = JSON.stringify(book);
  const session = { messages: [] };
  announceGuide(session, step(book));
  announceGuide(session, step(book));
  assert.equal(JSON.stringify(book), before);
  assert.deepEqual(Object.keys(session), ['messages', 'guide']);
});

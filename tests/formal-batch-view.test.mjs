import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, formalBatchView, formalProgress } from '../src/project/formal-production.js';

const bookOf = (mode = 'formal60') => formalProject({ title: '批次视图', genre: '悬疑', premise: '选择与代价' }, mode);
const ranges = batches => batches.map(batch => [batch.start, batch.end, batch.state]);

test('批次视图按真实序列展开叙事段与章纲的批次范围', () => {
  const view = formalBatchView(bookOf());
  assert.deepEqual(view.stages.map(stage => stage.kind), ['story', 'world', 'timeline', 'volumes', 'segments', 'outlines']);
  assert.deepEqual(view.stages.map(stage => stage.label), ['故事骨架', '人物关系与世界规则', '时间线与伏笔', '分卷', '叙事段', '章纲与短简报']);
  assert.deepEqual(view.progress, { done: 0, remaining: 19, total: 19 });
  assert.equal(view.state, 'pending');
  assert.deepEqual(ranges(view.stages[4].batches), [[0, 20, 'pending'], [20, 40, 'pending'], [40, 60, 'pending']]);
  assert.deepEqual(ranges(view.stages[5].batches).slice(0, 2), [[0, 5, 'pending'], [5, 10, 'pending']]);
  assert.deepEqual(ranges(view.stages[5].batches).at(-1), [55, 60, 'pending']);

  const short = formalBatchView(bookOf('formal20'));
  assert.deepEqual(short.progress, { done: 0, remaining: 9, total: 9 });
  assert.deepEqual(short.stages[4].batches.map(batch => [batch.start, batch.end]), [[0, 20]]);
  assert.equal(short.stages[5].batches.length, 4);
  assert.deepEqual(ranges(short.stages[5].batches).at(-1), [15, 20, 'pending']);

  const wide = formalBatchView(bookOf('formal80'));
  assert.equal(wide.progress.total, 24);
  assert.equal(wide.stages[4].batches.length, 4);
  assert.equal(wide.stages[5].batches.length, 16);
  assert.deepEqual(ranges(wide.stages[4].batches).at(-1), [60, 80, 'pending']);
  assert.deepEqual(ranges(wide.stages[5].batches).at(-1), [75, 80, 'pending']);
});

test('进行中定位当前批，失败批带原因，旧候选跳过可选分卷', () => {
  const book = bookOf(), p = book.production;
  p.pendingPlan = { id: 'c', status: 'draft', basePlanVersion: 0, basis: formalBasis(book), story: {}, world: {}, timeline: {}, volumes: [{}], segmentDraft: [{ id: 's1' }] };
  p.attempt = { id: 'a', batch: { kind: 'segments', start: 20, end: 40 } };
  const running = formalBatchView(book, { running: true });
  assert.equal(running.state, 'running');
  assert.equal(running.stages[4].state, 'running');
  assert.deepEqual(ranges(running.stages[4].batches), [[0, 20, 'done'], [20, 40, 'running'], [40, 60, 'pending']]);
  assert.equal(running.progress.done, 5);
  assert.deepEqual(formalProgress(book), running.progress, '批次视图与 progress 计数一致');

  delete p.attempt;
  p.preparation = { state: 'failed', index: 6, total: 19, kind: 'segments', start: 20, end: 40, reason: '模型返回语义不合格。', at: '2026-01-01T00:00:00.000Z' };
  const failed = formalBatchView(book);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.stages[4].state, 'failed');
  assert.equal(failed.batches.find(batch => batch.start === 20 && batch.kind === 'segments').state, 'failed');
  assert.equal(failed.batches.find(batch => batch.start === 20 && batch.kind === 'segments').reason, '模型返回语义不合格。');
  assert.equal(failed.progress.done, 5);

  const legacy = bookOf();
  legacy.production.pendingPlan = { story: {}, world: {}, timeline: {}, segments: Array.from({ length: 3 }, () => ({})), outlines: Array.from({ length: 60 }, () => ({})) };
  const skipped = formalBatchView(legacy);
  assert.equal(skipped.state, 'done');
  assert.equal(skipped.stages[3].state, 'skipped');
  assert.deepEqual(ranges(skipped.stages[3].batches), [[undefined, undefined, 'skipped']]);
  assert.deepEqual(skipped.progress, { done: 19, remaining: 0, total: 19 });
  assert.deepEqual(formalProgress(legacy), skipped.progress);
});

test('已发布计划没有运行现场时也显示全部批次完成', () => {
  const book = bookOf(), p = book.production;
  p.phase = 'ready';
  p.plan = { story: {}, world: {}, timeline: {}, volumes: [{}], segments: Array.from({ length: 3 }, () => ({})), outlines: Array.from({ length: 60 }, () => ({})) };
  const view = formalBatchView(book);
  assert.equal(view.state, 'done');
  assert.equal(view.progress.done, 19);
  assert.ok(view.batches.every(batch => batch.state === 'done'));
  assert.ok(view.stages.every(stage => stage.state === 'done'));
});

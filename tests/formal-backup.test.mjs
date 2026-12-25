import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, validateFormalPlan, releaseFormalPlan } from '../src/project/formal-production.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { mergeBackup, parseBackup } from '../src/project-transfer/backup.js';

async function completeCandidate(book) {
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalBatch(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  return book;
}

const restore = book => parseBackup(JSON.stringify(book));
const release = book => releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
const prepared = () => completeCandidate(formalProject({ title: '完整备份', genre: '悬疑', premise: '选择的代价' }, 'formal60'));

test('已应用计划与章节资料完整往返，拒绝畸形已应用计划', async () => {
  const book = await prepared();
  release(book);
  const restored = restore(book).projects[0];
  assert.deepEqual(restored.production, book.production);
  const planFields = ({ beat, writingBrief, planMeta, segmentId, planVersion }) => ({ beat, writingBrief, planMeta, segmentId, planVersion });
  assert.deepEqual(restored.chapters.map(planFields), book.chapters.map(planFields));
  assert.equal(restored.threads[0].closureIntent, 'close');
  book.production.plan.outlines.pop();
  assert.throws(() => restore(book), /已应用计划结构/);
});

test('新鲜候选随归一化和冲突副本重映射，重复导入跳过，批次授权不导入', async () => {
  const book = await prepared();
  book.entries.push({ id: 'old-person', group: '人物', name: '旧资料', description: '验证补默认标签' });
  book.production.pendingPlan.basis = formalBasis(book);
  book.production.attempt = { id: 'must-not-import' };
  const backup = restore(book);
  const existing = structuredClone(book);
  existing.title = '同 ID 的原作品';
  const merged = mergeBackup({ projects: [existing] }, backup, () => 'copy');
  assert.equal(merged.copied, 1);
  const copy = merged.db.projects.at(-1);
  assert.equal(copy.production.attempt, undefined);
  assert.equal(copy.production.pendingPlan.outlines.length, 60);
  assert.deepEqual(validateFormalPlan(copy), []);
  assert.equal(mergeBackup(merged.db, backup).skipped, 1);
  release(copy);
  assert.equal(copy.production.phase, 'ready');
});

test('完整但过期的候选只因基准版本或依据变化而被拒', async () => {
  const book = await prepared();
  for (const mutate of [b => { b.premise += '（作者修改）'; }, b => { b.production.pendingPlan.basePlanVersion++; }]) {
    const stale = structuredClone(book);
    mutate(stale);
    const copy = mergeBackup({ projects: [book] }, restore(stale), () => 'stale-copy').db.projects.at(-1);
    assert.deepEqual({ ...copy.production.pendingPlan, basis: stale.production.pendingPlan.basis }, stale.production.pendingPlan);
    assert.deepEqual(validateFormalPlan(copy), ['候选依据已变化，请重新生成后再应用。']);
    assert.throws(() => release(copy), /请重新生成后再应用/);
  }
});

test('试用生产仍按旧备份行为忽略', () => {
  const book = formalProject({ title: '试用备份' }, 'formal60');
  book.production = { mode: 'trial20', targetCount: 20 };
  assert.equal('production' in restore(book).projects[0], false);
});

test('旧备份里的待作者审阅批次原因在导入时清掉并推进游标', async () => {
  const book = await prepared();
  release(book);
  const chapter = book.chapters[0];
  Object.assign(chapter, { body: '已完成正文。', state: '已完成', version: 1 });
  book.production.writingBatch = { id: 'legacy-review-batch', planVersion: book.production.planVersion, chapterIds: [chapter.id, book.chapters[1].id],
    cursor: 0, state: 'paused', usedCalls: 5, callLimit: 90, chapterUsed: 0, perChapterLimit: 6, parts: [], rewrite: false,
    reason: '待作者审阅：「第一章」的正文候选已生成，请通过审阅、微调或退回后再继续。' };
  const restored = restore(book).projects[0];
  assert.equal(restored.production.writingBatch.cursor, 1);
  assert.equal(restored.production.writingBatch.state, 'paused');
  assert.equal(restored.production.writingBatch.reason, undefined);
  assert.equal(restored.production.writingBatch.failureCode, undefined);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, nextFormalRequest, validateSegmentRequest, validateBatch, formalInput, formalTask, validateFormalPlan, releaseFormalPlan, formalCanDraft, formalPreparationCalls, formalCallLimits, formalProgress } from '../src/project/formal-production.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';

async function prepare(count) {
  const book = formalProject({title:'潮门',genre:'悬疑',premise:'选择与代价'}, 'formal'+count);
  assert.equal(formalCanDraft(book),false);
  assert.throws(()=>releaseFormalPlan(book,JSON.stringify(null)),/尚未生成/);
  const p = book.production;
  const c = p.pendingPlan = {id:'candidate',status:'draft',basePlanVersion:0,basis:formalBasis(book)};
  let batch;
  while ((batch=nextFormalRequest(book))) {
    const {result} = JSON.parse(await runModel({mode:'live',model:'stub'},formalTask,formalInput(book,batch),undefined,undefined,formalTransport));
    p.usedCalls++;
    if (batch.kind === 'segments') {
      assert.deepEqual(validateSegmentRequest(book, batch, result), []);
      (c.segmentDraft ??= []).push(...result);
      if (batch.end !== count) continue;
      assert.deepEqual(validateBatch(book, 'segments', c.segmentDraft), []);
      c.segments = c.segmentDraft;
      delete c.segmentDraft;
    } else c[batch.kind] = batch.kind==='outlines' ? [...(c.outlines??[]),...result] : result;
  }
  c.status='review';
  return book;
}
test('资料未编辑时请求不变；修改后同 ID 的候选旧值不再进入输入', () => {
  const book = formalProject({ title: '当前资料' });
  const entry = { id: 'lead', group: '人物', name: '许灯', description: '原设定' };
  const world = { entries: [entry], relations: [] };
  book.production.plan = { world };
  book.production.pendingPlan = { world: structuredClone(world) };
  book.entries = [{ ...entry, label: '', character: { anchor: '', voice: '', arc: '' } }];
  const batch = { kind: 'timeline' };
  const original = formalInput(book, batch);
  assert.deepEqual(original.world, world);
  assert.equal(Object.hasOwn(original, 'worldIncludesLibraryEdits'), false);
  assert.equal(formalInput(book, { kind: 'segments', start: 0, end: 20 }).world, undefined);
  book.entries[0].description = '当前设定';
  for (const request of [batch, { kind: 'story' }, { kind: 'world' }, { kind: 'segments', start: 0, end: 20 }]) {
    const input = formalInput(book, request);
    assert.equal(input.world.entries.length, 1);
    assert.equal(input.world.entries[0].description, '当前设定');
  }
  assert.equal(book.production.pendingPlan.world.entries[0].description, '原设定');
  assert.equal(book.production.plan.world.entries[0].description, '原设定');
});

test('非正式档没有准备批次',()=>{assert.equal(formalPreparationCalls('manual'),0);});
for (const count of [60,80]) test('正式 '+count+' 章：批次候选至放行',async()=>{
  const book=await prepare(count), p=book.production, c=p.pendingPlan;
  assert.equal(c.segments.length,count/20);
  assert.equal(p.usedCalls,4+count/20+count/5);
  // 弹窗里「大约需要几次」必须等于真实批次次数，不是另估。
  assert.equal(formalPreparationCalls('formal'+count),p.usedCalls);
  assert.ok(formalPreparationCalls('formal'+count) <= formalCallLimits['formal'+count]);
  assert.ok(book.chapters.every(ch=>!ch.beat&&!ch.body));
  assert.deepEqual(book.entries,[]);
  assert.deepEqual(validateFormalPlan(book),[]);
  const fingerprint=JSON.stringify(c);
  releaseFormalPlan(book,fingerprint);
  assert.equal(p.phase,'ready'); assert.equal(p.planVersion,1); assert.equal(formalCanDraft(book),true);
  assert.ok(book.chapters.every(ch=>ch.writingBrief&&!ch.body&&ch.planVersion===1));
  assert.throws(()=>releaseFormalPlan(book,fingerprint),/候选已变化/);
});
for (const [name,mutate,pattern] of [
  ['缺角色',c=>delete c.outlines[0].actions[0].actorId,/缺少有效角色/],
  ['时间冲突',c=>c.outlines[2].day=1,/章纲时间冲突/],
  ['越界引用',c=>c.outlines[0].referenceIds=['other-book'],/引用越界/],
  ['伏笔早收',c=>{c.timeline.threads[0].setupId=c.outlines[1].id;c.timeline.threads[0].payoffId=c.outlines[0].id;},/回收早于埋设/],
  ['一章一纲',c=>c.outlines.pop(),/一章一纲/],
  ['不明确留白',c=>delete c.story.looseEnds[0].intent,/留白/],
]) test('拦截：'+name,async()=>{
  const book=await prepare(60), c=book.production.pendingPlan, old=JSON.stringify(c);
  mutate(c);
  assert.throws(()=>releaseFormalPlan(book,old),/候选已变化/);
  assert.throws(()=>releaseFormalPlan(book,JSON.stringify(c)),pattern);
  assert.notEqual(book.production.phase,'ready');
});
test('已完成批次数沿真实批次序列数，放行时清掉停止现场', async () => {
  const book = await prepare(60);
  assert.deepEqual(formalProgress(book), { done: 17, remaining: 0, total: 17 });
  book.production.preparation = { state: 'failed', index: 9, total: 17, kind: 'outlines', start: 40, end: 45, reason: '模型没有返回完整批次。', at: '2026-01-01T00:00:00.000Z' };
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  assert.equal(book.production.preparation, undefined);
  // 半程候选只数真正完成的批次：卷是被 gap 掉的上一层，有段就不再回头补卷。
  const partial = formalProject({ title: '半程', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  const c = partial.production.pendingPlan = { id: 'c', status: 'draft', basePlanVersion: 0, basis: formalBasis(partial), story: {}, world: {}, timeline: {} };
  assert.deepEqual(formalProgress(partial), { done: 3, remaining: 14, total: 17 });
  // 旧候选已有段就不再补卷：分卷按已过算，第 n/17 在整条链上不跳号。
  c.segments = [{ id: 's' }];
  c.outlines = Array.from({ length: 5 }, () => ({}));
  assert.deepEqual(formalProgress(partial), { done: 6, remaining: 11, total: 17 });
  c.outlines = Array.from({ length: 10 }, () => ({}));
  assert.deepEqual(formalProgress(partial), { done: 7, remaining: 10, total: 17 });
});
test('作品依据变更后旧候选不可发布',async()=>{
  const book=await prepare(60); book.premise='作者改了创作意图';
  assert.throws(()=>releaseFormalPlan(book,JSON.stringify(book.production.pendingPlan)),/旧候选不可发布/);
});


test('正式正文：同值交接、软重核、硬阻塞及整批采纳锁', async () => {
  const { formalWritingInput, stageFormalDraft, finalizeFormal, outgoingHandoffs, adoptFormal, canAdoptFormal, rollbackFormal, refreshWritingChecks } = await import('../src/project/formal-writing.js');
  const book = await prepare(60);
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  const [up, hard, soft, protectedChapter] = book.chapters;
  const batch = { id:'batch', planVersion:1, parts:[] };
  const input = formalWritingInput(book, hard, batch);
  assert.ok(input['计划假设，未确认实现'].length);
  assert.ok(input.inputs.every(row => row.source === 'plan'));
  up.pendingDraft = stageFormalDraft(book,up,batch,'作者可核对的证据。'.repeat(60),[]);
  hard.pendingDraft = stageFormalDraft(book,hard,batch,'她继续调查。',input.inputs);
  const candidates = [up,hard];
  const old = JSON.stringify(candidates.map(chapter => chapter.pendingDraft));
  hard.pendingDraft = { ...hard.pendingDraft, id:'new-version' };
  assert.throws(() => adoptFormal(book,candidates,old), /候选已变化/);
  assert.ok(candidates.every(chapter => !chapter.body));
  adoptFormal(book,candidates,JSON.stringify(candidates.map(chapter => chapter.pendingDraft)));
  assert.ok(candidates.every(chapter => chapter.state === '写作中'));
  const firstRows = outgoingHandoffs(book,up);
  const verifyRows = different => firstRows.map(row => ({key:row.key, value:different && row.hard ? '没有找到凭证' : row.value, status:different && row.hard ? 'different' : 'same', quote:'作者可核对的证据。'}));
  finalizeFormal(book,up,verifyRows(false));
  assert.equal(hard.recheck,undefined);
  assert.equal(formalWritingInput(book,hard,batch).inputs.find(row => row.hard).source,'confirmed');
  assert.ok(book.threads.every(row => !row.actualId));
  assert.equal(book.facts,undefined);
  soft.writingInputs = [{key:'章尾片段',chapterId:up.id,source:'tail',revision:up.version,hard:false,value:up.body.slice(-600)}];
  protectedChapter.writingInputs = input.inputs;
  protectedChapter.body = '已定稿的正文'; protectedChapter.state = '已完成';
  up.state = '写作中'; up.version++;
  refreshWritingChecks(book);
  assert.equal(soft.recheck[0].hard,false);
  finalizeFormal(book,up,verifyRows(true));
  assert.equal(hard.recheck.some(row => row.hard),true);
  assert.equal(protectedChapter.body,'已定稿的正文');
  assert.equal(protectedChapter.state,'已完成');
  assert.throws(() => finalizeFormal(book,hard,[]),/硬冲突/);
  assert.throws(() => formalWritingInput(book,hard,batch),/交接冲突/);
  hard.pendingDraft = stageFormalDraft(book,hard,batch,'候选原样保留。',input.inputs);
  assert.equal(canAdoptFormal(book,hard),false);
  delete hard.pendingDraft;
  rollbackFormal(book,hard);
  assert.equal(hard.body,'');
  assert.equal(hard.history[0].body,'她继续调查。');
  assert.equal(up.state,'已完成');
});

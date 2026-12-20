import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, nextFormalRequest, inspectFormalReply, validateSegmentRequest, validateBatch, formalInput, formalTask, validateFormalPlan, releaseFormalPlan, formalCanDraft, formalPreparationCalls, formalCallLimits, formalProgress } from '../src/project/formal-production.js';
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


for (const kind of ['world', 'timeline', 'segments']) test('筹备定位诊断：' + kind, async () => {
  const book = await prepare(60), plan = book.production.pendingPlan;
  const foreign = '12345678-aaaa-4321-bbbb-1234567890ab';
  const [first, second] = book.chapters;
  const title = '旧台图上的后院库房';
  const original = structuredClone(plan[kind]);
  delete plan[kind];
  if (kind === 'world') delete plan.outlines;
  if (kind === 'timeline') {
    original.threads = Array.from({ length: 6 }, (_, i) => ({ ...original.threads[0], title, id: 'thread-' + i }));
  }
  const batch = nextFormalRequest(book);
  const inspect = result => inspectFormalReply(book, batch, JSON.stringify({ result }));
  const valid = kind === 'segments' ? original.slice(0, 1) : original;
  assert.deepEqual(inspect(valid).errors, []);
  const cases = kind === 'world' ? [
    [r => Object.assign(r.relations[0], { from: foreign, to: foreign }), [/第 1 条人物关系「共同值守」的起点.*字段：from/u, /第 1 条人物关系「共同值守」的终点.*字段：to/u]],
    [r => r.relations[0].to = r.relations[0].from, [/第 1 条人物关系「共同值守」.*不同人物.*from\/to/u]],
  ] : kind === 'timeline' ? [
    [r => r.threads[5].setupId = foreign, [/第 6 条伏笔「旧台图上的后院库房」的埋设章节不在本书章序内.*setupId/u]],
    [r => r.threads[5].payoffId = foreign, [/第 6 条伏笔「旧台图上的后院库房」的回收章节不在本书章序内.*payoffId/u]],
    [r => delete r.threads[5].payoffId, [/第 6 条伏笔「旧台图上的后院库房」.*本书回收.*必须填写有效回收章节.*payoffId/u]],
    [r => r.threads[5].closureIntent = 'carry', [/第 6 条伏笔「旧台图上的后院库房」.*留待续篇.*必须留空.*payoffId/u]],
    [r => r.threads[5].closureIntent = 'other', [/第 6 条伏笔「旧台图上的后院库房」.*close.*carry.*closureIntent/u]],
    [r => Object.assign(r.threads[5], { setupId: second.id, payoffId: first.id }), [/第 6 条伏笔「旧台图上的后院库房」.*回收早于埋设.*payoffId/u]],
    [r => Object.assign(r.threads[5], { id: r.threads[0].id, clue: '', secret: '' }), [/第 6 条伏笔「旧台图上的后院库房」.*唯一.*字段：id/u, /第 6 条伏笔「旧台图上的后院库房」.*线索.*clue/u, /第 6 条伏笔「旧台图上的后院库房」.*真相.*secret/u]],
    [r => delete r.threads[5].title, [/第 6 条伏笔的标题不能为空.*title/u]],
    [r => Object.assign(r.threads[5], { title: foreign, setupId: foreign }), [/第 6 条伏笔的埋设章节不在本书章序内.*setupId/u]],
    [r => Object.assign(r.events[0], { chapterId: foreign, day: 0, subjectIds: [foreign] }), [/第 1 条时间线事件「发现半枚印章」.*章节.*chapterId/u, /第 1 条时间线事件「发现半枚印章」.*日序.*events.day/u, /第 1 条时间线事件「发现半枚印章」.*人物引用.*subjectIds\[0\]/u]],
    [r => r.events.reverse(), [/第 2 条时间线事件「发现半枚印章」.*章节不得早于.*chapterId/u, /第 2 条时间线事件「发现半枚印章」.*日序不得早于.*events.day/u]],
  ] : [
    [r => Object.assign(r[0].beats, { midpoint: foreign, quarter: foreign }), [/第 1 段「疑案开局」的中点落点不在本段章节内.*beats.midpoint/u, /第 1 段「疑案开局」的1\/4落点不在本段章节内.*beats.quarter/u]],
    [r => { r[0].setupIds = [book.chapters[0].id]; }, [/第 1 段「疑案开局」的须准确列出本段相应的伏笔 ID.*字段：setupIds/u]],
    [r => { r[0].payoffIds = [book.chapters[0].id]; }, [/第 1 段「疑案开局」的须准确列出本段相应的伏笔 ID.*字段：payoffIds/u]],
  ];
  for (const [mutate, patterns] of cases) {
    const bad = structuredClone(valid);
    mutate(bad);
    const reply = inspect(bad);
    assert.equal(reply.failureCode, 'structure');
    assert.equal(reply.result, undefined);
    book.production.attempt = { errors: reply.errors };
    for (const pattern of patterns) {
      assert.match(reply.detail, pattern);
      assert.ok(formalInput(book, batch).errors.some(error => pattern.test(error)), pattern.source);
    }
    assert.doesNotMatch([reply.detail, reply.authorDetail, ...reply.errors].join(' '), /[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/iu);
  }
  if (kind === 'timeline') {
    const carry = structuredClone(valid);
    Object.assign(carry.threads[5], { closureIntent: 'carry', payoffId: '' });
    assert.deepEqual(inspect(carry).errors, []);
  }
  if (kind === 'segments') {
    original[0].lastChapterId = book.chapters[20].id;
    original[0].beats.midpoint = foreign;
    original[0].arc[0].chapterId = foreign;
    const errors = validateBatch(book, kind, original, false).join(' ');
    assert.match(errors, /第 1 段「疑案开局」.*范围不得超过连续 20 章.*范围与其他按剧情分段重叠/u);
    assert.match(errors, /第 1 段「疑案开局」.*中点落点.*beats.midpoint/u);
    assert.match(errors, /第 1 段「疑案开局」.*情绪弧线落点.*arc\[0\].chapterId/u);
    assert.ok(!errors.includes(foreign));
  }
});

test('非正式档没有准备批次',()=>{assert.equal(formalPreparationCalls('manual'),0);});
for (const count of [20,60,80]) test('正式 '+count+' 章：批次候选至自动应用',async()=>{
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
  ['时间冲突',c=>c.outlines[2].day=1,/每章写作安排时间冲突/],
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
test('已完成批次数沿真实批次序列数，应用时清掉停止现场', async () => {
  const book = await prepare(60);
  assert.deepEqual(formalProgress(book), { done: 19, remaining: 0, total: 19 });
  book.production.preparation = { state: 'failed', index: 9, total: 19, kind: 'outlines', start: 40, end: 45, reason: '模型没有返回完整批次。', at: '2026-01-01T00:00:00.000Z' };
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  assert.equal(book.production.preparation, undefined);
  // 半程候选只数真正完成的批次：卷是被 gap 掉的上一层，有段就不再回头补卷。
  const partial = formalProject({ title: '半程', genre: '悬疑', premise: '选择与代价' }, 'formal60');
  const c = partial.production.pendingPlan = { id: 'c', status: 'draft', basePlanVersion: 0, basis: formalBasis(partial), story: {}, world: {}, timeline: {} };
  assert.deepEqual(formalProgress(partial), { done: 3, remaining: 16, total: 19 });
  // 旧候选已有段就不再补卷：分卷按已过算，第 n/19 在整条链上不跳号。
  c.segments = [{ id: 's' }];
  c.outlines = Array.from({ length: 5 }, () => ({}));
  assert.deepEqual(formalProgress(partial), { done: 8, remaining: 11, total: 19 });
  c.outlines = Array.from({ length: 10 }, () => ({}));
  assert.deepEqual(formalProgress(partial), { done: 9, remaining: 10, total: 19 });
});
test('作品依据变更后旧候选不可应用',async()=>{
  const book=await prepare(60); book.premise='作者改了创作意图';
  assert.throws(()=>releaseFormalPlan(book,JSON.stringify(book.production.pendingPlan)),/请重新生成后再应用/);
});


test('正式正文：候选通过校验、同值交接、软重核、硬阻塞与候选过期', async () => {
  const { formalWritingInput, stageFormalDraft, finalizeFormal, outgoingHandoffs, approveFormalChapter, canApproveFormal, formalDraftStale, refreshWritingChecks } = await import('../src/project/formal-writing.js');
  const book = await prepare(60);
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  const [up, hard, soft, protectedChapter] = book.chapters;
  const batch = { id: 'batch', planVersion: 1, parts: [] };
  const input = formalWritingInput(book, hard, batch);
  assert.ok(input['计划假设，未确认实现'].length);
  assert.ok(input.inputs.every(row => row.source === 'plan'));
  const upBody = '作者可核对的证据。'.repeat(60);
  up.pendingDraft = stageFormalDraft(book, up, batch, upBody, []);
  hard.pendingDraft = stageFormalDraft(book, hard, batch, '她继续调查。', input.inputs);
  const upDraftId = up.pendingDraft.id;
  assert.equal(canApproveFormal(book, up), true);
  assert.throws(() => approveFormalChapter(book, up, { handoffs: [], facts: [] }, { expectedDraftId: 'other' }), /待审稿已变化/);
  assert.equal(up.body, '');
  const rows = outgoingHandoffs(book, up).map(row => ({ key: row.key, status: 'same', value: row.value, quote: '作者可核对的证据。' }));
  approveFormalChapter(book, up, { handoffs: rows, facts: [{ kind: '物品', claim: '她找到了证据。', quote: '作者可核对的证据。' }] }, { expectedDraftId: upDraftId });
  assert.equal(up.state, '已完成');
  assert.equal(up.body, upBody);
  assert.ok(up.confirmedHandoff.rows.every(row => row.status === 'same'));
  assert.equal(book.facts.length, 1);
  assert.equal(formalDraftStale(book, hard), true, '上游通过审阅后下游旧候选过期');
  assert.equal(canApproveFormal(book, hard), false);
  hard.pendingDraft = stageFormalDraft(book, hard, batch, '她继续调查。', formalWritingInput(book, hard, batch).inputs);
  assert.equal(canApproveFormal(book, hard), true);
  assert.equal(formalWritingInput(book, hard, batch).inputs.find(row => row.hard).source, 'confirmed');

  soft.writingInputs = [{ key: '章尾片段', chapterId: up.id, source: 'tail', revision: up.version, hard: false, value: '旧的章尾片段' }];
  protectedChapter.writingInputs = input.inputs;
  protectedChapter.body = '已通过审阅的正文';
  protectedChapter.state = '已完成';
  refreshWritingChecks(book);
  assert.equal(soft.recheck?.[0]?.hard, false);

  hard.writingInputs = formalWritingInput(book, hard, batch).inputs;
  const hardKeys = new Set(outgoingHandoffs(book, up).filter(row => row.hard).map(row => row.key));
  up.confirmedHandoff = { ...up.confirmedHandoff, rows: up.confirmedHandoff.rows.map(row => hardKeys.has(row.key) ? { ...row, status: 'different', value: '没有找到证据', quote: '作者可核对的证据。' } : row) };
  refreshWritingChecks(book);
  assert.equal(hard.recheck.some(row => row.hard), true);
  assert.equal(protectedChapter.body, '已通过审阅的正文');
  assert.equal(protectedChapter.state, '已完成');
  assert.throws(() => finalizeFormal(book, hard), /硬冲突/);
  assert.throws(() => formalWritingInput(book, hard, batch), /交接冲突/);
});

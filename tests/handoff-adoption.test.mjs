import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { adoptHandoffActual, adoptedHandoffs, formalWritingInput, pruneHandoffDecisions, refreshPausedConflict, refreshWritingChecks, replaceFormalManually, writingHandoffConflict } from '../src/project/formal-writing.js';
import { runFormalWriting } from '../src/project/formal-writing-queue.js';

const ACTUAL = '旧纹显出双环；老坊主改口称伪造。';
const QUOTE = '旧纹在灯下显出双环。老坊主改口称新描伪造。';

function fixture() {
  const chapters = ['c0', 'c1', 'c2'].map((id, i) => ({ ...makeChapter('章节'), id, title: ['旧纹现形', '源流断点', '后一章'][i], goal: 1000, planVersion: 1 }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
  })) };
  const book = { id: 'book', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], production: { phase: 'ready', planVersion: 1, plan } };
  return { book, chapters };
}

function conflictBook() {
  const { book, chapters: [a, b, c] } = fixture();
  a.body = QUOTE;
  a.version = 1;
  a.state = '已完成';
  a.confirmedHandoff = { revision: 1, rows: [{ key: a.id + ':章尾预定结果', status: 'different', value: ACTUAL, quote: QUOTE }] };
  return { book, a, b, c };
}

const batchOf = (chapterIds) => ({ id: 'batch', planVersion: 1, chapterIds, cursor: 0, state: 'running', usedCalls: 0, chapterUsed: 0, parts: [], rewrite: false, callLimit: 10, perChapterLimit: 10 });

test('硬性交接冲突带出类别、来源章、计划值、正文实际与原句，并可采信实际', () => {
  const { book, a, b } = conflictBook();
  assert.throws(() => formalWritingInput(book, b, { planVersion: 1, parts: [] }), (error) => {
    assert.equal(error.failureCode, 'author-review');
    assert.equal(error.authorDetail, error.message);
    assert.match(error.message, /必需交接冲突：章尾预定结果/);
    assert.match(error.authorDetail, /第 1 章 · 旧纹现形/);
    assert.match(error.authorDetail, /计划值：找到证据/);
    assert.match(error.authorDetail, /正文实际：/);
    assert.ok(error.authorDetail.includes(ACTUAL));
    assert.ok(error.authorDetail.includes('正文原句：「' + QUOTE + '」'));
    const conflict = error.handoffConflict;
    assert.equal(conflict.kind, 'handoff');
    assert.equal(conflict.reason, 'actual-differs');
    assert.equal(conflict.category, '章尾预定结果');
    assert.equal(conflict.key, a.id + ':章尾预定结果');
    assert.equal(conflict.sourceChapterId, a.id);
    assert.equal(conflict.sourceChapterVersion, 1);
    assert.equal(conflict.handoffRevision, 1);
    assert.equal(conflict.plannedValue, '找到证据');
    assert.equal(conflict.actualValue, ACTUAL);
    assert.equal(conflict.quote, QUOTE);
    assert.equal(conflict.canAdopt, true);
    return true;
  });
  const conflict = writingHandoffConflict(book, b, { planVersion: 1, parts: [] });
  assert.equal(conflict?.key, a.id + ':章尾预定结果');
});

test('队列暂停保留交接冲突详情，不吞掉 authorDetail/conflict，且不发起调用', async () => {
  const { book, a, b } = conflictBook();
  const batch = batchOf([b.id]);
  book.production.writingBatch = batch;
  let generated = 0;
  let saved = null;
  await runFormalWriting(book, batch, {
    save: async () => { saved = structuredClone(book); },
    generate: async () => { generated += 1; return { text: '本段不应被生成。' }; },
    extract: async () => ({ handoffs: [], facts: [] }),
  });
  assert.equal(generated, 0);
  assert.equal(batch.usedCalls, 0);
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'author-review');
  assert.match(batch.reason, /章尾预定结果/);
  assert.match(batch.reason, /计划值：找到证据/);
  assert.ok(batch.reason.includes(ACTUAL));
  assert.ok(batch.reason.includes(QUOTE));
  assert.equal(batch.authorDetail, batch.conflict.message);
  assert.equal(batch.conflict.sourceChapterId, a.id);
  assert.equal(batch.conflict.canAdopt, true);
  assert.equal(saved.production.writingBatch.conflict.key, a.id + ':章尾预定结果');
});

test('旧版暂停状态只有通用原因时，按当前章节补回冲突详情与说明', () => {
  const { book, a, b } = conflictBook();
  const batch = batchOf([b.id]);
  batch.state = 'paused';
  batch.failureCode = 'author-review';
  batch.reason = '发现需要你裁决的冲突。 此前已保存的章节和检查点仍在。 请先处理冲突，再决定是否继续。';
  book.production.writingBatch = batch;
  const conflict = refreshPausedConflict(book);
  assert.equal(conflict.sourceChapterId, a.id);
  assert.equal(batch.conflict.key, a.id + ':章尾预定结果');
  assert.match(batch.reason, /章尾预定结果/);
  assert.match(batch.reason, /正文实际：旧纹显出双环/u);
  assert.equal(batch.authorDetail, conflict.message);
  assert.equal(refreshPausedConflict(book).key, a.id + ':章尾预定结果', '重算幂等');
});

test('作者采信正文实际后下游使用实际值作已确认输入；不改计划、不改来源章正文', () => {
  const { book, a, b } = conflictBook();
  const planBefore = JSON.stringify(book.production.plan);
  const bodyBefore = a.body, versionBefore = a.version;
  const decision = adoptHandoffActual(book, a.id, a.id + ':章尾预定结果', { revision: a.version, handoffRevision: a.version, consumerId: b.id });
  assert.equal(decision.decision, 'adopt-actual');
  assert.equal(decision.chapterId, a.id);
  assert.equal(decision.key, a.id + ':章尾预定结果');
  assert.equal(decision.revision, 1);
  assert.equal(decision.handoffRevision, 1);
  assert.equal(decision.value, ACTUAL);
  assert.equal(decision.quote, QUOTE);
  assert.ok(Number.isFinite(Date.parse(decision.decidedAt)));
  assert.deepEqual(a.handoffDecisions, [decision]);

  const input = formalWritingInput(book, b, { planVersion: 1, parts: [] });
  const row = input.inputs.find(item => item.key === a.id + ':章尾预定结果');
  assert.deepEqual(row, { key: a.id + ':章尾预定结果', chapterId: a.id, hard: true, day: 1, povIds: ['lead'], value: ACTUAL, source: 'confirmed', revision: 1 });
  assert.ok(!input['计划假设，未确认实现'].some(item => item.key === row.key));
  assert.equal(JSON.stringify(book.production.plan), planBefore, '已应用计划不变');
  assert.equal(a.body, bodyBefore, '来源章正文不变');
  assert.equal(a.version, versionBefore);
  assert.equal(writingHandoffConflict(book, b, { planVersion: 1, parts: [] }), null);

  const adopted = adoptedHandoffs(book, b);
  assert.equal(adopted.length, 1);
  assert.equal(adopted[0].category, '章尾预定结果');
  assert.match(adopted[0].sourceChapterLabel, /第 1 章/);

  refreshWritingChecks(book);
  assert.equal(a.handoffDecisions.length, 1, '仍与当前确认交接对应，保留裁决');
  b.body = '下一章正文。';
  b.state = '已完成';
  b.writingInputs = input.inputs;
  refreshWritingChecks(book);
  assert.ok(!(b.recheck ?? []).some(item => item.hard), '消费章引用实际值不再报硬冲突');
});

test('确认交接或重新提取变化后裁决失效并清理，冲突重新阻断', () => {
  const { book, a, b } = conflictBook();
  adoptHandoffActual(book, a.id, a.id + ':章尾预定结果', { revision: a.version, handoffRevision: a.version });
  a.confirmedHandoff.rows[0].value = '重新提取的另一结果。';
  refreshWritingChecks(book);
  assert.equal(a.handoffDecisions, undefined, '交接值变化后清掉旧裁决');
  assert.throws(() => formalWritingInput(book, b, { planVersion: 1, parts: [] }), (error) => {
    assert.equal(error.failureCode, 'author-review');
    assert.equal(error.handoffConflict.actualValue, '重新提取的另一结果。');
    assert.equal(error.handoffConflict.canAdopt, true);
    return true;
  });
  assert.equal(adoptedHandoffs(book, b).length, 0);
});

test('来源章改稿或版本变化后裁决失效并清理，引用它的下游标硬重核', () => {
  const { book, a, b } = conflictBook();
  const input = (() => { adoptHandoffActual(book, a.id, a.id + ':章尾预定结果', { revision: a.version, handoffRevision: a.version }); return formalWritingInput(book, b, { planVersion: 1, parts: [] }); })();
  b.body = '下一章正文。';
  b.state = '已完成';
  b.writingInputs = input.inputs;
  refreshWritingChecks(book);
  assert.equal(a.handoffDecisions.length, 1);
  replaceFormalManually(book, a, a.body + '补写一句。');
  assert.notEqual(a.version, 1);
  assert.equal(a.handoffDecisions, undefined, '改稿后旧裁决不再适用');
  assert.equal(adoptedHandoffs(book, b).length, 0);
  assert.ok((b.recheck ?? []).some(item => item.hard), '下游引用同步转为硬重核');
  assert.equal(a.body.endsWith('补写一句。'), true);
});

test('过期裁决对象被主动剪除；版本号不一致的裁决不被采信', () => {
  const { book, a, b } = conflictBook();
  a.handoffDecisions = [{ decision: 'adopt-actual', key: a.id + ':章尾预定结果', chapterId: a.id, revision: 0, handoffRevision: 1, value: ACTUAL, quote: QUOTE, decidedAt: new Date().toISOString() }];
  assert.throws(() => formalWritingInput(book, b, { planVersion: 1, parts: [] }), /必需交接冲突/);
  pruneHandoffDecisions(book);
  assert.equal(a.handoffDecisions, undefined);
});

test('实际缺失（无值）或伪造/未知证据不提供采信，也不解除阻断', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = '她把两处记号抄下来。';
  a.version = 1;
  a.state = '已完成';
  a.confirmedHandoff = { revision: 1, rows: [{ key: a.id + ':章尾预定结果', status: 'missing', value: '', quote: '她把两处记号抄下来。' }] };
  assert.throws(() => formalWritingInput(book, b, { planVersion: 1, parts: [] }), (error) => {
    assert.equal(error.handoffConflict.reason, 'missing');
    assert.equal(error.handoffConflict.canAdopt, false);
    assert.equal(error.handoffConflict.actualValue, '');
    assert.match(error.authorDetail, /证据不足，不能采信实际/);
    return true;
  });
  assert.throws(() => adoptHandoffActual(book, a.id, a.id + ':章尾预定结果'), /没有可采信的正文实际值/);
  assert.equal(a.handoffDecisions, undefined);
  a.handoffDecisions = [{ decision: 'adopt-actual', key: a.id + ':章尾预定结果', chapterId: a.id, revision: 1, handoffRevision: 1, value: '伪造实际值', quote: '她把两处记号抄下来。', decidedAt: new Date().toISOString() }];
  assert.throws(() => formalWritingInput(book, b, { planVersion: 1, parts: [] }), /必需交接冲突/);
  refreshWritingChecks(book);
  assert.equal(a.handoffDecisions, undefined, '与实际值不符的裁决被清理');
});

test('未知状态不提供采信实际，伪造裁决也不会把未知项变成已确认输入', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = '她把两处记号抄下来。';
  a.version = 1;
  a.state = '已完成';
  a.confirmedHandoff = { revision: 1, rows: [{ key: a.id + ':章尾预定结果', status: 'unknown', value: '', quote: '' }] };
  assert.throws(() => adoptHandoffActual(book, a.id, a.id + ':章尾预定结果'), /正文实际交接已变化|没有可采信的正文实际值/);
  a.handoffDecisions = [{ decision: 'adopt-actual', key: a.id + ':章尾预定结果', chapterId: a.id, revision: 1, handoffRevision: 1, value: '伪造实际值', quote: '她把两处记号抄下来。', decidedAt: new Date().toISOString() }];
  const input = formalWritingInput(book, b, { planVersion: 1, parts: [] });
  assert.equal(input.inputs.some(item => item.key === a.id + ':章尾预定结果' && item.source === 'confirmed'), false);
  refreshWritingChecks(book);
  assert.equal(a.handoffDecisions, undefined);
});

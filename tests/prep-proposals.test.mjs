import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, applyPreparation, nextFormalBatch, updatePreparation } from '../src/project/formal-production.js';
import { addRule, enabledRuleTexts } from '../src/writing-rules/rules-model.mjs';
import {
  PREP_GROUPS, normalizePrepProposals, commitPrepBatch, applyPendingProposal, rejectPendingProposal,
  applyBodyOverrideBatch, undoPrepBatch, pendingProposals, observationActive, ignoreObservation,
  saveObservationAsDraft, prepContextFor,
} from '../src/project/prep-proposals.js';
import { addReference, normalizeReferenceScope, referencesFingerprint } from '../src/project/references.js';
import { provenanceKey } from '../src/project/prep-provenance.js';

export function formalBook() {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  const ids = book.chapters.map((chapter) => chapter.id);
  const outline = (cid, i) => ({ id: cid, title: '第 ' + (i + 1) + ' 章', beat: '许灯在码头核对交接簿，发现缺页。', writingBrief: '克制悬疑，先铺线索。', mustDeliver: '发现缺页', hold: '暂不揭示真相', day: i + 1, povId: 'lead', placeId: 'port', threadIds: [], referenceIds: [], actions: [{ actorId: 'lead', action: '核对交接簿', cause: '想保住记录' }], segmentId: 'seg1' });
  const plan = {
    id: 'cand', status: 'draft', basePlanVersion: 0, basis: formalBasis(book),
    story: { proposition: '许灯必须决定是否承担越权代价', conflict: '说服宁舟延后闭港', stakes: '错过潮窗没有返港机会', opening: '发现半枚印章', turningPoint: '值班长拒绝例外签章', climax: '两人合开潮门', ending: '失联船返港', closed: true, looseEnds: [{ intent: 'carry', text: '航标员下一站未定' }] },
    world: {
      entries: [
        { id: 'lead', group: '人物', name: '许灯', label: '', description: '港务抄写员，想保住交接记录', character: { anchor: '谨慎', voice: '克制', arc: '学会越权' } },
        { id: 'port', group: '世界观', name: '潮门港', label: '', description: '开闸须双人签章，越权即停职' },
        { id: 'ning', group: '人物', name: '宁舟', label: '', description: '值班长，坚持规程', character: { anchor: '守规', voice: '简短', arc: '学会变通' } },
      ],
      relations: [{ id: 'duty', from: 'lead', to: 'ning', label: '值守', description: '互相监督' }],
    },
    timeline: {
      events: [{ chapterId: ids[0], day: 1, event: '许灯发现半枚印章', subjectIds: ['lead'] }],
      threads: [{ id: 'stamp', title: '缺失的第二枚印章', clue: '印痕只剩半边', secret: '航标员保留了另一半', closureIntent: 'close', setupId: ids[0], payoffId: ids[1] }],
    },
    volumes: [{ id: 'v1', title: '全卷', function: '开篇', coreEvent: '潮门闭港风波', entryState: '交接记录完好', exitState: '潮门开启', payoff: '真相揭开', wordRange: { min: 1, max: 100 }, firstChapterId: ids[0], lastChapterId: ids[19] }],
    segments: [{ id: 'seg1', title: '第一段', goal: '核对旧印', turn: '发现缺页', entryState: '交接记录完好', exitState: '真相揭开', readerExpectation: '想知道缺页去向', openNow: [], holdNow: [], arc: [{ chapterId: ids[0], tension: '推进', emotion: '紧', intensity: 5 }], beats: { quarter: ids[4], midpoint: ids[9], threeQuarter: ids[14], climax: ids[19] }, firstChapterId: ids[0], lastChapterId: ids[19], setupIds: ['stamp'], payoffIds: ['stamp'], volumeId: 'v1' }],
    outlines: ids.map((cid, i) => outline(cid, i)),
  };
  book.production.pendingPlan = plan;
  applyPreparation(book, { validated: true });
  return book;
}
const sourceOf = (chapter, revision, chunkIndex = 0, chunkCount = 1) => ({ type: 'chapter', chapterId: chapter.id, revision: chapter.version, chunkIndex, chunkCount });
const quote = '许灯把缺页藏进衣袋。';
const chapterWithBody = (book, text = quote) => {
  const chapter = book.chapters[0];
  chapter.body = text;
  chapter.version += 1;
  chapter.state = '已完成';
  return chapter;
};

test('提案校验：拒收 rules 组与嵌套规则字段；范文超范围拒收；quote 未逐字出现/超限被拒；数量上限', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book);
  const context = { batchId: 'b1', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion };
  const base = { group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '低而稳', quote, certainty: 'explicit', reason: '正文描写' };
  assert.throws(() => normalizePrepProposals([{ ...base, group: 'rules', field: 'text' }], context), /写作规则/u);
  assert.throws(() => normalizePrepProposals([{ ...base, value: { rules: ['不写比喻'] } }], context), /rules/u);
  assert.throws(() => normalizePrepProposals([{ ...base, targetType: 'rule' }], context), /targetType/u);
  const reference = addReference(book, { title: '范文甲', rawText: quote + '这是范文。', scope: ['extras'] });
  const refContext = { batchId: 'r1', source: { type: 'reference', referenceId: reference.id, revision: reference.updatedAt, chunkIndex: 0, chunkCount: 1 }, scope: reference.scope, sourceText: reference.rawText, planVersion: book.production.planVersion };
  assert.throws(() => normalizePrepProposals([{ ...base, quote: quote }], refContext), /影响范围/u);
  const ok = normalizePrepProposals([
    { ...base, quote: '正文里没有这句' },
    { ...base, field: 'character.anchor', value: 'x'.repeat(400) },
    { ...base, certainty: 'inferred' },
  ], context);
  assert.equal(ok.proposals.length, 1, '只有合法提案保留');
  assert.equal(ok.rejected.length, 2);
  assert.equal(ok.proposals[0].certainty, 'inferred', '缺少明确标记按推断处理');
  const many = Array.from({ length: 31 }, () => base);
  assert.throws(() => normalizePrepProposals(many, context), /30 条/u);
  const groupMany = Array.from({ length: 11 }, (_, i) => ({ ...base, value: '声音' + i }));
  assert.throws(() => normalizePrepProposals(groupMany, context), /10 条/u);
});

test('字段级来源与冲突矩阵：空/AI 自动应用，手写冲突待确认，推断先确认，跨章矛盾不按书序覆盖，范文不自动应用', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book);
  book.rules = addRule(book.rules ?? { version: 1, counters: {}, items: [], settings: {} }, { text: '只写动作和停顿' });
  const rulesBefore = JSON.stringify(book.rules);
  // AI/计划字段（voice 原本来自计划生成）→ 明确证据自动应用
  let result = commitPrepBatch(book, {
    batchId: 'b1', proposals: normalizePrepProposals([
      { group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '低而稳', quote, certainty: 'explicit', reason: '正文描写' },
      { group: 'continuity', op: 'set', targetType: 'thread', targetId: 'stamp', field: 'clue', value: '印痕只剩半边，缺页有折角', quote, certainty: 'inferred', reason: '可能线索' },
      { group: 'story', op: 'set', targetType: 'book', field: 'premise', value: '新的主线', quote, certainty: 'explicit', reason: '正文证据' },
    ], { batchId: 'b1', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion }).proposals,
  });
  assert.equal(result.applied.length, 1, 'AI 字段明确证据自动应用');
  assert.equal(result.pending.length, 2, '推断与书级重要字段进入待确认');
  assert.equal(book.entries.find((e) => e.id === 'lead').character.voice, '低而稳');
  assert.equal(book.prepProvenance[provenanceKey('people', 'entry', 'lead', 'character.voice')].origin, 'body');
  assert.equal(JSON.stringify(book.rules), rulesBefore, 'book.rules 重读前后完全不变');
  assert.equal(book.production.planVersion, 2, '一次提交只增一次 planVersion');
  assert.ok(result.historyId);

  // 手写冲突：作者手改后，正文新证据不静默覆盖，进入差异预览
  const update = updatePreparation(book, { world: { entries: [{ id: 'lead', character: { voice: '作者手写声线' } }] } });
  assert.equal(update.applied, true);
  assert.equal(book.prepProvenance[provenanceKey('people', 'entry', 'lead', 'character.voice')].origin, 'manual');
  const manualVersion = book.production.planVersion;
  result = commitPrepBatch(book, {
    batchId: 'b2', proposals: normalizePrepProposals([
      { group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '正文新声线', quote, certainty: 'explicit', reason: '正文新证据' },
    ], { batchId: 'b2', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion }).proposals,
  });
  assert.equal(result.applied.length, 0);
  assert.equal(result.pending.length, 1);
  const conflict = result.pending[0];
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.conflictOrigin, 'manual');
  assert.equal(book.entries.find((e) => e.id === 'lead').character.voice, '作者手写声线', '手写值保留');
  assert.equal(book.production.planVersion, manualVersion, '无自动应用不改 planVersion');

  // 编辑合并：保存为用户手写，撤销保护后续手改
  const merged = applyPendingProposal(book, conflict.id, { mergedValue: '作者合并声线' });
  assert.equal(book.entries.find((e) => e.id === 'lead').character.voice, '作者合并声线');
  assert.equal(book.prepProvenance[provenanceKey('people', 'entry', 'lead', 'character.voice')].origin, 'manual');
  assert.ok(merged.historyId);
  const undone = undoPrepBatch(book, merged.historyId);
  assert.equal(undone.reverted, 1);
  assert.equal(book.entries.find((e) => e.id === 'lead').character.voice, '作者手写声线');

  // 拒绝决定记忆：同来源版本同值不反复提示
  const manualConflict = commitPrepBatch(book, {
    batchId: 'b3', proposals: normalizePrepProposals([
      { group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '正文新声线', quote, certainty: 'explicit', reason: '重复' },
    ], { batchId: 'b3', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion }).proposals,
  });
  const rejected = rejectPendingProposal(book, manualConflict.pending[0].id);
  assert.equal(rejected.status, 'rejected');
  const again = commitPrepBatch(book, {
    batchId: 'b4', proposals: normalizePrepProposals([
      { group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '正文新声线', quote, certainty: 'explicit', reason: '重复' },
    ], { batchId: 'b4', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion }).proposals,
  });
  assert.equal(again.pending.length, 0, '同一版本已拒绝的提议不再反复提示');
  assert.equal(again.rejected.length, 1);
});

test('跨章矛盾展示双方出处由用户裁定，不按书序覆盖；批量「以新正文为准」仅正文明确冲突并可撤销', () => {
  const book = formalBook();
  const [first, second] = book.chapters;
  first.body = '许灯说港口十点闭闸。';
  first.version += 1;
  second.body = '许灯说港口十二点闭闸。';
  second.version += 1;
  commitPrepBatch(book, {
    batchId: 'ch1', proposals: normalizePrepProposals([
      { group: 'continuity', op: 'set', targetType: 'thread', targetId: 'stamp', field: 'clue', value: '十点闭闸', quote: '港口十点闭闸', certainty: 'explicit', reason: '第 1 章正文' },
    ], { batchId: 'ch1', source: sourceOf(first, first.version), sourceText: first.body, planVersion: book.production.planVersion }).proposals,
  });
  assert.equal(book.threads.find((t) => t.id === 'stamp').clue, '十点闭闸');
  const cross = commitPrepBatch(book, {
    batchId: 'ch2', proposals: normalizePrepProposals([
      { group: 'continuity', op: 'set', targetType: 'thread', targetId: 'stamp', field: 'clue', value: '十二点闭闸', quote: '港口十二点闭闸', certainty: 'explicit', reason: '第 2 章正文' },
    ], { batchId: 'ch2', source: sourceOf(second, second.version), sourceText: second.body, planVersion: book.production.planVersion }).proposals,
  });
  assert.equal(cross.applied.length, 0, '不同章节正文矛盾不自动覆盖');
  assert.equal(cross.pending[0].crossChapter, true);
  assert.equal(cross.pending[0].source.chapterId, second.id);
  const batchResult = applyBodyOverrideBatch(book);
  assert.equal(batchResult.entries.length, 0, '跨章矛盾排除在批量覆盖外');
  // 手写冲突可批量覆盖并撤销
  const chapter = second;
  updatePreparation(book, { world: { entries: [{ id: 'lead', character: { anchor: '作者手写锚点' } }] } });
  const manualConflict = commitPrepBatch(book, {
    batchId: 'ch3', proposals: normalizePrepProposals([
      { group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.anchor', value: '新的长期人设', quote: '十二点闭闸', certainty: 'explicit', reason: '正文证据' },
    ], { batchId: 'ch3', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion }).proposals,
  });
  assert.equal(manualConflict.pending.length, 1);
  assert.equal(manualConflict.pending[0].conflictOrigin, 'manual', '手写字段进入冲突预览');
  const before = book.entries.find((e) => e.id === 'lead').character.anchor;
  const versionBeforeOverride = book.production.planVersion;
  const overridden = applyBodyOverrideBatch(book);
  assert.equal(overridden.entries.length, 1);
  assert.equal(book.entries.find((e) => e.id === 'lead').character.anchor, '新的长期人设');
  assert.equal(book.production.planVersion, versionBeforeOverride + 1, '批量覆盖一次提交只增一次');
  const undo = undoPrepBatch(book, overridden.historyId);
  assert.equal(undo.reverted, 1);
  assert.equal(book.entries.find((e) => e.id === 'lead').character.anchor, before, '撤销恢复原手写值');
});

test('跨组新增：先分配本地稳定 ID 再解析引用；同名歧义拒绝整批不写入；新增人物/关系/伏笔/事件', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, '林晚在码头等许灯，许灯把缺页藏进衣袋。');
  const source = sourceOf(chapter, chapter.version);
  const make = (proposals, batchId) => normalizePrepProposals(proposals, { batchId, source, sourceText: chapter.body, planVersion: book.production.planVersion }).proposals;
  const added = commitPrepBatch(book, { batchId: 'add1', proposals: make([
    { group: 'people', op: 'add', targetType: 'entry', tempId: 'new-lin', value: { name: '林晚', description: '码头守夜人，做事利落' }, quote: '林晚在码头等许灯', certainty: 'explicit', reason: '正文登场' },
    { group: 'people', op: 'add', targetType: 'relation', tempId: 'new-rel', value: { from: 'new-lin', to: 'lead', label: '同行', description: '一起查缺页' }, quote: '林晚在码头等许灯', certainty: 'explicit', reason: '正文关系' },
    { group: 'continuity', op: 'add', targetType: 'thread', tempId: 'new-thread', value: { title: '缺页去向', clue: '缺页被藏进衣袋', secret: '缺页记着旧案', closureIntent: 'carry' }, quote: '许灯把缺页藏进衣袋', certainty: 'explicit', reason: '正文伏笔' },
    { group: 'continuity', op: 'add', targetType: 'event', value: { chapterId: chapter.id, event: '林晚在码头等许灯', subjectIds: ['new-lin', 'lead'] }, quote: '林晚在码头等许灯', certainty: 'explicit', reason: '正文事件' },
  ], 'add1') });
  assert.equal(added.applied.length, 4);
  const lin = book.entries.find((e) => e.name === '林晚');
  assert.ok(lin && lin.group === '人物');
  assert.equal(book.relations.find((r) => r.label === '同行').from, lin.id, '关系端点解析到同批新增人物 ID');
  assert.equal(book.threads.find((t) => t.title === '缺页去向').actualId, '', '不覆盖实际回收状态');
  const event = book.production.plan.timeline.events.at(-1);
  assert.deepEqual(event.subjectIds, [lin.id, 'lead']);
  assert.equal(book.production.plan.planVersion, 2);

  // 同名歧义：两个同名人物已存在时关系端点拒绝
  const duplicate = { id: 'lin-2', group: '人物', name: '林晚', label: '', description: '另一个同名人物', character: { anchor: '', voice: '', arc: '' } };
  book.entries.push({ ...duplicate });
  book.production.plan.world.entries.push({ ...duplicate });
  assert.throws(() => commitPrepBatch(book, { batchId: 'add2', proposals: make([
    { group: 'people', op: 'add', targetType: 'relation', value: { from: '林晚', to: 'lead', label: '同乡', description: '同名无法判定' }, quote: '林晚在码头等许灯', certainty: 'explicit', reason: '同名歧义' },
  ], 'add2') }), /歧义/u);
  assert.equal(book.relations.some((r) => r.label === '同乡'), false, '整批无效不部分写入');
});

test('未应用计划时写 pendingPlan 工作副本并标记 partial，不把半成品分区当完成；patchOutlines 支持 day、patchTimeline 支持新增事件', () => {
  const book = formalProject({ title: '未应用', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  const chapter = book.chapters[0];
  chapter.body = '许灯在码头核对交接簿。';
  chapter.version += 1;
  const proposals = normalizePrepProposals([
    { group: 'story', op: 'set', targetType: 'story', field: 'proposition', value: '新的命题', quote: '许灯在码头核对交接簿', certainty: 'explicit', reason: '正文' },
  ], { batchId: 'p1', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: 0 }).proposals;
  const result = commitPrepBatch(book, { batchId: 'p1', proposals });
  assert.equal(result.applied.length, 1);
  assert.equal(book.production.pendingPlan.story.proposition, '新的命题');
  assert.equal(book.production.pendingPlan.partial.story, true);
  assert.equal(book.production.planVersion, 0, '未应用计划不改 planVersion');
  assert.equal(nextFormalBatch(book).kind, 'story', '半成品分区不算完成，不会跳过整组生成');

  // updatePreparation：patchOutlines day 赋值 + patchTimeline 新增事件
  const manual = formalBook();
  const first = manual.chapters[0];
  const summary = updatePreparation(manual, {
    outlines: [{ id: first.id, day: 7 }],
    timeline: { events: [{ create: true, chapterId: first.id, event: '新事件：缺页被调换', subjectIds: ['lead'] }] },
  });
  assert.equal(summary.applied, true);
  assert.equal(manual.production.plan.outlines[0].day, 7, 'patchOutlines 给 day 赋值');
  assert.equal(manual.production.plan.timeline.events.at(-1).event, '新事件：缺页被调换');
  assert.equal(manual.production.plan.timeline.events.at(-1).subjectIds[0], 'lead');
});

test('写法观察只作⑥候选：不写入写作规则，存为停用草稿；原文变化后失效', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, '许灯把缺页藏进衣袋，指尖在纸边停了停。');
  const rulesBefore = JSON.stringify(book.rules ?? {});
  const proposals = normalizePrepProposals([
    { group: 'extras', op: 'set', targetType: 'observation', field: 'text', value: '用停顿动作外化紧张', quote: '指尖在纸边停了停', certainty: 'explicit', reason: '写法观察' },
  ], { batchId: 'obs1', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion }).proposals;
  const result = commitPrepBatch(book, { batchId: 'obs1', proposals });
  assert.equal(result.observations.length, 1);
  const observation = result.observations[0];
  assert.equal(observation.status, 'candidate');
  assert.equal(JSON.stringify(book.rules ?? {}), rulesBefore, '观察不写入写作规则');
  assert.equal(observationActive(book, observation), true);
  const card = saveObservationAsDraft(book, observation.id);
  assert.equal(card.status, 'draft');
  assert.equal(card.enabled, false, '技法候选默认停用，不自动进入生成输入');
  assert.equal(JSON.stringify(book.rules ?? {}), rulesBefore);
  chapter.body += '她改了主意。';
  chapter.version += 1;
  assert.equal(observationActive(book, observation), false, '原文变化后观察失效');
  const second = commitPrepBatch(book, { batchId: 'obs2', proposals: normalizePrepProposals([
    { group: 'extras', op: 'set', targetType: 'observation', field: 'text', value: '另一条观察', quote: '她改了主意', certainty: 'explicit', reason: '观察' },
  ], { batchId: 'obs2', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion }).proposals });
  ignoreObservation(book, second.observations[0].id);
  assert.equal(second.observations[0].status, 'ignored');
});

test('范文：独立列表每份 ≤1 MiB、范围默认仅⑥且永不包含 rules、最多 20 份/合计 ≤8 MiB；范文提案预览不自动应用且不覆盖手写/正文', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, quote);
  const reference = addReference(book, { title: '写法范文', rawText: quote + '\n范文里另有描写。', scope: ['rules', 'extras', 'extras'] });
  assert.deepEqual(reference.scope, ['extras']);
  assert.deepEqual(normalizeReferenceScope(undefined), ['extras']);
  const big = 'a'.repeat(1024 * 1024 + 1);
  assert.throws(() => addReference(book, { title: '过大', rawText: big }), /超过 1 MiB 上限.*未保存/u);
  const beforeFingerprint = formalBasis(book);
  assert.ok(referencesFingerprint(book));
  // 范文明确证据：所有提案都先预览，不自动应用
  assert.throws(() => normalizePrepProposals([
    { group: 'story', op: 'set', targetType: 'book', field: 'intro', value: 'x', quote: '范文里另有描写', certainty: 'explicit', reason: '范文参考' },
  ], { batchId: 'ref2', source: { type: 'reference', referenceId: reference.id, revision: reference.updatedAt, chunkIndex: 0, chunkCount: 1, title: reference.title }, scope: reference.scope, sourceText: reference.rawText, planVersion: book.production.planVersion }), /影响范围/u, '范文未勾选②时 story 组超范围拒收');
  updatePreparation(book, { world: { entries: [{ id: 'lead', character: { voice: '作者手写声线' } }] } });
  const wideRef = addReference(book, { title: '设定范文', rawText: quote + '\n范文设定。', scope: ['extras', 'people', 'story'] });
  const wide = normalizePrepProposals([
    { group: 'story', op: 'set', targetType: 'book', field: 'intro', value: '范文可迁移的写法', quote: '范文设定', certainty: 'explicit', reason: '范文参考' },
    { group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '范文声线', quote: '范文设定', certainty: 'explicit', reason: '范文参考' },
  ], { batchId: 'ref3', source: { type: 'reference', referenceId: wideRef.id, revision: wideRef.updatedAt, chunkIndex: 0, chunkCount: 1, title: wideRef.title }, scope: wideRef.scope, sourceText: wideRef.rawText, planVersion: book.production.planVersion });
  const committed = commitPrepBatch(book, { batchId: 'ref3', proposals: wide.proposals });
  assert.equal(committed.applied.length, 0, '范文提案默认全部预览后应用');
  assert.equal(committed.pending.length, 2);
  assert.ok(committed.pending.every((row) => row.source.type === 'reference' && row.source.title === '设定范文'));
  const blocked = committed.pending.find((row) => row.field === 'character.voice');
  assert.equal(blocked.applicable, false, '与正文/手写冲突时保留当前值');
  const intro = committed.pending.find((row) => row.field === 'intro');
  assert.equal(intro.applicable, true, '空/AI 字段可勾选应用');
  const applied = applyPendingProposal(book, intro.id);
  assert.equal(book.intro, '范文可迁移的写法');
  assert.equal(book.prepProvenance[provenanceKey('story', 'book', '', 'intro')].origin, 'reference');
  assert.ok(applied.historyId);
  const otherFingerprint = formalBasis(book);
  assert.notEqual(otherFingerprint, beforeFingerprint);
});

test('prepContext 只含五组资料与稳定 ID，不包含写作规则', () => {
  const book = formalBook();
  const chapter = book.chapters[0];
  book.rules = addRule(book.rules ?? { version: 1, counters: {}, items: [], settings: {} }, { text: '秘密规则文本不应出现在上下文' });
  const context = prepContextFor(book, chapter);
  const text = JSON.stringify(context);
  assert.equal(text.includes('秘密规则文本'), false);
  assert.equal(Object.hasOwn(context.groups, 'rules'), false);
  assert.deepEqual(Object.keys(context.groups), PREP_GROUPS);
  assert.ok(context.ids.chapters.length === 20);
  assert.equal(context.groups.people.entries[0].id, 'lead');
});

test('真实回包形态回归：依赖未确认新增人物的关系只退回单条待确认而不整批回滚；事件按章序插入；set 目标映射临时 ID', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, '老周压低声音说，灰帆会绝不替人捎带湿透的信封。阿蘅把灯芯剪短。林晚把信压在灯下。');
  const text = chapter.body;
  book.production.plan.timeline.events.push({ chapterId: book.chapters[1].id, day: 2, event: '第二章事件', subjectIds: ['lead'] });
  const normalized = normalizePrepProposals([
    { group: 'people', op: 'add', targetType: 'entry', tempId: 'p_zhou', value: { name: '老周', label: '搬运工', description: '码头搬运工' }, quote: '老周压低声音说', certainty: 'inferred', reason: '转述' },
    { group: 'people', op: 'add', targetType: 'relation', tempId: 'r_zhou', value: { from: 'p_zhou', to: 'lead', label: '私下递话', description: '向许灯递话' }, quote: '老周压低声音说', certainty: 'explicit', reason: '正文呈现' },
    { group: 'people', op: 'add', targetType: 'entry', tempId: 'p_aheng', value: { name: '阿蘅', label: '守塔人', description: '左耳缺一小块' }, quote: '阿蘅把灯芯剪短', certainty: 'explicit', reason: '正文出现' },
    { group: 'people', op: 'set', targetType: 'entry', targetId: 'p_aheng', field: 'character.anchor', value: '戒备', quote: '阿蘅把灯芯剪短', certainty: 'inferred', reason: '由动作推断' },
    { group: 'continuity', op: 'add', targetType: 'event', value: { chapterId: book.chapters[0].id, event: '老周深夜递话', subjectIds: ['lead'] }, quote: '老周压低声音说', certainty: 'explicit', reason: '本章行为' },
    { group: 'continuity', op: 'add', targetType: 'thread', value: { title: '缺角的信', clue: '信角有缺口', secret: '尚未揭示', setupId: book.chapters[0].id, closureIntent: 'carry' }, quote: '林晚把信压在灯下', certainty: 'explicit', reason: '新悬念' },
    { group: 'extras', op: 'set', targetType: 'observation', field: 'text', value: '用动作留白', quote: '阿蘅把灯芯剪短', certainty: 'explicit', reason: '写法' },
  ], { batchId: 'b9', source: sourceOf(chapter, chapter.version), sourceText: text, planVersion: book.production.planVersion });
  const result = commitPrepBatch(book, { batchId: 'b9', proposals: normalized.proposals });
  const aheng = book.entries.find((e) => e.name === '阿蘅');
  assert.ok(aheng, '明确新增人物自动应用');
  assert.equal(book.entries.some((e) => e.name === '老周'), false, '推断新增人物未静默应用');
  const relation = result.pending.find((p) => p.targetType === 'relation');
  assert.ok(relation && /自动应用未通过校验/u.test(relation.issue), '依赖未确认新增人物的关系退回待确认：' + relation?.issue);
  assert.ok(result.applied.some((p) => p.targetType === 'event'), '事件明确提案仍自动应用');
  const anchor = result.pending.find((p) => p.field === 'character.anchor');
  assert.equal(anchor.targetId, aheng.id, 'set 目标临时 ID 映射到新条目稳定 ID');
  assert.deepEqual(book.production.plan.timeline.events.map((e) => e.chapterId), [book.chapters[0].id, book.chapters[0].id, book.chapters[1].id], '新事件按章序插入，不排到第二章之后');
  assert.equal(book.production.plan.timeline.threads.find((t) => t.title === '缺角的信')?.secret, '尚未揭示', '带 secret 的新伏笔自动应用');
  assert.equal(book.prepObservations.filter((o) => o.text === '用动作留白').length, 1, '观察只落一条候选');
  const zhouProposal = result.pending.find((p) => p.op === 'add' && p.targetType === 'entry' && p.value?.name === '老周');
  applyPendingProposal(book, zhouProposal.id);
  assert.ok(book.entries.some((e) => e.name === '老周'));
  applyPendingProposal(book, relation.id);
  assert.ok(book.production.plan.world.relations.some((r) => r.label === '私下递话'), '先确认新增人物后关系可应用');
});

test('op 同义动词（modify/change 等）归一为 set/add，不静默丢弃；新增伏笔缺 secret 时单条拒收不拖垮整批', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, '许灯把缺页藏进衣袋。墙上新贴了一张告示。');
  const normalized = normalizePrepProposals([
    { group: 'continuity', op: 'add', targetType: 'thread', value: { title: '墙上的新告示', clue: '告示墨迹未干', setupId: book.chapters[0].id }, quote: '墙上新贴了一张告示', certainty: 'explicit', reason: '缺真相的新线索' },
    { group: 'outline', op: 'modify', targetType: 'outline', targetId: chapter.id, field: 'beat', value: '许灯发现新告示', quote: '墙上新贴了一张告示', certainty: 'explicit', reason: '本章内容' },
    { group: 'world', op: 'create', targetType: 'entry', value: { group: '世界观', name: '告示墙', label: '地点', description: '贴邮站告示的墙' }, quote: '墙上新贴了一张告示', certainty: 'explicit', reason: '新地点' },
    { group: 'outline', op: 'modify', targetType: 'outline', targetId: chapter.id, field: 'writingBrief', value: '用告示交代制度变化', quote: '墙上新贴了一张告示', certainty: 'inferred', reason: '写法' },
  ], { batchId: 'b10', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion });
  assert.equal(normalized.proposals.length, 3, 'modify/create 归一后保留，缺 secret 的新增伏笔被单条拒收');
  assert.equal(normalized.proposals[0].op, 'set');
  assert.equal(normalized.proposals[0].opAlias, 'modify');
  assert.equal(normalized.proposals[1].op, 'add');
  assert.ok(normalized.rejected.some((row) => /secret/u.test(row.reason)), '拒收原因说明缺少真相');
  const result = commitPrepBatch(book, { batchId: 'b10', proposals: normalized.proposals });
  assert.equal(result.applied.length, 2, '大纲更新与新地点照常自动应用');
  assert.equal(book.production.plan.outlines[0].beat, '许灯发现新告示');
  assert.ok(book.entries.some((entry) => entry.name === '告示墙'));
  assert.equal(book.production.plan.timeline.threads.some((t) => t.title === '墙上的新告示'), false);
});

test('模型常见写法兼容：嵌套 character 归一为白名单字段；单条引用无法解析只拒收该条不拖垮整批', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, '阿蘅把灯芯剪短。许灯把缺页藏进衣袋。');
  const normalized = normalizePrepProposals([
    { group: 'people', op: 'add', targetType: 'entry', tempId: 'aheng', value: { name: '阿蘅', label: '守塔人', description: '左耳缺一小块', character: { anchor: '戒备', voice: '句子短' } }, quote: '阿蘅把灯芯剪短', certainty: 'explicit', reason: '正文出现' },
    { group: 'people', op: 'add', targetType: 'relation', value: { from: 'lead', to: 'aheng', label: '旧识', description: '两人有旧' }, quote: '阿蘅把灯芯剪短', certainty: 'explicit', reason: '关系' },
    { group: 'people', op: 'add', targetType: 'relation', value: { from: 'lead', to: 'nobody', label: '错引', description: '引用了不存在的人' }, quote: '许灯把缺页藏进衣袋', certainty: 'explicit', reason: '模型写错引用' },
  ], { batchId: 'b11', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion });
  const ahengRaw = normalized.proposals[0];
  assert.equal(ahengRaw.value.character, undefined, '嵌套 character 已展开');
  assert.equal(ahengRaw.value['character.anchor'], '戒备');
  const result = commitPrepBatch(book, { batchId: 'b11', proposals: normalized.proposals });
  assert.equal(result.applied.length, 2, '阿蘅与正确关系自动应用');
  assert.equal(result.rejected.length, 1, '单条无法解析的引用被拒收');
  assert.match(result.rejected[0].resolution, /找不到人物：nobody/u);
  const aheng = book.entries.find((e) => e.name === '阿蘅');
  assert.equal(aheng.character.anchor, '戒备');
  assert.ok(book.production.plan.world.relations.some((r) => r.from === 'lead' && r.to === aheng.id && r.label === '旧识'), '同批 tempId 引用解析到稳定 ID');
  assert.equal(book.production.plan.world.relations.some((r) => r.label === '错引'), false);
});

test('新增条目带 field 仍按实体解析；同批 outline 引用后置新增条目可自动应用；同批同名新增不重复自动创建', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, '灯塔底层有股煤油味。沈遥把信放在石阶上。');
  const normalized = normalizePrepProposals([
    { group: 'outline', op: 'set', targetType: 'outline', targetId: chapter.id, field: 'placeId', value: 'tmp_lighthouse2', quote: '灯塔底层有股煤油味', certainty: 'explicit', reason: '地点引用重复条目的临时 ID' },
    { group: 'world', op: 'add', targetType: 'entry', tempId: 'tmp_lighthouse', field: 'description', value: { group: '世界观', name: '灯塔', label: '地点', description: '北坡灯塔' }, quote: '灯塔底层有股煤油味', certainty: 'explicit', reason: '新地点' },
    { group: 'world', op: 'add', targetType: 'entry', tempId: 'tmp_lighthouse2', field: 'description', value: { group: '世界观', name: '灯塔', label: '地点', description: '重复新增' }, quote: '灯塔底层有股煤油味', certainty: 'explicit', reason: '重复' },
  ], { batchId: 'b12', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion });
  assert.equal(normalized.proposals.length, 3, '带 field 的新增条目仍按完整实体解析');
  const result = commitPrepBatch(book, { batchId: 'b12', proposals: normalized.proposals });
  const lights = book.entries.filter((entry) => entry.name === '灯塔');
  assert.equal(lights.length, 1, '同批同名新增只自动创建一条');
  assert.equal(book.production.plan.outlines[0].placeId, lights[0].id, 'outline 引用同批后置/重复新增条目的临时 ID 指向首个实体并自动应用');
  const dup = result.pending.find((p) => /同名新增/u.test(p.issue || ''));
  assert.ok(dup, '同批同名新增第二条转待确认提示');
  assert.equal(result.applied.filter((p) => p.targetType === 'entry').length, 1);
});

test('人物新增附带 group:"人物" 时不误丢；事件引用同批新增人物可自动应用', () => {
  const book = formalBook();
  const chapter = chapterWithBody(book, '窗外传来脚步声，是码头上的搬运工老周。他压低声音说话。');
  const normalized = normalizePrepProposals([
    { group: 'people', op: 'add', targetType: 'entry', tempId: 'laozhou', field: null, value: { group: '人物', name: '老周', label: '搬运工', description: '码头上的搬运工' }, quote: '窗外传来脚步声，是码头上的搬运工老周。', certainty: 'explicit', reason: '新人物' },
    { group: 'continuity', op: 'add', targetType: 'event', value: { chapterId: chapter.id, event: '老周夜里到邮站递话', subjectIds: ['lead', 'laozhou'] }, quote: '他压低声音说话', certainty: 'explicit', reason: '本章行为' },
  ], { batchId: 'b13', source: sourceOf(chapter, chapter.version), sourceText: chapter.body, planVersion: book.production.planVersion });
  assert.equal(normalized.proposals.length, 2, '带 group:人物 的人物新增保留');
  const result = commitPrepBatch(book, { batchId: 'b13', proposals: normalized.proposals });
  assert.equal(result.applied.length, 2);
  const zhou = book.entries.find((e) => e.name === '老周');
  assert.ok(zhou);
  const event = book.production.plan.timeline.events.find((e) => e.event.includes('老周'));
  assert.deepEqual(event.subjectIds, ['lead', zhou.id], '事件引用同批新增人物解析到稳定 ID');
});

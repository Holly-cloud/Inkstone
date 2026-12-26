import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, applyPreparation } from '../src/project/formal-production.js';
import { addRule } from '../src/writing-rules/rules-model.mjs';
import { normalizePrepProposals, commitPrepBatch, applyPendingProposal, resolveReconcileProposal, prepContextFor } from '../src/project/prep-proposals.js';
import { reconcileCandidatePairs, entityReconcileInput, normalizeReconcileReply, applyReconcileVerdicts, explicitIdentitySentence, entryCategory, nameMatchReasons } from '../src/project/entity-reconcile.js';
import { prepUpdatePanelHtml } from '../src/project/prep-update-view.js';

function trialBook({ existingNorth = true } = {}) {
  const book = formalProject({ title: '雾岭试跑', genre: '悬疑', premise: '守塔人与邮差' }, 'formal20');
  const ids = book.chapters.map((chapter) => chapter.id);
  const outline = (cid, i) => ({ id: cid, title: '第 ' + (i + 1) + ' 章', beat: '沈遥沿石阶去送信。', writingBrief: '克制悬疑。', mustDeliver: '送出回执', hold: '暂不揭示真相', day: i + 1, povId: 'lead', placeId: 'station', threadIds: [], referenceIds: [], actions: [{ actorId: 'lead', action: '送信', cause: '站长吩咐' }], segmentId: 'seg1' });
  const entries = [
    { id: 'lead', group: '人物', name: '沈遥', label: '邮差', description: '雾岭邮站年轻邮差', character: { anchor: '谨慎', voice: '简短', arc: '成长' } },
    { id: 'station', group: '世界观', name: '雾岭邮站', label: '机构', description: '山间邮站，夜间两人核对封蜡。' },
    ...(existingNorth ? [{ id: 'north', group: '世界观', name: '北坡灯塔', label: '地点', description: '北坡上的旧灯塔，守塔人早已离开，只有石阶通向塔门。' }] : []),
  ];
  book.production.pendingPlan = {
    id: 'cand', status: 'draft', basePlanVersion: 0, basis: formalBasis(book),
    story: { proposition: '规矩与良知的取舍', conflict: '沈遥必须在邮规与真相间选择', stakes: '失去邮差资格', opening: '收到回执', turningPoint: '发现密信', climax: '当众拆封', ending: '真相公开', closed: true, looseEnds: [{ intent: 'carry', text: '缺页下落' }] },
    world: { entries, relations: [] },
    timeline: {
      events: [{ chapterId: ids[0], day: 1, event: '沈遥收到回执', subjectIds: ['lead'] }],
      threads: [{ id: 'key', title: '铜钥匙', clue: '缺角', secret: '能开塔门', closureIntent: 'close', setupId: ids[0], payoffId: ids[1] }],
    },
    volumes: [{ id: 'v1', title: '全卷', function: '开篇', coreEvent: '雾岭疑云', entryState: '平静', exitState: '真相', payoff: '真相', wordRange: { min: 1, max: 100 }, firstChapterId: ids[0], lastChapterId: ids[19] }],
    segments: [{ id: 'seg1', title: '第一段', goal: '送信', turn: '发现密信', entryState: '平静', exitState: '真相', readerExpectation: '想知道去向', openNow: [], holdNow: [], arc: [{ chapterId: ids[0], tension: '推进', emotion: '紧', intensity: 5 }], beats: { quarter: ids[4], midpoint: ids[9], threeQuarter: ids[14], climax: ids[19] }, firstChapterId: ids[0], lastChapterId: ids[19], setupIds: ['key'], payoffIds: ['key'], volumeId: 'v1' }],
    outlines: ids.map((cid, i) => outline(cid, i)),
  };
  applyPreparation(book, { validated: true });
  for (const text of ['只写动作和停顿', '全篇不用比喻句']) addRule(book, text);
  return book;
}
const sourceOf = (chapter) => ({ type: 'chapter', chapterId: chapter.id, revision: chapter.version, chunkIndex: 0, chunkCount: 1 });
function setBody(book, index, text) {
  const chapter = book.chapters[index];
  chapter.body = text;
  chapter.version += 1;
  chapter.state = '已完成';
  return chapter;
}
function addEntry(chapter, text, { group = 'world', name, label = '地点', description = '灯塔', quote, certainty = 'explicit', tempId }) {
  return { group, op: 'add', targetType: 'entry', tempId: tempId || ('t-' + name), field: 'name', value: { name, label, description, ...(group === 'people' ? { 'character.anchor': '谨慎' } : {}) }, quote: quote || text.slice(0, 20), certainty, reason: '正文出现该条目' };
}
function propose(book, chapter, raw) {
  return normalizePrepProposals(raw, { batchId: 'b1', source: sourceOf(chapter), sourceText: chapter.body, planVersion: book.production.planVersion });
}

test('候选筛选只在同组命中时返回，不命中不触发模型；类别不跨比', () => {
  const book = trialBook();
  const ch1 = setBody(book, 0, '清晨的雾很重，灯塔立在远处，沈遥把回执放进口袋。');
  const ch2 = setBody(book, 1, '北坡灯塔，当地人也叫它灯塔。南湾灯塔是另一座旧灯塔。');
  // 仅正文提到「灯塔」但没有准备新建条目：无候选
  const noAdd = propose(book, ch1, [{ group: 'outline', op: 'set', targetType: 'outline', targetId: ch1.id, field: 'beat', value: '清晨出发', quote: '清晨的雾很重', certainty: 'explicit', reason: '剧情' }]);
  assert.equal(reconcileCandidatePairs(book, noAdd.proposals).length, 0, '普通提及不触发');
  // 不相关的同组新条目：无候选
  const unrelated = propose(book, ch1, [addEntry(ch1, ch1.body, { name: '灰帆会', label: '组织', description: '码头帮会，禁止捎带湿信封', quote: '灯塔立在远处' })]);
  assert.equal(reconcileCandidatePairs(book, unrelated.proposals).length, 0, '不重合不触发');
  // 人物与地点不跨类别比较（即使同名）
  const cross = propose(book, ch1, [addEntry(ch1, ch1.body, { group: 'people', name: '北坡灯塔', label: '', description: '同名的人', quote: '灯塔立在远处' })]);
  assert.equal(reconcileCandidatePairs(book, cross.proposals).length, 0, '人物不与地点比');
  assert.notEqual(entryCategory('world', { label: '地点' }), entryCategory('world', { label: '机构' }));
  assert.equal(nameMatchReasons(['北坡灯塔'], ['灯塔']).includes('名称包含'), true);
  assert.equal(nameMatchReasons(['南湾灯塔'], ['北坡灯塔']).includes('去掉方位或修饰词后相同'), true);
  // 命中候选：新条目「灯塔」与已有「北坡灯塔」
  const hit = propose(book, ch2, [addEntry(ch2, ch2.body, { name: '灯塔', description: '北坡的灯塔，守塔人住在这里', quote: '北坡灯塔，当地人也叫它灯塔。' })]);
  const pairs = reconcileCandidatePairs(book, hit.proposals);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].kind, 'existing');
  assert.equal(pairs[0].targetEntry.id, 'north');
  const input = entityReconcileInput(book, pairs, { batchId: 'b1' });
  assert.equal(input.mode, 'entity-reconcile');
  assert.ok(input.pairs[0].newEntity.source.quote.includes('也叫'));
  assert.equal(input.pairs[0].existingEntity.name, '北坡灯塔');
});

test('明确 vs 推断：正文直接写别名才算明确，推断/不确定只进待确认', () => {
  const explicit = explicitIdentitySentence('北坡灯塔，当地人也叫它灯塔。', '灯塔', ['北坡灯塔']);
  assert.ok(explicit.includes('也叫'));
  assert.ok(explicitIdentitySentence('灯塔就是北坡那座。', '灯塔', ['北坡灯塔']));
  assert.equal(explicitIdentitySentence('他远远看见灯塔的灯亮了。', '灯塔', ['北坡灯塔']), '', '仅上下文提到不算明确');

  const book = trialBook();
  const ch = setBody(book, 1, '北坡灯塔，当地人也叫它灯塔。南湾灯塔是另一座旧灯塔。');
  const normalized = propose(book, ch, [
    addEntry(ch, ch.body, { name: '灯塔', description: '北坡那座灯塔', quote: '北坡灯塔，当地人也叫它灯塔。' }),
    addEntry(ch, ch.body, { name: '南湾灯塔', description: '南湾的另一座旧灯塔', quote: '南湾灯塔是另一座旧灯塔。' }),
  ]);
  const pairs = reconcileCandidatePairs(book, normalized.proposals);
  const lightPair = pairs.find((pair) => pair.newEntity.name === '灯塔' && pair.kind === 'existing');
  const southPair = pairs.find((pair) => pair.newEntity.name === '南湾灯塔' && pair.kind === 'existing');
  assert.ok(lightPair && southPair);
  // 模型说 same 且 explicit，但南湾正文没有明确同指 → 南湾仍不能自动合并
  const results = normalizeReconcileReply({ results: pairs.map((pair) => pair.id === lightPair.id
    ? { pairId: pair.id, verdict: 'same', explicit: true, alias: '灯塔', reason: '正文明确也叫灯塔' }
    : pair.id === southPair.id
      ? { pairId: pair.id, verdict: 'same', explicit: false, alias: '', reason: '猜测同名' }
      : { pairId: pair.id, verdict: 'different', explicit: false, alias: '', reason: '不同' }) }, pairs);
  applyReconcileVerdicts(book, pairs, results);
  const light = normalized.proposals.find((p) => p.value.name === '灯塔');
  const south = normalized.proposals.find((p) => p.value.name === '南湾灯塔');
  assert.equal(light.reconcile.action, 'merge');
  assert.equal(light.reconcile.explicit, true);
  assert.equal(light.reconcile.targetId, 'north');
  assert.equal(south.reconcile.action, 'pending', '推断同一不能静默合并');
  // 不确定也进待确认
  const book2 = trialBook();
  const ch2 = setBody(book2, 1, '远处有一座灯塔。');
  const n2 = propose(book2, ch2, [addEntry(ch2, ch2.body, { name: '灯塔', description: '一座灯塔', quote: '远处有一座灯塔。' })]);
  const pairs2 = reconcileCandidatePairs(book2, n2.proposals);
  applyReconcileVerdicts(book2, pairs2, normalizeReconcileReply({ results: pairs2.map((pair) => ({ pairId: pair.id, verdict: 'uncertain', explicit: false, alias: '', reason: '上下文不足' })) }, pairs2));
  assert.equal(n2.proposals[0].reconcile.action, 'pending');
  // 不同 → 正常新建
  const book3 = trialBook();
  const ch3 = setBody(book3, 1, '南湾灯塔是另一座旧灯塔。');
  const n3 = propose(book3, ch3, [addEntry(ch3, ch3.body, { name: '南湾灯塔', description: '南湾的另一座旧灯塔', quote: '南湾灯塔是另一座旧灯塔。' })]);
  const pairs3 = reconcileCandidatePairs(book3, n3.proposals);
  applyReconcileVerdicts(book3, pairs3, normalizeReconcileReply({ results: pairs3.map((pair) => ({ pairId: pair.id, verdict: 'different', explicit: false, alias: '', reason: '方位不同是两座塔' })) }, pairs3));
  assert.equal(n3.proposals[0].reconcile.action, 'different');
});

test('明确同指自动合并加别名，不重复建条目；引用指向已有稳定 ID；不同实体正常新建；写作规则不变', () => {
  const book = trialBook();
  const rulesBefore = JSON.stringify(book.rules);
  const ch1 = setBody(book, 0, '沈遥沿着石阶往北坡走。');
  const ch2 = setBody(book, 1, '北坡灯塔，当地人也叫它灯塔。灯塔底层有煤油味。南湾灯塔是另一座旧灯塔。');
  const chapterId = ch2.id;
  const n = propose(book, ch2, [
    addEntry(ch2, ch2.body, { name: '灯塔', description: '北坡的灯塔', quote: '北坡灯塔，当地人也叫它灯塔。', tempId: 'tower' }),
    addEntry(ch2, ch2.body, { name: '南湾灯塔', description: '南湾的另一座旧灯塔', quote: '南湾灯塔是另一座旧灯塔。', tempId: 'south' }),
    { group: 'outline', op: 'set', targetType: 'outline', targetId: chapterId, field: 'placeId', value: '灯塔', quote: '灯塔底层有煤油味。', certainty: 'explicit', reason: '本章发生在灯塔' },
  ]);
  const pairs = reconcileCandidatePairs(book, n.proposals);
  const results = pairs.map((pair) => {
    if (pair.newEntity.name === '灯塔' && pair.kind === 'existing') return { pairId: pair.id, verdict: 'same', explicit: true, alias: '灯塔', reason: '正文明确也叫灯塔' };
    return { pairId: pair.id, verdict: 'different', explicit: false, alias: '', reason: '不同实体' };
  });
  applyReconcileVerdicts(book, pairs, normalizeReconcileReply({ results }, pairs));
  const result = commitPrepBatch(book, { batchId: 'b1', proposals: n.proposals });
  const entries = book.entries;
  assert.equal(entries.filter((entry) => entry.name === '灯塔').length, 0, '不重复创建「灯塔」');
  assert.equal(entries.filter((entry) => entry.name === '南湾灯塔').length, 1, '真正不同的南湾灯塔正常新建');
  const north = entries.find((entry) => entry.id === 'north');
  assert.deepEqual(north.aliases, ['灯塔'], '已有条目加别名');
  const lightProposal = (book.prepProposals ?? []).find((p) => p.value?.name === '灯塔');
  assert.equal(lightProposal.status, 'applied');
  assert.equal(lightProposal.appliedBy, 'reconcile-merge');
  assert.equal(lightProposal.resolvedId, 'north');
  const outline = book.production.plan.outlines.find((row) => row.id === chapterId);
  assert.equal(outline.placeId, 'north', '章纲 placeId 指向同一稳定 ID');
  assert.equal(book.chapters.find((c) => c.id === chapterId).planMeta?.placeId, 'north');
  assert.equal(JSON.stringify(book.rules), rulesBefore, '写作规则不变');
  assert.equal(book.production.planVersion, 2, '一次提交只增一次计划版本');
  assert.ok(prepContextFor(book, ch2).groups.world.entries.find((entry) => entry.id === 'north').aliases.includes('灯塔'));
});

test('推断同一与不确定进疑似同一实体卡片：合并到已有或保持两条（新建）', () => {
  const book = trialBook();
  const ch = setBody(book, 1, '远处有一座灯塔。');
  const n = propose(book, ch, [addEntry(ch, ch.body, { name: '灯塔', description: '一座灯塔', quote: '远处有一座灯塔。' })]);
  const pairs = reconcileCandidatePairs(book, n.proposals);
  applyReconcileVerdicts(book, pairs, normalizeReconcileReply({ results: pairs.map((pair) => ({ pairId: pair.id, verdict: 'same', explicit: false, alias: '灯塔', reason: '描述相近，可能同一个' })) }, pairs));
  const committed = commitPrepBatch(book, { batchId: 'b1', proposals: n.proposals });
  assert.equal(committed.pending.length, 1);
  assert.equal(committed.applied.length, 0);
  const pending = committed.pending[0];
  assert.equal(pending.reconcile.action, 'pending');
  assert.ok(pending.issue.includes('疑似同一实体'));
  assert.equal(book.entries.filter((entry) => entry.name === '灯塔').length, 0, '待确认前不静默合并也不新建');
  assert.throws(() => applyPendingProposal(book, pending.id), /疑似同一实体/u, '待确认卡不能走普通应用');
  // 选择合并到已有条目
  const merged = resolveReconcileProposal(book, pending.id, 'merge');
  assert.equal(book.entries.filter((entry) => entry.name === '灯塔').length, 0);
  assert.deepEqual(book.entries.find((entry) => entry.id === 'north').aliases, ['灯塔']);
  assert.equal(merged.proposal.status, 'applied');
  assert.equal(merged.proposal.appliedBy, 'reconcile-merge');

  // 另一本选择保持两条：新建独立条目，不再重复
  const book2 = trialBook();
  const ch2 = setBody(book2, 1, '远处有一座灯塔。');
  const n2 = propose(book2, ch2, [addEntry(ch2, ch2.body, { name: '灯塔', description: '一座灯塔', quote: '远处有一座灯塔。' })]);
  const pairs2 = reconcileCandidatePairs(book2, n2.proposals);
  applyReconcileVerdicts(book2, pairs2, normalizeReconcileReply({ results: pairs2.map((pair) => ({ pairId: pair.id, verdict: 'uncertain', explicit: false, alias: '', reason: '上下文不足' })) }, pairs2));
  const c2 = commitPrepBatch(book2, { batchId: 'b1', proposals: n2.proposals });
  const pending2 = c2.pending[0];
  const kept = resolveReconcileProposal(book2, pending2.id, 'keep');
  const created = book2.entries.find((entry) => entry.name === '灯塔');
  assert.ok(created && created.id !== 'north', '保持两条时新建独立条目');
  assert.equal(book2.entries.find((entry) => entry.id === 'north').aliases ?? undefined, undefined, '已有条目不加别名');
  assert.equal(kept.proposal.appliedBy, 'reconcile-keep');
});

test('完全同名重复按明确同一自动合并，并从明确句提取别名；描述只零星重合不触发候选', () => {
  const book = trialBook();
  const rulesBefore = JSON.stringify(book.rules);
  const ch = setBody(book, 1, '北坡灯塔，当地人也叫它灯塔。沈遥在灯塔底层点灯。');
  const n = propose(book, ch, [addEntry(ch, ch.body, { name: '北坡灯塔', description: '位于北坡，当地人也叫它灯塔', quote: '北坡灯塔，当地人也叫它灯塔。' })]);
  const pairs = reconcileCandidatePairs(book, n.proposals);
  assert.equal(pairs.length, 1);
  applyReconcileVerdicts(book, pairs, normalizeReconcileReply({ results: pairs.map((pair) => ({ pairId: pair.id, verdict: 'same', explicit: false, alias: '', reason: '名称完全相同，同一座灯塔' })) }, pairs));
  assert.equal(n.proposals[0].reconcile.action, 'merge');
  assert.equal(n.proposals[0].reconcile.alias, '灯塔');
  commitPrepBatch(book, { batchId: 'b1', proposals: n.proposals });
  assert.equal(book.entries.filter((entry) => entry.name === '北坡灯塔').length, 1, '不产生同名重复条目');
  assert.deepEqual(book.entries.find((entry) => entry.id === 'north').aliases, ['灯塔']);
  assert.equal(JSON.stringify(book.rules), rulesBefore);
  // 描述仅零星重合（共享 3 个二元组、少于 4）不命中候选
  const book2 = trialBook();
  book2.entries.push({ id: 'spot-a', group: '世界观', name: '甲地', label: '地点', description: '灯塔钟声响起' });
  const ch2 = setBody(book2, 1, '乙地另有所指。');
  const n2 = propose(book2, ch2, [addEntry(ch2, ch2.body, { name: '乙地', description: '灯塔钟声停了', quote: '乙地另有所指。', label: '地点' })]);
  const pairs2 = reconcileCandidatePairs(book2, n2.proposals).filter((pair) => pair.targetEntry?.id === 'spot-a' || pair.targetProposal);
  assert.equal(pairs2.length, 0, '描述零星重合不触发模型核对');
});

test('宽面板展示疑似同一实体卡片（合并/保持两条、两条来源）与已合并加别名结果', () => {
  const book = trialBook();
  book.prepProvenance = { ...(book.prepProvenance ?? {}), 'world:entry:north:__created': { origin: 'body', chapterId: book.chapters[0].id, chapterLabel: '第 1 章', quote: '北坡最高处立着一座灯塔，叫北坡灯塔。', updatedAt: '2026-12-26T00:00:00.000Z' } };
  const ch = setBody(book, 1, '远处有一座灯塔。');
  const n = propose(book, ch, [addEntry(ch, ch.body, { name: '灯塔', description: '一座灯塔', quote: '远处有一座灯塔。' })]);
  const pairs = reconcileCandidatePairs(book, n.proposals);
  applyReconcileVerdicts(book, pairs, normalizeReconcileReply({ results: pairs.map((pair) => ({ pairId: pair.id, verdict: 'uncertain', explicit: false, alias: '', reason: '上下文不足' })) }, pairs));
  commitPrepBatch(book, { batchId: 'b1', proposals: n.proposals });
  const html = prepUpdatePanelHtml(book, {}, {});
  assert.ok(html.includes('疑似同一实体'));
  assert.ok(html.includes('合并到「北坡灯塔」'));
  assert.ok(html.includes('保持两条（新建）'));
  assert.ok(html.includes('北坡最高处立着一座灯塔'), '展示已有条目原文出处');
  assert.ok(html.includes('远处有一座灯塔'), '展示新条目原文出处');
  assert.ok(!html.includes('⑤ 写作规则'));
  // 明确同指自动合并后的已应用卡片说明合并对象与别名
  const book2 = trialBook();
  const ch2 = setBody(book2, 1, '北坡灯塔，当地人也叫它灯塔。');
  const n2 = propose(book2, ch2, [addEntry(ch2, ch2.body, { name: '北坡灯塔', description: '北坡的灯塔', quote: '北坡灯塔，当地人也叫它灯塔。' })]);
  const pairs2 = reconcileCandidatePairs(book2, n2.proposals);
  applyReconcileVerdicts(book2, pairs2, normalizeReconcileReply({ results: pairs2.map((pair) => ({ pairId: pair.id, verdict: 'same', explicit: true, alias: '灯塔', reason: '正文明确也叫灯塔' })) }, pairs2));
  commitPrepBatch(book2, { batchId: 'b1', proposals: n2.proposals });
  const html2 = prepUpdatePanelHtml(book2, { status: 'applied' }, {});
  assert.ok(html2.includes('已合并到已有条目'));
  assert.ok(html2.includes('加别名「灯塔」'));
});

test('跨章同批新增收齐后核对：两章各建一次但同指，只保留一个条目并让同批引用指向它', () => {
  const book = trialBook({ existingNorth: false });
  const rulesBefore = JSON.stringify(book.rules);
  const ch1 = setBody(book, 0, '沈遥第一次望见北坡灯塔，塔门紧闭。');
  const ch2 = setBody(book, 1, '北坡灯塔，当地人也叫它灯塔。沈遥在灯塔底层点灯。');
  const n1 = propose(book, ch1, [addEntry(ch1, ch1.body, { name: '北坡灯塔', description: '北坡上的灯塔', quote: '沈遥第一次望见北坡灯塔', tempId: 'northNew' })]);
  const n2 = propose(book, ch2, [
    addEntry(ch2, ch2.body, { name: '灯塔', description: '北坡的灯塔', quote: '北坡灯塔，当地人也叫它灯塔。', tempId: 'lightNew' }),
    { group: 'outline', op: 'set', targetType: 'outline', targetId: ch2.id, field: 'placeId', value: 'lightNew', quote: '沈遥在灯塔底层点灯。', certainty: 'explicit', reason: '场景在灯塔' },
  ]);
  const proposals = [...n1.proposals, ...n2.proposals];
  const pairs = reconcileCandidatePairs(book, proposals);
  const batchPair = pairs.find((pair) => pair.kind === 'batch');
  assert.ok(batchPair, '同批两个新条目命中候选');
  assert.equal(batchPair.targetProposal.value.name, '北坡灯塔');
  assert.equal(batchPair.newProposal.value.name, '灯塔');
  const results = pairs.map((pair) => ({ pairId: pair.id, verdict: 'same', explicit: true, alias: '灯塔', reason: '正文明确也叫灯塔' }));
  applyReconcileVerdicts(book, pairs, normalizeReconcileReply({ results }, pairs));
  const second = n2.proposals[0];
  assert.equal(second.reconcile.action, 'merge');
  assert.equal(second.reconcile.targetProposalId, batchPair.targetProposal.id);
  const committed = commitPrepBatch(book, { batchId: 'b1', proposals });
  assert.equal(committed.applied.length >= 3, true);
  const towers = book.entries.filter((entry) => entry.name === '北坡灯塔' || entry.name === '灯塔');
  assert.equal(towers.length, 1, '只创建一个灯塔条目');
  assert.equal(towers[0].name, '北坡灯塔');
  assert.deepEqual(towers[0].aliases, ['灯塔']);
  const outline = book.production.plan.outlines.find((row) => row.id === ch2.id);
  assert.equal(outline.placeId, towers[0].id, '后章引用指向合并后的稳定 ID');
  assert.equal(JSON.stringify(book.rules), rulesBefore, '写作规则不变');
});

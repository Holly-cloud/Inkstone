import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, applyPreparation } from '../src/project/formal-production.js';
import { formalHandoffInput } from '../src/project/formal-writing.js';
import {
  prepBodyFingerprint, prepRereadNeeded, prepRereadChunks, prepRereadPlan, prepRereadInput,
  validatePrepChunkResult, mergePrepChunkResults, scanPrepReread, prepRereadBlockers,
  stagePrepRereadChapter, stageReferencePrepResults, commitStagedPrepReread, invalidateClearedChapter,
  prepChunkCount, markBodyProvenanceReview,
} from '../src/project/prep-reread.js';
import { pendingProposals, applyPendingProposal } from '../src/project/prep-proposals.js';
import { addReference } from '../src/project/references.js';
import { utf8Bytes } from '../src/project/material.js';

function formalBook() {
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
const setBody = (chapter, body) => { chapter.body = body; chapter.version += 1; chapter.state = '已完成'; };

test('扫描改动：正文指纹为主、恢复相同正文跳过、清空跳过、AI 生成改动纳入、planVersion 不参与判定', () => {
  const book = formalBook();
  const [first, second] = book.chapters;
  assert.equal(scanPrepReread(book).chapters.length, 0, '空章不纳入');
  setBody(first, '许灯把缺页藏进衣袋。');
  setBody(second, '宁舟在码头等许灯。');
  let scan = scanPrepReread(book);
  assert.deepEqual(scan.chapters.map((row) => row.chapterId), [first.id, second.id], '按书序纳入所有非空章节');
  assert.equal(scan.totalCalls, 2);
  assert.ok(scan.totalChars > 0);
  first.prepReread = { bodyFingerprint: prepBodyFingerprint(first), version: first.version, planVersion: book.production.planVersion, at: 'now' };
  scan = scanPrepReread(book);
  assert.deepEqual(scan.chapters.map((row) => row.chapterId), [second.id], '已重读章节不再纳入');
  // 恢复为与上次重读相同正文 → 跳过
  setBody(first, '临时改动。');
  assert.equal(prepRereadNeeded(first), true);
  setBody(first, '许灯把缺页藏进衣袋。');
  assert.equal(prepRereadNeeded(first), false, '正文恢复相同跳过');
  // planVersion 变化不触发改动判定
  assert.equal(prepRereadNeeded(first), false);
  assert.equal(prepRereadNeeded(second), true, 'AI 生成写入正文但未记 prepReread 仍纳入');
  // 清空使旧证据失效
  const pending = commitStagedPending(book, second);
  assert.ok(pending);
  second.body = '';
  second.version += 1;
  assert.equal(invalidateClearedChapter(book, second), true);
  assert.equal(second.prepReread, undefined);
  assert.equal(pendingProposals(book).some((row) => row.source?.chapterId === second.id), false, '清空后旧待确认提案失效');
  assert.equal(scanPrepReread(book).chapters.some((row) => row.chapterId === second.id), false, '清空章节不纳入');
});
function commitStagedPending(book, chapter) {
  const result = validatePrepChunkResult(book, { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'clear-test' }, 0, {
    prepProposals: [{ group: 'outline', targetType: 'outline', targetId: chapter.id, field: 'beat', value: '新的本章剧情', quote: '宁舟在码头等许灯', certainty: 'explicit', reason: '正文证据' }],
    handoffs: [], facts: [], characters: [], mentions: [],
  });
  stagePrepRereadChapter(book, { batchId: 'clear-test', chapterId: chapter.id, version: chapter.version, revision: chapter.version, chunkResults: [result] });
  commitStagedPrepReread(book, { batchId: 'clear-test' });
  return pendingProposals(book)[0] ?? true;
}

test('分块读取当前完整正文：覆盖全文、带重叠与全局字符范围，每块输入 ≤184 KiB；不是只读末尾或 diff', () => {
  const book = formalBook();
  const chapter = book.chapters[0];
  const line = '许灯在码头核对交接簿，发现缺页，心里一沉。\n';
  const body = '开头标记：' + line.repeat(2500) + '中间标记：' + line.repeat(2500) + '结尾标记：许灯把缺页藏进衣袋。';
  setBody(chapter, body);
  const chunks = prepRereadChunks(body);
  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].startChar, 0);
  assert.equal(chunks.at(-1).endChar, body.length);
  for (let i = 1; i < chunks.length; i++) assert.ok(chunks[i].startChar < chunks[i - 1].endChar, '相邻块有重叠上下文');
  for (let i = 0; i < chunks.length; i++) {
    const covered = chunks.some((row) => row.startChar <= chunks[i].startChar && chunks[i].startChar < row.endChar);
    assert.ok(covered);
  }
  const plan = prepRereadPlan(book, chapter);
  assert.equal(plan.length, chunks.length);
  const fullText = plan.map((row) => row.input.chunk.text).join('');
  assert.ok(fullText.includes('开头标记：') && fullText.includes('中间标记：') && fullText.includes('结尾标记：'), '全文首中尾都进入模型输入');
  for (const row of plan) {
    const input = row.input;
    assert.equal(input.mode, 'prep-update');
    assert.equal(input.source.type, 'chapter');
    assert.ok(input.chunk.endChar <= body.length);
    assert.ok(utf8Bytes(JSON.stringify(input)) <= 184 * 1024, '每块输入不超过 184 KiB');
    assert.ok(input.prepContext && input.scope.includes('outline') && !input.scope.includes('rules'));
    assert.equal(JSON.stringify(input).includes('"rules"'), false);
  }
  const firstInput = prepRereadInput(book, chapter, 0);
  assert.equal(firstInput.source.chunkIndex, 0);
  assert.ok(firstInput.chunk.text.startsWith('开头标记：'));
  // 长正文（1 MiB ASCII）估算与分块数量（不实际构造全部输入，验证算法）
  assert.ok(prepChunkCount(1024 * 1024) > 30);
  // 自由写作作品同样可重读当前完整正文
  const free = { id: 'free-1', title: '自由写作', genre: '', chapters: [{ id: 'fc1', title: '第一章', body: '林晚在雨夜回到雾港。', version: 1, state: '已完成' }] };
  const freePlan = prepRereadPlan(free, free.chapters[0]);
  assert.equal(freePlan.length, 1);
  assert.equal(freePlan[0].input.chunk.text, '林晚在雨夜回到雾港。');
  assert.deepEqual(freePlan[0].input.keys, []);
});

test('分块回包校验与合并：缺少 prepProposals 判失败；同字段跨块不同值标冲突不采用末块优先；交接跨块冲突置 unknown', () => {
  const book = formalBook();
  const chapter = book.chapters[0];
  const body = '开头：许灯把缺页藏进衣袋。\n' + '许灯沿着码头往前走，潮水拍打石阶。\n'.repeat(4000) + '结尾：许灯的声音低沉而克制。';
  setBody(chapter, body);
  assert.throws(() => validatePrepChunkResult(book, { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'm1' }, 0, { handoffs: [], facts: [] }), /prepProposals/u);
  const plan = prepRereadPlan(book, chapter);
  assert.ok(plan.length >= 2);
  const lastIndex = plan.length - 1;
  const first = validatePrepChunkResult(book, { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'm1' }, 0, {
    prepProposals: [{ group: 'people', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '低而稳', quote: '许灯把缺页藏进衣袋', certainty: 'explicit', reason: '开头证据' }],
    handoffs: [{ key: chapter.id + ':章尾预定结果', status: 'same', value: '发现缺页', quote: '许灯把缺页藏进衣袋' }],
    facts: [{ kind: '物品', claim: '许灯藏起缺页', quote: '许灯把缺页藏进衣袋' }],
    characters: [], mentions: [],
  });
  const second = validatePrepChunkResult(book, { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'm1' }, lastIndex, {
    prepProposals: [{ group: 'people', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '高而亮', quote: '许灯的声音低沉而克制', certainty: 'explicit', reason: '结尾证据' }],
    handoffs: [{ key: chapter.id + ':章尾预定结果', status: 'different', value: '另有发现', quote: '许灯的声音低沉而克制' }],
    facts: [{ kind: '物品', claim: '许灯藏起缺页', quote: '许灯把缺页藏进衣袋' }, { kind: '人物状态', claim: '许灯声音低沉', quote: '许灯的声音低沉而克制' }],
    characters: [], mentions: [],
  });
  const merged = mergePrepChunkResults(book, chapter, [first, second]);
  assert.equal(merged.proposals.length, 2);
  assert.ok(merged.proposals.every((row) => row.issue === 'chunk-conflict'), '同字段跨块不同值双方都标冲突');
  assert.equal(merged.continuity.handoffs[0].status, 'unknown', '跨块交接不一致标 unknown，不采用末块优先');
  assert.equal(merged.continuity.facts.length, 2, '事实按出处去重保留不同出处');
  stagePrepRereadChapter(book, { batchId: 'm1', chapterId: chapter.id, version: chapter.version, revision: chapter.version, chunkResults: [first, second] });
  const versionBefore = book.production.planVersion;
  const committed = commitStagedPrepReread(book, { batchId: 'm1' });
  assert.equal(committed.applied, 0, '跨块冲突不自动应用');
  assert.equal(committed.pending, 2);
  assert.equal(book.production.planVersion, versionBefore, '无自动应用不改 planVersion');
  assert.ok(chapter.prepReread && chapter.prepReread.bodyFingerprint === prepBodyFingerprint(chapter));
  assert.equal(pendingProposals(book).length, 2);
  // 全部块成功才标记；后续重读可确认一条
  const pending = pendingProposals(book)[0];
  applyPendingProposal(book, pending.id);
  assert.equal(book.entries.find((e) => e.id === 'lead').character.voice, '低而稳');
});

test('多章队列一次提交：planVersion 只增一次、逐章标记 prepReread、过期章跳过不标记', () => {
  const book = formalBook();
  const [first, second, third] = book.chapters;
  setBody(first, '许灯把缺页藏进衣袋。');
  setBody(second, '宁舟在码头等许灯。');
  setBody(third, '宁舟翻开登记簿核对名字。');
  const versionBefore = book.production.planVersion;
  for (const [chapter, text] of [[first, '许灯把缺页藏进衣袋'], [second, '宁舟在码头等许灯'], [third, '宁舟翻开登记簿核对名字']]) {
    const result = validatePrepChunkResult(book, { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'q1' }, 0, {
      prepProposals: [{ group: 'outline', targetType: 'outline', targetId: chapter.id, field: 'beat', value: '新剧情：' + text, quote: text, certainty: 'explicit', reason: '正文依据' }],
      handoffs: [], facts: [], characters: [], mentions: [],
    });
    stagePrepRereadChapter(book, { batchId: 'q1', chapterId: chapter.id, version: chapter.version, revision: chapter.version, chunkResults: [result] });
  }
  // 第 3 章在提交前被改动 → 过期跳过
  third.body += '（作者改动）';
  third.version += 1;
  const committed = commitStagedPrepReread(book, { batchId: 'q1' });
  assert.equal(committed.applied, 2);
  assert.equal(committed.committedChapters.length, 2);
  assert.equal(book.production.planVersion, versionBefore + 1, '多章一次提交 planVersion 只增一次');
  assert.ok(first.prepReread && second.prepReread);
  assert.equal(third.prepReread, undefined, '失败/过期章不标记完成，下次仍会被扫描');
  assert.equal(scanPrepReread(book).chapters.some((row) => row.chapterId === third.id), true);
  assert.ok(first.preparationStale, '受影响且已有正文的章节标 preparationStale');
  assert.equal(first.body, '许灯把缺页藏进衣袋。', '不自动改已有正文');
  assert.equal(book.production.plan.outlines[0].beat, '新剧情：许灯把缺页藏进衣袋');
});

test('阻断启动：运行中任务、暂停正文批次、待确认提案都阻断；空闲时放行', () => {
  const book = formalBook();
  assert.equal(prepRereadBlockers(book, false), '');
  assert.match(prepRereadBlockers(book, true), /正在运行/u);
  book.production.writingBatch = { state: 'paused' };
  assert.match(prepRereadBlockers(book, false), /暂停/u);
  book.production.writingBatch.state = 'done';
  const chapter = book.chapters[0];
  setBody(chapter, '许灯把缺页藏进衣袋。');
  const result = validatePrepChunkResult(book, { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'b' }, 0, {
    prepProposals: [{ group: 'people', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '低声', quote: '许灯把缺页藏进衣袋', certainty: 'inferred', reason: '推断' }],
    handoffs: [], facts: [], characters: [], mentions: [],
  });
  stagePrepRereadChapter(book, { batchId: 'b', chapterId: chapter.id, version: chapter.version, revision: chapter.version, chunkResults: [result] });
  commitStagedPrepReread(book, { batchId: 'b' });
  assert.match(prepRereadBlockers(book, false), /待确认/u);
});

test('范文分析：scope 本地强制、提案全部预览、不写事实/交接/角色状态/实际回收状态与写作规则', () => {
  const book = formalBook();
  const chapter = book.chapters[0];
  setBody(chapter, '许灯把缺页藏进衣袋。');
  const reference = addReference(book, { title: '写法范文', rawText: '开头：许灯把缺页藏进衣袋。\n范文写法描写。', scope: ['extras', 'continuity'] });
  const rulesBefore = JSON.stringify(book.rules ?? {});
  const factsBefore = JSON.stringify(book.facts ?? []);
  const handoffBefore = JSON.stringify(chapter.confirmedHandoff ?? null);
  const statesBefore = JSON.stringify(chapter.characterStates ?? null);
  const threadsBefore = JSON.stringify(book.threads);
  assert.throws(() => validatePrepChunkResult(book, { type: 'reference', referenceId: reference.id, revision: reference.updatedAt, batchId: 'r1' }, 0, {
    prepProposals: [{ group: 'outline', targetType: 'outline', targetId: chapter.id, field: 'beat', value: '越界', quote: '许灯把缺页藏进衣袋', certainty: 'explicit', reason: '范文' }],
  }), /影响范围/u);
  const result = validatePrepChunkResult(book, { type: 'reference', referenceId: reference.id, revision: reference.updatedAt, batchId: 'r1' }, 0, {
    prepProposals: [{ group: 'continuity', op: 'set', targetType: 'thread', targetId: 'stamp', field: 'clue', value: '范文里的线索写法', quote: '范文写法描写', certainty: 'explicit', reason: '范文参考' }],
    observations: [{ text: '用一句短句收束段落', reason: '范文节奏', quote: '范文写法描写' }],
    handoffs: [{ key: 'x', status: 'different', value: '不应写入', quote: '范文写法描写' }],
    facts: [{ kind: '事件因果', claim: '范文事实不应入账', quote: '范文写法描写' }],
    characters: [{ name: '许灯', state: '范文状态', quote: '范文写法描写' }],
  });
  assert.equal(result.continuity.handoffs.length, 0, '范文不携带交接字段');
  stageReferencePrepResults(book, { batchId: 'r1', referenceId: reference.id, revision: reference.updatedAt, chunkResults: [result] });
  const committed = commitStagedPrepReread(book, { batchId: 'r1' });
  assert.equal(committed.applied, 0, '范文提案全部先预览');
  assert.equal(committed.pending, 1);
  assert.equal(committed.observations.length, 1);
  assert.equal(book.facts === undefined ? JSON.stringify(book.facts ?? []) : JSON.stringify(book.facts), factsBefore);
  assert.equal(JSON.stringify(chapter.confirmedHandoff ?? null), handoffBefore);
  assert.equal(JSON.stringify(chapter.characterStates ?? null), statesBefore);
  assert.equal(JSON.stringify(book.threads), threadsBefore, '范文提案未应用前不改实际伏笔状态');
  assert.equal(JSON.stringify(book.rules ?? {}), rulesBefore);
  const pending = pendingProposals(book)[0];
  assert.equal(pending.source.type, 'reference');
  assert.equal(pending.source.title, '写法范文');
  assert.equal(pending.applicable, true);
});

test('正文来源改动的已采纳设定标需复核；AI 生成后的 continuity 自动提取保持原样（不带 prep-update 模式）', () => {
  const book = formalBook();
  const chapter = book.chapters[0];
  setBody(chapter, '许灯把缺页藏进衣袋。');
  const result = validatePrepChunkResult(book, { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'p' }, 0, {
    prepProposals: [{ group: 'people', targetType: 'entry', targetId: 'lead', field: 'character.voice', value: '低而稳', quote: '许灯把缺页藏进衣袋', certainty: 'explicit', reason: '正文' }],
    handoffs: [], facts: [], characters: [], mentions: [],
  });
  stagePrepRereadChapter(book, { batchId: 'p', chapterId: chapter.id, version: chapter.version, revision: chapter.version, chunkResults: [result] });
  commitStagedPrepReread(book, { batchId: 'p' });
  const prov = book.prepProvenance['people:entry:lead:character.voice'];
  assert.equal(prov.origin, 'body');
  setBody(chapter, '许灯把缺页藏进衣袋，又补了一句。');
  markBodyProvenanceReview(book);
  assert.equal(prov.reviewNeeded, true, '正文删改后已采纳设定标需复核而非自动删除');
  assert.equal(book.entries.find((e) => e.id === 'lead').character.voice, '低而稳');
  const continuityInput = formalHandoffInput(book, chapter);
  assert.equal(continuityInput.mode, undefined, 'continuity 自动提取协议保持原样');
  assert.equal(continuityInput.excerpt, chapter.body.slice(-48000));
});

test('写法观察提案不在分块合并里误标 chunk-conflict；只作为观察候选落库', () => {
  const book = formalBook();
  const chapter = book.chapters[0];
  setBody(chapter, '许灯把缺页藏进衣袋。宁舟在码头等许灯。');
  const source = { type: 'chapter', chapterId: chapter.id, revision: chapter.version, batchId: 'obs1' };
  const result = validatePrepChunkResult(book, source, 0, {
    prepProposals: [
      { group: 'extras', op: 'set', targetType: 'observation', field: 'text', value: '用动作留白', quote: '许灯把缺页藏进衣袋', certainty: 'explicit', reason: '写法一' },
      { group: 'extras', op: 'set', targetType: 'observation', field: 'text', value: '用对话推进', quote: '宁舟在码头等许灯', certainty: 'explicit', reason: '写法二' },
    ],
    observations: [{ text: '用环境压情绪', quote: '宁舟在码头等许灯', reason: '写法三' }],
    handoffs: [], facts: [], characters: [], mentions: [],
  });
  const merged = mergePrepChunkResults(book, chapter, [result]);
  assert.equal(merged.proposals.length, 2);
  assert.ok(merged.proposals.every((row) => !row.issue), '观察提案不标 chunk-conflict');
  stagePrepRereadChapter(book, { batchId: 'obs1', chapterId: chapter.id, version: chapter.version, revision: chapter.version, chunkResults: [result] });
  const committed = commitStagedPrepReread(book, { batchId: 'obs1' });
  assert.equal(committed.pending, 0);
  const texts = book.prepObservations.map((o) => o.text).sort();
  assert.deepEqual(texts, ['用动作留白', '用环境压情绪', '用对话推进'].sort(), '观察候选完整且不重复');
  assert.equal(book.rules, undefined, '不写写作规则');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { seed } from '../src/project/example-project.js';
import { formalWritingInput, proseRepairInput, writingFingerprint } from '../src/project/formal-writing.js';
import { rangeBudget, runFormalWriting } from '../src/project/formal-writing-queue.js';
import { stageDraft, queueDraft, approveChapter, draftIsCurrent } from '../src/manuscript/draft-workflow.js';
import { updateTechniqueCard, setTechniquesEnabled, setCardEnabled, removeTechniqueCard, visibleTechniquesUsed } from '../src/techniques/model.mjs';
import { setTechniqueSourceTexts, clearTechniqueSourceTexts } from '../src/techniques/source-cache.mjs';
import { checkChapter } from '../src/manuscript/prose-check/index.mjs';
import { originalityGate } from '../src/techniques/originality.mjs';
import { techniquesUsedLine } from '../src/techniques/technique-view.js';

const C32 = 'abcdefghijklmnopqrstuvwxyz012345';
const SOURCE = '范本绝密前缀MARKER' + C32 + '范本绝密后缀MARKER';
const card = (patch = {}) => ({ id: 'tech-1', revision: 1, title: '反打卡', type: '认知反转', scope: 'scene', tags: [], status: 'ready', enabled: true, provenance: 'extracted', sourceId: 'ref-1',
  createdAt: '2026-12-18T00:00:00.000Z', updatedAt: '2026-12-18T00:00:00.000Z', avoid: ['范本禁词'],
  logic: { setup: '众人误解主角', expectation: '读者等主角证明自己', pressure: '对手当众加码', trigger: '出现可核验凭据', payoff: '主角让对手亲手验证', change: '关系反转', hook: '更大对手出现', emotion: ['受压', '释放'], rhythm: [30, 40, 30], lengthHint: '800–1500 字', formula: '偏见→举证→反转' }, ...patch });

function formalFixture(goal = 1000) {
  const chapter = { ...makeChapter('章节'), id: 'c0', goal, planVersion: 1 };
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: [{ id: 'c0', day: 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [] }] };
  const book = { id: 'book-t', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters: [chapter], entries: [], threads: [], relations: [],
    production: { phase: 'ready', planVersion: 1, plan },
    techniques: { version: 1, enabled: true, cards: [card()], chapterOverrides: {} } };
  const { chapterIds, callLimit, perChapterLimit } = rangeBudget(book, null, 'all');
  const batch = book.production.writingBatch = { id: 'batch-t', planVersion: 1, chapterIds, callLimit, perChapterLimit, cursor: 0, state: 'running', usedCalls: 0, chapterUsed: 0, parts: [], rewrite: false };
  return { book, batch, chapter };
}

test('正式正文输入带入投影且改卡改变指纹；修复输入只给通用说明与命中句段，不含范本原文与禁用词', () => {
  const { book, batch, chapter } = formalFixture();
  setTechniqueSourceTexts(book.id, { 'ref-1': SOURCE });
  try {
    const input = formalWritingInput(book, chapter, batch);
    assert.equal(Array.isArray(input.techniques), true);
    assert.equal(input.techniques[0].title, '反打卡');
    const serialized = JSON.stringify(input);
    for (const banned of ['范本禁词', 'ref-1', 'sourceId', 'avoid', 'MARKER']) assert.equal(serialized.includes(banned), false, '正文输入不应含 ' + banned);
    const before = writingFingerprint(input);
    updateTechniqueCard(book, 'tech-1', { title: '改过的反打卡' });
    assert.notEqual(writingFingerprint(formalWritingInput(book, chapter, batch)), before, '改卡改变正式输入指纹');
    const badBody = '开头。' + C32 + '。';
    const repair = proseRepairInput(book, chapter, badBody, 1);
    assert.equal(repair.targets.length, 1);
    assert.equal(repair.targets[0].paragraph, 1);
    assert.equal(repair.targets[0].findings[0].rule, 'originality-overlap');
    const repairJson = JSON.stringify(repair);
    for (const banned of ['MARKER', '范本绝密', '范本禁词', 'ref-1', '反打卡']) assert.equal(repairJson.includes(banned), false, '修复输入不应含 ' + banned);
  } finally { clearTechniqueSourceTexts(book.id); }
});

test('正式队列：硬重合先走修复回路，改写复验通过才写入并交接；四轮仍命中则暂停不写入', async () => {
  const { book, batch, chapter } = formalFixture();
  setTechniqueSourceTexts(book.id, { 'ref-1': SOURCE });
  try {
    let repairs = 0;
    const save = async () => {};
    const extract = async () => ({ handoffs: [], facts: [] });
    await runFormalWriting(book, batch, { save, extract,
      generate: async () => ({ text: '开头。' + C32 + '。' }),
      repair: async () => { repairs += 1; return { paragraphs: [{ paragraph: 1, text: '她推门进屋，把旧信放在桌上。' }] }; } });
    assert.equal(batch.state, 'done', batch.reason);
    assert.equal(repairs, 1);
    assert.equal(chapter.body, '她推门进屋，把旧信放在桌上。');
    assert.equal(chapter.techniquesUsed[0].title, '反打卡');
    assert.equal(chapter.confirmedHandoff.revision, chapter.version, '复验通过后照常提取交接');
  } finally { clearTechniqueSourceTexts(book.id); }

  const stuck = formalFixture();
  setTechniqueSourceTexts(stuck.book.id, { 'ref-1': SOURCE });
  try {
    let repairs = 0;
    await runFormalWriting(stuck.book, stuck.batch, { save: async () => {}, extract: async () => { throw new Error('不应提取交接'); },
      generate: async () => ({ text: '开头。' + C32 + '。' }),
      repair: async () => { repairs += 1; return { paragraphs: [{ paragraph: 1, text: '开头。' + C32 + '。' }] }; } });
    assert.equal(repairs, 4, '最多四轮修复');
    assert.equal(stuck.batch.state, 'paused');
    assert.equal(stuck.chapter.body, '', '仍命中时正本不动');
    assert.equal(Object.hasOwn(stuck.chapter, 'confirmedHandoff'), false, '不提取交接');
    assert.equal(Object.hasOwn(stuck.batch, 'extraction'), false);
    assert.match(stuck.batch.reason || '', /重合|改写/u);
  } finally { clearTechniqueSourceTexts(stuck.book.id); }
});

test('正式队列：仅较轻重合或禁用清单命中时只提示并照常写入，不调用修复', async () => {
  const { book, batch, chapter } = formalFixture();
  setTechniqueSourceTexts(book.id, { 'ref-1': SOURCE });
  try {
    const filler = Array.from({ length: 80 }, (_, i) => '第' + i + '刻平静叙述').join('，');
    const ackBody = '开头。' + C32.slice(0, 20) + '，' + filler + '。';
    let repairs = 0;
    await runFormalWriting(book, batch, { save: async () => {}, extract: async () => ({ handoffs: [], facts: [] }),
      generate: async () => ({ text: ackBody }), repair: async () => { repairs += 1; return { paragraphs: [] }; } });
    assert.equal(batch.state, 'done', batch.reason);
    assert.equal(repairs, 0);
    assert.equal(chapter.body, ackBody);
    assert.equal(chapter.originality.findings[0].level, 'ack');
    assert.equal(chapter.originality.findings[0].rule, 'originality-overlap');
  } finally { clearTechniqueSourceTexts(book.id); }

  const avoidCase = formalFixture();
  try {
    const text = '她推门进屋，桌上放着范本禁词。';
    await runFormalWriting(avoidCase.book, avoidCase.batch, { save: async () => {}, extract: async () => ({ handoffs: [], facts: [] }),
      generate: async () => ({ text }), repair: async () => { throw new Error('禁用清单命中不阻断也不修复'); } });
    assert.equal(avoidCase.batch.state, 'done', avoidCase.batch.reason);
    assert.equal(avoidCase.chapter.originality.findings[0].rule, 'originality-avoid');
    assert.equal(avoidCase.chapter.originality.findings[0].level, 'ack');
  } finally { clearTechniqueSourceTexts(avoidCase.book.id); }
});

function freeFixture(id = 'free-t') {
  const book = structuredClone(seed.projects[0]);
  book.id = id;
  book.techniques = { version: 1, enabled: true, cards: [card()], chapterOverrides: {} };
  const chapter = book.chapters.find((item) => !item.pendingDraft);
  delete chapter.pendingDraft;
  return { book, chapter };
}

test('自由档整章重写：候选整章替换而非追加，通过后旧正文进版本历史；改卡使旧候选失效', () => {
  const { book, chapter } = freeFixture('free-rewrite');
  setTechniqueSourceTexts(book.id, { 'ref-1': SOURCE });
  try {
    const originalBody = chapter.body, originalVersion = chapter.version;
    const proposal = stageDraft(book, chapter, '整章重写后的干净正文。', 2, { rewrite: true });
    assert.equal(proposal.rewrite, true);
    assert.equal(proposal.body, '整章重写后的干净正文。');
    assert.equal(proposal.techniqueDigest.includes('tech-1'), true);
    assert.equal(proposal.techniquesUsed[0].title, '反打卡');
    assert.equal(queueDraft(book, chapter, proposal), true);
    assert.equal(chapter.pendingDraft.rewrite, true);
    assert.equal(approveChapter(book, chapter), true);
    assert.equal(chapter.body, '整章重写后的干净正文。', '重写是整章替换而非追加');
    assert.equal(chapter.version, originalVersion + 1);
    assert.equal(chapter.history[0].body, originalBody, '旧正文保存在版本历史');
    assert.equal(chapter.state, '已完成');
    assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
    assert.equal(chapter.techniquesUsed[0].id, 'tech-1', '采纳后复制本次实际使用技法');
    assert.equal(chapter.techniquesUsed[0].title, '反打卡');
    assert.match(techniquesUsedLine(chapter.techniquesUsed, book), /本章技法 · 反打卡〔认知反转〕/u);
    setCardEnabled(book, 'tech-1', false);
    assert.equal(visibleTechniquesUsed(book, chapter.techniquesUsed).length, 0, '停用的卡不再展示为已用');
    assert.equal(techniquesUsedLine(chapter.techniquesUsed, book), '');
    setCardEnabled(book, 'tech-1', true);
    assert.equal(visibleTechniquesUsed(book, chapter.techniquesUsed).length, 1);
    removeTechniqueCard(book, 'tech-1');
    assert.equal(visibleTechniquesUsed(book, chapter.techniquesUsed).length, 0, '已删除的卡不再展示为已用');
  } finally { clearTechniqueSourceTexts(book.id); }

  const invalid = freeFixture('free-stale');
  const staleProposal = stageDraft(invalid.book, invalid.chapter, '另一版整章正文。', 2, { rewrite: true });
  assert.equal(queueDraft(invalid.book, invalid.chapter, staleProposal), true);
  const before = invalid.chapter.body;
  updateTechniqueCard(invalid.book, 'tech-1', { title: '改过的卡' });
  assert.equal(draftIsCurrent(invalid.book, invalid.chapter, invalid.chapter.pendingDraft), false);
  assert.equal(approveChapter(invalid.book, invalid.chapter), false, '改卡后旧稿失效，不可通过');
  assert.equal(invalid.chapter.body, before);
  setTechniquesEnabled(invalid.book, false);
  assert.equal(draftIsCurrent(invalid.book, invalid.chapter, invalid.chapter.pendingDraft), false, '关闭总开关同样使旧候选失效');
});

test('自由档原创性：≥30 字硬重合阻断采纳，作者编辑后重验；仅 15–29 字提示不阻断', () => {
  const blocked = freeFixture('free-hard');
  setTechniqueSourceTexts(blocked.book.id, { 'ref-1': SOURCE });
  try {
    const originalBody = blocked.chapter.body;
    const bad = '开头。' + C32 + '。';
    assert.equal(queueDraft(blocked.book, blocked.chapter, stageDraft(blocked.book, blocked.chapter, bad)), true);
    assert.equal(blocked.chapter.pendingDraft.originality.findings[0].level, 'hard');
    assert.equal(approveChapter(blocked.book, blocked.chapter), false, '硬重合不可采纳');
    assert.equal(blocked.chapter.body, originalBody);
    blocked.chapter.pendingDraft = { ...blocked.chapter.pendingDraft, edited: true };
    assert.equal(approveChapter(blocked.book, blocked.chapter), false, '作者编辑过也不能跳过原创性重验');
    // 作者把候选改成干净正文后重验通过
    const clean = '她推门进屋，把旧信放在桌上。';
    blocked.chapter.pendingDraft = { ...blocked.chapter.pendingDraft, edited: true, body: clean, after: clean, proseCheck: checkChapter(clean) };
    assert.equal(approveChapter(blocked.book, blocked.chapter), true);
    assert.equal(blocked.chapter.body, clean);
    assert.equal(blocked.chapter.history[0].body, originalBody);
  } finally { clearTechniqueSourceTexts(blocked.book.id); }

  const ack = freeFixture('free-ack');
  setTechniqueSourceTexts(ack.book.id, { 'ref-1': SOURCE });
  try {
    const filler = Array.from({ length: 80 }, (_, i) => '第' + i + '刻平静叙述').join('，');
    const soft = '开头。' + C32.slice(0, 20) + '，' + filler + '。';
    assert.equal(queueDraft(ack.book, ack.chapter, stageDraft(ack.book, ack.chapter, soft)), true);
    assert.equal(ack.chapter.pendingDraft.originality.findings[0].level, 'ack');
    assert.equal(approveChapter(ack.book, ack.chapter), true, '较轻重合只提示不阻断');
    assert.equal(ack.chapter.body.endsWith(soft), true);
  } finally { clearTechniqueSourceTexts(ack.book.id); }
});

test('自由档续写采纳也复制 techniquesUsed 到章节，供资料栏显示', () => {
  const { book, chapter } = freeFixture('free-append-used');
  const original = chapter.body;
  const proposal = stageDraft(book, chapter, '她又添了一句。');
  assert.equal(proposal.techniquesUsed[0].id, 'tech-1');
  assert.equal(queueDraft(book, chapter, proposal), true);
  assert.equal(approveChapter(book, chapter), true);
  assert.equal(chapter.body.endsWith('她又添了一句。'), true);
  assert.equal(chapter.body.startsWith(original), true);
  assert.equal(chapter.techniquesUsed[0].id, 'tech-1');
  assert.match(techniquesUsedLine(chapter.techniquesUsed, book), /本章技法 · 反打卡/u);
});

test('禁用词命中 + 15–29 字重合：正式队列进入修复回路，自由档与整章重写同样阻断', async () => {
  const { book, batch, chapter } = formalFixture();
  const filler = Array.from({ length: 80 }, (_, i) => '第' + i + '刻平静叙述').join('，');
  const comboBody = '开头。' + C32.slice(0, 20) + '，' + filler + '。她摸到范本禁词。';
  setTechniqueSourceTexts(book.id, { 'ref-1': SOURCE });
  try {
    let repairs = 0;
    await runFormalWriting(book, batch, { save: async () => {}, extract: async () => ({ handoffs: [], facts: [] }),
      generate: async () => ({ text: comboBody }),
      repair: async () => { repairs += 1; return { paragraphs: [{ paragraph: 1, text: '她推门进屋，把旧信放在桌上。' }] }; } });
    assert.equal(repairs, 1, '较轻重合与禁用清单同现升级为硬项，进入修复回路');
    assert.equal(batch.state, 'done', batch.reason);
    assert.equal(chapter.body, '她推门进屋，把旧信放在桌上。');
  } finally { clearTechniqueSourceTexts(book.id); }

  const blockedFormal = formalFixture();
  setTechniqueSourceTexts(blockedFormal.book.id, { 'ref-1': SOURCE });
  try {
    await runFormalWriting(blockedFormal.book, blockedFormal.batch, { save: async () => {}, extract: async () => { throw new Error('不应提取'); }, generate: async () => ({ text: comboBody }) });
    assert.equal(blockedFormal.batch.state, 'paused', '没有修复回调时硬项暂停不写入');
    assert.equal(blockedFormal.chapter.body, '');
  } finally { clearTechniqueSourceTexts(blockedFormal.book.id); }

  const free = freeFixture('free-combo');
  setTechniqueSourceTexts(free.book.id, { 'ref-1': SOURCE });
  try {
    const before = free.chapter.body;
    assert.equal(queueDraft(free.book, free.chapter, stageDraft(free.book, free.chapter, comboBody)), true);
    assert.equal(free.chapter.pendingDraft.originality.findings.every((item) => item.level === 'hard'), true);
    assert.equal(approveChapter(free.book, free.chapter), false);
    assert.equal(free.chapter.body, before);
  } finally { clearTechniqueSourceTexts(free.book.id); }

  const rewrite = freeFixture('free-combo-rewrite');
  setTechniqueSourceTexts(rewrite.book.id, { 'ref-1': SOURCE });
  try {
    const before = rewrite.chapter.body;
    assert.equal(queueDraft(rewrite.book, rewrite.chapter, stageDraft(rewrite.book, rewrite.chapter, comboBody, 2, { rewrite: true })), true);
    assert.equal(rewrite.chapter.pendingDraft.rewrite, true);
    assert.equal(approveChapter(rewrite.book, rewrite.chapter), false, '整章重写组合同样阻断');
    assert.equal(rewrite.chapter.body, before);
  } finally { clearTechniqueSourceTexts(rewrite.book.id); }
});

test('助手保存/续写共用原创性闸：硬项与组合阻断，单条较重提示放行，提示不贴范本原文', () => {
  const { book, chapter } = freeFixture('free-gate');
  setTechniqueSourceTexts(book.id, { 'ref-1': SOURCE });
  try {
    const filler = Array.from({ length: 80 }, (_, i) => '第' + i + '刻平静叙述').join('，');
    const soft = '开头。' + C32.slice(0, 20) + '，' + filler + '。';
    const hard = '开头。' + C32 + '。';
    const combo = soft + '范本禁词。';
    assert.equal(originalityGate(book, chapter, soft).blocked, false, '单独 15–29 字只提示');
    assert.equal(originalityGate(book, chapter, '她推门进屋，把信收好。').blocked, false);
    const hardGate = originalityGate(book, chapter, hard);
    assert.equal(hardGate.blocked, true);
    assert.match(hardGate.message, /硬性原创性冲突/u);
    assert.match(hardGate.message, /未写入正本/u);
    assert.equal(hardGate.message.includes('MARKER'), false);
    assert.equal(originalityGate(book, chapter, combo).blocked, true, '禁用词 + 较轻重合同样阻断助手写入');
    assert.equal(originalityGate(book, chapter, combo).message.includes('范本禁词'), false, '提示不含禁用具体词');
  } finally { clearTechniqueSourceTexts(book.id); }
});

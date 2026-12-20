import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  defaultTechniques, techniquesOf, normalizeTechniques, normalizeTechniqueCard, addTechniqueCard, updateTechniqueCard,
  removeTechniqueCard, setTechniquesEnabled, setCardEnabled, setChapterOverride, clearChapterOverride,
  techniquePromptInput, techniqueUsage, techniqueDigestOf, selectTechniqueCards, MAX_PROMPT_CARDS, MAX_PROMPT_CHARS,
} from '../src/techniques/model.mjs';

const card = (id, title, patch = {}) => ({ id, title, type: '认知反转', scope: 'scene', status: 'ready', enabled: true, provenance: 'extracted', sourceId: 'ref-1',
  logic: { setup: '众人误解主角', expectation: '读者等主角证明自己', pressure: '对手加码', trigger: '出现可核验凭据', payoff: '主角让对手亲手验证', change: '关系反转', hook: '更大对手出现', emotion: ['受压', '释放'], rhythm: [30, 40, 30], lengthHint: '800–1500 字', formula: '建立偏见→反向举证→改变关系' },
  avoid: ['原作专名'], ...patch });

function freeBook(techniques, extraChapter = false) {
  const chapters = [{ id: 'c1', title: '一', body: '原稿', beat: '章纲', goal: 1000, version: 1, referenceIds: [], history: [], state: '写作中' }];
  if (extraChapter) chapters.push({ id: 'c2', title: '二', body: '', beat: '', goal: 1000, version: 0, referenceIds: [], history: [], state: '已规划' });
  return { id: 'b1', title: '作品', genre: '悬疑', intro: '简介', guide: '指导', chapters, entries: [{ id: 'e1', name: '林岚', group: '人物' }], threads: [], relations: [], techniques };
}

test('旧作品无 techniques 时读取默认关闭；规范化丢弃未知字段并校验章节覆盖', () => {
  const book = freeBook(undefined, true);
  assert.deepEqual(techniquesOf(book), defaultTechniques());
  const normalized = normalizeTechniques({ enabled: 'yes', unknown: 1, cards: [
    { ...card('tech-1', '公开验伪反打'), evidence: [{ quote: '原文短引' }], sourceText: '范本原文' },
    card('tech-2', '第二张', { status: 'draft', enabled: false }),
    card('tech-1', '重复 ID 丢弃'),
  ], chapterOverrides: { c1: { disabled: true, cardIds: [] }, c2: { cardIds: ['tech-1', 'tech-2', 'tech-1', 'missing'] }, deleted: { disabled: true } } }, { chapterIds: new Set(['c1', 'c2']) });
  assert.equal(normalized.version, 1);
  assert.equal(normalized.enabled, false, '非布尔真值不算开启');
  assert.equal(normalized.cards.length, 2);
  assert.equal(Object.hasOwn(normalized.cards[0], 'evidence'), false);
  assert.equal(Object.hasOwn(normalized.cards[0], 'sourceText'), false);
  assert.equal(Object.hasOwn(normalized.cards[0], 'unknown'), false);
  assert.deepEqual(normalized.chapterOverrides.c1, { disabled: true });
  assert.deepEqual(normalized.chapterOverrides.c2, { cardIds: ['tech-1', 'tech-2'] });
  assert.equal(Object.hasOwn(normalized.chapterOverrides, 'deleted'), false, '不存在的章节覆盖被清掉');
  assert.equal(normalizeTechniqueCard({ ...card('t', '名'), id: '' }), null);
});

test('总开关、草稿卡、停用卡与正式档已通过审阅都不进入投影', () => {
  const book = freeBook({ version: 1, enabled: false, cards: [card('tech-1', '卡一')], chapterOverrides: {} });
  const chapter = book.chapters[0];
  assert.equal(techniquePromptInput(book, chapter), null);
  setTechniquesEnabled(book, true);
  assert.equal(techniquePromptInput(book, chapter).length, 1);
  book.techniques.cards[0].status = 'draft';
  assert.equal(techniquePromptInput(book, chapter), null);
  book.techniques.cards[0].status = 'ready';
  setCardEnabled(book, 'tech-1', false);
  assert.equal(techniquePromptInput(book, chapter), null);
  setCardEnabled(book, 'tech-1', true);
  const formal = freeBook(structuredClone(book.techniques));
  formal.production = { mode: 'formal20', plan: {}, planVersion: 1 };
  formal.chapters[0].state = '已完成';
  assert.equal(techniquePromptInput(formal, formal.chapters[0]), null, '正式档已通过审阅章不再带入');
  const freeDone = freeBook(structuredClone(book.techniques));
  freeDone.chapters[0].state = '已完成';
  assert.equal(techniquePromptInput(freeDone, freeDone.chapters[0]).length, 1, '自由档已通过审阅章仍可供整章重写使用');
});

test('每章默认 1 张、显式覆盖最多 2 张、按章禁用与恢复继承', () => {
  const book = freeBook({ version: 1, enabled: true, cards: [card('tech-1', '卡一'), card('tech-2', '卡二'), card('tech-3', '卡三')], chapterOverrides: {} });
  const chapter = book.chapters[0];
  assert.deepEqual(techniqueUsage(book, chapter).map((item) => item.id), ['tech-1']);
  setChapterOverride(book, 'c1', { cardIds: ['tech-2', 'tech-3', 'tech-1'] });
  assert.deepEqual(book.techniques.chapterOverrides.c1.cardIds, ['tech-2', 'tech-3'], '覆盖最多 2 张并按顺序');
  assert.deepEqual(techniqueUsage(book, chapter).map((item) => item.id), ['tech-2', 'tech-3']);
  assert.equal(MAX_PROMPT_CARDS, 2);
  setChapterOverride(book, 'c1', { disabled: true, cardIds: ['tech-1'] });
  assert.equal(techniqueUsage(book, chapter).length, 0);
  assert.equal(techniquePromptInput(book, chapter), null);
  clearChapterOverride(book, 'c1');
  assert.deepEqual(techniqueUsage(book, chapter).map((item) => item.id), ['tech-1']);
  assert.throws(() => setChapterOverride(book, 'nope', { disabled: true }), /章节不存在/);
});

test('投影总长不超过 1,200 字，超长从末尾舍弃整卡；白名单不含证据、来源、范本名与禁用词', () => {
  const longLogic = Object.fromEntries(['setup', 'expectation', 'pressure', 'trigger', 'payoff', 'change', 'hook'].map((key) => [key, '铺'.repeat(100)]));
  const a = card('tech-1', '公开验伪反打', { logic: { ...card('x', 'y').logic, ...longLogic } });
  const b = card('tech-2', '第二张卡', { logic: { ...card('x', 'y').logic, ...longLogic } });
  const book = freeBook({ version: 1, enabled: true, cards: [a, b], chapterOverrides: { c1: { cardIds: ['tech-1', 'tech-2'] } } });
  const projection = techniquePromptInput(book, book.chapters[0]);
  assert.equal(projection.length, 1, '两张合计超出 1,200 字时只保留第一张');
  assert.ok(JSON.stringify(projection).length <= MAX_PROMPT_CHARS);
  assert.deepEqual(Object.keys(projection[0]).sort(), ['logic', 'title', 'type']);
  const json = JSON.stringify(projection);
  for (const banned of ['evidence', 'sourceId', 'ref-1', '原作专名', '范本原文', '短引', 'avoid']) assert.equal(json.includes(banned), false, '投影不应含 ' + banned);
  assert.deepEqual(techniqueUsage(book, book.chapters[0]).map((item) => item.id), ['tech-1']);
});

test('编辑卡递增 revision 并改变摘要；删卡清掉证据关联的按章覆盖', () => {
  const book = freeBook({ version: 1, enabled: true, cards: [card('tech-1', '卡一'), card('tech-2', '卡二')], chapterOverrides: { c1: { cardIds: ['tech-1', 'tech-2'] } } });
  const chapter = book.chapters[0];
  const before = techniqueDigestOf(book, chapter);
  const updated = updateTechniqueCard(book, 'tech-1', { title: '改名后的卡' });
  assert.equal(updated.revision, 2);
  const after = techniqueDigestOf(book, chapter);
  assert.notEqual(before, after, '改卡后摘要变化使旧草稿失效');
  assert.equal(JSON.stringify(techniquePromptInput(book, chapter)).includes('sourceId'), false);
  assert.equal(removeTechniqueCard(book, 'tech-1'), true);
  assert.deepEqual(book.techniques.chapterOverrides.c1.cardIds, ['tech-2']);
  addTechniqueCard(book, { title: '手工卡', type: '解谜揭露', provenance: 'manual', status: 'ready', logic: { formula: '旧物→核对→揭晓' } });
  assert.equal(book.techniques.cards.at(-1).provenance, 'manual');
  assert.equal(Object.hasOwn(book.techniques.cards.at(-1), 'sourceId'), false);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter, migrateLegacyDraft } from '../src/chapters/chapter-model.js';
import { mergePlanThreads, formalProject } from '../src/project/formal-production.js';
import { formalWritingInput, stageFormalDraft, formalDraftProblem, applyFormalDraft, replaceFormalManually, handoffCurrent, buildPlannedHandoffs, stageFormalExtractionAttempt, commitFormalExtraction } from '../src/project/formal-writing.js';

function fixture() {
  const chapters = ['c0', 'c1'].map((id, i) => ({ ...makeChapter('章节' + (i + 1)), id, goal: 1000, planVersion: 1 }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, title: c.title, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [], beat: '追查旧档', writingBrief: '写得克制',
  })) };
  const book = { id: 'book', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], rules: { items: [] },
    production: { phase: 'ready', planVersion: 1, plan, writingBatch: { id: 'b1', planVersion: 1, chapterIds: ['c0', 'c1'], cursor: 0, state: 'paused', usedCalls: 0, callLimit: 20, chapterUsed: 0, perChapterLimit: 10, parts: [], rewrite: false } } };
  plan.handoffs = buildPlannedHandoffs(book, plan);
  return { book, chapters, plan };
}

const draftOf = (book, chapter, text, options = {}) => {
  const batch = { id: 'b1', planVersion: 1, parts: [], ...options };
  return stageFormalDraft(book, chapter, batch, text, formalWritingInput(book, chapter, batch).inputs);
};

test('正式档生成完成后自动校验并应用为最新正文，状态直接标为已完成且不产生待审稿', () => {
  const { book, chapters: [chapter] } = fixture();
  const text = '雨停了，她把登记簿放回柜中。';
  const draft = draftOf(book, chapter, text);
  assert.equal(formalDraftProblem(book, chapter, draft), '');
  applyFormalDraft(book, chapter, draft);
  assert.equal(chapter.body, text);
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.version, 1);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
  assert.equal(Array.isArray(chapter.writingInputs), true);
});

test('正式档重写自动替换正文并保留旧正文到版本历史与查看旧稿字段', () => {
  const { book, chapters: [chapter] } = fixture();
  const before = '雨停了，她把登记簿放回柜中。';
  Object.assign(chapter, { body: before, state: '已完成', version: 3 });
  const text = '许灯把旧船票折好，塞进外衣内袋。';
  applyFormalDraft(book, chapter, draftOf(book, chapter, text, { rewrite: true }));
  assert.equal(chapter.body, text);
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.previousBody, before);
  assert.equal(chapter.history[0].body, before);
  assert.equal(chapter.history[0].label, 'AI 重写前');
  assert.equal(chapter.version, 4);
});

test('基础校验不通过按本次生成失败处理：不改旧正文、不产生待审稿、不带替选状态', () => {
  const { book, chapters: [chapter] } = fixture();
  const before = structuredClone(chapter);
  const draft = { ...draftOf(book, chapter, '雨停了，她把登记簿放回柜中。'), body: '' };
  assert.match(formalDraftProblem(book, chapter, draft), /正文为空/u);
  assert.throws(() => applyFormalDraft(book, chapter, draft), /正文为空/u);
  assert.deepEqual(chapter, before);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
});

test('原有硬性重核与空正文仍拦截自动应用', () => {
  const { book, chapters: [chapter] } = fixture();
  chapter.recheck = [{ key: '角色状态', reason: '需复核', hard: true }];
  assert.throws(() => applyFormalDraft(book, chapter, draftOf(book, chapter, '雨停了，她把登记簿放回柜中。')), /硬冲突/u);
  chapter.recheck = [];
  const draft = draftOf(book, chapter, '雨停了，她把登记簿放回柜中。');
  assert.throws(() => applyFormalDraft(book, chapter, { ...draft, body: '' }), /为空|占位/u);
});

test('正文应用后自动提取交接、事实与角色状态并直接写入资料，无需人工确认', () => {
  const { book, chapters: [chapter] } = fixture();
  const text = '许灯把登记簿放回柜中，回头看见门框上的刻痕。';
  applyFormalDraft(book, chapter, draftOf(book, chapter, text));
  const attempt = stageFormalExtractionAttempt(book, chapter);
  chapter.handoffAttempt = attempt;
  const review = commitFormalExtraction(book, chapter, attempt, {
    handoffs: [{ key: chapter.id + ':章尾预定结果', status: 'same', quote: '许灯把登记簿放回柜中' }],
    facts: [{ kind: '物品', claim: '登记簿在柜中', quote: '许灯把登记簿放回柜中' }],
    characters: [{ name: '许灯', location: '柜前', quote: '许灯把登记簿放回柜中' }],
    mentions: [],
  });
  assert.equal(review.facts.length, 1);
  assert.equal(book.facts.length, 1);
  assert.equal(book.facts[0].claim, '登记簿在柜中');
  assert.equal(chapter.characterStates.entries[0].name, '许灯');
  assert.equal(chapter.characterStates.entries[0].location, '柜前');
  assert.equal(handoffCurrent(book, chapter), true);
  assert.equal(chapter.handoffAttempt, undefined);
});

test('自动提取失败时正文仍保留已应用最新版与旧稿，并保留重新提取入口', () => {
  const { book, chapters: [chapter] } = fixture();
  const old = '原有正文。';
  Object.assign(chapter, { body: old, state: '已完成', version: 2 });
  const text = '许灯把登记簿放回柜中。';
  applyFormalDraft(book, chapter, draftOf(book, chapter, text, { rewrite: true }));
  const attempt = stageFormalExtractionAttempt(book, chapter);
  chapter.handoffAttempt = attempt;
  assert.throws(() => commitFormalExtraction(book, chapter, attempt, { handoffs: 'bad' }), /交接/);
  delete chapter.handoffAttempt;
  assert.equal(chapter.body, text);
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.history[0].body, old);
  assert.equal(handoffCurrent(book, chapter), false, '未完成提取，仍可点重新提取事实');
  assert.equal(book.facts, undefined);
});

test('自动应用后手改正文保留旧稿，事实与角色状态标记需重新提取', () => {
  const { book, chapters: [chapter] } = fixture();
  const text = '雨停了，她把登记簿放回柜中。';
  applyFormalDraft(book, chapter, draftOf(book, chapter, text));
  const attempt = stageFormalExtractionAttempt(book, chapter);
  chapter.handoffAttempt = attempt;
  commitFormalExtraction(book, chapter, attempt, { handoffs: [], facts: [], characters: [], mentions: [] });
  assert.equal(handoffCurrent(book, chapter), true);
  replaceFormalManually(book, chapter, text + '\n\n她把伞靠在门边。');
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.previousBody, text);
  assert.equal(chapter.history[0].body, text);
  assert.equal(handoffCurrent(book, chapter), false, '改版后需重新提取');
  const nextPlan = { ...book.production.plan, outlines: book.production.plan.outlines.map((row, i) => i ? { ...row, mustDeliver: '换一个章尾结果' } : row) };
  nextPlan.handoffs = buildPlannedHandoffs(book, nextPlan);
  book.production.plan = nextPlan;
  assert.equal(handoffCurrent(book, chapter), false, '计划交接定义变化后旧确认交接失效');
});

test('旧数据里的 pendingDraft 在加载或导入时自动应用为最新正文并保留旧正文', () => {
  const chapter = { ...makeChapter('第一章'), id: 'c1', body: '旧正文', version: 3, state: '写作中', history: [{ id: 'h0', body: '更早正文', label: '作者快照', at: '2026-01-01T00:00:00.000Z' }],
    pendingDraft: { kind: 'draft', projectId: 'b', chapterId: 'c1', revision: 3, contextVersion: 4, after: 'AI 新稿', body: 'AI 新稿', proseCheck: { findings: [] },
      originality: { findings: [{ level: 'ack', rule: 'originality-overlap', paragraph: 1, excerpt: '旧正文', message: '提示', matched: 16 }] } } };
  assert.equal(migrateLegacyDraft(chapter), true);
  assert.equal(chapter.body, 'AI 新稿');
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.version, 4);
  assert.equal(chapter.previousBody, '旧正文');
  assert.equal(chapter.history[0].body, '旧正文');
  assert.equal(chapter.history[0].label, '迁移旧待审稿前');
  assert.equal(chapter.history[1].body, '更早正文');
  assert.equal(chapter.originality.revision, 4);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
  assert.equal(migrateLegacyDraft(chapter), false, '重复迁移幂等');
});

test('旧数据自由写作待审稿新增稿无 body 时按旧正文加新增内容迁移', () => {
  const chapter = { ...makeChapter('第一章'), id: 'c1', body: '旧正文', version: 2, state: '写作中', history: [],
    pendingDraft: { kind: 'draft', projectId: 'b', chapterId: 'c1', revision: 2, contextVersion: 2, after: '续写', rewrite: false } };
  assert.equal(migrateLegacyDraft(chapter), true);
  assert.equal(chapter.body, '旧正文\n\n续写');
  assert.equal(chapter.version, 3);
  assert.equal(chapter.history[0].body, '旧正文');
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
});

test('迁移整改后的章节已完成且保留原有事实提取入口，不是待审状态', () => {
  const book = formalProject({ title: '迁移后作品', genre: '悬疑', premise: '查清旧案。' }, 'formal20');
  const chapter = book.chapters[0];
  Object.assign(chapter, { body: '旧正文', version: 1, state: '写作中', pendingDraft: { kind: 'draft', projectId: book.id, chapterId: chapter.id, revision: 1, contextVersion: 4, after: '旧待审候选正文。', body: '旧待审候选正文。' } });
  migrateLegacyDraft(chapter);
  assert.equal(chapter.body, '旧待审候选正文。');
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.history[0].body, '旧正文');
  assert.equal(handoffCurrent(book, chapter), false, '升级后保留重新提取事实入口');
});

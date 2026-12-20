import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../../src/chapters/chapter-model.js';
import { formalWritingInput, formalDraftStale, canApproveFormal, approveFormalChapter, handoffCurrent } from '../../src/project/formal-writing.js';
import { runFormalWriting } from '../../src/project/formal-writing-queue.js';

function fixture() {
  const chapters = ['c0', 'c1'].map((id, i) => ({ ...makeChapter('迁移第' + (i + 1) + '章'), id, goal: 1000, planVersion: 1, state: '已规划', body: '' }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
    title: c.title, beat: '重设冲突', writingBrief: '写得克制',
  })) };
  const book = { id: 'mig-book', title: '迁书审批', genre: '奇幻', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], rules: { items: [] },
    migration: {}, production: { mode: 'formal20', phase: 'ready', planVersion: 1, plan } };
  const batch = book.production.writingBatch = { id: 'mig-batch', planVersion: 1, chapterIds: ['c0', 'c1'], cursor: 0, state: 'running', usedCalls: 0, callLimit: 20, chapterUsed: 0, perChapterLimit: 10, parts: [], rewrite: false };
  return { book, batch, chapters };
}

test('迁书审批：禁用专名硬栏在进候选前暂停；干净候选通过审阅原子写正本并保存迁书检查与交接', async () => {
  const guard = { available: true, sourceText: '青岚宗山门外的石阶，林阿九把旧木匣抱在怀里。', forbidden: ['林阿九', '青岚宗'] };
  const { book, batch, chapters: [chapter] } = fixture();
  batch.chapterIds = ['c0'];
  const clean = '雨停了，沈砚把契约摊在灯下，逐条核对旧印章，又把纸页轻轻合上。';
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: clean }), migrationGuard: guard });
  assert.equal(batch.state, 'paused');
  assert.equal(chapter.body, '');
  assert.equal(chapter.pendingDraft.migrationCheck.hard, false);
  assert.equal(formalDraftStale(book, chapter), false);
  assert.equal(canApproveFormal(book, chapter, { guard }), true);
  const facts = [{ kind: '物品', claim: '契约上只有旧印章', quote: clean }];
  approveFormalChapter(book, chapter, { handoffs: [], facts }, { expectedDraftId: chapter.pendingDraft.id, guard });
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.body, clean);
  assert.equal(chapter.migrationCheck.revision, chapter.version);
  assert.equal(chapter.migrationCheck.hard, false);
  assert.equal(chapter.migrationCheck.available, true);
  assert.equal(batch.state, 'done');
  assert.equal(book.facts.length, 1);
  assert.equal(handoffCurrent(book, chapter), true);
  assert.equal(JSON.stringify(book).includes('青岚宗'), false);

  const bad = fixture();
  bad.batch.chapterIds = ['c0'];
  const forbidden = '林阿九推门进来，把伞靠在墙边，屋里的灯摇晃了一下。';
  await runFormalWriting(bad.book, bad.batch, { save: async () => {}, generate: async () => ({ text: forbidden }), migrationGuard: guard });
  assert.equal(bad.batch.state, 'paused');
  assert.equal(bad.batch.failureCode, 'semantic');
  assert.equal(bad.chapters[0].body, '');
  assert.equal(bad.chapters[0].pendingDraft, undefined);
  assert.equal(JSON.stringify(bad.book).includes('林阿九'), false);
});

test('迁书审批：原书缺失时标不可用仍可通过；候选过期后不能通过', async () => {
  const guard = { available: true, sourceText: '青岚宗山门外的石阶，林阿九把旧木匣抱在怀里。', forbidden: ['林阿九'] };
  const offline = { available: false, sourceText: '', forbidden: ['林阿九'] };
  const { book, batch, chapters: [chapter] } = fixture();
  batch.chapterIds = ['c0'];
  const clean = '雨停了，沈砚把契约摊在灯下，逐条核对旧印章，又把纸页轻轻合上。';
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: clean }), migrationGuard: offline });
  assert.equal(chapter.pendingDraft.migrationCheck.available, false);
  assert.equal(canApproveFormal(book, chapter, { guard: offline }), true);
  book.rules.items.push({ id: 'r1', text: '少用感叹号', enabled: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(formalDraftStale(book, chapter), true);
  assert.equal(canApproveFormal(book, chapter, { guard: offline }), false);
  assert.throws(() => approveFormalChapter(book, chapter, { handoffs: [], facts: [] }, { guard: offline }), /过期|未通过/);
  book.rules.items = [];
  assert.equal(canApproveFormal(book, chapter, { guard: offline }), true);
  approveFormalChapter(book, chapter, { handoffs: [], facts: [] }, { guard: offline });
  assert.equal(chapter.migrationCheck.available, false);
  assert.match(chapter.migrationCheck.unavailableNote, /旧书原文比对不可用/u);
  assert.equal(chapter.state, '已完成');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../../src/chapters/chapter-model.js';
import { handoffCurrent } from '../../src/project/formal-writing.js';
import { runFormalWriting } from '../../src/project/formal-writing-queue.js';

function fixture() {
  const chapters = ['c0', 'c1'].map((id, i) => ({ ...makeChapter('迁移第' + (i + 1) + '章'), id, goal: 1000, planVersion: 1, state: '已规划', body: '' }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
    title: c.title, beat: '重设冲突', writingBrief: '写得克制',
  })) };
  const book = { id: 'mig-book', title: '迁书自动应用', genre: '奇幻', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], rules: { items: [] },
    migration: {}, production: { mode: 'formal20', phase: 'ready', planVersion: 1, plan } };
  const batch = book.production.writingBatch = { id: 'mig-batch', planVersion: 1, chapterIds: ['c0', 'c1'], cursor: 0, state: 'running', usedCalls: 0, callLimit: 20, chapterUsed: 0, perChapterLimit: 10, parts: [], rewrite: false };
  return { book, batch, chapters };
}

test('迁书正文：干净结果自动校验、自动应用并自动提取；禁用专名硬项按本次失败暂停且不写正文', async () => {
  const guard = { available: true, sourceText: '青岚宗山门外的石阶，林阿九把旧木匣抱在怀里。', forbidden: ['林阿九', '青岚宗'] };
  const { book, batch, chapters: [chapter] } = fixture();
  batch.chapterIds = ['c0'];
  const clean = '雨停了，沈砚把契约摊在灯下，逐条核对旧印章，又把纸页轻轻合上。';
  let extracted = 0;
  await runFormalWriting(book, batch, {
    save: async () => {}, generate: async () => ({ text: clean }), migrationGuard: guard,
    extract: async () => { extracted += 1; return { handoffs: [], facts: [{ kind: '物品', claim: '契约上只有旧印章', quote: clean }] }; },
  });
  assert.equal(extracted, 1);
  assert.equal(batch.state, 'done', batch.reason);
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.body, clean);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
  assert.equal(chapter.migrationCheck.revision, chapter.version);
  assert.equal(chapter.migrationCheck.hard, false);
  assert.equal(chapter.migrationCheck.available, true);
  assert.equal(book.facts.length, 1);
  assert.equal(book.facts[0].claim, '契约上只有旧印章');
  assert.equal(handoffCurrent(book, chapter), true);
  assert.equal(JSON.stringify(book).includes('青岚宗'), false);

  const bad = fixture();
  bad.batch.chapterIds = ['c0'];
  const forbidden = '林阿九推门进来，把伞靠在墙边，屋里的灯摇晃了一下。';
  await runFormalWriting(bad.book, bad.batch, { save: async () => {}, generate: async () => ({ text: forbidden }), extract: async () => assert.fail('硬项拦截后不应提取'), migrationGuard: guard });
  assert.equal(bad.batch.state, 'paused');
  assert.equal(bad.batch.failureCode, 'semantic');
  assert.equal(bad.chapters[0].body, '');
  assert.equal(Object.hasOwn(bad.chapters[0], 'pendingDraft'), false);
  assert.equal(JSON.stringify(bad.book).includes('林阿九'), false);
});

test('迁书正文：原书缺失时标不可用仍自动应用；迁移检查随正文版本保存', async () => {
  const offline = { available: false, sourceText: '', forbidden: ['林阿九'] };
  const { book, batch, chapters: [chapter] } = fixture();
  batch.chapterIds = ['c0'];
  const clean = '雨停了，沈砚把契约摊在灯下，逐条核对旧印章，又把纸页轻轻合上。';
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: clean }), extract: async () => ({ handoffs: [], facts: [] }), migrationGuard: offline });
  assert.equal(batch.state, 'done', batch.reason);
  assert.equal(chapter.body, clean);
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.migrationCheck.available, false);
  assert.match(chapter.migrationCheck.unavailableNote, /旧书原文比对不可用/u);
  assert.equal(chapter.migrationCheck.hard, false);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
});

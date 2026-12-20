import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { mergePlanThreads } from '../src/project/formal-production.js';
import { formalWritingInput, stageFormalDraft, formalDraftStale, canApproveFormal, canApproveCurrentBody, approveFormalChapter, replaceFormalManually, handoffCurrent, buildPlannedHandoffs } from '../src/project/formal-writing.js';

function fixture() {
  const chapters = ['c0', 'c1'].map((id, i) => ({ ...makeChapter('章节' + (i + 1)), id, goal: 1000, planVersion: 1 }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
    title: c.title, beat: '追查旧档', writingBrief: '写得克制',
  })) };
  plan.handoffs = buildPlannedHandoffs({ chapters }, plan);
  const book = { id: 'book', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], rules: { items: [] },
    production: { phase: 'ready', planVersion: 1, plan, writingBatch: { id: 'b1', planVersion: 1, chapterIds: ['c0', 'c1'], cursor: 0, state: 'paused', usedCalls: 0, callLimit: 20, chapterUsed: 0, perChapterLimit: 10, parts: [], rewrite: false } } };
  return { book, chapters, plan };
}

test('候选过期按完整写作输入指纹判定：规则、章纲、计划版变化都过期，无关筹备候选不影响', () => {
  const { book, chapters: [chapter] } = fixture();
  const batch = { id: 'b1', planVersion: 1, parts: [] };
  chapter.pendingDraft = stageFormalDraft(book, chapter, batch, '雨停了，她把登记簿放回柜中。', formalWritingInput(book, chapter, batch).inputs);
  assert.equal(formalDraftStale(book, chapter), false);
  assert.equal(canApproveFormal(book, chapter), true);
  book.rules.items.push({ id: 'r1', text: '少用感叹号', enabled: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(formalDraftStale(book, chapter), true, '规则变化使候选项过期');
  assert.equal(canApproveFormal(book, chapter), false);
  book.rules.items = [];
  assert.equal(formalDraftStale(book, chapter), false, '规则还原后指纹重新一致');
  book.production.pendingPlan = { story: { title: '未应用筹备改动' } };
  assert.equal(formalDraftStale(book, chapter), false, '未应用的无关筹备候选不影响');
  book.production.plan.outlines[0].beat = '改成另一段章纲';
  book.production.plan.outlines[0].writingBrief = '换一种写法';
  assert.equal(formalDraftStale(book, chapter), true, '本章章纲变化使候选过期');
});

test('旧写作中章节可通过当前正文；通过后保持已通过，手改保留历史与旧稿且仍标需重新提取', () => {
  const { book, chapters: [, chapter] } = fixture();
  book.production.writingBatch.cursor = 1;
  const body = '雨停了，她把登记簿放回柜中。';
  Object.assign(chapter, { body, state: '写作中', version: 1 });
  assert.equal(canApproveCurrentBody(book, chapter), true);
  approveFormalChapter(book, chapter, { handoffs: [], facts: [] }, { currentBody: true });
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.body, body);
  assert.equal(chapter.confirmedHandoff.revision, chapter.version);
  assert.equal(book.production.writingBatch.state, 'done');
  assert.equal(handoffCurrent(book, chapter), true);
  replaceFormalManually(book, chapter, body + '\n\n她把伞靠在门边。');
  assert.equal(chapter.state, '已完成', '手改已通过章节保持已通过');
  assert.equal(chapter.previousBody, body);
  assert.equal(chapter.history[0].body, body);
  assert.equal(handoffCurrent(book, chapter), false, '改版后需重新提取');
  const nextPlan = { ...book.production.plan, outlines: book.production.plan.outlines.map((row, i) => i ? { ...row, mustDeliver: '换一个章尾结果' } : row) };
  nextPlan.handoffs = buildPlannedHandoffs(book, nextPlan);
  book.production.plan = nextPlan;
  assert.equal(handoffCurrent(book, chapter), false, '计划交接定义变化后旧确认交接失效');
});

test('通过审阅原子提交：重复调用不重复写事实或推进游标', () => {
  const { book, chapters: [chapter] } = fixture();
  const batch = { id: 'b1', planVersion: 1, parts: [] };
  const text = '雨停了，她把登记簿放回柜中。';
  chapter.pendingDraft = stageFormalDraft(book, chapter, batch, text, formalWritingInput(book, chapter, batch).inputs);
  const draftId = chapter.pendingDraft.id;
  const result = { handoffs: [], facts: [{ kind: '物品', claim: '登记簿在柜中', quote: text }] };
  const merged = mergePlanThreads({ threads: [{ id: 't1', title: '旧线索', clue: '旧线索', secret: '旧真相', setupId: 'c0', payoffId: 'c1', closureIntent: 'close', actualId: 'c2', status: '已回收' }] }, [{ id: 't1', title: '计划改写线索', clue: '新线索', secret: '新真相', setupId: 'c0', payoffId: 'c1', closureIntent: 'close' }]);
  assert.equal(merged[0].title, '计划改写线索');
  assert.equal(merged[0].actualId, 'c2', '按稳定 ID 合并保留实际回收章');
  assert.equal(merged[0].status, '已回收', '按稳定 ID 合并保留作者状态');
  approveFormalChapter(book, chapter, result, { expectedDraftId: draftId });
  assert.equal(book.facts.length, 1);
  assert.equal(book.production.writingBatch.cursor, 1);
  assert.equal(chapter.state, '已完成');
  assert.throws(() => approveFormalChapter(book, chapter, result, { expectedDraftId: draftId }), /待审稿|当前正文/);
  assert.equal(book.facts.length, 1);
  assert.equal(book.production.writingBatch.cursor, 1);
});

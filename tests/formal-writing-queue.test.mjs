import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { formalWritingInput, writingFingerprint } from '../src/project/formal-writing.js';
import { rangeBudget, runFormalWriting } from '../src/project/formal-writing-queue.js';

function fixture(...goals) {
  const chapters = goals.map((goal, i) => ({ ...makeChapter('章节'), id: 'c' + i, goal, planVersion: 1 }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
  })) };
  const book = { id: 'book', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], production: { phase: 'ready', planVersion: 1, plan } };
  const { chapterIds, callLimit, perChapterLimit } = rangeBudget(book, null, 'all');
  const batch = book.production.writingBatch = {
    id: 'batch', planVersion: 1, chapterIds, callLimit, perChapterLimit, cursor: 0, state: 'running', usedCalls: 0, chapterUsed: 0, parts: [], rewrite: false,
  };
  return { book, batch, chapters };
}

test('预算按相邻章位选范围，跳过已有底稿、候选、采纳或定稿', () => {
  const { book, chapters } = fixture(2500, 1250, 1251, 1250, 1250, 1250);
  chapters[1].body = '原正文';
  chapters[3].pendingDraft = {};
  chapters[4].adoption = {};
  chapters[5].state = '已完成';
  assert.deepEqual(rangeBudget(book, 'c1', 'range', 2), {
    chapterIds: ['c2'], skippedIds: ['c1'], estimated: 2, perChapterLimit: 4, callLimit: 4,
  });
  assert.deepEqual(rangeBudget(book, 'c2', 'all').skippedIds, ['c1', 'c3', 'c4', 'c5']);
  assert.deepEqual(rangeBudget(book, 'c1', 'single').chapterIds, []);
  assert.deepEqual(rangeBudget(book, 'c1', 'rewrite', 50).chapterIds, ['c1']);
  assert.deepEqual(rangeBudget(book, 'c5', 'rewrite').skippedIds, ['c5']);
});

test('先保存尝试再发模型，保存半章后可从缺段继续，整章候选和游标一起保存', async () => {
  const { book, batch, chapters } = fixture(2500, 1000);
  const controller = new AbortController();
  let durable, calls = 0;
  const save = async () => { durable = structuredClone(book); };
  const generate = async request => {
    const saved = durable.production.writingBatch;
    const chapter = durable.chapters[saved.cursor];
    assert.deepEqual(request, { projectId: book.id, batchId: batch.id, attemptId: saved.attempt.id });
    assert.equal(saved.attempt.fingerprint, writingFingerprint(formalWritingInput(durable, chapter, saved)));
    assert.equal(saved.attempt.used, ++calls);
    assert.equal(saved.attempt.revision, chapter.version);
    return { text: '正文 ' + calls };
  };
  await runFormalWriting(book, batch, { signal: controller.signal, save, generate, onProgress: progress => {
    if (progress.parts.length) controller.abort();
  } });
  assert.equal(batch.state, 'paused');
  assert.deepEqual(batch.parts, ['正文 1']);
  assert.equal(chapters[0].pendingDraft, undefined);
  await runFormalWriting(book, batch, { save, generate });
  assert.equal(batch.state, 'done');
  assert.equal(durable.production.writingBatch.cursor, 2);
  assert.equal(durable.chapters[0].pendingDraft.body, '正文 1\n\n正文 2');
  assert.equal(durable.chapters[1].pendingDraft.body, '正文 3');
  assert.ok(durable.chapters[1].pendingDraft.inputs.some(input => input.source === 'plan'));
  assert.ok(durable.chapters.every(c => !c.body && c.state === '已规划'));
});

test('限流和超时只重试两次，每次有新尝试并扣额度', async () => {
  const { book, batch, chapters } = fixture(2500);
  const ids = [];
  await runFormalWriting(book, batch, { save: async () => {}, generate: async ({ attemptId }) => {
    ids.push(attemptId);
    throw new Error(ids.length === 1 ? '模型服务限流' : '等待模型超时');
  } });
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
  assert.equal(batch.usedCalls, 3);
  assert.equal(batch.state, 'paused');
  assert.match(batch.reason, /超时/);
  assert.equal(chapters[0].pendingDraft, undefined);
});

test('重试触顶不扩额，报告无需重试', async () => {
  const { book, batch, chapters } = fixture(1000);
  batch.callLimit = 1;
  const save = async () => {};
  await runFormalWriting(book, batch, { save, generate: async () => { throw new Error('模型服务限流'); } });
  assert.equal(batch.callLimit, 1);
  assert.equal(batch.usedCalls, 1);
  assert.equal(batch.state, 'paused');
  assert.match(batch.reason, /上限/);
  const next = fixture(1000);
  await runFormalWriting(next.book, next.batch, { save, generate: async () => ({ report: '需要作者裁决' }) });
  assert.equal(next.batch.state, 'paused');
  assert.equal(next.batch.usedCalls, 1);
  assert.equal(next.batch.reason, '需要作者裁决');
  assert.equal(chapters[0].pendingDraft, undefined);
  assert.equal(next.chapters[0].pendingDraft, undefined);
});

test('迟到回包不能覆盖变化的章节，也不能改动新批次', async () => {
  const { book, batch, chapters } = fixture(1000);
  const save = async () => {};
  await runFormalWriting(book, batch, { save, generate: async () => {
    chapters[0].body = '作者的新正文';
    chapters[0].version += 1;
    return { text: '过期正文' };
  } });
  assert.equal(chapters[0].body, '作者的新正文');
  assert.equal(chapters[0].pendingDraft, undefined);
  assert.equal(batch.state, 'paused');
  const next = fixture(1000);
  const replacement = { ...next.batch, id: 'new-batch' };
  await runFormalWriting(next.book, next.batch, { save, generate: async () => {
    next.book.production.writingBatch = replacement;
    return { text: '过期正文' };
  } });
  assert.equal(next.chapters[0].pendingDraft, undefined);
  assert.equal(replacement.usedCalls, 0);
});

test('重写只替换单章候选，定稿章不发起调用', async () => {
  const { book, batch, chapters: [chapter] } = fixture(1000);
  batch.rewrite = true;
  chapter.body = '现有正文';
  chapter.pendingDraft = { body: '待替换候选' };
  chapter.state = '已完成';
  const save = async () => {};
  const generate = async () => ({ text: '重写候选' });
  await runFormalWriting(book, batch, { save, generate });
  assert.equal(batch.state, 'paused');
  assert.equal(batch.usedCalls, 0);
  assert.equal(chapter.pendingDraft.body, '待替换候选');
  chapter.state = '写作中';
  await runFormalWriting(book, batch, { save, generate });
  assert.equal(batch.state, 'done');
  assert.equal(chapter.body, '现有正文');
  assert.equal(chapter.pendingDraft.body, '重写候选');
});

test('跨重启续跑时拒绝已变化的章节输入', async () => {
  const { book, batch } = fixture(2500);
  const controller = new AbortController();
  const save = async () => {};
  await runFormalWriting(book, batch, { signal: controller.signal, save, generate: async () => ({ text: '旧开头' }),
    onProgress: progress => { if (progress.parts.length) controller.abort(); } });
  const restored = structuredClone(book);
  const checkpoint = restored.production.writingBatch;
  restored.production.plan.outlines[0].mustDeliver = '新章尾';
  await runFormalWriting(restored, checkpoint, { save, generate: async () => assert.fail('不应继续调用') });
  assert.deepEqual(checkpoint.parts, ['旧开头']);
  assert.match(checkpoint.reason, /变化/);
  assert.equal(checkpoint.usedCalls, 1);
});

test('保存失败直接抛出，不能再次修改已回退的旧对象', async () => {
  for (const failAt of [1, 2]) {
    const { book, batch } = fixture(1000);
    const error = new Error('没有 ACK');
    let saves = 0, calls = 0, durable = structuredClone(book), rolledBack;
    await assert.rejects(runFormalWriting(book, batch, { save: async () => {
      if (++saves === failAt) {
        rolledBack = structuredClone(book);
        book.production = durable.production;
        book.chapters = durable.chapters;
        throw error;
      }
      durable = structuredClone(book);
    }, generate: async () => { calls++; return { text: '新稿' }; } }), error);
    assert.equal(calls, failAt - 1);
    assert.equal(saves, failAt);
    assert.equal(book.chapters[0].pendingDraft, undefined);
    assert.deepEqual(batch, rolledBack.production.writingBatch);
  }
});

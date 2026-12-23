import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTrial, trialProject, trialTask } from '../src/project/trial-production.js';
import { lineFor } from '../src/model-access/routes.js';

const fresh = () => trialProject({ title: '合成', genre: '', intro: '', guide: '' }, 3);
const body = [
  '许灯核对完登记资料，才作出决定。',
  '她把旧船票折成两半，塞回口袋。',
  '窗外的雨敲在铁皮棚上，一声比一声低。',
  '登记处的灯管闪了两下，又暗下去。',
  '值班的人抬起头，问她要不要再等一等。',
  '她摇头，说今晚必须把手续办完。',
  '桌上的印章已经凉了，印泥却还没干。',
  '许灯把最后一页翻过去，在落款处停住。',
  '走廊尽头传来拖椅子的声音，很轻。',
  '她签下名字，把笔放回原处。',
].join('');
const signal = () => new AbortController().signal;

test('试用按配置逐章备简纲，完成后自动写入正文，重启不再请求已落盘章节', async () => {
  let book = fresh();
  let snapshot;
  const seen = [];
  const options = { signal: signal(), save: async () => { snapshot = structuredClone(book); }, generate: async (task, input) => {
    assert.equal(task, trialTask);
    assert.equal(lineFor(task), 'deepseek');
    assert.deepEqual(Object.keys(input), ['projectId', 'chapterId', 'ordinal', 'count', 'beat', 'seed', 'continuity', 'protagonist']);
    if (input.ordinal === 2 && seen.length === 1) throw new Error('模拟失败');
    seen.push(input.ordinal);
    return body;
  } };
  await assert.rejects(runTrial(book, options), /模拟失败/);
  assert.equal(snapshot.production.next, 1);
  assert.equal(snapshot.chapters[0].body, body);
  assert.equal(snapshot.chapters[0].state, '已完成');
  assert.equal(Object.hasOwn(snapshot.chapters[0], 'pendingDraft'), false);
  assert.equal(snapshot.chapters[1].body, '');
  assert.equal(snapshot.chapters[2].beat, '');
  assert.equal(snapshot.entries.length, 1);
  book = structuredClone(snapshot);
  seen.push('重启');
  await runTrial(book, options);
  assert.deepEqual(seen, [1, '重启', 2, 3]);
  for (const chapter of book.chapters) {
    assert.equal(chapter.body, body);
    assert.equal(chapter.state, '已完成');
    assert.equal(chapter.version, 1);
    assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
  }
});

test('取消后的迟到回包和存储失败都不写入正文', async () => {
  const book = fresh();
  const controller = new AbortController();
  await assert.rejects(runTrial(book, { signal: controller.signal, save: async () => {}, generate: async () => { controller.abort(); return body; } }), { name: 'AbortError' });
  await assert.rejects(runTrial(book, { signal: signal(), generate: async () => body, save: async (rollback) => { if (rollback) { rollback(); throw new Error('写入失败'); } } }), /写入失败/);
  assert.equal(book.production.next, 0);
  assert.ok(book.chapters.every((chapter) => !chapter.body && !Object.hasOwn(chapter, 'pendingDraft')));
});

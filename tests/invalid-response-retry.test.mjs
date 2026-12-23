import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failureError } from '../src/model-access/failures.js';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { rangeBudget, runFormalWriting } from '../src/project/formal-writing-queue.js';
import { formalProject, formalBasis, nextFormalRequest, inspectFormalReply, formalInput, formalTask } from '../src/project/formal-production.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';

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

const invalidResponse = () => Object.assign(failureError('envelope', '模型服务返回的数据无法读取。'), {
  transportHint: 'invalid-response',
  authorDetail: '网关返回了网页或 HTML 错误页',
  diagnostic: { code: 'invalid-response', failureCode: 'envelope', task: 'formal-chapter', httpStatus: 200,
    responseKind: 'html', responseLabel: '网关返回了网页或 HTML 错误页', preview: '<html>网关错误</html>', previewTruncated: false },
});

test('invalid-response 同线路自动重试一次成功，并计入额度；完成后自动应用并自动提取', async () => {
  const { book, batch, chapters } = fixture(1000);
  const ids = [];
  let calls = 0, extracted = 0;
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async ({ attemptId }) => {
      ids.push(attemptId);
      calls += 1;
      if (calls === 1) throw invalidResponse();
      return { text: '许灯在港口找到了一份登记簿。' };
    },
    extract: async () => { extracted += 1; return { handoffs: [], facts: [] }; },
  });
  assert.equal(calls, 2);
  assert.equal(new Set(ids).size, 2);
  assert.equal(extracted, 1);
  assert.equal(batch.usedCalls, 3, '两次生成调用加一次自动提取都计入额度');
  assert.equal(batch.state, 'done', batch.reason);
  assert.equal(chapters[0].body, '许灯在港口找到了一份登记簿。');
  assert.equal(chapters[0].state, '已完成');
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
  assert.equal(chapters[0].confirmedHandoff.revision, chapters[0].version);
});

test('invalid-response 二次失败按原流程暂停并保留脱敏诊断', async () => {
  const { book, batch, chapters } = fixture(1000);
  const ids = [];
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async ({ attemptId }) => { ids.push(attemptId); throw invalidResponse(); },
  });
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
  assert.equal(batch.usedCalls, 3);
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'envelope');
  assert.deepEqual(batch.diagnostic, invalidResponse().diagnostic);
  assert.match(batch.reason, /模型服务返回的数据无法读取/u);
  assert.match(batch.reason, /网关返回了网页或 HTML 错误页/u);
  assert.match(batch.reason, /已自动重试 2 次仍失败/u);
  assert.match(batch.reason, /更换岗位所用线路或检查线路设置/u);
  assert.equal(chapters[0].body, '');
});

test('筹备解析容错围栏、说明文字和未转义换行', async () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择的代价' }, 'formal60');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  const batch = nextFormalRequest(book);
  const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
  const fenced = inspectFormalReply(book, batch, '以下是结果：\n```json\n' + JSON.stringify({ result }) + '\n```\n请查收。');
  assert.deepEqual(fenced.errors, []);
  const rawText = JSON.stringify({ result });
  const broken = rawText.replace('"opening":"', '"opening":"第一行\n第二行 ');
  const newline = inspectFormalReply(book, batch, broken);
  assert.deepEqual(newline.errors, []);
  assert.match(newline.result.opening, /第一行\n第二行/u);
});

test('筹备解析仍非法时给出位置与原因', () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择的代价' }, 'formal60');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  const batch = nextFormalRequest(book);
  const reply = inspectFormalReply(book, batch, '{"result":{"proposition":"半句');
  assert.equal(reply.failure, 'syntax');
  assert.equal(reply.failureCode, 'syntax');
  assert.match(reply.detail, /回包 JSON 语法错误：JSON 不完整，可能被截断（第 \d+ 个字符附近）/u);
  assert.match(reply.errors[0], /不是合法 JSON：第 \d+ 个字符附近有语法错误（JSON 不完整/u);
});

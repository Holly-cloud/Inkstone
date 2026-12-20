import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runModel, createRedaction, maxOutput, maxStreamOutput } from '../src/model-access/service.mjs';
import { diagnosticText, failureDiagnosticText, failureText } from '../src/model-access/failures.js';
import { lineConfig } from '../src/model-access/routes.js';
import { responsesStreamEvents, sseResponse } from './fixtures/responses-fixture.mjs';

const secret = 'sk-fixture-secret-123456';
const config = () => ({ mode: 'live', model: 'deepseek-flash', line: 'deepseek', protocol: 'chat-completions',
  headers: { Authorization: 'Bearer ' + secret }, redaction: createRedaction(secret) });

test('HTML 错误页保留脱敏现场与归类提示', async () => {
  const traceRows = [];
  const trace = { enabled: () => true, start: row => { traceRows[0] = { ...row }; return 1; }, finish: (_, result) => Object.assign(traceRows[0], result) };
  const body = '<html>gateway error Authorization: Bearer ' + secret + ' ?api_key=' + secret + '</html>';
  await assert.rejects(runModel(config(), 'formal-prepare', {}, undefined, trace,
    async () => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } })), (error) => {
    assert.equal(error.failureCode, 'envelope');
    assert.equal(error.transportHint, 'invalid-response');
    assert.equal(error.authorDetail, '网关返回了网页或 HTML 错误页');
    assert.equal(error.diagnostic.code, 'invalid-response');
    assert.equal(error.diagnostic.httpStatus, 200);
    assert.equal(error.diagnostic.task, 'formal-prepare');
    assert.equal(error.diagnostic.line, 'deepseek');
    assert.equal(error.diagnostic.model, 'deepseek-flash');
    assert.equal(error.diagnostic.responseKind, 'html');
    assert.equal(error.diagnostic.responseLabel, '网关返回了网页或 HTML 错误页');
    assert.equal(error.diagnostic.contentType, 'text/html');
    assert.match(error.diagnostic.preview, /<html>gateway error/u);
    assert.match(error.diagnostic.parseError.reason, /这里不是合法的 JSON 内容|缺少逗号/u);
    assert.equal(typeof error.diagnostic.parseError.position, 'number');
    assert.equal(typeof error.diagnostic.at, 'string');
    assert.doesNotMatch(JSON.stringify(error.diagnostic), new RegExp(secret, 'u'));
    assert.doesNotMatch(diagnosticText(error.diagnostic), new RegExp(secret, 'u'));
    assert.doesNotMatch(failureDiagnosticText({ code: 'envelope', message: error.message, diagnostic: error.diagnostic }), new RegExp(secret, 'u'));
    return true;
  });
  assert.doesNotMatch(JSON.stringify(traceRows[0]), new RegExp(secret, 'u'));
  assert.equal(traceRows[0].diagnostic.responseKind, 'html');
});

test('空 body、截断响应与缺少正文分别归类', async () => {
  await assert.rejects(runModel(config(), 'formal-prepare', {}, undefined, undefined, async () => new Response('', { status: 200 })), (error) => {
    assert.equal(error.failureCode, 'envelope');
    assert.equal(error.diagnostic.responseKind, 'empty');
    assert.equal(error.diagnostic.responseLabel, '上游返回了空响应');
    assert.equal(error.authorDetail, '上游返回了空响应');
    return true;
  });
  await assert.rejects(runModel(config(), 'formal-prepare', {}, undefined, undefined, async () => new Response('{"result":{"text":"半句', { status: 200 })), (error) => {
    assert.equal(error.failureCode, 'envelope');
    assert.equal(error.diagnostic.responseKind, 'truncated');
    assert.equal(error.diagnostic.responseLabel, '上游响应不完整，可能被截断');
    assert.equal(error.diagnostic.parseError.reason, 'JSON 不完整，可能被截断');
    assert.equal(typeof error.diagnostic.parseError.position, 'number');
    return true;
  });
  await assert.rejects(runModel({ ...config(), protocol: 'chat-completions' }, 'formal-prepare', {}, undefined, undefined,
    async () => Response.json({ choices: [{ message: { content: '' } }] })), (error) => {
    assert.equal(error.failureCode, 'incomplete');
    assert.equal(error.transportHint, 'invalid-response');
    assert.equal(error.diagnostic.responseKind, 'missing-content');
    assert.equal(error.diagnostic.responseLabel, '模型响应里没有可用的正文');
    assert.equal(error.diagnostic.structure, 'object{choices}');
    return true;
  });
});

test('BL 流式筹备响应体超过旧上限时仍能解析通过', async () => {
  const config = lineConfig('bl', 'synthetic-key');
  const expected = { result: { proposition: '潮门', conflict: '船期', stakes: '登记簿', opening: '潮水退到石阶。', turningPoint: '旧门牌', climax: '对质', ending: '船铃响' } };
  const text = JSON.stringify(expected);
  const events = responsesStreamEvents(config.model, text, { chunks: [text.slice(0, 24), text.slice(24)] });
  events.splice(1, 0, { event: 'response.in_progress', data: { type: 'response.in_progress', response: {
    model: config.model, status: 'in_progress', output: [], debug: 'x'.repeat(maxOutput + 64 * 1024),
  } } });
  const trace = { enabled: () => true, start(row) { Object.assign(this, row); return 'id'; }, finish(_id, row) { Object.assign(this, row); } };
  const reply = await runModel(config, 'formal-prepare', { kind: 'story' }, undefined, trace, async () => sseResponse(events));
  assert.deepEqual(JSON.parse(reply), expected);
  assert.ok(trace.responseBytes > maxOutput, '回包体量应超过旧的 1 MiB 上限');
  assert.equal(trace.status, 'ok');
});

test('响应超过大小上限独立归类并记录已读字节与上限', async () => {
  const streamConfig = lineConfig('bl', 'synthetic-key');
  const trace = { enabled: () => true, start(row) { Object.assign(this, row); return 'id'; }, finish(_id, row) { Object.assign(this, row); } };
  await assert.rejects(runModel(streamConfig, 'formal-prepare', { kind: 'story' }, undefined, trace,
    async () => new Response('x'.repeat(maxStreamOutput + 1), { status: 200, headers: { 'content-type': 'text/event-stream' } })), (error) => {
      assert.equal(error.failureCode, 'too-large');
      assert.equal(error.transportHint, undefined);
      assert.equal(error.diagnostic.code, 'too-large');
      assert.equal(error.diagnostic.failureCode, 'too-large');
      assert.equal(error.diagnostic.responseKind, 'too-large');
      assert.equal(error.diagnostic.responseLimitBytes, maxStreamOutput);
      assert.ok(error.diagnostic.responseBytes > maxStreamOutput);
      assert.equal(error.diagnostic.responseBytes, trace.responseBytes);
      assert.equal(error.diagnostic.parseError, null);
      assert.match(error.diagnostic.responseLabel, /响应过大：已读取 \d+ 字节，上限 8388608 字节/u);
      assert.equal(error.authorDetail, '已读取 ' + error.diagnostic.responseBytes + ' 字节，上限 ' + maxStreamOutput + ' 字节');
      const lines = diagnosticText(error.diagnostic);
      assert.match(lines, /错误码：too-large/u);
      assert.match(lines, new RegExp('响应大小：' + error.diagnostic.responseBytes + ' 字节', 'u'));
      assert.match(lines, /响应上限：8388608 字节/u);
      const message = failureText('too-large', 'prepare', error.authorDetail, error.transportHint);
      assert.match(message, /模型返回的响应超过本机大小上限/u);
      assert.match(message, new RegExp('已读取 ' + error.diagnostic.responseBytes + ' 字节，上限 ' + maxStreamOutput + ' 字节', 'u'));
      assert.match(message, /此前已保存的工作内容和已应用的写作计划不变/u);
      return true;
    });
  assert.equal(trace.failureCode, 'too-large');

  const plainConfig = lineConfig('deepseek', 'synthetic-key');
  await assert.rejects(runModel(plainConfig, 'formal-prepare', { kind: 'story' }, undefined, undefined,
    async () => new Response('y'.repeat(maxOutput + 1), { status: 200 })), (error) => {
      assert.equal(error.failureCode, 'too-large');
      assert.equal(error.diagnostic.responseLimitBytes, maxOutput);
      assert.ok(error.diagnostic.responseBytes > maxOutput);
      assert.match(failureDiagnosticText({ code: 'too-large', message: failureText(error.failureCode, 'prepare', error.authorDetail), diagnostic: error.diagnostic }), /响应上限：1048576 字节/u);
      return true;
    });
});

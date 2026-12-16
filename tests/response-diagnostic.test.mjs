import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runModel, createRedaction } from '../src/model-access/service.mjs';
import { diagnosticText, failureDiagnosticText } from '../src/model-access/failures.js';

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

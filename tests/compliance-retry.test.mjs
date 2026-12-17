import assert from 'node:assert/strict';
import test from 'node:test';
import { failureError, failureDiagnosticText, diagnosticText } from '../src/model-access/failures.js';
import { generate, parsePlan, onModelFallbackNotice } from '../src/model-access/client.js';
import { fallbackFailedNotice, fallbackStartNotice, fallbackSuccessNotice, isModelComplianceFailure } from '../src/model-access/compliance-retry.js';

const baseRoute = { line: 'deepseek', model: 'deepseek-flash', lineLabel: 'Pa 线路 · DeepSeek · deepseek-flash', baseLine: 'deepseek', baseModel: 'deepseek-flash', baseLabel: 'Pa 线路 · DeepSeek · deepseek-flash', base: true };
const blRoute = { line: 'bl', model: 'gpt-6.2-sol', lineLabel: 'BL 线路 · GPT · gpt-6.2-sol', baseLine: 'deepseek', baseModel: 'deepseek-flash', baseLabel: 'Pa 线路 · DeepSeek · deepseek-flash', base: false };
const deepseekRoute = { ...blRoute, line: 'deepseek', model: 'deepseek-flash', lineLabel: 'Pa 线路 · DeepSeek · deepseek-flash', base: false };
const ok = (value, route) => ({ ok: true, value: { __inkstoneModelRoute: true, value, route } });
const failWith = (code, route, extra = {}) => ({ ok: false, error: '模型没有按要求返回。', failureCode: code, modelRoute: route, ...extra });

function stubDesktop(handler) {
  const calls = [];
  globalThis.zhijianDesktop = {
    generate: async (requestId, task, input, options) => {
      calls.push({ requestId, task, input, options });
      return handler({ requestId, task, input, options });
    },
    cancel: async () => {},
  };
  return calls;
}

test('模型合规失败时用同一任务和输入重试基础岗位模型，成功后后续任务仍用原线路', async () => {
  let first = true;
  const calls = stubDesktop(({ options }) => {
    if (!options.base) {
      if (first) { first = false; return ok('这不是 JSON', blRoute); }
      return ok(JSON.stringify({ kind: 'message', text: '下一次仍走原线路' }), blRoute);
    }
    return ok(JSON.stringify({ kind: 'message', text: '基础岗位已返回' }), baseRoute);
  });
  const notices = [];
  onModelFallbackNotice((message) => { notices.push(message); });
  try {
    const input = { projectId: 'book-1', request: '继续' };
    const plan = await generate('assistant', input, undefined, parsePlan);
    assert.deepEqual(plan, { kind: 'message', text: '基础岗位已返回' });
    assert.deepEqual(notices, ['AI刚才流口水了，正在让deepseek接手。', fallbackSuccessNotice]);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.base, false);
    assert.equal(calls[1].options.base, true);
    assert.deepEqual(calls.map((call) => call.task), ['assistant', 'assistant']);
    assert.deepEqual(calls.map((call) => call.input), [input, input]);
    assert.notEqual(calls[0].requestId, calls[1].requestId);
    const next = await generate('assistant', input, undefined, parsePlan);
    assert.deepEqual(next, { kind: 'message', text: '下一次仍走原线路' });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].options.base, false, '后续任务仍用原岗位线路');
    assert.equal(notices.length, 2, '主岗位成功时不出现降级提示');
  } finally { onModelFallbackNotice(null); delete globalThis.zhijianDesktop; }
});

test('主进程抛出的格式失败也走同一次基础岗位重试', async () => {
  const calls = stubDesktop(({ options }) => options.base
    ? ok({ text: '基础岗位正文' }, baseRoute)
    : failWith('syntax', blRoute, { authorDetail: '回包 JSON 语法错误：缺少引号' }));
  try {
    assert.deepEqual(await generate('formal-chapter', { projectId: 'book-1', batchId: 'b1', attemptId: 'a1' }), { text: '基础岗位正文' });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].options.base, true);
  } finally { delete globalThis.zhijianDesktop; }
});

test('基础岗位也失败时保留首次失败语义，记录双方脱敏尝试、降级提示与诊断', async () => {
  const secret = 'Bearer super-secret-token-123';
  const notices = [];
  const calls = stubDesktop(({ options }) => options.base
    ? failWith('structure', baseRoute, { authorDetail: '基础岗位缺少字段 ' + secret, diagnostic: { task: 'assistant', preview: secret } })
    : failWith('syntax', blRoute, { authorDetail: '原模型返回坏 JSON ' + secret }));
  onModelFallbackNotice((message) => { notices.push(message); });
  try {
    await assert.rejects(
      () => generate('assistant', { request: '写' }, undefined, parsePlan),
      (error) => {
        assert.equal(error.failureCode, 'syntax');
        assert.equal(error.fallbackAttempted, true);
        assert.match(error.authorDetail, new RegExp(fallbackFailedNotice));
        assert.match(error.authorDetail, /BL 线路 · GPT · gpt-6\.2-sol/u);
        assert.match(error.authorDetail, /Pa 线路 · DeepSeek · deepseek-flash/u);
        assert.equal(error.diagnostic.retryNotice, fallbackFailedNotice);
        assert.equal(error.diagnostic.fallbackNotice, 'AI刚才流口水了，正在让deepseek接手。');
        assert.equal(error.diagnostic.attempts.length, 2);
        assert.deepEqual(error.diagnostic.attempts.map((item) => item.role), ['primary', 'base']);
        assert.equal(error.diagnostic.attempts[0].line, 'bl');
        assert.equal(error.diagnostic.attempts[1].line, 'deepseek');
        assert.equal(error.diagnostic.attempts[0].failureCode, 'syntax');
        assert.equal(error.diagnostic.attempts[1].failureCode, 'structure');
        const text = diagnosticText(error.diagnostic);
        assert.match(text, /降级提示：AI刚才流口水了，正在让deepseek接手。/u);
        assert.match(text, /原模型尝试：BL 线路 · GPT · gpt-6\.2-sol.*错误码 syntax/u);
        assert.match(text, /基础岗位尝试：Pa 线路 · DeepSeek · deepseek-flash.*错误码 structure/u);
        const diagnostic = failureDiagnosticText({ code: error.failureCode, message: error.message, diagnostic: error.diagnostic });
        assert.match(diagnostic, /基础岗位尝试：Pa 线路 · DeepSeek · deepseek-flash/u);
        assert.doesNotMatch(diagnostic, /super-secret-token-123/u);
        assert.doesNotMatch(JSON.stringify(error.diagnostic), /super-secret-token-123/u);
        assert.deepEqual(notices, ['AI刚才流口水了，正在让deepseek接手。', fallbackFailedNotice]);
        return true;
      }
    );
    assert.equal(calls.length, 2, '基础岗位失败后不再叠加旧重试');
  } finally { onModelFallbackNotice(null); delete globalThis.zhijianDesktop; }
});

test('降级提示默认逐字显示 deepseek，基础岗位换成其他线路时用实际模型名', async () => {
  assert.equal(fallbackStartNotice(baseRoute), 'AI刚才流口水了，正在让deepseek接手。');
  assert.equal(fallbackStartNotice({ line: 'gemini', model: 'gemini-4-neon' }), 'AI刚才流口水了，正在让gemini-4-neon接手。');
  const geminiRoute = { ...blRoute, baseLine: 'gemini', baseModel: 'gemini-4-neon', baseLabel: 'Pa 线路 · Gemini · gemini-4-neon' };
  const baseGemini = { line: 'gemini', model: 'gemini-4-neon', lineLabel: 'Pa 线路 · Gemini · gemini-4-neon', baseLine: 'gemini', baseModel: 'gemini-4-neon', baseLabel: 'Pa 线路 · Gemini · gemini-4-neon', base: true };
  const notices = [];
  const calls = stubDesktop(({ options }) => options.base
    ? ok({ text: '基础岗位已返回' }, baseGemini)
    : failWith('syntax', geminiRoute));
  onModelFallbackNotice((message) => { notices.push(message); });
  try {
    assert.deepEqual(await generate('formal-chapter', { projectId: 'book-1', batchId: 'b1', attemptId: 'a1' }), { text: '基础岗位已返回' });
    assert.equal(calls.length, 2);
    assert.deepEqual(notices, ['AI刚才流口水了，正在让gemini-4-neon接手。', fallbackSuccessNotice]);
  } finally { onModelFallbackNotice(null); delete globalThis.zhijianDesktop; }
});

test('主岗位成功时不出现降级提示', async () => {
  const notices = [];
  stubDesktop(() => ok(JSON.stringify({ kind: 'message', text: '原岗位成功' }), blRoute));
  onModelFallbackNotice((message) => { notices.push(message); });
  try {
    assert.deepEqual(await generate('assistant', { request: '继续' }, undefined, parsePlan), { kind: 'message', text: '原岗位成功' });
    assert.deepEqual(notices, []);
  } finally { onModelFallbackNotice(null); delete globalThis.zhijianDesktop; }
});

test('网络、限流、取消不触发基础岗位重试', async () => {
  for (const [code, transportHint] of [['network', 'connection'], ['rate-limit', undefined], ['cancelled', undefined], ['auth', undefined]]) {
    const calls = stubDesktop(() => failWith(code, blRoute, transportHint ? { transportHint } : {}));
    try {
      await assert.rejects(() => generate('draft', { bodyEnding: '前文' }), (error) => error.failureCode === code && !error.fallbackAttempted);
      assert.equal(calls.length, 1, code + ' 不应触发基础岗位重试');
    } finally { delete globalThis.zhijianDesktop; }
  }
});

test('invalid-response 触发基础岗位重试，成功返回结果', async () => {
  const calls = stubDesktop(({ options }) => options.base
    ? ok({ text: '基础岗位正文' }, baseRoute)
    : failWith('envelope', blRoute, { transportHint: 'invalid-response', authorDetail: '网关返回了网页或 HTML 错误页' }));
  try {
    assert.deepEqual(await generate('formal-chapter', { projectId: 'book-1', batchId: 'b1', attemptId: 'a1' }), { text: '基础岗位正文' });
    assert.equal(calls.length, 2);
  } finally { delete globalThis.zhijianDesktop; }
});

test('原岗位就是基础线路时不重复调用，取消基础重试保留取消语义', async () => {
  let calls = stubDesktop(() => ok('坏 JSON', deepseekRoute));
  try {
    await assert.rejects(() => generate('assistant', {}, undefined, parsePlan), (error) => error.failureCode === 'syntax' && !error.fallbackAttempted);
    assert.equal(calls.length, 1);
  } finally { delete globalThis.zhijianDesktop; }

  calls = stubDesktop(({ options }) => options.base
    ? failWith('cancelled', baseRoute)
    : failWith('syntax', blRoute));
  try {
    await assert.rejects(() => generate('assistant', {}, undefined, parsePlan), (error) => error.failureCode === 'cancelled' && !error.fallbackAttempted);
    assert.equal(calls.length, 2);
  } finally { delete globalThis.zhijianDesktop; }
});

test('合规失败分类只包含模型未按要求返回的错误', () => {
  assert.equal(isModelComplianceFailure(failureError('syntax')), true);
  assert.equal(isModelComplianceFailure(failureError('structure')), true);
  assert.equal(isModelComplianceFailure(failureError('semantic')), true);
  assert.equal(isModelComplianceFailure({ failureCode: 'envelope', transportHint: 'invalid-response' }), true);
  assert.equal(isModelComplianceFailure({ failureCode: 'network', transportHint: 'connection' }), false);
  assert.equal(isModelComplianceFailure({ failureCode: 'rate-limit' }), false);
  assert.equal(isModelComplianceFailure({ failureCode: 'cancelled' }), false);
  assert.equal(isModelComplianceFailure({ failureCode: 'author-review' }), false);
  assert.equal(isModelComplianceFailure({ failureCode: 'syntax', fallbackAttempted: true }), false);
});

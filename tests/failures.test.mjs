import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failures, failureText, errorProbeText } from '../src/model-access/failures.js';
import { runModel } from '../src/model-access/service.mjs';
import { failTransport, transportFailureCases } from './fixtures/transport-failures.mjs';
import { parsePlan } from '../src/model-access/client.js';

const live = { mode: 'live', model: 'stub' };
const http = status => () => new Response(null, { status });
const reply = content => () => Response.json({ choices: [{ message: { content } }] });
for (const [code, transport, retry, task] of [
  ['no-route', null, false], ['auth', http(401), false], ['rejected', http(400), false], ['rate-limit', http(429), true],
  ['upstream-timeout', http(504), true], ['network', () => { throw new TypeError('offline'); }, true],
  ['envelope', () => new Response('<html>'), true], ['incomplete', reply(''), true],
  ['syntax', reply('{'), true, 'formal-chapter'], ['structure', reply('{}'), true, 'formal-handoff'],
]) test(code + '：源头分类和用户文案', async () => {
  await assert.rejects(runModel(transport ? live : { mode: 'unavailable' }, task ?? 'formal-prepare', {}, undefined, undefined, transport), { failureCode: code });
  const [, retryable, happened, next] = failures[code];
  assert.equal(retryable, retry);
  assert.equal(failureText(code, 'prepare'), happened + ' 此前已保存的工作内容和已应用的写作计划不变。 ' + next);
});

test('取消和本机超时走不同分类，不等真实计时器', async t => {
  const stop = AbortSignal.abort();
  await assert.rejects(runModel(live, 'formal-chapter', {}, stop), { failureCode: 'cancelled' });
  t.mock.method(AbortSignal, 'timeout', () => stop);
  await assert.rejects(runModel(live, 'formal-chapter', {}, undefined, undefined, (_, { signal }) => signal.throwIfAborted()), { failureCode: 'local-timeout' });
  assert.notEqual(failures.cancelled[0], failures['local-timeout'][0]);
});

const capture = () => {
  const row = {};
  const trace = { enabled: () => true, start: start => (Object.assign(row, start), 1), finish: (_, result) => Object.assign(row, result) };
  return { trace, row };
};

for (const [mode, failureCode, transportStage, transportCode, httpStatus, happened, next] of transportFailureCases) {
  test('传输诊断区分 ' + mode, async () => {
    for (const status of [httpStatus]) {
      const { trace, row } = capture();
      const config = { ...live, endpoint: 'https://diagnostic.invalid/?arbitrary_param=fixture-url-secret', headers: { 'X-Fixture': 'fixture-header-secret' } };
      await assert.rejects(runModel(config, 'formal-chapter', {}, undefined, trace, () => failTransport(mode, transportCode, status)), error => {
        assert.equal(error.failureCode, failureCode);
        const message = failureText(error.failureCode, 'writing', '', error.transportHint);
        assert.equal(message, happened + ' 此前已保存的章节和检查点仍在。 ' + next);
        assert.doesNotMatch(message, /\b(?:404|502|503)\b/u);
        return true;
      });
      assert.deepEqual([row.failureCode, row.transportStage, row.transportCode, row.httpStatus], [failureCode, transportStage, transportCode, status]);
      assert.doesNotMatch(JSON.stringify(row), /fixture-(?:url|header)-secret|diagnostic\.invalid|FIXTURE_UNKNOWN_SECRET|arbitrary_param|X-Fixture/u);
    }
  });
}

test('发出前取消、底层超时以及正常回包分别记录', async () => {
  const { trace, row } = capture();
  await assert.rejects(runModel(live, 'intro', {}, AbortSignal.abort(), trace, () => assert.fail('不应发出')), { failureCode: 'cancelled' });
  assert.deepEqual([row.status, row.transportStage, row.transportCode], ['cancelled', 'not-sent', 'AbortError']);
  await assert.rejects(runModel(live, 'intro', {}, undefined, trace, () => failTransport('timeout', 'ETIMEDOUT')), { failureCode: 'network', transportHint: 'timeout' });
  assert.deepEqual([row.status, row.transportStage, row.transportCode], ['error', 'no-response', 'ETIMEDOUT']);
  assert.equal(await runModel(live, 'intro', {}, undefined, trace, reply('正文')), '正文');
  assert.deepEqual([row.status, row.transportStage, row.transportCode], ['ok', null, null]);
});

test('助手区分非法 JSON 和不是对象的结果', () => {
  assert.throws(() => parsePlan('{'), { failureCode: 'syntax' });
  assert.throws(() => parsePlan('[]'), { failureCode: 'structure' });
});

test('助手容错全角引号包裹的 JSON，保留正文里的「」', () => {
  const plan = parsePlan('{「kind」:「message」,「text」:「进展正常，伏笔仍是「待埋设」。」}');
  assert.deepEqual(plan, { kind: 'message', text: '进展正常，伏笔仍是「待埋设」。' });
  assert.throws(() => parsePlan('{「kind」:「message」'), { failureCode: 'syntax' });
});

test('筹备格式失败的人话文案不把给模型的校验指令当主文案', () => {
  const structure = failureText('structure', 'prepare', '请将 result 改为本批契约要求的非空对象。');
  assert.match(structure, /模型返回的格式不符合本批要求/u);
  assert.match(structure, /不是你的操作问题/u);
  assert.match(structure, /已自动重试 2 次仍未通过/u);
  assert.match(structure, /此前已保存的工作内容和已应用的写作计划不变/u);
  assert.match(structure, /重试本批/u);
  assert.doesNotMatch(structure, /请将 result|字段：/u);
  assert.match(failureText('syntax', 'prepare', '回包 JSON 语法错误：缺少逗号'), /模型返回的格式不符合本批要求/u);
});

test('真实错误探针集中显示原始错误、校验原因、上游响应与两次尝试，并脱敏密钥', () => {
  assert.equal(errorProbeText(null), '');
  assert.equal(errorProbeText({ failureCode: 'budget' }), '', '只有错误码没有真实细节时不显示空探针');
  const secret = 'Bearer super-secret-token-123';
  const probe = errorProbeText({
    failureCode: 'syntax',
    authorDetail: '第 12 个字符附近缺少引号 ' + secret,
    diagnostic: {
      code: 'syntax', httpStatus: 422, responseLabel: '模型回包解析未通过',
      parseError: { reason: 'events[0].day 必须为正整数' }, preview: '上游原文 ?api_key=query-secret',
      fallbackNotice: 'AI刚才流口水了，正在让deepseek接手。',
      attempts: [
        { role: 'primary', failureCode: 'syntax', message: '主岗位回了 Markdown 细纲。' },
        { role: 'base', failureCode: 'structure', httpStatus: 200, message: '基础岗位缺少字段。' },
      ],
    },
  });
  assert.match(probe, /^错误码：syntax/mu);
  assert.match(probe, /^原始错误：第 12 个字符附近缺少引号 ［已隐藏］/mu);
  assert.match(probe, /^校验原因：events\[0\]\.day 必须为正整数/mu);
  assert.match(probe, /^主岗位原始错误：错误码 syntax · 主岗位回了 Markdown 细纲。$/mu);
  assert.match(probe, /^基础岗位原始错误：错误码 structure · HTTP 200 · 基础岗位缺少字段。$/mu);
  assert.match(probe, /^上游响应原文：上游原文 \?api_key=［已隐藏］$/mu);
  assert.match(probe, /^降级提示：AI刚才流口水了，正在让deepseek接手。$/mu);
  assert.doesNotMatch(probe, /super-secret-token-123|query-secret/u);
});

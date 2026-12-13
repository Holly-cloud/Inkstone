import test from 'node:test';
import assert from 'node:assert/strict';
import { checkModelLine, runModel } from '../src/model-access/service.mjs';
import { packyModelConfig } from '../src/model-access/routes.js';
import { responsesFixture } from './fixtures/responses-fixture.mjs';
import { diagnosisBody } from '../src/model-access/model-view.js';

const secret = 'synthetic-diagnostic-secret';

for (const line of ['gpt', 'deepseek', 'gemini']) test(line + '：检查使用该线路的真实请求格式，仅请求一次', async () => {
  const config = packyModelConfig(line, secret);
  let calls = 0;
  const result = await checkModelLine(config, async (url, request) => {
    calls++;
    assert.equal(url, config.endpoint);
    assert.equal(request.redirect, 'error');
    assert.equal(request.method, 'POST');
    const json = JSON.parse(request.body);
    if (line === 'gemini') {
      assert.equal(request.headers['x-goog-api-key'], secret);
      assert.equal(json.contents[0].parts[0].text, 'Reply OK.');
      assert.equal(json.generationConfig.maxOutputTokens, 16);
      return Response.json({ modelVersion: config.model, candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    }
    assert.equal(request.headers.Authorization, 'Bearer ' + secret);
    assert.equal(url, 'https://cf.api.fan/v1/responses');
    assert.deepEqual(json, { model: config.model, instructions: 'Reply OK.', input: [{ role: 'user', content: 'Connectivity check.' }], store: false, stream: false, max_output_tokens: 256 });
    return Response.json(responsesFixture(config.model, 'OK'));
  });
  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.modelConfirmed, true);
  assert.ok(Number.isInteger(result.durationMs));
});

test('检查失败只发布状态码和固定原因，不携带回包或异常原文', async () => {
  const config = packyModelConfig('gpt', secret);
  for (const [status, type, code, reason] of [
    [401, 'invalid_request_error', 'invalid_api_key', '密钥未获授权。'],
    [429, 'rate_limit_error', 'rate_limit_exceeded', '服务限流或额度不足。'],
  ]) {
    const result = await checkModelLine(config, async () => Response.json({ error: { type, code, message: secret, param: null } }, { status }));
    assert.deepEqual({ ...result, durationMs: 0 }, { ok: false, httpStatus: status, reason, durationMs: 0 });
    const html = diagnosisBody({ ...config, source: '自定义密钥', state: '密钥已配置', last: { ...result, at: '2026-12-13T00:00:00Z' } });
    assert.ok(html.includes('HTTP ' + status + ' · ' + reason));
    assert.ok(!html.includes(secret));
  }
  const offline = await checkModelLine(config, async () => { throw new Error(secret); });
  assert.equal(offline.httpStatus, null);
  assert.doesNotMatch(JSON.stringify(offline), new RegExp(secret));
  const echoed = await checkModelLine(config, async () => Response.json(responsesFixture(secret, secret)));
  assert.equal(echoed.modelConfirmed, false);
  assert.doesNotMatch(JSON.stringify(echoed), new RegExp(secret));
});

test('正常调用不开 trace 仍提供安全诊断，HTTP 码不被应用错误码覆盖', async () => {
  const config = packyModelConfig('gpt', secret);
  const results = [];
  await assert.rejects(runModel(config, 'intro', {}, null, null, async () => Response.json({ error: secret }, { status: 403 }), r => results.push(r)));
  assert.equal(results.length, 1);
  assert.equal(results[0].httpStatus, 403);
  assert.doesNotMatch(JSON.stringify(results), new RegExp(secret));
  assert.match(diagnosisBody({ ...config, source: '自定义密钥', state: '密钥已配置' }), /尚无调用记录/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { checkModelLine, runModel } from '../src/model-access/service.mjs';
import { lineConfig } from '../src/model-access/routes.js';
import { responsesFixture, responsesStreamEvents, sseResponse } from './fixtures/responses-fixture.mjs';
import { diagnosisBody, modelPage } from '../src/model-access/model-view.js';

const secret = 'synthetic-diagnostic-secret';

for (const line of ['deepseek', 'bl', 'gemini']) test(line + '：检查使用该线路的真实请求格式，仅请求一次', async () => {
  const config = lineConfig(line, secret);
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
    assert.equal(url, config.endpoint);
    const stream = line === 'bl';
    assert.equal(request.headers.Accept, stream ? 'text/event-stream' : undefined);
    assert.deepEqual(json, { model: config.model, instructions: 'Reply OK.', input: [{ role: 'user', content: 'Connectivity check.' }], store: false, stream, max_output_tokens: 256 });
    return stream ? sseResponse(responsesStreamEvents(config.model, 'OK')) : Response.json(responsesFixture(config.model, 'OK'));
  });
  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.modelConfirmed, true);
  assert.ok(Number.isInteger(result.durationMs));
});

test('检查失败只发布状态码和固定原因，不携带回包或异常原文', async () => {
  const config = lineConfig('deepseek', secret);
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

test('连通性检查遇到拒绝时保留 HTTP 状态与脱敏后的上游原因', async () => {
  const config = lineConfig('bl', secret);
  const result = await checkModelLine(config, async () => Response.json({ error: { type: 'invalid_request_error', message: '请求被拒绝：' + secret } }, { status: 400 }));
  assert.equal(result.ok, false);
  assert.equal(result.httpStatus, 400);
  assert.match(result.reason, /服务商拒绝请求（invalid_request_error · 请求被拒绝/);
  assert.ok(!result.reason.includes(secret));
  const html = diagnosisBody({ ...config, source: '自定义密钥', state: '密钥已配置', last: { ...result, at: '2026-12-15T00:00:00Z' } });
  assert.ok(html.includes('HTTP 400 · ' + result.reason));
  assert.ok(!html.includes(secret));
});

test('BL 连通性检查解析 SSE，并把流内错误和中断转成可读失败原因', async () => {
  const config = lineConfig('bl', secret);
  const ok = await checkModelLine(config, async () => sseResponse(responsesStreamEvents(config.model, 'OK')));
  assert.equal(ok.ok, true);
  assert.equal(ok.modelConfirmed, true);
  const failed = await checkModelLine(config, async () => sseResponse([
    { event: 'response.failed', data: { type: 'response.failed', response: { status: 'failed', error: { type: 'invalid_request_error', message: '请求被拒绝：' + secret } } } },
  ]));
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /服务商拒绝请求（流式错误：invalid_request_error · 请求被拒绝/);
  assert.ok(!failed.reason.includes(secret));
  const interrupted = await checkModelLine(config, async () => sseResponse([
    { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: '半截' } },
  ]));
  assert.equal(interrupted.ok, false);
  assert.match(interrupted.reason, /流式响应在完成事件前中断/);
});

test('线路页固定展示诊断入口，每条线路带自己的检查按钮和密钥禁用态', () => {
  const lines = [
    { lineId: 'gemini', name: 'Gemini', model: 'gemini-4-neon', protocol: 'gemini', gateway: 'pa', label: 'Pa 线路 · Gemini · gemini-4-neon' },
    { lineId: 'bl', name: 'GPT', model: 'gpt-6.3-astra', protocol: 'responses', gateway: 'bl', label: 'BL 线路 · GPT · gpt-6.3-astra' },
  ];
  const gateways = [
    { id: 'pa', name: 'Pa 线路', baseUrl: 'https://cf.api.fan', builtin: true },
    { id: 'bl', name: 'BL 线路', baseUrl: 'https://buliangrenai.com', builtin: false },
  ];
  const base = { lines, gateways, roles: [], editable: true };
  const live = modelPage({ ...base, keys: { pa: { mode: 'live', selected: 'builtin' }, bl: { mode: 'live', selected: 'user' } } });
  assert.doesNotMatch(live, /<details[^>]*class="line-diagnosis"/);
  assert.match(live, /<section class="line-diagnosis"/);
  assert.match(live, /id="line-check-note">会真实请求服务商，消耗一次额度。不发送作品内容。</);
  const checkButton = (html, line) => html.match(new RegExp('<button[^>]*data-value="' + line + '"[^>]*>检查连通性</button>'))?.[0] ?? '';
  assert.ok(checkButton(live, 'bl').includes('aria-describedby="line-check-note"'));
  assert.ok(!checkButton(live, 'bl').includes('disabled'));
  assert.ok(!checkButton(live, 'gemini').includes('disabled'));
  const locked = modelPage({ ...base, keys: { pa: { mode: 'unavailable' }, bl: { mode: 'invalid' } } });
  assert.ok(checkButton(locked, 'bl').includes('disabled'));
  assert.ok(checkButton(locked, 'gemini').includes('disabled'));
  const roles = modelPage({ ...base, keys: { bl: { mode: 'live' } }, group: 'roles' });
  assert.doesNotMatch(roles, /line-diagnosis|检查连通性/);
});

test('正常调用不开 trace 仍提供安全诊断，HTTP 码不被应用错误码覆盖', async () => {
  const config = lineConfig('deepseek', secret);
  const results = [];
  await assert.rejects(runModel(config, 'intro', {}, null, null, async () => Response.json({ error: secret }, { status: 403 }), r => results.push(r)));
  assert.equal(results.length, 1);
  assert.equal(results[0].httpStatus, 403);
  assert.doesNotMatch(JSON.stringify(results), new RegExp(secret));
  assert.match(diagnosisBody({ ...config, source: '自定义密钥', state: '密钥已配置' }), /尚无调用记录/);
});

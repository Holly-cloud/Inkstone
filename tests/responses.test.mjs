import test from 'node:test';
import assert from 'node:assert/strict';
import { lineConfig } from '../src/model-access/routes.js';
import { runModel, checkModelLine } from '../src/model-access/service.mjs';
import { traceReceive } from '../src/model-access/trace-structure.mjs';
import { failureText } from '../src/model-access/failures.js';
import { responsesFixture, responsesStreamEvents, sseResponse, chapterCall } from './fixtures/responses-fixture.mjs';

for (const [line, field, value] of [['deepseek', 'text', '正文'], ['deepseek', 'report', '需立即汇报']]) test(line + '/' + field + '：保留正文／汇报契约，按顺序取文本并记录用量', async () => {
  const config = lineConfig(line, 'synthetic-key');
  const reply = { [field]: value };
  const fixture = responsesFixture(config.model, '{"' + field + '":', JSON.stringify(value) + '}');
  const trace = { enabled: () => true, start(row) { Object.assign(this, row); return 'id'; }, finish(_id, row) { Object.assign(this, row); } };
  const result = await runModel(config, 'formal-chapter', { part: 1 }, undefined, trace, async (url, request) => {
    assert.equal(url, config.endpoint);
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer synthetic-key');
    assert.equal(trace.requestBytes, Buffer.byteLength(request.body));
    const body = JSON.parse(request.body);
    assert.match(body.instructions, /需立即汇报/);
    assert.match(body.instructions, /自动文笔质控检查/);
    assert.match(body.instructions, /不是A，是B/);
    assert.match(body.instructions, /不要重述已经发生的情节/);
    assert.deepEqual(body, { model: config.model, instructions: body.instructions, input: [{ role: 'user', content: '{"part":1}' }], store: false, stream: false });
    return Response.json(fixture);
  });
  assert.deepEqual(result, reply);
  assert.equal(trace.parameters.protocol, 'responses');
  assert.equal(trace.parameters.timeoutMs, 300000);
  assert.equal(trace.responseBytes, Buffer.byteLength(JSON.stringify(fixture)));
  assert.equal(trace.timeoutSource, null);
  assert.deepEqual(trace.usage, fixture.usage);
  assert.equal(traceReceive(trace).blocks[0].text, value);
});

test('Responses：携带有序历史，不发送 messages', async () => {
  const config = lineConfig('deepseek', 'synthetic-key');
  const author = { request: '继续' };
  const result = await runModel(config, 'assistant', { ...author, sessionHistory: [{ role: 'human', text: '先前问题' }, { role: 'system', text: '先前回复' }] }, undefined, undefined, async (_url, request) => {
    const body = JSON.parse(request.body);
    assert.deepEqual(body.input, [{ role: 'user', content: '先前问题' }, { role: 'assistant', content: '先前回复' }, { role: 'user', content: JSON.stringify(author) }]);
    assert.equal(body.messages, undefined);
    return Response.json(responsesFixture(config.model, '回复'));
  });
  assert.deepEqual(result, { text: '回复' });
});

test('Responses：上游状态与应用错误分别保留，不回退或重复请求', async () => {
  const config = lineConfig('deepseek', 'synthetic-key');
  for (const [httpStatus, status] of [[400, 502], [404, 502], [401, 502], [429, 429], [504, 504]]) {
    const calls = [], diagnoses = [];
    await assert.rejects(runModel(config, 'formal-chapter', {}, undefined, undefined, async url => {
      calls.push(url);
      return Response.json({ error: '不得显示的合成回包' }, { status: httpStatus });
    }, row => diagnoses.push(row)), error => error.status === status && error.message.includes('HTTP ' + httpStatus));
    assert.deepEqual(calls, [config.endpoint]);
    assert.equal(diagnoses.length, 1);
    assert.equal(diagnoses[0].httpStatus, httpStatus);
    assert.doesNotMatch(diagnoses[0].reason, /合成回包/);
  }
  const errors = [];
  await assert.rejects(runModel(config, 'formal-chapter', {}, undefined, undefined, async () => { throw Error('synthetic offline'); }, row => errors.push(row)), { status: 502 });
  assert.equal(errors[0].httpStatus, null);
});

test('4xx 拒绝保留线路与上游错误摘要，不冒充网络失败也不自动重试', async () => {
  const config = lineConfig('bl', 'synthetic-key');
  const trace = { enabled: () => true, start(row) { Object.assign(this, row); return 'id'; }, finish(_id, row) { Object.assign(this, row); } };
  const diagnoses = [];
  let calls = 0;
  await assert.rejects(runModel(config, 'formal-handoff', {}, undefined, trace, async (_url, request) => {
    calls++;
    assert.equal(JSON.parse(request.body).stream, true);
    assert.equal(request.headers.Accept, 'text/event-stream');
    return Response.json({ error: { message: '请求被拒绝', type: 'invalid_request_error' } }, { status: 400 });
  }, row => diagnoses.push(row)), error => {
    assert.equal(error.failureCode, 'rejected');
    assert.equal(error.transportHint, undefined);
    assert.match(error.authorDetail, /HTTP 400 · invalid_request_error · 请求被拒绝/u);
    const message = failureText(error.failureCode, 'writing', error.authorDetail, error.transportHint);
    assert.match(message, /模型服务拒绝了本次请求/u);
    assert.match(message, /请到「模型设置」检查这条线路的密钥、模型名和权限/u);
    assert.match(message, /更换岗位所用线路/u);
    assert.match(message, /请求被拒绝/u);
    assert.doesNotMatch(message, /没有提供有效响应/u);
    return true;
  });
  assert.equal(calls, 1);
  assert.equal(trace.failureCode, 'rejected');
  assert.equal(trace.httpStatus, 400);
  assert.match(trace.response, /请求被拒绝/u);
  assert.match(diagnoses[0].reason, /请求被拒绝/u);
});

test('BL 流式 Responses：正文、交接、助手工具调用都按 SSE 累积并保留最终结构与用量', async () => {
  const config = lineConfig('bl', 'synthetic-key');
  const trace = { enabled: () => true, start(row) { Object.assign(this, row); return 'id'; }, finish(_id, row) { Object.assign(this, row); } };
  const chapter = await runModel(config, 'formal-chapter', { part: 2 }, undefined, trace, async (_url, request) => {
    assert.equal(request.headers.Accept, 'text/event-stream');
    const body = JSON.parse(request.body);
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    return sseResponse(responsesStreamEvents(config.model, '{"text":"第一段。\\n\\n第二段。"}', { chunks: ['{"text":"第一段。', '\\n\\n第二段。"}'] }));
  });
  assert.deepEqual(chapter, { text: '第一段。\n\n第二段。' });
  assert.equal(trace.parameters.stream, true);
  assert.equal(trace.status, 'ok');
  assert.deepEqual(trace.usage, { input_tokens: 20, output_tokens: 12, total_tokens: 32 });
  assert.equal(traceReceive(trace).blocks[0].text, '第一段。\n\n第二段。');

  const handoff = await runModel(config, 'formal-handoff', {}, undefined, undefined, async () =>
    sseResponse(responsesStreamEvents(config.model, '{"handoffs":[],"facts":[]}')));
  assert.deepEqual(handoff, { handoffs: [], facts: [] });

  const call = chapterCall('arrive', 'call_sse');
  const assistant = await runModel(config, 'assistant', { request: '查' }, undefined, undefined, async (_url, request) => {
    assert.equal(JSON.parse(request.body).stream, true);
    const item = { ...call, arguments: '' };
    return sseResponse([
      { event: 'response.created', data: { type: 'response.created', response: { status: 'in_progress', model: config.model, output: [] } } },
      { event: 'response.output_item.added', data: { type: 'response.output_item.added', output_index: 0, item } },
      { event: 'response.function_call_arguments.delta', data: { type: 'response.function_call_arguments.delta', output_index: 0, delta: '{"id":' } },
      { event: 'response.function_call_arguments.delta', data: { type: 'response.function_call_arguments.delta', output_index: 0, delta: '"arrive"}' } },
      { event: 'response.output_item.done', data: { type: 'response.output_item.done', output_index: 0, item: call } },
      { event: 'response.completed', data: { type: 'response.completed', response: { ...responsesFixture(config.model, ''), status: 'completed', model: config.model, output: [call] } } },
    ]);
  });
  assert.deepEqual(assistant, { call: { type: 'function_call', name: 'get-chapter', call_id: 'call_sse', arguments: '{"id":"arrive"}' } });
});

test('BL 流式 Responses：最终事件缺 output 时由 delta 重建，失败事件与中断不当作正文', async () => {
  const config = lineConfig('bl', 'synthetic-key');
  const rebuilt = await runModel(config, 'formal-chapter', { part: 1 }, undefined, undefined, async () => sseResponse([
    { event: 'response.created', data: { type: 'response.created', response: { status: 'in_progress', model: config.model, output: [] } } },
    { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: '{"text":"只靠' } },
    { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'delta"} ' } },
    { event: 'response.output_text.done', data: { type: 'response.output_text.done', output_index: 0, content_index: 0, text: '{"text":"只靠 delta"}' } },
    { event: 'response.completed', data: { type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 } } } },
  ]));
  assert.deepEqual(rebuilt, { text: '只靠 delta' });

  for (const events of [
    [{ event: 'error', data: { type: 'error', code: 'invalid_request_error', message: '请求被拒绝' } }],
    [{ event: 'response.failed', data: { type: 'response.failed', response: { status: 'failed', error: { type: 'invalid_request_error', message: '请求被拒绝' } } } }],
  ]) {
    await assert.rejects(runModel(config, 'formal-handoff', {}, undefined, undefined, async () => sseResponse(events)), error => {
      assert.equal(error.failureCode, 'rejected');
      assert.match(error.authorDetail, /流式错误：invalid_request_error · 请求被拒绝/u);
      assert.doesNotMatch(error.message, /data:|event:/u);
      return true;
    });
  }
  await assert.rejects(runModel(config, 'formal-handoff', {}, undefined, undefined, async () => sseResponse([
    { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: '半截正文' } },
  ])), error => {
    assert.equal(error.failureCode, 'incomplete');
    assert.match(error.authorDetail, /流式响应在完成事件前中断/u);
    return true;
  });
  await assert.rejects(runModel(config, 'formal-chapter', {}, undefined, undefined, async () => sseResponse([
    { event: 'response.output_text.delta', data: 'not-json' },
  ])), { failureCode: 'envelope' });
});

test('正文回包兼容纯正文、围栏说明与未转义换行，残缺 JSON 保留语法定位', async () => {
  const config = lineConfig('deepseek', 'synthetic-key');
  const respond = text => runModel(config, 'formal-chapter', { part: 2 }, undefined, undefined, async () => Response.json(responsesFixture(config.model, text)));
  assert.deepEqual(await respond('纯正文第一段。\n\n纯正文第二段。'), { text: '纯正文第一段。\n\n纯正文第二段。' });
  assert.deepEqual(await respond('{「text」:「全角引号正文。」}'), { text: '全角引号正文。' });
  assert.deepEqual(await respond('以下是正文：\n```json\n{"text":"第一段。\\n\\n第二段。"}\n```'), { text: '第一段。\n\n第二段。' });
  assert.deepEqual(await respond('{"text":"第一段。\n\n第二段。"}'), { text: '第一段。\n\n第二段。' });
  await assert.rejects(respond('{"text":"半句'), error => {
    assert.equal(error.failureCode, 'syntax');
    assert.match(error.message, /回包 JSON 语法错误：JSON 不完整/u);
    assert.match(error.authorDetail, /第 \d+ 个字符附近/u);
    return true;
  });
  await assert.rejects(respond('{"report":"  "}'), { failureCode: 'structure' });
});

test('Responses：拒绝截断、无正文和非 Responses 回包', async () => {
  const config = lineConfig('deepseek', 'synthetic-key');
  for (const fixture of [
    { ...responsesFixture(config.model, '{"text":"截断"}'), status: 'incomplete' },
    responsesFixture(config.model),
    { choices: [{ message: { content: '{"text":"旧协议"}' } }] },
  ]) {
    const transport = async () => Response.json(fixture);
    await assert.rejects(runModel(config, 'formal-chapter', {}, undefined, undefined, transport), { status: 502, message: '模型没有返回可用的完整文本。' });
    assert.equal((await checkModelLine(config, transport)).ok, false);
  }
});


const assistantConfig = lineConfig('deepseek', 'synthetic-key');
const replyTo = (call_id) => ({ type: 'function_call_output', call_id, output: '{"ok":true}' });
const ask = (output, assistantToolItems = []) => runModel(assistantConfig, 'assistant', { request: '查', assistantToolItems }, undefined, undefined,
  async () => Response.json({ ...responsesFixture(assistantConfig.model), output }));

test('Responses 助手拒绝多调用、缺失或重用 call_id、伪造回传', async () => {
  const call = chapterCall('arrive');
  await assert.rejects(ask([call, chapterCall('map', 'call_2')]), /一次只能给一个工具/);
  await assert.rejects(ask([{ ...call, call_id: undefined }]), /call_id 缺失/);
  await assert.rejects(ask([call], [call, replyTo(call.call_id)]), /call_id 缺失、重复/);
  await assert.rejects(ask([call, replyTo('other')]), /未配对/);
});

test('Responses 助手发送前拒绝不完整、错配、重复或超限的回传', async () => {
  const call = chapterCall('arrive');
  const pair = [call, replyTo(call.call_id)];
  for (const assistantToolItems of [[call], [call, replyTo('wrong')], [...pair, ...pair], [...pair, ...pair, ...pair]]) {
    await assert.rejects(runModel(assistantConfig, 'assistant', { request: '查', assistantToolItems }, undefined, undefined,
      () => assert.fail('不应发送任何请求')), { status: 400 });
  }
});

test('Responses 助手取消与本地等待超时不会接受迟到的原生调用', async (t) => {
  const controller = new AbortController();
  const cancelled = runModel(assistantConfig, 'assistant', {}, controller.signal, undefined, async () => {
    controller.abort();
    return Response.json({ status: 'completed', output: [chapterCall('arrive')] });
  });
  await assert.rejects(cancelled, { status: 499 });

  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
  await assert.rejects(runModel(assistantConfig, 'assistant', {}, undefined, undefined, async (_url, request) => {
    timeout.abort();
    request.signal.throwIfAborted();
  }), { status: 504, message: '等待模型 90 秒后，本机超时。请重试。' });
});

test('模型调用按任务分配时限，助手不等待超过 90 秒', async (t) => {
  const deadlines = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    deadlines.push(ms);
    const clock = new AbortController();
    if (ms <= 90000) queueMicrotask(() => clock.abort());
    return clock.signal;
  });
  const transport = async (_url, { signal }) => {
    await Promise.resolve(); // 模拟响应在短时限之后、长时限之前抵达。
    signal.throwIfAborted();
    return Response.json(responsesFixture(assistantConfig.model, '{"result":{}}'));
  };
  assert.equal(await runModel(assistantConfig, 'formal-prepare', { kind: 'timeline' }, undefined, undefined, transport), '{"result":{}}');
  await assert.rejects(runModel(assistantConfig, 'assistant', {}, undefined, undefined, transport), { status: 504 });
  assert.deepEqual(deadlines, [300000, 90000]);
});

test('正式筹备区分本机中止、上游 504、取消与凭据拒绝', async (t) => {
  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
  const trace = { enabled: () => true, start: () => 'id', finish(_id, row) { Object.assign(this, row); } };
  const prepare = (transport, signal) => runModel(assistantConfig, 'formal-prepare', { kind: 'timeline' }, signal, trace, transport);
  await assert.rejects(prepare(async () => new Response('gateway timeout', { status: 504 })), {
    status: 504, message: /事件与伏笔.*等待约 .* 秒.*上游.*HTTP 504.*已保存的候选不受影响/u,
  });
  assert.equal(trace.timeoutSource, 'upstream');
  assert.equal(trace.httpStatus, 504);
  assert.equal(trace.responseBytes, 15);
  for (const upstreamStatus of [401, 403]) {
    await assert.rejects(prepare(async () => new Response(null, { status: upstreamStatus })), { status: 502, upstreamStatus });
  }
  await assert.rejects(prepare(async (_url, { signal }) => {
    timeout.abort();
    signal.throwIfAborted();
  }), { status: 504, message: /事件与伏笔.*300 秒.*本机超时.*已保存的候选不受影响.*重试本批/u });
  assert.equal(trace.timeoutSource, 'local');
  assert.equal(trace.httpStatus, null);
  assert.equal(trace.responseBytes, null);
  const user = new AbortController();
  await assert.rejects(prepare(async () => {
    user.abort();
    return new Response(null, { status: 504 });
  }, user.signal), { status: 499 });
  assert.equal(trace.timeoutSource, null);
});

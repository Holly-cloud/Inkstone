import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gateways, isLineModel, lineFor, lineLabel, lines, lineConfig, roleCatalog, setLineModels, setRoleLines } from '../src/model-access/routes.js';
import { runModel } from '../src/model-access/service.mjs';
import { aiConfig, handleAi } from '../tools/preview/model-http.mjs';

test('任务路由：十个原有任务加定点修订与写作规则，默认全部走 deepseek，未知任务不路由', () => {
  assert.deepEqual(
    ['bootstrap', 'outline', 'extract', 'facts', 'brainstorm', 'dialogue', 'draft', 'intro', 'review', 'revise', 'assistant', 'rule-complete', 'rule-polish'].map((task) => lineFor(task)),
    ['deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek']
  );
  assert.equal(lineFor('nope'), undefined);
  assert.equal(lines.revise, undefined, '定点修订复用 DeepSeek 线路，不新增线路');
});

test('线路配置：Gemini 走原生接口，Pa、GC 与 BL 线路的 Responses 各走自己的网关', () => {
  assert.deepEqual(Object.entries(gateways).map(([id, { baseUrl }]) => [id, baseUrl]), [['pa', 'https://cf.api.fan'], ['gc', 'https://gptcodex.top/v1'], ['bl', 'https://buliangrenai.com']]);
  const gemini = lineConfig('gemini', 'test-key');
  assert.equal(gemini.protocol, 'gemini');
  assert.equal(gemini.endpoint, gateways.pa.baseUrl + '/v1beta/models/' + encodeURIComponent(lines.gemini.model) + ':generateContent');
  assert.equal(gemini.headers['x-goog-api-key'], 'test-key');
  assert.equal(lineConfig('bl', 'test-key').endpoint, 'https://buliangrenai.com/responses');
  assert.equal(lineConfig('bl', 'test-key').model, 'gpt-6.3-astra');
  assert.equal(lineConfig('bl', 'test-key').stream, true, 'BL 线路的 Responses 请求使用流式');
  assert.equal(lineConfig('gc', 'test-key').stream, undefined, '其它线路保持非流式');
  assert.equal(lineConfig('gc', 'test-key').model, 'gpt-6.2-sol', '只改 BL 线路，GC 线路模型不变');
  for (const line of ['gc', 'deepseek', 'bl']) {
    const config = lineConfig(line, 'test-key');
    assert.equal(config.protocol, 'responses');
    assert.equal(config.endpoint, lines[line].baseUrl + '/responses');
    assert.equal(config.headers.Authorization, 'Bearer test-key');
    assert.equal(config.key, undefined, '边界只给出请求头，不给出可打日志的裸值');
    for (const baseUrl of [gateways[lines[line].gateway].baseUrl, lines[line].baseUrl, config.endpoint, lines[line].baseUrl + '/chat/completions']) {
      const { redaction, ...preview } = aiConfig({ WRITING_AI_BASE_URL: baseUrl, WRITING_AI_MODEL: config.model, WRITING_AI_API_KEY: 'test-key' });
      assert.deepEqual(preview, config);
    }
  }
});

test('线路模型切换：BL 两个模型都走 Responses 流式，其它线路回退默认不受影响', async () => {
  try {
    setLineModels({});
    setRoleLines({});
    assert.equal(isLineModel('bl', 'gpt-6.3-astra'), true);
    assert.equal(isLineModel('bl', 'gpt-6.2-sol'), true);
    assert.equal(isLineModel('gc', 'gpt-6.3-astra'), false, '模型只属于提供它的线路');
    assert.equal(lineConfig('bl', 'test-key').model, 'gpt-6.3-astra', '默认模型为 gpt-6.3-astra');
    assert.deepEqual(setLineModels({ bl: 'gpt-6.2-sol', gc: 'gpt-6.3-astra', deepseek: 'deepseek-flash', bogus: 'x' }), { bl: 'gpt-6.2-sol', deepseek: 'deepseek-flash' });
    const bl = lineConfig('bl', 'test-key');
    assert.equal(bl.model, 'gpt-6.2-sol', '仍可手动选回 gpt-6.2-sol');
    assert.equal(bl.stream, true);
    assert.equal(bl.endpoint, 'https://buliangrenai.com/responses');
    assert.equal(lineLabel('bl'), 'BL 线路 · GPT · gpt-6.2-sol');
    assert.equal(lineConfig('gc', 'test-key').model, 'gpt-6.2-sol', 'GC 线路不受 BL 切换影响');
    assert.equal(lineConfig('gc', 'test-key').stream, undefined);
    assert.equal(lineConfig('deepseek', 'test-key').model, 'deepseek-flash');
    assert.equal(lineConfig('gemini', 'test-key').endpoint, 'https://cf.api.fan/v1beta/models/gemini-4-neon:generateContent');
    setLineModels({});
    const catalog = roleCatalog();
    assert.deepEqual(catalog.lines.find((line) => line.lineId === 'bl'), { lineId: 'bl', name: 'GPT', model: 'gpt-6.3-astra', models: ['gpt-6.2-sol', 'gpt-6.3-astra'], protocol: 'responses', gateway: 'bl', label: 'BL 线路 · GPT · gpt-6.3-astra' });
    setRoleLines({ draft: 'bl' });
    assert.equal(lineFor('draft'), 'bl', '手动改岗位仍可指向 BL 线路');
    assert.equal(lineConfig(lineFor('draft'), 'test-key').model, 'gpt-6.3-astra', 'BL 岗位使用其默认模型 gpt-6.3-astra');
    setLineModels({ bl: 'nope' });
    assert.equal(lineConfig('bl', 'test-key').model, 'gpt-6.3-astra', '未知模型回退默认');
  } finally {
    setLineModels({});
    setRoleLines({});
  }
});

test('线路模型切换：BL 两个模型的实际请求体都带所选 model 与 stream:true', async () => {
  const { sseResponse, responsesStreamEvents } = await import('./fixtures/responses-fixture.mjs');
  try {
    for (const model of ['gpt-6.3-astra', 'gpt-6.2-sol']) {
      setLineModels({ bl: model });
      const config = lineConfig('bl', 'test-key');
      const seen = [];
      const text = await runModel(config, 'formal-chapter', { part: 1 }, undefined, undefined, async (endpoint, request) => {
        const body = JSON.parse(request.body);
        seen.push({ endpoint, body, accept: request.headers.Accept });
        return sseResponse(responsesStreamEvents(model, '{"text":"流式正文"}'));
      });
      assert.equal(seen.length, 1);
      assert.equal(seen[0].endpoint, 'https://buliangrenai.com/responses');
      assert.equal(seen[0].accept, 'text/event-stream');
      assert.equal(seen[0].body.model, model);
      assert.equal(seen[0].body.stream, true);
      assert.equal(seen[0].body.store, false);
      assert.deepEqual(text, { text: '流式正文' });
    }
  } finally { setLineModels({}); }
});

test('aiConfig：没有配置则不可用，非法配置被拒，本机 HTTP 可用', () => {
  assert.deepEqual(aiConfig({}), { mode: 'unavailable' });
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'https://example.test/v1' }).mode, 'invalid', '缺模型名');
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'https://user:pw@example.test/v1', WRITING_AI_MODEL: 'm' }).mode, 'invalid', '地址里带凭据');
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'https://example.test/v1?x=1', WRITING_AI_MODEL: 'm' }).mode, 'invalid', '带查询串');
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'http://example.test/v1', WRITING_AI_MODEL: 'm' }).mode, 'invalid', '非本机 HTTP');
  const local = aiConfig({ WRITING_AI_BASE_URL: 'http://127.0.0.1:9/v1', WRITING_AI_MODEL: 'm', WRITING_AI_API_KEY: 'k' });
  assert.equal(local.mode, 'live');
  assert.equal(local.endpoint, 'http://127.0.0.1:9/v1/chat/completions');
  const remote = aiConfig({ WRITING_AI_BASE_URL: 'https://example.test/v1/', WRITING_AI_MODEL: 'm' });
  assert.equal(remote.endpoint, 'https://example.test/v1/chat/completions');
  const native = aiConfig({ WRITING_AI_BASE_URL: gateways.pa.baseUrl, WRITING_AI_MODEL: lines.gemini.model, WRITING_AI_API_KEY: 'k' });
  assert.equal(native.protocol, 'gemini');
});

test('runModel：定点修订任务带着提示词发到模拟网关，并取回文本', async () => {
  const seen = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      seen.push({ url: request.url, auth: request.headers.authorization, body: JSON.parse(body) });
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: '{"changes":[]}' }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const config = { mode: 'live', model: 'mock-model', endpoint: 'http://127.0.0.1:' + port + '/v1/chat/completions', headers: { Authorization: 'Bearer test-key' } };
  try {
    const text = await runModel(config, 'revise', { target: [{ id: 'p-1', text: '原文' }], sceneBrief: { pov: '林岚' } });
    assert.equal(text, '{"changes":[]}');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].auth, 'Bearer test-key');
    assert.equal(seen[0].body.model, 'mock-model');
    assert.match(seen[0].body.messages[0].content, /修订助手/);
    assert.match(seen[0].body.messages[0].content, /已确认事实优先于未发生的章纲计划/, '带场景简报时追加连续性约束');
    assert.equal(seen[0].body.messages[1].content, JSON.stringify({ target: [{ id: 'p-1', text: '原文' }], sceneBrief: { pov: '林岚' } }));
  } finally {
    server.close();
  }
});

test('runModel：带写作规则的续写与修订请求追加规则约束，没有规则时不追加', async () => {
  const seen = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      seen.push(JSON.parse(body));
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: '续写段落' }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const config = { mode: 'live', model: 'mock-model', endpoint: 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions', headers: { Authorization: 'Bearer test-key' } };
  try {
    await runModel(config, 'draft', { bodyEnding: '原文', writingRules: ['对话里不写心理活动'] });
    await runModel(config, 'revise', { target: [{ id: 'p-1', text: '原文' }], writingRules: ['对话里不写心理活动'] });
    await runModel(config, 'draft', { bodyEnding: '原文' });
    assert.match(seen[0].messages[0].content, /writingRules 是作者为本部作品设定的写作规则/);
    assert.match(seen[1].messages[0].content, /writingRules 是作者为本部作品设定的写作规则/);
    assert.doesNotMatch(seen[2].messages[0].content, /writingRules/);
    assert.equal(seen[0].messages[1].content, JSON.stringify({ bodyEnding: '原文', writingRules: ['对话里不写心理活动'] }));
  } finally {
    server.close();
  }
});

test('runModel：润色将草稿与结构化写法指令分开', async (context) => {
  const seen = [];
  const reply = { kind: 'clarification', question: '你想避开哪类转折？' };
  context.mock.method(globalThis, 'fetch', async (endpoint, request) => {
    seen.push({ endpoint, payload: JSON.parse(request.body) });
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(reply) }] }] });
  });
  const task = 'rule-polish';
  const config = lineConfig(lineFor(task), 'test-key');
  const input = { text: '类似‘雾是从海上来的，但最先消失的是街灯’的语气不要写' };
  assert.deepEqual(JSON.parse(await runModel(config, task, input)), reply);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].endpoint, gateways.pa.baseUrl + '/v1/responses');
  const { instructions: system, input: [author] } = seen[0].payload;
  assert.match(system, /句间逻辑/);
  assert.match(system, /有铺垫或真实对照的转折应保留/);
  assert.match(system, /补足承接或拆句顺叙/);
  assert.match(system, /kind.*suggestion.*explanation.*rule/);
  assert.match(system, /kind.*clarification.*question/);
  assert.ok(!system.includes('最先消失的是街灯'));
  assert.deepEqual(author, { role: 'user', content: JSON.stringify(input) });
});

test('runModel：未配置、未知任务、模型空回复都被拒绝', async () => {
  await assert.rejects(() => runModel({ mode: 'unavailable' }, 'revise', {}), /模型设置里没有可用模型，无法生成/);
  await assert.rejects(() => runModel({ mode: 'live', model: 'm', endpoint: 'http://127.0.0.1:1/v1/chat/completions' }, 'nope', {}), /任务或创作资料格式不正确/);
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: '   ' }, finish_reason: 'stop' }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(
      () => runModel({ mode: 'live', model: 'm', endpoint: 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions' }, 'revise', {}),
      /没有返回可用的完整文本/
    );
  } finally {
    server.close();
  }
});

test('预览 HTTP：无线路拒绝普通生成，有线路也拒绝正式和试用任务', async () => {
  const allowed = new Set(['http://localhost']);
  let config = aiConfig({});
  const server = createServer((req, res) => handleAi(req, res, req.url, config, allowed));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (task) => fetch(origin + '/api/ai/generate', { method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' }, body: JSON.stringify({ task, input: {} }) });
  try {
    const missing = await post('draft');
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), { error: '模型设置里没有可用模型，无法生成。请检查 .env 后重启。' });
    config = { mode: 'live', endpoint: 'http://127.0.0.1:0', model: 'test-only' };
    for (const task of ['formal-prepare', 'formal-chapter', 'formal-prose-repair', 'formal-handoff', 'trial-chapter']) {
      const response = await post(task);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: '此任务只能从对应的桌面入口启动。' });
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

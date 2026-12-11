import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gateway, lines, lineFor, packyModelConfig } from '../src/model-access/routes.js';
import { runModel } from '../src/model-access/service.mjs';
import { aiConfig } from '../tools/preview/model-http.mjs';

test('任务路由：十个原有任务加定点修订与写作规则，未知任务不路由', () => {
  assert.deepEqual(
    ['bootstrap', 'outline', 'extract', 'facts', 'brainstorm', 'dialogue', 'draft', 'intro', 'review', 'revise', 'assistant', 'rule-complete', 'rule-polish'].map((task) => lineFor(task)),
    ['gpt', 'gpt', 'gpt', 'gpt', 'gemini', 'gemini', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek', 'deepseek']
  );
  assert.equal(lineFor('nope'), undefined);
  assert.equal(lines.revise, undefined, '定点修订复用 DeepSeek 线路，不新增线路');
});

test('线路配置：Gemini 走原生接口，其余走 Chat Completions', () => {
  assert.equal(gateway, 'https://cf.api.fan');
  const gemini = packyModelConfig('gemini', 'test-key');
  assert.equal(gemini.protocol, 'gemini');
  assert.equal(gemini.endpoint, gateway + '/v1beta/models/' + encodeURIComponent(lines.gemini.model) + ':generateContent');
  assert.equal(gemini.headers['x-goog-api-key'], 'test-key');
  const deepseek = packyModelConfig('deepseek', 'test-key');
  assert.equal(deepseek.protocol, 'chat-completions');
  assert.equal(deepseek.endpoint, gateway + '/v1/chat/completions');
  assert.equal(deepseek.headers.Authorization, 'Bearer test-key');
  assert.equal(deepseek.key, undefined, '边界只给出请求头，不给出可打日志的裸值');
});

test('aiConfig：没有配置是演示模式，非法配置被拒，本机 HTTP 可用', () => {
  assert.deepEqual(aiConfig({}), { mode: 'demo' });
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'https://example.test/v1' }).mode, 'invalid', '缺模型名');
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'https://user:pw@example.test/v1', WRITING_AI_MODEL: 'm' }).mode, 'invalid', '地址里带凭据');
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'https://example.test/v1?x=1', WRITING_AI_MODEL: 'm' }).mode, 'invalid', '带查询串');
  assert.equal(aiConfig({ WRITING_AI_BASE_URL: 'http://example.test/v1', WRITING_AI_MODEL: 'm' }).mode, 'invalid', '非本机 HTTP');
  const local = aiConfig({ WRITING_AI_BASE_URL: 'http://127.0.0.1:9/v1', WRITING_AI_MODEL: 'm', WRITING_AI_API_KEY: 'k' });
  assert.equal(local.mode, 'live');
  assert.equal(local.endpoint, 'http://127.0.0.1:9/v1/chat/completions');
  const remote = aiConfig({ WRITING_AI_BASE_URL: 'https://example.test/v1/', WRITING_AI_MODEL: 'm' });
  assert.equal(remote.endpoint, 'https://example.test/v1/chat/completions');
  const native = aiConfig({ WRITING_AI_BASE_URL: gateway, WRITING_AI_MODEL: lines.gemini.model, WRITING_AI_API_KEY: 'k' });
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
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: 'stop' }] });
  });
  const task = 'rule-polish';
  const config = packyModelConfig(lineFor(task), 'test-key');
  const input = { text: '类似‘雾是从海上来的，但最先消失的是街灯’的语气不要写' };
  assert.deepEqual(JSON.parse(await runModel(config, task, input)), reply);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].endpoint.endsWith('/v1/chat/completions'));
  const [system, author] = seen[0].payload.messages;
  assert.equal(system.role, 'system');
  assert.match(system.content, /句间逻辑/);
  assert.match(system.content, /有铺垫或真实对照的转折应保留/);
  assert.match(system.content, /补足承接或拆句顺叙/);
  assert.match(system.content, /kind.*suggestion.*explanation.*rule/);
  assert.match(system.content, /kind.*clarification.*question/);
  assert.ok(!system.content.includes('最先消失的是街灯'));
  assert.deepEqual(author, { role: 'user', content: JSON.stringify(input) });
});

test('runModel：未配置、未知任务、模型空回复都被拒绝', async () => {
  await assert.rejects(() => runModel({ mode: 'demo' }, 'revise', {}), /未配置可用的模型服务/);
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

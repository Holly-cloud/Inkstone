import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runModel } from '../src/model-access/service.mjs';

const secret = '林阿九在青岚宗演武场握紧木剑，这段话只能留在本机侧车。';

function captureTrace() {
  const events = [];
  return { events, trace: { enabled: () => true, start: (entry) => { events.push({ kind: 'start', ...entry }); return 't-1'; }, finish: (id, entry) => { events.push({ kind: 'finish', id, ...entry }); }, warn: () => {} } };
}

test('迁书任务调用记录去内容化：不记原文、提示词、回包与拒绝预览，只留元信息与哈希', async () => {
  const { trace, events } = captureTrace();
  const config = { mode: 'live', model: 'stub-model', protocol: 'chat-completions', line: 'deepseek' };
  const transport = async (_endpoint, request) => {
    assert.ok(request.body.includes(secret), '原文确实发送给模型服务');
    return Response.json({ choices: [{ message: { content: JSON.stringify({ notes: [{ chapter: 1, text: secret, function: '原始描述' }] }) } }], usage: { total_tokens: 10 } });
  };
  const result = await runModel(config, 'migration-extract', { projectId: 'p1', batch: 1, chapters: [{ chapter: 1, text: secret }] }, null, trace, transport);
  assert.equal(result.notes[0].text, secret, '调用方仍能拿到回包做侧车落盘');
  const start = events.find(e => e.kind === 'start'), finish = events.find(e => e.kind === 'finish');
  assert.equal(start.redacted, true);
  assert.equal(start.task, 'migration-extract');
  assert.match(start.system, /不记录提示与原文/);
  assert.match(start.user, /输入已去内容化/);
  assert.match(start.inputHash, /^[a-f0-9]{64}$/u);
  assert.match(finish.responseHash, /^[a-f0-9]{64}$/u);
  assert.equal(finish.redacted, true);
  assert.equal(finish.usage.total_tokens, 10);
  assert.equal(JSON.stringify(events).includes('林阿九'), false, '调用记录中查不到原句或专名');
  assert.equal(JSON.stringify(events).includes('演武场'), false);
  assert.equal(JSON.stringify(events).includes('原始描述'), false, '回包内容也不进入调用记录');
  assert.equal(JSON.stringify(events).includes('projectId'), false, '请求正文不进入调用记录');
});

test('迁书任务失败诊断去内容化：回包预览与解析信息不带原文', async () => {
  const { trace, events } = captureTrace();
  const config = { mode: 'live', model: 'stub-model', protocol: 'chat-completions', line: 'deepseek' };
  const transport = async () => new Response('<html><body>' + secret + '</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  let error = null;
  try { await runModel(config, 'migration-abstract', { projectId: 'p1', analysis: {}, avoidNames: [] }, null, trace, transport); }
  catch (caught) { error = caught; }
  assert.ok(error, '应抛出错误');
  assert.equal(error.failureCode, 'envelope');
  const dump = JSON.stringify({ message: error.message, authorDetail: error.authorDetail, diagnostic: error.diagnostic, trace: events });
  assert.equal(dump.includes('林阿九'), false);
  assert.equal(dump.includes('演武场'), false);
  assert.equal(dump.includes('握紧木剑'), false);
  assert.equal(error.diagnostic?.redacted, undefined);
  const finish = events.find(e => e.kind === 'finish');
  assert.equal(finish.redacted, true);
});

test('迁书任务要求 JSON 回包；非 JSON 或非对象结构直接失败且不泄内容', async () => {
  const { trace, events } = captureTrace();
  const config = { mode: 'live', model: 'stub-model' };
  let error = null;
  try { await runModel(config, 'migration-merge', { projectId: 'p1', notes: [] }, null, trace, async () => Response.json({ choices: [{ message: { content: '不是 JSON：' + secret } }] })); }
  catch (caught) { error = caught; }
  assert.equal(error.failureCode, 'syntax');
  assert.doesNotMatch(JSON.stringify({ events, message: error.message, authorDetail: error.authorDetail }), /林阿九/u);
  let shapeError = null;
  try { await runModel(config, 'migration-merge', { projectId: 'p1', notes: [] }, null, trace, async () => Response.json({ choices: [{ message: { content: JSON.stringify([1, 2, 3]) } }] })); }
  catch (caught) { shapeError = caught; }
  assert.equal(shapeError.failureCode, 'structure');
});

test('非迁书任务调用记录仍保留原有内容（回归）', async () => {
  const { trace, events } = captureTrace();
  const config = { mode: 'live', model: 'stub-model' };
  await runModel(config, 'intro', { intro: '一段普通简介内容' }, null, trace, async () => Response.json({ choices: [{ message: { content: '润色后的简介' } }] }));
  const start = events.find(e => e.kind === 'start'), finish = events.find(e => e.kind === 'finish');
  assert.equal(start.redacted, undefined);
  assert.match(start.user, /一段普通简介内容/u);
  assert.match(finish.response, /润色后的简介/u);
});

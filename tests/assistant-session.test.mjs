import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { historyLimits, normalizeSession, toHistory } from '../src/assistant/session-model.js';
import { pruneAssistantSessions, readAssistantSession, writeAssistantSession } from '../src/desktop/storage/assistant-session.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { assistantInput } from '../src/model-access/client.js';
import { formalProject } from '../src/project/formal-production.js';

const book = { id: 'p1', title: '测试作品', genre: '', intro: '', guide: '', premise: '', chapters: [], entries: [], relations: [], threads: [], rules: { items: [] } };
const config = { mode: 'live', model: 'stub-model', endpoint: 'https://example.test/v1/chat/completions', headers: {} };
const chatReply = { choices: [{ message: { content: '{"kind":"message","text":"好的"}' }, finish_reason: 'stop' }] };
const geminiReply = { candidates: [{ content: { parts: [{ text: '{"kind":"message","text":"好的"}' }] }, finishReason: 'STOP' }] };

function stub(reply = chatReply) {
  const seen = [];
  const transport = async (endpoint, request) => { seen.push(JSON.parse(request.body)); return Response.json(reply); };
  return { seen, transport };
}

const said = (role, text) => ({ role, text, at: '2026-12-12T08:00:00.000Z' });

test('同一会话里先定人称再追问：历史按原顺序作为独立轮次发出', async () => {
  const { seen, transport } = stub();
  const messages = [said('human', '这章用第一人称'), said('system', '好的，这一章用第一人称叙述。')];
  const input = assistantInput(book, null, 'write', '我刚才要求什么', [], toHistory(messages).turns);
  await runModel(config, 'assistant', input, undefined, undefined, transport);
  const [body] = seen;
  assert.deepEqual(body.messages.map((item) => item.role), ['system', 'user', 'assistant', 'user'], 'system、两轮历史、当前这句');
  assert.equal(body.messages[1].content, '这章用第一人称');
  assert.equal(body.messages[2].content, '好的，这一章用第一人称叙述。');
  const current = JSON.parse(body.messages[3].content);
  assert.equal(current.request, '我刚才要求什么');
  assert.equal(Object.hasOwn(current, 'sessionHistory'), false, '历史不重复塞进当前这句的内容里');
});

test('gemini 线路同样按多条 contents 发送，助手那侧记为 model', async () => {
  const { seen, transport } = stub(geminiReply);
  const messages = [said('human', '这章用第一人称'), said('system', '好的。')];
  const input = assistantInput(book, null, 'write', '我刚才要求什么', [], toHistory(messages).turns);
  await runModel({ ...config, protocol: 'gemini' }, 'assistant', input, undefined, undefined, transport);
  const [body] = seen;
  assert.deepEqual(body.contents.map((item) => item.role), ['user', 'model', 'user']);
  assert.equal(body.contents[0].parts[0].text, '这章用第一人称');
  assert.equal(body.contents[1].parts[0].text, '好的。');
  assert.equal(Object.hasOwn(JSON.parse(body.contents[2].parts[0].text), 'sessionHistory'), false);
});

test('没有历史时请求体与改动前一致：两条消息、字段顺序不变', async () => {
  const { seen, transport } = stub();
  const input = assistantInput(book, null, 'write', '本章资料', []);
  assert.equal(Object.hasOwn(input, 'sessionHistory'), false, '空的会话历史不进入输入');
  await runModel(config, 'assistant', input, undefined, undefined, transport);
  const [body] = seen;
  assert.deepEqual(Object.keys(body), ['model', 'messages', 'stream'], '键与顺序都与改动前相同');
  assert.equal(body.model, 'stub-model');
  assert.equal(body.stream, false);
  assert.equal(body.messages.length, 2);
  assert.equal(body.messages[0].role, 'system');
  assert.equal(body.messages[1].role, 'user');
  assert.equal(body.messages[1].content, JSON.stringify(input), '输入整段仍是当前这一句的内容');
});

test('历史双限：最多 8 条、6000 字，超出从最早丢并留占位一行', () => {
  const many = Array.from({ length: 12 }, (_, index) => said('human', '第' + index + '句'));
  const capped = toHistory(many);
  assert.equal(capped.turns.length, historyLimits.turns);
  assert.equal(capped.omitted, 4);
  assert.equal(capped.turns[0].text, '（更早的 4 轮已略去）\n第4句');
  assert.equal(capped.turns.at(-1).text, '第11句');

  const long = Array.from({ length: 5 }, (_, index) => said('human', String(index).repeat(2000)));
  const byChars = toHistory(long);
  assert.equal(byChars.omitted, 2, '按 6000 字丢掉最早两条');
  assert.equal(byChars.turns.length, 3);

  const huge = toHistory([said('human', '字'.repeat(5000))]);
  assert.equal(huge.turns[0].text.length, historyLimits.messageChars, '单条截到 2000 字');
  assert.equal(toHistory([]).turns.length, 0);
});

test('文件里的角色、时间与提案指针被清洗，最多留最近 200 条', () => {
  const raw = { messages: Array.from({ length: 260 }, (_, index) => ({ role: index % 2 ? 'system' : 'human', text: '第' + index + '句', at: '' })) };
  const kept = normalizeSession(raw, 'p1');
  assert.equal(kept.messages.length, historyLimits.keep);
  assert.equal(kept.messages.at(-1).text, '第259句');
  const cleaned = normalizeSession({ messages: [{ role: 'other', text: '越权角色' }, { role: 'system', text: '答复', proposal: { kind: 'batch', chapterId: 'c1' } }, { role: 'human', text: '   ' }] }, 'p1');
  assert.equal(cleaned.projectId, 'p1');
  assert.deepEqual(cleaned.messages, [{ role: 'system', text: '答复', proposal: { kind: 'batch', chapterId: 'c1' } }]);
});

test('会话按作品存在旁路目录，重开后仍在；作品消失时一并删掉', () => {
  const root = mkdtempSync(join(tmpdir(), 'inkstone-assistant-'));
  try {
    writeAssistantSession(root, 'p1', { messages: [said('human', '这章用第一人称'), said('system', '好的。')] });
    assert.equal(existsSync(join(root, 'assistant', 'p1.json')), true, '落在 assistant/<projectId>.json');
    const reopened = readAssistantSession(root, 'p1');
    assert.deepEqual(reopened.messages.map((item) => item.text), ['这章用第一人称', '好的。'], '重启后再读仍在');
    assert.equal(readAssistantSession(root, 'p2'), null);
    writeAssistantSession(root, 'p2', { messages: [said('human', '别的作品')] });
    writeAssistantSession(root, 'p1', { messages: [said('human', '接着聊')] });
    pruneAssistantSessions(root, new Set(['p1']));
    assert.equal(existsSync(join(root, 'assistant', 'p2.json')), false, '作品删了就删它的会话');
    assert.equal(readAssistantSession(root, 'p1').messages[0].text, '接着聊');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('正式档输入带作品 id 与准备批次，助手不用猜目标', () => {
  const formal = formalProject({ title: '合成正式档', genre: '悬疑', premise: '合成前提', intro: '', guide: '' });
  const input = assistantInput(formal, formal.chapters[0], 'home', '你来安排', []);
  assert.equal(input.projectId, formal.id);
  assert.equal(input.production.phase, 'setup');
  assert.equal(input.production.planReleased, false);
  assert.deepEqual(input.production.nextBatch, { kind: 'story' }, '当前该做第一批准备');
  const manual = assistantInput(book, null, 'home', '你好', []);
  assert.equal(manual.projectId, 'p1');
  assert.equal(Object.hasOwn(manual, 'production'), false, '普通作品不带正式档字段');
});

test('正式档的系统说明写明 changes 不可用、该用准备批次', async () => {
  const { seen, transport } = stub();
  const formal = formalProject({ title: '合成正式档', genre: '悬疑', premise: '合成前提', intro: '', guide: '' });
  await runModel(config, 'assistant', assistantInput(formal, formal.chapters[0], 'home', '你来安排'), undefined, undefined, transport);
  const system = seen[0].messages[0].content;
  assert.match(system, /正式档/);
  assert.match(system, /不要返回 changes/);
  assert.match(system, /production-prepare/);
  assert.match(system, /production-outline/);
});

test('自由档系统说明不提供 production-* 工具，并明说不能调用', async () => {
  const { seen, transport } = stub();
  await runModel(config, 'assistant', assistantInput(book, null, 'write', '查资料'), undefined, undefined, transport);
  const system = seen[0].messages[0].content;
  assert.match(system, /普通自由档作品（输入没有 production）不得使用任何 production- 开头的正式档操作/u);
  assert.match(system, /这是普通（自由档）作品，不能使用任何 production- 开头的正式档操作/u);
  assert.doesNotMatch(system, /(^|\n)production-(?:prepare|outline|status|release|single)/u);
  assert.match(system, /(^|\n)get-chapter ·/u);
});

test('作品 ID 不合规时不落到目录外', () => {
  const root = mkdtempSync(join(tmpdir(), 'inkstone-assistant-'));
  try {
    for (const id of ['../escape', 'a/b', '', 'x'.repeat(65), '..\\win']) {
      assert.throws(() => readAssistantSession(root, id), /作品 ID 无效/);
      assert.throws(() => writeAssistantSession(root, id, { messages: [] }), /作品 ID 无效/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

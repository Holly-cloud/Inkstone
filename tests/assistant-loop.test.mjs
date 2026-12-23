import test from 'node:test';
import assert from 'node:assert/strict';
import { clipStep, readData, toolGuide } from '../src/assistant/tools.js';
import { assistantFailureMessage, budgetText, maxSteps, nextAction, pausedWritingText, stepText, suggestText, toolFeed } from '../src/assistant/agent-loop.js';

// 合成夹具：章节、人物与伏笔都是单测假数据，不对应任何真实作品。
const secret = '合成秘密：钥匙能开档案馆。';
const book = {
  chapters: [
    { id: 'one', title: '合成第一章', state: '已完成', goal: 2000, beat: '合成章纲：主角发现线索。', body: '合成正文开头。' + secret + '\n\n第二段提到旧钥匙。' },
    { id: 'two', title: '合成第二章', state: '写作中', goal: 2400, beat: '合成章纲：追踪旧钥匙。', body: '合成第二章正文：旧钥匙在钟楼下。'.repeat(200) },
  ],
  entries: [{ id: 'hero', group: '人物', name: '合成主角', label: '测试用', description: '合成人物描述，仅用于单测。' }],
  threads: [{ id: 'key', title: '合成伏笔', status: '已埋设', setupId: 'one', payoffId: 'two', actualId: '', clue: '合成线索：旧钥匙。', secret }],
};

test('循环只认单个取数工具，写与导航分开处理', () => {
  assert.equal(nextAction({ kind: 'tool', tool: 'get-chapter', id: 'one' }).kind, 'read');
  assert.equal(nextAction({ kind: 'tool', tool: 'get-chapter', id: 'one' }).step, 1);
  assert.equal(nextAction({ kind: 'tool', tool: 'save-manuscript', id: 'one' }).kind, 'write');
  assert.equal(nextAction({ kind: 'tool', tool: 'navigate', id: 'library' }).kind, 'suggest');
  assert.equal(nextAction({ kind: 'message', text: '先查一下。' }).kind, 'message');
  assert.equal(nextAction({ kind: 'changes', items: [] }).kind, 'changes');
});

test('产物保留完整正文，但不能夹带写入字段', () => {
  const plan = { kind: 'artifact', title: '线索', type: '资料条目', text: '长'.repeat(5000) + '<原文>' };
  assert.deepEqual(nextAction(plan, { formal: true }), plan);
  for (const invalid of [{ ...plan, apply: 'save-manuscript' }, { ...plan, text: ' ' }, { ...plan, title: '长'.repeat(81) }, { ...plan, text: '长'.repeat(24001) }]) {
    assert.equal(nextAction(invalid).kind, 'invalid');
  }
});

test('模型一次给多个工具、或坏格式都被拒绝', () => {
  for (const plan of [{ kind: 'tool', tools: [{ tool: 'get-chapter' }] }, { kind: 'tool', tool: ['get-chapter'] }, { kind: 'tool' }, [], null]) {
    assert.equal(nextAction(plan).kind, 'invalid');
  }
  assert.match(nextAction({ kind: 'tool', tools: [] }).message, /一次只能给一个工具/);
});

test('步数上限 K=4：第五步取数停下并说明还需要 1 步', () => {
  assert.equal(maxSteps, 4);
  assert.equal(nextAction({ kind: 'tool', tool: 'get-chapter', id: 'one' }, { used: 3 }).step, 4);
  const action = nextAction({ kind: 'tool', tool: 'get-chapter', id: 'one' }, { used: 4 });
  assert.equal(action.kind, 'budget');
  assert.match(action.text, /还需要 1 步，是否继续/);
  assert.equal(action.text, budgetText(4, 4));
});

test('取数结果脱敏、限长，超出标明截断', () => {
  const chapter = readData({ kind: 'tool', tool: 'get-chapter', id: 'one' }, { book });
  assert.match(chapter.text, /合成第一章/);
  assert.match(chapter.text, /已完成/);
  assert.match(chapter.text, /合成章纲/);
  assert.match(chapter.text, /合成正文开头/);
  assert.equal(chapter.text.includes(secret), false, '未揭晓的秘密不返回');
  assert.match(chapter.text, /［未揭晓］/);

  const long = clipStep('长'.repeat(900));
  assert.equal(long.startsWith('长'.repeat(800)), true);
  assert.match(long, /已截断，原文共 900 字/);
  assert.ok(long.length < 900);
});

test('伏笔、人物卡：字段齐全且不带秘密', () => {
  const thread = readData({ kind: 'tool', tool: 'get-thread', id: 'key' }, { book });
  assert.match(thread.text, /合成伏笔/);
  assert.match(thread.text, /已埋设/);
  assert.match(thread.text, /埋设：第 1 章《合成第一章》/);
  assert.match(thread.text, /回收：第 2 章《合成第二章》/);
  assert.match(thread.text, /合成线索/);
  assert.equal(thread.text.includes('档案馆'), false);

  const entry = readData({ kind: 'tool', tool: 'get-entry', id: 'hero' }, { book });
  assert.match(entry.text, /人物 · 合成主角/);
  assert.match(entry.text, /合成人物描述/);
});

test('正文检索：带章序号与前后文，命中条数有上限', () => {
  const hit = readData({ kind: 'tool', tool: 'search-text', fields: { query: '旧钥匙' } }, { book });
  assert.ok(book.chapters[1].body.split('旧钥匙').length - 1 > 5, '夹具里命中数要多于上限，上限才算真的生效');
  const lines = hit.text.split('\n').filter((line) => line.startsWith('第 '));
  assert.equal(lines.length, 5);
  assert.match(lines[0], /第 1 章《合成第一章》/);
  assert.match(lines[1], /第 2 章《合成第二章》/);
  assert.match(lines[1], /【旧钥匙】/);
  assert.ok(hit.text.includes('…'), '片段带前后省略号');
});

test('检索无命中时明说，不返回空串', () => {
  const miss = readData({ kind: 'tool', tool: 'search-text', fields: { query: '不存在的字' } }, { book });
  assert.equal(miss.text.includes('未在正文中找到'), true);
});

test('回喂消息有固定结构，界面文案分开写', () => {
  const feed = toolFeed('get-chapter', true, '合成摘要');
  assert.equal(feed.role, 'user');
  assert.deepEqual(JSON.parse(feed.text), { tool: 'get-chapter', ok: true, summary: '合成摘要' });
  assert.match(stepText(1, 2, '读取章节资料', '合成摘要'), /^第 1\/2 步 · 读取章节资料\n合成摘要$/);
  assert.match(suggestText('打开页面'), /助手建议：打开页面/);
});

test('正式档：模型回 changes 时直接说明该走准备批次，不落进兜底句', () => {
  const action = nextAction({ kind: 'changes', items: [{ action: 'intro', text: '合成简介' }] }, { formal: true });
  assert.equal(action.kind, 'invalid');
  assert.match(action.message, /正式档/);
  assert.match(action.message, /准备/);
  assert.match(action.message, /作品没有改动/);
  assert.equal(action.message.includes('未支持的操作'), false, '不再给看不懂的兜底句');
  assert.equal(nextAction({ kind: 'changes', items: [] }).kind, 'changes', '非正式档仍进待审阅');
});

test('无法识别的方案类型点名类型，不静默当成 changes', () => {
  const action = nextAction({ kind: 'tool_call', tool: 'get-chapter' });
  assert.equal(action.kind, 'invalid');
  assert.match(action.message, /tool_call/);
  assert.match(nextAction({ kind: 'proposal' }).message, /proposal/);
  assert.match(nextAction({}).message, /回包格式无法识别/);
  assert.match(nextAction({}).message, /作品没有改动/);
});

test('暂停或运行中的正文批次拦下新生成时给出下一步', () => {
  assert.match(pausedWritingText({ state: 'paused' }), /继续正文生成/);
  assert.match(pausedWritingText({ state: 'paused', usedCalls: 10, callLimit: 10 }), /重新发起新一批生成/u);
  assert.match(pausedWritingText({ state: 'running' }), /进行中/);
  assert.equal(pausedWritingText({ state: 'done' }), '');
  assert.equal(pausedWritingText(undefined), '');
});

test('助手失败文案保留具体校验原因、传输说明与诊断信息', () => {
  const validation = new Error('普通（自由档）作品不能调用正式档操作：production-release。');
  const validationText = assistantFailureMessage(validation);
  assert.match(validationText, /这一步没有完成。/);
  assert.match(validationText, /普通（自由档）作品不能调用正式档操作：production-release。/);
  assert.match(validationText, /作品和此前的对话不变。/);

  const semantic = Object.assign(new Error('模型提交的改动没有通过校验：缺少 chapterId。作品没有改动。'), { failureCode: 'semantic', diagnostic: { code: 'semantic', task: 'assistant' } });
  const semanticText = assistantFailureMessage(semantic);
  assert.match(semanticText, /模型返回的内容不符合本次写作或计划约束。/);
  assert.match(semanticText, /缺少 chapterId/);
  assert.equal(semantic.diagnostic.task, 'assistant', '诊断保留在 error 上');

  const transport = Object.assign(new Error('DeepSeek：模型服务拒绝了本次请求（HTTP 401）。'), { failureCode: 'rejected', authorDetail: '线路拒绝请求（HTTP 401 · invalid_request_error）', transportHint: 'http-error' });
  const transportText = assistantFailureMessage(transport);
  assert.match(transportText, /模型服务拒绝了本次请求。/);
  assert.match(transportText, /线路拒绝请求（HTTP 401 · invalid_request_error）/);
  assert.match(transportText, /DeepSeek：模型服务拒绝了本次请求（HTTP 401）。/);

  const detail = '已尝试基础岗位重试仍失败。原模型（BL）：syntax 坏 JSON；基础岗位（Pa）：structure 缺字段';
  const fallback = Object.assign(new Error(detail), { failureCode: 'syntax', authorDetail: detail, fallbackAttempted: true });
  assert.equal(assistantFailureMessage(fallback).split(detail).length - 1, 1, 'authorDetail 与 message 相同不重复');
  assert.match(assistantFailureMessage(semantic, { targetId: 'c1' }), /缺少 chapterId/, '有目标章节时也保留原因');
  assert.equal(assistantFailureMessage(new Error('生成期间正文或相关资料已更新。'), { targetId: 'c1' }), '生成期间正文或相关资料已更新。');
  assert.match(assistantFailureMessage(validation, { aborted: true }), /已按你的操作停止。/);
  assert.doesNotMatch(assistantFailureMessage(validation, { aborted: true }), /production-release/, '取消时不附带过期错误');
});

test('取数工具出现在给模型的工具清单里', () => {
  for (const name of ['get-chapter', 'get-thread', 'get-entry', 'search-text']) {
    assert.equal(toolGuide.split('\n').some((line) => line.startsWith(name + ' ·')), true, name);
  }
});

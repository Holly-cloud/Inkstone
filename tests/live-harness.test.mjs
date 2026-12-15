import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assistantPausedBook, formalChapterBook, prepareBook } from './live/fixtures.mjs';
import { createBudget, evaluateAssistantReply, hardProseFailures, publicConfigInfo, resolveLiveConfig } from './live/harness.mjs';
import { formalWritingInput } from '../src/project/formal-writing.js';
import { assistantInput } from '../src/model-access/client.js';
import { formalInput, nextFormalBatch } from '../src/project/formal-production.js';

test('实操测试：达到调用上限即拒绝，失败也占额度，不自动重试', async () => {
  const budget = createBudget(2);
  assert.equal(await budget.call('一', async () => 'ok'), 'ok');
  await assert.rejects(() => budget.call('二', async () => { throw new Error('线路超时'); }), /线路超时/);
  assert.equal(budget.used, 2);
  await assert.rejects(() => budget.call('三', async () => '不该发送'), { code: 'LIVE_BUDGET_EXCEEDED' });
  assert.equal(budget.used, 2);
});

test('实操测试：密钥只进请求头，缺配置时跳过，对外信息不含密钥', () => {
  const secret = 'test-only-hidden-value-0123456789';
  const missing = resolveLiveConfig({ env: {}, root: '/nonexistent', readBuiltin: () => null });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /WRITING_AI_API_KEY/);
  const env = resolveLiveConfig({ env: { WRITING_AI_BASE_URL: 'https://cf.api.fan/v1', WRITING_AI_MODEL: 'deepseek-flash', WRITING_AI_API_KEY: secret }, readBuiltin: () => null });
  assert.equal(env.ok, true);
  assert.equal(env.source, 'env');
  assert.match(publicConfigInfo(env).label, /DeepSeek/);
  assert.ok(!JSON.stringify(publicConfigInfo(env)).includes(secret));
  assert.equal(env.config.endpoint, 'https://cf.api.fan/v1/responses');
  const builtin = resolveLiveConfig({ env: {}, readBuiltin: () => secret });
  assert.equal(builtin.ok, true);
  assert.equal(builtin.source, 'builtin-key.json');
  assert.ok(!JSON.stringify(publicConfigInfo(builtin)).includes(secret));
  assert.ok(builtin.config.redaction);
});

test('实操测试：助手修复全角引号 JSON，暂停批次拦截生成并给出下一步', () => {
  const { book, chapter } = assistantPausedBook();
  const repaired = evaluateAssistantReply('{「kind」:「message」,「text」:「请先到正文页点继续正文生成，接着上一批写。」}', { book, chapter });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.kind, 'message');
  assert.equal(repaired.repaired, true);
  assert.match(repaired.message, /继续正文生成/);
  assert.ok(!repaired.message.includes('kind'));
  const blocked = evaluateAssistantReply('{"kind":"tool","tool":"production-single","id":"c0"}', { book, chapter });
  assert.equal(blocked.ok, true);
  assert.equal(blocked.kind, 'blocked-next-step');
  assert.match(blocked.message, /暂停/);
  assert.match(blocked.message, /继续|收口/);
  const resume = evaluateAssistantReply('{"kind":"tool","tool":"production-resume","id":"live-book"}', { book, chapter });
  assert.equal(resume.ok, true);
  assert.equal(resume.kind, 'write-proposal');
  assert.equal(resume.plan.tool, 'production-resume');
  const broken = evaluateAssistantReply('{「kind」:「message」', { book, chapter });
  assert.equal(broken.ok, false);
  assert.equal(broken.kind, 'malformed-json');
  assert.ok(!broken.message.includes('「kind」'), '坏回包不能原样贴给作者');
});

test('实操测试：夹具走真实输入组装，第二段带 continuation', () => {
  const { book, chapter } = formalChapterBook();
  const first = formalWritingInput(book, chapter, { planVersion: 1, parts: [] });
  assert.equal(first.part, 1);
  assert.equal(first.parts, 2);
  assert.equal(first.continuation, undefined);
  const second = formalWritingInput(book, chapter, { planVersion: 1, parts: ['雾很重，许灯把账本摊在柜台上。'] });
  assert.equal(second.part, 2);
  assert.match(second.continuation, /许灯把账本摊在柜台上/);
  const assistant = assistantPausedBook();
  const input = assistantInput(assistant.book, assistant.chapter, 'write', '请生成本章正文。');
  assert.equal(input.production.mode, 'formal60');
  assert.equal(input.production.planReleased, true);
  const prepare = prepareBook();
  const batch = nextFormalBatch(prepare);
  assert.equal(batch.kind, 'story');
  assert.equal(formalInput(prepare, batch).kind, 'story');
});

test('实操测试：风格规则只报告，格式/占位/术语/截断才算硬失败', () => {
  const findings = [
    { rule: 'not-is-comparison', level: 'ack', paragraph: 2, excerpt: '不是风，是潮声', message: '否定对比句' },
    { rule: 'cliche-density-tic', level: 'density', paragraph: 1, excerpt: '缓缓', message: '套话' },
    { rule: 'placeholder-leak', level: 'hard', paragraph: 1, excerpt: 'TODO', message: '占位符' },
    { rule: 'meta-leak', level: 'hard', paragraph: 3, excerpt: '章纲', message: '写作术语' },
  ];
  assert.deepEqual(hardProseFailures(findings).map((item) => item.rule), ['placeholder-leak', 'meta-leak']);
});

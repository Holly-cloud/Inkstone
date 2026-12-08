import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeRulesProvider, RULES_PROVIDERS, getRulesProvider, hasRulesProvider, listRulesProviders, registerRulesProvider } from '../rules/rules-provider.mjs';
import { ZhijianRulesProvider, RULE_COMPLETE_TASK, RULE_POLISH_TASK } from '../rules/zhijian-provider.mjs';
import { createRulesUi, resetRulesUi, canSuggest, isFreshCandidate, applyCandidate, dropStaleCandidate, SUGGEST_DELAY } from '../rules/rules-ui.js';

test('规则 provider：离线假实现不联网，补全接在草稿后面、润色保留原意', async () => {
  const provider = new FakeRulesProvider();
  assert.equal(provider.available, true);
  const completion = await provider.complete({ draft: '对话里不写心理活动' });
  assert.ok(completion.text.length > 0);
  assert.ok(!completion.text.includes('对话里不写心理活动'), '补全不重复草稿已有内容');
  assert.equal((await provider.complete({ draft: '' })).text, '');
  const polished = await provider.polish({ text: '对话里不要写心理活动' });
  assert.equal(polished.text, '对话里不写心理活动。');
  assert.equal((await provider.polish({ text: '   ' })).text, '');
  assert.ok(SUGGEST_DELAY >= 300 && SUGGEST_DELAY <= 1500, '停笔片刻后再说');
});

test('规则 provider：纸间线路把补全与润色交给既有任务名', async () => {
  const calls = [];
  globalThis.zhijianDesktop = {
    generate: async (requestId, task, input) => { calls.push({ task, input }); return { ok: true, value: '  ，只写动作。  ' }; },
    cancel: async () => {}
  };
  try {
    const provider = new ZhijianRulesProvider();
    assert.equal((await provider.complete({ draft: '对话' })).text, '，只写动作。');
    assert.equal((await provider.polish({ text: '对话' })).text, '，只写动作。');
    assert.deepEqual(calls.map((call) => call.task), [RULE_COMPLETE_TASK, RULE_POLISH_TASK]);
    assert.deepEqual(calls[0].input, { draft: '对话' });
  } finally {
    delete globalThis.zhijianDesktop;
  }
});

test('规则 provider：注册表沿用审阅的写法，未知接口回落到假实现', () => {
  assert.ok(hasRulesProvider('fake'));
  assert.equal(getRulesProvider('nope').id, 'fake');
  const stub = { id: 'stub', name: '测试桩', available: true, note: '', complete: async () => ({ text: 'x' }), polish: async () => ({ text: 'y' }) };
  registerRulesProvider('stub', stub);
  assert.equal(getRulesProvider('stub'), stub);
  assert.ok(listRulesProviders().some((item) => item.id === 'stub'));
  delete RULES_PROVIDERS.stub;
  assert.throws(() => registerRulesProvider('bad', { id: 'bad' }), /注册参数无效/);
});

test('自动补全：输入法组合期间不请求，过期候选不显示也不能采纳', () => {
  const ui = createRulesUi();
  const on = { autoSuggest: true };
  const off = { autoSuggest: false };
  assert.equal(canSuggest(ui, on), false, '空草稿不请求');
  ui.draft = '对话里不写';
  assert.equal(canSuggest(ui, on), true);
  assert.equal(canSuggest(ui, off), false, '关掉自动建议后不请求');
  ui.composing = true;
  assert.equal(canSuggest(ui, on), false, '输入法组合中不请求');
  ui.composing = false;
  ui.pending = 'complete';
  assert.equal(canSuggest(ui, on), false, '上一个请求没回来时不重复请求');
  ui.pending = null;
  const candidate = { text: '，只写动作。', forDraft: ui.draft };
  assert.equal(isFreshCandidate(candidate, ui.draft), true);
  assert.equal(applyCandidate(ui.draft, candidate), '对话里不写，只写动作。', '只追加，不覆盖已输入内容');
  ui.draft = '对话里不写心理';
  assert.equal(isFreshCandidate(candidate, ui.draft), false, '草稿变了，候选过期');
  assert.equal(applyCandidate(ui.draft, candidate), '对话里不写心理', '过期候选不会被采纳');
  ui.candidate = candidate;
  dropStaleCandidate(ui);
  assert.equal(ui.candidate, null, '过期候选立刻作废');
  resetRulesUi(ui);
  assert.equal(ui.draft, '');
});

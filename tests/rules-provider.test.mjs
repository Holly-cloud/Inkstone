import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeRulesProvider, RULES_PROVIDERS, getRulesProvider, hasRulesProvider, listRulesProviders, registerRulesProvider } from '../src/writing-rules/rules-provider.mjs';
import { ZhijianRulesProvider, RULE_COMPLETE_TASK, RULE_POLISH_TASK } from '../src/writing-rules/zhijian-provider.mjs';
import { createRulesUi, resetRulesUi, canSuggest, canUnderstandRule, canSaveRule, isFreshCandidate, applyCandidate, dropStaleCandidate, SUGGEST_DELAY } from '../src/writing-rules/rules-ui.js';

test('规则 provider：离线假实现不联网，补全接在草稿后面、润色保留原意', async () => {
  const provider = new FakeRulesProvider();
  assert.equal(provider.available, true);
  const completion = await provider.complete({ draft: '对话里不写心理活动' });
  assert.ok(completion.text.length > 0);
  assert.ok(!completion.text.includes('对话里不写心理活动'), '补全不重复草稿已有内容');
  assert.equal((await provider.complete({ draft: '' })).text, '');
  const polished = await provider.polish({ text: '对话里不要写心理活动' });
  assert.equal(polished.kind, 'suggestion');
  assert.equal(polished.rule, '对话里不写心理活动。');
  assert.match(polished.explanation, /不判断反例/);
  assert.equal((await provider.polish({ text: '   ' })).kind, 'clarification');
  assert.ok(SUGGEST_DELAY >= 300 && SUGGEST_DELAY <= 1500, '停笔片刻后再说');
});

test('规则 provider：纸间线路把补全与润色交给既有任务名', async () => {
  const calls = [];
  globalThis.zhijianDesktop = {
    generate: async (requestId, task, input) => { calls.push({ task, input }); return { ok: true, value: task === RULE_COMPLETE_TASK ? '  ，只写动作。  ' : JSON.stringify({ kind: 'suggestion', explanation: '  将约束具体化。  ', rule: '  对话中只写动作。  ' }) }; },
    cancel: async () => {}
  };
  try {
    const provider = new ZhijianRulesProvider();
    assert.equal((await provider.complete({ draft: '对话' })).text, '，只写动作。');
    assert.deepEqual(await provider.polish({ text: '对话' }), { kind: 'suggestion', explanation: '将约束具体化。', rule: '对话中只写动作。' });
    assert.deepEqual(calls.map((call) => call.task), [RULE_COMPLETE_TASK, RULE_POLISH_TASK]);
    assert.deepEqual(calls.map(({ input }) => input), [{ draft: '对话' }, { text: '对话' }]);
  } finally {
    delete globalThis.zhijianDesktop;
  }
});

test('规则 provider：接受单句追问，拒绝旧协议、混合协议和畸形内容', async () => {
  let value;
  globalThis.zhijianDesktop = { generate: async () => ({ ok: true, value }) };
  try {
    const provider = new ZhijianRulesProvider();
    const input = { text: '这种调子不要' };
    const clarification = { kind: 'clarification', question: '你是想避开意象跳跃，还是避开冷淡的叙述语气？' };
    const suggestion = { kind: 'suggestion', explanation: '焦点切换缺乏承接', rule: '先补足承接，再切换焦点。' };
    value = JSON.stringify(clarification);
    assert.deepEqual(await provider.polish(input), clarification);
    for (const invalid of [
      '纯文本', '[]', '{', JSON.stringify({ text: '旧协议' }),
      ...[
        { ...suggestion, explanation: ' ' }, { ...suggestion, rule: 1 }, { ...suggestion, rule: '长'.repeat(601) },
        { ...suggestion, question: clarification.question }, { ...clarification, rule: suggestion.rule },
        { ...clarification, explanation: suggestion.explanation }, { ...clarification, question: '先解释。再追问？' },
        { ...clarification, question: '第一问？第二问？' }, { ...clarification, question: '还需确认' },
      ].map((item) => JSON.stringify(item)),
    ]) {
      value = invalid;
      await assert.rejects(() => provider.polish(input), /格式不正确|未返回完整|建议超过 600 字上限/);
    }
  } finally {
    delete globalThis.zhijianDesktop;
  }
});

test('规则 provider：注册表沿用审阅的写法，未知接口回落到假实现', () => {
  assert.ok(hasRulesProvider('fake'));
  assert.equal(getRulesProvider('nope').id, 'fake');
  const stub = { id: 'stub', name: '测试桩', available: true, note: '', complete: async () => ({ text: 'x' }), polish: async () => ({ kind: 'suggestion', explanation: 'x', rule: 'y' }) };
  registerRulesProvider('stub', stub);
  assert.equal(getRulesProvider('stub'), stub);
  assert.ok(listRulesProviders().some((item) => item.id === 'stub'));
  delete RULES_PROVIDERS.stub;
  assert.throws(() => registerRulesProvider('bad', { id: 'bad' }), /注册参数无效/);
});

test('理解与保存：手写可直接保存，补全不能超限，AI 建议仍须对应当前草稿', () => {
  const ui = createRulesUi();
  const near = '字'.repeat(599);
  const candidate = { text: '补'.repeat(9), forDraft: near };
  assert.equal(applyCandidate(near, candidate), near);
  assert.equal(applyCandidate(near, { ...candidate, text: '尾' }), near + '尾');
  Object.assign(ui, { editing: true, draft: near, polish: { kind: 'suggestion', forDraft: near, original: near, revision: 0, rule: near + '尾' } });
  assert.equal(canUnderstandRule(ui), true);
  assert.equal(canSaveRule(ui), true);
  ui.draft += '超限';
  assert.equal(canUnderstandRule(ui), false);
  assert.equal(canSaveRule(ui), false);
  // 不经过助手理解也能直接保存手写规则；编辑已有规则仅在内容变化后可保存。
  const direct = createRulesUi();
  Object.assign(direct, { editing: true, draft: '  手写规则正文  ' });
  assert.equal(canSaveRule(direct), true, '新规则无需 AI 理解即可保存');
  Object.assign(direct, { editingId: 'rule-1' });
  assert.equal(canSaveRule(direct, { id: 'rule-1', text: '旧内容' }), true, '修改已有规则可直接保存');
  assert.equal(canSaveRule(direct, { id: 'rule-1', text: '手写规则正文' }), false, '未修改时保存禁用');
  direct.pending = 'polish';
  assert.equal(canSaveRule(direct, { id: 'rule-1', text: '旧内容' }), false, '等待助手响应时暂不可保存');
  direct.pending = null;
  direct.draft = '   ';
  assert.equal(canSaveRule(direct, { id: 'rule-1', text: '旧内容' }), false, '空白不能保存');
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

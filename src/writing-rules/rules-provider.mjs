// 写作规则的模型调用抽象：provider 接口 + 注册表，写法与审阅引擎的 provider 边界一致。
//
// 接口约定：
//   provider.id / name / available / note
//   provider.complete({ draft, existingRules }) -> Promise<{ text }>   只补全草稿末尾，不重复草稿已有内容
//   provider.polish({ text }) -> Promise<{ kind: 'suggestion', explanation, rule } | { kind: 'clarification', question }>
//
// 首版只有离线假实现；纸间真实线路由 rules/zhijian-provider.mjs 注册，密钥与线路仍由纸间既有代码负责。
export const RULES_INTERFACE_VERSION = 2;

const COMPLETIONS = ['，只写动作和停顿。', '；每段只推进一个动作。', '，对白不超过三句。', '；先写看得见的，再写想到的。'];

function pickCompletion(draft) {
  let hash = 0;
  for (let index = 0; index < draft.length; index++) hash = (hash * 31 + draft.charCodeAt(index)) >>> 0;
  const clause = COMPLETIONS[hash % COMPLETIONS.length];
  return /[，；、,;]$/u.test(draft) ? clause.replace(/^[，；]/u, '') : clause;
}

export class FakeRulesProvider {
  constructor() {
    this.id = 'fake';
    this.name = '离线假实现';
    this.available = true;
    this.note = '按草稿给出确定性的补全与润色，用来跑通界面；不联网、不读配置。';
  }

  async complete({ draft } = {}) {
    const text = typeof draft === 'string' ? draft : '';
    if (!text.trim()) return { text: '' };
    return { text: pickCompletion(text) };
  }

  async polish({ text } = {}) {
    const source = typeof text === 'string' ? text.trim().replace(/\s+/gu, ' ') : '';
    if (!source) return { kind: 'clarification', question: '你希望约束哪一类写法？' };
    // 假实现的「润色」：把「不要」收紧成「不」，句末统一成句号，其余原样保留。
    let result = source.replace(/不要/gu, '不').replace(/[；;，,]+$/u, '。');
    if (!/[。！？]$/u.test(result)) result += '。';
    return { kind: 'suggestion', explanation: '离线演示只调整措辞和标点，不判断反例的写法。', rule: result };
  }
}

export const RULES_PROVIDERS = { fake: new FakeRulesProvider() };

/** 注册一个 provider。纸间侧装配时用它挂上真实线路；面板与假实现都不感知。 */
export function registerRulesProvider(id, provider) {
  if (typeof id !== 'string' || !id || !provider || typeof provider.complete !== 'function' || typeof provider.polish !== 'function') {
    throw new TypeError('规则 provider 注册参数无效。');
  }
  RULES_PROVIDERS[id] = provider;
  return provider;
}

export function hasRulesProvider(id) {
  return Object.prototype.hasOwnProperty.call(RULES_PROVIDERS, id);
}

export function getRulesProvider(id) {
  return hasRulesProvider(id) ? RULES_PROVIDERS[id] : RULES_PROVIDERS.fake;
}

export function listRulesProviders() {
  return Object.values(RULES_PROVIDERS).map((item) => ({ id: item.id, name: item.name, available: item.available, note: item.note }));
}

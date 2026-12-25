// 作品级「写作规则」的纯数据操作：不碰界面、不碰模型、不读任何配置。
//
// 规则跟着作品走（project.rules），所以天然满足「作品间隔离」与「重启可用」：
// 整库快照里存一份，导入导出由 workspace-import.js 规范化。
//
// 约定：
//   project.rules = {
//     version,
//     counters: { rule },                        // 稳定标识的计数器
//     items: [{ id, text, enabled, createdAt, updatedAt }],
//     settings: { autoSuggest, provider }        // 自动建议开关与规则模型接口
//   }
//   只有「已保存且启用」的规则会进入续写与段落修订的模型输入（enabledRuleTexts）；
//   草稿与已停用的规则永远不进输入。
export const RULES_VERSION = 1;
export const MAX_RULES = 60;
export const MAX_RULE_TEXT = 600;

export const ruleTextTooLong = (value) => typeof value === 'string' && value.length > MAX_RULE_TEXT;
export const validRuleText = (value) => typeof value === 'string' && !ruleTextTooLong(value) && Boolean(value.trim());
const cleanText = (value) => validRuleText(value) ? value.trim() : '';

/** 取出并补齐作品上的规则容器（写法与 reviewOf 一致：访问时顺手规范化）。 */
export function rulesOf(project) {
  if (!project.rules || typeof project.rules !== 'object' || Array.isArray(project.rules)) {
    project.rules = { version: RULES_VERSION, counters: {}, items: [], settings: {} };
  }
  const rules = project.rules;
  if (!Array.isArray(rules.items)) rules.items = [];
  if (!rules.counters || typeof rules.counters !== 'object' || Array.isArray(rules.counters)) rules.counters = {};
  if (!rules.settings || typeof rules.settings !== 'object' || Array.isArray(rules.settings)) rules.settings = {};
  if (typeof rules.settings.autoSuggest !== 'boolean') rules.settings.autoSuggest = true;
  if (typeof rules.settings.provider !== 'string' || !rules.settings.provider) rules.settings.provider = 'zhijian';
  return rules;
}

/** 只读：作品上已保存的规则（不规范化、不改作品）。 */
export function ruleItems(project) {
  return Array.isArray(project?.rules?.items) ? project.rules.items : [];
}

/** 只读：会进入模型输入的规则文本——已保存且启用；草稿与停用的都不算。 */
export function enabledRuleTexts(project) {
  return ruleItems(project)
    .filter((rule) => rule?.enabled === true && typeof rule.text === 'string' && rule.text.trim())
    .map((rule) => rule.text.trim());
}

function nextRuleId(rules) {
  const next = (Number.isInteger(rules.counters.rule) ? rules.counters.rule : 0) + 1;
  rules.counters.rule = next;
  return `rule-${next}`;
}

/** 新增一条规则（默认启用）。内容为空或已到上限时返回 null。 */
export function addRule(project, text, now = new Date().toISOString()) {
  const rules = rulesOf(project);
  const clean = cleanText(text);
  if (!clean || rules.items.length >= MAX_RULES) return null;
  const rule = { id: nextRuleId(rules), text: clean, enabled: true, createdAt: now, updatedAt: now };
  rules.items.push(rule);
  return rule;
}

/** 改写一条已保存规则的文本。 */
export function updateRule(project, id, text, now = new Date().toISOString()) {
  const rules = rulesOf(project);
  const rule = rules.items.find((item) => item.id === id);
  const clean = cleanText(text);
  if (!rule || !clean) return null;
  rule.text = clean;
  rule.updatedAt = now;
  return rule;
}

/** 启用或停用一条规则；停用后它不再进入模型输入。 */
export function setRuleEnabled(project, id, enabled, now = new Date().toISOString()) {
  const rules = rulesOf(project);
  const rule = rules.items.find((item) => item.id === id);
  if (!rule) return null;
  rule.enabled = Boolean(enabled);
  rule.updatedAt = now;
  return rule;
}

/** 删除一条规则。 */
export function removeRule(project, id) {
  const rules = rulesOf(project);
  const before = rules.items.length;
  rules.items = rules.items.filter((item) => item.id !== id);
  return rules.items.length !== before;
}

/** 自动建议开关（作品级）。 */
export function setAutoSuggest(project, value) {
  const rules = rulesOf(project);
  rules.settings.autoSuggest = Boolean(value);
  return rules.settings.autoSuggest;
}

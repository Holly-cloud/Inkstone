// 「写作规则」面板的会话状态与纯函数。状态由 app.js 持有，渲染在 rules-view.js。
import { MAX_RULE_TEXT, validRuleText } from './rules-model.mjs';

export const SUGGEST_DELAY = 700;

export function createRulesUi() {
  return {
    draft: '',          // 草稿（未保存，永远不进模型输入）
    editing: false,
    revision: 0,
    editingId: null,    // 正在编辑的已保存规则 id
    candidate: null,    // { text, forDraft }：自动补全候选，只对 forDraft 这一版草稿有效
    composing: false,   // 中文输入法组合中：期间不请求、不提示
    pending: null,      // 'complete' | 'polish'：正在进行的请求
    polish: null,       // 润色建议或追问，仅对 forDraft 有效
    hint: ''            // 最近一次提示（不打断手写）
  };
}

export function canUnderstandRule(ui) {
  return ui.editing && !ui.composing && ui.pending !== 'polish' && validRuleText(ui.draft);
}

export function canSaveRule(ui, savedRule) {
  if (!canUnderstandRule(ui) || ui.polish?.kind !== 'suggestion' || !validRuleText(ui.polish.rule)) return false;
  const text = ui.draft.trim();
  return ui.polish.forDraft === ui.draft && ui.polish.revision === ui.revision
    && text === (ui.polish.adopted ? ui.polish.rule : ui.polish.original)
    && (!ui.editingId || (savedRule?.id === ui.editingId && savedRule.text !== text));
}

export function resetRulesUi(ui) {
  Object.assign(ui, createRulesUi());
}

/** 能不能去请求补全：开关打开、不在输入法组合中、草稿非空、没有别的请求在跑。 */
export function canSuggest(ui, settings) {
  return Boolean(settings?.autoSuggest) && !ui.composing && !ui.pending && validRuleText(ui.draft) && ui.draft.length < MAX_RULE_TEXT;
}

/** 候选是否还新鲜：必须是为当前这一版草稿算出来的；过期候选不显示也不能采纳。 */
export function isFreshCandidate(candidate, draft) {
  return Boolean(candidate) && typeof candidate.text === 'string' && candidate.text.length > 0 && candidate.forDraft === draft;
}

/** 把候选接到草稿后面：只追加，不改动已经输入的内容。 */
export function applyCandidate(draft, candidate) {
  if (!isFreshCandidate(candidate, draft)) return draft;
  const next = draft + candidate.text;
  return validRuleText(next) ? next : draft;
}

/** 草稿变了：旧候选立刻作废。 */
export function dropStaleCandidate(ui) {
  if (ui.candidate && ui.candidate.forDraft !== ui.draft) ui.candidate = null;
  return ui.candidate;
}

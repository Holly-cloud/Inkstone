// 「写作规则」面板的渲染：只产出 HTML，不改状态。视觉沿用纸间现有的类与设计变量。
import { escape, button } from '../ui/dom.js';

function ruleCard(rule) {
  return `<article class="rules-card${rule.enabled ? '' : ' is-off'}" data-rule-id="${escape(rule.id)}">
    <p class="rules-text">${escape(rule.text)}</p>
    <div class="rules-actions">
      ${button(rule.enabled ? '已启用' : '已停用', 'rule-toggle', { style: rule.enabled ? 'toolbar' : 'ghost', value: rule.id, pressed: rule.enabled, title: rule.enabled ? '停用这条规则（不再进入模型输入）' : '启用这条规则' })}
      ${button('编辑', 'rule-edit', { style: 'ghost', value: rule.id })}
    </div>
  </article>`;
}

/** 写作规则面板：模型与自动建议开关、草稿与补全候选、润色对照、已保存规则列表。 */
export function rulesDock(rules, ui, providers) {
  const settings = rules.settings;
  const provider = providers.find((item) => item.id === settings.provider);
  const editing = ui.editingId ? rules.items.find((item) => item.id === ui.editingId) : null;
  const empty = !ui.draft.trim();
  let html = '<div class="dock-scroll rules-dock">';
  html += '<p class="review-hint">这里写的是本部作品的写作规则。保存并启用的规则会随续写与段落修订一起发给模型；草稿不会。</p>';
  html += `<label class="review-provider" for="rules-provider">规则模型<select id="rules-provider" name="rules-provider">${providers.map((item) => `<option value="${escape(item.id)}"${item.id === settings.provider ? ' selected' : ''}>${escape(item.name)}</option>`).join('')}</select></label>`;
  if (provider) html += `<p class="review-hint">${escape(provider.note)}</p>`;
  html += `<label class="rules-switch"><input type="checkbox" id="rules-auto" name="rules-auto"${settings.autoSuggest ? ' checked' : ''}><span>自动建议：停笔片刻后给一条补全</span></label>`;
  html += `<div class="rules-editor">
    <label class="rules-label" for="rule-draft">${editing ? `编辑 ${escape(editing.id)}` : '新规则'}</label>
    <textarea id="rule-draft" name="rule-draft" rows="3" maxlength="600" placeholder="例如：对话里不写心理活动，只写动作和停顿。">${escape(ui.draft)}</textarea>
    <div class="rules-candidate" id="rules-candidate"${ui.candidate ? '' : ' hidden'}>
      <span class="rules-candidate-label">补全候选</span>
      <span class="rules-candidate-text" id="rules-candidate-text">${escape(ui.candidate?.text ?? '')}</span>
      <div class="rules-actions">${button('插入草稿', 'rule-insert', { style: 'primary' })}${button('忽略', 'rule-dismiss', { style: 'ghost' })}</div>
    </div>
    <div class="rules-actions">
      ${button(editing ? '保存修改' : '保存规则', 'rule-save', { style: 'primary', disabled: empty })}
      ${button(ui.pending === 'polish' ? '润色中…' : '润色', 'rule-polish', { style: 'toolbar', disabled: empty || Boolean(ui.pending) })}
      ${editing ? button('取消编辑', 'rule-cancel', { style: 'ghost' }) : ''}
    </div>
    <p class="review-hint" id="rules-hint" role="status">${escape(ui.hint)}</p>
  </div>`;
  if (ui.polish?.forDraft === ui.draft) {
    const result = ui.polish;
    const suggestion = result.kind === 'suggestion';
    html += `<div class="rules-polish" role="group" aria-label="${suggestion ? '润色对照' : '润色追问'}">
      ${suggestion ? `<div class="rules-polish-col"><span class="review-split-head">模型的理解</span><p>${escape(result.explanation)}</p></div>
      <div class="rules-polish-col"><span class="review-split-head">可执行规则</span><p>${escape(result.rule)}</p></div>`
      : `<div class="rules-polish-col rules-polish-question"><span class="review-split-head">想确认一点</span><p>${escape(result.question)}</p></div>`}
      <div class="rules-actions">${suggestion && result.rule !== result.original ? button('采纳规则', 'rule-polish-adopt', { style: 'primary' }) : ''}${button('忽略', 'rule-polish-ignore', { style: 'ghost' })}</div>
    </div>`;
  }
  html += `<div class="rules-list">${rules.items.length ? rules.items.map(ruleCard).join('') : '<p class="empty">这部作品还没有规则。</p>'}</div>`;
  return html + '</div>';
}

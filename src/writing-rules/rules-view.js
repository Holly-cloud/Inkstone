import { escape, button } from '../shared/ui/dom.js';
import { MAX_RULES, MAX_RULE_TEXT, ruleTextTooLong } from './rules-model.mjs';
import { canSaveRule, canUnderstandRule } from './rules-ui.js';

function ruleCard(rule, index, ui) {
  const confirming = ui.confirmDelete === rule.id;
  return `<article class="rules-card"><span class="rules-card-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}.</span>
    <p class="rules-text">${escape(rule.text)}</p>
    <div class="rules-actions">
      ${confirming
        ? `<span>删除这条规则？</span>${button('确认删除', 'rule-delete-confirm', { style: 'primary', value: rule.id })}${button('取消', 'rule-delete-cancel', { style: 'ghost' })}`
        : `${button(rule.enabled ? '已启用' : '已停用', 'rule-toggle', { style: rule.enabled ? 'toolbar' : 'ghost', value: rule.id, pressed: rule.enabled, title: rule.enabled ? '停用这条规则' : '启用这条规则' })}
      ${button('编辑', 'rule-edit', { style: 'ghost', value: rule.id })}
      ${button('删除', 'rule-delete-ask', { style: 'ghost', value: rule.id })}`}
    </div>
  </article>`;
}

export function rulesWorkspace(book, rules, ui, providers) {
  const editing = rules.items.find((item) => item.id === ui.editingId);
  const title = ui.editing ? (editing ? '编辑规则' : '新建规则') : '写作规则';
  const head = `<header class="rules-head">
    <div><p class="eyebrow">${escape(book.title)} · 作品规则</p><h2 id="rules-title">${title}</h2></div>
    ${button('', 'rules-close', { graphic: 'close', title: '关闭写作规则', style: 'icon-button' })}
  </header>`;
  if (!ui.editing) return `${head}<div class="rules-scroll" data-mode="browse">
    <div class="rules-intro"><div><h3>已存规则 <span>${rules.items.length} 条</span></h3><p>本作品保存且启用的规则，会用于续写与段落修订。</p></div>
      ${button('新建规则', 'rule-new', { graphic: 'plus', style: 'primary', disabled: rules.items.length >= MAX_RULES })}</div>
    <div class="rules-list">${rules.items.length ? rules.items.map((rule, index) => ruleCard(rule, index, ui)).join('') : '<p class="empty">还没有规则。可以手动新建一条，写下本作品该怎么写。</p>'}</div>
  </div>`;

  const result = ui.polish?.forDraft === ui.draft ? ui.polish : null;
  const suggestion = result?.kind === 'suggestion';
  const settings = rules.settings;
  return `${head}<div class="rules-scroll" data-mode="edit">
    <div class="rules-intro"><p>可以直接手写并保存；也可以先请助手理解当前文字，再选择保留原文或采用建议。</p>
      ${button('返回清单', 'rule-cancel', { style: 'ghost' })}</div>
    <div class="rules-editor">
      <label class="rules-label" for="rule-draft">规则草稿</label>
      <textarea id="rule-draft" name="rule-draft" rows="5" placeholder="例如：对白里的情绪只用动作和停顿表现。">${escape(ui.draft)}</textarea>
      <div class="rules-candidate" id="rules-candidate"${ui.candidate ? '' : ' hidden'}>
        <span class="rules-candidate-label">补全候选</span><span id="rules-candidate-text">${escape(ui.candidate?.text ?? '')}</span>
        <div class="rules-actions">${button('插入草稿', 'rule-insert', { style: 'toolbar' })}${button('忽略', 'rule-dismiss', { style: 'ghost' })}</div>
      </div>
      <details class="rules-options"><summary>停笔补全设置</summary><div class="rules-actions">
        <label class="rules-switch"><input type="checkbox" id="rules-auto"${settings.autoSuggest ? ' checked' : ''}>停笔后给出补全</label>
        <label>补全模型 <select id="rules-provider">${providers.map((item) => `<option value="${escape(item.id)}"${item.id === settings.provider ? ' selected' : ''}>${escape(item.name)}</option>`).join('')}</select></label>
      </div></details>
    </div>
    ${result ? `<div class="rules-polish" role="group" aria-label="${suggestion ? '理解结果' : '助手追问'}">
      ${suggestion ? `<div class="rules-polish-col"><span class="review-split-head">助手的理解</span><p>${escape(result.explanation)}</p></div>
      <div class="rules-polish-col"><span class="review-split-head">建议规则</span><p>${escape(result.rule)}</p></div>`
      : `<div class="rules-polish-col rules-polish-question"><span class="review-split-head">想确认一点</span><p>${escape(result.question)}</p><p class="review-hint">请在草稿里补充你的意思，再发送给助手理解。</p></div>`}
      ${suggestion && result.rule !== result.original ? `<div class="rules-actions">${button(result.adopted ? '已采用建议' : '采用建议', 'rule-polish-adopt', { style: 'toolbar', disabled: result.adopted })}</div>` : ''}
    </div>` : ''}
  </div><footer class="rules-footer"><p class="review-hint" id="rules-hint" role="status">${escape(ruleTextTooLong(ui.draft) ? '规则超过 ' + MAX_RULE_TEXT + ' 字上限，请缩短后再发送。' : ui.hint)}</p>
    <div class="rules-actions">
      ${button('发送给助手理解', 'rule-polish', { graphic: 'send', style: 'toolbar', disabled: !canUnderstandRule(ui) })}
      ${button(suggestion && !result.adopted && result.rule !== result.original ? '保留原文并保存' : editing ? '保存修改' : '保存规则', 'rule-save', { style: 'primary', disabled: !canSaveRule(ui, editing) })}
    </div></footer>`;
}

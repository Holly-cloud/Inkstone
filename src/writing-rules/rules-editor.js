import { rulesOf, addRule, updateRule, removeRule, setRuleEnabled, setAutoSuggest, enabledRuleTexts, MAX_RULES, MAX_RULE_TEXT, ruleTextTooLong, validRuleText } from './rules-model.mjs';
import { createRulesUi, canSuggest, isFreshCandidate, applyCandidate, dropStaleCandidate, canSaveRule, canUnderstandRule, SUGGEST_DELAY } from './rules-ui.js';
import { rulesWorkspace } from './rules-view.js';
import { rulesProviders, rulesProviderFor, rulesUnderstandingProvider, setRulesProvider } from './bridge.mjs';

export function createRulesEditor({ rulesDialog, project, saveAndRender, persistRulePreference, notice }) {
  let rulesOpen = false;
  let rulesUi = createRulesUi();
  let rulesCompletion;
  let rulesTimer;

  function syncRuleButtons() {
    const saveButton = document.querySelector('[data-action="rule-save"]');
    saveButton?.toggleAttribute('disabled', !canSaveRule(rulesUi, currentSavedRule()));
    if (saveButton && !rulesUi.polish) saveButton.textContent = rulesUi.editingId ? '保存修改' : '保存规则';
    document.querySelector('[data-action="rule-polish"]')?.toggleAttribute('disabled', !canUnderstandRule(rulesUi));
  }

  function setRuleHint(text) {
    rulesUi.hint = text;
    const line = document.getElementById('rules-hint');
    if (line) line.textContent = ruleTextTooLong(rulesUi.draft) ? '规则超过 ' + MAX_RULE_TEXT + ' 字上限，请缩短后再发送。' : text;
  }

  function showRuleCandidate(text) {
    const box = document.getElementById('rules-candidate');
    const label = document.getElementById('rules-candidate-text');
    if (!box || !label) return;
    label.textContent = text;
    box.hidden = false;
  }

  function hideRuleCandidate() {
    const box = document.getElementById('rules-candidate');
    if (box) box.hidden = true;
  }

  function resetRuleEditor() {
    clearTimeout(rulesTimer);
    rulesCompletion = null;
    rulesUi = createRulesUi();
  }

  function currentSavedRule() {
    return rulesOf(project()).items.find((item) => item.id === rulesUi.editingId);
  }

  function renderRules(focusSelector) {
    if (!rulesDialog) return;
    const active = document.activeElement;
    const areaWasActive = active?.id === 'rule-draft';
    const selection = areaWasActive ? [active.selectionStart, active.selectionEnd] : null;
    const oldScroll = rulesDialog.querySelector('.rules-scroll');
    const previousMode = oldScroll?.dataset.mode;
    const offset = oldScroll?.scrollTop ?? 0;
    const optionsOpen = rulesDialog.querySelector('.rules-options')?.open;
    const book = project();
    rulesDialog.innerHTML = rulesWorkspace(book, rulesOf(book), rulesUi, rulesProviders());
    const newScroll = rulesDialog.querySelector('.rules-scroll');
    if (previousMode === newScroll.dataset.mode) {
      newScroll.scrollTop = offset;
      if (optionsOpen) rulesDialog.querySelector('.rules-options').open = true;
    }
    if (areaWasActive) {
      const area = document.getElementById('rule-draft');
      area?.focus({ preventScroll: true });
      if (selection) area?.setSelectionRange(...selection);
    } else if (focusSelector || (active && active !== document.body && !active.isConnected && rulesDialog.open)) {
      rulesDialog.querySelector(focusSelector || '[data-action="rules-close"]')?.focus({ preventScroll: true });
    }
  }

  function openRules() {
    if (rulesOpen) return;
    rulesOpen = true;
    renderRules();
    rulesDialog?.showModal();
    document.querySelector('.rules-button')?.setAttribute('aria-pressed', 'true');
    rulesDialog?.querySelector('[data-action="rules-close"]')?.focus();
  }

  function closeRules() {
    if (!rulesOpen) return;
    rulesOpen = false;
    resetRuleEditor();
    rulesDialog?.close();
    const trigger = document.querySelector('.rules-button');
    trigger?.setAttribute('aria-pressed', 'false');
    trigger?.focus({ preventScroll: true });
  }

  rulesDialog?.addEventListener('cancel', (event) => { event.preventDefault(); closeRules(); });

  function changeRuleDraft(text) {
    if (text === rulesUi.draft) return;
    rulesUi.draft = text;
    rulesUi.revision++;
    rulesUi.polish = null;
    document.querySelector('.rules-polish')?.remove();
    dropStaleCandidate(rulesUi);
    hideRuleCandidate();
    if (rulesUi.pending !== 'polish') setRuleHint('');
    syncRuleButtons();
  }

  function scheduleRuleSuggest() {
    clearTimeout(rulesTimer);
    if (!rulesOpen || !rulesUi.editing || !canSuggest(rulesUi, rulesOf(project()).settings)) return;
    const owner = rulesUi;
    rulesTimer = setTimeout(() => { if (owner === rulesUi) void requestRuleCompletion(); }, SUGGEST_DELAY);
  }

  async function requestRuleCompletion() {
    const book = project();
    const provider = rulesProviderFor(book);
    const owner = rulesUi;
    const draft = owner.draft;
    if (!rulesOpen || !rulesUi.editing || !canSuggest(rulesUi, rulesOf(book).settings)) return;
    const ticket = {};
    rulesCompletion = ticket;
    rulesUi.pending = 'complete';
    syncRuleButtons();
    try {
      const result = await provider.complete({ draft, existingRules: enabledRuleTexts(book) });
      if (owner !== rulesUi || rulesCompletion !== ticket || !rulesOf(book).settings.autoSuggest || owner.composing) return;
      const text = typeof result?.text === 'string' ? result.text.trim() : '';
      const candidate = { text, forDraft: draft };
      if (isFreshCandidate(candidate, owner.draft)) {
        if (applyCandidate(draft, candidate) === draft) {
          rulesUi.candidate = null;
          hideRuleCandidate();
          setRuleHint('这条补全会超过 ' + MAX_RULE_TEXT + ' 字上限，未插入草稿。');
          return;
        }
        rulesUi.candidate = candidate;
        showRuleCandidate(text);
      }
    } catch {
      if (owner !== rulesUi || rulesCompletion !== ticket || owner.draft !== draft) return;
      // 自动建议失败不影响手写：安静收起，不弹窗、不抢焦点。
      rulesUi.candidate = null;
      hideRuleCandidate();
      setRuleHint('自动建议这次没成功，手写不受影响。');
    } finally {
      if (owner === rulesUi && rulesCompletion === ticket) { owner.pending = null; syncRuleButtons(); }
    }
  }

  async function requestRulePolish() {
    const book = project();
    const owner = rulesUi;
    const draft = owner.draft;
    const revision = owner.revision;
    const text = draft.trim();
    const isCurrent = () => rulesOpen && project() === book && owner === rulesUi && owner.revision === revision && owner.draft === draft && !owner.composing;
    if (!isCurrent() || !canUnderstandRule(owner)) return;
    clearTimeout(rulesTimer);
    owner.candidate = null;
    hideRuleCandidate();
    owner.polish = null;
    document.querySelector('.rules-polish')?.remove();
    setRuleHint('正在等待助手理解…');
    rulesCompletion = null;
    owner.pending = 'polish';
    syncRuleButtons();
    try {
      const result = await rulesUnderstandingProvider.polish({ text });
      if (!isCurrent()) return;
      owner.polish = { ...result, original: text, forDraft: draft, revision };
      setRuleHint(result.kind === 'suggestion' ? '助手已理解，你可以确认保存。' : '补充说明后再发送。');
      owner.pending = null;
      renderRules('[data-action="rule-polish"]');
    } catch (error) {
      if (!isCurrent()) return;
      setRuleHint(error instanceof Error ? `助手未能理解：${error.message} 草稿未改动。` : '助手未能理解，草稿未改动。');
    } finally {
      if (owner === rulesUi && owner.pending === 'polish') {
        owner.pending = null;
        if (!isCurrent()) setRuleHint('草稿已变化，请重新发送给助手理解。');
        syncRuleButtons();
      }
    }
  }

  const rulesActions = {
    'rules-close': closeRules,
    // 写法观察「填入写作规则」：只打开编辑态预填，不保存、不自动补全；取消零写入。
    'rule-prefill': (_id, data) => {
      const text = String(data?.text ?? '').trim().slice(0, MAX_RULE_TEXT);
      if (!text) return;
      if (!rulesOpen) {
        rulesOpen = true;
        rulesDialog?.showModal();
        document.querySelector('.rules-button')?.setAttribute('aria-pressed', 'true');
      }
      resetRuleEditor();
      rulesUi.editing = true;
      rulesUi.draft = text;
      rulesUi.editingId = '';
      rulesUi.hint = '保存后会启用这条规则。';
      renderRules('#rule-draft');
      const area = document.getElementById('rule-draft');
      if (area) { area.focus({ preventScroll: true }); area.setSelectionRange(area.value.length, area.value.length); }
    },
    'rule-new': (_id, data) => {
      if (data?.text !== undefined) {
        if (!addRule(project(), data.text)) throw new Error('无法保存新规则。');
        saveAndRender('规则已保存，可以在写作规则中停用。');
        return;
      }
      if (!rulesOpen || rulesUi.editing || rulesOf(project()).items.length >= MAX_RULES) return;
      resetRuleEditor();
      rulesUi.editing = true;
      renderRules('#rule-draft');
    },
    'rule-save': (id, data) => {
      if (data?.text !== undefined) {
        if (!updateRule(project(), id, data.text)) throw new Error('规则已变化，未保存。');
        saveAndRender('规则已更新。');
        return;
      }
      if (!rulesOpen || !canSaveRule(rulesUi, currentSavedRule())) return;
      const book = project();
      const editing = rulesUi.editingId;
      const text = rulesUi.draft.trim();
      const saved = editing ? updateRule(book, editing, text) : addRule(book, text);
      if (!saved) { notice(rulesOf(book).items.length >= MAX_RULES ? `规则最多 ${MAX_RULES} 条。` : '规则内容不能为空或超过 ' + MAX_RULE_TEXT + ' 字。'); return; }
      resetRuleEditor();
      saveAndRender(editing ? '规则已更新。' : '规则已保存并启用。');
    },
    'rule-delete-ask': (id) => {
      if (!rulesOpen || rulesUi.editing || !rulesOf(project()).items.some((item) => item.id === id)) return;
      rulesUi.confirmDelete = id;
      renderRules('[data-action="rule-delete-confirm"][data-value="' + id + '"]');
    },
    'rule-delete-cancel': () => {
      if (!rulesOpen) return;
      rulesUi.confirmDelete = '';
      renderRules('[data-action="rule-delete-ask"]');
    },
    'rule-delete-confirm': (id) => {
      if (!rulesOpen || rulesUi.editing || rulesUi.confirmDelete !== id) return;
      if (!removeRule(project(), id)) return;
      rulesUi.confirmDelete = '';
      saveAndRender('规则已删除。');
    },
    'rule-edit': (id) => {
      if (!rulesOpen || rulesUi.editing) return;
      const rule = rulesOf(project()).items.find((item) => item.id === id);
      if (!rule) return;
      resetRuleEditor();
      Object.assign(rulesUi, { editing: true, draft: rule.text, editingId: id });
      renderRules('#rule-draft');
      const area = document.getElementById('rule-draft');
      if (area) { area.focus({ preventScroll: true }); area.setSelectionRange(area.value.length, area.value.length); }
    },
    'rule-cancel': () => { resetRuleEditor(); renderRules('[data-action="rule-new"]'); },
    'rule-toggle': (id) => {
      const rule = rulesOf(project()).items.find((item) => item.id === id);
      if (!rule) return;
      const next = setRuleEnabled(project(), id, !rule.enabled);
      saveAndRender(next?.enabled ? '规则已启用，会随续写与段落修订发给模型。' : '规则已停用，不再进入模型输入。');
    },
    'rule-insert': () => {
      if (!isFreshCandidate(rulesUi.candidate, rulesUi.draft)) { rulesUi.candidate = null; hideRuleCandidate(); return; }
      if (!rulesOpen || rulesUi.composing || rulesUi.pending === 'polish') return;
      const next = applyCandidate(rulesUi.draft, rulesUi.candidate);
      if (next === rulesUi.draft) {
        setRuleHint('这条补全会超过 ' + MAX_RULE_TEXT + ' 字上限，未插入草稿。');
        return;
      }
      changeRuleDraft(next);
      rulesUi.candidate = null;
      hideRuleCandidate();
      const area = document.getElementById('rule-draft');
      if (area) { area.value = rulesUi.draft; area.focus({ preventScroll: true }); area.setSelectionRange(area.value.length, area.value.length); }
      syncRuleButtons();
    },
    'rule-dismiss': () => { rulesUi.candidate = null; hideRuleCandidate(); },
    'rule-polish': () => { void requestRulePolish(); },
    'rule-polish-adopt': () => {
      const result = rulesUi.polish;
      if (!rulesOpen || rulesUi.composing || rulesUi.pending === 'polish' || result?.kind !== 'suggestion'
        || result.revision !== rulesUi.revision || result.forDraft !== rulesUi.draft || result.adopted || result.rule === result.original) return;
      if (!validRuleText(result.rule)) {
        setRuleHint('助手建议无效，请重新发送。');
        return;
      }
      changeRuleDraft(result.rule);
      rulesUi.polish = { ...result, adopted: true, forDraft: rulesUi.draft, revision: rulesUi.revision };
      setRuleHint('已采用建议，尚未保存。');
      renderRules('[data-action="rule-save"]');
    }
  };
  rulesDialog?.addEventListener('change', (event) => {
    if (event.target.id === 'rules-provider') { if (setRulesProvider(project(), event.target.value)) saveAndRender('已切换规则模型'); return; }
    if (event.target.id === 'rules-auto') {
      const on = setAutoSuggest(project(), event.target.checked);
      persistRulePreference();
      if (!on) { clearTimeout(rulesTimer); rulesUi.candidate = null; hideRuleCandidate(); }
      return;
    }
  });

  rulesDialog?.addEventListener('input', (event) => {
    if (event.target.id !== 'rule-draft') return;
    changeRuleDraft(event.target.value);
    if (!event.isComposing) scheduleRuleSuggest();
  });

  rulesDialog?.addEventListener('compositionstart', (event) => {
    if (event.target.id !== 'rule-draft') return;
    // 输入法组合期间不请求补全：避免把拼音当成草稿去问模型。
    rulesUi.composing = true;
    syncRuleButtons();
    clearTimeout(rulesTimer);
  });

  rulesDialog?.addEventListener('compositionend', (event) => {
    if (event.target.id !== 'rule-draft') return;
    rulesUi.composing = false;
    changeRuleDraft(event.target.value);
    syncRuleButtons();
    scheduleRuleSuggest();
  });

  return { get open() { return rulesOpen; }, show: openRules, reset: resetRuleEditor, render: renderRules, actions: rulesActions };
}

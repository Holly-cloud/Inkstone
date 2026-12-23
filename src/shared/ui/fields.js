import { escape } from './dom.js';

export const field = (label, name, value = '', extra = '') => `<label>${label}<input name="${name}" value="${escape(value)}" ${extra}></label>`;
export const memo = (label, name, value = '') => `<label>${label}<textarea name="${name}" rows="3">
${escape(value)}</textarea></label>`;
const options = (items, selected) => items.map(([value, label]) => `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`).join('');
export const select = (label, name, items, selected, extra = '') => `<label>${label}<select name="${name}" ${extra}>${options(items, selected)}</select></label>`;
export const choices = (items) => items.map((item) => [item, item]);

// ---------- 共享表单块：字段、分组与即时反馈 ----------
// 页面只负责字段内容和校验；标签层级、必填/可选标记、计数、缺项提示统一走这里，样式在 patterns/form-controls.css。
const describedIds = (id, { hint = '', error = '', counter = false }) => [hint ? id + '-hint' : '', error ? id + '-error' : '', counter ? id + '-count' : ''].filter(Boolean).join(' ');

function fieldShell({ id, label, required = false, optional = false, question = '', number = '', hideLabel = false, hint = '', error = '', invalid = false, counter = '', span = '', body = '' }) {
  const labelClass = 'ui-field-label' + (question ? ' ui-q-label' : '') + (hideLabel ? ' sr-only' : '');
  const labelHtml = question
    ? '<span class="ui-q-no">' + escape(number) + '</span><span class="ui-q-title">' + escape(question) + '</span><span class="ui-q-name">' + escape(label)
    : escape(label);
  return '<div class="ui-field' + (question ? ' ui-question-field' : '') + (hideLabel ? ' ui-hidden-label-field' : '') + '"' + (span ? ' data-span="' + escape(span) + '"' : '') + '>'
    + '<div class="ui-field-head"><label class="' + labelClass + '" for="' + escape(id) + '">' + labelHtml
    + (required ? ' <span class="ui-field-req">必填</span>' : '')
    + (optional ? ' <span class="ui-field-opt">可选</span>' : '') + (question ? '</span>' : '') + '</label>'
    + (counter ? '<span class="ui-field-counter" id="' + escape(id) + '-count" data-counter-for="' + escape(id) + '">' + escape(counter) + '</span>' : '') + '</div>'
    + body
    + (hint ? '<p class="ui-field-hint" id="' + escape(id) + '-hint">' + escape(hint) + '</p>' : '')
    + (error ? '<p class="ui-field-error" id="' + escape(id) + '-error"' + (invalid ? '' : ' hidden') + '>' + escape(error) + '</p>' : '')
    + '</div>';
}

export function textField({ id, name = '', label, value = '', hint = '', placeholder = '', required = false, optional = false, question = '', number = '', hideLabel = false, maxlength = 0, readonly = false, disabled = false, error = '', invalid = false, counter = false, span = '', type = 'text' } = {}) {
  const described = describedIds(id, { hint, error, counter: counter && maxlength > 0 });
  const attrs = [
    'class="ui-input"', 'type="' + escape(type) + '"', 'id="' + escape(id) + '"', name ? 'name="' + escape(name) + '"' : '',
    'value="' + escape(value) + '"', maxlength > 0 ? 'maxlength="' + Number(maxlength) + '"' : '', placeholder ? 'placeholder="' + escape(placeholder) + '"' : '',
    required ? 'aria-required="true"' : '', invalid ? 'aria-invalid="true"' : '', described ? 'aria-describedby="' + escape(described) + '"' : '',
    readonly ? 'readonly' : '', disabled ? 'disabled' : '',
  ].filter(Boolean).join(' ');
  return fieldShell({ id, label, required, optional, question, number, hideLabel, hint, error, invalid, span, counter: counter && maxlength > 0 ? String(value).length + '/' + maxlength : '', body: '<input ' + attrs + '>' });
}

export function textAreaField({ id, name = '', label, value = '', rows = 3, hint = '', placeholder = '', required = false, optional = false, question = '', number = '', hideLabel = false, maxlength = 0, readonly = false, disabled = false, error = '', invalid = false, counter = false, span = '' } = {}) {
  const described = describedIds(id, { hint, error, counter: counter && maxlength > 0 });
  const attrs = [
    'class="ui-textarea"', 'id="' + escape(id) + '"', name ? 'name="' + escape(name) + '"' : '', 'rows="' + Number(rows) + '"',
    maxlength > 0 ? 'maxlength="' + Number(maxlength) + '"' : '', placeholder ? 'placeholder="' + escape(placeholder) + '"' : '',
    required ? 'aria-required="true"' : '', invalid ? 'aria-invalid="true"' : '', described ? 'aria-describedby="' + escape(described) + '"' : '',
    readonly ? 'readonly' : '', disabled ? 'disabled' : '',
  ].filter(Boolean).join(' ');
  return fieldShell({ id, label, required, optional, question, number, hideLabel, hint, error, invalid, span, counter: counter && maxlength > 0 ? String(value).length + '/' + maxlength : '', body: '<textarea ' + attrs + '>' + escape(value) + '</textarea>' });
}

// 原地可编辑区：与阅读排版共用字体的纯文本 contenteditable，用于在阅读视图上直接改写，不切换成表单框。
export function inlineEditor({ id, name = '', label, value = '', maxlength = 0, required = false, className = '', attrs = '' } = {}) {
  const text = String(value ?? '');
  return '<div class="ui-inline-editor' + (className ? ' ' + className : '') + '" id="' + escape(id) + '"' + (name ? ' data-name="' + escape(name) + '"' : '')
    + ' contenteditable="true" role="textbox" aria-multiline="true" aria-label="' + escape(label) + '"'
    + (required ? ' aria-required="true"' : '') + (maxlength > 0 ? ' data-limit="' + Number(maxlength) + '"' : '')
    + ' spellcheck="false" data-migration-inline-editor' + (attrs ? ' ' + attrs : '') + '>' + escape(text) + '</div>';
}

export function selectField({ id, name = '', label, items = [], value = '', hint = '', required = false, optional = false, disabled = false, error = '', invalid = false, span = '' } = {}) {
  const described = describedIds(id, { hint, error });
  const attrs = [
    'class="ui-select"', 'id="' + escape(id) + '"', name ? 'name="' + escape(name) + '"' : '', required ? 'aria-required="true"' : '',
    invalid ? 'aria-invalid="true"' : '', described ? 'aria-describedby="' + escape(described) + '"' : '', disabled ? 'disabled' : '',
  ].filter(Boolean).join(' ');
  return fieldShell({ id, label, required, optional, hint, error, invalid, span, body: '<select ' + attrs + '>' + options(items, value) + '</select>' });
}

// 共享药丸单选：用于少量互斥模式切换（如填写方式），复用现有的圆角胶囊视觉。
export function radioPills({ id, name, legend = '', value = '', items = [], hint = '', disabled = false, inputAttrs = '', attrs = '' } = {}) {
  const labelId = id ? id + '-label' : '';
  return '<div class="ui-pill-field"' + (attrs ? ' ' + attrs : '') + '>'
    + (legend ? '<span class="ui-field-label"' + (labelId ? ' id="' + escape(labelId) + '"' : '') + '>' + escape(legend) + '</span>' : '')
    + '<div class="ui-pill-radios" role="radiogroup"' + (labelId ? ' aria-labelledby="' + escape(labelId) + '"' : ' aria-label="' + escape(legend) + '"') + '>'
    + items.map(([optionValue, optionLabel]) => '<label class="ui-pill-radio"><input type="radio" name="' + escape(name) + '" value="' + escape(optionValue) + '"' + (inputAttrs ? ' ' + inputAttrs : '') + (String(optionValue) === String(value) ? ' checked' : '') + (disabled ? ' disabled' : '') + '><span>' + escape(optionLabel) + '</span></label>').join('')
    + '</div>'
    + (hint ? '<p class="ui-field-hint">' + escape(hint) + '</p>' : '')
    + '</div>';
}

// 共享卡片单选：用于少量互斥模式选择，每项带标题、一句说明与可选图标；样式在 patterns/form-controls.css。
export function radioCards({ id, name, legend = '', ariaLabel = '', value = '', items = [], hint = '', disabled = false, inputAttrs = '', attrs = '' } = {}) {
  const labelId = id && legend ? id + '-label' : '';
  return '<div class="ui-card-field"' + (attrs ? ' ' + attrs : '') + '>'
    + (legend ? '<span class="ui-field-label"' + (labelId ? ' id="' + escape(labelId) + '"' : '') + '>' + escape(legend) + '</span>' : '')
    + '<div class="ui-card-radios" role="radiogroup"' + (labelId ? ' aria-labelledby="' + escape(labelId) + '"' : ' aria-label="' + escape(ariaLabel || legend) + '"') + '>'
    + items.map(([optionValue, title, description = '', icon = '']) => '<label class="ui-card-radio">'
      + '<input type="radio" name="' + escape(name) + '" value="' + escape(optionValue) + '"' + (inputAttrs ? ' ' + inputAttrs : '') + (String(optionValue) === String(value) ? ' checked' : '') + (disabled ? ' disabled' : '') + '>'
      + (icon ? '<span class="ui-card-radio-icon" aria-hidden="true">' + escape(icon) + '</span>' : '')
      + '<span class="ui-card-radio-body"><span class="ui-card-radio-title">' + escape(title) + '</span>' + (description ? '<span class="ui-card-radio-desc">' + escape(description) + '</span>' : '') + '</span>'
      + '<span class="ui-card-radio-mark" aria-hidden="true"></span>'
      + '</label>').join('')
    + '</div>'
    + (hint ? '<p class="ui-field-hint">' + escape(hint) + '</p>' : '')
    + '</div>';
}

export function formGroup({ title, note = '', body = '', id = '' } = {}) {
  const headingId = id ? id + '-title' : '';
  return '<section class="ui-form-group"' + (headingId ? ' aria-labelledby="' + escape(headingId) + '"' : '') + '>'
    + '<div class="ui-form-group-head"><h3 class="ui-form-group-title"' + (headingId ? ' id="' + escape(headingId) + '"' : '') + '>' + escape(title) + '</h3>'
    + (note ? '<span class="ui-form-group-note">' + escape(note) + '</span>' : '') + '</div>'
    + '<div class="ui-field-grid">' + body + '</div></section>';
}

// 共享选填折叠块：默认收起，内容仍在 DOM 中，切换/校验时不会丢草稿。
export function foldSection({ title, hint = '', body = '', open = false, className = '', attrs = '' } = {}) {
  return '<details class="ui-opt-fold' + (className ? ' ' + className : '') + '"' + (open ? ' open' : '') + (attrs ? ' ' + attrs : '') + '>'
    + '<summary><span class="ui-opt-plus" aria-hidden="true">＋</span><span class="ui-opt-title">' + escape(title) + '</span>'
    + (hint ? '<span class="ui-opt-hint">' + escape(hint) + '</span>' : '') + '</summary>'
    + '<div class="ui-opt-body">' + body + '</div></details>';
}

// 输入时同步字数计数并清掉已补齐字段的缺项标记；由全局 input 监听调用，不触发整页重渲染。
export function syncFieldInput(element) {
  if (!element?.closest) return false;
  const wrapper = element.closest('.ui-field');
  if (!wrapper) return false;
  const counter = element.id ? wrapper.querySelector('[data-counter-for="' + element.id + '"]') : null;
  if (counter && element.maxLength > 0) counter.textContent = String(element.value.length) + '/' + element.maxLength;
  if (element.getAttribute('aria-invalid') === 'true' && String(element.value).trim()) {
    element.removeAttribute('aria-invalid');
    const error = wrapper.querySelector('.ui-field-error');
    if (error) error.hidden = true;
  }
  return true;
}

export function requireText(values, key, label) {
  const text = String(values.get(key) || '').trim();
  if (!text) throw new Error(`请填写${label}${/[？?]$/u.test(label) ? '' : '。'}`);
  return text;
}

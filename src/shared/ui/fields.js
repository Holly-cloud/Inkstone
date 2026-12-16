import { escape } from './dom.js';

export const field = (label, name, value = '', extra = '') => `<label>${label}<input name="${name}" value="${escape(value)}" ${extra}></label>`;
export const memo = (label, name, value = '') => `<label>${label}<textarea name="${name}" rows="3">
${escape(value)}</textarea></label>`;
const options = (items, selected) => items.map(([value, label]) => `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`).join('');
export const select = (label, name, items, selected, extra = '') => `<label>${label}<select name="${name}" ${extra}>${options(items, selected)}</select></label>`;
export const choices = (items) => items.map((item) => [item, item]);

export function requireText(values, key, label) {
  const text = String(values.get(key) || '').trim();
  if (!text) throw new Error(`请填写${label}${/[？?]$/u.test(label) ? '' : '。'}`);
  return text;
}

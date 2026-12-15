import { button } from './dom.js';

export function page(actions = '', content = '') {
  return `<div class="page">${actions ? `<div class="page-actions">${actions}</div>` : ''}${content}</div>`;
}

export function tabs(items, selected, action, label) {
  return `<div class="tabs" aria-label="${label}">${items.map((item) => button(item, action, { value: item, style: 'tab', pressed: selected === item })).join('')}</div>`;
}

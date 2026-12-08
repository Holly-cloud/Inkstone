import { escape, button } from './dom.js';

export function page(kicker, title, description, actions = '', content = '') {
  return `<div class="page"><div class="page-head"><div><p class="eyebrow">${kicker}</p><h1>${escape(title)}</h1><p class="page-description">${description}</p></div>${actions ? `<div class="page-actions">${actions}</div>` : ''}</div>${content}</div>`;
}

export function tabs(items, selected, action, label) {
  return `<div class="tabs" aria-label="${label}">${items.map((item) => button(item, action, { value: item, style: 'tab', pressed: selected === item })).join('')}</div>`;
}

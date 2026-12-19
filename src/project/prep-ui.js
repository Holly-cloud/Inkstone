import { escape } from '../shared/ui/dom.js';

export const PREP_CHEV = '<svg class="prep-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const pad2 = (n) => String(n).padStart(2, '0');
export function fmtDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
export function prepPill(text, tone = 'neutral') {
  return '<span class="prep-pill" data-tone="' + escape(tone) + '">' + escape(text) + '</span>';
}
export function prepHead({ eyebrow, title, badge = '', tone = 'neutral', lede = '', actions = '' }) {
  return '<header class="prep-head"><div class="prep-head-main">'
    + (eyebrow ? '<p class="prep-eyebrow">' + escape(eyebrow) + '</p>' : '')
    + '<div class="prep-title-row"><h1 class="prep-h1">' + escape(title) + '</h1>' + (badge ? prepPill(badge, tone) : '') + '</div>'
    + (lede ? '<p class="prep-lede">' + escape(lede) + '</p>' : '')
    + '</div>' + (actions ? '<div class="prep-head-actions">' + actions + '</div>' : '') + '</header>';
}
export function prepFact(label, value) {
  return '<div class="prep-fact"><p class="prep-fact-label">' + escape(label) + '</p><p class="prep-fact-value">' + value + '</p></div>';
}
export function prepExpand(text, lines = 2) {
  const value = String(text ?? '');
  return '<details class="prep-expand" style="--prep-lines:' + lines + '"><summary><span class="prep-clamp">' + escape(value) + '</span><span class="prep-more"><span class="prep-more-open">展开全文</span><span class="prep-more-close">收起</span></span></summary><p class="prep-full">' + escape(value) + '</p></details>';
}
export function prepText(text, lines = 2) {
  const value = String(text ?? '');
  if (value.length <= lines * 30) return '<p class="prep-body-text">' + escape(value) + '</p>';
  return prepExpand(value, lines);
}
export function prepAcc({ title, meta = '', right = '', body = '', open = false, cls = '', id = '', attrs = '' }) {
  return '<details class="prep-acc ' + cls + '"' + (open ? ' open' : '') + (id ? ' id="' + escape(id) + '"' : '') + (attrs ? ' ' + attrs : '') + '>'
    + '<summary><span class="prep-acc-title">' + title + '</span>'
    + (meta ? '<span class="prep-acc-meta">' + meta + '</span>' : '')
    + '<span class="prep-acc-right">' + right + PREP_CHEV + '</span></summary>'
    + '<div class="prep-acc-body">' + body + '</div></details>';
}
export const strategyPlain = (value) => value === '守住节奏与爽点位' ? '保留旧书的起伏与回报' : String(value ?? '');
export function prepUuidOfChapter(book, id) {
  const index = (book.chapters ?? []).findIndex((chapter) => chapter.id === id);
  return index >= 0 ? index + 1 : 0;
}

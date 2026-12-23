// 共享阅读与选择卡片：三模式入口卡、逐项阅读检查卡、笔形改写条与段落排版。
// 样式在 workspace/ui/patterns/reading-cards.css；本文件不绑定业务数据。
import { escape } from './dom.js';

export function entryCards({ items = [], action = '', ariaLabel = '', disabled = false, attrs = '' } = {}) {
  return '<div class="ui-entry-cards"' + (ariaLabel ? ' role="group" aria-label="' + escape(ariaLabel) + '"' : '') + (attrs ? ' ' + attrs : '') + '>'
    + items.map((item) => '<button type="button" class="ui-entry-card"'
      + ((item.action ?? action) ? ' data-action="' + escape(item.action ?? action) + '"' : '')
      + ' data-value="' + escape(item.value ?? '') + '"' + (disabled || item.disabled ? ' disabled' : '') + '>'
      + '<span class="ui-entry-top"><span class="ui-entry-num">' + escape(item.number ?? '') + '</span><span class="ui-entry-need">' + escape(item.need ?? '') + '</span></span>'
      + (item.icon ? '<span class="ui-entry-icon" aria-hidden="true">' + escape(item.icon) + '</span>' : '')
      + '<strong class="ui-entry-title">' + escape(item.title ?? '') + '</strong>'
      + (item.desc ? '<span class="ui-entry-desc">' + escape(item.desc) + '</span>' : '')
      + (item.go ? '<span class="ui-entry-go"><span>' + escape(item.go) + '</span><span aria-hidden="true">→</span></span>' : '')
      + '</button>').join('')
    + '</div>';
}

export function readingHeader({ kicker = '', title = '', subtitle = '', aside = '', id = '' } = {}) {
  return '<header class="ui-reading-head"><div class="ui-reading-head-main">'
    + (kicker ? '<p class="ui-reading-kicker">' + escape(kicker) + '</p>' : '')
    + '<h2 class="ui-reading-title"' + (id ? ' id="' + escape(id) + '"' : '') + '>' + escape(title) + '</h2>'
    + (subtitle ? '<p class="ui-reading-sub">' + escape(subtitle) + '</p>' : '')
    + '</div>' + (aside ? '<div class="ui-reading-head-aside">' + aside + '</div>' : '') + '</header>';
}

export function sourceTag(label, tone = 'user') {
  return '<span class="ui-source-tag" data-tone="' + escape(tone) + '">' + escape(label) + '</span>';
}

export function readingCard({ index = '', title = '', tag = '', tagTone = 'user', action = '', body = '', className = '', attrs = '' } = {}) {
  return '<article class="prep-card ui-reading-card' + (className ? ' ' + className : '') + '"' + (attrs ? ' ' + attrs : '') + '>'
    + '<div class="ui-reading-card-head"><span class="ui-reading-no">' + escape(index) + '</span>'
    + '<h3 class="ui-reading-card-title">' + escape(title) + '</h3>'
    + (tag ? sourceTag(tag, tagTone) : '')
    + (action ? '<div class="ui-reading-card-action">' + action + '</div>' : '')
    + '</div><div class="ui-reading-card-body">' + body + '</div></article>';
}

// 长段落按句子边界自动分成小段，避免一整块密集文字贴边；不改动原文内容。
const PROSE_PARAGRAPH_CHARS = 150;
function splitProseLine(line) {
  if (line.length <= PROSE_PARAGRAPH_CHARS) return [line];
  const sentences = line.match(/[^。！？!?；;…]+[。！？!?；;…]*[”’」』）)]*/gu) ?? [line];
  const out = [];
  let buffer = '';
  for (const sentence of sentences) {
    if (buffer && buffer.length + sentence.length > PROSE_PARAGRAPH_CHARS) { out.push(buffer.trim()); buffer = ''; }
    if (!buffer && sentence.length > PROSE_PARAGRAPH_CHARS) {
      for (let index = 0; index < sentence.length; index += PROSE_PARAGRAPH_CHARS) out.push(sentence.slice(index, index + PROSE_PARAGRAPH_CHARS).trim());
    } else buffer += sentence;
  }
  if (buffer.trim()) out.push(buffer.trim());
  return out.filter(Boolean).length ? out.filter(Boolean) : [line];
}

export function readingProse(text, { lead = false, empty = '尚未填写', renderText = null } = {}) {
  const esc = typeof renderText === 'function' ? renderText : escape;
  const lines = String(text ?? '').trim().split(/\r?\n+/u).map((line) => line.trim()).filter(Boolean).flatMap(splitProseLine);
  if (!lines.length) return '<p class="ui-read-empty">' + escape(empty) + '</p>';
  if (lead && lines.length === 1) return '<p class="ui-read-lead">' + esc(lines[0]) + '</p>';
  return '<div class="ui-read-prose">' + lines.map((line) => '<p>' + esc(line) + '</p>').join('') + '</div>';
}

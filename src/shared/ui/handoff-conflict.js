import { escape } from './dom.js';

export function handoffConflictHtml(conflict, { actions = '' } = {}) {
  if (!conflict) return '';
  const missing = conflict.actualStatus === 'missing' || !conflict.actualValue;
  const rows = [
    ['交接项', (conflict.category || conflict.key || '交接') + (conflict.hard === false ? '' : ' · 硬性')],
    ['来源章', conflict.sourceChapterLabel || '来源章'],
    ['计划值', conflict.plannedValue || '（空）'],
    ['正文实际', missing ? '未找到实际交接（证据不足）' : conflict.actualValue],
    ...(conflict.quote ? [['正文原句', '「' + conflict.quote + '」']] : []),
  ];
  const hint = conflict.canAdopt
    ? '可选「采信正文实际」按你的决定继续，计划与上一章正文都不会改写；也可「去上一章处理」自行修改正文对齐计划。'
    : '当前不能采信正文实际（缺少实际值或正文原句，或来源章还有硬性重核）。请「去上一章处理」后再继续。';
  return '<section class="handoff-conflict" data-handoff-conflict data-conflict-reason="' + escape(conflict.reason || '') + '" aria-label="硬性交接冲突">'
    + '<p class="handoff-conflict-title">需要你裁决的硬性交接冲突</p>'
    + '<dl class="handoff-conflict-fields">' + rows.map(([label, value]) => '<div><dt>' + escape(label) + '</dt><dd>' + escape(value) + '</dd></div>').join('') + '</dl>'
    + '<p class="handoff-conflict-hint">' + escape(hint) + '</p>'
    + (actions ? '<div class="handoff-conflict-actions">' + actions + '</div>' : '')
    + '</section>';
}

export function adoptedHandoffHtml(decisions) {
  if (!decisions?.length) return '';
  return '<section class="handoff-adopted" data-handoff-adopted role="status" aria-label="已按作者决定采信正文实际">'
    + '<p><strong>已按你的决定采信正文实际</strong>，下游可继续生成；已应用的写作计划与上一章正文均未改写。</p>'
    + '<ul>' + decisions.map(row => '<li>' + escape((row.sourceChapterLabel || '来源章') + ' · ' + row.category + '：' + row.value)
      + (row.quote ? '（原句：「' + escape(row.quote) + '」）' : '') + '</li>').join('') + '</ul>'
    + '</section>';
}

import { escape, button } from '../shared/ui/dom.js';
import { STORY_FIELDS, resolvePlanValue, resolveTimeline, sortTimelineEvents, sortedOutlines, worldGroups } from './prep-drawer.js';
import { prepExpand, prepText, PREP_CHEV } from './prep-ui.js';

const rows = (value) => Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
const textValue = (value) => typeof value === 'string' ? value.trim() : '';

// 准备内容只读呈现：按候选优先、正式计划兜底取数据，不写库、不改候选。
export function preparationContent(book, display, kind, { locked = false } = {}) {
  const copy = (value) => escape(display(value));
  const editBtn = (kind, data) => button('编辑', 'prep-edit', { style: 'ghost', disabled: locked, data: { kind, ...data } });
  const order = new Map(book.chapters.map((chapter, index) => [chapter.id, index + 1]));
  const num = (id) => order.get(id) ?? 0;
  const chapter = (id) => num(id) ? '第 ' + num(id) + ' 章' : '未指定章节';
  const range = (row) => num(row.firstChapterId) && num(row.lastChapterId) ? '第 ' + num(row.firstChapterId) + '–' + num(row.lastChapterId) + ' 章' : '范围未定';
  const value = resolvePlanValue(book, kind);
  const p = book.production ?? {};

  if (!value) return { summary: '', content: '', candidate: false, hasContent: false, partial: false };
  let summary = '', content = '';

  if (kind === 'story') {
    const fieldsReady = STORY_FIELDS.filter(([, key]) => textValue(value?.[key])).length;
    summary = fieldsReady + '/7 项 · ' + (value?.closed ? '主线有结局' : '主线还没有结局');
    content = '<div class="prep-grid-2 prep-field-grid">' + STORY_FIELDS.map(([label, key]) => {
      const text = display(value[key] ?? '');
      if (!textValue(text)) return '<div class="prep-field-card is-empty"><span class="prep-field-label">' + escape(label) + '</span><span class="prep-field-text">暂缺</span></div>';
      return '<button type="button" class="prep-field-card" data-action="prep-drawer" data-drawer="story-field" data-field="' + key + '"><span class="prep-field-label">' + escape(label) + '<span class="prep-field-more">查看全文 ›</span></span><span class="prep-field-text">' + copy(text) + '</span></button>';
    }).join('') + '</div>';
    const looseEnds = rows(value?.looseEnds);
    if (looseEnds.length) content += '<details class="prep-acc prep-gap-top"><summary><span class="prep-acc-title">留给续篇的悬念</span><span class="prep-acc-meta">' + looseEnds.length + ' 条</span><span class="prep-acc-right">' + PREP_CHEV + '</span></summary><div class="prep-acc-body"><ul class="prep-notes-list">' + looseEnds.map(({ text }) => '<li>' + copy(text ?? '') + '</li>').join('') + '</ul></div></details>';
    content += '<div class="prep-footer">' + editBtn('story', {}) + '</div>';
  } else if (kind === 'world') {
    const groups = worldGroups(rows(value?.entries));
    const relations = rows(value?.relations);
    summary = groups.length + ' 组 · ' + rows(value?.entries).length + ' 条设定 · ' + relations.length + ' 条关系';
    content = groups.map(([group, list], gi) => '<details class="prep-acc"' + (gi === 0 ? ' open' : '') + '><summary><span class="prep-acc-title">' + escape(group) + '</span><span class="prep-acc-meta">' + list.length + ' 条</span><span class="prep-acc-right">' + PREP_CHEV + '</span></summary><div class="prep-acc-body"><div class="prep-entry-grid">' + list.map((row) => '<div class="prep-entry-cell"><button type="button" class="prep-entry-card" data-action="prep-drawer" data-drawer="world-entry" data-entry-id="' + escape(row.id) + '"><span class="prep-entry-name">' + copy(row.name || '未命名条目') + '</span><span class="prep-entry-desc">' + copy(row.description ?? '') + '</span></button>' + editBtn('world-entry', { entryId: row.id }) + '</div>').join('') + '</div></div></details>').join('');
    if (relations.length) content += '<button type="button" class="prep-row-btn prep-gap-top" data-action="prep-drawer" data-drawer="world-relations"><span class="prep-row-btn-main"><strong>人物关系</strong> <span class="prep-acc-meta">' + relations.length + ' 条</span></span><span class="prep-acc-right">查看详情' + PREP_CHEV + '</span></button>' + '<div class="prep-footer">' + editBtn('world-relations', {}) + '</div>';
  } else if (kind === 'timeline') {
    const { events, threads } = resolveTimeline(book);
    const ordered = sortTimelineEvents(book, events);
    summary = ordered.length + ' 件事 · ' + threads.length + ' 条伏笔' + (ordered.length ? ' · 第 ' + ordered[0].day + '–' + ordered[ordered.length - 1].day + ' 天' : '');
    const rowHtml = (row, i) => '<li class="prep-time-item"><button type="button" class="prep-time-row" data-action="prep-drawer" data-drawer="timeline-event" data-event-index="' + i + '"><span class="prep-day-chip">第 ' + escape(row.day ?? '') + ' 天</span><span class="prep-seg-main"><span class="prep-time-ch">' + chapter(row.chapterId) + ' · ' + escape(book.chapters[num(row.chapterId) - 1]?.title ?? '') + '</span><span class="prep-time-text">' + copy(row.event ?? '') + '</span></span>' + PREP_CHEV + '</button>' + editBtn('timeline-event', { eventIndex: i }) + '</li>';
    content = '<div class="prep-card prep-inner-card"><h3 class="prep-sub-title">按故事发生顺序</h3><ol class="prep-time-list">' + ordered.slice(0, 6).map((row, i) => rowHtml(row, i)).join('') + '</ol>'
      + (ordered.length > 6 ? '<details class="prep-more"><summary>展开其余 ' + (ordered.length - 6) + ' 件事</summary><ol class="prep-time-list prep-more-list">' + ordered.slice(6).map((row, i) => rowHtml(row, i + 6)).join('') + '</ol></details>' : '')
      + '</div>';
    if (threads.length) content += '<button type="button" class="prep-row-btn prep-gap-top" data-action="prep-drawer" data-drawer="timeline-threads"><span class="prep-row-btn-main"><strong>伏笔：埋在哪、在哪回收</strong> <span class="prep-acc-meta">' + threads.length + ' 条</span></span><span class="prep-acc-right">查看详情' + PREP_CHEV + '</span></button>';
  } else if (kind === 'volumes') {
    const volumes = rows(value);
    summary = volumes.length + ' 卷';
    content = volumes.map((row) => '<section class="prep-card prep-inner-card"><div class="prep-card-head"><h2 class="prep-card-title">' + copy(row.title || '未命名卷') + '</h2>' + (range(row) !== '范围未定' ? '<span class="prep-tag">' + escape(range(row)) + '</span>' : '') + (textValue(row.function) ? '<span class="prep-tag">' + copy(row.function) + '</span>' : '') + '</div>'
      + '<div class="prep-field-block"><p class="prep-field-label">主要事件</p>' + prepText(display(textValue(row.coreEvent) || '（未填）'), 2) + '</div>'
      + '<div class="prep-grid-2 prep-gap-top">'
      + '<div class="prep-card prep-inner-card prep-field-card"><p class="prep-field-label">开卷时的状态</p>' + prepText(display(textValue(row.entryState) || '（未填）'), 2) + '</div>'
      + '<div class="prep-card prep-inner-card prep-field-card"><p class="prep-field-label">收卷时的状态</p>' + prepText(display(textValue(row.exitState) || '（未填）'), 2) + '</div>'
      + '</div>'
      + '<div class="prep-field-block"><p class="prep-field-label">这一卷的结果</p>' + prepText(display(textValue(row.payoff) || '（未填）'), 2) + '</div><div class="prep-footer">' + editBtn('volume', { id: row.id }) + '</div></section>').join('');
  } else if (kind === 'segments') {
    const volumes = rows(p.pendingPlan?.volumes ?? p.plan?.volumes);
    const segments = rows(value);
    const partial = kind === 'segments' && !p.pendingPlan?.segments && Boolean(p.pendingPlan?.segmentDraft?.length);
    summary = volumes.length + ' 卷 · ' + segments.length + ' 段' + (partial ? ' · 已生成部分' : '');
    if (volumes.length) content += '<details class="prep-acc prep-seg-volumes"><summary><span class="prep-acc-title">分卷</span><span class="prep-acc-meta">' + volumes.length + ' 卷</span><span class="prep-acc-right">' + PREP_CHEV + '</span></summary><div class="prep-acc-body">' + volumes.map((row) => '<div class="prep-inner-row"><strong>' + copy(row.title || '未命名卷') + '</strong><p>' + copy(textValue(row.coreEvent) || '（未填）') + '</p></div>').join('') + '</div></details>';
    content += segments.map((row) => '<section class="prep-card prep-inner-card"><div class="prep-card-head"><h2 class="prep-card-title">' + copy(row.title || '未命名段落') + '</h2>' + (range(row) !== '范围未定' ? '<span class="prep-tag">' + escape(range(row)) + '</span>' : '') + (volumes.find((volume) => volume.id === row.volumeId)?.title ? '<span class="prep-tag">' + copy(volumes.find((volume) => volume.id === row.volumeId).title) + '</span>' : '') + '</div>'
      + '<div class="prep-field-block"><p class="prep-field-label">这一段的目标</p>' + prepText(display(textValue(row.goal) || '（未填）'), 2) + '</div>'
      + '<div class="prep-grid-2 prep-gap-top">'
      + '<div class="prep-card prep-inner-card prep-field-card"><p class="prep-field-label">转折变化</p>' + prepText(display(textValue(row.turn) || '（未填）'), 2) + '</div>'
      + '<div class="prep-card prep-inner-card prep-field-card"><p class="prep-field-label">读者期待看到</p>' + prepText(display(textValue(row.readerExpectation) || '（未填）'), 2) + '</div>'
      + '</div>'
      + '<details class="prep-acc prep-gap-top"><summary><span class="prep-acc-title">开头与结尾状态</span><span class="prep-acc-meta">开头 / 结尾</span><span class="prep-acc-right">' + PREP_CHEV + '</span></summary><div class="prep-acc-body"><div class="prep-field-block"><p class="prep-field-label">开头状态</p><p class="prep-body-text">' + copy(textValue(row.entryState) || '（未填）') + '</p></div><div class="prep-field-block"><p class="prep-field-label">结尾状态</p><p class="prep-body-text">' + copy(textValue(row.exitState) || '（未填）') + '</p></div></div></details>'
      + ((row.beats && Object.values(row.beats).some(Boolean)) ? '<details class="prep-acc prep-gap-top"><summary><span class="prep-acc-title">关键节点</span><span class="prep-acc-meta">4 个</span><span class="prep-acc-right">' + PREP_CHEV + '</span></summary><div class="prep-acc-body">' + Object.entries({ quarter: '起势', midpoint: '中点', threeQuarter: '后段转折', climax: '高潮' }).filter(([key]) => row.beats?.[key]).map(([key, label]) => '<div class="prep-tool-row"><div><strong>' + escape(label) + '</strong><p class="prep-note">' + escape(chapter(row.beats[key])) + '</p></div></div>').join('') + '</div></details>' : '')
      + '<div class="prep-footer">' + editBtn('segment', { id: row.id }) + '</div></section>').join('');
  } else if (kind === 'outlines') {
    const outlines = sortedOutlines(book, rows(value));
    summary = outlines.length + '/' + (p.targetCount ?? 0) + ' 章已有安排';
    const groups = [];
    for (let i = 0; i < outlines.length; i += 5) groups.push(outlines.slice(i, i + 5));
    content = groups.map((group, gi) => {
      const first = num(group[0]?.id) || 1;
      const last = num(group[group.length - 1]?.id) || (first + group.length - 1);
      return '<details class="prep-acc"' + (gi === 0 ? ' open' : '') + '><summary><span class="prep-acc-title">第 ' + first + '–' + last + ' 章</span><span class="prep-acc-meta">' + group.length + ' 章</span><span class="prep-acc-right">' + PREP_CHEV + '</span></summary><div class="prep-acc-body"><div class="prep-chapter-list">' + group.map((row) => {
        const n = num(row.id) || (outlines.indexOf(row) + 1);
        return '<div class="prep-entry-cell"><button type="button" class="prep-chapter-row" data-action="prep-drawer" data-drawer="outline" data-outline-id="' + escape(row.id) + '"><span class="prep-ch-no">第 ' + n + ' 章</span><span class="prep-ch-main"><strong>' + copy(row.title || '未命名章节') + '</strong><span class="prep-ch-beat">' + copy(textValue(row.beat) || '暂无剧情预览') + '</span></span>' + PREP_CHEV + '</button>' + editBtn('outline', { outlineId: row.id }) + '</div>';
      }).join('') + '</div></div></details>';
    }).join('');
    content += '<p class="prep-note">每 5 章一组，默认只展开第一组；点任意一章查看完整安排。</p>';
  }
  return { summary, content, candidate: Boolean(p.pendingPlan && resolvePlanValue(book, kind) === (kind === 'outlines' ? (p.pendingPlan?.outlines?.length ? p.pendingPlan.outlines : null) : kind === 'segments' ? (p.pendingPlan?.segments ?? (p.pendingPlan?.segmentDraft?.length ? p.pendingPlan.segmentDraft : null)) : p.pendingPlan?.[kind])), hasContent: true, partial: kind === 'segments' && !p.pendingPlan?.segments && Boolean(p.pendingPlan?.segmentDraft?.length) };
}

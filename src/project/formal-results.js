import { badge, escape } from '../shared/ui/dom.js';

const storyFields = [['命题','proposition'],['冲突','conflict'],['代价','stakes'],['开局','opening'],['转折','turningPoint'],['高潮','climax'],['结局','ending']];
const rows = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : [];
const textValue = value => typeof value === 'string' ? value.trim() : '';

// 筹备内容只读呈现：按批次 kind 取候选优先、正式计划兜底的数据，不写库、不改候选。
export function preparationContent(book, display, kind) {
  const copy = value => escape(display(value));
  const { pendingPlan: pending, plan, targetCount } = book.production;
  const pick = key => pending?.[key] ?? plan?.[key];
  const order = new Map(book.chapters.map((chapter, index) => [chapter.id, index + 1]));
  const num = id => order.get(id) ?? 0;
  const chapter = id => num(id) ? '第 ' + num(id) + ' 章' : '未指定章节';
  const range = row => num(row.firstChapterId) && num(row.lastChapterId) ? '第 ' + num(row.firstChapterId) + '–' + num(row.lastChapterId) + ' 章' : '范围未定';
  const world = pick('world');
  const entries = rows(world?.entries);
  const names = new Map(entries.map(row => [row.id, row.name]));
  const name = id => names.get(id) ?? '未知条目';
  const fields = items => '<dl class="proposal-diff">' + items.filter(([, value]) => textValue(value)).map(([label, value]) => '<dt>' + label + '</dt><dd>' + copy(value) + '</dd>').join('') + '</dl>';
  // 展开的标签内容直接可读；标题行不重复一段预览。
  const card = (title, body, tag = '') => '<div class="result-item"><p class="result-item-head">' + (tag ? badge(tag, 'chapter-state') + ' ' : '') + '<strong>' + copy(title) + '</strong></p>' + body + '</div>';

  const candidateValue = kind === 'segments'
    ? (pending?.segments ?? (pending?.segmentDraft?.length ? pending.segmentDraft : null))
    : kind === 'outlines' ? (pending?.outlines?.length ? pending.outlines : null)
      : pending?.[kind] ?? null;
  const planValue = kind === 'segments' ? (plan?.segments ?? null)
    : kind === 'outlines' ? (plan?.outlines?.length ? plan.outlines : null)
      : plan?.[kind] ?? null;
  const value = candidateValue ?? planValue;
  const candidate = Boolean(candidateValue);
  const partial = kind === 'segments' && !pending?.segments && Boolean(pending?.segmentDraft?.length);

  if (!value) return { summary: '', content: '', candidate: false, hasContent: false, partial: false };
  let summary = '', content = '';

  if (kind === 'story') {
    const fieldsReady = storyFields.filter(([, key]) => textValue(value?.[key])).length;
    summary = fieldsReady + '/7 项 · ' + (value?.closed ? '主线已收束' : '主线未收束');
    content = '<div class="formal-story-grid">' + storyFields.map(([label, key]) => textValue(value[key])
      ? card(label, '<p>' + copy(value[key]) + '</p>') : '<p class="empty">' + label + ' · 暂缺</p>').join('') + '</div>';
    const looseEnds = rows(value?.looseEnds);
    if (looseEnds.length) content += card('续篇留白 · ' + looseEnds.length + ' 条', fields(looseEnds.map(({ text }) => ['留白', text])));
  } else if (kind === 'world') {
    const groups = Map.groupBy(entries, row => row.group || '其他');
    const relations = rows(value?.relations);
    summary = groups.size + ' 组 · ' + entries.length + ' 条设定 · ' + relations.length + ' 条关系';
    content = [...groups].map(([group, list]) => card(group + ' · ' + list.length + ' 条', list.map(row => card(row.name || '未命名条目', fields([
      ['设定', row.description], ['锚点', row.character?.anchor], ['口吻', row.character?.voice], ['弧线', row.character?.arc],
    ]))).join(''))).join('');
    if (relations.length) content += card('关系 · ' + relations.length + ' 条', '<ul class="volume-list">' + relations.map(row => '<li>' + copy(name(row.from)) + ' → ' + copy(name(row.to)) + ' · ' + copy(row.label) + (row.description ? '：' + copy(row.description) : '') + '</li>').join('') + '</ul>');
  } else if (kind === 'timeline') {
    const events = rows(value?.events).sort((a, b) => a.day - b.day || num(a.chapterId) - num(b.chapterId));
    const threads = rows(value?.threads);
    summary = events.length + ' 件事件 · ' + threads.length + ' 条伏笔' + (events.length ? ' · 第 ' + events[0].day + '–' + events.at(-1).day + ' 天' : '');
    if (events.length) content += card('按故事时间查看事件', '<ol class="volume-list">' + events.map(row => '<li>' + badge('第 ' + row.day + ' 天') + ' ' + badge(chapter(row.chapterId)) + '<p>' + copy(textValue(row.event)) + '</p>' + (Array.isArray(row.subjectIds) && row.subjectIds.length ? '<p>参与：' + copy(row.subjectIds.map(name).join('、')) + '</p>' : '') + '</li>').join('') + '</ol>');
    if (threads.length) content += card('查看埋设与回收对照', threads.map(row => '<div class="review-item"><strong>' + copy(row.title) + '</strong><dl class="thread-plan formal-thread-pair"><div><dt>埋设 · ' + chapter(row.setupId) + '</dt><dd>' + copy(row.clue) + '</dd></div><div><dt>回收 · ' + (row.payoffId ? chapter(row.payoffId) : row.closureIntent === 'carry' ? '留待续篇' : '未安排') + '</dt><dd>' + copy(row.secret) + '</dd></div></dl></div>').join(''));
  } else if (kind === 'volumes') {
    const volumes = rows(value);
    summary = volumes.length + ' 卷';
    content = volumes.map(row => card(row.title || '未命名卷', fields([['功能', row.function], ['事件', row.coreEvent], ['入卷', row.entryState], ['出卷', row.exitState], ['兑现', row.payoff]]), range(row))).join('');
  } else if (kind === 'segments') {
    const volumes = rows(pick('volumes'));
    const segments = rows(value);
    summary = volumes.length + ' 卷 · ' + segments.length + ' 段' + (partial ? ' · 已生成部分' : '');
    if (volumes.length) content += card('分卷 · ' + volumes.length + ' 卷', volumes.map(row => card(row.title, fields([['功能', row.function], ['事件', row.coreEvent], ['入卷', row.entryState], ['出卷', row.exitState], ['兑现', row.payoff]]), range(row))).join(''));
    content += segments.map(row => card(row.title || '未命名叙事段', fields([
      ['所属卷', volumes.find(volume => volume.id === row.volumeId)?.title], ['段目标', row.goal], ['转折', row.turn], ['入段', row.entryState], ['落点', row.exitState], ['读者期待', row.readerExpectation],
      ...Object.entries({ quarter: '起势', midpoint: '中点', threeQuarter: '后段转折', climax: '高潮' }).map(([key, label]) => [label, row.beats?.[key] && chapter(row.beats[key])]),
    ]), range(row), row.exitState && '落点：' + row.exitState)).join('');
  } else if (kind === 'outlines') {
    const outlines = rows(value).slice().sort((a, b) => num(a.id) - num(b.id));
    summary = outlines.length + '/' + targetCount + ' 章已有章纲';
    // 按筹备的 20 章段分组，默认不铺开 60/80 个条目。
    for (const batch of Map.groupBy(outlines, row => Math.floor((num(row.id) - 1) / 20)).values()) {
      content += card(chapter(batch[0].id) + (batch.length > 1 ? ' – ' + chapter(batch.at(-1).id) : ''), batch.map(row => card(row.title || '未命名章纲', fields([
        ['节拍', row.beat], ['本章兑现', row.mustDeliver], ['暂留', row.hold], ['视角', row.povId && name(row.povId)], ['地点', row.placeId && name(row.placeId)],
        ...rows(row.actions).map(action => ['行动', [action.actorId && name(action.actorId), action.action, action.cause].filter(Boolean).join(' · ')]), ['写作简报', row.writingBrief],
      ]), chapter(row.id), row.mustDeliver)).join(''));
    }
  }
  return { summary, content, candidate, hasContent: true, partial };
}

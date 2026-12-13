import { badge, button, escape } from '../shared/ui/dom.js';

export const resultTabs = ['故事骨架', '人物与世界观', '时间线', '伏笔', '叙事段', '逐章章纲'];
const storyFields = [['命题','proposition'],['冲突','conflict'],['代价','stakes'],['开局','opening'],['转折','turningPoint'],['高潮','climax'],['结局','ending']];
const rows = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : [];
const textValue = value => typeof value === 'string' ? value.trim() : '';

export function preparationResults(book, selected, display) {
  const copy = value => escape(display(value));
  const { pendingPlan: pending, plan, targetCount } = book.production;
  const pick = key => pending?.[key] ?? plan?.[key];
  const [storyTab, worldTab, timelineTab, threadsTab, segmentsTab, outlinesTab] = resultTabs;
  const tab = resultTabs.includes(selected) ? selected : storyTab;
  const order = new Map(book.chapters.map((chapter, index) => [chapter.id, index + 1]));
  const num = id => order.get(id) ?? 0;
  const chapter = id => num(id) ? '第 ' + num(id) + ' 章' : '未指定章节';
  const range = row => num(row.firstChapterId) && num(row.lastChapterId) ? '第 ' + num(row.firstChapterId) + '–' + num(row.lastChapterId) + ' 章' : '范围未定';
  const entries = rows(pick('world')?.entries);
  const names = new Map(entries.map(row => [row.id, row.name]));
  const name = id => names.get(id) ?? '未知条目';
  const preview = value => {
    const chars = [...textValue(display(value)).replace(/\s+/gu, ' ')];
    return escape(chars.length > 34 ? chars.slice(0, 34).join('') + '…' : chars.join(''));
  };
  const fields = items => '<dl class="proposal-diff">' + items.filter(([, value]) => textValue(value)).map(([label, value]) => '<dt>' + label + '</dt><dd>' + copy(value) + '</dd>').join('') + '</dl>';
  const card = (title, body, tag = '', excerpt = '') => '<details class="review-item"><summary>' + (tag ? badge(tag, 'chapter-state') + ' ' : '') + '<strong>' + copy(title) + '</strong>' + (excerpt ? '<span class="formal-result-excerpt">' + preview(excerpt) + '</span>' : '') + '</summary>' + body + '</details>';
  const empty = '<p class="empty">暂无可阅读的筹备结果。</p>';
  let summary = '', content = '', candidate = false;

  if (tab === storyTab) {
    const story = pick('story');
    candidate = !!pending?.story;
    const fieldsReady = storyFields.filter(([, key]) => textValue(story?.[key])).length;
    summary = fieldsReady + '/7 项 · ' + (story?.closed ? '主线已收束' : '主线未标记收束');
    if (fieldsReady) content = '<div class="formal-story-grid">' + storyFields.map(([label, key]) => textValue(story[key]) ? card(label, '<p>' + copy(story[key]) + '</p>', '', story[key]) : '<p class="empty">' + label + ' · 暂缺</p>').join('') + '</div>';
    const looseEnds = rows(story?.looseEnds);
    if (looseEnds.length) content += card('续篇留白 · ' + looseEnds.length + ' 条', fields(looseEnds.map(({ text }) => ['留白', text])));
  } else if (tab === worldTab) {
    candidate = !!pending?.world;
    const groups = Map.groupBy(entries, row => row.group || '其他');
    const relations = rows(pick('world')?.relations);
    summary = groups.size + ' 组 · ' + entries.length + ' 条设定 · ' + relations.length + ' 条关系';
    content = [...groups].map(([group, entries]) => card(group + ' · ' + entries.length + ' 条', entries.map(row => card(row.name || '未命名条目', fields([
      ['设定', row.description], ['锚点', row.character?.anchor], ['口吻', row.character?.voice], ['弧线', row.character?.arc],
    ]))).join(''))).join('');
    if (relations.length) content += card('关系 · ' + relations.length + ' 条', '<ul class="volume-list">' + relations.map(row => '<li>' + copy(name(row.from)) + ' → ' + copy(name(row.to)) + ' · ' + copy(row.label) + (row.description ? '：' + copy(row.description) : '') + '</li>').join('') + '</ul>');
  } else if (tab === timelineTab) {
    candidate = !!pending?.timeline;
    const events = rows(pick('timeline')?.events).sort((a, b) => a.day - b.day || num(a.chapterId) - num(b.chapterId));
    summary = events.length + ' 件事件' + (events.length ? ' · 第 ' + events[0].day + '–' + events.at(-1).day + ' 天' : '');
    if (events.length) content = card('按故事时间查看事件', '<ol class="volume-list">' + events.map(row => '<li>' + badge('第 ' + row.day + ' 天') + ' ' + badge(chapter(row.chapterId)) + '<p>' + copy(textValue(row.event)) + '</p>' + (Array.isArray(row.subjectIds) && row.subjectIds.length ? '<p>参与：' + copy(row.subjectIds.map(name).join('、')) + '</p>' : '') + '</li>').join('') + '</ol>', '', events[0].event);
  } else if (tab === threadsTab) {
    candidate = !!pending?.timeline;
    const threads = rows(pick('timeline')?.threads);
    summary = threads.length + ' 条伏笔 · ' + threads.filter(row => row.payoffId).length + ' 条安排回收 · ' + threads.filter(row => row.closureIntent === 'carry').length + ' 条续篇留白';
    if (threads.length) content = card('查看埋设与回收对照', threads.map(row => '<div class="review-item"><strong>' + copy(row.title) + '</strong><dl class="thread-plan formal-thread-pair"><div><dt>埋设 · ' + chapter(row.setupId) + '</dt><dd>' + copy(row.clue) + '</dd></div><div><dt>回收 · ' + (row.payoffId ? chapter(row.payoffId) : row.closureIntent === 'carry' ? '留待续篇' : '未安排') + '</dt><dd>' + copy(row.secret) + '</dd></div></dl></div>').join(''), '', threads[0].title);
  } else if (tab === segmentsTab) {
    candidate = !!(pending?.segments ?? pending?.segmentDraft ?? pending?.volumes);
    const volumes = rows(pick('volumes'));
    const segments = rows(pending?.segments ?? pending?.segmentDraft ?? plan?.segments);
    summary = volumes.length + ' 卷 · ' + segments.length + ' 段' + (pending?.segmentDraft && !pending.segments ? ' · 已保存的分段候选' : '');
    if (volumes.length) content = card('分卷 · ' + volumes.length + ' 卷', volumes.map(row => card(row.title, fields([['功能', row.function], ['事件', row.coreEvent], ['入卷', row.entryState], ['出卷', row.exitState], ['兑现', row.payoff]]), range(row))).join(''));
    content += segments.map(row => card(row.title || '未命名叙事段', fields([
      ['所属卷', volumes.find(volume => volume.id === row.volumeId)?.title], ['段目标', row.goal], ['转折', row.turn], ['入段', row.entryState], ['落点', row.exitState], ['读者期待', row.readerExpectation],
      ...Object.entries({ quarter: '起势', midpoint: '中点', threeQuarter: '后段转折', climax: '高潮' }).map(([key, label]) => [label, row.beats?.[key] && chapter(row.beats[key])]),
    ]), range(row), row.exitState && '落点：' + row.exitState)).join('');
  } else if (tab === outlinesTab) {
    candidate = !!pending?.outlines;
    const outlines = rows(pick('outlines')).sort((a, b) => num(a.id) - num(b.id));
    summary = outlines.length + '/' + targetCount + ' 章已有章纲';
    // 按筹备的 20 章段分组，默认不铺开 60/80 个条目。
    for (const batch of Map.groupBy(outlines, row => Math.floor((num(row.id) - 1) / 20)).values()) {
      content += card(chapter(batch[0].id) + (batch.length > 1 ? ' – ' + chapter(batch.at(-1).id) : ''), batch.map(row => card(row.title || '未命名章纲', fields([
        ['节拍', row.beat], ['本章兑现', row.mustDeliver], ['暂留', row.hold], ['视角', row.povId && name(row.povId)], ['地点', row.placeId && name(row.placeId)],
        ...rows(row.actions).map(action => ['行动', [action.actorId && name(action.actorId), action.action, action.cause].filter(Boolean).join(' · ')]), ['写作简报', row.writingBrief],
      ]), chapter(row.id), row.mustDeliver)).join(''));
    }
  }
  const ready = [storyFields.some(([, key]) => textValue(pick('story')?.[key])), entries.length, rows(pick('timeline')?.events).length,
    rows(pick('timeline')?.threads).length, rows(pending?.segments ?? pending?.segmentDraft ?? plan?.segments).length || rows(pick('volumes')).length, rows(pick('outlines')).length];
  const saved = [pending?.story, pending?.world, pending?.timeline, pending?.timeline, pending?.segments ?? pending?.segmentDraft ?? pending?.volumes, pending?.outlines];
  return '<ul class="prep-results" aria-label="筹备结果">' + resultTabs.map((label, i) => '<li>' + button(label, 'preparation-result', { value: label, style: 'ghost', pressed: tab === label }) + '<span>' + (ready[i] ? saved[i] ? '候选已保存' : '已发布' : '暂无结果') + '</span></li>').join('') + '</ul>' + '<section class="formal-result" aria-labelledby="formal-result-title"><div class="card-head"><h2 id="formal-result-title">' + tab + '</h2>' + badge(content ? candidate ? '本项候选已保存' : '已发布' : '暂无结果', content && !candidate ? 'is-accepted' : '') + '</div><p class="formal-result-summary">' + copy(summary) + '</p>' + (content || empty) + '</section>';
}

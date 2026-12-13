import { escape, button } from '../shared/ui/dom.js';
import { chapterDirectory } from '../chapters/chapter-views.js';
import { productionBatchControls } from '../manuscript/manuscript-view.js';
import { batchLabels, nextFormalBatch, validateFormalPlan, formalRhythmWarnings, sendingScope, formalProgress, formalChainLabel } from './formal-production.js';
import { taskView } from '../assistant/task-model.js';

// 卷与段的层级：卷列章节区间与功能，段按 20 章一块排在下面，准备度页一眼看出谁在谁里面。
const volumeList = (book, volumes) => (volumes ?? []).map((volume, index) => {
  const first = book.chapters.findIndex(chapter => chapter.id === volume.firstChapterId), last = book.chapters.findIndex(chapter => chapter.id === volume.lastChapterId);
  return '<li>第 ' + (index + 1) + ' 卷「' + escape(volume.title) + '」 · 第 ' + (first + 1) + '–' + (last + 1) + ' 章 · ' + escape(volume.function) + ' · ' + escape(volume.coreEvent) + '</li>';
}).join('');

// 故事骨架与资料设定按字段铺成卡片：作者要逐项审读，原始 JSON 看不出重点。
const storyFields = [['proposition','命题'],['conflict','冲突'],['stakes','代价'],['opening','开局'],['turningPoint','转折'],['climax','高潮'],['ending','结局']];
const storyShape = story => !!story && storyFields.every(([key]) => typeof story[key] === 'string' && !!story[key].trim());
const storyCard = story => '<dl class="proposal-diff">' + storyFields.map(([key,label]) => '<dt>' + label + '</dt><dd>' + escape(story[key]) + '</dd>').join('') + '</dl><p class="proposal-note">' + (story.closed === true ? '主线已收束' : '主线未标记收束') + '</p>'
  + (Array.isArray(story.looseEnds) && story.looseEnds.length ? '<dl class="proposal-diff"><dt>留白（carry）</dt><dd><ul class="volume-list">' + story.looseEnds.map(end => '<li>' + escape(end?.text) + '</li>').join('') + '</ul></dd></dl>' : '');
const characterFields = [['anchor','锚点'],['voice','口吻'],['arc','弧线']];
const worldShape = world => !!world && Array.isArray(world.entries) && world.entries.length > 0 && world.entries.every(entry => !!entry && typeof entry.name === 'string' && typeof entry.description === 'string');
const worldCard = world => {
  const groups = new Map();
  for (const entry of world.entries) {
    const group = entry.group ?? '其他';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(entry);
  }
  const name = key => world.entries.find(entry => entry.id === key)?.name ?? key;
  return [...groups].map(([group, entries]) => '<details class="review-item" open><summary>' + escape(group) + ' · ' + entries.length + ' 条</summary><ul class="volume-list">'
    + entries.map(entry => '<li><strong>' + escape(entry.name) + '</strong> · ' + escape(entry.description)
      + characterFields.filter(([key]) => entry.character?.[key]).map(([key,label]) => '<p class="proposal-note">' + label + '：' + escape(entry.character[key]) + '</p>').join('') + '</li>').join('') + '</ul></details>').join('')
    + (Array.isArray(world.relations) && world.relations.length ? '<p class="proposal-note">关系</p><ul class="volume-list">' + world.relations.map(relation => '<li>' + escape(name(relation.from)) + ' —' + escape(relation.label) + '→ ' + escape(name(relation.to)) + (relation.description ? '：' + escape(relation.description) : '') + '</li>').join('') + '</ul>' : '');
};

const batchRange = batch => batch.start === undefined ? '' : ' · 第 ' + (batch.start + 1) + '–' + batch.end + ' 章';
// 筹备进度与停下的现场：运行中只报任务记录说过的批次和最近活动，停下后报批次、原因与能否继续；不编百分比和剩余时间。
const preparationStatus = (book, task) => {
  const p = book.production, view = taskView(task);
  if (view?.label === formalChainLabel && ['running', 'stale'].includes(view.state))
    return '<p role="status">' + escape(view.phase) + '</p><p>最近活动：<span data-task-clock="' + escape(view.lastAt) + '">' + escape(view.activity) + '</span> · 共 ' + formalProgress(book).total + ' 批，全部跑完自动放行；可随时暂停。</p>';
  const stop = p.preparation;
  if (!stop) return '';
  const next = !stop.kind ? '全部批次已生成：按下面列出的阻塞项补齐后，点「发布并放行」。'
    : p.usedCalls < p.callLimit ? '可以继续：点「连续完成全部批次」从下一批接着跑，已保存的候选不受影响。'
      : '调用上限已用尽，不能继续：提高上限后可重建候选，或按已完成部分手动放行。';
  return '<div class="workflow-feedback"><strong>' + escape('停在第 ' + stop.index + '/' + stop.total + ' 批 · ' + (batchLabels[stop.kind] ?? '收尾') + (stop.kind ? batchRange(stop) : ''))
    + '</strong><p>原因：' + escape(stop.reason) + '</p><p>' + escape('已完成 ' + formalProgress(book).done + ' 批候选已保存。' + next) + '</p></div>';
};

export function formalView(book, current, ui) {
  const p = book.production, candidate = p.pendingPlan, plan = p.plan;
  const released = ['ready', 'writing'].includes(p.phase);
  const batch = released ? null : nextFormalBatch(book), errors = released ? [] : validateFormalPlan(book);
  const warnings = formalRhythmWarnings(candidate ?? plan);
  const rechecks = released ? book.chapters.filter(chapter => chapter.recheck?.length) : [];
  const progress = () => productionBatchControls(book, current) + (rechecks.length ? '<details class="workflow-feedback" open><summary>需重核 · ' + rechecks.length + ' 章</summary><ul>' + rechecks.map(chapter => '<li>' + button(chapter.title, 'write', {value:chapter.id,style:'ghost'}) + '<ul>' + chapter.recheck.map(item => '<li>' + (item.hard ? '阻塞' : '提醒') + ' · ' + escape(item.key) + '：' + escape(item.reason) + '</li>').join('') + '</ul></li>').join('') + '</ul></details>' : '');
  const preview = (label, before, after) => after == null ? '' : '<details><summary>' + escape(label) + '</summary>' + (JSON.stringify(before) === JSON.stringify(after) ? '<p>无变化</p>' : (before == null ? '<p>新增</p>' : '<p>已发布</p><pre class="proposal-text formal-preview">' + escape(JSON.stringify(before,null,2)) + '</pre>') + '<p>候选</p><pre class="proposal-text formal-preview">' + escape(JSON.stringify(after,null,2)) + '</pre>') + '</details>';
  // 骨架与设定批次走卡片；认不出的结构仍退回原始 JSON，不白屏。
  const differences = (kind, label, before, after) => {
    const shape = { story: storyShape, world: worldShape }[kind];
    if (!shape || (before != null && !shape(before)) || (after != null && !shape(after))) return preview(label + '差异', before, after);
    const card = kind === 'story' ? storyCard : worldCard;
    // 发布后候选已清空：改看已发布计划（candidate ?? plan），否则骨架再也回不来。
    if (after == null) return before == null ? '' : '<details><summary>' + escape(label + '差异') + '</summary><p>已发布</p>' + card(before) + '</details>';
    if (before != null && JSON.stringify(before) === JSON.stringify(after)) return '<details><summary>' + escape(label + '差异') + '</summary><p>无变化</p></details>';
    return '<details><summary>' + escape(label + '差异') + '</summary>' + (before == null ? '<p>新增</p>' : '<p>已发布</p>' + card(before)) + '<p>候选</p>' + card(after) + '</details>';
  };
  return '<div class="writing-stage ' + (ui.directoryOpen ? 'directory-open' : '') + '"><div class="mobile-directory">' + button('章节目录','directory',{style:'toolbar',pressed:ui.directoryOpen}) + '</div>' + chapterDirectory(book,current,ui.directoryQuery) + '<div class="editor-pane"><article class="paper"><div class="paper-content"><h1>正式档准备度</h1><p>' + escape(book.title) + ' · ' + p.targetCount + ' 章 · ' + p.defaultGoal + ' 字/章</p><p role="status">阶段：' + escape(p.phase) + ' · 已准备 ' + (candidate?.outlines?.length ?? plan?.outlines?.length ?? 0) + '/' + p.targetCount + ' · 计划版本 ' + p.planVersion + '</p>' + Object.entries(batchLabels).map(([k,label]) => '<section class="sheet"><h2>' + label + '</h2><p>' + (k === 'outlines' && candidate?.outlines ? candidate.outlines.length + '/' + p.targetCount : k === 'volumes' ? (candidate?.volumes ? '候选待审' : plan?.volumes?.length ? '已发布' : '未分卷') : candidate?.[k] ? '候选待审' : plan?.[k] ? '已发布' : '缺项') + '</p>' + (k === 'outlines' ? (candidate?.segments ?? []).map((s,i) => preview('第 ' + (i+1) + ' 段章纲',plan?.outlines.slice(i*20,i*20+20),candidate?.outlines?.slice(i*20,i*20+20))).join('') : k === 'segments' ? '<ul class="volume-list">' + volumeList(book, candidate?.volumes ?? plan?.volumes) + '</ul>' + preview(label + '差异',plan?.[k],candidate?.[k]) : differences(k, label, plan?.[k], candidate?.[k])) + '</section>').join('') + '</div></article></div><aside class="ai-control" aria-label="AI 控制区"><div class="ai-control-head"><h2>AI 控制区</h2>' + button('AI 助手','dock',{value:'assistant',style:'toolbar'}) + '</div><div class="ai-control-body"><div class="ai-control-scroll"' + (ui.assistantPanel ? ' inert' : '') + '><section class="workflow-card">' + (released ? progress() : '<h3>准备与放行</h3><p>调用：' + p.usedCalls + '/' + p.callLimit + '</p><p>' + escape(sendingScope) + '</p>' + preparationStatus(book, ui.task) + (ui.running ? button('暂停准备','production-pause',{style:'toolbar'}) : (batch && p.usedCalls < p.callLimit ? button('连续完成全部批次','production-chain',{style:'primary'}) + button('准备下一批 · ' + batchLabels[batch.kind],'production-run',{style:'toolbar'}) : '') + (candidate && errors.some(e=>e.includes('依据已变化')) ? button('按当前资料重建候选','production-restart',{style:'toolbar'}) : '') + button('发布并放行','production-release',{style:'primary',disabled:errors.length>0}) + '<ul>' + [...errors, ...(p.usedCalls >= p.callLimit && batch ? ['已达调用上限，尚有未完成批次。'] : [])].map(e=>'<li>'+escape(e)+'</li>').join('') + '</ul>')) + (warnings.length ? '<details><summary>筹备质量提醒（不阻断） · ' + warnings.length + ' 条</summary><ul>' + warnings.map(w => '<li>' + escape(w) + '</li>').join('') + '</ul></details>' : '') + '</section></div><div class="assistant-region" id="assistant-region"' + (ui.assistantPanel ? '' : ' hidden') + '>' + (ui.assistantPanel ?? '') + '</div></div></aside></div>';
}

import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { escape, button } from '../shared/ui/dom.js';
import { chapterDirectory } from '../chapters/chapter-views.js';
import { productionBatchControls } from '../manuscript/manuscript-view.js';
import { batchLabels, nextFormalBatch, validateFormalPlan, formalRhythmWarnings, sendingScope, formalProgress, formalChainLabel } from './formal-production.js';
import { formalDisplayText, internalIdNotice } from './formal-copy.js';
import { preparationResults } from './formal-results.js';
import { startPreparationLabel, nextPreparationLabel } from './project-view.js';
import { durationText, relativeTime, taskView } from '../assistant/task-model.js';

export const isFirstPreparation = p => p.phase === 'setup' && p.planVersion === 0 && p.usedCalls === 0 && !p.pendingPlan && !p.preparation;

const batchRange = batch => batch.start === undefined ? '' : ' · 第 ' + (batch.start + 1) + '–' + batch.end + ' 章';
// 筹备进度与停下的现场：运行中只报任务记录说过的批次和最近活动，停下后报批次、原因与能否继续；不编百分比和剩余时间。
const preparationStatus = (book, task) => {
  const p = book.production, view = taskView(task);
  if (view?.label === formalChainLabel && ['running', 'stale'].includes(view.state))
    return '<p role="status">' + escape(view.phase) + '</p><p>最近活动：<span data-task-clock="' + escape(view.lastAt) + '">' + escape(view.activity) + '</span> · 共 ' + formalProgress(book).total + ' 批，全部跑完自动放行；可随时暂停。</p>';
  const stop = p.preparation;
  if (!stop) return '';
  const next = !stop.kind ? '全部批次已生成：按下面列出的阻塞项补齐后，点「发布并放行」。'
    : p.usedCalls < p.callLimit ? '可以继续：点「继续筹备」从下一批接着跑，已保存的候选不受影响。'
      : '调用上限已用尽，不能继续：提高上限后可重建候选，或按已完成部分手动放行。';
  return '<div class="workflow-feedback"><strong>' + escape('停在第 ' + stop.index + '/' + stop.total + ' 批 · ' + (batchLabels[stop.kind] ?? '收尾') + (stop.kind ? batchRange(stop) : ''))
    + '</strong><p>原因：' + escape(formalDisplayText(book)(stop.reason)) + '</p><p>' + escape('已完成 ' + formalProgress(book).done + ' 批候选已保存。' + next) + '</p></div>';
};

export function preparationOverview(book, ui) {
  const p = book.production, stop = ui.running ? null : p.preparation;
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const { done, total, remaining } = formalProgress(book);
  const complete = !ui.running && !stop && task?.outcome === 'done' && (!remaining || ['ready', 'writing'].includes(p.phase));
  if (!ui.running && !stop && !complete) return '';
  const batch = stop ?? p.attempt?.batch ?? nextFormalBatch(book);
  const index = complete ? total : stop?.index ?? Math.min(done + 1, total);
  const state = complete ? 'done' : stop?.state ?? 'running';
  const status = { done: '✓ 已完成', paused: 'Ⅱ 已暂停', failed: '! 批次失败', blocked: '! 已阻塞' }[state]
    ?? (task?.phase.includes('校验中') ? '校验中' : '等模型返回');
  const samples = (task?.steps ?? []).filter(step => step.status === 'ok' && step.startedAt)
    .map(step => Date.parse(step.at) - Date.parse(step.startedAt)).filter(ms => Number.isFinite(ms) && ms >= 0);
  const eta = samples.length < 2 ? '估算中' : '约 ' + durationText(new Date(0).toISOString(), new Date(samples.reduce((a, b) => a + b, 0) / samples.length * remaining).toISOString());
  const lastAt = stop?.at || task?.lastAt;
  const failures = new Map();
  for (const step of task?.steps ?? []) {
    if (step.status !== 'fail' || !step.detail) continue;
    const label = step.label.replace(/ · 没有完成$/u, '');
    if (!failures.has(label)) failures.set(label, new Set());
    failures.get(label).add(step.detail);
  }
  const copy = formalDisplayText(book);
  const reason = (stop ? '<p>原因：' + escape(copy(stop.reason)) + '</p>' : '')
    + [...failures].map(([label, reasons]) => '<p><strong>' + escape(label) + '</strong>：' + escape(copy([...reasons].join('；'))) + '</p>').join('');
  const position = complete ? '成功完成 ' + total + '/' + total + ' 批' : '第 ' + index + '/' + total + ' 批 · ' + (batchLabels[batch?.kind] ?? '收尾') + (batch?.kind ? batchRange(batch) : '');
  const canResume = stop?.kind && p.usedCalls < p.callLimit;
  return '<section class="formal-overview" aria-label="正式档筹备进度" data-state="' + escape(state) + '">'
    + '<div class="formal-overview-row"><strong role="status">' + escape(status) + '</strong><span>' + escape(position) + '</span>'
    + '<span>调用 ' + p.usedCalls + '/' + p.callLimit + '</span>'
    + (complete ? '<span>总耗时 ' + (durationText(task.startedAt, task.endedAt) || '未记录') + '</span>'
      : !stop ? '<span>预计剩余：' + eta + '</span>' : '')
    + (lastAt ? '<span>最近活动：<time datetime="' + escape(lastAt) + '" data-task-clock="' + escape(lastAt) + '">' + escape(relativeTime(lastAt, Date.now())) + '</time></span>' : '')
    + button('查看详情', 'preparation-details', { style: 'toolbar' })
    + (canResume ? button(stop.state === 'paused' ? '继续筹备' : '重试本批', stop.state === 'paused' ? 'production-chain' : 'production-run', { style: 'toolbar' }) : '')
    + '</div><progress aria-label="已完成筹备批次" max="' + total + '" value="' + (complete ? total : done) + '"></progress>'
    + (reason ? '<details class="formal-overview-failures"><summary>' + (complete ? '筹备记录' : failures.size ? '失败回看 · ' + failures.size + ' 批' : '查看停止原因') + '</summary>' + (complete ? '<p>以下是已处理的历史记录，不影响本次放行。</p>' : '') + reason + '</details>' : '') + '</section>';
}

export function formalView(book, current, ui) {
  const p = book.production, candidate = p.pendingPlan, plan = p.plan;
  const released = ['ready', 'writing'].includes(p.phase), first = isFirstPreparation(p);
  const batch = released ? null : nextFormalBatch(book), errors = released ? [] : validateFormalPlan(book);
  const state = capabilityState(book, null, { activeTask: ui.running, hasBatch: Boolean(batch), budgetSpent: p.usedCalls >= p.callLimit, errors,
    showRestart: candidate && errors.some(e => e.includes('依据已变化') || e.startsWith(internalIdNotice)) });
  const action = (name, label, style = 'toolbar') => {
    const decision = capabilityPolicy(name, state, 'formal');
    return decision.visible ? button(label, name, { style, disabled: !decision.clickable }) : '';
  };
  const display = formalDisplayText(book);
  const copy = value => escape(display(value));
  const warnings = formalRhythmWarnings(candidate ?? plan);
  const rechecks = released ? book.chapters.filter(chapter => chapter.recheck?.length) : [];
  const progress = () => productionBatchControls(book, current) + (rechecks.length ? '<details class="workflow-feedback" open><summary>需重核 · ' + rechecks.length + ' 章</summary><ul>' + rechecks.map(chapter => '<li>' + button(chapter.title, 'write', {value:chapter.id,style:'ghost'}) + '<ul>' + chapter.recheck.map(item => '<li>' + (item.hard ? '阻塞' : '提醒') + ' · ' + escape(item.key) + '：' + escape(item.reason) + '</li>').join('') + '</ul></li>').join('') + '</ul></details>' : '');
  return '<div class="writing-stage formal-stage ' + (ui.directoryOpen ? 'directory-open' : '') + '">' + preparationOverview(book, ui) + '<div class="mobile-directory">' + button('章节目录','directory',{style:'toolbar',pressed:ui.directoryOpen}) + '</div>' + chapterDirectory(book,current,ui.directoryQuery) + '<div class="editor-pane"><article class="paper"><div class="paper-content"><h1>正式档准备度</h1><p>' + escape(book.title) + ' · ' + p.targetCount + ' 章 · ' + p.defaultGoal + ' 字/章</p><p role="status">阶段：' + escape(p.phase) + ' · 已准备 ' + (candidate?.outlines?.length ?? plan?.outlines?.length ?? 0) + '/' + p.targetCount + ' · 计划版本 ' + p.planVersion + '</p>' + (blockPlaceholder(placeholderPlan(candidate) || placeholderPlan(plan)) ? '<p role="status">' + placeholderNotice + ' · 本作品含旧筹备桩内容</p>' : '') + preparationResults(book, ui.resultTab, display) + '</div></article></div><aside class="ai-control" aria-label="AI 控制区"><div class="ai-control-head"><h2>AI 控制区</h2>' + button('AI 助手','dock',{value:'assistant',style:'toolbar'}) + '</div><div class="ai-control-body"><div class="ai-control-scroll"' + (ui.assistantPanel ? ' inert' : '') + '><section class="workflow-card" id="formal-preparation-card" tabindex="-1">' + (released ? progress() : '<h3>准备与放行</h3><p>调用：' + p.usedCalls + '/' + p.callLimit + '</p><p>' + escape(sendingScope) + '</p>' + preparationStatus(book, ui.task) + (batch ? '<p>' + (first ? '点击「' + startPreparationLabel + '」会逐批调用模型，消耗本作的筹备调用次数。' : '') + '「' + nextPreparationLabel + '」只执行当前批：' + escape(batchLabels[batch.kind] + batchRange(batch)) + '。</p>' : '') + action('production-pause', '暂停准备') + action('production-chain', first ? startPreparationLabel : '继续筹备', 'primary') + action('production-run', nextPreparationLabel) + action('production-restart', '按当前资料重建候选') + action('production-release', '发布并放行', 'primary') + '<ul>' + [...errors, ...(p.usedCalls >= p.callLimit && batch ? ['已达调用上限，尚有未完成批次。'] : [])].map(e=>'<li>'+copy(e)+'</li>').join('') + '</ul>') + (warnings.length ? '<details><summary>筹备质量提醒（不阻断） · ' + warnings.length + ' 条</summary><ul>' + warnings.map(w => '<li>' + escape(w) + '</li>').join('') + '</ul></details>' : '') + '</section></div><div class="assistant-region" id="assistant-region"' + (ui.assistantPanel ? '' : ' hidden') + '>' + (ui.assistantPanel ?? '') + '</div></div></aside></div>';
}

import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { escape, button, badge } from '../shared/ui/dom.js';
import { chapterDirectory } from '../chapters/chapter-views.js';
import { productionBatchControls } from '../manuscript/manuscript-view.js';
import { batchLabels, nextFormalBatch, validateFormalPlan, formalRhythmWarnings, sendingScope, formalProgress, formalChainLabel } from './formal-production.js';
import { formalDisplayText, internalIdNotice } from './formal-copy.js';
import { preparationResults } from './formal-results.js';
import { startPreparationLabel, nextPreparationLabel } from './project-view.js';
import { durationText, relativeTime } from '../assistant/task-model.js';

export const isFirstPreparation = p => p.phase === 'setup' && p.planVersion === 0 && p.usedCalls === 0 && !p.pendingPlan && !p.preparation;

const continueLabel = '继续筹备', retryLabel = '重试本批';
const resumeAction = stop => stop?.state === 'failed' ? ['production-run', retryLabel] : ['production-chain', continueLabel];

function preparationCard(book, ui, batch, errors, action, warnings, released) {
  const p = book.production, stop = ui.running || released ? null : p.preparation;
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const { done, total, remaining } = formalProgress(book);
  const current = stop?.kind ? stop : batch;
  const position = current ? '第 ' + (stop?.index ?? done + 1) + '/' + total + ' 批 · ' + batchLabels[current.kind] : '';
  const status = released ? '已放行' : ui.running ? task?.phase?.replace(/ · 第 \d+–\d+ 章(?= · )/u, '') ?? '正在处理筹备' : !batch ? '筹备完成，待放行'
    : isFirstPreparation(p) ? '尚未启动筹备' : stop?.state === 'failed' ? '等待重试' : stop?.state === 'paused' ? '等待继续' : stop?.state === 'blocked' ? '筹备未完成' : position + ' · 待筹备';
  const samples = (task?.steps ?? []).filter(step => step.status === 'ok' && step.startedAt)
    .map(step => Date.parse(step.at) - Date.parse(step.startedAt)).filter(ms => Number.isFinite(ms) && ms >= 0);
  const eta = released || !batch ? '无剩余' : stop?.state === 'failed' ? '' : !ui.running ? '—' : samples.length < 2 ? '估算中'
    : '约 ' + durationText(new Date(0).toISOString(), new Date(samples.reduce((a, b) => a + b, 0) / samples.length * remaining).toISOString());
  const spent = Boolean(batch && p.usedCalls >= p.callLimit && !ui.running);
  const restart = action('production-restart', '按当前资料重建候选');
  const primary = released ? button('前往写作台', 'navigate', { value: 'write', style: 'primary' })
    : ui.running ? action('production-pause', '暂停准备', 'primary')
      : !batch || spent ? action('production-release', '发布并放行', 'primary')
        : action(...(isFirstPreparation(p) ? ['production-chain', startPreparationLabel] : resumeAction(stop)), 'primary');
  const rebuild = restart && !spent;
  const blockers = ui.running || released ? [] : errors.filter(e => !batch || spent || e.includes('依据已变化') || e.startsWith(internalIdNotice));
  const reason = !ui.running && !released && (spent ? '调用上限已用尽，不能继续筹备。' : stop?.state === 'failed' ? stop.reason : '');
  const next = spent ? '请核对已有候选；当前调用额度无法补齐后续批次。' : rebuild ? '请从详情按当前资料重建候选。'
    : blockers.length ? '请在准备度结果核对缺项，修正后再放行。' : '';
  const block = [reason, ...blockers, next].filter(Boolean).join(' ');
  const secondary = ui.running || released ? '' : (stop?.state === 'failed' && !spent ? action('production-chain', continueLabel) : action('production-run', nextPreparationLabel)) + restart;
  return '<h2 id="formal-console-heading">筹备控制台</h2><p class="preparation-state" role="status">' + escape(status) + '</p>'
    + '<p class="preparation-progress">调用：' + p.usedCalls + '/' + p.callLimit + (eta ? ' · 预计剩余：' + eta : '') + (stop?.state === 'failed' ? ' · ' + badge('本批未保存') : '') + '</p>'
    + primary + (block ? '<p class="workflow-feedback preparation-blocker"><strong>阻塞：</strong>' + escape(formalDisplayText(book)(block)) + '</p>' : '')
    + (released ? '' : '<details id="formal-preparation-details"><summary>模型发送范围与筹备方式</summary><p>' + escape(sendingScope) + '</p>'
      + '<p>连续筹备会逐批调用模型；初次筹备全部通过校验后自动放行。' + (batch ? '「' + nextPreparationLabel + '」只执行当前批。' : '') + '</p>'
      + (stop ? '<p>此前已完成 ' + done + '/' + total + ' 批。</p>' : '')
      + (secondary ? '<div class="row-actions">' + secondary + '</div>' : '') + '</details>')
    + (warnings.length ? '<details><summary>筹备质量提醒（不阻断） · ' + warnings.length + ' 条</summary><ul>' + warnings.map(w => '<li>' + escape(w) + '</li>').join('') + '</ul></details>' : '');
}

export function preparationOverview(book, ui) {
  const p = book.production, stop = ui.running ? null : p.preparation;
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const { done, total, remaining } = formalProgress(book);
  const complete = !ui.running && !stop && task?.outcome === 'done' && (!remaining || ['ready', 'writing'].includes(p.phase));
  if (!ui.running && !stop && !complete) return '';
  const state = complete ? 'done' : stop?.state ?? 'running';
  const lastAt = stop?.at || task?.lastAt;
  const failures = new Map();
  for (const step of task?.steps ?? []) {
    if (step.status !== 'fail' || !step.detail || step.detail === stop?.reason) continue;
    const label = step.label.replace(/ · 没有完成$/u, '');
    if (!failures.has(label)) failures.set(label, new Set());
    failures.get(label).add(step.detail);
  }
  const copy = formalDisplayText(book);
  const reason = [...failures].map(([label, reasons]) => '<p><strong>' + escape(label) + '</strong>：' + escape(copy([...reasons].join('；'))) + '</p>').join('');
  const shortcut = stop?.kind && ['paused', 'failed'].includes(stop.state) && p.usedCalls < p.callLimit ? resumeAction(stop) : null;
  const position = stop ? '第 ' + stop.index + '/' + total + ' 批 · ' + (batchLabels[stop.kind] ?? '收尾') + ' · '
    + ({ failed: '批次失败', paused: '已暂停', blocked: '已阻塞' }[state] ?? '已停止')
    : (complete ? '成功完成 ' : '已完成 ') + (complete ? total : done) + '/' + total + ' 批';
  return '<section class="formal-overview" aria-label="正式档筹备进度" data-state="' + escape(state) + '">'
    + '<div class="formal-overview-row"><strong role="status">' + position + '</strong>'
    + (complete ? '<span>总耗时 ' + (durationText(task.startedAt, task.endedAt) || '未记录') + '</span>' : '')
    + (lastAt ? '<span>最近活动：<time datetime="' + escape(lastAt) + '" data-task-clock="' + escape(lastAt) + '">' + escape(relativeTime(lastAt, Date.now())) + '</time></span>' : '')
    + button('查看筹备', 'preparation-details', { style: 'toolbar' })
    + (shortcut ? button(shortcut[1], shortcut[0], { style: 'toolbar' }) : '')
    + '</div>' + (stop ? '' : '<progress aria-label="已完成筹备批次" max="' + total + '" value="' + (complete ? total : done) + '"></progress>')
    + (reason ? '<details class="formal-overview-failures"><summary>' + (complete ? '筹备记录' : '失败回看 · ' + failures.size + ' 批') + '</summary>' + (complete ? '<p>以下是已处理的历史记录，不影响本次放行。</p>' : '') + reason + '</details>' : '') + '</section>';
}

export function formalView(book, current, ui) {
  const p = book.production, candidate = p.pendingPlan, plan = p.plan;
  const released = ['ready', 'writing'].includes(p.phase);
  const batch = released ? null : nextFormalBatch(book), errors = released ? [] : validateFormalPlan(book);
  const state = capabilityState(book, null, { activeTask: ui.running, hasBatch: Boolean(batch), budgetSpent: p.usedCalls >= p.callLimit, errors,
    showRestart: candidate && errors.some(e => e.includes('依据已变化') || e.startsWith(internalIdNotice)) });
  const action = (name, label, style = 'toolbar') => {
    const decision = capabilityPolicy(name, state, 'formal');
    return decision.visible ? button(label, name, { style, disabled: !decision.clickable }) : '';
  };
  const display = formalDisplayText(book);
  const warnings = formalRhythmWarnings(candidate ?? plan);
  const rechecks = released ? book.chapters.filter(chapter => chapter.recheck?.length) : [];
  const writingControls = () => productionBatchControls(book, current) + (rechecks.length ? '<details class="workflow-feedback" open><summary>需重核 · ' + rechecks.length + ' 章</summary><ul>' + rechecks.map(chapter => '<li>' + button(chapter.title, 'write', {value:chapter.id,style:'ghost'}) + '<ul>' + chapter.recheck.map(item => '<li>' + (item.hard ? '阻塞' : '提醒') + ' · ' + escape(item.key) + '：' + escape(item.reason) + '</li>').join('') + '</ul></li>').join('') + '</ul></details>' : '');
  return '<div class="writing-stage formal-stage ' + (ui.directoryOpen ? 'directory-open' : '') + '">' + preparationOverview(book, ui) + '<div class="mobile-directory">' + button('章节目录','directory',{style:'toolbar',pressed:ui.directoryOpen}) + '</div>' + chapterDirectory(book,current,ui.directoryQuery) + '<div class="editor-pane"><article class="paper"><div class="paper-content"><h1>正式档准备度</h1><p>' + escape(book.title) + ' · ' + p.targetCount + ' 章 · ' + p.defaultGoal + ' 字/章</p><p class="formal-plan-summary">' + (plan ? '已发布计划 v' + escape(p.planVersion) : '计划尚未放行') + '</p>' + (blockPlaceholder(placeholderPlan(candidate) || placeholderPlan(plan)) ? '<p role="status">' + placeholderNotice + ' · 本作品含旧筹备桩内容</p>' : '') + preparationResults(book, ui.resultTab, display) + '</div></article></div><aside class="ai-control" aria-label="准备度侧栏"><div class="ai-control-head formal-assistant-entry">' + button('AI 助手','dock',{value:'assistant',style:'toolbar'}) + '</div><div class="ai-control-body"><div class="ai-control-scroll"' + (ui.assistantPanel ? ' inert' : '') + '><section class="workflow-card preparation-card" id="formal-preparation-card" aria-labelledby="formal-console-heading" tabindex="-1">' + preparationCard(book, ui, batch, errors, action, warnings, released) + '</section>' + (released ? '<div class="workflow-card">' + writingControls() + '</div>' : '') + '</div><div class="assistant-region" id="assistant-region"' + (ui.assistantPanel ? '' : ' hidden') + '>' + (ui.assistantPanel ?? '') + '</div></div></aside></div>';
}

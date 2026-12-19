import { icon } from '../shared/ui/icons.js';
import { escape, button } from '../shared/ui/dom.js';
import { relativeTime, elapsedText } from '../assistant/task-model.js';
import { displayState, taskStatusText } from './task-log.js';
import { failureAttempts, diagnosticText, errorProbeText } from '../model-access/failures.js';
import { handoffConflictHtml } from '../shared/ui/handoff-conflict.js';

const clockText = (at) => {
  const time = Date.parse(at);
  return Number.isNaN(time) ? '' : new Date(time).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
};
const clock = (at, now) => '<time data-task-clock="' + escape(at) + '">' + escape(relativeTime(at, now)) + '</time>';

function progressText(task) {
  const progress = task.progress;
  if (!progress) return '';
  const parts = [];
  if (Number.isFinite(progress.batchIndex) && Number.isFinite(progress.batchTotal)) {
    parts.push('第 ' + progress.batchIndex + '/' + progress.batchTotal + ' 批');
    if (Number.isFinite(progress.done)) parts.push('已完成 ' + progress.done + '/' + progress.batchTotal + ' 批');
  } else if (Number.isFinite(progress.total)) parts.push('本批 ' + (progress.done ?? 0) + '/' + progress.total + ' ' + (progress.unit || '章'));
  if (Number.isFinite(progress.callsUsed) && Number.isFinite(progress.callLimit)) parts.push('调用 ' + progress.callsUsed + '/' + progress.callLimit);
  return parts.join(' · ');
}

function actionFor(task, state) {
  if (state === 'running' || state === 'stale') {
    if (['formal-writing', 'formal-prepare'].includes(task.kind)) return button('暂停', 'task-pause', { value: task.id, style: 'toolbar' });
    if (['handoff', 'assistant', 'draft', 'review-ai', 'facts-extract', 'project-ai', 'formal-append'].includes(task.kind)) {
      return button('取消', 'task-cancel', { value: task.id, style: 'ghost subtle' });
    }
    return '';
  }
  const label = task.kind === 'formal-prepare' ? '查看准备进度'
    : task.kind === 'formal-append' ? '查看续篇'
    : task.kind === 'review-generate' ? '查看批注'
    : task.kind === 'review-apply' ? '查看修订'
      : task.kind === 'handoff' ? '查看角色状态'
        : task.kind === 'facts-extract' ? '查看候选' : '查看';
  return button(label, 'task-jump', { value: task.id, style: task.unread ? 'toolbar' : 'ghost subtle' });
}

function failureAttemptList(diagnostic) {
  const attempts = failureAttempts(diagnostic);
  if (!attempts.length) return '';
  return '<ul class="failure-attempts" aria-label="模型尝试">' + attempts.map((attempt) =>
    '<li data-attempt="' + attempt.role + '"><strong>' + escape(attempt.roleLabel) + '</strong>'
    + '<span class="failure-attempt-line">' + escape(attempt.line) + '</span>'
    + '<span class="failure-attempt-code">→ ' + escape(attempt.code) + '</span>'
    + (attempt.message ? '<span class="failure-attempt-reason">' + escape(attempt.message) + '</span>' : '') + '</li>').join('') + '</ul>';
}

function failurePanel(task) {
  const diagnostic = task.error?.diagnostic;
  const code = diagnostic?.code || task.error?.transportHint || task.error?.code || '';
  if (!diagnostic && !code) return '';
  const probe = errorProbeText({ ...task.error, diagnostic });
  return '<div class="failure-meta"><span class="failure-code">错误码：' + escape(code || '未知') + '</span>' +
    button('复制诊断', 'copy-failure-diagnostic', { value: 'task:' + task.id, style: 'ghost' }) + '</div>' +
    (diagnostic?.fallbackNotice ? '<p class="failure-fallback" aria-label="降级提示">' + escape(diagnostic.fallbackNotice) + '</p>' : '') +
    handoffConflictHtml(task.error?.conflict) +
    failureAttemptList(diagnostic) +
    (probe ? '<details class="failure-probe" data-error-probe><summary>真实错误探针</summary><pre>' + escape(probe) + '</pre></details>' : '') +
    (diagnostic ? '<details class="failure-diagnostic"><summary>查看诊断详情</summary><pre>' + escape(diagnosticText(diagnostic)) + '</pre></details>' : '');
}

function taskItem(task, now) {
  const state = displayState(task, now);
  const target = task.chapterLabel || task.projectTitle || '';
  let html = '<article class="task-view" data-task-state="' + escape(state) + '"' + (task.unread ? ' data-unread="true"' : '') + '>' +
    '<div class="task-head"><span class="task-dot" aria-hidden="true"></span><strong>' + escape(task.action) + '</strong>' +
    (target ? '<span class="task-target">' + escape(target) + '</span>' : '') +
    '<span class="task-tail"><span class="task-state">' + escape(taskStatusText[state] || state) + '</span></span></div>';
  if (state === 'running' || state === 'stale') {
    if (task.phase) html += '<p class="task-phase">' + escape(task.phase) + '</p>';
  } else if (state === 'failed') {
    const message = task.error?.message || '这一步没有完成。';
    html += '<ol class="task-steps"><li class="task-step is-fail"><span class="task-step-mark">1</span>' +
      '<span class="task-step-label">这一步没有完成</span><time>' + escape(clockText(task.endedAt || task.lastAt)) + '</time>' +
      '<span class="task-step-detail" title="' + escape(message) + '">' + escape(message) + '</span></li></ol>' + failurePanel(task);
  } else if (state === 'paused' || state === 'interrupted') {
    const message = task.error?.message || task.result?.summary || '';
    if (message) html += '<p class="task-reason is-warn">' + escape(message) + '</p>';
    if (task.error?.diagnostic || (task.error?.code && !['paused', 'cancelled', 'interrupted'].includes(task.error.code))) html += failurePanel(task);
  } else if (task.result?.summary) {
    html += '<p class="task-result">' + escape(task.result.summary) + '</p>';
  }
  const batchStartedAt = task.kind === 'formal-prepare' ? task.progress?.batchStartedAt : '';
  const elapsed = batchStartedAt
    ? '本批已用 <time data-task-elapsed="' + escape(batchStartedAt) + '">' + escape(elapsedText(batchStartedAt, now)) + '</time>'
    : '';
  const left = state === 'running' || state === 'stale'
    ? [progressText(task), elapsed, '最近活动：' + clock(task.lastAt, now)].filter(Boolean).join(' · ')
    : clock(task.endedAt || task.lastAt, now);
  html += '<p class="task-activity"><span class="task-activity-text">' + left + '</span>' +
    '<span class="task-actions">' + actionFor(task, state) + '</span></p>';
  return html + '</article>';
}

export function taskTrigger(tasks, open = false) {
  const running = tasks.filter((task) => task.status === 'running').length;
  const unread = tasks.filter((task) => task.unread && task.status !== 'running');
  const pip = unread.length
    ? '<span class="task-pip' + (unread.some((task) => task.status === 'failed') ? ' is-danger'
      : unread.some((task) => task.status === 'paused' || task.status === 'interrupted') ? ' is-warn' : '') + '"></span>'
    : '';
  return '<button class="task-trigger' + (running ? ' is-active' : '') + '" type="button" data-action="task-center" aria-label="任务" title="任务"' +
    (running ? ' data-tone="active"' : '') + (open ? ' aria-pressed="true"' : '') + '>' + icon('task') +
    (running ? '<span class="task-count">' + running + '</span>' : pip) + '</button>';
}

export function taskPanel(tasks, now = Date.now()) {
  const running = tasks.filter((task) => task.status === 'running');
  const waiting = tasks.filter((task) => task.status === 'waiting');
  const recent = tasks.filter((task) => !['running', 'waiting'].includes(task.status)).slice(0, 20);
  const group = (title, list) => list.length
    ? '<section class="task-group"><h3 class="task-group-title">' + title + ' <small>' + list.length + '</small></h3>' +
      list.map((task) => taskItem(task, now)).join('') + '</section>'
    : '';
  const body = running.length || waiting.length || recent.length
    ? group('进行中', running) + group('等你处理', waiting) + group('最近', recent)
    : '<p class="empty">还没有任务。发起正文生成、重新提取事实或审阅修订后，会在这里显示进度与结果。</p>';
  return '<aside class="task-panel" id="task-panel" aria-label="任务">' +
    '<header class="dock-bar"><h2>' + icon('task') + '<span>任务</span></h2><div class="dock-actions">' +
    button('', 'close-task-panel', { graphic: 'close', style: 'icon-button', title: '关闭面板' }) + '</div></header>' +
    '<div class="task-scroll">' + body + '</div></aside>';
}

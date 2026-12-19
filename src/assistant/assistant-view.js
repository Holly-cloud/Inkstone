import { icon } from '../shared/ui/icons.js';
import { escape, fmt, button } from '../shared/ui/dom.js';
import { chapterLabel } from '../chapters/chapter-model.js';
import { toHistory } from './session-model.js';
import { taskView, taskLimits } from './task-model.js';

function artifactCard(artifact, index, canApply) {
  const apply = canApply && artifact.apply ? button('用', 'apply-artifact', { value: index, style: 'primary', title: '确认使用：' + artifact.title }) : '';
  return '<section class="assistant-artifact"><strong>' + escape(artifact.title) + '</strong><span>' + escape(artifact.type + ' · ' + artifact.summary) + '</span><span class="artifact-actions">' + button('查看', 'view-artifact', { value: index, style: 'toolbar', title: '查看 ' + artifact.title }) + apply + '</span></section>';
}

export function artifactText(text) {
  return '<p class="proposal-text">' + escape(text) + '</p>';
}

export function planArtifact(book, proposal) {
  const bootstrap = proposal.kind === 'bootstrap';
  const value = (change, key) => escape((change.action === 'payoff' ? chapterLabel(book, change[key]) : change[key]) || '（空白）');
  const details = bootstrap
    ? artifactText(proposal.premise) + proposal.chapters.map((item, index) => '<section class="review-item"><strong>第 ' + (index + 1) + ' 章 · ' + escape(item.title) + '</strong>' + artifactText(item.beat) + '<p>目标 ' + fmt(item.goal) + ' 字</p></section>').join('')
      + proposal.entries.map(item => '<section class="review-item"><strong>' + escape([item.group, item.name, item.label].filter(Boolean).join(' · ')) + '</strong>' + artifactText(item.description) + '</section>').join('')
    : proposal.changes.map(change => '<section class="review-item"><strong>' + escape(change.label) + '</strong><dl class="proposal-diff"><dt>原文</dt><dd>' + value(change, 'before') + '</dd><dt>改为</dt><dd>' + value(change, 'after') + '</dd></dl></section>').join('');
  return {
    title: bootstrap ? '新书起步方案' : proposal.changes.length === 1 ? proposal.changes[0].label : '作品变更方案',
    type: bootstrap ? '起步方案' : '作品变更',
    summary: bootstrap ? proposal.chapters.length + ' 章 · ' + proposal.entries.length + ' 条资料' : proposal.changes.length + ' 项变更',
    contents: '<p>影响范围：' + escape(book.title) + (bootstrap ? '（新建每章写作安排与资料）' : '（以下所列项目）') + '。不改正文。</p>' + details,
  };
}

// 任务视图：当前在做什么、第几步、最近一次活动，以及这次任务的步骤序列；结束后不清空，留到下一次任务或新会话。
const taskStateText = { running: '仍在进行', stale: '没有新动静', done: '已完成', failed: '未完成', cancelled: '已取消' };
const clockText = (at) => {
  const time = Date.parse(at);
  return Number.isNaN(time) ? '' : new Date(time).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
};

function taskPanel(currentSession) {
  const view = taskView(currentSession.task, Date.now());
  if (!view) return '';
  const stateText = taskStateText[view.state] ?? taskStateText.running;
  const tone = view.state === 'stale' ? ' is-stale' : '';
  const running = view.state === 'running' || view.state === 'stale';
  const label = (index, limit) => `${running ? '第' : '走到第'} ${index}${limit ? ' / ' + limit : ''} 步`;
  const index = view.step ? label(view.step.index, view.step.limit) : '';
  const activity = running
    ? `最近活动：<span data-task-clock="${escape(view.lastAt)}">${escape(view.activity)}</span><span class="task-hint"> · 可能在等模型返回，也可能已经卡住；可以取消请求重试。</span>`
    : `结束${view.duration ? '，用时 ' + escape(view.duration) : ''}`;
  const steps = view.steps.length ? '<ol class="task-steps">' + view.steps.map((item, order) => `<li class="task-step${item.status === 'fail' ? ' is-fail' : ''}"><span class="task-step-mark">${order + 1}</span><span class="task-step-label" title="${escape(item.label)}">${escape(item.label)}</span><time>${escape(clockText(item.at))}</time>${item.detail ? `<span class="task-step-detail" title="${escape(item.detail)}">${escape(item.detail)}</span>` : ''}</li>`).join('') + '</ol>' : '';
  const clock = running ? ` data-task-stale-after="${taskLimits.staleMs}" data-task-last-at="${Date.parse(view.lastAt)}"` : '';
  return `<section class="task-view${tone}" id="assistant-task" data-task-state="${view.state}"${clock} aria-label="这次任务的进度"><div class="task-head"><span class="task-dot" aria-hidden="true"></span><strong>${escape(view.label)}</strong>${index ? `<span class="task-index">${escape(index)}</span>` : ''}<span class="task-tail"><span class="task-state" data-task-state-label>${escape(stateText)}</span></span></div>${running ? `<p class="task-phase" role="status">${escape(view.phase)}</p>` : ''}<p class="task-activity"><span class="task-activity-text">${activity}</span>${running ? button('取消请求', 'cancel-ai', { style: 'ghost' }) : ''}</p>${steps}</section>`;
}

export function assistantDock(book, currentSession, desktop, modelConnection, { onHome } = {}) {
  // 总状态点名缺密钥的线路：一条线路能用不等于另一条能用，笼统说「已配置」会让作者到调用时才发现。
  const missing = modelConnection.source === 'local' ? modelConnection.missingLines ?? [] : [];
  const missingText = missing.map((item) => (item.mode === 'invalid' ? `${item.name}密钥解不开` : `${item.name}缺密钥`)).join('、');
  const configured = modelConnection.mode === 'live'
    ? modelConnection.source === 'cloud'
      ? `云端 · ${modelConnection.account?.username ?? '匿名设备'}`
      : modelConnection.cloud ? '本机线路 · 云端未连接' : desktop ? `已配置 · ${missingText || '四条任务线路'}` : `已配置 · ${modelConnection.model}`
    : null;
  const connection = configured ?? (modelConnection.mode === 'loading' ? '正在检查模型设置' : '模型设置里没有可用模型，无法生成');
  return `<div class="assistant-scroll" id="assistant-scroll"><div class="dock-intro"><span class="assistant-symbol">${icon('sparkle')}</span><p class="eyebrow model-status">${escape(connection)}</p><h3>你的写作助手</h3><p>${modelConnection.mode === 'live' ? '执行 AI 任务时，所需的作品片段会发送给配置的模型服务。所有写入都由你确认。' : '你仍可查看章节资料。'}</p>${!configured && desktop ? button('模型设置', 'model-settings', { style: 'toolbar' }) : ''}</div>
    ${currentSession.messages.length ? `<div class="assistant-session"><span>已带入最近 ${toHistory(currentSession.messages).turns.length} 轮</span>${button('新会话', 'new-assistant-session', { style: 'ghost' })}</div><div class="messages" aria-live="polite">${currentSession.messages.map(({ role, text, artifact }, index) => `<div class="message ${role}">${escape(text)}${artifact ? artifactCard(artifact, index, !onHome) : ''}</div>`).join('')}</div>` : `<div class="suggestions">${button('查看章节资料', 'chapter-context', { graphic: 'arrow', style: 'suggestion' })}${configured && !book.production ? button('预览本章续写', 'preview-continuation', { graphic: 'arrow', style: 'suggestion' }) : ''}</div>`}
    ${taskPanel(currentSession)}</div>
    <form class="composer" id="composer"><label class="sr-only" for="assistant-input">给助手的指令</label><textarea rows="2" id="assistant-input" name="prompt" placeholder="给助手一个指令…" required>${escape(currentSession.draft)}</textarea>${button('', '', { graphic: 'send', title: '发送指令', style: 'primary icon-button', type: 'submit' })}</form>${onHome ? `<p class="assistant-home-note">发送指令时会返回《${escape(book.title)}》。</p>` : ''}`;
}

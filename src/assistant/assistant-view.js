import { icon } from '../shared/ui/icons.js';
import { escape, fmt, badge, button } from '../shared/ui/dom.js';
import { chapterLabel } from '../chapters/chapter-model.js';
import { toHistory } from './session-model.js';

function proposalCard(book, proposal) {
  if (!proposal) return '';
  const current = book.chapters.find((item) => item.id === proposal.chapterId);
  const thread = book.threads.find((item) => item.id === proposal.threadId);
  const title = { draft: `${current?.body.trim() ? '续写' : '初稿'} · ${current?.title ?? ''}`, thread: `调整伏笔 · ${thread?.title ?? ''}`, batch: '作品变更', bootstrap: '新书起步方案' }[proposal.kind];
  let details;
  if (proposal.kind === 'draft') details = `<p class="proposal-text">${escape(proposal.after)}</p>`;
  if (proposal.kind === 'thread') details = `<dl class="proposal-diff"><dt>原计划</dt><dd>${escape(chapterLabel(book, proposal.before))}</dd><dt>改为</dt><dd>${escape(chapterLabel(book, proposal.after))}</dd></dl><p class="proposal-note">更新回收计划；不会改写已有章节。</p>`;
  if (proposal.kind === 'batch') details = proposal.changes.map((change) => {
    const value = (text) => escape((change.action === 'payoff' ? chapterLabel(book, text) : text) || '（空白）');
    return `<details class="review-item" open><summary>${escape(change.label)}</summary><dl class="proposal-diff"><dt>原文</dt><dd>${value(change.before)}</dd><dt>改为</dt><dd>${value(change.after)}</dd></dl></details>`;
  }).join('');
  if (proposal.kind === 'bootstrap') details = `<p class="proposal-text">${escape(proposal.premise)}</p>${proposal.chapters.map((item, index) => `<details class="review-item" open><summary>第 ${index + 1} 章 · ${escape(item.title)}</summary><p>${escape(item.beat)}</p><p>目标 ${fmt(item.goal)} 字</p></details>`).join('')}${proposal.entries.map((item) => `<details class="review-item"><summary>${escape(item.group)} · ${escape(item.name)}</summary><p>${escape(item.description)}</p></details>`).join('')}<p class="proposal-note">仅创建大纲和设定，不自动写入正文。</p>`;
  return `<section class="proposal"><div class="proposal-head">${badge('待审阅', 'chapter-state')}<strong>${escape(title)}</strong></div>
    ${details}
    <div class="proposal-actions">${button('舍弃', 'discard', { style: 'ghost' })}${button('采纳修改', 'apply', { graphic: 'check', style: 'primary' })}</div></section>`;
}

export function assistantDock(book, currentSession, desktop, modelConnection) {
  const configured = modelConnection.mode === 'live'
    ? modelConnection.source === 'cloud'
      ? `云端 · ${modelConnection.account?.username ?? '匿名设备'}`
      : modelConnection.cloud ? '本机线路 · 云端未连接' : desktop ? '已配置 · 三条任务线路' : `已配置 · ${modelConnection.model}`
    : null;
  const connection = configured ?? { demo: '本地演示 · 未配置模型', invalid: '模型配置有误', unavailable: '模型服务状态不可用', loading: '正在检查模型设置' }[modelConnection.mode];
  return `<div class="assistant-scroll" id="assistant-scroll"><div class="dock-intro"><span class="assistant-symbol">${icon('sparkle')}</span><p class="eyebrow model-status">${escape(connection)}</p><h3>你的写作助手</h3><p>${modelConnection.mode === 'live' ? '执行 AI 任务时，所需的作品片段会发送给配置的模型服务。所有写入都由你确认。' : '未配置模型时可体验示例续写、章节资料与伏笔回收流程。'}</p></div>
    ${currentSession.messages.length ? `<div class="assistant-session"><span>已带入最近 ${toHistory(currentSession.messages).turns.length} 轮</span>${button('新会话', 'new-assistant-session', { style: 'ghost' })}</div><div class="messages" aria-live="polite">${currentSession.messages.map(({ role, text }) => `<p class="message ${role}">${escape(text)}</p>`).join('')}</div>` : `<div class="suggestions">${button('本章会参考哪些资料？', 'prompt', { value: '本章资料', graphic: 'arrow', style: 'suggestion' })}${button('预览本章续写', 'continue', { graphic: 'arrow', style: 'suggestion' })}${book.id === 'fog' ? button('把三号栈桥伏笔移到第 4 章回收', 'prompt', { value: '把三号栈桥伏笔移到第 4 章回收', graphic: 'arrow', style: 'suggestion' }) : ''}</div>`}
    ${currentSession.job ? `<div class="job-row" role="status"><span>正在${escape(currentSession.job.label)}…</span>${button('取消请求', 'cancel-ai', { style: 'ghost' })}</div>` : ''}${proposalCard(book, currentSession.proposal)}</div>
    <form class="composer" id="composer"><label class="sr-only" for="assistant-input">给助手的指令</label><textarea rows="2" id="assistant-input" name="prompt" placeholder="给助手一个指令…" required>${escape(currentSession.draft)}</textarea>${button('', '', { graphic: 'send', title: '发送指令', style: 'primary icon-button', type: 'submit' })}</form>`;
}

import { capabilityPolicy, capabilityState, handoffStale } from '../workspace/capability-policy.js';
import { relativeTime } from '../assistant/task-model.js';
import { blockPlaceholder, placeholderBody, placeholderNotice, placeholderPlan } from '../project/legacy-placeholder.js';
import { icon } from '../shared/ui/icons.js';
import { escape, fmt, pad, badge, button } from '../shared/ui/dom.js';
import { page } from '../shared/ui/pages.js';
import { chapterContext } from './chapter-context.js';
import { chapterLabel, chapterNumber, chapterStatus, countWords } from '../chapters/chapter-model.js';
import { chapterDirectory, formalChapterStatus } from '../chapters/chapter-views.js';
import { isFormal } from '../project/formal-production.js';
import { resolveMaterialUsage } from '../project/material.js';
import { formalCopyErrors } from '../project/formal-copy.js';
import { writingHandoffConflict, adoptedHandoffs } from '../project/formal-writing.js';
import { handoffConflictHtml, adoptedHandoffHtml } from '../shared/ui/handoff-conflict.js';
import { validateAppendPlan } from '../project/formal-append.js';
import { reviewPaper, reviewProposals } from '../review/review-view.js';
import { revertCheck } from './change-log.js';
import { techniqueUsage } from '../techniques/model.mjs';
import { techniquesUsedLine, originalityPanel } from '../techniques/technique-view.js';

export function lockedManuscript(book, current, { directoryOpen, directoryQuery }) {
  return `<div class="writing-stage locked-manuscript ${directoryOpen ? 'directory-open' : ''}">
    <div class="mobile-directory">${button('章节目录', 'directory', { graphic: 'files', style: 'toolbar', pressed: directoryOpen })}</div>
    ${chapterDirectory(book, current, directoryQuery)}
    <section class="editor-pane prep-locked"><h1>正文</h1>${current ? '<h2>' + escape(current.title) + '</h2>' : ''}<p>写作准备尚未完成或正在更新，完成后即可生成正文。</p>${button('前往写作准备', 'wb-secondary', { value: 'prep', style: 'console-main' })}</section>
  </div>`;
}

export function editor(book, current, { directoryOpen, directoryQuery, editingChapter, reviewMode, reviewState, reviewUi, dock, state, review, proposals, reviewPanel, trialRunning, handoff, busy, workbench = false }) {
  if (!current) return page(button('新建章节', 'add-chapter', { graphic: 'plus', style: 'primary' }));
  const context = chapterContext(book, current);
  const active = chapterNumber(book, current.id);
  const formal = isFormal(book);
  const importedCount = book.chapters.filter((chapter) => chapter.imported?.locked === true).length;
  const materialUsage = book.material?.kind === 'manuscript' ? resolveMaterialUsage(book.material, formal) : '';
  const freeImportBanner = !formal && materialUsage === 'continuation' && book.chapters.length > 0;
  const formalImportBanner = formal && materialUsage === 'continuation' && importedCount > 0;
  const isEditing = !formal && editingChapter === current.id && !trialRunning;
  const staleHandoff = handoffStale(capabilityState(book, current));
  const activeHandoff = handoff && handoff.chapterId === current.id ? handoff : null;
  return `<div class="writing-stage ${directoryOpen ? 'directory-open' : ''}${reviewPanel ? ' has-review-dock' : ''}${formal ? ' formal-manuscript' : ''}">
    <div class="mobile-directory">${button('章节目录', 'directory', { graphic: 'files', style: 'toolbar', pressed: directoryOpen })}<span>第 ${pad(active)} 章 / ${pad(book.chapters.length)} 章</span></div>
    ${chapterDirectory(book, current, directoryQuery)}
    <div class="editor-pane" data-chapter="${escape(current.id)}">
      ${freeImportBanner ? `<div class="material-import-banner" role="group" aria-label="已导入已有正文"><span>已从作品素材导入 ${book.chapters.length} 章已有正文，后续从正文之后续写</span>${button('继续本章', 'continue', { style: 'toolbar' })}${button('新建下一章', 'add-chapter', { style: 'toolbar' })}</div>` : ''}
      ${formalImportBanner ? `<div class="material-import-banner" role="status"><span>已导入作品素材中的已有正文前 ${importedCount} 章（受保护，AI 不会重写）；后续从第 ${importedCount + 1} 章续写。</span></div>` : ''}
      <article class="paper${reviewMode ? ' is-review' : ''}" aria-labelledby="chapter-heading">
      <div class="paper-toolbar"><div class="paper-label">${icon(reviewMode ? 'check' : 'pen')}<span>${reviewMode ? '审阅' : '当前手稿'}</span></div>
        <div class="paper-tools">${button('章节资料', 'dock', { value: 'context', graphic: 'book', style: 'ghost labeled-tool context-button', title: '章节资料', pressed: dock === 'context' })}${workbench || !capabilityPolicy('review-toggle', capabilityState(book, current), 'manuscript').visible ? '' : button('我要修改', 'review-toggle', { graphic: 'pen', style: 'ghost labeled-tool review-button', title: reviewMode ? '回到手稿' : '对正文提出修改意见或批注', pressed: reviewMode })}${formal ? (current.previousBody ? button('查看旧稿', 'previous-body', { style: 'ghost labeled-tool' }) : '') : button('', 'history', { graphic: 'history', style: 'icon-button', title: '版本历史' })}</div>
      </div>
      <div class="paper-content">
        <div class="chapter-kicker"><span>第 ${pad(active)} 章</span>${badge(formal ? formalChapterStatus(book, current) : chapterStatus(current), 'chapter-state')}${formal && current.imported?.locked ? '<span class="badge imported-badge" title="作者导入的已有正文，受保护">作者导入 · 受保护</span>' : ''}</div>
        <h1 id="chapter-heading" tabindex="-1">${escape(current.title)}</h1>
        ${!capabilityPolicy('edit-chapter', capabilityState(book), 'manuscript').visible ? '' : `<div class="manuscript-tools">${button('章节设置', 'edit-chapter', { value: current.id, style: 'ghost subtle' })}${reviewMode ? '' : button(isEditing ? '结束微调' : '手动微调', 'manual-edit', { graphic: 'pen', style: 'ghost subtle' })}</div>`}
        ${blockPlaceholder(placeholderBody(current.body) || placeholderPlan({ outlines: [current] })) ? '<p role="status">' + placeholderNotice + '</p>' : ''}
        ${activeHandoff ? `<div class="review-notice is-running" role="status"><span class="task-dot" aria-hidden="true"></span><span>正在重新提取事实与角色状态…</span><span class="notice-meta">最近活动：<time data-task-clock="${escape(activeHandoff.lastAt)}">${escape(relativeTime(activeHandoff.lastAt, Date.now()))}</time></span><span class="review-notice-actions">${button('取消', 'task-cancel', { value: activeHandoff.taskId, style: 'ghost subtle' })}</span></div>` : staleHandoff ? `<div class="review-notice" role="status">事实与角色状态未更新；过期结果不会用于后续起稿。 ${button('重新提取事实与角色状态', 'review-reextract', { value: current.id, style: 'toolbar', disabled: busy || !capabilityPolicy('production-handoff', capabilityState(book, current), 'formal').clickable })}` + '</div>' : ''}
        <div class="paper-rule"></div>
        ${formal && current.imported?.locked ? `<div class="review-notice imported-chapter-notice" role="status">本章是新建作品时导入的已有正文（前 ${importedCount} 章），受保护，AI 不会重写；可手动编辑正文或重新提取事实。</div>` : ''}
        ${reviewMode ? reviewPaper(reviewState, reviewUi) : `<label for="manuscript" class="sr-only">章节正文</label><textarea id="manuscript" class="manuscript" placeholder="${formal ? '本章还没有正文。' : '还没有正文。先生成 AI 初稿，或选择手动微调。'}" spellcheck="false"${isEditing ? '' : ' readonly'}>
${escape(current.body)}</textarea>`}
      </div>
      <div class="paper-foot"><button class="context-link" data-action="dock" data-value="context">${icon('link')}<span>引用 ${context.references.length} 条资料、${context.threads.length} 条伏笔</span></button></div>
      </article>
    </div>
    <aside class="ai-control writing-control" aria-label="写作控制台">
      <div class="ai-control-head"><h2>章节操作</h2>${workbench ? button('', 'wb-console-close', { graphic: 'close', style: 'icon-button', title: '关闭章节操作' }) : ''}</div>
      <div class="ai-control-body"><div class="ai-control-scroll">${writingWorkflow(book, current, { state, review, proposals, reviewUi, trialRunning, handoff: activeHandoff, busy })}${formal ? '' : changeLogCard(current)}</div></div>
    </aside>
    ${reviewPanel ?? ''}
  </div>`;
}

const changeOps = { adopt: '采纳', rewrite: '重写整章', revert: '撤回' };
const changeClock = (at) => { const date = new Date(at); return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; };

// 一条 AI 改动记录的一行：做了什么、何时、当时第几版；撤回过的原记录留在这里，不删行。
export const changeLine = (row) => [changeOps[row.op] ?? row.op, changeClock(row.at),
  ...(row.label ? [row.label] : []), '当时正文 v' + row.chapterVersion, ...(row.revertedBy ? ['已被撤回'] : [])].join(' · ');

export function changeLogCard(current) {
  return `<details class="change-log" id="change-log" data-chapter="${escape(current.id)}"><summary>AI 改动 · 最近 20 条</summary><div id="change-log-body"><p class="empty">展开后读取本机记录。</p></div></details>`;
}

// 撤回能不能点与点下去做什么，用同一个判据；按钮只反映判据，不另存状态。
export function changeLogBody(rows, current) {
  const check = revertCheck(current, rows);
  const reason = { protected: '本章已完成，不自动撤回 AI 改动。', none: '本章还没有 AI 改动可以撤回。', reverted: '最近一次 AI 改动已经撤回过了。', stale: '正文在此之后被改过，撤回会覆盖这些修改，所以不撤。' }[check.status];
  const available = check.status === 'ok';
  const list = rows.length
    ? `<ol class="change-log-list">${rows.map((row) => `<li>${escape(changeLine(row))}</li>`).join('')}</ol>`
    : '<p class="empty">本章还没有改动记录。</p>';
  return `${list}<div class="row-actions">${button('撤回最近一次 AI 改动', 'revert-change', { style: 'toolbar', disabled: !available })}</div>${reason ? `<p class="change-log-hint">${escape(reason)}</p>` : ''}`;
}

const canStart = chapter => chapter && !chapter.body.trim() && chapter.state !== '已完成';

function productionButton(state, name, label, value, style = 'toolbar', forceDisabled = false) {
  const action = 'production-' + name;
  const decision = capabilityPolicy(action, state, 'formal');
  return decision.visible ? button(label, action, { value, style, disabled: forceDisabled || !decision.clickable }) : '';
}

function consoleHelp(label, html) {
  return `<details class="console-help"><summary aria-label="${label}">?</summary><div>${html}</div></details>`;
}

function formalWorkflow(book, current, feedback, flags = {}) {
  const { planVersion, writingBatch: batch, append } = book.production;
  const busy = Boolean(flags.busy);
  const handoff = flags.handoff || null;
  const conflict = batch?.state === 'paused' && batch.chapterIds?.[batch.cursor] === current.id ? writingHandoffConflict(book, current, batch) : null;
  const adopted = adoptedHandoffs(book, current);
  const state = capabilityState(book, current, { canStart: canStart(current), canStartAny: book.chapters.some(canStart), activeTask: busy, handoffConflict: conflict });
  const action = (label, name, style = 'console-action', value = current.id, forceDisabled = false) => productionButton(state, name, label, value, style, forceDisabled);
  const running = batch?.state === 'running';
  const status = state.generatingChapter ? '生成中' : state.finalized ? '已完成' : state.hasBody ? '写作中' : '未生成';
  const primary = running ? action('暂停正文生成', 'write-pause', 'console-main', book.id)
    : state.finalized ? ''
    : state.resumable && !state.budgetSpent ? action('继续正文生成', 'resume', 'console-main', book.id)
    : action('生成本章', 'single', 'console-main');
  const group = (items, className, label) => {
    const row = items.filter(Boolean).join('');
    return row ? `<div class="${className}" role="group" aria-label="${label}">${row}</div>` : '';
  };
  const checks = current.recheck ?? [];
  const hardChecks = checks.filter(item => item.hard);
  const softChecks = checks.filter(item => !item.hard);
  const tail = append ? book.chapters.find(chapter => chapter.id === append.baseTailId) : book.chapters.at(-1);
  const continuation = append || tail?.state === '已完成';
  const appendState = capabilityState(book, null, { errors: append?.status === 'review' ? validateAppendPlan(book) : [] });
  const appendAction = (label, name) => productionButton(appendState, name, label, book.id, 'console-action');
  const copyErrors = formalCopyErrors(append);
  const techniqueCount = techniqueUsage(book, current).length;
  const techHint = !state.finalized && techniqueCount ? `<p class="console-meta" role="status" data-techniques-hint>将带入 ${techniqueCount} 条吸引读者的写法（不含范本原文、短引与不想保留的内容）。</p>` : '';
  return `<div class="writing-console">
    <section class="console-layer" aria-label="本章">
      <div class="console-row"><span class="console-meta">本章</span><span class="console-meta console-status" role="status">${status}</span>${consoleHelp('本章操作说明', '<p>生成完成后会先做必要校验，通过就自动把结果写为最新正文，旧正文保存在版本历史；校验不通过按本次生成失败处理并保留旧正文。应用后会自动提取事实与角色状态，失败时可点「重新提取事实」。已完成章节可直接编辑正文，也可用「重写本章」生成并自动替换，旧正文保存在版本历史。</p>')}</div>
      <h3>${escape(chapterLabel(book, current.id))}</h3>
      <p class="console-meta"><span class="console-num">${fmt(countWords(current.body))} / ${fmt(current.goal)}</span> 字</p>
      <div class="console-primary">${primary}</div>
      ${techHint}
      ${state.importedBlocked ? `<p class="console-meta console-error" role="status" data-imported-blocked>已导入前 ${state.importedCount} 章的事实与交接尚未就绪：请先完成提取并处理需核对项，再从第 ${state.importedCount + 1} 章续写。</p>` : ''}
      ${techniquesUsedLine(current.techniquesUsed, book)}${current.originality?.revision === current.version ? originalityPanel(current.originality) : ''}
      ${group([action('编辑正文', 'body'), action('重写本章', 'rewrite'), action('重新提取事实', 'handoff')], 'console-actions console-chapter-actions', '本章操作')}
      ${group([action('从本章起连续生成', 'range', 'console-action console-batch'), action('生成全部未生成章', 'all', 'console-action console-batch', book.id)], 'console-actions console-range', '批量生成')}
      ${batch && (running || state.resumable) ? `<p class="console-meta" role="status">${running ? (state.generatingChapter ? '本批生成中' : '其他章节生成中') : batch.state === 'paused' ? '本批已暂停' : batch.state === 'interrupted' ? '本批已中断' : '本批已停止'} · 已保存 <span class="console-num">${escape(batch.cursor)}/${batch.chapterIds.length}</span> 章 · 调用 <span class="console-num">${escape(batch.usedCalls)}/${escape(batch.callLimit)}</span></p>` : ''}
      ${conflict ? handoffConflictHtml(conflict, { actions: [conflict.canAdopt ? action('采信正文实际', 'handoff-adopt', 'console-main') : '', conflict.sourceChapterId ? button('去上一章处理', 'write', { value: conflict.sourceChapterId, style: 'console-action' }) : ''].filter(Boolean).join('') }) : batch?.reason ? `<p class="${batch.state === 'done' || (batch.state === 'paused' && (!batch.failureCode || batch.failureCode === 'cancelled')) ? 'console-meta' : 'console-error'}" role="status">${escape(batch.reason)}</p>` : ''}
      ${!conflict && adopted.length ? adoptedHandoffHtml(adopted) : ''}
      ${handoff ? `<div class="console-job" role="status"><span class="task-dot" aria-hidden="true"></span><span class="console-job-copy"><span>正在重新提取事实与角色状态…</span><span class="console-job-meta">最近活动：<time data-task-clock="${escape(handoff.lastAt)}">${escape(relativeTime(handoff.lastAt, Date.now()))}</time></span></span>${button('取消', 'task-cancel', { value: handoff.taskId, style: 'ghost subtle' })}</div>` : handoffStale(state) ? '<p class="console-meta" role="status">事实与角色状态未更新；过期结果不会用于后续起稿。</p>' : ''}
      ${hardChecks.length ? `<div class="console-row console-checks"><p class="console-error" role="status">需重核，处理后后续章节才能继续使用本章。已保存的正文不变。</p>${consoleHelp('重核详情', '<ul>' + hardChecks.map(item => '<li>阻塞 · ' + escape(item.key) + (item.chapterId ? ' · ' + escape(chapterLabel(book, item.chapterId)) : '') + '：' + escape(item.reason) + '</li>').join('') + '</ul>')}</div>` : ''}
      ${softChecks.length ? `<details class="console-checks console-soft"><summary>提醒 ${softChecks.length} 条 · 仅作提示${current.state === '已完成' ? '（本章已完成）' : ''}</summary><ul>${softChecks.map(item => `<li><span>${escape(item.reason)}</span> ${button('确认已知悉', 'recheck-ack', { value: JSON.stringify([item.key, item.chapterId ?? current.id]), style: 'ghost subtle' })}</li>`).join('')}</ul></details>` : ''}
      ${feedback ? `<p class="console-meta" role="status">${escape(feedback)}</p>` : ''}
    </section>
    <section class="console-layer console-book" aria-label="全书">全书 <span class="console-num">${book.chapters.filter(chapter => chapter.body.trim()).length}/${book.chapters.length}</span> 章</section>
    <section class="console-layer console-continuation" aria-label="续篇">
      ${continuation ? `<details id="writing-continuation"><summary><span>续篇</span><small>${append ? '有尚未应用的追加' : '可追加章节'}</small></summary>
        <div class="console-row"><p>追加章节 · 续篇段</p>${consoleHelp('续篇说明', '<p>追加 1 章只需一条每章写作安排；从 20 章起先准备续篇段。只扩大目标，旧正文与 ID 不变；生成完成后自动应用新的写作计划。</p>')}</div>
        <p class="console-meta">尾章：${escape(chapterLabel(book, tail?.id))} · 已完成</p>
        ${append ? `<p class="console-meta">已追加 <span class="console-num">${append.requestedCount}</span> 章 · 每章写作安排 <span class="console-num">${append.outlines.length}/${append.requestedCount}</span></p>` : ''}
        ${tail?.recheck?.some(item => item.hard) ? '<p class="console-error" role="status">尾章需重核。已保存的正文不变。</p>' : ''}
        ${copyErrors.length ? `<p class="console-error" role="status">${escape(copyErrors[0])} 已应用的写作计划与正文不变。</p>` : ''}
        ${group([appendAction('取消追加', 'append-cancel'), appendAction('追加章节', 'append')], 'console-actions console-append-actions', '续篇操作')}
      </details>` : '<div class="console-row"><span>续篇</span><small>尾章完成后可用</small></div>'}
    </section>
  </div>`;
}

export function writingWorkflow(book, current, { state, review, proposals, reviewUi, trialRunning, handoff, busy }) {
  if (isFormal(book)) return formalWorkflow(book, current, state.chapterFeedback.get(current.id), { handoff, busy }) + reviewProposals(proposals, reviewUi);
  const usage = techniqueUsage(book, current);
  const techHint = usage.length ? '<p class="workflow-feedback" role="status">将带入 ' + usage.length + ' 条吸引读者的写法（不含范本原文与短引）。</p>' : '';
  const job = state.job?.targetId === current.id ? state.job : null;
  const feedback = state.chapterFeedback.get(current.id);
  const trial = book.production?.mode === 'trial20' ? book.production : null;
  const hasBody = Boolean(current.body.trim());
  return `<section class="workflow-card" aria-label="章节工作流">
    ${trial ? `<div class="workflow-heading" role="status"><div><h3>开发试用档 · 已生成 ${trial.next}/${trial.targetCount}</h3><p>${trialRunning ? '正在逐章生成' : trial.next === trial.targetCount ? '已生成完毕' : trial.sessionState === 'blocked' ? '生成失败，已停在检查点' : '生成已停止，可从检查点继续'}</p></div></div>${trialRunning ? button('取消生成', 'trial-cancel', { style: 'toolbar' }) : trial.next < trial.targetCount ? button('继续生成', 'trial-resume', { style: 'primary' }) : ''}` : ''}
    <div class="workflow-heading"><div><h3>${current.state === '已完成' ? '本章已完成' : hasBody ? '让 AI 继续写这一章' : '让 AI 起草这一章'}</h3><p>${current.beat ? `每章写作安排：${escape(current.beat)}` : '可以先补一条每章写作安排，也可以直接给 AI 本次写作要求。'}</p></div></div>${techHint}
    ${trial ? '' : `<label class="draft-brief" for="draft-brief"><span>给 AI 的写作要求</span><textarea id="draft-brief" rows="2" maxlength="1600" placeholder="例如：保持林岚的视角，先铺悬念，不揭晓来信的真相。">\n${escape(current.writingBrief ?? '')}</textarea></label>`}
    <div class="workflow-actions">${hasBody ? button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost', disabled: Boolean(job) }) : ''}${trial ? '' : button(hasBody ? 'AI 生成续写' : 'AI 生成初稿', 'continue', { graphic: 'sparkle', style: 'primary', disabled: Boolean(job) })}${!trial && hasBody ? button('整章重写', 'rewrite-chapter', { graphic: 'pen', style: 'toolbar', disabled: Boolean(job) }) : ''}</div>
    ${job ? `<div class="job-row chapter-job" role="status"><span>正在${escape(job.label)}…</span>${button('取消请求', 'cancel-ai', { style: 'ghost' })}</div>` : ''}${feedback ? `<p class="workflow-feedback" role="status">${escape(feedback)}</p>` : ''}
    ${review ? `<details class="review-feedback" open><summary>${review.text.startsWith('本地演示检查清单（未调用模型）') ? placeholderNotice : 'AI 审阅建议 · 仅供参考'}</summary><p>${escape(review.text.replace(/^本地演示检查清单（未调用模型）\n?/u, ''))}</p></details>` : ''}${reviewProposals(proposals, reviewUi)}</section>`;
}

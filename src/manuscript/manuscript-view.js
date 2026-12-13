import { blockPlaceholder, placeholderBody, placeholderHandoff, placeholderNotice, placeholderPlan } from '../project/legacy-placeholder.js';
import { icon } from '../shared/ui/icons.js';
import { escape, fmt, pad, badge, button } from '../shared/ui/dom.js';
import { page } from '../shared/ui/pages.js';
import { chapterContext } from './chapter-context.js';
import { chapterLabel, chapterNumber, chapterStatus, countWords } from '../chapters/chapter-model.js';
import { draftIsCurrent } from './draft-workflow.js';
import { chapterDirectory, formalChapterStatus } from '../chapters/chapter-views.js';
import { isFormal } from '../project/formal-production.js';
import { formalCopyErrors } from '../project/formal-copy.js';
import { appendOpenThreads, validateAppendPlan } from '../project/formal-append.js';
import { reviewPaper, reviewProposals } from '../review/review-view.js';
import { PROSE_LEVEL_LABELS } from './prose-check/index.mjs';
import { revertCheck } from './change-log.js';

export function editor(book, current, { directoryOpen, directoryQuery, editingChapter, reviewMode, reviewState, reviewUi, rulesOpen, dock, focused, state, review, proposals, assistantPanel, reviewPanel, trialRunning }) {
  if (!current) return page('写作', '从第一章开始', '创建一个章节，便可在这里写正文。', button('新建章节', 'add-chapter', { graphic: 'plus', style: 'primary' }));
  const context = chapterContext(book, current);
  const active = chapterNumber(book, current.id);
  const pending = current.pendingDraft;
  const formal = isFormal(book);
  const isEditing = !formal && !pending && editingChapter === current.id && !trialRunning;
  return `<div class="writing-stage ${directoryOpen ? 'directory-open' : ''}${reviewPanel ? ' has-review-dock' : ''}">
    <div class="mobile-directory">${button('章节目录', 'directory', { graphic: 'files', style: 'toolbar', pressed: directoryOpen })}<span>第 ${pad(active)} 章 / ${pad(book.chapters.length)} 章</span></div>
    ${chapterDirectory(book, current, directoryQuery)}
    <div class="editor-pane" data-chapter="${escape(current.id)}">
      <article class="paper${reviewMode ? ' is-review' : ''}" aria-labelledby="chapter-heading">
      <div class="paper-toolbar"><div class="paper-label">${icon(reviewMode ? 'check' : pending ? 'files' : 'pen')}<span>${reviewMode ? '审阅' : pending ? '待审稿' : '当前手稿'}</span></div>
        <div class="paper-tools">${button('章节资料', 'dock', { value: 'context', graphic: 'book', style: 'ghost labeled-tool context-button', title: '章节资料', pressed: dock === 'context' })}${formal ? '' : button('审阅', 'review-toggle', { graphic: 'check', style: 'ghost labeled-tool review-button', title: reviewMode ? '回到手稿' : '进入审阅：批注与定点修订', pressed: reviewMode })}${button('', 'history', { graphic: 'history', style: 'icon-button', title: '版本历史' })}${button('', 'focus', { graphic: 'focus', style: 'icon-button', title: focused ? '退出专注模式' : '专注模式', pressed: focused })}</div>
      </div>
      <div class="paper-content">
        <div class="chapter-kicker"><span>第 ${pad(active)} 章</span>${badge(formal ? formalChapterStatus(book, current) : chapterStatus(current), 'chapter-state')}</div>
        <h1 id="chapter-heading" tabindex="-1">${escape(current.title)}</h1>
        ${formal ? '' : `<div class="manuscript-tools">${button('章节设置', 'edit-chapter', { value: current.id, style: 'ghost subtle' })}${reviewMode ? '' : pending ? button('微调待审稿', 'tweak-draft', { graphic: 'pen', style: 'ghost subtle' }) : button(isEditing ? '结束微调' : '手动微调', 'manual-edit', { graphic: 'pen', style: 'ghost subtle' })}</div>`}
        ${blockPlaceholder(placeholderBody(pending?.body ?? current.body) || placeholderPlan({ outlines: [current] })) ? '<p role="status">' + placeholderNotice + '</p>' : ''}
        <div class="paper-rule"></div>
        ${reviewMode ? reviewPaper(reviewState, reviewUi) : pending ? `<div class="candidate-preview"><p class="eyebrow candidate-source">${blockPlaceholder(placeholderBody(pending.body)) ? placeholderNotice : pending.edited ? '人工微调后的新增稿' : 'AI 新增稿'}</p>${proseCheckPanel(pending.proseCheck)}<p class="candidate-copy">${escape(pending.after)}</p>${current.body ? `<details class="original-copy"><summary>展开原手稿对照 · ${fmt(countWords(current.body))} 字</summary><p>${escape(current.body)}</p></details>` : ''}</div>` : `<label for="manuscript" class="sr-only">章节正文</label><textarea id="manuscript" class="manuscript" placeholder="${formal ? '还没有正文。先从 AI 控制区生成全文候选。' : '还没有正文。先生成 AI 初稿，或选择手动微调。'}" spellcheck="false"${isEditing ? '' : ' readonly'}>
${escape(current.body)}</textarea>`}
      </div>
      <div class="paper-foot"><button class="context-link" data-action="dock" data-value="context">${icon('link')}<span>引用 ${context.references.length} 条资料、${context.threads.length} 条伏笔</span></button></div>
      </article>
    </div>
    <aside class="ai-control" aria-label="AI 控制区">
      <div class="ai-control-head"><h2>AI 控制区</h2><div class="paper-tools"><button class="button ghost labeled-tool ai-button" type="button" data-action="dock" data-value="assistant" aria-expanded="${Boolean(assistantPanel)}" aria-controls="assistant-region" title="AI 助手仍处于实验阶段，行为可能变化">${icon('sparkle')}<span>AI 助手</span>${badge('实验性')}</button>${button('写作规则', 'dock', { value: 'rules', graphic: 'outline', style: 'ghost labeled-tool rules-button', title: '写作规则：保存并启用的规则会随续写与修订发给模型', pressed: rulesOpen })}</div></div>
      <div class="ai-control-body"><div class="ai-control-scroll"${assistantPanel ? ' inert' : ''}><div class="project-masthead"><div><p class="eyebrow"><span class="signal"></span>${escape(book.title)}<span class="masthead-divider"></span>写作工作台</p><h2>${pending ? '人工审阅' : 'AI 写作'}</h2></div>${button('作品信息', 'navigate', { value: 'project', graphic: 'book', style: 'toolbar' })}</div>${writingWorkflow(book, current, { state, review, proposals, reviewUi, trialRunning })}${changeLogCard(current)}</div><div class="assistant-region" id="assistant-region"${assistantPanel ? '' : ' hidden'}>${assistantPanel ?? ''}</div></div>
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
  const reason = { protected: '本章已定稿，要先重开本章才能撤回。', none: '本章还没有 AI 改动可以撤回。', reverted: '最近一次 AI 改动已经撤回过了。', stale: '正文在此之后被改过，撤回会覆盖这些修改，所以不撤。' }[check.status];
  const available = check.status === 'ok';
  const list = rows.length
    ? `<ol class="change-log-list">${rows.map((row) => `<li>${escape(changeLine(row))}</li>`).join('')}</ol>`
    : '<p class="empty">本章还没有改动记录。</p>';
  return `${list}<div class="row-actions">${button('撤回最近一次 AI 改动', 'revert-change', { style: 'toolbar', disabled: !available })}</div>${reason ? `<p class="change-log-hint">${escape(reason)}</p>` : ''}`;
}

// 待审区的形态提示：只列出哪条、什么级别、在哪一段，作者要改仍走退回重写或编辑候选。
// 需说明项给一个写保留理由的入口，理由随候选落库。
function proseCheckPanel(check) {
  const findings = check?.findings ?? [];
  if (!findings.length) return '';
  const order = { hard: 0, ack: 1, density: 2 };
  const rows = [...findings].sort((first, second) => order[first.level] - order[second.level] || first.paragraph - second.paragraph);
  const blocked = rows.some((item) => item.level === 'hard' || (item.level === 'ack' && !check.acks?.[item.key]));
  return `<details class="prose-check"${blocked ? ' open' : ''}><summary>形态提示 ${rows.length} 条${blocked ? ' · 未处理完，暂不能采纳' : ''}</summary><ul>${rows.map((item) => `<li><strong>${escape(PROSE_LEVEL_LABELS[item.level])}</strong> · 第 ${item.paragraph} 段 · ${escape(item.message)}${item.level === 'ack' ? (check.acks?.[item.key] ? ` · 已保留：${escape(check.acks[item.key])}` : button('写保留理由', 'prose-ack', { value: item.key, style: 'ghost subtle' })) : ''}</li>`).join('')}</ul></details>`;
}

const formalDraft = chapter => chapter?.pendingDraft?.contextVersion === 4;
const canStart = chapter => chapter && !chapter.pendingDraft && !chapter.body.trim() && chapter.state !== '已完成';
const pausedBatch = batch => ['paused', 'blocked', 'interrupted'].includes(batch?.state) && batch.cursor < batch.chapterIds.length;

export function productionBatchControls(book, current) {
  const p = book.production;
  const batch = p.writingBatch;
  const running = batch?.state === 'running';
  const resumable = pausedBatch(batch);
  const target = batch && book.chapters.find(chapter => chapter.id === batch.chapterIds[batch.cursor]);
  const generated = book.chapters.filter(chapter => formalDraft(chapter) || chapter.adoption || chapter.state === '已完成').length;
  const hasPending = batch?.chapterIds.some(id => formalDraft(book.chapters.find(chapter => chapter.id === id)));
  const action = (label, name, value, disabled = false) => button(label, 'production-' + name, { value, style: 'toolbar', disabled });
  return `<section aria-label="正文生产进度">
    <div class="workflow-heading" role="status"><div><h3>正式正文 · 计划版本 ${escape(p.planVersion)}</h3><p>全书已生成或定稿 ${generated}/${book.chapters.length} 章</p>
    ${batch ? `<p>本批已保存 ${escape(batch.cursor)}/${batch.chapterIds.length} 章 · 调用 ${escape(batch.usedCalls)}/${escape(batch.callLimit)} · 剩余 ${Math.max(0, batch.callLimit - batch.usedCalls)} 次</p><p>${running ? '生成中' : resumable ? '已暂停' : batch.cursor >= batch.chapterIds.length ? '生成已结束' : '已停止'}${target ? ` · ${escape(chapterLabel(book, target.id))}${running && Array.isArray(batch.parts) ? ` · 正在写第 ${batch.parts.length + 1} 段` : ''}` : ''}</p>${batch.reason ? `<p class="workflow-feedback">${escape(batch.reason)}</p>` : ''}` : '<p>选定生成范围后，只保存全文候选，不采纳、不定稿。</p>'}</div></div>
    <div class="workflow-actions">
      ${running ? action('暂停正文生成', 'write-pause', book.id) : resumable ? action('继续正文生成', 'resume', book.id) : `${current ? action('生成本章', 'single', current.id, !canStart(current)) + action('从本章起连续生成', 'range', current.id) : ''}${action('生成全部未生成章', 'all', book.id, !book.chapters.some(canStart))}`}
      ${hasPending && !running ? action('全部采纳', 'adopt-all', book.id) : ''}${batch && !running && batch.state !== 'closed' ? action('收口本批审阅', 'close', book.id) : ''}
    </div>
    ${appendCard(book, p, running)}</section>`;
}

function appendCard(book, p, running) {
  if (!p.plan) return '';
  const append = p.append;
  const tail = book.chapters.at(-1);
  const open = appendOpenThreads(book);
  const copyErrors = formalCopyErrors(append);
  const ready = append?.status === 'review' && !validateAppendPlan(book).length;
  const action = (label, name, disabled = false) => button(label, 'production-' + name, { value: book.id, style: 'toolbar', disabled });
  return `<section class="workflow-card" aria-label="追加章节">
    <div class="workflow-heading"><div><h3>追加章节 · 续篇段</h3><p>尾章：${tail ? escape(chapterLabel(book, tail.id)) + ' · ' + (tail.state === '已完成' ? '已定稿 · 正文 v' + tail.version : '未定稿，需先定稿') : '无'}</p><p>开放伏笔 ${open.length} 条 · 已确认事实 ${(book.facts ?? []).length} 条</p>${append ? `<p>已追加 ${append.requestedCount} 章 · 章纲 ${append.outlines.length}/${append.requestedCount}${append.segments.length ? ' · 续篇段 ' + append.segments.length : ''}</p>` : '<p>追加 1 章只需一条章纲；约 20 章作为续篇段准备。只扩大目标，旧正文与 ID 不变。</p>'}</div></div>
    ${copyErrors.length ? `<p role="status">${escape(copyErrors[0])} 请取消追加后重新生成。</p>` : ''}
    <div class="workflow-actions">
      ${append ? `${append.status === 'review' ? action('发布新计划版 v' + (p.planVersion + 1), 'append-release', running || !ready) : ''}${action('取消追加', 'append-cancel', running)}` : action('追加章节', 'append', running)}
    </div>
  </section>`;
}

function formalWorkflow(book, current, feedback) {
  const batch = book.production.writingBatch;
  const running = batch?.state === 'running';
  const status = formalChapterStatus(book, current);
  const checks = current.recheck ?? [];
  const blocked = checks.some(item => item.hard);
  const handoffPlaceholder = blockPlaceholder(placeholderHandoff(current));
  const draftPlaceholder = blockPlaceholder(placeholderBody(current.pendingDraft?.body));
  const action = (label, name, disabled = false, style = 'toolbar') => button(label, 'production-' + name, { value: current.id, style, disabled });
  const next = book.chapters.slice(chapterNumber(book, current.id)).find(formalDraft);
  return `<section class="workflow-card" aria-label="章节工作流">
    ${productionBatchControls(book, current)}
    <div class="workflow-heading"><div><h3>本章 · ${status}</h3><p>${formalDraft(current) ? '候选尚未写入正文。采纳不等于定稿。' : status === '已定稿' ? '要修改或回退正文，请先重开本章。' : current.body.trim() ? '可定稿本章，再提取交接和事实。' : '生成整章全文后，可审阅候选稿。'}</p></div></div>
    ${handoffPlaceholder ? '<p role="status">' + placeholderNotice + ' · 交接候选不可确认</p>' : ''}
    ${checks.length ? `<div class="workflow-feedback"><strong>需重核</strong><ul>${checks.map(item => `<li>${item.hard ? '阻塞' : '提醒'} · ${escape(item.key)}${item.chapterId ? ' · ' + escape(chapterLabel(book, item.chapterId)) : ''}：${escape(item.reason)}</li>`).join('')}</ul></div>` : ''}
    <div class="workflow-actions">
      ${status === '已定稿' ? action('重开本章', 'reopen', running) + (current.handoffReview?.revision === current.version ? action('确认交接及事实', 'confirm-handoff', running || blocked || handoffPlaceholder) : current.confirmedHandoff?.revision === current.version ? '' : action('提取交接候选', 'handoff', running || blocked)) : `
        ${formalDraft(current) ? `${action('编辑候选', 'edit', running)}${action('采纳本章', 'adopt', running || blocked || draftPlaceholder, 'primary')}` : current.body.trim() ? `${action('编辑正文', 'body', running)}${action('定稿本章', 'finalize', running || blocked, 'primary')}` : ''}
        ${formalDraft(current) || current.body.trim() ? action('重写本章', 'rewrite', running || pausedBatch(batch)) : ''}
        ${current.adoption?.snapshotId ? action('回退到采纳前', 'rollback', running) : ''}`}
      ${next ? button('下一待审章', 'write', { value: next.id, style: 'ghost' }) : ''}
    </div>
    ${feedback ? `<p class="workflow-feedback" role="status">${escape(feedback)}</p>` : ''}
  </section>`;
}

export function writingWorkflow(book, current, { state, review, proposals, reviewUi, trialRunning }) {
  if (isFormal(book)) return formalWorkflow(book, current, state.chapterFeedback.get(current.id));
  const pending = current.pendingDraft;
  const stale = pending && !draftIsCurrent(book, current, pending);
  const job = state.job?.targetId === current.id ? state.job : null;
  const feedback = state.chapterFeedback.get(current.id);
  const trial = book.production?.mode === 'trial20' ? book.production : null;
  return `<section class="workflow-card" aria-label="章节工作流">
    ${trial ? `<div class="workflow-heading" role="status"><div><h3>开发试用档 · 已生成 ${trial.next}/${trial.targetCount}</h3><p>${trialRunning ? '正在逐章生成' : trial.next === trial.targetCount ? '已生成完毕，请逐章审阅' : trial.sessionState === 'blocked' ? '生成失败，已停在检查点' : '生成已停止，可从检查点继续'}</p></div></div>${trialRunning ? button('取消生成', 'trial-cancel', { style: 'toolbar' }) : trial.next < trial.targetCount ? button('继续生成', 'trial-resume', { style: 'primary' }) : ''}` : ''}
    <ol class="workflow-steps"><li ${!pending && current.state !== '已完成' ? 'aria-current="step"' : ''}><span class="step-index">01</span><strong>AI 起稿</strong></li><li ${pending || current.state === '已完成' ? 'aria-current="step"' : ''}><span class="step-index">02</span><strong>人工审阅</strong></li></ol>
    ${pending ? `<div class="workflow-heading"><div><h3>请审阅本章稿件</h3><p>${trial ? '试用稿尚未写入正文。可以逐章通过。' : 'AI 起草的内容尚未写入正式正文。你可以直接通过，也可以微调或退回。'}</p></div></div>${stale ? '<p class="workflow-feedback" role="status">原稿或创作资料已有更新。这份待审稿不可通过，请退回后重新生成。</p>' : ''}` : `<div class="workflow-heading"><div><h3>${current.state === '已完成' ? '本章已通过审阅' : current.body.trim() ? '让 AI 继续写这一章' : '让 AI 起草这一章'}</h3><p>${current.beat ? `章纲：${escape(current.beat)}` : '可以先补一条章纲，也可以直接给 AI 本次写作要求。'}</p></div></div>
    ${trial ? '' : `<label class="draft-brief" for="draft-brief"><span>给 AI 的写作要求</span><textarea id="draft-brief" rows="2" maxlength="1600" placeholder="例如：保持林岚的视角，先铺悬念，不揭晓来信的真相。">\n${escape(current.writingBrief ?? '')}</textarea></label>`}`}
    <div class="workflow-actions">${pending ? `${trial ? '' : button('退回重写', 'return-draft', { style: 'toolbar', disabled: Boolean(job) })}${button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost', disabled: Boolean(job || stale) })}${button('通过审阅', 'approve-chapter', { graphic: 'check', style: 'primary', disabled: Boolean(job || stale || blockPlaceholder(placeholderBody(pending.body))) })}` : `${current.body.trim() && current.state !== '已完成' ? `${button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost', disabled: Boolean(job) })}${button('确认现稿通过', 'approve-chapter', { style: 'toolbar', disabled: Boolean(job) })}` : ''}${trial ? '' : button(current.body.trim() ? 'AI 生成续写' : 'AI 生成初稿', 'continue', { graphic: 'sparkle', style: 'primary', disabled: Boolean(job) })}`}</div>
    ${/* 专项模型工具入口暂时隐藏（用户决定），实现保留在 runSpecialist。 */ ''}
    ${job ? `<div class="job-row chapter-job" role="status"><span>正在${escape(job.label)}…</span>${button('取消请求', 'cancel-ai', { style: 'ghost' })}</div>` : ''}${feedback ? `<p class="workflow-feedback" role="status">${escape(feedback)}</p>` : ''}
    ${review ? `<details class="review-feedback" open><summary>${review.text.startsWith('本地演示检查清单（未调用模型）') ? placeholderNotice : 'AI 审阅建议 · 仅供参考'}</summary><p>${escape(review.text.replace(/^本地演示检查清单（未调用模型）\n?/u, ''))}</p></details>` : ''}${reviewProposals(proposals, reviewUi)}</section>`;
}

import { icon } from '../shared/ui/icons.js';
import { escape, fmt, pad, badge, button } from '../shared/ui/dom.js';
import { page } from '../shared/ui/pages.js';
import { chapterContext } from './chapter-context.js';
import { chapterNumber, chapterStatus, countWords } from '../chapters/chapter-model.js';
import { draftIsCurrent } from './draft-workflow.js';
import { chapterDirectory } from '../chapters/chapter-views.js';
import { reviewPaper, reviewProposals } from '../review/review-view.js';

export function editor(book, current, { directoryOpen, directoryQuery, editingChapter, reviewMode, reviewState, reviewUi, rulesOpen, dock, focused, state, review, proposals, assistantPanel }) {
  if (!current) return page('写作', '从第一章开始', '创建一个章节，便可在这里写正文。', button('新建章节', 'add-chapter', { graphic: 'plus', style: 'primary' }));
  const context = chapterContext(book, current);
  const active = chapterNumber(book, current.id);
  const pending = current.pendingDraft;
  const isEditing = !pending && editingChapter === current.id;
  return `<div class="writing-stage ${directoryOpen ? 'directory-open' : ''}">
    <div class="mobile-directory">${button('章节目录', 'directory', { graphic: 'files', style: 'toolbar', pressed: directoryOpen })}<span>第 ${pad(active)} 章 / ${pad(book.chapters.length)} 章</span></div>
    ${chapterDirectory(book, current, directoryQuery)}
    <div class="editor-pane" data-chapter="${escape(current.id)}">
      <article class="paper${reviewMode ? ' is-review' : ''}" aria-labelledby="chapter-heading">
      <div class="paper-toolbar"><div class="paper-label">${icon(reviewMode ? 'check' : pending ? 'files' : 'pen')}<span>${reviewMode ? '审阅' : pending ? '待审稿' : '当前手稿'}</span></div>
        <div class="paper-tools">${button('章节资料', 'dock', { value: 'context', graphic: 'book', style: 'ghost labeled-tool context-button', title: '章节资料', pressed: dock === 'context' })}${button('审阅', 'review-toggle', { graphic: 'check', style: 'ghost labeled-tool review-button', title: reviewMode ? '回到手稿' : '进入审阅：批注与定点修订', pressed: reviewMode })}${button('', 'history', { graphic: 'history', style: 'icon-button', title: '版本历史' })}${button('', 'focus', { graphic: 'focus', style: 'icon-button', title: focused ? '退出专注模式' : '专注模式', pressed: focused })}</div>
      </div>
      <div class="paper-content">
        <div class="chapter-kicker"><span>第 ${pad(active)} 章</span>${badge(chapterStatus(current), 'chapter-state')}</div>
        <h1 id="chapter-heading" tabindex="-1">${escape(current.title)}</h1>
        <div class="manuscript-tools">${button('章节设置', 'edit-chapter', { value: current.id, style: 'ghost subtle' })}${reviewMode ? '' : pending ? button('微调待审稿', 'tweak-draft', { graphic: 'pen', style: 'ghost subtle' }) : button(isEditing ? '结束微调' : '手动微调', 'manual-edit', { graphic: 'pen', style: 'ghost subtle' })}</div>
        <div class="paper-rule"></div>
        ${reviewMode ? reviewPaper(reviewState, reviewUi) : pending ? `<div class="candidate-preview"><p class="eyebrow candidate-source">${pending.edited ? '人工微调后的新增稿' : 'AI 新增稿'}</p><p class="candidate-copy">${escape(pending.after)}</p>${current.body ? `<details class="original-copy"><summary>展开原手稿对照 · ${fmt(countWords(current.body))} 字</summary><p>${escape(current.body)}</p></details>` : ''}</div>` : `<label for="manuscript" class="sr-only">章节正文</label><textarea id="manuscript" class="manuscript" placeholder="还没有正文。先生成 AI 初稿，或选择手动微调。" spellcheck="false"${isEditing ? '' : ' readonly'}>
${escape(current.body)}</textarea>`}
      </div>
      <div class="paper-foot"><button class="context-link" data-action="dock" data-value="context">${icon('link')}<span>引用 ${context.references.length} 条资料、${context.threads.length} 条伏笔</span></button></div>
      </article>
    </div>
    <aside class="ai-control" aria-label="AI 控制区">
      <div class="ai-control-head"><h2>AI 控制区</h2><div class="paper-tools"><button class="button ghost labeled-tool ai-button" type="button" data-action="dock" data-value="assistant" aria-expanded="${Boolean(assistantPanel)}" aria-controls="assistant-region" title="AI 助手仍处于实验阶段，行为可能变化">${icon('sparkle')}<span>AI 助手</span>${badge('实验性')}</button>${button('写作规则', 'dock', { value: 'rules', graphic: 'outline', style: 'ghost labeled-tool rules-button', title: '写作规则：保存并启用的规则会随续写与修订发给模型', pressed: rulesOpen })}</div></div>
      <div class="ai-control-body"><div class="ai-control-scroll"${assistantPanel ? ' inert' : ''}><div class="project-masthead"><div><p class="eyebrow"><span class="signal"></span>${escape(book.title)}<span class="masthead-divider"></span>写作工作台</p><h2>${pending ? '人工审阅' : 'AI 写作'}</h2></div>${button('作品信息', 'navigate', { value: 'project', graphic: 'book', style: 'toolbar' })}</div>${writingWorkflow(book, current, { state, review, proposals, reviewUi })}</div><div class="assistant-region" id="assistant-region"${assistantPanel ? '' : ' hidden'}>${assistantPanel ?? ''}</div></div>
    </aside>
  </div>`;
}

export function writingWorkflow(book, current, { state, review, proposals, reviewUi }) {
  const pending = current.pendingDraft;
  const stale = pending && !draftIsCurrent(book, current, pending);
  const job = state.job?.targetId === current.id ? state.job : null;
  const feedback = state.chapterFeedback.get(current.id);
  return `<section class="workflow-card" aria-label="章节工作流">
    <ol class="workflow-steps"><li ${!pending && current.state !== '已完成' ? 'aria-current="step"' : ''}><span class="step-index">01</span><strong>AI 起稿</strong></li><li ${pending || current.state === '已完成' ? 'aria-current="step"' : ''}><span class="step-index">02</span><strong>人工审阅</strong></li></ol>
    ${pending ? `<div class="workflow-heading"><div><h3>请审阅本章稿件</h3><p>AI 起草的内容尚未写入正式正文。你可以直接通过，也可以微调或退回。</p></div></div>${stale ? '<p class="workflow-feedback" role="status">原稿或创作资料已有更新。这份待审稿不可通过，请退回后重新生成。</p>' : ''}` : `<div class="workflow-heading"><div><h3>${current.state === '已完成' ? '本章已通过审阅' : current.body.trim() ? '让 AI 继续写这一章' : '让 AI 起草这一章'}</h3><p>${current.beat ? `章纲：${escape(current.beat)}` : '可以先补一条章纲，也可以直接给 AI 本次写作要求。'}</p></div></div>
    <label class="draft-brief" for="draft-brief"><span>给 AI 的写作要求</span><textarea id="draft-brief" rows="2" maxlength="1600" placeholder="例如：保持林岚的视角，先铺悬念，不揭晓来信的真相。">\n${escape(current.writingBrief ?? '')}</textarea></label>`}
    <div class="workflow-actions">${pending ? `${button('退回重写', 'return-draft', { style: 'toolbar', disabled: Boolean(job) })}${button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost', disabled: Boolean(job || stale) })}${button('通过审阅', 'approve-chapter', { graphic: 'check', style: 'primary', disabled: Boolean(job || stale) })}` : `${current.body.trim() && current.state !== '已完成' ? `${button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost', disabled: Boolean(job) })}${button('确认现稿通过', 'approve-chapter', { style: 'toolbar', disabled: Boolean(job) })}` : ''}${button(current.body.trim() ? 'AI 生成续写' : 'AI 生成初稿', 'continue', { graphic: 'sparkle', style: 'primary', disabled: Boolean(job) })}`}</div>
    ${/* 专项模型工具入口暂时隐藏（用户决定），实现保留在 runSpecialist。 */ ''}
    ${job ? `<div class="job-row chapter-job" role="status"><span>正在${escape(job.label)}…</span>${button('取消请求', 'cancel-ai', { style: 'ghost' })}</div>` : ''}${feedback ? `<p class="workflow-feedback" role="status">${escape(feedback)}</p>` : ''}
    ${review ? `<details class="review-feedback" open><summary>AI 审阅建议 · 仅供参考</summary><p>${escape(review.text)}</p></details>` : ''}${reviewProposals(proposals, reviewUi)}</section>`;
}

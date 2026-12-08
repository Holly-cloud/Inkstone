import { seed } from './seed.js';
import { icon } from './icons.js';
import {
  threadStages, entryGroups, id, countWords, chapterNumber, chapterLabel,
  chapterContext, makeChapter, writeBody, saveVersion, demoContinuation, stageDraft,
  stageMove, applyProposal, payoffConflict, draftContext, protectedSecrets, assistantSnapshot,
  stageBatch, stageBootstrap, canBootstrap, chapterMatches, chapterStatus, workflowStages,
  queueDraft, draftIsCurrent, approveChapter,
} from './model.js';
import { modelStatus, generate, parsePlan, projectInput, assistantInput } from './ai-client.js';
import { gateway, lines } from './routes.js';
import { legacyStorageKey, maxBackup, mergeBackup, parseBackup } from './workspace-import.js';
import { localTool, toolMap, validateTool } from './assistant-tools.js';
import { confirmFact, factCandidates, factKinds, factScopes, factStatus } from './continuity.js';
import { escape, fmt, pad, badge, button } from './ui/dom.js';
import { openReview, runReviewOp, pendingProposals } from './review/bridge.mjs';
import { createReviewUi, resetReviewUi, orderedSelection, selectedRange } from './review/review-ui.js';
import { reviewPaper, reviewProposals, reviewDock } from './review/review-view.js';
import { rulesOf, addRule, updateRule, setRuleEnabled, setAutoSuggest, enabledRuleTexts, MAX_RULES, MAX_RULE_TEXT, ruleTextTooLong, validRuleText } from './rules/rules-model.mjs';
import { createRulesUi, canSuggest, isFreshCandidate, applyCandidate, dropStaleCandidate, canSaveRule, canUnderstandRule, SUGGEST_DELAY } from './rules/rules-ui.js';
import { rulesWorkspace } from './rules/rules-view.js';
import { rulesProviders, rulesProviderFor, rulesUnderstandingProvider, setRulesProvider, rulesPromptInput } from './rules/bridge.mjs';

const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
const rulesDialog = document.getElementById('rules-dialog');
let rulesOpen = false;
const toast = document.getElementById('toast');
const storageKey = legacyStorageKey;
const desktop = globalThis.zhijianDesktop;
let db = await load();
let view = 'write';
let dock = '';
let focused = false;
let directoryOpen = false;
let directoryQuery = '';
let editingChapter = '';
let filter = '全部';
let group = '人物';
let factChapterId = '';
let saved = true;
let saving = false;
let saveTicket = 0;
let toastTimer;
let modalSubmit;
let editorMemory;
let modelConnection = { mode: 'loading' };
let modelConsent = false;
let reviewMode = false;        // 写作台是否处在「审阅」视图
let reviewUi = createReviewUi();
let reviewState = null;        // 审阅引擎的视图状态（进入审阅或每次操作后刷新）
let rulesUi = createRulesUi();  // 「写作规则」面板的会话状态（草稿、补全候选、润色对照）
let rulesCompletion;
let rulesTimer;               // 自动补全的停笔计时
const sessions = new Map();
const nav = [
  ['write', 'pen', '写作台'], ['outline', 'outline', '大纲'], ['chapters', 'files', '章节'],
  ['library', 'users', '资料'], ['threads', 'flag', '伏笔'],
];
const project = () => db.projects.find((item) => item.id === db.projectId);
const chapter = () => project().chapters.find((item) => item.id === db.chapterId);
const session = () => {
  if (!sessions.has(db.projectId)) sessions.set(db.projectId, { messages: [], proposal: null, draft: '', job: null, chapterFeedback: new Map() });
  return sessions.get(db.projectId);
};
// 转义、格式化、徽标与按钮统一从 ui/dom.js 引入，审阅视图共用同一套。

async function load() {
  if (desktop) {
    try {
      const result = await desktop.load();
      if (result.ok) {
        if (!result.value) return structuredClone(seed);
        const data = JSON.parse(result.value);
        if (data?.projects?.some((item) => item.id === data.projectId)) return data;
      }
    } catch {}
    app.textContent = '无法读取本地工作区。为避免覆盖作品，已停止加载，请重启纸间。';
    throw new Error('Could not read desktop workspace');
  }
  try {
    const data = JSON.parse(localStorage.getItem(storageKey));
    if (data?.projects?.some((item) => item.id === data.projectId)) return data;
  } catch {}
  return structuredClone(seed);
}

function persist() {
  if (desktop) {
    const ticket = ++saveTicket;
    saving = true;
    void desktop.save(JSON.stringify(db)).then((result) => finishDesktopSave(ticket, result.ok), () => finishDesktopSave(ticket, false));
    return true;
  }
  try { localStorage.setItem(storageKey, JSON.stringify(db)); saved = true; }
  catch { saved = false; }
  return saved;
}

function finishDesktopSave(ticket, ok) {
  if (ticket !== saveTicket) return;
  saving = false;
  saved = ok;
  updateSaveIndicator();
  if (!ok) notice('保存失败，请先导出备份。');
}

function saveCaption() { return saving ? '正在保存…' : saved ? '已保存到本地' : '未能保存到本地'; }

function notice(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function saveAndRender(message) {
  const ok = persist();
  render();
  if (message || !ok) notice(ok ? message : '本地存储不可用，这次修改尚未保存。请导出备份。');
}

function header() {
  const book = project();
  return `<header class="topbar">
    <button class="brand" data-action="navigate" data-value="write" aria-label="纸间 · 返回写作台"><span class="brand-mark">${icon('brand')}</span><strong>纸间</strong></button>
    <nav class="nav" aria-label="工作台导航">${nav.map(([key, graphic, label]) => `<button data-action="navigate" data-value="${key}" ${view === key ? 'aria-current="page"' : ''}>${icon(graphic)}<span>${label}</span></button>`).join('')}</nav>
    <div class="top-actions">${desktop ? button('', 'model-settings', { graphic: 'sparkle', style: 'icon-button', title: '模型线路' }) : ''}${button('', 'export', { graphic: 'export', style: 'icon-button export-button', title: '导出作品' })}<button class="project-switch" data-action="switcher" aria-label="切换作品">${icon('book')}<span>${escape(book.title)}</span>${icon('down')}</button></div>
  </header>`;
}

function editor() {
  const current = chapter();
  if (!current) return page('写作', '从第一章开始', '创建一个章节，便可在这里写正文。', button('新建章节', 'add-chapter', { graphic: 'plus', style: 'primary' }));
  const book = project();
  const context = chapterContext(book, current);
  const active = chapterNumber(book, current.id);
  const pending = current.pendingDraft;
  const isEditing = !pending && editingChapter === current.id;
  return `<div class="writing-stage ${directoryOpen ? 'directory-open' : ''}">
    <div class="mobile-directory">${button('章节目录', 'directory', { graphic: 'files', style: 'toolbar', pressed: directoryOpen })}<span>第 ${pad(active)} 章 / ${pad(book.chapters.length)} 章</span></div>
    ${chapterDirectory(book, current)}
    <div class="editor-pane" data-chapter="${escape(current.id)}">
    <div class="project-masthead"><div><p class="eyebrow"><span class="signal"></span>${escape(book.title)}<span class="masthead-divider"></span>写作工作台</p><h2>${pending ? '人工审阅' : 'AI 写作'}</h2></div>${button('作品信息', 'navigate', { value: 'project', graphic: 'book', style: 'toolbar' })}</div>
    ${writingWorkflow(book, current)}
    <article class="paper${reviewMode ? ' is-review' : ''}" aria-labelledby="chapter-heading">
      <div class="paper-toolbar"><div class="paper-label">${icon(reviewMode ? 'check' : pending ? 'files' : 'pen')}<span>${reviewMode ? '审阅' : pending ? '待审稿' : '当前手稿'}</span></div>
        <div class="paper-tools">${button('章节资料', 'dock', { value: 'context', graphic: 'book', style: 'ghost labeled-tool context-button', title: '章节资料', pressed: dock === 'context' })}${button('审阅', 'review-toggle', { graphic: 'check', style: 'ghost labeled-tool review-button', title: reviewMode ? '回到手稿' : '进入审阅：批注与定点修订', pressed: reviewMode })}${button('写作规则', 'dock', { value: 'rules', graphic: 'outline', style: 'ghost labeled-tool rules-button', title: '写作规则：保存并启用的规则会随续写与修订发给模型', pressed: rulesOpen })}${button('', 'history', { graphic: 'history', style: 'icon-button', title: '版本历史' })}${button('', 'focus', { graphic: 'focus', style: 'icon-button', title: focused ? '退出专注模式' : '专注模式', pressed: focused })}</div>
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
  </div>`;
}

function directoryRows(book, current) {
  const rows = book.chapters.map((item, index) => ({ item, index })).filter(({ item, index }) => chapterMatches(item, index, directoryQuery));
  return rows.map(({ item, index }) => {
    const status = chapterStatus(item);
    return `<button class="chapter-tab" data-action="write" data-value="${escape(item.id)}" ${item.id === current.id ? 'aria-current="page"' : ''} title="${escape(item.title)}"><span class="chapter-index">${pad(index + 1)}</span><span class="chapter-row-text"><strong class="chapter-name">${escape(item.title)}</strong><span class="chapter-row-state" data-state="${escape(status)}">${escape(status)}</span></span></button>`;
  }).join('') || '<p class="directory-empty">未找到匹配章节</p>';
}

function chapterDirectory(book, current) {
  return `<aside class="chapter-directory" aria-label="章节目录"><div class="strip-heading"><div><h2>章节目录</h2><p>共 ${book.chapters.length} 章</p></div>${button('', 'add-chapter', { graphic: 'plus', style: 'icon-button add-chapter', title: '新建章节' })}</div>
    <label class="directory-search">${icon('search')}<span class="sr-only">搜索章节</span><input id="directory-search" type="search" value="${escape(directoryQuery)}" placeholder="搜索章名或章号"></label>
    <nav class="chapter-nav" aria-label="切换章节">${directoryRows(book, current)}</nav></aside>`;
}

function writingWorkflow(book, current) {
  const pending = current.pendingDraft;
  const stale = pending && !draftIsCurrent(book, current, pending);
  const state = session();
  const job = state.job?.targetId === current.id ? state.job : null;
  const feedback = state.chapterFeedback.get(current.id);
  const review = reviewIsCurrent(book, current) ? current.aiReview : null;
  return `<section class="workflow-card" aria-label="章节工作流">
    <ol class="workflow-steps"><li ${!pending && current.state !== '已完成' ? 'aria-current="step"' : ''}><span class="step-index">01</span><strong>AI 起稿</strong></li><li ${pending || current.state === '已完成' ? 'aria-current="step"' : ''}><span class="step-index">02</span><strong>人工审阅</strong></li></ol>
    ${pending ? `<div class="workflow-heading"><div><h3>请审阅本章稿件</h3><p>AI 起草的内容尚未写入正式正文。你可以直接通过，也可以微调或退回。</p></div></div>${stale ? '<p class="workflow-feedback" role="status">原稿或创作资料已有更新。这份待审稿不可通过，请退回后重新生成。</p>' : ''}` : `<div class="workflow-heading"><div><h3>${current.state === '已完成' ? '本章已通过审阅' : current.body.trim() ? '让 AI 继续写这一章' : '让 AI 起草这一章'}</h3><p>${current.beat ? `章纲：${escape(current.beat)}` : '可以先补一条章纲，也可以直接给 AI 本次写作要求。'}</p></div></div>
    <label class="draft-brief" for="draft-brief"><span>给 AI 的写作要求</span><textarea id="draft-brief" rows="2" maxlength="1600" placeholder="例如：保持林岚的视角，先铺悬念，不揭晓来信的真相。">\n${escape(current.writingBrief ?? '')}</textarea></label>`}
    <div class="workflow-actions">${pending ? `${button('退回重写', 'return-draft', { style: 'toolbar', disabled: Boolean(job) })}${button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost', disabled: Boolean(job || stale) })}${button('通过审阅', 'approve-chapter', { graphic: 'check', style: 'primary', disabled: Boolean(job || stale) })}` : `${current.body.trim() && current.state !== '已完成' ? `${button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost', disabled: Boolean(job) })}${button('确认现稿通过', 'approve-chapter', { style: 'toolbar', disabled: Boolean(job) })}` : ''}${button(current.body.trim() ? 'AI 生成续写' : 'AI 生成初稿', 'continue', { graphic: 'sparkle', style: 'primary', disabled: Boolean(job) })}`}</div>
    ${/* 专项模型工具入口暂时隐藏（用户决定），实现保留在 runSpecialist。 */ ''}
    ${job ? `<div class="job-row chapter-job" role="status"><span>正在${escape(job.label)}…</span>${button('取消请求', 'cancel-ai', { style: 'ghost' })}</div>` : ''}${feedback ? `<p class="workflow-feedback" role="status">${escape(feedback)}</p>` : ''}
    ${review ? `<details class="review-feedback" open><summary>AI 审阅建议 · 仅供参考</summary><p>${escape(review.text)}</p></details>` : ''}${reviewProposals(pendingProposals(db, current.id), reviewUi)}</section>`;
}

function page(kicker, title, description, actions = '', content = '') {
  return `<div class="page"><div class="page-head"><div><p class="eyebrow">${kicker}</p><h1>${escape(title)}</h1><p class="page-description">${description}</p></div>${actions ? `<div class="page-actions">${actions}</div>` : ''}</div>${content}</div>`;
}

function projectPage() {
  const book = project();
  return page('作品', book.title, escape(book.genre || '未设置题材'), button('编辑作品', 'edit-project', { graphic: 'pen', style: 'primary' }),
    `<div class="stats"><div><strong>${book.chapters.length}</strong><span>章节</span></div><div><strong>${fmt(book.chapters.reduce((sum, item) => sum + countWords(item.body), 0))}</strong><span>正文字数</span></div><div><strong>${book.threads.length}</strong><span>伏笔</span></div></div>
    <section class="sheet"><div class="card-head"><h2>内容简介</h2>${button('AI 润色', 'ai-intro', { graphic: 'sparkle', style: 'toolbar' })}</div><p>${escape(book.intro || '还没有填写简介。')}</p></section>
    ${canBootstrap(book) ? `<section class="sheet"><div class="card-head"><h2>故事起步</h2>${button('生成起步方案', 'ai-bootstrap', { graphic: 'sparkle', style: 'toolbar' })}</div><p>根据书名、题材和简介，规划全书走向、开篇大纲和核心设定。审阅后再写入。</p></section>` : ''}
    ${book.premise ? `<section class="sheet"><h2>全书走向</h2><p>${escape(book.premise)}</p></section>` : ''}
    <section class="sheet"><h2>全书创作指导</h2><p>${escape(book.guide || '还没有设置创作指导。')}</p></section>`);
}

function chapterPage(isOutline) {
  const book = project();
  const visible = book.chapters.filter((item) => isOutline || filter === '全部' || chapterStatus(item) === filter);
  return page('故事结构', isOutline ? '剧情大纲' : '全部章节', isOutline ? '敲定每章的核心情节；在这里改名，也会更新正文。' : '查看各章进度、调整顺序，或直接打开正文。',
    button('新建章节', 'add-chapter', { graphic: 'plus', style: 'primary' }),
    `${isOutline ? '' : tabs(['全部', ...workflowStages], filter, 'filter', '章节进度')}
    <div class="list">${visible.map((item) => `<article class="list-row"><span class="row-number">${pad(chapterNumber(book, item.id))}</span><div class="row-main"><button class="row-title" data-action="write" data-value="${escape(item.id)}">${escape(item.title)}</button><p>${escape(isOutline ? item.beat || '还没有设置章节核心内容。' : `${fmt(countWords(item.body))} / ${fmt(item.goal)} 字`)}</p></div>${badge(chapterStatus(item), item.pendingDraft ? 'chapter-state' : '')}<div class="row-actions">${isOutline ? '' : `${button('上移', 'reorder-up', { value: item.id, style: 'ghost' })}${button('下移', 'reorder-down', { value: item.id, style: 'ghost' })}`}${button('', 'edit-chapter', { value: item.id, graphic: 'pen', title: '编辑章节', style: 'icon-button' })}</div></article>`).join('') || '<p class="empty">这里还没有符合条件的章节。</p>'}</div>`);
}

function tabs(items, selected, action, label) {
  return `<div class="tabs" aria-label="${label}">${items.map((item) => button(item, action, { value: item, style: 'tab', pressed: selected === item })).join('')}</div>`;
}

function libraryPage() {
  const book = project();
  if (group === '事实账本') return ledgerPage(book);
  const entryName = (key) => book.entries.find((item) => item.id === key)?.name || '未知条目';
  const rows = group === '关系' ? book.relations.map((relation) => ({ ...relation, name: `${entryName(relation.from)} → ${entryName(relation.to)}` })) : book.entries.filter((entry) => entry.group === group);
  return page('故事设定', '故事资料', '整理人物、世界观、组织以及它们之间的联系。',
    button(`新建${group}`, 'edit-entry', { graphic: 'plus', style: 'primary' }),
    `${tabs([...entryGroups, '事实账本'], group, 'group', '资料类别')}<div class="cards">${rows.map((item) => `<article class="sheet library-card"><div class="card-head"><div>${badge(item.label || group)}<h2>${escape(item.name)}</h2></div>${button('', 'edit-entry', { value: item.id, graphic: 'pen', title: `编辑${item.name}`, style: 'icon-button' })}</div><p>${escape(item.description || '暂无详情。')}</p></article>`).join('') || '<p class="empty">还没有这类条目。</p>'}</div>`);
}

function ledgerPage(book) {
  const sources = book.chapters.filter((item) => item.state === '已完成' && item.body.trim());
  const selected = sources.find((item) => item.id === factChapterId) ?? sources.find((item) => item.id === db.chapterId) ?? sources[0];
  const state = session();
  const candidateBatch = state.factBatch?.chapterId === selected?.id && state.factBatch?.revision === selected?.version ? state.factBatch : null;
  return page('创作依据', '事实账本', '只收录作者确认的定稿事实。原文修改后，相关事实自动退出后续写作依据。', '',
    `${tabs([...entryGroups, '事实账本'], group, 'group', '资料类别')}
    <section class="sheet"><h2>从定稿添加事实</h2>${selected ? `<div class="fact-source">${select('来源章节', 'fact-source', sources.map((item) => [item.id, chapterLabel(book, item.id)]), selected.id)}<div class="row-actions">${button('手动添加', 'add-fact', { value: selected.id, style: 'toolbar' })}${button('GPT 提取候选', 'extract-facts', { value: selected.id, style: 'primary', disabled: !!state.job })}${state.job?.label === '提取事实候选' ? button('取消', 'cancel-ai', { style: 'toolbar' }) : ''}</div></div>` : '<p>还没有定稿章节，可以先写作并通过人工审阅。</p>'}
    ${state.job?.label === '提取事实候选' ? '<p role="status">正在提取已定稿正文中的候选事实…</p>' : ''}${selected && state.chapterFeedback.get(selected.id) ? `<p role="status">${escape(state.chapterFeedback.get(selected.id))}</p>` : ''}
    ${candidateBatch ? `<p>候选不参与生成。请逐项核对原文、可见范围和伏笔归属。</p>${candidateBatch.items.map((item) => `<details class="review-item"><summary>${escape(item.kind)} · ${escape(item.claim)}</summary><p>${escape(item.quote)}</p>${button('核对并确认', 'review-fact', { value: item.key, style: 'toolbar' })}</details>`).join('') || '<p>这次没有可核对的候选。</p>'}` : ''}</section>
    ${(book.facts ?? []).map((fact) => `<article class="sheet"><div class="card-head"><div>${badge(fact.kind)} ${badge(factStatus(book, fact))}<h2>${escape(fact.claim)}</h2></div>${button('核对事实', 'edit-fact', { value: fact.id, style: 'toolbar' })}</div><p>${escape(chapterLabel(book, fact.chapterId))} · 原文版本 ${fact.revision} · ${escape(fact.scope)}</p><details class="review-item"><summary>查看来源原文</summary><p>${escape(fact.quote)}</p></details></article>`).join('') || '<p class="empty">还没有确认的事实。</p>'}`);
}

function threadsPage() {
  const book = project();
  return page('故事结构', '伏笔管理', '分别记录埋设、计划回收和实际回收，回收前的示例生成不会收到真相。',
    button('新建伏笔', 'edit-thread', { graphic: 'plus', style: 'primary' }),
    `<div class="thread-list">${book.threads.map((thread) => `<article class="sheet thread-card"><div class="card-head"><div><h2>${escape(thread.title)}</h2><p>${escape(thread.clue || '没有填写线索。')}</p></div><div class="row-actions">${badge(thread.status)}${button('', 'edit-thread', { value: thread.id, graphic: 'pen', title: `编辑${thread.title}`, style: 'icon-button' })}</div></div>
    <dl class="thread-plan"><div><dt>计划埋设</dt><dd>${escape(chapterLabel(book, thread.setupId))}</dd></div><div><dt>计划回收</dt><dd>${escape(chapterLabel(book, thread.payoffId))}</dd></div><div><dt>实际回收</dt><dd>${escape(chapterLabel(book, thread.actualId))}</dd></div></dl>
    ${payoffConflict(book, thread) ? '<p class="warning">实际回收早于计划，建议检查相关正文；原稿未改动。</p>' : ''}</article>`).join('') || '<p class="empty">还没有伏笔。</p>'}</div>`);
}

function contextDock() {
  const current = chapter();
  if (!current) return '<p class="empty">尚未选择章节。</p>';
  const context = chapterContext(project(), current);
  const brief = draftContext(project(), current).sceneBrief;
  return `<div class="dock-intro"><p class="eyebrow">第 ${pad(chapterNumber(project(), current.id))} 章</p><h3>${escape(current.title)}</h3><p>初稿、续写和台词共用这里的场景简报。</p></div>
    <section class="dock-section"><h4>场景简报</h4><p>视角：${escape(brief.pov || '未指定（不带入受限知情事实）')}</p>${brief.characters.map((item) => `<details><summary>${escape(item.name)}</summary><p>${escape([item.fixedTraits, item.voice, item.changeBoundary, item.profile].filter(Boolean).join('\n'))}</p></details>`).join('')}${brief.relations.map((item) => `<p>${escape(`${item.from} → ${item.to}：${item.label}`)}</p>`).join('')}${brief.facts.map((item) => `<p>${escape(`第 ${item.sourceChapter} 章 · ${item.claim}`)}</p>`).join('') || '<p>没有符合本章条件的已确认事实。</p>'}${button('打开事实账本', 'ledger', { style: 'ghost' })}</section>
    <section class="dock-section"><h4>核心内容</h4><p>${escape(current.beat || '未设置')}</p>${button('编辑章纲', 'edit-chapter', { value: current.id, graphic: 'pen', style: 'ghost' })}</section>
    <section class="dock-section"><h4>本章资料</h4>${context.references.map((item) => `<details><summary>${escape(item.name)} <small>${escape(item.group)}</small></summary><p>${escape(item.description)}</p></details>`).join('') || '<p>没有引用资料。</p>'}</section>
    <section class="dock-section"><h4>本章伏笔</h4>${context.threads.map((item) => `<div class="dock-thread"><strong>${escape(item.title)}</strong>${badge(item.position, 'chapter-state')}<p>${escape(item.clue)}</p>${item.secret ? `<p class="secret">本章可揭晓：${escape(item.secret)}</p>` : ''}${button('查看计划', 'edit-thread', { value: item.id, style: 'ghost subtle' })}</div>`).join('') || '<p>没有需要跟进的伏笔。</p>'}</section>`;
}

function proposalCard(proposal) {
  if (!proposal) return '';
  const book = project();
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

function assistantDock() {
  const currentSession = session();
  const connection = { live: desktop ? '已配置 · 三条任务线路' : `已配置 · ${modelConnection.model}`, demo: '本地演示 · 未配置模型', invalid: '模型配置有误', unavailable: '模型服务状态不可用', loading: '正在检查模型设置' }[modelConnection.mode];
  return `<div class="assistant-scroll" id="assistant-scroll"><div class="dock-intro"><span class="assistant-symbol">${icon('sparkle')}</span><p class="eyebrow model-status">${escape(connection)}</p><h3>你的写作助手</h3><p>${modelConnection.mode === 'live' ? '执行 AI 任务时，所需的作品片段会发送给配置的模型服务。所有写入都由你确认。' : '未配置模型时可体验示例续写、章节资料与伏笔回收流程。'}</p></div>
    ${currentSession.messages.length ? `<div class="messages" aria-live="polite">${currentSession.messages.map(([role, text]) => `<p class="message ${role}">${escape(text)}</p>`).join('')}</div>` : `<div class="suggestions">${button('本章会参考哪些资料？', 'prompt', { value: '本章资料', graphic: 'arrow', style: 'suggestion' })}${button('预览本章续写', 'continue', { graphic: 'arrow', style: 'suggestion' })}${project().id === 'fog' ? button('把三号栈桥伏笔移到第 4 章回收', 'prompt', { value: '把三号栈桥伏笔移到第 4 章回收', graphic: 'arrow', style: 'suggestion' }) : ''}</div>`}
    ${currentSession.job ? `<div class="job-row" role="status"><span>正在${escape(currentSession.job.label)}…</span>${button('取消请求', 'cancel-ai', { style: 'ghost' })}</div>` : ''}${currentSession.tool ? `<section class="proposal"><strong>助手建议的操作</strong><p class="proposal-note">${escape(currentSession.tool.label)}</p><div class="proposal-actions">${button('忽略', 'dismiss-tool', { style: 'ghost' })}${button('打开操作', 'run-tool', { style: 'primary' })}</div></section>` : ''}${proposalCard(currentSession.proposal)}</div>
    <form class="composer" id="composer"><label class="sr-only" for="assistant-input">给助手的指令</label><textarea rows="2" id="assistant-input" name="prompt" placeholder="给助手一个指令…" required>${escape(currentSession.draft)}</textarea>${button('', '', { graphic: 'send', title: '发送指令', style: 'primary icon-button', type: 'submit' })}</form>`;
}

function dockPanel(entering) {
  if (!dock) return '';
  const meta = { assistant: ['AI 助手', 'sparkle'], review: ['批注', 'check'], context: ['章节资料', 'book'] }[dock] ?? ['章节资料', 'book'];
  const body = dock === 'context' ? `<div class="dock-scroll">${contextDock()}</div>` : dock === 'review' ? reviewDock(reviewState, reviewUi, project()) : assistantDock();
  return `<aside class="dock ${entering ? 'dock-entering' : ''}" id="tool-dock" data-dock="${dock}" aria-label="${meta[0]}"><header class="dock-bar"><h2>${icon(meta[1])} ${meta[0]}</h2>${button('', 'close-dock', { graphic: 'close', style: 'icon-button', title: '关闭面板' })}</header>${body}</aside>`;
}

function statusBar() {
  const current = chapter();
  return `<footer class="bottom-bar"><div class="statusbar"><span class="save-state" data-saved><span class="save-dot">${icon(saved ? 'check' : 'close')}</span>${saveCaption()}</span>${view === 'write' && current ? `<span class="status-divider"></span><span class="status-count"><span data-count>${fmt(countWords(current.body))} 字</span><span class="word-goal"> / 目标 ${fmt(current.goal)} 字</span></span>` : ''}</div>${/* 全局助手入口暂时隐藏（用户决定），assistantDock 与工具表保留。 */ ''}</footer>`;
}

function rememberEditor() {
  const area = document.getElementById('manuscript');
  if (!area) return;
  editorMemory = { chapterId: db.chapterId, start: area.selectionStart, end: area.selectionEnd, active: area === document.activeElement };
}

function resizeEditor(area) {
  area.style.height = '0px';
  area.style.height = `${Math.max(area.scrollHeight, area.value.trim() ? 36 : 208)}px`;
}

function render({ restoreFocus = false } = {}) {
  refreshReview();
  const pages = { write: editor, project: projectPage, outline: () => chapterPage(true), chapters: () => chapterPage(false), library: libraryPage, threads: threadsPage };
  // 审阅表单里的输入框在重绘后要保住焦点与光标。
  const active = document.activeElement;
  const keepId = active?.id && active.id !== 'manuscript' && active.closest?.('.review-dock, .review-proposals, .rules-dock') ? active.id : '';
  const keepRange = keepId && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  const previous = document.querySelector('.main-scroll');
  const railOffset = document.querySelector('.chapter-nav')?.scrollTop ?? 0;
  const oldPane = document.querySelector('.editor-pane');
  const paneOffset = oldPane?.dataset.chapter === db.chapterId ? oldPane.scrollTop : 0;
  const key = `${db.projectId}:${view}:${view === 'write' ? db.chapterId : ''}`;
  const scrollTop = previous?.dataset.viewKey === key ? previous.scrollTop : 0;
  const openPanel = document.getElementById('tool-dock');
  const contextOffset = openPanel?.querySelector('.dock-scroll')?.scrollTop ?? 0;
  app.innerHTML = `<div class="workspace ${focused ? 'focus-mode' : ''}${dock === 'review' ? ' has-side-dock' : ''}">${header()}<main class="main-scroll" id="main" data-view-key="${escape(key)}">${pages[view]()}</main>${statusBar()}${dockPanel(openPanel?.dataset.dock !== dock)}</div>`;
  const rail = document.querySelector('.chapter-nav');
  if (rail) {
    rail.scrollTop = railOffset;
    const selected = rail.querySelector('[aria-current]')?.getBoundingClientRect();
    const bounds = rail.getBoundingClientRect();
    if (selected && selected.top < bounds.top) rail.scrollTop -= bounds.top - selected.top;
    if (selected && selected.bottom > bounds.bottom) rail.scrollTop += selected.bottom - bounds.bottom;
  }
  const pane = document.querySelector('.editor-pane');
  if (pane) pane.scrollTop = paneOffset;
  const area = document.getElementById('manuscript');
  if (area) {
    resizeEditor(area);
    if (editorMemory?.chapterId === db.chapterId) {
      area.setSelectionRange(editorMemory.start, editorMemory.end);
      if (restoreFocus && editorMemory.active) area.focus({ preventScroll: true });
    }
  }
  const feed = document.getElementById('assistant-scroll');
  if (feed) feed.scrollTop = feed.scrollHeight;
  document.querySelector('.main-scroll').scrollTop = scrollTop;
  const contextScroller = document.querySelector('.dock-scroll');
  if (contextScroller) contextScroller.scrollTop = contextOffset;
  if (rulesOpen) renderRules();
  if (keepId && !rulesOpen) {
    const kept = document.getElementById(keepId);
    if (kept) {
      kept.focus({ preventScroll: true });
      if (keepRange && typeof kept.setSelectionRange === 'function') kept.setSelectionRange(keepRange[0], keepRange[1]);
    }
  }
}

const field = (label, name, value = '', extra = '') => `<label>${label}<input name="${name}" value="${escape(value)}" ${extra}></label>`;
const memo = (label, name, value = '') => `<label>${label}<textarea name="${name}" rows="3">
${escape(value)}</textarea></label>`;
const options = (items, selected) => items.map(([value, label]) => `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`).join('');
const select = (label, name, items, selected, extra = '') => `<label>${label}<select name="${name}" ${extra}>${options(items, selected)}</select></label>`;
const choices = (items) => items.map((item) => [item, item]);
const chapterOptions = () => [['', '未指定'], ...project().chapters.map((item) => [item.id, chapterLabel(project(), item.id)])];

function showDialog(title, contents, submit = null, submitLabel = '保存') {
  modalSubmit = submit;
  dialog.innerHTML = `<form class="dialog-form"><div class="dialog-head"><h2 id="dialog-title">${escape(title)}</h2>${button('', 'close-dialog', { graphic: 'close', title: '关闭', style: 'icon-button' })}</div><div class="dialog-body">${contents}<p class="form-error" role="alert" hidden></p></div>${submit ? `<div class="dialog-actions">${button('取消', 'close-dialog', { style: 'ghost' })}${button(submitLabel, '', { style: 'primary', type: 'submit' })}</div>` : ''}</form>`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('input, textarea, select, .dialog-body button')?.focus();
}

function requireText(values, key, label) {
  const text = String(values.get(key) || '').trim();
  if (!text) throw new Error(`请填写${label}。`);
  return text;
}

function editProject(book) {
  showDialog(book ? '编辑作品' : '新建作品',
    `${field('书名', 'title', book?.title, 'required maxlength="80"')}${field('题材', 'genre', book?.genre, 'maxlength="60"')}${memo('内容简介', 'intro', book?.intro)}${book?.premise ? memo('全书走向', 'premise', book.premise) : ''}${memo('全书创作指导', 'guide', book?.guide)}`,
    (values) => {
      const details = { title: requireText(values, 'title', '书名'), genre: values.get('genre').trim(), intro: values.get('intro').trim(), guide: values.get('guide').trim() };
      if (values.has('premise')) details.premise = values.get('premise').trim();
      if (book) Object.assign(book, details);
      else {
        const newBook = { ...details, id: id(), chapters: [], entries: [], relations: [], threads: [] };
        db.projects.push(newBook);
        selectProject(newBook.id);
        view = 'project';
      }
      return book ? '作品信息已更新' : '作品已创建';
    }, book ? '保存' : '创建作品');
}

function editChapter(current) {
  const book = project();
  const picked = current?.referenceIds ?? [];
  const references = book.entries.length ? `<fieldset><legend>引用的故事资料</legend><div class="check-grid">${book.entries.map((item) => `<label><input name="refs" type="checkbox" value="${escape(item.id)}"${picked.includes(item.id) ? ' checked' : ''}>${escape(item.name)}</label>`).join('')}</div></fieldset>` : '';
  showDialog(current ? '章节设置' : '新建章节',
    `${field('章节名', 'title', current?.title, 'required maxlength="100"')}${memo('本章核心内容', 'beat', current?.beat)}${select('本章视角', 'povId', [['', '未指定'], ...book.entries.filter((item) => item.group === '人物').map((item) => [item.id, item.name])], current?.povId || '')}<label>目标字数<input name="goal" type="number" min="1" max="1000000" required value="${current?.goal ?? 2500}"></label>${references}`,
    (values) => {
      const title = requireText(values, 'title', '章节名');
      const update = { title, beat: values.get('beat').trim(), goal: Number(values.get('goal')), referenceIds: values.getAll('refs'), povId: values.get('povId') };
      if (current) Object.assign(current, update);
      else {
        const newChapter = { ...makeChapter(title), ...update };
        book.chapters.push(newChapter);
        openChapter(newChapter.id);
      }
      return current ? '章节设置已保存' : '章节已创建';
    }, current ? '保存' : '创建章节');
}

function editThread(current) {
  const book = project();
  const plan = chapterOptions();
  showDialog(current ? '编辑伏笔' : '新建伏笔',
    `${field('伏笔名称', 'title', current?.title, 'required maxlength="100"')}${memo('可写出的线索', 'clue', current?.clue)}${memo('回收时才能揭晓的真相', 'secret', current?.secret)}<div class="form-grid">${select('计划埋设', 'setupId', plan, current?.setupId ?? '')}${select('计划回收', 'payoffId', plan, current?.payoffId ?? '')}${select('实际回收', 'actualId', plan, current?.actualId ?? '')}${select('伏笔状态', 'status', choices(threadStages), current?.status ?? threadStages[0])}</div>`,
    (values) => {
      const title = requireText(values, 'title', '伏笔名称');
      const details = Object.fromEntries(values);
      const setup = chapterNumber(book, details.setupId);
      const payoff = chapterNumber(book, details.payoffId);
      if (payoff && !setup) throw new Error('请先指定埋设章节，再安排回收。');
      if (payoff && payoff < setup) throw new Error('回收章节不能早于埋设章节。');
      if (details.status === '已回收' && !details.actualId) throw new Error('请记录实际回收的章节。');
      if (details.actualId) details.status = '已回收';
      const updated = { ...details, title };
      if (current) Object.assign(current, updated);
      else book.threads.push({ ...updated, id: id() });
      return payoffConflict(book, updated) ? '已保存；实际回收早于计划，正文未改动。' : '伏笔已保存';
    });
}

function editEntry(key) {
  const book = project();
  const relation = book.relations.find((item) => item.id === key);
  const entry = book.entries.find((item) => item.id === key);
  if (relation || (!entry && group === '关系')) {
    const people = book.entries.filter((item) => item.group !== '世界观').map((item) => [item.id, `${item.name} · ${item.group}`]);
    if (people.length < 2) { notice('请先添加至少两个人物或组织。'); return; }
    showDialog(relation ? '编辑关系' : '新建关系',
      `<div class="form-grid">${select('起点', 'from', people, relation?.from ?? people[0][0])}${select('终点', 'to', people, relation?.to ?? people[1][0])}</div>${field('关系名称', 'label', relation?.label, 'required maxlength="60"')}${memo('详情', 'description', relation?.description)}`,
      (values) => {
        if (values.get('from') === values.get('to')) throw new Error('关系的两个端点不能相同。');
        const details = { ...Object.fromEntries(values), label: requireText(values, 'label', '关系名称') };
        if (relation) Object.assign(relation, details);
        else book.relations.push({ ...details, id: id() });
        return '关系已保存';
      });
    return;
  }
  const isCharacter = (entry?.group || group) === '人物';
  showDialog(`${entry ? '编辑' : '新建'}${entry?.group || group}`,
    `${field('名称', 'name', entry?.name, 'required maxlength="80"')}${field('简短标签', 'label', entry?.label, 'maxlength="60"')}${memo('详情', 'description', entry?.description)}${isCharacter ? `${field('长期人设', 'anchor', entry?.character?.anchor, 'maxlength="300"')}${field('台词声线', 'voice', entry?.character?.voice, 'maxlength="240"')}${field('允许变化与触发条件', 'arc', entry?.character?.arc, 'maxlength="300"')}` : ''}`,
    (values) => {
      const details = { name: requireText(values, 'name', '名称'), label: values.get('label'), description: values.get('description') };
      if (isCharacter) details.character = { anchor: values.get('anchor').trim(), voice: values.get('voice').trim(), arc: values.get('arc').trim() };
      if (entry) Object.assign(entry, details);
      else book.entries.push({ ...details, id: id(), group });
      return '资料已保存';
    });
}

function editFact(chapterId, existing = null, candidate = null) {
  const book = project();
  const source = book.chapters.find((item) => item.id === chapterId);
  if (!source || source.state !== '已完成') { notice('请先定稿来源章节，再核对事实。'); return; }
  const revision = source.version;
  const initial = existing ?? candidate;
  const checklist = (label, name, items, checked) => `<fieldset><legend>${label}</legend><div class="check-grid">${items.map((item) => `<label><input name="${name}" type="checkbox" value="${escape(item.id)}"${checked.includes(item.id) ? ' checked' : ''}>${escape(item.name)}</label>`).join('')}</div></fieldset>`;
  showDialog(existing ? '核对事实' : '确认入库', `<p>${escape(chapterLabel(book, chapterId))} · 原文版本 ${revision}</p>${select('事实类别', 'kind', choices(factKinds), initial?.kind || factKinds[0])}${field('事实表述', 'claim', initial?.claim, 'required maxlength="400"')}${field('原文证据（连续引文）', 'quote', initial?.quote, 'required maxlength="400"')}${select('可见范围', 'scope', choices(factScopes), initial?.scope || factScopes[0])}${checklist('关联故事资料', 'subjects', book.entries, existing?.subjectIds ?? [])}${checklist('知道这件事的角色（仅指定视角使用）', 'known', book.entries.filter((item) => item.group === '人物'), existing?.knownBy ?? [])}${select('关联伏笔', 'thread', [['', '无'], ...book.threads.map((item) => [item.id, item.title])], existing?.threadId ?? '')}<p>传言、未发生的计划或不确定的推断不要作为事实确认。涉及未揭晓信息时请保留作者可见或关联伏笔。</p>`, (values) => {
    const confirmed = confirmFact(book, { chapterId, revision, id: existing?.id, kind: values.get('kind'), claim: values.get('claim'), quote: values.get('quote'), scope: values.get('scope'), subjectIds: values.getAll('subjects'), knownBy: values.getAll('known'), threadId: values.get('thread') });
    book.facts ??= [];
    if (existing) book.facts = book.facts.map((fact) => fact.id === existing.id ? confirmed : fact);
    else book.facts.push(confirmed);
    if (candidate) session().factBatch.items = session().factBatch.items.filter((item) => item.key !== candidate.key);
    return '事实已确认。';
  }, '确认事实');
}

function selectProject(key) {
  const current = db.projects.find((item) => item.id === key);
  if (!current) return;
  if (key !== db.projectId) resetRuleEditor();
  db.projectId = key;
  db.chapterId = current.chapters[0]?.id ?? '';
  directoryOpen = false;
  directoryQuery = '';
  editingChapter = '';
  view = current.chapters.length ? 'write' : 'project';
  dock = '';
  editorMemory = null;
  filter = '全部';
  group = '人物';
  focused = false;
  reviewMode = false;
  reviewState = null;
  resetReviewUi(reviewUi);
}

function openChapter(key) {
  if (!chapterNumber(project(), key)) return;
  if (key !== db.chapterId) { editorMemory = null; editingChapter = ''; resetReviewUi(reviewUi); }
  db.chapterId = key;
  directoryOpen = false;
  view = 'write';
}

function exportProject() {
  showDialog('导出作品', `<p class="empty">导出正文，或保留包含设定与版本的完整 JSON 备份。</p><div class="row-actions">${button('导出正文 TXT', 'download', { value: 'txt', style: 'primary' })}${button('导出备份 JSON', 'download', { value: 'json', style: 'toolbar' })}</div>`);
}

function importMenu() {
  showDialog('导入作品', '<p>支持纸间导出的单部作品 JSON 和旧工作区 JSON。导入前会预览，不会覆盖已有作品。</p>' +
    `<div class="row-actions">${desktop ? button('选择 JSON 文件', 'import-file', { style: 'primary' }) : '<label>选择 JSON 文件<input id="backup-file" type="file" accept=".json,application/json"></label>'}${desktop ? button('迁移浏览器旧作品', 'migrate', { style: 'toolbar' }) : ''}</div>`);
}

function previewBackup(raw, source) {
  const backup = parseBackup(raw);
  const preview = mergeBackup(db, backup);
  const summary = `新增 ${preview.added} 部 · 冲突保留副本 ${preview.copied} 部 · 跳过重复 ${preview.skipped} 部`;
  showDialog('确认导入', `<p>${escape(source)} · ${summary}</p><ul class="backup-preview">${backup.projects.map((book) => `<li>${escape(book.title)}（${book.chapters.length} 章）</li>`).join('')}</ul><p>原作品、原文件和浏览器数据不受影响。</p>`, preview.added ? async () => {
    const result = mergeBackup(db, backup);
    if (!result.added) return '作品已存在，没有重复导入。';
    const snapshot = JSON.stringify(result.db);
    if (desktop) {
      const saved = await desktop.save(snapshot);
      if (!saved.ok) throw new Error(saved.error);
    } else {
      try { localStorage.setItem(storageKey, snapshot); }
      catch { throw new Error('浏览器空间不足，未导入任何作品。'); }
    }
    resetRuleEditor();
    db = result.db;
    view = db.chapterId ? 'write' : 'project';
    editingChapter = '';
    directoryOpen = false;
    directoryQuery = '';
    focused = false;
    dock = '';
    editorMemory = null;
    return `已导入 ${result.added} 部作品。`;
  } : null, '导入为新作品');
}

async function chooseBackup() {
  try {
    const result = await desktop.importFile();
    if (!result.ok) throw new Error(result.error);
    if (result.value) previewBackup(result.value, '本地 JSON 文件');
  } catch (error) { notice(error.message); }
}

function migrationOptions() {
  if (!desktop) { notice('请在桌面版发起浏览器迁移。'); return; }
  showDialog('迁移浏览器旧作品', `<p>关闭旧预览服务器，再从原地址读取作品。默认会打开系统浏览器；若不是原来的浏览器或配置，请复制打开的地址到原浏览器。</p>${select('旧预览主机', 'host', [['127.0.0.1', '127.0.0.1'], ['localhost', 'localhost']], '127.0.0.1')}${field('旧预览端口', 'port', 4173, 'type="number" min="1024" max="65535" required')}`, (values) => {
    const host = values.get('host');
    const port = Number(values.get('port'));
    void startMigration(host, port);
  }, '在浏览器中打开');
}

async function startMigration(host, port) {
  showDialog('等待浏览器确认', `<p>浏览器将自动打开。请点击「复制作品到桌面版」。迁移不会删除旧数据，五分钟后自动关闭。</p>${button('取消迁移', 'cancel-migration', { style: 'toolbar' })}`);
  const modal = dialog.querySelector('form');
  const onClose = () => { if (!dialog.open) void desktop.cancelMigration().catch(() => {}); };
  dialog.addEventListener('close', onClose);
  try {
    const result = await desktop.migrateBrowser(host, port);
    if (!modal.isConnected || !dialog.open) return;
    if (!result.ok) throw new Error(result.error);
    if (result.value) previewBackup(result.value, '浏览器旧工作区');
    else dialog.close();
  } catch (error) {
    if (modal.isConnected && dialog.open) showDialog('未能迁移作品', `<p>${escape(error.message)}</p>${button('返回导入', 'import', { style: 'primary' })}`);
  } finally { dialog.removeEventListener('close', onClose); }
}

async function download(format) {
  const book = project();
  const plain = format === 'txt';
  const text = plain ? `${book.title}\n\n${book.chapters.map((item, index) => `第 ${index + 1} 章 ${item.title}\n\n${item.body}`).join('\n\n')}` : JSON.stringify(book, null, 2);
  if (desktop) {
    dialog.close();
    try {
      const result = await desktop.exportFile(format, book.title, text);
      if (!result.ok) notice(result.error);
      else if (result.value) notice('导出已完成。');
    } catch { notice('无法导出文件。'); }
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: plain ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${book.title}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  dialog.close();
}

function history() {
  const current = chapter();
  if (!current) return;
  showDialog('版本历史', `${button('保存当前快照', 'snapshot', { graphic: 'plus', style: 'primary' })}
    <div class="history-list">${current.history.map((item) => `<details><summary><strong>${escape(item.label)}</strong><small>${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai' }).format(new Date(item.at))}</small></summary><p>${escape(item.body || '（空白正文）')}</p>${button('恢复此版本', 'restore', { value: item.id, style: 'toolbar' })}</details>`).join('') || '<p class="empty">还没有快照。采纳续写前也会自动保存一个版本。</p>'}</div>`);
}

function demoSend(text) {
  const book = project();
  const current = chapter();
  const state = session();
  dock = 'assistant';
  state.draft = '';
  state.messages.push(['human', text]);
  let response;
  if (/(?:续写|初稿)/u.test(text) && !/(?:不要|不需要|别|取消).*(?:续写|初稿)/u.test(text)) {
    const sample = current && demoContinuation(book, current);
    if (state.proposal) response = '还有一条修改待审阅，请先采纳或舍弃。';
    else if (current?.pendingDraft) response = '本章已有待审稿，请在写作台通过或退回。';
    else if (sample && queueDraft(book, current, stageDraft(book, current, sample))) {
      delete current.aiReview;
      response = persist() ? '本地示例稿已进入本章的人工审阅，未改动正文。' : '本地示例稿已生成，但未能保存。';
    } else response = '本章没有可展示的示例续写。可以先指定需要在本章埋设或回收的伏笔，或切换到示例作品的第一章。';
  } else if (/^(?:把|将)/u.test(text) && /(?:回收|揭晓)/u.test(text)) {
    const matched = book.threads.filter((item) => text.includes(item.title));
    const found = matched.length === 1 ? matched[0] : matched.length === 0 && book.id === 'fog' && text.includes('三号栈桥') ? book.threads.find((item) => item.id === 'bridge') : null;
    const target = book.chapters[Number(text.match(/第\s*(\d+)\s*章/u)?.[1]) - 1];
    const next = found && target && stageMove(book, found, target.id);
    if (state.proposal) response = '还有一条修改待审阅，请先采纳或舍弃。';
    else if (next) {
      state.proposal = next;
      response = '我整理了一条回收计划的修改。采纳前不会写入工作台。';
    } else response = '没有生成修改：请核对伏笔全名、章节编号，以及回收不能早于埋设。';
  } else if (/(资料|上下文|参考|伏笔)/u.test(text)) {
    const context = current ? chapterContext(book, current) : null;
    response = context ? `本章资料：${context.references.map((item) => item.name).join('、') || '无'}。\n伏笔：${context.threads.map((item) => `${item.title}（${item.position}）`).join('、') || '无'}。可打开「章节资料」查看详情。` : '先选择一个章节，我才能查看本章资料。';
  } else response = '当前是本地演示，尚未接入模型。可以试试「本章资料」「预览本章续写」或「把〈伏笔全名〉移到第 4 章回收」。';
  state.messages.push(['system', response]);
  state.messages.splice(0, Math.max(0, state.messages.length - 30));
  render();
}

function modelAvailable() {
  if (modelConnection.mode === 'live') return true;
  if (desktop && modelConnection.mode !== 'loading') { modelSettings(); return false; }
  notice(modelConnection.mode === 'loading' ? '正在检查模型设置，请稍后再试。' : '请先按 README 配置 .env 中的模型服务并重启。');
  return false;
}

function modelSettings() {
  if (!desktop) return;
  const configured = modelConnection.mode === 'live';
  showDialog('模型线路', `<p>统一接口：<code>${escape(gateway)}</code></p><div class="route-settings">${Object.values(lines).map(({ name, model, purpose }) => `<div><strong>${name} · ${model}</strong><p>${purpose}</p></div>`).join('')}</div><label>${configured ? '替换 API 密钥' : 'API 密钥'}<input name="key" type="password" maxlength="1024" required autocomplete="off" spellcheck="false" placeholder="${configured ? '已加密保存 · 不回显' : '输入自己的 API 密钥'}"></label><p>密钥由系统加密保存。此处不会自动发起模型请求。</p>${configured || modelConnection.mode === 'invalid' ? button('清除本机密钥', 'clear-model-key', { style: 'ghost' }) : ''}`, async (values) => {
    const key = requireText(values, 'key', 'API 密钥');
    dialog.querySelector('input[name="key"]').value = '';
    const result = await desktop.configure('save', key);
    if (!result.ok) throw new Error(result.error);
    modelConnection = await modelStatus();
    modelConsent = false;
    return '密钥已加密保存，尚未验证服务商。';
  }, '保存密钥');
}

function appendMessage(state, role, text) {
  state.messages.push([role, text]);
  if (state.messages.length > 30) state.messages.splice(0, state.messages.length - 30);
}

function refreshAi(book) {
  if (db.projectId !== book.id || dock !== 'assistant') return;
  const typing = document.activeElement?.id === 'manuscript';
  if (typing) rememberEditor();
  render({ restoreFocus: typing });
}

function startModel(book, label, text, task, targetId = '') {
  if (project().id !== book.id || !modelAvailable()) return;
  const state = session();
  if (state.job || state.proposal) {
    dock = 'assistant';
    refreshAi(book);
    notice(state.job ? '已有模型任务在运行。' : '请先采纳或舍弃待审阅方案。');
    return;
  }
  if (!modelConsent) {
    showDialog('允许发送创作资料？', '<p>继续后，本次页面会话中的 AI 操作会把所需的作品资料和手稿片段发送给你在本地配置的模型服务。手动写作不会发送资料，模型也不能直接改稿。</p>', () => {
      modelConsent = true;
      queueMicrotask(() => startModel(book, label, text, task, targetId));
    }, '允许并继续');
    return;
  }
  if (!targetId) dock = 'assistant';
  else state.chapterFeedback.delete(targetId);
  const job = { label, targetId, controller: new AbortController() };
  state.job = job;
  state.draft = '';
  appendMessage(state, 'human', text);
  if (targetId) refreshChapter(book); else refreshAi(book);
  const complete = async () => {
    try {
      const result = await task(job.controller.signal);
      if (state.job !== job) return;
      if (result.open && book.id === db.projectId && dock === 'assistant' && result.open.fromView === view && result.open.fromChapter === db.chapterId) {
        if (result.open.chapterId) openChapter(result.open.chapterId);
        else { view = result.open.view; focused = false; }
        persist();
      }
      if (result.proposal?.kind === 'draft') {
        const target = book.chapters.find((item) => item.id === result.proposal.chapterId);
        if (!target || !queueDraft(book, target, result.proposal)) throw new Error('该章已有待审稿，或稿件依据已变化。没有覆盖现有内容。');
        delete target.aiReview;
        state.chapterFeedback.delete(target.id);
        if (!persist()) notice('待审稿尚未保存到本地。');
      } else if (result.review) {
        const target = book.chapters.find((item) => item.id === targetId);
        target.aiReview = result.review;
        if (!persist()) notice('审阅建议尚未保存到本地。');
      } else if (result.factBatch) {
        state.factBatch = result.factBatch;
      } else state.proposal = result.proposal ?? null;
      if (result.tool) state.tool = result.tool;
      appendMessage(state, 'system', result.message);
    } catch (error) {
      if (state.job !== job) return;
      const message = error instanceof Error && error.message !== 'Failed to fetch' ? error.message : '无法调用模型，请检查本地服务。';
      if (targetId) state.chapterFeedback.set(targetId, message);
      appendMessage(state, 'system', message);
    } finally {
      if (state.job === job) {
        state.job = null;
        refreshChapter(book);
      }
    }
  };
  void complete();
}

function requireUnchanged(book, snapshot) {
  if (assistantSnapshot(book) !== snapshot) throw new Error('任务运行期间作品设定已更新，请重新请求。');
}

function projectAi(task) {
  if (!modelAvailable()) return;
  const book = project();
  if (!book.intro.trim()) { notice('先填写内容简介，再请求 AI。'); return; }
  if (task === 'bootstrap' && !canBootstrap(book)) { notice('只有空白作品可以生成起步方案。'); return; }
  const snapshot = assistantSnapshot(book);
  const input = projectInput(book);
  const instruction = task === 'intro' ? '润色简介' : '生成起步方案';
  startModel(book, instruction, instruction, async (signal) => {
    const text = await generate(task, input, signal);
    requireUnchanged(book, snapshot);
    const proposal = task === 'intro' ? stageBatch(book, [{ action: 'intro', text }]) : stageBootstrap(book, parsePlan(text));
    if (!proposal) throw new Error('模型未返回符合要求的新方案，作品没有改动。');
    if (task === 'intro') proposal.closeOnApply = true;
    return { proposal, message: '方案已生成，请审阅后决定是否采纳。' };
  });
}

function draftRequest(book, current) {
  if (!current || current.pendingDraft) return null;
  const input = draftContext(book, current);
  const pending = stageDraft(book, current, '');
  const secrets = protectedSecrets(book, current);
  return async (signal, guidance = '') => {
    const safeGuidance = secrets.reduce((text, secret) => text.replaceAll(secret, '［未揭晓］'), guidance);
    const text = await generate('draft', { ...input, guidance: safeGuidance, ...rulesPromptInput(book) }, signal);
    if (current.version !== pending.revision || JSON.stringify(draftContext(book, current)) !== pending.context) throw new Error('生成期间正文或相关资料已更新，旧稿未写入，请重新生成。');
    if (text.length > 8000 || protectedSecrets(book, current).some((secret) => text.includes(secret))) throw new Error('模型输出过长或包含未到回收时点的真相，未生成可采纳的稿件。');
    return { proposal: stageDraft(book, current, text), message: '稿件已生成，请到本章人工审阅。尚未写入正文。' };
  };
}

function runSpecialist(task) {
  const book = project();
  const current = chapter();
  if (!current || !modelAvailable()) return;
  const labels = { outline: 'GPT 整理章纲', extract: 'GPT 提取信息点', brainstorm: 'Gemini 发散构思', dialogue: 'Gemini 撰写台词' };
  const label = labels[task];
  if (!label || (task === 'dialogue' && current.pendingDraft)) return;
  const excerpt = current.pendingDraft?.body ?? current.body;
  if (task === 'extract' && !excerpt.trim()) { notice('本章还没有可提取的小说文本。'); return; }
  const snapshot = assistantSnapshot(book);
  const context = draftContext(book, current);
  const version = current.version;
  const pending = current.pendingDraft;
  const secrets = protectedSecrets(book, current);
  const redact = (text) => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text);
  const { bodyEnding, previous, ...brief } = context;
  const input = task === 'extract' ? { chapter: context.title, excerpt: redact(excerpt).slice(0, 14000) }
    : task === 'dialogue' ? context : { ...brief, ...(previous ? { previous: { title: previous.title, beat: previous.beat } } : {}),
      ...(task === 'outline' ? { nextBeat: redact(book.chapters[context.chapter]?.beat ?? '').slice(0, 850) } : {}) };
  startModel(book, label, label, async (signal) => {
    const text = await generate(task, input, signal);
    if (task === 'outline') {
      requireUnchanged(book, snapshot);
      if (secrets.some((secret) => text.includes(secret))) throw new Error('章纲包含尚不能揭晓的伏笔，请调整要求后重试。');
      const proposal = stageBatch(book, [{ action: 'outline', chapterId: current.id, text }]);
      if (!proposal) throw new Error('没有生成可审阅的章纲变更。');
      return { proposal, message: 'GPT 已整理章纲。确认采纳后才会更新。' };
    }
    if (task === 'dialogue') {
      if (current.version !== version || JSON.stringify(draftContext(book, current)) !== JSON.stringify(context) || text.length > 8000) throw new Error('台词依据已变更或内容过长，请重试。');
      return { proposal: stageDraft(book, current, text), message: 'Gemini 台词已送入章节待审，尚未写入正文。' };
    }
    if (task === 'extract' && (current.version !== version || current.pendingDraft !== pending)) throw new Error('提取期间稿件有更新，请重新提取。');
    return { message: `${label} · ${context.title}（仅供参考，未修改作品）\n${redact(text).slice(0, 6000)}` };
  }, task === 'dialogue' ? current.id : '');
}

function extractFacts(chapterId) {
  const book = project();
  const source = book.chapters.find((item) => item.id === chapterId);
  if (!source || source.state !== '已完成' || !modelAvailable()) return;
  const revision = source.version;
  const secrets = protectedSecrets(book, source);
  const excerpt = secrets.reduce((text, secret) => text.replaceAll(secret, '［未揭晓］'), source.body).slice(0, 12000);
  startModel(book, '提取事实候选', 'GPT 提取候选', async (signal) => {
    const result = parsePlan(await generate('facts', { chapter: source.title, excerpt }, signal));
    if (source.state !== '已完成' || source.version !== revision || JSON.stringify(protectedSecrets(book, source)) !== JSON.stringify(secrets)) throw new Error('提取期间来源已更新，请重新提取。');
    const items = factCandidates(result, excerpt).filter((item) => source.body.includes(item.quote) && !secrets.some((secret) => item.claim.includes(secret))).map((item) => ({ ...item, key: id() }));
    return { factBatch: { chapterId, revision, items }, message: '提取完成，请在事实账本核对候选。未写入任何事实。' };
  }, chapterId);
}

function assistantSend(text, mode = '') {
  if (!text) return;
  const local = !mode && localTool(text);
  if (local) {
    const state = session();
    state.draft = '';
    appendMessage(state, 'human', text);
    if (local.help) {
      showDialog('助手操作清单', `<p>试试「给第三章建一个伏笔」或「整理当前章纲」。助手可以导航或打开操作、预填内容，但不能代替作者定稿，也不能读取密钥。</p><ul class="backup-preview">${Array.from(toolMap.values(), ({ label }) => `<li>${escape(label)}</li>`).join('')}</ul>`);
      return;
    }
    runAssistantTool(validateTool(local, { db, book: project(), chapter: chapter() }));
    return;
  }
  if (modelConnection.mode === 'demo') { demoSend(text); return; }
  if (!modelAvailable()) return;
  const book = project();
  const current = chapter();
  const snapshot = assistantSnapshot(book);
  const draft = draftRequest(book, current);
  if (mode === 'draft') {
    if (!draft) { notice('请先选择一个章节。'); return; }
    startModel(book, current.body.trim() ? '续写' : '生成初稿', text, draft, current.id);
    return;
  }
  if (text.length > 2000) { notice('指令过长，请控制在 2000 字以内。'); return; }
  const fromView = view;
  const fromChapter = db.chapterId;
  const input = assistantInput(book, current, view, text, db.projects);
  startModel(book, '处理指令', text, async (signal) => {
    const plan = parsePlan(await generate('assistant', input, signal));
    if (plan.kind === 'message' && typeof plan.text === 'string' && plan.text.trim()) return { message: plan.text.slice(0, 2500) };
    requireUnchanged(book, snapshot);
    if (plan.kind === 'tool') {
      const tool = validateTool(plan, { db, book, chapter: current });
      if (!tool) throw new Error('助手建议的操作、目标或预填内容无效。作品未改动。');
      const name = book.chapters.find((item) => item.id === tool.id)?.title ?? book.entries.find((item) => item.id === tool.id)?.name ?? book.threads.find((item) => item.id === tool.id)?.title ?? db.projects.find((item) => item.id === tool.id)?.title ?? tool.id;
      return { tool: { ...tool, chapterId: current?.id, label: `${toolMap.get(tool.tool).label}${name ? ` · ${name}` : ''}` }, message: '已准备好操作入口，点击卡片打开。' };
    }
    if (plan.kind === 'draft' && draft) return draft(signal, typeof plan.guidance === 'string' ? plan.guidance.slice(0, 1800) : '');
    if (plan.kind === 'changes') {
      const proposal = stageBatch(book, plan.items);
      if (proposal) return { proposal, message: '已整理待审阅的变更。尚未写入作品。' };
    }
    if (plan.kind === 'open' && (plan.view === 'project' || nav.some(([key]) => key === plan.view)) && (!plan.chapterId || (plan.view === 'write' && chapterNumber(book, plan.chapterId)))) {
      return { open: { view: plan.view, chapterId: plan.chapterId, fromView, fromChapter }, message: '可在对应工作台页面查看所需内容。' };
    }
    throw new Error('模型建议使用未支持的操作，或引用了无效目标。作品没有改动。');
  });
}

function prefillTool(fields) {
  if (!dialog.open) return;
  for (const [key, value] of Object.entries(fields)) {
    const controls = [...dialog.querySelectorAll('input,textarea,select')].filter((item) => item.name === key);
    for (const control of controls) {
      if (control.type === 'checkbox') control.checked = value.includes(control.value);
      else if (control.tagName !== 'SELECT' || [...control.options].some((option) => option.value === value)) control.value = String(value);
    }
  }
}

function runAssistantTool(candidate) {
  const book = project();
  const current = chapter();
  if (candidate?.chapterId && candidate.chapterId !== current?.id && !['navigate', 'write', 'pick-project'].includes(candidate.tool)) {
    notice('当前章节已切换，请重新提出请求。'); return;
  }
  const plan = candidate && validateTool(candidate, { db, book, chapter: current });
  if (!plan) { notice('操作目标已变化，请重新请求。'); return; }
  const { tool, id: value, fields } = plan;
  const fromDialog = dialog.querySelector('form');
  if (['approve-chapter', 'apply', 'discard', 'cancel-ai'].includes(tool)) {
    const chapterAction = tool === 'approve-chapter';
    if (chapterAction && current) { view = 'write'; dock = ''; }
    render();
    const target = chapterAction ? document.querySelector('.workflow-actions [data-action="approve-chapter"]') : document.querySelector(`.dock [data-action="${tool}"]`) ?? document.querySelector('.workflow-actions [data-action="cancel-ai"]');
    target?.focus();
    notice(target ? '请在已定位的按钮上亲自确认。' : '当前没有可确认的操作。');
    return;
  }
  if (['reorder-up', 'reorder-down', 'snapshot'].includes(tool)) {
    showDialog('确认操作', `<p>${escape(toolMap.get(tool).label)}。此操作需要作者确认。</p>`, () => { actions[tool](value); return '操作已确认。'; }, '确认');
    return;
  }
  if (tool === 'chapter-context') {
    if (!current) { notice('请先打开一个章节。'); return; }
    view = 'write'; dock = 'context'; render(); return;
  }
  if (tool === 'search-chapters' || tool === 'directory') {
    if (!current) { notice('作品尚无章节。'); return; }
    view = 'write'; focused = false; directoryOpen = true;
    if (tool === 'search-chapters') directoryQuery = value;
    render(); document.getElementById('directory-search')?.focus(); return;
  }
  if (['focus', 'manual-edit', 'tweak-draft', 'return-draft', 'history', 'restore', 'review-ai', 'continue', 'specialist'].includes(tool)) {
    if (!current) { notice('请先打开一个章节。'); return; }
    view = 'write'; dock = ''; render();
  }
  if (tool === 'new-entry') { group = value; view = 'library'; render(); editEntry(); }
  else if (tool === 'new-thread') { view = 'threads'; render(); editThread(); }
  else {
    if (tool === 'filter') view = 'chapters';
    if (tool === 'group') view = 'library';
    actions[tool]?.(value);
  }
  if (dialog.querySelector('form') !== fromDialog) prefillTool(fields);
}

function refreshChapter(book) {
  if (book.id !== db.projectId) return;
  const active = document.activeElement;
  const control = ['directory-search', 'draft-brief', 'assistant-input'].includes(active?.id) ? active.id : '';
  const start = control ? active.selectionStart : null;
  const end = control ? active.selectionEnd : null;
  const typing = active?.id === 'manuscript';
  if (typing) rememberEditor();
  render({ restoreFocus: typing });
  if (control) {
    const replacement = document.getElementById(control);
    replacement?.focus({ preventScroll: true });
    if (start !== null) replacement?.setSelectionRange(start, end);
  }
}

function reviewKey(book, current) {
  return JSON.stringify([current.version, current.pendingDraft?.after ?? null, draftContext(book, current)]);
}

function reviewIsCurrent(book, current) {
  return current.aiReview && (!current.pendingDraft || draftIsCurrent(book, current, current.pendingDraft)) && current.aiReview.key === reviewKey(book, current);
}

function requestReview() {
  const book = project();
  const current = chapter();
  const excerpt = current?.pendingDraft?.after ?? current?.body;
  if (!excerpt?.trim() || (current.pendingDraft && !draftIsCurrent(book, current, current.pendingDraft))) return;
  const key = reviewKey(book, current);
  if (modelConnection.mode === 'demo') {
    const tips = [current.beat ? '对照章纲：本章是否推进了设定好的核心事件？' : '本章没有章纲，先核对稿件是否符合你想要的情节。', '检查稿件是否过早揭晓伏笔，或与原手稿的人物视角不一致。'];
    current.aiReview = { key, text: `本地演示检查清单（未调用模型）\n${tips.join('\n')}` };
    saveAndRender();
    return;
  }
  const secrets = protectedSecrets(book, current);
  const redact = (text) => secrets.reduce((result, secret) => result.replaceAll(secret, '［未揭晓］'), text);
  const input = { ...draftContext(book, current), reviewExcerpt: redact(excerpt).slice(0, 8000) };
  startModel(book, '生成审阅建议', 'AI 辅助审阅', async (signal) => {
    const text = await generate('review', input, signal);
    if (reviewKey(book, current) !== key) throw new Error('审阅期间稿件已有变化，请重新检查。');
    return { review: { key, text: redact(text).slice(0, 4000) }, message: '辅助审阅已完成，只提供建议，不作通过决定。' };
  }, current.id);
}

function generateChapter() {
  const book = project();
  const current = chapter();
  if (!current || current.pendingDraft || session().job) return;
  if (modelConnection.mode === 'demo') {
    const text = demoContinuation(book, current);
    if (!text || !queueDraft(book, current, stageDraft(book, current, text))) { notice('本章没有本地示例，请配置模型后生成。'); return; }
    delete current.aiReview;
    session().chapterFeedback.delete(current.id);
    saveAndRender('示例稿已进入人工审阅，未改动原稿。');
    return;
  }
  assistantSend(current.body.trim() ? 'AI 生成续写' : 'AI 生成初稿', 'draft');
}

function approveCurrent() {
  const current = chapter();
  if (!current || session().job?.targetId === current.id) return;
  if (!approveChapter(project(), current)) { notice('稿件内容为空或依据已更新，未通过审阅。'); return; }
  delete current.aiReview;
  editingChapter = '';
  session().chapterFeedback.delete(current.id);
  saveAndRender('本章已通过人工审阅。');
}

function returnCurrent() {
  const current = chapter();
  if (!current?.pendingDraft || session().job?.targetId === current.id) return;
  showDialog('退回 AI 重写', `<p>舍弃这份待审稿，保留原手稿。意见会用于下一次生成。</p><label>重写意见<textarea name="brief" rows="4" maxlength="1600">\n${escape(current.writingBrief ?? '')}</textarea></label>`, (values) => {
    current.writingBrief = values.get('brief').trim();
    delete current.pendingDraft;
    delete current.aiReview;
    session().chapterFeedback.set(current.id, '已退回。现在可以让 AI 按重写意见重新生成。');
    return '待审稿已退回，原手稿未改动。';
  }, '确认退回');
}

function tweakCurrent() {
  const current = chapter();
  const pending = current?.pendingDraft;
  if (!pending) return;
  showDialog('微调待审稿', `<p>只编辑 AI 新增的部分。保存微调不会自动通过审阅。</p><label>待审稿内容<textarea name="candidate" rows="12" maxlength="8000" required>\n${escape(pending.after)}</textarea></label>`, (values) => {
    const text = requireText(values, 'candidate', '待审稿内容');
    if (current.pendingDraft !== pending || !draftIsCurrent(project(), current, pending)) throw new Error('待审稿依据已有更新，请退回重写。');
    const adjusted = stageDraft(project(), current, text);
    if (!draftIsCurrent(project(), current, adjusted)) throw new Error('新增稿包含尚未到回收时点的伏笔真相。');
    current.pendingDraft = { ...adjusted, edited: true };
    delete current.aiReview;
    return '微调已保存，仍待人工审阅。';
  });
}

function reorder(key, direction) {
  const book = project();
  const index = chapterNumber(book, key) - 1;
  const target = index + direction;
  if (index < 0 || target < 0 || target >= book.chapters.length) return;
  [book.chapters[index], book.chapters[target]] = [book.chapters[target], book.chapters[index]];
  if (book.threads.some((item) => item.setupId && item.payoffId && chapterNumber(book, item.payoffId) < chapterNumber(book, item.setupId))) {
    [book.chapters[index], book.chapters[target]] = [book.chapters[target], book.chapters[index]];
    notice('这会让伏笔回收早于埋设。请先调整伏笔计划。');
    return;
  }
  saveAndRender('章节顺序已更新');
}

const actions = {
  navigate: (key) => { view = key; focused = false; if (dock === 'context' && view !== 'write') dock = ''; render(); },
  write: (key) => { openChapter(key); saveAndRender(); document.getElementById('chapter-heading')?.focus({ preventScroll: true }); },
  directory: () => { directoryOpen = !directoryOpen; render(); if (directoryOpen) document.getElementById('directory-search')?.focus({ preventScroll: true }); else document.querySelector('.mobile-directory button')?.focus(); },
  'manual-edit': () => {
    const current = chapter();
    if (!current || current.pendingDraft) return;
    editingChapter = editingChapter === current.id ? '' : current.id;
    render();
    if (editingChapter) document.getElementById('manuscript')?.focus({ preventScroll: true });
    else document.querySelector('[data-action="manual-edit"]')?.focus({ preventScroll: true });
  },
  'approve-chapter': approveCurrent,
  'return-draft': returnCurrent,
  'tweak-draft': tweakCurrent,
  'review-ai': requestReview,
  specialist: runSpecialist,
  focus: () => { focused = !focused; dock = ''; render({ restoreFocus: true }); },
  dock: (key) => {
    if (key === 'rules') { openRules(); return; }
    dock = dock === key ? '' : key;
    render({ restoreFocus: !dock });
    if (dock) document.querySelector('.dock-bar button')?.focus({ preventScroll: true });
  },
  'close-dock': () => {
    const trigger = dock === 'context' ? '.context-button' : '.ai-button';
    dock = '';
    render({ restoreFocus: true });
    if (!editorMemory?.active || view !== 'write') document.querySelector(trigger)?.focus({ preventScroll: true });
  },
  'add-chapter': () => editChapter(),
  'edit-chapter': (key) => editChapter(project().chapters.find((item) => item.id === key)),
  'edit-thread': (key) => editThread(project().threads.find((item) => item.id === key)),
  'edit-entry': editEntry,
  ledger: () => { view = 'library'; group = '事实账本'; factChapterId = db.chapterId; dock = ''; render(); },
  'add-fact': (key) => editFact(key),
  'extract-facts': extractFacts,
  'edit-fact': (key) => {
    const fact = project().facts?.find((item) => item.id === key);
    if (fact) editFact(fact.chapterId, fact);
  },
  'review-fact': (key) => {
    const batch = session().factBatch;
    const candidate = batch?.items.find((item) => item.key === key);
    if (candidate && project().chapters.some((chapter) => chapter.id === batch.chapterId && chapter.version === batch.revision)) editFact(batch.chapterId, null, candidate);
  },
  'edit-project': () => editProject(project()),
  'model-settings': modelSettings,
  'clear-model-key': () => {
    showDialog('清除本机密钥？', '<p>工作台将回到离线演示。作品和待审稿不受影响。</p>', async () => {
      const result = await desktop.configure('clear');
      if (!result.ok) throw new Error(result.error);
      modelConnection = await modelStatus();
      modelConsent = false;
      return '本机密钥已清除。';
    }, '清除');
  },
  'ai-intro': () => projectAi('intro'),
  'ai-bootstrap': () => projectAi('bootstrap'),
  'new-project': () => editProject(),
  switcher: () => showDialog('切换作品', `<div class="switch-list">${db.projects.map((item) => button(item.title, 'pick-project', { value: item.id, graphic: item.id === db.projectId ? 'check' : 'book', style: 'toolbar' })).join('')}</div><div class="row-actions">${button('新建作品', 'new-project', { graphic: 'plus', style: 'primary' })}${button('导入作品', 'import', { style: 'toolbar' })}</div>`),
  'pick-project': (key) => { dialog.close(); selectProject(key); saveAndRender(); },
  filter: (key) => { filter = key; render(); },
  group: (key) => { group = key; render(); },
  'reorder-up': (key) => reorder(key, -1),
  'reorder-down': (key) => reorder(key, 1),
  'close-dialog': () => dialog.close(),
  export: exportProject,
  import: importMenu,
  'import-file': chooseBackup,
  migrate: migrationOptions,
  'cancel-migration': () => dialog.close(),
  'dismiss-tool': () => { delete session().tool; render(); },
  'run-tool': () => {
    const state = session();
    const proposal = state.tool;
    delete state.tool;
    render();
    if (proposal) runAssistantTool(proposal);
  },
  download,
  history,
  snapshot: () => {
    saveVersion(chapter(), '手动快照');
    const ok = persist();
    history();
    notice(ok ? '已保存当前快照' : '快照尚未保存到本地');
  },
  restore: (key) => {
    const current = chapter();
    const item = current.history.find((candidate) => candidate.id === key);
    if (item) showDialog('恢复此版本？', '<p>恢复前会先保存当前正文，你可以随时切换回来。</p>', () => {
      writeBody(current, item.body, '恢复版本前');
      return '正文已恢复';
    }, '恢复正文');
  },
  prompt: assistantSend,
  continue: generateChapter,
  'cancel-ai': () => {
    const state = session();
    if (!state.job) return;
    const job = state.job;
    job.controller.abort();
    state.job = null;
    appendMessage(state, 'system', '已取消请求，作品没有改动。');
    if (job.targetId) state.chapterFeedback.set(job.targetId, '已取消请求，作品没有改动。');
    render();
  },
  discard: () => { session().proposal = null; render(); notice('已舍弃，正文与计划均未改动'); },
  apply: () => {
    const proposal = session().proposal;
    if (!proposal) return;
    if (!applyProposal(project(), proposal)) {
      session().proposal = null;
      session().messages.push(['system', '正文、相关资料或计划已更新。旧建议没有应用，请重新生成。']);
      render();
      notice('检测到版本冲突，未覆盖现有内容');
      return;
    }
    session().proposal = null;
    if (proposal.kind === 'bootstrap') db.chapterId = project().chapters[0]?.id ?? '';
    if (proposal.closeOnApply && view === 'project') dock = '';
    appendMessage(session(), 'system', proposal.kind === 'draft' ? '稿件已采纳。此前正文可在版本历史中恢复。' : '方案已采纳，已有正文没有修改。');
    saveAndRender('已采纳修改');
  },
};

// ───────── 审阅：纸间界面与审阅引擎之间的接线 ─────────

function refreshReview() {
  if (!reviewMode) return;
  try {
    reviewState = openReview(db, db.chapterId);
  } catch {
    reviewMode = false;
    reviewState = null;
  }
}

async function reviewOp(op, payload, message) {
  try {
    const result = await runReviewOp(db, db.chapterId, op, payload);
    reviewState = result.view;
    saveAndRender(message);
    return result;
  } catch (error) {
    refreshReview();
    saveAndRender();
    notice(error.message);
    return null;
  }
}

function ensureModelConsent(next) {
  showDialog('允许发送创作资料？', '<p>继续后，本次页面会话中的 AI 操作会把所需的作品资料和手稿片段发送给你在本地配置的模型服务。手动写作不会发送资料，模型也不能直接改稿。</p>', () => {
    modelConsent = true;
    queueMicrotask(next);
  }, '允许并继续');
}

function syncAnnotationForm() {
  const form = reviewUi.annForm;
  if (!form || !document.getElementById('review-ann-form')) return;
  const read = (id) => document.getElementById(id)?.value;
  form.type = read('review-type') ?? form.type;
  form.severity = read('review-severity') ?? form.severity;
  form.note = read('review-note') ?? form.note;
  form.characterId = read('review-character') ?? form.characterId;
  form.settingText = read('review-setting') ?? form.settingText;
  form.refChapterId = read('review-ref-chapter') ?? form.refChapterId;
  form.refParaId = read('review-ref-para') ?? form.refParaId;
}

function openAnnotationForm(paraId) {
  const paragraphs = reviewState?.chapter?.paragraphs ?? [];
  const current = selectedRange(paragraphs, reviewUi.selection);
  const range = current.some((para) => para.id === paraId) ? current : selectedRange(paragraphs, { startId: paraId, endId: paraId });
  if (!range.length) return;
  const others = reviewState?.otherChapters ?? [];
  const characters = project().entries.filter((item) => item.group === '人物');
  reviewUi.annForm = {
    startId: range[0].id,
    endId: range.at(-1).id,
    anchorLabel: range.length === 1 ? `¶${range[0].id}` : `¶${range[0].id} – ¶${range.at(-1).id}`,
    anchorCount: range.length,
    focus: reviewUi.focus && range.some((para) => para.id === reviewUi.focus.paraId) ? reviewUi.focus : null,
    type: 'emotion',
    severity: 'major',
    note: '',
    characterId: characters[0]?.id ?? '',
    refChapterId: others[0]?.id ?? '',
    refParaId: '',
    settingText: '',
    errors: []
  };
  reviewUi.selection = { startId: reviewUi.annForm.startId, endId: reviewUi.annForm.endId };
  dock = 'review';
  render();
}

async function submitAnnotation() {
  const form = reviewUi.annForm;
  if (!form) return;
  const payload = { type: form.type, severity: form.severity, note: form.note, startParaId: form.startId, endParaId: form.endId, focus: form.focus ? { text: form.focus.text } : null };
  if (form.type === 'character') payload.characterId = form.characterId;
  if (form.type === 'continuity') payload.reference = { chapterId: form.refChapterId, paraId: form.refParaId };
  if (form.type === 'fact') payload.settingRef = { text: form.settingText };
  try {
    const result = await runReviewOp(db, db.chapterId, 'createAnnotation', payload);
    reviewState = result.view;
    reviewUi.annForm = null;
    reviewUi.focus = null;
    reviewUi.selection = null;
    saveAndRender('批注已保存：' + result.data.annotationId);
  } catch (error) {
    form.errors = [error.message];
    render();
    notice(error.message);
  }
}

function scrollToAnnotation(paraId) {
  const target = reviewState?.annotations.find((ann) => ann.fingerprints && ann.fingerprints[paraId] !== undefined);
  if (target) document.querySelector(`[data-annotation-id="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

const reviewActions = {
  'review-toggle': () => {
    reviewMode = !reviewMode;
    if (!reviewMode) {
      if (dock === 'review') dock = '';
      resetReviewUi(reviewUi);
    }
    saveAndRender(reviewMode ? '已进入审阅。点一段选中，再点「批注」。' : '');
  },
  'review-open-annotations': (paraId) => {
    reviewMode = true;
    dock = 'review';
    saveAndRender();
    scrollToAnnotation(paraId);
  },
  'review-jump-proposal': (proposalId) => {
    document.querySelector(`[data-proposal-id="${CSS.escape(proposalId)}"]`)?.scrollIntoView({ block: 'nearest' });
  },
  'review-jump-para': (paraId) => {
    document.querySelector(`[data-para-id="${CSS.escape(paraId)}"]`)?.scrollIntoView({ block: 'center' });
  },
  'review-annotate': (paraId) => openAnnotationForm(paraId),
  'review-cancel-annotation': () => { reviewUi.annForm = null; render(); },
  'review-clear-focus': () => { reviewUi.focus = null; if (reviewUi.annForm) reviewUi.annForm.focus = null; render(); },
  'review-clear-selection': () => { reviewUi.selection = null; reviewUi.focus = null; render(); },
  'review-generate': (annotationId) => {
    if (reviewState?.settings?.provider === 'zhijian') {
      if (!modelAvailable()) return;
      if (!modelConsent) { ensureModelConsent(() => actions['review-generate'](annotationId)); return; }
    }
    reviewUi.busy = annotationId;
    render();
    void reviewOp('generateProposal', { annotationId }, '修订提案已生成（正文未改动）').then((result) => {
      reviewUi.busy = null;
      if (result?.data.blocked) {
        const proposal = reviewState?.proposals.find((item) => item.id === result.data.proposalId);
        notice('未给出改动：' + (proposal?.cannotSatisfy ?? ''));
      }
      render();
    });
  },
  'review-wontfix': (annotationId) => { void reviewOp('setAnnotationStatus', { annotationId, status: 'wontfix' }, '已标为不修'); },
  'review-reopen': (annotationId) => { void reviewOp('setAnnotationStatus', { annotationId, status: 'open' }, '已恢复为待处理'); },
  'review-relocate': (annotationId) => { reviewUi.relocating = annotationId; reviewUi.selection = null; reviewUi.annForm = null; dock = 'review'; render(); },
  'review-relocate-confirm': () => {
    const selection = reviewUi.selection;
    const annotationId = reviewUi.relocating;
    if (!selection || !annotationId) return;
    reviewUi.relocating = null;
    void reviewOp('relocateAnnotation', { annotationId, startParaId: selection.startId, endParaId: selection.endId }, '已重新定位').then((result) => {
      if (result) { reviewUi.selection = null; render(); }
    });
  },
  'review-relocate-cancel': () => { reviewUi.relocating = null; render(); },
  'review-toggle-history': (annotationId) => { reviewUi.showHistory[annotationId] = !reviewUi.showHistory[annotationId]; render(); },
  'review-toggle-input': (proposalId) => { reviewUi.showInput[proposalId] = !reviewUi.showInput[proposalId]; render(); },
  'review-diff-mode': (mode) => { reviewUi.diffMode = mode; render(); },
  'review-accept': (_value, data) => { void reviewOp('acceptChange', { proposalId: data.proposal, changeId: data.change }, '已接受并写入正文'); },
  'review-reject-open': (_value, data) => { reviewUi.rejectDraft = { proposalId: data.proposal, changeId: data.change, reason: '' }; render(); },
  'review-reject-cancel': () => { reviewUi.rejectDraft = null; render(); },
  'review-reject-confirm': (_value, data) => {
    const reason = document.getElementById('review-reject-reason')?.value ?? '';
    reviewUi.rejectDraft = null;
    void reviewOp('rejectChange', { proposalId: data.proposal, changeId: data.change, reason }, '已拒绝（正文未改动）');
  },
  'review-accept-all-open': (proposalId) => { reviewUi.confirmAll = proposalId; render(); },
  'review-accept-all-cancel': () => { reviewUi.confirmAll = null; render(); },
  'review-accept-all-confirm': (proposalId) => { reviewUi.confirmAll = null; void reviewOp('acceptAll', { proposalId, confirmed: true }, '已全部接受并写入正文'); },
  'review-undo': (revisionId) => { void reviewOp('undoRevision', { revisionId }, '已撤销'); }
};
Object.assign(actions, reviewActions);

// ───────── 写作规则：手写、保存、启停、自动补全与整条润色 ─────────

function syncRuleButtons() {
  const saveButton = document.querySelector('[data-action="rule-save"]');
  saveButton?.toggleAttribute('disabled', !canSaveRule(rulesUi, currentSavedRule()));
  if (saveButton && !rulesUi.polish) saveButton.textContent = rulesUi.editingId ? '保存修改' : '保存规则';
  document.querySelector('[data-action="rule-polish"]')?.toggleAttribute('disabled', !canUnderstandRule(rulesUi));
}

function setRuleHint(text) {
  rulesUi.hint = text;
  const line = document.getElementById('rules-hint');
  if (line) line.textContent = ruleTextTooLong(rulesUi.draft) ? '规则超过 ' + MAX_RULE_TEXT + ' 字上限，请缩短后再发送。' : text;
}

function showRuleCandidate(text) {
  const box = document.getElementById('rules-candidate');
  const label = document.getElementById('rules-candidate-text');
  if (!box || !label) return;
  label.textContent = text;
  box.hidden = false;
}

function hideRuleCandidate() {
  const box = document.getElementById('rules-candidate');
  if (box) box.hidden = true;
}

// 离线假实现不发送任何内容，不需要授权；真实线路要先得到作者同意。
function rulesNeedConsent(provider) {
  return provider.id !== 'fake';
}

function resetRuleEditor() {
  clearTimeout(rulesTimer);
  rulesCompletion = null;
  rulesUi = createRulesUi();
}

function currentSavedRule() {
  return rulesOf(project()).items.find((item) => item.id === rulesUi.editingId);
}

function renderRules(focusSelector) {
  if (!rulesDialog) return;
  const active = document.activeElement;
  const areaWasActive = active?.id === 'rule-draft';
  const selection = areaWasActive ? [active.selectionStart, active.selectionEnd] : null;
  const oldScroll = rulesDialog.querySelector('.rules-scroll');
  const previousMode = oldScroll?.dataset.mode;
  const offset = oldScroll?.scrollTop ?? 0;
  const optionsOpen = rulesDialog.querySelector('.rules-options')?.open;
  const book = project();
  rulesDialog.innerHTML = rulesWorkspace(book, rulesOf(book), rulesUi, rulesProviders());
  const newScroll = rulesDialog.querySelector('.rules-scroll');
  if (previousMode === newScroll.dataset.mode) {
    newScroll.scrollTop = offset;
    if (optionsOpen) rulesDialog.querySelector('.rules-options').open = true;
  }
  if (areaWasActive) {
    const area = document.getElementById('rule-draft');
    area?.focus({ preventScroll: true });
    if (selection) area?.setSelectionRange(...selection);
  } else if (focusSelector || (active && active !== document.body && !active.isConnected && rulesDialog.open)) {
    rulesDialog.querySelector(focusSelector || '[data-action="rules-close"]')?.focus({ preventScroll: true });
  }
}

function openRules() {
  if (rulesOpen) return;
  rulesOpen = true;
  renderRules();
  rulesDialog?.showModal();
  document.querySelector('.rules-button')?.setAttribute('aria-pressed', 'true');
  rulesDialog?.querySelector('[data-action="rules-close"]')?.focus();
}

function closeRules() {
  if (!rulesOpen) return;
  rulesOpen = false;
  resetRuleEditor();
  rulesDialog?.close();
  const trigger = document.querySelector('.rules-button');
  trigger?.setAttribute('aria-pressed', 'false');
  trigger?.focus({ preventScroll: true });
}

rulesDialog?.addEventListener('cancel', (event) => { event.preventDefault(); closeRules(); });

function changeRuleDraft(text) {
  if (text === rulesUi.draft) return;
  rulesUi.draft = text;
  rulesUi.revision++;
  rulesUi.polish = null;
  document.querySelector('.rules-polish')?.remove();
  dropStaleCandidate(rulesUi);
  hideRuleCandidate();
  if (rulesUi.pending !== 'polish') setRuleHint('');
  syncRuleButtons();
}

function scheduleRuleSuggest() {
  clearTimeout(rulesTimer);
  if (!rulesOpen || !rulesUi.editing || !canSuggest(rulesUi, rulesOf(project()).settings)) return;
  const owner = rulesUi;
  rulesTimer = setTimeout(() => { if (owner === rulesUi) void requestRuleCompletion(); }, SUGGEST_DELAY);
}

async function requestRuleCompletion() {
  const book = project();
  const provider = rulesProviderFor(book);
  const owner = rulesUi;
  const draft = owner.draft;
  if (!rulesOpen || !rulesUi.editing || !canSuggest(rulesUi, rulesOf(book).settings)) return;
  if (rulesNeedConsent(provider) && !modelConsent) {
    setRuleHint('自动建议要先允许发送创作资料：点一次「发送给助手理解」，或在写作台发起一次 AI 操作。');
    return;
  }
  const ticket = {};
  rulesCompletion = ticket;
  rulesUi.pending = 'complete';
  syncRuleButtons();
  try {
    const result = await provider.complete({ draft, existingRules: enabledRuleTexts(book) });
    if (owner !== rulesUi || rulesCompletion !== ticket || !rulesOf(book).settings.autoSuggest || owner.composing) return;
    const text = typeof result?.text === 'string' ? result.text.trim() : '';
    const candidate = { text, forDraft: draft };
    if (isFreshCandidate(candidate, owner.draft)) {
      if (applyCandidate(draft, candidate) === draft) {
        rulesUi.candidate = null;
        hideRuleCandidate();
        setRuleHint('这条补全会超过 ' + MAX_RULE_TEXT + ' 字上限，未插入草稿。');
        return;
      }
      rulesUi.candidate = candidate;
      showRuleCandidate(text);
    }
  } catch {
    if (owner !== rulesUi || rulesCompletion !== ticket || owner.draft !== draft) return;
    // 自动建议失败不影响手写：安静收起，不弹窗、不抢焦点。
    rulesUi.candidate = null;
    hideRuleCandidate();
    setRuleHint('自动建议这次没成功，手写不受影响。');
  } finally {
    if (owner === rulesUi && rulesCompletion === ticket) { owner.pending = null; syncRuleButtons(); }
  }
}

async function requestRulePolish() {
  const book = project();
  const owner = rulesUi;
  const draft = owner.draft;
  const revision = owner.revision;
  const text = draft.trim();
  const isCurrent = () => rulesOpen && project() === book && owner === rulesUi && owner.revision === revision && owner.draft === draft && !owner.composing;
  if (!isCurrent() || !canUnderstandRule(owner)) return;
  if (!modelConsent) { ensureModelConsent(() => { if (isCurrent()) void requestRulePolish(); }); return; }
  clearTimeout(rulesTimer);
  owner.candidate = null;
  hideRuleCandidate();
  owner.polish = null;
  document.querySelector('.rules-polish')?.remove();
  setRuleHint('正在等待助手理解…');
  rulesCompletion = null;
  owner.pending = 'polish';
  syncRuleButtons();
  try {
    const result = await rulesUnderstandingProvider.polish({ text });
    if (!isCurrent()) return;
    owner.polish = { ...result, original: text, forDraft: draft, revision };
    setRuleHint(result.kind === 'suggestion' ? '助手已理解，你可以确认保存。' : '补充说明后再发送。');
    owner.pending = null;
    renderRules('[data-action="rule-polish"]');
  } catch (error) {
    if (!isCurrent()) return;
    setRuleHint(error instanceof Error ? `助手未能理解：${error.message} 草稿未改动。` : '助手未能理解，草稿未改动。');
  } finally {
    if (owner === rulesUi && owner.pending === 'polish') {
      owner.pending = null;
      if (!isCurrent()) setRuleHint('草稿已变化，请重新发送给助手理解。');
      syncRuleButtons();
    }
  }
}

const rulesActions = {
  'rules-close': closeRules,
  'rule-new': () => {
    if (!rulesOpen || rulesUi.editing || rulesOf(project()).items.length >= MAX_RULES) return;
    resetRuleEditor();
    rulesUi.editing = true;
    renderRules('#rule-draft');
  },
  'rule-save': () => {
    if (!rulesOpen || !canSaveRule(rulesUi, currentSavedRule())) return;
    const book = project();
    const editing = rulesUi.editingId;
    const text = rulesUi.polish.adopted ? rulesUi.polish.rule : rulesUi.polish.original;
    const saved = editing ? updateRule(book, editing, text) : addRule(book, text);
    if (!saved) { notice(rulesOf(book).items.length >= MAX_RULES ? `规则最多 ${MAX_RULES} 条。` : '规则内容不能为空。'); return; }
    resetRuleEditor();
    saveAndRender(editing ? '规则已更新。' : '规则已保存并启用。');
  },
  'rule-edit': (id) => {
    if (!rulesOpen || rulesUi.editing) return;
    const rule = rulesOf(project()).items.find((item) => item.id === id);
    if (!rule) return;
    resetRuleEditor();
    Object.assign(rulesUi, { editing: true, draft: rule.text, editingId: id });
    renderRules('#rule-draft');
    const area = document.getElementById('rule-draft');
    if (area) { area.focus({ preventScroll: true }); area.setSelectionRange(area.value.length, area.value.length); }
  },
  'rule-cancel': () => { resetRuleEditor(); renderRules('[data-action="rule-new"]'); },
  'rule-toggle': (id) => {
    const rule = rulesOf(project()).items.find((item) => item.id === id);
    if (!rule) return;
    const next = setRuleEnabled(project(), id, !rule.enabled);
    saveAndRender(next?.enabled ? '规则已启用，会随续写与段落修订发给模型。' : '规则已停用，不再进入模型输入。');
  },
  'rule-insert': () => {
    if (!isFreshCandidate(rulesUi.candidate, rulesUi.draft)) { rulesUi.candidate = null; hideRuleCandidate(); return; }
    if (!rulesOpen || rulesUi.composing || rulesUi.pending === 'polish') return;
    const next = applyCandidate(rulesUi.draft, rulesUi.candidate);
    if (next === rulesUi.draft) {
      setRuleHint('这条补全会超过 ' + MAX_RULE_TEXT + ' 字上限，未插入草稿。');
      return;
    }
    changeRuleDraft(next);
    rulesUi.candidate = null;
    hideRuleCandidate();
    const area = document.getElementById('rule-draft');
    if (area) { area.value = rulesUi.draft; area.focus({ preventScroll: true }); area.setSelectionRange(area.value.length, area.value.length); }
    syncRuleButtons();
  },
  'rule-dismiss': () => { rulesUi.candidate = null; hideRuleCandidate(); },
  'rule-polish': () => { void requestRulePolish(); },
  'rule-polish-adopt': () => {
    const result = rulesUi.polish;
    if (!rulesOpen || rulesUi.composing || rulesUi.pending === 'polish' || result?.kind !== 'suggestion'
      || result.revision !== rulesUi.revision || result.forDraft !== rulesUi.draft || result.adopted || result.rule === result.original) return;
    if (!validRuleText(result.rule)) {
      setRuleHint('助手建议无效，请重新发送。');
      return;
    }
    changeRuleDraft(result.rule);
    rulesUi.polish = { ...result, adopted: true, forDraft: rulesUi.draft, revision: rulesUi.revision };
    setRuleHint('已采用建议，尚未保存。');
    renderRules('[data-action="rule-save"]');
  }
};
Object.assign(actions, rulesActions);

// 段落选择与焦点句：点选、Shift+点击框选多段、框选一句作为焦点提示。
app.addEventListener('mouseup', (event) => {
  if (!reviewMode || event.target.closest('button, input, textarea, select, form, a, summary, details, .review-bar')) return;
  const row = event.target.closest('[data-review="para"]');
  if (!row) return;
  const paragraphs = reviewState?.chapter?.paragraphs ?? [];
  const paraId = row.dataset.paraId;
  const selection = window.getSelection();
  const text = selection ? selection.toString().trim() : '';
  const textElement = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest('[data-review="text"]') ?? null;
  if (text) {
    const anchorEl = textElement(selection.anchorNode);
    const focusEl = textElement(selection.focusNode);
    if (anchorEl && anchorEl === focusEl) {
      reviewUi.focus = { paraId, text };
      reviewUi.selection = { startId: paraId, endId: paraId };
      selection.removeAllRanges();
      render();
      return;
    }
    if (event.shiftKey && reviewUi.selection) {
      // Shift+点击跨段：浏览器会把它变成跨段文字选区，这里按段落组处理。
      reviewUi.selection = orderedSelection(paragraphs, reviewUi.selection.startId, paraId) ?? { startId: paraId, endId: paraId };
      reviewUi.focus = null;
      selection.removeAllRanges();
      render();
      return;
    }
    notice('焦点句只能框选在同一段内；跨段请先点一段，再 Shift+点击另一段。');
    render();
    return;
  }
  reviewUi.selection = event.shiftKey && reviewUi.selection
    ? orderedSelection(paragraphs, reviewUi.selection.startId, paraId) ?? { startId: paraId, endId: paraId }
    : { startId: paraId, endId: paraId };
  reviewUi.focus = null;
  render();
});

document.addEventListener('pointerdown', (event) => {
  if (event.target.closest('.topbar, .bottom-bar, .paper') && event.target.closest('[data-action]') && !dock) rememberEditor();
});

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (target && Object.hasOwn(actions, target.dataset.action)) actions[target.dataset.action](target.dataset.value, target.dataset);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !dialog.open && !rulesOpen) {
    if (dock) actions['close-dock']();
    else if (focused) actions.focus();
    else if (directoryOpen) actions.directory();
  }
  if (event.key === 'Enter' && !event.isComposing && event.target.id === 'directory-search') {
    document.querySelector('.chapter-nav .chapter-tab')?.click();
  }
});

dialog.addEventListener('change', async (event) => {
  const file = event.target.id === 'backup-file' ? event.target.files[0] : null;
  if (!file) return;
  try {
    if (file.size > maxBackup) throw new Error('备份过大，最多支持 32 MB。');
    const raw = await file.text();
    if (event.target.isConnected && dialog.open) previewBackup(raw, '本地 JSON 文件');
  } catch (error) { notice(error.message); }
});

rulesDialog?.addEventListener('change', (event) => {
  if (event.target.id === 'rules-provider') { if (setRulesProvider(project(), event.target.value)) saveAndRender('已切换规则模型'); return; }
  if (event.target.id === 'rules-auto') {
    const on = setAutoSuggest(project(), event.target.checked);
    persist();
    updateSaveIndicator();
    if (!on) { clearTimeout(rulesTimer); rulesUi.candidate = null; hideRuleCandidate(); }
    return;
  }
});

app.addEventListener('change', (event) => {
  if (event.target.id === 'review-provider') { void reviewOp('setProvider', { providerId: event.target.value }, '已切换修订模型'); return; }
  if (event.target.closest('#review-ann-form')) {
    syncAnnotationForm();
    if (event.target.id === 'review-type' || event.target.id === 'review-ref-chapter') {
      reviewUi.annForm.errors = [];
      if (event.target.id === 'review-ref-chapter') reviewUi.annForm.refParaId = '';
      render();
    }
    return;
  }
  if (event.target.name === 'fact-source' && view === 'library' && group === '事实账本') {
    factChapterId = event.target.value;
    render();
    app.querySelector('[name="fact-source"]')?.focus();
  }
});

dialog.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!modalSubmit) return;
  const submitter = event.submitter;
  const form = event.target;
  if (submitter) submitter.disabled = true;
  try {
    const message = await modalSubmit(new FormData(form));
    if (form.isConnected && dialog.open) dialog.close();
    saveAndRender(message);
  } catch (error) {
    const line = form.querySelector('.form-error');
    if (line) { line.textContent = error.message; line.hidden = false; }
  } finally { if (submitter) submitter.disabled = false; }
});

app.addEventListener('submit', (event) => {
  if (event.target.id === 'review-ann-form') { event.preventDefault(); void submitAnnotation(); return; }
  if (event.target.id !== 'composer') return;
  event.preventDefault();
  const text = new FormData(event.target).get('prompt').trim();
  if (text) assistantSend(text);
});

app.addEventListener('input', (event) => {
  const element = event.target;
  if (element.id === 'review-reject-reason') { if (reviewUi.rejectDraft) reviewUi.rejectDraft.reason = element.value; return; }
  if (element.closest('#review-ann-form')) { syncAnnotationForm(); return; }
  if (element.id === 'assistant-input') { session().draft = element.value; return; }
  if (element.id === 'directory-search') {
    directoryQuery = element.value;
    const rail = document.querySelector('.chapter-nav');
    rail.innerHTML = directoryRows(project(), chapter());
    rail.scrollTop = 0;
    return;
  }
  if (element.id === 'draft-brief') {
    chapter().writingBrief = element.value;
    persist();
    updateSaveIndicator();
    const feedback = document.querySelector('.review-feedback');
    if (feedback && !reviewIsCurrent(project(), chapter())) feedback.remove();
    return;
  }
  if (element.id !== 'manuscript') return;
  resizeEditor(element);
  if (event.isComposing) return;
  saveManuscript(element);
});

function saveManuscript(element) {
  const current = chapter();
  if (element.readOnly || !current || current.pendingDraft) return;
  const changed = current.body !== element.value;
  writeBody(current, element.value);
  if (changed) {
    delete current.aiReview;
    document.querySelector('.review-feedback')?.remove();
  }
  persist();
  const words = document.querySelector('[data-count]');
  if (words) words.textContent = `${fmt(countWords(element.value))} 字`;
  updateSaveIndicator();
  document.querySelector('.chapter-kicker .chapter-state').textContent = chapterStatus(current);
  const row = document.querySelector('.chapter-nav [aria-current="page"] .chapter-row-state');
  if (row) { row.dataset.state = chapterStatus(current); row.textContent = chapterStatus(current); }
  if (changed) document.querySelector('.workflow-card').outerHTML = writingWorkflow(project(), current);
}

function updateSaveIndicator() {
  const indicator = document.querySelector('[data-saved]');
  if (indicator) indicator.innerHTML = `<span class="save-dot">${icon(saved ? 'check' : 'close')}</span>${saveCaption()}`;
}

rulesDialog?.addEventListener('input', (event) => {
  if (event.target.id !== 'rule-draft') return;
  changeRuleDraft(event.target.value);
  if (!event.isComposing) scheduleRuleSuggest();
});

rulesDialog?.addEventListener('compositionstart', (event) => {
  if (event.target.id !== 'rule-draft') return;
  // 输入法组合期间不请求补全：避免把拼音当成草稿去问模型。
  rulesUi.composing = true;
  syncRuleButtons();
  clearTimeout(rulesTimer);
});

app.addEventListener('compositionend', (event) => {
  if (event.target.id === 'manuscript') saveManuscript(event.target);
});

rulesDialog?.addEventListener('compositionend', (event) => {
  if (event.target.id !== 'rule-draft') return;
  rulesUi.composing = false;
  changeRuleDraft(event.target.value);
  syncRuleButtons();
  scheduleRuleSuggest();
});

window.addEventListener('resize', () => {
  const area = document.getElementById('manuscript');
  if (area) resizeEditor(area);
});

render();
void modelStatus().then((status) => {
  modelConnection = status;
  refreshAi(project());
});

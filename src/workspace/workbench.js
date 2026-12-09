import { projectPage, editProject } from '../project/project-view.js';
import { chapterPage, directoryRows, editChapter } from '../chapters/chapter-views.js';
import { libraryPage, editEntry, editFact } from '../story-library/library-view.js';
import { threadsPage, editThread } from '../foreshadowing/thread-view.js';
import { contextDock } from '../manuscript/chapter-context-view.js';
import { editor, writingWorkflow } from '../manuscript/manuscript-view.js';
import { assistantDock } from '../assistant/assistant-view.js';
import { field, memo, select, requireText } from '../shared/ui/fields.js';
import { seed } from '../project/example-project.js';
import { icon } from '../shared/ui/icons.js';
import { entryGroups, stageMove, applyPlanProposal, assistantSnapshot, stageBatch, stageBootstrap, canBootstrap } from '../project/project-model.js';
import { id, countWords, chapterNumber, chapterLabel, writeBody, saveVersion, chapterStatus, workflowStages } from '../chapters/chapter-model.js';
import { chapterContext } from '../manuscript/chapter-context.js';
import { demoContinuation, stageDraft, draftContext, queueDraft, draftIsCurrent, approveChapter, applyDraft } from '../manuscript/draft-workflow.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { modelStatus, generate, parsePlan, projectInput, assistantInput } from '../model-access/client.js';
import { gateway, lines } from '../model-access/routes.js';
import { legacyStorageKey } from '../project-transfer/backup.js';
import { createProjectTransfer } from '../project-transfer/transfer-ui.js';
import { localTool, toolMap, validateTool } from '../assistant/tools.js';
import { factCandidates } from '../story-library/continuity.js';
import { escape, fmt, badge, button } from '../shared/ui/dom.js';
import { openReview, runReviewOp, pendingProposals } from '../review/bridge.mjs';
import { createReviewUi, resetReviewUi, orderedSelection, selectedRange } from '../review/review-ui.js';
import { reviewDock } from '../review/review-view.js';
import { createRulesEditor } from '../writing-rules/rules-editor.js';
import { rulesPromptInput } from '../writing-rules/bridge.mjs';

const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
const rulesDialog = document.getElementById('rules-dialog');
const toast = document.getElementById('toast');
const storageKey = legacyStorageKey;
const desktop = globalThis.zhijianDesktop;
const canClearData = (await desktop?.canClearData?.())?.value === true;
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
let latestSave;
let toastTimer;
let modalSubmit;
let editorMemory;
let modelConnection = { mode: 'loading' };
let modelConsent = false;
let reviewMode = false;        // 写作台是否处在「审阅」视图
let reviewUi = createReviewUi();
let reviewState = null;        // 审阅引擎的视图状态（进入审阅或每次操作后刷新）
const sessions = new Map();
const nav = [
  ['write', 'pen', '写作台'], ['outline', 'outline', '大纲'], ['chapters', 'files', '章节'],
  ['library', 'users', '资料'], ['threads', 'flag', '伏笔'],
];
const project = () => db.projects.find((item) => item.id === db.projectId);
const rulesEditor = createRulesEditor({
  rulesDialog, project, hasModelConsent: () => modelConsent, ensureModelConsent, saveAndRender, notice,
  persistRulePreference() { persist(); updateSaveIndicator(); },
});
const chapter = () => project().chapters.find((item) => item.id === db.chapterId);
const session = () => {
  if (!sessions.has(db.projectId)) sessions.set(db.projectId, { messages: [], proposal: null, draft: '', job: null, chapterFeedback: new Map() });
  return sessions.get(db.projectId);
};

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
    latestSave = desktop.save(JSON.stringify(db)).then((result) => finishDesktopSave(ticket, result.ok), () => finishDesktopSave(ticket, false));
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

function dockPanel(entering, inlineAssistant = false) {
  if (!dock) return '';
  const meta = { assistant: ['AI 助手', 'sparkle'], review: ['批注', 'check'], context: ['章节资料', 'book'] }[dock] ?? ['章节资料', 'book'];
  const body = dock === 'context' ? `<div class="dock-scroll">${contextDock(project(), chapter())}</div>` : dock === 'review' ? reviewDock(reviewState, reviewUi, project()) : assistantDock(project(), session(), desktop, modelConnection);
  return `<aside class="dock ${entering && !inlineAssistant ? 'dock-entering' : ''}${inlineAssistant ? ' assistant-inline' : ''}" id="tool-dock" data-dock="${dock}" aria-label="${meta[0]}"><header class="dock-bar"><h2>${icon(meta[1])} <span>${meta[0]}</span>${dock === 'assistant' ? badge('实验性') : ''}</h2>${button('', 'close-dock', { graphic: 'close', style: 'icon-button', title: '关闭面板' })}</header>${body}</aside>`;
}

function statusBar() {
  const current = chapter();
  return `<footer class="bottom-bar"><div class="statusbar"><span class="save-state" data-saved><span class="save-dot">${icon(saved ? 'check' : 'close')}</span>${saveCaption()}</span>${view === 'write' && current ? `<span class="status-divider"></span><span class="status-count"><span data-count>${fmt(countWords(current.body))} 字</span><span class="word-goal"> / 目标 ${fmt(current.goal)} 字</span></span>` : ''}</div></footer>`;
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

function workflowState(book, current) {
  return {
    state: session(), reviewUi,
    review: current && reviewIsCurrent(book, current) ? current.aiReview : null,
    proposals: current ? pendingProposals(db, current.id) : [],
  };
}

function render({ restoreFocus = false } = {}) {
  refreshReview();
  const book = project();
  const current = chapter();
  const inlineAssistant = view === 'write' && current && dock === 'assistant';
  const pages = {
    write: () => editor(book, current, { assistantPanel: inlineAssistant ? dockPanel(false, true) : '', directoryOpen, directoryQuery, editingChapter, reviewMode, reviewState, rulesOpen: rulesEditor.open, dock, focused, ...workflowState(book, current) }),
    project: () => projectPage(book),
    outline: () => chapterPage(book, true, filter),
    chapters: () => chapterPage(book, false, filter),
    library: () => libraryPage(book, group, factChapterId, db.chapterId, session()),
    threads: () => threadsPage(book),
  };
  // 审阅表单里的输入框在重绘后要保住焦点与光标。
  const active = document.activeElement;
  const keepId = active?.id && active.id !== 'manuscript' && active.closest?.('.review-dock, .review-proposals, .rules-dock') ? active.id : '';
  const keepRange = keepId && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  const previous = document.querySelector('.main-scroll');
  const railOffset = document.querySelector('.chapter-nav')?.scrollTop ?? 0;
  const oldPane = document.querySelector('.editor-pane .paper-content');
  const paneOffset = oldPane?.closest('.editor-pane').dataset.chapter === db.chapterId ? oldPane.scrollTop : 0;
  const key = `${db.projectId}:${view}:${view === 'write' ? db.chapterId : ''}`;
  const aiOffset = previous?.dataset.viewKey === key ? previous.querySelector('.ai-control-scroll')?.scrollTop ?? 0 : 0;
  const scrollTop = previous?.dataset.viewKey === key ? previous.scrollTop : 0;
  const openPanel = document.getElementById('tool-dock');
  const contextOffset = openPanel?.querySelector('.dock-scroll')?.scrollTop ?? 0;
  app.innerHTML = `<div class="workspace ${focused ? 'focus-mode' : ''}${dock === 'review' ? ' has-side-dock' : ''}">${header()}<main class="main-scroll" id="main" data-view-key="${escape(key)}">${pages[view]()}</main>${statusBar()}${inlineAssistant ? '' : dockPanel(openPanel?.dataset.dock !== dock)}</div>`;
  const rail = document.querySelector('.chapter-nav');
  if (rail) {
    rail.scrollTop = railOffset;
    const selected = rail.querySelector('[aria-current]')?.getBoundingClientRect();
    const bounds = rail.getBoundingClientRect();
    if (selected && selected.top < bounds.top) rail.scrollTop -= bounds.top - selected.top;
    if (selected && selected.bottom > bounds.bottom) rail.scrollTop += selected.bottom - bounds.bottom;
  }
  const pane = document.querySelector('.editor-pane .paper-content');
  const area = document.getElementById('manuscript');
  if (area) {
    resizeEditor(area);
    if (editorMemory?.chapterId === db.chapterId) {
      area.setSelectionRange(editorMemory.start, editorMemory.end);
      if (restoreFocus && editorMemory.active) area.focus({ preventScroll: true });
    }
  }
  if (pane) pane.scrollTop = paneOffset;
  const aiScroller = document.querySelector('.ai-control-scroll');
  if (aiScroller) aiScroller.scrollTop = aiOffset;
  const feed = document.getElementById('assistant-scroll');
  if (feed) feed.scrollTop = feed.scrollHeight;
  document.querySelector('.main-scroll').scrollTop = scrollTop;
  const contextScroller = document.querySelector('.dock-scroll');
  if (contextScroller) contextScroller.scrollTop = contextOffset;
  if (rulesEditor.open) rulesEditor.render();
  if (keepId && !rulesEditor.open) {
    const kept = document.getElementById(keepId);
    if (kept) {
      kept.focus({ preventScroll: true });
      if (keepRange && typeof kept.setSelectionRange === 'function') kept.setSelectionRange(keepRange[0], keepRange[1]);
    }
  }
}

function showDialog(title, contents, submit = null, submitLabel = '保存') {
  modalSubmit = submit;
  dialog.innerHTML = `<form class="dialog-form"><div class="dialog-head"><h2 id="dialog-title">${escape(title)}</h2>${button('', 'close-dialog', { graphic: 'close', title: '关闭', style: 'icon-button' })}</div><div class="dialog-body">${contents}<p class="form-error" role="alert" hidden></p></div>${submit ? `<div class="dialog-actions">${button('取消', 'close-dialog', { style: 'ghost' })}${button(submitLabel, '', { style: 'primary', type: 'submit' })}</div>` : ''}</form>`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('input, textarea, select, .dialog-body button')?.focus();
}

function showProjectEditor(book) {
  editProject(book, { showDialog, addProject(newBook) {
    db.projects.push(newBook);
    selectProject(newBook.id);
    view = 'project';
  } });
}

const showChapterEditor = (current) => editChapter(project(), current, { showDialog, openChapter });
const showThreadEditor = (current) => editThread(project(), current, showDialog);
const showEntryEditor = (key) => editEntry(project(), key, group, { notice, showDialog });
const showFactEditor = (chapterId, existing = null, candidate = null) => editFact(project(), chapterId, existing, candidate, {
  notice, showDialog,
  discardCandidate(key) { session().factBatch.items = session().factBatch.items.filter((item) => item.key !== key); },
});

function selectProject(key) {
  const current = db.projects.find((item) => item.id === key);
  if (!current) return;
  if (key !== db.projectId) rulesEditor.reset();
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

function activateImportedWorkspace(workspace) {
  rulesEditor.reset();
  db = workspace;
  view = db.chapterId ? 'write' : 'project';
  editingChapter = '';
  directoryOpen = false;
  directoryQuery = '';
  focused = false;
  dock = '';
  editorMemory = null;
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
  showDialog('模型线路', `<p>统一接口：<code>${escape(gateway)}</code></p><div class="route-settings">${Object.values(lines).map(({ name, model, purpose }) => `<div><strong>${name} · ${model}</strong><p>${purpose}</p></div>`).join('')}</div><label>${configured ? '替换 API 密钥' : 'API 密钥'}<input name="key" type="password" maxlength="1024" required autocomplete="off" spellcheck="false" placeholder="${configured ? '已加密保存 · 不回显' : '输入自己的 API 密钥'}"></label><p>密钥由系统加密保存。此处不会自动发起模型请求。</p>${configured || modelConnection.mode === 'invalid' ? button('清除本机密钥', 'clear-model-key', { style: 'ghost' }) : ''}${canClearData ? button('清除数据', 'clear-data', { style: 'ghost' }) : ''}`, async (values) => {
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
      if (result.tool) {
        if (book !== project() || result.tool.view !== view || result.tool.chapterId !== db.chapterId || dock !== 'assistant' || dialog.open || rulesEditor.open) throw new Error('工作区位置已变，请重新请求。');
        state.job = null;
        appendMessage(state, 'system', result.message);
        render();
        try { runAssistantTool(result.tool.plan); } catch (error) { appendMessage(state, 'system', error.message); refreshAi(book); }
        return;
      }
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
      showDialog('助手操作清单', `<p>试试「给第三章建一个伏笔」或「整理当前章纲」。助手可以导航或打开操作、预填内容，但不能代替作者定稿，也不能读取密钥。</p><ul class="backup-preview">${Array.from(toolMap.values(), ([, label]) => `<li>${escape(label)}</li>`).join('')}</ul>`);
      return;
    }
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
      validateTool(plan, { db, book, chapter: current });
      return { tool: { plan, view: fromView, chapterId: fromChapter }, message: '已核对助手操作。' };
    }
    if (plan.kind === 'changes') {
      const proposal = stageBatch(book, plan.items);
      if (proposal) return { proposal, message: '已整理待审阅的变更。尚未写入作品。' };
    }
    throw new Error('模型建议使用未支持的操作，或引用了无效目标。作品没有改动。');
  });
}

function runAssistantTool(plan) {
  const book = project();
  const current = chapter();
  const { level, label } = validateTool(plan, { db, book, chapter: current });
  const execute = () => dispatchAction(plan.tool, plan.id, plan.tool === 'restore' ? { assistantConfirmed: true } : plan.fields);
  if (level === 'read') { execute(); return; }
  const scope = book.chapters.find((item) => item.id === plan.id) ?? current;
  const fingerprint = () => JSON.stringify([scope, book.rules, book.review, book.chapters.map((item) => item.id)]);
  const before = fingerprint();
  const oldRule = book.rules?.items.find((item) => item.id === plan.id);
  const change = book.review?.proposals?.find((item) => item.id === plan.fields?.proposal)?.changes.find((item) => item.id === plan.fields?.change);
  const preview = plan.fields?.text ?? plan.fields?.body ?? change?.after ?? (plan.tool === 'approve-chapter' ? current.pendingDraft.after : null);
  const target = book.title + (plan.tool.startsWith('rule-') || !scope ? '' : ' / ' + scope.title) + (plan.id ? ' · ' + plan.id : '');
  showDialog('将要执行的操作', '<p><strong>' + escape(label) + '</strong></p><p>影响范围：' + escape(target) + '</p>' + [oldRule?.text, preview].filter(Boolean).map((item) => '<p class="proposal-text">' + escape(item) + '</p>').join(''), async () => {
    if (project() !== book || chapter() !== current || before !== fingerprint()) throw new Error('操作目标已变化，请重新请求。');
    validateTool(plan, { db, book, chapter: current });
    await execute();
    return false;
  }, '确认执行');
  dialog.querySelector('.dialog-actions [data-action="close-dialog"]')?.focus();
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

const { exportProject, importMenu, chooseBackup, migrationOptions, download, importBrowserFile } = createProjectTransfer({
  desktop, dialog, project, workspace: () => db, activateImportedWorkspace, showDialog, notice,
});

const actions = {
  navigate: (key) => { view = key; focused = false; if (dock === 'context' && view !== 'write') dock = ''; render(); },
  write: (key) => { openChapter(key); saveAndRender(); document.getElementById('chapter-heading')?.focus({ preventScroll: true }); },
  'search-chapters': (query) => { if (!chapter()) return; view = 'write'; focused = false; directoryOpen = true; directoryQuery = query; render(); document.getElementById('directory-search')?.focus(); },
  'chapter-context': () => { if (chapter()) { view = 'write'; dock = 'context'; render(); } },
  'rules-open': () => rulesEditor.show(),
  'save-manuscript': (_key, { body }) => {
    const current = chapter();
    if (!current || current.pendingDraft || current.body === body) return;
    if (protectedSecrets(project(), current).some((secret) => body.includes(secret) && !current.body.includes(secret))) throw new Error('正文包含尚未到回收时点的伏笔真相。');
    updateManuscript(current, body, '助手改写前');
    saveAndRender('正文已更新，改写前版本可在版本历史恢复。');
  },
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
    if (key === 'rules') { rulesEditor.show(); return; }
    if (key === 'assistant' && dock === key) { actions['close-dock'](); return; }
    dock = dock === key ? '' : key;
    render({ restoreFocus: !dock });
    if (dock) document.querySelector('.dock-bar button')?.focus({ preventScroll: true });
  },
  'close-dock': () => {
    const assistantTrigger = dock === 'assistant' && document.querySelector('.ai-button');
    const trigger = assistantTrigger ? '.ai-button' : dock === 'context' ? '.context-button' : '';
    dock = '';
    render({ restoreFocus: !assistantTrigger });
    if (trigger && (assistantTrigger || !editorMemory?.active || view !== 'write')) document.querySelector(trigger)?.focus({ preventScroll: true });
  },
  'add-chapter': () => showChapterEditor(),
  'edit-chapter': (key) => showChapterEditor(project().chapters.find((item) => item.id === key)),
  'edit-thread': (key) => showThreadEditor(project().threads.find((item) => item.id === key)),
  'edit-entry': showEntryEditor,
  ledger: () => { view = 'library'; group = '事实账本'; factChapterId = db.chapterId; dock = ''; render(); },
  'add-fact': (key) => showFactEditor(key),
  'extract-facts': extractFacts,
  'edit-fact': (key) => {
    const fact = project().facts?.find((item) => item.id === key);
    if (fact) showFactEditor(fact.chapterId, fact);
  },
  'review-fact': (key) => {
    const batch = session().factBatch;
    const candidate = batch?.items.find((item) => item.key === key);
    if (candidate && project().chapters.some((chapter) => chapter.id === batch.chapterId && chapter.version === batch.revision)) showFactEditor(batch.chapterId, null, candidate);
  },
  'edit-project': () => showProjectEditor(project()),
  'model-settings': modelSettings,
  'clear-data': () => {
    if (!canClearData) return;
    showDialog('清除数据', '<p>下次启动时将永久清除所有本机作品、批注、写作规则、模型密钥和缓存。开发版同时删除仓库根目录的 .env。操作无法撤销，建议先导出备份。</p><label>请输入「清除」<input name="clear-confirmation" required autocomplete="off" spellcheck="false" maxlength="2"></label>', async (values) => {
      const result = await desktop.clearData(values.get('clear-confirmation'));
      if (!result.ok) throw new Error(result.error);
    }, '清除并重启');
    const input = dialog.querySelector('[name="clear-confirmation"]');
    const submit = dialog.querySelector('[type="submit"]');
    submit.disabled = true;
    input.addEventListener('input', () => { submit.disabled = input.value !== '清除'; });
  },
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
  'new-project': () => showProjectEditor(),
  switcher: () => showDialog('切换作品', `<div class="switch-list">${db.projects.map((item) => button(item.title, 'pick-project', { value: item.id, graphic: item.id === db.projectId ? 'check' : 'book', style: 'toolbar' })).join('')}</div><div class="row-actions">${button('新建作品', 'new-project', { graphic: 'plus', style: 'primary' })}${button('导入作品', 'import', { style: 'toolbar' })}</div>`),
  'pick-project': (key) => { dialog.close(); selectProject(key); saveAndRender(); },
  filter: (key) => { filter = key; if (view !== 'outline') view = 'chapters'; render(); },
  group: (key) => { group = key; view = 'library'; render(); },
  'reorder-up': (key) => reorder(key, -1),
  'reorder-down': (key) => reorder(key, 1),
  'close-dialog': () => dialog.close(),
  export: exportProject,
  import: importMenu,
  'import-file': chooseBackup,
  migrate: migrationOptions,
  'cancel-migration': () => dialog.close(),
  download,
  history,
  snapshot: () => {
    saveVersion(chapter(), '手动快照');
    const ok = persist();
    history();
    notice(ok ? '已保存当前快照' : '快照尚未保存到本地');
  },
  restore: (key, data) => {
    const current = chapter();
    const item = current.history.find((candidate) => candidate.id === key);
    if (item && data?.assistantConfirmed === true) {
      updateManuscript(current, item.body, '恢复版本前');
      saveAndRender('正文已恢复');
      return;
    }
    if (item) showDialog('恢复此版本？', '<p>恢复前会先保存当前正文，你可以随时切换回来。</p>', () => {
      updateManuscript(current, item.body, '恢复版本前');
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
    const apply = proposal.kind === 'draft' ? applyDraft : applyPlanProposal;
    if (!apply(project(), proposal)) {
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
  'review-accept': (_value, data) => { return reviewOp('acceptChange', { proposalId: data.proposal, changeId: data.change }, '已接受并写入正文'); },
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
  'review-undo': (revisionId) => { return reviewOp('undoRevision', { revisionId }, '已撤销'); }
};
Object.assign(actions, reviewActions);

// ───────── 写作规则：手写、保存、启停、自动补全与整条润色 ─────────

Object.assign(actions, rulesEditor.actions);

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

function dispatchAction(name, value, data) {
  if (Object.hasOwn(actions, name)) return actions[name](value, data);
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (target) dispatchAction(target.dataset.action, target.dataset.value, target.dataset);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !dialog.open && !rulesEditor.open) {
    if (dock) actions['close-dock']();
    else if (focused) actions.focus();
    else if (directoryOpen) actions.directory();
  }
  if (event.key === 'Enter' && !event.isComposing && event.target.id === 'directory-search') {
    document.querySelector('.chapter-nav .chapter-tab')?.click();
  }
});

dialog.addEventListener('change', async (event) => {
  if (event.target.id === 'backup-file') await importBrowserFile(event.target);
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
    if (message !== false) saveAndRender(message);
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
    rail.innerHTML = directoryRows(project(), chapter(), directoryQuery);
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

function updateManuscript(current, body, snapshot) {
  const changed = current.body !== body;
  writeBody(current, body, snapshot);
  if (changed) delete current.aiReview;
  return changed;
}

function saveManuscript(element) {
  const current = chapter();
  if (element.readOnly || !current || current.pendingDraft) return;
  const changed = updateManuscript(current, element.value);
  if (changed) document.querySelector('.review-feedback')?.remove();
  persist();
  const words = document.querySelector('[data-count]');
  if (words) words.textContent = `${fmt(countWords(element.value))} 字`;
  updateSaveIndicator();
  document.querySelector('.chapter-kicker .chapter-state').textContent = chapterStatus(current);
  const row = document.querySelector('.chapter-nav [aria-current="page"] .chapter-row-state');
  if (row) { row.dataset.state = chapterStatus(current); row.textContent = chapterStatus(current); }
  if (changed) {
    const book = project();
    document.querySelector('.workflow-card').outerHTML = writingWorkflow(book, current, workflowState(book, current));
  }
}

function updateSaveIndicator() {
  const indicator = document.querySelector('[data-saved]');
  if (indicator) indicator.innerHTML = `<span class="save-dot">${icon(saved ? 'check' : 'close')}</span>${saveCaption()}`;
}

app.addEventListener('compositionend', (event) => {
  if (event.target.id === 'manuscript') saveManuscript(event.target);
});

window.addEventListener('resize', () => {
  const area = document.getElementById('manuscript');
  if (area) resizeEditor(area);
});

desktop?.onPrepareClose(async () => {
  while (saving) await latestSave;
  if (saved) document.body.inert = true;
  return saved;
});

render();
void modelStatus().then((status) => {
  modelConnection = status;
  refreshAi(project());
});

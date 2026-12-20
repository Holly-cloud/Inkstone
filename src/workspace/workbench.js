import { dialogCopy } from '../shared/ui/dialog.js';
import { failureCode, failureError, failureText, failureDiagnosticText, isInvalidResponseFailure, redactDiagnosticText } from '../model-access/failures.js';
import { capabilityPolicy, capabilityState } from './capability-policy.js';
import { htmlToPlainText, nativePlainText, normalizePastedText } from './clipboard-text.js';
import { formalWritingInput, formalHandoffInput, stageHandoff, applyFormalHandoff, replaceFormalManually, approveFormalChapter, canApproveFormal, canApproveCurrentBody, formalDraftStale, handoffCurrent, migrationCheckFor, writingFingerprint, refreshWritingChecks, validateFormalText, writingHandoffConflict, adoptHandoffActual, refreshPausedConflict, acknowledgeRecheck } from '../project/formal-writing.js';
import { handoffConflictHtml } from '../shared/ui/handoff-conflict.js';
import { rangeBudget, runFormalWriting } from '../project/formal-writing-queue.js';
import { formalCopyErrors } from '../project/formal-copy.js';
import { beginAppend, nextAppendBatch, stageAppendBatch, validateAppendPlan, releaseAppendPlan, cancelAppend } from '../project/formal-append.js';
import { formalView, isFirstPreparation } from '../project/formal-view.js';
import { isFormal, formalCanDraft, formalBasis, formalTask, formalModes, batchLabels, sendingScope, nextFormalBatch, nextFormalRequest, remainingSegmentCalls, inspectFormalReply, validateBatch, validateFormalPlan, applyPreparation, preparationComplete, preparationEditLocked, preparationLockMessage, updatePreparation, formalProgress, formalChainLabel, formalInput, formalInputProblem, hasImportedChapters, importedHandoffPending, importedHandoffIssues, volumeFunctions, arcTensions, arcEmotions } from '../project/formal-production.js';
import { MAX_MATERIAL_BYTES, MAX_MATERIAL_SUMMARY_BYTES, analyzeMaterial, formalImportIssue, materialAllowsBootstrap, materialBrief, materialKindLabel, materialSectionsPreview, materialUsageLabel, normalizeMaterialText, resolveMaterialUsage, utf8Bytes } from '../project/material.js';
import { bootstrapMaterialContext, formalContinuationSummary, formalWrittenScopeNote } from '../project/material-context.js';
import { runTrial, trialDirectory } from '../project/trial-production.js';
import { projectPage, editProject } from '../project/project-view.js';
import { bookKindLabel, bookKindTag } from '../project/book-kind.js';
import { outlinePage, directoryRows, editChapter } from '../chapters/chapter-views.js';
import { libraryPage, editEntry, editFact } from '../story-library/library-view.js';
import { threadsPage, editThread } from '../foreshadowing/thread-view.js';
import { contextDock, editCharacterState, editCharacterMention } from '../manuscript/chapter-context-view.js';
import { editor, lockedManuscript, writingWorkflow, changeLogBody, changeLine } from '../manuscript/manuscript-view.js';
import { assistantDock, artifactText, planArtifact } from '../assistant/assistant-view.js';
import { field, memo, select, requireText } from '../shared/ui/fields.js';
import { mountHome } from './home-view.js';
import { icon } from '../shared/ui/icons.js';
import { entryGroups, applyPlanProposal, assistantSnapshot, stageBatch, stageBatchProblem, stageBootstrap, canBootstrap } from '../project/project-model.js';
import { id, makeChapter, countWords, chapterNumber, chapterLabel, writeBody, saveVersion, chapterStatus, workflowStages } from '../chapters/chapter-model.js';
import { stageDraft, draftContext, queueDraft, draftIsCurrent, approveChapter } from '../manuscript/draft-workflow.js';
import { recordBodyWrite, replaceChapterBody, takeChanges, restoreChanges, revertCheck, revertBody } from '../manuscript/change-log.js';
import { ackFinding, checkChapter } from '../manuscript/prose-check/index.mjs';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { modelStatus, modelCatalog, modelRoles, setRoleLine, setLineModel, generate, parsePlan, projectInput, assistantInput, cloudLogin, cloudLogout, onModelFallbackNotice } from '../model-access/client.js';
import { diagnosisBody, modelPage } from '../model-access/model-view.js';
import { legacyStorageKey } from '../project-transfer/backup.js';
import { createProjectTransfer } from '../project-transfer/transfer-ui.js';
import { localTool, toolMap, validateTool, nativeReadPlan, readData } from '../assistant/tools.js';
import { nextAction, maxSteps, budgetText, stepText, toolFeed, suggestText, formalChangesText, pausedWritingText, assistantFailureMessage } from '../assistant/agent-loop.js';
import { guideStep, announceGuide } from '../assistant/guide.js';
import { beginTask, taskNote, taskStep, endTask, relativeTime, elapsedText } from '../assistant/task-model.js';
import { addTask, pruneTasks, updateTask, resumeTask, finishTask, markRead, deriveStartupTasks, tasksForProject } from '../tasks/task-log.js';
import { taskTrigger, taskPanel } from '../tasks/task-view.js';
import { historyLimits, toHistory } from '../assistant/session-model.js';
import { factCandidates } from '../story-library/continuity.js';
import { escape, fmt, button } from '../shared/ui/dom.js';
import { openReview, runReviewOp, pendingProposals } from '../review/bridge.mjs';
import { createReviewUi, resetReviewUi, orderedSelection, selectedRange, composerPlacement } from '../review/review-ui.js';
import { reviewDock } from '../review/review-view.js';
import { createRulesEditor } from '../writing-rules/rules-editor.js';
import { rulesPromptInput } from '../writing-rules/bridge.mjs';
import { traceView } from '../model-access/trace-structure.mjs';
import { createMigrationController } from '../book-migration/migration-client.js';
import { isMigrationChoice, isMigrationProject, migrationReadyFor } from '../book-migration/migration-model.mjs';
import { migrationRailGroup } from '../book-migration/migration-view.js';
import { prepDrawerContent, resolvePlanValue, resolveTimeline, sortTimelineEvents, STORY_FIELDS } from '../project/prep-drawer.js';
import { techniquePromptInput, techniqueDigestOf, techniquesOf, setChapterOverride, clearChapterOverride, techniqueUsage } from '../techniques/model.mjs';
import { originalityFindingKey, ackOriginality, originalityBlocked, chapterOriginalityReport, originalityGate } from '../techniques/originality.mjs';
import { ensureTechniqueSources } from '../techniques/source-cache.mjs';
import { createTechniqueEditor } from '../techniques/technique-editor.js';
import { parseUpdateNotes } from './update-notes.mjs';

const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
const rulesDialog = document.getElementById('rules-dialog');
const toast = document.getElementById('toast');
const storageKey = legacyStorageKey;
onModelFallbackNotice(message => notice(message));
const desktop = globalThis.zhijianDesktop;
let workspaceInitialized = false;
const canClearData = (await desktop?.canClearData?.())?.value === true;
let db = await load();
const recoveredBatchIds = [];
const recoveredMigrationIds = [];
for (const book of db.projects) {
  const batch = book.production?.writingBatch;
  if (batch?.state === 'running') {
    batch.state = 'paused';
    batch.reason = '上次运行中断；不会自动调用。可从已保存分段继续。';
    if (batch.extraction?.validated === true && typeof batch.extraction.body === 'string' && batch.attempt) delete batch.repair;
    else { delete batch.attempt; delete batch.extraction; delete batch.repair; }
    recoveredBatchIds.push(batch.id);
  }
  // 旧版暂停状态没有存冲突详情：启动时按当前章节重算一次，控制台与任务面板才能显示具体原因。
  refreshPausedConflict(book);
  // 旧档可能存着旧版逐条扩散的软提醒：打开时按当前规则重算一遍（仅软项收敛，硬项语义不变）。
  if (isFormal(book)) refreshWritingChecks(book);
  const importedHandoff = book.production?.importedHandoff;
  if (importedHandoff?.state === 'running') {
    importedHandoff.state = 'paused';
    importedHandoff.reason = '上次提取运行中断；不会自动调用。可重新提取。';
  }
  if (book.production?.preparation?.state === 'running') {
    book.production.preparation = { ...book.production.preparation, state: 'paused', reason: '上次准备运行中断；这一批没有保存，可重新发起本批。' };
  }
  if (book.production?.append?.running) delete book.production.append.running;
  if (book.migration?.mappingRunning) delete book.migration.mappingRunning;
  const analysis = book.migration?.analysis;
  if (analysis?.state === 'running') {
    // 渲染层运行中的分析任务会随退出/重载消失；残留在快照里的 running 复位为 paused，才能继续跑。
    analysis.state = 'paused';
    analysis.reason = '上次分析运行中断；已保存的批次保留，可点「继续分析」。';
    recoveredMigrationIds.push(book.id);
  }
}
let taskEntries = [];
let taskPanelOpen = false;
// 顶栏入口与右侧面板只投影当前作品的任务；切换作品后随 render 一起换成该作品的列表。
function visibleTasks() { return tasksForProject(taskEntries, db.projectId); }
let activeHandoff = null;
for (const book of db.projects) {
  for (const spec of deriveStartupTasks(book, { recoveredBatchIds, at: new Date().toISOString() })) {
    taskEntries = pruneTasks(addTask(taskEntries, spec));
  }
}
let normalDb = db;
let trialDb;
let trialJob;
let formalJob;
let closing = false;
if (canClearData && desktop.testTransports) {
  const result = await desktop.load(trialDirectory);
  if (!result.ok) { app.textContent = result.error; throw new Error(result.error); }
  trialDb = result.value ? JSON.parse(result.value) : { projects: [], projectId: '', chapterId: '' };
}
let view = 'home';
let home;
let switching = false;
let reviewing = 0;
const bookmarks = new WeakMap();
let committedContent;
let pendingContent;
let dock = '';
let assistantPosition;
let homeAssistantBook;
let directoryOpen = false;
let directoryQuery = '';
let resultTab = '';
let prepGroup = '';
let prepDrawer = null;
let prepDrawerTrigger = null;
let modelGroup = '';
// 计划应用后页面内容整体变了，沿用旧滚动位置会把顶部标题和主操作切掉。
let resetScroll = false;
let editingChapter = '';
let group = '人物';
let factChapterId = '';
let saved = true;
let saving = false;
let saveTicket = 0;
let latestSave;
let toastTimer;
// 任务视图的相对时间每秒自己走一格：整页重绘会打断正在输入的内容，所以只改这几个文本节点。
let taskClockTimer = null;
function tickTaskClock() {
  const clocks = document.querySelectorAll('[data-task-clock]');
  const panel = document.querySelector('[data-task-stale-after]');
  const prepLives = document.querySelectorAll('[data-prep-live]');
  const elapsedNodes = document.querySelectorAll('[data-task-elapsed]');
  const tabElapsedNodes = document.querySelectorAll('[data-tab-elapsed]');
  if (!clocks.length && !panel && !prepLives.length && !elapsedNodes.length && !tabElapsedNodes.length) { clearInterval(taskClockTimer); taskClockTimer = null; return; }
  const now = Date.now();
  for (const clock of clocks) clock.textContent = relativeTime(clock.dataset.taskClock, now);
  for (const node of elapsedNodes) node.textContent = elapsedText(node.dataset.taskElapsed, now);
  for (const node of tabElapsedNodes) node.textContent = elapsedText(node.dataset.tabElapsed, now);
  for (const live of prepLives) {
    const from = live.dataset.prepStarted, started = Date.parse(from);
    const time = live.querySelector('[data-prep-elapsed]');
    if (time) time.textContent = elapsedText(from, now);
    const hint = live.querySelector('[data-prep-live-hint]');
    if (hint) hint.hidden = !Number.isFinite(started) || now - started < 60000;
  }
  if (!panel) return;
  const stale = now - Number(panel.dataset.taskLastAt) > Number(panel.dataset.taskStaleAfter);
  panel.dataset.taskState = stale ? 'stale' : 'running';
  panel.classList.toggle('is-stale', stale);
  const label = panel.querySelector('[data-task-state-label]');
  if (label) label.textContent = stale ? '没有新动静' : '仍在进行';
}
function startTaskClock() {
  taskClockTimer ??= setInterval(tickTaskClock, 1000);
}
// 不整页重绘时也要刷新任务入口与已打开的任务面板，保住面板滚动位置。
function syncFormalChrome() {
  const panel = document.querySelector('.task-panel');
  if (panel) {
    const top = panel.querySelector('.task-scroll')?.scrollTop ?? 0;
    panel.outerHTML = taskPanel(visibleTasks(), Date.now());
    const next = document.querySelector('.task-panel .task-scroll');
    if (next) next.scrollTop = top;
  }
  const trigger = document.querySelector('.task-trigger');
  if (trigger) trigger.outerHTML = taskTrigger(visibleTasks(), taskPanelOpen);
  if (document.querySelector('[data-tab-elapsed], [data-task-elapsed], [data-task-clock], [data-prep-live], [data-task-stale-after]')) startTaskClock();
}
// 正式任务绑定所属 workspace/book：运行态、写锁与保存都按任务自己的作品判定，切走后不误判。
const ownsFormalJob = (book) => Boolean(formalJob && formalJob.workspace === db && formalJob.book === book);
function runtimeTaskBusy(book) {
  if (!book) return false;
  if (ownsFormalJob(book)) return true;
  if (activeHandoff && activeHandoff.projectId === book.id) return true;
  if (project() === book) { if (session().job || trialJob?.book === book || reviewing > 0) return true; }
  if (migrationController?.isBusy?.(book.id)) return true;
  return false;
}
function preparationLocked(book) {
  return preparationEditLocked(book, { busy: runtimeTaskBusy(book) });
}
function taskFlags(book) {
  const own = ownsFormalJob(book);
  return { activeTask: own, otherTaskRunning: Boolean(formalJob && !own), editLocked: preparationLocked(book), desktop: Boolean(desktop) };
}
function roleLineLabel(roleId) {
  const role = roleSettings?.roles?.find((item) => item.id === roleId);
  const line = roleSettings?.lines?.find((item) => item.lineId === role?.line);
  return line?.label ?? '';
}
function formalUiState(book) {
  const own = formalJob && formalJob.workspace === db && formalJob.book === book ? formalJob : null;
  return { running: Boolean(own), otherTaskRunning: Boolean(formalJob && !own), editLocked: preparationLocked(book), desktop: Boolean(desktop), task: session().task, resultTab, batch: own?.batch, stage: own?.stage, batchStartedAt: own?.batchStartedAt,
    routes: { prepare: roleLineLabel('plan'), draft: roleLineLabel('draft'), extract: roleLineLabel('extract') } };
}
function showsPreparationProgress(book) {
  return view === 'project' && project() === book && isFormal(book) && (!prepGroup || prepGroup === 'prep');
}
// 筹备产出与结果组就地换卡：保住主滚动位置和键盘焦点，不重建整页。
function refreshResultsReader(book) {
  const card = document.getElementById('formal-results-card');
  if (!card || project() !== book || !isFormal(book)) return;
  const scroller = document.querySelector('.main-scroll');
  const top = scroller?.scrollTop ?? 0;
  const active = document.activeElement;
  const tabFocused = Boolean(active && card.contains(active) && active.matches?.('[data-action="prep-result-tab"]'));
  const holder = document.createElement('div');
  holder.innerHTML = formalView(book, formalUiState(book)).results.html;
  const next = holder.firstElementChild;
  if (!next) return;
  card.replaceWith(next);
  if (scroller) scroller.scrollTop = top;
  if (tabFocused) next.querySelector('[data-action="prep-result-tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  if (prepDrawer) syncPrepDrawer();
}
// 筹备运行中：只在筹备进度组整页刷新；其他分组与其他页面只做任务面板/计时/产出阅读区的局部刷新。
function refreshFormalProgress(book) {
  if (showsPreparationProgress(book)) { render(); return; }
  syncFormalChrome();
  if (view === 'project' && project() === book && prepGroup === 'results') refreshResultsReader(book);
}
function prepDrawerMarkup(book) {
  let migrationVm = null;
  try { if (book.migration) migrationVm = migrationController.buildVm(book); } catch {}
  const info = prepDrawerContent(book, prepDrawer, { migrationVm, locked: preparationLocked(book) });
  const close = button('', 'prep-drawer-close', { graphic: 'close', title: '关闭详情', style: 'icon-button prep-drawer-close' });
  return '<div class="prep-drawer-backdrop" data-action="prep-drawer-close" aria-hidden="true"></div>'
    + '<aside class="prep-drawer" role="dialog" aria-modal="true" aria-labelledby="prep-drawer-title">'
    + '<header class="prep-drawer-head"><div><p class="prep-drawer-eyebrow">' + escape(info.eyebrow) + '</p><h2 class="prep-drawer-title" id="prep-drawer-title">' + escape(info.title) + '</h2></div>' + close + '</header>'
    + '<div class="prep-drawer-body">' + (preparationLocked(book) ? '<p class="prep-note" data-prep-lock-hint role="status">AI 正在生成或改写，本批结束后即可编辑筹备内容。</p>' : '') + info.html + '</div></aside>';
}
function syncPrepDrawer(focusClose = false, restoreSection = '') {
  const existing = document.getElementById('prep-drawer-root');
  if (!prepDrawer) { existing?.remove(); return; }
  const book = project();
  if (!book || view !== 'project') { prepDrawer = null; prepDrawerTrigger = null; existing?.remove(); return; }
  let root = existing;
  if (!root) { root = document.createElement('div'); root.id = 'prep-drawer-root'; root.className = 'prep-drawer-root'; app.appendChild(root); }
  root.innerHTML = prepDrawerMarkup(book);
  if (focusClose) document.querySelector('#prep-drawer-root .prep-drawer-close')?.focus();
  else if (restoreSection) document.querySelector('#prep-drawer-root [data-drawer="blueprint"][data-section="' + CSS.escape(restoreSection) + '"]')?.focus();
}
function openPrepDrawer(drawer) {
  if (!prepDrawer) prepDrawerTrigger = document.activeElement;
  prepDrawer = drawer;
  syncPrepDrawer(true);
}
function closePrepDrawer() {
  if (!prepDrawer) return;
  prepDrawer = null;
  document.getElementById('prep-drawer-root')?.remove();
  const trigger = prepDrawerTrigger;
  prepDrawerTrigger = null;
  if (trigger && document.contains(trigger)) { try { trigger.focus({ preventScroll: true }); } catch {} }
}
function trapPrepDrawerFocus(event) {
  const panel = document.querySelector('#prep-drawer-root .prep-drawer');
  if (!panel) return;
  const items = Array.from(panel.querySelectorAll('button, [href], summary, select, textarea, input, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.disabled && el.getClientRects().length);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}
let modalSubmit;
let editorMemory;
let modelConnection = { mode: 'loading' };
let roleSettings = null;        // 岗位与线路目录，来自主进程；改岗位后直接换成新返回的目录
let developerMode = false;
let developerStatus = { limits: {} };
let updateState = null;   // 更新检查的视图状态：available / downloading / ready / failed / none
let updateNotes = null;   // 可更新态日志：{ title, items, expanded, canExpand }
if (desktop) { try { const status = await desktop.developerStatus(); if (status.ok) { developerMode = status.value.enabled; developerStatus = status.value; } } catch {} }
let reviewMode = false;        // 写作台是否处在「审阅」视图
let reviewUi = createReviewUi();
let reviewState = null;        // 审阅引擎的视图状态（进入审阅或每次操作后刷新）
let aiScrollMemory = 0;        // AI 控制区被批注面板替换期间记住它的滚动位置
let composer = null;           // 划词新建的小窗：{ el, range, startId, endId }
const sessions = new WeakMap();
// 顶部只留三页；大纲、章节、资料、伏笔从写作准备的行内入口和正文目录进入。
const nav = [['project', 'outline', '写作准备'], ['write', 'pen', '正文'], ['models', 'sparkle', '模型设置']];
const project = () => db.projects.find((item) => item.id === db.projectId);
const rulesEditor = createRulesEditor({
  rulesDialog, project, notice,
  saveAndRender(message) { if (preparationLocked(project())) { notice(preparationLockMessage); return; } saveAndRender(message); },
  persistRulePreference() { if (preparationLocked(project())) { notice(preparationLockMessage); return; } persist(); updateSaveIndicator(); },
});
const chapter = () => project()?.chapters.find((item) => item.id === db.chapterId);
const session = () => {
  const book = project();
  let state = sessions.get(book);
  if (!state) {
    state = { projectId: book.id, messages: [], draft: '', job: null, task: null, chapterFeedback: new Map() };
    sessions.set(book, state);
    void restoreSession(state, book.id);
  }
  return state;
};

// 会话按作品存在数据目录外的旁路文件里；读到之前先按空会话渲染，读到后只在作者还没聊起来时补上。
async function restoreSession(state, projectId) {
  if (!projectId || !desktop?.assistantSession) return;
  let restored = null;
  try {
    const result = await desktop.assistantSession(projectId);
    if (result.ok) restored = result.value;
  } catch {}
  if (!restored?.messages?.length || state.messages.length) return;
  state.messages = restored.messages;
  if (dock === 'assistant' && project()?.id === projectId) refreshAi(project());
}

// 写会话按顺序排队，避免同一轮里两次落盘互相覆盖。
let sessionWrite = Promise.resolve();
function saveSession(state) {
  if (!desktop?.saveAssistantSession) return;
  // 正文和可执行确认只留在当前会话内存，不写入会话旁路文件。
  const body = JSON.stringify({ messages: state.messages.map(({ role, text, at, artifact }) => ({ role, text: artifact ? '已准备' + artifact.type + '（临时产物未保存）。' : text, at })) });
  sessionWrite = sessionWrite.then(() => desktop.saveAssistantSession(state.projectId, body)).catch(() => {});
}

const techniquesDialog = document.getElementById('techniques-dialog');
const techniqueEditor = createTechniqueEditor({
  dialog: techniquesDialog, project,
  saveBook: async (book) => {
    if (preparationLocked(book)) throw new Error(preparationLockMessage);
    persist(undefined, false, { workspace: db, book, chapterId: db.chapterId });
    if (desktop && !await latestSave) throw new Error('保存失败，请重试。');
    await ensureTechniqueSources(book);
  },
  refreshPage: () => { if (view !== 'home' && project()) render(); },
  notice,
  roleLineLabel: (role) => roleLineLabel(role) || '',
  isBusy: () => Boolean(formalJob || session().job),
});

function hasValidSelection(data) {
  return Array.isArray(data?.projects) && (data.projects.length ? data.projects.some((book) => book.id === data.projectId) : data.projectId === '' && data.chapterId === '');
}

async function load() {
  if (desktop) {
    try {
      const result = await desktop.load();
      if (result.ok) {
        if (!result.value) return { projects: [], projectId: '', chapterId: '' };
        workspaceInitialized = true;
        const data = JSON.parse(result.value);
        if (hasValidSelection(data)) return data;
      }
    } catch {}
    app.textContent = '无法读取本地工作区。为避免覆盖作品，已停止加载，请重启纸间。';
    throw new Error('Could not read desktop workspace');
  }
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { projects: [], projectId: '', chapterId: '' };
    workspaceInitialized = true;
    const data = JSON.parse(raw);
    if (hasValidSelection(data)) return data;
  } catch {}
  app.textContent = '无法读取本地工作区。为避免覆盖作品，已停止加载。';
  throw new Error('Could not read browser workspace');
}

function contentOf({ lastChapterId, updatedAt, ...book }) { return JSON.stringify(book); }

function persist(rollback, navigation = false, target = null) {
  const workspace = target?.workspace ?? db;
  const book = target?.book ?? project();
  const content = contentOf(book);
  const queued = pendingContent;
  const changed = committedContent?.book !== book || content !== committedContent.content;
  const updatedAt = navigation ? book.updatedAt : queued?.book === book && queued.content === content ? queued.updatedAt
    : changed ? new Date().toISOString() : book.updatedAt;
  const lastChapterId = target ? (target.chapterId ?? book.lastChapterId ?? '') : chapter()?.id ?? '';
  const candidate = { book, content, updatedAt };
  const snapshot = JSON.stringify({ ...workspace, projects: workspace.projects.map((item) => item === book ? { ...item, lastChapterId, updatedAt } : item) });
  // 这一批改动记录跟着同一个快照走，由主进程在同一个事务里追加；浏览器预览没有库，直接丢弃。
  const changes = takeChanges();
  if (!desktop) changes.length = 0;
  const ticket = ++saveTicket;
  const finish = (ok) => {
    if (pendingContent === candidate) pendingContent = undefined;
    if (!ok) restoreChanges(changes);
    if (ok) {
      book.lastChapterId = lastChapterId;
      if (updatedAt !== undefined) book.updatedAt = updatedAt;
      committedContent = candidate;
      if (workspace === normalDb) workspaceInitialized = true;
    } else rollback?.();
    if (ticket === saveTicket) {
      saving = false;
      saved = ok;
      updateSaveIndicator();
      if (!ok) notice('保存失败，请先导出备份。');
    }
    return ok;
  };
  if (desktop) {
    pendingContent = candidate;
    saving = true;
    latestSave = desktop.save(snapshot, undefined, workspace === trialDb ? trialDirectory : undefined, changes).then((result) => finish(result.ok), () => finish(false));
    return true;
  }
  try { localStorage.setItem(storageKey, snapshot); }
  catch { return finish(false); }
  return finish(true);
}

function saveCaption() { return saving ? '正在保存…' : saved ? '已保存到本地' : '未能保存到本地'; }

async function changeRows(projectId, chapterId, limit) {
  if (!desktop?.changes || !projectId) return [];
  try {
    const result = await desktop.changes(projectId, chapterId, limit, db === trialDb ? trialDirectory : undefined);
    return result.ok ? result.value : [];
  } catch { return []; }
}

// 撤回只写这一个字段；下游重核走现有级联，批注指纹按正文 hash 自然失效。
function revertOnce(book, current, target) {
  if (!revertBody(book.id, current, target)) throw new Error('正文已变化，没有撤回。');
  delete current.aiReview;
  refreshWritingChecks(book);
  return '已撤回这次 AI 改动，正文恢复到改动前。';
}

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

function pushTask(spec) {
  const next = addTask(taskEntries, spec);
  taskEntries = pruneTasks(next);
  return next[0];
}

function touchTask(id, patch) {
  if (id) taskEntries = updateTask(taskEntries, id, patch, new Date().toISOString());
}

function settleTask(id, { status, error = null, result = null, unread } = {}) {
  if (!id) return;
  taskEntries = finishTask(taskEntries, id, { status, error, result, unread: unread ?? !taskPanelOpen, at: new Date().toISOString() });
}

function recordDoneTask({ kind, action, book, chapterId = '', summary = '', target = null, source = null }) {
  if (!book) return;
  taskEntries = pruneTasks(addTask(taskEntries, {
    kind, action, projectId: book.id, projectTitle: book.title, chapterId,
    chapterLabel: chapterId ? chapterLabel(book, chapterId) : '', status: 'done', phase: '已完成',
    result: { summary }, source, target: target || { view: chapterId ? 'write' : 'project', chapterId },
    unread: !taskPanelOpen,
  }));
}

function writingTaskFields(book, batch) {
  const chapterId = batch.chapterIds?.[batch.cursor] ?? batch.chapterIds?.[batch.chapterIds.length - 1] ?? '';
  return {
    chapterId, chapterLabel: chapterId ? chapterLabel(book, chapterId) : '',
    phase: batch.repair ? '正在改写命中句段' : batch.extraction ? '正在提取事实与角色状态' : batch.attempt ? '正在等模型返回' : '正在准备本章正文',
    progress: { done: batch.cursor ?? 0, total: batch.chapterIds?.length ?? 0, unit: '章', callsUsed: batch.usedCalls ?? 0, callLimit: batch.callLimit ?? 0 },
    target: { view: 'write', chapterId },
  };
}

function appendProgress(book, append) {
  return { done: append?.outlines?.length ?? 0, total: append?.requestedCount ?? 0, unit: '章', callsUsed: book.production.usedCalls ?? 0, callLimit: book.production.callLimit ?? 0 };
}

function appendPhase(batch, append) {
  if (batch.kind === 'volumes') return '正在生成续篇卷';
  if (batch.kind === 'segments') return '正在规划续篇段';
  return '正在生成每章写作安排 · 第 ' + (batch.start + 1) + '–' + batch.end + '/' + append.requestedCount + ' 章';
}

function writingOutcome(batch) {
  if (batch?.state === 'done') {
    return { status: 'done', result: { summary: '已生成本批 ' + batch.chapterIds.length + ' 章正文，并更新事实与角色状态。' } };
  }
  const code = batch?.failureCode || '';
  const status = batch?.state === 'paused' && (!code || code === 'cancelled' || code === 'budget') ? 'paused' : 'failed';
  return { status, error: { code: code || (batch?.state === 'paused' ? 'paused' : 'operation'), message: batch?.reason || '本批没有完成。',
    ...(batch?.authorDetail && { authorDetail: batch.authorDetail }), ...(batch?.conflict && { conflict: batch.conflict }),
    ...(batch?.transportHint && { transportHint: batch.transportHint }), ...(batch?.diagnostic && { diagnostic: batch.diagnostic }) } };
}

function closeWritingTask(batch) {
  const task = taskEntries.find((item) => item.kind === 'formal-writing' && item.source?.id === batch.id && ['paused', 'interrupted'].includes(item.status));
  if (!task) return;
  taskEntries = finishTask(taskEntries, task.id, { status: 'done', result: { summary: '已收口本批，保留已写入正本与旧稿。' }, at: new Date().toISOString(), unread: !taskPanelOpen });
}

function syncWritingTaskAfterDecision(batch, resolved) {
  taskEntries = taskEntries.map((task) => {
    if (task.kind !== 'formal-writing' || task.source?.id !== batch.id || !['paused', 'failed', 'interrupted'].includes(task.status)) return task;
    if (resolved) return { ...task, status: 'paused', error: null, result: { summary: '已按作者决定采信正文实际，可继续生成。' }, unread: false };
    return { ...task, ...writingOutcome(batch), unread: false };
  });
}

function handoffSummary(review) {
  const facts = review?.facts?.length ?? 0, states = review?.characters?.length ?? 0, mentions = review?.mentions?.length ?? 0;
  return '已更新 ' + facts + ' 条事实、' + states + ' 条角色状态' + (mentions ? '、' + mentions + ' 条他人转述' : '') + '。';
}

function header() {
  const book = project();
  return `<header class="topbar">
    <div class="brand-slot">
      <button class="brand" data-action="home" aria-label="返回首页" title="返回首页"><span class="brand-mark">${icon('brand')}</span><strong>纸间 <span class="brand-alt">Inkstone</span></strong><span class="brand-home-icon" aria-hidden="true" title="首页">${icon('home')}</span></button>
      <button class="project-switch" data-action="switcher" aria-label="切换作品：${escape(book.title)} · ${escape(bookKindLabel(book))}">${icon('book')}<span>${escape(book.title)}</span>${bookKindTag(book)}${icon('down')}</button>
    </div>
    <nav class="nav" aria-label="工作台导航">${nav.map(([key, graphic, label]) => `<button data-action="navigate" data-value="${key}" ${view === key ? 'aria-current="page"' : ''}>${icon(graphic)}<span>${label}</span></button>`).join('')}</nav>
    <div class="top-actions">${taskTrigger(visibleTasks(), taskPanelOpen)}${desktop ? button('', 'model-settings', { graphic: 'settings', style: 'icon-button', title: '高级设置' }) : ''}${button('', 'export', { graphic: 'export', style: 'icon-button export-button', title: '导出作品' })}</div>
  </header>`;
}

function assistantBall() {
  return `<button class="assistant-ball" type="button" data-action="open-assistant" aria-label="AI 助手" title="打开 AI 助手">${icon('sparkle')}</button>`;
}

function dockPanel(entering) {
  if (!dock) return '';
  const meta = { assistant: ['AI 助手', 'sparkle'], review: ['批注', 'check'], context: ['章节资料', 'book'] }[dock] ?? ['章节资料', 'book'];
  const floating = dock === 'assistant';
  const body = dock === 'context' ? `<div class="dock-scroll">${contextDock(project(), chapter())}</div>` : dock === 'review' ? reviewDock(reviewState, { ...reviewUi, developerMode, formal: isFormal(project()) }, project(), chapter() ? pendingProposals(db, db.chapterId) : null) : assistantDock(project(), session(), desktop, modelConnection, { onHome: view === 'home' });
  // 面板接管 AI 控制区那一列后，「AI 辅助审阅」不能随 AI 列一起消失，移进面板头部。
  const actions = [
    dock === 'review' && !isFormal(project()) ? button('AI 辅助审阅', 'review-ai', { graphic: 'sparkle', style: 'ghost subtle' }) : '',
    floating ? button('收起', 'collapse-assistant', { style: 'subtle', title: '收起 AI 助手' }) : '',
    developerMode && dock === 'assistant' ? button('', 'latest-trace', { graphic: 'files', style: 'icon-button', title: '最近一次发送的上下文' }) : '',
    button('', 'close-dock', { graphic: 'close', style: 'icon-button', title: '关闭面板' })
  ].join('');
  return `<aside class="dock ${entering && !floating ? 'dock-entering' : ''}${floating ? ' assistant-floating' : ''}" id="tool-dock" data-dock="${dock}" aria-label="${meta[0]}"><header class="dock-bar"><h2${floating ? ' data-assistant-handle tabindex="0" aria-label="AI 助手，使用方向键移动窗口" title="拖动标题栏，或用方向键移动窗口"' : ''}>${icon(meta[1])} <span>${meta[0]}</span></h2><div class="dock-actions">${actions}</div></header>${body}</aside>`;
}

function syncAssistantPanel() {
  const feed = document.getElementById('assistant-scroll');
  if (feed) feed.scrollTop = feed.scrollHeight;
  if (document.querySelector('[data-task-clock]')) startTaskClock();
  const panel = app.querySelector('.assistant-floating');
  const ball = app.querySelector('.assistant-ball');
  const floating = panel ?? ball;
  if (!floating) return;
  function place(element, position) {
    element.style.setProperty('--assistant-x', position.x + 'px');
    element.style.setProperty('--assistant-y', position.y + 'px');
  }
  function move(element, x, y) {
    const { width, height } = element.getBoundingClientRect();
    assistantPosition = {
      x: Math.max(12, Math.min(x, document.documentElement.clientWidth - width - 12)),
      y: Math.max(12, Math.min(y, document.documentElement.clientHeight - height - 12)),
    };
    place(element, assistantPosition);
  }
  if (assistantPosition) place(floating, assistantPosition);
  if (panel) {
    const handle = panel.querySelector('[data-assistant-handle]');
    let drag;
    const bar = handle.parentElement;
    bar.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
      const { left, top } = panel.getBoundingClientRect();
      drag = { x: event.clientX - left, y: event.clientY - top };
      bar.setPointerCapture(event.pointerId);
    };
    bar.onpointermove = (event) => {
      if (drag && bar.hasPointerCapture(event.pointerId)) move(panel, event.clientX - drag.x, event.clientY - drag.y);
    };
    bar.onlostpointercapture = () => { drag = undefined; };
    handle.onkeydown = (event) => {
      const step = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
      if (!step) return;
      event.preventDefault();
      const { left, top } = panel.getBoundingClientRect();
      move(panel, left + step[0], top + step[1]);
    };
  }
  if (ball) {
    let drag;
    let suppressClick = false;
    ball.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      const { left, top } = ball.getBoundingClientRect();
      drag = { x: event.clientX - left, y: event.clientY - top, startX: event.clientX, startY: event.clientY };
      suppressClick = false;
      ball.setPointerCapture(event.pointerId);
    };
    ball.onpointermove = (event) => {
      if (!drag || !ball.hasPointerCapture(event.pointerId)) return;
      if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 4) suppressClick = true;
      if (suppressClick) move(ball, event.clientX - drag.x, event.clientY - drag.y);
    };
    ball.onlostpointercapture = () => { drag = undefined; };
    ball.addEventListener('click', (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }
}

function statusBar() {
  const current = chapter();
  return `<footer class="bottom-bar"><div class="statusbar"><span class="save-state" data-saved><span class="save-dot">${icon(saved ? 'check' : 'close')}</span>${saveCaption()}</span>${view === 'write' && current ? `<span class="status-divider"></span><span class="status-count"><span data-count>${fmt(countWords(current.body))} 字</span><span class="word-goal"> / 目标 ${fmt(current.goal)} 字</span></span>` : ''}<span class="update-slot" data-update-slot>${updateChip()}</span>${view !== 'home' && developerMode ? button('开发者模式', 'dev-mode', { style: 'subtle dev-mode-chip', title: '开发者模式已开启：模型调用记录与运行环境会保存在本机。点这里打开「高级设置」关闭。' }) : ''}</div></footer>`;
}

const humanSize = (bytes) => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : bytes >= 1024 ? Math.round(bytes / 1024) + ' KB' : bytes + ' 字节';

// 发现新版本只在客户端里给这一处提示：不弹系统对话框、不自动下载、不打断写作。
function updateChip() {
  const { state, version, progress } = updateState ?? {};
  if (state === 'available') return button('有新版本 ' + version, 'update-panel', { graphic: 'down', style: 'toolbar update-chip' });
  if (state === 'downloading') return `<span class="update-chip is-busy">正在下载更新 ${progress ?? 0}%</span>`;
  if (state === 'ready') return button('新版本已就绪 · 打开安装包', 'update-panel', { graphic: 'down', style: 'toolbar update-chip' });
  if (state === 'failed') return button('更新未完成 · 重试', 'update-panel', { graphic: 'down', style: 'toolbar update-chip' });
  return '';
}

function applyUpdateState(next) {
  if (!next) return;
  const previous = updateState;
  updateState = next;
  const slot = document.querySelector('[data-update-slot]');
  if (slot) slot.innerHTML = updateChip();
  const cloudLine = dialog.open ? dialog.querySelector('[data-update-cloud]') : null;
  if (cloudLine) {
    const line = updateVersionLine();
    cloudLine.textContent = line;
    cloudLine.hidden = !line;
  }
  if (!dialog.open || dialog.dataset.update !== '1') return;
  if (next.state === 'downloading' && previous?.state === 'downloading') {
    const value = next.progress ?? 0;
    const line = dialog.querySelector('[data-update-progress]');
    if (line) line.textContent = value + '%';
    const track = dialog.querySelector('.update-progress-track');
    if (track) {
      track.setAttribute('aria-valuenow', String(value));
      if (track.firstElementChild) track.firstElementChild.style.width = value + '%';
    }
    return;
  }
  const changed = previous?.state !== next.state
    || (next.state === 'fallback' && previous?.attempt !== next.attempt)
    || (next.state === 'error' && (previous?.reason !== next.reason || previous?.fallbackTried !== next.fallbackTried))
    || (next.state === 'none' && (previous?.empty !== next.empty || previous?.version !== next.version || previous?.cloudVersion !== next.cloudVersion || previous?.older !== next.older))
    || (next.state === 'available' && (previous?.version !== next.version || previous?.cloudVersion !== next.cloudVersion))
    || previous?.connected !== next.connected
    || previous?.viaFallback !== next.viaFallback;
  if (changed) showUpdatePanel();
}

function updateStatusRow(tone, connection, text) {
  return '<p class="update-status" data-tone="' + tone + '"' + (connection ? ' data-update-connection="' + connection + '"' : '')
    + ' role="status"><span class="update-dot" aria-hidden="true"></span><span>' + text + '</span></p>';
}

function updateConnectionLine(info = updateState ?? {}) {
  const connected = info?.connected === true || ['available', 'ready', 'downloading', 'failed'].includes(info?.state);
  if (!connected) return '';
  return updateStatusRow('ok', 'connected', '已连接更新服务' + (info.viaFallback ? ' · 备用连接' : ''));
}

function updateHeadline(text) {
  return '<h3 class="update-headline">' + escape(text) + '</h3>';
}

function versionHeadline(current, cloud, aria) {
  return '<h3 class="update-headline" aria-label="' + escape(aria) + '"><span aria-hidden="true">v' + escape(current)
    + '<span class="update-arrow">→</span>v' + escape(cloud) + '</span></h3>';
}

function updateMetaLine(text, fileName) {
  return '<p class="update-meta"' + (fileName ? ' title="' + escape(fileName) + '"' : '') + '>' + escape(text)
    + (fileName ? '<span class="sr-only">，文件名 ' + escape(fileName) + '</span>' : '') + '</p>';
}

function updateNotesMarkup() {
  if (!updateNotes?.items.length) return '';
  const { title, items, expanded } = updateNotes;
  const shown = expanded ? items : items.slice(0, 1);
  return '<section class="update-notes-section" aria-label="' + escape(title) + '">'
    + '<div class="update-notes-head"><h3>' + escape(title) + '</h3>'
    + '<button class="update-notes-toggle" type="button" data-update-notes-toggle aria-expanded="' + expanded + '" aria-controls="update-notes-list" hidden>'
    + (expanded ? '收起更新' : '查看全部更新（' + items.length + '）') + '</button></div>'
    + '<ul class="update-notes-list' + (expanded ? '' : ' is-collapsed') + '" id="update-notes-list">'
    + shown.map((item) => '<li><span class="update-note-text">' + escape(item) + '</span></li>').join('')
    + '</ul></section>';
}

function syncUpdateNotesToggle() {
  const toggle = dialog.querySelector('[data-update-notes-toggle]');
  if (!toggle || !updateNotes) return;
  const text = dialog.querySelector('.update-note-text');
  updateNotes.canExpand = updateNotes.items.length > 1 || Boolean(text && text.scrollHeight > text.clientHeight + 1);
  if (updateNotes.canExpand) toggle.hidden = false;
  else toggle.remove();
}

function updateVersionLine(info = updateState ?? {}) {
  if (!info) return '';
  const connected = info.connected === true || ['available', 'ready', 'downloading', 'failed'].includes(info.state);
  const connection = connected ? '已连接更新服务' + (info.viaFallback ? ' · 已通过备用连接' : '')
    : info.state === 'error' ? '未能连接更新服务' + (info.reason ? ' · ' + info.reason : '') : '';
  if (info.state === 'none') {
    if (info.empty) return connection ? connection + ' · 云端暂无更新信息' : '云端暂无更新信息';
    const cloud = info.cloudVersion ?? info.version;
    if (!cloud) return connection;
    const summary = '云端版本 v' + cloud + ' · 当前 v' + (info.currentVersion ?? '') + ' · ' + (info.older ? '云端版本较旧，已是最新' : '已是最新');
    return connection ? connection + ' · ' + summary : summary;
  }
  if (['available', 'ready', 'downloading', 'failed'].includes(info.state)) {
    const cloud = info.cloudVersion ?? info.version;
    if (!cloud) return connection;
    const summary = '云端版本 v' + cloud + ' · 当前 v' + (info.currentVersion ?? '') + (info.state === 'available' ? ' · 有新版本' : '');
    return connection ? connection + ' · ' + summary : summary;
  }
  if (info.state === 'checking' || info.state === 'fallback') return '正在连接更新服务检查更新…';
  if (info.state === 'error') return connection;
  return '';
}

function showUpdatePanel() {
  const info = updateState ?? {};
  const { state, version, size, notes, reason, progress, currentVersion, fileName, attempt, attempts } = info;
  const connectedLine = updateConnectionLine(info);
  const failedRow = updateStatusRow('danger', 'failed', '未能连接更新服务');
  updateNotes = null;
  let body = '';
  let actions = '';
  let hint = '';
  if (state === 'checking') {
    body = updateStatusRow('neutral', '', '正在连接更新服务…') + updateHeadline('当前版本 v' + String(currentVersion ?? ''));
    actions = button('关闭', 'close-dialog', { style: 'primary' });
  } else if (state === 'fallback') {
    const tried = attempt > 0 && attempts ? '（' + escape(String(attempt)) + '/' + escape(String(attempts)) + '）' : '';
    body = updateStatusRow('warn', '', '直连较慢，正在尝试备用连接…' + tried) + updateHeadline('当前版本 v' + String(currentVersion ?? ''));
    actions = button('关闭', 'close-dialog', { style: 'primary' });
  } else if (state === 'none') {
    const cloud = String(info.cloudVersion ?? version ?? '');
    if (info.empty) {
      body = connectedLine + updateHeadline('云端暂无更新信息') + updateMetaLine('当前 v' + String(currentVersion ?? ''), '');
      hint = '更新服务已响应，但还没有发布更新清单；当前版本可继续使用。';
    } else {
      body = connectedLine + updateHeadline('已是最新版本') + updateMetaLine('当前 v' + String(currentVersion ?? '') + ' · 云端 v' + cloud, '');
      if (info.older) hint = '云端版本较旧，无需更新。';
    }
    actions = button('关闭', 'close-dialog', { style: 'primary' });
  } else if (state === 'error') {
    body = (connectedLine || failedRow) + updateHeadline('当前版本 v' + String(currentVersion ?? ''))
      + '<p class="form-error update-callout is-error" role="alert">' + escape(reason || '暂时连不上更新服务，更新没有检查。') + '</p>'
      + (info.fallbackTried ? '<p class="update-sub">直连失败后已尝试系统 DNS 与备用解析，仍未连上。可先检查网络或系统代理后再试。</p>' : '');
    actions = button('关闭', 'close-dialog', { style: 'ghost' }) + button('重试', 'update-check', { style: 'primary' });
  } else if (state === 'available' || state === 'ready' || state === 'downloading' || state === 'failed') {
    if (!version) { notice('暂时没有可用的更新。'); return; }
    const cloud = String(info.cloudVersion ?? version);
    const currentText = String(currentVersion ?? '');
    const aria = state === 'ready' ? '当前 v' + currentText + '，v' + cloud + ' 安装包已就绪'
      : state === 'downloading' ? '当前 v' + currentText + '，正在下载 v' + cloud
      : '当前 v' + currentText + '，可更新到 v' + cloud;
    const facts = connectedLine + versionHeadline(currentText, cloud, aria)
      + (size != null ? updateMetaLine('安装包 ' + humanSize(size), fileName) : '');
    if (state === 'ready') {
      body = facts + '<p class="update-callout is-ok">安装包已下载并通过校验。</p>';
      hint = '点击「打开安装包」会启动安装程序；按安装程序的提示退出纸间即可完成更新。';
      actions = button('关闭', 'close-dialog', { style: 'ghost' }) + button('打开安装包', 'update-install', { style: 'primary' });
    } else if (state === 'downloading') {
      const percent = Math.max(0, Math.min(100, Number(progress) || 0));
      body = facts + '<div class="update-progress"><div class="update-progress-top"><span>正在下载更新</span><strong data-update-progress>' + percent + '%</strong></div>'
        + '<div class="update-progress-track" role="progressbar" aria-label="下载更新" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + percent + '"><span style="width:' + percent + '%"></span></div>'
        + '<p class="update-sub">完成后校验安装包。</p></div>';
      actions = button('关闭', 'close-dialog', { style: 'ghost' });
    } else if (state === 'failed') {
      const why = reason && reason !== '下载没有完成。' ? '下载没有完成：' + escape(reason) : '下载没有完成。';
      body = facts + '<p class="form-error update-callout is-error" role="alert">' + why + '</p>';
      hint = '可以稍后重试，不会自动安装。';
      actions = button('稍后', 'close-dialog', { style: 'ghost' }) + button('重新下载', 'update-download', { style: 'primary' });
    } else {
      const parsed = parseUpdateNotes(notes);
      updateNotes = parsed.items.length ? { ...parsed, expanded: false, canExpand: false } : null;
      body = facts + updateNotesMarkup();
      hint = '点击「更新」后开始下载，不自动下载或安装。';
      actions = button('稍后', 'close-dialog', { style: 'ghost' }) + button('更新', 'update-download', { style: 'primary' });
    }
  } else {
    notice('暂时没有可用的更新。');
    return;
  }
  modalSubmit = null;
  delete dialog.dataset.trace;
  dialog.dataset.update = '1';
  dialog.innerHTML = '<form class="dialog-form"><div class="dialog-head"><h2 id="dialog-title">更新纸间</h2>' + button('', 'close-dialog', { graphic: 'close', title: '关闭', style: 'icon-button' }) + '</div><div class="dialog-body">' + body + '</div><div class="dialog-actions">' + (hint ? '<p class="update-hint">' + hint + '</p>' : '') + '<div class="update-action-row">' + actions + '</div></div></form>';
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialog.open) dialog.showModal();
  if (updateNotes) syncUpdateNotesToggle();
  dialog.querySelector('.dialog-actions .button')?.focus();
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
  const handoffTask = activeHandoff ? taskEntries.find((task) => task.id === activeHandoff.taskId) : null;
  return {
    state: session(), trialRunning: trialJob?.book === book, reviewUi: { ...reviewUi, developerMode, formal: isFormal(book) },
    review: current && reviewIsCurrent(book, current) ? current.aiReview : null,
    proposals: current ? pendingProposals(db, current.id) : [],
    busy: ownsFormalJob(book),
    handoff: activeHandoff && handoffTask ? { taskId: activeHandoff.taskId, projectId: activeHandoff.projectId, chapterId: activeHandoff.chapterId, startedAt: handoffTask.startedAt, lastAt: handoffTask.lastAt } : null,
  };
}

function render({ restoreFocus = false } = {}) {
  if (view !== 'project' && prepDrawer) { prepDrawer = null; prepDrawerTrigger = null; document.getElementById('prep-drawer-root')?.remove(); }
  if (view === 'home') {
    home ??= mountHome(app, { onDelete: requestDeleteProject });
    home.update(normalDb, workspaceInitialized);
    home.setUpdate(updateChip());
    app.querySelector('.assistant-floating')?.remove();
    app.querySelector('.assistant-ball')?.remove();
    if (dock === 'assistant' && project() && (!homeAssistantBook || project() === homeAssistantBook)) {
      if (!homeAssistantBook) homeAssistantBook = project();
      app.insertAdjacentHTML('beforeend', dockPanel(false));
    } else if (dock === 'assistant') {
      dock = '';
      homeAssistantBook = undefined;
    }
    if (dock !== 'assistant') app.insertAdjacentHTML('beforeend', assistantBall());
    syncAssistantPanel();
    return;
  }
  if (composer) closeComposer();
  refreshReview();
  const book = project();
  const current = chapter();
  syncGuide(book);
  const reviewPanel = view === 'write' && dock === 'review' && current ? dockPanel(false) : '';
  const flow = workflowState(book, current);
  const pages = {
    write: () => !capabilityPolicy('workspace-write', capabilityState(book)).visible ? lockedManuscript(book, current, { directoryOpen, directoryQuery }) : editor(book, current, { reviewPanel, directoryOpen, directoryQuery, editingChapter, reviewMode, reviewState, dock, ...flow, proposals: reviewPanel ? [] : flow.proposals }),
    project: () => { const migrationGroup = book.migration ? migrationRailGroup(migrationController.buildVm(book)) : null; return projectPage(book, { formal: isFormal(book) ? formalView(book, formalUiState(book)) : null, migration: migrationGroup ? { group: migrationGroup, prefer: migrationGroup.prefer } : null, rulesOpen: rulesEditor.open, techniquesOpen: techniqueEditor.open, group: prepGroup, locked: preparationLocked(book) }); },
    outline: () => outlinePage(book, { editLocked: preparationLocked(book) }),
    library: () => libraryPage(book, group, factChapterId, db.chapterId, { ...session(), formalBusy: ownsFormalJob(book), editLocked: preparationLocked(book) }),
    threads: () => threadsPage(book, { editLocked: preparationLocked(book) }),
    models: () => modelPage({ ...(roleSettings ?? {}), keys: modelConnection.localKeys ?? {}, editable: Boolean(modelConnection.localKey), accountActive: modelConnection.source === 'cloud' && modelConnection.mode === 'live', group: modelGroup }),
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
  // 面板接管时 AI 控制区是 display:none，读不到 scrollTop：沿用上一次记下的位置。
  const previousAI = previous?.dataset.viewKey === key ? previous.querySelector('.ai-control-scroll') : null;
  const preparationDetailsOpen = (previous?.dataset.viewKey === key ? previous : null)?.querySelector('#formal-preparation-details')?.open;
  const continuationOpen = previousAI?.querySelector('#writing-continuation')?.open;
  const aiVisibleBefore = Boolean(previousAI && previousAI.getClientRects().length);
  const aiOffset = aiVisibleBefore ? previousAI.scrollTop : aiScrollMemory;
  // 面板接管前 AI 控制区还看得见：先把它的滚动位置记下来，隐藏期间才有得恢复。
  if (aiVisibleBefore) aiScrollMemory = aiOffset;
  const scrollTop = resetScroll ? 0 : previous?.dataset.viewKey === key ? previous.scrollTop : 0;
  resetScroll = false;
  const openPanel = document.getElementById('tool-dock');
  const contextOffset = openPanel?.querySelector('.dock-scroll')?.scrollTop ?? 0;
  const taskOffset = document.querySelector('.task-panel .task-scroll')?.scrollTop ?? 0;
  app.innerHTML = `<div class="workspace">${header()}<main class="main-scroll" id="main" data-view-key="${escape(key)}">${pages[view]()}</main>${statusBar()}${taskPanelOpen ? taskPanel(visibleTasks(), Date.now()) : ''}${reviewPanel ? '' : dockPanel(openPanel?.dataset.dock !== dock)}${dock === '' ? assistantBall() : ''}</div>`;
  if (document.querySelector('[data-task-clock], [data-prep-live], [data-task-elapsed], [data-tab-elapsed], [data-task-stale-after]')) startTaskClock();
  const preparationDetails = document.getElementById('formal-preparation-details');
  if (preparationDetails && preparationDetailsOpen) preparationDetails.open = true;
  const continuation = document.getElementById('writing-continuation');
  if (continuation && continuationOpen) continuation.open = true;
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
  if (aiScroller) {
    aiScroller.scrollTop = aiOffset;
    if (aiScroller.getClientRects().length) aiScrollMemory = aiScroller.scrollTop;
  }
  syncAssistantPanel();
  document.querySelector('.main-scroll').scrollTop = scrollTop;
  const contextScroller = document.querySelector('.dock-scroll');
  if (contextScroller) contextScroller.scrollTop = contextOffset;
  const taskScroller = document.querySelector('.task-panel .task-scroll');
  if (taskScroller) taskScroller.scrollTop = taskOffset;
  if (rulesEditor.open) rulesEditor.render();
  if (keepId && !rulesEditor.open) {
    const kept = document.getElementById(keepId);
    if (kept) {
      kept.focus({ preventScroll: true });
      if (keepRange && typeof kept.setSelectionRange === 'function') kept.setSelectionRange(keepRange[0], keepRange[1]);
    }
  }
  if (view === 'models') void readLineDiagnosis();
  // 小窗关闭或提交后，焦点回到正文里原来那一段。
  const returnPara = reviewUi.returnFocusParaId;
  reviewUi.returnFocusParaId = null;
  if (returnPara) document.querySelector(`[data-para-id="${CSS.escape(returnPara)}"] [data-review="text"]`)?.focus({ preventScroll: true });
  syncPrepDrawer();
}

function showDialog(title, contents, submit = null, submitLabel = title, foot = '', kind = submit ? 'form' : 'view', resultAction = '', options = {}) {
  modalSubmit = submit;
  const error = '<p class="form-error" role="alert" hidden></p>';
  const cancel = button('取消', 'close-dialog', { style: 'ghost' });
  const close = button('关闭', 'close-dialog', { style: 'primary' });
  const actions = options.actions ?? (submit ? cancel + button(submitLabel, '', { style: 'primary', type: 'submit' }) : kind === 'result' ? resultAction || close : '');
  dialog.innerHTML = `<form class="dialog-form"><div class="dialog-head"><h2 id="dialog-title">${escape(title)}</h2>${options.headExtra ?? ''}${kind === 'view' ? button('', 'close-dialog', { graphic: 'close', title: '关闭', style: 'icon-button' }) : ''}</div><div class="dialog-body">${contents}${foot ? '' : error}</div>${foot ? `<div class="dialog-foot">${error}${foot}</div>` : ''}${actions ? `<div class="dialog-actions">${actions}</div>` : ''}</form>`;
  dialog.dataset.dialogKind = kind;
  delete dialog.dataset.trace;
  delete dialog.dataset.update;
  delete dialog.dataset.artifact;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialog.open) dialog.showModal();
  const firstField = [...dialog.querySelectorAll('.dialog-body :is(input, textarea, select, button)')].find(node => node.getClientRects().length && !node.disabled);
  (kind === 'confirm' || kind === 'danger' || kind === 'result' ? dialog.querySelector('.dialog-actions button') : firstField ?? dialog.querySelector('.dialog-actions button, .dialog-head button'))?.focus({ preventScroll: true });
}
const migrationController = createMigrationController({
  desktop, generate, roleLineLabel, notice: (message) => notice(message), render: () => render(), showDialog, dialog,
  saveBook: async (book) => {
    const target = { workspace: db, book, chapterId: db.chapterId };
    persist(undefined, false, target);
    const ok = await latestSave;
    if (!ok) throw new Error('未能保存旧书资料，请重试。');
    if (view !== 'home' && project() === book) render();
  },
  async updateBook(book, patch) {
    const result = await savePreparationEdit(book, patch);
    return result;
  },
  getBook: () => project(),
  getCurrentChapter: () => chapter(),
  canDraft: (book) => formalCanDraft(book),
  editLocked: (book) => preparationLocked(book),
});

function showProjectEditor(book) {
  if (trialJob) return;
  if (book) delete dialog.dataset.creating;
  else dialog.dataset.creating = '';
  delete dialog.dataset.creationLayout;
  editProject(book, {
    showDialog: book && isFormal(book) ? (title, contents, _submit, submitLabel, foot, kind, resultAction, options) => showDialog(title, contents, async (values) => {
      const summary = await savePreparationEdit(book, { book: {
        title: requireText(values, 'title', '书名'), genre: String(values.get('genre') ?? '').trim(),
        intro: String(values.get('intro') ?? '').trim(), guide: String(values.get('guide') ?? '').trim(),
        ...(values.has('premise') ? { premise: String(values.get('premise') ?? '').trim() } : {}),
      } });
      notice(summary.message);
      return false;
    }, submitLabel, foot, kind, resultAction, options) : showDialog,
    allowTrial: view !== 'home' && Boolean(trialDb), allowFormal: canClearData, async addProject(newBook) {
    if (!await beginSwitch()) return false;
    const prior = db;
    const target = newBook.production?.mode === trialDirectory ? trialDb : normalDb;
    const pointers = { projectId: target.projectId, chapterId: target.chapterId };
    try {
      db = target;
      db.projects.push(newBook);
      db.projectId = newBook.id;
      const importedCount = newBook.chapters.filter((chapter) => chapter.imported?.locked === true).length;
      db.chapterId = isFormal(newBook) && importedCount ? (newBook.chapters[importedCount]?.id ?? newBook.chapters.at(-1)?.id ?? '') : newBook.chapters[0]?.id ?? '';
      if (!persist() || (desktop && !await latestSave)) {
        db.projects.pop();
        Object.assign(db, pointers);
        db = prior;
        saved = true;
        throw new Error('作品未能保存，请重试。');
      }
      selectProject(newBook.id);
      if (target !== trialDb && !isFormal(newBook)) dock = 'assistant';
      dialog.close();
      render();
      if (target === trialDb) void startTrial();
      else {
        notice('已新建作品');
        if (!isFormal(newBook) && newBook.material?.kind === 'manuscript' && resolveMaterialUsage(newBook.material, false) === 'continuation') openMaterialImport(newBook);
      }
      return false;
    } finally { switching = false; }
  } });
  if (book) return;

  const modeInput = dialog.querySelector('input[type="hidden"][name="mode"]');
  const modeCards = [...dialog.querySelectorAll('[name="modeFamily"]')];
  const planCountRadios = [...dialog.querySelectorAll('[data-plan-counts] input')];
  const migrationCountRadios = [...dialog.querySelectorAll('[data-migration-counts] input')];
  const planCounts = dialog.querySelector('[data-plan-counts]');
  const migrationCounts = dialog.querySelector('[data-migration-counts]');
  const specLabel = dialog.querySelector('[data-spec-label]');
  const specStatic = dialog.querySelector('[data-spec-static]');
  const materialOpt = dialog.querySelector('[data-material-opt]');
  const auxNote = dialog.querySelector('[data-aux-note]');
  const migrationCostHint = dialog.querySelector('[data-migration-cost-hint]');
  const materialToggle = dialog.querySelector('[name="materialEnabled"]');
  const materialKinds = [...dialog.querySelectorAll('[name="materialKind"]')];
  const materialUsages = [...dialog.querySelectorAll('[name="materialUsage"]')];
  const materialUsageBox = dialog.querySelector('[data-material-usage]');
  const materialText = dialog.querySelector('[name="materialText"]');
  const materialSummary = dialog.querySelector('[name="materialSummary"]');
  const materialStats = dialog.querySelector('[data-material-stats]');
  const materialIssues = dialog.querySelector('[data-material-issues]');
  const materialPreview = dialog.querySelector('[data-material-preview]');
  const recognizedSummary = dialog.querySelector('[data-recognized-summary]');
  const recognizedNote = dialog.querySelector('[data-recognized-note]');
  const recognizedAnomalies = dialog.querySelector('[data-recognized-anomalies]');
  const sectionDetails = dialog.querySelector('[data-section-details]');
  const detailsToggle = dialog.querySelector('[data-details-toggle]');
  const kindHint = dialog.querySelector('[data-material-kind-hint]');
  const usageAckRow = dialog.querySelector('[data-material-usage-row]');
  const ackText = dialog.querySelector('[data-material-ack-text]');
  const usageAck = dialog.querySelector('[name="materialUsageAck"]');
  const warningRow = dialog.querySelector('[data-material-warning-row]');
  const warningAck = dialog.querySelector('[name="materialWarningAck"]');
  const summaryToggleRow = dialog.querySelector('[data-summary-toggle-row]');
  const summaryToggle = dialog.querySelector('[data-summary-toggle]');
  const summaryField = dialog.querySelector('[data-summary-field]');
  const confirmBox = dialog.querySelector('[data-confirm-box]');
  const outcome = dialog.querySelector('[data-material-note]');
  const materialDrop = dialog.querySelector('[data-material-drop]');
  const alertNode = dialog.querySelector('[data-form-alert]');
  const examplesToggle = dialog.querySelector('[data-examples-toggle]');
  const examplesPanel = dialog.querySelector('[data-examples-panel]');
  const changeMode = dialog.querySelector('[data-change-mode]');
  const backBtn = dialog.querySelector('[data-create-back]');
  const nextBtn = dialog.querySelector('[data-create-next]');
  const premise = dialog.querySelector('[name="premise"]');
  const modeSummary = dialog.querySelector('[data-mode-summary]');
  const nextStrip = dialog.querySelector('[data-next-strip]');
  const genreReq = dialog.querySelector('[data-genre-req]');
  const errorNodes = {};
  const fieldInputs = {
    title: dialog.querySelector('[name="title"]'),
    genre: dialog.querySelector('[name="genre"]'),
    premise,
    materialText,
    materialSummary,
    usageAck,
    warningAck,
  };
  const ERROR_ORDER = ['title', 'genre', 'premise', 'materialText', 'materialSummary', 'usageAck', 'warningAck'];
  ERROR_ORDER.forEach((key) => { errorNodes[key] = dialog.querySelector('[data-error-for="' + key + '"]'); });

  let step = 'mode';
  let mode = modeInput?.value || 'formal60';
  let planChoice = ['formal20', 'formal60', 'formal80'].includes(mode) ? mode : 'formal60';
  let migrationChoice = isMigrationChoice(mode) ? mode : 'migration60';
  let materialOn = materialToggle?.checked === true;
  let examplesOpen = false;
  let previewOpen = false;
  let summaryOpen = false;
  let errorsState = {};

  const familyOf = (value) => value === 'manual' ? 'free' : value === trialDirectory ? 'trial' : isMigrationChoice(value) ? 'migration' : Object.hasOwn(formalModes, value) ? 'plan' : 'free';
  const family = () => familyOf(mode);
  const materialAllowed = () => { const f = family(); return f === 'plan' || f === 'free'; };
  const selectedKind = () => materialKinds.find((radio) => radio.checked)?.value ?? 'outline';
  const selectedUsage = () => materialUsages.find((radio) => radio.checked)?.value ?? 'continuation';
  const isMaterialFormal = () => family() === 'plan';
  const planTarget = () => formalModes[mode] ?? 0;
  const stepSequence = () => {
    const seq = ['mode'];
    if (materialOn && materialAllowed()) seq.push('material');
    seq.push('info');
    return seq;
  };
  const modeLabel = (value) => {
    if (value === 'manual') return '自由写作';
    if (value === trialDirectory) return '开发试用档 · 20 章';
    if (isMigrationChoice(value)) return '参考旧书写新书 · ' + (value === 'migrationSource' ? '遵循旧书规模' : value.replace('migration', '') + ' 章');
    if (Object.hasOwn(formalModes, value)) return '计划写作 · ' + value.replace('formal', '') + ' 章';
    return '';
  };

  const refreshAlert = () => {
    if (!alertNode) return;
    const count = Object.values(errorsState).filter(Boolean).length;
    alertNode.textContent = count ? '请检查标出的 ' + count + ' 项。' : '';
  };
  const setFieldError = (key, message) => {
    const node = errorNodes[key];
    const input = fieldInputs[key];
    if (!node) return;
    if (message) {
      node.textContent = message;
      node.hidden = false;
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        const base = input.dataset.createDescribedBy ?? input.getAttribute('aria-describedby') ?? '';
        if (input.dataset.createDescribedBy === undefined) input.dataset.createDescribedBy = base;
        const ids = base.split(/\s+/u).filter(Boolean);
        if (!ids.includes(node.id)) ids.push(node.id);
        input.setAttribute('aria-describedby', ids.join(' '));
      }
    } else {
      node.textContent = '';
      node.hidden = true;
      if (input) {
        input.removeAttribute('aria-invalid');
        if (input.dataset.createDescribedBy !== undefined) {
          if (input.dataset.createDescribedBy) input.setAttribute('aria-describedby', input.dataset.createDescribedBy);
          else input.removeAttribute('aria-describedby');
          delete input.dataset.createDescribedBy;
        }
      }
    }
  };
  const clearFieldError = (key) => {
    if (!errorsState[key]) return;
    delete errorsState[key];
    setFieldError(key, '');
    refreshAlert();
  };
  const clearErrors = () => {
    errorsState = {};
    ERROR_ORDER.forEach((key) => setFieldError(key, ''));
    refreshAlert();
  };
  function showErrors(errors) {
    errorsState = { ...errors };
    ERROR_ORDER.forEach((key) => setFieldError(key, errors[key] || ''));
    if (errors.materialSummary) {
      summaryOpen = true;
      if (step === 'material') renderMaterial();
    }
    refreshAlert();
    const first = ERROR_ORDER.find((key) => Boolean(errors[key]));
    if (!first) return true;
    const target = fieldInputs[first];
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
    return false;
  }
  const collectInfoErrors = () => {
    const errors = {};
    if (!(fieldInputs.title?.value ?? '').trim()) errors.title = '请填写书名。';
    if (family() === 'plan') {
      if (!(fieldInputs.genre?.value ?? '').trim()) errors.genre = '请填写题材。';
      if (!(fieldInputs.premise?.value ?? '').trim()) errors.premise = '请用两三句话介绍故事主线和结局。';
    }
    return errors;
  };
  const collectMaterialErrors = () => {
    const errors = {};
    const raw = materialText?.value ?? '';
    const normalized = normalizeMaterialText(raw);
    if (!normalized) {
      errors.materialText = '请粘贴要使用的内容，或点「不使用已有内容」。';
      return errors;
    }
    const analysis = analyzeMaterial(raw, { kind: selectedKind() });
    if (analysis.tooLong) errors.materialText = '内容超过 256 KiB 上限（当前 ' + analysis.bytes + ' 字节），请删减后再创建。';
    else if (analysis.issue.blocking) errors.materialText = analysis.issue.blocking;
    else if (selectedKind() === 'manuscript' && selectedUsage() === 'continuation' && isMaterialFormal()) {
      const formalIssue = formalImportIssue(analysis, planTarget());
      if (formalIssue) errors.materialText = formalIssue;
    }
    const summary = String(materialSummary?.value ?? '').trim();
    const summaryBytes = utf8Bytes(summary);
    if (summaryBytes > MAX_MATERIAL_SUMMARY_BYTES) errors.materialSummary = '摘要超过 6 KiB 上限（当前 ' + summaryBytes + ' 字节），请删减后再创建。';
    if (analysis.issue.warning && !warningAck?.checked) errors.warningAck = '内容含替换字符或疑似乱码，请检查并勾选确认后再创建。';
    if (selectedKind() === 'manuscript' && (selectedUsage() === 'continuation' || isMaterialFormal()) && !usageAck?.checked) {
      errors.usageAck = selectedUsage() === 'continuation'
        ? '请先勾选确认：我知道，已有正文会作为作品的一部分，后续章节从正文之后接着续写。'
        : '请先勾选确认：我知道，已有正文只作参考，不算已写章节，系统仍从第一章开始规划和生成。';
    }
    return errors;
  };

  const syncModeStep = () => {
    const f = family();
    modeCards.forEach((radio) => { radio.checked = radio.value === f; });
    if (modeInput) modeInput.value = mode;
    const isPlan = f === 'plan';
    const isMigration = f === 'migration';
    planCountRadios.forEach((radio) => { radio.checked = isPlan && radio.value === mode; });
    migrationCountRadios.forEach((radio) => { radio.checked = isMigration && radio.value === mode; });
    if (planCounts) planCounts.hidden = !isPlan;
    if (migrationCounts) migrationCounts.hidden = !isMigration;
    if (specLabel) specLabel.textContent = f === 'free' ? '章节安排' : f === 'trial' ? '章节数量' : '计划总章数';
    if (specStatic) {
      if (f === 'free') { specStatic.textContent = '不设固定章数，按需添加章节'; specStatic.hidden = false; }
      else if (f === 'trial') { specStatic.textContent = '固定 20 章'; specStatic.hidden = false; }
      else { specStatic.textContent = ''; specStatic.hidden = true; }
    }
    const allowed = f === 'plan' || f === 'free';
    if (materialOpt) materialOpt.hidden = !allowed;
    if (auxNote) auxNote.hidden = f !== 'migration';
    if (migrationCostHint) migrationCostHint.hidden = !(f === 'migration' && mode === 'migrationSource');
    if (!allowed) materialOn = false;
    if (materialToggle) materialToggle.checked = materialOn && allowed;
  };
  const syncInfoFields = () => {
    const f = family();
    if (modeSummary) modeSummary.textContent = modeLabel(mode) + (materialOn && materialAllowed() ? ' · 使用已有内容' : '');
    dialog.querySelectorAll('[data-plan-only]').forEach((node) => { node.hidden = f !== 'plan'; });
    if (genreReq) genreReq.textContent = f === 'plan' ? '必填' : '可选';
    if (nextStrip) {
      const copy = {
        plan: '创建后进入写作准备，可开始生成写作计划。',
        free: '创建后直接进入作品信息，可自己添加章节开始写正文。',
        migration: '创建后进入参考旧书写新书：导入旧书 → 分析旧书 → 新书设定 → 准备与写作。',
        trial: '仅用于开发试用；创建后进入开发试用流程。',
      }[f] || '';
      nextStrip.textContent = copy;
      nextStrip.hidden = !copy;
    }
    if (examplesPanel && examplesToggle) {
      if (f === 'plan') {
        examplesPanel.hidden = !examplesOpen;
        examplesToggle.textContent = examplesOpen ? '收起示例' : '查看 3 个示例，可直接填入';
        examplesToggle.setAttribute('aria-expanded', examplesOpen ? 'true' : 'false');
      } else {
        examplesPanel.hidden = true;
        examplesToggle.setAttribute('aria-expanded', 'false');
      }
    }
  };
  const syncMaterialMeta = () => {
    const formal = isMaterialFormal();
    dialog.querySelectorAll('[data-usage-desc]').forEach((node) => {
      if (node.dataset.usageDesc === 'continuation') node.textContent = formal ? '分章导入作品，接着往下写；已写章节计入计划总章数。' : '分章导入作品，后续章节从正文之后接着写。';
      else node.textContent = formal ? '只作参考，不算已写章节；仍从第一章开始规划。' : '只作参考，不导入章节；用来生成起步方案。';
    });
    if (ackText) {
      ackText.textContent = selectedUsage() === 'continuation'
        ? '我知道，已有正文会作为作品的一部分，后续章节从正文之后接着续写。'
        : '我知道，已有正文只作参考，不算已写章节，系统仍从第一章开始规划和生成。';
    }
  };
  function renderMaterial() {
    if (!materialText) return;
    const raw = materialText.value;
    const normalized = normalizeMaterialText(raw);
    let analysis = analyzeMaterial(raw, { kind: selectedKind() });
    if (normalized && materialKinds.length && !materialKinds.some((radio) => radio.dataset.touched === '1') && analysis.suggestion !== selectedKind()) {
      const target = materialKinds.find((radio) => radio.value === analysis.suggestion);
      if (target) { target.checked = true; analysis = analyzeMaterial(raw, { kind: selectedKind() }); }
    }
    const kind = selectedKind();
    const usage = selectedUsage();
    const formal = isMaterialFormal();
    const hasText = Boolean(normalized);
    if (materialStats) {
      if (!hasText) materialStats.textContent = '尚未粘贴内容。';
      else materialStats.textContent = '已粘贴 ' + analysis.chars + ' 字 · ' + analysis.bytes + ' 字节（上限 256 KiB）' + (analysis.tooLong ? ' · 超出上限，无法创建' : '');
      materialStats.dataset.state = analysis.tooLong ? 'error' : '';
    }
    const issues = [];
    if (hasText) {
      if (analysis.tooLong) issues.push('内容超过 256 KiB 上限（当前 ' + analysis.bytes + ' 字节），请删减后再创建。');
      if (analysis.issue.blocking) issues.push(analysis.issue.blocking);
      else if (analysis.issue.warning) issues.push(analysis.issue.warning);
    }
    let formalIssue = '';
    if (hasText && kind === 'manuscript' && usage === 'continuation' && formal) {
      formalIssue = formalImportIssue(analysis, planTarget());
      if (formalIssue) issues.push(formalIssue);
    }
    if (materialIssues) materialIssues.innerHTML = issues.map((text) => '<p class="material-issue">' + escape(text) + '</p>').join('');
    if (materialUsageBox) materialUsageBox.hidden = kind !== 'manuscript';
    if (kindHint) {
      kindHint.textContent = normalized
        ? '自动识别建议：' + materialKindLabel(analysis.suggestion) + (analysis.suggestion !== kind ? '（你选择了' + materialKindLabel(kind) + '，将按你的选择保存）' : '；可修改')
        : '粘贴内容后自动识别类型作为建议，可修改；单作品只保留一份素材。';
    }
    const showUsageAck = kind === 'manuscript' && (usage === 'continuation' || formal);
    const showWarning = Boolean(normalized && analysis.issue.warning && !analysis.issue.blocking);
    if (usageAckRow) usageAckRow.hidden = !showUsageAck;
    if (warningRow) warningRow.hidden = !showWarning;
    if (confirmBox) confirmBox.hidden = !normalized || (!showUsageAck && !showWarning);
    if (summaryToggleRow) summaryToggleRow.hidden = !hasText;
    if (summaryToggle) {
      const hasSummary = Boolean(materialSummary?.value.trim());
      summaryToggle.textContent = summaryOpen ? '收起摘要' : (hasSummary ? '查看摘要（已填写）' : '添加摘要（可选）');
      summaryToggle.setAttribute('aria-expanded', summaryOpen ? 'true' : 'false');
    }
    if (summaryField) summaryField.hidden = !(hasText && summaryOpen);

    const recognizedVisible = hasText && !analysis.tooLong && !analysis.issue.blocking;
    if (materialPreview) materialPreview.hidden = !recognizedVisible;
    if (!recognizedVisible) {
      if (recognizedSummary) recognizedSummary.textContent = '';
      if (recognizedNote) recognizedNote.textContent = '';
      if (recognizedAnomalies) recognizedAnomalies.innerHTML = '';
      if (sectionDetails) { sectionDetails.hidden = true; sectionDetails.innerHTML = ''; }
      if (detailsToggle) { detailsToggle.hidden = true; detailsToggle.setAttribute('aria-expanded', 'false'); }
    } else {
      const unit = kind === 'script' ? '场' : kind === 'outline' ? '节' : '章';
      const sections = analysis.sections || [];
      let summary = '';
      let note = '';
      if (sections.length) {
        summary = '识别到 ' + sections.length + ' ' + unit + ' · 共 ' + analysis.chars + ' 字';
        note = kind === 'manuscript' ? '已按章节标题切分；确认后按下面的用法处理。' : kind === 'script' ? '已按场次标题切分。' : '已按大纲条目切分。';
      } else {
        summary = kind === 'manuscript' ? '未识别到独立章标题 · 共 ' + analysis.chars + ' 字' : kind === 'script' ? '未识别到独立场次标题 · 共 ' + analysis.chars + ' 字' : '按整份大纲处理 · 共 ' + analysis.chars + ' 字';
        note = kind === 'manuscript' ? '自由写作可选择整篇作为第 1 章或仅作素材；计划写作仅作素材。' : '';
      }
      if (kind === 'manuscript' && analysis.preface) {
        note = '正文之前：' + analysis.preface.chars + ' 字 · ' + analysis.preface.head + (analysis.preface.tail && analysis.preface.tail !== analysis.preface.head ? ' … ' + analysis.preface.tail : '') + ' ' + note;
      }
      let importPlan = '';
      if (kind === 'manuscript' && formal && sections.length) {
        const target = planTarget();
        if (usage === 'continuation' && sections.length < target && !analysis.tooLong && !analysis.issue.blocking && !formalIssue) {
          importPlan = '将导入前 ' + sections.length + ' 章作为已写正文，从第 ' + (sections.length + 1) + ' 章继续写；计划共 ' + target + ' 章。';
        } else if (usage === 'reference' && !analysis.tooLong && !analysis.issue.blocking) {
          note = '范本参考不算已写章节，仍按 ' + target + ' 章从第一章规划。';
        }
      }
      if (recognizedSummary) recognizedSummary.textContent = summary;
      if (recognizedNote) recognizedNote.innerHTML = escape(note) + (importPlan ? ' <span data-material-import-plan>' + escape(importPlan) + '</span>' : '');
      if (recognizedAnomalies) {
        const anomalies = analysis.anomalies || [];
        recognizedAnomalies.innerHTML = anomalies.length ? '<ul class="material-anomalies">' + anomalies.map((item) => '<li>' + escape(item) + '</li>').join('') + '</ul>' : '';
      }
      let listHtml = '';
      if (sections.length) {
        listHtml = '<ol class="material-section-list">' + sections.map((section, index) => {
          const tail = section.tail && section.tail !== section.head ? ' … ' + section.tail : '';
          return '<li data-material-section="' + index + '"><strong>' + escape(section.title) + '</strong><span class="material-section-meta">' + section.chars + ' 字</span><p class="material-section-peek">' + escape(section.head) + escape(tail) + '</p></li>';
        }).join('') + '</ol>';
        if (sections.length > 40) listHtml += '<p class="recognized-note">共 ' + sections.length + ' 项，明细可在上方框内滚动查看。</p>';
      }
      if (sectionDetails) {
        sectionDetails.innerHTML = listHtml;
        sectionDetails.hidden = !(previewOpen && sections.length);
      }
      if (detailsToggle) {
        detailsToggle.hidden = !sections.length;
        detailsToggle.textContent = previewOpen ? '收起章节明细' : '查看' + unit + '明细';
        detailsToggle.setAttribute('aria-expanded', previewOpen ? 'true' : 'false');
      }
    }

    const blocking = Boolean(normalized && (analysis.tooLong || analysis.issue.blocking || formalIssue));
    if (outcome) {
      if (!normalized || blocking) {
        outcome.hidden = true;
        outcome.textContent = '';
      } else {
        let text = '';
        if (kind === 'manuscript' && usage === 'continuation') {
          text = formal
            ? '创建后前 ' + (analysis.sections?.length ?? 0) + ' 章直接写入作品并锁定（AI 不会重写），其余章节后续规划。'
            : '创建后还需要在弹窗里确认如何导入已有正文。';
        } else if (kind === 'manuscript') {
          text = formal ? '创建后不会导入章节；仍按计划总章数从第一章规划和生成。' : '创建后进入作品信息；只作参考，不导入章节。';
        } else if (kind === 'script') {
          text = formal ? '创建后进入写作准备；剧本只作准备依据（不承诺逐场忠实改编），AI 会分批参考摘要和相关原文片段。' : '创建后进入作品信息；可用来生成起步方案，你确认后才写入。';
        } else {
          text = formal ? '创建后进入写作准备；这份大纲会在生成写作计划时参考（AI 分批收到摘要和相关片段）。' : '创建后进入作品信息；这份大纲可用来生成起步方案，你确认后才写入。';
        }
        outcome.textContent = text;
        outcome.hidden = false;
      }
    }
    syncMaterialMeta();
  }

  function updateChrome() {
    const seq = stepSequence();
    if (!seq.includes(step)) step = seq[0];
    const number = seq.indexOf(step) + 1;
    dialog.querySelectorAll('.step[data-step]').forEach((section) => { section.hidden = section.dataset.step !== step; });
    const counter = dialog.querySelector('[data-step-counter]');
    if (counter) counter.textContent = '第 ' + number + ' 步，共 ' + seq.length + ' 步';
    if (backBtn) backBtn.hidden = number === 1;
    if (nextBtn) nextBtn.textContent = step === 'mode' ? (materialOn && materialAllowed() ? '下一步：填写已有内容' : '下一步') : step === 'material' ? '下一步' : '新建作品';
    syncInfoFields();
  }
  function goStep(key, { focus = true, errors = null } = {}) {
    const seq = stepSequence();
    if (!seq.includes(key)) key = seq[0];
    step = key;
    clearErrors();
    updateChrome();
    const body = dialog.querySelector('.dialog-body');
    if (body) body.scrollTop = 0;
    if (errors) { showErrors(errors); return; }
    if (!focus) return;
    if (step === 'mode') modeCards.find((radio) => radio.checked)?.focus({ preventScroll: true });
    else if (step === 'material') materialKinds.find((radio) => radio.checked)?.focus({ preventScroll: true });
    else fieldInputs.title?.focus({ preventScroll: true });
  }
  const applyMode = (nextMode) => {
    mode = nextMode;
    if (modeInput) modeInput.value = mode;
    if (!materialAllowed()) materialOn = false;
    clearErrors();
    syncModeStep();
    renderMaterial();
    updateChrome();
  };
  modeCards.forEach((radio) => radio.addEventListener('change', () => {
    if (!radio.checked) return;
    const f = radio.value;
    applyMode(f === 'plan' ? planChoice : f === 'free' ? 'manual' : f === 'migration' ? migrationChoice : trialDirectory);
  }));
  planCountRadios.forEach((radio) => radio.addEventListener('change', () => {
    if (!radio.checked) return;
    planChoice = radio.value;
    applyMode(radio.value);
  }));
  migrationCountRadios.forEach((radio) => radio.addEventListener('change', () => {
    if (!radio.checked) return;
    migrationChoice = radio.value;
    applyMode(radio.value);
  }));
  materialToggle?.addEventListener('change', () => {
    materialOn = materialToggle.checked && materialAllowed();
    if (!materialOn) materialToggle.checked = false;
    clearErrors();
    renderMaterial();
    updateChrome();
  });
  materialKinds.forEach((radio) => radio.addEventListener('change', () => {
    radio.dataset.touched = '1';
    materialUsages.forEach((item) => { item.checked = item.value === 'continuation'; });
    if (usageAck) usageAck.checked = false;
    previewOpen = false;
    ['materialText', 'materialSummary', 'usageAck', 'warningAck'].forEach((key) => clearFieldError(key));
    renderMaterial();
  }));
  materialUsages.forEach((radio) => radio.addEventListener('change', () => {
    if (usageAck) usageAck.checked = false;
    ['materialText', 'materialSummary', 'usageAck', 'warningAck'].forEach((key) => clearFieldError(key));
    renderMaterial();
  }));
  materialText?.addEventListener('input', () => {
    clearFieldError('materialText');
    renderMaterial();
  });
  materialSummary?.addEventListener('input', () => clearFieldError('materialSummary'));
  usageAck?.addEventListener('change', () => clearFieldError('usageAck'));
  warningAck?.addEventListener('change', () => clearFieldError('warningAck'));
  detailsToggle?.addEventListener('click', () => { previewOpen = !previewOpen; renderMaterial(); });
  summaryToggle?.addEventListener('click', () => {
    summaryOpen = !summaryOpen;
    renderMaterial();
    if (summaryOpen) {
      materialSummary?.focus({ preventScroll: true });
      materialSummary?.scrollIntoView({ block: 'nearest' });
    }
  });
  materialDrop?.addEventListener('click', () => {
    materialOn = false;
    if (materialToggle) materialToggle.checked = false;
    clearErrors();
    syncModeStep();
    renderMaterial();
    goStep('info');
  });
  changeMode?.addEventListener('click', () => goStep('mode'));
  backBtn?.addEventListener('click', () => {
    const seq = stepSequence();
    const index = seq.indexOf(step);
    if (index > 0) goStep(seq[index - 1]);
  });

  fieldInputs.title?.addEventListener('input', () => clearFieldError('title'));
  fieldInputs.premise?.addEventListener('input', () => { clearFieldError('premise'); syncPresetSelection(); });
  examplesToggle?.addEventListener('click', () => { examplesOpen = !examplesOpen; syncInfoFields(); });
  const syncPresetSelection = () => {
    const value = premise?.value ?? '';
    dialog.querySelectorAll('[data-premise-option]').forEach((option) => {
      option.dataset.selected = String(option.dataset.premiseOption === value);
    });
  };
  dialog.querySelectorAll('[data-premise-option]').forEach((option) => option.addEventListener('click', () => {
    if (!premise) return;
    premise.value = option.dataset.premiseOption;
    clearFieldError('premise');
    syncPresetSelection();
    premise.focus({ preventScroll: true });
    premise.setSelectionRange(premise.value.length, premise.value.length);
  }));
  syncPresetSelection();

  let keepOpenOnCancel = false;
  const onDialogCancel = (event) => {
    if (!keepOpenOnCancel) return;
    event.preventDefault();
    keepOpenOnCancel = false;
  };
  dialog.addEventListener('cancel', onDialogCancel);
  dialog.addEventListener('close', () => dialog.removeEventListener('cancel', onDialogCancel), { once: true });
  const genre = fieldInputs.genre;
  const genreBox = dialog.querySelector('[data-genre-options]');
  let pickingGenre = false;
  let genreActive = 0;
  const genreOptionsList = () => [...(genreBox?.querySelectorAll('[data-genre-option]') ?? [])];
  const visibleGenreOptions = () => genreOptionsList().filter((option) => !option.hidden);
  const closeGenreOptions = () => {
    if (!genreBox) return;
    genreBox.hidden = true;
    genre?.setAttribute('aria-expanded', 'false');
    genre?.removeAttribute('aria-activedescendant');
    genreOptionsList().forEach((option) => { option.classList.remove('is-active'); option.setAttribute('aria-selected', 'false'); });
  };
  const syncGenreActive = () => {
    const options = visibleGenreOptions();
    if (!options.length) { genre?.removeAttribute('aria-activedescendant'); return; }
    if (genreActive < 0) genreActive = options.length - 1;
    if (genreActive >= options.length) genreActive = 0;
    options.forEach((option, index) => {
      option.classList.toggle('is-active', index === genreActive);
      option.setAttribute('aria-selected', index === genreActive ? 'true' : 'false');
    });
    const active = options[genreActive];
    if (active && genre) {
      genre.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    }
  };
  const filterGenres = (open = true) => {
    if (!genre || !genreBox) return;
    const term = genre.value.trim().toLowerCase();
    for (const option of genreOptionsList()) {
      const match = !term || option.dataset.genreOption.toLowerCase().includes(term);
      option.hidden = !match;
    }
    const matches = visibleGenreOptions();
    if (!open || pickingGenre || !matches.length) { closeGenreOptions(); return; }
    if (genreActive >= matches.length) genreActive = 0;
    genreBox.hidden = false;
    genre.setAttribute('aria-expanded', 'true');
    syncGenreActive();
  };
  const selectGenre = (option) => {
    if (!genre || !option) return;
    genre.value = option.dataset.genreOption;
    pickingGenre = true;
    closeGenreOptions();
    clearFieldError('genre');
    genre.focus({ preventScroll: true });
    pickingGenre = false;
  };
  genre?.addEventListener('focus', () => { if (!pickingGenre) { genreActive = 0; filterGenres(); } });
  genre?.addEventListener('input', () => { pickingGenre = false; genreActive = 0; clearFieldError('genre'); filterGenres(); });
  genre?.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== genre) closeGenreOptions(); }, 120); });
  genre?.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    const open = Boolean(genreBox && !genreBox.hidden);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) { pickingGenre = false; genreActive = 0; filterGenres(); return; }
      if (!visibleGenreOptions().length) return;
      event.preventDefault();
      genreActive += event.key === 'ArrowDown' ? 1 : -1;
      syncGenreActive();
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      selectGenre(visibleGenreOptions()[genreActive]);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      keepOpenOnCancel = true;
      setTimeout(() => { keepOpenOnCancel = false; }, 300);
      pickingGenre = true;
      closeGenreOptions();
      pickingGenre = false;
    } else if (event.key === 'Escape') {
      keepOpenOnCancel = false;
    } else if (event.key === 'Tab' && open) {
      closeGenreOptions();
    }
  });
  genreBox?.addEventListener('mousedown', (event) => {
    if (event.target.closest('[data-genre-option]')) event.preventDefault();
  });
  genreBox?.addEventListener('click', (event) => {
    const option = event.target.closest('[data-genre-option]');
    if (!option) return;
    selectGenre(option);
  });

  const form = dialog.querySelector('.dialog-form');
  form?.addEventListener('submit', (event) => {
    if (dialog.dataset.creating === undefined) return;
    if (step === 'mode') {
      event.preventDefault();
      event.stopPropagation();
      goStep(materialOn && materialAllowed() ? 'material' : 'info');
      return;
    }
    if (step === 'material') {
      event.preventDefault();
      event.stopPropagation();
      const errors = collectMaterialErrors();
      if (Object.keys(errors).length) { showErrors(errors); return; }
      goStep('info');
      return;
    }
    const infoErrors = collectInfoErrors();
    if (Object.keys(infoErrors).length) {
      event.preventDefault();
      event.stopPropagation();
      showErrors(infoErrors);
      return;
    }
    if (materialOn && materialAllowed()) {
      const materialErrors = collectMaterialErrors();
      if (Object.keys(materialErrors).length) {
        event.preventDefault();
        event.stopPropagation();
        goStep('material', { errors: materialErrors });
        return;
      }
    }
    clearErrors();
  });

  syncModeStep();
  renderMaterial();
  goStep('mode');
}
function showMaterialView(book) {
  const material = book?.material;
  if (!material) return;
  const brief = materialBrief(material, { formal: isFormal(book) });
  showDialog('作品素材', '<p>类型：' + escape(brief.kindLabel) + (brief.usage ? ' · ' + escape(brief.usageLabel) : '') + ' · ' + brief.chars + ' 字 · ' + brief.bytes + ' 字节' + (brief.sectionCount ? ' · ' + brief.sectionCount + ' ' + brief.unit : '') + (brief.summaryChars ? ' · 摘要 ' + brief.summaryChars + ' 字' : '') + '</p>'
    + '<p class="material-note">作品素材只读保存在本机；不在此处修改，正文与章节以作品内内容为准。</p>'
    + (material.summary ? '<p>作者摘要：' + escape(material.summary) + '</p>' : '')
    + '<label>原文（只读）<textarea class="manuscript" aria-label="作品素材原文" rows="16" readonly>\n' + escape(material.rawText) + '</textarea></label>');
}

function materialImportListHtml(sections) {
  if (!sections.length) return '';
  const rows = sections.map((section) => '<li><strong>' + escape(section.title) + '</strong><span class="material-section-meta">' + section.chars + ' 字</span><p class="material-section-peek">' + escape(section.head) + (section.tail && section.tail !== section.head ? ' … ' + escape(section.tail) : '') + '</p></li>').join('');
  return '<ol class="material-import-list">' + rows + '</ol>';
}

async function importMaterialChapters(book, rows, finalize) {
  if (project() !== book) throw new Error('当前作品已切换，未导入章节。');
  if (book.chapters.length) throw new Error('作品已有章节，未重复导入；作品素材仍保留。');
  const chapters = rows.map(({ title, body }) => {
    const chapter = makeChapter(title);
    chapter.goal = 2500;
    writeBody(chapter, body);
    if (finalize) chapter.state = '已完成';
    return chapter;
  });
  const last = chapters.at(-1);
  const previous = { chapters: book.chapters, lastChapterId: book.lastChapterId, chapterId: db.chapterId };
  book.chapters = chapters;
  book.lastChapterId = last.id;
  db.chapterId = last.id;
  persist(() => { book.chapters = previous.chapters; book.lastChapterId = previous.lastChapterId; db.chapterId = previous.chapterId; }, false, { workspace: db, book, chapterId: last.id });
  if (!await latestSave) throw new Error('章节未能保存，请重试。');
  openChapter(last.id);
  render();
  notice('已导入 ' + chapters.length + ' 章，默认定位到' + chapterLabel(book, last.id) + '（' + (finalize ? '已通过审阅' : '写作中') + '）。');
}

function openMaterialImport(book) {
  if (!book || isFormal(book) || book.material?.kind !== 'manuscript') return;
  if (resolveMaterialUsage(book.material, false) !== 'continuation') { notice('已有正文按范本参考保存，不会导入章节。'); return; }
  if (book.chapters.length) { notice('作品已有章节，作品素材保留作起步方案依据。'); return; }
  const preview = materialSectionsPreview(book.material);
  const brief = materialBrief(book.material);
  const header = '<p>素材：已有正文 · ' + brief.chars + ' 字 · ' + brief.bytes + ' 字节' + (preview.preface ? ' · 正文之前 ' + preview.preface.chars + ' 字' : '') + '</p>';
  if (preview.anomalies.length) {
    showDialog('导入已有正文', header + '<p>识别到章节边界，但存在需要核对的问题，当前不会结构化导入；素材仍保留在作品素材中，可用于起步方案与起稿上下文。</p><ul class="material-anomalies">' + preview.anomalies.slice(0, 12).map((item) => '<li>' + escape(item) + '</li>').join('') + '</ul>');
    return;
  }
  const finalize = '<label class="material-check"><input type="checkbox" name="materialFinalize" value="1"><span>导入后将这些章节标记为已完成（通过审阅）</span></label><p class="material-note">默认保持「写作中」，不替你标记通过审阅；导入后正文以章节修改为准，后续从正文之后接着续写。</p>';
  if (!preview.sections.length) {
    showDialog('导入已有正文', header + '<p>未识别到独立章标题。可选择把整篇作为第 1 章，或仅保留为素材。</p>'
      + '<fieldset class="material-import-options"><legend>导入方式</legend><label><input type="radio" name="importMode" value="whole" checked><span>整篇作为第 1 章</span></label><label><input type="radio" name="importMode" value="material"><span>仅作素材，不导入章节</span></label></fieldset>'
      + finalize, async (values) => {
      if (values.get('importMode') !== 'whole') { dialog.close(); notice('已保留为作品素材，未导入章节。'); return false; }
      await importMaterialChapters(book, [{ title: '第 1 章', body: preview.text }], values.get('materialFinalize') === '1');
      return false;
    }, '确认导入');
    return;
  }
  showDialog('导入已有正文', header + '<p>识别到 ' + preview.sections.length + ' 章 · 共 ' + brief.chars + ' 字。确认后按下列分章导入为章节。</p>'
    + materialImportListHtml(preview.sections) + finalize, async (values) => {
    const chapters = preview.sections.map((section) => {
      const block = preview.text.slice(section.start, section.end).trim();
      return { title: section.title, body: block.slice(section.title.length).trim() };
    }).filter((row) => row.title.trim() && row.body.trim());
    if (!chapters.length) throw new Error('未识别到可导入的章节正文。');
    await importMaterialChapters(book, chapters, values.get('materialFinalize') === '1');
    return false;
  }, '确认导入');
}

// 首页卡片按 Delete 的唯一入口：确认后从整库快照里移除这本书；助手会话由主进程按消失的作品 ID 一并清掉。
async function requestDeleteProject(id) {
  const book = normalDb.projects.find((item) => item.id === id);
  if (!book || view !== 'home' || db !== normalDb || switching || closing) return;
  if (trialJob || formalJob || reviewing) { notice('正在生成，请等任务完成后再删除。'); return; }
  let where = '';
  try { const result = await desktop?.dataPath?.(); if (result?.ok) where = result.value; } catch {}
  showDialog('删除作品', dialogCopy(`会永久删除《${escape(book.title)}》（共 ${book.chapters.length} 章）。`, [
    '正文、资料、伏笔、审阅与版本历史、写作规则及本机助手会话一并删除。',
    '没有撤销或回收站；要留底，先用「导出作品」保存备份。',
  ], '<p>本机数据目录：' + escape(where || '纸间数据目录') + '</p>'),
    async () => {
      if (view !== 'home' || db !== normalDb || !normalDb.projects.includes(book)) throw new Error('作品已变化，请回到首页重试。');
      await removeProject(book);
      return false;
    }, undefined, '', 'danger');
}

async function removeProject(book) {
  if (!home) return false;
  const index = normalDb.projects.indexOf(book);
  const undoFocus = home.remove(book.id);
  const pointers = { projectId: normalDb.projectId, chapterId: normalDb.chapterId };
  const priorSaved = saved;
  normalDb.projects.splice(index, 1);
  if (pointers.projectId === book.id) {
    const next = normalDb.projects[index] ?? normalDb.projects[index - 1] ?? normalDb.projects[0];
    normalDb.projectId = next?.id ?? '';
    normalDb.chapterId = next ? (next.chapters.find((item) => item.id === next.lastChapterId)?.id ?? next.chapters[0]?.id ?? '') : '';
  }
  const snapshot = JSON.stringify(normalDb);
  saving = true;
  latestSave = desktop ? desktop.save(snapshot).then((result) => result.ok, () => false) : Promise.resolve().then(() => {
    try { localStorage.setItem(storageKey, snapshot); return true; } catch { return false; }
  });
  const ok = await latestSave;
  saving = false;
  if (!ok) {
    normalDb.projects.splice(index, 0, book);
    Object.assign(normalDb, pointers);
    undoFocus();
    saved = priorSaved;
    updateSaveIndicator();
    notice('未能保存，作品没有删除。');
    return false;
  }
  saved = true;
  const current = project();
  committedContent = current ? { book: current, content: contentOf(current) } : undefined;
  updateSaveIndicator();
  render();
  notice('已删除《' + book.title + '》。');
  return true;
}

function formalBatchLabel(batch) {
  return batchLabels[batch.kind] + (batch.start === undefined ? '' : ' · 第 ' + (batch.start + 1) + '–' + batch.end + ' 章');
}

// 走同一批次序列：chain=false 只跑一批（保留的退路），chain=true 跑到没有下一批并自动应用计划。
// 任一批失败、调用上限触顶或暂停都立刻停下：已保存的候选留在本地，现场写进 production.preparation。
async function runFormalBatches(book, { chain = false, restart = false } = {}) {
  const p = book.production;
  if (!isFormal(book) || closing || formalJob || (!restart && formalCanDraft(book))) return;
  const total = formalProgress(book).total;
  let batch = restart ? { kind: 'story' } : nextFormalBatch(book);
  if (!batch || p.usedCalls >= p.callLimit) return;
  const controller = new AbortController();
  const started = new Date().toISOString();
  const now = () => new Date().toISOString();
  const workspace = db;
  const target = { workspace, book, chapterId: chapter()?.id ?? book.lastChapterId ?? '' };
  const job = formalJob = { controller, workspace, book, projectId: book.id, kind: 'prepare', batch, batchStartedAt: started, stage: '正在调用模型' };
  const state = session();
  const context = () => JSON.stringify([formalBasis(book), p]);
  const save = async rollback => {
    if (db === workspace && project() === book) target.chapterId = db.chapterId;
    persist(rollback, false, target);
    if (!await latestSave) throw failureError('save');
  };
  const stop = (kind, code, authorDetail, diagnostic) => { throw Object.assign(failureError(code), { formalStop: kind, authorDetail, ...(diagnostic && { diagnostic }) }); };
  const replyDiagnostic = (response, failureCode, detail) => {
    const preview = redactDiagnosticText(String(response ?? '')).slice(0, 600);
    return { failureCode, code: failureCode, task: formalTask, at: now(), line: null, model: null, httpStatus: null,
      responseKind: 'model-reply', responseLabel: '模型回包解析未通过',
      parseError: { reason: String(detail || '').replace(/\s+/gu, ' ').slice(0, 600) || '解析或字段校验未通过' },
      preview, previewTruncated: String(response ?? '').length > 600 };
  };
  const previousTask = !restart && state.task?.label === formalChainLabel ? state.task : null;
  const initialIndex = formalProgress(book).done + 1;
  const initialPhase = '第 ' + initialIndex + '/' + total + ' 批 · ' + formalBatchLabel(batch) + ' · 正在调用模型';
  const progressOf = (index, done, batchStartedAt, calls = p.usedCalls) => ({ batchIndex: index, batchTotal: total, done, total, callsUsed: calls, callLimit: p.callLimit, batchStartedAt });
  const syncPrep = (phase, index, done, batchStartedAt, stage) => {
    if (formalJob === job) { job.stage = stage; job.batchStartedAt = batchStartedAt; }
    if (prepTask) touchTask(prepTask.id, { phase, progress: progressOf(index, done, batchStartedAt, p.usedCalls) });
  };
  state.task = { ...beginTask({ label: formalChainLabel, phase: initialPhase, at: started }),
    startedAt: previousTask?.startedAt ?? started, steps: previousTask?.steps ?? [], stepLimit: 2 * p.callLimit + total, detailLimit: Infinity };
  let prepTask = null;
  const previousPrep = taskEntries.find(item => item.kind === 'formal-prepare' && item.projectId === book.id && ['failed', 'paused', 'cancelled'].includes(item.status));
  const initialProgress = progressOf(initialIndex, formalProgress(book).done, started);
  if (previousPrep) {
    taskEntries = resumeTask(taskEntries, previousPrep.id, { phase: initialPhase, progress: initialProgress, target: { view: 'project', prep: true } }, started);
    prepTask = taskEntries.find(item => item.id === previousPrep.id) ?? null;
  } else {
    prepTask = pushTask({ kind: 'formal-prepare', action: '准备基础内容', projectId: book.id, projectTitle: book.title,
      phase: initialPhase, progress: initialProgress, target: { view: 'project', prep: true }, source: { type: 'preparation' },
      dedupeKey: 'formal-prepare:' + book.id, startedAt: started, at: started });
  }
  notice('已开始：准备第 ' + initialIndex + '/' + total + ' 批 · ' + formalBatchLabel(batch));
  try {
    const basis = formalBasis(book);
    if (restart || !p.pendingPlan) p.pendingPlan = { id: id(), basePlanVersion: p.planVersion, basis, status: 'draft' };
    if (p.pendingPlan.basis !== basis) stop('failed', 'stale');
    if (!p.plan || !['ready', 'writing'].includes(p.phase)) p.phase = 'plan';
    p.preparation = { state: 'running', index: initialIndex, total, kind: batch.kind, start: batch.start, end: batch.end, at: started };
    let batchErrors = [], retried = 0, retryKind = '', batchStartedAt = started, lastCompletedLabel = '', appliedInfo = null;
    const parseFormalReply = (request, text) => {
      const inspected = inspectFormalReply(book, request, text);
      if (inspected.errors?.length) {
        const detail = inspected.detail ?? inspected.authorDetail ?? inspected.errors.join(' ');
        const error = failureError(inspected.failureCode || 'structure', detail);
        error.authorDetail = detail;
        error.inspection = inspected;
        error.rawReply = text;
        throw error;
      }
      return { inspected, raw: text };
    };
    const finishDone = (summary, message) => {
      state.task = endTask(state.task, { at: now(), outcome: 'done' });
      if (prepTask) settleTask(prepTask.id, { status: 'done', result: { summary } });
      if (message) notice(message);
    };
    for (;;) {
      if (controller.signal.aborted) stop('paused', 'cancelled');
      if (p.usedCalls >= p.callLimit) stop('blocked', 'budget');
      const request = nextFormalRequest(book), segment = request.kind === 'segments';
      const index = formalProgress(book).done + 1;
      const label = '第 ' + index + '/' + total + ' 批 · ' + formalBatchLabel(request);
      if (formalJob === job) { job.batch = request; job.batchStartedAt = batchStartedAt; }
      let response, inspectedReply, spent, charged, snapshot;
      for (;;) {
        if (controller.signal.aborted) stop('paused', 'cancelled');
        if (p.usedCalls >= p.callLimit) stop('blocked', 'budget');
        const waiting = retryKind === 'invalid' ? ' · 响应无法读取，正在同线路自动重试（第 ' + (retried + 1) + ' 次，已计入调用）'
          : retryKind === 'format' ? ' · 按校验错误让模型修正本次输出（第 ' + (retried + 1) + ' 次，已计入调用）' : '';
        const stage = '正在调用模型';
        const phase = label + ' · ' + stage + waiting;
        state.task = taskNote(state.task, { at: now(), phase });
        const budgetProblem = formalInputProblem(book, request);
        if (budgetProblem) stop('blocked', 'budget', budgetProblem);
        spent = p.usedCalls;
        p.attempt = { id: id(), batch: request, used: ++p.usedCalls, ...(batchErrors.length && { errors: batchErrors }) };
        charged = p.attempt;
        syncPrep(phase, index, formalProgress(book).done, batchStartedAt, stage);
        refreshFormalProgress(book);
        await save(() => { p.usedCalls = spent; delete p.attempt; });
        snapshot = context();
        try {
          const parsed = await generate(formalTask, { projectId: book.id, attemptId: charged.id }, controller.signal, text => parseFormalReply(request, text));
          response = parsed.raw;
          inspectedReply = parsed.inspected;
          break;
        } catch (error) {
          if (controller.signal.aborted) throw error;
          if (error.fallbackAttempted) throw error;
          if (error.inspection && error.rawReply !== undefined) {
            inspectedReply = error.inspection;
            response = error.rawReply;
            break;
          }
          if (isInvalidResponseFailure(error)) {
            if (retried < 2 && p.usedCalls < p.callLimit) { retried += 1; retryKind = 'invalid'; batchErrors = []; continue; }
            if (retried > 0) error.authorDetail = [error.authorDetail, '已自动重试 ' + retried + ' 次仍失败。'].filter(Boolean).join('；');
          }
          throw error;
        }
      }
      const checkStage = '解析校验中';
      const checkPhase = label + ' · ' + checkStage;
      state.task = taskNote(state.task, { at: now(), phase: checkPhase });
      syncPrep(checkPhase, index, formalProgress(book).done, batchStartedAt, checkStage);
      refreshFormalProgress(book);
      if (!workspace.projects.includes(book) || context() !== snapshot) stop('failed', 'stale');
      const inspected = inspectedReply;
      let { result, errors, failureCode: replyFailure, authorDetail, detail: replyDetail } = inspected;
      batchErrors = errors;
      if (batchErrors.length) {
        if (retried >= 2) stop('failed', replyFailure, replyDetail ?? authorDetail,
          replyDiagnostic(response, replyFailure, replyDetail ?? authorDetail ?? failureText(replyFailure, 'prepare', authorDetail)));
        retried += 1; retryKind = 'format';
        state.task = taskStep(state.task, { at: now(), label, detail: '模型返回格式未通过校验，已让模型按校验错误修正本次输出。', status: 'fail' });
        continue;
      }
      retried = 0; retryKind = ''; batchErrors = [];
      const candidate = structuredClone(p.pendingPlan);
      const saveStage = '写入候选';
      const savePhase = label + ' · ' + saveStage;
      state.task = taskNote(state.task, { at: now(), phase: savePhase });
      syncPrep(savePhase, index, formalProgress(book).done, batchStartedAt, saveStage);
      refreshFormalProgress(book);
      if (segment) {
        result = [...(candidate.segmentDraft ?? []), ...result];
        if (request.end < book.chapters.length) {
          p.pendingPlan.segmentDraft = result;
          delete p.attempt;
          await save(() => { p.pendingPlan = candidate; p.attempt = charged; });
          const doneNow = formalProgress(book).done;
          lastCompletedLabel = '第 ' + doneNow + '/' + total + ' 批 · ' + formalBatchLabel(request);
          state.task = taskStep(state.task, { at: now(), label: lastCompletedLabel, detail: '调用 ' + p.usedCalls + '/' + p.callLimit, startedAt: batchStartedAt });
          batchStartedAt = state.task.lastAt || now();
          if (formalJob === job) job.batchStartedAt = batchStartedAt;
          continue;
        }
        const segmentErrors = validateBatch(book, 'segments', result, false);
        if (segmentErrors.length) stop('failed', 'semantic');
        delete p.pendingPlan.segmentDraft;
      }
      const beforeBatch = structuredClone(book);
      p.pendingPlan[request.kind] = request.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
      delete p.attempt;
      let appliedNow = null;
      if (preparationComplete(book, p.pendingPlan)) {
        const planErrors = validateFormalPlan(book);
        if (!planErrors.length) appliedNow = applyPreparation(book, { validated: true });
        else p.pendingPlan.status = 'review';
      }
      const usedAfter = p.usedCalls;
      // 保存失败时回到上一次真正落盘的状态（保留已发生的模型调用额度），不留下半有效状态。
      await save(() => {
        for (const key of Object.keys(book)) if (!Object.hasOwn(beforeBatch, key)) delete book[key];
        Object.assign(book, beforeBatch);
        if (book.production) book.production.usedCalls = usedAfter;
      });
      if (appliedNow) appliedInfo = appliedNow;
      const doneNow = formalProgress(book).done;
      lastCompletedLabel = '第 ' + doneNow + '/' + total + ' 批 · ' + formalBatchLabel(request);
      state.task = taskStep(state.task, { at: now(), label: lastCompletedLabel, detail: '调用 ' + p.usedCalls + '/' + p.callLimit, startedAt: batchStartedAt });
      batchStartedAt = state.task.lastAt || now();
      if (formalJob === job) job.batchStartedAt = batchStartedAt;
      batch = nextFormalBatch(book);
      if (!chain || !batch) break;
    }
    if (appliedInfo) {
      const imported = hasImportedChapters(book), importedPending = imported ? importedHandoffPending(book).length : 0;
      state.task = taskStep(state.task, { at: now(), label: '写作计划已应用 · 第 ' + p.planVersion + ' 版', detail: '全部 ' + total + '/' + total + ' 批通过校验并自动应用' });
      finishDone('全部 ' + total + '/' + total + ' 批基础内容已生成并应用（写作计划 第 ' + p.planVersion + ' 版）。',
        imported && importedPending ? '写作计划已生成并应用；请先提取已导入正文的事实与交接，再从后续章节续写。' : '全部基础内容已生成并应用，可以开始写正文。');
      return;
    }
    if (!chain) {
      if (p.preparation?.state === 'running') { delete p.preparation; await save(() => {}).catch(() => {}); }
      finishDone('已保存「' + lastCompletedLabel + '」，调用 ' + p.usedCalls + '/' + p.callLimit + '。', '本批已保存。'); return;
    }
    const planErrors = validateFormalPlan(book);
    if (planErrors.length) {
      p.preparation = { state: 'blocked', index: total, total, kind: '', failureCode: 'semantic', reason: failureText('semantic', 'prepare'), at: now() };
      state.task = taskStep(state.task, { at: now(), label: '第 ' + total + '/' + total + ' 批 · 已生成，未通过校验', detail: p.preparation.reason, status: 'fail' });
      state.task = endTask(state.task, { at: now(), outcome: 'failed' });
      if (prepTask) settleTask(prepTask.id, { status: 'failed', error: { code: 'semantic', message: p.preparation.reason } });
      await save(() => {});
      notice(p.preparation.reason);
      return;
    }
    applyPreparation(book, { validated: true });
    await save(() => {}).catch(() => {});
    state.task = taskStep(state.task, { at: now(), label: '写作计划已应用 · 第 ' + p.planVersion + ' 版', detail: '全部 ' + total + '/' + total + ' 批通过校验并自动应用' });
    finishDone('全部 ' + total + '/' + total + ' 批基础内容已生成并应用。', '全部基础内容已生成并应用，可以开始写正文。');
  } catch (error) {
    const kind = error.formalStop ?? (controller.signal.aborted ? 'paused' : 'failed');
    const code = controller.signal.aborted ? 'cancelled' : failureCode(error.failureCode);
    const done = formalProgress(book).done, stalled = nextFormalRequest(book), failure = Math.min(done + 1, total);
    const batchName = stalled ? formalBatchLabel(stalled) : '收尾';
    const reason = '第 ' + failure + '/' + total + ' 批「' + batchName + '」：' + failureText(code, 'prepare', error.authorDetail ?? '', error.transportHint);
    if (p.attempt) { delete p.attempt; await save(() => {}).catch(() => {}); }
    p.preparation = { state: kind, index: failure, total, kind: stalled?.kind ?? '', start: stalled?.start, end: stalled?.end, failureCode: code,
      ...(error.authorDetail && { authorDetail: error.authorDetail }),
      ...(error.transportHint && { transportHint: error.transportHint }), ...(error.diagnostic && { diagnostic: error.diagnostic }), reason, at: now() };
    state.task = taskStep(state.task, { at: now(), label: '第 ' + failure + '/' + total + ' 批 · ' + batchName + ' · 没有完成', detail: reason, status: kind === 'failed' ? 'fail' : kind });
    state.task = endTask(state.task, { at: now(), outcome: kind === 'paused' ? 'cancelled' : 'failed' });
    if (prepTask) {
      if (kind === 'paused') settleTask(prepTask.id, { status: 'paused', error: { code: 'paused', message: reason } });
      else settleTask(prepTask.id, { status: 'failed', error: { code, message: reason, ...(error.authorDetail && { authorDetail: error.authorDetail }), ...(error.transportHint && { transportHint: error.transportHint }), ...(error.diagnostic && { diagnostic: error.diagnostic }) } });
    }
    await save(() => {}).catch(() => {});
    notice(kind === 'paused' ? '已暂停准备：停在第 ' + failure + '/' + total + ' 批。' : '准备停在第 ' + failure + '/' + total + ' 批：本批没有保存，可查看原因后重试。');
  } finally {
    if (formalJob === job) formalJob = null;
    if (showsPreparationProgress(book)) {
      // 连续筹备停下后，收起助手，让筹备结果可见。
      if (chain) dock = '';
      // 计划应用后整页内容换了，回到页首，别把标题和主操作切掉。
      resetScroll = ['ready', 'writing'].includes(book.production.phase);
      render();
    } else if (view === 'project' && project() === book && prepGroup === 'results') {
      syncFormalChrome();
      refreshResultsReader(book);
    } else if (view === 'write' && project() === book && ['ready', 'writing'].includes(book.production.phase)) {
      // 计划应用解锁正文时才整页刷新；其余页面只刷新任务入口与面板，不打断当前查看或输入。
      render();
    } else {
      syncFormalChrome();
    }
  }
}function confirmFormalChain() {
  const book = project(), p = book.production;
  const decision = capabilityPolicy('production-chain', capabilityState(book, null, { closing, ...taskFlags(book), hasBatch: true, budgetSpent: p?.usedCalls >= p?.callLimit }), 'confirm');
  if (!decision.allowed) { if (decision.message) notice(decision.message); return; }
  const batch = nextFormalRequest(book);
  if (!batch) return;
  if (isFirstPreparation(p)) {
    if (!book.material) { void runFormalBatches(book, { chain: true }); return; }
    const total = formalProgress(book).total;
    const imported = hasImportedChapters(book);
    const usage = resolveMaterialUsage(book.material, true);
    const brief = materialBrief(book.material, { formal: true });
    let preview = null;
    try { preview = formalInput(book, batch).authorMaterial ?? null; } catch { preview = null; }
    const summary = formalContinuationSummary(book);
    const estimate = Math.min((total + Math.max(0, remainingSegmentCalls(book) - 1)) * 3, p.callLimit - p.usedCalls);
    const firstContext = () => JSON.stringify([formalBasis(book), p]);
    const firstBefore = firstContext();
    const firstRoute = roleLineLabel('plan');
    const manuscriptReference = book.material.kind === 'manuscript' && usage === 'reference';
    const scaleLine = book.material.kind === 'manuscript' && brief.sectionCount && brief.sectionCount !== p.targetCount
      ? `已识别 ${brief.sectionCount} 章已有正文，与目标 ${p.targetCount} 章规模不一致：${brief.sectionCount < p.targetCount ? '少于目标，后续章节需扩写' : '多于目标，内容需压缩或合并'}。`
      : '';
    const opening = imported && usage === 'continuation' ? [
      `已保存作品素材：${escape(brief.kindLabel)} · ${escape(brief.usageLabel)} · ${brief.chars} 字 · ${brief.bytes} 字节${brief.summaryChars ? ' · 摘要 ' + brief.summaryChars + ' 字' : ''}。`,
      `已导入前 ${summary.count} 章已有正文（完整正文共 ${summary.bytes} 字节，受保护，不参与 AI 重写），占用总章数 ${p.targetCount} 章的前 ${summary.count} 个名额；第 ${summary.count + 1}–${p.targetCount} 章为后续规划。`,
      `模型分批发送范围：${escape(formalWrittenScopeNote(book))}`,
      '全部内容齐备并通过校验后会自动应用写作计划；应用后需完成已导入章节的事实与交接提取，且无必需交接待核对，才可从第 ' + (summary.count + 1) + ' 章续写。本次不生成正文。',
    ] : [
      `已保存作品素材：${escape(brief.kindLabel)}${brief.usage ? ' · ' + escape(brief.usageLabel) : ''} · ${brief.chars} 字 · ${brief.bytes} 字节${brief.sectionCount ? ' · ' + brief.sectionCount + ' ' + brief.unit : ''}${brief.summaryChars ? ' · 摘要 ' + brief.summaryChars + ' 字' : ''}。`,
      ...(manuscriptReference ? ['你提供的已有正文仅作范本参考，不算已写章节，系统仍从第一章规划和生成，不会把原稿当作已写章节。'] : []),
      ...(scaleLine ? [scaleLine] : []),
      `模型会分批收到故事主线、素材摘要及相关原文片段；长素材不会整份发送。首批「${escape(formalBatchLabel(batch))}」发送范围：${escape(preview?.note ?? '按批次字段说明发送')}`,
      '全部内容齐备并通过校验后自动应用写作计划；本次不生成正文。',
    ];
    showDialog('开始准备', dialogCopy(`会按作品素材开始准备《${escape(book.title)}》的 ${p.targetCount} 章计划。`, [
      ...opening,
      `共 ${total} 批；本次最多 ${estimate} 次（每批校验失败最多重试 2 次），全作上限 ${p.callLimit} 次、已用 ${p.usedCalls} 次。`,
      ...(firstRoute ? ['本批模型：' + escape(firstRoute) + '（大纲规划岗位；可在「模型设置」切换）'] : []),
    ], `<p>作品编号：${escape(book.id)} · 阶段：${escape(p.phase)}</p><p>发送范围：${escape(sendingScope(book, 'prepare', batch))}</p>`), async () => {
      if (project() !== book || firstContext() !== firstBefore || formalJob || closing) throw new Error('作品或候选已变化，请重新确认。');
      dialog.close();
      await runFormalBatches(book, { chain: true });
      return false;
    }, '确认发送并启动', '', 'confirm');
    dialog.querySelector('.dialog-actions [data-action="close-dialog"]')?.focus();
    return;
  }
  const remaining = formalProgress(book).remaining;
  const imported = hasImportedChapters(book);
  const continuation = Boolean(book.material && resolveMaterialUsage(book.material, true) === 'continuation');
  const importedCount = book.chapters.filter((chapter) => chapter.imported?.locked === true).length;
  const context = () => JSON.stringify([formalBasis(book), p]);
  const before = context();
  const routeLabel = roleLineLabel('plan');
  showDialog('继续准备', dialogCopy(`会连续保存《${escape(book.title)}》剩余 ${remaining} 批候选。`, [
    imported || continuation
      ? `从「${escape(formalBatchLabel(batch))}」做到每章写作安排；全部检查通过后自动应用写作计划` + (imported ? '；应用后先提取已导入正文前 ' + importedCount + ' 章的事实与交接，再从第 ' + (importedCount + 1) + ' 章续写。' : '，可开始写正文。')
      : `从「${escape(formalBatchLabel(batch))}」做到每章写作安排；全部检查通过后自动应用写作计划，可开始写正文。`,
    '不写正文，不改正典。',
    `本次最多 ${Math.min((remaining + Math.max(0, remainingSegmentCalls(book) - 1)) * 3, p.callLimit - p.usedCalls)} 次；每批或每段校验失败最多重试 2 次。全作 ${p.callLimit} 次，已用 ${p.usedCalls} 次，触顶即停。`,
    ...(continuation ? ['已导入正文发送范围：' + escape(formalWrittenScopeNote(book)) + '。'] : book.material ? ['已保存作品素材：模型会分批收到摘要与相关原文片段；本批发送范围：' + escape((() => { try { return formalInput(book, batch).authorMaterial?.note ?? ''; } catch { return ''; } })()) + '。'] : []),
    ...(routeLabel ? ['本批模型：' + escape(routeLabel) + '（大纲规划岗位；可在「模型设置」切换）'] : []),
  ], `<p>作品编号：${escape(book.id)} · 阶段：${escape(p.phase)}</p><p>发送范围：${escape(sendingScope(book, 'prepare', batch))}</p>`), async () => {
    if (project() !== book || context() !== before || formalJob || closing) throw new Error('作品或候选已变化，请重新确认。');
    dialog.close();
    await runFormalBatches(book, { chain: true });
    return false;
  }, undefined, '', 'confirm');
  dialog.querySelector('.dialog-actions [data-action="close-dialog"]')?.focus();
}

function confirmFormal(action) {
  const book = project(), p = book.production;
  const state = capabilityState(book, null, { closing, ...taskFlags(book), hasBatch: true, budgetSpent: p?.usedCalls >= p?.callLimit });
  const name = 'production-' + action;
  const opening = capabilityPolicy(name, state, 'confirm');
  if (!opening.allowed) { if (opening.message) notice(opening.message); return; }
  const restarting = action === 'restart';
  const batch = restarting ? { kind: 'story' } : nextFormalRequest(book);
  if (!batch) return;
  const context = () => JSON.stringify([formalBasis(book), p]);
  const before = context();
  const label = formalBatchLabel(batch);
  const title = restarting ? '用当前资料重新生成' : p.preparation?.state === 'failed' ? '重试本批' : '准备下一批';
  const routeLabel = roleLineLabel('plan');
  const continuation = Boolean(book.material && resolveMaterialUsage(book.material, true) === 'continuation');
  showDialog(title, dialogCopy(restarting ? `会用当前资料重新生成《${escape(book.title)}》的内容。` : `会保存《${escape(book.title)}》的「${escape(label)}」工作内容。`, [
    restarting ? '当前写作计划保留到新内容六类齐备并通过校验后自动替换；已有正文、事实与角色状态不改动。' : '只保存本批工作内容，不改正典；六类齐备并通过校验后自动应用写作计划。',
    `本次最多 ${Math.min((batch.kind === 'segments' ? remainingSegmentCalls(book) : 1) * 3, p.callLimit - p.usedCalls)} 次；全作 ${p.callLimit} 次，已用 ${p.usedCalls} 次。`,
    ...(continuation ? ['已导入正文发送范围：' + escape(formalWrittenScopeNote(book)) + '。'] : book.material ? ['已保存作品素材：模型会分批收到摘要与相关原文片段；本批发送范围：' + escape((() => { try { return formalInput(book, batch).authorMaterial?.note ?? ''; } catch { return ''; } })()) + '。'] : []),
    ...(routeLabel ? ['本批模型：' + escape(routeLabel) + '（大纲规划岗位；可在「模型设置」切换）'] : []),
  ], `<p>作品编号：${escape(book.id)} · 阶段：${escape(p.phase)} · 批次：${escape(label)}</p><p>发送范围：${escape(sendingScope(book, 'prepare', batch))}</p>`), async () => {
    if (project() !== book || context() !== before || formalJob || closing) throw new Error('作品或候选已变化，请重新确认。');
    dialog.close();
    await runFormalBatches(book, { restart: restarting });
    return false;
  }, undefined, '', 'confirm');
  dialog.querySelector('.dialog-actions [data-action="close-dialog"]')?.focus();
}

function confirmAppend(action, key, data) {
  const book = project(), p = book?.production;
  const state = capabilityState(book, null, { closing, ...taskFlags(book) });
  const name = 'production-' + action;
  const opening = capabilityPolicy(name, state, 'confirm');
  if (!opening.allowed) { if (opening.message) notice(opening.message); return; }
  const workspace = db;
  const target = { workspace, book, chapterId: db.chapterId };
  const here = () => db === workspace && project() === book;
  const header = '<p>作品：' + escape(book.title) + ' · ' + escape(book.id) + ' · 计划 v' + p.planVersion + ' · 目标 ' + p.targetCount + ' 章</p>';
  const save = async (mutate) => {
    const previous = structuredClone(book);
    mutate();
    target.chapterId = here() ? db.chapterId : target.chapterId;
    persist(() => Object.assign(book, previous), false, target);
    if (!await latestSave) { if (here()) render(); throw failureError('save', '保存失败，未提交此次改动。'); }
    if (here()) render(); else syncFormalChrome();
    return false;
  };
  if (action === 'append') {
    const tail = book.chapters.at(-1);
    const open = book.threads.filter(thread => thread.status !== '已回收');
    showDialog('追加章节到原作品', dialogCopy(`会扩大《${escape(book.title)}》的目标章数，并生成新章和新计划。`, [
      tail ? escape(chapterLabel(book, tail.id)) + (tail.state === '已完成' ? '已通过审阅。' : '尚未通过审阅，需先通过审阅。') : '没有尾章。',
      '旧正文、原有章节和已应用的写作计划不变；取消不影响旧作。',
      `全作上限 ${p.callLimit} 次，已用 ${p.usedCalls} 次；触顶暂停，不自动扩额。`,
    ], header + `<p>尾章：${tail?.state === '已完成' ? '正文 v' + tail.version : '尚无正文'} · 开放伏笔 ${open.length} 条 · 已确认事实 ${(book.facts ?? []).length} 条</p>`) + '<label>追加章数<input name="count" type="number" min="1" max="80" value="1" required></label><label>续篇目的<textarea name="purpose" rows="2" maxlength="2000" placeholder="例如：接住航标员的下落，收束旧线索。"></textarea></label>', async (values) => {
      if (project() !== book || formalJob || closing) throw new Error('作品已变化，请重新确认。');
      const count = Number(values.get('count'));
      const purpose = String(values.get('purpose') || '').trim();
      dialog.close();
      const controller = new AbortController();
      formalJob = { controller, workspace, book, projectId: book.id, kind: 'append' };
      let task = null;
      try {
        const append = beginAppend(book, count, purpose);
        append.running = true;
        const started = new Date().toISOString();
        task = pushTask({
          kind: 'formal-append', action: '追加章节', projectId: book.id, projectTitle: book.title,
          phase: '正在准备追加', progress: appendProgress(book, append),
          target: { view: 'write', continuation: true }, source: { type: 'append', id: append.id },
          dedupeKey: 'formal-append:' + book.id, startedAt: started, at: started,
        });
        notice('已开始：追加 ' + count + ' 章每章写作安排');
        await save(() => {});
        let batch, errors = [], formatRetries = 0;
        while ((batch = nextAppendBatch(book))) {
          if (p.usedCalls >= p.callLimit) throw failureError('budget');
          const live = book.production.append;
          if (task) touchTask(task.id, { phase: appendPhase(batch, live), progress: appendProgress(book, live) });
          let parsedReply, skipBatch = false;
          const parseAppend = text => {
            const parsed = parsePlan(text);
            const copyErrors = formalCopyErrors({ [batch.kind]: parsed?.result });
            if (copyErrors.length) {
              const detail = copyErrors.join(' ');
              const error = failureError('semantic', detail);
              error.authorDetail = detail;
              error.copyErrors = copyErrors;
              throw error;
            }
            return parsed;
          };
          for (let responseTry = 1;; responseTry++) {
            if (controller.signal.aborted) throw failureError('cancelled');
            if (p.usedCalls >= p.callLimit) throw failureError('budget');
            const attempt = { id: id(), batch, used: ++p.usedCalls, ...(errors.length && { errors }) };
            p.attempt = attempt;
            await save(() => {});
            try {
              parsedReply = await generate(formalTask, { projectId: book.id, attemptId: attempt.id }, controller.signal, parseAppend);
              break;
            } catch (error) {
              if (controller.signal.aborted) throw error;
              if (error.fallbackAttempted) throw error;
              if (error.copyErrors) {
                if (formatRetries >= 2) throw failureError('semantic');
                formatRetries += 1;
                errors = error.copyErrors;
                skipBatch = true;
                break;
              }
              if (isInvalidResponseFailure(error) && responseTry <= 2 && p.usedCalls < p.callLimit) continue;
              if (isInvalidResponseFailure(error) && responseTry > 1) {
                error.authorDetail = [error.authorDetail, '已自动重试 ' + (responseTry - 1) + ' 次仍失败。'].filter(Boolean).join('；');
              }
              throw error;
            }
          }
          if (skipBatch) continue;
          const { result } = parsedReply;
          if (closing || !workspace.projects.includes(book)) throw failureError('stale');
          formatRetries = 0;
          errors = [];
          stageAppendBatch(book, batch, result);
          if (task) touchTask(task.id, { progress: appendProgress(book, book.production.append) });
          delete p.attempt;
          await save(() => {});
        }
        const added = p.append?.requestedCount ?? count;
        const appendErrors = validateAppendPlan(book);
        if (appendErrors.length) { const error = failureError('semantic', appendErrors.join('；')); error.authorDetail = appendErrors.join('；'); throw error; }
        releaseAppendPlan(book, JSON.stringify(p.append));
        await save(() => {});
        notice('追加的每章写作安排在生成完成后已自动应用（写作计划 第 ' + p.planVersion + ' 版）。');
        if (task) settleTask(task.id, { status: 'done', result: { summary: '已生成并自动应用追加 ' + added + ' 章的续篇每章写作安排（写作计划 第 ' + p.planVersion + ' 版）。' } });
      } catch (error) {
        const cancelled = controller.signal.aborted;
        const code = cancelled ? 'cancelled' : (error.failureCode || 'operation');
        const reason = failureText(cancelled ? 'cancelled' : error.failureCode, 'prepare', error.authorDetail ?? '', error.transportHint);
        if (task) settleTask(task.id, cancelled
          ? { status: 'cancelled', result: { summary: '已停止追加；已生成的候选仍保留，可在「续篇」取消追加后重新发起。' } }
          : { status: 'failed', error: { code, message: reason, ...(error.authorDetail && { authorDetail: error.authorDetail }), ...(error.transportHint && { transportHint: error.transportHint }), ...(error.diagnostic && { diagnostic: error.diagnostic }) } });
        if (p.attempt) { delete p.attempt; await save(() => {}).catch(() => {}); }
        if (p.append?.running) { delete p.append.running; await save(() => {}).catch(() => {}); }
        notice(reason);
      } finally { formalJob = null; if (here()) { view = 'write'; render(); } else syncFormalChrome(); }
      return false;
    });
    return;
  }
  if (action === 'append-cancel') {
    const lock = JSON.stringify(p.append);
    showDialog('取消追加', dialogCopy(`会移除《${escape(book.title)}》尚未应用的 ${p.append.requestedCount} 个新章与内容。`, ['旧正文、原有章节和已应用的写作计划不变。'], header), () => {
      if (project() !== book || JSON.stringify(p.append) !== lock) throw new Error('追加候选已变化。');
      return save(() => cancelAppend(book));
    }, undefined, '', 'confirm');
  }
}

function confirmWriting(action, key, data) {
  const book = project(), current = chapter();
  const pendingBatch = book.production?.writingBatch;
  const handoffConflict = current && ['resume', 'handoff-adopt'].includes(action) && pendingBatch?.state === 'paused' && pendingBatch.chapterIds?.[pendingBatch.cursor] === current.id
    ? writingHandoffConflict(book, current, pendingBatch) : null;
  const state = capabilityState(book, current, { desktop, closing, ...taskFlags(book), wrongTarget: Boolean(key && key !== book?.id && key !== current?.id), ...(handoffConflict ? { handoffConflict } : {}) });
  const decision = capabilityPolicy('production-' + action, state, 'confirm');
  if (!decision.allowed) { notice(decision.message || pausedWritingText(book.production?.writingBatch) || '当前不能执行这个操作。'); return; }
  const p = book.production, batch = p.writingBatch;
  const workspace = db;
  const taskTarget = { workspace, book, chapterId: db.chapterId };
  const here = () => db === workspace && project() === book;
  const header = '<p>作品：' + escape(book.title) + ' · ' + escape(book.id) + ' · 计划 v' + p.planVersion + '</p>';
  const target = c => '<li>' + escape(chapterLabel(book, c.id)) + ' · ' + escape(c.id) + ' · 正文 v' + c.version + '</li>';
  const basis = () => contentOf(book);
  const before = basis();
  const guard = () => {
    if (project() !== book || chapter() !== current || basis() !== before || closing || formalJob) throw new Error('作品或章节已变化，请重新确认。');
  };
  const modal = (title, contents, submit, kind = 'confirm') => {
    showDialog(title, contents, submit, undefined, '', kind);
    dialog.querySelector('[type="submit"]').dataset.action = 'production-writing-confirm';
  };
  const save = async (mutate) => {
    const previous = structuredClone(book);
    mutate();
    taskTarget.chapterId = here() ? db.chapterId : taskTarget.chapterId;
    persist(() => Object.assign(book, previous), false, taskTarget);
    if (!await latestSave) { if (here()) render(); throw failureError('save', '保存失败，未提交此次改动。'); }
    if (here()) render(); else syncFormalChrome();
    return false;
  };
  if (action === 'write-pause') {
    const job = formalJob;
    const active = book.chapters.find(c => c.id === batch.chapterIds[batch.cursor]);
    modal('暂停正文生成', dialogCopy(`会暂停${escape(chapterLabel(book, active.id))}的正文生成。`, [`不会再预留调用；已发出的调用可能计费。当前 ${batch.usedCalls}/${batch.callLimit} 次。`], header + '<ul>' + target(active) + '</ul>'), () => {
      if (formalJob !== job || p.writingBatch !== batch) throw new Error('批次已结束。');
      job.controller.abort(); return false;
    });
    return;
  }
  if (['single','range','all','rewrite','resume'].includes(action)) {
    const resume = action === 'resume';
    const label = { single: '生成本章', range: '从本章起连续生成', all: '生成全部未生成章', rewrite: '重写本章', resume: '继续正文生成' }[action];
    const preview = count => {
      const budget = resume ? { chapterIds: batch.chapterIds.slice(batch.cursor), skippedIds: [], estimated: batch.chapterIds.slice(batch.cursor).reduce((sum, id) => sum + (Math.ceil(book.chapters.find(c => c.id === id).goal / 1250) + 1), 0) - batch.parts.length, callLimit: batch.callLimit - batch.usedCalls, perChapterLimit: batch.perChapterLimit } : rangeBudget(book, current?.id, action, count);
      const targets = budget.chapterIds.map(id => book.chapters.find(c => c.id === id));
      if (!targets.length) throw new Error('所选范围没有可生成章节。');
      const skipped = budget.skippedIds.map(id => book.chapters.find(c => c.id === id));
      let assumptions = '', materialLine = '';
      if (targets.length === 1) {
        try {
          const input = formalWritingInput(book, targets[0], resume ? batch : { planVersion: p.planVersion, parts: [] });
          assumptions = '<ul>' + input.inputs.map(row => '<li>' + escape(row.source === 'plan' ? '计划假设，未确认实现：' + row.value : '已确认来源：' + row.key) + '</li>').join('') + '</ul>';
          if (input.sourceExcerpt) materialLine = '本章另带入作品素材片段（' + input.sourceExcerpt.range + '，最多约 6 KiB，经未揭晓伏笔过滤），不发送旧稿。';
        } catch (error) { assumptions = '<p>' + escape(error.message) + '</p>'; }
      } else if (book.material) materialLine = '如各章有可靠对应的作品素材片段，另带入对应片段（每章最多约 6 KiB，经未揭晓伏笔过滤），不发送旧稿。';
      const scope = targets.length === 1 ? escape(chapterLabel(book, targets[0].id)) : `《${escape(book.title)}》的 ${targets.length} 章`;
      const withTech = targets.map((target) => ({ target, used: techniqueUsage(book, target) })).filter((row) => row.used.length);
      const techNote = withTech.length === 0 ? '' : withTech.length === 1
        ? '吸引读者的写法：' + chapterLabel(book, withTech[0].target.id) + ' 带入 ' + withTech[0].used.length + ' 条 ' + withTech[0].used.map((item) => item.title + '〔' + item.type + '〕').join('、') + '（抽象形成逻辑，不含范本原文、短引与不想保留的内容）。'
        : '吸引读者的写法：本批 ' + withTech.length + ' 章带入作者启用的抽象技法卡（每章最多 2 条），不含范本原文、短引与不想保留的内容。';
      modal(label, dialogCopy(`会为${scope}生成正文，校验和提取成功后直接写入手稿。`, [
        `预计 ${budget.estimated} 次；每章最多 ${budget.perChapterLimit} 次；${resume ? '本批剩余' : '本批最多'} ${budget.callLimit} 次。`,
        '遇到冲突、重试、保存失败、超时或触顶时暂停；取消或超时可能已计费，已保存的内容不丢。',
        `替换正文时只保留上一版旧稿。${skipped.length ? '跳过已有稿或受保护的 ' + skipped.length + ' 章。' : ''}`,
        ...(techNote ? [techNote] : []),
      ], header + '<ul>' + targets.map(target).join('') + '</ul>' + (skipped.length ? '<p>跳过章节</p><ul>' + skipped.map(target).join('') + '</ul>' : '') + assumptions
        + (roleLineLabel('draft') || roleLineLabel('extract')
          ? '<p data-batch-route="writing">本批模型：起稿 ' + escape(roleLineLabel('draft') || '未设置') + '；提取事实与角色状态 ' + escape(roleLineLabel('extract') || '未设置') + '。可在「模型设置」按岗位切换。</p>'
          : '<p>默认由 DeepSeek 起稿并提取事实与角色状态；可在「模型设置」按岗位切换。</p>')
        + '<p>发送本章简报、相关资料、启用规则、交接及已通过审阅的章尾，不发送旧稿。' + escape(materialLine) + '</p>'), async () => {
        guard();
        if (budget.callLimit <= 0) throw new Error('剩余额度不足。请先收口批次，再单独确认新范围与预算。');
        dialog.close();
        await startFormalWriting(book, resume ? batch : { id:id(), planVersion:p.planVersion, chapterIds:budget.chapterIds, cursor:0, state:'running', usedCalls:0, callLimit:budget.callLimit, chapterUsed:0, perChapterLimit:budget.perChapterLimit, parts:[], rewrite:action === 'rewrite' }, label);
        return false;
      });
    };
    try {
      if (action === 'range') showDialog('预览范围', dialogCopy(`从${escape(chapterLabel(book, current.id))}起选择要连续生成的章数。`, [], header) + '<label>连续生成章数<input name="count" type="number" min="1" max="' + (book.chapters.length - chapterNumber(book, current.id) + 1) + '" value="' + (data?.count ?? 2) + '" required></label>', values => { guard(); preview(Number(values.get('count'))); return false; });
      else preview(1);
    } catch (error) { notice(error.message); }
    return;
  }
  if (action === 'close') {
    modal('收口本批正文', dialogCopy('会结束本批，不标记通过审阅。', ['保留所有已写入的正本与旧稿；新批次需另行确认。', `不调用模型；原批 ${batch.usedCalls}/${batch.callLimit} 次。`], header + '<ul>' + batch.chapterIds.map(id => target(book.chapters.find(c => c.id === id))).join('') + '</ul>'), async () => { guard(); await save(() => { batch.state = 'closed'; batch.parts = []; delete batch.attempt; delete batch.extraction; delete batch.repair; }); closeWritingTask(batch); render(); return false; });
    return;
  }
  if (!current) return;
  const details = header + '<ul>' + target(current) + '</ul>';
  const chapterName = escape(chapterLabel(book, current.id));
  if (action === 'handoff-adopt') {
    const conflict = writingHandoffConflict(book, current, batch);
    if (!conflict) { notice('当前没有需要裁决的交接冲突。'); return; }
    if (!conflict.canAdopt) { notice('当前不能采信正文实际（缺少实际值或正文原句，或来源章还有硬性重核）；请到上一章处理。'); return; }
    const sourceName = escape(chapterLabel(book, conflict.sourceChapterId));
    modal('采信正文实际', dialogCopy(`会按你的裁决，让${chapterName}使用${sourceName}的正文实际交接继续生成。`, [
      '只记录作者裁决：不改已应用的写作计划，也不改上一章正文。',
      '不调用模型。之后可继续正文生成；若上一章改稿、版本或确认交接/重新提取发生变化，裁决会自动失效。',
    ]) + handoffConflictHtml(conflict) + '<details class="dialog-details"><summary>批次与章节信息</summary>' + details + '</details>', async () => {
      guard();
      let next = null;
      await save(() => {
        adoptHandoffActual(book, conflict.sourceChapterId, conflict.key, { revision: conflict.sourceChapterVersion, handoffRevision: conflict.handoffRevision, consumerId: current.id });
        next = writingHandoffConflict(book, current, batch);
        if (next) {
          batch.failureCode = 'author-review';
          batch.authorDetail = next.message;
          batch.conflict = next;
          batch.reason = failureText('author-review', 'writing', next.message);
        } else {
          delete batch.failureCode; delete batch.reason; delete batch.authorDetail; delete batch.conflict;
        }
        syncWritingTaskAfterDecision(batch, !next);
      });
      notice(next ? '已采信正文实际；本章还有另一项硬性交接冲突需要裁决。' : '已按你的决定采信正文实际，可继续生成。');
      return false;
    });
    return;
  }
  if (action === 'body') {
    modal('编辑正文', dialogCopy(`会保存${chapterName}的正文。`, ['不调用模型。'], details) + memo('全文', 'text', current.body), values => {
      guard(); const text = requireText(values,'text','正文'); validateFormalText(book,current,text);
      return save(() => replaceFormalManually(book,current,text));
    }, 'form');
  } else if (action === 'handoff') {
    let input;
    try { input = formalHandoffInput(book,current); } catch (error) { notice(error.message); return; }
    modal('重新提取事实', dialogCopy(`提取成功后会自动更新${chapterName}的资料。`, ['调用模型 1 次。'], details + '<p>默认使用 DeepSeek；发送本章正文、计划键、在场角色名单与当前手填资料。</p>'), async () => {
      guard();
      const controller = new AbortController();
      const attempt = { id:id(), revision:current.version, fingerprint:writingFingerprint(input) };
      formalJob = { controller, workspace, book, projectId: book.id, kind: 'handoff' };
      dialog.close();
      let task = null;
      try {
        await save(() => { current.handoffAttempt = attempt; });
        task = pushTask({ kind: 'handoff', action: '重新提取事实与角色状态', projectId: book.id, projectTitle: book.title, chapterId: current.id, chapterLabel: chapterLabel(book, current.id), phase: '正在等模型返回', target: { view: 'write', chapterId: current.id, dock: 'context' }, source: { type: 'handoff', id: attempt.id }, dedupeKey: 'handoff:' + book.id + ':' + current.id });
        activeHandoff = { taskId: task.id, projectId: book.id, chapterId: current.id, controller };
        notice('已开始：重新提取第 ' + chapterNumber(book, current.id) + ' 章事实与角色状态');
        if (here()) render(); else syncFormalChrome();
        const result = await generate('formal-handoff', { projectId:book.id, chapterId:current.id, attemptId:attempt.id }, controller.signal);
        if (controller.signal.aborted || current.handoffAttempt !== attempt || writingFingerprint(formalHandoffInput(book,current)) !== attempt.fingerprint) throw failureError('stale');
        const review = stageHandoff(book,current,result);
        await save(() => { applyFormalHandoff(book,current,review); });
        const summary = handoffSummary(review);
        settleTask(task.id, { status: 'done', result: { summary } });
        notice('重新提取完成：' + summary);
      } catch (error) {
        const aborted = controller.signal.aborted;
        const code = aborted ? 'cancelled' : error.failureCode;
        const reason = failureText(code, 'handoff', error.authorDetail ?? '', error.transportHint);
        if (current.handoffAttempt === attempt) { await save(() => { delete current.handoffAttempt; }).catch(() => {}); }
        if (task) settleTask(task.id, aborted ? { status: 'cancelled', result: { summary: '已取消，原正文和资料未改动。' } } : { status: 'failed', error: { code: code || 'operation', message: reason, ...(error.transportHint && { transportHint: error.transportHint }), ...(error.diagnostic && { diagnostic: error.diagnostic }) } });
        notice(reason);
      }
      finally { activeHandoff = activeHandoff?.taskId === task?.id ? null : activeHandoff; formalJob = null; if (here()) render(); else syncFormalChrome(); }
      return false;
    });

  }
}

function confirmImportedHandoff() {
  const book = project(), p = book?.production;
  if (!book || !isFormal(book)) return;
  const state = capabilityState(book, null, { desktop, closing, ...taskFlags(book) });
  const decision = capabilityPolicy('production-import-handoff', state, 'confirm');
  if (!decision.allowed) { if (decision.message) notice(decision.message); return; }
  const pending = importedHandoffPending(book);
  if (!pending.length) { notice('已导入章节的事实与交接已提取。'); return; }
  const perChapterLimit = 2, callLimit = pending.length * perChapterLimit;
  const importedCount = book.chapters.filter((chapter) => chapter.imported?.locked === true).length;
  showDialog('提取已导入正文事实', dialogCopy(`会按章序提取《${escape(book.title)}》已导入的前 ${importedCount} 章事实与角色状态，供第 ${importedCount + 1} 章起续写使用。`, [
    `本次待提取 ${pending.length} 章：${pending.slice(0, 3).map((chapter) => escape(chapterLabel(book, chapter.id))).join('、')}${pending.length > 3 ? ' 等' : ''}。`,
    `本次预算最多 ${callLimit} 次（每章最多 ${perChapterLimit} 次，含同章失败重试）；提取成功即应用，不另做候选勾选。`,
    '未获可靠证据的必需交接会标为需作者核对，不会自动视为完整；若正文与当前计划的伏笔揭示时点冲突，会停止并提示修正计划。',
    '不修改正文与已应用的写作计划。',
  ], `<p>作品编号：${escape(book.id)} · 阶段：${escape(p.phase)}</p><p>发送范围：${escape(sendingScope(book, 'writing'))}</p>`), async () => {
    if (project() !== book || formalJob || closing) throw new Error('作品或任务已变化，请重新确认。');
    dialog.close();
    await runImportedHandoffs(book, pending.map((chapter) => chapter.id), { perChapterLimit, callLimit });
    return false;
  }, '开始提取', '', 'confirm');
  dialog.querySelector('.dialog-actions [data-action="close-dialog"]')?.focus();
}

async function runImportedHandoffs(book, chapterIds, { perChapterLimit, callLimit }) {
  const controller = new AbortController();
  const workspace = db;
  const here = () => db === workspace && project() === book;
  const job = formalJob = { controller, workspace, book, projectId: book.id, kind: 'imported-handoff' };
  const p = book.production;
  const record = p.importedHandoff = { id: id(), chapterIds: [...chapterIds], cursor: 0, state: 'running', usedCalls: 0, callLimit, perChapterLimit, at: new Date().toISOString() };
  let task = null;
  let checkpoint = structuredClone(book);
  const save = async () => {
    const chapterId = here() ? db.chapterId : '';
    persist(() => Object.assign(book, checkpoint), false, { workspace, book, chapterId });
    if (!await latestSave) throw failureError('save');
    checkpoint = structuredClone(book);
  };
  const settle = (status, summary) => {
    if (!task) return;
    if (status === 'done') settleTask(task.id, { status: 'done', result: { summary } });
    else settleTask(task.id, { status, error: { code: status === 'paused' ? 'paused' : 'imported-handoff', message: summary } });
  };
  try {
    task = pushTask({ kind: 'handoff', action: '提取已导入正文事实', projectId: book.id, projectTitle: book.title, phase: '正在提取已导入正文事实', target: { view: 'project', prep: true }, source: { type: 'imported-handoff' }, dedupeKey: 'imported-handoff:' + book.id });
    await save();
    for (let i = 0; i < chapterIds.length; i++) {
      if (controller.signal.aborted) { record.state = 'paused'; record.reason = '已取消'; break; }
      if (record.usedCalls >= record.callLimit) { record.state = 'paused'; record.reason = '本次提取预算已用尽。'; break; }
      const chapter = book.chapters.find((item) => item.id === chapterIds[i]);
      if (!chapter) { record.state = 'failed'; record.reason = '待提取章节已不存在。'; break; }
      if (handoffCurrent(book, chapter)) { record.cursor = i + 1; await save(); continue; }
      let ok = false, lastMessage = '';
      for (let tries = 0; tries < record.perChapterLimit && record.usedCalls < record.callLimit; tries++) {
        if (controller.signal.aborted) break;
        let input;
        try { input = formalHandoffInput(book, chapter); }
        catch (error) { record.state = 'failed'; record.reason = error.message || '已导入正文无法提取。'; lastMessage = record.reason; break; }
        const attempt = { id: id(), revision: chapter.version, fingerprint: writingFingerprint(input) };
        chapter.handoffAttempt = attempt;
        record.usedCalls += 1;
        record.state = 'running';
        delete record.reason;
        await save();
        try {
          const result = await generate('formal-handoff', { projectId: book.id, chapterId: chapter.id, attemptId: attempt.id }, controller.signal);
          if (controller.signal.aborted) throw failureError('cancelled');
          if (chapter.handoffAttempt !== attempt || chapter.version !== attempt.revision || writingFingerprint(formalHandoffInput(book, chapter)) !== attempt.fingerprint) throw failureError('stale', '章节在提取期间发生变化，未应用本次结果。');
          const review = stageHandoff(book, chapter, result);
          applyFormalHandoff(book, chapter, review);
          delete chapter.handoffAttempt;
          record.cursor = i + 1;
          delete record.reason;
          await save();
          ok = true;
          break;
        } catch (error) {
          delete chapter.handoffAttempt;
          if (controller.signal.aborted || error?.failureCode === 'cancelled') { record.state = 'paused'; record.reason = '已取消'; break; }
          lastMessage = failureText(error?.failureCode || 'operation', 'handoff', error?.authorDetail ?? error?.message ?? '', error?.transportHint);
          record.state = 'failed';
          record.reason = lastMessage;
          await save().catch(() => {});
          if (tries + 1 < record.perChapterLimit && record.usedCalls < record.callLimit) { record.state = 'running'; delete record.reason; continue; }
          break;
        }
      }
      if (!ok) {
        if (record.state === 'running') { record.state = 'failed'; record.reason = lastMessage || '本批提取没有完成。'; }
        break;
      }
    }
    if (record.state === 'running') {
      record.state = importedHandoffPending(book).length === 0 ? 'done' : 'paused';
      if (record.state === 'paused' && !record.reason) record.reason = '本批提取未完成。';
    }
    if (record.state === 'done') delete record.reason;
    await save().catch(() => {});
    if (record.state === 'done') {
      const issues = importedHandoffIssues(book).length;
      const summary = '已提取 ' + record.chapterIds.length + ' 章；调用 ' + record.usedCalls + '/' + record.callLimit + ' 次' + (issues ? '，仍有 ' + issues + ' 项必需交接待作者核对。' : '。');
      settle('done', summary);
      notice('已导入正文事实提取完成：' + summary);
    } else {
      const summary = record.reason || '本批提取没有完成。';
      const status = record.state === 'paused' ? 'paused' : 'failed';
      settle(status, summary);
      notice((status === 'paused' ? '提取已暂停：' : '提取没有完成：') + summary);
    }
  } catch (error) {
    if (!['done', 'paused', 'failed'].includes(record.state)) { record.state = 'failed'; record.reason = error?.message || '保存失败。'; }
    await save().catch(() => {});
    const message = error?.message || '提取没有完成。';
    settle(controller.signal.aborted ? 'paused' : 'failed', message);
    notice(message);
  } finally {
    if (formalJob === job) formalJob = null;
    if (view === 'project' && project() === book) render(); else syncFormalChrome();
  }
}

async function startFormalWriting(book, batch, actionLabel = '生成正文') {
  const controller = new AbortController();
  const p = book.production;
  const workspace = db;
  const here = () => db === workspace && project() === book;
  let checkpoint = structuredClone(book);
  let savedChapterId = db.chapterId;
  const job = formalJob = { controller, workspace, book, projectId: book.id, kind: 'writing' };
  let task = null;
  const save = async () => {
    const chapterId = here() ? db.chapterId : savedChapterId;
    persist(() => { Object.assign(book, checkpoint); if (here()) db.chapterId = chapterId; }, false, { workspace, book, chapterId });
    if (!await latestSave) throw failureError('save');
    checkpoint = structuredClone(book);
    savedChapterId = chapterId;
  };
  try {
    batch.state = 'running'; delete batch.reason; delete batch.failureCode; delete batch.authorDetail; delete batch.conflict; delete batch.transportHint; delete batch.diagnostic;
    if (!(batch.extraction?.validated === true && typeof batch.extraction.body === 'string' && batch.attempt)) {
      delete batch.attempt; delete batch.extraction; delete batch.repair;
    }
    p.phase = 'writing'; p.writingBatch = batch;
    const fields = writingTaskFields(book, batch);
    task = pushTask({ kind: 'formal-writing', action: actionLabel, projectId: book.id, projectTitle: book.title, chapterId: fields.chapterId, chapterLabel: fields.chapterLabel, phase: fields.phase, progress: fields.progress, target: fields.target, source: { type: 'writingBatch', id: batch.id }, dedupeKey: 'formal-writing:' + book.id + ':' + batch.id });
    notice('已开始：' + actionLabel + (fields.chapterId ? ' · ' + chapterLabel(book, fields.chapterId) : ''));
    await save();
    if (here() && view === 'write') render(); else syncFormalChrome();
    await ensureTechniqueSources(book);
    const migrationGuard = isMigrationProject(book) ? await migrationController.guardFor(book) : null;
    await runFormalWriting(book,batch,{signal:controller.signal,save,generate:(input,signal) => generate('formal-chapter',input,signal),repair:(input,signal) => generate('formal-prose-repair',input,signal),extract:(input,signal) => generate('formal-handoff',input,signal),migrationGuard,onProgress:() => { if (task) touchTask(task.id, writingTaskFields(book, batch)); if (here() && view === 'write') render(); else syncFormalChrome(); }});
    if (batch.state === 'done') {
      const first = book.chapters.find(c => c.id === batch.chapterIds[0]);
      if (first) {
        if (task) touchTask(task.id, { chapterId: first.id, chapterLabel: chapterLabel(book, first.id), target: { view: 'write', chapterId: first.id } });
        if (here() && view === 'write') openChapter(first.id);
        await save();
      }
    }
    if (task) settleTask(task.id, writingOutcome(batch));
  } catch (error) {
    const restored = book.production.writingBatch;
    const reason = failureText(error.failureCode, 'writing', error.authorDetail ?? '', error.transportHint);
    if (restored?.state === 'running') {
      restored.state = 'paused'; restored.failureCode = failureCode(error.failureCode); restored.reason = reason;
      if (error.authorDetail ?? error.message) restored.authorDetail = error.authorDetail ?? error.message; else delete restored.authorDetail;
      if (error.handoffConflict) restored.conflict = error.handoffConflict; else delete restored.conflict;
      delete restored.attempt; delete restored.extraction; delete restored.repair;
    }
    if (task) settleTask(task.id, restored?.state === 'paused' ? writingOutcome(restored) : { status: 'failed', error: { code: failureCode(error.failureCode), message: reason } });
    notice(reason);
  } finally { if (formalJob === job) formalJob = null; if (here() && view === 'write') render(); else syncFormalChrome(); }
}

async function startTrial() {
  const book = project();
  const plan = book.production;
  if (closing || trialJob || plan?.mode !== trialDirectory || plan.next >= plan.targetCount) return;
  const controller = new AbortController();
  trialJob = { book, controller };
  try {
    await runTrial(book, { generate, signal: controller.signal, async save(rollback) {
      persist(rollback);
      if (!await latestSave) throw new Error('试用进度未能保存，已停止。');
      render();
    } });
    notice('试用稿已生成，请逐章审阅。');
  } catch (error) {
    plan.sessionState = controller.signal.aborted ? 'paused' : 'blocked';
    persist();
    await latestSave;
    notice(controller.signal.aborted ? '已停止生成，保留此前完整稿件。' : error.message);
  } finally {
    trialJob = null;
    render();
  }
}

async function savePreparationEdit(book, patch) {
  if (project() !== book || closing) throw new Error('作品已变化，请重新提交。');
  if (preparationLocked(book)) throw new Error(preparationLockMessage);
  const backup = structuredClone(book);
  const summary = updatePreparation(book, patch);
  persist(() => {
    const used = book.production?.usedCalls;
    for (const key of Object.keys(book)) if (!Object.hasOwn(backup, key)) delete book[key];
    Object.assign(book, backup);
    if (book.production && used !== undefined) book.production.usedCalls = used;
  });
  if (desktop && !await latestSave) { render(); throw failureError('save', '保存失败，已撤回此次修改。'); }
  render();
  const affected = summary.affected?.length ? '；受影响章节：' + summary.affected.map((id) => chapterLabel(book, id)).join('、') + '（可重写或需复核）' : '';
  const message = summary.applied ? '已保存并应用（写作计划 第 ' + summary.planVersion + ' 版）' + affected : '已保存到工作内容；六类齐备并通过校验后自动应用';
  return { ...summary, message };
}
function linesValue(values, name) {
  return String(values.get(name) ?? '').split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
}
function checkboxGroup(legend, name, options, selected) {
  return '<fieldset><legend>' + escape(legend) + '</legend><div class="check-grid">' + (options.length ? options.map(([key, label]) => '<label><input name="' + name + '" type="checkbox" value="' + escape(key) + '"' + (selected.includes(key) ? ' checked' : '') + '>' + escape(label) + '</label>').join('') : '<span class="prep-note">暂无可选项</span>') + '</div></fieldset>';
}
function openPrepEdit(data) {
  const book = project(), kind = data?.kind;
  if (!book || !isFormal(book)) return;
  if (preparationLocked(book)) { notice(preparationLockMessage); return; }
  const p = book.production, work = p.pendingPlan ?? p.plan, world = resolvePlanValue(book, 'world') ?? {};
  const entries = (Array.isArray(world.entries) ? world.entries : []).filter((row) => row && typeof row === 'object');
  const people = entries.filter((row) => row.group === '人物'), places = entries.filter((row) => row.group === '世界观');
  const timeline = resolvePlanValue(book, 'timeline') ?? {};
  const threads = (Array.isArray(timeline.threads) ? timeline.threads : []).filter((row) => row && typeof row === 'object');
  const dialogFor = (title, contents, build, submitLabel = '保存修改') => showDialog(title, contents, async (values) => {
    const summary = await savePreparationEdit(book, build(values));
    notice(summary.message);
    return false;
  }, submitLabel, '', 'form');
  if (kind === 'story') {
    const story = resolvePlanValue(book, 'story') ?? {};
    const html = STORY_FIELDS.map(([label, key]) => memo(label, key, story[key] ?? '')).join('')
      + memo('留给续篇的悬念（每行一条）', 'looseEnds', (story.looseEnds ?? []).map((row) => row?.text ?? '').join('\n'));
    dialogFor('编辑故事主线', html, (values) => ({ story: { ...Object.fromEntries(STORY_FIELDS.map(([, key]) => [key, String(values.get(key) ?? '')])), looseEnds: linesValue(values, 'looseEnds') } }));
    return;
  }
  if (kind === 'world-entry') {
    const entry = entries.find((row) => row.id === data.entryId);
    if (!entry) { notice('找不到要编辑的世界设定条目。'); return; }
    const isCharacter = entry.group === '人物';
    const html = field('名称', 'name', entry.name ?? '', 'required maxlength="80"') + field('简短标签', 'label', entry.label ?? '', 'maxlength="60"')
      + memo('详情', 'description', entry.description ?? '')
      + (isCharacter ? field('长期人设', 'anchor', entry.character?.anchor ?? '', 'maxlength="300"') + field('台词声线', 'voice', entry.character?.voice ?? '', 'maxlength="240"') + field('允许变化与触发条件', 'arc', entry.character?.arc ?? '', 'maxlength="300"') : '');
    dialogFor('编辑' + (entry.group || '设定'), html, (values) => ({ world: { entries: [{ id: entry.id,
      name: String(values.get('name') ?? ''), label: String(values.get('label') ?? ''), description: String(values.get('description') ?? ''),
      ...(isCharacter ? { character: { anchor: String(values.get('anchor') ?? ''), voice: String(values.get('voice') ?? ''), arc: String(values.get('arc') ?? '') } } : {}) }] } }));
    return;
  }
  if (kind === 'world-relation' || kind === 'world-relations') {
    const relations = (Array.isArray(world.relations) ? world.relations : []).filter((row) => row && typeof row === 'object');
    const relation = kind === 'world-relation' ? relations.find((row) => row.id === data.id) : (relations.length === 1 ? relations[0] : null);
    if (!relation) { notice(relations.length ? '请在人物关系详情里逐条编辑。' : '还没有人物关系。'); if (relations.length) openPrepDrawer({ type: 'world-relations' }); return; }
    const html = field('关系名称', 'label', relation.label ?? '', 'required maxlength="60"') + memo('关系详情', 'description', relation.description ?? '');
    dialogFor('编辑人物关系', html, (values) => ({ world: { relations: [{ id: relation.id, label: String(values.get('label') ?? ''), description: String(values.get('description') ?? '') }] } }));
    return;
  }
  if (kind === 'timeline-event') {
    const rawEvents = Array.isArray(timeline.events) ? timeline.events : [];
    let row = null;
    if (data.chapterId !== undefined) row = rawEvents.find((item) => item.chapterId === data.chapterId && (data.eventDay === undefined || String(item.day) === String(data.eventDay)));
    else if (data.eventIndex !== undefined) row = sortTimelineEvents(book, rawEvents)[Number(data.eventIndex) || 0];
    const index = rawEvents.indexOf(row);
    if (!row || index < 0) { notice('找不到要编辑的时间线事件。'); return; }
    const html = memo('发生了什么', 'event', row.event ?? '') + checkboxGroup('涉及人物', 'subjectIds', people.map((item) => [item.id, item.name]), Array.isArray(row.subjectIds) ? row.subjectIds : []);
    dialogFor('编辑时间线事件', html, (values) => ({ timeline: { events: [{ index, event: String(values.get('event') ?? ''), subjectIds: values.getAll('subjectIds') }] } }));
    return;
  }
  if (kind === 'timeline-thread' || kind === 'timeline-threads') {
    const thread = kind === 'timeline-thread' ? threads.find((row) => row.id === data.id) : (threads.length === 1 ? threads[0] : null);
    if (!thread) { notice(threads.length ? '请在伏笔详情里逐条编辑。' : '还没有伏笔。'); if (threads.length) openPrepDrawer({ type: 'timeline-threads' }); return; }
    const chapterOptions = [['', '留空'], ...book.chapters.map((chapter, index) => [chapter.id, '第 ' + (index + 1) + ' 章 ' + chapter.title])];
    const html = field('伏笔标题', 'title', thread.title ?? '', 'required maxlength="100"') + memo('可写出的线索', 'clue', thread.clue ?? '') + memo('回收时才能揭晓的真相', 'secret', thread.secret ?? '')
      + select('收束方式', 'closureIntent', [['close', '本书回收'], ['carry', '留待续篇']], thread.closureIntent ?? 'close')
      + select('回收章节', 'payoffId', chapterOptions, thread.payoffId ?? '');
    dialogFor('编辑伏笔', html, (values) => {
      const closureIntent = String(values.get('closureIntent') ?? 'close');
      return { timeline: { threads: [{ id: thread.id, title: String(values.get('title') ?? ''), clue: String(values.get('clue') ?? ''), secret: String(values.get('secret') ?? ''), closureIntent, ...(closureIntent === 'close' ? { payoffId: String(values.get('payoffId') ?? '') } : {}) }] } };
    });
    return;
  }
  if (kind === 'volume') {
    const volumes = Array.isArray(work?.volumes) ? work.volumes : [];
    const row = volumes.find((item) => item.id === data.id);
    if (!row) { notice('找不到要编辑的分卷。'); return; }
    const html = field('卷名', 'title', row.title ?? '', 'required maxlength="100"') + select('功能', 'function', volumeFunctions.map((value) => [value, value]), row.function ?? volumeFunctions[0])
      + memo('核心事件', 'coreEvent', row.coreEvent ?? '') + memo('开卷状态', 'entryState', row.entryState ?? '') + memo('收卷状态', 'exitState', row.exitState ?? '') + memo('本卷结果', 'payoff', row.payoff ?? '')
      + '<label>字数下限<input name="min" type="number" min="1" required value="' + escape(String(row.wordRange?.min ?? 1)) + '"></label>'
      + '<label>字数上限<input name="max" type="number" min="1" required value="' + escape(String(row.wordRange?.max ?? 1)) + '"></label>';
    dialogFor('编辑分卷', html, (values) => ({ volumes: [{ id: row.id, title: String(values.get('title') ?? ''), function: String(values.get('function') ?? ''), coreEvent: String(values.get('coreEvent') ?? ''),
      entryState: String(values.get('entryState') ?? ''), exitState: String(values.get('exitState') ?? ''), payoff: String(values.get('payoff') ?? ''),
      wordRange: { min: Number(values.get('min')), max: Number(values.get('max')) } }] }));
    return;
  }
  if (kind === 'segment') {
    const segments = Array.isArray(work?.segments) ? work.segments : [];
    const row = segments.find((item) => item.id === data.id);
    if (!row) { notice('找不到要编辑的分段。'); return; }
    const first = book.chapters.findIndex((chapter) => chapter.id === row.firstChapterId), last = book.chapters.findIndex((chapter) => chapter.id === row.lastChapterId);
    const chapterOptions = book.chapters.slice(Math.max(0, first), last + 1).map((chapter, offset) => [chapter.id, '第 ' + (Math.max(0, first) + offset + 1) + ' 章 ' + chapter.title]);
    const arcs = Array.isArray(row.arc) ? row.arc : [];
    const arcRows = [...arcs, { chapterId: '', tension: arcTensions[0], emotion: arcEmotions[0], intensity: 5 }].map((arc, index) =>
      '<fieldset><legend>情绪弧线 ' + (index + 1) + (index === arcs.length ? '（新增可选）' : '') + '</legend>'
      + select('落点章节', 'arcChapterId' + index, chapterOptions, arc.chapterId ?? '')
      + select('张力', 'arcTension' + index, arcTensions.map((value) => [value, value]), arc.tension ?? arcTensions[0])
      + select('情绪', 'arcEmotion' + index, arcEmotions.map((value) => [value, value]), arc.emotion ?? arcEmotions[0])
      + '<label>强度<input name="arcIntensity' + index + '" type="number" min="1" max="10" value="' + escape(String(arc.intensity ?? 5)) + '"></label></fieldset>').join('');
    const html = field('分段标题', 'title', row.title ?? '', 'required maxlength="100"') + memo('这一段的目标', 'goal', row.goal ?? '') + memo('转折变化', 'turn', row.turn ?? '')
      + memo('入段状态', 'entryState', row.entryState ?? '') + memo('出段状态', 'exitState', row.exitState ?? '') + memo('读者期待', 'readerExpectation', row.readerExpectation ?? '')
      + memo('本段揭晓（每行一条）', 'openNow', (row.openNow ?? []).join('\n')) + memo('本段保留（每行一条）', 'holdNow', (row.holdNow ?? []).join('\n')) + arcRows;
    dialogFor('编辑按剧情分段', html, (values) => {
      const arc = [];
      for (let index = 0; index <= arcs.length; index++) {
        const chapterId = String(values.get('arcChapterId' + index) ?? '');
        if (!chapterId) continue;
        arc.push({ chapterId, tension: String(values.get('arcTension' + index) ?? arcTensions[0]), emotion: String(values.get('arcEmotion' + index) ?? arcEmotions[0]), intensity: Number(values.get('arcIntensity' + index)) });
      }
      return { segments: [{ id: row.id, title: String(values.get('title') ?? ''), goal: String(values.get('goal') ?? ''), turn: String(values.get('turn') ?? ''),
        entryState: String(values.get('entryState') ?? ''), exitState: String(values.get('exitState') ?? ''), readerExpectation: String(values.get('readerExpectation') ?? ''),
        openNow: linesValue(values, 'openNow'), holdNow: linesValue(values, 'holdNow'), arc }] };
    });
    return;
  }
  if (kind === 'outline') {
    const outlines = Array.isArray(work?.outlines) ? work.outlines : [];
    const row = outlines.find((item) => item.id === data.outlineId);
    if (!row) { notice('找不到要编辑的章节安排。'); return; }
    const entryOptions = entries.map((item) => [item.id, item.name]);
    const actions = [...(Array.isArray(row.actions) ? row.actions : []), { actorId: people[0]?.id ?? '', action: '', cause: '', blank: true }];
    const actionHtml = actions.map((action, index) => '<fieldset><legend>人物行动 ' + (index + 1) + (action.blank ? '（新增可选）' : '') + '</legend>'
      + select('角色', 'actionActor' + index, people.map((item) => [item.id, item.name]), action.actorId ?? '')
      + memo('行动', 'actionText' + index, action.action ?? '') + memo('原因', 'actionCause' + index, action.cause ?? '') + '</fieldset>').join('');
    const html = field('章节标题', 'title', row.title ?? '', 'required maxlength="100"') + memo('本章剧情', 'beat', row.beat ?? '') + memo('写作提示', 'writingBrief', row.writingBrief ?? '')
      + memo('本章重点', 'mustDeliver', row.mustDeliver ?? '') + memo('先不揭示', 'hold', row.hold ?? '')
      + select('主视角', 'povId', people.map((item) => [item.id, item.name]), row.povId ?? '')
      + select('发生地点', 'placeId', places.map((item) => [item.id, item.name]), row.placeId ?? '')
      + checkboxGroup('引用故事资料', 'referenceIds', entryOptions, Array.isArray(row.referenceIds) ? row.referenceIds : [])
      + checkboxGroup('涉及伏笔', 'threadIds', threads.map((item) => [item.id, item.title]), Array.isArray(row.threadIds) ? row.threadIds : [])
      + actionHtml;
    dialogFor('编辑本章写作安排', html, (values) => {
      const nextActions = [];
      for (let index = 0; index < actions.length; index++) {
        const actionText = String(values.get('actionText' + index) ?? '').trim(), cause = String(values.get('actionCause' + index) ?? '').trim();
        if (actions[index].blank && !actionText && !cause) continue;
        nextActions.push({ actorId: String(values.get('actionActor' + index) ?? ''), action: actionText, cause });
      }
      return { outlines: [{ id: row.id, title: String(values.get('title') ?? ''), beat: String(values.get('beat') ?? ''), writingBrief: String(values.get('writingBrief') ?? ''),
        mustDeliver: String(values.get('mustDeliver') ?? ''), hold: String(values.get('hold') ?? ''), povId: String(values.get('povId') ?? ''), placeId: String(values.get('placeId') ?? ''),
        referenceIds: values.getAll('referenceIds'), threadIds: values.getAll('threadIds'), actions: nextActions }] };
    });
    return;
  }
  notice('没有可编辑的筹备内容。');
}
const showChapterEditor = (current) => editChapter(project(), current, { showDialog, openChapter });
const showThreadEditor = (current) => {
  const book = project();
  if (isFormal(book)) {
    if (preparationLocked(book)) { notice(preparationLockMessage); return; }
    if (!current) { notice('正式档伏笔由筹备生成，可在「写作准备」的生成结果中编辑已有伏笔。'); return; }
    openPrepEdit({ kind: 'timeline-thread', id: current.id });
    return;
  }
  editThread(book, current, showDialog);
};
const showEntryEditor = (key) => {
  const book = project();
  if (isFormal(book)) {
    if (preparationLocked(book)) { notice(preparationLockMessage); return; }
    if (!key) { notice('正式档的故事设定由筹备生成；请先生成人物与世界设定，再编辑已有条目。'); return; }
    if (book.entries.some((item) => item.id === key)) { openPrepEdit({ kind: 'world-entry', entryId: key }); return; }
    if (book.relations?.some((item) => item.id === key)) { openPrepEdit({ kind: 'world-relation', id: key }); return; }
    notice('找不到要编辑的故事设定。');
    return;
  }
  editEntry(book, key, group, { notice, showDialog(title, contents, submit) {
    showDialog(title, contents, async values => {
      if (project() !== book || closing) throw new Error('作品或任务已变化，请重新打开资料编辑。');
      const message = submit(values);
      persist();
      if (desktop && !await latestSave) throw new Error('资料未保存，请重试。');
      notice(message);
      render();
      return false;
    });
  } });
};
const showFactEditor = (chapterId, existing = null, candidate = null) => editFact(project(), chapterId, existing, candidate, {
  notice, showDialog,
  discardCandidate(key) { session().factBatch.items = session().factBatch.items.filter((item) => item.key !== key); },
});

function selectProject(key) {
  const current = db.projects.find((item) => item.id === key);
  if (!current) return;
  rulesEditor.reset();
  techniqueEditor.reset();
  if (committedContent?.book !== current) committedContent = { book: current, content: contentOf(current) };
  const recorded = current.lastChapterId ?? (db.projectId === key ? db.chapterId : '');
  db.projectId = key;
  db.chapterId = current.chapters.find((item) => item.id === recorded)?.id ?? current.chapters[0]?.id ?? '';
  directoryOpen = false;
  directoryQuery = '';
  resultTab = '';
  editingChapter = '';
  const bookmark = bookmarks.get(current);
  view = 'project';
  dock = '';
  editorMemory = bookmark?.editor?.chapterId === db.chapterId ? bookmark.editor : null;
  group = '人物';
  prepGroup = '';
  prepDrawer = null;
  prepDrawerTrigger = null;
  reviewMode = false;
  reviewState = null;
  resetReviewUi(reviewUi);
}

async function beginSwitch() {
  if (switching || closing) return false;
  if (trialJob || reviewing || project() && session().job) {
    notice('正在生成，请先等任务完成，或在当前工作台取消。');
    return false;
  }
  switching = true;
  while (saving) await latestSave;
  if (!saved || closing) {
    switching = false;
    if (!saved) notice('未能保存，请留在工作台并先导出备份。');
    return false;
  }
  return true;
}

function bookmarkWorkbench() {
  if (view === 'home' || !project()) return;
  rememberEditor();
  bookmarks.set(project(), { editor: editorMemory });
}

async function openProject(key, target) {
  const book = target?.projects.find((item) => item.id === key);
  if (!book || !await beginSwitch()) return;
  const prior = db;
  const pointers = { projectId: target.projectId, chapterId: target.chapterId };
  try {
    bookmarkWorkbench();
    db = target;
    const recorded = book.lastChapterId ?? (db.projectId === key ? db.chapterId : '');
    db.projectId = key;
    db.chapterId = book.chapters.find((item) => item.id === recorded)?.id ?? book.chapters[0]?.id ?? '';
    if (!persist(undefined, true) || (desktop && !await latestSave)) {
      Object.assign(target, pointers);
      db = prior;
      saved = true;
      updateSaveIndicator();
      return;
    }
    const restoreAssistant = dock === 'assistant' && view === 'home' && homeAssistantBook === book;
    selectProject(key);
    await ensureTechniqueSources(book);
    if (restoreAssistant) dock = 'assistant';
    homeAssistantBook = undefined;
    dialog.close();
    render();
    app.querySelector('.page-main')?.focus({ preventScroll: true });
    return true;
  } finally { switching = false; }
}

function openChapter(key) {
  if (!chapterNumber(project(), key)) return;
  if (key !== db.chapterId) { editorMemory = null; editingChapter = ''; resetReviewUi(reviewUi); }
  db.chapterId = key;
  directoryOpen = false;
  view = 'write';
}

function activateImportedWorkspace(workspace) {
  db = normalDb = workspace;
  workspaceInitialized = true;
  selectProject(db.projectId);
}

function history() {
  const current = chapter();
  if (!current) return;
  showDialog('版本历史', `${button('保存当前快照', 'snapshot', { graphic: 'plus', style: 'primary' })}
    <div class="history-list">${current.history.map((item) => `<details><summary><strong>${escape(item.label)}</strong><small>${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai' }).format(new Date(item.at))}</small></summary><p>${escape(item.body || '（空白正文）')}</p>${capabilityPolicy('restore', capabilityState(project()), 'history').visible ? button('恢复此版本', 'restore', { value: item.id, style: 'toolbar' }) : ''}</details>`).join('') || '<p class="empty">还没有快照。采纳续写前也会自动保存一个版本。</p>'}</div>`);
}

function modelAvailable() {
  if (modelConnection.mode === 'live') return true;
  if (modelConnection.mode === 'loading') { notice('正在检查模型设置，请稍后再试。'); return false; }
  if (desktop && view !== 'home') actions.navigate('models');
  else if (desktop) void modelSettings();
  notice(desktop ? '模型设置里没有可用模型，无法生成。' : '模型设置里没有可用模型，无法生成。请按 README 配置模型服务并重启。');
  return false;
}

let traceFilter = { task: '', line: '' };

function traceEntryHtml(row, open) {
  const label = { sent: '已发出／未记录结束', ok: '成功', error: '失败', cancelled: '取消', timeout: '超时' };
  const { system, user, response, systemParts, ...meta } = row;
  let view = null;
  try { view = traceView(row); } catch { view = null; }
  const stages = view ? traceStageHtml(view.send) + traceStageHtml(view.receive)
    : '<pre>' + escape(JSON.stringify(row, null, 2)) + '</pre>';
  const hint = view?.legacy ? '<p class="trace-hint">这是分块上线前的老记录：发送侧只有整段系统说明与原始输入，回包只按解析结果分块。</p>' : '';
  const summary = [row.startedAt, row.task, row.line, ({ syntax: '回包 JSON 语法错误', fields: '回包字段不符合' })[row.replyCheck?.failure] ?? label[row.status] ?? row.status, row.durationMs == null ? '' : row.durationMs + ' ms', row.truncated ? '已截断' : ''].filter(Boolean).join(' · ');
  return '<details class="trace-entry"' + (open ? ' open' : '') + '><summary>' + escape(summary) + '</summary>' + hint + stages
    + '<details class="trace-block"><summary><span class="trace-name">时间、模型、参数和用量</span></summary><pre>' + escape(JSON.stringify(meta, null, 2)) + '</pre></details>'
    + button('复制本条', 'copy-trace', { value: row.id, style: 'ghost' }) + '</details>';
}

function traceBlockHtml(block) {
  const tags = (block.source ? '<span class="trace-tag">来自·' + escape(block.source) + '</span>' : '')
    + (block.destination ? '<span class="trace-tag trace-dest">去向·' + escape(block.destination) + '</span>' : '');
  return '<details class="trace-block"' + (block.raw || block.text.length > 400 ? '' : ' open') + '><summary>' + tags
    + '<span class="trace-name">' + escape(block.title) + '</span>'
    + (block.note ? '<span class="trace-note">' + escape(block.note) + '</span>' : '')
    + '<span class="trace-size">' + fmt(block.text.length) + ' 字</span></summary>'
    + '<pre tabindex="0">' + escape(block.text) + '</pre></details>';
}

function traceStageHtml(stage) {
  return '<section class="trace-stage"><h3>' + escape(stage.title) + '<span class="trace-hint">' + escape(stage.hint) + '</span></h3>'
    + stage.blocks.map(traceBlockHtml).join('') + '</section>';
}

function traceRowsHtml(rows) {
  if (!rows.length) return '<p>还没有模型调用记录。</p>';
  const shown = rows.filter((row) => (!traceFilter.task || row.task === traceFilter.task) && (!traceFilter.line || row.line === traceFilter.line));
  if (!shown.length) return '<p>当前筛选没有调用记录。</p>';
  return shown.map((row, index) => traceEntryHtml(row, index === 0)).join('');
}

async function developerTraces(latest = false) {
  if (!developerMode) return;
  const before = dialog.firstElementChild;
  const result = await desktop.modelTraces();
  if (!developerMode || dialog.firstElementChild !== before) return;
  if (!result.ok) { notice(result.error); return; }
  const rows = latest ? result.value.slice(0, 1) : result.value;
  traceFilter = { task: '', line: '' };
  const pick = (key) => [...new Set(rows.map((row) => row[key]).filter((value) => typeof value === 'string' && value))].sort();
  const select = (key, label) => '<label class="trace-filter"><span>' + label + '</span><select data-trace-filter="' + key + '"><option value="">全部</option>'
    + pick(key).map((value) => '<option value="' + escape(value) + '">' + escape(value) + '</option>').join('') + '</select></label>';
  const tools = latest ? '' : '<div class="trace-tools">' + select('task', '任务') + select('line', '线路') + '<span class="trace-total" data-trace-total></span></div>';
  const { maxEntries, maxEntryBytes, maxFileBytes } = developerStatus.limits;
  showDialog(latest ? '最近一次发送的上下文' : '模型调用记录',
    '<div class="trace-list"><p class="trace-hint">最近 ' + maxEntries + ' 条，单条最多 ' + maxEntryBytes / 1024 + ' KiB，总计最多 ' + maxFileBytes / 1048576 + ' MiB，超限淘汰最旧记录。内容保存在本机，不进入作品备份。发送侧按软件拼装的结构分块，接收侧按软件解析出的结构分块。</p>'
    + tools + '<div class="trace-rows" data-trace-rows>' + traceRowsHtml(rows) + '</div></div><div class="row-actions">'
    + button('刷新', latest ? 'latest-trace' : 'model-traces', { style: 'toolbar' }) + (latest || !rows.length ? '' : button('清空模型调用记录', 'clear-traces', { style: 'ghost' })) + '</div>');
  dialog.dataset.trace = '';
  if (latest) return;
  const container = dialog.querySelector('[data-trace-rows]');
  const total = dialog.querySelector('[data-trace-total]');
  const apply = () => {
    traceFilter = {};
    for (const field of dialog.querySelectorAll('[data-trace-filter]')) traceFilter[field.dataset.traceFilter] = field.value;
    container.innerHTML = traceRowsHtml(rows);
    if (total) total.textContent = '显示 ' + container.querySelectorAll('.trace-entry').length + ' / ' + rows.length + ' 条';
  };
  for (const field of dialog.querySelectorAll('[data-trace-filter]')) field.addEventListener('change', apply);
  apply();
}

const clearScopes = {
  all: ['清除整个数据', '删除纸间数据目录内的所有普通与开发者数据，包括作品、规则、密钥、设置、缓存及调试记录。开发版同时删除仓库根目录的 .env。建议先导出备份。'],
  normal: ['清除正常模式数据', '删除本机作品、试用作品及其调用记录、章节、批注、规则、设置、密钥、线路配置及常规缓存；开发版也删除仓库根目录的 .env。开发者设置和调用记录会保留。调试记录含发送给模型的正文片段；本操作不会删除这些文字。如需删除，另用「清除开发者模式数据」。建议先导出备份。'],
  developer: ['清除开发者模式数据', '删除本机调试数据以及隔离的试用作品，开发者模式回到默认开启。手工作品、其规则、密钥和线路配置不受影响。'],
};

async function modelSettings() {
  if (!desktop) return;
  const { gateways = [], models = [], service = '', source, account } = await modelCatalog();
  const cloudProblem = modelConnection.cloud && modelConnection.cloud.mode !== 'live' ? modelConnection.cloud.reason : '';
  const modelList = models.length
    ? `<div class="route-settings">${models.map((item) => `<div><strong>${escape(item.name)} · ${escape(item.model)}</strong><p>服务端模型 ${escape(item.id)}${item.service ? ' · ' + escape(item.service) : ''}</p></div>`).join('')}</div>`
    : '';
  const accountBlock = account
    ? `<p>来源：云端线路 · 账号 ${escape(account.username)}</p><p>云端服务：<code>${escape(service)}</code></p>${modelList || '<p>服务端还没有返回启用的模型。</p>'}<div class="row-actions">${button('退出云端账号', 'cloud-logout', { style: 'ghost' })}</div>`
    : `<p>来源：${source === 'cloud' ? '云端线路（未登录）' : '本机密钥'}</p><p>云端服务：<code>${escape(service || '未配置')}</code></p><label>云端服务地址<input name="cloud-server" value="${escape(service || '')}" maxlength="200" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:8080"></label><label>用户名<input name="cloud-username" maxlength="32" autocomplete="username" spellcheck="false"></label><label>密码<input name="cloud-password" type="password" maxlength="200" autocomplete="current-password"></label><div class="row-actions">${button('登录云端线路', 'cloud-login', { style: 'toolbar' })}</div><p>登录后使用云端下发的模型密钥；不登录也可以继续写作。</p>${modelList}`;
  const currentVersion = updateState?.currentVersion ?? '';
  const versionLine = updateVersionLine();
  showDialog('高级设置', `${modelConnection.mode !== 'live' ? '<p class="warning">模型设置里没有可用模型，无法生成。</p>' : ''}<p>线路：${gateways.map((item) => escape(item.name) + ' <code>' + escape(item.baseUrl) + '</code>').join(' · ')}</p><p>请在「模型设置」里设置本机密钥和岗位模型。</p>${accountBlock}${cloudProblem ? `<p class="warning">云端服务：${escape(cloudProblem)}</p>` : ''}<label class="developer-toggle"><span><input id="developer-mode" type="checkbox" ${developerMode ? 'checked' : ''}> 开发者模式</span><small>开启后将创作上下文与回包保存在本机；关闭后停止写入，不删除旧记录。</small></label>${developerMode ? `<div class="row-actions">${button('查看模型调用记录', 'model-traces', { style: 'toolbar' })}${button('运行环境', 'developer-runtime', { style: 'toolbar' })}</div>` : ''}${canClearData ? ['all', 'normal', ...(developerMode ? ['developer'] : [])].map((scope) => button(clearScopes[scope][0], 'clear-data', { value: scope, style: 'ghost' })).join('') : ''}<div class="update-settings-row"><div class="update-settings-copy"><p>当前版本 <code>${escape(currentVersion)}</code></p><p class="update-notes" data-update-cloud${versionLine ? '' : ' hidden'}>${escape(versionLine)}</p></div>${button('检查更新', 'update-check', { style: 'toolbar' })}</div>`);
  for (const name of ['cloud-server', 'cloud-username', 'cloud-password']) {
    dialog.querySelector(`[name="${name}"]`)?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); void actions['cloud-login'](); }
    });
  }
  if (developerMode) {
    const form = dialog.firstElementChild;
    void desktop.developerStatus().then((result) => {
      if (!result.value?.writeFailed || !developerMode || !dialog.open || dialog.firstElementChild !== form) return;
      const warning = document.createElement('p');
      warning.dataset.traceWarning = '';
      warning.textContent = '本次未能写入调用记录，模型调用不受影响。';
      form.querySelector('.row-actions').after(warning);
    }).catch(() => {});
  }
}

function appendMessage(state, role, text, artifact) {
  state.messages.push({ role, text, at: new Date().toISOString(), ...(artifact ? { artifact } : {}) });
  if (state.messages.length > historyLimits.keep) state.messages.splice(0, state.messages.length - historyLimits.keep);
  saveSession(state);
}

// 向导：打开助手时按真实状态说一次当前该走的步；同一步不重复念，也不动作品数据。
function syncGuide(book) {
  if (!book || dock !== 'assistant' || session().job || ownsFormalJob(book) || trialJob) return;
  const text = announceGuide(session(), guideStep(book, modelConnection, { desktop: Boolean(desktop) }));
  // 重启后恢复的会话里已经有同一条向导语，不重复念一遍。
  if (text && !session().messages.some((item) => item.text === text)) appendMessage(session(), 'system', text);
}

function refreshAi(book) {
  if (project() !== book || dock !== 'assistant') return;
  if (view !== 'home') { refreshChapter(book); return; }
  const active = document.activeElement;
  const range = active?.id === 'assistant-input' ? [active.selectionStart, active.selectionEnd] : null;
  render();
  if (range) {
    const input = document.getElementById('assistant-input');
    input?.focus({ preventScroll: true });
    input?.setSelectionRange(...range);
  }
}

function startModel(book, label, text, task, targetId = '', kind = 'assistant') {
  if (project().id !== book.id || !modelAvailable()) return;
  const state = session();
  if (state.job) {
    dock = 'assistant';
    refreshAi(book);
    notice('已有模型任务在运行。');
    return;
  }
  if (!targetId) dock = 'assistant';
  else state.chapterFeedback.delete(targetId);
  const job = { label, targetId, controller: new AbortController() };
  state.job = job;
  // 任务视图只记时间线：开始、每次请求、每步结果、结束；不改这一轮的判断与流程。
  state.task = beginTask({ label, phase: '正在等模型返回', at: new Date().toISOString() });
  state.draft = '';
  const taskChapterId = kind === 'project-ai' ? '' : (targetId || db.chapterId || '');
  const isLedger = kind === 'facts-extract';
  const target = isLedger ? { view: 'library', group: '事实账本', factChapterId: targetId || '' }
    : kind === 'project-ai' ? { view: 'project' } : { view: 'write', chapterId: taskChapterId };
  const entry = pushTask({
    kind, action: label, projectId: book.id, projectTitle: book.title,
    chapterId: isLedger ? (targetId || '') : taskChapterId,
    chapterLabel: (isLedger ? targetId : taskChapterId) ? chapterLabel(book, isLedger ? targetId : taskChapterId) : '',
    phase: '正在等模型返回', target, source: { type: 'model', id: '' },
    dedupeKey: 'model:' + book.id + ':' + kind + ':' + taskChapterId + ':' + label,
  });
  job.taskId = entry.id;
  notice('已开始：' + label + (taskChapterId ? ' · ' + chapterLabel(book, taskChapterId) : ''));
  appendMessage(state, 'human', text);
  if (targetId) refreshChapter(book); else refreshAi(book);
  const complete = async () => {
    const settle = (outcome, extra = {}) => {
      state.task = endTask(state.task, { at: new Date().toISOString(), outcome });
      settleTask(job.taskId, { status: outcome === 'done' ? 'done' : outcome === 'cancelled' ? 'cancelled' : 'failed', error: extra.error ?? null, result: extra.result ?? null });
    };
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
      }
      if (result.tool) {
        if (book !== project() || result.tool.view !== view || result.tool.chapterId !== db.chapterId || dock !== 'assistant' || dialog.open || rulesEditor.open) throw failureError('stale', '工作区位置已变，请重新请求。');
        state.job = null;
        settle('done', { result: { summary: result.message || '已核对助手操作。' } });
        appendMessage(state, 'system', result.message);
        render();
        // 导航类工具在循环里只作建议：不执行，也不接着请求。
        if (result.tool.suggestion) return;
        try { runAssistantTool(result.tool.plan); } catch (error) { appendMessage(state, 'system', error.message); refreshAi(book); }
        return;
      }
      const summary = result.proposal?.kind === 'draft' ? (result.message || '稿件已生成，请到本章人工审阅。')
        : result.review ? (result.message || '辅助审阅已完成。')
          : result.factBatch ? (result.message || '提取完成，请在事实账本核对候选。')
            : result.artifact ? '已准备' + result.artifact.type + '。'
              : (result.message || '已完成。');
      settle('done', { result: { summary } });
      if (result.artifact) {
        const { artifact } = result;
        appendMessage(state, 'system', '已准备' + artifact.type + '。要使用这份产物吗？' +
          (artifact.apply ? ' 确认使用前不会写入作品。' : ' 可打开查看，供参考，不会写入作品。'), artifact);
      } else appendMessage(state, 'system', result.message);
    } catch (error) {
      if (state.job !== job) return;
      const aborted = job.controller.signal.aborted;
      const message = assistantFailureMessage(error, { aborted, targetId });
      if (targetId) state.chapterFeedback.set(targetId, message);
      // 失败单独记一步，步骤列表里不和成功的混在一起；具体校验原因随任务诊断一起保留。
      state.task = taskStep(state.task, { at: new Date().toISOString(), label: '这一步没有完成', detail: message, status: 'fail' });
      settle('failed', { error: { code: error?.failureCode || (aborted ? 'cancelled' : 'operation'), message,
        ...(error?.transportHint && { transportHint: error.transportHint }), ...(error?.diagnostic && { diagnostic: error.diagnostic }) } });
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

function cancelModelJob(state, job) {
  job.controller.abort();
  state.job = null;
  state.task = endTask(state.task, { at: new Date().toISOString(), outcome: 'cancelled' });
  const message = failureText('cancelled', 'assistant');
  settleTask(job.taskId, { status: 'cancelled', result: { summary: message } });
  appendMessage(state, 'system', message);
  if (job.targetId) state.chapterFeedback.set(job.targetId, message);
}

function requireUnchanged(book, snapshot) {
  if (assistantSnapshot(book) !== snapshot) throw failureError('stale', '任务运行期间作品设定已更新，请重新请求。');
}

function projectAi(task) {
  if (!modelAvailable()) return;
  const book = project();
  if (!book.intro.trim() && !(task === 'bootstrap' && materialAllowsBootstrap(book))) { notice('先填写内容简介，再请求 AI。'); return; }
  if (task === 'bootstrap' && !canBootstrap(book)) { notice('只有空白作品可以生成起步方案。'); return; }
  const snapshot = assistantSnapshot(book);
  const baseInput = projectInput(book);
  const bootstrapMaterial = task === 'bootstrap' && materialAllowsBootstrap(book) ? bootstrapMaterialContext(book) : null;
  const input = bootstrapMaterial ? { ...baseInput, authorMaterial: bootstrapMaterial } : baseInput;
  const instruction = task === 'intro' ? '润色简介' : '生成起步方案';
  startModel(book, instruction, instruction, async (signal) => {
    const parseBootstrap = text => {
      const plan = parsePlan(text);
      const proposal = stageBootstrap(book, plan);
      if (!proposal) {
        const error = failureError('semantic', '模型未返回符合要求的新方案，作品没有改动。');
        error.authorDetail = '模型返回的起步方案字段或数量不符合要求。';
        throw error;
      }
      return proposal;
    };
    const parsed = await generate(task, input, signal, task === 'bootstrap' ? parseBootstrap : undefined);
    requireUnchanged(book, snapshot);
    const proposal = task === 'intro' ? stageBatch(book, [{ action: 'intro', text: parsed }]) : parsed;
    if (!proposal) throw new Error('模型未返回符合要求的新方案，作品没有改动。');
    if (task === 'intro') proposal.closeOnApply = true;
    return { artifact: preparePlanArtifact(book, proposal) };
  }, '', 'project-ai');
}

function draftRequest(book, current, mode = 'continue') {
  if (isFormal(book) || !current || current.pendingDraft) return null;
  const rewrite = mode === 'rewrite';
  const input = draftContext(book, current, false, false, undefined, true);
  const projection = techniquePromptInput(book, current);
  const pending = stageDraft(book, current, '', 2, { rewrite });
  const secrets = protectedSecrets(book, current);
  const stillCurrent = () => current.version === pending.revision && JSON.stringify(draftContext(book, current, false, false, undefined, true)) === pending.context &&
    (techniqueDigestOf(book, current) ?? null) === (pending.techniqueDigest ?? null);
  return async (signal, guidance = '') => {
    await ensureTechniqueSources(book);
    const safeGuidance = secrets.reduce((text, secret) => text.replaceAll(secret, '［未揭晓］'), guidance);
    if (!stillCurrent()) throw new Error('生成期间正文或相关资料已更新，旧稿未写入，请重新生成。');
    const request = { ...input, guidance: safeGuidance, ...rulesPromptInput(book), ...(projection ? { techniques: projection } : {}), ...(rewrite ? { rewrite: true } : {}) };
    const text = await generate('draft', request, signal);
    if (!stillCurrent()) throw new Error('生成期间正文、相关资料或技法卡已更新，旧稿未写入，请重新生成。');
    const limit = rewrite ? Math.min(40000, Math.max(8000, (current.goal ?? 0) * 2)) : 8000;
    if (!text.trim() || text.length > limit || protectedSecrets(book, current).some((secret) => text.includes(secret))) throw new Error('模型输出过长或包含未到回收时点的真相，未生成可采纳的稿件。');
    return { proposal: stageDraft(book, current, text, 2, { rewrite }), message: rewrite ? '整章重写稿已生成，请到本章人工审阅；通过时才会替换现有正文。' : '稿件已生成，请到本章人工审阅。尚未写入正文。' };
  };
}

function runSpecialist(task) {
  const book = project();
  const current = chapter();
  if (!current || !modelAvailable()) return;
  const labels = { outline: 'DeepSeek 整理每章写作安排', extract: 'DeepSeek 提取信息点', brainstorm: 'DeepSeek 发散构思', dialogue: 'DeepSeek 撰写台词' };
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
    const parseOutline = text => {
      if (secrets.some((secret) => text.includes(secret))) {
        const error = failureError('semantic', '每章写作安排包含尚不能揭晓的伏笔，请调整要求后重试。');
        error.authorDetail = error.message;
        throw error;
      }
      const proposal = stageBatch(book, [{ action: 'outline', chapterId: current.id, text }]);
      if (!proposal) {
        const error = failureError('semantic', '没有生成可审阅的每章写作安排变更。');
        error.authorDetail = error.message;
        throw error;
      }
      return { text, proposal };
    };
    const parsed = await generate(task, input, signal, task === 'outline' ? parseOutline : undefined);
    if (task === 'outline') {
      requireUnchanged(book, snapshot);
      return { artifact: preparePlanArtifact(book, parsed.proposal) };
    }
    const text = parsed;
    if (task === 'dialogue') {
      if (current.version !== version || JSON.stringify(draftContext(book, current)) !== JSON.stringify(context) || text.length > 8000) throw new Error('台词依据已变更或内容过长，请重试。');
      return { artifact: textArtifact('台词草稿 · ' + current.title, '台词草稿', redact(text)) };
    }
    if (task === 'extract' && (current.version !== version || current.pendingDraft !== pending)) throw new Error('提取期间稿件有更新，请重新提取。');
    return { artifact: textArtifact(label + ' · ' + context.title, task === 'extract' ? '信息条目' : '构思草稿', redact(text)) };
  }, task === 'dialogue' ? current.id : '', 'assistant');
}

function extractFacts(chapterId) {
  const book = project();
  const source = book.chapters.find((item) => item.id === chapterId);
  if (!source || source.state !== '已完成' || !modelAvailable()) return;
  const revision = source.version;
  const secrets = protectedSecrets(book, source);
  const excerpt = secrets.reduce((text, secret) => text.replaceAll(secret, '［未揭晓］'), source.body).slice(0, 12000);
  startModel(book, '提取事实候选', 'DeepSeek 提取候选', async (signal) => {
    const result = await generate('facts', { chapter: source.title, excerpt }, signal, parsePlan);
    if (source.state !== '已完成' || source.version !== revision || JSON.stringify(protectedSecrets(book, source)) !== JSON.stringify(secrets)) throw new Error('提取期间来源已更新，请重新提取。');
    const items = factCandidates(result, excerpt).filter((item) => source.body.includes(item.quote) && !secrets.some((secret) => item.claim.includes(secret))).map((item) => ({ ...item, key: id() }));
    return { factBatch: { chapterId, revision, items }, message: '提取完成，请在事实账本核对候选。未写入任何事实。' };
  }, chapterId, 'facts-extract');
}

function assistantSend(text, mode = '') {
  if (!text) return;
  // 准备批次与连续筹备共用同一份任务记录：跑着的时候不再开第二个模型任务。
  if (ownsFormalJob(project())) { notice('基础内容准备中，先暂停或等它停下再发消息。'); return; }
  const local = !mode && localTool(text);
  if (!mode && isFormal(project())) {
    const available = { '准备进度':'production-status','检查缺项':'production-check','准备下一批':'production-prepare','生成下一批写作安排':'production-outline','生成下一批章纲':'production-outline' };
    const question = text.replace(/[。！!]$/u,'');
    const action = Object.hasOwn(available, question) && available[question];
    if (action) { try { runAssistantTool({kind:'tool',tool:action,id:project().id}); } catch (error) { notice(error.message); } return; }
  }
  if (local) {
    const state = session();
    state.draft = '';
    appendMessage(state, 'human', text);
    if (local.help) {
      showDialog('助手操作清单', `<p>试试「给第三章建一个伏笔」或「整理当前每章写作安排」。助手可以导航或打开操作、预填内容，但不能代替作者通过审阅，也不能读取密钥。</p><ul class="backup-preview">${Array.from(toolMap.values(), ([, label]) => `<li>${escape(label)}</li>`).join('')}</ul>`);
      return;
    }
    return;
  }
  if (!modelAvailable()) return;
  const book = project();
  const current = chapter();
  const snapshot = assistantSnapshot(book);
  const draft = draftRequest(book, current, mode === 'rewrite' ? 'rewrite' : 'continue');
  if (mode === 'draft' || mode === 'rewrite') {
    if (!draft) { notice(current?.pendingDraft ? '本章已有待审稿，请先处理后再生成。' : '请先选择一个章节。'); return; }
    const label = mode === 'rewrite' ? '重写整章' : current.body.trim() ? '续写' : '生成初稿';
    startModel(book, label, text, draft, current.id, 'draft');
    return;
  }
  if (text.length > 2000) { notice('指令过长，请控制在 2000 字以内。'); return; }
  const fromView = view;
  const fromChapter = db.chapterId;
  const input = assistantInput(book, current, view, text, db.projects, toHistory(session().messages).turns);
  startModel(book, '处理指令', text, async (signal) => {
    // 只读多步：每步只执行一个取数工具，结果按 {tool, ok, summary} 回喂后再请求；写与导航到此为止。
    const feeds = [];
    const items = [];
    let used = 0;
    const state = session();
    for (;;) {
      if (feeds.length || items.length) {
        state.task = taskNote(state.task, { at: new Date().toISOString(), phase: '正在等模型决定下一步' });
        if (state.job?.taskId) touchTask(state.job.taskId, { phase: '正在等模型决定下一步' });
        // 不重绘的话，任务视图要等到这一轮结束才更新；这里只把已发生的事先画出来。
        refreshAi(book);
      }
      const request = items.length ? { ...input, assistantToolItems: items }
        : feeds.length ? { ...input, sessionHistory: [...(input.sessionHistory ?? []), ...feeds] } : input;
      const parseAssistant = reply => {
        if (reply?.call) {
          // 无效调用也占一次尝试，避免无限纠错；进度只记录真实取数。
          if (items.length / 2 >= maxSteps) return { reply, plan: null, budget: true };
          try { return { reply, plan: nativeReadPlan(reply.call, { db, book, chapter: current }) }; }
          catch (error) {
            const failure = failureError('structure', error.message || '原生工具参数无效。');
            failure.authorDetail = error.message || '原生工具参数无效。';
            failure.assistantCall = reply.call;
            throw failure;
          }
        }
        if (typeof reply === 'string') return { reply, plan: parsePlan(reply) };
        const raw = typeof reply?.text === 'string' ? reply.text.trim() : '';
        try { return { reply, plan: parsePlan(raw) }; }
        catch (error) {
          // Responses 允许直接写正文；但坏掉的 JSON 不能原样贴给作者。
          if (/^[\[{]/u.test(raw)) throw error;
          return { reply, plan: { kind: 'message', text: raw } };
        }
      };
      let reply, plan;
      try {
        const parsed = await generate('assistant', request, signal, parseAssistant);
        reply = parsed.reply; plan = parsed.plan;
        if (parsed.budget) return { message: failureText('budget', 'assistant', budgetText(maxSteps, maxSteps)) };
      } catch (error) {
        signal.throwIfAborted();
        if (error?.assistantCall && !error.fallbackAttempted) {
          items.push(error.assistantCall, { type: 'function_call_output', call_id: error.assistantCall.call_id,
            output: JSON.stringify({ tool: error.assistantCall.name, ok: false, summary: error.message }) });
          continue;
        }
        throw error;
      }
      signal.throwIfAborted();
      if (reply?.call) requireUnchanged(book, snapshot);
      const action = nextAction(plan, { used, formal: isFormal(book) });
      if (action.kind === 'message') return { message: action.text };
      if (action.kind === 'artifact') return { artifact: textArtifact(action.title, action.type, action.text) };
      if (action.kind === 'invalid') {
        // 未知工具交给白名单校验给出准确原因（破坏性操作与拼写错误不同）。
        if (typeof plan?.tool === 'string') validateTool(plan, { db, book, chapter: current });
        throw failureError(plan.kind === 'changes' ? 'author-review' : 'structure', action.message);
      }
      requireUnchanged(book, snapshot);
      if (action.kind === 'budget') return { message: failureText('budget', 'assistant', action.text) };
      if (action.kind === 'read') {
        if (!reply?.call && typeof reply !== 'string') throw failureError('structure', '模型没有通过原生工具发起取数，请重新发送指令。');
        validateTool(plan, { db, book, chapter: current });
        const { label, text: result } = readData(plan, { book });
        used = action.step;
        if (reply?.call) items.push(reply.call, { type: 'function_call_output', call_id: reply.call.call_id, output: toolFeed(plan.tool, true, result).text });
        else {
          // Gemini 的 contents 要求 user / model 交替；Responses 不把结果伪装成作者发言。
          if (feeds.length) feeds.push({ role: 'assistant', text: '已读上一步结果，继续第 ' + used + ' 步。' });
          feeds.push(toolFeed(plan.tool, true, result));
        }
        state.task = taskStep(state.task, { at: new Date().toISOString(), label, detail: result.split('\n')[0], step: used, limit: maxSteps });
        if (state.job?.taskId) touchTask(state.job.taskId, { phase: label + ' · 正在决定下一步' });
        appendMessage(session(), 'system', stepText(used, maxSteps, label, result));
        refreshAi(book);
        continue;
      }
      if (action.kind === 'suggest') {
        validateTool(plan, { db, book, chapter: current });
        return { tool: { plan, view: fromView, chapterId: fromChapter, suggestion: true }, message: suggestText(action.label) };
      }
      if (action.kind === 'write') {
        validateTool(plan, { db, book, chapter: current });
        if (plan.tool.startsWith('production-')) {
          const writingTools = ['production-single', 'production-range', 'production-all', 'production-rewrite', 'production-resume', 'production-write-pause', 'production-handoff', 'production-close', 'production-body'];
          if (writingTools.includes(plan.tool)) {
            const decision = capabilityPolicy(plan.tool, capabilityState(book, current, { desktop, closing, ...taskFlags(book), wrongTarget: Boolean(plan.id && plan.id !== book.id && plan.id !== current?.id) }), 'confirm');
            if (!decision.allowed) return { message: decision.message || pausedWritingText(book.production?.writingBatch) || '这一步没有执行：当前不能执行这个操作。作品没有改动。' };
          } else if (!Object.hasOwn(actions, plan.tool)) return { message: '这一步没有执行：当前界面没有这个正式档操作的入口，请到「正文」或「写作准备」页继续。作品没有改动。' };
        }
        if (plan.tool === 'continue') return previewContinuation(book, current, draft, signal);
        if (typeof (plan.fields?.body ?? plan.fields?.text) === 'string') {
          if (book !== project() || db.chapterId !== fromChapter) throw new Error('工作区位置已变，请重新请求。');
          return { artifact: prepareAssistantWrite(plan, book, current) };
        }
        return { tool: { plan, view: fromView, chapterId: fromChapter }, message: '已核对助手操作。' };
      }
      if (action.kind === 'changes') {
        if (isFormal(book)) throw new Error(formalChangesText());
        const proposal = stageBatch(book, plan.items);
        if (proposal) return { artifact: preparePlanArtifact(book, proposal) };
        throw failureError('semantic', '模型提交的改动没有通过校验：' + stageBatchProblem(book, plan.items) + '作品没有改动。');
      }
      throw new Error('模型返回的方案无法执行。作品没有改动。');
    }
  }, '', 'assistant');
}

async function previewContinuation(book, current, draft, signal) {
  if (!draft || book.production?.mode === trialDirectory) throw new Error('当前章节不能生成续写草稿。');
  const { proposal } = await draft(signal);
  signal.throwIfAborted();
  if (project() !== book || chapter() !== current) throw new Error('工作区位置已变，请重新请求。');
  await ensureTechniqueSources(book);
  const gate = originalityGate(book, current, proposal.body);
  if (gate.blocked) throw new Error(gate.message);
  const write = prepareAssistantWrite({ kind: 'tool', tool: 'save-manuscript', id: current.id, fields: { body: proposal.body } }, book, current);
  return { artifact: { ...write, title: (current.body.trim() ? '续写草稿 · ' : '初稿 · ') + current.title, async apply() {
    if (!draftIsCurrent(book, current, proposal)) throw new Error('正文或续写依据已变化，请重新生成。');
    await write.apply();
  } } };
}

function textArtifact(title, type, text) {
  return { title, type, summary: fmt(text.length) + ' 字', contents: artifactText(text) };
}

function preparePlanArtifact(book, proposal) {
  return { ...planArtifact(book, proposal), async apply() {
    if (switching || closing || trialJob || ownsFormalJob(book) || project() !== book) throw new Error('当前工作区不允许执行该操作。');
    const previous = structuredClone(book);
    const chapterId = db.chapterId;
    if (!applyPlanProposal(book, proposal)) throw new Error('作品资料或计划已变化，未应用，请重新生成。');
    if (proposal.kind === 'bootstrap') db.chapterId = book.chapters[0]?.id ?? '';
    if (!persist(() => { Object.assign(book, previous); db.chapterId = chapterId; }) || (desktop && !await latestSave)) {
      render();
      throw new Error('保存失败，未应用此方案。');
    }
    if (proposal.closeOnApply && view === 'project') dock = '';
    render();
    notice('已采纳修改');
  } };
}

function prepareAssistantWrite(plan, book, current) {
  const { label } = validateTool(plan, { db, book, chapter: current });
  const scope = book.chapters.find((item) => item.id === plan.id) ?? current;
  const fingerprint = () => JSON.stringify([scope, book.rules, book.review, book.chapters.map((item) => item.id)]);
  const before = fingerprint();
  const oldRule = book.rules?.items.find((item) => item.id === plan.id);
  const change = book.review?.proposals?.find((item) => item.id === plan.fields?.proposal)?.changes.find((item) => item.id === plan.fields?.change);
  const preview = plan.fields?.text ?? plan.fields?.body ?? change?.after ?? (plan.tool === 'approve-chapter' ? current.pendingDraft.after : null);
  const target = book.title + (plan.tool.startsWith('rule-') || !scope ? '' : ' / ' + scope.title);
  const manuscript = plan.tool === 'save-manuscript';
  const lead = '影响范围：' + escape(target) + '。';
  const points = manuscript && scope.body.trim() && scope.body !== preview ? ['采纳后将丢弃本章旧正文与旧候选，无法恢复。'] : [];
  const previewBody = [oldRule?.text, preview].filter(Boolean).map(artifactText).join('');
  return {
    title: manuscript ? '改写草稿 · ' + scope.title : label,
    action: manuscript ? '替换本章正文' : label,
    confirmation: dialogCopy(lead, points, previewBody),
    type: manuscript ? '正文草稿' : '写入方案',
    summary: fmt(preview?.length ?? 0) + ' 字',
    contents: dialogCopy(lead, points) + previewBody,
    async apply() {
      if (project() !== book || chapter() !== current || before !== fingerprint()) throw new Error('操作目标已变化，请重新请求。');
      validateTool(plan, { db, book, chapter: current });
      if (switching || closing || (trialJob && manuscript) || !capabilityPolicy(plan.tool, capabilityState(book, null, taskFlags(book))).allowed) throw new Error('当前工作区不允许执行该操作。');
      await dispatchAction(plan.tool, plan.id, plan.tool === 'restore' ? { assistantConfirmed: true } : plan.fields);
    },
  };
}

function runAssistantTool(plan) {
  const book = project(), current = chapter();
  const { level } = validateTool(plan, { db, book, chapter: current });
  if (level === 'read' || plan.tool.startsWith('production-')) { dispatchAction(plan.tool, plan.id, plan.fields); return; }
  const { action, confirmation, apply } = prepareAssistantWrite(plan, book, current);
  showDialog(action, confirmation, async () => { await apply(); return false; }, undefined, '', 'confirm');
}

function refreshChapter(book) {
  if (view === 'home' || project() !== book) return;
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
  if (!modelAvailable()) return;
  const secrets = protectedSecrets(book, current);
  const redact = (text) => secrets.reduce((result, secret) => result.replaceAll(secret, '［未揭晓］'), text);
  const input = { ...draftContext(book, current), reviewExcerpt: redact(excerpt).slice(0, 8000) };
  startModel(book, '生成审阅建议', 'AI 辅助审阅', async (signal) => {
    const text = await generate('review', input, signal);
    if (reviewKey(book, current) !== key) throw new Error('审阅期间稿件已有变化，请重新检查。');
    return { review: { key, text: redact(text).slice(0, 4000) }, message: '辅助审阅已完成，只提供建议，不作通过决定。' };
  }, current.id, 'review-ai');
}

function generateChapter(mode = 'continue') {
  const book = project();
  const current = chapter();
  if (!formalCanDraft(book)) { notice('请先完成写作准备并应用写作计划。'); return; }
  if (isFormal(book)) { notice('正式档正文请在「正文」使用生成或重写本章。'); return; }
  if (!current || current.pendingDraft || session().job) return;
  if (!modelAvailable()) return;
  assistantSend(current.body.trim() ? (mode === 'rewrite' ? '整章重写' : 'AI 生成续写') : 'AI 生成初稿', mode === 'rewrite' ? 'rewrite' : 'draft');
}

function formalApprovalAttemptInput(book, chapter, legacy, draft) {
  const neutral = formalWritingInput(book, chapter, { planVersion: book.production.planVersion, parts: [] }, { allowProtected: true });
  delete neutral.planVersion;
  return { inputFingerprint: legacy ? writingFingerprint(neutral) : draft.inputFingerprint };
}

async function runFormalApproval(book, chapter, { legacy = false } = {}) {
  if (formalJob || session().job) { notice('请先等当前任务完成或暂停。'); return; }
  const workspace = db;
  const here = () => db === workspace && project() === book;
  const draft = legacy ? null : chapter.pendingDraft;
  if (!legacy && (!draft || formalDraftStale(book, chapter))) { notice('候选依据已更新，请退回后重新生成。'); return; }
  if (legacy && (chapter.pendingDraft || chapter.state !== '写作中' || !chapter.body?.trim())) return;
  const guard = isMigrationProject(book) ? await migrationController.guardFor(book) : null;
  if (legacy ? !canApproveCurrentBody(book, chapter, guard) : !canApproveFormal(book, chapter, { guard })) { notice('未通过必要校验，不能通过审阅。'); return; }
  const body = legacy ? chapter.body : draft.body;
  let extractionInput;
  try { extractionInput = formalHandoffInput(book, chapter, body); } catch (error) { notice(error.message); return; }
  const controller = new AbortController();
  const job = formalJob = { controller, workspace, book, projectId: book.id, kind: 'approval' };
  const previousChapter = db.chapterId;
  let task = null, attempt = null;
  let checkpoint = structuredClone(book);
  const save = async () => {
    persist(() => Object.assign(book, checkpoint), false, { workspace, book, chapterId: here() ? db.chapterId : previousChapter });
    if (!await latestSave) throw failureError('save');
    checkpoint = structuredClone(book);
  };
  try {
    const item = { id: id(), ...(legacy ? { mode: 'current' } : { draftId: draft.id }), revision: chapter.version,
      ...formalApprovalAttemptInput(book, chapter, legacy, draft), fingerprint: writingFingerprint(extractionInput) };
    const batch = book.production.writingBatch;
    const reserve = Boolean(!legacy && batch && batch.state === 'paused' && batch.id === draft.batchId && batch.chapterIds?.[batch.cursor] === chapter.id);
    if (reserve) {
      if (!(batch.usedCalls < batch.callLimit && batch.chapterUsed < batch.perChapterLimit)) throw failureError('budget', '本批调用额度已用完，请先收口本批后再通过审阅。');
      item.batchId = batch.id;
      item.used = ++batch.usedCalls;
      batch.chapterUsed += 1;
    }
    attempt = chapter.approvalAttempt = item;
    await save();
    task = pushTask({ kind: 'handoff', action: '通过审阅并提取事实', projectId: book.id, projectTitle: book.title, chapterId: chapter.id, chapterLabel: chapterLabel(book, chapter.id), phase: '正在通过审阅并提取事实', target: { view: 'write', chapterId: chapter.id }, source: { type: 'approval', id: attempt.id }, dedupeKey: 'approval:' + book.id + ':' + chapter.id });
    activeHandoff = { taskId: task.id, projectId: book.id, chapterId: chapter.id, controller };
    notice('已开始：通过审阅并提取第 ' + chapterNumber(book, chapter.id) + ' 章事实与角色状态');
    if (here()) render(); else syncFormalChrome();
    const result = await generate('formal-approval-extract', { projectId: book.id, chapterId: chapter.id, attemptId: attempt.id }, controller.signal);
    if (controller.signal.aborted) throw failureError('cancelled');
    if (chapter.approvalAttempt !== attempt || !book.chapters.includes(chapter) || chapter.version !== attempt.revision ||
        (legacy ? chapter.pendingDraft || chapter.state !== '写作中' : chapter.pendingDraft !== draft || formalDraftStale(book, chapter))) throw failureError('stale', '审批期间章节或候选已变化，未应用这次结果。');
    const committed = approveFormalChapter(book, chapter, result, { expectedDraftId: legacy ? null : draft.id, currentBody: legacy, guard });
    const summary = handoffSummary(committed.review);
    await save();
    settleTask(task.id, { status: 'done', result: { summary } });
    notice('已通过审阅：' + summary);
  } catch (error) {
    const aborted = controller.signal.aborted || error?.failureCode === 'cancelled';
    const code = aborted ? 'cancelled' : (error?.failureCode || 'operation');
    const reason = aborted ? '已取消，待审稿与原正文未改动。' : failureText(code, 'handoff', error?.authorDetail ?? error?.message ?? '', error?.transportHint);
    if (attempt && chapter.approvalAttempt === attempt) { delete chapter.approvalAttempt; await save().catch(() => {}); }
    if (task) settleTask(task.id, aborted ? { status: 'cancelled', result: { summary: reason } } : { status: 'failed', error: { code, message: reason, ...(error?.transportHint && { transportHint: error.transportHint }), ...(error?.diagnostic && { diagnostic: error.diagnostic }) } });
    notice(reason);
  } finally {
    if (activeHandoff?.taskId === task?.id) activeHandoff = null;
    if (formalJob === job) formalJob = null;
    if (here()) render(); else syncFormalChrome();
  }
}

function approveCurrent() {
  const book = project(), current = chapter();
  if (!book || !current || session().job?.targetId === current.id) return;
  if (isFormal(book)) {
    if (formalJob || closing) { notice('请先等当前任务完成或暂停。'); return; }
    const pending = current.pendingDraft;
    if (pending) {
      if (formalDraftStale(book, current)) { notice('候选依据已更新，需退回后重新生成。'); return; }
      if (!canApproveFormal(book, current)) { notice('待审稿未通过硬性校验，请微调或退回重写。'); return; }
    } else if (!canApproveCurrentBody(book, current)) { notice('当前正文未通过必要校验，不能通过审阅。'); return; }
    if (pending?.rewrite) {
      showDialog('通过审阅并替换正文', '<p>会以通过审阅后的重写稿替换本章现有正文，旧正文保存在版本历史。会调用模型提取事实与角色状态 1 次。</p>', async () => { await runFormalApproval(book, current, { legacy: false }); return false; }, '确认通过');
    } else if (!pending) {
      showDialog('通过当前正文', '<p>会校验当前正文并标为已通过；同时调用模型提取事实与角色状态 1 次，并在一次保存中更新资料。</p>', async () => { await runFormalApproval(book, current, { legacy: true }); return false; }, '确认通过');
    } else void runFormalApproval(book, current, { legacy: false });
    return;
  }
  const pending = current.pendingDraft;
  if (pending?.rewrite && current.body.trim()) {
    showDialog('通过整章重写', '<p>将以重写稿替换本章现有正文，旧正文保存在版本历史，可回退。</p>', () => {
      const book = project(), target = chapter();
      if (!target || target.pendingDraft !== pending || !draftIsCurrent(book, target, pending)) throw new Error('重写稿依据已更新，请重新生成或退回。');
      if (!approveChapter(book, target)) throw new Error('稿件内容为空、依据已更新、形态或原创性硬项未处理，未替换正文。');
      delete target.aiReview;
      editingChapter = '';
      session().chapterFeedback.delete(target.id);
      recordDoneTask({ kind: 'review-apply', action: '通过审阅并采纳整章重写稿', book, chapterId: target.id, summary: '重写稿已替换正文，旧正文保存在版本历史。', target: { view: 'write', chapterId: target.id }, source: { type: 'review', id: target.id } });
      return '重写稿已通过审阅并替换正文，旧正文保存在版本历史。';
    }, '确认替换正文');
    return;
  }
  doApproveCurrent();
}

function doApproveCurrent() {
  const book = project();
  const current = chapter();
  if (!current || session().job?.targetId === current.id) return;
  const adopted = Boolean(current.pendingDraft);
  if (!approveChapter(book, current)) { notice('稿件内容为空、依据已更新、形态或原创性硬项未处理，未通过审阅。'); return; }
  delete current.aiReview;
  editingChapter = '';
  session().chapterFeedback.delete(current.id);
  saveAndRender('本章已通过人工审阅。');
  if (adopted) {
    recordDoneTask({ kind: 'review-apply', action: '通过审阅并采纳待审稿', book, chapterId: current.id, summary: '待审稿已写入正文。', target: { view: 'write', chapterId: current.id }, source: { type: 'review', id: current.id } });
    render();
  }
}

function returnCurrent() {
  const book = project(), current = chapter();
  if (!current?.pendingDraft || session().job?.targetId === current.id) return;
  if (isFormal(book) && (formalJob || closing)) { notice('请先等当前任务完成或暂停。'); return; }
  const pending = current.pendingDraft;
  const formal = isFormal(book);
  const brief = formal ? (current.reviewFeedback ?? '') : (current.writingBrief ?? '');
  showDialog('退回 AI 重写', dialogCopy('会舍弃这份待审稿，保留原手稿。', ['重写意见用于下一次生成。']) + '<label>重写意见<textarea name="brief" rows="4" maxlength="1600">' + escape(brief) + '</textarea></label>', (values) => {
    if (current.pendingDraft !== pending) throw new Error('待审稿已变化，请重新打开。');
    const note = values.get('brief').trim();
    if (formal) { if (note) current.reviewFeedback = note; else delete current.reviewFeedback; }
    else current.writingBrief = note;
    delete current.pendingDraft;
    delete current.approvalAttempt;
    delete current.aiReview;
    session().chapterFeedback.set(current.id, '已退回。现在可以让 AI 按重写意见重新生成。');
    return '待审稿已退回，原手稿未改动。';
  });
}

function tweakCurrent() {
  const book = project(), current = chapter();
  const pending = current?.pendingDraft;
  if (!pending) return;
  const formal = isFormal(book);
  if (formal && (formalJob || session().job || closing)) { notice('请先等当前任务完成或暂停。'); return; }
  if (formal && formalDraftStale(book, current)) { notice('候选依据已更新，请退回后重新生成。'); return; }
  const rewrite = pending.rewrite === true;
  const lead = formal
    ? (rewrite ? '编辑重写后的整章候选。保存微调不会自动通过审阅；通过时会校验、提取事实与角色状态并替换现有正文，旧正文保存在版本历史。' : '编辑待审稿候选。保存微调不会自动通过审阅；通过时会校验并提取事实与角色状态。')
    : rewrite ? '编辑重写后的整章候选。保存微调不会自动通过审阅；通过时会替换现有正文，旧正文保存在版本历史。' : '只编辑 AI 新增的部分。保存微调不会自动通过审阅。';
  showDialog(rewrite ? '微调整章重写稿' : '微调待审稿', '<p>' + lead + '</p><label>待审稿内容<textarea name="candidate" rows="12" maxlength="' + (rewrite ? 40000 : 8000) + '" required>' + escape(pending.after) + '</textarea></label>', async (values) => {
    const text = requireText(values, 'candidate', '待审稿内容');
    if (current.pendingDraft !== pending) throw new Error('待审稿依据已有更新，请退回重写。');
    if (formal) {
      validateFormalText(book, current, text);
      const guard = isMigrationProject(book) ? await migrationController.guardFor(book) : null;
      if (current.pendingDraft !== pending || formalDraftStale(book, current)) throw new Error('待审稿依据已有更新，请退回重写。');
      const report = chapterOriginalityReport(book, current, text);
      const migrationCheck = migrationCheckFor(book, current, text, guard);
      const next = { ...pending, body: text, after: text, edited: true, proseCheck: checkChapter(text, pending.proseCheck), ...(report.findings.length || pending.originality ? { originality: { ...report, acks: { ...(pending.originality?.acks ?? {}) } } } : {}) };
      if (migrationCheck) next.migrationCheck = { ...migrationCheck, revision: current.version }; else delete next.migrationCheck;
      current.pendingDraft = next;
      delete current.aiReview;
      return '微调已保存，仍待人工审阅。';
    }
    if (!draftIsCurrent(book, current, pending)) throw new Error('待审稿依据已有更新，请退回重写。');
    const adjusted = stageDraft(book, current, text, pending.contextVersion, { rewrite });
    if (!draftIsCurrent(book, current, adjusted)) throw new Error('新候选包含尚未到回收时点的伏笔真相，或技法卡已变化。');
    const report = chapterOriginalityReport(book, current, adjusted.body);
    current.pendingDraft = { ...adjusted, edited: true, proseCheck: checkChapter(text, pending.proseCheck), ...(report.findings.length || pending.originality ? { originality: { ...report, acks: { ...(pending.originality?.acks ?? {}) } } } : {}) };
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
  desktop, dialog, project, workspace: () => normalDb, activateImportedWorkspace, showDialog, notice,
  loadChanges: (projectId) => changeRows(projectId, '', 2000),
});

async function applyArtifact(state, artifact) {
  await artifact.apply();
  delete artifact.apply;
  appendMessage(state, 'system', '已执行所确认的操作。');
  refreshAi(project());
}

const actions = {
  home: async () => {
    if (!await beginSwitch()) return;
    try {
      bookmarkWorkbench();
      dialog.close();
      homeAssistantBook = dock === 'assistant' && db === normalDb ? project() : undefined;
      db = normalDb;
      committedContent = undefined;
      if (!homeAssistantBook) dock = '';
      view = 'home';
      render();
    } finally { switching = false; }
  },
  'open-project': (key) => openProject(key, normalDb),
  navigate: (key) => { view = key; if (dock === 'context' && view !== 'write') dock = ''; render(); },
  write: (key) => { openChapter(key); saveAndRender(); document.getElementById('chapter-heading')?.focus({ preventScroll: true }); },
  'search-chapters': (query) => { if (!chapter()) return; view = 'write'; directoryOpen = true; directoryQuery = query; render(); document.getElementById('directory-search')?.focus(); },
  'chapter-context': () => { if (chapter()) { view = 'write'; dock = 'context'; render(); } },
  'rules-open': () => rulesEditor.show(),
  'techniques-open': () => techniqueEditor.show(),
  'rewrite-chapter': () => generateChapter('rewrite'),
  'technique-chapter-disable': () => {
    const book = project(), current = chapter();
    if (!book || !current) return;
    if (formalJob || session().job) { notice('任务运行中，稍后再改本章技法。'); return; }
    if (isFormal(book) && current.state === '已完成') { notice('本章已通过审阅，不再带入技法。'); return; }
    setChapterOverride(book, current.id, { disabled: true, cardIds: [] });
    saveAndRender('本章已设为不用吸引读者的写法。');
  },
  'technique-chapter-inherit': () => {
    const book = project(), current = chapter();
    if (!book || !current) return;
    if (formalJob || session().job) { notice('任务运行中，稍后再改本章技法。'); return; }
    if (isFormal(book) && current.state === '已完成') { notice('本章已通过审阅，不再带入技法。'); return; }
    clearChapterOverride(book, current.id);
    saveAndRender('本章已恢复继承作品默认。');
  },
  'technique-chapter-card': (key) => {
    const book = project(), current = chapter();
    if (!book || !current || typeof key !== 'string') return;
    if (formalJob || session().job) { notice('任务运行中，稍后再改本章技法。'); return; }
    if (isFormal(book) && current.state === '已完成') { notice('本章已通过审阅，不再带入技法。'); return; }
    const tech = techniquesOf(book);
    const card = tech.cards.find((item) => item.id === key);
    if (!card || card.status !== 'ready' || !card.enabled) { notice('只能指定已启用且可用的技法卡。'); return; }
    const override = tech.chapterOverrides?.[current.id];
    let list = Array.isArray(override?.cardIds) ? [...override.cardIds] : [];
    if (override?.disabled) list = [];
    if (list.includes(key)) list = list.filter((id) => id !== key);
    else if (list.length >= 2) { notice('每章最多指定 2 张技法卡。'); return; }
    else list.push(key);
    if (list.length) setChapterOverride(book, current.id, { cardIds: list });
    else clearChapterOverride(book, current.id);
    saveAndRender('本章技法已更新。');
  },
  'save-manuscript': async (_key, { body }) => {
    const book = project(), current = chapter();
    if (!current || current.pendingDraft || current.body === body) return;
    if (typeof body !== 'string') throw new Error('正文内容无效。');
    if (protectedSecrets(project(), current).some((secret) => body.includes(secret) && !current.body.includes(secret))) throw new Error('正文包含尚未到回收时点的伏笔真相。');
    await ensureTechniqueSources(book);
    const gate = originalityGate(book, current, body);
    if (gate.blocked) throw new Error(gate.message);
    const previous = structuredClone(book);
    if (current.body.trim()) replaceChapterBody(book, current, body);
    else recordBodyWrite(book.id, current, body, { op: 'adopt', label: '采纳 AI 初稿', snapshot: '采纳 AI 初稿前' });
    delete current.aiReview;
    if (!persist(() => Object.assign(book, previous)) || (desktop && !await latestSave)) {
      render();
      throw new Error('保存失败，未替换原稿。');
    }
    render();
    notice('正文已更新。');
    recordDoneTask({ kind: 'review-apply', action: '确认写入正文', book, chapterId: current.id, summary: '正文已更新，可查看版本历史。', target: { view: 'write', chapterId: current.id }, source: { type: 'write', id: current.id } });
    render();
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
  'originality-ack': (key) => {
    const current = chapter();
    const pending = current?.pendingDraft;
    const report = pending?.originality ?? current?.originality;
    const item = report?.findings?.find((row) => originalityFindingKey(row) === key);
    if (!item) return;
    showDialog('保留这条原创性提示', `<p>第 ${item.paragraph} 段：${escape(item.excerpt)}</p><p>${escape(item.message)}</p><label>保留理由<textarea name="reason" rows="3" maxlength="400" required></textarea></label>`, (values) => {
      const reason = requireText(values, 'reason', '保留理由');
      if (current.pendingDraft === pending && pending?.originality) {
        current.pendingDraft = { ...pending, originality: ackOriginality(pending.originality, key, reason) };
      } else if (current?.originality && report === current.originality) {
        current.originality = ackOriginality(current.originality, key, reason);
      } else throw new Error('原创性提示已变化，请重新打开。');
      return '已记录保留理由。';
    }, '保存理由');
  },
  'prose-ack': (key) => {
    const current = chapter();
    const pending = current?.pendingDraft;
    const item = pending?.proseCheck?.findings.find((row) => row.key === key);
    if (!item) return;
    showDialog('保留这条提示', `<p>第 ${item.paragraph} 段：${escape(item.excerpt)}</p><p>${escape(item.message)}</p><label>保留理由<textarea name="reason" rows="3" maxlength="400" required></textarea></label>`, (values) => {
      const reason = requireText(values, 'reason', '保留理由');
      if (current.pendingDraft !== pending) throw new Error('待审稿已变化，请重新打开。');
      current.pendingDraft = { ...pending, proseCheck: ackFinding(pending.proseCheck, key, reason) };
      return '已记录保留理由。';
    }, '保存理由');
  },
  'review-ai': requestReview,
  specialist: runSpecialist,
  'open-assistant': () => {
    if (!project()) { notice('先新建或打开作品，再使用 AI 助手。'); return; }
    if (view === 'home') homeAssistantBook = project();
    dock = 'assistant';
    render();
    document.getElementById('assistant-input')?.focus({ preventScroll: true });
  },
  dock: (key) => {
    if (key === 'rules') { rulesEditor.show(); return; }
    if (key === 'assistant' && dock === key) { actions['close-dock'](); return; }
    dock = dock === key ? '' : key;
    render({ restoreFocus: !dock });
    if (dock) document.querySelector('.dock-bar [data-action="close-dock"]')?.focus({ preventScroll: true });
  },
  'collapse-assistant': () => {
    dock = '';
    render();
    app.querySelector('.assistant-ball, .nav [aria-current="page"]')?.focus({ preventScroll: true });
  },
  'close-dock': () => {
    const floating = dock === 'assistant';
    const trigger = dock === 'context' ? '.context-button' : dock === 'review' ? '[data-action="review-toggle"]' : '';
    dock = '';
    render({ restoreFocus: !floating && !trigger });
    if (floating) app.querySelector('.assistant-ball')?.focus({ preventScroll: true });
    else if (trigger && (!editorMemory?.active || view !== 'write')) document.querySelector(trigger)?.focus({ preventScroll: true });
  },
  'add-chapter': () => showChapterEditor(),
  'edit-chapter': (key) => showChapterEditor(project().chapters.find((item) => item.id === key)),
  'edit-thread': (key) => showThreadEditor(project().threads.find((item) => item.id === key)),
  'edit-character-state': (index) => editCharacterState(chapter(), Number(index), { showDialog }),
  'edit-character-mention': (index) => editCharacterMention(chapter(), Number(index), { showDialog }),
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
  'view-material': () => showMaterialView(project()),
  'import-material': () => openMaterialImport(project()),
  'update-check': async () => {
    if (!desktop) return;
    updateState = { ...(updateState ?? {}), state: 'checking', phase: 'direct' };
    showUpdatePanel();
    try {
      const result = await desktop.updateCheck();
      if (!result.ok) applyUpdateState({ ...(updateState ?? {}), state: 'error', reason: result.error || '未能检查更新。' });
      else if (result.value) applyUpdateState(result.value);
    } catch {
      applyUpdateState({ ...(updateState ?? {}), state: 'error', reason: '暂时连不上更新服务，更新没有检查。' });
    }
  },
  'update-panel': () => showUpdatePanel(),
  'update-download': async () => {
    if (!desktop) return;
    const result = await desktop.updateDownload();
    if (!result.ok && dialog.dataset.update !== '1') notice(result.error);
  },
  'update-install': async () => {
    if (!desktop) return;
    if (latestSave) await latestSave.catch(() => {});
    const result = await desktop.updateInstall();
    if (!result.ok) { notice(result.error); return; }
    dialog.close();
    notice('安装程序已启动。按它的提示退出纸间即可完成更新；正文已保存。');
  },
  'check-model-line': (line) => readLineDiagnosis(true, line),
  'copy-model-diagnosis': async () => {
    const line = document.getElementById('diagnosis-line')?.value;
    try {
      const result = await desktop.copyModelDiagnosis(line);
      notice(result.ok ? '已复制诊断信息。' : result.error);
    } catch { notice('未能复制诊断信息。'); }
  },
  'copy-failure-diagnostic': async (key) => {
    let payload = null;
    if (key === 'preparation') {
      const stop = project()?.production?.preparation;
      if (stop) payload = { code: stop.diagnostic?.code || stop.transportHint || stop.failureCode, message: stop.reason, diagnostic: stop.diagnostic };
    } else if (typeof key === 'string' && key.startsWith('task:')) {
      const task = taskEntries.find((item) => item.id === key.slice(5));
      if (task?.error) payload = { code: task.error.diagnostic?.code || task.error.code, message: task.error.message, diagnostic: task.error.diagnostic };
    }
    if (!payload) { notice('没有可复制的诊断信息。'); return; }
    const text = failureDiagnosticText(payload);
    try {
      if (desktop?.copyDiagnosticText) {
        const result = await desktop.copyDiagnosticText(text);
        notice(result.ok ? '已复制诊断信息。' : (result.error || '未能复制诊断信息。'));
      } else {
        await navigator.clipboard.writeText(text);
        notice('已复制诊断信息。');
      }
    } catch { notice('未能复制诊断信息。'); }
  },
  'model-settings': modelSettings,
  'dev-mode': modelSettings,
  'model-traces': () => developerTraces(),
  'latest-trace': () => developerTraces(true),
  'developer-runtime': async () => {
    const result = await desktop.developerRuntime();
    if (!developerMode || !result.ok || !result.value) return;
    const { directory, version, electron, trial, offline } = result.value;
    showDialog('运行环境', '<p>数据目录：' + escape(directory) + '</p><p>纸间 ' + escape(version) + ' · Electron ' + escape(electron) + '</p><p>' + (trial ? (offline ? '离线试用' : '在线试用') : '桌面正常入口') + '</p>');
  },
  'copy-trace': async (key) => { const result = await desktop.copyModelTrace(key); if (result.ok && result.value) notice('已复制这条模型调用记录。'); },
  'clear-traces': () => showDialog('清空模型调用记录', dialogCopy('会永久清空本机的模型调用记录。', ['不可撤销；作品与密钥不受影响。']), async () => { const result = await desktop.clearModelTraces(); if (!result.ok || !result.value) throw new Error(result.error || '未能清空记录。'); notice('模型调用记录已清空。'); return false; }, undefined, '', 'danger'),
  'clear-data': (scope) => {
    if (!canClearData || !Object.hasOwn(clearScopes, scope) || (scope === 'developer' && !developerMode)) return;
    const [title, detail] = clearScopes[scope];
    showDialog(title, dialogCopy('会重启纸间，并在下次启动时清除以下数据。', [detail, '清除后无法撤销。']) + '<label>输入「清除」<input name="clear-confirmation" required autocomplete="off" spellcheck="false" maxlength="2"></label>', async (values) => {
      const result = await desktop.clearData(scope, values.get('clear-confirmation'));
      if (!result.ok) throw new Error(result.error);
    }, undefined, '', 'danger-form');
    const input = dialog.querySelector('[name="clear-confirmation"]');
    const submit = dialog.querySelector('[type="submit"]');
    submit.disabled = true;
    input.addEventListener('input', () => { submit.disabled = input.value !== '清除'; });
  },
  'cloud-login': async () => {
    if (!desktop) return;
    const form = dialog.querySelector('.dialog-form');
    if (!form) return;
    const field = (name) => form.querySelector(`[name="${name}"]`);
    const showError = (message) => { const line = form.querySelector('.form-error'); if (line) { line.textContent = message; line.hidden = false; } };
    const server = field('cloud-server')?.value.trim() ?? '';
    const username = field('cloud-username')?.value.trim() ?? '';
    const password = field('cloud-password')?.value ?? '';
    if (!username || !password) { showError('请填写用户名和密码。'); return; }
    const trigger = form.querySelector('[data-action="cloud-login"]');
    if (trigger) trigger.disabled = true;
    try {
      const result = await cloudLogin(server, username, password);
      if (!result.ok) { showError(result.error || '登录没有完成。'); return; }
      modelConnection = await modelStatus();
      render();
      await modelSettings();
      notice('已登录云端服务：' + result.value.username);
    } catch (error) { showError(error.message || '登录没有完成。'); }
    finally { const again = dialog.querySelector('[data-action="cloud-login"]'); if (again) again.disabled = false; }
  },
  'cloud-logout': async () => {
    if (!desktop) return;
    try {
      const result = await cloudLogout();
      if (!result.ok) { notice(result.error || '退出没有完成。'); return; }
      modelConnection = await modelStatus();
      render();
      await modelSettings();
      notice('已退出云端账号，改用本机线路。');
    } catch (error) { notice(error.message || '退出没有完成。'); }
  },
  'import-model-keys': async () => {
    if (!desktop) return;
    try {
      const result = await desktop.importModelKeys();
      if (!result.ok) { notice(result.error); return; }
      if (!result.value) return;
      modelConnection = await modelStatus();
      if (view === 'models') render();
      const { imported, skipped } = result.value;
      const names = imported.map((item) => item.name).join('、');
      if (skipped.length) notice('已导入：' + names + '；未导入：' + skipped.map((item) => item.label + '（' + item.reason + '）').join('、'));
      else notice('已导入密钥：' + names + '。');
    } catch { notice('未能导入密钥文件。'); }
  },
  'clear-model-key': (gateway) => {
    showDialog('清除本机密钥', dialogCopy('会删除本机保存的自定义密钥，改用内置密钥。', ['已保存的密钥无法恢复；作品和待审稿不受影响。']), async () => {
      const result = await desktop.configure('clear', undefined, gateway);
      if (!result.ok) throw new Error(result.error);
      modelConnection = await modelStatus();
      return '本机密钥已清除。';
    }, undefined, '', 'danger');
  },
  'ai-intro': () => projectAi('intro'),
  'ai-bootstrap': () => projectAi('bootstrap'),
  'trial-resume': () => void startTrial(),
  'trial-cancel': () => trialJob?.controller.abort(),
  'production-status': () => { view = 'project'; render(); },
  'production-check': () => { view = 'project'; render(); },
  'preparation-details': () => {
    if (dock === 'assistant') { dock = ''; render(); }
    const card = document.getElementById('formal-preparation-card');
    card?.scrollIntoView({ block: 'nearest' });
    card?.focus({ preventScroll: true });
  },
  'production-chain': () => confirmFormalChain(),
  'production-import-handoff': () => confirmImportedHandoff(),
  'production-run': () => confirmFormal('run'),
  'production-prepare': () => confirmFormal('run'),
  'production-outline': () => confirmFormal('run'),
  'production-restart': () => confirmFormal('restart'),
  'prep-edit': (_key, data) => openPrepEdit(data),
  'production-pause': () => { if (formalJob && ownsFormalJob(project())) formalJob.controller.abort(); },
  'production-append': (key, data) => confirmAppend('append', key, data),
  'production-append-cancel': (key, data) => confirmAppend('append-cancel', key, data),
  'previous-body': () => {
    const current = chapter();
    if (!isFormal(project()) || !current?.previousBody) return;
    showDialog('查看旧稿 · ' + current.title, '<textarea class="manuscript" aria-label="旧稿" rows="16" readonly>\n' + escape(current.previousBody) + '</textarea>');
  },
  'recheck-ack': (key) => {
    const book = project(), current = chapter();
    if (!book || !current || typeof key !== 'string') return;
    if (formalJob || session().job) { notice('任务运行中，稍后再确认提醒。'); return; }
    let parsed;
    try { parsed = JSON.parse(key); } catch { return; }
    if (!Array.isArray(parsed) || parsed.length !== 2 || typeof parsed[0] !== 'string' || typeof parsed[1] !== 'string') return;
    try {
      acknowledgeRecheck(book, current, parsed[0], parsed[1]);
      saveAndRender('已确认该提醒；正文、计划和版本未改。');
    } catch (error) { notice(error.message); }
  },
  ...Object.fromEntries(['single','range','all','rewrite','resume','write-pause','handoff','handoff-adopt','close','body'].map(name => ['production-' + name, (key, data) => confirmWriting(name, key, data)])),
  'new-project': () => showProjectEditor(),
  switcher: () => showDialog('切换作品', `<div class="switch-list">${[...normalDb.projects.map((item) => [item, '']), ...(trialDb?.projects ?? []).map((item) => [item, trialDirectory])].map(([item, scope]) => button(item.title + ' · ' + (scope ? '试用' : bookKindLabel(item)), 'pick-project', { value: item.id, graphic: item === project() ? 'check' : 'book', style: 'toolbar', data: { scope } })).join('')}</div><div class="row-actions">${button('新建作品', 'new-project', { graphic: 'plus', style: 'primary' })}${button('导入作品', 'import', { style: 'toolbar' })}</div>`),
  'pick-project': (key, data) => openProject(key, data?.scope === trialDirectory ? trialDb : normalDb),
  group: (key) => { group = key; view = 'library'; render(); },
  'prep-group': (key) => { if (prepDrawer) { prepDrawer = null; prepDrawerTrigger = null; } prepGroup = key; render(); },
  'prep-drawer': (key, data = {}) => {
    const type = data.drawer || key;
    const next = { type };
    if (data.section) next.section = data.section;
    if (data.index !== undefined) next.index = data.index;
    if (data.field) next.field = data.field;
    if (data.entryId) next.entryId = data.entryId;
    if (data.eventIndex !== undefined) next.eventIndex = data.eventIndex;
    if (data.outlineId) next.outlineId = data.outlineId;
    const restore = prepDrawer ? data.section || '' : '';
    if (prepDrawer) { prepDrawer = next; syncPrepDrawer(false, restore); }
    else openPrepDrawer(next);
  },
  'prep-drawer-close': () => closePrepDrawer(),
  'prep-result-tab': (key) => {
    if (!key) return;
    resultTab = key;
    if (view === 'project' && prepGroup === 'results' && isFormal(project())) {
      refreshResultsReader(project());
      document.getElementById('prep-tab-' + key)?.focus({ preventScroll: true });
      return;
    }
    render();
    app.querySelector('[data-action="prep-result-tab"][aria-selected="true"]')?.focus();
  },
  'model-group': (key) => { modelGroup = key; render(); },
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
    if (item) showDialog('恢复此版本', dialogCopy('会把正文恢复到选中的版本。', ['当前正文会先保存，可随时切换回来。']), () => {
      updateManuscript(current, item.body, '恢复版本前');
      return '正文已恢复';
    }, undefined, '', 'confirm');
  },
  // 撤回最近一次 AI 改动：判据与界面按钮同一处（change-log 的 revertCheck），这里只负责确认与落盘。
  'revert-change': async () => {
    const book = project(), current = chapter();
    if (!book || !current || isFormal(book)) return;
    const check = revertCheck(current, await changeRows(book.id, current.id, 200));
    if (check.status === 'protected') { showDialog('本章已通过审阅', dialogCopy('已通过审阅的章节不会自动撤回 AI 改动。', ['正文仍可直接编辑，改动会保留在版本历史。']), null, undefined, '', 'result'); return; }
    if (check.status === 'none') { notice('本章还没有可以撤回的 AI 改动。'); return; }
    if (check.status === 'reverted') { notice('最近一次 AI 改动已经撤回过了。'); return; }
    if (check.status === 'stale') { notice('正文在此之后被改过，撤回会覆盖这些修改，没有撤回。'); return; }
    showDialog('撤回这次 AI 改动', dialogCopy('会将正文恢复到这次改动前。', ['新增一条撤回记录，保留原记录。'], '<p>' + escape(changeLine(check.target)) + '</p>'), () => revertOnce(book, current, check.target), undefined, '', 'confirm');
  },
  'task-center': () => {
    taskPanelOpen = !taskPanelOpen;
    if (taskPanelOpen) {
      const visible = new Set(visibleTasks().map((task) => task.id));
      taskEntries = taskEntries.map((task) => visible.has(task.id) && task.unread ? { ...task, unread: false } : task);
    }
    render();
  },
  'close-task-panel': () => {
    if (!taskPanelOpen) return;
    taskPanelOpen = false;
    render();
  },
  'task-pause': (taskId) => {
    const task = taskEntries.find((item) => item.id === taskId);
    if (!task || task.status !== 'running') return;
    if (task.kind === 'formal-prepare') {
      if (project()?.id !== task.projectId) { notice('请先打开该作品，再暂停准备。'); return; }
      if (formalJob?.book?.id === task.projectId) formalJob.controller.abort();
      return;
    }
    if (task.kind !== 'formal-writing') return;
    if (project()?.id !== task.projectId) { notice('请先打开该作品，再暂停正文生成。'); return; }
    confirmWriting('write-pause', task.projectId);
  },
  'task-cancel': (taskId) => {
    const task = taskEntries.find((item) => item.id === taskId);
    if (!task || task.status !== 'running') return;
    if (task.kind === 'handoff') {
      if (activeHandoff?.taskId === taskId && formalJob) formalJob.controller.abort();
      return;
    }
    if (task.kind === 'formal-append') {
      if (formalJob?.kind === 'append' && formalJob.book?.id === task.projectId) formalJob.controller.abort();
      else notice('请先打开该作品，再取消追加。');
      return;
    }
    const book = normalDb.projects.find((item) => item.id === task.projectId);
    const state = book ? (project() === book ? session() : sessions.get(book)) : null;
    if (state?.job?.taskId === taskId) { cancelModelJob(state, state.job); render(); return; }
    notice('这个任务当前不能取消，请等它结束。');
  },
  'task-jump': async (taskId) => {
    const task = taskEntries.find((item) => item.id === taskId);
    if (!task) return;
    taskEntries = markRead(taskEntries, taskId);
    taskPanelOpen = false;
    const targetBook = normalDb.projects.find((book) => book.id === task.projectId);
    if (!targetBook) { notice('目标作品已不存在。'); render(); return; }
    if (view === 'home' || db !== normalDb || project()?.id !== task.projectId) {
      if (!await openProject(task.projectId, normalDb)) { render(); return; }
    }
    const target = task.target || {};
    if (target.view === 'library') {
      view = 'library'; group = target.group || '事实账本';
      factChapterId = target.factChapterId || task.chapterId || db.chapterId || '';
      dock = ''; render(); return;
    }
    if (target.view === 'project') { view = 'project'; if (target.prep) prepGroup = 'prep'; dock = ''; render(); return; }
    if (target.chapterId && chapterNumber(project(), target.chapterId)) openChapter(target.chapterId);
    else view = 'write';
    if (target.review) { reviewMode = true; dock = 'review'; }
    else if (target.dock) { dock = target.dock; }
    render();
    if (target.continuation) { const continuation = document.getElementById('writing-continuation'); if (continuation) continuation.open = true; }
    if (target.annotationId) document.querySelector('.review-card[data-annotation-id="' + CSS.escape(target.annotationId) + '"]')?.scrollIntoView({ block: 'nearest' });
  },
  prompt: assistantSend,
  'new-assistant-session': () => {
    const state = session();
    if (state.job) { notice('先取消正在进行的请求，再开新会话。'); return; }
    if (!state.messages.length) return;
    showDialog('开始新会话', dialogCopy('会清除本会话的对话和临时产物。', ['作品内容不受影响。']), () => {
      state.messages = [];
      state.task = null;
      saveSession(state);
      return '已开始新会话';
    }, undefined, '', 'confirm');
  },
  continue: generateChapter,
  'preview-continuation': () => {
    const book = project(), current = chapter();
    const draft = draftRequest(book, current);
    if (!draft || book.production?.mode === trialDirectory) { notice('当前章节不能生成续写草稿。'); return; }
    startModel(book, '预览本章续写', '预览本章续写', signal => previewContinuation(book, current, draft, signal), '', 'draft');
  },
  'cancel-ai': () => {
    const state = session();
    // 筹备链也在「这次任务」里：面板上的取消要能停它，不能停不了还看着像在跑。
    if (!state.job) { if (ownsFormalJob(project())) formalJob.controller.abort(); return; }
    cancelModelJob(state, state.job);
    render();
  },
  'apply-artifact': async (index) => {
    const state = session();
    const artifact = state.messages[index]?.artifact;
    if (!artifact?.apply || view === 'home' || dialog.open) return;
    try { await applyArtifact(state, artifact); }
    catch (error) {
      appendMessage(state, 'system', error.message);
      notice(error.message);
      refreshAi(project());
    }
  },
  'view-artifact': (index) => {
    const state = session();
    const artifact = state.messages[index]?.artifact;
    if (!artifact || dialog.open) return;
    showDialog(artifact.title, artifact.contents, view !== 'home' && artifact.apply ? async () => {
      await applyArtifact(state, artifact);
      return false;
    } : null, '确认使用', '', 'view');
    dialog.dataset.artifact = '';
    const body = dialog.querySelector('.dialog-body');
    body.tabIndex = 0;
    body.setAttribute('role', 'region');
    body.setAttribute('aria-label', '产物内容');
  },
};

// ───────── 审阅：纸间界面与审阅引擎之间的接线 ─────────

function refreshReview() {
  if (!reviewMode) return;
  if (isFormal(project()) && !capabilityPolicy('review-toggle', capabilityState(project(), chapter())).visible) {
    reviewMode = false;
    reviewState = null;
    if (dock === 'review') dock = '';
    resetReviewUi(reviewUi);
    return;
  }
  try {
    reviewState = openReview(db, db.chapterId);
  } catch {
    reviewMode = false;
    reviewState = null;
  }
}

const approvalTasks = { acceptChange: ['接受修订并写入正文', '已写入正本，可撤销接受。'], acceptAll: ['接受全部修订并写入正文', '已写入正本，可撤销接受。'], undoRevision: ['撤销修订', '正文已恢复到修订前。'] };

async function reviewOp(op, payload, message, onError = null) {
  if (isFormal(project()) && (ownsFormalJob(project()) || reviewing)) { notice('请先等当前任务完成。'); return null; }
  reviewing++;
  try {
    const book = project();
    const formal = isFormal(book);
    const previous = formal ? structuredClone(book) : null;
    const result = await runReviewOp(db, db.chapterId, op, payload);
    if (formal) {
      const saved = persist(() => Object.assign(book, previous));
      if (!saved || (desktop && !await latestSave)) throw new Error('保存失败，未提交此次审阅操作。');
      render();
      if (message) notice(message);
    } else {
      reviewState = result.view;
      saveAndRender(message);
    }
    const approval = approvalTasks[op];
    if (approval) {
      recordDoneTask({ kind: 'review-apply', action: approval[0], book, chapterId: db.chapterId, summary: approval[1], target: { view: 'write', chapterId: db.chapterId, dock: 'review', review: true }, source: { type: 'review', id: payload.proposalId || payload.revisionId || '' } });
      render();
    }
    return result;
  } catch (error) {
    refreshReview();
    saveAndRender();
    notice(error.message);
    onError?.(error.message);
    return null;
  } finally { reviewing--; }
}

// ── 划词新建批注：小窗贴着选区，回车保存、Esc 取消。 ──
function focusParagraph(paraId) {
  const host = paraId ? document.querySelector(`[data-para-id="${CSS.escape(paraId)}"] [data-review="text"]`) : null;
  host?.focus({ preventScroll: true });
}

function closeComposer({ restoreFocus = false, clearSelection = false } = {}) {
  if (!composer) return;
  const { el, startId } = composer;
  composer = null;
  el.remove();
  if (clearSelection) window.getSelection()?.removeAllRanges();
  if (restoreFocus) focusParagraph(startId);
}

/** 小窗是固定定位的浮层：贴着选区，贴边时翻到另一侧，仍夹在视口内。 */
function placeComposer() {
  if (!composer) return;
  const rect = composer.range.getBoundingClientRect();
  if (!rect.width && !rect.height) return;
  const box = composerPlacement(
    { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
    { width: composer.el.offsetWidth, height: composer.el.offsetHeight },
    { width: window.innerWidth, height: window.innerHeight }
  );
  composer.el.style.left = `${box.left}px`;
  composer.el.style.top = `${box.top}px`;
  composer.el.dataset.placement = box.placement;
}

function openComposer({ range, startId, endId }) {
  closeComposer();
  const el = document.createElement('div');
  el.className = 'review-composer';
  el.id = 'review-composer';
  el.dataset.review = 'composer';
  el.dataset.placement = 'below';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', '新建批注');
  el.setAttribute('aria-describedby', 'review-composer-hint');
  el.innerHTML = `<label class="sr-only" for="review-composer-note">批注说明</label>
    <textarea id="review-composer-note" name="review-composer-note" rows="2" maxlength="2000" aria-describedby="review-composer-hint" placeholder="写一句批注：哪里不对、想往哪个方向改"></textarea>
    <div class="review-composer-foot">
      <span class="review-composer-hint" id="review-composer-hint">回车保存 · Shift+回车换行 · Esc 取消</span>
      <button class="button primary" id="review-composer-save" type="button"><span>保存</span></button>
    </div>`;
  document.body.append(el);
  composer = { el, range, startId, endId };
  el.querySelector('#review-composer-save').addEventListener('click', () => { void submitComposer(); });
  const note = el.querySelector('#review-composer-note');
  note.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeComposer({ restoreFocus: true, clearSelection: true }); return; }
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submitComposer(); }
  });
  note.addEventListener('input', () => {
    const hint = el.querySelector('#review-composer-hint');
    if (hint) hint.textContent = '回车保存 · Shift+回车换行 · Esc 取消';
  });
  placeComposer();
  note.focus({ preventScroll: true });
  // 焦点进输入框会清掉文档选区；把选区放回去，小窗盖上前后都看得见批注的是哪几个字。
  const live = window.getSelection();
  if (live) {
    live.removeAllRanges();
    live.addRange(range.cloneRange());
  }
}

/** 焦点句就是选区文字；跨段落时取起点段落里的那一段，保证落在锚定段落内。 */
function selectionFocus(range) {
  const hostOf = (node) => (node?.nodeType === 3 ? node.parentElement : node)?.closest?.('[data-review="text"]') ?? null;
  if (hostOf(range.startContainer) && hostOf(range.startContainer) === hostOf(range.endContainer)) {
    const text = range.toString().trim();
    return text ? { text } : null;
  }
  if (range.startContainer?.nodeType === 3) {
    const head = range.cloneRange();
    head.setEnd(range.startContainer, range.startContainer.textContent.length);
    const text = head.toString().trim();
    if (text) return { text };
  }
  return null;
}

async function submitComposer() {
  if (!composer) return;
  if (isFormal(project()) && (ownsFormalJob(project()) || reviewing)) { notice('请先等当前任务完成。'); return; }
  const { startId, endId, range } = composer;
  const noteEl = composer.el.querySelector('#review-composer-note');
  const hint = composer.el.querySelector('#review-composer-hint');
  if (!String(noteEl?.value ?? '').trim()) {
    if (hint) hint.textContent = '写一句批注，再按回车保存';
    noteEl?.focus();
    return;
  }
  const save = composer.el.querySelector('#review-composer-save');
  if (save) save.disabled = true;
  try {
    const result = await runReviewOp(db, db.chapterId, 'createAnnotation', { note: noteEl.value, startParaId: startId, endParaId: endId, focus: selectionFocus(range) });
    reviewState = result.view;
    if (isFormal(project())) dock = 'review';
    closeComposer({ clearSelection: true });
    reviewUi.selection = null;
    reviewUi.returnFocusParaId = startId;
    saveAndRender('批注已保存：' + result.data.annotationId);
  } catch (error) {
    if (save) save.disabled = false;
    if (hint) hint.textContent = error.message;
    notice(error.message);
  }
}

// ── 批注字段：卡片上的编辑入口 ──

function openAnnotationEdit(annotationId) {
  const ann = reviewState?.annotations.find((item) => item.id === annotationId);
  if (!ann) return;
  reviewUi.editing = annotationId;
  reviewUi.editDraft = {
    note: ann.note ?? '',
    type: ann.type ?? '',
    severity: ann.severity ?? '',
    characterId: ann.characterId ?? '',
    refChapterId: ann.reference?.chapterId ?? '',
    refParaId: ann.reference?.paraId ?? '',
    settingText: ann.settingRef?.text ?? '',
    errors: []
  };
  render();
}

function syncEditDraft() {
  const draft = reviewUi.editDraft;
  if (!draft || !document.getElementById('review-edit-form')) return;
  const read = (id) => document.getElementById(id)?.value;
  draft.note = read('review-edit-note') ?? draft.note;
  draft.characterId = read('review-edit-character') ?? draft.characterId;
  draft.refChapterId = read('review-edit-ref-chapter') ?? draft.refChapterId;
  draft.refParaId = read('review-edit-ref-para') ?? draft.refParaId;
  draft.settingText = read('review-edit-setting') ?? draft.settingText;
}

async function submitAnnotationEdit() {
  const draft = reviewUi.editDraft;
  const annotationId = reviewUi.editing;
  if (!draft || !annotationId) return;
  syncEditDraft();
  const payload = {
    annotationId,
    note: draft.note,
    type: draft.type,
    severity: draft.severity,
    characterId: draft.characterId,
    reference: draft.refChapterId ? { chapterId: draft.refChapterId, paraId: draft.refParaId } : null,
    settingRef: draft.settingText ? { text: draft.settingText } : null
  };
  try {
    const result = await runReviewOp(db, db.chapterId, 'updateAnnotation', payload);
    reviewState = result.view;
    reviewUi.editing = null;
    reviewUi.editDraft = null;
    saveAndRender('批注已更新');
  } catch (error) {
    draft.errors = [error.message];
    render();
    notice(error.message);
  }
}

function scrollToAnnotation(paraId) {
  const target = reviewState?.annotations.find((ann) => ann.fingerprints && ann.fingerprints[paraId] !== undefined);
  if (target) document.querySelector(`[data-annotation-id="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

const reviewActions = {
  'review-reextract': (chapterId) => actions['production-handoff'](chapterId),
  'review-toggle': () => {
    reviewMode = !reviewMode;
    if (!reviewMode) {
      if (dock === 'review') dock = '';
      resetReviewUi(reviewUi);
    }
    saveAndRender(reviewMode ? '已进入审阅。在正文里划出一段文字就能写批注。' : '');
  },
  'review-open-annotations': (paraId) => {
    reviewMode = true;
    dock = 'review';
    saveAndRender();
    scrollToAnnotation(paraId);
  },
  'review-jump-proposal': (proposalId) => {
    if (isFormal(project()) && dock !== 'review') { dock = 'review'; render(); }
    document.querySelector(`[data-proposal-id="${CSS.escape(proposalId)}"]`)?.scrollIntoView({ block: 'nearest' });
  },
  'review-jump-para': (paraId) => {
    document.querySelector(`[data-para-id="${CSS.escape(paraId)}"]`)?.scrollIntoView({ block: 'center' });
  },
  'review-compose': () => {
    const { startId, endId } = reviewUi.selection ?? {};
    const text = document.querySelector(`[data-para-id="${CSS.escape(startId)}"] [data-review="text"]`);
    if (!text) return;
    const range = document.createRange();
    range.selectNodeContents(text);
    openComposer({ range, startId, endId });
  },
  'review-clear-selection': () => { reviewUi.selection = null; render(); },
  'review-edit-open': (annotationId) => openAnnotationEdit(annotationId),
  'review-edit-cancel': () => { reviewUi.editing = null; reviewUi.editDraft = null; render(); },
  'review-edit-type': (type) => {
    const draft = reviewUi.editDraft;
    if (!draft) return;
    syncEditDraft();
    draft.type = draft.type === type ? '' : type;
    draft.errors = [];
    render();
  },
  'review-edit-severity': (severity) => {
    const draft = reviewUi.editDraft;
    if (!draft) return;
    syncEditDraft();
    draft.severity = draft.severity === severity ? '' : severity;
    draft.errors = [];
    render();
  },
  'review-generate': (annotationId) => {
    if (isFormal(project()) && (ownsFormalJob(project()) || reviewing)) return;
    if (reviewState?.settings?.provider === 'zhijian' && !modelAvailable()) return;
    if (reviewUi.busy?.[annotationId]) return;
    const book = project(), current = chapter();
    if (!book || !current) return;
    const annotation = reviewState?.annotations?.find((item) => item.id === annotationId);
    const task = pushTask({ kind: 'review-generate', action: '审阅生成修订', projectId: book.id, projectTitle: book.title, chapterId: current.id, chapterLabel: chapterLabel(book, current.id), phase: '正在生成修订提案', target: { view: 'write', chapterId: current.id, dock: 'review', review: true, annotationId }, source: { type: 'review', id: annotationId }, dedupeKey: 'review-generate:' + book.id + ':' + current.id + ':' + annotationId });
    reviewUi.busy = { ...reviewUi.busy, [annotationId]: true };
    notice('已开始：生成审阅修订 · ' + chapterLabel(book, current.id));
    render();
    let failure = '';
    void reviewOp('generateProposal', { annotationId }, '修订提案已生成（正文未改动）', (message) => { failure = message; }).then((result) => {
      const busy = { ...reviewUi.busy };
      delete busy[annotationId];
      reviewUi.busy = busy;
      if (result) {
        const proposal = reviewState?.proposals.find((item) => item.id === result.data.proposalId);
        const blocked = Boolean(result.data.blocked);
        const summary = blocked ? '未给出改动：' + (proposal?.cannotSatisfy || annotation?.note || '模型没有给出可执行的修订。') : '已生成修订提案，正文未改动，等待你接受。';
        settleTask(task.id, { status: 'done', result: { summary, annotationId } });
        if (blocked) notice('未给出改动：' + (proposal?.cannotSatisfy ?? ''));
      } else {
        settleTask(task.id, { status: 'failed', error: { code: 'operation', message: failure || '生成审阅修订没有完成。' } });
      }
      render();
    });
  },
  'review-wontfix': (annotationId) => { void reviewOp('setAnnotationStatus', { annotationId, status: 'wontfix' }, '已标为不修'); },
  'review-reopen': (annotationId) => { void reviewOp('setAnnotationStatus', { annotationId, status: 'open' }, '已恢复为待处理'); },
  // 窄窗口下面板是整幅覆盖：重新定位要先让出正文，否则点不到段落和确认条。
  'review-relocate': (annotationId) => { reviewUi.relocating = annotationId; reviewUi.selection = null; dock = window.innerWidth < 1000 ? '' : 'review'; render(); },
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
  'review-toggle-input': (proposalId) => { if (!developerMode) return; reviewUi.showInput[proposalId] = !reviewUi.showInput[proposalId]; render(); },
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

// 划词新建：在正文里拖选一段文字，松手后紧贴选区弹出小窗。
const REVIEW_SELECTION_IGNORE = 'button, input, textarea, select, form, a, summary, details, .review-bar, [data-review="composer"]';

app.addEventListener('mouseup', (event) => {
  if (!reviewMode) return;
  if (event.target.closest(REVIEW_SELECTION_IGNORE)) return;
  // 先读选区再决定收不收小窗：收小窗会碰文档选区，顺序反了会把刚划出的选区清掉。
  const selection = window.getSelection();
  const text = selection && selection.rangeCount ? selection.toString().trim() : '';
  if (text && selection.rangeCount) {
    const range = selection.getRangeAt(0).cloneRange();
    const hostOf = (node) => (node?.nodeType === 3 ? node.parentElement : node)?.closest?.('[data-review="text"]') ?? null;
    const startRow = hostOf(range.startContainer)?.closest('[data-para-id]');
    const endRow = hostOf(range.endContainer)?.closest('[data-para-id]');
    if (startRow && endRow) {
      // openComposer 会先移除旧小窗、再按这份克隆选区建新的，不会留下旧锚点配新选区。
      openComposer({ range, startId: startRow.dataset.paraId, endId: endRow.dataset.paraId });
      return;
    }
  }
  if (composer) closeComposer();
  const row = event.target.closest('[data-review="para"]');
  if (!row) return;
  const paragraphs = reviewState?.chapter?.paragraphs ?? [];
  const paraId = row.dataset.paraId;
  reviewUi.selection = event.shiftKey && reviewUi.selection
    ? orderedSelection(paragraphs, reviewUi.selection.startId, paraId) ?? { startId: paraId, endId: paraId }
    : { startId: paraId, endId: paraId };
  render();
});

document.addEventListener('scroll', () => { if (composer) placeComposer(); }, true);
window.addEventListener('resize', () => { if (composer) placeComposer(); });

document.addEventListener('pointerdown', (event) => {
  if (event.target.closest('.topbar, .bottom-bar, .paper') && event.target.closest('[data-action]') && !dock) rememberEditor();
});

function dispatchAction(name, value, data) {
  if (switching || closing) return;
  if (name === 'open-assistant') return actions[name](value);
  if (dock === 'assistant' && ['collapse-assistant', 'close-dock', 'view-artifact'].includes(name)) return actions[name](value);
  if (view === 'home' && !['new-project', 'open-project', 'close-dialog', 'update-panel', 'update-check', 'update-download', 'update-install'].includes(name)) return;
  if (name.startsWith('migration-')) {
    if (closing) return;
    if (formalJob || trialJob) { notice('请先暂停或等当前任务完成。'); return; }
    if (switching) return;
    return migrationController.handleAction(name, value, data);
  }
  const book = project();
  const decision = capabilityPolicy(name, capabilityState(book, chapter(), taskFlags(book)));
  if (!decision.allowed) {
    const hint = dock === 'context' && decision.feedback === 'context' && document.getElementById('formal-context-action-hint');
    if (hint) notice(decision.reason);
    else notice(decision.message);
    return;
  }
  if (project()?.production?.mode === trialDirectory && ['continue', 'add-chapter', 'edit-chapter', 'reorder-up', 'reorder-down', 'return-draft', 'ai-intro', 'ai-bootstrap'].includes(name)) { notice('试用档固定生成范围，不另行起稿或改每章写作安排。'); return; }
  if (trialJob && ['import', 'import-backup', 'migrate-browser', 'manual-edit', 'edit-project', 'edit-entry', 'edit-thread', 'prompt', 'restore', 'save-manuscript'].includes(name)) { notice('请先取消或等试用生成完成。'); return; }
  if (Object.hasOwn(actions, name)) return actions[name](value, data);
}

async function dispatchAssistantAction(name, value) {
  if (view === 'home' && !['open-assistant', 'collapse-assistant', 'close-dock', 'view-artifact'].includes(name)) {
    const book = homeAssistantBook;
    if (!book || book !== project() || !await openProject(book.id, normalDb)) return;
  }
  return dispatchAction(name, value);
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  if (view === 'home' && target.closest('.assistant-floating, .assistant-ball')) {
    void dispatchAssistantAction(target.dataset.action, target.dataset.value);
  } else dispatchAction(target.dataset.action, target.dataset.value, target.dataset);
});

document.addEventListener('keydown', (event) => {
  if (prepDrawer && !dialog.open && !rulesEditor.open) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePrepDrawer(); return; }
    if (event.key === 'Tab') { trapPrepDrawerFocus(event); return; }
  }
  if (event.key === 'Escape' && !dialog.open && !rulesEditor.open) {
    if (switching || view === 'home' && dock !== 'assistant') return;
    if (dock) actions['close-dock']();
    else if (directoryOpen) actions.directory();
  }
  if (event.key === 'Enter' && !event.isComposing && event.target.id === 'directory-search') {
    document.querySelector('.chapter-nav .chapter-tab')?.click();
  }
});

dialog.addEventListener('close', () => {
  if (dialog.open) return;
  delete dialog.dataset.creating;
  delete dialog.dataset.creationLayout;
  dialog.replaceChildren();
});

dialog.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-update-notes-toggle]');
  if (!toggle || dialog.dataset.update !== '1' || !updateNotes) return;
  updateNotes.expanded = !updateNotes.expanded;
  const list = dialog.querySelector('.update-notes-list');
  const shown = updateNotes.expanded ? updateNotes.items : updateNotes.items.slice(0, 1);
  list.classList.toggle('is-collapsed', !updateNotes.expanded);
  list.innerHTML = shown.map((item) => '<li><span class="update-note-text">' + escape(item) + '</span></li>').join('');
  toggle.setAttribute('aria-expanded', updateNotes.expanded ? 'true' : 'false');
  toggle.textContent = updateNotes.expanded ? '收起更新' : '查看全部更新（' + updateNotes.items.length + '）';
});

dialog.addEventListener('change', async (event) => {
  if (event.target.id === 'developer-mode') {
    const input = event.target;
    input.disabled = true;
    try {
      const result = await desktop.setDeveloperMode(input.checked);
      if (!result.ok) throw new Error(result.error);
      developerMode = result.value;
      render();
      if (dialog.open && input.isConnected) {
        await modelSettings();
        dialog.querySelector('#developer-mode').focus();
      }
    } catch (error) { input.checked = developerMode; notice(error.message); }
    finally { input.disabled = false; }
    return;
  }
  if (event.target.id === 'backup-file') await importBrowserFile(event.target);
});

app.addEventListener('change', async (event) => {
  if (event.target.closest?.('#migration-card') || event.target.id === 'migration-source-file') { migrationController.handleChange(event); return; }
  if (event.target.id === 'diagnosis-line') { void readLineDiagnosis(); return; }
  if (event.target.name?.startsWith('local-key-source')) {
    const gateway = event.target.closest('.gateway-card')?.dataset.gateway ?? 'pa';
    event.target.closest('fieldset').disabled = true;
    await configureLocalKey(event.target.value, undefined, gateway);
    if (view === 'models') app.querySelector(`.gateway-card[data-gateway="${gateway}"] [name="${event.target.name}"]:checked`)?.focus();
    return;
  }
  if (event.target.dataset.lineModel) {
    const select = event.target;
    const lineId = select.dataset.lineModel;
    select.disabled = true;
    const result = await setLineModel(lineId, select.value);
    if (result.ok) roleSettings = result.value;
    render();
    if (!result.ok) { notice(result.error); return; }
    const line = result.value.lines.find((item) => item.lineId === lineId);
    notice('已保存：' + (line ? line.label : '新模型'));
    return;
  }
  if (event.target.dataset.roleLine) {
    const select = event.target;
    const roleId = select.dataset.roleLine;
    select.disabled = true;
    const result = await setRoleLine(roleId, select.value);
    if (result.ok) roleSettings = result.value;
    render();
    if (!result.ok) { notice(result.error); return; }
    const line = result.value.lines.find((item) => item.lineId === result.value.roles.find((item) => item.id === roleId)?.line);
    notice('已保存：' + (line ? line.name : '新线路'));
    return;
  }
  if (event.target.id === 'review-provider') { void reviewOp('setProvider', { providerId: event.target.value }, '已切换修订模型'); return; }
  if (event.target.closest('#review-edit-form')) {
    syncEditDraft();
    if (event.target.id === 'review-edit-ref-chapter') {
      reviewUi.editDraft.errors = [];
      reviewUi.editDraft.refParaId = '';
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

async function configureLocalKey(action, key, gateway) {
  try {
    const result = await desktop.configure(action, key, gateway);
    modelConnection = await modelStatus();
    if (!result.ok) notice(result.error);
    else if (action === 'save') notice('密钥已加密保存。');
  } catch { notice('未能更新本机密钥设置。'); }
  if (view === 'models') render();
}

app.addEventListener('submit', (event) => {
  if (event.target.dataset.keyGateway) {
    event.preventDefault();
    const input = event.target.querySelector('input');
    const key = input.value.trim();
    input.value = '';
    event.submitter.disabled = true;
    event.target.closest('.gateway-card')?.querySelector('.model-key-options')?.setAttribute('disabled', '');
    void configureLocalKey('save', key, event.target.dataset.keyGateway);
    return;
  }
  if (event.target.id === 'review-edit-form') { event.preventDefault(); void submitAnnotationEdit(); return; }
  if (event.target.id !== 'composer') return;
  event.preventDefault();
  const text = new FormData(event.target).get('prompt').trim();
  if (text && !trialJob && !switching && !closing) {
    if (view === 'home') void dispatchAssistantAction('prompt', text);
    else assistantSend(text);
  }
});

app.addEventListener('input', (event) => {
  const element = event.target;
  if (element.id === 'review-reject-reason') { if (reviewUi.rejectDraft) reviewUi.rejectDraft.reason = element.value; return; }
  if (element.closest('#review-edit-form')) { syncEditDraft(); return; }
  if (element.id === 'assistant-input') { session().draft = element.value; return; }
  if (element.id === 'directory-search') {
    directoryQuery = element.value;
    const rail = document.querySelector('.chapter-nav');
    rail.innerHTML = directoryRows(project(), chapter(), directoryQuery);
    rail.scrollTop = 0;
    return;
  }
  if (element.id === 'draft-brief') {
    if (switching || trialJob || isFormal(project())) return;
    chapter().writingBrief = element.value;
    persist();
    updateSaveIndicator();
    const feedback = document.querySelector('.review-feedback');
    if (feedback && !reviewIsCurrent(project(), chapter())) feedback.remove();
    return;
  }
  if (switching || element.id !== 'manuscript') return;
  resizeEditor(element);
  if (event.isComposing) return;
  saveManuscript(element);
});

function updateManuscript(current, body, snapshot = '') {
  const changed = current.body !== body;
  writeBody(current, body, snapshot);
  if (changed) delete current.aiReview;
  return changed;
}

function saveManuscript(element) {
  if (switching || closing) return;
  const current = chapter();
  if (element.readOnly || !current || current.pendingDraft || trialJob) return;
  const approved = current.state === '已完成';
  const changed = updateManuscript(current, element.value);
  if (changed && approved && isFormal(project()) && current.body.trim()) current.state = '已完成';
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

async function readLineDiagnosis(check = false, lineId) {
  const select = document.getElementById('diagnosis-line');
  const body = select?.closest('.line-diagnosis')?.querySelector('.line-diagnosis-body');
  if (!body || (check && select.disabled)) return;
  if (lineId && [...select.options].some((option) => option.value === lineId)) select.value = lineId;
  const line = select.value;
  if (check) select.disabled = true;
  body.textContent = check ? '正在检查连通性…' : '正在读取诊断…';
  try {
    const result = await (check ? desktop.checkModelLine(line) : desktop.modelDiagnosis(line));
    if (!body.isConnected || line !== select.value) return;
    if (result.ok) {
      body.innerHTML = diagnosisBody(result.value);
      if (check && lineId) select.closest('.line-diagnosis')?.scrollIntoView({ block: 'nearest' });
    } else if (check) { await readLineDiagnosis(); notice(result.error); }
    else body.textContent = result.error;
  } catch { if (body.isConnected) body.textContent = '未能读取线路诊断。'; }
  finally { if (check) select.disabled = false; }
}

app.addEventListener('toggle', async (event) => {
  const node = event.target;
  if (!(node instanceof HTMLDetailsElement) || node.id !== 'change-log' || !node.open) return;
  const current = chapter();
  const body = document.getElementById('change-log-body');
  if (!current || !body || node.dataset.chapter !== current.id) return;
  const rows = await changeRows(project().id, current.id, 20);
  if (body.isConnected && node.open) body.innerHTML = changeLogBody(rows, chapter());
}, true);

app.addEventListener('compositionend', (event) => {
  if (event.target.id === 'manuscript') saveManuscript(event.target);
});

function manuscriptReadOnlyHint() {
  const book = project();
  if (book && isFormal(book)) return chapter()?.body?.trim() ? '正式档正文只读：请在写作控制台点「编辑正文」后粘贴。' : '本章还没有正文。';
  if (trialJob?.book === book) return '正文正在生成，完成后才能编辑和粘贴。';
  return '正文当前只读：请先点「手动微调」，再粘贴到正文。';
}

const pasteTextInputTypes = new Set(['text', 'search', 'url', 'tel', 'email']);
function editableTextControl(target) {
  if (!(target instanceof HTMLElement)) return null;
  if (target instanceof HTMLTextAreaElement) return target.readOnly || target.disabled ? null : target;
  if (target instanceof HTMLInputElement && pasteTextInputTypes.has(target.type) && !target.readOnly && !target.disabled) return target;
  return null;
}

app.addEventListener('contextmenu', (event) => {
  if (event.target instanceof HTMLElement && event.target.id === 'manuscript' && event.target.readOnly) notice(manuscriptReadOnlyHint());
});

// 普通文本继续走 Chromium 原生粘贴；只有带不可见格式或剪贴板仅有 HTML 时才自行清理并插入，保留选区与撤销。
window.addEventListener('paste', (event) => {
  const target = event.target;
  if (target instanceof HTMLElement && target.id === 'manuscript' && target.readOnly) {
    event.preventDefault();
    notice(manuscriptReadOnlyHint());
    return;
  }
  const control = editableTextControl(target);
  if (!control) return;
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const singleLine = control instanceof HTMLInputElement;
  const plain = clipboard.getData('text/plain');
  let raw = plain;
  if (!raw) {
    const html = clipboard.getData('text/html');
    if (!html) return;
    raw = htmlToPlainText(html);
    if (!raw) { event.preventDefault(); return; }
  }
  const clean = normalizePastedText(raw, singleLine);
  if (plain && clean === nativePlainText(plain, singleLine)) return;
  event.preventDefault();
  if (!clean) return;
  if (document.activeElement !== control) control.focus({ preventScroll: true });
  if (!document.execCommand('insertText', false, clean)) {
    const start = control.selectionStart ?? control.value.length;
    const end = control.selectionEnd ?? start;
    control.setRangeText(clean, start, end, 'end');
    control.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: clean }));
  }
});

window.addEventListener('resize', () => {
  const area = document.getElementById('manuscript');
  if (area) resizeEditor(area);
});

desktop?.onPrepareClose(async () => {
  closing = true;
  trialJob?.controller.abort();
  formalJob?.controller.abort();
  while (saving || trialJob || formalJob) { await latestSave; if ((trialJob || formalJob) && !saving) await new Promise((resolve) => setTimeout(resolve, 10)); }
  closing = saved;
  if (saved) document.body.inert = true;
  return saved;
});

// 静默检查的结果可能比页面先到：先取一次当前状态，再订阅后续变化。
if (recoveredMigrationIds.length) persist();
if (desktop?.onUpdate) desktop.onUpdate(applyUpdateState);
if (desktop?.updateStatus) {
  const current = await desktop.updateStatus().catch(() => null);
  if (current?.ok && current.value) updateState = current.value;
}
render();
void modelRoles().then((value) => {
  roleSettings = value;
  if (view === 'models' || view === 'project') render();
});
void modelStatus().then((status) => {
  modelConnection = status;
  if (view === 'models') render();
  else refreshAi(project());
});

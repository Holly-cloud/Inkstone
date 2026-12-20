import { isFormal, formalCanDraft, hasImportedChapters, importedHandoffPending, importedHandoffIssues, preparationEditLocked, preparationLockMessage } from '../project/formal-production.js';
import { currentMigrationCheck, migrationReadyFor } from '../book-migration/migration-model.mjs';
import { canApproveFormal, formalDraftStale, handoffCurrent } from '../project/formal-writing.js';

// 任务运行只锁所属作品的写入与破坏性工作区操作；窗口、导航、设置与只读浏览不受限。
const writeLocked = new Set(['edit-project','edit-entry','edit-thread','edit-chapter','add-chapter','reorder-up','reorder-down','edit-fact','add-fact','edit-character-state','edit-character-mention','manual-edit','save-manuscript','restore','snapshot','revert-change','approve-chapter','tweak-draft','return-draft','originality-ack','rewrite-chapter','technique-source-save','technique-source-delete','technique-card-save','technique-card-delete','technique-card-toggle','technique-switch','technique-extract','technique-chapter-card','technique-chapter-disable','technique-chapter-inherit']);
const workspaceLocked = new Set(['import','import-file','migrate','clear-data']);
const otherTaskRunningText = '另一作品的任务正在运行，请等它结束或先切回暂停。';
const legacy = new Set(['continue','manual-edit','save-manuscript','add-chapter','edit-chapter','reorder-up','reorder-down','ai-bootstrap','restore','review-ai','apply-plan','apply-proposal','specialist']);
const prepEditActions = new Set(['edit-project','edit-entry','edit-thread','prep-edit']);

export const formalPremiseHint = '「编辑作品」或筹备编辑入口可修改作品层与六类筹备；保存后自动应用并更新写作计划。';

function formalRefusal(name, released) {
  let message;
  switch (name) {
    case 'edit-chapter': message = '正式档每章写作安排请在「写作准备」的生成结果或详情里编辑。'; break;
    case 'add-chapter': message = '正式档章数固定；如需续写，请到「正文」的「续篇」追加章节。'; break;
    case 'reorder-up': case 'reorder-down': message = '正式档章序与每章写作安排、伏笔和交接相连，不能手动调序。请到「大纲」核对章序。'; break;
    case 'ai-bootstrap': case 'apply-plan': case 'apply-proposal': case 'specialist': message = '此入口属于自由写作，不能修改正式计划。请到「写作准备」查看准备进度，或到「正文」写作。'; break;
    case 'restore': message = '正式档版本历史只供查看。旧稿仅供阅览。'; break;
    case 'review-ai': message = '正式档不使用自由写作的审阅流程。请在「正文」查看正本。'; break;
    case 'continue': message = '请在「正文」生成本章正文。若写作准备尚未完成，请先完成准备。'; break;
    default: message = '正式档不能用自由写作的手动微调入口。请在「正文」编辑正文或发起重写。';
  }
  return message;
}

export function capabilityState(book, chapter, flags) {
  const p = book?.production, batch = p?.writingBatch;
  const importedCount = book?.chapters?.filter((item) => item.imported?.locked === true).length ?? 0;
  const importedPendingCount = book && p?.plan ? importedHandoffPending(book).length : 0;
  const importedIssuesCount = book && p?.plan ? importedHandoffIssues(book).length : 0;
  const importedBlocked = Boolean(importedCount && p?.plan && (importedPendingCount || importedIssuesCount));
  const batchSpent = Boolean(batch) && (batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit ||
    (!batch.extraction && (batch.usedCalls + 1 >= batch.callLimit || batch.chapterUsed + 1 >= batch.perChapterLimit)));
  const pendingStale = Boolean(chapter?.pendingDraft && formalDraftStale(book, chapter));
  const cursorChapter = batch && book?.chapters?.find((item) => item.id === batch.chapterIds?.[batch.cursor]);
  const editLocked = flags?.editLocked ?? preparationEditLocked(book, Boolean(flags?.activeTask));
  return {
    formal: isFormal(book), phase: p?.phase, released: Boolean(p?.plan), draftable: formalCanDraft(book), migrationReady: migrationReadyFor(book), migrationBook: Boolean(book?.migration),
    editLocked, lockMessage: preparationLockMessage, hasPlan: Boolean(p?.plan), pendingWork: Boolean(p?.pendingPlan),
    techniquesEnabled: Boolean(book?.techniques?.enabled),
    hasProduction: Boolean(p), batchState: batch?.state, batchVersionMatches: batch?.planVersion === p?.planVersion,
    hasChapter: Boolean(chapter), finalized: chapter?.state === '已完成', pending: Boolean(chapter?.pendingDraft),
    pendingStale, pendingApprovable: Boolean(chapter?.pendingDraft && !pendingStale && canApproveFormal(book, chapter)),
    legacyApprovable: Boolean(chapter?.state === '写作中' && chapter?.body?.trim() && !chapter?.pendingDraft),
    reviewPending: Boolean(cursorChapter?.pendingDraft),
    hasBody: Boolean(chapter?.body?.trim()),
    hasWritingBatch: Boolean(batch),
    resumable: ['paused', 'blocked', 'interrupted'].includes(batch?.state) && batch.cursor < batch.chapterIds.length,
    budgetSpent: batchSpent,
    generatingChapter: batch?.state === 'running' && batch.chapterIds[batch.cursor] === chapter?.id,
    appendStatus: p?.append?.status, hasAppend: Boolean(p?.append),
    hard: Boolean(chapter?.recheck?.some(row => row.hard) || currentMigrationCheck(chapter)?.hard),
    handoffCurrent: Boolean(chapter && handoffCurrent(book, chapter)),
    imported: chapter?.imported?.locked === true, importedCount, importedPendingCount, importedIssuesCount, importedBlocked,
    importedReady: !(importedCount && p?.plan && (importedPendingCount || importedIssuesCount)),
    ...flags,
  };
}

// 正文改过、事实与角色状态还没按这一版重新提取；正文提示条、写作控制台和章节目录共用这一判据。
export const handoffStale = (s) => Boolean(s.formal && s.hasBody && !s.handoffCurrent);

// Renderer capability only. Showing a control does not authorize a write.
export function capabilityPolicy(name, s, surface = 'dispatch') {
  let visible = true, enabled = true, allowed = true, message = '';
  if (legacy.has(name)) {
    if (surface === 'directory' && name === 'add-chapter') visible = !s.hasProduction;
    // 章序调整只留给自由写作的大纲页；正式档的章序与章纲、伏笔、交接相连。
    if (surface === 'outline' && name.startsWith('reorder-')) visible = !s.formal;
    if (surface === 'manuscript') visible = !s.formal;
    if (s.formal && ['library', 'threads', 'outline', 'context', 'directory'].includes(surface)) visible = false;
  }
  if (s.editLocked && prepEditActions.has(name)) {
    allowed = false; enabled = false; visible = true;
    message = s.lockMessage || preparationLockMessage;
  }
  if (s.formal && name === 'review-toggle') {
    visible = s.draftable && s.hasBody && !s.pending;
    allowed = visible;
    message = visible ? '' : '请先通过审阅本章正文。';
  }
  if (['approve-chapter', 'return-draft', 'tweak-draft'].includes(name) && s.formal) {
    const pending = Boolean(s.pending);
    if (name === 'approve-chapter') {
      visible = pending || Boolean(s.legacyApprovable);
      enabled = pending ? !s.pendingStale && s.pendingApprovable !== false : Boolean(s.legacyApprovable);
      allowed = enabled;
      if (pending && s.pendingStale) message = '候选依据已更新，需退回后重新生成。';
      else if (pending && s.pendingApprovable === false) message = '待审稿未通过硬性校验，请微调或退回重写。';
    } else if (name === 'tweak-draft') {
      visible = pending; enabled = pending && !s.pendingStale; allowed = enabled;
      if (pending && s.pendingStale) message = '候选依据已更新，请退回后重新生成。';
    } else {
      visible = pending; enabled = pending; allowed = pending;
    }
  }
  if (name === 'workspace-write') visible = s.draftable;
  if (name === 'edit-character-state' || name === 'edit-character-mention') visible = !s.stale;
  if (surface === 'dispatch' || !name.startsWith('production-')) {
    if ((s.activeTask && writeLocked.has(name)) || ((s.activeTask || s.otherTaskRunning) && workspaceLocked.has(name))) {
      allowed = false;
      if (writeLocked.has(name) && (prepEditActions.has(name) || ['edit-chapter','edit-thread'].includes(name))) enabled = false;
      message = prepEditActions.has(name) ? (s.lockMessage || preparationLockMessage) : s.otherTaskRunning && !s.activeTask ? otherTaskRunningText : '请先暂停或等当前任务完成。';
    } else if (s.formal && legacy.has(name)) {
      allowed = false;
      message = formalRefusal(name, s.released);
    }
  } else {
    const action = name.slice('production-'.length);
    const running = s.batchState === 'running';
    if (action === 'release' || action === 'append-release') { visible = false; allowed = false; enabled = false; }
    else if (['chain','run','restart','pause'].includes(action)) {
      if (action === 'pause') { visible = s.formal && s.activeTask; allowed = visible; }
      else if (action === 'restart') {
        visible = s.formal && !s.activeTask && !s.hasAppend && !s.resumable && (s.hasPlan || s.showRestart || !s.draftable);
        enabled = !s.budgetSpent || Boolean(s.hasPlan);
        allowed = s.formal && !s.closing && !s.activeTask && !s.otherTaskRunning && !s.hasAppend && !s.resumable;
        if (s.migrationReady === false && !s.activeTask && !s.otherTaskRunning) { allowed = false; message = '请先在「写作准备 → 参考旧书写新书」确认旧书结构、新书设定，再开始准备。'; }
        else if (!allowed && s.otherTaskRunning && !s.activeTask && s.formal && !s.closing) message = otherTaskRunningText;
      } else {
        visible = s.formal && !s.activeTask && s.hasBatch && !s.draftable && !s.budgetSpent;
        allowed = s.formal && !s.closing && !s.activeTask && !s.otherTaskRunning && s.hasBatch && !s.draftable && !s.budgetSpent && s.migrationReady !== false;
        if (s.migrationReady === false && !s.activeTask && !s.otherTaskRunning) message = '请先在「写作准备 → 参考旧书写新书」确认旧书结构、新书设定，再开始准备。';
        else if (!allowed && s.otherTaskRunning && !s.activeTask && s.formal && !s.closing) message = otherTaskRunningText;
      }
    } else if (action === 'import-handoff') {
      visible = s.formal && s.released && s.importedCount > 0;
      enabled = s.importedPendingCount > 0 && !s.activeTask && !s.otherTaskRunning && !s.closing;
      allowed = s.formal && s.released && !s.closing && !s.activeTask && !s.otherTaskRunning && s.importedPendingCount > 0;
      if (!allowed && s.formal && s.released && !s.activeTask && s.importedCount > 0) {
        if (s.otherTaskRunning) message = otherTaskRunningText;
        else if (s.importedPendingCount === 0 && s.importedIssuesCount > 0) message = '已导入章节的事实已提取，仍有 ' + s.importedIssuesCount + ' 项必需交接需作者核对；请修正计划或正文后再继续。';
      }
    } else if (action.startsWith('append')) {
      visible = s.released && (action === 'append' ? !s.hasAppend && s.draftable : action === 'append-cancel' ? s.hasAppend : false);
      enabled = !running && (action !== 'append' || s.draftable);
      allowed = s.formal && s.released && !s.closing && !s.activeTask && !s.otherTaskRunning && (action === 'append' ? !s.hasAppend && s.draftable : action === 'append-cancel' ? s.hasAppend : false);
      if (!allowed && s.formal && s.released && !s.closing && !s.activeTask) {
        if (s.otherTaskRunning) message = otherTaskRunningText;
        else if (action === 'append' && !s.draftable) message = '请先等写作准备的新内容应用完成，再追加章节。';
      }
    } else {
      const fresh = !running && !s.resumable;
      const done = s.finalized && !s.generatingChapter;
      const writing = s.formal && s.draftable && s.desktop && !s.closing && !s.wrongTarget && !s.otherTaskRunning && (!s.activeTask || action === 'write-pause');
      const importedMessage = '请先完成已导入前 ' + s.importedCount + ' 章的事实与交接提取并处理需核对项，再从第 ' + (s.importedCount + 1) + ' 章续写。';
      switch (action) {
        case 'write-pause': visible = running; allowed = s.activeTask && running; break;
        case 'resume': visible = !running && s.resumable; enabled = !s.budgetSpent && !s.importedBlocked && !s.handoffConflict && !s.reviewPending; allowed = s.batchState === 'paused' && s.batchVersionMatches && !s.budgetSpent && !s.importedBlocked && !s.handoffConflict && !s.reviewPending; if (!allowed && s.reviewPending) message = '请先处理当前章节的待审稿（通过审阅或退回）再继续生成。'; else if (!allowed && s.handoffConflict && s.batchState === 'paused' && !s.budgetSpent && !s.importedBlocked) message = '发现硬性交接冲突：请先查看详情并裁决，或去上一章处理后再继续。'; break;
        case 'handoff-adopt': visible = s.formal && s.released && !s.activeTask && !s.otherTaskRunning && Boolean(s.handoffConflict); enabled = Boolean(s.handoffConflict?.canAdopt); allowed = s.formal && s.released && !s.closing && !s.activeTask && !s.otherTaskRunning && Boolean(s.handoffConflict?.canAdopt); if (!allowed && s.handoffConflict && !s.handoffConflict.canAdopt) message = '当前不能采信正文实际（缺少实际值或正文原句，或来源章还有硬性重核）；请到上一章处理。'; break;
        case 'single': visible = fresh && s.hasChapter && !s.imported; enabled = s.canStart && !s.importedBlocked && !s.pending; allowed = !['paused','running'].includes(s.batchState) && !s.importedBlocked && !s.pending; break;
        case 'range': visible = fresh && s.hasChapter; enabled = !s.importedBlocked; allowed = !['paused','running'].includes(s.batchState) && !s.importedBlocked; break;
        case 'all': visible = fresh; enabled = s.canStartAny && !s.importedBlocked; allowed = !['paused','running'].includes(s.batchState) && !s.importedBlocked; break;
        case 'close': visible = !running && s.hasWritingBatch && s.batchState !== 'closed'; allowed = s.hasWritingBatch && s.batchState !== 'closed'; break;
        case 'body': visible = s.hasBody; enabled = !s.pending; allowed = s.hasBody && !s.pending; break;
        case 'rewrite': visible = s.hasBody && !s.imported; enabled = s.hasBody && !s.resumable && !s.importedBlocked && !s.pending; allowed = s.hasBody && !['paused','running'].includes(s.batchState) && !s.importedBlocked && !s.imported && !s.pending; break;
        case 'handoff': visible = s.hasBody && !s.handoffCurrent; enabled = !s.hard && !s.pending; allowed = s.hasBody && !s.hard && !s.handoffCurrent && !s.pending; break;
        default: visible = false; allowed = false;
      }
      if (!['single','range','all','resume','write-pause','close'].includes(action)) enabled = enabled && !running;
      allowed = writing && allowed;
      if (!allowed && s.importedBlocked && s.formal && s.released && ['single','range','all','rewrite','resume'].includes(action) && !message) message = importedMessage;
      if (!allowed && s.otherTaskRunning && !s.activeTask && s.formal && !s.closing && action !== 'write-pause' && !message) message = otherTaskRunningText;
      if (writing && ['adopt','adopt-all'].includes(action) && s.hasAdoptable === false) {
        allowed = false;
        message = '没有可采纳的候选。请先处理硬冲突、形态硬项或过期稿。';
      }
    }
  }
  visible = Boolean(visible);
  const clickable = visible && Boolean(enabled);
  allowed = Boolean(allowed);
  const separator = message.indexOf('。') + 1;
  return { visible, clickable, allowed, message,
    reason: separator ? message.slice(0, separator) : message, nextStep: separator ? message.slice(separator) : '',
    restriction: !allowed ? 'execution' : !clickable ? 'display' : null, mismatch: clickable !== allowed,
    feedback: !s.activeTask && s.formal && ['edit-chapter','edit-thread'].includes(name) ? 'context' : 'notice',
  };
}

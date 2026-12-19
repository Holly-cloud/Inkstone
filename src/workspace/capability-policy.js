import { isFormal, formalCanDraft, hasImportedChapters, importedHandoffPending, importedHandoffIssues } from '../project/formal-production.js';
import { currentMigrationCheck, migrationReadyFor } from '../book-migration/migration-model.mjs';

// 任务运行只锁所属作品的写入与破坏性工作区操作；窗口、导航、设置与只读浏览不受限。
const writeLocked = new Set(['edit-project','edit-entry','edit-thread','edit-chapter','add-chapter','reorder-up','reorder-down','edit-fact','add-fact','edit-character-state','edit-character-mention','manual-edit','save-manuscript','restore','snapshot','revert-change','approve-chapter','tweak-draft','return-draft','originality-ack','rewrite-chapter','technique-source-save','technique-source-delete','technique-card-save','technique-card-delete','technique-card-toggle','technique-switch','technique-extract','technique-chapter-card','technique-chapter-disable','technique-chapter-inherit']);
const workspaceLocked = new Set(['import','import-file','migrate','clear-data']);
const otherTaskRunningText = '另一作品的任务正在运行，请等它结束或先切回暂停。';
const legacy = new Set(['continue','manual-edit','save-manuscript','add-chapter','edit-chapter','reorder-up','reorder-down','ai-bootstrap','restore','approve-chapter','tweak-draft','review-ai','apply-plan','apply-proposal','specialist','edit-thread']);

export const formalPremiseHint = '「编辑作品」可修改故事主线与结局；修改不会直接改动已定稿的写作计划。';

function formalRefusal(name, released) {
  let message;
  switch (name) {
    case 'edit-thread': message = (released ? '伏笔的埋设和回收已随写作计划定稿，只能查看。' : '伏笔由正式准备生成，不能手动添加或编辑。') + formalPremiseHint; break;
    case 'edit-chapter': message = (released ? '每章写作安排已随写作计划定稿，不能单独修改。' : '正式档每章写作安排由准备生成，不能单独修改。') + formalPremiseHint; break;
    case 'add-chapter': message = released ? '正式档不能直接插章。如需续写，请到「正文」的「续篇」使用「追加章节」，再定稿并使用新的写作计划。' : '准备期间章节数按建项规格固定，定稿后可在「正文」追加。'; break;
    case 'reorder-up': case 'reorder-down': message = '正式档章序与每章写作安排、伏笔和交接相连，不能手动调序。请到「大纲」核对章序。'; break;
    case 'ai-bootstrap': case 'apply-plan': case 'apply-proposal': case 'specialist': message = '此入口属于自由写作，不能修改正式计划。请到「写作准备」查看准备进度，或到「正文」写作。'; break;
    case 'restore': message = '正式档版本历史只供查看。旧稿仅供阅览。'; break;
    case 'review-ai': message = '正式档不使用自由写作的审阅流程。请在「正文」查看正本。'; break;
    case 'continue': message = '请在「正文」生成本章正文。若写作计划尚未定稿，请先完成准备。'; break;
    case 'approve-chapter': message = '正文生成后由作者定稿。'; break;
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
  return {
    formal: isFormal(book), phase: p?.phase, released: Boolean(p?.plan), draftable: formalCanDraft(book), migrationReady: migrationReadyFor(book), migrationBook: Boolean(book?.migration),
    techniquesEnabled: Boolean(book?.techniques?.enabled),
    hasProduction: Boolean(p), batchState: batch?.state, batchVersionMatches: batch?.planVersion === p?.planVersion,
    hasChapter: Boolean(chapter), finalized: chapter?.state === '已完成', pending: Boolean(chapter?.pendingDraft),
    hasBody: Boolean(chapter?.body?.trim()),
    hasWritingBatch: Boolean(batch),
    resumable: ['paused', 'blocked', 'interrupted'].includes(batch?.state) && batch.cursor < batch.chapterIds.length,
    budgetSpent: batchSpent,
    generatingChapter: batch?.state === 'running' && batch.chapterIds[batch.cursor] === chapter?.id,
    appendStatus: p?.append?.status, hasAppend: Boolean(p?.append),
    hard: Boolean(chapter?.recheck?.some(row => row.hard) || currentMigrationCheck(chapter)?.hard),
    handoffCurrent: Boolean(chapter && chapter.confirmedHandoff?.revision === chapter.version),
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
  if (s.formal && name === 'review-toggle') {
    visible = s.draftable && s.hasBody && !s.finalized;
    allowed = visible;
    message = visible ? '' : '请先生成或重开本章正文。';
  }
  if (name === 'workspace-write') visible = s.draftable;
  if (name === 'edit-character-state' || name === 'edit-character-mention') visible = !s.stale;
  if (surface === 'dispatch' || !name.startsWith('production-')) {
    if ((s.activeTask && writeLocked.has(name)) || ((s.activeTask || s.otherTaskRunning) && workspaceLocked.has(name))) {
      allowed = false;
      if (name === 'edit-entry') enabled = false;
      message = s.otherTaskRunning && !s.activeTask ? otherTaskRunningText : '请先暂停或等准备批次完成。';
    } else if (s.formal && legacy.has(name)) {
      allowed = false;
      message = formalRefusal(name, s.released);
    }
  } else {
    const action = name.slice('production-'.length);
    const running = s.batchState === 'running';
    if (['chain','run','restart','release','pause'].includes(action)) {
      visible = s.formal && !['ready','writing'].includes(s.phase) && (action === 'pause' ? s.activeTask : !s.activeTask && (action === 'release' || (action === 'restart' ? s.showRestart : s.hasBatch && !s.budgetSpent)));
      enabled = action !== 'release' || !s.errors?.length;
      allowed = s.formal && !s.closing && (action === 'pause' ? s.activeTask : !s.activeTask && !s.otherTaskRunning && (action === 'release' ? enabled : (action === 'restart' ? !s.hasAppend && !s.resumable : !s.draftable && s.hasBatch) && !s.budgetSpent)) && (s.migrationReady !== false || ['pause', 'release'].includes(action));
      if (s.migrationReady === false && !['pause', 'release'].includes(action) && !s.activeTask && !s.otherTaskRunning) message = '请先在「写作准备 → 参考旧书写新书」确认旧书结构、新书设定，再开始准备。';
      else if (action === 'release' && s.errors?.length && s.formal && !s.closing && !s.activeTask && !s.otherTaskRunning) message = s.errors.join('；');
      else if (!allowed && s.otherTaskRunning && !s.activeTask && s.formal && !s.closing) message = otherTaskRunningText;
    } else if (action === 'import-handoff') {
      visible = s.formal && s.released && s.importedCount > 0;
      enabled = s.importedPendingCount > 0 && !s.activeTask && !s.otherTaskRunning && !s.closing;
      allowed = s.formal && s.released && !s.closing && !s.activeTask && !s.otherTaskRunning && s.importedPendingCount > 0;
      if (!allowed && s.formal && s.released && !s.activeTask && s.importedCount > 0) {
        if (s.otherTaskRunning) message = otherTaskRunningText;
        else if (s.importedPendingCount === 0 && s.importedIssuesCount > 0) message = '已导入章节的事实已提取，仍有 ' + s.importedIssuesCount + ' 项必需交接需作者核对；请修正计划或正文后再继续。';
      }
    } else if (action.startsWith('append')) {
      visible = s.released && (action === 'append' ? !s.hasAppend : action === 'append-release' ? s.appendStatus === 'review' : s.hasAppend);
      enabled = !running && (action !== 'append-release' || !s.errors?.length);
      allowed = s.formal && s.released && !s.closing && !s.activeTask && !s.otherTaskRunning && (action !== 'append-release' || !s.errors?.length);
      if (!allowed && s.formal && s.released && !s.closing && !s.activeTask) {
        if (s.otherTaskRunning) message = otherTaskRunningText;
        else if (action === 'append-release' && s.errors?.length) message = s.errors.join('；');
      }
    } else {
      const fresh = !running && !s.resumable;
      const done = s.finalized && !s.generatingChapter;
      const writing = s.formal && s.draftable && s.desktop && !s.closing && !s.wrongTarget && !s.otherTaskRunning && (!s.activeTask || action === 'write-pause');
      const importedMessage = '请先完成已导入前 ' + s.importedCount + ' 章的事实与交接提取并处理需核对项，再从第 ' + (s.importedCount + 1) + ' 章续写。';
      switch (action) {
        case 'write-pause': visible = running; allowed = s.activeTask && running; break;
        case 'resume': visible = !running && s.resumable; enabled = !s.budgetSpent && !s.importedBlocked && !s.handoffConflict; allowed = s.batchState === 'paused' && s.batchVersionMatches && !s.budgetSpent && !s.importedBlocked && !s.handoffConflict; if (!allowed && s.handoffConflict && s.batchState === 'paused' && !s.budgetSpent && !s.importedBlocked) message = '发现硬性交接冲突：请先查看详情并裁决，或去上一章处理后再继续。'; break;
        case 'handoff-adopt': visible = s.formal && s.released && !s.activeTask && !s.otherTaskRunning && Boolean(s.handoffConflict); enabled = Boolean(s.handoffConflict?.canAdopt); allowed = s.formal && s.released && !s.closing && !s.activeTask && !s.otherTaskRunning && Boolean(s.handoffConflict?.canAdopt); if (!allowed && s.handoffConflict && !s.handoffConflict.canAdopt) message = '当前不能采信正文实际（缺少实际值或正文原句，或来源章还有硬性重核）；请到上一章处理。'; break;
        case 'single': visible = fresh && s.hasChapter && !s.imported; enabled = s.canStart && !s.importedBlocked; allowed = !['paused','running'].includes(s.batchState) && !s.importedBlocked; break;
        case 'range': visible = fresh && s.hasChapter; enabled = !s.importedBlocked; allowed = !['paused','running'].includes(s.batchState) && !s.importedBlocked; break;
        case 'all': visible = fresh; enabled = s.canStartAny && !s.importedBlocked; allowed = !['paused','running'].includes(s.batchState) && !s.importedBlocked; break;
        case 'close': visible = !running && s.hasWritingBatch && s.batchState !== 'closed'; allowed = s.hasWritingBatch && s.batchState !== 'closed'; break;
        case 'body': visible = !done && s.hasBody; allowed = !s.finalized; break;
        case 'finalize': visible = !done && !s.formalPending && s.hasBody; enabled = !s.hard; allowed = !s.finalized && !s.pending && s.hasBody; break;
        case 'rewrite': visible = !done && s.hasBody && !s.imported; enabled = !s.resumable && !s.importedBlocked; allowed = !['paused','running'].includes(s.batchState) && !s.importedBlocked && !s.imported; break;
        case 'reopen': visible = done; allowed = s.finalized; break;
        case 'handoff': visible = s.hasBody && !s.handoffCurrent; enabled = !s.hard; allowed = s.hasBody && !s.hard && !s.handoffCurrent; break;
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

import { isFormal, formalCanDraft } from '../project/formal-production.js';

const busyBypass = new Set(['preparation-details','production-pause','production-write-pause','production-status','production-check','close-dialog']);
const legacy = new Set(['continue','manual-edit','save-manuscript','add-chapter','edit-chapter','reorder-up','reorder-down','ai-bootstrap','restore','approve-chapter','tweak-draft','review-toggle','review-ai','review-accept','review-undo','apply-plan','apply-proposal','specialist','edit-entry','edit-thread']);

export const formalPremiseHint = '作者能填写的筹备素材只有「编辑作品」中的故事主线与结局；修改不会直接改动已发布的计划。';

function formalRefusal(name, released) {
  let message;
  switch (name) {
    case 'edit-entry': message = (released ? '故事资料已随计划发布，只供查看。' : '故事资料由正式筹备生成，手填条目不会纳入筹备。') + formalPremiseHint; break;
    case 'edit-thread': message = (released ? '伏笔的埋设和回收已随计划发布，只供查看。' : '伏笔由正式筹备安排，不能手动添加或编辑。') + formalPremiseHint; break;
    case 'edit-chapter': message = (released ? '章纲已随计划发布，不能单独修改。' : '正式档章纲由筹备生成，不能单独修改。') + formalPremiseHint; break;
    case 'add-chapter': message = released ? '正式档不能直接插章。如需续写，请到「章节」的正文生产进度使用「追加章节」，再发布新计划版。' : '筹备期间章节数按建项规格固定，放行后可在「章节」追加。'; break;
    case 'reorder-up': case 'reorder-down': message = '正式档章序与章纲、伏笔和交接相连，不能手动调序。请到「大纲」核对章序。'; break;
    case 'ai-bootstrap': case 'apply-plan': case 'apply-proposal': case 'specialist': message = '此入口属于自由写作，不能修改正式计划。请在写作台查看正式筹备或正文流程。'; break;
    case 'restore': message = '正式档版本历史只供查看。若需撤回本次采纳，请在「正式正文」查看可用的回退操作。'; break;
    case 'review-toggle': case 'review-ai': case 'review-accept': case 'review-undo': message = '正式档不使用自由写作的审阅流程。请在「正式正文」核对全文候选及检查结果。'; break;
    case 'continue': message = '请在「正式正文」生成本章候选。若正式计划尚未放行，请先完成筹备。'; break;
    case 'approve-chapter': message = '正式档的采纳与定稿分两步。请在「正式正文」核对并采纳候选，再按定稿要求操作。'; break;
    default: message = '正式档不能用自由写作的手动微调入口。请在「正式正文」发起重写，核对候选后再决定是否采纳。';
  }
  return message;
}

export function capabilityState(book, chapter, flags) {
  const p = book?.production, batch = p?.writingBatch;
  return {
    formal: isFormal(book), phase: p?.phase, released: Boolean(p?.plan), draftable: formalCanDraft(book),
    hasProduction: Boolean(p), batchState: batch?.state, batchVersionMatches: batch?.planVersion === p?.planVersion,
    hasChapter: Boolean(chapter), finalized: chapter?.state === '已完成', pending: Boolean(chapter?.pendingDraft),
    formalPending: chapter?.pendingDraft?.contextVersion === 4, hasBody: Boolean(chapter?.body?.trim()),
    snapshot: Boolean(chapter?.adoption?.snapshotId), hasWritingBatch: Boolean(batch),
    resumable: ['paused', 'blocked', 'interrupted'].includes(batch?.state) && batch.cursor < batch.chapterIds.length,
    generatingChapter: batch?.state === 'running' && batch.chapterIds[batch.cursor] === chapter?.id,
    appendStatus: p?.append?.status, hasAppend: Boolean(p?.append),
    hard: Boolean(chapter?.recheck?.some(row => row.hard)),
    reviewCurrent: Boolean(chapter && chapter.handoffReview?.revision === chapter.version),
    handoffCurrent: Boolean(chapter && chapter.confirmedHandoff?.revision === chapter.version),
    ...flags,
  };
}

// Renderer capability only. Showing a control does not authorize a write.
export function capabilityPolicy(name, s, surface = 'dispatch') {
  let visible = true, enabled = true, allowed = true, message = '';
  if (legacy.has(name)) {
    if (surface === 'directory' && name === 'add-chapter') visible = !s.hasProduction;
    if (surface === 'outline' && name.startsWith('reorder-')) visible = false;
    if (surface === 'manuscript') visible = !s.formal;
    if (s.formal && ['library', 'threads', 'chapters', 'outline', 'context', 'directory'].includes(surface)) visible = false;
  }
  if (name === 'workspace-write') visible = s.draftable;
  if (name === 'edit-character-state' || name === 'edit-character-mention') visible = !s.stale;
  if (surface === 'dispatch' || !name.startsWith('production-')) {
    if (s.activeTask && !busyBypass.has(name)) {
      allowed = false;
      message = '请先暂停或等准备批次完成。';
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
      allowed = s.formal && !s.closing && (action === 'pause' ? s.activeTask : !s.activeTask && (action === 'release' ? enabled : s.phase !== 'ready' && (action === 'restart' || s.hasBatch) && !s.budgetSpent));
      if (action === 'release' && s.errors?.length && s.formal && !s.closing && !s.activeTask) message = s.errors.join('；');
    } else if (action.startsWith('append')) {
      visible = s.released && (action === 'append' ? !s.hasAppend : action === 'append-release' ? s.appendStatus === 'review' : s.hasAppend);
      enabled = !running && (action !== 'append-release' || !s.errors?.length);
      allowed = s.formal && s.released && !s.closing && !s.activeTask && (action !== 'append-release' || !s.errors?.length);
      if (!allowed && s.formal && s.released && !s.closing && !s.activeTask && action === 'append-release' && s.errors?.length) message = s.errors.join('；');
    } else {
      const fresh = !running && !s.resumable;
      const done = s.finalized && !s.generatingChapter;
      const writing = s.formal && s.draftable && s.desktop && !s.closing && !s.wrongTarget && (!s.activeTask || action === 'write-pause');
      switch (action) {
        case 'write-pause': visible = running; allowed = s.activeTask && running; break;
        case 'resume': visible = !running && s.resumable; allowed = s.batchState === 'paused' && s.batchVersionMatches; break;
        case 'single': visible = fresh && s.hasChapter; enabled = s.canStart; allowed = !['paused','running'].includes(s.batchState); break;
        case 'range': visible = fresh && s.hasChapter; allowed = !['paused','running'].includes(s.batchState); break;
        case 'all': visible = fresh; enabled = s.canStartAny; allowed = !['paused','running'].includes(s.batchState); break;
        case 'adopt-all': visible = !running && s.hasBatchCandidates; break;
        case 'close': visible = !running && s.hasWritingBatch && s.batchState !== 'closed'; allowed = s.hasWritingBatch && s.batchState !== 'closed'; break;
        case 'edit': visible = !done && s.formalPending; allowed = !s.finalized && s.formalPending; break;
        case 'adopt': visible = !done && s.formalPending; enabled = !s.hard && !s.draftPlaceholder; break;
        case 'body': visible = !done && !s.formalPending && s.hasBody; allowed = !s.finalized && !s.pending; break;
        case 'finalize': visible = !done && !s.formalPending && s.hasBody; enabled = !s.hard; allowed = !s.finalized && !s.pending && s.hasBody; break;
        case 'rewrite': visible = !done && (s.formalPending || s.hasBody); enabled = !s.resumable; allowed = !['paused','running'].includes(s.batchState); break;
        case 'rollback': visible = !done && s.snapshot; allowed = !s.finalized && !s.pending; break;
        case 'reopen': visible = done; allowed = s.finalized; break;
        case 'handoff': visible = done && !s.reviewCurrent && !s.handoffCurrent; enabled = !s.hard; allowed = s.finalized && !s.hard && !s.reviewCurrent && !s.handoffCurrent; break;
        case 'confirm-handoff': visible = done && s.reviewCurrent; enabled = !s.hard && !s.handoffPlaceholder; allowed = s.finalized && s.reviewCurrent; break;
        default: visible = false; allowed = false;
      }
      if (!['single','range','all','resume','write-pause','adopt-all','close'].includes(action)) enabled = enabled && !running;
      allowed = writing && allowed;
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

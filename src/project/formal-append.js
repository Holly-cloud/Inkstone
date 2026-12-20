import { failureError } from '../model-access/failures.js';
import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { id, makeChapter } from '../chapters/chapter-model.js';
import { buildPlannedHandoffs, formalApprovalFingerprint, refreshWritingChecks } from './formal-writing.js';
import { formalCopyErrors } from './formal-copy.js';
import { formalBasis, mergePlanThreads, validatePlanStructure } from './formal-production.js';
import { libraryEdits, withLibraryEdits } from '../story-library/formal-library.js';

const filled = value => typeof value === 'string' && !!value.trim();
const list = value => Array.isArray(value) ? value : [];
const canonical = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ');

// 开放伏笔：尚未实际回收（actualId 为空）的线索仍可被续篇计划承接。
export const appendOpenThreads = book => book.threads.filter(thread => thread.status !== '已回收');

const tailOf = book => book.chapters.at(-1);
const tailReady = tail => Boolean(tail) && tail.state === '已完成' && !tail.pendingDraft && !tail.recheck?.some(row => row.hard);

export function appendBaseline(book, purpose = '') {
  const tail = tailOf(book);
  if (!tailReady(tail)) throw new Error('尾章尚未通过审阅或存在硬冲突，请先处理后再追加。');
  const open = appendOpenThreads(book);
  return {
    summary: tail.body.slice(-600),
    relativeTime: tail.planMeta?.relativeTime ?? null,
    activeFactIds: (book.facts ?? []).filter(fact => fact.chapterId === tail.id).map(fact => fact.id),
    openThreadIds: open.map(thread => thread.id),
    carryDecisions: open.map(thread => ({ threadId: thread.id, intent: thread.closureIntent ?? 'carry' })),
    purpose: String(purpose ?? '').trim().slice(0, 2000),
  };
}

export function beginAppend(book, count, purpose = '') {
  const p = book.production;
  if (!p?.plan || !['ready', 'writing'].includes(p.phase)) throw new Error('请先完成写作准备并应用写作计划。');
  if (p.append) throw new Error('已有尚未应用的追加计划，请先完成或取消。');
  if (!Number.isSafeInteger(count) || count < 1 || count > 80) throw new Error('追加章数需为 1–80。');
  const baseline = appendBaseline(book, purpose);
  const tail = tailOf(book);
  const start = book.chapters.length;
  const chapters = Array.from({ length: count }, (_, index) => ({ ...makeChapter('第 ' + (start + index + 1) + ' 章'), goal: p.defaultGoal }));
  book.chapters.push(...chapters);
  p.targetCount = book.chapters.length;
  p.append = {
    id: id(), kind: 'append', baseTailId: tail.id, baseTailVersion: tail.version, basePlanVersion: p.planVersion,
    requestedCount: count, baseline, baselineConfirmedAt: new Date().toISOString(), status: 'draft', basis: formalBasis(book),
    chapterIds: chapters.map(chapter => chapter.id), outlines: [], volumes: [], segments: [],
  };
  return p.append;
}

export function nextAppendBatch(book) {
  const append = book.production?.append;
  if (!append || append.status !== 'draft') return null;
  // 续篇段挂在卷下：原计划分了卷，就先给追加章定卷，再出段，段不会落到卷外。
  if (append.requestedCount >= 20) {
    if (book.production.plan.volumes?.length && !append.volumes?.length) return { kind: 'volumes' };
    if (!append.segments.length) return { kind: 'segments' };
  }
  const start = append.outlines.length;
  return start < append.requestedCount ? { kind: 'outlines', start, end: Math.min(start + 5, append.requestedCount) } : null;
}

export function appendInput(book, batch) {
  const p = book.production, append = p.append, plan = p.plan;
  const edits = libraryEdits(book);
  const whole = ['volumes', 'segments'].includes(batch.kind);
  const offset = whole ? 0 : batch.start;
  const start = plan.outlines.length + offset;
  const chapters = whole ? append.chapterIds : append.chapterIds.slice(batch.start, batch.end);
  return {
    kind: batch.kind, continuation: true, title: book.title, genre: book.genre, intent: append.baseline.purpose || book.premise || '', goal: p.defaultGoal,
    count: whole ? append.requestedCount : p.targetCount, start,
    end: start + (whole ? append.requestedCount : batch.end - batch.start),
    chapters, allChapters: [...plan.outlines.map(outline => outline.id), ...append.chapterIds],
    chapterNames: Object.fromEntries(book.chapters.map(c => [c.id, c.title])), errors: p.attempt?.errors,
    world: withLibraryEdits(plan.world, edits), ...(edits && { worldIncludesLibraryEdits: true }), ...(edits && batch.kind === 'outlines' && { allowedIds: {
      people: plan.world.entries.filter(row => row.group === '人物').map(row => row.id),
      places: plan.world.entries.filter(row => row.group === '世界观').map(row => row.id),
      segments: [...plan.segments, ...append.segments].map(row => row.id), threads: plan.timeline.threads.map(row => row.id),
    } }), timeline: plan.timeline, volumes: [...(plan.volumes ?? []), ...(append.volumes ?? [])], segments: [...plan.segments, ...append.segments],
  };
}

const withinAppend = (book, append, chapterId) => {
  const at = book.chapters.findIndex(chapter => chapter.id === chapterId);
  return at >= book.chapters.length - append.requestedCount;
};

export function stageAppendBatch(book, batch, result) {
  const p = book.production, append = p.append;
  if (!append || append.status !== 'draft') throw failureError('stale', '追加候选已结束。');
  if (!Array.isArray(result)) throw failureError('structure', '模型没有返回完整批次。');
  const copyErrors = formalCopyErrors({ [batch.kind]: result });
  if (copyErrors.length) throw failureError('semantic', copyErrors.join('；'));
  if (batch.kind === 'volumes') {
    if (!result.length) throw failureError('structure', '模型没有返回完整续篇卷。');
    append.volumes = result.map(volume => ({ ...volume, id: id() }));
  } else if (batch.kind === 'segments') {
    const expected = Math.max(1, Math.floor(append.requestedCount / 20));
    if (result.length !== expected) throw failureError('structure', '模型没有返回完整续篇段。');
    const previous = p.plan.segments.at(-1);
    append.segments = result.map((segment, index) => ({
      ...segment, id: id(),
      entryState: index === 0 ? (previous?.exitState ?? segment.entryState) : result[index - 1].exitState,
      setupIds: list(segment.setupIds).filter(key => withinAppend(book, append, book.threads.find(thread => thread.id === key)?.setupId)),
      payoffIds: list(segment.payoffIds).filter(key => withinAppend(book, append, book.threads.find(thread => thread.id === key)?.payoffId)),
    }));
  } else {
    if (result.length !== batch.end - batch.start) throw failureError('structure', '模型没有返回完整批次。');
    append.outlines.push(...result.map((outline, index) => ({ ...outline, id: append.chapterIds[batch.start + index] })));
  }
  if (!nextAppendBatch(book)) append.status = 'review';
  return append;
}

export function validateAppendPlan(book) {
  const p = book.production, append = p?.append;
  if (!append) return ['尚未生成追加候选。'];
  if (blockPlaceholder(placeholderPlan(append))) return [placeholderNotice + '；请取消追加后重新生成。'];
  const errors = new Set(formalCopyErrors(append));
  const fail = (ok, message) => { if (!ok) errors.add(message); };
  const tail = book.chapters.find(chapter => chapter.id === append.baseTailId);
  fail(append.basePlanVersion === p.planVersion, '追加基线计划版本已变化，请重新计算基线。');
  fail(Boolean(tail) && tail.state === '已完成' && tail.version === append.baseTailVersion && !tail.recheck?.some(row => row.hard), '尾章版本已变化或未通过审阅，基线失效，请重新计算。');
  fail(append.outlines.length === append.requestedCount && append.chapterIds.length === append.requestedCount && append.outlines.every((outline, index) => outline?.id === append.chapterIds[index]), '追加章数与每章写作安排不匹配。');
  fail(append.chapterIds.every(chapterId => {
    const chapter = book.chapters.find(item => item.id === chapterId);
    return chapter && chapter.state === '已规划' && !chapter.body.trim() && !chapter.pendingDraft && !chapter.history.length && !chapter.adoption;
  }), '追加章节已被改动，请取消后重新开始。');
  const merged = { ...p.plan, kind: 'append', outlines: [...p.plan.outlines, ...append.outlines], segments: [...p.plan.segments, ...append.segments], volumes: [...(p.plan.volumes ?? []), ...(append.volumes ?? [])] };
  validatePlanStructure(book, merged, book.chapters.map(chapter => chapter.id), errors);
  const oldCount = p.plan.outlines.length;
  const textOf = outline => [outline.beat, outline.mustDeliver, outline.hold, outline.writingBrief, ...list(outline.actions).map(action => action.action + action.cause)].join(' ');
  for (const thread of book.threads.filter(item => item.status === '已回收')) {
    for (const outline of append.outlines) {
      if (list(outline.threadIds).includes(thread.id) || canonical(textOf(outline)).includes(canonical(thread.secret))) {
        fail(false, '已关闭伏笔「' + thread.title + '」不能在续篇中重新作为未揭晓计划。');
        break;
      }
    }
  }
  for (const thread of book.threads) {
    const payoff = book.chapters.findIndex(chapter => chapter.id === thread.payoffId);
    if (payoff < oldCount) continue;
    for (const [index, outline] of append.outlines.entries()) {
      if (oldCount + index >= payoff) continue;
      if (canonical(textOf(outline)).includes(canonical(thread.secret))) { fail(false, '伏笔「' + thread.title + '」不得早于回收章揭示。'); break; }
    }
  }
  return [...errors];
}

export function releaseAppendPlan(book, fingerprint) {
  const p = book.production, append = p.append;
  if (!append || JSON.stringify(append) !== fingerprint) throw new Error('追加候选已变化，请重新检查。');
  const errors = validateAppendPlan(book);
  if (errors.length) throw new Error(errors.join('；'));
  const planVersion = ++p.planVersion;
  const previous = p.plan;
  (p.previousPlans ??= []).push(previous);
  const plan = {
    ...previous, planVersion, kind: 'append', status: 'confirmed', confirmedAt: new Date().toISOString(),
    outlines: [...previous.outlines, ...append.outlines],
    segments: [...previous.segments, ...append.segments],
    ...(append.volumes?.length ? { volumes: [...(previous.volumes ?? []), ...append.volumes] } : {}),
    timeline: { events: [...previous.timeline.events, ...list(append.timeline?.events)], threads: [...previous.timeline.threads, ...list(append.timeline?.threads)] },
  };
  plan.handoffs = buildPlannedHandoffs(book, plan);
  book.threads = mergePlanThreads(book, plan.timeline.threads);
  for (const [index, chapterId] of append.chapterIds.entries()) {
    const chapter = book.chapters.find(item => item.id === chapterId);
    const { title, beat, povId, referenceIds, writingBrief, segmentId, day, placeId, threadIds, mustDeliver, hold, actions } = append.outlines[index];
    Object.assign(chapter, { title, beat, povId, referenceIds, writingBrief, ...(segmentId ? { segmentId } : {}), planVersion, planMeta: { relativeTime: day, placeId, threadIds, mustDeliver, hold, actions } });
  }
  // 版本投影：应用新计划版后，全书章节都以当前计划版为基准；旧正文与确认交接不自动重写。
  for (const chapter of book.chapters) chapter.planVersion = planVersion;
  p.plan = plan;
  p.append = null;
  // 无关章节的待审稿只跟随计划版本；受影响章节的指纹变化后仍按过期处理。
  for (const chapter of book.chapters) {
    const draft = chapter.pendingDraft;
    if (!draft) continue;
    let fp = '';
    try { fp = formalApprovalFingerprint(book, chapter); } catch { fp = ''; }
    if (fp && fp === draft.inputFingerprint) draft.planVersion = planVersion;
  }
  if (p.writingBatch?.state === 'paused' && p.writingBatch.planVersion !== planVersion) {
    p.writingBatch.state = 'closed';
    p.writingBatch.parts = [];
    p.writingBatch.reason = '写作计划已更新，原正文批次已失效，请重新发起生成。';
    for (const key of ['attempt', 'extraction', 'repair', 'chapterFingerprint', 'failureCode', 'authorDetail', 'conflict', 'transportHint', 'diagnostic']) delete p.writingBatch[key];
  }
  refreshWritingChecks(book);
  return planVersion;
}

export function cancelAppend(book) {
  const p = book.production, append = p?.append;
  if (!append) return false;
  const removable = new Set(append.chapterIds);
  if (book.chapters.some(chapter => removable.has(chapter.id) && (chapter.body.trim() || chapter.pendingDraft || chapter.history.length || chapter.adoption))) throw new Error('追加章节已有正文或候选，不能直接取消。');
  book.chapters = book.chapters.filter(chapter => !removable.has(chapter.id));
  p.targetCount = book.chapters.length;
  p.append = null;
  return true;
}

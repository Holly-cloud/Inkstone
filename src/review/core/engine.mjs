// 工作台状态机：所有会改正文的操作都从这里走，渲染层只调用、不直接改状态。
import { WorkbenchError } from './errors.mjs';
import { nextId, paraLabel } from './ids.mjs';
import { splitParagraphs, splitSentences, detectTitle, dropFirstNonEmptyLine, truncate } from './text.mjs';
import {
  ANNOTATION_TYPES, TYPE_LABELS, SEVERITIES, SEVERITY_LABELS, STATUSES, STATUS_LABELS,
  ACTIVE_STATUSES, resolveAnchor, computeFingerprints, anchorCheck, validateAnnotationDraft, validateAnnotationFields
} from './annotation.mjs';
import { buildRevisionInput } from './revision-input.mjs';
import { getProvider, listProviders, hasProvider } from './provider.mjs';
import { validateProposalOutput } from './proposal.mjs';
import { diffText } from './diff.mjs';

export const STATE_VERSION = 1;

export function createEmptyState() {
  return {
    version: STATE_VERSION,
    counters: {},
    chapters: [],
    currentChapterId: null,
    annotations: [],
    proposals: [],
    revisions: [],
    snapshots: [],
    settings: { provider: 'fake' }
  };
}

export function normalizeState(raw) {
  const base = createEmptyState();
  if (!raw || typeof raw !== 'object') return base;
  const state = { ...base, ...raw };
  state.counters = { ...base.counters, ...(raw.counters ?? {}) };
  state.settings = { ...base.settings, ...(raw.settings ?? {}) };
  for (const key of ['chapters', 'annotations', 'proposals', 'revisions', 'snapshots']) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  if (!state.chapters.some((c) => c.id === state.currentChapterId)) {
    state.currentChapterId = state.chapters[0]?.id ?? null;
  }
  if (!hasProvider(state.settings.provider)) state.settings.provider = 'fake';
  return state;
}

/** 提案的对外状态：由改动项决策推导。 */
export function proposalStatus(prop) {
  if (!prop.changes.length) return 'blocked';
  const pending = prop.changes.some((c) => c.decision === 'pending');
  if (pending) return prop.invalidated ? 'invalidated' : 'pending';
  if (prop.changes.every((c) => c.decision === 'accepted')) return 'accepted';
  if (prop.changes.every((c) => c.decision === 'rejected')) return 'rejected';
  return 'mixed';
}

function buildInputView(input) {
  if (!input) return null;
  const finalized = new Set(input.finalizedBoundary.finalizedParaIds);
  return {
    targetIds: input.target.map((p) => p.id),
    target: input.target.map((p) => ({ id: p.id, text: truncate(p.text, 60) })),
    contextBefore: input.context.before.map((p) => ({ id: p.id, text: truncate(p.text, 40) })),
    contextAfter: input.context.after.map((p) => ({ id: p.id, text: truncate(p.text, 40) })),
    referencedExcerpt: input.referencedExcerpt
      ? {
          chapterTitle: input.referencedExcerpt.chapterTitle,
          paraId: input.referencedExcerpt.paraId,
          text: input.referencedExcerpt.text ? truncate(input.referencedExcerpt.text, 80) : null,
          missing: Boolean(input.referencedExcerpt.missing)
        }
      : null,
    settingText: input.settingText,
    chapterContract: input.chapterContract,
    characterCards: input.characterCards,
    finalizedBoundary: {
      finalizedCount: input.finalizedBoundary.finalizedParaIds.length,
      draftCount: input.finalizedBoundary.draftParaIds.length,
      targetFinalized: input.target.some((p) => finalized.has(p.id))
    },
    history: input.history.map((h) => ({
      proposalId: h.proposalId,
      createdAt: h.createdAt,
      changes: h.changes.map((c) => ({
        paraId: c.paraId,
        kind: c.kind,
        decision: c.decision,
        rejectReason: c.rejectReason
      }))
    }))
  };
}

export class Engine {
  constructor(state) {
    this.state = normalizeState(state);
  }

  now() {
    return new Date().toISOString();
  }

  // ───────── 内部工具 ─────────

  _requireChapter(id) {
    const chapter = this.state.chapters.find((c) => c.id === id);
    if (!chapter) throw new WorkbenchError('CHAPTER_NOT_FOUND', '章节不存在');
    return chapter;
  }

  _requireParagraph(chapter, paraId) {
    const para = chapter.paragraphs.find((p) => p.id === paraId);
    if (!para) throw new WorkbenchError('PARAGRAPH_NOT_FOUND', '段落不存在');
    return para;
  }

  _requireAnnotation(id) {
    const ann = this.state.annotations.find((a) => a.id === id);
    if (!ann) throw new WorkbenchError('ANNOTATION_NOT_FOUND', '批注不存在');
    return ann;
  }

  _requireProposal(id) {
    const prop = this.state.proposals.find((p) => p.id === id);
    if (!prop) throw new WorkbenchError('PROPOSAL_NOT_FOUND', '提案不存在');
    return prop;
  }

  _requireWritable(chapter) {
    if (chapter.finalizedAt) {
      throw new WorkbenchError('CHAPTER_FINALIZED', '本章段落已锁定，不能再改动；回滚到快照后才能继续');
    }
  }

  _writeText(chapter, para, text) {
    para.text = text;
    chapter.updatedAt = this.now();
  }

  _recordRevision(rec) {
    const revision = {
      id: nextId(this.state, 'rev', 'rev'),
      at: this.now(),
      kind: null,
      decision: null,
      chapterId: null,
      annotationId: null,
      proposalId: null,
      changeId: null,
      paraId: null,
      before: null,
      after: null,
      reason: '',
      providerId: null,
      snapshotId: null,
      undoOf: null,
      undone: false,
      undoneAt: null,
      ...rec
    };
    this.state.revisions.push(revision);
    return revision;
  }

  _rebaseAnnotation(ann, chapter) {
    const ids = Object.keys(ann.fingerprints);
    const paragraphs = chapter.paragraphs.filter((p) => ids.includes(p.id));
    ann.fingerprints = computeFingerprints(paragraphs);
  }

  _invalidateProposal(prop, by, reason) {
    prop.invalidated = true;
    prop.invalidatedBy = by;
    prop.invalidatedReason = reason;
  }

  _invalidateProposalsOf(annotationId, by, reason) {
    for (const prop of this.state.proposals) {
      if (prop.annotationId === annotationId && !prop.invalidated) this._invalidateProposal(prop, by, reason);
    }
  }

  _reviveProposals(ann, byId) {
    for (const prop of this.state.proposals) {
      if (prop.annotationId !== ann.id || !prop.invalidated || prop.invalidatedBy !== 'text-change') continue;
      const ok = prop.changes.every(
        (c) => c.decision !== 'pending' || (byId.has(c.paraId) && byId.get(c.paraId).text === c.before)
      );
      if (ok) {
        prop.invalidated = false;
        prop.invalidatedBy = null;
        prop.invalidatedReason = null;
      }
    }
  }

  _reconcileAnnotationStatus(ann) {
    if (ann.status !== 'proposed') return;
    const hasPendingPrimary = this.state.proposals.some(
      (p) => p.annotationId === ann.id
        && !p.invalidated
        && p.changes.some((c) => c.kind === 'primary' && c.decision === 'pending')
    );
    if (!hasPendingPrimary) {
      ann.status = 'open';
      ann.updatedAt = this.now();
    }
  }

  _updateAnnotationStatus(ann, prop) {
    const primary = prop.changes.filter((c) => c.kind === 'primary');
    if (!primary.length) return;
    const pending = primary.some((c) => c.decision === 'pending');
    if (pending) ann.status = 'proposed';
    else ann.status = primary.some((c) => c.decision === 'accepted') ? 'accepted' : 'rejected';
    ann.updatedAt = this.now();
  }

  /**
   * 正文变动后重新校验锚点。
   * 指纹不匹配的批注进入 stale，并让其提案失效；不会自动套用任何提案。
   * rebasedAnnotationId：这次改动是它自己的修订造成的，不算失效。
   */
  refreshAnchors(chapter, { rebasedAnnotationId = null } = {}) {
    const now = this.now();
    const byId = new Map(chapter.paragraphs.map((p) => [p.id, p]));
    const anns = this.state.annotations.filter((a) => a.chapterId === chapter.id);

    for (const ann of anns) {
      const check = anchorCheck(chapter, ann);
      if (ann.status === 'stale') {
        if (check.ok) {
          const prev = ann.stalePrevStatus && ann.stalePrevStatus !== 'stale' ? ann.stalePrevStatus : 'open';
          ann.status = prev;
          ann.staleReason = null;
          ann.stalePrevStatus = null;
          ann.updatedAt = now;
          this._reviveProposals(ann, byId);
        } else if (ann.staleReason !== check.reason) {
          ann.staleReason = check.reason;
          ann.updatedAt = now;
        }
        continue;
      }
      if (!ACTIVE_STATUSES.includes(ann.status) && !(chapter.targetOnly && ann.status === 'rejected')) continue;
      if (ann.id === rebasedAnnotationId) continue;
      if (!check.ok) {
        ann.stalePrevStatus = ann.status;
        ann.status = 'stale';
        ann.staleReason = check.reason;
        ann.updatedAt = now;
        this._invalidateProposalsOf(ann.id, 'text-change', '原文已改动，提案不再适用');
      }
    }

    for (const prop of this.state.proposals) {
      if (prop.chapterId !== chapter.id || prop.invalidated) continue;
      const mismatch = prop.changes.some(
        (c) => c.decision === 'pending' && (!byId.has(c.paraId) || byId.get(c.paraId).text !== c.before)
      );
      if (mismatch) this._invalidateProposal(prop, 'text-change', '原文已改动，提案与当前正文不一致');
    }

    for (const ann of anns) this._reconcileAnnotationStatus(ann);
  }

  // ───────── 章节与人工手改 ─────────

  importChapter({ title, text, source = 'paste', stripFirstLine = false } = {}) {
    let body = String(text ?? '');
    if (stripFirstLine) body = dropFirstNonEmptyLine(body);
    const paragraphs = splitParagraphs(body);
    if (!paragraphs.length) throw new WorkbenchError('EMPTY_TEXT', '正文为空，无法导入');
    const cleanTitle = String(title ?? '').trim() || detectTitle(body) || '未命名章节';
    const now = this.now();
    const chapter = {
      id: nextId(this.state, 'ch', 'ch'),
      title: cleanTitle,
      source,
      createdAt: now,
      updatedAt: now,
      finalizedAt: null,
      paragraphs: paragraphs.map((p) => ({
        id: nextId(this.state, 'para', 'p'),
        text: p,
        finalized: false
      }))
    };
    this.state.chapters.push(chapter);
    this.state.currentChapterId = chapter.id;
    return { chapterId: chapter.id, paragraphCount: chapter.paragraphs.length };
  }

  selectChapter({ chapterId }) {
    const chapter = this._requireChapter(chapterId);
    this.state.currentChapterId = chapter.id;
    return { chapterId: chapter.id };
  }

  /** 人工改字：只改这一段，不动其他段落。 */
  editParagraph({ paraId, text }) {
    const chapter = this._requireChapter(this.state.currentChapterId);
    this._requireWritable(chapter);
    const para = this._requireParagraph(chapter, paraId);
    if (para.finalized) throw new WorkbenchError('PARAGRAPH_FINALIZED', '这一段已锁定，先转回草稿才能改');
    const next = String(text ?? '').trim();
    if (!next) throw new WorkbenchError('EMPTY_PARAGRAPH', '段落不能改成空');
    if (next === para.text) throw new WorkbenchError('NO_CHANGE', '文字没有变化');
    const before = para.text;
    this._writeText(chapter, para, next);
    const rev = this._recordRevision({
      kind: 'hand-edit',
      decision: 'hand-edit',
      chapterId: chapter.id,
      paraId: para.id,
      before,
      after: next,
      reason: '人工改字'
    });
    this.refreshAnchors(chapter);
    return { revisionId: rev.id, paraId: para.id };
  }

  /** 人工删句：删掉段内第 sentenceIndex 句。 */
  deleteSentence({ paraId, sentenceIndex }) {
    const chapter = this._requireChapter(this.state.currentChapterId);
    this._requireWritable(chapter);
    const para = this._requireParagraph(chapter, paraId);
    if (para.finalized) throw new WorkbenchError('PARAGRAPH_FINALIZED', '这一段已锁定，先转回草稿才能改');
    const sents = splitSentences(para.text);
    if (sents.length < 2) {
      throw new WorkbenchError('SINGLE_SENTENCE', '这一段只有一句，请用「改字」直接删改');
    }
    const target = sents[sentenceIndex];
    if (!target) throw new WorkbenchError('SENTENCE_NOT_FOUND', '这一句不存在');
    const next = (para.text.slice(0, target.start) + para.text.slice(target.end)).trim();
    if (!next) throw new WorkbenchError('EMPTY_PARAGRAPH', '删掉这一句后段落为空，请改用「改字」');
    const before = para.text;
    this._writeText(chapter, para, next);
    const rev = this._recordRevision({
      kind: 'hand-edit',
      decision: 'hand-edit',
      chapterId: chapter.id,
      paraId: para.id,
      before,
      after: next,
      reason: '人工删句'
    });
    this.refreshAnchors(chapter);
    return { revisionId: rev.id, paraId: para.id };
  }

  setParagraphFinalized({ paraId, finalized }) {
    const chapter = this._requireChapter(this.state.currentChapterId);
    this._requireWritable(chapter);
    const para = this._requireParagraph(chapter, paraId);
    para.finalized = Boolean(finalized);
    chapter.updatedAt = this.now();
    return { paraId: para.id, finalized: para.finalized };
  }

  /** 只读：列出某一段的句子，给「删句」入口用。 */
  getSentences({ paraId }) {
    const chapter = this._requireChapter(this.state.currentChapterId);
    const para = this._requireParagraph(chapter, paraId);
    return {
      paraId: para.id,
      sentences: splitSentences(para.text).map((s, index) => ({ index, text: s.text }))
    };
  }

  // ───────── 批注 ─────────

  createAnnotation(draft) {
    const chapter = this._requireChapter(this.state.currentChapterId);
    const check = validateAnnotationDraft(this.state, chapter, draft);
    if (!check.ok) throw new WorkbenchError('INVALID_ANNOTATION', check.errors.join('；'));
    const n = check.normalized;
    const now = this.now();
    const ann = {
      id: nextId(this.state, 'ann', 'ann'),
      chapterId: chapter.id,
      startParaId: n.startParaId,
      endParaId: n.endParaId,
      fingerprints: computeFingerprints(n.anchor.paragraphs),
      focus: n.focus,
      type: n.type,
      severity: n.severity,
      author: 'human',
      note: n.note,
      characterId: n.characterId,
      reference: n.reference,
      settingRef: n.settingRef,
      status: 'open',
      staleReason: null,
      stalePrevStatus: null,
      createdAt: now,
      updatedAt: now
    };
    this.state.annotations.push(ann);
    return { annotationId: ann.id };
  }

  /** 事后改字段：只改说明、类型、严重度与三个补充项；锚点、指纹、状态、提案都不动。 */
  updateAnnotation({ annotationId, ...fields } = {}) {
    const ann = this._requireAnnotation(annotationId);
    const chapter = this._requireChapter(ann.chapterId);
    const check = validateAnnotationFields(this.state, chapter, fields);
    if (!check.ok) throw new WorkbenchError('INVALID_ANNOTATION', check.errors.join('；'));
    const n = check.normalized;
    ann.type = n.type;
    ann.severity = n.severity;
    ann.note = n.note;
    ann.characterId = n.characterId;
    ann.reference = n.reference;
    ann.settingRef = n.settingRef;
    ann.updatedAt = this.now();
    return { annotationId: ann.id };
  }

  /** 只允许 wontfix 与从 wontfix 恢复；其余状态由决策与指纹校验推导。 */
  setAnnotationStatus({ annotationId, status }) {
    const ann = this._requireAnnotation(annotationId);
    if (status === 'wontfix') {
      if (!['open', 'rejected'].includes(ann.status)) {
        throw new WorkbenchError('INVALID_STATUS', '只有待处理或已拒绝的批注可以标为不修');
      }
      ann.status = 'wontfix';
    } else if (status === 'open') {
      if (ann.status !== 'wontfix') throw new WorkbenchError('INVALID_STATUS', '只有「不修」的批注可以恢复');
      ann.status = 'open';
    } else {
      throw new WorkbenchError('INVALID_STATUS', '这个状态不能直接设置');
    }
    ann.updatedAt = this.now();
    return { annotationId: ann.id, status: ann.status };
  }

  /** 重新定位失效批注：换锚点、重算指纹；旧提案保持失效。 */
  relocateAnnotation({ annotationId, startParaId, endParaId }) {
    const ann = this._requireAnnotation(annotationId);
    if (ann.status !== 'stale') throw new WorkbenchError('NOT_STALE', '只有失效的批注需要重新定位');
    const chapter = this._requireChapter(ann.chapterId);
    const { paragraphs } = resolveAnchor(chapter, startParaId, endParaId);
    ann.startParaId = startParaId;
    ann.endParaId = endParaId;
    ann.fingerprints = computeFingerprints(paragraphs);
    if (ann.focus) {
      const host = paragraphs.find((p) => p.text.includes(ann.focus.text));
      ann.focus = host ? { paraId: host.id, text: ann.focus.text } : null;
    }
    ann.status = 'open';
    ann.staleReason = null;
    ann.stalePrevStatus = null;
    ann.updatedAt = this.now();
    this._invalidateProposalsOf(ann.id, 'relocate', '批注已重新定位，旧提案不再适用');
    return { annotationId: ann.id };
  }

  // ───────── 提案 ─────────

  async generateProposal({ annotationId, inputExtra } = {}) {
    const ann = this._requireAnnotation(annotationId);
    const chapter = this._requireChapter(ann.chapterId);
    this._requireWritable(chapter);
    if (ann.status === 'stale') {
      throw new WorkbenchError('ANNOTATION_STALE', '批注已失效（原文改动），请先重新定位再生成修订');
    }
    if (ann.status === 'proposed') throw new WorkbenchError('ALREADY_PROPOSED', '这条批注已有待处理的提案');
    if (!['open', 'rejected'].includes(ann.status)) {
      throw new WorkbenchError('ANNOTATION_CLOSED', '这条批注已结案，不能再生成修订');
    }

    const provider = getProvider(this.state.settings.provider);
    const input = buildRevisionInput(this.state, ann, { extra: inputExtra });
    let output;
    try {
      output = await provider.generateRevision(input);
    } catch (err) {
      throw new WorkbenchError('PROVIDER_ERROR', err.message);
    }

    const check = validateProposalOutput(output, input, chapter);
    if (!check.ok) throw new WorkbenchError('INVALID_PROPOSAL', check.errors.join('；'));

    const now = this.now();
    const prop = {
      id: nextId(this.state, 'prop', 'prop'),
      annotationId: ann.id,
      chapterId: chapter.id,
      createdAt: now,
      providerId: provider.id,
      input,
      changes: check.normalized.changes.map((c) => ({
        id: nextId(this.state, 'chg', 'chg'),
        ...c,
        decision: 'pending',
        decidedAt: null,
        rejectReason: null
      })),
      impact: check.normalized.impact,
      cannotSatisfy: check.normalized.cannotSatisfy,
      needsWiderScope: check.normalized.needsWiderScope,
      invalidated: false,
      invalidatedBy: null,
      invalidatedReason: null
    };
    this.state.proposals.push(prop);
    if (prop.changes.length) ann.status = 'proposed';
    ann.updatedAt = now;
    return { proposalId: prop.id, blocked: prop.changes.length === 0 };
  }

  /** 接受一条改动：立即写入正文。 */
  acceptChange({ proposalId, changeId }) {
    const prop = this._requireProposal(proposalId);
    const chapter = this._requireChapter(prop.chapterId);
    this._requireWritable(chapter);
    if (prop.invalidated) throw new WorkbenchError('PROPOSAL_INVALID', `提案已失效：${prop.invalidatedReason}`);
    const chg = prop.changes.find((c) => c.id === changeId);
    if (!chg) throw new WorkbenchError('CHANGE_NOT_FOUND', '改动项不存在');
    if (chg.decision !== 'pending') {
      throw new WorkbenchError('CHANGE_DECIDED', chg.decision === 'accepted' ? '这一处已经接受' : '这一处已经拒绝');
    }
    const para = this._requireParagraph(chapter, chg.paraId);
    if (para.finalized) throw new WorkbenchError('PARAGRAPH_FINALIZED', '这一段已锁定，不能写入');
    if (para.text !== chg.before) {
      this._invalidateProposal(prop, 'text-change', '原文已改动，提案与当前正文不一致');
      throw new WorkbenchError('STALE_PROPOSAL', '原文已改动，提案失效');
    }
    const ann = this._requireAnnotation(prop.annotationId);

    this._writeText(chapter, para, chg.after);
    chg.decision = 'accepted';
    chg.decidedAt = this.now();

    const rev = this._recordRevision({
      kind: 'accept',
      decision: 'accepted',
      chapterId: chapter.id,
      annotationId: ann.id,
      proposalId: prop.id,
      changeId: chg.id,
      paraId: para.id,
      before: chg.before,
      after: chg.after,
      reason: chg.reason,
      providerId: prop.providerId
    });

    this._rebaseAnnotation(ann, chapter);
    this._updateAnnotationStatus(ann, prop);
    this.refreshAnchors(chapter, { rebasedAnnotationId: ann.id });
    return { revisionId: rev.id, proposalId: prop.id, changeId: chg.id };
  }

  /** 拒绝一条改动：正文不动，理由进入下一次修订的输入。 */
  rejectChange({ proposalId, changeId, reason = '' }) {
    const prop = this._requireProposal(proposalId);
    const chapter = this._requireChapter(prop.chapterId);
    this._requireWritable(chapter);
    if (prop.invalidated) throw new WorkbenchError('PROPOSAL_INVALID', `提案已失效：${prop.invalidatedReason}`);
    const chg = prop.changes.find((c) => c.id === changeId);
    if (!chg) throw new WorkbenchError('CHANGE_NOT_FOUND', '改动项不存在');
    if (chg.decision !== 'pending') {
      throw new WorkbenchError('CHANGE_DECIDED', chg.decision === 'accepted' ? '这一处已经接受' : '这一处已经拒绝');
    }
    const ann = this._requireAnnotation(prop.annotationId);

    chg.decision = 'rejected';
    chg.rejectReason = String(reason ?? '').trim() || null;
    chg.decidedAt = this.now();

    const rev = this._recordRevision({
      kind: 'reject',
      decision: 'rejected',
      chapterId: chapter.id,
      annotationId: ann.id,
      proposalId: prop.id,
      changeId: chg.id,
      paraId: chg.paraId,
      before: chg.before,
      after: chg.after,
      reason: chg.rejectReason ?? '',
      providerId: prop.providerId
    });

    this._updateAnnotationStatus(ann, prop);
    return { revisionId: rev.id, proposalId: prop.id, changeId: chg.id };
  }

  /** 全部接受：必须带二次确认标记。 */
  acceptAll({ proposalId, confirmed }) {
    if (confirmed !== true) throw new WorkbenchError('CONFIRM_REQUIRED', '「全部接受」需要二次确认');
    const prop = this._requireProposal(proposalId);
    if (prop.invalidated) throw new WorkbenchError('PROPOSAL_INVALID', `提案已失效：${prop.invalidatedReason}`);
    const pending = prop.changes.filter((c) => c.decision === 'pending');
    if (!pending.length) throw new WorkbenchError('NOTHING_PENDING', '没有待接受的改动');
    const ordered = pending
      .slice()
      .sort((a, b) => (a.kind === 'primary' ? 0 : 1) - (b.kind === 'primary' ? 0 : 1));
    const accepted = [];
    for (const chg of ordered) {
      accepted.push(this.acceptChange({ proposalId, changeId: chg.id }));
    }
    return { accepted };
  }

  /** 撤销一条已接受或已拒绝的修订记录。 */
  undoRevision({ revisionId }) {
    const rev = this.state.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new WorkbenchError('REVISION_NOT_FOUND', '修订记录不存在');
    if (rev.undone) throw new WorkbenchError('ALREADY_UNDONE', '这条记录已经撤销过');
    if (rev.kind !== 'accept' && rev.kind !== 'reject') {
      throw new WorkbenchError('NOT_UNDOABLE', '只有接受或拒绝的记录可以撤销');
    }
    const chapter = this._requireChapter(rev.chapterId);
    this._requireWritable(chapter);
    const prop = this._requireProposal(rev.proposalId);
    const chg = prop.changes.find((c) => c.id === rev.changeId);
    if (!chg) throw new WorkbenchError('CHANGE_NOT_FOUND', '改动项不存在');
    const ann = this._requireAnnotation(rev.annotationId);
    const now = this.now();

    if (rev.kind === 'accept') {
      if (chg.decision !== 'accepted') throw new WorkbenchError('CHANGE_DECIDED', '这一处已不是接受状态');
      const para = this._requireParagraph(chapter, rev.paraId);
      if (para.finalized) throw new WorkbenchError('PARAGRAPH_FINALIZED', '这一段已锁定，不能撤销');
      if (para.text !== rev.after) {
        throw new WorkbenchError('UNDO_CONFLICT', '这一段在这次修订之后又被改动，无法自动撤销');
      }
      this._writeText(chapter, para, rev.before);
      chg.decision = 'pending';
      chg.decidedAt = null;
      rev.undone = true;
      rev.undoneAt = now;
      const undo = this._recordRevision({
        kind: 'undo-accept',
        decision: 'undone',
        chapterId: chapter.id,
        annotationId: ann.id,
        proposalId: prop.id,
        changeId: chg.id,
        paraId: para.id,
        before: rev.after,
        after: rev.before,
        reason: `撤销接受 ${rev.id}`,
        providerId: prop.providerId,
        undoOf: rev.id
      });
      ann.status = 'proposed';
      ann.updatedAt = now;
      this._rebaseAnnotation(ann, chapter);
      this.refreshAnchors(chapter, { rebasedAnnotationId: ann.id });
      return { revisionId: undo.id, restored: rev.before };
    }

    if (chg.decision !== 'rejected') throw new WorkbenchError('CHANGE_DECIDED', '这一处已不是拒绝状态');
    chg.decision = 'pending';
    chg.rejectReason = null;
    chg.decidedAt = null;
    rev.undone = true;
    rev.undoneAt = now;
    const undo = this._recordRevision({
      kind: 'undo-reject',
      decision: 'undone',
      chapterId: chapter.id,
      annotationId: ann.id,
      proposalId: prop.id,
      changeId: chg.id,
      paraId: chg.paraId,
      before: rev.before,
      after: rev.after,
      reason: `撤销拒绝 ${rev.id}`,
      providerId: prop.providerId,
      undoOf: rev.id
    });
    ann.status = prop.invalidated ? 'open' : 'proposed';
    ann.updatedAt = now;
    this.refreshAnchors(chapter);
    return { revisionId: undo.id };
  }

  // ───────── 锁定快照 ─────────

  createSnapshot({ label = '' } = {}) {
    const chapter = this._requireChapter(this.state.currentChapterId);
    this._requireWritable(chapter);
    const now = this.now();
    const snapshot = {
      id: nextId(this.state, 'snap', 'snap'),
      chapterId: chapter.id,
      label: String(label ?? '').trim() || `锁定 ${now.slice(0, 16).replace('T', ' ')}`,
      createdAt: now,
      paragraphs: chapter.paragraphs.map((p) => ({ ...p }))
    };
    this.state.snapshots.push(snapshot);
    for (const p of chapter.paragraphs) p.finalized = true;
    chapter.finalizedAt = now;
    chapter.updatedAt = now;
    for (const prop of this.state.proposals) {
      if (prop.chapterId !== chapter.id || prop.invalidated) continue;
      if (prop.changes.some((c) => c.decision === 'pending')) {
        this._invalidateProposal(prop, 'finalized', '章节段落已锁定，提案不可再应用');
      }
    }
    for (const ann of this.state.annotations) {
      if (ann.chapterId === chapter.id) this._reconcileAnnotationStatus(ann);
    }
    return { snapshotId: snapshot.id };
  }

  rollbackSnapshot({ snapshotId }) {
    const snapshot = this.state.snapshots.find((s) => s.id === snapshotId);
    if (!snapshot) throw new WorkbenchError('SNAPSHOT_NOT_FOUND', '快照不存在');
    const chapter = this._requireChapter(snapshot.chapterId);
    const now = this.now();
    chapter.paragraphs = snapshot.paragraphs.map((p) => ({ id: p.id, text: p.text, finalized: p.finalized }));
    chapter.finalizedAt = null;
    chapter.updatedAt = now;
    this._recordRevision({
      kind: 'rollback',
      decision: 'rollback',
      chapterId: chapter.id,
      snapshotId: snapshot.id,
      reason: `回滚到快照 ${snapshot.id}（${snapshot.label}）`
    });

    // 锁定时失效的提案：正文回到快照状态后仍然对得上的，重新可用。
    const byId = new Map(chapter.paragraphs.map((p) => [p.id, p]));
    for (const prop of this.state.proposals) {
      if (prop.chapterId !== chapter.id || !prop.invalidated || prop.invalidatedBy !== 'finalized') continue;
      const matches = prop.changes.every(
        (c) => c.decision !== 'pending' || (byId.has(c.paraId) && byId.get(c.paraId).text === c.before)
      );
      if (matches) {
        prop.invalidated = false;
        prop.invalidatedBy = null;
        prop.invalidatedReason = null;
      }
    }
    for (const ann of this.state.annotations) {
      if (ann.chapterId !== chapter.id || ann.status !== 'open') continue;
      const hasPending = this.state.proposals.some(
        (p) => p.annotationId === ann.id
          && !p.invalidated
          && p.changes.some((c) => c.kind === 'primary' && c.decision === 'pending')
      );
      if (hasPending) {
        ann.status = 'proposed';
        ann.updatedAt = now;
      }
    }

    this.refreshAnchors(chapter);
    return { snapshotId: snapshot.id, chapterId: chapter.id };
  }

  // ───────── 设置 ─────────

  setProvider({ providerId }) {
    if (!hasProvider(providerId)) throw new WorkbenchError('UNKNOWN_PROVIDER', '未知的模型接口');
    this.state.settings.provider = providerId;
    return { providerId };
  }

  // ───────── 视图状态 ─────────

  _causeTag(annotationId) {
    if (!annotationId) return null;
    const ann = this.state.annotations.find((a) => a.id === annotationId);
    if (!ann) return null;
    return { annotationId: ann.id, type: ann.type, typeLabel: TYPE_LABELS[ann.type] || ann.type || '未分类' };
  }

  _annotationView(ann, chapter) {
    const idx = new Map(chapter.paragraphs.map((p, i) => [p.id, i]));
    const props = this.state.proposals
      .filter((p) => p.annotationId === ann.id)
      .slice()
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const current = props.filter((p) => !p.invalidated).at(-1) ?? props.at(-1) ?? null;

    let referenceView = null;
    if (ann.reference) {
      const refChapter = this.state.chapters.find((c) => c.id === ann.reference.chapterId);
      const refPara = refChapter?.paragraphs.find((p) => p.id === ann.reference.paraId);
      referenceView = {
        chapterId: ann.reference.chapterId,
        chapterTitle: refChapter?.title ?? '（章节已不存在）',
        paraId: ann.reference.paraId,
        text: refPara ? truncate(refPara.text, 40) : null
      };
    }

    return {
      ...ann,
      anchorLabel: ann.startParaId === ann.endParaId
        ? paraLabel(ann.startParaId)
        : `${paraLabel(ann.startParaId)} – ${paraLabel(ann.endParaId)}`,
      anchorCount: Object.keys(ann.fingerprints).length,
      order: idx.get(ann.startParaId) ?? 9999,
      proposalIds: props.map((p) => p.id),
      currentProposalId: current?.id ?? null,
      referenceView
    };
  }

  _proposalView(prop) {
    const ann = this.state.annotations.find((a) => a.id === prop.annotationId);
    return {
      id: prop.id,
      annotationId: prop.annotationId,
      chapterId: prop.chapterId,
      createdAt: prop.createdAt,
      providerId: prop.providerId,
      invalidated: prop.invalidated,
      invalidatedReason: prop.invalidatedReason,
      cannotSatisfy: prop.cannotSatisfy,
      needsWiderScope: prop.needsWiderScope,
      impact: prop.impact,
      status: proposalStatus(prop),
      causeTag: this._causeTag(prop.annotationId),
      changes: prop.changes.map((c) => ({
        ...c,
        diff: diffText(c.before, c.after),
        revisionId: this._findRevisionId(prop.id, c.id)
      })),
      inputView: buildInputView(prop.input),
      annotationStatus: ann?.status ?? null
    };
  }

  _findRevisionId(proposalId, changeId) {
    const revs = this.state.revisions.filter(
      (r) => r.proposalId === proposalId && r.changeId === changeId && (r.kind === 'accept' || r.kind === 'reject') && !r.undone
    );
    return revs.at(-1)?.id ?? null;
  }

  _revisionView(rev) {
    return {
      ...rev,
      diff: rev.before !== null && rev.after !== null && rev.before !== rev.after ? diffText(rev.before, rev.after) : null,
      causeTag: this._causeTag(rev.annotationId)
    };
  }

  getViewState() {
    const s = this.state;
    const chapter = s.chapters.find((c) => c.id === s.currentChapterId) ?? null;
    const anns = chapter ? s.annotations.filter((a) => a.chapterId === chapter.id) : [];
    const props = chapter ? s.proposals.filter((p) => p.chapterId === chapter.id) : [];
    const revs = chapter ? s.revisions.filter((r) => r.chapterId === chapter.id) : [];

    const paragraphViews = chapter
      ? chapter.paragraphs.map((p, index) => {
          const paraAnns = anns.filter((a) => a.fingerprints[p.id] !== undefined);
          const pendingProps = props.filter(
            (pr) => !pr.invalidated && pr.changes.some((c) => c.paraId === p.id && c.decision === 'pending')
          );
          const lastAccept = revs
            .filter((r) => r.kind === 'accept' && r.paraId === p.id && !r.undone)
            .at(-1);
          return {
            id: p.id,
            index,
            text: p.text,
            finalized: p.finalized,
            annotationIds: paraAnns.map((a) => a.id),
            pendingProposalIds: pendingProps.map((pr) => pr.id),
            lastChange: lastAccept ? { revisionId: lastAccept.id, at: lastAccept.at, ...this._causeTag(lastAccept.annotationId) } : null
          };
        })
      : [];

    return {
      version: s.version,
      labels: {
        types: TYPE_LABELS,
        severities: SEVERITY_LABELS,
        statuses: STATUS_LABELS,
        typeOrder: ANNOTATION_TYPES,
        severityOrder: SEVERITIES,
        statusOrder: STATUSES
      },
      settings: { provider: s.settings.provider },
      providers: listProviders(),
      chapters: s.chapters.map((c) => ({
        id: c.id,
        title: c.title,
        paragraphCount: c.paragraphs.length,
        finalizedAt: c.finalizedAt,
        annotationCount: s.annotations.filter((a) => a.chapterId === c.id).length
      })),
      currentChapterId: s.currentChapterId,
      chapter: chapter
        ? {
            id: chapter.id,
            title: chapter.title,
            source: chapter.source,
            createdAt: chapter.createdAt,
            updatedAt: chapter.updatedAt,
            finalizedAt: chapter.finalizedAt,
            paragraphs: paragraphViews
          }
        : null,
      annotations: anns
        .map((a) => this._annotationView(a, chapter))
        .sort((a, b) => a.order - b.order || (a.createdAt < b.createdAt ? -1 : 1)),
      proposals: props.map((p) => this._proposalView(p)),
      revisions: revs
        .slice()
        .sort((a, b) => (a.at < b.at ? 1 : -1))
        .map((r) => this._revisionView(r)),
      snapshots: chapter
        ? s.snapshots
            .filter((x) => x.chapterId === chapter.id)
            .map((x) => ({ id: x.id, chapterId: x.chapterId, label: x.label, createdAt: x.createdAt, paragraphCount: x.paragraphs.length }))
        : [],
      otherChapters: s.chapters
        .filter((c) => c.id !== chapter?.id)
        .map((c) => ({
          id: c.id,
          title: c.title,
          paragraphs: c.paragraphs.map((p) => ({ id: p.id, text: truncate(p.text, 50) }))
        }))
    };
  }
}

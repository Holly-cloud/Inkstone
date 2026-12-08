// 组装 AI 修订的输入。首版没有章节契约与角色状态卡数据，字段留位（null / 空数组），接口不变。
import { resolveAnchor } from './annotation.mjs';

export const CONTEXT_SIZE = 2;

/**
 * 输入构成：
 *   被批注段落原文 + 前后各 1–2 段
 *   批注本身（类型、说明、引用）
 *   continuity 的被引用段落原文（不是摘要）
 *   本章契约（chapterContract）—— 注入位置，首版为 null
 *   出场角色状态卡（characterCards）—— 注入位置，首版为空数组
 *   定稿边界（哪些段落不可动、哪些是草稿）
 *   同一批注的历史提案与拒绝理由
 */
export function buildRevisionInput(state, annotation, options = {}) {
  const chapter = state.chapters.find((c) => c.id === annotation.chapterId);
  if (!chapter) throw new Error('章节不存在');
  const contextSize = options.contextSize ?? CONTEXT_SIZE;
  const { startIndex, endIndex } = resolveAnchor(chapter, annotation.startParaId, annotation.endParaId);
  const pick = (p) => ({ id: p.id, text: p.text });

  const target = chapter.paragraphs.slice(startIndex, endIndex + 1).map(pick);
  const before = chapter.paragraphs.slice(Math.max(0, startIndex - contextSize), startIndex).map(pick);
  const after = chapter.paragraphs.slice(endIndex + 1, endIndex + 1 + contextSize).map(pick);

  let referencedExcerpt = null;
  if (annotation.reference) {
    const refChapter = state.chapters.find((c) => c.id === annotation.reference.chapterId);
    const refPara = refChapter?.paragraphs.find((p) => p.id === annotation.reference.paraId);
    referencedExcerpt = {
      chapterId: annotation.reference.chapterId,
      chapterTitle: refChapter?.title ?? '（章节已不存在）',
      paraId: annotation.reference.paraId,
      text: refPara?.text ?? null,
      missing: !refPara
    };
  }

  const finalizedParaIds = chapter.paragraphs.filter((p) => p.finalized).map((p) => p.id);
  const draftParaIds = chapter.paragraphs.filter((p) => !p.finalized).map((p) => p.id);

  const history = state.proposals
    .filter((p) => p.annotationId === annotation.id)
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
    .map((p) => ({
      proposalId: p.id,
      createdAt: p.createdAt,
      providerId: p.providerId,
      cannotSatisfy: p.cannotSatisfy,
      invalidated: p.invalidated,
      changes: p.changes.map((c) => ({
        paraId: c.paraId,
        kind: c.kind,
        before: c.before,
        after: c.after,
        reason: c.reason,
        decision: c.decision,
        rejectReason: c.rejectReason
      }))
    }));

  return {
    version: 1,
    annotation: {
      id: annotation.id,
      type: annotation.type,
      severity: annotation.severity,
      note: annotation.note,
      focus: annotation.focus,
      characterId: annotation.characterId,
      reference: annotation.reference,
      settingRef: annotation.settingRef
    },
    chapter: { id: chapter.id, title: chapter.title, finalizedAt: chapter.finalizedAt },
    target,
    context: { before, after },
    referencedExcerpt,
    settingText: annotation.settingRef?.text ?? null,
    chapterContract: null,
    characterCards: [],
    finalizedBoundary: { finalizedParaIds, draftParaIds },
    limits: { maxCollateralBefore: 1, maxCollateralAfter: 1, contextSize },
    history,
    // 上层注入的补充输入（纸间侧传入本章契约、角色状态卡、场景简报等）；没有注入时不出现。
    ...(options.extra ?? {})
  };
}

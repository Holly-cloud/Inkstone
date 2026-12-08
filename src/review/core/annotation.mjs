import { fingerprint } from './ids.mjs';
import { WorkbenchError } from './errors.mjs';

export const ANNOTATION_TYPES = Object.freeze([
  'emotion', 'transition', 'character', 'continuity', 'logic', 'pace', 'style', 'fact', 'other'
]);

export const TYPE_LABELS = Object.freeze({
  emotion: '情绪不对',
  transition: '场景切换太突然',
  character: '角色性格没稳住',
  continuity: '与前文对不上',
  logic: '章节内部因果不通',
  pace: '节奏',
  style: '文风或 AI 味',
  fact: '与设定冲突',
  other: '其他'
});

/** 必填规则：除 character / continuity / fact / other 外，说明选填。 */
export const TYPE_RULES = Object.freeze({
  emotion: { note: 'optional' },
  transition: { note: 'optional' },
  character: { note: 'optional', characterId: 'required' },
  continuity: { note: 'optional', reference: 'required' },
  logic: { note: 'optional' },
  pace: { note: 'optional' },
  style: { note: 'optional' },
  fact: { note: 'optional', settingRef: 'required' },
  other: { note: 'required' }
});

export const SEVERITIES = Object.freeze(['blocker', 'major', 'minor']);
export const SEVERITY_LABELS = Object.freeze({ blocker: '阻断', major: '重要', minor: '次要' });

export const STATUSES = Object.freeze(['open', 'proposed', 'accepted', 'rejected', 'stale', 'wontfix']);
export const STATUS_LABELS = Object.freeze({
  open: '待处理',
  proposed: '有提案',
  accepted: '已接受',
  rejected: '已拒绝',
  stale: '已失效',
  wontfix: '不修'
});

/** 只有这两种状态参与指纹校验；其余状态不再套用任何提案。 */
export const ACTIVE_STATUSES = Object.freeze(['open', 'proposed']);

export function resolveAnchor(chapter, startParaId, endParaId) {
  const idx = new Map(chapter.paragraphs.map((p, i) => [p.id, i]));
  const s = idx.get(startParaId);
  const e = idx.get(endParaId);
  if (s === undefined || e === undefined) throw new WorkbenchError('ANCHOR_NOT_FOUND', '锚定段落不存在');
  if (s > e) throw new WorkbenchError('ANCHOR_ORDER', '起始段落必须在结束段落之前');
  return { startIndex: s, endIndex: e, paragraphs: chapter.paragraphs.slice(s, e + 1) };
}

/** 锚点指纹按段落分别记录：批注自己的修订只重算自己动过的那几段。 */
export function computeFingerprints(paragraphs) {
  const out = {};
  for (const p of paragraphs) out[p.id] = fingerprint(p.text);
  return out;
}

/** 校验批注锚点是否仍然对得上当前正文。 */
export function anchorCheck(chapter, annotation) {
  const idx = new Map(chapter.paragraphs.map((p, i) => [p.id, i]));
  const ids = Object.keys(annotation.fingerprints ?? {});
  const missing = ids.filter((id) => !idx.has(id));
  if (missing.length) return { ok: false, reason: `锚定段落已不存在（${missing.join('、')}）` };
  const changed = ids.filter((id) => fingerprint(chapter.paragraphs[idx.get(id)].text) !== annotation.fingerprints[id]);
  if (changed.length) return { ok: false, reason: `原文已改动，指纹不匹配（${changed.join('、')}）` };
  if (idx.get(annotation.startParaId) > idx.get(annotation.endParaId)) {
    return { ok: false, reason: '锚定段落的先后顺序已变化' };
  }
  return { ok: true, reason: null };
}

/**
 * 校验批注草稿。
 * 焦点选区只作重点提示：必须落在锚定段落内，但不参与锚点。
 */
export function validateAnnotationDraft(state, chapter, draft) {
  const errors = [];
  const type = draft?.type;
  if (!ANNOTATION_TYPES.includes(type)) errors.push('问题类型无效');

  const severity = draft?.severity ?? 'major';
  if (!SEVERITIES.includes(severity)) errors.push('严重度无效');

  let anchor = null;
  try {
    anchor = resolveAnchor(chapter, draft?.startParaId, draft?.endParaId);
  } catch (err) {
    errors.push(err.message);
  }

  const note = String(draft?.note ?? '').trim();
  if (TYPE_RULES[type]?.note === 'required' && !note) errors.push('「其他」类型必须填写说明');

  let characterId = null;
  if (type === 'character') {
    characterId = String(draft?.characterId ?? '').trim();
    if (!characterId) errors.push('角色性格问题必须关联角色');
  }

  let reference = null;
  if (type === 'continuity') {
    const ref = draft?.reference;
    if (!ref?.chapterId || !ref?.paraId) {
      errors.push('前后对不上必须引用具体章节与段落');
    } else {
      const refChapter = state.chapters.find((c) => c.id === ref.chapterId);
      if (!refChapter) errors.push('被引用的章节不存在');
      else if (refChapter.id === chapter.id) errors.push('必须引用其他章节（前文），不能引用本章');
      else if (!refChapter.paragraphs.some((p) => p.id === ref.paraId)) errors.push('被引用的段落不存在');
      else reference = { chapterId: ref.chapterId, paraId: ref.paraId };
    }
  }

  let settingRef = null;
  if (type === 'fact') {
    const text = String(draft?.settingRef?.text ?? '').trim();
    if (!text) errors.push('与设定冲突必须写明是哪条设定');
    else settingRef = { text };
  }

  let focus = null;
  const focusText = String(draft?.focus?.text ?? '').trim();
  if (focusText) {
    if (!anchor) {
      errors.push('焦点选区无法定位到锚定段落');
    } else {
      const host = anchor.paragraphs.find((p) => p.text.includes(focusText));
      if (!host) errors.push('焦点选区必须落在锚定段落内');
      else focus = { paraId: host.id, text: focusText };
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    normalized: {
      type,
      severity,
      note,
      characterId,
      reference,
      settingRef,
      focus,
      startParaId: draft?.startParaId,
      endParaId: draft?.endParaId,
      anchor
    }
  };
}

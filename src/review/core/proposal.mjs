// 提案校验：模型输出必须落在允许的范围内，且每处改动都要有指向具体约束的理由。
import { TYPE_LABELS } from './annotation.mjs';
import { paraLabel } from './ids.mjs';
import { truncate } from './text.mjs';

export const MAX_COLLATERAL_BEFORE = 1;
export const MAX_COLLATERAL_AFTER = 1;

const VAGUE_ONLY = /^(更自然|更流畅|更通顺|更好|优化一下|优化|润色|更合理|读起来更顺)[。！!.,，\s]*$/;

/** 理由必须引用一个具体约束：批注 id、类型、说明、焦点句、角色、被引用原文或设定原文。 */
export function reasonCitesConstraint(reason, input) {
  const r = String(reason ?? '').trim();
  if (r.length < 12) return false;
  if (VAGUE_ONLY.test(r)) return false;
  const ann = input.annotation;
  const anchors = [
    ann.id,
    TYPE_LABELS[ann.type],
    ann.note,
    ann.focus?.text,
    ann.characterId,
    input.referencedExcerpt?.text ? truncate(input.referencedExcerpt.text, 20) : null,
    input.settingText ? truncate(input.settingText, 20) : null
  ].filter(Boolean);
  return anchors.some((a) => r.includes(a));
}

function emptyImpact() {
  return { primary: [], collateral: [], summary: '无改动' };
}

/**
 * 校验并规范化模型输出。
 * 超出连带上限的输出不会落成改动：统一转成「需要更大范围」的说明。
 */
export function validateProposalOutput(output, input, chapter) {
  const errors = [];
  if (!output || typeof output !== 'object') return { ok: false, errors: ['模型输出不是对象'] };

  const rawChanges = Array.isArray(output.changes) ? output.changes : [];
  const declaredWider = Boolean(output.needsWiderScope);
  const cannotSatisfy = output.cannotSatisfy ? String(output.cannotSatisfy).trim() : null;

  if (!rawChanges.length) {
    if (!declaredWider && !cannotSatisfy) errors.push('提案既没有改动，也没有无法满足的说明');
    return {
      ok: errors.length === 0,
      errors,
      normalized: { changes: [], needsWiderScope: declaredWider, cannotSatisfy, impact: emptyImpact() }
    };
  }

  if (declaredWider) {
    return {
      ok: errors.length === 0,
      errors,
      normalized: {
        changes: [],
        needsWiderScope: true,
        cannotSatisfy: cannotSatisfy ?? `模型要求超出连带上限（前后各 ${MAX_COLLATERAL_BEFORE} 段）的范围；请重新框选更大的段落范围。`,
        impact: emptyImpact()
      }
    };
  }

  const index = new Map(chapter.paragraphs.map((p, i) => [p.id, i]));
  const targetIds = new Set(input.target.map((p) => p.id));
  const targetIdx = input.target.map((p) => index.get(p.id)).filter((i) => i !== undefined);
  const startIndex = Math.min(...targetIdx);
  const endIndex = Math.max(...targetIdx);
  const finalized = new Set(input.finalizedBoundary?.finalizedParaIds ?? []);

  const seen = new Set();
  const normalized = [];
  let outOfRange = null;
  let beforeCount = 0;
  let afterCount = 0;

  rawChanges.forEach((chg, i) => {
    const paraId = chg?.paraId;
    const idx = index.get(paraId);
    if (idx === undefined) {
      errors.push(`第 ${i + 1} 处改动指向不存在的段落 ${paraId}`);
      return;
    }
    if (seen.has(paraId)) {
      errors.push(`段落 ${paraLabel(paraId)} 被重复修改`);
      return;
    }
    seen.add(paraId);

    if (input.targetOnly && !targetIds.has(paraId)) {
      outOfRange = paraId;
      return;
    }
    let kind;
    if (targetIds.has(paraId)) kind = 'primary';
    else if (idx === startIndex - 1) {
      kind = 'collateral';
      beforeCount++;
    } else if (idx === endIndex + 1) {
      kind = 'collateral';
      afterCount++;
    } else {
      outOfRange = paraId;
      return;
    }

    const para = chapter.paragraphs[idx];
    const before = String(chg?.before ?? '');
    const rawAfter = String(chg?.after ?? '');
    const after = input.targetOnly ? rawAfter.trim() : rawAfter;
    if (before !== para.text) errors.push(`${paraLabel(paraId)} 的提案原文与当前正文不一致`);
    if (!after.trim()) errors.push(`${paraLabel(paraId)} 的修订后文本为空`);
    else if (after === before) errors.push(`${paraLabel(paraId)} 的修订后文本与原文相同`);
    if (input.targetOnly && /[\r\n]/u.test(after)) errors.push(`${paraLabel(paraId)} 只能替换为一段正文`);
    if (finalized.has(paraId)) errors.push(`${paraLabel(paraId)} 已定稿，不能改动`);
    if (!reasonCitesConstraint(chg?.reason, input)) errors.push(`${paraLabel(paraId)} 的改动理由没有指向具体约束`);

    normalized.push({ paraId, kind, before, after, reason: String(chg?.reason ?? '').trim() });
  });

  if (outOfRange) {
    return {
      ok: errors.length === 0,
      errors,
      normalized: {
        changes: [],
        needsWiderScope: true,
        cannotSatisfy: `模型要求改动 ${paraLabel(outOfRange)}，${input.targetOnly ? '不在所选段落内' : `超出连带上限（前后各 ${MAX_COLLATERAL_BEFORE} 段）`}；请重新框选更大的段落范围。`,
        impact: emptyImpact()
      }
    };
  }

  if (beforeCount > MAX_COLLATERAL_BEFORE || afterCount > MAX_COLLATERAL_AFTER) {
    return {
      ok: errors.length === 0,
      errors,
      normalized: {
        changes: [],
        needsWiderScope: true,
        cannotSatisfy: `模型要求的连带修改超出上限（前后各 ${MAX_COLLATERAL_BEFORE} 段）；请重新框选更大的段落范围。`,
        impact: emptyImpact()
      }
    };
  }

  if (!normalized.some((c) => c.kind === 'primary')) errors.push('提案至少要改动被批注的段落');
  if (errors.length) return { ok: false, errors };

  const primary = normalized.filter((c) => c.kind === 'primary').map((c) => c.paraId);
  const collateral = normalized.filter((c) => c.kind === 'collateral').map((c) => c.paraId);
  const summary = `主改 ${primary.length} 段（${primary.map(paraLabel).join('、')}）`
    + (collateral.length
      ? `；连带 ${collateral.length} 段（${collateral.map(paraLabel).join('、')}），需单独接受`
      : '；无连带');

  return {
    ok: true,
    errors: [],
    normalized: { changes: normalized, needsWiderScope: false, cannotSatisfy, impact: { primary, collateral, summary } }
  };
}

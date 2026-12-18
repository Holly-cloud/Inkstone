// 本机确定性原创性检查：只能发现与已存范本的连续字面重合、8-gram 覆盖率与禁用清单命中，不能证明原创。
import { splitParagraphs } from '../review/core/text.mjs';
import { techniqueProjection } from './model.mjs';
import { techniqueSourceText } from './source-cache.mjs';

export const ORIGINALITY_LIMITS = Object.freeze({ hardLength: 30, ackLength: 15, gram: 8, coverage: 0.015 });

export const normalizeOriginalityText = (text) => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function paragraphRanges(body) {
  const paragraphs = splitParagraphs(body);
  const ranges = [];
  let normalized = '';
  paragraphs.forEach((text, index) => {
    const part = normalizeOriginalityText(text);
    if (!part) return;
    ranges.push({ start: normalized.length, end: normalized.length + part.length, paragraph: index + 1 });
    normalized += part;
  });
  return { normalized, ranges, paragraphs };
}

function paragraphAt(ranges, offset) {
  const hit = ranges.find((range) => offset >= range.start && offset < range.end);
  return hit?.paragraph ?? 1;
}

function gramIndex(normalized, gram) {
  const index = new Map();
  const cap = 16;
  for (let i = 0; i + gram <= normalized.length; i++) {
    const key = normalized.slice(i, i + gram);
    const list = index.get(key);
    if (list) { if (list.length < cap) list.push(i); }
    else index.set(key, [i]);
  }
  return index;
}

function longestOverlap(bodyNorm, sourceNorm, gram) {
  if (bodyNorm.length < gram || sourceNorm.length < gram) return { maxRun: 0, start: 0, coverage: 0, firstHit: 0 };
  const index = gramIndex(sourceNorm, gram);
  const totalGrams = bodyNorm.length - gram + 1;
  let hits = 0, maxRun = 0, bestStart = 0, firstHit = -1;
  for (let i = 0; i + gram <= bodyNorm.length; i++) {
    const positions = index.get(bodyNorm.slice(i, i + gram));
    if (!positions) continue;
    hits += 1;
    if (firstHit < 0) firstHit = i;
    for (const pos of positions) {
      let length = gram;
      while (i + length < bodyNorm.length && pos + length < sourceNorm.length && bodyNorm[i + length] === sourceNorm[pos + length]) {
        length += 1;
        if (length > 400) break;
      }
      if (length > maxRun) { maxRun = length; bestStart = i; }
    }
  }
  return { maxRun, start: bestStart, coverage: totalHitsCoverage(hits, totalGrams), firstHit };
}

const totalHitsCoverage = (hits, total) => (total > 0 ? hits / total : 0);

function findingKey(finding) {
  return finding.rule + ':' + finding.paragraph + ':' + finding.excerpt;
}

export { findingKey as originalityFindingKey };

export function originalityBlocked(report) {
  return Boolean(report?.findings?.some((item) => item.level === 'hard'));
}

export function originalityHardFindings(report) {
  return report?.findings?.filter((item) => item.level === 'hard') ?? [];
}

export function ackOriginality(report, key, reason) {
  const text = String(reason ?? '').trim();
  if (!text) throw new Error('保留理由不能为空。');
  const findings = report?.findings ?? [];
  if (!findings.some((item) => item.level === 'ack' && findingKey(item) === key)) throw new Error('这条提示不需要保留理由，或已随候选变化。');
  return { findings, acks: { ...(report?.acks ?? {}), [key]: text.slice(0, 400) } };
}

export function checkOriginality(body, { cards = [], sources = new Map(), ownNames = [] } = {}) {
  const findings = [];
  const { normalized, ranges, paragraphs } = paragraphRanges(body);
  const own = new Set(ownNames.map((name) => String(name ?? '').trim()).filter(Boolean));
  const limit = ORIGINALITY_LIMITS;
  const seenAvoid = new Set();
  for (const card of cards) {
    const sourceText = card.sourceId && sources?.get ? sources.get(card.sourceId) : null;
    if (typeof sourceText === 'string' && sourceText.trim() && normalized.length >= limit.gram) {
      const sourceNorm = normalizeOriginalityText(sourceText);
      const { maxRun, start, coverage, firstHit } = longestOverlap(normalized, sourceNorm, limit.gram);
      const anchor = maxRun > 0 ? start : Math.max(0, firstHit);
      const paragraph = paragraphAt(ranges, anchor);
      const excerpt = (paragraphs[paragraph - 1] ?? '').trim().slice(0, 80);
      if (maxRun >= limit.hardLength) {
        findings.push({ level: 'hard', rule: 'originality-overlap', paragraph, excerpt, matched: maxRun,
          message: '与已存范本连续重合 ' + maxRun + ' 字（硬阈值 ' + limit.hardLength + ' 字），请改写该句段并保留原有剧情与信息。' });
      } else if (maxRun >= limit.ackLength || coverage > limit.coverage) {
        findings.push({ level: 'ack', rule: 'originality-overlap', paragraph, excerpt, matched: maxRun,
          message: maxRun >= limit.ackLength
            ? '与已存范本连续重合 ' + maxRun + ' 字（' + limit.ackLength + '–' + (limit.hardLength - 1) + ' 字提示区间），请核对是否照搬。'
            : '与已存范本 8-gram 覆盖率 ' + (coverage * 100).toFixed(1) + '%（超过 ' + (limit.coverage * 100).toFixed(1) + '%），请核对是否照搬。' });
      }
    }
    for (const term of Array.isArray(card.avoid) ? card.avoid : []) {
      const clean = typeof term === 'string' ? term.trim() : '';
      if (clean.length < 2 || own.has(clean) || seenAvoid.has(clean)) continue;
      if (!body.includes(clean)) continue;
      seenAvoid.add(clean);
      const index = paragraphs.findIndex((text) => text.includes(clean));
      findings.push({ level: 'ack', rule: 'originality-avoid', paragraph: index >= 0 ? index + 1 : 1,
        excerpt: index >= 0 ? paragraphs[index].trim().slice(0, 80) : clean,
        matched: clean.length, message: '正文出现了禁用照搬清单中的词句，请核对是否取自范本。' });
    }
  }
  // §13.4：禁用清单命中与任意原文重合同现时合并升级为硬性阻断；单独禁用清单仍只提示。
  const hasOverlap = findings.some((item) => item.rule === 'originality-overlap');
  const hasAvoid = findings.some((item) => item.rule === 'originality-avoid');
  if (hasOverlap && hasAvoid) {
    for (const item of findings) {
      item.level = 'hard';
      if (item.rule === 'originality-avoid') item.message = '正文出现了禁用照搬清单中的词句，并与范本原文重合同现，已合并为硬性阻断；请改写命中句段或调整技法卡。';
      else item.message = item.message.replace(/。$/u, '') + '；同时命中禁用照搬清单，已并入硬性阻断。';
    }
  }
  return { findings, acks: {} };
}

// 助手保存/续写与正式修复共用的硬性原创性闸；ack 级提示与禁用清单单独命中不阻断。
export function originalityGate(book, chapter, body) {
  const report = chapterOriginalityReport(book, chapter, body);
  if (!originalityBlocked(report)) return { blocked: false, report, message: '' };
  const hard = report.findings.filter((item) => item.level === 'hard');
  const overlapMax = hard.filter((item) => item.rule === 'originality-overlap').reduce((max, item) => Math.max(max, item.matched || 0), 0);
  const detail = overlapMax
    ? '最长重合 ' + overlapMax + ' 字' + (hard.some((item) => item.rule === 'originality-avoid') ? '并命中禁用清单' : '')
    : '含禁用清单硬项';
  return { blocked: true, report, message: '正文与已存范本存在硬性原创性冲突（' + detail + '），未写入正本；请改写命中句段，或停用相关技法卡后重试。' };
}

// 以本章实际带入的卡（经投影白名单）和本机缓存的范本原文做检查；原文已删或手工卡只做禁用清单检查。
export function chapterOriginalityReport(book, chapter, body) {
  const projection = techniqueProjection(book, chapter);
  const cards = projection?.cards ?? [];
  if (!cards.length) return { findings: [], acks: {} };
  const sources = new Map();
  for (const card of cards) if (card.sourceId) sources.set(card.sourceId, techniqueSourceText(book.id, card.sourceId));
  const ownNames = (book.entries ?? []).filter((item) => item.group === '人物' && item.name).map((item) => item.name);
  return checkOriginality(body, { cards, sources, ownNames });
}

// 范本分块与拆解回包校验（主进程持有范本原文时执行）：只收逐字命中的证据与抽象形成逻辑。
import { TECHNIQUE_SCOPES, SCOPE_LABELS } from './model.mjs';

export const CHUNK_TARGET_CHARS = 7500;
export const CHUNK_OVERLAP_CHARS = 250;
export const MAX_EXTRACT_ITEMS = 5;
export const MAX_EVIDENCE = 3;
export const MAX_QUOTE_CHARS = 80;

const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const cleanList = (value, max, itemMax) => [...new Set((Array.isArray(value) ? value : []).map((item) => clean(item, itemMax)).filter(Boolean))].slice(0, max);
const LOGIC_LIMITS = { setup: 110, expectation: 110, pressure: 110, trigger: 110, payoff: 110, change: 110, hook: 110, lengthHint: 60, formula: 150 };

function sourceSegments(text) {
  const segments = [];
  const paragraphs = String(text ?? '').replace(/\r\n?/gu, '\n').split(/\n+/u).map((part) => part.trim()).filter(Boolean);
  for (const paragraph of paragraphs) {
    if (paragraph.length <= CHUNK_TARGET_CHARS) { segments.push(paragraph); continue; }
    for (let start = 0; start < paragraph.length; start += CHUNK_TARGET_CHARS) {
      segments.push(paragraph.slice(start, start + CHUNK_TARGET_CHARS));
    }
  }
  return segments;
}

// 约 6,000–8,000 字一块，相邻块重叠约 200–300 字（按整段回退），保留跨段铺垫。
export function sourceChunks(text) {
  const segments = sourceSegments(String(text ?? ''));
  const chunks = [];
  if (!segments.length) return chunks;
  let start = 0;
  while (start < segments.length) {
    let end = start, chars = 0;
    while (end < segments.length) {
      const next = chars + (end > start ? 1 : 0) + segments[end].length;
      if (end > start && next > CHUNK_TARGET_CHARS) break;
      chars = next;
      end += 1;
    }
    const paragraphs = segments.slice(start, end);
    const chunkText = paragraphs.join('\n');
    chunks.push({ index: chunks.length, paragraphs, text: chunkText, chars: chunkText.length });
    if (end >= segments.length) break;
    let nextStart = end, tail = 0;
    while (nextStart > start + 1 && tail + segments[nextStart - 1].length + 1 <= CHUNK_OVERLAP_CHARS) {
      tail += segments[nextStart - 1].length + 1;
      nextStart -= 1;
    }
    if (nextStart === end && end - start > 1) nextStart = end - 1;
    start = nextStart;
  }
  return chunks;
}

export function chunkPlan(text) {
  const chunks = sourceChunks(text);
  return chunks.map((chunk, index) => ({ index, chars: chunk.chars, paragraphs: chunk.paragraphs.length,
    overlapChars: index ? Math.min(CHUNK_OVERLAP_CHARS, chunks[index - 1].chars) : 0 }));
}

export function chunkPromptInput(chunk, chunkCount, repairErrors = []) {
  return {
    chunkIndex: chunk.index, chunkCount,
    paragraphs: chunk.paragraphs.map((text, index) => ({ paragraph: index + 1, text })),
    ...(repairErrors.length ? { repairErrors } : {}),
  };
}

function quotedTerms(text) {
  const terms = [];
  for (const match of String(text ?? '').matchAll(/[「『“"《]([^」』”"》]{2,24})[」』”"》]/gu)) {
    const term = match[1].trim();
    if (term.length >= 2) terms.push(term);
  }
  return terms;
}

function normalizeEvidence(rawEvidence, chunk) {
  if (!Array.isArray(rawEvidence) || rawEvidence.length < 1 || rawEvidence.length > MAX_EVIDENCE) return { evidence: [], error: '证据需要 1–3 条原文短引' };
  const evidence = [];
  for (const row of rawEvidence) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return { evidence: [], error: '证据格式无效' };
    const paragraph = Number.isInteger(row.paragraph) ? row.paragraph : NaN;
    const quote = typeof row.quote === 'string' ? row.quote.trim() : '';
    if (!Number.isInteger(paragraph) || paragraph < 1 || paragraph > chunk.paragraphs.length) return { evidence: [], error: '证据段落编号不在本块范围' };
    if (!quote || quote.length > MAX_QUOTE_CHARS) return { evidence: [], error: '证据短引为空或超过 ' + MAX_QUOTE_CHARS + ' 字' };
    const text = chunk.paragraphs[paragraph - 1];
    if (!text.includes(quote)) return { evidence: [], error: '证据短引未逐字命中对应段落' };
    evidence.push({ paragraph, quote, position: evidence.length });
  }
  return { evidence, error: '' };
}

export function validateTechniqueExtraction(raw, chunk) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { items: [], errors: ['回包不是 JSON 对象'], rejected: 0 };
  if (!Array.isArray(raw.items)) return { items: [], errors: ['回包缺少 items 数组'], rejected: 0 };
  if (raw.items.length > MAX_EXTRACT_ITEMS) return { items: [], errors: ['items 超过 ' + MAX_EXTRACT_ITEMS + ' 条'], rejected: 0 };
  const items = [], rejectedReasons = [];
  const sourceQuoted = quotedTerms(chunk.paragraphs.join('\n'));
  for (const row of raw.items) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) { rejectedReasons.push('卡片不是对象'); continue; }
    const title = clean(row.title, 40);
    const type = clean(row.type, 20);
    const scope = row.scope;
    const logicRaw = row.logic && typeof row.logic === 'object' && !Array.isArray(row.logic) ? row.logic : {};
    const logic = {};
    for (const [key, limit] of Object.entries(LOGIC_LIMITS)) logic[key] = clean(logicRaw[key], limit);
    if (!logic.formula && typeof row.formula === 'string') logic.formula = clean(row.formula, LOGIC_LIMITS.formula);
    logic.emotion = cleanList(logicRaw.emotion, 8, 12);
    logic.rhythm = (Array.isArray(logicRaw.rhythm) ? logicRaw.rhythm : []).map(Number)
      .filter((value) => Number.isFinite(value) && value >= 0 && value <= 100).map(Math.round).slice(0, 8);
    if (!title || title.length < 2) { rejectedReasons.push('缺少名称'); continue; }
    if (!type || type.length < 2) { rejectedReasons.push('缺少类型'); continue; }
    if (!TECHNIQUE_SCOPES.includes(scope)) { rejectedReasons.push('粒度不在 ' + Object.values(SCOPE_LABELS).join('/') + ' 范围内'); continue; }
    for (const key of ['setup', 'expectation', 'payoff', 'formula']) {
      if (!logic[key] || logic[key].length < 2) { rejectedReasons.push('缺少必填逻辑字段：' + key); break; }
    }
    if (!['setup', 'expectation', 'payoff', 'formula'].every((key) => logic[key] && logic[key].length >= 2)) continue;
    const avoid = cleanList(row.avoid, 20, 40);
    const checkEvidence = normalizeEvidence(row.evidence, chunk);
    if (checkEvidence.error) { rejectedReasons.push(checkEvidence.error); continue; }
    const quoted = [...new Set([...quotedTerms(checkEvidence.evidence.map((item) => item.quote).join(' ')), ...sourceQuoted])];
    const badTerm = [...avoid, ...quoted].find((term) => term.length >= 2 && logic.formula.includes(term));
    if (badTerm) { rejectedReasons.push('可迁移公式包含具体专名或禁用照搬词'); continue; }
    items.push({ title, scope, type, tags: cleanList(row.tags, 8, 16), logic, avoid, evidence: checkEvidence.evidence });
  }
  if (rejectedReasons.length && !items.length && raw.items.length) { errors.push('全部条目未通过校验：' + rejectedReasons.slice(0, 2).join('；')); }
  return { items, errors, rejected: rejectedReasons.length, rejectedReasons };
}

export function extractionIsValid(result, chunk) {
  return validateTechniqueExtraction(result, chunk).errors.length === 0;
}

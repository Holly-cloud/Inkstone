// 全局手动「AI 重读」：按正文指纹扫描改动章节，逐章（长章分块）读取当前完整正文，全部块成功才标记完成。
import { id } from '../chapters/chapter-model.js';
import { fingerprint } from '../review/core/ids.mjs';
import { materialChars, normalizeMaterialText, utf8Bytes } from './material.js';
import { MODEL_INPUT_LIMIT, MODEL_INPUT_RESERVE } from './material-context.js';
import { formalBasis, isFormal, preparationEditLocked } from './formal-production.js';
import { applyFormalHandoff, outgoingHandoffs, stageHandoff, writingFingerprint } from './formal-writing.js';
import { writingLibrary } from '../story-library/formal-library.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { PREP_GROUPS, MAX_PROPOSALS_PER_CHUNK, MAX_PROPOSALS_PER_GROUP, prepContextFor, normalizePrepProposals, normalizePrepObservations, commitPrepBatch, pendingProposals, prepInvalid } from './prep-proposals.js';
import { normalizeReferenceScope } from './references.js';

export const PREP_REREAD_CHUNK_CHARS = 30000;
export const PREP_REREAD_CHUNK_OVERLAP_CHARS = 600;
export const PREP_REREAD_SCOPE = Object.freeze([...PREP_GROUPS]);
const nowIso = () => new Date().toISOString();
const hardLimit = () => MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE;
const chapterById = (book, chapterId) => (book.chapters ?? []).find((chapter) => chapter.id === chapterId) ?? null;

export function prepBodyFingerprint(chapter) {
  return fingerprint(normalizeMaterialText(chapter?.body ?? ''));
}
export function prepRereadNeeded(chapter) {
  if (!String(chapter?.body ?? '').trim()) return false;
  const recorded = chapter?.prepReread;
  return !recorded || recorded.bodyFingerprint !== prepBodyFingerprint(chapter);
}
export function prepChunkCount(chars, maxChars = PREP_REREAD_CHUNK_CHARS, overlap = PREP_REREAD_CHUNK_OVERLAP_CHARS) {
  const total = Math.max(0, Number(chars) || 0);
  if (!total) return 0;
  if (total <= maxChars) return 1;
  const step = Math.max(1, maxChars - Math.min(overlap, Math.floor(maxChars / 4)));
  return 1 + Math.ceil((total - maxChars) / step);
}
// 按当前完整正文顺序分块：每块带重叠上下文与全局字符范围，覆盖全文，不截断、不取末尾。
export function prepRereadChunks(body, { maxChars = PREP_REREAD_CHUNK_CHARS, overlapChars = PREP_REREAD_CHUNK_OVERLAP_CHARS } = {}) {
  const text = String(body ?? '');
  if (!text.trim()) return [];
  const overlap = Math.min(overlapChars, Math.floor(maxChars / 4));
  if (text.length <= maxChars) return [{ index: 0, total: 1, startChar: 0, endChar: text.length, overlapStart: 0, text }];
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(text.length, start + maxChars);
    chunks.push({ index: chunks.length, startChar: start, endChar: end, overlapStart: start, text: text.slice(start, end) });
    if (end >= text.length) break;
    const nextStart = Math.max(0, end - overlap);
    if (nextStart <= start) break;
    start = nextStart;
  }
  chunks.forEach((chunk, index) => { chunk.index = index; chunk.total = chunks.length; });
  return chunks;
}

function scrubSecrets(secrets, text) {
  return secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), String(text ?? ''));
}
function presentNamesFor(book, chapter) {
  const people = new Map((book.entries ?? []).filter((entry) => entry.group === '人物' && entry.name?.trim()).map((entry) => [entry.id, entry.name.trim()]));
  const names = new Set();
  const add = (key) => { const name = people.get(key); if (name) names.add(name); };
  add(chapter.povId);
  for (const key of chapter.referenceIds ?? []) add(key);
  for (const action of chapter.planMeta?.actions ?? []) add(action?.actorId);
  const sample = [chapter.beat ?? '', chapter.writingBrief ?? '', String(chapter.body ?? '').slice(-1600)].join('\n');
  for (const name of people.values()) if (sample.includes(name)) names.add(name);
  return [...names].slice(0, 20);
}
function planChunks(body, buildInput) {
  const text = String(body ?? '');
  if (!text.trim()) return [];
  const limit = hardLimit();
  let maxChars = PREP_REREAD_CHUNK_CHARS;
  for (let attempt = 0; attempt < 7; attempt++) {
    const chunks = prepRereadChunks(text, { maxChars, overlapChars: PREP_REREAD_CHUNK_OVERLAP_CHARS });
    const built = chunks.map((chunk) => ({ chunk, input: buildInput(chunk) }));
    const oversized = built.find((row) => utf8Bytes(JSON.stringify(row.input)) > limit);
    if (!oversized) return built;
    const ratio = limit / utf8Bytes(JSON.stringify(oversized.input));
    maxChars = Math.max(800, Math.floor(maxChars * Math.min(0.8, ratio * 0.95)));
  }
  throw Object.assign(new Error('写作准备资料过长，无法把正文完整分块发送；请先精简资料后再重读。'), { failureCode: 'operation' });
}
function chapterBase(book, chapter, scrub) {
  const p = book.production;
  const formalPlan = Boolean(p?.plan && p.plan.status === 'confirmed');
  const keys = formalPlan ? outgoingHandoffs(book, chapter).map(({ key, category, value }) => ({ key, category, value: scrub(value) })) : [];
  const present = formalPlan ? presentNamesFor(book, chapter) : [];
  let currentLibrary;
  try { currentLibrary = formalPlan ? writingLibrary(book, scrub) : undefined; } catch { currentLibrary = undefined; }
  return { keys, present, currentLibrary, prepContext: prepContextFor(book, chapter) };
}
function chapterPrepInput(book, chapter, chunk, base) {
  const secrets = Array.isArray(book.threads) ? protectedSecrets(book, chapter) : [];
  const text = scrubSecrets(secrets, chunk.text);
  return {
    protocol: 2, mode: 'prep-update',
    projectId: book.id, chapterId: chapter.id, revision: chapter.version,
    planVersion: book.production?.planVersion ?? 0,
    source: { type: 'chapter', chapterId: chapter.id, revision: chapter.version, chunkIndex: chunk.index, chunkCount: chunk.total, range: { startChar: chunk.startChar, endChar: chunk.endChar }, overlapStart: chunk.overlapStart },
    scope: PREP_REREAD_SCOPE,
    keys: base.keys,
    present: base.present,
    prepContext: base.prepContext,
    chunk: { index: chunk.index, total: chunk.total, startChar: chunk.startChar, endChar: chunk.endChar, overlapStart: chunk.overlapStart, text },
    ...(base.currentLibrary ? { currentLibrary: base.currentLibrary } : {}),
  };
}
export function prepRereadPlan(book, chapter) {
  const secrets = Array.isArray(book.threads) ? protectedSecrets(book, chapter) : [];
  const body = scrubSecrets(secrets, chapter.body ?? '');
  if (!body.trim()) return [];
  const base = chapterBase(book, chapter, (text) => scrubSecrets(secrets, text));
  return planChunks(body, (chunk) => chapterPrepInput(book, chapter, chunk, base));
}
export function prepRereadInput(book, chapter, chunkIndex) {
  const plan = prepRereadPlan(book, chapter);
  const entry = plan[chunkIndex];
  if (!entry) throw Object.assign(new Error('要重读的分块不存在。'), { failureCode: 'operation' });
  return entry.input;
}
export function prepRereadFingerprint(book, chapter, chunkIndex) {
  return writingFingerprint(prepRereadInput(book, chapter, chunkIndex));
}

// 范文分析走同一 prep-update 管线，scope 在本地强制（⑤写作规则永不包含）。
function referencePrepInput(book, reference, chunk) {
  return {
    protocol: 2, mode: 'prep-update',
    projectId: book.id, referenceId: reference.id, revision: reference.updatedAt,
    planVersion: book.production?.planVersion ?? 0,
    source: { type: 'reference', referenceId: reference.id, title: reference.title ?? '', revision: reference.updatedAt, chunkIndex: chunk.index, chunkCount: chunk.total, range: { startChar: chunk.startChar, endChar: chunk.endChar }, overlapStart: chunk.overlapStart },
    scope: normalizeReferenceScope(reference.scope),
    prepContext: prepContextFor(book, null),
    chunk: { index: chunk.index, total: chunk.total, startChar: chunk.startChar, endChar: chunk.endChar, overlapStart: chunk.overlapStart, text: chunk.text },
  };
}
export function prepReferencePlan(book, reference) {
  const text = String(reference?.rawText ?? '');
  if (!text.trim()) return [];
  return planChunks(text, (chunk) => referencePrepInput(book, reference, chunk));
}
export function prepReferenceInput(book, referenceId, chunkIndex) {
  const reference = (book.references ?? []).find((row) => row.id === referenceId);
  if (!reference) throw Object.assign(new Error('范文不存在或已删除。'), { failureCode: 'operation' });
  const plan = prepReferencePlan(book, reference);
  const entry = plan[chunkIndex];
  if (!entry) throw Object.assign(new Error('要分析的分块不存在。'), { failureCode: 'operation' });
  return entry.input;
}
export function prepReferenceFingerprint(book, referenceId, chunkIndex) {
  return writingFingerprint(prepReferenceInput(book, referenceId, chunkIndex));
}

const CONTINUITY_FACT_LIMIT = 40;
const CONTINUITY_CHAR_LIMIT = 16;
const CONTINUITY_MENTION_LIMIT = 8;
function normalizeContinuityFields(result) {
  const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) : []);
  return {
    handoffs: list(result?.handoffs).map((item) => ({ key: typeof item.key === 'string' ? item.key : '', status: typeof item.status === 'string' ? item.status : 'unknown', value: typeof item.value === 'string' ? item.value.slice(0, 400) : '', quote: typeof item.quote === 'string' ? item.quote.slice(0, 400) : '' })).filter((item) => item.key),
    facts: list(result?.facts).slice(0, CONTINUITY_FACT_LIMIT).map((item) => ({ kind: typeof item.kind === 'string' ? item.kind.slice(0, 40) : '', claim: typeof item.claim === 'string' ? item.claim.slice(0, 400) : '', quote: typeof item.quote === 'string' ? item.quote.slice(0, 400) : '' })),
    characters: list(result?.characters).slice(0, CONTINUITY_CHAR_LIMIT).map((item) => ({ ...item, quote: typeof item.quote === 'string' ? item.quote.slice(0, 400) : '' })),
    mentions: list(result?.mentions).slice(0, CONTINUITY_MENTION_LIMIT).map((item) => ({ ...item, quote: typeof item.quote === 'string' ? item.quote.slice(0, 400) : '' })),
  };
}

// 校验单块 prep-update 回包：缺少 prepProposals 判协议失败；范文超范围/规则字段直接拒收。
export function validatePrepChunkResult(book, sourceSpec, chunkIndex, result) {
  const isReference = sourceSpec.type === 'reference';
  const reference = isReference ? (book.references ?? []).find((row) => row.id === sourceSpec.referenceId) : null;
  const chapter = isReference ? null : chapterById(book, sourceSpec.chapterId);
  if (isReference && !reference) throw prepInvalid('范文不存在或已删除。');
  if (!isReference && !chapter) throw prepInvalid('章节不存在。');
  const plan = isReference ? prepReferencePlan(book, reference) : prepRereadPlan(book, chapter);
  const entry = plan[chunkIndex];
  if (!entry) throw prepInvalid('分块不存在。');
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw prepInvalid('回包格式无效。');
  if (!Array.isArray(result.prepProposals)) throw prepInvalid('prep-update 回包缺少 prepProposals 列表。');
  const source = {
    type: sourceSpec.type,
    ...(isReference ? { referenceId: reference.id, title: reference.title ?? '' } : { chapterId: chapter.id }),
    revision: isReference ? reference.updatedAt : chapter.version,
    chunkIndex, chunkCount: entry.chunk.total,
  };
  const scope = isReference ? normalizeReferenceScope(reference.scope) : PREP_REREAD_SCOPE;
  const normalized = normalizePrepProposals(result.prepProposals, {
    batchId: sourceSpec.batchId ?? '', chunkPrefix: 'c' + chunkIndex + '-', source, scope,
    sourceText: entry.chunk.text, planVersion: book.production?.planVersion ?? 0,
  });
  const observations = normalizePrepObservations(result.observations, { source, sourceText: entry.chunk.text });
  const continuity = isReference ? { handoffs: [], facts: [], characters: [], mentions: [] } : normalizeContinuityFields(result);
  return { chunkIndex, chunkCount: entry.chunk.total, range: { startChar: entry.chunk.startChar, endChar: entry.chunk.endChar }, proposals: normalized.proposals, rejected: normalized.rejected, observations, continuity };
}

const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function dedupeBy(rows, keyOf) {
  const seen = new Set(), out = [];
  for (const row of rows) { const key = keyOf(row); if (seen.has(key)) continue; seen.add(key); out.push(row); }
  return out;
}
function mergeHandoffs(chunkResults) {
  const map = new Map();
  for (const row of chunkResults) for (const item of row.continuity?.handoffs ?? []) {
    if (!item || typeof item.key !== 'string' || !item.key) continue;
    const status = ['same', 'different', 'missing', 'unknown'].includes(item.status) ? item.status : 'unknown';
    const entry = { key: item.key, status, value: status === 'same' || status === 'different' ? String(item.value ?? '').trim().slice(0, 400) : '', quote: String(item.quote ?? '').trim().slice(0, 400) };
    const existing = map.get(item.key);
    if (!existing) { map.set(item.key, entry); continue; }
    if (existing.status === 'unknown' && status !== 'unknown') { map.set(item.key, entry); continue; }
    if (status === 'unknown') continue;
    if (existing.status !== status || existing.value !== entry.value) map.set(item.key, { key: item.key, status: 'unknown', value: '', quote: '' });
  }
  return [...map.values()];
}
// 合并多块结果：同字段不同值标冲突（不采用末块优先），连续性字段去重合并保留全部出处。
export function mergePrepChunkResults(book, chapter, chunkResults) {
  const proposals = [];
  const observations = [];
  const byField = new Map();
  for (const row of chunkResults) {
    for (const proposal of row.proposals ?? []) {
      if (proposal.op === 'add' || (proposal.group === 'extras' && proposal.targetType === 'observation')) { proposals.push(proposal); continue; }
      const key = [proposal.group, proposal.targetType, proposal.targetId, proposal.field].join('|');
      const existing = byField.get(key);
      if (!existing) { byField.set(key, proposal); proposals.push(proposal); continue; }
      if (sameJson(existing.value, proposal.value)) continue;
      if (!existing.issue) existing.issue = 'chunk-conflict';
      proposal.issue = 'chunk-conflict';
      proposals.push(proposal);
    }
    for (const observation of row.observations ?? []) if (!observations.some((item) => item.text === observation.text && item.source?.quote === observation.source?.quote)) observations.push(observation);
  }
  const continuity = {
    handoffs: mergeHandoffs(chunkResults),
    facts: dedupeBy(chunkResults.flatMap((row) => row.continuity?.facts ?? []), (item) => JSON.stringify([item.kind, item.claim, item.quote])).slice(0, 120),
    characters: dedupeBy(chunkResults.flatMap((row) => row.continuity?.characters ?? []), (item) => JSON.stringify([item.name, item.quote])).slice(0, 48),
    mentions: dedupeBy(chunkResults.flatMap((row) => row.continuity?.mentions ?? []), (item) => JSON.stringify([item.name, item.quote])).slice(0, 24),
  };
  return { proposals, observations, continuity, chunks: chunkResults.map((row) => ({ chunkIndex: row.chunkIndex, chunkCount: row.chunkCount, range: row.range, proposalCount: row.proposals?.length ?? 0 })) };
}

export function scanPrepReread(book) {
  const chapters = [];
  for (const [index, chapter] of (book.chapters ?? []).entries()) {
    if (!prepRereadNeeded(chapter)) continue;
    const body = normalizeMaterialText(chapter.body ?? '');
    const calls = Math.max(1, prepChunkCount(body.length));
    chapters.push({ chapterId: chapter.id, index, title: chapter.title, chars: materialChars(chapter.body ?? ''), bytes: utf8Bytes(chapter.body ?? ''), calls });
  }
  return {
    chapters,
    totalChars: chapters.reduce((sum, row) => sum + row.chars, 0),
    totalCalls: chapters.reduce((sum, row) => sum + row.calls, 0),
  };
}
// 阻断启动新重读：运行中任务、暂停正文批次、待确认提案或冲突。
export function prepRereadBlockers(book, runtime = false) {
  if (!book) return '没有打开的作品。';
  const p = book.production;
  if (preparationEditLocked(book, runtime)) return 'AI 正在运行其他任务，请等待结束后再点「AI 重读」。';
  if (p?.writingBatch?.state === 'paused') return '有暂停的正文批次，请先继续或取消批次，再开始 AI 重读。';
  const pending = pendingProposals(book);
  if (pending.length) return '还有 ' + pending.length + ' 条待确认的写作准备更新，请先处理后再开始新的重读。';
  if (book.migration?.analysis?.state === 'running' || book.migration?.mappingRunning === true) return 'AI 正在分析旧书，请稍后再试。';
  return '';
}

export function stagePrepRereadChapter(book, { batchId, chapterId, version, revision, chunkResults }) {
  const chapter = chapterById(book, chapterId);
  if (!chapter || chapter.version !== version || chapter.version !== revision) throw new Error('章节已变化，未保存本次重读结果。');
  const merged = mergePrepChunkResults(book, chapter, chunkResults);
  book.prepPendingReread ??= [];
  const record = { id: 'reread-' + id(), batchId, chapterId, version, revision, merged, at: nowIso() };
  book.prepPendingReread = book.prepPendingReread.filter((row) => !(row.batchId === batchId && row.chapterId === chapterId));
  book.prepPendingReread.push(record);
  if (book.prepPendingReread.length > 60) book.prepPendingReread.splice(0, book.prepPendingReread.length - 60);
  return record;
}
export function stageReferencePrepResults(book, { batchId, referenceId, revision, chunkResults }) {
  const reference = (book.references ?? []).find((row) => row.id === referenceId);
  if (!reference || reference.updatedAt !== revision) throw new Error('范文已变化，未保存本次分析结果。');
  const merged = mergePrepChunkResults(book, null, chunkResults);
  book.prepPendingReread ??= [];
  const record = { id: 'refprep-' + id(), batchId, referenceId, revision, merged, at: nowIso() };
  book.prepPendingReread = book.prepPendingReread.filter((row) => !(row.batchId === batchId && row.referenceId === referenceId));
  book.prepPendingReread.push(record);
  if (book.prepPendingReread.length > 60) book.prepPendingReread.splice(0, book.prepPendingReread.length - 60);
  return record;
}
// 统一提交已暂存的重读结果：一次提交，planVersion 至多增一次；成功章才写 prepReread。
export function commitStagedPrepReread(book, { batchId, source } = {}) {
  const staged = (book.prepPendingReread ?? []).filter((row) => !batchId || row.batchId === batchId);
  if (!staged.length) return { batchId: batchId ?? '', applied: 0, pending: 0, rejected: 0, stale: 0, planVersion: book.production?.planVersion ?? 0, historyId: '', committedChapters: [], observations: [] };
  const commitBatchId = batchId || staged[0].batchId || ('reread-' + id());
  const proposals = [];
  const observations = [];
  const chapterRecords = [];
  for (const row of staged) {
    if (row.chapterId) {
      const chapter = chapterById(book, row.chapterId);
      if (!chapter || chapter.version !== row.version) continue;
      chapterRecords.push(row);
      for (const proposal of row.merged.proposals) proposals.push({ ...proposal, batchId: commitBatchId });
      observations.push(...row.merged.observations);
    } else if (row.referenceId) {
      const reference = (book.references ?? []).find((item) => item.id === row.referenceId);
      if (!reference || reference.updatedAt !== row.revision) continue;
      for (const proposal of row.merged.proposals) proposals.push({ ...proposal, batchId: commitBatchId });
      observations.push(...row.merged.observations);
    }
  }
  const result = commitPrepBatch(book, { batchId: commitBatchId, proposals, observations, source: source ?? { type: 'chapter' } });
  const p = book.production;
  for (const row of chapterRecords) {
    const chapter = chapterById(book, row.chapterId);
    if (!chapter) continue;
    if (p?.plan && String(chapter.body ?? '').trim()) {
      const continuity = row.merged.continuity;
      const hasContinuity = continuity && ((continuity.handoffs?.length ?? 0) + (continuity.facts?.length ?? 0) + (continuity.characters?.length ?? 0) + (continuity.mentions?.length ?? 0) > 0);
      if (hasContinuity) {
        try {
          const review = stageHandoff(book, chapter, { handoffs: continuity.handoffs ?? [], facts: continuity.facts ?? [], characters: continuity.characters ?? [], mentions: continuity.mentions ?? [] });
          applyFormalHandoff(book, chapter, review);
        } catch { /* 连续性证据不合法时不阻断写作准备提案提交 */ }
      }
    }
    chapter.prepReread = { bodyFingerprint: prepBodyFingerprint(chapter), version: chapter.version, planVersion: book.production?.planVersion ?? 0, at: nowIso(), proposalBatchId: commitBatchId };
    delete chapter.prepRereadInvalid;
  }
  book.prepPendingReread = (book.prepPendingReread ?? []).filter((row) => !staged.includes(row));
  if (!book.prepPendingReread.length) delete book.prepPendingReread;
  return { batchId: commitBatchId, applied: result.applied.length, pending: result.pending.length, rejected: result.rejected.length, stale: result.stale.length, planVersion: result.planVersion, historyId: result.historyId, committedChapters: chapterRecords.map((row) => row.chapterId), observations: result.observations };
}

// 正文清空：旧证据失效并标记复核，不自动删除已采纳设定。
export function invalidateClearedChapter(book, chapter) {
  if (!chapter || String(chapter.body ?? '').trim()) return false;
  let changed = false;
  if (chapter.prepReread) {
    delete chapter.prepReread;
    chapter.prepRereadInvalid = { at: nowIso(), reason: '正文已清空，旧重读证据失效。' };
    changed = true;
  }
  for (const row of book.prepProposals ?? []) {
    if (row.status === 'pending' && row.source?.type === 'chapter' && row.source.chapterId === chapter.id) {
      row.status = 'stale';
      row.resolution = '来源正文已清空。';
      row.resolvedAt = nowIso();
      changed = true;
    }
  }
  for (const prov of Object.values(book.prepProvenance ?? {})) {
    if (prov?.origin === 'body' && prov.chapterId === chapter.id && !prov.reviewNeeded) {
      prov.reviewNeeded = true;
      prov.reviewNeededAt = nowIso();
      changed = true;
    }
  }
  return changed;
}
// 正文删改后已采纳的正文来源字段标为需复核，不自动删除。
export function markBodyProvenanceReview(book) {
  const chapters = new Map((book.chapters ?? []).map((chapter) => [chapter.id, chapter]));
  for (const prov of Object.values(book.prepProvenance ?? {})) {
    if (prov?.origin !== 'body' || !prov.chapterId) continue;
    const chapter = chapters.get(prov.chapterId);
    if (!chapter || chapter.version !== prov.revision) prov.reviewNeeded = true;
  }
}
export function markBodyProvenanceFresh(book, chapter) {
  for (const prov of Object.values(book.prepProvenance ?? {})) {
    if (prov?.origin === 'body' && prov.chapterId === chapter?.id) { delete prov.reviewNeeded; delete prov.reviewNeededAt; }
  }
}

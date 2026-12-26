// 开书素材分批进入模型输入的预算、选段与覆盖说明。纯函数，工作台与主进程用同一份结果。
import { FORMAL_IMPORT_HISTORY_BYTES, MATERIAL_KIND_VALUES, chineseNumber, detectMaterialSections, materialChars, materialKindLabel, resolveMaterialUsage, takeUtf8, utf8Bytes } from './material.js';

export const MODEL_INPUT_LIMIT = 192 * 1024;
export const MODEL_INPUT_RESERVE = 8 * 1024;
export const MATERIAL_BATCH_BYTES = Object.freeze({ story: 24 * 1024, world: 16 * 1024, timeline: 16 * 1024, volumes: 8 * 1024, segments: 12 * 1024, outlines: 12 * 1024 });
export const MATERIAL_CHAPTER_BYTES = 6 * 1024;
export const MATERIAL_DRAFT_BYTES = 24 * 1024;
export const MATERIAL_BOOTSTRAP_BYTES = 24 * 1024;

const keywords = {
  story: ['主线', '主题', '核心', '冲突', '结局', '转折', '开局', '开篇', '立意', '命题', '悬念', '反转', '高潮'],
  world: ['人物', '角色', '主角', '反派', '配角', '世界观', '设定', '规则', '组织', '势力', '关系', '背景', '能力', '地点'],
  timeline: ['时间', '年', '月', '日', '事件', '伏笔', '线索', '真相', '转折', '结局', '起因', '经过', '大事'],
  volumes: ['卷', '部', '篇', '阶段', '结构', '结局', '主线', '高潮', '分卷'],
  segments: ['章', '回', '场', '事件', '转折', '节奏'],
  outlines: ['章', '回', '场', '事件', '转折', '伏笔', '结局', '行动'],
  draft: ['章', '回', '场', '人物', '主线', '事件'],
  bootstrap: ['主线', '主题', '人物', '角色', '设定', '世界观', '冲突', '开局', '结局'],
};

function paragraphBlocks(text) {
  const blocks = [];
  const re = /[^\n]+/gu;
  let match;
  while ((match = re.exec(text))) {
    const raw = match[0], lead = raw.length - raw.trimStart().length, trimmed = raw.trim();
    if (!trimmed) continue;
    blocks.push({ index: blocks.length + 1, start: match.index + lead, end: match.index + lead + trimmed.length, text: trimmed });
  }
  return blocks;
}

function blockLabel(blocks, start, end) {
  if (!blocks.length) return '全文';
  let first = 0, last = blocks.length - 1;
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].end > start) { first = i; break; }
  }
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].start < end) { last = i; break; }
  }
  return first === last ? '第 ' + (first + 1) + ' 段' : '第 ' + (first + 1) + '–' + (last + 1) + ' 段';
}

function scoreUnit(unit, scopeKind) {
  const words = keywords[scopeKind] ?? keywords.story;
  const haystack = (unit.title ?? '') + '\n' + (unit.text ?? '');
  let score = 0;
  for (const word of words) if (haystack.includes(word)) score += word.length >= 2 ? 2 : 1;
  return score;
}

// 按批次/用途排出选段优先级；相同输入必得相同顺序。
function priorityOrder(units, { scope, totalChapters }) {
  const count = units.length;
  if (!count) return [];
  const seen = new Set(), order = [];
  const add = (index) => {
    const i = Math.max(0, Math.min(count - 1, Math.floor(index)));
    if (!seen.has(i)) { seen.add(i); order.push(i); }
  };
  const all = () => { for (let i = 0; i < count; i++) add(i); };
  const middle = (count - 1) / 2;
  const kind = scope?.kind ?? 'story';
  if (['segments', 'outlines', 'draft'].includes(kind)) {
    const start = Number.isSafeInteger(scope.start) ? scope.start : 0;
    const end = Number.isSafeInteger(scope.end) ? scope.end : start + 1;
    const total = Math.max(1, Number.isSafeInteger(totalChapters) && totalChapters > 0 ? totalChapters : end);
    if (units.section) {
      const from = Math.floor(start / total * count), to = Math.max(from + 1, Math.ceil(end / total * count));
      for (let i = from; i < to; i++) add(i);
      add(from - 1); add(to);
      add(0); add(count - 1);
    } else {
      const from = Math.floor(start / total * count), to = Math.max(from + 1, Math.ceil(end / total * count));
      for (let i = from; i < to; i++) add(i);
      add(from - 1); add(to);
      add(0); add(count - 1);
    }
    all();
    return order.map((i) => units[i]);
  }
  // 先挑与主题相关的标题/短段，再补始中末，最后按原文顺序补齐。
  const scored = units.map((unit, index) => ({ index, score: scoreUnit(unit, kind) })).filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  for (const row of scored.slice(0, 12)) add(row.index);
  add(0); add(count - 1); add(middle);
  if (kind === 'story' || kind === 'bootstrap') add(Math.max(0, Math.floor(middle / 2)));
  all();
  return order.map((i) => units[i]);
}

function buildUnits(material) {
  const raw = material.rawText;
  const stored = Array.isArray(material.sections) && material.sections.length ? material.sections : detectMaterialSections(raw, material.kind);
  if (stored.length) {
    const units = stored.filter((s) => s.end > s.start && raw.slice(s.start, s.end).trim()).map((s) => ({
      section: true, start: s.start, end: s.end, title: s.title, text: raw.slice(s.start, s.end).trim(),
    }));
    if (units.length) return units;
  }
  return paragraphBlocks(raw).map((block) => ({ section: false, start: block.start, end: block.end, title: '', text: block.text }));
}

export function buildMaterialBlock(material, { capBytes = MATERIAL_BATCH_BYTES.story, scope = {}, totalChapters = 0, formal = false } = {}) {
  if (!material || typeof material.rawText !== 'string' || !material.rawText) return null;
  if (!MATERIAL_KIND_VALUES.includes(material.kind)) return null;
  const raw = material.rawText;
  const rawBytes = utf8Bytes(raw);
  const chars = materialChars(raw);
  const summary = typeof material.summary === 'string' ? material.summary : '';
  const summaryBytes = utf8Bytes(summary);
  const cap = Math.max(0, Math.floor(capBytes));
  let includeSummary = Boolean(summary) && summaryBytes <= Math.max(0, cap - 128);
  let summaryText = includeSummary ? summary : '';
  let remaining = cap - (includeSummary ? summaryBytes : 0);
  const base = { kind: material.kind, ...(material.kind === 'manuscript' ? { usage: resolveMaterialUsage(material, formal) } : {}) };
  if (rawBytes <= remaining) {
    return {
      ...base, coverage: 'full',
      ...(includeSummary ? { summary: summaryText } : {}),
      excerpts: [{ range: '全文', text: raw }],
      note: '原文共 ' + chars + ' 字（' + materialKindLabel(material.kind) + '），本次发送全文' + (includeSummary ? '及作者摘要（' + [...summary].length + ' 字）' : '') + '。',
    };
  }
  const blocks = paragraphBlocks(raw);
  const units = buildUnits(material);
  const ordered = priorityOrder(units, { scope, totalChapters });
  const picked = [];
  for (const unit of ordered) {
    if (remaining < 32) break;
    const content = unit.text;
    if (!content) continue;
    const fullBytes = utf8Bytes(content);
    const taken = fullBytes <= remaining ? { text: content, bytes: fullBytes, chars: content.length } : takeUtf8(content, remaining);
    if (!taken.text.trim()) continue;
    const start = unit.start, end = unit.start + taken.chars;
    const excerpt = {
      startChar: start,
      ...(unit.title ? { title: unit.title } : {}),
      range: blockLabel(blocks, start, end) + (taken.chars < content.length ? '（节选）' : ''),
      text: taken.text.trim(),
    };
    picked.push(excerpt);
    remaining -= utf8Bytes(taken.text);
    if (taken.chars < content.length) break;
  }
  picked.sort((a, b) => a.startChar - b.startChar);
  const excerpts = picked.map(({ startChar, ...row }) => row);
  const coverage = excerpts.length ? 'excerpts' : includeSummary ? 'summary' : 'none';
  const sent = [];
  if (includeSummary) sent.push('作者摘要（' + [...summaryText].length + ' 字）');
  if (excerpts.length) {
    const labels = excerpts.slice(0, 3).map((row) => (row.title ? row.title + ' ' : '') + row.range).join('；');
    sent.push(excerpts.length + ' 段节选（' + labels + (excerpts.length > 3 ? ' 等' : '') + '）');
  }
  const note = '原文共 ' + chars + ' 字（' + materialKindLabel(material.kind) + '），本次发送' + (sent.length ? sent.join('，') : '无片段') + '，不是全文。';
  return { ...base, coverage, ...(includeSummary ? { summary: summaryText } : {}), ...(excerpts.length ? { excerpts } : {}), note };
}

function materialOf(book) {
  const material = book?.material;
  return material && typeof material.rawText === 'string' && MATERIAL_KIND_VALUES.includes(material.kind) ? material : null;
}

const importedChaptersOf = (book) => (book?.chapters ?? []).map((chapter, index) => ({ chapter, index })).filter(({ chapter }) => chapter?.imported?.locked === true);
export const hasImportedChapters = (book) => importedChaptersOf(book).length > 0;
export function formalContinuationSummary(book) {
  const imported = importedChaptersOf(book);
  return {
    count: imported.length, total: book?.production?.targetCount ?? book?.chapters?.length ?? 0,
    bytes: imported.reduce((sum, { chapter }) => sum + utf8Bytes(chapter.body ?? ''), 0), chapterIds: imported.map(({ chapter }) => chapter.id),
  };
}
// 正文续写模式：有效正文 ≤64 KiB 走完整历史；>64 KiB 至 1 MiB 走长正文续写模式（计划前节选+可选临时摘要，计划后分块完整重读）。
export const LONG_BODY_EXCERPT_CAP = 24 * 1024;
export const continuationMode = (book) => formalContinuationSummary(book).bytes > FORMAL_IMPORT_HISTORY_BYTES ? 'long' : 'full';
// 正文续写批次的发送说明：≤64 KiB 完整提供；>64 KiB 明示节选覆盖范围，不静默截断。
export function formalWrittenScopeNote(book) {
  const summary = formalContinuationSummary(book);
  if (!summary.count) return '正文续写尚无已导入章节；请先在「作品准备」核对并导入已有正文。';
  if (continuationMode(book) === 'long') {
    return '已导入前 ' + summary.count + ' 章已有正文（共 ' + summary.bytes + ' 字节，超过 64 KiB，采用长正文续写模式）：计划阶段按批次发送带出处的节选（或临时摘要），不是全文，覆盖范围见每次发送的 continuation；计划应用后会逐章（长章分块）完整重读已导入正文再续写；第 ' + (summary.count + 1) + '–' + summary.total + ' 章为后续规划。';
  }
  return '已导入前 ' + summary.count + ' 章已有正文（当前正文共 ' + summary.bytes + ' 字节，完整提供、不截断）；故事/人物/视角批次与覆盖其范围的按剧情分段/每章写作安排会收到对应已导入章正文；第 ' + (summary.count + 1) + '–' + summary.total + ' 章为后续规划。';
}

// 正式筹备某批次的素材块（未考虑基础输入占用；实际发送由 withFormalMaterial 再按剩余预算收缩）。
export function formalMaterialBlock(book, batch) {
  const material = materialOf(book);
  if (!material || (material.kind === 'manuscript' && material.usage === 'continuation') || !batch?.kind || !Object.hasOwn(MATERIAL_BATCH_BYTES, batch.kind)) return null;
  return buildMaterialBlock(material, {
    capBytes: MATERIAL_BATCH_BYTES[batch.kind],
    scope: { kind: batch.kind, start: batch.start ?? 0, end: batch.end ?? (book.production?.targetCount ?? 0) },
    totalChapters: book.production?.targetCount ?? book.chapters?.length ?? 0,
  });
}

const continuationKeywords = {
  story: ['主线', '主题', '核心', '冲突', '结局', '转折', '开局', '悬念', '反转', '高潮'],
  world: ['人物', '角色', '主角', '反派', '配角', '世界观', '设定', '组织', '势力', '关系'],
  timeline: ['时间', '事件', '伏笔', '线索', '真相', '转折', '结局', '起因', '经过'],
  segments: ['章', '事件', '转折', '节奏', '伏笔', '结局'],
  outlines: ['章', '事件', '转折', '伏笔', '结局', '行动'],
};
const rangeLabel = (start, end, total) => {
  if (start <= 0 && end >= total) return '全文';
  return end >= total ? '结尾' : start <= 0 ? '开头' : '中段';
};
// 长正文续写模式：按预算选带出处的节选（范围内章节优先、首中尾、关键词命中），明示覆盖范围，不静默截断。
function buildLongContinuation(book, batch, selected, remaining, summary) {
  const imported = importedChaptersOf(book);
  const allIds = imported.map(({ chapter }) => chapter.id);
  const kind = batch?.kind ?? 'story';
  const cap = Math.min(LONG_BODY_EXCERPT_CAP, Math.max(0, remaining - 512));
  const chapterName = (chapter) => '第 ' + (imported.find(({ chapter: row }) => row.id === chapter.id)?.index + 1) + ' 章';
  if (cap < 128) {
    return { mode: 'excerpts', coverage: 'none', coveredChapterIds: [], omittedChapterIds: allIds, excerpts: [], note: '已导入前 ' + summary.count + ' 章正文共 ' + summary.bytes + ' 字节（超过 64 KiB，长正文续写模式）；本批基础资料已接近发送上限，未附节选，不是全文。' };
  }
  const scopeSet = new Set(selected.map(({ chapter }) => chapter.id));
  const summaries = [];
  const storedSummaries = book.production?.longBodySummary && typeof book.production.longBodySummary === 'object' ? book.production.longBodySummary : {};
  let budget = cap;
  for (const { chapter, index } of imported) {
    const text = typeof storedSummaries[chapter.id] === 'string' ? storedSummaries[chapter.id].trim() : '';
    if (!text || budget < 64) continue;
    const taken = takeUtf8(text, Math.min(budget, 2048));
    if (!taken.text.trim()) continue;
    summaries.push({ order: index + 1, chapterId: chapter.id, title: chapter.title, text: taken.text });
    budget -= taken.bytes;
  }
  const candidates = [];
  const ordered = [...imported].sort((a, b) => Number(scopeSet.has(b.chapter.id)) - Number(scopeSet.has(a.chapter.id)) || a.index - b.index);
  for (const { chapter, index } of ordered) {
    const text = String(chapter.body ?? '');
    if (!text.trim()) continue;
    const title = chapter.title;
    const push = (startChar, endChar, label, priority) => {
      if (endChar <= startChar) return;
      candidates.push({ order: index + 1, chapterId: chapter.id, title, startChar, endChar, range: label, priority, text: text.slice(startChar, endChar) });
    };
    const inScope = scopeSet.has(chapter.id);
    push(0, Math.min(text.length, 1200), rangeLabel(0, 1200, text.length), inScope ? 0 : 2);
    push(Math.max(0, text.length - 1200), text.length, rangeLabel(Math.max(0, text.length - 1200), text.length, text.length), inScope ? 1 : 3);
    const words = continuationKeywords[kind] ?? continuationKeywords.story;
    for (const word of words) {
      const at = text.indexOf(word);
      if (at < 0) continue;
      const start = Math.max(0, at - 400), end = Math.min(text.length, at + 400);
      push(start, end, '关键词：' + word, inScope ? 1 : 4);
      break;
    }
    const mid = Math.floor(text.length / 2);
    push(Math.max(0, mid - 400), Math.min(text.length, mid + 400), '中段', inScope ? 5 : 6);
  }
  candidates.sort((a, b) => a.priority - b.priority || a.order - b.order || a.startChar - b.startChar);
  const picked = [];
  const covered = new Set(summaries.map((row) => row.chapterId));
  for (const unit of candidates) {
    if (budget < 48) break;
    const taken = takeUtf8(unit.text, budget);
    if (!taken.text.trim()) continue;
    const excerpt = { order: unit.order, chapterId: unit.chapterId, title: unit.title, range: unit.range, startChar: unit.startChar, endChar: unit.startChar + taken.chars, text: taken.text.trim() };
    picked.push(excerpt);
    covered.add(unit.chapterId);
    budget -= taken.bytes;
  }
  picked.sort((a, b) => a.order - b.order || a.startChar - b.startChar);
  const omitted = allIds.filter((id) => !covered.has(id));
  const coveredLabels = imported.filter(({ chapter }) => covered.has(chapter.id)).map(({ index }) => '第 ' + (index + 1) + ' 章');
  const omittedLabels = imported.filter(({ chapter }) => !covered.has(chapter.id)).map(({ index }) => '第 ' + (index + 1) + ' 章');
  const parts = [];
  if (summaries.length) parts.push(summaries.length + ' 条临时摘要');
  if (picked.length) parts.push(picked.length + ' 段带出处的节选');
  const coverage = picked.length ? 'excerpts' : summaries.length ? 'summary' : 'none';
  const note = '已导入前 ' + summary.count + ' 章正文共 ' + summary.bytes + ' 字节（超过 64 KiB，采用长正文续写模式）；本批发送' + (parts.length ? parts.join('与') : '无片段') + '，覆盖' + (coveredLabels.length ? coveredLabels.join('、') : '无') + (omittedLabels.length ? '；未发送' + omittedLabels.join('、') : '') + '；不是全文。';
  return { mode: 'excerpts', coverage, coveredChapterIds: allIds.filter((id) => covered.has(id)), omittedChapterIds: omitted, ...(summaries.length ? { summaries } : {}), ...(picked.length ? { excerpts: picked } : {}), note };
}
function withFormalWrittenChapters(baseInput, book, batch) {
  const imported = importedChaptersOf(book);
  const summary = formalContinuationSummary(book);
  const kind = batch?.kind;
  let selected = [];
  if (['story', 'world', 'timeline'].includes(kind)) selected = imported;
  else if (['segments', 'outlines'].includes(kind)) {
    const start = Number.isSafeInteger(batch.start) ? batch.start : 0;
    const end = Number.isSafeInteger(batch.end) ? batch.end : (book.production?.targetCount ?? book.chapters.length);
    selected = imported.filter(({ index }) => index >= start && index < end);
  }
  if (summary.bytes <= FORMAL_IMPORT_HISTORY_BYTES) {
    const writtenChapters = selected.map(({ chapter, index }) => ({ order: index + 1, id: chapter.id, title: chapter.title, text: chapter.body }));
    return {
      ...baseInput, writtenChapterIds: summary.chapterIds, importedCount: summary.count, importedBytes: summary.bytes,
      ...(writtenChapters.length ? { writtenChapters } : {}),
    };
  }
  const hardLimit = MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE;
  const baseBytes = utf8Bytes(JSON.stringify(baseInput));
  const remaining = Math.max(0, hardLimit - baseBytes - 1024);
  let continuation = buildLongContinuation(book, batch, selected, remaining, summary);
  let output = { ...baseInput, writtenChapterIds: summary.chapterIds, importedCount: summary.count, importedBytes: summary.bytes, continuation };
  let guard = 0;
  while (utf8Bytes(JSON.stringify(output)) > hardLimit && guard++ < 6) {
    continuation = { ...continuation, ...(continuation.excerpts?.length ? { excerpts: continuation.excerpts.slice(0, -1) } : {}), ...(continuation.summaries?.length ? { summaries: continuation.summaries.slice(0, -1) } : {}) };
    if (!continuation.excerpts?.length && !continuation.summaries?.length) { continuation = { ...continuation, coverage: 'none', note: continuation.note + ' 本批基础资料已接近发送上限，未附节选。' }; break; }
    output = { ...baseInput, writtenChapterIds: summary.chapterIds, importedCount: summary.count, importedBytes: summary.bytes, continuation };
  }
  return output;
}

// 补充范文按保存时选择的影响范围参与筹备批次；⑤写作规则永不参与。
export const REFERENCE_BATCH_SCOPES = Object.freeze({ story: ['story'], world: ['world', 'people'], timeline: ['continuity'], segments: ['outline'], outlines: ['outline'] });
function referencesForBatch(book, batch) {
  const rows = Array.isArray(book?.references) ? book.references : [];
  const wanted = REFERENCE_BATCH_SCOPES[batch?.kind] ?? [];
  if (!wanted.length) return [];
  return rows.filter((ref) => ref && typeof ref.rawText === 'string' && ref.rawText.trim() && ref.enabled !== false
    && Array.isArray(ref.scope) && ref.scope.some((group) => wanted.includes(group)) && !ref.scope.includes('rules'));
}
function attachReferences(input, book, batch, references) {
  if (!references.length) return input;
  const hardLimit = MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE;
  const available = Math.min(8 * 1024, Math.max(0, hardLimit - utf8Bytes(JSON.stringify(input)) - 512));
  if (available < 128) return input;
  const per = Math.max(128, Math.floor(available / references.length));
  const blocks = [];
  for (const ref of references) {
    const block = buildMaterialBlock({ kind: 'outline', rawText: ref.rawText, summary: typeof ref.summary === 'string' ? ref.summary : '' }, {
      capBytes: Math.min(per, 4096), scope: { kind: 'story' }, totalChapters: book.production?.targetCount ?? book.chapters?.length ?? 0,
    });
    if (block) blocks.push({ id: ref.id, title: ref.title ?? '', scope: [...ref.scope], source: 'reference', ...block });
  }
  if (!blocks.length) return input;
  let output = { ...input, references: blocks };
  while (utf8Bytes(JSON.stringify(output)) > hardLimit && output.references.length) output = { ...output, references: output.references.slice(0, -1) };
  if (!output.references.length) { const { references: drop, ...rest } = output; void drop; return rest; }
  return output;
}

// 将素材/已导入正文按 192 KiB（预留 8 KiB）预算接入正式筹备输入；无素材时原样返回，不改键序。
export function withFormalMaterial(baseInput, book, batch) {
  const material = materialOf(book);
  const references = referencesForBatch(book, batch);
  if (!material) return attachReferences(baseInput, book, batch, references);
  if (resolveMaterialUsage(material, true) === 'continuation') return attachReferences(withFormalWrittenChapters(baseInput, book, batch), book, batch, references);
  const hardLimit = MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE;
  const baseBytes = utf8Bytes(JSON.stringify(baseInput));
  const batchCap = MATERIAL_BATCH_BYTES[batch?.kind] ?? MATERIAL_BATCH_BYTES.story;
  let available = Math.max(0, Math.min(batchCap, hardLimit - baseBytes - 512));
  let block = formalMaterialBlock(book, batch);
  if (available < 256) {
    const material = materialOf(book);
    block = {
      kind: material.kind, coverage: 'none',
      note: '原文共 ' + materialChars(material.rawText) + ' 字（' + materialKindLabel(material.kind) + '），本批基础资料已接近发送上限，未附素材片段，请先缩减资料或素材。',
    };
  } else if (block) {
    // 基础输入占用较大时，按剩余字节收缩素材块的取段上限。
    const requestedCap = MATERIAL_BATCH_BYTES[batch?.kind] ?? MATERIAL_BATCH_BYTES.story;
    if (available + 512 < requestedCap) {
      block = buildMaterialBlock(materialOf(book), {
        capBytes: available,
        scope: { kind: batch.kind, start: batch.start ?? 0, end: batch.end ?? (book.production?.targetCount ?? 0) },
        totalChapters: book.production?.targetCount ?? book.chapters?.length ?? 0,
      });
    }
  }
  if (!block) return baseInput;
  let output = { ...baseInput, authorMaterial: block };
  let bytes = utf8Bytes(JSON.stringify(output));
  let guard = 0;
  while (bytes > hardLimit && guard++ < 8) {
    const overflow = bytes - hardLimit;
    available = Math.max(0, Math.min(batchCap, Math.max(0, hardLimit - baseBytes - 512) - overflow - 128 - guard * 128));
    if (available < 128) {
      const material = materialOf(book);
      block = {
        kind: material.kind, coverage: 'none',
        note: '原文共 ' + materialChars(material.rawText) + ' 字（' + materialKindLabel(material.kind) + '），本批基础资料已接近发送上限，未附素材片段，请先缩减资料或素材。',
      };
    } else {
      block = buildMaterialBlock(materialOf(book), {
        capBytes: available,
        scope: { kind: batch.kind, start: batch.start ?? 0, end: batch.end ?? (book.production?.targetCount ?? 0) },
        totalChapters: book.production?.targetCount ?? book.chapters?.length ?? 0,
      });
    }
    output = { ...baseInput, authorMaterial: block };
    bytes = utf8Bytes(JSON.stringify(output));
  }
  return attachReferences(output, book, batch, references);
}

export function draftMaterialContext(book, chapter) {
  const material = materialOf(book);
  if (!material) return null;
  if (material.kind === 'manuscript' && material.usage === 'continuation' && book.chapters.some((item) => item.body?.trim() || item.imported?.locked)) return null;
  const index = Math.max(0, book.chapters.findIndex((item) => item.id === chapter.id));
  return buildMaterialBlock(material, {
    capBytes: MATERIAL_DRAFT_BYTES,
    scope: { kind: 'draft', start: index, end: index + 1 },
    totalChapters: Math.max(1, book.chapters.length),
  });
}

export function bootstrapMaterialContext(book) {
  const material = materialOf(book);
  if (!material) return null;
  if (material.kind === 'manuscript' && material.usage === 'continuation') return null;
  return buildMaterialBlock(material, { capBytes: MATERIAL_BOOTSTRAP_BYTES, scope: { kind: 'bootstrap' }, totalChapters: book.chapters?.length ?? 0 });
}

// 正式正文：只给可靠对应到当前章的片段，最多约 6 KiB，经未揭晓伏笔过滤。
export function chapterMaterialExcerpt(book, chapter, scrub = (text) => text) {
  const material = materialOf(book);
  if (!material || material.usage === 'continuation') return null;
  const index = book.chapters.findIndex((item) => item.id === chapter.id);
  if (index < 0) return null;
  const raw = material.rawText;
  const sections = Array.isArray(material.sections) && material.sections.length ? material.sections : detectMaterialSections(raw, material.kind);
  if (!sections.length) return null;
  let section = null;
  if (material.kind === 'manuscript') {
    if (index < sections.length) section = sections[index];
  } else if (sections.length === book.chapters.length) {
    section = sections[index];
  } else {
    section = sections.find((row) => {
      const match = String(row.title ?? '').match(/第\s*([0-9０-９]+|[零〇一二三四五六七八九十百千万两]+)\s*[章回节场]/u);
      return Boolean(match) && chineseNumber(match[1]) === index + 1;
    }) ?? null;
  }
  if (!section || section.end <= section.start) return null;
  const original = raw.slice(section.start, section.end).trim();
  if (!original) return null;
  const cleaned = String(scrub(original) ?? '');
  const taken = takeUtf8(cleaned, MATERIAL_CHAPTER_BYTES);
  if (!taken.text.trim()) return null;
  const truncated = taken.chars < cleaned.length;
  return {
    kind: material.kind,
    range: section.title + ' · ' + materialKindLabel(material.kind) + (truncated ? ' · 节选' : ''),
    text: taken.text.trim(),
    note: '取自作者作品素材的对应片段（最多约 6 KiB）；与已确认事实、计划交接、视角限制及作者写作规则冲突时，以它们为准。',
  };
}

export function materialCoverageNote(block) {
  if (!block) return '';
  const label = { full: '全文', excerpts: '节选', summary: '仅摘要', none: '未附片段' }[block.coverage] ?? block.coverage;
  return (block.note ?? '') + '（覆盖：' + label + '）';
}

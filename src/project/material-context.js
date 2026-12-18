// 开书素材分批进入模型输入的预算、选段与覆盖说明。纯函数，工作台与主进程用同一份结果。
import { MATERIAL_KIND_VALUES, chineseNumber, detectMaterialSections, materialChars, materialKindLabel, resolveMaterialUsage, takeUtf8, utf8Bytes } from './material.js';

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
      add(start - 1);
      const from = Math.floor(start / total * count), to = Math.max(from + 1, Math.ceil(end / total * count));
      for (let i = from; i < to; i++) add(i);
      add(to);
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

export function buildMaterialBlock(material, { capBytes = MATERIAL_BATCH_BYTES.story, scope = {}, totalChapters = 0 } = {}) {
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
  const base = { kind: material.kind };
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
// 正文续写批次的发送说明：只发送已导入正文的当前章节正文，不截断、不重复发送素材摘要。
export function formalWrittenScopeNote(book) {
  const summary = formalContinuationSummary(book);
  if (!summary.count) return '正文续写尚无已导入章节；请先在「作品准备」核对并导入已有正文。';
  return '已导入前 ' + summary.count + ' 章已有正文（当前正文共 ' + summary.bytes + ' 字节，完整提供、不截断）；故事/人物/时间线批次与覆盖其范围的叙事段/章纲会收到对应已导入章正文；第 ' + (summary.count + 1) + '–' + summary.total + ' 章为后续规划。';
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
  const writtenChapters = selected.map(({ chapter, index }) => ({ order: index + 1, id: chapter.id, title: chapter.title, text: chapter.body }));
  return {
    ...baseInput, writtenChapterIds: summary.chapterIds, importedCount: summary.count, importedBytes: summary.bytes,
    ...(writtenChapters.length ? { writtenChapters } : {}),
  };
}

// 将素材/已导入正文按 192 KiB（预留 8 KiB）预算接入正式筹备输入；无素材时原样返回，不改键序。
export function withFormalMaterial(baseInput, book, batch) {
  const material = materialOf(book);
  if (!material) return baseInput;
  if (resolveMaterialUsage(material, true) === 'continuation') return withFormalWrittenChapters(baseInput, book, batch);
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
  return output;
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
    note: '取自作者开书素材的对应片段（最多约 6 KiB）；与已确认事实、计划交接、视角限制及作者写作规则冲突时，以它们为准。',
  };
}

export function materialCoverageNote(block) {
  if (!block) return '';
  const label = { full: '全文', excerpts: '节选', summary: '仅摘要', none: '未附片段' }[block.coverage] ?? block.coverage;
  return (block.note ?? '') + '（覆盖：' + label + '）';
}

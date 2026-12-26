// 开书素材的规范化、识别、分段与指纹。纯函数，渲染进程与主进程共用。
import { fingerprint } from '../review/core/ids.mjs';

export const MATERIAL_VERSION = 1;
// 1 MiB = 1,048,576 字节；素材原文、补充正文/范文共用同一上限，超限拒绝且不截断。
export const MAX_MATERIAL_BYTES = 1024 * 1024;
export const MATERIAL_LIMIT_LABEL = '1 MiB';
export const MAX_MATERIAL_SUMMARY_BYTES = 6 * 1024;
export const materialMiB = (bytes) => {
  const value = Number(bytes) || 0;
  const text = (value / (1024 * 1024)).toFixed(2).replace(/\.00$/u, '').replace(/(\.\d)0$/u, '$1');
  return text + ' MiB';
};
export const materialLimitMessage = (bytes) => '内容超过 1 MiB 上限（当前 ' + bytes + ' 字节，约 ' + materialMiB(bytes) + '），未保存；请删减或拆分后再试。';
export const MAX_MATERIAL_SECTIONS = 500;
export const MATERIAL_KINDS = Object.freeze({ outline: '小说大纲', manuscript: '已有正文', script: '剧本' });
export const MATERIAL_KIND_VALUES = Object.freeze(Object.keys(MATERIAL_KINDS));
export const MATERIAL_USAGES = Object.freeze({ reference: '范本参考', continuation: '正文续写' });
export const MATERIAL_USAGE_VALUES = Object.freeze(Object.keys(MATERIAL_USAGES));
export const materialKindLabel = (kind) => MATERIAL_KINDS[kind] ?? '素材';
export const materialUsageLabel = (usage) => MATERIAL_USAGES[usage] ?? '';
// 旧素材没有用法字段：计划写作按范本参考，自由写作按原有可导入路径。
export const resolveMaterialUsage = (material, formal = false) => {
  if (!material) return '';
  if (material.kind !== 'manuscript') return '';
  if (MATERIAL_USAGE_VALUES.includes(material.usage)) return material.usage;
  return formal ? 'reference' : 'continuation';
};
export const materialAllowsBootstrap = (book) => {
  const material = book?.material;
  if (!material) return false;
  // 旧素材没有用法字段：保持 P1 可用起步方案的原行为；新选的正文续写走导入章节。
  return material.kind !== 'manuscript' || material.usage !== 'continuation';
};
// 正式档正文续写：有效正文 ≤64 KiB 走完整历史路径；>64 KiB 至 1 MiB 走长正文续写模式（见 material-context.js）。
export const FORMAL_IMPORT_HISTORY_BYTES = 64 * 1024;

export const normalizeMaterialText = (text) => String(text ?? '').replace(/\r\n?/gu, '\n').trim();
export const materialChars = (text) => [...String(text ?? '').replace(/\s+/gu, '')].length;
export function utf8Bytes(text) {
  const value = String(text ?? '');
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.codePointAt(i);
    if (code > 0xffff) i++;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}
// 按 UTF-8 字节数截取前缀，不切断码点或代理对。
export function takeUtf8(text, maxBytes) {
  const value = String(text ?? '');
  const limit = Math.max(0, Number.isFinite(maxBytes) ? Math.floor(maxBytes) : 0);
  let bytes = 0, end = 0;
  for (const char of value) {
    const width = utf8Bytes(char);
    if (bytes + width > limit) break;
    bytes += width;
    end += char.length;
  }
  return { text: value.slice(0, end), chars: end, bytes };
}
export function sliceUtf8(text, maxBytes) { return takeUtf8(text, maxBytes).text; }

// 阻止提交的二进制内容；替换字符与常见乱码只给提示，由作者确认。
export function materialTextIssue(rawText) {
  const text = String(rawText ?? '');
  let controls = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code === 0) return { blocking: '内容含二进制字符（如 NUL），请改写为纯文本后再输入。', warning: '' };
    if (code < 0x20 && !'\n\t'.includes(char)) controls++;
  }
  if (controls > Math.max(2, Math.floor(text.length * 0.01))) {
    return { blocking: '内容含大量不可见控制字符，疑似二进制或损坏文本，无法保存为作品素材。', warning: '' };
  }
  const replacement = (text.match(/\uFFFD/gu) ?? []).length;
  const garbled = /锟斤拷|烫烫|屯屯|Ã.|Â./u.test(text);
  const warning = replacement > 0 || garbled
    ? '内容含替换字符 � 或疑似乱码，请检查；确认无误后可勾选确认继续保存。'
    : '';
  return { blocking: '', warning };
}

const cnDigits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
export function chineseNumber(text) {
  if (!text) return null;
  if (/^[0-9０-９]+$/u.test(text)) return Number(text.replace(/[０-９]/gu, (d) => String(d.charCodeAt(0) - 0xff10)));
  let total = 0, current = 0, seen = false;
  for (const char of text) {
    if (Object.hasOwn(cnDigits, char)) { current = cnDigits[char]; seen = true; continue; }
    const unit = { 十: 10, 百: 100, 千: 1000, 万: 10000 }[char];
    if (!unit) return null;
    seen = true;
    if (unit === 10000) { total = (total + (current || 1)) * unit; current = 0; }
    else { total += (current || 1) * unit; current = 0; }
  }
  return seen ? total + current : null;
}
const cnNumPattern = '(?:[0-9０-９]+|[零〇一二三四五六七八九十百千万两]+)';
const chapterRe = new RegExp('^第\\s*' + cnNumPattern + '\\s*(?:章|回)(?:[\\s：:、.．·—\\-].*)?$', 'u');
const englishChapterRe = /^(?:chapter|CHAPTER|Chapter)\s+(?:\d+|[IVXLCDM]+)(?:[\s:：.\-—].*)?$/u;
const sceneRe = new RegExp('^第\\s*' + cnNumPattern + '\\s*场(?:[\\s：:、.．·—\\-].*)?$', 'u');
const sceneChineseRe = /^(?:内景|外景|内外景|内\/外景|外\/内景)(?:[\s：:、.．·—\-].*)?$/u;
const sceneEnglishRe = /^(?:INT\.?|EXT\.?|INT\.?\s*\/\s*EXT\.?|EXT\.?\s*\/\s*INT\.?)(?:\s+.*)?$/iu;
const outlineHeadingRe = /^(?:#{1,6}\s+\S|[一二三四五六七八九十]+[、.．]\s*\S|第\s*(?:[0-9０-９]+|[零〇一二三四五六七八九十百千万两]+)\s*[卷部篇节]\s*.*$|(?:主线|主题|核心|人物|角色|世界观|设定|背景|冲突|结局|终极|反派|伏笔|结构|分卷|大纲)\s*[：:])/u;
const bulletRe = /^(?:[-*•·]\s+|\d+[.、)）]\s*\S)/u;

const lineClean = (line) => line.trim();
export function isChapterHeading(line) {
  const text = lineClean(line);
  return Boolean(text) && text.length <= 60 && !/[。！？!?；;]$/u.test(text) && (chapterRe.test(text) || englishChapterRe.test(text));
}
export function isSceneHeading(line) {
  const text = lineClean(line);
  return Boolean(text) && text.length <= 80 && !/[。！？!?；;]$/u.test(text) && (sceneRe.test(text) || sceneChineseRe.test(text) || sceneEnglishRe.test(text));
}
export function chapterOrdinal(title) {
  const text = lineClean(title);
  let match = text.match(/^第\s*([0-9０-９]+|[零〇一二三四五六七八九十百千万两]+)\s*(?:章|回)/u);
  if (match) return chineseNumber(match[1]);
  match = text.match(/^(?:chapter|CHAPTER|Chapter)\s+(\d+|[IVXLCDM]+)/u);
  if (match) return /^\d+$/u.test(match[1]) ? Number(match[1]) : null;
  return null;
}

function lineRecords(text) {
  const rows = [];
  let start = 0;
  for (const raw of text.split('\n')) {
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed) rows.push({ text: trimmed, start: start + lead, end: start + lead + trimmed.length });
    start += raw.length + 1;
  }
  return rows;
}

const previewOf = (text, chars = 72) => {
  const compact = String(text ?? '').replace(/\s+/gu, ' ').trim();
  return compact.length <= chars ? compact : compact.slice(0, chars) + '…';
};

// 根据类型找分章/分场/分节标题行；不截断，供上限检查与分段共用。
export function sectionHeadingRows(rawText, kind) {
  const text = String(rawText ?? '');
  if (!text) return [];
  const all = lineRecords(text);
  if (kind === 'manuscript') return all.filter((row) => isChapterHeading(row.text));
  if (kind === 'script') {
    const numbered = all.filter((row) => sceneRe.test(row.text) && row.text.length <= 80 && !/[。！？!?；;]$/u.test(row.text));
    return numbered.length ? numbered : all.filter((row) => isSceneHeading(row.text));
  }
  return all.filter((row) => outlineHeadingRe.test(row.text) || isChapterHeading(row.text));
}
export const sectionLimitMessage = '分章/分场数量超过 ' + MAX_MATERIAL_SECTIONS + ' 项上限，无法完整结构化，请拆分后重试。';

// 根据类型找分章/分场/分节边界；无独立标题时返回空数组。
export function detectMaterialSections(rawText, kind) {
  const text = String(rawText ?? '');
  if (!text) return [];
  const allRows = sectionHeadingRows(text, kind);
  if (!allRows.length) return [];
  const sections = allRows.slice(0, MAX_MATERIAL_SECTIONS).map((row, index) => {
    const next = allRows[index + 1];
    const end = next ? next.start : text.length;
    const slice = text.slice(row.start, end).trim();
    const body = kind === 'manuscript' ? slice.slice(row.text.length).trim() : slice;
    return { id: 'sec-' + (index + 1), title: row.text, start: row.start, end, chars: materialChars(kind === 'manuscript' ? body : slice), capped: allRows.length > MAX_MATERIAL_SECTIONS };
  }).filter((section) => section.end > section.start);
  return sections;
}

function analyzeSections(rawText, kind) {
  const text = String(rawText ?? '');
  const sections = detectMaterialSections(text, kind);
  const detail = sections.map((section) => {
    const block = text.slice(section.start, section.end).trim();
    const body = kind === 'manuscript' ? block.slice(section.title.length).trim() : block;
    return { ...section, body, chars: materialChars(kind === 'manuscript' ? body : block), head: previewOf(body || block), tail: previewOf([...(body || block)].slice(-72).join('')) };
  });
  const anomalies = [];
  if (sectionHeadingRows(text, kind).length > MAX_MATERIAL_SECTIONS) anomalies.push(sectionLimitMessage);
  if (kind === 'manuscript') {
    const seen = new Map();
    let previous = 0;
    for (const section of detail) {
      const ordinal = chapterOrdinal(section.title);
      if (ordinal !== null) {
        if (seen.has(ordinal)) anomalies.push('重复章号：' + section.title + '（第 ' + ordinal + ' 章已出现）');
        else seen.set(ordinal, section.title);
        if (previous && ordinal < previous) anomalies.push('章号次序可疑：' + section.title + ' 出现在第 ' + previous + ' 章之后');
        previous = ordinal;
      }
      if (!section.body) anomalies.push('空章：' + section.title + ' 没有正文内容');
    }
  }
  const first = detail[0];
  const lead = first && first.start > 0 ? text.slice(0, first.start).trim() : '';
  const preface = lead ? { title: '正文之前', start: 0, end: first.start, chars: materialChars(lead), head: previewOf(lead), tail: previewOf([...lead].slice(-72).join('')) } : null;
  return { sections: detail, preface, anomalies };
}

// 自动识别只给建议：综合行形态打分，不因单个冒号或「第几场」就定类型。
export function detectMaterialKind(rawText) {
  const text = normalizeMaterialText(rawText);
  if (!text) return 'outline';
  const lines = lineRecords(text).map((row) => row.text);
  let chapters = 0, scenes = 0, dialogue = 0, actions = 0, bullets = 0, outlineHeads = 0, proseLines = 0;
  for (const line of lines) {
    if (isChapterHeading(line)) chapters++;
    if (isSceneHeading(line)) scenes++;
    if (/^[\p{L}·]{1,12}\s*[：:]/u.test(line) && line.length <= 80) dialogue++;
    if (/^(?:△|（|\().*/u.test(line)) actions++;
    if (bulletRe.test(line)) bullets++;
    if (outlineHeadingRe.test(line)) outlineHeads++;
    if (line.length >= 28 && /[。！？!?；;]/u.test(line)) proseLines++;
  }
  const total = Math.max(1, lines.length);
  if (scenes >= 1 && (dialogue >= 2 || (scenes >= 2 && dialogue >= 1) || (chapters === 0 && actions >= 1 && dialogue >= 1))) return 'script';
  if (chapters >= 1 && scenes < 2) return 'manuscript';
  const proseRatio = proseLines / total;
  const outlineSignals = bullets + outlineHeads;
  if (proseLines >= 2 && proseRatio >= 0.4 && outlineSignals < total * 0.4) return 'manuscript';
  if (outlineSignals >= Math.max(1, total * 0.2)) return 'outline';
  if (dialogue >= 2 && scenes >= 1) return 'script';
  if (proseLines > outlineSignals) return 'manuscript';
  return 'outline';
}

// 纯分析：当前规范化文本、字节数、建议类型与按所选类型分出的段。
export function analyzeMaterial(rawText, { kind } = {}) {
  const text = normalizeMaterialText(rawText);
  const bytes = utf8Bytes(text);
  const suggestion = detectMaterialKind(text);
  const selected = MATERIAL_KIND_VALUES.includes(kind) ? kind : suggestion;
  const issue = materialTextIssue(text);
  const parsed = analyzeSections(text, selected);
  const unit = selected === 'script' ? '场' : selected === 'outline' ? '节' : '章';
  return {
    text, bytes, chars: materialChars(text), suggestion, kind: selected, kindLabel: materialKindLabel(selected), unit,
    sections: parsed.sections, preface: parsed.preface, anomalies: parsed.anomalies,
    issue,
    tooLong: bytes > MAX_MATERIAL_BYTES,
    empty: !text,
    importable: selected === 'manuscript' && parsed.sections.length > 0 && !parsed.anomalies.length,
    canWholeChapter: selected === 'manuscript' && parsed.sections.length === 0,
  };
}

export function materialFromInput({ rawText, kind, summary = '', usage, createdAt, sections: confirmedSections, prefaceMode: chosenPrefaceMode } = {}) {
  const text = normalizeMaterialText(rawText);
  if (!text) throw new Error('请先输入要使用的内容。');
  const bytes = utf8Bytes(text);
  if (bytes > MAX_MATERIAL_BYTES) throw new Error(materialLimitMessage(bytes));
  const issue = materialTextIssue(text);
  if (issue.blocking) throw new Error(issue.blocking);
  if (!MATERIAL_KIND_VALUES.includes(kind)) throw new Error('请选择内容类型（小说大纲、已有正文或剧本）。');
  let chosenUsage;
  if (usage !== undefined && usage !== null && usage !== '') {
    if (!MATERIAL_USAGE_VALUES.includes(usage)) throw new Error('请选择已有正文的用法（范本参考或正文续写）。');
    if (kind !== 'manuscript') throw new Error('只有已有正文支持选择用法。');
    chosenUsage = usage;
  }
  const note = String(summary ?? '').trim();
  const summaryBytes = utf8Bytes(note);
  if (summaryBytes > MAX_MATERIAL_SUMMARY_BYTES) throw new Error('摘要超过 6 KiB 上限（当前 ' + summaryBytes + ' 字节），请删减后再创建。');
  let sections;
  let preface;
  if (Array.isArray(confirmedSections)) {
    if (confirmedSections.length > MAX_MATERIAL_SECTIONS) throw new Error(sectionLimitMessage);
    const firstStart = confirmedSections.reduce((min, row) => Math.min(min, Number(row.start) || 0), Infinity);
    if (Number.isFinite(firstStart) && firstStart > 0) preface = { mode: chosenPrefaceMode === 'merge' ? 'merge' : 'exclude', start: 0, end: firstStart };
    sections = confirmedSections.map((row) => ({
      id: String(row.id), title: String(row.title), start: row.start, end: row.end,
      ...(row.bodyStart !== undefined ? { bodyStart: row.bodyStart } : {}),
      ...(row.bodyEnd !== undefined ? { bodyEnd: row.bodyEnd } : {}),
      ...(row.owner !== undefined ? { owner: row.owner } : {}),
      ...(row.startLine !== undefined ? { startLine: row.startLine, endLine: row.endLine, titleLine: row.titleLine } : {}),
      ...(row.chapterId !== undefined ? { chapterId: row.chapterId } : {}),
    }));
  } else {
    if (sectionHeadingRows(text, kind).length > MAX_MATERIAL_SECTIONS) throw new Error(sectionLimitMessage);
    const analysis = analyzeMaterial(text, { kind });
    sections = analysis.sections.map(({ id, title, start, end }) => ({ id, title, start, end }));
  }
  return { version: MATERIAL_VERSION, kind, ...(chosenUsage ? { usage: chosenUsage } : {}), rawText: text, ...(note ? { summary: note } : {}), ...(sections.length ? { sections } : {}), ...(preface ? { preface } : {}), createdAt: createdAt ?? new Date().toISOString() };
}

// ---------- AI 章节切分：输入、校验与按原文重算 ----------
export const CHAPTER_SPLIT_TASK = 'material-chapter-split';
export const SPLIT_CONFIDENCE_LOW = 0.6;
export const SPLIT_CONFIDENCE_HIGH = 0.8;
export const SPLIT_LAYOUT_MIN_CHARS = 20;
export const SPLIT_LAYOUT_MAX_RATIO = 5;
export const SPLIT_LAYOUT_FEATURES = Object.freeze({ separator: '分隔线', 'blank-gap': '连续空行', 'short-line': '短行独立成段', 'fixed-wrap': '固定换行' });
export const SPLIT_NO_TITLE_NOTE = '未发现明确章标题，AI 已按内容与你的排版特征切分，请核对';
export const SPLIT_INPUT_LIMIT_BYTES = 130 * 1024;
export const MAX_SPLIT_SEGMENTS = 500;

// 按行号给原文编号；空行也占行号，保证模型返回的 titleLine / startLine 对齐原文。
export function materialLines(rawText) {
  const text = normalizeMaterialText(rawText);
  const lines = text.split('\n');
  const lineStarts = [];
  let offset = 0;
  for (const line of lines) { lineStarts.push(offset); offset += line.length + 1; }
  lineStarts.push(offset);
  return { text, lines, lineStarts, totalLines: lines.length };
}

// 发给模型的输入：带行号原文（不附原文副本）+ 重新判断说明；不传计划总章数，避免模型按计划章数凑章或均分。
export function chapterSplitInput(rawText, { instruction = '' } = {}) {
  const { text, lines } = materialLines(rawText);
  const numbered = lines.map((line, index) => (index + 1) + '|' + line).join('\n');
  const input = { instruction: String(instruction ?? '').trim(), text: numbered };
  if (utf8Bytes(JSON.stringify(input)) > SPLIT_INPUT_LIMIT_BYTES) throw new Error('原文较长，超过单次 AI 识别的输入上限；请删减后重试。');
  return input;
}

const isInt = (value) => Number.isInteger(value);

// 校验模型结构化输出（schema 与行号范围）并按原文重算字符偏移、字数与终点；不合法交给调用方按识别失败处理。
export function validateChapterSplit(rawText, output) {
  const invalid = (reason) => { throw Object.assign(new Error('AI 返回的章节切分不合法：' + reason), { splitInvalid: true }); };
  const { text, lines, lineStarts, totalLines } = materialLines(rawText);
  if (!text || !output || typeof output !== 'object' || Array.isArray(output)) invalid('缺少结果对象。');
  const splitSource = output.splitSource;
  if (!['headings', 'layout', 'semantic', 'mixed'].includes(splitSource)) invalid('splitSource 无效。');
  const layoutFeature = output.layoutFeature ?? null;
  if (layoutFeature !== null && !Object.hasOwn(SPLIT_LAYOUT_FEATURES, layoutFeature)) invalid('layoutFeature 无效。');
  if (splitSource === 'layout' && layoutFeature === null) invalid('按版式切分缺少 layoutFeature。');
  if (splitSource !== 'layout' && layoutFeature !== null) invalid('只有按版式切分才能给出 layoutFeature。');
  if (output.notes !== undefined && output.notes !== null && typeof output.notes !== 'string') invalid('notes 必须是文字。');
  const rawSegments = output.segments;
  if (!Array.isArray(rawSegments) || rawSegments.length < 1 || rawSegments.length > MAX_SPLIT_SEGMENTS) invalid('segments 数量无效。');
  const totalChars = materialChars(text);
  const segments = [];
  let previousStart = 0;
  for (const [index, raw] of rawSegments.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('第 ' + (index + 1) + ' 章格式无效。');
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title || title.length > 120) invalid('第 ' + (index + 1) + ' 章缺少建议标题。');
    if (!isInt(raw.startLine) || raw.startLine < 1 || raw.startLine > totalLines || raw.startLine <= previousStart) invalid('第 ' + (index + 1) + ' 章起点行号无效（须在 1–' + totalLines + ' 且晚于上一章）。');
    const titleLine = raw.titleLine;
    const segmentSource = raw.source === undefined ? splitSource : raw.source;
    if (!['headings', 'layout', 'semantic'].includes(segmentSource)) invalid('第 ' + (index + 1) + ' 章 splitSource 无效。');
    if (titleLine !== null && (!isInt(titleLine) || titleLine < 1 || titleLine > totalLines)) invalid('第 ' + (index + 1) + ' 章标题行号越界。');
    if (segmentSource === 'headings' && titleLine === null) invalid('第 ' + (index + 1) + ' 章缺少标题行号。');
    if (segmentSource !== 'headings' && titleLine !== null) invalid('第 ' + (index + 1) + ' 章不应给出标题行号（未采用明确章标题）。');
    if (titleLine !== null && titleLine !== raw.startLine) invalid('第 ' + (index + 1) + ' 章标题行必须等于章节起点。');
    if (titleLine !== null && !lines[titleLine - 1].trim()) invalid('第 ' + (index + 1) + ' 章标题行是空行。');
    if (!isInt(raw.suggestedOwner) || raw.suggestedOwner < 1 || raw.suggestedOwner > 100000) invalid('第 ' + (index + 1) + ' 章建议归属无效。');
    if (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) invalid('第 ' + (index + 1) + ' 章置信度无效。');
    const basis = typeof raw.basis === 'string' ? raw.basis.trim() : '';
    if (!basis || basis.length > 400) invalid('第 ' + (index + 1) + ' 章缺少判断依据。');
    previousStart = raw.startLine;
    segments.push({ title, titleLine, startLine: raw.startLine, suggestedOwner: raw.suggestedOwner, confidence: raw.confidence, basis, source: segmentSource });
  }
  const firstStart = segments[0].startLine;
  const prefaceRaw = output.preface ?? null;
  if (firstStart === 1) {
    if (prefaceRaw !== null) invalid('第 1 行已是章节起点，不能同时有前言。');
  } else if (!prefaceRaw || typeof prefaceRaw !== 'object' || prefaceRaw.startLine !== 1 || prefaceRaw.endLine !== firstStart - 1) {
    invalid('前言范围应为第 1–' + (firstStart - 1) + ' 行。');
  }
  const resultSegments = segments.map((segment, index) => {
    const endLine = index + 1 < segments.length ? segments[index + 1].startLine - 1 : totalLines;
    if (endLine < segment.startLine) invalid('第 ' + (index + 1) + ' 章终点早于起点。');
    if (segment.titleLine !== null && (segment.titleLine < segment.startLine || segment.titleLine > endLine)) invalid('第 ' + (index + 1) + ' 章标题行不在切分范围内。');
    const bodyLines = [];
    for (let line = segment.startLine; line <= endLine; line++) if (line !== segment.titleLine) bodyLines.push(lines[line - 1]);
    const body = bodyLines.join('\n').trim();
    const charStart = lineStarts[segment.startLine - 1];
    const charEnd = lineStarts[endLine] - 1;
    let firstBodyLine = 0;
    for (let line = segment.startLine; line <= endLine; line++) if (line !== segment.titleLine && lines[line - 1].trim()) { firstBodyLine = line; break; }
    const firstRaw = firstBodyLine ? lines[firstBodyLine - 1] : '';
    const bodyStart = firstBodyLine ? lineStarts[firstBodyLine - 1] + (firstRaw.length - firstRaw.trimStart().length) : charEnd;
    const bodyEnd = firstBodyLine ? bodyStart + body.length : charEnd;
    const titleExcerpt = segment.titleLine ? lines[segment.titleLine - 1].trim() : '';
    return {
      id: 'seg-' + (index + 1), index, ...segment, endLine, charStart, charEnd, bodyStart, bodyEnd, body,
      chars: materialChars(body), titleExcerpt, owner: segment.suggestedOwner, removed: false, adjusted: false, titleEdited: false, originalNo: index + 1,
    };
  });
  if (splitSource === 'layout') {
    if (resultSegments.length < 2) invalid('按版式切分至少需要 2 块。');
    const sizes = resultSegments.map((segment) => segment.chars);
    const min = Math.min(...sizes), max = Math.max(...sizes);
    if (min < SPLIT_LAYOUT_MIN_CHARS) invalid('按版式切分的块不足 ' + SPLIT_LAYOUT_MIN_CHARS + ' 字。');
    if (max > min * SPLIT_LAYOUT_MAX_RATIO) invalid('按版式切分的块篇幅悬殊（超过 ' + SPLIT_LAYOUT_MAX_RATIO + ' 倍）。');
  }
  let preface = null;
  if (firstStart > 1) {
    const prefaceText = lines.slice(0, firstStart - 1).join('\n').trim();
    preface = { startLine: 1, endLine: firstStart - 1, chars: materialChars(prefaceText), head: previewOf(prefaceText, 72), start: 0, end: lineStarts[firstStart - 1] };
  }
  return {
    splitSource, layoutFeature, layoutLabel: splitSource === 'mixed' ? '混合识别' : layoutFeature ? SPLIT_LAYOUT_FEATURES[layoutFeature] : '',
    notes: splitSource === 'headings' ? '' : SPLIT_NO_TITLE_NOTE,
    text, lines, lineStarts, totalLines, totalChars, preface, segments: resultSegments,
  };
}


// 用户调整（改起点 / 拆分 / 合并 / 排除）后，按原文重算终点、字符偏移、字数与前言；不重新识别。
export function recalculateSplitResult(result) {
  const { text, lines, lineStarts, totalLines } = materialLines(result.text);
  result.text = text; result.lines = lines; result.lineStarts = lineStarts; result.totalLines = totalLines; result.totalChars = materialChars(text);
  const segs = result.segments ?? [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    seg.startLine = Math.max(1, Math.min(totalLines, Math.floor(seg.startLine) || 1));
    const nextStart = i + 1 < segs.length ? segs[i + 1].startLine : totalLines + 1;
    seg.endLine = Math.max(seg.startLine, nextStart - 1);
    if (seg.titleLine !== null && seg.titleLine !== undefined) seg.titleLine = seg.startLine;
    seg.titleExcerpt = seg.titleLine ? (lines[seg.titleLine - 1] || '').trim() : '';
    const bodyLines = [];
    for (let line = seg.startLine; line <= seg.endLine; line++) if (line !== seg.titleLine) bodyLines.push({ line, text: lines[line - 1] || '' });
    while (bodyLines.length && !bodyLines[0].text.trim()) bodyLines.shift();
    while (bodyLines.length && !bodyLines[bodyLines.length - 1].text.trim()) bodyLines.pop();
    seg.body = bodyLines.map((row) => row.text).join('\n').trim();
    seg.chars = materialChars(seg.body);
    seg.charStart = lineStarts[seg.startLine - 1] ?? 0;
    seg.charEnd = (lineStarts[seg.endLine] ?? text.length + 1) - 1;
    seg.bodyStart = bodyLines.length ? lineStarts[bodyLines[0].line - 1] + (bodyLines[0].text.length - bodyLines[0].text.trimStart().length) : seg.charEnd;
    seg.bodyEnd = bodyLines.length ? seg.bodyStart + seg.body.length : seg.charEnd;
    seg.index = i;
  }
  const firstStart = segs.length ? segs[0].startLine : totalLines + 1;
  if (firstStart > 1) {
    const prefaceText = lines.slice(0, firstStart - 1).join('\n').trim();
    result.preface = { startLine: 1, endLine: firstStart - 1, chars: materialChars(prefaceText), head: previewOf(prefaceText, 72), start: 0, end: lineStarts[firstStart - 1] };
  } else result.preface = null;
  return result;
}

// 程序校验：连续前缀 1..K、K < 计划总章数（自由写作不设上限）、空章、重复/跳号/乱序/超出/写满、64 KiB。
// 输入为按切分起点排序的当前有效章节（已排除的不传入）。
export function formalImportIssues({ sections = [], preface = null, prefaceMode = 'exclude', totalBytes = 0, targetCount = 0, free = false } = {}) {
  const issues = [];
  const active = [...sections].filter((row) => row && !row.removed);
  if (!active.length) { issues.push({ code: 'no-rows', title: '没有可导入的章节', text: '已排除全部章节；请恢复章节，或清空后重新带入内容。' }); return issues; }
  const empties = active.filter((row) => !String(row.body ?? '').trim());
  if (empties.length) issues.push({ code: 'empty', title: empties.length > 1 ? '有 ' + empties.length + ' 章没有正文' : '空章：' + empties[0].title, text: empties.map((row) => '「' + row.title + '」只有标题，没有正文').join('；') + '。请调整切分起点，或把没有正文的章节设为不导入。' });
  const owners = active.map((row) => Number(row.owner));
  const count = new Map();
  for (const owner of owners) count.set(owner, (count.get(owner) || 0) + 1);
  const dupGroups = [...count.entries()].filter(([, n]) => n > 1);
  if (dupGroups.length) issues.push({ code: 'duplicate', title: '章号重复', text: dupGroups.map(([owner, n]) => '第 ' + owner + ' 章有 ' + n + ' 项').join('；') + '。每一项只能对应一个章节；可以调整其中一项的归属，或排除重复项。' });
  const planTotal = !free && Number(targetCount) > 0 ? Number(targetCount) : null;
  if (planTotal !== null) {
    const over = active.filter((row) => Number(row.owner) > planTotal);
    if (over.length) issues.push({ code: 'over', title: '超出计划总章数', text: '第 ' + over[0].owner + ' 章超出第 1 步设定的计划总章数（' + planTotal + ' 章）。可回第 1 步调整总章数，或排除超出项；也可以改用范本参考。' });
  }
  const maxOwner = Math.max(...owners);
  const cap = planTotal !== null ? Math.min(maxOwner, planTotal) : maxOwner;
  const have = new Set(owners);
  const missing = [];
  for (let n = 1; n <= cap; n++) if (!have.has(n)) missing.push(n);
  if (missing.length) {
    if (active.length === 1 && active[0].titleLine === null && owners[0] > 1) {
      issues.push({ code: 'missing', title: '已写章节需从第 1 章起连续', text: '整段内容目前归到第 ' + owners[0] + ' 章，但第 1–' + (owners[0] - 1) + ' 章还没有内容。正文续写要求已写章节从第 1 章起连续，不能留空。' });
    } else {
      const label = missing.length === 1 ? '第 ' + missing[0] + ' 章' : '第 ' + missing[0] + '–' + missing[missing.length - 1] + ' 章';
      issues.push({ code: 'missing', title: '已写章节不连续（缺' + label + '）', text: '正文续写要求已写章节从第 1 章起连续，不能跳号。可调整归属，或按原文顺序重新对应。' });
    }
  }
  let orderBad = false;
  for (let index = 1; index < owners.length; index++) if (owners[index] <= owners[index - 1]) { orderBad = true; break; }
  if (orderBad) issues.push({ code: 'order', title: '章节顺序与原文顺序不一致', text: '章节归属顺序与原文顺序不一致。可调整归属，或按原文顺序重新对应。' });
  if (planTotal !== null && maxOwner === planTotal && !dupGroups.length && !missing.length) issues.push({ code: 'full', title: '已写满计划总章数', text: '已写满计划总章数 ' + planTotal + ' 章，没有剩余章节给后续续写；正文续写至少需要留 1 章。可回第 1 步调大总章数，或减少导入章节。' });
  // 有效正文超过 64 KiB 不再拦截：改用长正文续写模式（计划前节选/摘要 + 计划后分块完整重读）。
  return issues;
}


// 把界面确认后的切分映射（隐藏字段 JSON）按原文机械还原为素材 sections 与前言；不重新识别标题、不调用模型。
export function confirmedMaterialFromMapping(rawText, mapping, { targetCount = 0, free = false } = {}) {
  if (!mapping || typeof mapping !== 'object' || !Array.isArray(mapping.segments)) return { issues: [{ code: 'no-rows', title: '缺少章节切分结果', text: '请先让 AI 识别章节并确认切分结果。' }], sections: [] };
  const { text, lines, lineStarts, totalLines } = materialLines(rawText);
  // 先按全部原始段（含被排除段）计算区间，再筛掉被排除段：避免排除中间章后其正文被并入前章。
  const allSegments = mapping.segments.filter((seg) => seg && typeof seg === 'object').map((seg, index) => ({
    removed: Boolean(seg.removed), rawIndex: index,
    id: String(seg.id || ('seg-' + (index + 1))),
    title: String(seg.title ?? '').trim(), startLine: Number(seg.startLine), titleLine: seg.titleLine === null || seg.titleLine === undefined ? null : Number(seg.titleLine),
    owner: Number(seg.owner ?? seg.suggestedOwner), confidence: Number(seg.confidence), basis: String(seg.basis ?? ''), adjusted: Boolean(seg.adjusted), titleEdited: Boolean(seg.titleEdited),
  }));
  if (!allSegments.some((seg) => !seg.removed)) return { issues: [{ code: 'no-rows', title: '没有可导入的章节', text: '已排除全部章节；请恢复章节，或清空后重新带入内容。' }], sections: [] };
  for (const [index, seg] of allSegments.entries()) {
    if (!Number.isInteger(seg.startLine) || seg.startLine < 1 || seg.startLine > totalLines) return { issues: [{ code: 'range', title: '切分起点无效', text: '第 ' + (index + 1) + ' 章起点行号无效，请重新识别或调整切分。' }], sections: [] };
    if (index > 0 && seg.startLine <= allSegments[index - 1].startLine) return { issues: [{ code: 'range', title: '切分起点无效', text: '章节切分起点必须严格递增，请调整切分。' }], sections: [] };
  }
  const rawSegments = allSegments.filter((seg) => !seg.removed);
  const active = [];
  for (const [index, seg] of rawSegments.entries()) {
    const nextRaw = allSegments[seg.rawIndex + 1];
    const nextStart = nextRaw ? nextRaw.startLine : totalLines + 1;
    const endLine = nextStart - 1;
    const titleLine = seg.titleLine;
    if (titleLine !== null && (!Number.isInteger(titleLine) || titleLine < seg.startLine || titleLine > endLine)) return { issues: [{ code: 'range', title: '标题行无效', text: '第 ' + (index + 1) + ' 章标题行不在切分范围内，请调整切分。' }], sections: [] };
    const bodyLines = [];
    for (let line = seg.startLine; line <= endLine; line++) if (line !== titleLine) bodyLines.push({ line, text: lines[line - 1] });
    while (bodyLines.length && !bodyLines[0].text.trim()) bodyLines.shift();
    while (bodyLines.length && !bodyLines[bodyLines.length - 1].text.trim()) bodyLines.pop();
    const body = bodyLines.map((row) => row.text).join('\n').trim();
    const charStart = lineStarts[seg.startLine - 1];
    const charEnd = lineStarts[endLine] - 1;
    const bodyStart = bodyLines.length ? lineStarts[bodyLines[0].line - 1] + (bodyLines[0].text.length - bodyLines[0].text.trimStart().length) : charEnd;
    const bodyEnd = bodyLines.length ? bodyStart + body.length : charEnd;
    active.push({ ...seg, index, endLine, charStart, charEnd, bodyStart, bodyEnd, body, chars: materialChars(body) });
  }
  const firstStart = active[0].startLine;
  const preface = firstStart > 1 ? { start: 0, end: lineStarts[firstStart - 1], text: lines.slice(0, firstStart - 1).join('\n').trim() } : null;
  const prefaceMode = preface && mapping.prefaceMode === 'merge' ? 'merge' : 'exclude';
  let totalBytes = 0;
  for (const seg of active) totalBytes += utf8Bytes(seg.body) + (seg.owner === 1 && prefaceMode === 'merge' && preface ? utf8Bytes(preface.text) : 0);
  const issues = formalImportIssues({ sections: active, prefaceMode, totalBytes, targetCount, free });
  if (issues.length) return { issues, sections: [] };
  const sections = active.map((seg, index) => ({
    id: 'sec-' + (index + 1), title: seg.title, start: seg.charStart, end: seg.charEnd,
    bodyStart: seg.bodyStart, bodyEnd: seg.bodyEnd, owner: seg.owner, startLine: seg.startLine, endLine: seg.endLine, titleLine: seg.titleLine,
  }));
  return { issues: [], sections, prefaceMode, preface: preface ? { mode: prefaceMode, start: 0, end: preface.end } : undefined };
}

// 素材指纹只覆盖影响生成的字段：版本、类型、原文、摘要与已确认分段。
export function materialFingerprint(material) {
  if (!material) return '';
  // 旧素材没有 usage 时不额外写键，避免既有候选依据失效。
  return fingerprint(JSON.stringify({
    version: material.version, kind: material.kind, ...(material.usage ? { usage: material.usage } : {}), raw: fingerprint(material.rawText),
    summary: material.summary ?? '',
    ...(material.preface?.mode === 'merge' ? { prefaceMode: 'merge' } : {}),
    sections: (material.sections ?? []).map((row) => [row.id, row.title, row.start, row.end, row.chapterId ?? '']),
  }));
}

export function materialBrief(material, { formal = false } = {}) {
  if (!material) return null;
  const analysis = analyzeMaterial(material.rawText, { kind: material.kind });
  const sections = Array.isArray(material.sections) ? material.sections : analysis.sections;
  const confirmed = sections.some((row) => row && row.owner !== undefined);
  const unit = material.kind === 'script' ? '场' : material.kind === 'outline' ? '节' : '章';
  const usage = resolveMaterialUsage(material, formal);
  return {
    kind: material.kind, kindLabel: materialKindLabel(material.kind), usage, usageLabel: materialUsageLabel(usage), chars: analysis.chars, bytes: utf8Bytes(material.rawText),
    sectionCount: sections.length, unit, summaryChars: material.summary ? [...material.summary].length : 0,
    createdAt: material.createdAt, sections, preface: analysis.preface, anomalies: confirmed ? [] : analysis.anomalies,
    importable: material.kind === 'manuscript' && sections.length > 0 && (confirmed || !analysis.anomalies.length),
    canWholeChapter: material.kind === 'manuscript' && sections.length === 0,
  };
}

// 呈现用的首尾预览；只用于预览与确认，不改正文。
// 正式档正文续写（旧素材）：只在满足 1 ≤ K < N、连续覆盖开篇、无分章异常且完整历史不超过上限时允许导入。
export function formalImportIssue(analysis, targetCount) {
  if (!analysis || analysis.kind !== 'manuscript') return '';
  if (analysis.empty) return '已有正文为空，无法作为正文续写；请输入内容或改用其他内容类型。';
  if (analysis.anomalies?.length) return '已有正文无法结构化导入：' + analysis.anomalies.slice(0, 3).join('；');
  const sections = analysis.sections ?? [];
  if (!sections.length) return '已有正文未识别到独立章标题，无法作为正文续写；请改用范本参考或自由写作。';
  const count = sections.length;
  if (!(count >= 1 && count < targetCount)) return '已有正文识别到 ' + count + ' 章，正文续写需导入少于计划总章数 ' + targetCount + ' 章的前 ' + count + ' 章；请调整计划总章数或改用自由写作。';
  let bytes = 0;
  for (const [index, section] of sections.entries()) {
    const block = analysis.text.slice(section.start, section.end).trim();
    const body = (section.body ?? block.slice(String(section.title ?? '').length).trim());
    if (!body) return '已有正文第 ' + (index + 1) + ' 章「' + (section.title ?? '') + '」没有正文，无法导入。';
    bytes += utf8Bytes(body);
  }
  // >64 KiB 至 1 MiB 走长正文续写模式，不再在此拦截。
  return '';
}

// 按用户确认的切分/标题/归属/前言输出写入章节；不再重新解析原文。旧素材（无 owner）沿用原识别路径。
export function formalImportRows(material, targetCount) {
  const stored = Array.isArray(material?.sections) ? material.sections : [];
  const confirmed = stored.some((row) => row && row.owner !== undefined);
  if (confirmed) {
    const rows = stored.map((row) => ({ ...row, body: material.rawText.slice(row.bodyStart, row.bodyEnd).trim() }));
    const prefaceText = material.preface?.mode === 'merge' ? material.rawText.slice(material.preface.start ?? 0, material.preface.end).trim() : '';
    const totalBytes = rows.reduce((sum, row) => sum + utf8Bytes(row.body) + (row.owner === 1 && prefaceText ? utf8Bytes(prefaceText) : 0), 0);
    const issues = formalImportIssues({ sections: rows, preface: material.preface, prefaceMode: material.preface?.mode ?? 'exclude', totalBytes, targetCount, free: !(Number(targetCount) > 0) });
    if (issues.length) throw new Error(issues[0].text);
    return rows.sort((a, b) => a.owner - b.owner).map((row) => {
      let body = row.body;
      if (row.owner === 1 && prefaceText) body = prefaceText + '\n\n' + body;
      return { owner: row.owner, chapterIndex: row.owner - 1, title: row.title, body, sourceId: 'material:' + row.id, initialFingerprint: fingerprint(body) };
    });
  }
  const analysis = analyzeMaterial(material.rawText, { kind: 'manuscript' });
  const issue = formalImportIssue(analysis, targetCount);
  if (issue) throw new Error(issue);
  return analysis.sections.map((section, index) => {
    const block = analysis.text.slice(section.start, section.end).trim();
    const body = (section.body ?? block.slice(section.title.length).trim());
    return { owner: index + 1, chapterIndex: index, title: section.title, body, sourceId: 'material:' + section.id, initialFingerprint: fingerprint(body) };
  });
}


// ---------- 大文本分块 AI 切分：单块 JSON ≤130 KiB，合并后按全文重算校验 ----------
export const SPLIT_CHUNK_OVERLAP_UNITS = 4;
export const SPLIT_CHUNK_OVERLAP_BYTES = 4096;
export const SPLIT_CHUNK_META_RESERVE = 2048;

const splitBaseInput = (numbered, { instruction = '' } = {}) => ({
  instruction: String(instruction ?? '').trim(),
  text: numbered,
});
const splitRow = (unit) => ({ line: unit.line, text: unit.text, ...(unit.part !== undefined ? { part: unit.part, parts: unit.parts } : {}) });
const splitRowBytes = (unit) => utf8Bytes(JSON.stringify(splitRow(unit)));

// 超长单行按字符分片：同一行号、part/parts 标注，不制造章节边界。
function splitLongLine(lineNo, text, maxRowBytes) {
  const fragments = [];
  let rest = text;
  while (rest.length) {
    let taken = takeUtf8(rest, Math.max(256, maxRowBytes - 256));
    if (!taken.text.length) taken = { text: rest.slice(0, 1), chars: 1 };
    while (taken.text.length > 1 && utf8Bytes(JSON.stringify({ line: lineNo, text: taken.text, part: 1, parts: 2 })) > maxRowBytes) {
      taken = takeUtf8(taken.text, Math.max(64, Math.floor(utf8Bytes(taken.text) * 0.8)));
    }
    fragments.push(taken.text);
    rest = rest.slice(taken.text.length);
  }
  return fragments.map((piece, index) => ({ line: lineNo, text: piece, part: index + 1, parts: fragments.length }));
}

// 规划分块：整份输入 ≤130 KiB 时保持单块旧协议；否则按行分块，块间带重叠上下文与全局行号。
export function chapterSplitChunkPlan(rawText, opts = {}) {
  const { lines, totalLines } = materialLines(rawText);
  const numbered = lines.map((line, index) => (index + 1) + '|' + line).join('\n');
  const base = splitBaseInput(numbered, opts);
  if (utf8Bytes(JSON.stringify(base)) <= SPLIT_INPUT_LIMIT_BYTES) {
    return { single: true, chunks: [{ index: 0, total: 1, coreStartLine: 1, coreEndLine: totalLines, windowStartLine: 1, windowEndLine: totalLines, startsMidLine: false, input: base }] };
  }
  const budget = SPLIT_INPUT_LIMIT_BYTES - SPLIT_CHUNK_META_RESERVE - SPLIT_CHUNK_OVERLAP_BYTES;
  const units = [];
  lines.forEach((line, index) => {
    const unit = { line: index + 1, text: line };
    if (splitRowBytes(unit) > budget) units.push(...splitLongLine(index + 1, line, budget));
    else units.push(unit);
  });
  const groups = [];
  let current = [], currentBytes = 0;
  for (const unit of units) {
    const bytes = splitRowBytes(unit) + 1;
    if (current.length && currentBytes + bytes > budget) { groups.push(current); current = []; currentBytes = 0; }
    current.push(unit); currentBytes += bytes;
  }
  if (current.length) groups.push(current);
  const total = groups.length;
  const chunks = groups.map((core, index) => {
    const previous = index > 0 ? groups[index - 1] : [];
    const overlap = [];
    let overlapBytes = 0;
    for (let i = previous.length - 1; i >= 0 && overlap.length < SPLIT_CHUNK_OVERLAP_UNITS; i--) {
      const bytes = splitRowBytes(previous[i]) + 1;
      if (overlapBytes + bytes > SPLIT_CHUNK_OVERLAP_BYTES) break;
      overlap.unshift(previous[i]); overlapBytes += bytes;
    }
    const windowUnits = [...overlap, ...core];
    const startsMidLine = core[0].part !== undefined && core[0].part > 1;
    const chunk = {
      index, total,
      coreStartLine: core[0].line, coreEndLine: core[core.length - 1].line,
      windowStartLine: windowUnits[0].line, windowEndLine: windowUnits[windowUnits.length - 1].line,
      startsMidLine,
    };
    const baseInput = splitBaseInput('', opts);
    delete baseInput.text;
    const input = { protocol: 2, ...baseInput, chunk, lines: windowUnits.map(splitRow) };
    return { ...chunk, input };
  });
  return { single: false, chunks };
}

// 合并各块结果：只收 core 范围内的新起点，允许空块；合并后按全文重算偏移、前言与校验。
export function mergeChapterSplitChunks(rawText, outputs, plan = null) {
  const invalid = (reason) => { throw Object.assign(new Error('AI 返回的章节切分不合法：' + reason), { splitInvalid: true }); };
  const { text, totalLines } = materialLines(rawText);
  if (!Array.isArray(outputs) || !outputs.length) invalid('缺少分块识别结果。');
  if (plan?.single) return validateChapterSplit(text, outputs[0]);
  const chunks = plan?.chunks;
  if (chunks && outputs.length !== chunks.length) invalid('分块识别结果数量不匹配。');
  const merged = [];
  const sources = new Set();
  let layoutFeature = null;
  let notes = '';
  let previousStart = 0;
  outputs.forEach((output, index) => {
    const chunk = chunks ? chunks[index] : { index, total: outputs.length, coreStartLine: 1, coreEndLine: totalLines, startsMidLine: false };
    if (!output || typeof output !== 'object' || Array.isArray(output)) invalid('第 ' + (index + 1) + ' 块缺少结果对象。');
    const splitSource = output.splitSource;
    if (!['headings', 'layout', 'semantic'].includes(splitSource)) invalid('第 ' + (index + 1) + ' 块 splitSource 无效。');
    const feature = output.layoutFeature ?? null;
    if (feature !== null && !Object.hasOwn(SPLIT_LAYOUT_FEATURES, feature)) invalid('第 ' + (index + 1) + ' 块 layoutFeature 无效。');
    if (splitSource === 'layout' && feature === null) invalid('第 ' + (index + 1) + ' 块按版式切分缺少 layoutFeature。');
    if (splitSource !== 'layout' && feature !== null) invalid('第 ' + (index + 1) + ' 块只有按版式切分才能给出 layoutFeature。');
    if (!Array.isArray(output.segments)) invalid('第 ' + (index + 1) + ' 块缺少 segments 列表。');
    sources.add(splitSource);
    if (splitSource === 'layout' && layoutFeature === null) layoutFeature = feature;
    for (const [at, raw] of output.segments.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章格式无效。');
      const title = typeof raw.title === 'string' ? raw.title.trim() : '';
      if (!title || title.length > 120) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章缺少建议标题。');
      const startLine = raw.startLine;
      if (!isInt(startLine) || startLine < chunk.coreStartLine || startLine > chunk.coreEndLine || startLine > totalLines) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章起点不在本块核心范围（' + chunk.coreStartLine + '–' + chunk.coreEndLine + '）。');
      if (chunk.startsMidLine && startLine === chunk.coreStartLine) invalid('超长单行分片内不能开始新章。');
      if (startLine <= previousStart) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章起点须晚于上一章。');
      const titleLine = raw.titleLine;
      if (titleLine !== null && titleLine !== undefined && (!isInt(titleLine) || titleLine < 1 || titleLine > totalLines)) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章标题行号越界。');
      if (splitSource === 'headings' && (titleLine === null || titleLine === undefined)) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章缺少标题行号。');
      if (splitSource !== 'headings' && titleLine !== null && titleLine !== undefined) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章不应给出标题行号。');
      if (titleLine !== null && titleLine !== undefined && titleLine !== startLine) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章标题行必须等于章节起点。');
      if (!isInt(raw.suggestedOwner) || raw.suggestedOwner < 1 || raw.suggestedOwner > 100000) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章建议归属无效。');
      if (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章置信度无效。');
      const basis = typeof raw.basis === 'string' ? raw.basis.trim() : '';
      if (!basis || basis.length > 400) invalid('第 ' + (index + 1) + ' 块第 ' + (at + 1) + ' 章缺少判断依据。');
      previousStart = startLine;
      merged.push({ title, titleLine: titleLine ?? null, startLine, suggestedOwner: raw.suggestedOwner, confidence: raw.confidence, basis, source: splitSource });
      if (merged.length > MAX_SPLIT_SEGMENTS) invalid('segments 数量超过 ' + MAX_SPLIT_SEGMENTS + ' 项上限，请拆分后重试。');
    }
    if (index === 0 && typeof output.notes === 'string') notes = output.notes;
  });
  if (!merged.length) invalid('所有分块都没有返回章节起点。');
  const splitSource = sources.size === 1 ? [...sources][0] : 'mixed';
  // 前言全局计算：首章起点 >1 时由程序给出 1..首章起点-1，模型漏报也保持一致。
  const firstStart = merged[0].startLine;
  const preface = firstStart > 1 ? { startLine: 1, endLine: firstStart - 1 } : null;
  return validateChapterSplit(text, {
    splitSource,
    layoutFeature: splitSource === 'layout' ? layoutFeature : null,
    notes,
    preface,
    segments: merged,
  });
}

export function materialSectionsPreview(material) {
  const analysis = analyzeMaterial(material.rawText, { kind: material.kind });
  return { ...analysis, sections: analysis.sections.map(({ id, title, start, end, chars, head, tail, body }, index) => ({ id, title, start, end, chars, head, tail, index })) };
}

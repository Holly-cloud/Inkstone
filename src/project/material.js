// 开书素材的规范化、识别、分段与指纹。纯函数，渲染进程与主进程共用。
import { fingerprint } from '../review/core/ids.mjs';

export const MATERIAL_VERSION = 1;
export const MAX_MATERIAL_BYTES = 256 * 1024;
export const MAX_MATERIAL_SUMMARY_BYTES = 6 * 1024;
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
// 正式档正文续写：限制可导入规模，完整历史不超过 64 KiB；超出时要求删减或改用参考。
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
    if (code === 0) return { blocking: '内容含二进制字符（如 NUL），请改写为纯文本后再粘贴。', warning: '' };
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

// 根据类型找分章/分场/分节边界；无独立标题时返回空数组。
export function detectMaterialSections(rawText, kind) {
  const text = String(rawText ?? '');
  if (!text) return [];
  const all = lineRecords(text);
  let rows;
  if (kind === 'manuscript') rows = all.filter((row) => isChapterHeading(row.text));
  else if (kind === 'script') {
    const numbered = all.filter((row) => sceneRe.test(row.text) && row.text.length <= 80 && !/[。！？!?；;]$/u.test(row.text));
    rows = numbered.length ? numbered : all.filter((row) => isSceneHeading(row.text));
  } else rows = all.filter((row) => outlineHeadingRe.test(row.text) || isChapterHeading(row.text));
  if (!rows.length) return [];
  const allRows = rows;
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
  if (detail.length >= MAX_MATERIAL_SECTIONS && detail.some((row) => row.capped)) anomalies.push('分章/分场数量超过 ' + MAX_MATERIAL_SECTIONS + ' 项上限，无法完整结构化，请拆分后重试');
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

export function materialFromInput({ rawText, kind, summary = '', usage, createdAt } = {}) {
  const text = normalizeMaterialText(rawText);
  if (!text) throw new Error('请粘贴要使用的内容，或关闭「使用已有内容」。');
  const bytes = utf8Bytes(text);
  if (bytes > MAX_MATERIAL_BYTES) throw new Error('内容超过 256 KiB 上限（当前 ' + bytes + ' 字节），请删减后再创建。');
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
  const analysis = analyzeMaterial(text, { kind });
  const sections = analysis.sections.slice(0, MAX_MATERIAL_SECTIONS).map(({ id, title, start, end }) => ({ id, title, start, end }));
  return { version: MATERIAL_VERSION, kind, ...(chosenUsage ? { usage: chosenUsage } : {}), rawText: text, ...(note ? { summary: note } : {}), ...(sections.length ? { sections } : {}), createdAt: createdAt ?? new Date().toISOString() };
}

// 素材指纹只覆盖影响生成的字段：版本、类型、原文、摘要与已确认分段。
export function materialFingerprint(material) {
  if (!material) return '';
  // 旧素材没有 usage 时不额外写键，避免既有候选依据失效。
  return fingerprint(JSON.stringify({
    version: material.version, kind: material.kind, ...(material.usage ? { usage: material.usage } : {}), raw: fingerprint(material.rawText),
    summary: material.summary ?? '',
    sections: (material.sections ?? []).map((row) => [row.id, row.title, row.start, row.end, row.chapterId ?? '']),
  }));
}

export function materialBrief(material, { formal = false } = {}) {
  if (!material) return null;
  const analysis = analyzeMaterial(material.rawText, { kind: material.kind });
  const sections = Array.isArray(material.sections) ? material.sections : analysis.sections;
  const unit = material.kind === 'script' ? '场' : material.kind === 'outline' ? '节' : '章';
  const usage = resolveMaterialUsage(material, formal);
  return {
    kind: material.kind, kindLabel: materialKindLabel(material.kind), usage, usageLabel: materialUsageLabel(usage), chars: analysis.chars, bytes: utf8Bytes(material.rawText),
    sectionCount: sections.length, unit, summaryChars: material.summary ? [...material.summary].length : 0,
    createdAt: material.createdAt, sections, preface: analysis.preface, anomalies: analysis.anomalies,
    importable: material.kind === 'manuscript' && sections.length > 0 && !analysis.anomalies.length,
    canWholeChapter: material.kind === 'manuscript' && sections.length === 0,
  };
}

// 呈现用的首尾预览；只用于预览与确认，不改正文。
// 正式档正文续写：只在满足 1 ≤ K < N、连续覆盖开篇、无分章异常且完整历史不超过上限时允许导入。
export function formalImportIssue(analysis, targetCount) {
  if (!analysis || analysis.kind !== 'manuscript') return '';
  if (analysis.empty) return '已有正文为空，无法作为正文续写；请粘贴内容或改用其他内容类型。';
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
  if (bytes > FORMAL_IMPORT_HISTORY_BYTES) return '已有正文前 ' + count + ' 章共 ' + bytes + ' 字节，超过计划写作导入上限 ' + FORMAL_IMPORT_HISTORY_BYTES + ' 字节（64 KiB）；请删减原稿或改用范本参考 / 自由写作。';
  return '';
}

export function formalImportRows(material, targetCount) {
  const analysis = analyzeMaterial(material.rawText, { kind: 'manuscript' });
  const issue = formalImportIssue(analysis, targetCount);
  if (issue) throw new Error(issue);
  return analysis.sections.map((section) => {
    const block = analysis.text.slice(section.start, section.end).trim();
    const body = (section.body ?? block.slice(section.title.length).trim());
    return { title: section.title, body, sourceId: 'material:' + section.id, initialFingerprint: fingerprint(body) };
  });
}

export function materialSectionsPreview(material) {
  const analysis = analyzeMaterial(material.rawText, { kind: material.kind });
  return { ...analysis, sections: analysis.sections.map(({ id, title, start, end, chars, head, tail, body }, index) => ({ id, title, start, end, chars, head, tail, index })) };
}

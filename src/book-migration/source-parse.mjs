import { countWords } from '../chapters/chapter-model.js';

export const PARSER_VERSION = 1;
export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_SOURCE_CHAPTERS = 1000;
export const EXTRACT_BATCH_CHARS = 30000;
export const EXTRACT_OVERLAP_CHARS = 400;

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

export function decodeSourceBytes(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length > MAX_SOURCE_BYTES) throw new Error('文本超过 8 MiB，无法导入。');
  const denied = () => new Error('无法识别文本编码（仅支持 UTF-8、UTF-16、GB18030），文件可能损坏或不是纯文本。');
  let text, encoding;
  try {
    if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(3)); encoding = 'utf-8';
    } else if (data[0] === 0xff && data[1] === 0xfe) {
      text = new TextDecoder('utf-16le', { fatal: true }).decode(data.subarray(2)); encoding = 'utf-16le';
    } else if (data[0] === 0xfe && data[1] === 0xff) {
      text = new TextDecoder('utf-16be', { fatal: true }).decode(data.subarray(2)); encoding = 'utf-16be';
    } else {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); encoding = 'utf-8'; }
      catch { try { text = new TextDecoder('gb18030', { fatal: true }).decode(data); encoding = 'gb18030'; } catch { throw denied(); } }
    }
  } catch (error) {
    if (error?.message?.startsWith('无法识别文本编码')) throw error;
    throw denied();
  }
  if (text.includes('\u0000')) throw new Error('文本包含空字符，无法作为纯文本导入；请确认文件编码为 UTF-8、UTF-16 或 GB18030。');
  const bad = (text.match(/\ufffd/gu) ?? []).length;
  if (bad > 0 && (bad >= 8 || bad / Math.max(1, text.length) >= 0.005)) {
    throw new Error('文本疑似乱码或包含大量无效字符，无法导入；请确认文件编码为 UTF-8、UTF-16 或 GB18030。');
  }
  return { text, encoding };
}

function chineseNumber(raw) {
  const text = raw.replace(/[０-９]/gu, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
  if (/^\d+$/u.test(text)) return Number(text);
  let total = 0, section = 0, number = 0;
  for (const char of text) {
    if (Object.hasOwn(CN_DIGITS, char)) number = CN_DIGITS[char];
    else if (Object.hasOwn(CN_UNITS, char)) {
      const unit = CN_UNITS[char];
      if (unit === 10000) { total += (section + number) * unit; section = 0; number = 0; }
      else { section += (number || 1) * unit; number = 0; }
    } else return null;
  }
  return total + section + number;
}

const headingPattern = /^(第\s*[0-9０-９零〇一二两三四五六七八九十百千万]{1,12}\s*([章回节卷])|Chapter\s*[0-9]{1,4}|序章|序言|楔子|引子|尾声|后记|番外(?:\s*[0-9０-９一二三四五六七八九十]{0,4})?)(?:$|[\s:：、.．·—-]+[^\r\n]{0,40})$/iu;
const sentenceEnd = /[。！？!?；;，,]$/u;

function lineOf(text, offset) {
  let start = offset;
  while (start > 0 && text[start - 1] !== '\n' && text[start - 1] !== '\r') start--;
  let end = offset;
  while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
  return { start, end, line: text.slice(start, end) };
}

function headingCandidates(text) {
  const found = [];
  let offset = 0;
  while (offset <= text.length) {
    const next = text.indexOf('\n', offset);
    const lineEnd = next < 0 ? text.length : next;
    const raw = text.slice(offset, lineEnd).replace(/\r$/u, '');
    const line = raw.trim().replace(/[ \t\u3000]+/gu, ' ');
    if (line && line.length <= 48 && !sentenceEnd.test(line)) {
      const match = headingPattern.exec(line);
      if (match) {
        const isVolume = match[2] === '卷';
        const kind = isVolume ? 'volume' : 'chapter';
        let number = null;
        let rawNumber = null;
        const numeric = line.match(/^第\s*([0-9０-９零〇一二两三四五六七八九十百千万]{1,12})\s*[章回节卷]/u);
        if (numeric) rawNumber = numeric[1];
        else {
          const latin = line.match(/^Chapter\s*([0-9]{1,4})/iu);
          if (latin) rawNumber = latin[1];
        }
        if (rawNumber != null) number = chineseNumber(rawNumber);
        const start = offset + raw.indexOf(raw.trimStart());
        const end = start + line.length;
        found.push({ kind, number, title: line.slice(0, 80), start, end, lineStart: offset, lineEnd });
      }
    }
    if (next < 0) break;
    offset = next + 1;
  }
  return found;
}

function bodyCount(text, from, to) {
  if (to <= from) return 0;
  return text.slice(from, to).replace(/\s/gu, '').length;
}

function chapterRangeFlags(chapters, numberFlags) {
  const seen = new Set();
  for (const chapter of chapters) {
    chapter.flags = [];
    const key = chapter.title.replace(/\s+/gu, '').toLowerCase();
    if (chapter.kind !== 'preface' && seen.has(key)) chapter.flags.push('重复标题');
    seen.add(key);
    if (chapter.kind !== 'preface' && chapter.number != null) {
      const prev = numberFlags.prev;
      if (prev != null && chapter.number > prev) {
        const jump = chapter.number - prev;
        if (jump === 1) numberFlags.ok = true;
        else numberFlags.jumps.push({ from: prev, to: chapter.number });
      }
      if (prev == null || chapter.number > prev) numberFlags.prev = chapter.number;
    }
  }
  const sizes = chapters.filter(c => c.kind !== 'preface').map(c => c.words);
  const median = sizes.length ? [...sizes].sort((a, b) => a - b)[Math.floor(sizes.length / 2)] : 0;
  for (const chapter of chapters) {
    if (chapter.kind === 'preface') continue;
    if (chapter.words > 20000) chapter.flags.push('超长章');
    if (chapter.words < Math.max(50, Math.min(300, median * 0.08))) chapter.flags.push('异常短章');
  }
}

export function parseSourceText(text) {
  if (typeof text !== 'string') throw new Error('文本格式无效。');
  const normalizedText = text.replace(/^\ufeff/u, '');
  if (!normalizedText.trim()) return { ok: false, reason: '未读取到文本内容。' };
  if (new TextEncoder().encode(normalizedText).length > MAX_SOURCE_BYTES) return { ok: false, reason: '文本超过 8 MiB，无法导入。' };
  const candidates = headingCandidates(normalizedText);
  const chapterCandidates = candidates.filter(item => item.kind === 'chapter');
  let picked = chapterCandidates.length ? chapterCandidates : candidates;
  // 目录页：连续三个以上标题之间几乎没有正文，判定为目录行而不是正文章名。
  const gaps = picked.map((item, index) => index + 1 < picked.length ? bodyCount(normalizedText, item.lineEnd, picked[index + 1].lineStart) : null);
  const toc = new Set();
  const sequential = (a, b) => a.number == null || b.number == null || b.number > a.number;
  for (let i = 0; i < picked.length; i++) {
    let j = i;
    while (j + 1 < picked.length && gaps[j] !== null && gaps[j] < 15 && sequential(picked[j], picked[j + 1])) j++;
    if (j - i + 1 >= 3) for (let k = i; k <= j; k++) toc.add(k);
    i = j;
  }
  picked = picked.filter((_, index) => !toc.has(index));
  const warnings = [];
  if (toc.size) warnings.push({ code: 'toc', message: '已跳过疑似目录页的 ' + toc.size + ' 行标题。' });
  const chapters = [];
  const firstStart = picked[0]?.lineStart ?? normalizedText.length;
  if (firstStart > 0 && bodyCount(normalizedText, 0, firstStart) > 0) {
    chapters.push({ title: '卷首', start: 0, end: firstStart, ignored: true, kind: 'preface', number: null });
  }
  if (!picked.length) {
    chapters.push({ title: '全文', start: 0, end: normalizedText.length, ignored: false, kind: 'chapter', number: null });
    warnings.push({ code: 'no-heading', message: '未识别到章节标题，整份文本暂作一章；可拆分后再分析。' });
  } else {
    picked.forEach((item, index) => {
      chapters.push({ title: item.title, start: item.lineStart, end: picked[index + 1]?.lineStart ?? normalizedText.length,
        ignored: false, kind: 'chapter', number: item.number });
    });
  }
  const numbered = chapters.filter(c => c.kind !== 'preface');
  if (numbered.length > MAX_SOURCE_CHAPTERS) {
    return { ok: false, reason: '识别到 ' + numbered.length + ' 章，超过单部原书最多 ' + MAX_SOURCE_CHAPTERS + ' 章的解析与预算承载上限，未导入。' };
  }
  for (const item of chapters) {
    item.chars = Math.max(0, item.end - item.start);
    item.words = countWords(normalizedText.slice(item.start, item.end));
  }
  const numberFlags = { prev: null, jumps: [], ok: false };
  chapterRangeFlags(chapters, numberFlags);
  for (const jump of numberFlags.jumps) warnings.push({ code: 'chapter-jump', message: '章号疑似跳号：' + jump.from + ' → ' + jump.to + '（请核对是否漏章或识别错误）。' });
  if (chapters.some(c => c.flags.includes('重复标题'))) warnings.push({ code: 'duplicate-title', message: '存在重复章名，请核对是否需要合并或改标题。' });
  if (chapters.some(c => c.flags.includes('超长章'))) warnings.push({ code: 'long-chapter', message: '存在超过 2 万字的超长章，分析时会按片段拆分并携带少量重叠上下文。' });
  const lastEffective = [...chapters].reverse().find(c => !c.ignored && c.kind !== 'preface');
  if (lastEffective) {
    const tail = normalizedText.slice(lastEffective.start, lastEffective.end).replace(/\s+/gu, '');
    const unfinishedTail = /(?:未完待续|待续|敬请期待|下一?章见|to\s*be\s*continued)[）)】\]」』]*$/iu.test(tail);
    const noClosing = !/[。！？!?…」』”"）)】\]]$/u.test(tail);
    if (unfinishedTail || noClosing || lastEffective.words < 80) {
      warnings.push({ code: 'unfinished', message: '原书结尾可能未收束或未完结（疑似未完待续、结尾缺少收尾标点或末章过短）；仍可试做，分析会照常进行，收束可在蓝图中合并处理。' });
    }
  }
  const effective = chapters.filter(c => !c.ignored);
  return {
    ok: true,
    parserVersion: PARSER_VERSION,
    chapters: chapters.map((item, index) => ({ ...item, index })),
    warnings,
    totalChapters: chapters.length,
    chapterCount: effective.length,
    charCount: chapters.reduce((sum, item) => sum + (item.ignored ? 0 : item.words), 0),
    totalChars: normalizedText.length,
  };
}

function exactWords(text, chapter) {
  return countWords(text.slice(chapter.start, chapter.end));
}

export function applyIndexOps(text, chapters, ops = []) {
  let list = chapters.map((item, index) => ({ ...item, index, ignored: Boolean(item.ignored) }));
  for (const op of ops) {
    if (!op || !Number.isSafeInteger(op.index) || op.index < 0 || op.index >= list.length) continue;
    const at = op.index;
    if (op.op === 'rename') {
      const title = typeof op.title === 'string' ? op.title.trim().slice(0, 80) : '';
      if (title) list[at].title = title;
    } else if (op.op === 'ignore') {
      list[at].ignored = Boolean(op.ignored);
    } else if (op.op === 'merge' && at > 0) {
      const previous = list[at - 1], current = list[at];
      previous.end = current.end;
      previous.title = previous.title && !previous.title.startsWith('卷首') ? previous.title : current.title;
      previous.ignored = previous.ignored && current.ignored;
      list.splice(at, 1);
    } else if (op.op === 'split') {
      const current = list[at];
      const length = current.end - current.start;
      const offset = Math.max(1, Math.min(length - 1, Math.trunc(Number(op.offset) || Math.floor(length / 2))));
      let absolute = current.start + offset;
      const code = text.charCodeAt(absolute - 1);
      if (code >= 0xd800 && code <= 0xdbff && absolute < current.end) absolute += 1;
      if (absolute <= current.start || absolute >= current.end) continue;
      // 尽量落在换行或段落边界；找不到就按给定位置切。
      const windowStart = Math.max(current.start + 1, absolute - 400);
      const windowEnd = Math.min(current.end - 1, absolute + 400);
      const nearby = text.slice(windowStart, windowEnd);
      const newline = nearby.lastIndexOf('\n');
      if (newline >= 0) absolute = windowStart + newline + 1;
      if (absolute <= current.start || absolute >= current.end) continue;
      const next = { ...current, start: absolute, end: current.end, title: current.title.slice(0, 76) + '（续）', ignored: current.ignored };
      current.end = absolute;
      list.splice(at + 1, 0, next);
    }
  }
  list = list.map((item, index) => {
    const copy = { ...item, index };
    copy.chars = Math.max(0, copy.end - copy.start);
    copy.words = text ? exactWords(text, copy) : (Number.isFinite(copy.words) ? copy.words : 0);
    return copy;
  });
  return list;
}

export function validateChapterIndex(text, chapters) {
  if (!Array.isArray(chapters) || !chapters.length) return '切章结果为空。';
  if (chapters.length > MAX_SOURCE_CHAPTERS * 2) return '切章数量过多。';
  let cursor = 0;
  for (const [i, item] of chapters.entries()) {
    if (!item || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 80) return '第 ' + (i + 1) + ' 个切章标题无效。';
    if (!Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || item.start < 0 || item.end <= item.start || item.end > text.length) return '第 ' + (i + 1) + ' 个切章范围无效。';
    if (item.start !== cursor) return '第 ' + (i + 1) + ' 个切章与前一章的边界不连续。';
    if (item.end > item.start) {
      // all ranges must form a contiguous cover of the source text.
    }
    cursor = item.end;
  }
  if (cursor !== text.length) return '切章没有覆盖整份原稿。';
  return '';
}

export function normalizeIndex(raw, text) {
  if (!Array.isArray(raw)) return null;
  const chapters = raw.map((item, index) => ({
    index, title: typeof item?.title === 'string' ? item.title.trim().slice(0, 80) : '第 ' + (index + 1) + ' 章',
    start: Number.isSafeInteger(item?.start) ? item.start : -1,
    end: Number.isSafeInteger(item?.end) ? item.end : -1,
    ignored: Boolean(item?.ignored),
    kind: item?.kind === 'preface' ? 'preface' : 'chapter',
    number: Number.isSafeInteger(item?.number) ? item.number : null,
  }));
  if (validateChapterIndex(text, chapters)) return null;
  return applyIndexOps(text, chapters, []);
}

export function excerptForRange(text, start, end) { return text.slice(start, end); }

export function chapterTextHashInput(text, chapter) { return text.slice(chapter.start, chapter.end); }

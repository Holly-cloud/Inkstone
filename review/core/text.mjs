// 文本结构化：段落切分、句子切分、标题识别。纯函数，不依赖 Electron。
const CJK = '\\u3400-\\u9fff\\u3000-\\u303f\\uff00-\\uffef';

export function normalizeNewlines(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n');
}

/** 把硬换行的块拼回一行：中文之间不留空格，其余留一个空格。 */
function joinLines(block) {
  const re = new RegExp(`([${CJK}])\\s*\\n\\s*(?=[${CJK}])`, 'g');
  return block.replace(re, '$1').replace(/\s*\n\s*/g, ' ');
}

/**
 * 切段：优先按空行；整篇没有空行时按单行切。
 * 返回非空段落文本数组，顺序即正文顺序。
 */
export function splitParagraphs(text) {
  const t = normalizeNewlines(text).replace(/^\uFEFF/, '').trim();
  if (!t) return [];
  let blocks = t.split(/\n[ \t\u3000]*\n+/).map((s) => s.trim()).filter(Boolean);
  if (blocks.length === 1) {
    const lines = t.split('\n').map((s) => s.trim()).filter(Boolean);
    if (lines.length > 1) blocks = lines;
  }
  return blocks.map(joinLines).map((s) => s.trim()).filter(Boolean);
}

/** 首行像章节标题时返回它，否则 null。 */
export function detectTitle(text) {
  const first = normalizeNewlines(text).split('\n').map((l) => l.trim()).find(Boolean);
  if (!first) return null;
  if (first.length <= 40 && /^第.{1,12}[章节回幕篇]/.test(first)) return first;
  return null;
}

/** 去掉首个非空行（导入时把标题行从正文里摘出来）。 */
export function dropFirstNonEmptyLine(text) {
  const lines = normalizeNewlines(text).split('\n');
  const idx = lines.findIndex((l) => l.trim());
  if (idx >= 0) lines.splice(idx, 1);
  return lines.join('\n');
}

/** 句子切分：句末标点连同紧随的引号/括号归到前一句。返回带偏移的数组。 */
export function splitSentences(text) {
  const src = String(text ?? '');
  const out = [];
  const re = /[。！？!?…]+["”』」）)]*|\n+/g;
  let start = 0;
  let m;
  while ((m = re.exec(src))) {
    const end = m.index + m[0].length;
    if (src.slice(start, end).trim()) out.push({ text: src.slice(start, end), start, end });
    start = end;
  }
  if (start < src.length && src.slice(start).trim()) out.push({ text: src.slice(start), start, end: src.length });
  return out;
}

export function truncate(text, max = 40) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

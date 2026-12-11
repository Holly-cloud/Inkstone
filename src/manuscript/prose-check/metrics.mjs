// 可见字数与引号遮蔽：密度阈值沿用参考项目的 visible_chars_v1 口径，
// 只数汉字、全角字母与 ASCII 字母数字，标点与空白不计。纸间 countWords 数所有非空白字符，
// 同一段文字两者差约 15%，直接套阈值会系统性偏松，所以密度规则一律走这里。
const VISIBLE = /[\u4e00-\u9fff\uff21-\uff5aA-Za-z0-9]/gu;

export const visibleChars = (text) => (String(text ?? '').match(VISIBLE) ?? []).length;

// 成对引号（台词、系统播报、弹幕、碑匾原文）一律豁免形态检查。
// 引号片段不跨行：正文漏一个收引号很常见，跨行配对会把后面整段叙述静默算成引号内。
const QUOTE_PAIRS = [['「', '」'], ['『', '』'], ['【', '】'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"]];
const QUOTE_SOURCES = QUOTE_PAIRS.map(([open, close]) => `${open}[^${close}\\n]*${close}`);

export function quotedRanges(text) {
  const source = String(text ?? '');
  const ranges = [];
  for (const pattern of QUOTE_SOURCES) {
    const re = new RegExp(pattern, 'gu');
    let match;
    while ((match = re.exec(source)) !== null) ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

export const insideRanges = (position, ranges) => ranges.some(([start, end]) => position >= start && position < end);

// 等长问号占位：既豁免引号内台词，又保住偏移量，供逐处规则定位与截取原文摘录。
// 用「？」而不是空格：占位要截断各规则的 [^。！？!?…] 否定类，又不能落在任何规则的接受位。
export function maskQuoted(text) {
  let masked = String(text ?? '');
  for (const pattern of QUOTE_SOURCES) masked = masked.replace(new RegExp(pattern, 'gu'), (match) => '？'.repeat(match.length));
  return masked;
}

export function stripQuoted(text) {
  let stripped = String(text ?? '');
  for (const pattern of QUOTE_SOURCES) stripped = stripped.replace(new RegExp(pattern, 'gu'), '');
  return stripped;
}

export const isDivider = (text) => /^-{3,}$/.test(text) || /^[*_]{3,}$/.test(text);
export const isStructural = (text) => text.startsWith('#') || isDivider(text);

export const compact = (text) => {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim();
  return normalized.length > 80 ? `${normalized.slice(0, 77)}...` : normalized;
};

// 章节当量：短篇整篇写在一个正文里时按倍数抬升阻断线；单章 ≤4500 字时倍数为 1。
export const DENSITY_SCALE_UNIT_CHARS = 4500;
export const densityScale = (chars) => Math.max(1, Math.round(chars / DENSITY_SCALE_UNIT_CHARS));

// 模型回包的结构化解析：容错围栏、前后说明、未转义控制字符、全角引号/标点，并在失败时给出位置与原因。

export function stripReplyFence(text) {
  const trimmed = String(text ?? '').trim();
  if (/^[{[]/u.test(trimmed)) return trimmed;
  const whole = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/iu.exec(trimmed);
  if (whole) return whole[1].trim();
  const embedded = /```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```/iu.exec(trimmed);
  return embedded ? embedded[1].trim() : trimmed;
}

export function repairJsonControls(text) {
  let out = '', inString = false, escaped = false;
  for (const ch of text) {
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (escaped) { escaped = false; out += ch; continue; }
    if (ch === '\\') { escaped = true; out += ch; continue; }
    if (ch === '"') { inString = false; out += ch; continue; }
    if (ch === '\n') { out += '\\n'; continue; }
    if (ch === '\r') { out += '\\r'; continue; }
    if (ch === '\t') { out += '\\t'; continue; }
    if (ch < ' ') { out += '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'); continue; }
    out += ch;
  }
  return out;
}

// 模型偶尔把 JSON 引号写成全角「」；只把紧跟结构分隔的引号当作 JSON 引号，正文里的「」保留。
export function repairReplyQuotes(text) {
  const closers = '」』”';
  const openers = '「『“';
  let out = '', inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) { escaped = false; out += ch; continue; }
      if (ch === '\\') { escaped = true; out += ch; continue; }
      if (ch === '"') { inString = false; out += ch; continue; }
      if (closers.includes(ch)) {
        let next = i + 1;
        while (next < text.length && /\s/u.test(text[next])) next++;
        if (next >= text.length || ':,}]：，'.includes(text[next])) { inString = false; out += '"'; continue; }
      }
      out += ch;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (openers.includes(ch) || closers.includes(ch)) { inString = true; out += '"'; continue; }
    if (ch === '：') { out += ':'; continue; }
    if (ch === '，') { out += ','; continue; }
    out += ch;
  }
  return out;
}

export function describeReplySyntax(error, source = '') {
  const raw = error?.message ?? '';
  const sourceText = String(source);
  const match = /\bat position (\d+)/u.exec(raw);
  let offset = match ? Number(match[1]) : /Unexpected end of JSON|Unterminated|end of input/iu.test(raw) ? sourceText.length : -1;
  if (offset < 0) {
    const token = /Unexpected token '([\s\S])'/u.exec(raw);
    const index = token ? sourceText.indexOf(token[1]) : -1;
    const first = sourceText.search(/\S/u);
    offset = index >= 0 ? index : first >= 0 ? first : -1;
  }
  const reason = !String(source).trim() ? '内容为空'
    : /Unexpected end of JSON|Unterminated|end of input/iu.test(raw) ? 'JSON 不完整，可能被截断'
      : /control character|Bad control/iu.test(raw) ? '字符串里有未转义的换行或控制字符'
        : /Expected property name|Expected double-quoted property name/iu.test(raw) ? '字段名缺少引号或格式不对'
          : /Expected ':'/iu.test(raw) ? '字段名后缺少冒号'
            : /Expected ','/iu.test(raw) || /after array element|after property value/iu.test(raw) ? '缺少逗号、引号或括号不匹配'
              : /Unexpected token|Unexpected first char|Unexpected non-whitespace/iu.test(raw) ? '这里不是合法的 JSON 内容'
                : /Unterminated string/iu.test(raw) ? '字符串没有闭合'
                  : '语法错误';
  const at = offset >= 0 ? '第 ' + (offset + 1) + ' 个字符附近' : '位置未知';
  return { offset: offset >= 0 ? offset : null, position: offset >= 0 ? offset + 1 : null, reason, at,
    detail: '回包 JSON 语法错误：' + reason + '（' + at + '）' };
}

function jsonSpan(text) {
  const starts = [text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  return end > start ? { text: text.slice(start, end + 1), start } : null;
}

export function parseReplyJson(text) {
  const original = String(text ?? '');
  const base = stripReplyFence(original);
  const candidates = [];
  const add = (value, start = 0) => {
    if (!value || !value.trim() || candidates.some((item) => item.text === value)) return;
    candidates.push({ text: value, start });
  };
  add(base, original.indexOf(base));
  const span = jsonSpan(base);
  if (span) add(span.text, original.indexOf(base) + span.start);
  let firstFailure;
  for (const { text: candidate, start } of candidates) {
    const variants = [];
    const addVariant = (value) => { if (!variants.includes(value)) variants.push(value); };
    addVariant(candidate);
    const controls = repairJsonControls(candidate);
    addVariant(controls);
    for (const variant of [...variants]) addVariant(repairReplyQuotes(variant));
    let failure;
    for (const variant of variants) {
      try {
        return { value: JSON.parse(variant) };
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        failure ??= { error, source: variant };
      }
    }
    if (!firstFailure && failure) {
      const info = describeReplySyntax(failure.error, failure.source);
      const offset = info.offset === null ? null : info.offset + start;
      firstFailure = { error: failure.error, ...info, ...(offset !== null && offset !== info.offset ? {
        offset, position: offset + 1, at: '第 ' + (offset + 1) + ' 个字符附近',
        detail: '回包 JSON 语法错误：' + info.reason + '（第 ' + (offset + 1) + ' 个字符附近）',
      } : {}) };
    }
  }
  if (!firstFailure) {
    return { error: new SyntaxError('Empty reply'), offset: null, position: null, reason: '内容为空', at: '位置未知',
      detail: '回包 JSON 语法错误：内容为空（位置未知）' };
  }
  return firstFailure;
}

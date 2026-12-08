import { splitSentences } from './text.mjs';

const MAX_CELLS = 4_000_000;

/** 切 token：汉字逐字，英文数字成串，标点单独成 token。 */
export function tokenize(text) {
  const tokens = [];
  const re = /[\u3400-\u9fff]|[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_\u3400-\u9fff]/g;
  let m;
  while ((m = re.exec(text))) tokens.push(m[0]);
  return tokens;
}

function merge(ops) {
  const out = [];
  for (const [type, text] of ops) {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  }
  return out.filter((op) => op.text.length > 0);
}

/** 两个 token 序列的 LCS diff，返回 equal / delete / insert 片段。 */
function lcsOps(a, b) {
  const n = a.length;
  const m = b.length;
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) start++;
  let endA = n;
  let endB = m;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const ops = [];
  for (let i = 0; i < start; i++) ops.push(['equal', a[i]]);
  if (midA.length && midB.length) {
    const N = midA.length;
    const M = midB.length;
    const dp = new Uint32Array((N + 1) * (M + 1));
    for (let i = N - 1; i >= 0; i--) {
      for (let j = M - 1; j >= 0; j--) {
        dp[i * (M + 1) + j] = midA[i] === midB[j]
          ? dp[(i + 1) * (M + 1) + j + 1] + 1
          : Math.max(dp[(i + 1) * (M + 1) + j], dp[i * (M + 1) + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < N && j < M) {
      if (midA[i] === midB[j]) {
        ops.push(['equal', midA[i]]);
        i++;
        j++;
      } else if (dp[(i + 1) * (M + 1) + j] >= dp[i * (M + 1) + j + 1]) {
        ops.push(['delete', midA[i]]);
        i++;
      } else {
        ops.push(['insert', midB[j]]);
        j++;
      }
    }
    while (i < N) ops.push(['delete', midA[i++]]);
    while (j < M) ops.push(['insert', midB[j++]]);
  } else {
    for (const t of midA) ops.push(['delete', t]);
    for (const t of midB) ops.push(['insert', t]);
  }
  for (let i = endA; i < n; i++) ops.push(['equal', a[i]]);
  return merge(ops);
}

/** 行内 diff：短文本逐 token，长文本退到句子级，保证不会卡死。 */
export function diffText(before, after) {
  const a = String(before ?? '');
  const b = String(after ?? '');
  if (a === b) return a ? [{ type: 'equal', text: a }] : [];
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length * tb.length <= MAX_CELLS) return lcsOps(ta, tb);
  const sa = splitSentences(a).map((s) => s.text);
  const sb = splitSentences(b).map((s) => s.text);
  if (sa.length * sb.length <= MAX_CELLS) return lcsOps(sa, sb);
  return [
    { type: 'delete', text: a },
    { type: 'insert', text: b }
  ];
}

export function diffStats(ops) {
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.type === 'insert') added += op.text.length;
    if (op.type === 'delete') removed += op.text.length;
  }
  return { added, removed };
}

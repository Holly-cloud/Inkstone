// 更新说明的纯文本解析：只在展示层拆分标题与条目，不改写清单原文，也不依赖 DOM。
const LIST_MARKER = /^(?:[•·\-*–—]\s*|\d{1,3}(?:[.．]|[、)）])\s*)/u;
const SENTENCE_END = /[。！？!?]/u;
const TITLE_END = /[：:]$/u;

export function parseUpdateNotes(notes) {
  if (typeof notes !== 'string' || !notes.trim()) return { title: '本次更新', items: [] };
  const lines = notes.replace(/\r\n?/gu, '\n').split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return { title: '本次更新', items: [] };
  let title = '本次更新';
  let rest = lines;
  const first = lines[0];
  if (TITLE_END.test(first) && first.length <= 20 && first.replace(TITLE_END, '').trim()) {
    title = first.replace(TITLE_END, '').trim();
    rest = lines.slice(1);
  } else if (lines.length > 1 && first.length <= 20 && !SENTENCE_END.test(first) && !/[，,；;：:]$/u.test(first)) {
    // { title, items } 经 notesText 拼成纯文本时标题没有冒号；短且无句末标点的首行还原为分区标题。
    title = first;
    rest = lines.slice(1);
  }
  if (!rest.length) return { title, items: [] };
  const items = [];
  if (rest.some((line) => LIST_MARKER.test(line))) {
    for (const line of rest) {
      const text = line.replace(LIST_MARKER, '').trim();
      if (text) items.push(text);
    }
  } else {
    for (const line of rest) items.push(...line.split(/(?<=[。！？!?])/u).map((part) => part.trim()).filter(Boolean));
  }
  return { title, items };
}

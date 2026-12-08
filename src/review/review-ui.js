// 审阅界面的会话状态与纯函数。状态由 app.js 持有，渲染在 review-view.js。
export const TONES = 6;

export function createReviewUi() {
  return {
    selection: null,     // { startId, endId }：当前选中的段落组
    focus: null,         // { paraId, text }：框选的焦点句（只作提示）
    annForm: null,       // 正在填写的新批注
    relocating: null,    // 正在重新定位的批注 id
    rejectDraft: null,   // { proposalId, changeId, reason }：正在填拒绝理由
    confirmAll: null,    // 等待二次确认「全部接受」的提案 id
    diffMode: 'inline',  // 'inline' | 'split'
    showInput: {},       // 展开了输入摘要的提案
    showHistory: {},     // 展开了提案历史的批注
    busy: null           // 正在生成修订的批注 id
  };
}

export function resetReviewUi(ui) {
  Object.assign(ui, createReviewUi());
}

/** 批注 id → 色调序号：同一批注在色条、标签、diff 里用同一个颜色。 */
export function toneOf(id) {
  let hash = 0;
  const text = String(id ?? '');
  for (let index = 0; index < text.length; index++) hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
  return hash % TONES;
}

export function orderedSelection(paragraphs, first, second) {
  const a = paragraphs.findIndex((para) => para.id === first);
  const b = paragraphs.findIndex((para) => para.id === second);
  if (a < 0 || b < 0) return null;
  return a <= b ? { startId: first, endId: second } : { startId: second, endId: first };
}

export function selectedRange(paragraphs, selection) {
  if (!selection) return [];
  const start = paragraphs.findIndex((para) => para.id === selection.startId);
  const end = paragraphs.findIndex((para) => para.id === selection.endId);
  if (start < 0 || end < 0) return [];
  return paragraphs.slice(Math.min(start, end), Math.max(start, end) + 1);
}

export function cut(text, max) {
  const flat = String(text ?? '').replace(/\s+/gu, ' ').trim();
  return flat.length > max ? flat.slice(0, max) + '…' : flat;
}

export function fmtTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const part = (value) => String(value).padStart(2, '0');
  return `${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

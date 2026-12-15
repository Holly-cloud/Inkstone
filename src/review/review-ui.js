// 审阅界面的会话状态与纯函数。状态由 app.js 持有，渲染在 review-view.js。
export const TONES = 6;

export function createReviewUi() {
  return {
    selection: null,        // { startId, endId }：选中的段落组（重新定位用）
    relocating: null,       // 正在重新定位的批注 id
    rejectDraft: null,      // { proposalId, changeId, reason }：正在填拒绝理由
    confirmAll: null,       // 等待二次确认「全部接受」的提案 id
    diffMode: 'inline',     // 'inline' | 'split'
    showInput: {},          // 展开了输入摘要的提案
    showHistory: {},        // 展开了提案历史的批注
    editing: null,          // 正在改字段的批注 id
    editDraft: null,        // 编辑表单草稿：类型与严重度可以为空
    returnFocusParaId: null,// 小窗关闭后把焦点送回哪一段正文
    busy: {}                // 正在生成修订的批注 id 映射（可同时多条）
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

/**
 * 划词小窗的落位：贴在选区下方，下方放不下就翻到上方，左右夹在视口里。
 * anchor / size / viewport 都是 { left, top, right, bottom } 或 { width, height } 形式的盒子。
 */
export function composerPlacement(anchor, size, viewport) {
  const gap = 8;
  const margin = 12;
  const width = size.width;
  const height = size.height;
  const left = Math.min(
    Math.max(anchor.left + (anchor.right - anchor.left - width) / 2, margin),
    Math.max(margin, viewport.width - width - margin)
  );
  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - gap - height;
  const spaceBelow = viewport.height - margin - belowTop;
  const spaceAbove = anchor.top - gap - margin;
  let placement = 'below';
  if (spaceBelow >= height) placement = 'below';
  else if (spaceAbove >= height) placement = 'above';
  else placement = spaceBelow >= spaceAbove ? 'below' : 'above';
  const top = Math.min(Math.max(placement === 'below' ? belowTop : aboveTop, margin), Math.max(margin, viewport.height - height - margin));
  return { left, top, placement };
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

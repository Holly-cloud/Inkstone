import { saveVersion, writeBody } from '../chapters/chapter-model.js';
import { fingerprint } from '../review/core/ids.mjs';

// 改动账本只为「AI 写正文」服务：作者自己改、回退、恢复版本都不记账，界面只列 AI 改动。
// 记录先排在本进程里，由保存动作随快照一起交给主进程，与快照同一事务落库。
let pending = [];

const newId = () => globalThis.crypto.randomUUID();

function entry(projectId, chapter, before, after, change) {
  const row = { id: newId(), projectId, chapterId: chapter.id, at: new Date().toISOString(), source: 'ai', op: change.op,
    targetKind: 'chapter.body', targetId: chapter.id, field: 'body', before, after,
    beforeHash: fingerprint(before), afterHash: fingerprint(after), batchId: change.batchId ?? '',
    chapterVersion: chapter.version, label: change.label ?? '', revertedBy: '' };
  if (change.revertOf) row.revertOf = change.revertOf;
  pending.push(row);
  return row;
}

export function takeChanges() { const rows = pending; pending = []; return rows; }

// 保存失败时把这一批放回队首，下一次保存接着带出去。
export function restoreChanges(rows) { if (rows?.length) pending = [...rows, ...pending]; }

export function recordBodyWrite(projectId, chapter, body, change) {
  if (chapter.body === body) return null;
  const before = chapter.body;
  writeBody(chapter, body, change.snapshot ?? '');
  return entry(projectId, chapter, before, body, change);
}

export function replaceChapterBody(book, chapter, body, keepPrevious = false, preserveReview = false) {
  const previousVersion = chapter.version;
  const before = chapter.body;
  if (keepPrevious && before !== body && before.trim()) chapter.previousBody = before;
  if (before !== body && before.trim()) saveVersion(chapter, '替换正文前');
  writeBody(chapter, body);
  if (chapter.version === previousVersion) chapter.version++;
  chapter.bodyHistoryStart = chapter.version;
  for (const key of ['priorDraftBodies', 'adoption', 'aiReview', 'handoffReview', 'handoffAttempt']) delete chapter[key];
  // 段落与审阅记录保留，由版本和正文指纹判定失效，不清空候选与历史。
}

const aiWrite = (row) => row.op === 'adopt' || row.op === 'rewrite';

// 撤回前只认一件事：当前正文是否仍等于那次 AI 改动的结果。账本不记作者手改，
// 所以不能靠「之后有没有记录」判断；正文对不上就是作者动过，撤回会盖掉手改，不撤。
export function revertCheck(chapter, records) {
  if (chapter.state === '已完成') return { status: 'protected' };
  const target = (records ?? []).find((row) => row.field === 'body' && (!chapter.bodyHistoryStart || row.chapterVersion >= chapter.bodyHistoryStart) && aiWrite(row));
  if (!target) return { status: 'none' };
  if (target.revertedBy) return { status: 'reverted', target };
  if (fingerprint(chapter.body) !== target.afterHash) return { status: 'stale', target };
  return { status: 'ok', target };
}

// 只在「当前值仍等于该条改后值」时写回；撤回本身也是一条记录，原记录由主进程标成被谁撤回。
export function revertBody(projectId, chapter, target) {
  if (target.chapterVersion < (chapter.bodyHistoryStart ?? 0) || fingerprint(chapter.body) !== target.afterHash) return null;
  const before = chapter.body;
  writeBody(chapter, target.before);
  return entry(projectId, chapter, before, target.before,
    { op: 'revert', label: '撤回 ' + (target.label || 'AI 改动'), revertOf: target.id });
}

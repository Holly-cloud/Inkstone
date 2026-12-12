import { writeBody } from '../chapters/chapter-model.js';
import { fingerprint } from '../review/core/ids.mjs';

// 正文这一侧只有这一个记录入口：写正文与记账在同一处完成，调用方只说清这次是哪一种操作。
// 记录先排在本进程里，由保存动作随快照一起交给主进程，与快照同一事务落库。
let pending = [];

const newId = () => globalThis.crypto.randomUUID();

function entry(projectId, chapter, before, after, change) {
  const row = { id: newId(), projectId, chapterId: chapter.id, at: new Date().toISOString(), source: change.source, op: change.op,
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

const aiAdoption = (row) => row.source === 'ai' && (row.op === 'adopt' || row.op === 'rewrite');

// §7 三种情形共用一套判据：当前正文的 hash 是否还等于该条的改后值（与段落撤销的冲突判据一致）。
// records 按时间倒序，最近一条 AI 采纳就是「撤回最近一次 AI 改动」的目标。
export function revertCheck(chapter, records) {
  if (chapter.state === '已完成') return { status: 'protected' };
  const target = (records ?? []).find((row) => row.field === 'body' && aiAdoption(row));
  if (!target) return { status: 'none' };
  if (target.revertedBy) return { status: 'reverted', target };
  const current = fingerprint(chapter.body) === target.afterHash;
  const successors = (records ?? []).filter((row) => row.seq > target.seq && row.field === 'body');
  if (successors.length) return { status: 'successors', target, successors, current };
  if (!current) return { status: 'stale', target };
  return { status: 'ok', target };
}

// 只在「当前值仍等于该条改后值」时写回；撤回本身也是一条记录，原记录由主进程标成被谁撤回。
export function revertBody(projectId, chapter, target) {
  if (fingerprint(chapter.body) !== target.afterHash) return null;
  const before = chapter.body;
  writeBody(chapter, target.before);
  return entry(projectId, chapter, before, target.before,
    { op: 'revert', source: 'author', label: '撤回 ' + (target.label || 'AI 改动'), revertOf: target.id });
}

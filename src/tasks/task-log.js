import { chapterLabel } from '../chapters/chapter-model.js';
import { taskLimits } from '../assistant/task-model.js';
import { batchLabels } from '../project/formal-production.js';

// 任务聚合条目只做投影与索引：真相仍在 writingBatch / handoffAttempt / 审阅记录里，这里不落盘、不存正文。
export const taskStatusText = Object.freeze({
  running: '进行中', stale: '没有新动静', paused: '已暂停', interrupted: '已中断',
  waiting: '待你处理', done: '已完成', failed: '未完成', cancelled: '已取消',
});

export function createTask(spec = {}) {
  const at = spec.at || new Date().toISOString();
  return {
    id: spec.id || globalThis.crypto.randomUUID(),
    kind: spec.kind || 'task',
    action: spec.action || '任务',
    projectId: spec.projectId || '',
    projectTitle: spec.projectTitle || '',
    chapterId: spec.chapterId || '',
    chapterLabel: spec.chapterLabel || '',
    status: spec.status || 'running',
    phase: spec.phase || '',
    progress: spec.progress || null,
    startedAt: spec.startedAt || at,
    lastAt: spec.lastAt || spec.startedAt || at,
    endedAt: spec.endedAt || '',
    error: spec.error || null,
    result: spec.result || null,
    unread: Boolean(spec.unread),
    dedupeKey: spec.dedupeKey || '',
    source: spec.source || null,
    target: spec.target || null,
  };
}

export function addTask(list, spec) {
  return [createTask(spec), ...list];
}

// 任务面板与顶栏入口只看当前作品；没有作品归属的旧条目不会串到任何作品下。
export function tasksForProject(list, projectId) {
  if (!projectId) return [];
  return list.filter((task) => task.projectId === projectId);
}

export function pruneTasks(list, limit = 40) {
  const out = list.slice();
  while (out.length > limit) {
    let remove = -1;
    for (let index = out.length - 1; index >= 0; index--) {
      if (!['running', 'waiting'].includes(out[index].status)) { remove = index; break; }
    }
    if (remove < 0) break;
    out.splice(remove, 1);
  }
  return out;
}

export function updateTask(list, id, patch, at = new Date().toISOString()) {
  return list.map((task) => task.id !== id ? task : task.status !== 'running' ? task : { ...task, ...patch, lastAt: at });
}

export function resumeTask(list, id, patch = {}, at = new Date().toISOString()) {
  return list.map((task) => task.id !== id ? task : {
    ...task, ...patch, status: 'running', phase: patch.phase || task.phase,
    error: null, result: null, endedAt: '', startedAt: at, lastAt: at, unread: false,
  });
}

export function finishTask(list, id, { status, error = null, result = null, at = new Date().toISOString(), unread = true }) {
  return list.map((task) => {
    if (task.id !== id) return task;
    if (['done', 'failed', 'cancelled'].includes(task.status)) return task;
    return { ...task, status, error, result, endedAt: at, lastAt: at, unread: Boolean(unread) };
  });
}

export function markRead(list, id = '') {
  return list.map((task) => (!id || task.id === id) && task.unread ? { ...task, unread: false } : task);
}

export function findActiveTask(list, dedupeKey) {
  return dedupeKey ? list.find((task) => task.status === 'running' && task.dedupeKey === dedupeKey) || null : null;
}

export function displayState(task, now = Date.now()) {
  if (!task) return '';
  if (task.status !== 'running') return task.status;
  // 筹备与追加单批模型调用通常 1–3 分钟，等待期间以已用时间与进度为准，不判成没有新动静。
  if (['formal-prepare', 'formal-append'].includes(task.kind)) return 'running';
  return now - Date.parse(task.lastAt) > taskLimits.staleMs ? 'stale' : 'running';
}

// 重启后从既有持久状态派生未收口的任务；交接残留在这里清掉（下一次保存时一并落盘）。
export function deriveStartupTasks(book, { recoveredBatchIds = [], at = new Date().toISOString() } = {}) {
  const tasks = [];
  const batch = book?.production?.writingBatch;
  if (batch && ['paused', 'running', 'interrupted'].includes(batch.state) &&
      Array.isArray(batch.chapterIds) && batch.cursor < batch.chapterIds.length) {
    const recovered = batch.state === 'running' || recoveredBatchIds.includes(batch.id);
    const chapterId = batch.chapterIds[batch.cursor] ?? batch.chapterIds[0] ?? '';
    const reason = recovered ? '上次运行中断，不会自动调用。可从已保存分段继续。'
      : (batch.reason || '本批已暂停，可继续生成或收口本批。');
    const action = batch.rewrite ? '重写本章' : batch.chapterIds.length > 1 ? '生成正文批次' : '生成本章正文';
    tasks.push(createTask({
      kind: 'formal-writing', action: recovered ? '上次正文生成' : action,
      projectId: book.id, projectTitle: book.title, chapterId,
      chapterLabel: chapterId ? chapterLabel(book, chapterId) : '',
      status: recovered ? 'interrupted' : 'paused',
      phase: recovered ? '不会自动调用，等待你决定' : '已暂停',
      progress: { done: batch.cursor || 0, total: batch.chapterIds.length, unit: '章',
        callsUsed: batch.usedCalls ?? 0, callLimit: batch.callLimit ?? 0 },
      error: { code: batch.failureCode || (recovered ? 'interrupted' : 'paused'), message: reason,
        ...(batch.authorDetail && { authorDetail: batch.authorDetail }), ...(batch.conflict && { conflict: batch.conflict }),
        ...(batch.transportHint && { transportHint: batch.transportHint }), ...(batch.diagnostic && { diagnostic: batch.diagnostic }) },
      source: { type: 'writingBatch', id: batch.id },
      target: { view: 'write', chapterId },
      unread: recovered, at,
    }));
  }
  const append = book?.production?.append;
  if (append && append.status === 'draft' && Number.isFinite(append.requestedCount) && append.requestedCount > 0) {
    const done = append.outlines?.length ?? 0;
    const chapterId = append.chapterIds?.[done] ?? append.chapterIds?.[0] ?? '';
    tasks.push(createTask({
      kind: 'formal-append', action: '追加章节',
      projectId: book.id, projectTitle: book.title, chapterId,
      chapterLabel: chapterId ? chapterLabel(book, chapterId) : '',
      status: 'interrupted', phase: '上次追加每章写作安排生成中断',
      progress: { done, total: append.requestedCount, unit: '章',
        callsUsed: book.production.usedCalls ?? 0, callLimit: book.production.callLimit ?? 0 },
      error: { code: 'interrupted', message: '上次追加每章写作安排没有完成；已生成的候选仍保留，可在「续篇」取消追加后重新发起。' },
      source: { type: 'append', id: append.id || '' },
      target: { view: 'write', continuation: true },
      unread: true, at,
    }));
    delete book.production.attempt;
  }
  const prep = book?.production?.preparation;
  if (prep && ['failed', 'paused', 'blocked'].includes(prep.state)) {
    const status = prep.state === 'paused' ? 'paused' : 'failed';
    const stage = prep.state === 'failed' ? '等待重试' : prep.state === 'paused' ? '已暂停' : '未完成';
    tasks.push(createTask({
      kind: 'formal-prepare', action: '准备基础内容',
      projectId: book.id, projectTitle: book.title, status,
      phase: '第 ' + prep.index + '/' + prep.total + ' 批' + (prep.kind && batchLabels[prep.kind] ? ' · ' + batchLabels[prep.kind] : '') + ' · ' + stage,
      progress: { batchIndex: prep.index, batchTotal: prep.total, done: Math.max(0, prep.index - 1), total: prep.total,
        callsUsed: book.production.usedCalls ?? 0, callLimit: book.production.callLimit ?? 0, batchStartedAt: prep.at },
      error: { code: prep.failureCode || 'operation', message: prep.reason || '这一批没有完成。',
        ...(prep.transportHint && { transportHint: prep.transportHint }), ...(prep.diagnostic && { diagnostic: prep.diagnostic }) },
      source: { type: 'preparation' }, target: { view: 'project', prep: true },
      unread: status === 'failed', at,
    }));
  }
  for (const chapter of book?.chapters ?? []) {
    if (!chapter?.handoffAttempt) continue;
    const attemptId = chapter.handoffAttempt.id || chapter.id;
    delete chapter.handoffAttempt;
    tasks.push(createTask({
      kind: 'handoff', action: '重新提取事实与角色状态',
      projectId: book.id, projectTitle: book.title, chapterId: chapter.id,
      chapterLabel: chapterLabel(book, chapter.id),
      status: 'interrupted', phase: '上次提取中断',
      error: { code: 'interrupted', message: '上次提取中断，原正文和资料未改动；可重新发起。' },
      source: { type: 'handoff', id: attemptId },
      target: { view: 'write', chapterId: chapter.id, dock: 'context' },
      unread: true, at,
    }));
  }
  return tasks;
}

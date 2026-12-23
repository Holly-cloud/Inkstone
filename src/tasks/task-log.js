import { chapterLabel } from '../chapters/chapter-model.js';
import { taskLimits } from '../assistant/task-model.js';
import { batchLabels } from '../project/formal-production.js';
import { migrationAnalysisStatus } from '../book-migration/migration-model.mjs';

// 任务聚合条目只做投影与索引：真相仍在 writingBatch / handoffAttempt / 审阅记录里，这里不落盘、不存正文。
export const taskStatusText = Object.freeze({
  running: '进行中', stale: '没有新动静', paused: '已暂停', interrupted: '已中断',
  waiting: '待你处理', done: '已完成', failed: '未完成', cancelled: '已取消',
});

// 任务只投影通用描述：发起方给出标题、对象/范围、阶段、进度、可用操作与查看入口，
// 查看器不按 kind 写分支，新任务类型只声明元数据即可显示。
export function createTask(spec = {}) {
  const at = spec.at || new Date().toISOString();
  return {
    id: spec.id || globalThis.crypto.randomUUID(),
    kind: spec.kind || 'task',
    action: spec.action || '任务',
    projectId: spec.projectId || '',
    projectTitle: spec.projectTitle || '',
    scope: spec.scope || '',
    chapterId: spec.chapterId || '',
    chapterLabel: spec.chapterLabel || '',
    status: spec.status || 'running',
    phase: spec.phase || '',
    progress: spec.progress || null,
    capabilities: spec.capabilities && typeof spec.capabilities === 'object' ? { ...spec.capabilities } : {},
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

// 同一键重复发起时复用进行中条目；允许时也复用未收口的终态条目，避免留下僵尸旧项。
export function startTask(list, spec = {}, at = new Date().toISOString()) {
  const { reuseTerminal = false, ...fields } = spec;
  const key = fields.dedupeKey || '';
  const active = findActiveTask(list, key);
  if (active) {
    const next = updateTask(list, active.id, fields, at);
    return { list: next, task: next.find((task) => task.id === active.id) };
  }
  const reusable = key && reuseTerminal
    ? list.find((task) => task.dedupeKey === key && ['failed', 'paused', 'cancelled', 'interrupted'].includes(task.status))
    : null;
  if (reusable) {
    const next = resumeTask(list, reusable.id, fields, at);
    return { list: next, task: next.find((task) => task.id === reusable.id) };
  }
  const task = createTask({ ...fields, at });
  return { list: pruneTasks([task, ...list]), task };
}

// 按钮完全由任务声明的能力与当前状态决定：没有暂停能力的任务不会出现假暂停按钮。
export function taskActions(task, state = task?.status) {
  if (!task) return [];
  const caps = task.capabilities || {};
  const style = task.unread ? 'toolbar' : 'ghost subtle';
  if (state === 'running' || state === 'stale') {
    const actions = [];
    if (caps.pause) actions.push({ action: 'task-pause', label: '暂停', style: 'toolbar' });
    if (caps.cancel) actions.push({ action: 'task-cancel', label: '取消', style: 'ghost subtle' });
    return actions;
  }
  if (['paused', 'failed', 'interrupted'].includes(task.status) && caps.resume) {
    const resume = caps.resume === true ? { label: '继续' } : caps.resume;
    return [{ action: resume.action || 'task-resume', label: resume.label || '继续', style }];
  }
  if (caps.jump === false) return [];
  const jump = caps.jump && typeof caps.jump === 'object' ? caps.jump : {};
  return [{ action: jump.action || 'task-jump', label: jump.label || '查看', style }];
}

export function displayState(task, now = Date.now()) {
  if (!task) return '';
  if (task.status !== 'running') return task.status;
  // 长调用任务由发起方声明 keepActive：等待期间以已用时间与进度为准，不判成没有新动静。
  if (task.capabilities?.keepActive) return 'running';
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
      : (batch.reason || '本批已暂停，可继续生成。');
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
      capabilities: { pause: true, keepActive: true },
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
      capabilities: { cancel: true, keepActive: true, jump: { label: '查看续篇' } },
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
      capabilities: { pause: true, keepActive: true, jump: { label: '查看准备进度' } },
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
      capabilities: { cancel: true, jump: { label: '查看角色状态' } },
      unread: true, at,
    }));
  }
  const analysis = book?.migration?.analysis;
  if (analysis && ['paused', 'failed'].includes(analysis.state)) {
    const status = migrationAnalysisStatus(analysis);
    const failed = analysis.state === 'failed';
    tasks.push(createTask({
      kind: 'migration-analysis', action: 'AI 读书', projectId: book.id, projectTitle: book.title,
      status: failed ? 'failed' : 'paused', phase: status.phase,
      progress: { percent: status.percent, done: status.done, total: status.total, callsUsed: analysis.usedCalls ?? 0 },
      error: { code: failed ? 'operation' : 'paused', message: analysis.reason || (failed ? 'AI 读书没有完成，可点「继续读书」重试。' : 'AI 读书已暂停，已保存的批次保留，可点「继续读书」。') },
      source: { type: 'migrationAnalysis' }, target: { view: 'project', migration: true },
      capabilities: { pause: true, resume: { label: '继续读书', action: 'task-resume-migration' }, jump: { label: '查看' }, reader: true, phaseWhenSettled: true },
      unread: failed, at,
    }));
  }
  return tasks;
}

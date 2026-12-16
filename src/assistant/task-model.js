// 助手任务的进度记录：只记已经发生的事（发出请求、取数完成、失败、结束），不推断进度百分比。
// 纯数据变换，不碰磁盘与 Electron，界面与单测共用。

// 超过这个时长没有新记录就提示「可能卡住」：模型调用本身可能很慢，所以不直接判定失败。
export const taskLimits = { staleMs: 45000, steps: 20, detailChars: 60 };

export function beginTask({ label, phase = '', at }) {
  return { label, phase, startedAt: at, lastAt: at, step: null, steps: [], outcome: 'running', endedAt: '' };
}

// 心跳：只把最后一次活动推到现在，不新增步骤。
export function taskNote(task, { at, phase = '' }) {
  return !task || task.outcome !== 'running' ? task : { ...task, lastAt: at, phase: phase || task.phase };
}

// 一步有结果了：记进步骤列表，并把它当成「刚才做的事」。
export function taskStep(task, { at, label, detail = '', status = 'ok', step = 0, limit = 0, startedAt }) {
  if (!task || task.outcome !== 'running') return task;
  const steps = task.steps.concat({ at, label, detail: String(detail).slice(0, task.detailLimit ?? taskLimits.detailChars), status, ...(startedAt && { startedAt }) }).slice(-(task.stepLimit ?? taskLimits.steps));
  return { ...task, lastAt: at, phase: label, step: step ? { index: step, limit } : task.step, steps };
}

// 结束只记一次：取消后请求抛出时，保留第一次的结果。
export function endTask(task, { at, outcome = 'done' }) {
  if (!task || task.outcome !== 'running') return task;
  return { ...task, outcome, endedAt: at, lastAt: at };
}

export function relativeTime(at, now) {
  const from = Date.parse(at);
  if (Number.isNaN(from)) return '';
  const seconds = Math.max(0, Math.round((now - from) / 1000));
  if (seconds < 3) return '刚刚';
  if (seconds < 60) return seconds + ' 秒前';
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? minutes + ' 分钟前' : Math.floor(minutes / 60) + ' 小时前';
}

export function elapsedText(startedAt, now = Date.now()) {
  const from = Date.parse(startedAt);
  if (Number.isNaN(from)) return '';
  const seconds = Math.max(0, Math.floor((now - from) / 1000));
  if (seconds < 60) return seconds + ' 秒';
  const minutes = Math.floor(seconds / 60), rest = seconds % 60;
  return minutes + ' 分' + (rest ? ' ' + rest + ' 秒' : '');
}

export function durationText(start, end) {
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return seconds + ' 秒';
  const rest = seconds % 60;
  return rest ? Math.floor(seconds / 60) + ' 分 ' + rest + ' 秒' : Math.floor(seconds / 60) + ' 分钟';
}

// 视图模型：状态、当前在做什么、第几步、最近活动，全部来自上面记下的事件。
export function taskView(task, now = Date.now()) {
  if (!task) return null;
  const running = task.outcome === 'running';
  const idle = running ? Math.max(0, now - Date.parse(task.lastAt)) : 0;
  return {
    state: !running ? task.outcome : idle > taskLimits.staleMs ? 'stale' : 'running',
    label: task.label,
    phase: task.phase,
    step: task.step,
    steps: task.steps,
    lastAt: task.lastAt,
    activity: relativeTime(task.lastAt, now),
    duration: running ? '' : durationText(task.startedAt, task.endedAt),
  };
}

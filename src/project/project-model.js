import { chapterNumber, id, makeChapter } from '../chapters/chapter-model.js';

export const threadStages = ['待埋设', '已埋设', '已回收'];
export const entryGroups = ['人物', '世界观', '组织', '关系'];

export function stageMove(project, thread, targetId) {
  if (!thread || !chapterNumber(project, thread.setupId) || !chapterNumber(project, targetId) || thread.payoffId === targetId) return null;
  if (chapterNumber(project, targetId) < chapterNumber(project, thread.setupId)) return null;
  return { kind: 'thread', projectId: project.id, threadId: thread.id, before: thread.payoffId, after: targetId };
}

export function assistantSnapshot(project) {
  return JSON.stringify({ title: project.title, genre: project.genre, intro: project.intro, guide: project.guide, premise: project.premise,
    chapters: project.chapters.map(({ id, title, beat }) => ({ id, title, beat })),
    threads: project.threads.map(({ id, title, setupId, payoffId, actualId, clue, status }) => ({ id, title, setupId, payoffId, actualId, clue, status })),
  });
}

const shown = (value) => typeof value === 'string' && value ? '「' + value.slice(0, 40) + '」' : '（未给）';

// 校验与原因在同一处产出：暂存只认合法改动，失败时把「第几项、为什么」交给界面，不改判定。
function buildChanges(project, items) {
  if (!Array.isArray(items) || !items.length || items.length > 8) return { problem: '改动项为空或超过 8 项（1 至 8 项）。' };
  const keys = new Set();
  const changes = [];
  for (const [index, item] of items.entries()) {
    const at = '第 ' + (index + 1) + ' 项：';
    let change;
    if (item?.action === 'payoff') {
      const thread = project.threads.find((candidate) => candidate.id === item.threadId);
      if (!thread) return { problem: at + '伏笔 id ' + shown(item.threadId) + ' 不在本作品。' };
      const move = stageMove(project, thread, item.chapterId);
      if (!move) return { problem: at + '回收章 ' + shown(item.chapterId) + ' 不存在、早于埋设，或与当前回收章相同。' };
      change = { action: 'payoff', key: thread.id, label: `伏笔回收 · ${thread.title}`, before: move.before, after: move.after };
    } else if (['intro', 'guide', 'outline'].includes(item?.action)) {
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      const outline = item.action === 'outline';
      const chapter = outline ? project.chapters.find((candidate) => candidate.id === item.chapterId) : null;
      if (!text) return { problem: at + '缺少 text。' };
      if (text.length > 4000) return { problem: at + 'text 超过 4000 字。' };
      if (outline && !chapter) return { problem: at + '章节 id ' + shown(item.chapterId) + ' 不在本作品；要改每章写作安排请用 chapters 里的 id，不要用章节标题。' };
      const before = outline ? chapter.beat : project[item.action];
      if (text === before) return { problem: at + '与现有内容相同，没有可审阅的改动。' };
      change = { action: item.action, key: chapter?.id || '', before, after: text,
        label: outline ? `每章写作安排 · ${chapter.title}` : item.action === 'intro' ? '内容简介' : '全书写作指导' };
    } else return { problem: at + '操作 ' + shown(item?.action) + ' 不在允许范围（intro、guide、outline、payoff）。' };
    const key = `${change.action}:${change.key}`;
    if (keys.has(key)) return { problem: at + '重复修改同一目标。' };
    keys.add(key);
    changes.push(change);
  }
  return { changes };
}

export function stageBatch(project, items) {
  const { changes, problem } = buildChanges(project, items);
  return problem ? null : { kind: 'batch', projectId: project.id, snapshot: assistantSnapshot(project), changes };
}

export function stageBatchProblem(project, items) {
  return buildChanges(project, items).problem ?? '';
}

export function canBootstrap(project) {
  return !project.premise && ['chapters', 'entries', 'relations', 'threads'].every((key) => !project[key].length);
}

export function stageBootstrap(project, plan) {
  if (!canBootstrap(project) || !Array.isArray(plan?.chapters) || !Array.isArray(plan.entries) || !plan.chapters.length || plan.chapters.length > 4 || plan.entries.length > 8) return null;
  const text = (value, limit) => typeof value === 'string' && value.length <= limit ? value.trim() : '';
  const premise = text(plan.premise, 2400);
  if (!premise) return null;
  const chapters = [];
  const entries = [];
  for (const item of plan.chapters) {
    const title = text(item?.title, 100);
    const beat = text(item?.beat, 1800);
    if (!title || !beat || !Number.isInteger(item.goal) || item.goal < 1 || item.goal > 20000) return null;
    chapters.push({ title, beat, goal: item.goal });
  }
  for (const item of plan.entries) {
    const name = text(item?.name, 80);
    const description = text(item?.description, 1800);
    if (!name || !description || !entryGroups.slice(0, 3).includes(item.group)) return null;
    entries.push({ name, description, group: item.group, label: text(item.label, 60) });
  }
  return { kind: 'bootstrap', projectId: project.id, snapshot: assistantSnapshot(project), premise, chapters, entries };
}

export function applyPlanProposal(project, proposal) {
  if (!proposal || project.id !== proposal.projectId) return false;
  if (proposal.kind === 'thread') {
    const thread = project.threads.find((item) => item.id === proposal.threadId);
    if (!thread || thread.payoffId !== proposal.before || !stageMove(project, thread, proposal.after)) return false;
    thread.payoffId = proposal.after;
    return true;
  }
  if (proposal.kind === 'batch') {
    if (assistantSnapshot(project) !== proposal.snapshot) return false;
    for (const change of proposal.changes) {
      if (change.action === 'payoff') project.threads.find((item) => item.id === change.key).payoffId = change.after;
      else if (change.action === 'outline') project.chapters.find((item) => item.id === change.key).beat = change.after;
      else project[change.action] = change.after;
    }
    return true;
  }
  if (proposal.kind === 'bootstrap') {
    if (!canBootstrap(project) || assistantSnapshot(project) !== proposal.snapshot) return false;
    project.premise = proposal.premise;
    project.chapters = proposal.chapters.map(({ title, beat, goal }) => ({ ...makeChapter(title), beat, goal }));
    project.entries = proposal.entries.map((entry) => ({ ...entry, id: id() }));
    return true;
  }
  return false;
}

export function payoffConflict(project, thread) {
  const actual = chapterNumber(project, thread.actualId);
  const planned = chapterNumber(project, thread.payoffId);
  return actual > 0 && (planned === 0 || actual < planned);
}

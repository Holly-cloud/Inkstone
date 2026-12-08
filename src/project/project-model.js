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

export function stageBatch(project, items) {
  if (!Array.isArray(items) || !items.length || items.length > 8) return null;
  const keys = new Set();
  const changes = [];
  for (const item of items) {
    let change;
    if (item?.action === 'payoff') {
      const thread = project.threads.find((candidate) => candidate.id === item.threadId);
      const move = stageMove(project, thread, item.chapterId);
      if (!move) return null;
      change = { action: 'payoff', key: thread.id, label: `伏笔回收 · ${thread.title}`, before: move.before, after: move.after };
    } else if (['intro', 'guide', 'outline'].includes(item?.action)) {
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      const outline = item.action === 'outline';
      const chapter = outline ? project.chapters.find((candidate) => candidate.id === item.chapterId) : null;
      if (!text || text.length > 4000 || (outline && !chapter)) return null;
      const before = outline ? chapter.beat : project[item.action];
      if (text === before) return null;
      change = { action: item.action, key: chapter?.id || '', before, after: text,
        label: outline ? `章纲 · ${chapter.title}` : item.action === 'intro' ? '内容简介' : '全书创作指导' };
    } else return null;
    const key = `${change.action}:${change.key}`;
    if (keys.has(key)) return null;
    keys.add(key);
    changes.push(change);
  }
  return { kind: 'batch', projectId: project.id, snapshot: assistantSnapshot(project), changes };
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

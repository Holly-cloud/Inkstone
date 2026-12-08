import { sceneBrief } from '../story-library/continuity.js';

export const stages = ['已规划', '写作中', '已完成'];
export const workflowStages = ['已规划', '写作中', '待审阅', '已完成'];
export const threadStages = ['待埋设', '已埋设', '已回收'];
export const entryGroups = ['人物', '世界观', '组织', '关系'];

export const id = () => globalThis.crypto.randomUUID();
export const countWords = (text) => [...text.replace(/\s/gu, '')].length;
export const chapterNumber = (project, chapterId) => project.chapters.findIndex((chapter) => chapter.id === chapterId) + 1;
export const chapterLabel = (project, chapterId) => {
  const index = chapterNumber(project, chapterId);
  return index ? `第 ${index} 章 · ${project.chapters[index - 1].title}` : '未指定';
};
export const chapterStatus = (chapter) => chapter.pendingDraft ? '待审阅' : chapter.state;

export function chapterMatches(chapter, index, query) {
  const term = query.trim().normalize('NFKC').toLowerCase();
  if (!term) return true;
  const ordinal = term.match(/^(?:第\s*)?(\d+)(?:\s*章)?$/u);
  if (ordinal) return Number(ordinal[1]) === index + 1 || chapter.title.toLowerCase().includes(term);
  return chapter.title.normalize('NFKC').toLowerCase().includes(term);
}

export function activePosition(project, thread, chapterId) {
  const current = chapterNumber(project, chapterId);
  const setup = chapterNumber(project, thread.setupId);
  const payoff = chapterNumber(project, thread.payoffId);
  if (!current || !setup || current < setup) return null;
  if (!payoff || current < payoff) return current === setup ? '埋设 · 不揭晓' : '未到回收 · 不揭晓';
  if (current === payoff) return '本章回收';
  return null;
}

export function chapterContext(project, chapter) {
  return {
    book: project.title, genre: project.genre, intro: project.intro, guide: project.guide,
    title: chapter.title, goal: chapter.goal, beat: chapter.beat,
    references: project.entries.filter((entry) => chapter.referenceIds.includes(entry.id)),
    threads: project.threads.flatMap((thread) => {
      const position = activePosition(project, thread, chapter.id);
      if (!position) return [];
      return [{ id: thread.id, title: thread.title, position, clue: thread.clue, ...(position === '本章回收' ? { secret: thread.secret } : {}) }];
    }),
  };
}

export function makeChapter(title) {
  return { id: id(), title, goal: 2500, state: '已规划', beat: '', body: '', referenceIds: [], history: [], version: 0 };
}

export function writeBody(chapter, body, snapshot = '') {
  if (chapter.body === body) return;
  if (snapshot) saveVersion(chapter, snapshot);
  chapter.body = body;
  chapter.version += 1;
  chapter.state = body.trim() ? '写作中' : '已规划';
}

export function saveVersion(chapter, label) {
  chapter.history.unshift({ id: id(), body: chapter.body, label, at: new Date().toISOString() });
  chapter.history.splice(30);
}

export function demoContinuation(project, chapter) {
  const context = chapterContext(project, chapter);
  const setup = context.threads.filter((thread) => thread.position === '埋设 · 不揭晓' && thread.clue);
  const payoff = context.threads.filter((thread) => thread.position === '本章回收' && thread.secret);
  if (project.id === 'fog' && chapter.id === 'arrive' && chapter.body.trim()) {
    return [
      '石阶上有一道还没干的水痕。她沿着那道水痕走到栈桥尽头，发现木栏杆的钉子上挂着一只信封。信上用铅笔写着她的名字，字迹歪了一点，像写信的人是在摇晃的地方落笔。',
      ...setup.filter((thread) => thread.id !== 'bridge').map((thread) => thread.clue),
      ...payoff.map((thread) => thread.secret),
    ].join('\n\n');
  }
  return [...setup.map((thread) => thread.clue), ...payoff.map((thread) => thread.secret)].join('\n\n');
}

export function stageDraft(project, chapter, text) {
  const separator = chapter.body.trim() ? '\n\n' : '';
  return { kind: 'draft', projectId: project.id, chapterId: chapter.id, revision: chapter.version, contextVersion: 2,
    context: JSON.stringify(draftContext(project, chapter)), after: text,
    body: chapter.body + separator + text };
}

export function protectedSecrets(project, chapter) {
  const position = chapterNumber(project, chapter.id);
  return project.threads.filter((thread) => thread.secret?.trim() && (!chapterNumber(project, thread.payoffId) || position < chapterNumber(project, thread.payoffId))).map((thread) => thread.secret.trim());
}

export function draftContext(project, chapter, legacy = false) {
  const index = chapterNumber(project, chapter.id) - 1;
  const previous = project.chapters[index - 1];
  const context = chapterContext(project, chapter);
  const crop = (text, limit = 2000) => text.slice(0, limit);
  const recent = (text, limit) => text.slice(-limit);
  const secrets = protectedSecrets(project, chapter);
  const scrub = (text) => secrets.reduce((result, secret) => result.replaceAll(secret, '［未揭晓］'), text);
  const references = context.references.slice(0, 16).map(({ group, name, label, description }) => ({ group, name: scrub(name), label: scrub(label), description: crop(scrub(description), 600) }));
  const approvedPrevious = previous && (legacy || previous.state === '已完成') ? previous : null;
  return {
    book: scrub(context.book), genre: scrub(context.genre), intro: crop(scrub(context.intro)), guide: crop(scrub(context.guide)),
    ...(project.premise ? { premise: crop(scrub(project.premise)) } : {}),
    chapter: index + 1, title: scrub(context.title), goal: context.goal, beat: crop(scrub(context.beat)), note: crop(scrub(chapter.writingBrief ?? '')), references,
    threads: context.threads.slice(0, 24).map(({ title, position, clue, secret }) => ({ title: scrub(title), position, clue: crop(scrub(clue), 400), ...(secret ? { secret: crop(scrub(secret), 900) } : {}) })),
    ...(previous ? { previous: { title: scrub(previous.title), beat: crop(scrub(previous.beat), 600), ...(approvedPrevious ? { ending: recent(scrub(approvedPrevious.body), 1200) } : {}) } } : {}),
    bodyEnding: recent(scrub(chapter.body), 6000),
    ...(!legacy ? { sceneBrief: sceneBrief(project, chapter, secrets) } : {}),
  };
}

export function draftIsCurrent(project, chapter, proposal) {
  return Boolean(proposal?.kind === 'draft' && proposal.projectId === project.id && proposal.chapterId === chapter.id &&
    chapter.version === proposal.revision && JSON.stringify(draftContext(project, chapter, proposal.contextVersion !== 2)) === proposal.context &&
    !protectedSecrets(project, chapter).some((secret) => proposal.after.includes(secret)));
}

export function queueDraft(project, chapter, proposal) {
  if (chapter.pendingDraft || !proposal?.after?.trim() || !draftIsCurrent(project, chapter, proposal)) return false;
  chapter.pendingDraft = proposal;
  return true;
}

export function approveChapter(project, chapter) {
  if (chapter.pendingDraft) {
    if (!applyProposal(project, chapter.pendingDraft)) return false;
    delete chapter.pendingDraft;
  }
  if (!chapter.body.trim()) return false;
  chapter.state = '已完成';
  return true;
}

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

export function applyProposal(project, proposal) {
  if (!proposal || project.id !== proposal.projectId) return false;
  if (proposal.kind === 'draft') {
    const chapter = project.chapters.find((item) => item.id === proposal.chapterId);
    if (!chapter || !draftIsCurrent(project, chapter, proposal)) return false;
    writeBody(chapter, proposal.body, '采纳 AI 稿件前');
    return true;
  }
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

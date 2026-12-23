export const stages = ['已规划', '写作中', '已完成'];
export const workflowStages = ['已规划', '写作中', '已完成'];

export const id = () => globalThis.crypto.randomUUID();
export const countWords = (text) => [...text.replace(/\s/gu, '')].length;
export const chapterNumber = (project, chapterId) => project.chapters.findIndex((chapter) => chapter.id === chapterId) + 1;
export const chapterLabel = (project, chapterId) => {
  const index = chapterNumber(project, chapterId);
  return index ? `第 ${index} 章 · ${project.chapters[index - 1].title}` : '未指定';
};
export const chapterStatus = (chapter) => chapter.state;

export function chapterMatches(chapter, index, query) {
  const term = query.trim().normalize('NFKC').toLowerCase();
  if (!term) return true;
  const ordinal = term.match(/^(?:第\s*)?(\d+)(?:\s*章)?$/u);
  if (ordinal) return Number(ordinal[1]) === index + 1 || chapter.title.toLowerCase().includes(term);
  return chapter.title.normalize('NFKC').toLowerCase().includes(term);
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

// 旧版本把 AI 稿件存进 pendingDraft 等人工通过；升级时直接把旧候选应用为最新正文并保留旧正文，不丢内容、不卡等待确认。
export function migrateLegacyDraft(chapter) {
  if (!chapter || !chapter.pendingDraft || typeof chapter.pendingDraft !== 'object') return false;
  const pending = chapter.pendingDraft;
  const old = typeof chapter.body === 'string' ? chapter.body : '';
  const explicit = typeof pending.body === 'string' ? pending.body : '';
  const after = typeof pending.after === 'string' ? pending.after : '';
  const text = explicit.trim() ? explicit : after.trim() ? (pending.rewrite === true ? after : old + (old.trim() ? '\n\n' : '') + after) : '';
  if (text.trim() && text !== old) {
    chapter.history ??= [];
    if (old.trim()) { saveVersion(chapter, '迁移旧待审稿前', old); chapter.previousBody = old; }
    chapter.body = text;
    chapter.version = (typeof chapter.version === 'number' ? chapter.version : 0) + 1;
    chapter.state = '已完成';
    if (Array.isArray(pending.techniquesUsed) && pending.techniquesUsed.length) chapter.techniquesUsed = pending.techniquesUsed;
    if (pending.originality?.findings?.length) chapter.originality = { ...pending.originality, revision: chapter.version };
    if (pending.migrationCheck) chapter.migrationCheck = { ...pending.migrationCheck, revision: chapter.version };
    if (Array.isArray(pending.inputs)) chapter.writingInputs = pending.inputs;
    chapter.adoption = { revision: chapter.version, ...(old.trim() ? { snapshotId: chapter.history[0]?.id } : {}), ...(typeof pending.batchId === 'string' && pending.batchId ? { batchId: pending.batchId } : {}) };
  }
  for (const key of ['pendingDraft', 'priorDraftBodies', 'handoffReview', 'handoffAttempt', 'approvalAttempt', 'recheckAcks', 'reviewFeedback', 'aiReview', 'preparationStale']) delete chapter[key];
  return true;
}

export function saveVersion(chapter, label, body = chapter.body) {
  chapter.history.unshift({ id: id(), body, label, at: new Date().toISOString() });
  if (chapter.history.length > 30) {
    const protectedId = chapter.adoption?.snapshotId;
    const position = chapter.history.findIndex(item => item.id === protectedId);
    if (position >= 30) chapter.history[29] = chapter.history[position];
    chapter.history.splice(30);
  }
}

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

const legacyReviewPattern = /待作者审阅|正文候选已生成|通过审阅|微调待审稿|退回重写|收口本批/u;
export const isLegacyReviewReason = (reason) => legacyReviewPattern.test(String(reason ?? ''));

// 旧版本把 AI 稿件存进 pendingDraft 等人工通过；升级时直接把旧候选应用为最新正文并保留旧正文，不丢内容、不卡等待确认。
export function migrateLegacyDraft(chapter) {
  if (!chapter || typeof chapter !== 'object') return false;
  let migrated = false;
  const pending = chapter.pendingDraft && typeof chapter.pendingDraft === 'object' ? chapter.pendingDraft : null;
  if (pending) {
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
    migrated = true;
  }
  const cleanup = pending
    ? ['pendingDraft', 'priorDraftBodies', 'handoffReview', 'handoffAttempt', 'approvalAttempt', 'recheckAcks', 'reviewFeedback', 'aiReview', 'preparationStale']
    : ['pendingDraft', 'priorDraftBodies', 'approvalAttempt', 'reviewFeedback'];
  for (const key of cleanup) if (Object.hasOwn(chapter, key)) { delete chapter[key]; migrated = true; }
  return migrated;
}

// 旧版本生成后在批次上记下待作者审阅并暂停；升级时跳过已自动应用的章节并清掉旧审阅原因，继续生成不再卡住。
export function migrateLegacyWritingBatch(book) {
  const p = book?.production, batch = p?.writingBatch;
  let migrated = false;
  // 旧的本地调用次数上限字段已作废：忽略并清理，只保留实际调用统计。
  if (p && Object.hasOwn(p, 'callLimit')) { delete p.callLimit; migrated = true; }
  if (p?.importedHandoff && Object.hasOwn(p.importedHandoff, 'callLimit')) { delete p.importedHandoff.callLimit; migrated = true; }
  if (batch && typeof batch === 'object') {
    for (const key of ['callLimit', 'perChapterLimit']) if (Object.hasOwn(batch, key)) { delete batch[key]; migrated = true; }
    if (batch.failureCode === 'budget') {
      if (batch.state === 'blocked') batch.state = 'paused';
      for (const key of ['failureCode', 'authorDetail', 'diagnostic', 'reason']) delete batch[key];
      migrated = true;
    }
  }
  if (!batch || typeof batch !== 'object' || !isLegacyReviewReason(batch.reason)) return migrated;
  const ids = Array.isArray(batch.chapterIds) ? batch.chapterIds : [];
  let cursor = Number.isSafeInteger(batch.cursor) ? Math.max(0, batch.cursor) : 0;
  const applied = (id) => {
    const chapter = book.chapters?.find((item) => item.id === id);
    return !chapter || chapter.imported?.locked === true || (chapter.state === '已完成' && Boolean(chapter.body?.trim()));
  };
  while (cursor < ids.length && applied(ids[cursor])) cursor += 1;
  batch.cursor = cursor;
  batch.parts = [];
  batch.chapterUsed = 0;
  for (const key of ['reason', 'failureCode', 'authorDetail', 'conflict', 'transportHint', 'diagnostic', 'attempt', 'extraction', 'repair', 'chapterFingerprint']) delete batch[key];
  if (cursor >= ids.length) batch.state = 'done';
  else if (['paused', 'blocked', 'interrupted'].includes(batch.state)) batch.state = 'paused';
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

export const stages = ['已规划', '写作中', '已完成'];
export const workflowStages = ['已规划', '写作中', '待审阅', '已完成'];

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
  if (chapter.history.length > 30) {
    const protectedId = chapter.adoption?.snapshotId;
    const position = chapter.history.findIndex(item => item.id === protectedId);
    if (position >= 30) chapter.history[29] = chapter.history[position];
    chapter.history.splice(30);
  }
}

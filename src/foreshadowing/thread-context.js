import { chapterNumber } from '../chapters/chapter-model.js';

export function activePosition(project, thread, chapterId) {
  const current = chapterNumber(project, chapterId);
  const setup = chapterNumber(project, thread.setupId);
  const payoff = chapterNumber(project, thread.payoffId);
  if (!current || !setup || current < setup) return null;
  if (!payoff || current < payoff) return current === setup ? '埋设 · 不揭晓' : '未到回收 · 不揭晓';
  if (current === payoff) return '本章回收';
  return null;
}

export function protectedSecrets(project, chapter) {
  const position = chapterNumber(project, chapter.id);
  return project.threads.filter((thread) => thread.secret?.trim() && (!chapterNumber(project, thread.payoffId) || position < chapterNumber(project, thread.payoffId))).map((thread) => thread.secret.trim());
}

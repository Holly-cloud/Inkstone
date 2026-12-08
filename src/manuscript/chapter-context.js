import { activePosition } from '../foreshadowing/thread-context.js';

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

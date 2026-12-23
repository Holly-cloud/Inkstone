import { id, makeChapter } from '../chapters/chapter-model.js';
import { applyGeneratedDraft, stageDraft } from '../manuscript/draft-workflow.js';

export const trialCount = 20;
export const trialDirectory = 'trial20';
export const trialTask = 'trial-chapter';
const hook = '停航前，港口抄写员许灯要把无人认领的信送完。';
const rule = '每封信只在当天登记，不预写未来消息；始终跟随许灯的视角。';

export function trialProject(details, count = trialCount) {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('试用章数无效。');
  const lead = { id: id(), group: '人物', name: '许灯', label: '主角', description: '港口抄写员，总先核对来源再作决定。' };
  const chapters = Array.from({ length: count }, (_, i) => ({ ...makeChapter(`第 ${i + 1} 封信`), goal: 400, povId: lead.id, referenceIds: [lead.id] }));
  return { ...details, id: id(), premise: hook, entries: [lead], relations: [], threads: [], chapters,
    production: { mode: trialDirectory, targetCount: count, defaultGoal: 400, phase: 'writing', planVersion: 1, sessionState: 'idle', next: 0 } };
}

export function trialInput(book, chapter) {
  return { projectId: book.id, chapterId: chapter.id, ordinal: book.production.next + 1, count: book.production.targetCount, beat: chapter.beat, seed: hook, continuity: rule, protagonist: '港口抄写员许灯，先核对来源再作决定。' };
}

export async function runTrial(book, { save, generate, signal }) {
  const run = book.production;
  while (run.next < run.targetCount) {
    signal.throwIfAborted();
    const chapter = book.chapters[run.next];
    if (!chapter || chapter.body.trim()) throw new Error('检查点与章节不一致，未覆盖已有稿件。');
    const ordinal = run.next + 1;
    chapter.beat ||= ordinal === run.targetCount ? '许灯找齐最后一封信的收件凭证，在停航前交接整册。' : '许灯核对当日一封错投的信，发现疑点并补齐送达记录。';
    const input = trialInput(book, chapter);
    run.cursorChapterId = chapter.id;
    run.sessionState = 'running';
    await save();
    signal.throwIfAborted();
    const version = chapter.version;
    const text = await generate(trialTask, input, signal);
    signal.throwIfAborted();
    if (typeof text !== 'string' || text.trim().length < 100 || text.length > 8000 || book.chapters[run.next] !== chapter || chapter.version !== version || chapter.beat !== input.beat || chapter.body.trim()) throw new Error('未收到可保存的完整稿件。');
    const before = structuredClone(chapter);
    const previous = { next: run.next, phase: run.phase, sessionState: run.sessionState, cursorChapterId: run.cursorChapterId };
    applyGeneratedDraft(book, chapter, stageDraft(book, chapter, text.trim(), 3));
    run.next++;
    const last = run.next === run.targetCount;
    if (last) { run.phase = 'complete'; run.sessionState = 'idle'; }
    delete run.cursorChapterId;
    await save(() => {
      for (const key of Object.keys(chapter)) if (!Object.hasOwn(before, key)) delete chapter[key];
      Object.assign(chapter, before);
      run.next = previous.next;
      run.phase = 'writing';
      run.cursorChapterId = chapter.id;
      run.sessionState = 'paused';
    });
  }
}

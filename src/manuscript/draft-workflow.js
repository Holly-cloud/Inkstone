import { chapterNumber } from '../chapters/chapter-model.js';
import { recordBodyWrite } from './change-log.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { sceneBrief } from '../story-library/continuity.js';
import { chapterContext } from './chapter-context.js';
import { checkChapter, proseCheckBlocked } from './prose-check/index.mjs';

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

export function stageDraft(project, chapter, text, contextVersion = 2) {
  const separator = chapter.body.trim() ? '\n\n' : '';
  return { kind: 'draft', projectId: project.id, chapterId: chapter.id, revision: chapter.version, contextVersion,
    context: JSON.stringify(draftContext(project, chapter, false, contextVersion === 3)), after: text,
    body: chapter.body + separator + text };
}

export function draftContext(project, chapter, legacy = false, plannedOnly = false) {
  const index = chapterNumber(project, chapter.id) - 1;
  const previous = project.chapters[index - 1];
  const context = chapterContext(project, chapter);
  const crop = (text, limit = 2000) => text.slice(0, limit);
  const recent = (text, limit) => text.slice(-limit);
  const secrets = protectedSecrets(project, chapter);
  const scrub = (text) => secrets.reduce((result, secret) => result.replaceAll(secret, '［未揭晓］'), text ?? '');
  const references = context.references.slice(0, 16).map(({ group, name, label, description }) => ({ group, name: scrub(name), label: scrub(label), description: crop(scrub(description), 600) }));
  const approvedPrevious = !plannedOnly && previous && (legacy || previous.state === '已完成') ? previous : null;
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
    chapter.version === proposal.revision && JSON.stringify(draftContext(project, chapter, ![2, 3].includes(proposal.contextVersion), proposal.contextVersion === 3)) === proposal.context &&
    !protectedSecrets(project, chapter).some((secret) => proposal.after.includes(secret)));
}

export function queueDraft(project, chapter, proposal) {
  if (chapter.pendingDraft || !proposal?.after?.trim() || !draftIsCurrent(project, chapter, proposal)) return false;
  // 形态预检落在「候选进待审区」这一步：只标注，不改正文、不生成提案，命中也不丢候选。
  chapter.pendingDraft = { ...proposal, proseCheck: checkChapter(proposal.after) };
  return true;
}

export function approveChapter(project, chapter) {
  if (chapter.pendingDraft) {
    // 只闸 AI 新生成候选：作者改过的候选（edited）不再判形态，硬项未处理则不能通过审阅。
    if (!chapter.pendingDraft.edited && proseCheckBlocked(chapter.pendingDraft.proseCheck)) return false;
    if (!applyDraft(project, chapter.pendingDraft)) return false;
    delete chapter.pendingDraft;
  }
  if (!chapter.body.trim()) return false;
  chapter.state = '已完成';
  return true;
}

export function applyDraft(project, proposal) {
  if (proposal?.kind !== 'draft' || project.id !== proposal.projectId) return false;
  const chapter = project.chapters.find((item) => item.id === proposal.chapterId);
  if (!chapter || !draftIsCurrent(project, chapter, proposal)) return false;
  recordBodyWrite(project.id, chapter, proposal.body, { op: 'adopt', source: 'ai', batchId: proposal.batchId ?? '', label: '采纳 AI 稿件', snapshot: '采纳 AI 稿件前' });
  return true;
}

import { blockPlaceholder, placeholderBody } from '../project/legacy-placeholder.js';
import { chapterNumber } from '../chapters/chapter-model.js';
import { recordBodyWrite } from './change-log.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { sceneBrief } from '../story-library/continuity.js';
import { chapterContext } from './chapter-context.js';
import { checkChapter, proseCheckBlocked } from './prose-check/index.mjs';
import { normalizeTechniqueUsage, techniqueDigestOf, techniqueUsage } from '../techniques/model.mjs';
import { chapterOriginalityReport, originalityBlocked } from '../techniques/originality.mjs';
import { draftMaterialContext } from '../project/material-context.js';

export function stageDraft(project, chapter, text, contextVersion = 2, options = {}) {
  const rewrite = options.rewrite === true;
  const separator = rewrite ? '' : chapter.body.trim() ? '\n\n' : '';
  const digest = techniqueDigestOf(project, chapter);
  const usage = techniqueUsage(project, chapter);
  const withMaterial = Boolean(project.material) && !project.production;
  return { kind: 'draft', projectId: project.id, chapterId: chapter.id, revision: chapter.version, contextVersion,
    context: JSON.stringify(draftContext(project, chapter, false, contextVersion === 3, undefined, withMaterial)),
    ...(digest ? { techniqueDigest: digest } : {}),
    ...(rewrite ? { rewrite: true } : {}),
    ...(usage.length ? { techniquesUsed: usage } : {}),
    after: text, body: rewrite ? text : chapter.body + separator + text };
}

export function draftContext(project, chapter, legacy = false, plannedOnly = false, libraryIds, withMaterial = false) {
  const index = chapterNumber(project, chapter.id) - 1;
  const previous = project.chapters[index - 1];
  const context = chapterContext(project, chapter);
  const crop = (text, limit = 2000) => text.slice(0, limit);
  const recent = (text, limit) => text.slice(-limit);
  const secrets = protectedSecrets(project, chapter);
  const scrub = (text) => secrets.reduce((result, secret) => result.replaceAll(secret, '［未揭晓］'), text ?? '');
  const references = context.references.slice(0, 16).filter(row => !libraryIds?.has(row.id)).map(({ group, name, label, description }) => ({ group, name: scrub(name), label: scrub(label), description: crop(scrub(description), 600) }));
  const approvedPrevious = !plannedOnly && previous && (legacy || previous.state === '已完成') ? previous : null;
  // 开书素材只进入自由写作的起稿输入；台词、审阅等复用 draftContext 的任务不默认携带。
  const rawMaterial = withMaterial && !plannedOnly && !legacy && !project.production && project.material ? draftMaterialContext(project, chapter) : null;
  const authorMaterial = rawMaterial ? { ...rawMaterial, ...(rawMaterial.summary ? { summary: scrub(rawMaterial.summary) } : {}), ...(rawMaterial.excerpts ? { excerpts: rawMaterial.excerpts.map((row) => ({ ...row, text: scrub(row.text) })) } : {}) } : null;
  return {
    book: scrub(context.book), genre: scrub(context.genre), intro: crop(scrub(context.intro)), guide: crop(scrub(context.guide)),
    ...(project.premise ? { premise: crop(scrub(project.premise)) } : {}),
    chapter: index + 1, title: scrub(context.title), goal: context.goal, beat: crop(scrub(context.beat)), note: crop(scrub(chapter.writingBrief ?? '')), references,
    threads: context.threads.slice(0, 24).map(({ title, position, clue, secret }) => ({ title: scrub(title), position, clue: crop(scrub(clue), 400), ...(secret ? { secret: crop(scrub(secret), 900) } : {}) })),
    ...(previous ? { previous: { title: scrub(previous.title), beat: crop(scrub(previous.beat), 600), ...(approvedPrevious ? { ending: recent(scrub(approvedPrevious.body), 1200) } : {}) } } : {}),
    bodyEnding: recent(scrub(chapter.body), 6000),
    ...(!legacy ? { sceneBrief: sceneBrief(project, chapter, secrets, libraryIds) } : {}),
    ...(authorMaterial ? { authorMaterial } : {}),
  };
}

export function draftIsCurrent(project, chapter, proposal) {
  const withMaterial = Boolean(project.material) && !project.production;
  return Boolean(proposal?.kind === 'draft' && proposal.projectId === project.id && proposal.chapterId === chapter.id &&
    chapter.version === proposal.revision && JSON.stringify(draftContext(project, chapter, ![2, 3].includes(proposal.contextVersion), proposal.contextVersion === 3, undefined, withMaterial)) === proposal.context &&
    (proposal.techniqueDigest ?? null) === (techniqueDigestOf(project, chapter) ?? null) &&
    !protectedSecrets(project, chapter).some((secret) => proposal.after.includes(secret)));
}

export function queueDraft(project, chapter, proposal) {
  if (chapter.pendingDraft || !proposal?.after?.trim() || !draftIsCurrent(project, chapter, proposal)) return false;
  // 形态预检落在「候选进待审区」这一步：只标注，不改正文、不生成提案，命中也不丢候选。
  const originality = chapterOriginalityReport(project, chapter, proposal.body);
  chapter.pendingDraft = { ...proposal, proseCheck: checkChapter(proposal.after), ...(originality.findings.length ? { originality } : {}) };
  return true;
}

export function approveChapter(project, chapter) {
  if (chapter.pendingDraft) {
    const pending = chapter.pendingDraft;
    // 原创性检查在采纳前重跑；作者编辑过也不豁免，只有硬项阻断，较轻提示带保留理由照常通过。
    const report = chapterOriginalityReport(project, chapter, pending.body);
    const merged = { ...report, acks: { ...(pending.originality?.acks ?? {}) } };
    if (originalityBlocked(report)) { chapter.pendingDraft = { ...pending, originality: merged }; return false; }
    const checked = report.findings.length ? { ...pending, originality: merged } : pending;
    // 只闸 AI 新生成候选：作者改过的候选（edited）不再判形态，硬项未处理则不能通过审阅。
    if (!checked.edited && proseCheckBlocked(checked.proseCheck)) return false;
    if (!applyDraft(project, checked)) return false;
    delete chapter.pendingDraft;
  }
  if (!chapter.body.trim()) return false;
  chapter.state = '已完成';
  return true;
}

export function applyDraft(project, proposal) {
  if (proposal?.kind !== 'draft' || project.id !== proposal.projectId || blockPlaceholder(placeholderBody(proposal.body))) return false;
  const chapter = project.chapters.find((item) => item.id === proposal.chapterId);
  if (!chapter || !draftIsCurrent(project, chapter, proposal)) return false;
  recordBodyWrite(project.id, chapter, proposal.body, { op: 'adopt', batchId: proposal.batchId ?? '', label: '采纳 AI 稿件', snapshot: '采纳 AI 稿件前' });
  const used = normalizeTechniqueUsage(proposal.techniquesUsed);
  if (used.length) chapter.techniquesUsed = used; else delete chapter.techniquesUsed;
  return true;
}

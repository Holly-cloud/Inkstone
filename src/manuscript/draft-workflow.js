import { blockPlaceholder, placeholderBody } from '../project/legacy-placeholder.js';
import { chapterNumber } from '../chapters/chapter-model.js';
import { recordBodyWrite } from './change-log.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { sceneBrief } from '../story-library/continuity.js';
import { chapterContext } from './chapter-context.js';
import { normalizeTechniqueUsage, techniqueDigestOf, techniqueUsage } from '../techniques/model.mjs';
import { chapterOriginalityReport, originalityHardFindings } from '../techniques/originality.mjs';
import { draftMaterialContext } from '../project/material-context.js';
import { failureError } from '../model-access/failures.js';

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

// 生成完成后的自动校验：与原「通过审阅」时的硬项一致，不通过按本次生成失败处理，不改正文。
export function draftProblem(project, chapter, proposal) {
  if (!proposal || proposal.kind !== 'draft' || proposal.projectId !== project.id || proposal.chapterId !== chapter.id) return '稿件归属或类型无效。';
  if (typeof proposal.after !== 'string' || !proposal.after.trim() || typeof proposal.body !== 'string' || !proposal.body.trim()) return '模型返回的稿件为空。';
  if (!draftIsCurrent(project, chapter, proposal)) return '稿件依据已变化，或正文包含尚未允许揭示的伏笔，未写入正文。';
  if (blockPlaceholder(placeholderBody(proposal.body))) return '正文仍含占位、拒绝语或缺少收尾，未写入正文。';
  const originality = chapterOriginalityReport(project, chapter, proposal.body);
  const findings = originalityHardFindings(originality);
  if (findings.length) return '正文未通过自动校验：' + findings.map((item) => '第 ' + item.paragraph + ' 段「' + item.excerpt + '」' + item.message.replace(/。$/u, '')).join('；') + '。旧正文保持不变。';
  return '';
}

export function applyGeneratedDraft(project, chapter, proposal) {
  const problem = draftProblem(project, chapter, proposal);
  if (problem) { const error = failureError('semantic', problem); error.authorDetail = problem; throw error; }
  const before = chapter.body;
  if (before !== proposal.body) {
    recordBodyWrite(project.id, chapter, proposal.body, { op: proposal.rewrite ? 'rewrite' : 'adopt', batchId: proposal.batchId ?? '',
      label: proposal.rewrite ? 'AI 重写整章' : 'AI 生成正文',
      ...(before.trim() ? { snapshot: proposal.rewrite ? 'AI 重写前' : 'AI 写入前' } : {}) });
  }
  const used = normalizeTechniqueUsage(proposal.techniquesUsed);
  if (used.length) chapter.techniquesUsed = used; else delete chapter.techniquesUsed;
  if (proposal.proseCheck) chapter.proseCheck = { ...proposal.proseCheck, revision: chapter.version, ...(proposal.proseReworked ? { reworked: true } : {}) }; else delete chapter.proseCheck;
  delete chapter.aiReview;
  if (chapter.body.trim()) chapter.state = '已完成';
  return true;
}

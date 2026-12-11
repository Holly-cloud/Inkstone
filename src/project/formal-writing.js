import { chapterNumber, id, saveVersion, writeBody } from '../chapters/chapter-model.js';
import { draftContext } from '../manuscript/draft-workflow.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { fingerprint } from '../review/core/ids.mjs';
import { confirmFact, factCandidates, factStatus } from '../story-library/continuity.js';
import { enabledRuleTexts } from '../writing-rules/rules-model.mjs';
import { checkChapter, proseCheckBlocked } from '../manuscript/prose-check/index.mjs';

export const writingParts = goal => Math.ceil(goal / 1250);
export const writingFingerprint = input => fingerprint(JSON.stringify(input));
const canonical = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
const protectedChapter = c => c.state === '已完成';
const handoffs = book => book.production.plan.handoffs ?? buildPlannedHandoffs(book, book.production.plan);
const activeHandoff = (chapter, key) => protectedChapter(chapter) && chapter.confirmedHandoff?.revision === chapter.version ? chapter.confirmedHandoff.rows.find(item => item.key === key && item.status !== 'unknown' && chapter.body.includes(item.quote)) : null;

export function buildPlannedHandoffs(book, plan) {
  return plan.outlines.flatMap((from, i) => {
    const to = plan.outlines[i + 1];
    if (!to) return [];
    const row = (category, value, hard) => ({ key: from.id + ':' + category, category, chapterId: from.id, consumerId: to.id, day: from.day, povIds: [from.povId], reveal: i + 2, value, hard });
    const segment = plan.segments.find(item => item.lastChapterId === from.id);
    return [row('章尾预定结果', from.mustDeliver, true), row('前章时间地点', from.day + ' / ' + from.placeId, false), ...(segment ? [row('出段状态', segment.exitState, true)] : [])];
  });
}

export function formalWritingInput(book, chapter, batch) {
  const plan = book.production.plan;
  if (!plan || plan.planVersion !== batch.planVersion || chapter.planVersion !== batch.planVersion || protectedChapter(chapter)) throw new Error('章节未放行或需要显式重开。');
  const index = chapterNumber(book, chapter.id) - 1;
  const outline = plan.outlines[index];
  const secrets = protectedSecrets(book, chapter);
  const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text);
  const inputs = [];
  for (const row of handoffs(book).filter(item => item.consumerId === chapter.id)) {
    const from = book.chapters.find(item => item.id === row.chapterId);
    const actual = activeHandoff(from, row.key);
    if (row.reveal > index + 1 || !row.povIds.includes(outline.povId) || row.day > outline.day || secrets.some(secret => row.value.includes(secret))) continue;
    const invalid = from.recheck?.some(item => item.hard) || (actual && (actual.status === 'missing' || canonical(actual.value) !== canonical(row.value) || secrets.some(secret => (actual.value + actual.quote).includes(secret))));
    if (invalid && row.hard) throw new Error('必需交接冲突：' + row.category + '，先请作者裁决。');
    if (invalid || (from?.confirmedHandoff?.revision === from.version && !actual)) continue;
    const { key, chapterId, hard, day, povIds } = row;
    inputs.push({ key, chapterId, hard, day, povIds, value: actual?.value ?? row.value, source: actual ? 'confirmed' : 'plan', ...(actual ? { revision: from.version } : {}) });
  }
  const previous = book.chapters[index - 1];
  const tail = previous && protectedChapter(previous) && !previous.recheck?.length ? scrub(previous.body.slice(-600)) : '';
  if (tail.length >= 300) inputs.push({ key: '章尾片段', chapterId: previous.id, source: 'tail', revision: previous.version, value: tail, hard: false });
  const context = draftContext(book, { ...chapter, ...outline, body: '' }, false, true);
  const { previous: ignored, bodyEnding, premise, intro, guide, ...brief } = context;
  const scene = brief.sceneBrief;
  scene.facts = scene.facts.filter(fact => !book.chapters[fact.sourceChapter - 1]?.recheck?.some(row => row.hard));
  // Record the exact visible fact and source that contributed to the brief.
  for (const fact of scene.facts) {
    const source = book.chapters[fact.sourceChapter - 1];
    const match = book.facts?.find(row => row.chapterId === source.id && row.kind === fact.kind && row.claim.slice(0, 280) === fact.claim && factStatus(book, row) === '已确认');
    if (match && !inputs.some(row => row.key === 'fact:' + match.id)) inputs.push({ key: 'fact:' + match.id, chapterId: source.id, source: 'fact', revision: source.version, value: fact.claim, hard: false, ...(match.scope === '指定视角' ? { povIds: [...match.knownBy] } : {}) });
  }
  const parts = writingParts(chapter.goal);
  const input = { ...brief, chapterId: chapter.id, planVersion: batch.planVersion, part: batch.parts.length + 1, parts, goal: Math.ceil(chapter.goal / parts),
    required: scrub(outline.mustDeliver), hold: scrub(outline.hold), actions: outline.actions.map(a => ({ actorId: a.actorId, action: scrub(a.action), cause: scrub(a.cause) })),
    writingRules: enabledRuleTexts(book).map(scrub), inputs,
    '计划假设，未确认实现': inputs.filter(row => row.source === 'plan').map(({key,value}) => ({key,value})),
    ...(batch.parts.length ? { continuation: scrub(batch.parts.at(-1).slice(-800)) } : {}) };
  if (new TextEncoder().encode(JSON.stringify(input)).length > 192 * 1024) throw new Error('本章必需依据过长，请先缩减相关资料。');
  return input;
}

export function stageFormalDraft(book, chapter, batch, text, inputs) {
  validateFormalText(book, chapter, text);
  return { id: id(), kind: 'draft', projectId: book.id, chapterId: chapter.id, revision: chapter.version, contextVersion: 4, context: writingFingerprint(inputs), batchId: batch.id, planVersion: batch.planVersion, inputs, after: text, body: text, proseCheck: checkChapter(text) };
}

export function validateFormalText(book, chapter, text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 1000000 || protectedSecrets(book, chapter).some(secret => text.includes(secret))) throw new Error('全文为空、过长或包含尚未允许揭示的伏笔。');
}

export function refreshWritingChecks(book) {
  for (const chapter of book.chapters) {
    const generated = chapter.writingInputs ?? [];
    const pending = chapter.pendingDraft?.contextVersion === 4 ? chapter.pendingDraft.inputs : [];
    const flags = new Map();
    const secrets = protectedSecrets(book, chapter);
    const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text);
    for (const ref of [...generated, ...pending]) {
      const source = book.chapters.find(c => c.id === ref.chapterId);
      const plan = handoffs(book).find(row => row.key === ref.key && row.consumerId === chapter.id);
      const actual = source && activeHandoff(source, ref.key);
      let reason = '', hard = false;
      if (ref.source === 'tail') {
        // 按实际章尾内容比较，不只看版本号。
        if (!source || !protectedChapter(source) || scrub(source.body.slice(-600)) !== ref.value) reason = '曾引用的定稿章尾已失效。';
      } else if (ref.source === 'fact') {
        const fact = book.facts?.find(row => 'fact:' + row.id === ref.key);
        if (!fact || factStatus(book, fact) !== '已确认' || ref.value !== fact.claim.slice(0,280) || JSON.stringify(ref.povIds ?? []) !== JSON.stringify(fact.knownBy) || fact.scope === '仅作者可见') reason = '曾引用的事实或其可见范围已变化。';
      } else if (!plan || ref.day !== plan.day || JSON.stringify(ref.povIds) !== JSON.stringify(plan.povIds)) {
        reason = '交接时序、来源或视角已变。'; hard = ref.hard;
      } else if (actual?.status === 'missing' || canonical(actual?.value ?? plan.value) !== canonical(ref.value)) {
        reason = '实际交接和写作时使用的值不一致。'; hard = ref.hard;
      } else if (!actual && (ref.source === 'confirmed' || source?.confirmedHandoff?.rows.some(row => row.key === ref.key && row.status !== 'unknown'))) {
        reason = '交接来源已改动，需作者复核。';
      }
      // 来源章自己被标重核，引用它的章同样要复核；按章序前推即可传到第二跳及更深。
      if (!reason && source?.recheck?.length) {
        reason = '来源章需重核，本章引用需复核。';
        hard = Boolean(ref.hard && source.recheck.some(row => row.hard));
      }
      if (reason) {
        const key = JSON.stringify([ref.chapterId, ref.key]);
        if (!flags.get(key)?.hard) flags.set(key, {key: ref.key, chapterId: ref.chapterId, hard, reason});
      }
    }
    if (flags.size) chapter.recheck = [...flags.values()]; else delete chapter.recheck;
  }
}

export function canAdoptFormal(book, chapter) {
  const draft = chapter.pendingDraft;
  if (protectedChapter(chapter) || draft?.contextVersion !== 4 || draft.planVersion !== book.production.planVersion || draft.projectId !== book.id || draft.chapterId !== chapter.id || draft.revision !== chapter.version || chapter.recheck?.some(row => row.hard)) return false;
  // 只闸 AI 新生成候选：作者改过的候选（edited）不再判形态，硬项未处理则不能采纳，也就不能定稿。
  if (!draft.edited && proseCheckBlocked(draft.proseCheck)) return false;
  try { validateFormalText(book, chapter, draft.body); return true; } catch { return false; }
}

export function adoptFormal(book, chapters, lock) {
  if (JSON.stringify(chapters.map(chapter => chapter.pendingDraft)) !== lock || !chapters.length || chapters.some(chapter => !canAdoptFormal(book, chapter))) throw new Error('候选已变化或存在阻塞，请重新预览。');
  for (const chapter of chapters) {
    const { body, batchId, inputs } = chapter.pendingDraft;
    saveVersion(chapter, '采纳正式全文前');
    writeBody(chapter, body);
    chapter.adoption = { revision: chapter.version, snapshotId: chapter.history[0].id, batchId };
    chapter.writingInputs = inputs;
    delete chapter.pendingDraft;
    delete chapter.handoffReview;
  }
  refreshWritingChecks(book);
}

export function rollbackFormal(book, chapter, snapshotId = chapter.adoption?.snapshotId) {
  const snapshot = chapter.history.find(row => row.id === snapshotId);
  if (!snapshot || protectedChapter(chapter) || chapter.pendingDraft) throw new Error('没有可用的回退快照，或该章需要先重开并处理候选。');
  saveVersion(chapter, '回退正式正文前');
  const revision = chapter.version;
  writeBody(chapter, snapshot.body);
  if (chapter.version === revision) chapter.version++;
  delete chapter.writingInputs;
  delete chapter.adoption;
  delete chapter.handoffReview;
  refreshWritingChecks(book);
}

export const outgoingHandoffs = (book, chapter) => handoffs(book).filter(row => row.chapterId === chapter.id);

// 定稿后交接：只读本章实际正文与计划键，作者确认前不改任何资料。
const handoffExcerpt = (book, chapter) => {
  const secrets = protectedSecrets(book, chapter);
  const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text);
  return { excerpt: scrub(chapter.body.slice(-1600)), scrub };
};

export function formalHandoffInput(book, chapter) {
  if (!protectedChapter(chapter) || chapter.pendingDraft || chapter.recheck?.some(row => row.hard)) throw new Error('本章未定稿或存在硬冲突，不能提取交接。');
  const { excerpt, scrub } = handoffExcerpt(book, chapter);
  const keys = outgoingHandoffs(book, chapter).map(({ key, category, value }) => ({ key, category, value: scrub(value) }));
  return { chapterId: chapter.id, revision: chapter.version, planVersion: book.production.planVersion, excerpt, keys };
}

export function stageHandoff(book, chapter, result) {
  if (!protectedChapter(chapter) || chapter.pendingDraft || chapter.recheck?.some(row => row.hard)) throw new Error('本章未定稿或存在硬冲突，不能提取交接。');
  if (!Array.isArray(result?.handoffs)) throw new Error('模型没有返回可核对的交接列表。');
  const { excerpt } = handoffExcerpt(book, chapter);
  const returned = new Map(result.handoffs.filter(item => item && typeof item.key === 'string').map(item => [item.key, item]));
  const rows = outgoingHandoffs(book, chapter).map(plan => {
    const item = returned.get(plan.key);
    const raw = typeof item?.quote === 'string' ? item.quote.trim() : '';
    const quote = raw && raw.length <= 400 && chapter.body.includes(raw) ? raw : '';
    const value = typeof item?.value === 'string' ? item.value.trim().slice(0, 400) : '';
    // 没有正文原句的候选一律降级为未核对，避免把计划值伪装成实际发生。
    const status = quote && ['same', 'different', 'missing'].includes(item?.status) && (item.status !== 'different' || (value && canonical(value) !== canonical(plan.value))) ? item.status : 'unknown';
    return { key: plan.key, status, value: status === 'same' ? plan.value : status === 'different' ? value : '', quote };
  });
  const facts = factCandidates({ facts: Array.isArray(result.facts) ? result.facts : [] }, excerpt)
    .filter(fact => chapter.body.includes(fact.quote) && !(book.facts ?? []).some(row => row.chapterId === chapter.id && row.kind === fact.kind && row.claim === fact.claim));
  return { revision: chapter.version, rows, facts };
}

export function confirmHandoff(book, chapter, rowIndexes, factIndexes) {
  const review = chapter.handoffReview;
  if (!protectedChapter(chapter) || chapter.pendingDraft || !review || review.revision !== chapter.version) throw new Error('交接候选已变化，请重新提取。');
  const pick = (rows, indexes) => [...new Set((indexes ?? []).filter(Number.isSafeInteger))].sort((first, second) => first - second).map(index => rows[index]).filter(Boolean);
  const plan = outgoingHandoffs(book, chapter);
  const rows = pick(review.rows, rowIndexes);
  const invalid = rows.some(row => !['same', 'different', 'missing', 'unknown'].includes(row.status)
    || (row.status !== 'unknown' && (!row.quote || !chapter.body.includes(row.quote)))
    || (row.status === 'same' && !plan.some(item => item.key === row.key && canonical(item.value) === canonical(row.value)))
    || (row.status === 'different' && (!row.value.trim() || canonical(row.value) === canonical(plan.find(item => item.key === row.key)?.value ?? ''))));
  if (invalid) throw new Error('确认的交接与本章正文或计划不符。');
  const facts = [];
  for (const candidate of pick(review.facts, factIndexes)) {
    if ((book.facts ?? []).some(row => row.chapterId === chapter.id && row.kind === candidate.kind && row.claim === candidate.claim)) continue;
    facts.push(confirmFact(book, { kind: candidate.kind, claim: candidate.claim, quote: candidate.quote, chapterId: chapter.id, revision: chapter.version, subjectIds: [], scope: '不限视角' }));
  }
  chapter.confirmedHandoff = { revision: chapter.version, rows, ...(facts.length ? { facts: facts.map(({ kind, claim, quote }) => ({ kind, claim, quote })) } : {}) };
  if (facts.length) book.facts = [...(book.facts ?? []), ...facts];
  delete chapter.handoffReview;
  delete chapter.handoffAttempt;
  refreshWritingChecks(book);
}

export function finalizeFormal(book, chapter, rows = []) {
  if (!chapter.body.trim() || chapter.pendingDraft || protectedChapter(chapter) || chapter.recheck?.some(row => row.hard)) throw new Error('本章有待审候选、硬冲突、空正文或已定稿。');
  const plan = outgoingHandoffs(book, chapter);
  // 逐条填写是旧路径；未填写时只定稿，交接留给定稿后的提取与作者确认。
  if (rows.length) {
    if (rows.length !== plan.length || rows.some((row, i) => row.key !== plan[i].key || !['same','different','missing','unknown'].includes(row.status) || (row.status !== 'unknown' && (!row.quote || !chapter.body.includes(row.quote))) || (row.status === 'same' && canonical(row.value) !== canonical(plan[i].value)) || (row.status === 'different' && (!row.value.trim() || canonical(row.value) === canonical(plan[i].value))))) throw new Error('请逐条核对交接；确认项必须有匹配的正文原句，实际不同须填新值。');
    chapter.confirmedHandoff = { revision: chapter.version, rows };
  } else {
    delete chapter.confirmedHandoff;
    if (!plan.length) chapter.confirmedHandoff = { revision: chapter.version, rows: [] };
  }
  chapter.state = '已完成';
  delete chapter.handoffReview;
  delete chapter.handoffAttempt;
  refreshWritingChecks(book);
}

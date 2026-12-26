import { failureError, failureText } from '../model-access/failures.js';
import { blockPlaceholder, placeholderBody } from './legacy-placeholder.js';
import { chapterLabel, chapterNumber, id, writeBody } from '../chapters/chapter-model.js';
import { draftContext } from '../manuscript/draft-workflow.js';
import { recordBodyWrite } from '../manuscript/change-log.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { fingerprint } from '../review/core/ids.mjs';
import { factCandidates, factStatus } from '../story-library/continuity.js';
import { writingLibrary } from '../story-library/formal-library.js';
import { enabledRuleTexts } from '../writing-rules/rules-model.mjs';
import { PROSE_LEVEL_LABELS, checkChapter, unresolvedFindings } from '../manuscript/prose-check/index.mjs';
import { splitParagraphs } from '../review/core/text.mjs';
import { checkCandidateBody, isMigrationProject } from '../book-migration/migration-model.mjs';
import { techniquePromptInput, techniqueUsage } from '../techniques/model.mjs';
import { chapterMaterialExcerpt } from './material-context.js';
import { chapterOriginalityReport, originalityBlocked, originalityHardFindings } from '../techniques/originality.mjs';

export const writingParts = goal => Math.ceil(goal / 1250);
// 原创性硬重合沿用最多 4 轮定向修复；文笔质控扫出 hard/ack 时的自动返工另限为 1 次。
export const PROSE_REPAIR_ROUNDS = 4;
export const writingFingerprint = input => fingerprint(JSON.stringify(input));
const canonical = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
const protectedChapter = c => c.state === '已完成';
const handoffs = book => book.production.plan.handoffs ?? buildPlannedHandoffs(book, book.production.plan);
// 生效交接必须同时匹配当前正文版本与当前交接定义（计划/章纲变化后旧交接失效）。
const activeHandoff = (book, chapter, key) => {
  const stored = chapter?.confirmedHandoff;
  if (!stored || stored.revision !== chapter.version) return null;
  if (!book?.production?.plan) return null;
  // 旧数据可能没有 definition：有则必须匹配当前交接定义；无则按旧行为兼容。
  if (stored.definition !== undefined && stored.definition !== handoffDefinition(book, chapter)) return null;
  return stored.rows?.find(item => item.key === key && item.status !== 'unknown' && chapter.body.includes(item.quote)) ?? null;
};
const storedDecision = (source, key) => (Array.isArray(source?.handoffDecisions) ? source.handoffDecisions : []).find(item => item?.key === key && item?.chapterId === source.id) ?? null;
// 作者裁决只认「当前版本、当前确认交接、同一实际值与正文原句」；任何一项变化都不再生效。
const adoptionValid = (source, key, actual, planValue) => {
  const decision = storedDecision(source, key);
  if (!decision || decision.decision !== 'adopt-actual' || !source || !actual || actual.status !== 'different') return null;
  if (source.confirmedHandoff?.revision !== source.version || decision.revision !== source.version || decision.handoffRevision !== source.confirmedHandoff.revision) return null;
  if (decision.value !== actual.value || decision.quote !== actual.quote) return null;
  if (!actual.quote || !source.body?.includes(actual.quote)) return null;
  if (!actual.value.trim() || canonical(actual.value) === canonical(planValue)) return null;
  return decision;
};
function handoffConflictError(book, from, row, actual, reason, secrets = []) {
  const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), String(text ?? ''));
  const label = from ? chapterLabel(book, from.id) : '';
  const sourceChapterLabel = label && label !== '未指定' ? label : '来源章';
  const plannedValue = scrub(row.value);
  const actualValue = reason === 'secret' ? '' : scrub(actual?.value ?? '');
  const quote = reason === 'secret' ? '' : scrub(actual?.quote ?? '');
  const canAdopt = reason === 'actual-differs' && Boolean(actual?.quote && from?.body?.includes(actual.quote) && actual.value.trim() && canonical(actual.value) !== canonical(row.value) && !secrets.some(secret => (actual.value + actual.quote).includes(secret)));
  let message;
  if (reason === 'actual-differs') message = '必需交接冲突：' + row.category + ' 与正文实际不一致（来源：' + sourceChapterLabel + '）。计划值：' + plannedValue + '；正文实际：' + actualValue + (quote ? '；正文原句：「' + quote + '」' : '') + '。请作者裁决：可在写作控制台采信正文实际继续，或到上一章修改正文对齐计划。';
  else if (reason === 'missing') message = '必需交接冲突：' + row.category + ' 在正文里没有找到实际交接证据（来源：' + sourceChapterLabel + '）。计划值：' + plannedValue + '；正文实际：缺失（无值）。证据不足，不能采信实际；请到上一章修改正文对齐计划，或重新提取。';
  else if (reason === 'secret') message = '必需交接冲突：' + row.category + ' 的正文实际包含尚未允许揭示的伏笔内容（来源：' + sourceChapterLabel + '），不能用于后续章节；请到上一章处理。';
  else if (reason === 'recheck') message = '必需交接冲突：' + row.category + ' 的来源章 ' + sourceChapterLabel + ' 还有硬性重核未处理；请先到上一章处理，再继续。';
  else message = '必需交接证据不足，需作者核对：' + row.category + '（来源：' + sourceChapterLabel + '）。计划值：' + plannedValue + '。请核对已导入正文或修正计划后再继续。';
  const conflict = { kind: 'handoff', reason, key: row.key, category: row.category, hard: Boolean(row.hard), sourceChapterId: from?.id ?? row.chapterId, sourceChapterVersion: from?.version ?? 0, sourceChapterLabel, handoffRevision: from?.confirmedHandoff?.revision ?? null, plannedValue, actualStatus: actual?.status ?? '', actualValue, quote, canAdopt, message };
  return Object.assign(failureError('author-review', message), { authorDetail: message, handoffConflict: conflict });
}
export const characterStateFields = Object.freeze(['location', 'goal', 'state', 'abilities', 'relationships', 'knowledge', 'openThreads']);
const stateText = value => (Array.isArray(value) ? value.map(item => String(item).trim()).filter(Boolean).join('；') : typeof value === 'string' ? value.trim() : '');
const scrubText = (text, secrets, limit) => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text).slice(0, limit);

// 资料层面的在场：视角、引用与计划动作。转述过滤只认这一层，避免把「别人提到」当成在场。
function castNames(book, chapter) {
  const people = new Map(book.entries.filter(item => item.group === '人物' && item.name?.trim()).map(item => [item.id, item.name.trim()]));
  const names = new Set();
  const add = name => { if (name) names.add(name); };
  add(people.get(chapter.povId));
  for (const key of chapter.referenceIds ?? []) add(people.get(key));
  for (const action of chapter.planMeta?.actions ?? []) add(people.get(action?.actorId));
  return names;
}

// 起稿输入要覆盖的角色：资料层面先定，再用章纲与章尾文本兜一次。
function presentNames(book, chapter) {
  const names = castNames(book, chapter);
  const sample = [chapter.beat, chapter.writingBrief ?? '', chapter.body?.slice(-1600)].join('\n');
  for (const entry of book.entries) if (entry.group === '人物' && entry.name?.trim() && sample.includes(entry.name)) names.add(entry.name.trim());
  return names;
}

// 正文里含该角色名的第一句：没有提取数据时的兜底证据，分不清在场与转述。
function lineWith(body, name) {
  for (const piece of body.split(/(?<=[。！？…\n])/u)) {
    const line = piece.trim();
    if (line.includes(name)) return line.slice(0, 400);
  }
  return '';
}

const confirmedRow = (source, key, name) => {
  const stored = source?.[key];
  return stored && stored.revision === source.version ? stored.entries?.find(row => row.name === name) ?? null : null;
};

// 按角色回溯：本人出场（已确认状态，其次正文原句）先于他人转述；从最近一章往前找，先找到的即最后一次已知。
function lastKnown(book, chapter, name) {
  const index = book.chapters.findIndex(item => item.id === chapter.id);
  for (let at = index - 1; at >= 0; at--) {
    const source = book.chapters[at];
    if (!source) continue;
    const state = confirmedRow(source, 'characterStates', name);
    if (state) return { source, at, state };
    const mention = confirmedRow(source, 'characterMentions', name);
    if (mention) return { source, at, mention };
    const quote = source.body?.trim() ? lineWith(source.body, name) : '';
    if (quote) return { source, at, quote };
  }
  return null;
}

const whenFields = (entry, secrets) => {
  const when = {};
  for (const key of characterStateFields) { const value = stateText(entry[key]); if (value) when[key] = scrubText(value, secrets, 240); }
  return when;
};

// 章纲里的相对时间只用来补「隔了多久」，缺就只说章数，不估。
function timeGap(source, chapter) {
  const first = source.planMeta?.relativeTime, second = chapter.planMeta?.relativeTime;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(second) || second < first) return null;
  return '第 ' + first + ' 天 → 第 ' + second + ' 天（相隔 ' + (second - first) + ' 天）';
}

// 一个角色在本章起稿输入里的那一条：说明它是哪一章的记载、隔了几章，以及「当时」的样子。
function characterStateRow(book, chapter, name, secrets) {
  const index = book.chapters.findIndex(item => item.id === chapter.id);
  const found = lastKnown(book, chapter, name);
  if (!found) return { name, source: '本章首次登场', note: '全书此前没有关于他的记录，没有可依据的状态；不要编造他的处境、伤势或知情。' };
  const number = chapterNumber(book, found.source.id), gap = index - found.at, time = timeGap(found.source, chapter);
  const quote = scrubText(found.state?.quote ?? found.mention?.quote ?? found.quote, secrets, 400);
  if (found.mention) return { name, source: '听来的说法', chapter: number, gap, ...(time ? { time } : {}), quote,
    ...(found.mention.by ? { by: scrubText(found.mention.by, secrets, 80) } : {}),
    ...(found.mention.clue ? { clue: scrubText(found.mention.clue, secrets, 240) } : {}),
    note: '第 ' + number + ' 章听来的说法（当时；距本章 ' + gap + ' 章），可能不准、过时或转述有误；请按本章场景推断他现在可能如何，不要当成已确认的现状。' };
  const adjacent = gap === 1;
  return { name, source: found.state && adjacent ? '上一章确认值' : '回溯值', chapter: number, gap, ...(time ? { time } : {}), quote,
    ...(found.state ? { when: whenFields(found.state, secrets) } : {}),
    note: found.state && adjacent
      ? '上一章刚确认，作为本章起点；本章发生的事仍会改变他。'
      : '第 ' + number + ' 章的记载（当时的样子，距本章 ' + gap + ' 章）；请按本章场景与前情推断他现在可能如何，可能延续也可能已经改变，不要当成已确认的现状。' };
}

export function characterStateSection(book, chapter, secrets = []) {
  const rows = [...presentNames(book, chapter)].slice(0, 8).map(name => characterStateRow(book, chapter, name, secrets));
  return rows.length ? rows : null;
}

export function buildPlannedHandoffs(book, plan) {
  return (plan.outlines ?? []).flatMap((from, i) => {
    const to = plan.outlines[i + 1];
    if (!to) return [];
    const row = (category, value, hard) => ({ key: from.id + ':' + category, category, chapterId: from.id, consumerId: to.id, day: from.day, povIds: [from.povId], reveal: i + 2, value, hard });
    const segment = plan.segments.find(item => item.lastChapterId === from.id);
    return [row('章尾预定结果', from.mustDeliver, true), row('前章时间地点', from.day + ' / ' + from.placeId, false), ...(segment ? [row('出段状态', segment.exitState, true)] : [])];
  });
}

export function migrationSlotFor(book, chapter, index) {
  if (!isMigrationProject(book) || !book.migration?.confirmedMapping?.confirmedAt) return null;
  const target = (book.migration.confirmedMapping.chapterTargets ?? []).find(row => row.chapterId === chapter.id) ?? book.migration.confirmedMapping.chapterTargets?.[index];
  if (!target) return null;
  return { chapter: target.chapterIndex, sourceRange: target.sourceRange, function: target.function, role: target.role, tension: target.tension, emotion: target.emotion, intensity: target.intensity, hookOut: target.hookOut, payoffTypes: target.payoffTypes ?? [], compressed: Boolean(target.compressed) };
}

// 视图与正式起稿共用的直接输入摘要：同一套筛选、遮蔽与预算判断，避免界面另算一套。
export function writingInputSummary(book, chapter) {
  const index = chapterNumber(book, chapter.id) - 1;
  const outline = book.production?.plan?.outlines?.[index] ?? chapter;
  const secrets = protectedSecrets(book, chapter);
  const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), String(text ?? ''));
  const currentLibrary = writingLibrary(book, scrub);
  const libraryIds = currentLibrary && new Set([...currentLibrary.entries, ...currentLibrary.relations].map(row => row.id));
  const context = draftContext(book, { ...chapter, ...outline, body: '' }, false, true, libraryIds);
  const { previous: ignored, bodyEnding, premise, intro, guide, ...brief } = context;
  const scene = brief.sceneBrief;
  scene.facts = scene.facts.filter(fact => !book.chapters[fact.sourceChapter - 1]?.recheck?.some(row => row.hard));
  const characterStates = characterStateSection(book, chapter, secrets);
  const migrationSlot = migrationSlotFor(book, chapter, index);
  const techniques = techniquePromptInput(book, chapter);
  const materialExcerpt = chapterMaterialExcerpt(book, chapter, scrub);
  const rules = enabledRuleTexts(book).map(scrub);
  return { index, outline, secrets, scrub, currentLibrary, libraryIds, brief, scene, characterStates, migrationSlot, techniques, materialExcerpt, rules };
}

export function formalWritingInput(book, chapter, batch, { allowProtected = false } = {}) {
  if (chapter.imported?.locked === true) throw failureError('author-review', '本章是作者导入的已有正文，受保护，不能让 AI 重写；可编辑正文或重新提取事实。');
  const plan = book.production.plan;
  if (!plan || plan.planVersion !== batch.planVersion || chapter.planVersion !== batch.planVersion || (protectedChapter(chapter) && !batch.rewrite && !allowProtected)) throw failureError('stale', '章节或计划版本不一致，请先确认当前计划。');
  const summary = writingInputSummary(book, chapter);
  const { index, outline, secrets, scrub, currentLibrary, brief, scene, characterStates, migrationSlot, techniques, materialExcerpt, rules } = summary;
  const inputs = [];
  for (const row of handoffs(book).filter(item => item.consumerId === chapter.id)) {
    const from = book.chapters.find(item => item.id === row.chapterId);
    const actual = activeHandoff(book, from, row.key);
    if (row.reveal > index + 1 || !row.povIds.includes(outline.povId) || row.day > outline.day || secrets.some(secret => row.value.includes(secret))) continue;
    const stored = from?.confirmedHandoff?.revision === from?.version ? from.confirmedHandoff.rows?.find(item => item.key === row.key) : null;
    if (row.hard && from?.imported?.locked === true && from.confirmedHandoff?.revision === from.version && (!stored || stored.status === 'unknown')) throw handoffConflictError(book, from, row, actual, 'evidence', secrets);
    const recheckHard = Boolean(from?.recheck?.some(item => item.hard));
    const missing = Boolean(actual?.status === 'missing');
    const secret = Boolean(actual && secrets.some(value => (actual.value + actual.quote).includes(value)));
    const mismatch = Boolean(actual && (missing || canonical(actual.value) !== canonical(row.value) || secret));
    const adoption = row.hard && !recheckHard && !secret ? adoptionValid(from, row.key, actual, row.value) : null;
    const truthConflict = mismatch && !adoption;
    const invalid = recheckHard || truthConflict;
    if (invalid && row.hard) throw handoffConflictError(book, from, row, actual, recheckHard ? 'recheck' : missing ? 'missing' : secret ? 'secret' : 'actual-differs', secrets);
    if (invalid || (from?.confirmedHandoff?.revision === from.version && !actual)) continue;
    const { key, chapterId, hard, day, povIds } = row;
    inputs.push({ key, chapterId, hard, day, povIds, value: actual?.value ?? row.value, source: actual ? 'confirmed' : 'plan', ...(actual ? { revision: from.version } : {}) });
  }
  const previous = book.chapters[index - 1];
  const tail = previous && protectedChapter(previous) && !previous.recheck?.length ? scrub(previous.body.slice(-600)) : '';
  if (tail.length >= 300) inputs.push({ key: '章尾片段', chapterId: previous.id, source: 'tail', revision: previous.version, value: tail, hard: false });
  // Record the exact visible fact and source that contributed to the brief.
  for (const fact of scene.facts) {
    const source = book.chapters[fact.sourceChapter - 1];
    const match = book.facts?.find(row => row.chapterId === source.id && row.kind === fact.kind && row.claim.slice(0, 280) === fact.claim && factStatus(book, row) === '已确认');
    if (match && !inputs.some(row => row.key === 'fact:' + match.id)) inputs.push({ key: 'fact:' + match.id, chapterId: source.id, source: 'fact', revision: source.version, value: fact.claim, hard: false, ...(match.scope === '指定视角' ? { povIds: [...match.knownBy] } : {}) });
  }
  // 本章在场角色的状态按角色回溯：确认值、回溯值或听来的说法都要标来源，推测留给写正文那次调用。
  for (const row of characterStates ?? []) {
    const from = row.chapter ? book.chapters[row.chapter - 1] : null;
    if (!from) continue;
    inputs.push({ key: 'characterState:' + from.id + ':' + row.name, name: row.name, chapterId: from.id, source: 'character-state', revision: from.version, value: JSON.stringify(row), hard: false });
  }
  const parts = writingParts(chapter.goal);
  const input = { ...brief, chapterId: chapter.id, planVersion: batch.planVersion, part: batch.parts.length + 1, parts, goal: Math.ceil(chapter.goal / parts),
    ...(migrationSlot ? { migrationSlot } : {}),
    ...(characterStates ? { '本章在场角色当前状态': characterStates } : {}),
    required: scrub(outline.mustDeliver), hold: scrub(outline.hold), actions: outline.actions.map(a => ({ actorId: a.actorId, action: scrub(a.action), cause: scrub(a.cause) })),
    ...(currentLibrary && { currentLibrary }), writingRules: rules, inputs,
    '计划假设，未确认实现': inputs.filter(row => row.source === 'plan').map(({key,value}) => ({key,value})),
    ...(batch.parts.length ? { continuation: scrub(batch.parts.at(-1).slice(-800)) } : {}) };
  if (techniques) input.techniques = techniques;
  if (materialExcerpt) input.sourceExcerpt = materialExcerpt;
  let bytes = new TextEncoder().encode(JSON.stringify(input)).length;
  // 超预算时先舍弃技法与可选素材片段，绝不挤掉正文依据。
  if (bytes > 192 * 1024 && input.techniques) { delete input.techniques; bytes = new TextEncoder().encode(JSON.stringify(input)).length; }
  if (bytes > 192 * 1024 && input.sourceExcerpt) { delete input.sourceExcerpt; bytes = new TextEncoder().encode(JSON.stringify(input)).length; }
  if (bytes > 192 * 1024) throw failureError('operation', '本章必需依据过长，请先缩减相关资料。');
  return input;
}

export function migrationCheckFor(book, chapter, body, guard = null) {
  if (!isMigrationProject(book)) return null;
  const result = checkCandidateBody(body, guard?.sourceText ?? '', guard?.forbidden ?? []);
  return { ...result, revision: chapter.version };
}

export function validateFormalText(book, chapter, text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 1000000 || protectedSecrets(book, chapter).some(secret => text.includes(secret))) throw failureError('semantic', '全文为空、过长或包含尚未允许揭示的伏笔。');
}

// 只保留仍与来源章当前版本、确认交接和实际值对应的作者裁决；其余在改稿、重开、重新提取或改版后清掉。
export function pruneHandoffDecisions(book) {
  const rows = book.production?.plan ? handoffs(book) : [];
  for (const chapter of book.chapters) {
    const list = chapter.handoffDecisions;
    if (!Array.isArray(list)) continue;
    const kept = list.filter(decision => {
      if (!decision || decision.decision !== 'adopt-actual') return false;
      if (decision.chapterId !== chapter.id || decision.revision !== chapter.version || chapter.confirmedHandoff?.revision !== chapter.version || decision.handoffRevision !== chapter.confirmedHandoff.revision) return false;
      const actual = activeHandoff(book, chapter, decision.key);
      if (!actual || actual.status !== 'different' || actual.quote !== decision.quote || actual.value !== decision.value) return false;
      const plan = rows.find(row => row.key === decision.key && row.chapterId === chapter.id);
      return Boolean(plan && actual.value.trim() && canonical(actual.value) !== canonical(plan.value));
    });
    if (kept.length) chapter.handoffDecisions = kept; else delete chapter.handoffDecisions;
  }
}

export function refreshWritingChecks(book) {
  pruneHandoffDecisions(book);
  for (const chapter of book.chapters) {
    const generated = chapter.writingInputs ?? [];
    const flags = new Map();
    const secrets = protectedSecrets(book, chapter);
    const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text);
    for (const ref of generated) {
      const source = book.chapters.find(c => c.id === ref.chapterId);
      const plan = handoffs(book).find(row => row.key === ref.key && row.consumerId === chapter.id);
      const actual = source && activeHandoff(book, source, ref.key);
      let reason = '', hard = false;
      if (ref.source === 'tail') {
        // 按实际章尾内容比较，不只看版本号。
        if (!source || !protectedChapter(source) || scrub(source.body.slice(-600)) !== ref.value) reason = '曾引用的已完成章尾已失效。';
      } else if (ref.source === 'fact') {
        const fact = book.facts?.find(row => 'fact:' + row.id === ref.key);
        if (!fact || factStatus(book, fact) !== '已确认' || ref.value !== fact.claim.slice(0,280) || JSON.stringify(ref.povIds ?? []) !== JSON.stringify(fact.knownBy) || fact.scope === '仅作者可见') reason = '曾引用的事实或其可见范围已变化。';
      } else if (ref.source === 'character-state') {
        // 按角色重算那条依据：来源章改版、改稿、重新确认或更近的记载出现，都算变。
        const current = ref.name ? characterStateRow(book, chapter, ref.name, secrets) : null;
        if (!current || !source || source.version !== ref.revision || JSON.stringify(current) !== ref.value) reason = '曾引用的角色状态已变化。';
      } else if (!plan || ref.day !== plan.day || JSON.stringify(ref.povIds) !== JSON.stringify(plan.povIds)) {
        reason = '交接时序、来源或视角已变。'; hard = ref.hard;
      } else if (actual?.status === 'missing' || canonical(actual?.value ?? plan.value) !== canonical(ref.value)) {
        reason = '实际交接和写作时使用的值不一致。'; hard = ref.hard;
      } else if (!actual && (ref.source === 'confirmed' || source?.confirmedHandoff?.rows.some(row => row.key === ref.key && row.status !== 'unknown'))) {
        reason = '交接来源已改动，需作者复核。';
      }
      // 只把来源章的硬性重核沿硬交接引用传到下游（第二跳及更深也要阻塞）；软提醒只留在根因章，不再逐条复制成引用链噪音。
      if (!reason && ref.hard && source?.recheck?.some(row => row.hard)) {
        reason = '来源章需重核，本章引用需复核。';
        hard = true;
      }
      if (reason) {
        const key = JSON.stringify([ref.chapterId, ref.key]);
        if (!flags.get(key)?.hard) flags.set(key, {key: ref.key, chapterId: ref.chapterId, hard, reason});
      }
    }
    // 本章已确认的角色状态与正文、计划对不上时一并标重核，与其他项同路；只提醒，不阻塞、不改正文。
    const stored = chapter.characterStates;
    if (stored?.entries?.length) {
      const flag = reason => flags.set(JSON.stringify([chapter.id, '角色状态']), { key: '角色状态', chapterId: chapter.id, hard: false, reason });
      if (stored.revision !== chapter.version) flag('角色状态对应正文已改版或本章已重开，需复核。');
      else if (stored.entries.some(row => !chapter.body.includes(row.quote))) flag('角色状态引用的原句已不在正文中，需复核。');
      else {
        const names = new Set(stored.entries.map(row => row.name));
        const people = new Map(book.entries.filter(item => item.group === '人物').map(item => [item.id, item.name]));
        const planned = [chapter.povId, ...(chapter.planMeta?.actions ?? []).map(row => row?.actorId)].map(key => people.get(key)).filter(Boolean);
        if (planned.some(name => !names.has(name))) flag('计划中的本章角色未出现在角色状态里，需补全或确认。');
      }
    }
    if (chapter.preparationStale && chapter.body?.trim() && chapter.imported?.locked !== true) {
      flags.set(JSON.stringify([chapter.id, 'preparation']), { key: 'preparation', chapterId: chapter.id, hard: false, reason: chapter.preparationStale.reason || '本章基于旧筹备，可重写或复核。' });
    }
    const acks = Array.isArray(chapter.recheckAcks) ? chapter.recheckAcks : [];
    let rows = [...flags.values()];
    if (acks.length) {
      const planVersion = planVersionOf(book), matched = new Set();
      rows = rows.filter(row => {
        if (row.hard) return true;
        const ack = acks.find(item => item && item.key === row.key && (item.chapterId ?? '') === (row.chapterId ?? '')
          && item.reason === row.reason && item.revision === chapter.version && item.planVersion === planVersion);
        if (!ack) return true;
        matched.add(ack);
        return false;
      });
      const kept = acks.filter(item => matched.has(item));
      if (kept.length) chapter.recheckAcks = kept; else delete chapter.recheckAcks;
    } else if (chapter.recheckAcks !== undefined) delete chapter.recheckAcks;
    if (rows.length) chapter.recheck = rows; else delete chapter.recheck;
  }
}

const planVersionOf = book => (Number.isSafeInteger(book.production?.planVersion) ? book.production.planVersion : 0);

// 作者确认一条软提醒：只记确认，不改正文、计划或版本；版本、计划或重新提取变化后确认自动失效，硬项不能确认掉。
export function acknowledgeRecheck(book, chapter, key, chapterId = chapter.id) {
  const row = (chapter.recheck ?? []).find(item => item && !item.hard && item.key === key && (item.chapterId ?? '') === (chapterId ?? ''));
  if (!row) throw new Error('这条提醒已不存在或属于硬性重核，不能确认清除。');
  const ack = { key: row.key, chapterId: row.chapterId ?? chapter.id, reason: row.reason, revision: chapter.version, planVersion: planVersionOf(book), decidedAt: new Date().toISOString() };
  chapter.recheckAcks = [...(Array.isArray(chapter.recheckAcks) ? chapter.recheckAcks : []).filter(item => !(item && item.key === ack.key && (item.chapterId ?? '') === ack.chapterId && item.reason === ack.reason)), ack];
  refreshWritingChecks(book);
  return ack;
}

// 页面在暂停的消费章上重算当前是否仍被硬交接挡住，用于显示详情与裁决入口。
export function writingHandoffConflict(book, chapter, batch) {
  try { formalWritingInput(book, chapter, batch); return null; }
  catch (error) { return error?.handoffConflict ?? null; }
}

// 旧版暂停状态只存了通用原因：按当前章节补回具体冲突与暂停说明。
export function refreshPausedConflict(book) {
  const batch = book.production?.writingBatch;
  if (batch?.state !== 'paused' || batch.failureCode !== 'author-review') return null;
  const target = book.chapters?.find(chapter => chapter.id === batch.chapterIds?.[batch.cursor]);
  const conflict = target ? writingHandoffConflict(book, target, batch) : null;
  if (!conflict) return null;
  batch.conflict = conflict;
  batch.authorDetail = conflict.message;
  batch.reason = failureText('author-review', 'writing', conflict.message);
  return conflict;
}

// 作者采信正文实际：只记录裁决，不改计划、不改来源章正文。
export function adoptHandoffActual(book, sourceId, key, expected = {}) {
  const source = book.chapters.find(chapter => chapter.id === sourceId);
  if (!source) throw new Error('来源章已不存在，请重新查看冲突后再裁决。');
  if (!book.production?.plan) throw new Error('写作计划尚未应用，不能记录交接裁决。');
  const plan = handoffs(book).find(row => row.key === key && row.chapterId === source.id);
  const actual = activeHandoff(book, source, key);
  if (!plan || !actual) throw new Error('正文实际交接已变化，请重新查看冲突后再裁决。');
  if (expected.revision !== undefined && (source.version !== expected.revision || source.confirmedHandoff?.revision !== expected.handoffRevision)) throw new Error('来源章或确认交接已变化，请重新查看冲突后再裁决。');
  if (source.recheck?.some(item => item.hard)) throw new Error('来源章还有未处理的硬性重核，请先到上一章处理。');
  if (actual.status !== 'different' || !actual.value.trim() || !actual.quote || !source.body.includes(actual.quote) || canonical(actual.value) === canonical(plan.value)) throw new Error('没有可采信的正文实际值（缺少实际值或正文原句），请到上一章处理。');
  const consumer = expected.consumerId ? book.chapters.find(chapter => chapter.id === expected.consumerId) : null;
  if (consumer && protectedSecrets(book, consumer).some(secret => (actual.value + actual.quote).includes(secret))) throw new Error('正文实际包含尚未允许揭示的伏笔内容，不能采信；请到上一章处理。');
  const decision = { decision: 'adopt-actual', key, chapterId: source.id, revision: source.version, handoffRevision: source.confirmedHandoff.revision, value: actual.value, quote: actual.quote, decidedAt: new Date().toISOString() };
  source.handoffDecisions = [...(source.handoffDecisions ?? []).filter(item => !(item?.key === key && item?.chapterId === source.id)), decision];
  return decision;
}

// 下游章当前生效的作者裁决，用于界面说明「已按作者决定采信正文实际」。
export function adoptedHandoffs(book, chapter) {
  if (!book.production?.plan || !Array.isArray(book.production.plan.outlines)) return [];
  return handoffs(book).filter(row => row.consumerId === chapter.id).flatMap(row => {
    const source = book.chapters.find(item => item.id === row.chapterId);
    const decision = adoptionValid(source, row.key, activeHandoff(book, source, row.key), row.value);
    return decision ? [{ ...decision, category: row.category, sourceChapterLabel: chapterLabel(book, source.id) }] : [];
  });
}

export function stageFormalDraft(book, chapter, batch, text, inputs, guard = null) {
  validateFormalText(book, chapter, text);
  const migrationCheck = migrationCheckFor(book, chapter, text, guard);
  const usage = techniqueUsage(book, chapter);
  const originality = chapterOriginalityReport(book, chapter, text);
  return { id: id(), batchId: batch.id, planVersion: batch.planVersion, inputs, ...(batch.rewrite ? { rewrite: true } : {}),
    ...(usage.length ? { techniquesUsed: usage } : {}), body: text, proseCheck: checkChapter(text),
    ...(originality.findings.length ? { originality } : {}), ...(migrationCheck ? { migrationCheck } : {}) };
}

// 生成完成后的自动校验：与原「通过审阅」时的硬项一致；不通过按本次生成失败处理，旧正文保持不变。
export function formalDraftProblem(book, chapter, draft, { guard = null } = {}) {
  if (chapter.imported?.locked === true) return '本章是作者导入的已有正文，受保护。';
  if (chapter.recheck?.some(row => row.hard)) return '本章还有未处理的硬冲突，需先复核。';
  if (!draft?.body?.trim()) return '正文为空。';
  if (blockPlaceholder(placeholderBody(draft.body))) return '正文仍含占位、拒绝语或缺少收尾。';
  const hardMigration = (check) => check?.findings?.filter((item) => item.level === 'hard') ?? [];
  if (draft.migrationCheck?.hard) return '新旧内容重复检查未通过：' + hardMigration(draft.migrationCheck).map((item) => item.message.replace(/。$/u, '')).join('；') + '。';
  if (guard) {
    const check = migrationCheckFor(book, chapter, draft.body, guard);
    if (check?.hard) return '新旧内容重复检查未通过：' + hardMigration(check).map((item) => item.message.replace(/。$/u, '')).join('；') + '。';
  }
  if (originalityBlocked(draft.originality)) {
    return '与已存范本存在硬性重合：' + originalityHardFindings(draft.originality).map((item) => '第 ' + item.paragraph + ' 段「' + item.excerpt + '」' + item.message.replace(/。$/u, '')).join('；') + '。';
  }
  try { validateFormalText(book, chapter, draft.body); } catch (error) { return error.message; }
  return '';
}

// 自动应用：写正文前记录旧稿与版本历史；事实与角色状态由后续自动提取提交。
export function applyFormalDraft(book, chapter, draft, { guard = null } = {}) {
  const problem = formalDraftProblem(book, chapter, draft, { guard });
  if (problem) { const error = failureError('semantic', problem); error.authorDetail = problem; throw error; }
  const body = draft.body;
  const before = chapter.body;
  const proseCheck = checkChapter(body);
  if (before !== body) {
    if (draft.rewrite && before.trim()) chapter.previousBody = before;
    recordBodyWrite(book.id, chapter, body, {
      op: draft.rewrite ? 'rewrite' : 'adopt', batchId: draft.batchId ?? '',
      label: draft.rewrite ? 'AI 重写整章' : 'AI 生成正文',
      ...(before.trim() ? { snapshot: draft.rewrite ? 'AI 重写前' : 'AI 写入前' } : {}),
    });
    chapter.adoption = { revision: chapter.version, ...(before.trim() ? { snapshotId: chapter.history[0]?.id } : {}), batchId: draft.batchId ?? '' };
  } else {
    chapter.adoption = { revision: chapter.version, batchId: draft.batchId ?? '' };
  }
  chapter.state = '已完成';
  chapter.proseCheck = { ...proseCheck, revision: chapter.version, ...(draft.proseReworked ? { reworked: true } : {}) };
  chapter.writingInputs = draft.inputs;
  if (draft.techniquesUsed?.length) chapter.techniquesUsed = draft.techniquesUsed; else delete chapter.techniquesUsed;
  if (draft.originality?.findings?.length) chapter.originality = { ...draft.originality, revision: chapter.version }; else delete chapter.originality;
  if (draft.migrationCheck) chapter.migrationCheck = { ...draft.migrationCheck, revision: chapter.version }; else delete chapter.migrationCheck;
  for (const key of ['pendingDraft', 'priorDraftBodies', 'handoffReview', 'handoffAttempt', 'approvalAttempt', 'recheckAcks', 'reviewFeedback', 'aiReview', 'preparationStale']) delete chapter[key];
  refreshWritingChecks(book);
  return chapter.version;
}

export function stageFormalExtractionAttempt(book, chapter) {
  const input = formalHandoffInput(book, chapter);
  return { id: id(), revision: chapter.version, fingerprint: writingFingerprint(input) };
}

export function commitFormalExtraction(book, chapter, attempt, result) {
  if (chapter.handoffAttempt !== attempt || chapter.version !== attempt.revision ||
      writingFingerprint(formalHandoffInput(book, chapter)) !== attempt.fingerprint) throw failureError('stale', '提取期间章节已变化，未应用本次结果。');
  const review = stageHandoff(book, chapter, result);
  applyFormalHandoff(book, chapter, review);
  return review;
}

export const outgoingHandoffs = (book, chapter) => handoffs(book).filter(row => row.chapterId === chapter.id);
export const handoffDefinition = (book, chapter) => writingFingerprint(outgoingHandoffs(book, chapter).map(({ key, category, value, hard }) => ({ key, category, value, hard })));
// 交接定义（键、类别、计划值、是否必需）变化后，旧的确认交接也要重新提取。
export const handoffCurrent = (book, chapter) => Boolean(chapter.confirmedHandoff && chapter.confirmedHandoff.revision === chapter.version && chapter.confirmedHandoff.definition === handoffDefinition(book, chapter));

// 正文应用后交接：只读本章实际正文与计划键，提取成功后自动写入资料。
const handoffExcerpt = (book, chapter) => {
  const secrets = protectedSecrets(book, chapter);
  const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text);
  // shortcut: 只提取最近 48000 字；需要超长章完整提取时按段合并证据。
  return { excerpt: scrub(chapter.body.slice(-48000)), scrub };
};

export function formalHandoffInput(book, chapter, body = chapter.body) {
  if (chapter.imported?.locked === true) {
    const leaked = protectedSecrets(book, chapter).filter((secret) => String(body ?? '').includes(secret));
    if (leaked.length) throw failureError('author-review', '已导入正文与当前计划的伏笔揭示时点冲突：正文包含尚未到回收章的伏笔真相，请修正计划或正文后再提取。');
  }
  validateFormalText(book, chapter, body);
  chapter = { ...chapter, body };
  const { excerpt, scrub } = handoffExcerpt(book, chapter);
  const keys = outgoingHandoffs(book, chapter).map(({ key, category, value }) => ({ key, category, value: scrub(value) }));
  // 在场角色名单随输入一起给模型：只按这份名单报状态，不自己圈人。
  const currentLibrary = writingLibrary(book, scrub);
  return { chapterId: chapter.id, revision: chapter.version, planVersion: book.production.planVersion, excerpt, keys, present: [...presentNames(book, chapter)], ...(currentLibrary && { currentLibrary }) };
}

// 正文原句证据：只认正文里真实出现的片段；模型把引号写成「」或“”等变体时仍按正文实际片段收，超长原句截到存储上限。
function quoteFromBody(body, raw, limit = 400) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > limit * 5) return '';
  let at = body.indexOf(text);
  if (at < 0) {
    const fold = value => value.replace(/[“”„‟‘’「」『』"']/gu, '"');
    at = fold(body).indexOf(fold(text));
  }
  if (at < 0) return '';
  const quote = body.slice(at, at + text.length).slice(0, limit);
  return /[\ud800-\udbff]$/u.test(quote) ? quote.slice(0, -1) : quote;
}

// 角色状态候选：每条必须命中本章正文原句，否则不进候选，避免把模型自报的状态当成实际发生。
function characterCandidates(result, body) {
  const seen = new Set();
  return (Array.isArray(result?.characters) ? result.characters : []).slice(0, 16).flatMap(item => {
    const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 80) : '';
    const quote = quoteFromBody(body, item?.quote);
    const state = Object.fromEntries(characterStateFields.map(key => [key, stateText(item?.[key]).slice(0, 240)]));
    if (!name || seen.has(name) || !quote || !Object.values(state).some(Boolean)) return [];
    seen.add(name);
    return [{ name, ...state, quote }];
  });
}

// 他人转述候选：本章没在场、却被别人提到动向或处境的角色；同样必须命中正文原句。
function mentionCandidates(result, body, present) {
  const seen = new Set();
  return (Array.isArray(result?.mentions) ? result.mentions : []).slice(0, 8).flatMap(item => {
    const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 80) : '';
    const quote = quoteFromBody(body, item?.quote);
    const by = typeof item?.by === 'string' ? item.by.trim().slice(0, 80) : '';
    const clue = typeof item?.clue === 'string' ? item.clue.trim().slice(0, 240) : '';
    // 本人在场时以在场为准，转述不再单独入账。
    if (!name || seen.has(name) || present.has(name) || !quote) return [];
    seen.add(name);
    return [{ name, ...(by ? { by } : {}), ...(clue ? { clue } : {}), quote }];
  });
}

export function stageHandoff(book, chapter, result, body = chapter.body) {
  validateFormalText(book, chapter, body);
  chapter = { ...chapter, body };
  if (!Array.isArray(result?.handoffs)) throw failureError('structure', '模型没有返回可核对的交接列表。');
  const { excerpt } = handoffExcerpt(book, chapter);
  const returned = new Map(result.handoffs.filter(item => item && typeof item.key === 'string').map(item => [item.key, item]));
  const rows = outgoingHandoffs(book, chapter).map(plan => {
    const item = returned.get(plan.key);
    const quote = quoteFromBody(chapter.body, item?.quote);
    const value = typeof item?.value === 'string' ? item.value.trim().slice(0, 400) : '';
    // 没有正文原句的候选一律降级为未核对，避免把计划值伪装成实际发生。
    const status = quote && ['same', 'different', 'missing'].includes(item?.status) && (item.status !== 'different' || (value && canonical(value) !== canonical(plan.value))) ? item.status : 'unknown';
    return { key: plan.key, status, value: status === 'same' ? plan.value : status === 'different' ? value : '', quote };
  });
  const facts = factCandidates(result, excerpt).filter(fact => body.includes(fact.quote));
  // 本人出场以资料为准，并采信模型自己在本章报了状态的角色；两者都不算转述。
  const present = castNames(book, chapter);
  for (const item of Array.isArray(result.characters) ? result.characters : []) if (typeof item?.name === 'string' && item.name.trim()) present.add(item.name.trim());
  return { revision: chapter.version, rows, facts, characters: characterCandidates(result, chapter.body), mentions: mentionCandidates(result, chapter.body, present) };
}

const findingProblem = finding => '正文第 ' + finding.paragraph + ' 段「' + finding.excerpt + '」命中「' + (PROSE_LEVEL_LABELS[finding.level] ?? finding.level) + '」项：' + finding.message;

export function generatedBodyProblem(book, chapter, body, originality = originalityHardFindings(chapterOriginalityReport(book, chapter, body))) {
  if (chapter.recheck?.some(row => row.hard)) return '本章还有未处理的硬冲突，需先复核。';
  if (blockPlaceholder(placeholderBody(body))) return '正文仍含占位、拒绝语或缺少收尾。';
  if (!originality.length) return '';
  return originality.map(finding => findingProblem(finding).replace(/。$/u, '')).join('；') + '。';
}

export function migrationBodyProblem(book, chapter, body, guard = null) {
  if (!isMigrationProject(book)) return { problem: '', check: null };
  const check = migrationCheckFor(book, chapter, body, guard);
  if (!check?.hard) return { problem: '', check };
  const hard = check.findings.filter(item => item.level === 'hard');
  return { problem: '新旧内容重复检查未通过：' + hard.map(item => item.message.replace(/。$/u, '')).join('；') + '。本章候选未写入正本，请改写命中处或重写本章。', check };
}

export function validateGeneratedBody(book, chapter, body, guard = null) {
  try { validateFormalText(book, chapter, body); }
  catch (error) { throw Object.assign(error, { authorDetail: error.message }); }
  const migration = migrationBodyProblem(book, chapter, body, guard);
  if (migration.problem) throw Object.assign(failureError('semantic', migration.problem), { authorDetail: migration.problem, migrationFindings: migration.check?.findings ?? [] });
  const originality = originalityHardFindings(chapterOriginalityReport(book, chapter, body));
  const problem = generatedBodyProblem(book, chapter, body, originality);
  if (problem) throw Object.assign(failureError('semantic', problem), { authorDetail: problem, ...(originality.length && !chapter.recheck?.some(row => row.hard) && !blockPlaceholder(placeholderBody(body)) ? { originalityFindings: originality } : {}) });
}

// 只把命中段落及对应规则交给模型，避免重写整章；作者写作规则一并带上，仍然优先。
export function proseRepairInput(book, chapter, body, round) {
  const paragraphs = splitParagraphs(body);
  const secrets = protectedSecrets(book, chapter);
  const scrub = text => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text);
  const targets = new Map();
  const repairFindings = [...unresolvedFindings(checkChapter(body)), ...originalityHardFindings(chapterOriginalityReport(book, chapter, body))];
  for (const finding of repairFindings) {
    const row = targets.get(finding.paragraph) ?? { paragraph: finding.paragraph, text: scrub(paragraphs[finding.paragraph - 1] ?? ''), findings: [] };
    row.findings.push({ rule: finding.rule, level: finding.level, label: PROSE_LEVEL_LABELS[finding.level] ?? finding.level, message: scrub(finding.message), excerpt: scrub(finding.excerpt) });
    targets.set(finding.paragraph, row);
  }
  return { projectId: book.id, chapterId: chapter.id, round, targets: [...targets.values()].sort((first, second) => first.paragraph - second.paragraph), writingRules: enabledRuleTexts(book).map(scrub) };
}

// 只替换命中段落的正文，未命中的段落保持原样，原分隔符不动。
export function applyProseRepair(body, result, book = null, chapter = null) {
  if (!Array.isArray(result?.paragraphs)) throw failureError('structure', '正文修复结果缺少段落改写列表。');
  const allowed = new Set(unresolvedFindings(checkChapter(body)).map(item => item.paragraph));
  if (book && chapter) for (const finding of originalityHardFindings(chapterOriginalityReport(book, chapter, body))) allowed.add(finding.paragraph);
  const replacements = new Map();
  for (const row of result.paragraphs) {
    if (!row || !Number.isSafeInteger(row.paragraph) || typeof row.text !== 'string' || !row.text.trim() || /[\r\n]/u.test(row.text)) continue;
    if (!allowed.has(row.paragraph)) continue;
    replacements.set(row.paragraph, row.text.trim());
  }
  if (!replacements.size) return body;
  const paragraphs = splitParagraphs(body);
  const pieces = body.split(/(\n[ \t\u3000]*\n+)/u);
  const contentIndexes = [];
  pieces.forEach((piece, index) => { if (index % 2 === 0 && piece.trim()) contentIndexes.push(index); });
  if (contentIndexes.length === paragraphs.length) {
    for (const [paragraph, next] of replacements) {
      const index = contentIndexes[paragraph - 1];
      const original = pieces[index];
      const lead = original.match(/^\s*/u)?.[0] ?? '';
      const tail = original.match(/\s*$/u)?.[0] ?? '';
      pieces[index] = lead + next + tail;
    }
    return pieces.join('');
  }
  return paragraphs.map((text, index) => replacements.get(index + 1) ?? text).join('\n\n');
}

export function applyFormalHandoff(book, chapter, review) {
  const revision = chapter.version;
  const previous = new Set(chapter.confirmedHandoff?.facts?.map(row => JSON.stringify([row.kind, row.claim, row.quote])) ?? []);
  const key = row => JSON.stringify([row.kind, row.claim, row.quote]);
  const retained = (book.facts ?? []).filter(row => row.chapterId !== chapter.id || !previous.has(key(row)) || row.revision !== chapter.confirmedHandoff?.revision || row.scope !== '不限视角' || row.subjectIds.length || row.threadId);
  const seen = new Set(retained.filter(row => row.chapterId === chapter.id && row.revision === revision).map(key));
  const facts = review.facts.filter(row => { const k = key(row); if (seen.has(k)) return false; seen.add(k); return true; });
  book.facts = [...retained, ...facts.map(row => ({ ...row, id: id(), chapterId: chapter.id, revision, subjectIds: [], scope: '不限视角', knownBy: [], threadId: '' }))];
  chapter.confirmedHandoff = { revision, definition: handoffDefinition(book, chapter), rows: review.rows, facts };
  chapter.characterStates = { revision, entries: review.characters };
  chapter.characterMentions = { revision, entries: review.mentions };
  delete chapter.handoffReview;
  delete chapter.handoffAttempt;
  delete chapter.recheckAcks;
  refreshWritingChecks(book);
}

export function replaceFormalManually(book, chapter, body) {
  if (chapter.body === body) return;
  const before = chapter.body;
  if (before.trim()) chapter.previousBody = before;
  writeBody(chapter, body, before.trim() ? '编辑正文前' : '');
  delete chapter.proseCheck;
  if (body.trim()) chapter.state = '已完成';
  delete chapter.aiReview;
  refreshWritingChecks(book);
}

import { id, makeChapter } from '../chapters/chapter-model.js';
import { buildPlannedHandoffs } from './formal-writing.js';

export const formalModes = Object.freeze({ formal60: 60, formal80: 80 });
export const formalCallLimits = Object.freeze({ formal60: 30, formal80: 40 });
export const formalPreparationKinds = Object.freeze(['story', 'world', 'timeline', 'volumes', 'segments', 'outlines']);
// 卷级词汇与段级情绪弧线共用：校验与桩都从这里取，不各写一份。
export const volumeFunctions = Object.freeze(['开篇', '发展', '高潮', '收尾']);
export const arcTensions = Object.freeze(['爆发', '推进', '修炼', '感情或关系戏', '日常', '过渡']);
export const arcEmotions = Object.freeze(['爽', '紧', '虐', '甜', '燃']);
export function isFormal(book) { return Object.hasOwn(formalModes, book?.production?.mode); }
export function formalCount(book) { return book?.production?.targetCount ?? formalModes[book?.production?.mode] ?? 0; }

export function formalProject(details, mode = 'formal60') {
  const targetCount = formalModes[mode];
  if (!Object.hasOwn(formalModes, mode)) throw new Error('正式档必须选择 60 或 80 章。');
  const chapters = Array.from({ length: targetCount }, (_, index) => ({ ...makeChapter('第 ' + (index + 1) + ' 章'), goal: details.defaultGoal ?? 2500 }));
  return { ...details, id: id(), chapters, entries: [], relations: [], threads: [], production: { mode, targetCount, defaultGoal: details.defaultGoal ?? 2500, phase: 'setup', planVersion: 0, sessionState: 'idle', callLimit: details.callLimit ?? formalCallLimits[mode], usedCalls: 0, pendingPlan: null, plan: null } };
}

export const formalTask = 'formal-prepare';
export const batchLabels = { story: '故事骨架', world: '人物、关系与世界规则', timeline: '时间线与伏笔', volumes: '分卷', segments: '叙事段', outlines: '章纲与短简报' };
export const sendingScope = '书名、题材、创作意图、目标字数、本批章号与必需的前序候选；不含正文、其他作品或密钥。当前仅本地桩，无外发。';
const outlineBatchSize = 5;
// 批次序列只在这里定义：nextFormalBatch 与调用上限旁的参照数字同源，提示不会与实际批次脱节。
function batchAfter(count, p) {
  for (const kind of formalPreparationKinds.slice(0, 5)) {
    // 卷是可选的上一层：旧候选已经出过段就不再回头补卷，避免把老作品拦在放行前。
    if (kind === 'volumes' && p?.segments) continue;
    if (!p?.[kind]) return { kind };
  }
  const start = p.outlines?.length ?? 0;
  return start < count ? { kind: 'outlines', start, end: Math.min(start + outlineBatchSize, count) } : null;
}
export function nextFormalBatch(book) { return batchAfter(formalCount(book), book.production.pendingPlan); }
// 按真实批次序列走到准备完：整体批次加每 5 章一批的章纲，不另估。
export function formalPreparationCalls(mode) {
  if (!Object.hasOwn(formalModes, mode)) return 0;
  const count = formalModes[mode], progress = {};
  let calls = 0;
  for (let batch; (batch = batchAfter(count, progress)); calls++) {
    if (batch.kind === 'outlines') progress.outlines = Array.from({ length: batch.end });
    else progress[batch.kind] = true;
  }
  return calls;
}
export function formalBasis(book) {
  return JSON.stringify([book.id, book.title, book.genre, book.premise, book.production.defaultGoal, book.production.planVersion, book.chapters.map(c => [c.id,c.title,c.goal,c.beat,c.writingBrief]), book.entries, book.relations, book.threads]);
}
export function formalInput(book, batch) {
  const p = book.production.pendingPlan;
  const chapters = book.chapters.map(c => c.id);
  const { kind, start, end } = batch;
  return { kind, title: book.title, genre: book.genre, intent: book.premise, goal: book.production.defaultGoal, count: formalCount(book), start, end,
    chapters: kind === 'outlines' ? chapters.slice(start, end) : chapters, allChapters: chapters,
    story: p?.story, world: kind !== 'world' ? p?.world : undefined, timeline: ['volumes','segments','outlines'].includes(kind) ? p?.timeline : undefined,
    volumes: ['segments','outlines'].includes(kind) ? p?.volumes : undefined, segments: kind === 'outlines' ? p?.segments : undefined };
}
const filled = v => typeof v === 'string' && !!v.trim();
const list = v => Array.isArray(v) ? v : [];

// 计划结构校验：初始计划与续篇合并计划共用；段按连续章区间核对，续篇段可追加。
export function validatePlanStructure(book, p, ids, errors) {
  const fail = (ok, message) => { if (!ok) errors.add(message); };
  const index = id => ids.indexOf(id);
  const rows = list(p.outlines), people = new Set(list(p.world?.entries).filter(c => c?.group === '人物').map(c => c.id));
  const places = new Set(list(p.world?.entries).filter(c => c?.group === '世界观').map(c => c.id));
  const threads = list(p.timeline?.threads), threadIds = new Set(threads.map(t => t?.id));
  fail(['proposition','conflict','stakes','opening','turningPoint','climax','ending'].every(k => filled(p.story?.[k])) && p.story?.closed === true && Array.isArray(p.story?.looseEnds) && p.story.looseEnds.every(x => x?.intent === 'carry' && filled(x.text)), '故事骨架不全、主线未收束或留白未明确标记。');
  fail(people.size && places.size && Array.isArray(p.world?.relations) && list(p.world?.entries).every(c => filled(c?.id) && filled(c.name) && filled(c.description)) && people.size + places.size === list(p.world?.entries).length, '缺人物或世界规则，或资料 ID 重复。');
  fail(list(p.world?.relations).every(r => people.has(r?.from) && people.has(r?.to) && r.from !== r.to && filled(r.id) && filled(r.label)), '人物关系引用越界。');
  fail(list(p.timeline?.events).length && list(p.timeline?.events).every((e,i,a) => index(e?.chapterId) >= 0 && Number.isSafeInteger(e.day) && e.day >= 1 && (!i || (e.day >= a[i-1]?.day && index(e.chapterId) >= index(a[i-1]?.chapterId))) && (!rows[index(e.chapterId)] || rows[index(e.chapterId)].day === e.day) && filled(e.event) && list(e.subjectIds).length && e.subjectIds.every(x => people.has(x))), '时间线冲突或时间线引用越界。');
  fail(threads.length && threads.length === threadIds.size, '缺伏笔或伏笔 ID 重复。');
  for (const t of threads) {
    const setup = index(t?.setupId), payoff = index(t?.payoffId);
    fail(filled(t?.id) && filled(t.title) && filled(t.clue) && filled(t.secret) && setup >= 0 && (t.closureIntent === 'carry' ? t.payoffId === '' : t.closureIntent === 'close' && payoff >= 0), '伏笔引用越界或未标记收束方式。');
    fail(!(setup >= 0 && payoff >= 0 && payoff < setup), '伏笔回收早于埋设。');
  }
  const segments = list(p.segments), covered = new Map();
  segments.forEach((s, i) => {
    const first = index(s?.firstChapterId), last = index(s?.lastChapterId);
    const inRange = key => { const at = index(key); return at >= first && at <= last; };
    fail(filled(s?.id) && first >= 0 && last >= first && last - first < 20 && ['title','goal','turn','entryState','exitState'].every(k => filled(s[k])) && (!i || s.entryState === segments[i-1]?.exitState) && [['setupIds','setupId'],['payoffIds','payoffId']].every(([k,field]) => Array.isArray(s[k]) && JSON.stringify([...s[k]].sort()) === JSON.stringify(threads.filter(t => inRange(t?.[field])).map(t => t.id).sort())), '叙事段范围、出入段状态或伏笔安排不符。');
    if (first >= 0 && last >= first) for (let j = first; j <= last; j++) { fail(!covered.has(j), '叙事段范围重叠。'); covered.set(j, s?.id); }
  });
  if (p.kind !== 'append') fail(segments.length === Math.floor(ids.length / 20) && covered.size === segments.length * 20, '叙事段数量与目标章数不符。');
  // 卷是可选的上一层：老作品没有 volumes 就整段跳过，读写、校验与放行照旧。
  const volumes = list(p.volumes);
  if (volumes.length) {
    const chapter = at => '第 ' + (at + 1) + ' 章';
    const owner = new Map();
    let cursor = 0;
    volumes.forEach((v, i) => {
      const first = index(v?.firstChapterId), last = index(v?.lastChapterId), range = v?.wordRange;
      const label = '第 ' + (i + 1) + ' 卷「' + (v?.title ?? '') + '」';
      fail(filled(v?.id) && filled(v.title) && volumeFunctions.includes(v.function) && filled(v.coreEvent) && filled(v.entryState) && filled(v.exitState) && filled(v.payoff)
        && Number.isSafeInteger(range?.min) && Number.isSafeInteger(range?.max) && range.min >= 1 && range.min <= range.max
        && first >= 0 && last >= first && (!i || v.entryState === volumes[i - 1]?.exitState), label + '缺项、字数区间无效或出入卷状态不接续。');
      if (first < 0 || last < first) return;
      fail(first === cursor, label + '与上一卷不连续：' + chapter(cursor) + ' 未覆盖。');
      for (let j = first; j <= last; j++) {
        fail(!owner.has(j), label + '与第 ' + ((owner.get(j) ?? 0) + 1) + ' 卷区间重叠：' + chapter(j) + '。');
        owner.set(j, i);
      }
      cursor = Math.max(cursor, last + 1);
    });
    const lastSegment = segments.reduce((max, s) => Math.max(max, index(s?.lastChapterId)), -1);
    fail(cursor > lastSegment, '卷未覆盖全部章：' + chapter(cursor) + ' 不在任何卷内。');
    const volumeIndex = new Map(volumes.map((v, i) => [v?.id, i]));
    segments.forEach((s, i) => {
      const first = index(s?.firstChapterId), last = index(s?.lastChapterId), at = volumeIndex.get(s?.volumeId);
      const volume = at === undefined ? null : volumes[at];
      const label = '第 ' + (i + 1) + ' 段「' + (s?.title ?? '') + '」';
      fail(Boolean(volume) && first >= index(volume.firstChapterId) && last <= index(volume.lastChapterId),
        label + (volume ? '（' + chapter(first) + '–' + chapter(last) + '）越出第 ' + (at + 1) + ' 卷「' + volume.title + '」（' + chapter(index(volume.firstChapterId)) + '–' + chapter(index(volume.lastChapterId)) + '）的区间。' : '未归属到任何卷。'));
      const beats = s?.beats ?? {};
      const beat = key => index(beats[key]);
      fail(['quarter', 'midpoint', 'threeQuarter', 'climax'].every(key => beat(key) >= first && beat(key) <= last), label + '的 1/4、中点、3/4 或卷末高潮落点不在本段章节内。');
      fail(filled(s?.readerExpectation) && Array.isArray(s.openNow) && s.openNow.every(filled) && Array.isArray(s.holdNow) && s.holdNow.every(filled)
        && list(s?.arc).length > 0 && list(s.arc).every(row => index(row?.chapterId) >= first && index(row?.chapterId) <= last && arcTensions.includes(row?.tension) && arcEmotions.includes(row?.emotion) && Number.isSafeInteger(row?.intensity) && row.intensity >= 1 && row.intensity <= 10),
        label + '缺读者期待、揭与不揭清单，或情绪弧线越界。');
    });
    volumes.forEach((v, i) => {
      const own = segments.filter(s => s?.volumeId === v?.id), label = '第 ' + (i + 1) + ' 卷「' + (v?.title ?? '') + '」';
      fail(own.some(s => index(s?.beats?.quarter) >= 0), label + '缺少 1/4 落点。');
      fail(own.some(s => index(s?.beats?.climax) === index(v?.lastChapterId)), label + '缺少卷末高潮落点（' + chapter(index(v?.lastChapterId)) + '）。');
    });
  }
  for (const [i,c] of rows.entries()) {
    fail(index(c?.id)>=0 && places.has(c?.placeId) && Array.isArray(c?.referenceIds) && c.referenceIds.every(x => people.has(x) || places.has(x)) && Array.isArray(c?.threadIds) && c.threadIds.every(x=>threadIds.has(x)) && (c?.segmentId ?? '') === (covered.get(i) ?? ''), '章纲引用越界。');
    fail(people.has(c?.povId) && list(c?.actions).length && c.actions.every(a => people.has(a?.actorId) && filled(a.action) && filled(a.cause)), '关键动作缺少有效角色或因果依据。');
    fail(Number.isSafeInteger(c?.day) && c.day >= 1 && (!i || c.day >= rows[i-1]?.day), '章纲时间冲突。');
    fail(['title','beat','writingBrief','mustDeliver','hold'].every(k => filled(c?.[k])), '章纲或可执行短简报缺项。');
  }
}

export function validateFormalPlan(book, p = book.production.pendingPlan) {
  if (!p) return ['尚未生成候选准备包。'];
  const errors = new Set();
  const ids = book.chapters.map(c => c.id), rows = list(p.outlines);
  if (!(p.basePlanVersion === book.production.planVersion && p.basis === formalBasis(book))) errors.add('候选依据已变化，旧候选不可发布。');
  if (!(ids.length === formalCount(book) && rows.length === ids.length && rows.every((c,i) => c?.id === ids[i]))) errors.add('目标章数与一章一纲不匹配。');
  validatePlanStructure(book, p, ids, errors);
  return [...errors];
}

// 已发布计划只核对结构；依据与版本已随发布冻结，续篇追加后不再重算。
export function validateReleasedPlan(book, p) {
  const errors = new Set();
  validatePlanStructure(book, p, book.chapters.slice(0, list(p.outlines).length).map(c => c.id), errors);
  return [...errors];
}

export function releaseFormalPlan(book, fingerprint) {
  const p = book.production, candidate = p.pendingPlan;
  if (JSON.stringify(candidate) !== fingerprint) throw new Error('候选已变化，请重新检查。');
  const errors = validateFormalPlan(book);
  if (errors.length) throw new Error(errors.join('；'));
  if (p.plan) (p.previousPlans ??= []).push(p.plan);
  const planVersion = ++p.planVersion;
  p.plan = { ...candidate, planVersion, kind: 'initial', status: 'confirmed', confirmedAt: new Date().toISOString() };
  delete p.plan.basis;
  p.plan.handoffs = buildPlannedHandoffs(book, p.plan);
  book.entries = structuredClone(candidate.world.entries);
  book.relations = structuredClone(candidate.world.relations);
  book.threads = candidate.timeline.threads.map(t => ({ ...t, actualId: '', status: '待埋设' }));
  book.chapters.forEach((chapter,i) => {
    const { title, beat, povId, referenceIds, writingBrief, segmentId, day, placeId, threadIds, mustDeliver, hold, actions } = candidate.outlines[i];
    Object.assign(chapter, { title, beat, povId, referenceIds, writingBrief, ...(segmentId ? { segmentId } : {}), planVersion, planMeta: { relativeTime: day, placeId, threadIds, mustDeliver, hold, actions } });
  });
  p.pendingPlan = null;
  p.phase = 'ready';
}
export const formalCanDraft = book => !isFormal(book) || (['ready','writing'].includes(book.production.phase) && book.production.plan?.planVersion === book.production.planVersion);

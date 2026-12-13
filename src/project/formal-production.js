import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { id, makeChapter } from '../chapters/chapter-model.js';
import { formalCopyErrors } from './formal-copy.js';
import { buildPlannedHandoffs } from './formal-writing.js';
import { libraryEdits, withLibraryEdits } from '../story-library/formal-library.js';

export const formalModes = Object.freeze({ formal60: 60, formal80: 80 });
export const formalCallLimits = Object.freeze({ formal60: 45, formal80: 42 });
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
// 连续筹备在助手任务视图里的名字：界面与执行侧共用一处，不各写一份。
export const formalChainLabel = '全书基础筹备';
export const batchLabels = { story: '故事骨架', world: '人物、关系与世界规则', timeline: '时间线与伏笔', volumes: '分卷', segments: '叙事段', outlines: '章纲与短简报' };
export const sendingScope = '书名、题材、创作意图、目标字数、当前手填资料、本批章号与必需的前序候选；不含正文、其他作品或密钥。';
const outlineBatchSize = 5;
const segmentSize = 20;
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
export function nextFormalRequest(book) {
  const batch = nextFormalBatch(book);
  if (batch?.kind !== 'segments') return batch;
  const start = (book.production.pendingPlan.segmentDraft?.length ?? 0) * segmentSize;
  return { ...batch, start, end: start + segmentSize };
}
export function remainingSegmentCalls(book) {
  const p = book.production.pendingPlan;
  return p?.segments ? 0 : formalCount(book) / segmentSize - (p?.segmentDraft?.length ?? 0);
}
// 从空候选走完的完整批次序列：调用次数、连续执行与进度同源，不各算一套。
function formalBatchSequence(count) {
  const progress = {}, rows = [];
  for (let batch; (batch = batchAfter(count, progress)); ) {
    rows.push(batch);
    if (batch.kind === 'outlines') progress.outlines = Array.from({ length: batch.end });
    else progress[batch.kind] = true;
  }
  return rows;
}
// 按真实批次序列走到准备完：整体批次加每 5 章一批的章纲，不另估。
export function formalPreparationCalls(mode) {
  return Object.hasOwn(formalModes, mode) ? formalBatchSequence(formalModes[mode]).length - 1 + formalModes[mode] / segmentSize : 0;
}
// 筹备进度：数出已完成的批次数、剩余与总数。旧候选已经出过段就不再补卷，分卷这一批按已过算，
// 这样第 n/总数 在整条链上保持稳定，也不会和 nextFormalBatch 指向的批次错位。
export function formalProgress(book) {
  const pending = book.production.pendingPlan ?? {}, rows = formalBatchSequence(formalCount(book));
  let done = 0;
  for (const batch of rows) {
    if (batch.kind === 'volumes' && pending.segments && !pending.volumes) { done++; continue; }
    const satisfied = batch.kind === 'outlines' ? (pending.outlines?.length ?? 0) >= batch.end : Boolean(pending[batch.kind]);
    if (!satisfied) break;
    done++;
  }
  return { done, total: rows.length, remaining: rows.length - done };
}
export function formalBasis(book) {
  return JSON.stringify([book.id, book.title, book.genre, book.premise, book.production.defaultGoal, book.production.planVersion, book.chapters.map(c => [c.id,c.title,c.goal,c.beat,c.writingBrief]), book.entries, book.relations, book.threads]);
}
export function formalInput(book, batch) {
  const p = book.production.pendingPlan;
  const chapters = book.chapters.map(c => c.id);
  const { kind, start, end } = batch;
  const edits = libraryEdits(book);
  if (kind === 'segments' && start !== undefined) {
    const scope = segmentScope(book, batch);
    return { kind, start, end, title: book.title, genre: book.genre, intent: book.premise, goal: book.production.defaultGoal,
      ...scope, ...(edits && { world: withLibraryEdits(p?.world, edits), worldIncludesLibraryEdits: true }), chapterNames: Object.fromEntries(book.chapters.slice(start, end).map(c => [c.id, c.title])), errors: book.production.attempt?.errors };
  }
  return { kind, title: book.title, genre: book.genre, intent: book.premise, goal: book.production.defaultGoal, count: formalCount(book), start, end,
    chapters: kind === 'outlines' ? chapters.slice(start, end) : chapters, allChapters: chapters,
    chapterNames: Object.fromEntries(book.chapters.map(c => [c.id, c.title])),
    story: p?.story, world: withLibraryEdits(kind !== 'world' ? p?.world : undefined, edits), timeline: ['volumes','segments','outlines'].includes(kind) ? p?.timeline : undefined,
    ...(edits && { worldIncludesLibraryEdits: true }),
    volumes: ['segments','outlines'].includes(kind) ? p?.volumes : undefined, segments: kind === 'outlines' ? p?.segments : undefined,
    allowedIds: kind === 'outlines' ? outlineIds(p) : undefined,
    previousOutlines: kind === 'outlines' ? p?.outlines?.slice(Math.max(0, start - outlineBatchSize), start) ?? [] : undefined,
    errors: book.production.attempt?.errors };
}
const filled = v => typeof v === 'string' && !!v.trim();
const list = v => Array.isArray(v) ? v : [];

export const outlineMinimums = Object.freeze({ title: 2, beat: 14, writingBrief: 14, mustDeliver: 4, hold: 4, action: 4, cause: 6 });
export const pendingDetail = '[待补充]';
const information = (value, min) => typeof value === 'string' && !value.includes(pendingDetail) && (value.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= min;
const vague = /^(?:无|暂无|待定|推进剧情|推进主线|交代情况|保持悬念|保留悬念|暂不揭晓|不揭晓|一些线索|一个秘密|关键事件|重要信息)+$/u;

const arrayValue = value => Array.isArray(value) ? value : value == null || (typeof value === 'string' && !value.trim()) ? [] : [value];
const objectRow = value => value && typeof value === 'object' && !Array.isArray(value);

function segmentScope(book, { start, end }) {
  const p = book.production.pendingPlan;
  const chapters = book.chapters.slice(start, end).map(c => c.id);
  const chapterAt = id => book.chapters.findIndex(c => c.id === id);
  const volume = list(p.volumes).find(v => chapterAt(v.firstChapterId) <= start && chapterAt(v.lastChapterId) >= end - 1);
  const { firstChapterId, lastChapterId, ...volumeContext } = volume ?? {};
  return { chapters, volume: volume && volumeContext, volumeFinal: volume?.lastChapterId === chapters.at(-1),
    previousExitState: p.segmentDraft?.at(-1)?.exitState,
    threads: list(p.timeline?.threads).filter(t => chapters.includes(t.setupId) || chapters.includes(t.payoffId)).map(t => ({ ...t,
      setupId: chapters.includes(t.setupId) ? t.setupId : undefined, payoffId: chapters.includes(t.payoffId) ? t.payoffId : undefined })) };
}

export function normalizeFormalResult(book, batch, result) {
  if (!Array.isArray(result)) return result;
  if (batch.kind === 'outlines') return result.map(row => objectRow(row) ? { ...row,
    referenceIds: arrayValue(row.referenceIds), threadIds: arrayValue(row.threadIds), actions: arrayValue(row.actions) } : row);
  if (batch.kind !== 'segments' || batch.start === undefined) return result;
  const scope = segmentScope(book, batch);
  return result.map(value => {
    if (!objectRow(value)) return value;
    const row = { ...value };
    for (const [key, field] of [['setupIds','setupId'], ['payoffIds','payoffId']]) {
      row[key] = row[key] == null ? scope.threads.filter(t => t[field]).map(t => t.id) : arrayValue(row[key]);
    }
    row.entryState ??= scope.previousExitState;
    row.readerExpectation = filled(row.readerExpectation) ? row.readerExpectation : row.goal;
    row.openNow = arrayValue(row.openNow);
    row.holdNow = arrayValue(row.holdNow);
    row.arc = arrayValue(row.arc).map(item => {
      if (!objectRow(item)) return item;
      const intensity = typeof item.intensity === 'string' && item.intensity.trim() ? Number(item.intensity) : item.intensity;
      return { ...item, intensity: Number.isFinite(intensity) ? Math.min(10, Math.max(1, Math.round(intensity))) : 5 };
    });
    if (!row.arc.length) row.arc = [{ chapterId: row.beats?.climax ?? scope.chapters.at(-1), tension: '推进', emotion: '紧', intensity: 5, placeholder: true }];
    return row;
  });
}

export function validateSegmentRequest(book, batch, result, includeIds = true) {
  const prefix = '第 ' + (batch.start / segmentSize + 1) + ' 段';
  if (!Array.isArray(result) || result.length !== 1 || !objectRow(result[0])) return [prefix + '：result 必须是仅含一个叙事段对象的数组。'];
  const [row] = result, scope = segmentScope(book, batch), p = book.production.pendingPlan;
  const errors = formalCopyErrors({ segments: result });
  const check = (ok, field, rule, expected) => {
    if (!ok) errors.push(prefix + ' ' + field + '：' + rule + (includeIds && expected !== undefined ? '；应使用 ' + JSON.stringify(expected) : '') + '。');
  };
  check(filled(row.id) && !list(p.segmentDraft).some(s => s.id === row.id), 'id', '段 ID 缺失或重复，请换用唯一段 ID');
  check(row.firstChapterId === scope.chapters[0], 'firstChapterId', '须等于本段首章', scope.chapters[0]);
  check(row.lastChapterId === scope.chapters.at(-1), 'lastChapterId', '须等于本段末章', scope.chapters.at(-1));
  for (const field of ['title','goal','turn','entryState','exitState','readerExpectation']) check(filled(row[field]), field, '须填写具体文本');
  if (scope.previousExitState !== undefined) check(row.entryState === scope.previousExitState, 'entryState', '须逐字承接 previousExitState');
  for (const [key, field] of [['setupIds','setupId'], ['payoffIds','payoffId']]) {
    const expected = scope.threads.filter(t => t[field]).map(t => t.id);
    check(Array.isArray(row[key]) && JSON.stringify([...row[key]].sort()) === JSON.stringify([...expected].sort()), key, '须准确列出本段相应的伏笔 ID', expected);
  }
  if (list(p.volumes).length) check(Boolean(scope.volume) && row.volumeId === scope.volume?.id, 'volumeId', '须使用覆盖本段的卷 ID', scope.volume?.id);
  for (const key of ['quarter','midpoint','threeQuarter','climax']) {
    const atEnd = key === 'climax' && scope.volumeFinal;
    check(atEnd ? row.beats?.[key] === scope.chapters.at(-1) : scope.chapters.includes(row.beats?.[key]), 'beats.' + key,
      atEnd ? '本段收卷，须指向卷末章' : '须引用本段章节', atEnd ? scope.chapters.at(-1) : undefined);
  }
  for (const key of ['openNow','holdNow']) check(Array.isArray(row[key]) && row[key].every(filled), key, '须为非空文本条目组成的数组（允许空数组）');
  check(list(row.arc).length > 0, 'arc', '须为非空数组');
  list(row.arc).forEach((item, i) => {
    const field = 'arc[' + i + '].';
    check(scope.chapters.includes(item?.chapterId), field + 'chapterId', '须引用本段章节');
    check(arcTensions.includes(item?.tension), field + 'tension', '须使用闭集张力');
    check(arcEmotions.includes(item?.emotion), field + 'emotion', '须使用闭集情绪');
    check(Number.isSafeInteger(item?.intensity) && item.intensity >= 1 && item.intensity <= 10, field + 'intensity', '须为 1–10 的整数');
  });
  return errors;
}

export function inspectFormalReply(book, batch, text) {
  const json = text.replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/iu, '$1').trim();
  let envelope;
  try { envelope = JSON.parse(json); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // shortcut: 仅识别 V8 的位置后缀；其他引擎退回无位置提示，不展示异常原文。
    const match = /\bat position (\d+) \(line \d+ column \d+\)$/u.exec(error.message);
    const offset = match ? Number(match[1]) : error.message === 'Unexpected end of JSON input' ? json.length : -1;
    const location = offset >= 0 && offset <= json.length ? '：第 ' + (offset + 1) + ' 个字符附近' : '';
    return { failure: 'syntax', failureCode: 'syntax', detail: '回包 JSON 语法错误' + location,
      errors: ['上一个回包不是合法 JSON' + location + '有语法错误，请完整重发当前批次，不要只补片段。'] };
  }
  const result = normalizeFormalResult(book, batch, objectRow(envelope) ? envelope.result : undefined);
  let semantic = false;
  const markSemantic = () => { semantic = true; };
  const validate = includeIds => batch.kind === 'segments' ? validateSegmentRequest(book, batch, result, includeIds) : validateBatch(book, batch.kind, result, includeIds, markSemantic);
  const errors = validate(true);
  return errors.length ? { failureCode: semantic ? 'semantic' : 'structure', failure: 'fields', detail: '回包字段不符合批次契约：' + validate(false).join('；'), errors } : { result, errors };
}

function outlineIds(p) {
  const entries = list(p?.world?.entries);
  return { people: entries.filter(e => e.group === '人物').map(e => e.id), places: entries.filter(e => e.group === '世界观').map(e => e.id),
    segments: list(p?.segments).map(s => s.id), threads: list(p?.timeline?.threads).map(t => t.id) };
}

export function validateBatch(book, kind, result, includeIds = true, markSemantic) {
  const batch = nextFormalBatch(book), p = book.production.pendingPlan ?? {};
  if (batch?.kind !== kind) return ['请返回当前批次 ' + (batch?.kind ?? '（无）') + ' 的完整候选。'];
  const array = ['volumes', 'segments', 'outlines'].includes(kind);
  if (!result || Array.isArray(result) !== array || typeof result !== 'object' || (array && !result.length)) return ['请将 result 改为本批契约要求的非空' + (array ? '数组' : '对象') + '。'];
  const ids = book.chapters.map(c => c.id), errors = new Set(formalCopyErrors({ [kind]: result }));
  const candidate = { ...p, [kind]: result };
  if (kind === 'outlines') {
    if (result.length !== batch.end - batch.start) return ['请按 chapters 原序返回恰好 ' + (batch.end - batch.start) + ' 条章纲。'];
    candidate.outlines = [...list(p.outlines), ...result];
    result.forEach((row, i) => {
      const at = batch.start + i, prefix = '第 ' + (at + 1) + ' 章';
      if (row?.id !== ids[at] && typeof row?.id === 'string' && row.id) markSemantic?.();
      if (row?.id !== ids[at]) errors.add(prefix + '：id 请逐字复制 chapters 中对应的章节 ID。');
      if (row?.day !== at + 1) errors.add(prefix + '：day 请设为 ' + (at + 1) + '（start + 批内索引 + 1）。');
      outlineInformation(row, prefix, errors);
    });
  }
  if (kind === 'timeline' && list(result.events).some(e => e?.day !== ids.indexOf(e?.chapterId) + 1)) errors.add('events.day 请填对应 chapterId 在 allChapters 中的 1 基序号。');
  if (kind === 'volumes' && (result.at(-1)?.lastChapterId !== ids.at(-1) || result.some(v => (ids.indexOf(v?.lastChapterId) + 1) % 20 !== 0))) errors.add('请按每 20 章的段边界切卷，并覆盖至全书末章。');
  if (kind === 'world') list(result.entries).forEach((entry, i) => {
    if (!information(entry?.description, 8)) errors.add('entries[' + i + '].description 请写至少 8 个字母或数字，具体说明人物目标或世界规则。');
  });
  if (kind === 'story') for (const key of ['proposition','conflict','stakes','opening','turningPoint','climax','ending']) {
    if (!information(result[key], key === 'proposition' ? 2 : 6)) errors.add('story.' + key + ' 请写明具体命题或行动与结果，不要用占位符。');
  }
  validatePlanStructure(book, candidate, ids, errors, kind, batch.start ?? 0, includeIds, markSemantic);
  return [...errors];
}

function outlineInformation(row, prefix, errors) {
  for (const key of ['title','beat','writingBrief','mustDeliver','hold']) {
    if (!information(row?.[key], outlineMinimums[key]) || (['mustDeliver','hold'].includes(key) && vague.test(row[key].replace(/[^\p{L}\p{N}]/gu, '')))) errors.add(prefix + ' ' + key + '：请写至少 ' + outlineMinimums[key] + ' 个字母或数字，' + ({title:'点明本章事件',beat:'交代谁做了什么及作用',writingBrief:'写具体可执行的写作指令',mustDeliver:'点名要兑现的人、物或事件',hold:'点名暂扣的人、物或事件；确实没有就写「无须保留的信息」'}[key]) + '。');
  }
  list(row?.actions).forEach((action, i) => {
    for (const key of ['action','cause']) if (!information(action?.[key], outlineMinimums[key])) errors.add(prefix + ' actions[' + i + '].' + key + '：请写具体' + (key === 'action' ? '行动' : '行动原因') + '（至少 ' + outlineMinimums[key] + ' 个字母或数字）。');
  });
}

// 计划结构校验：初始计划与续篇合并计划共用；段按连续章区间核对，续篇段可追加。
export function validatePlanStructure(book, p, ids, errors, kind, start = 0, includeIds = false, markSemantic) {
  const fail = (ok, message) => { if (!ok) errors.add(message); };
  const check = key => !kind || key === kind;
  const index = id => ids.indexOf(id);
  const rows = list(p.outlines), people = new Set(list(p.world?.entries).filter(c => c?.group === '人物').map(c => c.id));
  const places = new Set(list(p.world?.entries).filter(c => c?.group === '世界观').map(c => c.id));
  const threads = list(p.timeline?.threads), threadIds = new Set(threads.map(t => t?.id));
  if (check('story')) {
    fail(['proposition','conflict','stakes','opening','turningPoint','climax','ending'].every(k => filled(p.story?.[k])) && p.story?.closed === true && Array.isArray(p.story?.looseEnds) && p.story.looseEnds.every(x => x?.intent === 'carry' && filled(x.text)), '故事骨架不全、主线未收束或留白未明确标记：补齐七项，closed 设为 true，续篇留白用 carry。');
  }
  if (check('world')) {
    fail(people.size && places.size && Array.isArray(p.world?.relations) && list(p.world?.entries).every(c => filled(c?.id) && filled(c.name) && filled(c.description)) && people.size + places.size === list(p.world?.entries).length, '请各补至少一条人物和世界规则、填写名称描述和唯一 ID，并提供 relations 数组。');
    fail(list(p.world?.relations).every(r => people.has(r?.from) && people.has(r?.to) && r.from !== r.to && filled(r.id) && filled(r.label)), '人物关系引用越界：from/to 改成两个不同的现有人物 ID，并填写 id 和 label。');
  }
  if (check('timeline')) {
    fail(list(p.timeline?.events).length && list(p.timeline?.events).every((e,i,a) => index(e?.chapterId) >= 0 && Number.isSafeInteger(e.day) && e.day >= 1 && (!i || (e.day >= a[i-1]?.day && index(e.chapterId) >= index(a[i-1]?.chapterId))) && (!rows[index(e.chapterId)] || rows[index(e.chapterId)]?.day === e.day) && filled(e.event) && list(e.subjectIds).length && e.subjectIds.every(x => people.has(x))), '时间线冲突或引用越界：按章与日排序，使用有效 chapterId、正整数 day、事件及人物 ID。');
    fail(threads.length && threads.length === threadIds.size, '缺伏笔或伏笔 ID 重复：请至少提供一条伏笔并保证 ID 唯一。');
    for (const t of threads) {
      const setup = index(t?.setupId), payoff = index(t?.payoffId);
      fail(filled(t?.id) && filled(t.title) && filled(t.clue) && filled(t.secret) && setup >= 0 && (t.closureIntent === 'carry' ? t.payoffId === '' : t.closureIntent === 'close' && payoff >= 0), '伏笔引用越界或未标记收束方式：补齐标题、线索、真相，close 用有效回收章，carry 用空 payoffId。');
      fail(!(setup >= 0 && payoff >= 0 && payoff < setup), '伏笔回收早于埋设：请改到埋设章或之后。');
    }
  }
  const segments = list(p.segments), covered = new Map();
  segments.forEach((s, i) => {
    const first = index(s?.firstChapterId), last = index(s?.lastChapterId);
    const inRange = key => { const at = index(key); return at >= first && at <= last; };
    if (check('segments')) fail(filled(s?.id) && first >= 0 && last >= first && last - first < 20 && ['title','goal','turn','entryState','exitState'].every(k => filled(s[k])) && (!i || s.entryState === segments[i-1]?.exitState) && [['setupIds','setupId'],['payoffIds','payoffId']].every(([k,field]) => Array.isArray(s[k]) && JSON.stringify([...s[k]].sort()) === JSON.stringify(threads.filter(t => inRange(t?.[field])).map(t => t.id).sort())), '叙事段范围、出入段状态或伏笔安排不符：用有效章 ID 划段，补齐目标与转折，入段逐字承接上一段并列齐段内伏笔。');
    if (first >= 0 && last >= first) for (let j = first; j <= last; j++) { if (check('segments')) fail(!covered.has(j), '叙事段范围重叠：请改为相邻且不重叠的 20 章区间。'); covered.set(j, s?.id); }
  });
  if (check('segments') && p.kind !== 'append') fail(segments.length === Math.floor(ids.length / 20) && covered.size === segments.length * 20, '叙事段数量与目标章数不符：每段应覆盖连续 20 章，覆盖全书。');
  // 卷是可选的上一层：老作品没有 volumes 就整段跳过，读写、校验与放行照旧。
  const volumes = list(p.volumes);
  if (volumes.length && (check('volumes') || check('segments'))) {
    const chapter = at => '第 ' + (at + 1) + ' 章';
    const owner = new Map();
    let cursor = 0;
    if (check('volumes')) volumes.forEach((v, i) => {
      const first = index(v?.firstChapterId), last = index(v?.lastChapterId), range = v?.wordRange;
      const label = '第 ' + (i + 1) + ' 卷「' + (v?.title ?? '') + '」';
      fail(filled(v?.id) && filled(v.title) && volumeFunctions.includes(v.function) && filled(v.coreEvent) && filled(v.entryState) && filled(v.exitState) && filled(v.payoff)
        && Number.isSafeInteger(range?.min) && Number.isSafeInteger(range?.max) && range.min >= 1 && range.min <= range.max
        && first >= 0 && last >= first && (!i || v.entryState === volumes[i - 1]?.exitState), label + '缺项、字数区间无效或出入卷状态不接续：补齐字段和枚举，使用正整数区间并逐字承接上一卷。');
      if (first < 0 || last < first) return;
      fail(first === cursor, label + '与上一卷不连续：' + chapter(cursor) + ' 未覆盖。');
      for (let j = first; j <= last; j++) {
        fail(!owner.has(j), label + '与第 ' + ((owner.get(j) ?? 0) + 1) + ' 卷区间重叠：' + chapter(j) + '。');
        owner.set(j, i);
      }
      cursor = Math.max(cursor, last + 1);
    });
    const lastSegment = segments.reduce((max, s) => Math.max(max, index(s?.lastChapterId)), -1);
    if (!kind) fail(cursor > lastSegment, '卷未覆盖全部章：' + chapter(cursor) + ' 不在任何卷内。');
    const volumeIndex = new Map(volumes.map((v, i) => [v?.id, i]));
    if (check('segments')) segments.forEach((s, i) => {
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
        label + '请补读者期待、揭与不揭数组和段内 arc；按闭集填写情绪和张力，intensity 取 1–10 的整数。');
    });
    if (check('segments')) volumes.forEach((v, i) => {
      const own = segments.filter(s => s?.volumeId === v?.id), label = '第 ' + (i + 1) + ' 卷「' + (v?.title ?? '') + '」';
      fail(own.some(s => index(s?.beats?.quarter) >= 0), label + '缺少 1/4 落点。');
      fail(own.some(s => index(s?.beats?.climax) === index(v?.lastChapterId)), label + '缺少卷末高潮落点（' + chapter(index(v?.lastChapterId)) + '）。');
    });
  }
  if (check('outlines')) for (let i = start; i < rows.length; i++) {
    const c = rows[i];
    const segment = covered.get(i) ?? '';
    const reference = (ok, field, value, expected, rule = '引用越界') => {
      if (!ok && typeof value === 'string' && value) markSemantic?.();
      const actual = value === undefined ? '缺失' : JSON.stringify(value);
      fail(ok, '第 ' + (i + 1) + ' 章 ' + field + '：' + rule + (includeIds ? '，收到 ' + actual + '，可用 ' + JSON.stringify([...expected]) : '') + '。');
    };
    reference(index(c?.id) >= 0, 'id', c?.id, ids.slice(i, i + 1));
    reference(places.has(c?.placeId), 'placeId', c?.placeId, places);
    reference(people.has(c?.povId), 'povId', c?.povId, people, '缺少有效角色（引用越界）');
    reference((c?.segmentId ?? '') === segment && (!includeIds || c?.segmentId === segment), 'segmentId', c?.segmentId, [segment], '引用越界，须使用覆盖本章的段 ID');
    for (const [key, allowed] of [['referenceIds', new Set([...people, ...places])], ['threadIds', threadIds]]) {
      fail(Array.isArray(c?.[key]), '第 ' + (i + 1) + ' 章 ' + key + ' 必须是数组。');
      list(c?.[key]).forEach((value, at) => reference(allowed.has(value), key + '[' + at + ']', value, allowed));
    }
    list(c?.actions).forEach((a, at) => reference(people.has(a?.actorId), 'actions[' + at + '].actorId', a?.actorId, people, '缺少有效角色（引用越界）'));
    fail(list(c?.actions).length && c.actions.every(a => filled(a?.action) && filled(a?.cause)), '第 ' + (i + 1) + ' 章 actions：关键动作缺少因果依据，请写 action/cause。');
    fail(Number.isSafeInteger(c?.day) && c.day >= 1 && (!i || c.day >= rows[i-1]?.day), '章纲时间冲突：请以正整数 day 按章递增或持平。');
    fail(['title','beat','writingBrief','mustDeliver','hold'].every(k => filled(c?.[k])), '章纲或可执行短简报缺项：请补齐 title、beat、writingBrief、mustDeliver、hold。');
  }
}

// shortcut: 用分布与文本相似度提示模板化，不判定作品的实际叙事效果。
export function formalRhythmWarnings(plan) {
  const warnings = [], arc = list(plan?.segments).flatMap(segment => list(segment?.arc));
  for (const [key, values] of [['tension', arcTensions], ['emotion', arcEmotions]]) {
    const total = arc.filter(row => values.includes(row?.[key])).length;
    if (total >= 5) for (const value of values) {
      const ratio = arc.filter(row => row?.[key] === value).length / total;
      if (ratio >= 0.7) warnings.push(key + '「' + value + '」占 ' + Math.round(ratio * 100) + '%：核对是否需要其他节奏或情绪。');
    }
  }
  for (const [i, segment] of list(plan?.segments).entries()) {
    const levels = list(segment?.arc).map(row => row?.intensity).filter(Number.isSafeInteger);
    if (levels.length >= 3 && Math.max(...levels) - Math.min(...levels) <= 2) warnings.push('第 ' + (i + 1) + ' 段 intensity 起伏偏小：核对是否需要蓄力、峰值或回落。');
  }
  for (const key of ['beat', 'writingBrief']) {
    const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\p{N}+/gu, '#').replace(/[^\p{L}#]/gu, '');
    const rows = list(plan?.outlines).map((row, i) => ({ i, text: typeof row?.[key] === 'string' ? normalize(row[key]) : '' })).filter(row => row.text.length >= 12);
    const grams = rows.map(({text}) => new Set(Array.from({length: text.length - 2}, (_, i) => text.slice(i, i + 3))));
    const at = rows.findIndex(({text}, i) => rows.slice(0, i).some((prior, j) => {
      if (prior.text.slice(0, 12) === text.slice(0, 12)) return true;
      const shared = [...grams[i]].filter(gram => grams[j].has(gram)).length;
      return shared / (grams[i].size + grams[j].size - shared) >= 0.8;
    }));
    if (at >= 0) warnings.push('第 ' + (rows[at].i + 1) + ' 章起 ' + key + ' 疑似重复句式或高度雷同：核对每章的独有行动和结果。');
  }
  return warnings;
}

export function validateFormalPlan(book, p = book.production.pendingPlan) {
  if (!p) return ['尚未生成候选准备包。'];
  if (blockPlaceholder(placeholderPlan(p))) return [placeholderNotice + '；候选依据已变化，请重建候选。'];
  const errors = new Set(formalCopyErrors(p));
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
  const edits = libraryEdits(book);
  if (p.plan) (p.previousPlans ??= []).push(p.plan);
  const planVersion = ++p.planVersion;
  p.plan = { ...candidate, planVersion, kind: 'initial', status: 'confirmed', confirmedAt: new Date().toISOString() };
  delete p.plan.basis;
  p.plan.handoffs = buildPlannedHandoffs(book, p.plan);
  const library = withLibraryEdits(candidate.world, edits);
  book.entries = structuredClone(library.entries);
  book.relations = structuredClone(library.relations);
  book.threads = candidate.timeline.threads.map(t => ({ ...t, actualId: '', status: '待埋设' }));
  book.chapters.forEach((chapter,i) => {
    const { title, beat, povId, referenceIds, writingBrief, segmentId, day, placeId, threadIds, mustDeliver, hold, actions } = candidate.outlines[i];
    Object.assign(chapter, { title, beat, povId, referenceIds, writingBrief, ...(segmentId ? { segmentId } : {}), planVersion, planMeta: { relativeTime: day, placeId, threadIds, mustDeliver, hold, actions } });
  });
  p.pendingPlan = null;
  delete p.preparation;
  p.phase = 'ready';
}
export const formalCanDraft = book => !isFormal(book) || (['ready','writing'].includes(book.production.phase) && book.production.plan?.planVersion === book.production.planVersion);

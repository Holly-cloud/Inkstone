import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { id, makeChapter } from '../chapters/chapter-model.js';
import { formalCopyErrors, hasInternalId } from './formal-copy.js';
import { buildPlannedHandoffs } from './formal-writing.js';
import { libraryEdits, withLibraryEdits } from '../story-library/formal-library.js';
import { parseReplyJson } from '../model-access/reply-json.js';
import { buildMigrationBrief, formalBasisSuffix, isMigrationProject } from '../book-migration/migration-model.mjs';
import { materialFingerprint, materialKindLabel, resolveMaterialUsage, utf8Bytes } from './material.js';
import { MODEL_INPUT_LIMIT, MODEL_INPUT_RESERVE, formalContinuationSummary, hasImportedChapters, withFormalMaterial } from './material-context.js';
import { fingerprint } from '../review/core/ids.mjs';
import { factStatus } from '../story-library/continuity.js';
export { hasImportedChapters };

export const formalModes = Object.freeze({ formal20: 20, formal60: 60, formal80: 80, migrationSource: 0 });
// 20 章沿用 60 章的每章 1.5 次筹备额度（90 / 60 × 20 = 30）；60/80 保持已翻倍值。
export const formalCallLimits = Object.freeze({ formal20: 30, formal60: 90, formal80: 84 });
export const formalPreparationKinds = Object.freeze(['story', 'world', 'timeline', 'volumes', 'segments', 'outlines']);
// 卷级词汇与段级情绪弧线共用：校验与桩都从这里取，不各写一份。
export const volumeFunctions = Object.freeze(['开篇', '发展', '高潮', '收尾']);
export const arcTensions = Object.freeze(['爆发', '推进', '修炼', '感情或关系戏', '日常', '过渡']);
export const arcEmotions = Object.freeze(['爽', '紧', '虐', '甜', '燃']);
export function isFormal(book) { return Object.hasOwn(formalModes, book?.production?.mode) && (book.production.mode !== 'migrationSource' || isMigrationProject(book)); }
export function formalCount(book) { return book?.production?.targetCount ?? formalModes[book?.production?.mode] ?? 0; }

export function formalProject(details, mode = 'formal60') {
  const targetCount = formalModes[mode];
  if (!Object.hasOwn(formalModes, mode) || mode === 'migrationSource') throw new Error('正式档必须选择 20、60 或 80 章。');
  const chapters = Array.from({ length: targetCount }, (_, index) => ({ ...makeChapter('第 ' + (index + 1) + ' 章'), goal: details.defaultGoal ?? 2500 }));
  return { ...details, id: id(), chapters, entries: [], relations: [], threads: [], production: { mode, targetCount, defaultGoal: details.defaultGoal ?? 2500, phase: 'setup', planVersion: 0, sessionState: 'idle', callLimit: details.callLimit ?? formalCallLimits[mode], usedCalls: 0, pendingPlan: null, plan: null } };
}

export const formalTask = 'formal-prepare';
// 连续筹备在助手任务视图里的名字：界面与执行侧共用一处，不各写一份。
export const formalChainLabel = '全书基础准备';
export const batchLabels = { story: '故事主线', world: '人物与世界设定', timeline: '事件与伏笔', volumes: '分卷', segments: '按剧情分段', outlines: '每章写作安排' };
const baseSendingScope = '书名、题材、写作意图、目标字数、当前填写的资料、本批涉及的章节，以及前面已经生成的内容；写作时会参考吸引读者的写法（不带范本原文、引用句或不想保留的旧书内容）；不含正文、其他作品或密钥。';
export function sendingScope(book, context = 'prepare') {
  if (!book?.material) return baseSendingScope;
  if (context === 'release') return '';
  const usage = resolveMaterialUsage(book.material, true);
  if (usage === 'continuation') {
    const summary = formalContinuationSummary(book);
    const base = baseSendingScope.replace('不含正文、其他作品或密钥。', '');
    return context === 'writing'
      ? base + '已导入的前 ' + summary.count + ' 章已有正文作为前情（仅带入相关前章章尾、计划交接与确认事实）；不含旧稿、其他作品或密钥。'
      : base + '本作新建作品时已导入前 ' + summary.count + ' 章已有正文：故事主线、人物与世界设定、事件与伏笔，以及覆盖其范围的按剧情分段和每章写作安排会收到这些章节的当前完整正文（共 ' + summary.bytes + ' 字节，不截断）；其余 ' + Math.max(0, summary.total - summary.count) + ' 章为后续规划；不含未导入原稿的摘要片段、其他作品或密钥。';
  }
  const extra = context === 'writing'
    ? '对应章节的原文片段（最多约 6 KiB，经未揭晓伏笔过滤；无可靠对应片段时不附）'
    : '作者摘要与相关原文片段（按批次限额节选，不是整份原文；本批覆盖范围见确认提示）';
  return baseSendingScope + ' 另含作者自备' + materialKindLabel(book.material.kind) + '的' + extra + '。';
}
const outlineBatchSize = 5;
const segmentSize = 20;
// 批次序列只在这里定义：nextFormalBatch 与调用上限旁的参照数字同源，提示不会与实际批次脱节。
function batchAfter(count, p) {
  if (!count || count <= 0) return null;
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
  return { ...batch, start, end: Math.min(start + segmentSize, formalCount(book)) };
}
export function remainingSegmentCalls(book) {
  const p = book.production.pendingPlan;
  return p?.segments ? 0 : Math.ceil(formalCount(book) / segmentSize) - (p?.segmentDraft?.length ?? 0);
}
// 从空候选走完的完整批次序列：调用次数、连续执行与进度同源，不各算一套。
// 叙事段按每 20 章、章纲按每 5 章展开到真实批次，界面与计数看到的是同一份清单。
export function formalPreparationCallsForCount(count) { return formalBatchRows(count).length; }
function formalBatchRows(count) {
  if (!count) return [];
  const range = (kind, size) => Array.from({ length: Math.ceil(count / size) }, (_, index) => ({
    kind, start: index * size, end: Math.min(index * size + size, count),
  }));
  return [{ kind: 'story' }, { kind: 'world' }, { kind: 'timeline' }, { kind: 'volumes' }, ...range('segments', segmentSize), ...range('outlines', outlineBatchSize)];
}
function formalBatchSequence(count) { return formalBatchRows(count); }
// 按真实批次序列走到准备完：整体批次加每 20 章一段的叙事段与每 5 章一批的章纲，不另估。
export function formalPreparationCalls(mode) {
  return Object.hasOwn(formalModes, mode) ? formalBatchSequence(formalModes[mode]).length : 0;
}
function batchSatisfied(pending, batch) {
  if (batch.kind === 'outlines') return (pending.outlines?.length ?? 0) >= batch.end;
  if (batch.kind === 'segments') return Boolean(pending.segments) || (pending.segmentDraft?.length ?? 0) * segmentSize >= batch.end;
  // 旧候选已经出过段就不再补卷：分卷按已过算，第 n/总数 在整条链上保持稳定。
  if (batch.kind === 'volumes' && pending.segments && !pending.volumes) return true;
  return Boolean(pending[batch.kind]);
}
// 筹备进度：数出已完成的批次数、剩余与总数。
export function formalProgress(book) {
  const pending = book.production.pendingPlan ?? book.production.plan ?? {}, rows = formalBatchRows(formalCount(book));
  let done = 0;
  for (const batch of rows) {
    if (!batchSatisfied(pending, batch)) break;
    done++;
  }
  return { done, total: rows.length, remaining: rows.length - done };
}
// 批次链视图：只从现有 production 数据派生，视图不重算批次规则。
export function formalBatchView(book, { running = false, batch } = {}) {
  const p = book.production, pending = p.pendingPlan ?? p.plan ?? {};
  const rows = formalBatchRows(formalCount(book));
  const stop = !running && p.preparation && ['failed', 'paused', 'blocked'].includes(p.preparation.state) ? p.preparation : null;
  const current = running ? batch ?? p.attempt?.batch ?? nextFormalRequest(book) : null;
  const same = (a, b) => Boolean(a && b && a.kind === b.kind && (a.start ?? 0) === (b.start ?? 0));
  const batches = rows.map(batch => {
    const skipped = batch.kind === 'volumes' && !pending.volumes && Boolean(pending.segments);
    let state = skipped ? 'skipped' : batchSatisfied(pending, batch) ? 'done' : 'pending';
    if (state === 'pending' && same(stop, batch)) state = stop.state;
    else if (state === 'pending' && same(current, batch)) state = 'running';
    return { ...batch, state, ...(stop && state === stop.state && same(stop, batch) ? { reason: stop.reason } : {}) };
  });
  const stages = formalPreparationKinds.map(kind => {
    const list = batches.filter(batch => batch.kind === kind);
    const done = list.filter(batch => ['done', 'skipped'].includes(batch.state)).length;
    const state = list.some(batch => batch.state === 'failed') ? 'failed'
      : list.some(batch => batch.state === 'paused') ? 'paused'
        : list.some(batch => batch.state === 'blocked') ? 'blocked'
          : list.some(batch => batch.state === 'running') ? 'running'
            : done === list.length ? (list.every(batch => batch.state === 'skipped') ? 'skipped' : 'done') : 'pending';
    return { kind, label: batchLabels[kind], state, done, total: list.length, batches: list };
  });
  const done = batches.filter(batch => ['done', 'skipped'].includes(batch.state)).length;
  const state = stop ? stop.state : running && batches.some(batch => batch.state === 'running') ? 'running' : done === batches.length ? 'done' : 'pending';
  return { state, progress: { done, total: batches.length, remaining: batches.length - done }, stages, batches, stop };
}
export function formalBasis(book) {
  const chapterRow = (c) => {
    const row = [c.id, c.title, c.goal, c.beat, c.writingBrief];
    if (c.imported?.locked !== true) return row;
    const facts = (book.facts ?? []).filter((fact) => fact.chapterId === c.id && factStatus(book, fact) === '已确认')
      .map((fact) => [fact.kind, fact.claim, fact.quote, fact.revision]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return [...row, c.imported.sourceId, c.imported.locked, c.imported.initialFingerprint, c.version, fingerprint(c.body ?? ''), c.state, facts];
  };
  const base = [book.id, book.title, book.genre, book.premise, book.production.defaultGoal, book.production.planVersion, book.chapters.map(chapterRow), book.entries, book.relations, book.threads];
  const suffix = formalBasisSuffix(book);
  const extra = [...suffix, ...(book.material ? [{ material: materialFingerprint(book.material) }] : [])];
  return JSON.stringify(extra.length ? [...base, ...extra] : base);
}
export function formalInput(book, batch) {
  const p = book.production.pendingPlan;
  const chapters = book.chapters.map(c => c.id);
  const { kind, start, end } = batch;
  const edits = libraryEdits(book);
  const migrationBrief = buildMigrationBrief(book, batch);
  if (kind === 'segments' && start !== undefined) {
    const scope = segmentScope(book, batch);
    const base = { kind, start, end, title: book.title, genre: book.genre, intent: book.premise, goal: book.production.defaultGoal,
      ...scope, ...(edits && { world: withLibraryEdits(p?.world, edits), worldIncludesLibraryEdits: true }), ...(migrationBrief && { migrationBrief }), chapterNames: Object.fromEntries(book.chapters.slice(start, end).map(c => [c.id, c.title])), errors: book.production.attempt?.errors };
    return withFormalMaterial(base, book, batch);
  }
  const base = { kind, title: book.title, genre: book.genre, intent: book.premise, goal: book.production.defaultGoal, count: formalCount(book), start, end, ...(migrationBrief && { migrationBrief }),
    chapters: kind === 'outlines' ? chapters.slice(start, end) : chapters, allChapters: chapters,
    chapterNames: Object.fromEntries(book.chapters.map(c => [c.id, c.title])),
    story: p?.story, world: withLibraryEdits(kind !== 'world' ? p?.world : undefined, edits), timeline: ['volumes','segments','outlines'].includes(kind) ? p?.timeline : undefined,
    ...(edits && { worldIncludesLibraryEdits: true }),
    volumes: ['segments','outlines'].includes(kind) ? p?.volumes : undefined, segments: kind === 'outlines' ? p?.segments : undefined,
    allowedIds: kind === 'outlines' ? outlineIds(p) : undefined,
    previousOutlines: kind === 'outlines' ? p?.outlines?.slice(Math.max(0, start - outlineBatchSize), start) ?? [] : undefined,
    errors: book.production.attempt?.errors };
  return withFormalMaterial(base, book, batch);
}
// 含素材的正式筹备在扣额度前预检请求大小；无素材作品保持原路径。
export function formalInputProblem(book, batch) {
  if (!book?.material) return '';
  let input;
  try { input = formalInput(book, batch); } catch (error) { return error?.message || '准备输入无法构造，请检查资料。'; }
  const bytes = utf8Bytes(JSON.stringify(input));
  const limit = MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE;
  if (bytes > limit) {
    if (resolveMaterialUsage(book.material, true) === 'continuation' && hasImportedChapters(book)) {
      const summary = formalContinuationSummary(book);
      return '已导入前 ' + summary.count + ' 章完整正文与本批基础资料合计超过发送上限（' + Math.ceil(bytes / 1024) + ' KiB / 可用 ' + Math.floor(limit / 1024) + ' KiB），不会截断历史；请先缩减已导入正文或故事资料；未扣调用额度。';
    }
    return '本批基础内容与作品素材合计超过发送上限（' + Math.ceil(bytes / 1024) + ' KiB / 可用 ' + Math.floor(limit / 1024) + ' KiB），请先缩减故事资料或改用更短素材；未扣调用额度。';
  }
  return '';
}

// 已导入正文的事实/交接提取状态：发布后必须全部成功且无必需交接待核对，才能从第 K+1 章续写。
export function importedHandoffPending(book) {
  if (!book?.production?.plan || !hasImportedChapters(book)) return [];
  const rows = book.production.plan.handoffs ?? buildPlannedHandoffs(book, book.production.plan);
  return book.chapters.filter((chapter) => chapter.imported?.locked === true && (
    chapter.confirmedHandoff?.revision !== chapter.version || !Array.isArray(chapter.confirmedHandoff.rows) ||
    rows.filter((row) => row.chapterId === chapter.id).some((row) => !chapter.confirmedHandoff.rows.some((got) => got.key === row.key))
  ));
}
export function importedHandoffIssues(book) {
  if (!book?.production?.plan || !hasImportedChapters(book)) return [];
  const rows = book.production.plan.handoffs ?? buildPlannedHandoffs(book, book.production.plan);
  const issues = [];
  for (const chapter of book.chapters) {
    if (chapter.imported?.locked !== true || chapter.confirmedHandoff?.revision !== chapter.version) continue;
    for (const row of rows.filter((item) => item.chapterId === chapter.id && item.hard)) {
      const got = chapter.confirmedHandoff.rows.find((item) => item.key === row.key);
      if (!got || got.status !== 'same') issues.push({ chapterId: chapter.id, key: row.key, category: row.category, status: got?.status ?? 'unknown' });
    }
  }
  return issues;
}
export const importedHandoffReady = (book) => !hasImportedChapters(book) || (importedHandoffPending(book).length === 0 && importedHandoffIssues(book).length === 0);
const filled = v => typeof v === 'string' && !!v.trim();
const list = v => Array.isArray(v) ? v : [];
// shortcut: 报错只用前 40 个字符定位条目，完整文本仍在回包里。
const rowLabel = (i, kind, title) => '第 ' + (i + 1) + ' ' + kind + (filled(title) && !hasInternalId(title) ? '「' + title.trim().replace(/\s+/gu, ' ').slice(0, 40) + (title.trim().length > 40 ? '…' : '') + '」' : '');
const fieldIssue = (label, field, rule) => label + '的' + rule + '（字段：' + field + '）。';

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
  const prefix = rowLabel(batch.start / segmentSize, '段', result?.[0]?.title);
  if (!Array.isArray(result) || result.length !== 1 || !objectRow(result[0])) return [prefix + '：result 必须是仅含一个按剧情分段对象的数组。'];
  const [row] = result, scope = segmentScope(book, batch), p = book.production.pendingPlan;
  const errors = formalCopyErrors({ segments: result });
  const check = (ok, field, rule, expected) => {
    if (!ok) errors.push(fieldIssue(prefix, field, rule + (includeIds && expected !== undefined ? '；应使用 ' + JSON.stringify(expected) : '')));
  };
  check(filled(row.id) && !list(p.segmentDraft).some(s => s.id === row.id), 'id', '段 ID 缺失或重复，请换用唯一段 ID');
  check(row.firstChapterId === scope.chapters[0], 'firstChapterId', '首章须为第 ' + (batch.start + 1) + ' 章', scope.chapters[0]);
  check(row.lastChapterId === scope.chapters.at(-1), 'lastChapterId', '末章须为第 ' + batch.end + ' 章', scope.chapters.at(-1));
  for (const field of ['title','goal','turn','entryState','exitState','readerExpectation']) check(filled(row[field]), field, '须填写具体文本');
  if (scope.previousExitState !== undefined) check(row.entryState === scope.previousExitState, 'entryState', '须逐字承接 previousExitState');
  for (const [key, field] of [['setupIds','setupId'], ['payoffIds','payoffId']]) {
    const expected = scope.threads.filter(t => t[field]).map(t => t.id);
    check(Array.isArray(row[key]) && JSON.stringify([...row[key]].sort()) === JSON.stringify([...expected].sort()), key, '须准确列出本段相应的伏笔 ID', expected);
  }
  if (list(p.volumes).length) check(Boolean(scope.volume) && row.volumeId === scope.volume?.id, 'volumeId', '须使用覆盖本段的卷 ID', scope.volume?.id);
  for (const [key, name] of [['quarter','1/4'], ['midpoint','中点'], ['threeQuarter','3/4'], ['climax','高潮']]) {
    const atEnd = key === 'climax' && scope.volumeFinal;
    check(atEnd ? row.beats?.[key] === scope.chapters.at(-1) : scope.chapters.includes(row.beats?.[key]), 'beats.' + key,
      atEnd ? '高潮落点须在卷末章' : name + '落点不在本段章节内', atEnd ? scope.chapters.at(-1) : undefined);
  }
  for (const key of ['openNow','holdNow']) check(Array.isArray(row[key]) && row[key].every(filled), key, '须为非空文本条目组成的数组（允许空数组）');
  check(list(row.arc).length > 0, 'arc', '须为非空数组');
  list(row.arc).forEach((item, i) => {
    const field = 'arc[' + i + '].';
    check(scope.chapters.includes(item?.chapterId), field + 'chapterId', '第 ' + (i + 1) + ' 个情绪弧线落点不在本段章节内');
    check(arcTensions.includes(item?.tension), field + 'tension', '须使用闭集张力');
    check(arcEmotions.includes(item?.emotion), field + 'emotion', '须使用闭集情绪');
    check(Number.isSafeInteger(item?.intensity) && item.intensity >= 1 && item.intensity <= 10, field + 'intensity', '须为 1–10 的整数');
  });
  return errors;
}

export function inspectFormalReply(book, batch, text) {
  const parsed = parseReplyJson(text, { allowArray: false });
  if (!parsed.value) {
    if (!(parsed.error instanceof SyntaxError)) throw parsed.error;
    const detail = parsed.detail;
    const location = parsed.at === '位置未知' ? '' : '：' + parsed.at;
    return { failure: 'syntax', failureCode: 'syntax', detail,
      authorDetail: detail,
      errors: ['上一个回包不是合法 JSON' + location + '有语法错误（' + parsed.reason + '），请完整重发当前批次，不要只补片段。'] };
  }
  const envelope = parsed.value;
  const result = normalizeFormalResult(book, batch, objectRow(envelope) ? envelope.result : undefined);
  let semantic = false;
  const markSemantic = () => { semantic = true; };
  const validate = includeIds => batch.kind === 'segments' ? validateSegmentRequest(book, batch, result, includeIds) : validateBatch(book, batch.kind, result, includeIds, markSemantic);
  const errors = validate(true);
  if (!errors.length) return { result, errors };
  const safe = validate(false);
  return { failureCode: semantic ? 'semantic' : 'structure', failure: 'fields', detail: safe.join(' '), errors,
    authorDetail: ['world','timeline','segments'].includes(batch.kind) ? safe[0].replace(/（字段：[^）]+）(?=。$)/u, '') : undefined };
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
    if (result.length !== batch.end - batch.start) return ['请按 chapters 原序返回恰好 ' + (batch.end - batch.start) + ' 条每章写作安排。'];
    candidate.outlines = [...list(p.outlines), ...result];
    result.forEach((row, i) => {
      const at = batch.start + i, prefix = '第 ' + (at + 1) + ' 章';
      if (row?.id !== ids[at] && typeof row?.id === 'string' && row.id) markSemantic?.();
      if (row?.id !== ids[at]) errors.add(prefix + '：id 请逐字复制 chapters 中对应的章节 ID。');
      if (row?.day !== at + 1) errors.add(prefix + '：day 请设为 ' + (at + 1) + '（start + 批内索引 + 1）。');
      outlineInformation(row, prefix, errors);
    });
  }
  if (kind === 'volumes' && (result.at(-1)?.lastChapterId !== ids.at(-1) || result.some(v => v?.lastChapterId !== ids.at(-1) && (ids.indexOf(v?.lastChapterId) + 1) % 20 !== 0))) errors.add('请按每 20 章的段边界切卷（末卷可止于全书末章），并覆盖至全书末章。');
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
    list(p.world?.relations).forEach((r, i) => {
      const label = rowLabel(i, '条人物关系', r?.label);
      const issue = (ok, field, rule) => fail(ok, fieldIssue(label, field, rule));
      issue(people.has(r?.from), 'from', '起点不是本书人物');
      issue(people.has(r?.to), 'to', '终点不是本书人物');
      if (people.has(r?.from) && people.has(r?.to)) issue(r.from !== r.to, 'from/to', '起点和终点必须是不同人物');
      issue(filled(r?.id), 'id', '关系标识不能为空');
      issue(filled(r?.label), 'label', '关系名称不能为空');
    });
  }
  if (check('timeline')) {
    const events = list(p.timeline?.events);
    fail(events.length, '时间线至少需要一条事件（events）。');
    events.forEach((e, i) => {
      const at = index(e?.chapterId), day = e?.day, previous = events[i - 1];
      const label = rowLabel(i, '条时间线事件', e?.event);
      const issue = (ok, field, rule) => fail(ok, fieldIssue(label, field, rule));
      issue(at >= 0, 'chapterId', '章节不在本书章序内');
      const validDay = Number.isSafeInteger(day) && day >= 1;
      issue(validDay, 'events.day', '日序必须是正整数');
      if (at >= 0 && validDay && kind === 'timeline') issue(day === at + 1, 'events.day', '日序须等于对应章序 ' + (at + 1));
      if (i && at >= 0) issue(at >= index(previous?.chapterId), 'chapterId', '章节不得早于上一条事件');
      if (i && validDay) issue(day >= previous?.day, 'events.day', '日序不得早于上一条事件');
      if (at >= 0 && rows[at]) issue(rows[at].day === day, 'events.day', '日序须与对应每章写作安排一致');
      issue(filled(e?.event), 'event', '事件描述不能为空');
      const subjects = list(e?.subjectIds);
      issue(subjects.length, 'subjectIds', '人物列表至少需要一位本书人物');
      subjects.forEach((id, j) => issue(people.has(id), 'subjectIds[' + j + ']', '第 ' + (j + 1) + ' 个人物引用不在本书人物表内'));
    });
    fail(threads.length, '至少需要一条伏笔（threads）。');
    const seen = new Set();
    threads.forEach((t, i) => {
      const setup = index(t?.setupId), payoff = index(t?.payoffId);
      const label = rowLabel(i, '条伏笔', t?.title);
      const issue = (ok, field, rule) => fail(ok, fieldIssue(label, field, rule));
      issue(filled(t?.id), 'id', '伏笔标识不能为空');
      issue(!seen.has(t?.id), 'id', '伏笔标识必须唯一，不能与前面的伏笔重复');
      seen.add(t?.id);
      for (const [field, name] of [['title','标题'], ['clue','线索'], ['secret','真相']]) issue(filled(t?.[field]), field, name + '不能为空');
      issue(setup >= 0, 'setupId', '埋设章节不在本书章序内');
      issue(t?.closureIntent === 'close' || t?.closureIntent === 'carry', 'closureIntent', '收束方式必须是本书回收（close）或留待续篇（carry）');
      if (t?.closureIntent === 'close') issue(payoff >= 0, 'payoffId', filled(t.payoffId) ? '回收章节不在本书章序内' : '收束方式为本书回收，必须填写有效回收章节');
      if (t?.closureIntent === 'carry') issue(t.payoffId === '', 'payoffId', '收束方式为留待续篇，回收章节必须留空');
      if (setup >= 0 && payoff >= 0) issue(payoff >= setup, 'payoffId', '回收早于埋设，须改为埋设章或之后');
    });
  }
  const segments = list(p.segments), covered = new Map();
  segments.forEach((s, i) => {
    const first = index(s?.firstChapterId), last = index(s?.lastChapterId);
    const inRange = key => { const at = index(key); return at >= first && at <= last; };
    const label = rowLabel(i, '段', s?.title);
    const issue = (ok, field, rule) => fail(ok, fieldIssue(label, field, rule));
    if (check('segments')) {
      issue(first >= 0, 'firstChapterId', '首章不在本书章序内');
      issue(last >= 0, 'lastChapterId', '末章不在本书章序内');
      if (first >= 0 && last >= 0) {
        issue(last >= first, 'lastChapterId', '末章不得早于首章');
        issue(last - first < 20, 'firstChapterId/lastChapterId', '范围不得超过连续 20 章');
      }
      for (const [field, name] of [['id','段标识'], ['title','标题'], ['goal','目标'], ['turn','转折'], ['entryState','入段状态'], ['exitState','出段状态']]) issue(filled(s?.[field]), field, name + '不能为空');
      if (i) issue(s?.entryState === segments[i - 1]?.exitState, 'entryState', '入段状态须逐字承接上一段的出段状态');
      for (const [key, field, name] of [['setupIds','setupId','埋设'], ['payoffIds','payoffId','回收']]) {
        issue(Array.isArray(s?.[key]) && JSON.stringify([...s[key]].sort()) === JSON.stringify(threads.filter(t => inRange(t?.[field])).map(t => t.id).sort()), key, '伏笔列表须准确列齐本段' + name + '的伏笔');
      }
    }
    if (first >= 0 && last >= first) for (let j = first; j <= last; j++) {
      if (check('segments')) issue(!covered.has(j), 'firstChapterId/lastChapterId', '范围与其他按剧情分段重叠');
      covered.set(j, s?.id);
    }
  });
  if (check('segments') && p.kind !== 'append') fail(segments.length === Math.ceil(ids.length / 20) && covered.size === ids.length && [...covered.keys()].every((_, i) => covered.has(i)), '按剧情分段数量与目标章数不符：每段应覆盖连续 20 章（末段最多 20 章），覆盖全书。');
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
      const label = rowLabel(i, '段', s?.title);
      const issue = (ok, field, rule) => fail(ok, fieldIssue(label, field, rule));
      issue(Boolean(volume), 'volumeId', '归属卷不存在');
      if (volume) {
        const owner = rowLabel(at, '卷', volume.title);
        issue(first >= index(volume.firstChapterId), 'firstChapterId', '首章越出' + owner + '，不得早于卷首');
        issue(last <= index(volume.lastChapterId), 'lastChapterId', '末章越出' + owner + '，不得晚于卷末');
      }
      const inRange = id => index(id) >= first && index(id) <= last;
      for (const [key, name] of [['quarter','1/4'], ['midpoint','中点'], ['threeQuarter','3/4'], ['climax','高潮']]) issue(inRange(s?.beats?.[key]), 'beats.' + key, name + '落点不在本段章节内');
      issue(filled(s?.readerExpectation), 'readerExpectation', '读者期待不能为空');
      for (const [key, name] of [['openNow','本段揭晓'], ['holdNow','本段保留']]) issue(Array.isArray(s?.[key]) && s[key].every(filled), key, name + '列表须由非空文本组成（允许空列表）');
      const arc = list(s?.arc);
      issue(arc.length, 'arc', '情绪弧线至少需要一个落点');
      arc.forEach((row, j) => {
        const field = 'arc[' + j + '].', point = '第 ' + (j + 1) + ' 个情绪弧线落点的';
        issue(inRange(row?.chapterId), field + 'chapterId', point + '章节不在本段内');
        issue(arcTensions.includes(row?.tension), field + 'tension', point + '张力不在允许范围内');
        issue(arcEmotions.includes(row?.emotion), field + 'emotion', point + '情绪不在允许范围内');
        issue(Number.isSafeInteger(row?.intensity) && row.intensity >= 1 && row.intensity <= 10, field + 'intensity', point + '强度须为 1–10 的整数');
      });
    });
    if (check('segments')) volumes.forEach((v, i) => {
      const own = segments.filter(s => s?.volumeId === v?.id), label = rowLabel(i, '卷', v?.title);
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
    fail(Number.isSafeInteger(c?.day) && c.day >= 1 && (!i || c.day >= rows[i-1]?.day), '每章写作安排时间冲突：请以正整数 day 按章递增或持平。');
    fail(['title','beat','writingBrief','mustDeliver','hold'].every(k => filled(c?.[k])), '每章写作安排缺项：请补齐 title、beat、writingBrief、mustDeliver、hold。');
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
    const shared = { beat, povId, referenceIds, writingBrief, ...(segmentId ? { segmentId } : {}), planVersion, planMeta: { relativeTime: day, placeId, threadIds, mustDeliver, hold, actions } };
    // 导入章永远保留作者正文、版本、历史、原章名与作者状态，只补齐计划所需字段。
    if (chapter.imported?.locked === true) Object.assign(chapter, shared);
    else Object.assign(chapter, { title, ...shared });
  });
  p.pendingPlan = null;
  delete p.preparation;
  p.phase = 'ready';
}
export const formalCanDraft = book => !isFormal(book) || (['ready','writing'].includes(book.production.phase) && book.production.plan?.planVersion === book.production.planVersion);

import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { id, makeChapter } from '../chapters/chapter-model.js';
import { formalCopyErrors, hasInternalId } from './formal-copy.js';
import { buildPlannedHandoffs, handoffDefinition, refreshWritingChecks } from './formal-writing.js';
import { libraryEdits, withLibraryEdits } from '../story-library/formal-library.js';
import { parseReplyJson } from '../model-access/reply-json.js';
import { buildMigrationBrief, formalBasisSuffix, isMigrationProject, normalizeMappingDraft, normalizeSettings } from '../book-migration/migration-model.mjs';
import { FORMAL_IMPORT_HISTORY_BYTES, materialFingerprint, materialKindLabel, resolveMaterialUsage, utf8Bytes } from './material.js';
import { MODEL_INPUT_LIMIT, MODEL_INPUT_RESERVE, formalContinuationSummary, hasImportedChapters, withFormalMaterial } from './material-context.js';
import { fingerprint } from '../review/core/ids.mjs';
import { factStatus } from '../story-library/continuity.js';
import { referencesFingerprint } from './references.js';
import { markManualProvenance } from './prep-provenance.js';
export { hasImportedChapters };

export const formalModes = Object.freeze({ formal20: 20, formal60: 60, formal80: 80, migrationSource: 0 });
export const formalPreparationKinds = Object.freeze(['story', 'world', 'timeline', 'volumes', 'segments', 'outlines']);
// 卷级词汇与段级情绪弧线共用：校验与桩都从这里取，不各写一份。
export const volumeFunctions = Object.freeze(['开篇', '发展', '高潮', '收尾']);
export const arcTensions = Object.freeze(['爆发', '推进', '修炼', '感情或关系戏', '日常', '过渡']);
export const arcEmotions = Object.freeze(['爽', '紧', '虐', '甜', '燃']);
export function isFormal(book) { return Object.hasOwn(formalModes, book?.production?.mode) && (book.production.mode !== 'migrationSource' || isMigrationProject(book)); }
export function formalCount(book) { return book?.production?.targetCount ?? formalModes[book?.production?.mode] ?? 0; }
export const preparationLockMessage = 'AI 正在生成或改写，本批结束后即可编辑筹备内容。';
// 统一筹备编辑锁：该作品任一 AI 任务正在运行就锁定；暂停/失败/已暂停批次不锁。
export function preparationEditLocked(book, runtime = false) {
  const busy = typeof runtime === 'boolean' ? runtime : Boolean(runtime?.busy);
  if (busy) return true;
  const p = book?.production;
  if (!p) return false;
  if (p.writingBatch?.state === 'running' || p.preparation?.state === 'running' || p.importedHandoff?.state === 'running' || p.append?.running === true) return true;
  if (book.migration?.analysis?.state === 'running' || book.migration?.mappingRunning === true) return true;
  return false;
}

export function formalProject(details, mode = 'formal60') {
  const targetCount = formalModes[mode];
  if (!Object.hasOwn(formalModes, mode) || mode === 'migrationSource') throw new Error('正式档必须选择 20、60 或 80 章。');
  const chapters = Array.from({ length: targetCount }, (_, index) => ({ ...makeChapter('第 ' + (index + 1) + ' 章'), goal: details.defaultGoal ?? 2500 }));
  return { ...details, id: id(), chapters, entries: [], relations: [], threads: [], production: { mode, targetCount, defaultGoal: details.defaultGoal ?? 2500, phase: 'setup', planVersion: 0, sessionState: 'idle', usedCalls: 0, pendingPlan: null, plan: null } };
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
    const longBody = summary.bytes > FORMAL_IMPORT_HISTORY_BYTES;
    if (context === 'writing') {
      return longBody
        ? base + '已导入的前 ' + summary.count + ' 章已有正文（共 ' + summary.bytes + ' 字节，长正文续写模式）作为前情：计划应用后已逐章/分块完整重读并确认事实与交接，写作时仅带入相关前章章尾、计划交接与确认事实；不含旧稿、其他作品或密钥。'
        : base + '已导入的前 ' + summary.count + ' 章已有正文作为前情（仅带入相关前章章尾、计划交接与确认事实）；不含旧稿、其他作品或密钥。';
    }
    return longBody
      ? base + '本作新建作品时已导入前 ' + summary.count + ' 章已有正文（共 ' + summary.bytes + ' 字节，超过 64 KiB，采用长正文续写模式）：故事主线、人物与世界设定、事件与伏笔，以及覆盖其范围的按剧情分段和每章写作安排会收到按批次预算选出的带出处节选或临时摘要，不是全文，每次发送都带 continuation 覆盖说明；计划应用后会逐章（长章分块）完整重读已导入正文再续写；其余 ' + Math.max(0, summary.total - summary.count) + ' 章为后续规划；不含未导入原稿的摘要片段、其他作品或密钥。'
      : base + '本作新建作品时已导入前 ' + summary.count + ' 章已有正文：故事主线、人物与世界设定、事件与伏笔，以及覆盖其范围的按剧情分段和每章写作安排会收到这些章节的当前完整正文（共 ' + summary.bytes + ' 字节，不截断）；其余 ' + Math.max(0, summary.total - summary.count) + ' 章为后续规划；不含未导入原稿的摘要片段、其他作品或密钥。';
  }
  const extra = context === 'writing'
    ? '对应章节的原文片段（最多约 6 KiB，经未揭晓伏笔过滤；无可靠对应片段时不附）'
    : '作者摘要与相关原文片段（按批次限额节选，不是整份原文；本批覆盖范围见确认提示）';
  return baseSendingScope + ' 另含作者自备' + materialKindLabel(book.material.kind) + '的' + extra + '。';
}
const outlineBatchSize = 5;
const segmentSize = 20;
// 批次序列只在这里定义：nextFormalBatch 与准备批次估算同源，提示不会与实际批次脱节。
function batchAfter(count, p) {
  if (!count || count <= 0) return null;
  for (const kind of formalPreparationKinds.slice(0, 5)) {
    // 卷是可选的上一层：旧候选已经出过段就不再回头补卷，避免把老作品拦在计划应用前。
    if (kind === 'volumes' && p?.segments) continue;
    // 半成品分区（如提案只写入部分字段）不算完成，避免整组生成被跳过。
    if (p?.partial?.[kind]) return { kind };
    if (!p?.[kind]) return { kind };
  }
  const start = p.outlines?.length ?? 0;
  return start < count ? { kind: 'outlines', start, end: Math.min(start + outlineBatchSize, count) } : null;
}
export function nextFormalBatch(book) {
  const p = book.production;
  if (p.plan && !p.pendingPlan && ['ready', 'writing'].includes(p.phase) && p.plan.planVersion === p.planVersion) return null;
  return batchAfter(formalCount(book), p.pendingPlan);
}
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
  if (pending.partial?.[batch.kind]) return false;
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
  const extra = [...suffix, ...(book.material ? [{ material: materialFingerprint(book.material) }] : []), ...(referencesFingerprint(book) ? [{ references: referencesFingerprint(book) }] : [])];
  return JSON.stringify(extra.length ? [...base, ...extra] : base);
}
export function formalInput(book, batch) {
  const p = book.production.pendingPlan ?? {};
  const plan = book.production.plan;
  // 重新生成时未生成的分区沿用已应用计划的旧内容作为上游依据；新生成分区进入工作内容后优先使用新内容。
  const source = key => p[key] ?? plan?.[key];
  const chapters = book.chapters.map(c => c.id);
  const { kind, start, end } = batch;
  const edits = libraryEdits(book);
  const migrationBrief = buildMigrationBrief(book, batch);
  if (kind === 'segments' && start !== undefined) {
    const scope = segmentScope(book, batch);
    const base = { kind, start, end, title: book.title, genre: book.genre, intent: book.premise, goal: book.production.defaultGoal,
      ...scope, ...(edits && { world: withLibraryEdits(source('world'), edits), worldIncludesLibraryEdits: true }), ...(migrationBrief && { migrationBrief }), chapterNames: Object.fromEntries(book.chapters.slice(start, end).map(c => [c.id, c.title])), errors: book.production.attempt?.errors };
    return withFormalMaterial(base, book, batch);
  }
  const base = { kind, title: book.title, genre: book.genre, intent: book.premise, goal: book.production.defaultGoal, count: formalCount(book), start, end, ...(migrationBrief && { migrationBrief }),
    chapters: kind === 'outlines' ? chapters.slice(start, end) : chapters, allChapters: chapters,
    chapterNames: Object.fromEntries(book.chapters.map(c => [c.id, c.title])),
    story: source('story'), world: withLibraryEdits(kind !== 'world' ? source('world') : undefined, edits), timeline: ['volumes','segments','outlines'].includes(kind) ? source('timeline') : undefined,
    ...(edits && { worldIncludesLibraryEdits: true }),
    volumes: ['segments','outlines'].includes(kind) ? source('volumes') : undefined, segments: kind === 'outlines' ? source('segments') : undefined,
    allowedIds: kind === 'outlines' ? outlineIds({ world: source('world'), segments: source('segments'), timeline: source('timeline') }) : undefined,
    previousOutlines: kind === 'outlines' ? source('outlines')?.slice(Math.max(0, start - outlineBatchSize), start) ?? [] : undefined,
    manualOutlines: kind === 'outlines' && book.production.pendingPlan?.outlineEdits ? book.production.pendingPlan.outlineEdits : undefined,
    errors: book.production.attempt?.errors };
  return withFormalMaterial(base, book, batch);
}
// 含素材的正式筹备在计入调用次数前预检请求大小；无素材作品保持原路径。
export function formalInputProblem(book, batch) {
  if (!book?.material) return '';
  let input;
  try { input = formalInput(book, batch); } catch (error) { return error?.message || '准备输入无法构造，请检查资料。'; }
  const bytes = utf8Bytes(JSON.stringify(input));
  const limit = MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE;
  if (bytes > limit) {
    if (resolveMaterialUsage(book.material, true) === 'continuation' && hasImportedChapters(book)) {
      const summary = formalContinuationSummary(book);
      return '已导入前 ' + summary.count + ' 章完整正文与本批基础资料合计超过发送上限（' + Math.ceil(bytes / 1024) + ' KiB / 可用 ' + Math.floor(limit / 1024) + ' KiB），不会截断历史；请先缩减已导入正文或故事资料；未计入调用次数。';
    }
    return '本批基础内容与作品素材合计超过发送上限（' + Math.ceil(bytes / 1024) + ' KiB / 可用 ' + Math.floor(limit / 1024) + ' KiB），请先缩减故事资料或改用更短素材；未计入调用次数。';
  }
  return '';
}

// 已导入正文的事实/交接提取状态：计划应用后必须全部成功且无必需交接待核对，才能从第 K+1 章续写。
export function importedHandoffPending(book) {
  if (!book?.production?.plan || !hasImportedChapters(book)) return [];
  const rows = book.production.plan.handoffs ?? buildPlannedHandoffs(book, book.production.plan);
  return book.chapters.filter((chapter) => chapter.imported?.locked === true && (
    chapter.confirmedHandoff?.revision !== chapter.version || chapter.confirmedHandoff?.definition !== handoffDefinition(book, chapter) || !Array.isArray(chapter.confirmedHandoff.rows) ||
    rows.filter((row) => row.chapterId === chapter.id).some((row) => !chapter.confirmedHandoff.rows.some((got) => got.key === row.key))
  ));
}
export function importedHandoffIssues(book) {
  if (!book?.production?.plan || !hasImportedChapters(book)) return [];
  const rows = book.production.plan.handoffs ?? buildPlannedHandoffs(book, book.production.plan);
  const issues = [];
  for (const chapter of book.chapters) {
    if (chapter.imported?.locked !== true || chapter.confirmedHandoff?.revision !== chapter.version || chapter.confirmedHandoff?.definition !== handoffDefinition(book, chapter)) continue;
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
  const p = book.production.pendingPlan ?? {}, plan = book.production.plan;
  const source = key => p[key] ?? plan?.[key];
  const chapters = book.chapters.slice(start, end).map(c => c.id);
  const chapterAt = id => book.chapters.findIndex(c => c.id === id);
  const volume = list(source('volumes')).find(v => chapterAt(v.firstChapterId) <= start && chapterAt(v.lastChapterId) >= end - 1);
  const { firstChapterId, lastChapterId, ...volumeContext } = volume ?? {};
  return { chapters, volume: volume && volumeContext, volumeFinal: volume?.lastChapterId === chapters.at(-1),
    previousExitState: p.segmentDraft?.at(-1)?.exitState,
    threads: list(source('timeline')?.threads).filter(t => chapters.includes(t.setupId) || chapters.includes(t.payoffId)).map(t => ({ ...t,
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
  const check = key => !kind || (Array.isArray(kind) ? kind.includes(key) : key === kind);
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
  // 卷是可选的上一层：老作品没有 volumes 就整段跳过，读写、校验与应用照旧。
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

export function preparationPresent(work, kind) {
  if (!work) return false;
  if (kind === 'volumes') return Array.isArray(work.volumes) && work.volumes.length > 0;
  if (kind === 'segments') return Array.isArray(work.segments) && work.segments.length > 0;
  if (kind === 'outlines') return Array.isArray(work.outlines) && work.outlines.length > 0;
  return Boolean(work[kind] && typeof work[kind] === 'object');
}
export function preparationComplete(book, p = book.production?.pendingPlan) {
  if (!p) return false;
  return ['story', 'world', 'timeline'].every(kind => p[kind] && typeof p[kind] === 'object')
    && Array.isArray(p.volumes) && p.volumes.length > 0
    && Array.isArray(p.segments) && p.segments.length === Math.ceil(book.chapters.length / 20)
    && Array.isArray(p.outlines) && p.outlines.length === book.chapters.length;
}
function preparationContentErrors(work, kinds, outlineStart = 0) {
  const errors = new Set(), present = new Set(kinds);
  if (present.has('story')) for (const key of ['proposition', 'conflict', 'stakes', 'opening', 'turningPoint', 'climax', 'ending']) {
    if (!filled(work.story?.[key]) || !information(work.story?.[key], key === 'proposition' ? 2 : 6)) errors.add('story.' + key + '：请写明具体命题或行动与结果，不要用占位符。');
  }
  if (present.has('world')) list(work.world?.entries).forEach((entry, i) => {
    if (!information(entry?.description, 8)) errors.add('entries[' + i + '].description：请写至少 8 个字母或数字，具体说明人物目标或世界规则。');
  });
  if (present.has('outlines')) list(work.outlines).forEach((row, i) => { if (i >= outlineStart) outlineInformation(row, '第 ' + (i + 1) + ' 章', errors); });
  return errors;
}
export function validatePreparationWork(book, work, { complete = false } = {}) {
  const errors = new Set();
  if (!work) return ['尚未生成候选准备包。'];
  if (blockPlaceholder(placeholderPlan(work))) return [placeholderNotice + '；候选依据已变化，请重建候选。'];
  const p = book.production, present = formalPreparationKinds.filter(kind => preparationPresent(work, kind));
  const ids = book.chapters.map(c => c.id), rows = list(work.outlines);
  if (complete) {
    if (!preparationComplete(book, work)) errors.add('六类筹备内容尚未齐备。');
    if (!(work.basePlanVersion === p.planVersion && work.basis === formalBasis(book))) errors.add('候选依据已变化，请重新生成后再应用。');
    if (!(ids.length === formalCount(book) && rows.length === ids.length && rows.every((c, i) => c?.id === ids[i]))) errors.add('目标章数与一章一纲不匹配。');
  } else if (!present.length) errors.add('尚未生成可编辑的筹备内容。');
  for (const e of formalCopyErrors(work)) errors.add(e);
  for (const e of preparationContentErrors(work, complete ? formalPreparationKinds : present)) errors.add(e);
  validatePlanStructure(book, work, ids, errors, complete ? undefined : present, 0, true);
  return [...errors];
}
// 手写筹备只校验作者填写的字段与引用；AI 批次仍走 validateBatch / validatePreparationWork 的严格校验。
export function validateManualPreparationWork(book, work) {
  const errors = new Set();
  if (!work) return ['尚未生成候选准备包。'];
  if (blockPlaceholder(placeholderPlan(work))) return [placeholderNotice + '；候选依据已变化，请重建候选。'];
  for (const e of formalCopyErrors(work)) errors.add(e);
  const chapters = book.chapters.map(c => c.id);
  const entries = list(work.world?.entries);
  const people = new Set(entries.filter(e => e?.group === '人物').map(e => e?.id));
  const places = new Set(entries.filter(e => e?.group === '世界观').map(e => e?.id));
  if (work.story) for (const key of ['proposition', 'conflict', 'stakes', 'opening', 'turningPoint', 'climax', 'ending']) {
    if (!filled(work.story[key])) errors.add('story.' + key + '：请写明具体命题或行动与结果。');
  }
  if (work.world) {
    const seen = new Set();
    entries.forEach((e, i) => {
      const label = '第 ' + (i + 1) + ' 个设定';
      if (!filled(e?.id)) errors.add(label + '缺少 ID。');
      else if (seen.has(e.id)) errors.add(label + '的 ID 重复。');
      seen.add(e?.id);
      if (!filled(e?.name)) errors.add(label + '的名称不能为空。');
    });
    list(work.world.relations).forEach((r, i) => {
      const label = '第 ' + (i + 1) + ' 条人物关系';
      if (!filled(r?.label)) errors.add(label + '的名称不能为空。');
      if (!people.has(r?.from)) errors.add(label + '的起点缺少有效角色（引用越界）。');
      if (!people.has(r?.to)) errors.add(label + '的终点缺少有效角色（引用越界）。');
      if (r?.from && r.from === r.to) errors.add(label + '的起点和终点不能相同。');
    });
  }
  if (work.timeline) {
    list(work.timeline.events).forEach((e, i) => { if (!filled(e?.event)) errors.add('第 ' + (i + 1) + ' 条时间线事件的描述不能为空。'); });
    const threadSeen = new Set();
    list(work.timeline.threads).forEach((t, i) => {
      const label = '第 ' + (i + 1) + ' 条伏笔';
      if (!filled(t?.id)) errors.add(label + '缺少 ID。');
      else if (threadSeen.has(t.id)) errors.add(label + '的 ID 重复。');
      threadSeen.add(t?.id);
      if (!filled(t?.title)) errors.add(label + '的标题不能为空。');
      if (t?.setupId && !chapters.includes(t.setupId)) errors.add(label + '的埋设章节不在本书章序内。');
      if (t?.payoffId && !chapters.includes(t.payoffId)) errors.add(label + '的回收章节不在本书章序内。');
      if (t?.closureIntent && !['close', 'carry'].includes(t.closureIntent)) errors.add(label + '的收束方式无效。');
    });
  }
  const checkOutline = (row, label) => {
    if (!filled(row?.id) || !chapters.includes(row.id)) errors.add(label + '的章节不在本书章序内。');
    if (!filled(row?.title)) errors.add(label + '的标题不能为空。');
    if (row?.povId && !people.has(row.povId)) errors.add(label + '的主视角缺少有效角色（引用越界）。');
    if (row?.placeId && !places.has(row.placeId)) errors.add(label + '的发生地点引用越界。');
    for (const key of ['referenceIds', 'threadIds']) if (row?.[key] !== undefined) {
      if (!Array.isArray(row[key])) errors.add(label + '的 ' + key + ' 必须是数组。');
      else {
        const allowed = key === 'referenceIds' ? new Set([...people, ...places]) : new Set(list(work.timeline?.threads).map(t => t?.id));
        for (const value of row[key]) if (!allowed.has(value)) errors.add(label + '的 ' + key + ' 引用越界。');
      }
    }
    list(row?.actions).forEach((a, i) => {
      if (!people.has(a?.actorId)) errors.add(label + '的人物行动[' + i + ']缺少有效角色（引用越界）。');
      if (!filled(a?.action)) errors.add(label + '的人物行动[' + i + ']缺少行动。');
    });
  };
  list(work.outlines).forEach((row, i) => checkOutline(row, '第 ' + (i + 1) + ' 章'));
  for (const [chapterId, row] of Object.entries(work.outlineEdits ?? {})) {
    const at = chapters.indexOf(chapterId);
    checkOutline({ ...row, id: chapterId }, at >= 0 ? '第 ' + (at + 1) + ' 章' : '本章');
  }
  return [...errors];
}

export function validateFormalPlan(book, p = book.production.pendingPlan) {
  if (!p) return ['尚未生成候选准备包。'];
  if (p.manual) {
    const errors = validateManualPreparationWork(book, p);
    if (!preparationComplete(book, p)) errors.push('六类筹备内容尚未齐备。');
    if (!(Array.isArray(p.outlines) && p.outlines.length === book.chapters.length && p.outlines.every((row, i) => row?.id === book.chapters[i].id))) errors.push('每章写作安排须覆盖全部章节。');
    return errors;
  }
  return validatePreparationWork(book, p, { complete: true });
}

// 伏笔投影按稳定 ID 合并：保留已有伏笔的实际回收章与作者改过的状态，不从计划重建重置。
export function mergePlanThreads(book, threads) {
  const existing = new Map((book.threads ?? []).map(thread => [thread.id, thread]));
  return threads.map(thread => {
    const old = existing.get(thread.id);
    return { ...thread, ...(old ? { actualId: old.actualId ?? '', status: old.status ?? '待埋设' } : { actualId: '', status: '待埋设' }) };
  });
}

// 已应用计划只核对结构；依据与版本已随应用冻结，续篇追加后不再重算。
export function validateReleasedPlan(book, p) {
  const errors = new Set();
  validatePlanStructure(book, p, book.chapters.slice(0, list(p.outlines).length).map(c => c.id), errors);
  return [...errors];
}

export function planUsesOldSettings(book) {
  const plan = book?.production?.plan, mapping = book?.migration?.confirmedMapping;
  if (!plan || !mapping?.confirmedAt) return false;
  return (plan.mappingVersion ?? 1) !== (mapping.mappingVersion ?? 1);
}
function preparationSignature(book, plan, index) {
  const position = id => book.chapters.findIndex(chapter => chapter.id === id);
  const outline = plan.outlines?.[index] ?? null;
  const chapterId = outline?.id ?? book.chapters[index]?.id;
  const segment = (plan.segments ?? []).find(row => position(row.firstChapterId) <= index && position(row.lastChapterId) >= index) ?? null;
  const volume = (plan.volumes ?? []).find(row => position(row.firstChapterId) <= index && position(row.lastChapterId) >= index) ?? null;
  const handoffs = plan.handoffs ?? buildPlannedHandoffs(book, plan);
  return JSON.stringify([plan.story, plan.world, plan.timeline, outline, segment, volume,
    handoffs.filter(row => row.consumerId === chapterId), handoffs.filter(row => row.chapterId === chapterId)]);
}
function firstChangedChapter(book, oldPlan, newPlan) {
  for (let i = 0; i < book.chapters.length; i++) if (preparationSignature(book, oldPlan, i) !== preparationSignature(book, newPlan, i)) return i;
  return book.chapters.length;
}

// 全量通过后自动应用：更新 plan、投影章节/资料/伏笔/交接并 planVersion++；不改已有正文/事实/角色状态/历史。
export function applyPreparation(book, { forceAll = false, validated = false } = {}) {
  const p = book.production, candidate = p.pendingPlan;
  if (!candidate) throw new Error('尚未生成候选准备包。');
  // 手写章节安排按章节 ID 叠加到本轮章纲；AI 只补其余字段，不覆盖作者写的部分。
  if (candidate.outlineEdits && Array.isArray(candidate.outlines)) {
    for (const row of candidate.outlines) if (row?.id && candidate.outlineEdits[row.id]) Object.assign(row, candidate.outlineEdits[row.id]);
  }
  if (!validated) {
    const errors = validateFormalPlan(book, candidate);
    if (errors.length) { const error = new Error(errors.join('；')); error.fieldErrors = errors; throw error; }
  }
  const oldPlan = p.plan, oldVersion = p.planVersion, now = new Date().toISOString();
  const edits = libraryEdits(book);
  if (oldPlan) (p.previousPlans ??= []).push(oldPlan);
  const planVersion = ++p.planVersion;
  const plan = { ...candidate, planVersion, kind: 'initial', status: 'confirmed', confirmedAt: now };
  delete plan.basis; delete plan.manual; delete plan.outlineEdits;
  if (book.migration?.confirmedMapping?.confirmedAt) plan.mappingVersion = book.migration.confirmedMapping.mappingVersion ?? 1;
  plan.handoffs = buildPlannedHandoffs(book, plan);
  const changedFrom = forceAll || !oldPlan ? 0 : firstChangedChapter(book, oldPlan, plan);
  const library = withLibraryEdits(candidate.world, edits);
  book.entries = structuredClone(library.entries);
  book.relations = structuredClone(library.relations);
  book.threads = mergePlanThreads(book, candidate.timeline.threads);
  const affected = [];
  book.chapters.forEach((chapter, i) => {
    const outline = plan.outlines[i];
    const { title, beat, povId, referenceIds, writingBrief, segmentId, day, placeId, threadIds, mustDeliver, hold, actions } = outline;
    const shared = { beat, povId, referenceIds, writingBrief, ...(segmentId ? { segmentId } : {}), planVersion, planMeta: { relativeTime: day, placeId, threadIds, mustDeliver, hold, actions } };
    // 导入章永远保留作者正文、版本、历史、原章名与作者状态，只补齐计划所需字段。
    if (chapter.imported?.locked === true) Object.assign(chapter, shared);
    else Object.assign(chapter, { title, ...shared });
    if (oldPlan && i >= changedFrom && chapter.imported?.locked !== true && (chapter.body?.trim() || chapter.state === '已完成')) {
      if (!chapter.preparationStale) chapter.preparationStale = { fromVersion: oldVersion, at: now, reason: '本章基于旧筹备，可重写或复核。' };
      affected.push(chapter.id);
    }
  });
  p.plan = plan;
  p.pendingPlan = null;
  delete p.preparation;
  if (!['ready', 'writing'].includes(p.phase)) p.phase = 'ready';
  // 旧计划版的暂停正文批次直接失效，恢复时需按新计划重新发起。
  if (p.writingBatch?.state === 'paused' && p.writingBatch.planVersion !== planVersion) {
    p.writingBatch.state = 'closed';
    p.writingBatch.parts = [];
    p.writingBatch.reason = '筹备内容已更新，原正文批次已失效，请重新发起生成。';
    for (const key of ['attempt', 'extraction', 'repair', 'chapterFingerprint', 'failureCode', 'authorDetail', 'conflict', 'transportHint', 'diagnostic']) delete p.writingBatch[key];
  }
  refreshWritingChecks(book);
  return { planVersion, affected };
}
export function autoApplyPreparation(book) {
  const work = book.production?.pendingPlan;
  if (!work || !preparationComplete(book, work)) return null;
  try { return applyPreparation(book); } catch { return null; }
}
export function releaseFormalPlan(book, fingerprint) {
  const p = book.production, candidate = p.pendingPlan;
  if (JSON.stringify(candidate) !== fingerprint) throw new Error('候选已变化，请重新检查。');
  return applyPreparation(book);
}

// ---------- 随时编辑筹备：统一保存与自动应用管线 ----------
const patchObject = (value, message) => { if (!value || typeof value !== 'object' || Array.isArray(value)) { const e = new Error(message); e.fieldErrors = [message]; throw e; } return value; };
const patchText = (value, label, { allowEmpty = false, max = 4000 } = {}) => {
  if (typeof value !== 'string') { const e = new Error(label + '须为文本。'); e.fieldErrors = [e.message]; throw e; }
  const text = value.trim();
  if (!allowEmpty && !text) { const e = new Error(label + '不能为空。'); e.fieldErrors = [e.message]; throw e; }
  if (text.length > max) { const e = new Error(label + '过长。'); e.fieldErrors = [e.message]; throw e; }
  return text;
};
const rejectKeys = (item, allowed, label) => { for (const key of Object.keys(item)) if (!allowed.includes(key)) { const e = new Error(label + '不支持修改「' + key + '」。'); e.fieldErrors = [e.message]; throw e; } };
function applyBookPatch(book, patch) {
  patchObject(patch, '作品信息修改格式无效。');
  rejectKeys(patch, ['title', 'genre', 'intro', 'guide', 'premise'], '作品信息');
  if (Object.hasOwn(patch, 'title')) book.title = patchText(patch.title, '书名', { max: 100 });
  if (Object.hasOwn(patch, 'genre')) book.genre = patchText(patch.genre, '题材', { max: 60 });
  if (Object.hasOwn(patch, 'premise')) book.premise = patchText(patch.premise, '故事主线与结局', { max: 4000 });
  if (Object.hasOwn(patch, 'intro')) book.intro = patchText(patch.intro, '内容简介', { allowEmpty: true, max: 20000 });
  if (Object.hasOwn(patch, 'guide')) book.guide = patchText(patch.guide, '全书写作指导', { allowEmpty: true, max: 20000 });
}
function applyMigrationPatch(book, patch) {
  patchObject(patch, '新书设定修改格式无效。');
  const m = book.migration, confirmed = m?.confirmedMapping;
  if (!m || !confirmed?.confirmedAt) { const e = new Error('请先在「参考旧书写新书」确认新书设定，再修改。'); e.fieldErrors = [e.message]; throw e; }
  const keys = ['idea', 'newGenre', 'premise', 'worldDirection', 'protagonist', 'characters', 'forbidden', 'strategy'];
  rejectKeys(patch, [...keys, 'reconstruction'], '新书设定');
  const settingsPatch = Object.fromEntries(keys.filter(key => Object.hasOwn(patch, key)).map(key => [key, patch[key]]));
  const merged = normalizeSettings({ ...Object.fromEntries(keys.map(key => [key, confirmed[key] ?? ''])), ...settingsPatch });
  if (!merged.newGenre.trim()) { const e = new Error('新题材不能为空。'); e.fieldErrors = [e.message]; throw e; }
  if (!merged.premise.trim()) { const e = new Error('新书的主线与结局不能为空。'); e.fieldErrors = [e.message]; throw e; }
  let reconstruction = confirmed.reconstruction ?? {};
  if (Object.hasOwn(patch, 'reconstruction')) {
    patchObject(patch.reconstruction, '新书设定重建内容格式无效。');
    reconstruction = normalizeMappingDraft({ ...reconstruction, ...patch.reconstruction });
  }
  m.confirmedMapping = { ...confirmed, ...merged, reconstruction, mappingVersion: (confirmed.mappingVersion ?? 1) + 1, confirmedAt: new Date().toISOString() };
  m.settingsSeed = merged;
  if (m.mapping) m.mapping = { ...m.mapping, settings: merged, draft: reconstruction };
}
function workForEdit(book) {
  const p = book.production;
  if (p.pendingPlan) return structuredClone(p.pendingPlan);
  if (p.plan) {
    const work = { id: id(), basePlanVersion: p.planVersion, basis: formalBasis(book), status: 'draft' };
    for (const kind of formalPreparationKinds) if (p.plan[kind] !== undefined) work[kind] = structuredClone(p.plan[kind]);
    return work;
  }
  return { id: id(), basePlanVersion: p.planVersion, basis: formalBasis(book), status: 'draft' };
}
function patchStory(work, patch) {
  patchObject(patch, '故事主线修改格式无效。');
  work.story ??= { proposition: '', conflict: '', stakes: '', opening: '', turningPoint: '', climax: '', ending: '', closed: true, looseEnds: [] };
  rejectKeys(patch, ['proposition', 'conflict', 'stakes', 'opening', 'turningPoint', 'climax', 'ending', 'looseEnds'], '故事主线');
  for (const key of ['proposition', 'conflict', 'stakes', 'opening', 'turningPoint', 'climax', 'ending']) {
    if (Object.hasOwn(patch, key)) work.story[key] = patchText(patch[key], '故事主线字段', { allowEmpty: true, max: 4000 });
  }
  if (Object.hasOwn(patch, 'looseEnds')) {
    if (!Array.isArray(patch.looseEnds)) { const e = new Error('留给续篇的悬念须为列表。'); e.fieldErrors = [e.message]; throw e; }
    work.story.looseEnds = patch.looseEnds.map((item, index) => {
      if (item && typeof item === 'object' && !Array.isArray(item) && item.intent !== undefined && item.intent !== 'carry') { const e = new Error('第 ' + (index + 1) + ' 条留给续篇的悬念须为 carry。'); e.fieldErrors = [e.message]; throw e; }
      const text = typeof item === 'string' ? item : item?.text;
      return { intent: 'carry', text: patchText(text, '第 ' + (index + 1) + ' 条留给续篇的悬念', { max: 1000 }) };
    });
  }
  work.story.closed = true;
}
function patchWorld(work, patch) {
  patchObject(patch, '人物与世界设定修改格式无效。');
  work.world ??= { entries: [], relations: [] };
  rejectKeys(patch, ['entries', 'relations'], '人物与世界设定');
  const entries = work.world.entries ??= [], relations = work.world.relations ??= [];
  if (patch.entries !== undefined) {
    if (!Array.isArray(patch.entries)) { const e = new Error('世界设定条目修改须为列表。'); e.fieldErrors = [e.message]; throw e; }
    for (const item of patch.entries) {
      patchObject(item, '世界设定条目修改格式无效。');
      let entry = entries.find(row => row.id === item.id);
      if (!entry) {
        if (item.create !== true) { const e = new Error('找不到要修改的世界设定条目。'); e.fieldErrors = [e.message]; throw e; }
        rejectKeys(item, ['id', 'group', 'name', 'label', 'description', 'character', 'create'], '世界设定条目');
        const group = patchText(item.group ?? '世界观', '设定分组', { max: 20 });
        entry = { id: 'entry-' + id(), group, name: patchText(item.name, '设定条目名称', { max: 80 }), label: patchText(item.label ?? '', '设定条目标签', { allowEmpty: true, max: 60 }), description: patchText(item.description ?? '', '设定条目描述', { allowEmpty: true, max: 2000 }) };
        if (group === '人物') entry.character = { anchor: '', voice: '', arc: '' };
        entries.push(entry);
        if (item.character !== undefined) {
          patchObject(item.character, '人物细节修改格式无效。');
          rejectKeys(item.character, ['anchor', 'voice', 'arc'], '人物细节');
          entry.character = {
            anchor: Object.hasOwn(item.character, 'anchor') ? patchText(item.character.anchor, '长期人设', { allowEmpty: true, max: 300 }) : '',
            voice: Object.hasOwn(item.character, 'voice') ? patchText(item.character.voice, '台词声线', { allowEmpty: true, max: 240 }) : '',
            arc: Object.hasOwn(item.character, 'arc') ? patchText(item.character.arc, '允许变化与触发条件', { allowEmpty: true, max: 300 }) : '',
          };
        }
        continue;
      }
      rejectKeys(item, ['id', 'name', 'label', 'description', 'character'], '世界设定条目');
      if (Object.hasOwn(item, 'name')) entry.name = patchText(item.name, '设定条目名称', { max: 80 });
      if (Object.hasOwn(item, 'label')) entry.label = patchText(item.label, '设定条目标签', { allowEmpty: true, max: 60 });
      if (Object.hasOwn(item, 'description')) entry.description = patchText(item.description, '设定条目描述', { max: 2000 });
      if (Object.hasOwn(item, 'character')) {
        patchObject(item.character, '人物细节修改格式无效。');
        rejectKeys(item.character, ['anchor', 'voice', 'arc'], '人物细节');
        const old = entry.character ?? {};
        entry.character = {
          anchor: Object.hasOwn(item.character, 'anchor') ? patchText(item.character.anchor, '长期人设', { allowEmpty: true, max: 300 }) : old.anchor ?? '',
          voice: Object.hasOwn(item.character, 'voice') ? patchText(item.character.voice, '台词声线', { allowEmpty: true, max: 240 }) : old.voice ?? '',
          arc: Object.hasOwn(item.character, 'arc') ? patchText(item.character.arc, '允许变化与触发条件', { allowEmpty: true, max: 300 }) : old.arc ?? '',
        };
      }
    }
  }
  if (patch.relations !== undefined) {
    if (!Array.isArray(patch.relations)) { const e = new Error('人物关系修改须为列表。'); e.fieldErrors = [e.message]; throw e; }
    for (const item of patch.relations) {
      patchObject(item, '人物关系修改格式无效。');
      const relation = relations.find(row => row.id === item.id);
      if (!relation) {
        if (item.create !== true) { const e = new Error('找不到要修改的人物关系。'); e.fieldErrors = [e.message]; throw e; }
        rejectKeys(item, ['id', 'from', 'to', 'label', 'description', 'create'], '人物关系');
        const from = patchText(item.from, '关系起点', { max: 80 }), to = patchText(item.to, '关系终点', { max: 80 });
        if (from === to) { const e = new Error('关系的两个端点不能相同。'); e.fieldErrors = [e.message]; throw e; }
        relations.push({ id: 'relation-' + id(), from, to, label: patchText(item.label, '关系名称', { max: 60 }), description: patchText(item.description ?? '', '关系详情', { allowEmpty: true, max: 2000 }) });
        continue;
      }
      rejectKeys(item, ['id', 'label', 'description'], '人物关系');
      if (Object.hasOwn(item, 'label')) relation.label = patchText(item.label, '关系名称', { max: 60 });
      if (Object.hasOwn(item, 'description')) relation.description = patchText(item.description, '关系详情', { allowEmpty: true, max: 2000 });
    }
  }
}
function patchTimeline(work, patch, book = null) {
  patchObject(patch, '事件与伏笔修改格式无效。');
  work.timeline ??= { events: [], threads: [] };
  rejectKeys(patch, ['events', 'threads'], '事件与伏笔');
  const events = work.timeline.events ??= [], threads = work.timeline.threads ??= [];
  if (patch.events !== undefined) {
    if (!Array.isArray(patch.events)) { const e = new Error('时间线事件修改须为列表。'); e.fieldErrors = [e.message]; throw e; }
    for (const item of patch.events) {
      patchObject(item, '时间线事件修改格式无效。');
      rejectKeys(item, ['index', 'chapterId', 'event', 'subjectIds', 'create'], '时间线事件');
      const byIndex = Number.isSafeInteger(item.index) ? events[item.index] : null;
      const matched = byIndex ?? (typeof item.chapterId === 'string' ? events.filter(row => row.chapterId === item.chapterId) : []);
      const event = Array.isArray(matched) ? (matched.length === 1 ? matched[0] : null) : matched;
      if (!event) {
        if (item.create !== true) { const e = new Error('找不到要修改的时间线事件。'); e.fieldErrors = [e.message]; throw e; }
        rejectKeys(item, ['chapterId', 'event', 'subjectIds', 'create', 'day'], '时间线事件');
        if (typeof item.chapterId !== 'string' || !item.chapterId) { const e = new Error('新增时间线事件须提供章节 ID。'); e.fieldErrors = [e.message]; throw e; }
        if (!Object.hasOwn(item, 'event')) { const e = new Error('新增时间线事件须填写事件描述。'); e.fieldErrors = [e.message]; throw e; }
        const at = book?.chapters?.findIndex((row) => row.id === item.chapterId) ?? -1;
        const outline = list(work.outlines).find((row) => row?.id === item.chapterId);
        const day = Number.isSafeInteger(item.day) ? item.day : Number.isSafeInteger(outline?.day) ? outline.day : (at >= 0 ? at + 1 : 1);
        event = { chapterId: item.chapterId, day, event: '', subjectIds: [] };
        events.push(event);
      }
      if (Object.hasOwn(item, 'event')) event.event = patchText(item.event, '时间线事件描述', { max: 1000 });
      if (Object.hasOwn(item, 'subjectIds')) {
        if (!Array.isArray(item.subjectIds) || item.subjectIds.some(key => typeof key !== 'string')) { const e = new Error('涉及人物须为人物 ID 列表。'); e.fieldErrors = [e.message]; throw e; }
        event.subjectIds = [...item.subjectIds];
      }
    }
  }
  if (patch.threads !== undefined) {
    if (!Array.isArray(patch.threads)) { const e = new Error('伏笔修改须为列表。'); e.fieldErrors = [e.message]; throw e; }
    for (const item of patch.threads) {
      patchObject(item, '伏笔修改格式无效。');
      let thread = threads.find(row => row.id === item.id);
      if (!thread) {
        if (item.create !== true) { const e = new Error('找不到要修改的伏笔。'); e.fieldErrors = [e.message]; throw e; }
        rejectKeys(item, ['id', 'title', 'clue', 'secret', 'closureIntent', 'setupId', 'payoffId', 'create'], '伏笔');
        thread = { id: 'thread-' + id(), title: '', clue: '', secret: '', closureIntent: 'carry', setupId: '', payoffId: '' };
        threads.push(thread);
      } else rejectKeys(item, ['id', 'title', 'clue', 'secret', 'closureIntent', 'setupId', 'payoffId'], '伏笔');
      if (Object.hasOwn(item, 'title')) thread.title = patchText(item.title, '伏笔标题', { max: 100 });
      if (Object.hasOwn(item, 'setupId')) thread.setupId = patchText(item.setupId ?? '', '埋设章节', { allowEmpty: true, max: 80 });
      if (Object.hasOwn(item, 'clue')) thread.clue = patchText(item.clue, '伏笔线索', { max: 2000 });
      if (Object.hasOwn(item, 'secret')) thread.secret = patchText(item.secret, '伏笔真相', { max: 2000 });
      if (Object.hasOwn(item, 'closureIntent')) {
        if (!['close', 'carry'].includes(item.closureIntent)) { const e = new Error('收束方式须为本书回收或留待续篇。'); e.fieldErrors = [e.message]; throw e; }
        thread.closureIntent = item.closureIntent;
        if (item.closureIntent === 'carry') thread.payoffId = '';
      }
      if (Object.hasOwn(item, 'payoffId')) {
        if (typeof item.payoffId !== 'string') { const e = new Error('回收章节须为章节 ID。'); e.fieldErrors = [e.message]; throw e; }
        thread.payoffId = thread.closureIntent === 'carry' ? '' : item.payoffId;
      }
    }
  }
}
function patchVolumes(work, patch) {
  if (!Array.isArray(work.volumes) || !work.volumes.length) { const e = new Error('分卷尚未生成，暂时不能编辑。'); e.fieldErrors = [e.message]; throw e; }
  if (!Array.isArray(patch)) { const e = new Error('分卷修改须为列表。'); e.fieldErrors = [e.message]; throw e; }
  for (const item of patch) {
    patchObject(item, '分卷修改格式无效。');
    const volume = work.volumes.find(row => row.id === item.id);
    if (!volume) { const e = new Error('找不到要修改的分卷。'); e.fieldErrors = [e.message]; throw e; }
    rejectKeys(item, ['id', 'title', 'coreEvent', 'entryState', 'exitState', 'function', 'payoff', 'wordRange'], '分卷');
    for (const [key, label, max] of [['title', '分卷标题', 100], ['coreEvent', '核心事件', 2000], ['entryState', '开卷状态', 1000], ['exitState', '收卷状态', 1000], ['payoff', '本卷结果', 2000]]) {
      if (Object.hasOwn(item, key)) volume[key] = patchText(item[key], label, { allowEmpty: true, max });
    }
    if (Object.hasOwn(item, 'function')) {
      if (!volumeFunctions.includes(item.function)) { const e = new Error('分卷功能须为开篇、发展、高潮或收尾。'); e.fieldErrors = [e.message]; throw e; }
      volume.function = item.function;
    }
    if (Object.hasOwn(item, 'wordRange')) {
      const range = patchObject(item.wordRange, '字数范围格式无效。');
      rejectKeys(range, ['min', 'max'], '字数范围');
      if (!Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max) || range.min < 1 || range.min > range.max) { const e = new Error('字数范围须为正整数且下限不大于上限。'); e.fieldErrors = [e.message]; throw e; }
      volume.wordRange = { min: range.min, max: range.max };
    }
  }
}
function patchSegments(work, patch) {
  if (!Array.isArray(work.segments) || !work.segments.length) { const e = new Error('按剧情分段尚未生成，暂时不能编辑。'); e.fieldErrors = [e.message]; throw e; }
  if (!Array.isArray(patch)) { const e = new Error('分段修改须为列表。'); e.fieldErrors = [e.message]; throw e; }
  for (const item of patch) {
    patchObject(item, '分段修改格式无效。');
    const segment = work.segments.find(row => row.id === item.id);
    if (!segment) { const e = new Error('找不到要修改的分段。'); e.fieldErrors = [e.message]; throw e; }
    rejectKeys(item, ['id', 'title', 'goal', 'turn', 'entryState', 'exitState', 'readerExpectation', 'openNow', 'holdNow', 'arc', 'setupIds', 'payoffIds'], '分段');
    for (const key of ['setupIds', 'payoffIds']) if (Object.hasOwn(item, key)) {
      if (!Array.isArray(item[key]) || item[key].some(value => typeof value !== 'string')) { const e = new Error('分段伏笔列表须为 ID 列表。'); e.fieldErrors = [e.message]; throw e; }
      segment[key] = [...item[key]];
    }
    for (const [key, label, max] of [['title', '分段标题', 100], ['goal', '分段目标', 2000], ['turn', '转折变化', 2000], ['entryState', '入段状态', 1000], ['exitState', '出段状态', 1000], ['readerExpectation', '读者期待', 2000]]) {
      if (Object.hasOwn(item, key)) segment[key] = patchText(item[key], label, { allowEmpty: true, max });
    }
    for (const key of ['openNow', 'holdNow']) if (Object.hasOwn(item, key)) {
      if (!Array.isArray(item[key]) || item[key].some(text => typeof text !== 'string' || !text.trim())) { const e = new Error((key === 'openNow' ? '本段揭晓' : '本段保留') + '须为非空文本列表（允许空列表）。'); e.fieldErrors = [e.message]; throw e; }
      segment[key] = item[key].map(text => text.trim());
    }
    if (Object.hasOwn(item, 'arc')) {
      if (!Array.isArray(item.arc) || !item.arc.length) { const e = new Error('情绪弧线至少需要一个落点。'); e.fieldErrors = [e.message]; throw e; }
      segment.arc = item.arc.map((row, index) => {
        patchObject(row, '情绪弧线条目格式无效。');
        rejectKeys(row, ['chapterId', 'tension', 'emotion', 'intensity'], '情绪弧线条目');
        if (typeof row.chapterId !== 'string' || !row.chapterId) { const e = new Error('第 ' + (index + 1) + ' 个情绪弧线落点缺少章节。'); e.fieldErrors = [e.message]; throw e; }
        if (!arcTensions.includes(row.tension)) { const e = new Error('情绪弧线张力不在允许范围内。'); e.fieldErrors = [e.message]; throw e; }
        if (!arcEmotions.includes(row.emotion)) { const e = new Error('情绪弧线情绪不在允许范围内。'); e.fieldErrors = [e.message]; throw e; }
        if (!Number.isSafeInteger(row.intensity) || row.intensity < 1 || row.intensity > 10) { const e = new Error('情绪弧线强度须为 1–10 的整数。'); e.fieldErrors = [e.message]; throw e; }
        return { chapterId: row.chapterId, tension: row.tension, emotion: row.emotion, intensity: row.intensity };
      });
    }
  }
}
function patchOutlines(work, patch) {
  if (!Array.isArray(patch)) { const e = new Error('每章写作安排修改须为列表。'); e.fieldErrors = [e.message]; throw e; }
  const chapters = work._chapters ?? [];
  for (const item of patch) {
    patchObject(item, '每章写作安排修改格式无效。');
    let outline = list(work.outlines).find(row => row.id === item.id);
    if (!outline) {
      const at = chapters.findIndex(chapter => chapter.id === item.id);
      if (at < 0) { const e = new Error('找不到要修改的章节安排。'); e.fieldErrors = [e.message]; throw e; }
      work.outlineEdits ??= {};
      outline = work.outlineEdits[item.id] ??= { id: item.id };
      if (!Array.isArray(work.outlines)) work.outlines = [];
    }
    rejectKeys(item, ['id', 'title', 'beat', 'writingBrief', 'mustDeliver', 'hold', 'actions', 'povId', 'placeId', 'referenceIds', 'threadIds', 'day'], '每章写作安排');
    for (const [key, label, max] of [['title', '章节标题', 100], ['beat', '本章剧情', 2000], ['writingBrief', '写作提示', 2000], ['mustDeliver', '本章重点', 1000], ['hold', '先不揭示', 1000]]) {
      if (Object.hasOwn(item, key)) outline[key] = patchText(item[key], label, { allowEmpty: true, max });
    }
    if (Object.hasOwn(item, 'actions')) {
      if (!Array.isArray(item.actions)) { const e = new Error('人物行动须为列表。'); e.fieldErrors = [e.message]; throw e; }
      outline.actions = item.actions.map((row, index) => {
        patchObject(row, '人物行动格式无效。');
        rejectKeys(row, ['actorId', 'action', 'cause'], '人物行动');
        const old = outline.actions?.[index] ?? {};
        const actorId = typeof row.actorId === 'string' ? row.actorId : old.actorId;
        if (!actorId) { const e = new Error('第 ' + (index + 1) + ' 条人物行动缺少角色。'); e.fieldErrors = [e.message]; throw e; }
        return { actorId,
          action: patchText(Object.hasOwn(row, 'action') ? row.action : old.action ?? '', '第 ' + (index + 1) + ' 条人物行动', { allowEmpty: true, max: 1000 }),
          cause: patchText(Object.hasOwn(row, 'cause') ? row.cause : old.cause ?? '', '第 ' + (index + 1) + ' 条行动原因', { allowEmpty: true, max: 1000 }) };
      });
    }
    if (Object.hasOwn(item, 'day')) {
      if (!Number.isSafeInteger(item.day) || item.day < 0) { const e = new Error('相对日序须为非负整数。'); e.fieldErrors = [e.message]; throw e; }
      outline.day = item.day;
    }
    if (Object.hasOwn(item, 'povId')) { if (typeof item.povId !== 'string') { const e = new Error('主视角须为人物 ID。'); e.fieldErrors = [e.message]; throw e; } outline.povId = item.povId; }
    if (Object.hasOwn(item, 'placeId')) { if (typeof item.placeId !== 'string') { const e = new Error('发生地点须为世界设定 ID。'); e.fieldErrors = [e.message]; throw e; } outline.placeId = item.placeId; }
    for (const key of ['referenceIds', 'threadIds']) if (Object.hasOwn(item, key)) {
      if (!Array.isArray(item[key]) || item[key].some(value => typeof value !== 'string')) { const e = new Error((key === 'referenceIds' ? '引用资料' : '伏笔') + '须为 ID 列表。'); e.fieldErrors = [e.message]; throw e; }
      outline[key] = [...item[key]];
    }
  }
}
function applyWorkPatch(work, patch, book) {
  work._chapters = book.chapters;
  try {
    if (patch.story !== undefined) patchStory(work, patch.story);
    if (patch.world !== undefined) patchWorld(work, patch.world);
    if (patch.timeline !== undefined) patchTimeline(work, patch.timeline, book);
    if (patch.volumes !== undefined) patchVolumes(work, patch.volumes);
    if (patch.segments !== undefined) patchSegments(work, patch.segments);
    if (patch.outlines !== undefined) patchOutlines(work, patch.outlines);
  } finally { delete work._chapters; }
}

function syncState(current, next) {
  if (Array.isArray(next)) {
    if (!Array.isArray(current)) return structuredClone(next);
    const byId = next.every(item => item && typeof item === 'object' && typeof item.id === 'string') && current.every(item => item && typeof item === 'object' && typeof item.id === 'string');
    if (byId) {
      const existing = new Map(current.map(item => [item.id, item]));
      const merged = next.map(item => existing.has(item.id) ? syncState(existing.get(item.id), item) : structuredClone(item));
      current.splice(0, current.length, ...merged);
      return current;
    }
    current.splice(0, current.length, ...structuredClone(next));
    return current;
  }
  if (next && typeof next === 'object') {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return structuredClone(next);
    for (const key of Object.keys(current)) if (!Object.hasOwn(next, key)) delete current[key];
    for (const key of Object.keys(next)) current[key] = syncState(current[key], next[key]);
    return current;
  }
  return next;
}
function syncBookState(book, target) {
  for (const key of Object.keys(book)) if (!Object.hasOwn(target, key)) delete book[key];
  for (const key of Object.keys(target)) book[key] = syncState(book[key], target[key]);
}

export function updatePreparation(book, patch) {
  if (!isFormal(book)) throw new Error('只有正式筹备作品可以修改筹备内容。');
  if (preparationEditLocked(book)) throw new Error(preparationLockMessage);
  patchObject(patch, '筹备修改内容无效。');
  const allowed = ['book', 'migration', 'story', 'world', 'timeline', 'volumes', 'segments', 'outlines'];
  rejectKeys(patch, allowed, '筹备修改');
  if (!Object.keys(patch).length) throw new Error('没有要保存的修改。');
  const workPatch = ['story', 'world', 'timeline', 'volumes', 'segments', 'outlines'].some(key => patch[key] !== undefined);
  const migrationOnly = patch.migration !== undefined && !workPatch && patch.book === undefined;
  const target = structuredClone(book);
  if (patch.book !== undefined) applyBookPatch(target, patch.book);
  if (patch.migration !== undefined) applyMigrationPatch(target, patch.migration);
  const p = target.production;
  let summary = { applied: false, planVersion: p.planVersion, affected: [] };
  if (!migrationOnly && (workPatch || patch.book !== undefined)) {
    const hadWork = Boolean(p.pendingPlan || p.plan);
    if (hadWork || workPatch) {
      const work = workForEdit(target);
      work.id ??= id();
      work.basePlanVersion = p.planVersion;
      work.status = 'draft';
      work.manual = true;
      for (const kind of ['story', 'world', 'timeline', 'volumes', 'segments', 'outlines']) {
        if (patch[kind] !== undefined && work[kind] === undefined && p.plan?.[kind] !== undefined) work[kind] = structuredClone(p.plan[kind]);
      }
      if (workPatch) applyWorkPatch(work, patch, target);
      markManualProvenance(target, patch, work);
      work.basis = formalBasis(target);
      p.pendingPlan = work;
      const complete = preparationComplete(target, work);
      const errors = validateManualPreparationWork(target, work);
      if (complete && !(Array.isArray(work.outlines) && work.outlines.length === target.chapters.length && work.outlines.every((row, i) => row?.id === target.chapters[i].id))) errors.push('每章写作安排须覆盖全部章节。');
      // 重新校验未通过时回滚：校验前只改工作副本，不在作品对象上留下半有效状态。
      if (errors.length) { const error = new Error(errors.join('；')); error.fieldErrors = errors; throw error; }
      if (complete) {
        summary = { ...applyPreparation(target, { forceAll: patch.book !== undefined, validated: true }), applied: true };
      } else {
        if (p.preparation && ['paused', 'failed', 'blocked'].includes(p.preparation.state)) {
          p.preparation = { ...p.preparation, state: 'paused', stale: true, reason: '筹备内容已更新，上一批已失效；请重新发起本批。' };
        }
        delete p.attempt;
      }
    } else if (patch.book !== undefined) {
      markManualProvenance(target, { book: patch.book }, null);
    }
  }
  // 成功：把完整结果写回原对象，保留 book/production/章节等引用与模型调用统计记录。
  syncBookState(book, target);
  return summary;
}

export const formalCanDraft = book => !isFormal(book) || (['ready','writing'].includes(book.production.phase) && book.production.plan?.planVersion === book.production.planVersion && !book.production.pendingPlan);

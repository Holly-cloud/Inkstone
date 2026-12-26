import { stages, id, migrateLegacyDraft, migrateLegacyWritingBatch } from '../chapters/chapter-model.js';
import { entryGroups, threadStages } from '../project/project-model.js';
import { factKinds, factScopes } from '../story-library/continuity.js';
import { ANNOTATION_TYPES, SEVERITIES, STATUSES } from '../review/core/annotation.mjs';
import { formalBasis, formalModes, isFormal, validateFormalPlan, validateReleasedPlan } from '../project/formal-production.js';
import { buildPlannedHandoffs, characterStateFields } from '../project/formal-writing.js';
import { PROFILE_LIMITS, normalizeMappingDraft, normalizeProfile, normalizeSettings, normalizeSettingsAnnotations, profileHash } from '../book-migration/migration-model.mjs';
import { normalizeOriginalityReport, normalizeTechniqueUsage, normalizeTechniques } from '../techniques/model.mjs';
import { MATERIAL_KIND_VALUES, MATERIAL_USAGE_VALUES, MAX_MATERIAL_BYTES, MAX_MATERIAL_SECTIONS, MAX_MATERIAL_SUMMARY_BYTES, materialTextIssue, utf8Bytes } from '../project/material.js';
import { MAX_REFERENCES, MAX_REFERENCES_TOTAL_BYTES, normalizeReferenceScope } from '../project/references.js';
import { PREP_GROUPS } from '../project/prep-proposals.js';
import { PREP_PROVENANCE_ORIGINS } from '../project/prep-provenance.js';

export const maxBackup = 32 * 1024 * 1024;
export const legacyStorageKey = 'zhijian-workbench-v1';

function invalid(path) { throw new Error(`备份中的「${path}」格式无效。没有导入任何作品。`); }
function text(value, path, limit = 1000000, required = false) {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) invalid(path);
  return value;
}
function object(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(path);
  return value;
}
function array(value, path, limit = 10000) {
  if (!Array.isArray(value) || value.length > limit) invalid(path);
  return value;
}
function integer(value, path, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid(path);
  return value;
}
function pick(value, allowed, path) { if (!allowed.includes(value)) invalid(path); return value; }
function optionalPick(value, allowed, path) { return value === null || value === undefined || value === '' ? null : pick(value, allowed, path); }
const identifier = (value) => text(value, '条目标识', 128, true);
function records(value, path, build, limit) {
  const found = new Set();
  return array(value, path, limit).map((raw) => {
    const row = object(raw, path);
    const key = identifier(row.id);
    if (found.has(key)) invalid(`${path}：重复标识`);
    found.add(key);
    return { id: key, ...build(row) };
  });
}

// Validate only fields that participate in the stored plan; a candidate may be incomplete.
function normalizePlan(raw, count, confirmed = false) {
  const path = '正式计划';
  const fields = (value, strings, extra = {}) => {
    const row = object(value, path);
    return Object.fromEntries([...strings.split(' ').filter(Boolean).map(key => [key, text(row[key], path)]),
      ...Object.entries(extra).filter(([key]) => Object.hasOwn(row, key)).map(([key, check]) => [key, check(row[key])])]);
  };
  const ids = value => array(value, path).map(identifier);
  const day = value => integer(value, path, 1);
  const intent = value => pick(value, ['close', 'carry'], path);
  const actions = value => array(value, path).map(row => fields(row, 'actorId action cause'));
  const value = object(raw, path);
  const plan = { id: identifier(value.id), status: pick(value.status, confirmed ? ['confirmed'] : ['draft', 'review'], path), basePlanVersion: integer(value.basePlanVersion, path) };
  if (value.kind !== undefined) plan.kind = pick(value.kind, ['initial', 'append'], path);
  if (value.mappingVersion !== undefined) plan.mappingVersion = integer(value.mappingVersion, path, 1, 100000);
  if (confirmed) {
    plan.planVersion = integer(value.planVersion, path, 1);
    plan.confirmedAt = text(value.confirmedAt, path, 80, true);
    if (plan.planVersion !== plan.basePlanVersion + 1 || !Number.isFinite(Date.parse(plan.confirmedAt))) invalid(path);
  } else plan.basis = text(value.basis, path, maxBackup);
  const batches = {
    story: row => fields(row, 'proposition conflict stakes opening turningPoint climax ending', { closed: v => pick(v, [true, false], path), looseEnds: v => array(v, path).map(item => fields(item, 'text', { intent })) }),
    world: row => ({ entries: records(object(row, path).entries, path, item => fields(item, 'group name description', { label: v => text(v, path), character: v => fields(v, 'anchor voice arc'), aliases: v => array(v, path, 20).map(x => text(x, path, 80, true)) })), relations: records(row.relations, path, item => fields(item, 'from to label', { description: v => text(v, path) })) }),
    timeline: row => ({ events: array(object(row, path).events, path).map(item => fields(item, 'chapterId event', { day, subjectIds: ids })), threads: records(row.threads, path, item => fields(item, 'title setupId payoffId clue secret', { closureIntent: intent })) }),
    volumes: rows => records(rows, path, row => fields(row, 'title firstChapterId lastChapterId function coreEvent entryState exitState payoff', {
      wordRange: value => { const range = object(value, path); return { min: integer(range.min, path, 1), max: integer(range.max, path, 1) }; } }), count),
    // 卷与段的层级字段漏一个，导出再导入就会掉；段上的新字段同样按「有才收」处理，老作品不受影响。
    segments: rows => records(rows, path, row => fields(row, 'title firstChapterId lastChapterId goal turn entryState exitState', {
      setupIds: ids, payoffIds: ids, volumeId: value => text(value, path, 128, true), readerExpectation: value => text(value, path),
      openNow: value => array(value, path, 1000).map(item => text(item, path, 400, true)),
      holdNow: value => array(value, path, 1000).map(item => text(item, path, 400, true)),
      beats: value => { const beats = object(value, path); return Object.fromEntries(['quarter','midpoint','threeQuarter','climax'].filter(key => Object.hasOwn(beats, key)).map(key => [key, text(beats[key], path, 128, true)])); },
      arc: value => array(value, path, 1000).map(item => fields(item, 'chapterId tension emotion', { intensity: value => integer(value, path, 1, 10) })),
    }), Math.ceil(count / 20)),
    outlines: rows => records(rows, path, row => fields(row, 'title beat povId placeId segmentId writingBrief mustDeliver hold', { day, referenceIds: ids, threadIds: ids, actions }), count)
  };
  for (const [key, normalize] of Object.entries(batches)) if (Object.hasOwn(value, key)) plan[key] = normalize(value[key]);
  return plan;
}

function normalizeAppend(raw, book, planVersion) {
  const p = book.production;
  const value = object(raw, '追加计划');
  const plan = normalizePlan(value, p.targetCount, false);
  if (plan.basePlanVersion !== planVersion) invalid('追加基线计划版本');
  const chapters = new Map(book.chapters.map(chapter => [chapter.id, chapter]));
  const chapterIds = array(value.chapterIds, '追加章节', p.targetCount).map(key => {
    const id = text(key, '追加章节', 128, true);
    if (!chapters.has(id)) invalid('追加章节');
    return id;
  });
  if (new Set(chapterIds).size !== chapterIds.length) invalid('追加章节：重复标识');
  const tail = chapters.get(text(value.baseTailId, '追加基线尾章', 128, true));
  if (!tail) invalid('追加基线尾章');
  const baseline = object(value.baseline, '追加基线');
  const ids = (rows, path) => array(rows, path, 10000).map(key => text(key, path, 128, true));
  const append = { ...plan, kind: 'append', baseTailId: tail.id, baseTailVersion: integer(value.baseTailVersion, '追加基线版本', 0, tail.version),
    requestedCount: integer(value.requestedCount, '追加章数', 1, 80), chapterIds,
    baseline: { summary: text(baseline.summary, '追加基线摘要', 4000), relativeTime: baseline.relativeTime == null ? null : integer(baseline.relativeTime, '追加基线时间', 1),
      activeFactIds: ids(baseline.activeFactIds ?? [], '追加基线事实'), openThreadIds: ids(baseline.openThreadIds ?? [], '追加基线伏笔'),
      carryDecisions: array(baseline.carryDecisions ?? [], '追加基线收束').map(item => { const row = object(item, '追加基线收束'); return { threadId: text(row.threadId, '追加基线伏笔', 128, true), intent: pick(row.intent, ['close', 'carry'], '追加基线收束') }; }),
      purpose: text(baseline.purpose ?? '', '续篇目的', 2000) },
    baselineConfirmedAt: text(value.baselineConfirmedAt, '追加基线确认时间', 80, true) };
  if (append.outlines.length !== append.requestedCount || append.chapterIds.length !== append.requestedCount) invalid('追加章数');
  if (value.running === true) append.running = true;
  return append;
}

function normalizeProduction(value, book) {
  const mode = value.mode, initial = formalModes[mode];
  if (!Object.hasOwn(formalModes, mode) || (mode === 'migrationSource' && !book.migration)) invalid('正式档目标章数');
  const targetCount = mode === 'migrationSource' ? integer(value.targetCount, '目标章数', 0, 1000) : integer(value.targetCount, '目标章数', initial, 100000);
  if (book.chapters.length !== targetCount) invalid('正式档目标章数');
  const importedRows = book.chapters.filter((chapter) => chapter.imported);
  if (importedRows.length) {
    if (!(importedRows.length >= 1 && importedRows.length < targetCount) || importedRows.some((chapter) => chapter.imported.locked !== true)) invalid('导入章节数量');
    if (book.chapters.slice(0, importedRows.length).some((chapter) => !chapter.imported) || book.chapters.slice(importedRows.length).some((chapter) => chapter.imported)) invalid('导入章节顺序');
  }
  if (book.material?.kind === 'manuscript' && book.material.usage === 'continuation' && !importedRows.length) invalid('正文续写缺少导入章节');
  const planVersion = integer(value.planVersion, '计划版本');
  const plan = value.plan == null ? null : normalizePlan(value.plan, targetCount, true);
  const pendingPlan = value.pendingPlan == null ? null : normalizePlan(value.pendingPlan, targetCount);
  if (value.pendingPlan != null && pendingPlan) normalizePendingPlanExtras(object(value.pendingPlan, '候选准备包'), pendingPlan, new Set(book.chapters.map((chapter) => chapter.id)));
  const phase = pick(value.phase, ['setup', 'plan', 'ready', 'writing'], '生产阶段');
  // 旧数据里的 callLimit 不再迁移也不再参与拦截；只保留实际调用统计。
  const production = book.production = { mode, targetCount, defaultGoal: integer(value.defaultGoal, '默认目标字数', 1, 1000000),
    phase, planVersion, sessionState: 'idle', usedCalls: integer(value.usedCalls, '已用调用数', 0, 100000), pendingPlan, plan };
  if (mode === 'migrationSource' && targetCount === 0 && (planVersion !== 0 || phase !== 'setup' || plan || pendingPlan)) invalid('迁书档位');
  if ((plan?.planVersion ?? 0) !== planVersion || (['ready', 'writing'].includes(phase) && !plan)) invalid('已应用计划版本');
  if (value.append != null) production.append = normalizeAppend(value.append, book, planVersion);
  if (value.importedHandoff != null) {
    const path = '导入章提取';
    const row = object(value.importedHandoff, path);
    const chapterIds = array(row.chapterIds, path + '章节', targetCount).map((key) => { const keyId = text(key, path + '章节', 128, true); if (!book.chapters.some((chapter) => chapter.id === keyId)) invalid(path + '章节'); return keyId; });
    if (!chapterIds.length || new Set(chapterIds).size !== chapterIds.length) invalid(path + '章节');
    const perChapterLimit = integer(row.perChapterLimit ?? 2, path + '单章重试次数', 1, 1000);
    const usedCalls = integer(row.usedCalls, path + '已用调用', 0, 100000);
    const cursor = integer(row.cursor, path + '游标', 0, chapterIds.length);
    const at = text(row.at, path + '时间', 80, true);
    if (!Number.isFinite(Date.parse(at))) invalid(path + '时间');
    const state = pick(row.state, ['running', 'paused', 'done', 'failed', 'closed'], path + '状态');
    production.importedHandoff = { id: identifier(row.id), chapterIds, cursor, state: state === 'running' ? 'paused' : state, usedCalls, perChapterLimit, at, ...(typeof row.reason === 'string' && row.reason ? { reason: text(row.reason, path + '原因', 2000) } : {}) };
  }
  const checkConfirmed = snapshot => {
    if (validateReleasedPlan(book, snapshot).length) invalid('已应用计划结构');
    snapshot.handoffs = buildPlannedHandoffs(book, snapshot);
    return snapshot;
  };
  if (plan) {
    checkConfirmed(plan);
    const pendingAppend = new Set(production.append?.chapterIds ?? []);
    if (book.chapters.some((chapter, i) => !pendingAppend.has(chapter.id) && (chapter.planVersion !== planVersion || (chapter.segmentId ?? '') !== (plan.outlines[i]?.segmentId ?? '') || !chapter.planMeta))) invalid('章节计划版本');
  }
  if (value.longBodySummary !== undefined) {
    const summary = object(value.longBodySummary, '长正文临时摘要');
    production.longBodySummary = Object.fromEntries(Object.entries(summary).filter(([key, val]) => book.chapters.some((chapter) => chapter.id === key) && typeof val === 'string').map(([key, val]) => [key, text(val, '长正文临时摘要', 2000)]));
  }
  if (value.previousPlans !== undefined) production.previousPlans = array(value.previousPlans, '历史计划').map(item => {
    const snapshot = normalizePlan(item, targetCount, true);
    if (snapshot.planVersion >= planVersion) invalid('历史计划版本');
    return checkConfirmed(snapshot);
  });
}

function normalizeWriting(value, book) {
  const p = book.production;
  const chapters = new Map(book.chapters.map(chapter => [chapter.id, chapter]));
  const plans = new Set([p.plan, ...p.previousPlans ?? []].filter(Boolean).map(plan => plan.planVersion));
  const characters = new Set([...book.entries, ...[p.plan, ...p.previousPlans ?? []].flatMap(plan => plan?.world.entries ?? [])].filter(entry => entry.group === '人物').map(entry => entry.id));
  const chapterRef = (key, path) => { if (!chapters.has(key)) invalid(path); return key; };
  const planRef = (version, path) => { if (!plans.has(version)) invalid(path); return version; };
  const boolean = (v, path) => pick(v, [true, false], path);
  const unique = (rows, path, key) => {
    if (new Set(rows.map(key)).size !== rows.length) invalid(path + '：重复标识');
    return rows;
  };
  const inputs = (raw, path) => unique(array(raw, path).map(item => {
    const { key, name, chapterId, source, value, hard, revision, day, povIds } = object(item, path);
    const chapter = chapters.get(chapterRef(chapterId, path));
    return { key: text(key, path, 1000, true), ...(name !== undefined ? { name: text(name, path, 80, true) } : {}), chapterId, source: text(source, path, 40, true), value: text(value, path), hard: boolean(hard, path),
      ...(revision !== undefined ? { revision: integer(revision, path, 0, chapter.version) } : {}),
      ...(day !== undefined ? { day: integer(day, path, 1) } : {}),
      ...(povIds !== undefined ? { povIds: unique(array(povIds, path).map(id => { if (!characters.has(id)) invalid(path); return id; }), path, id => id) } : {}) };
  }), path, row => JSON.stringify([row.chapterId, row.key]));
  const handoff = (raw, chapter, path) => {
    const row = object(raw, path);
    const facts = row.facts === undefined ? {} : { facts: unique(array(row.facts, path).map(item => {
      const { kind, claim, quote } = object(item, path);
      return { kind: text(kind, path, 40, true), claim: text(claim, path, 400, true), quote: text(quote, path, 400, true) };
    }), path, item => JSON.stringify([item.kind, item.claim, item.quote])) };
    return { revision: integer(row.revision, path, 0, chapter.version), ...(row.definition !== undefined ? { definition: text(row.definition, path, 500, true) } : {}), rows: unique(array(row.rows, path).map(item => {
      const { key, value, quote, status } = object(item, path);
      return { key: text(key, path, 1000, true), value: text(value, path), quote: text(quote, path), status: pick(status, ['same', 'different', 'missing', 'unknown'], path) };
    }), path, item => item.key), ...facts };
  };
  for (const [i, chapter] of book.chapters.entries()) {
    const row = value.chapters[i];
    if (row.adoption !== undefined) {
      const { revision, snapshotId, batchId } = object(row.adoption, '章节采纳记录');
      if (snapshotId === undefined ? chapter.bodyHistoryStart === undefined : !chapter.history.some(snapshot => snapshot.id === snapshotId)) invalid('章节采纳快照');
      chapter.adoption = { revision: integer(revision, '章节采纳版本', 0, chapter.version), ...(snapshotId !== undefined ? { snapshotId } : {}), batchId: identifier(batchId) };
    }
    if (row.writingInputs !== undefined) chapter.writingInputs = inputs(row.writingInputs, '写作输入');
    if (row.recheck !== undefined) chapter.recheck = unique(array(row.recheck, '重核标记').map(item => {
      const { key, hard, chapterId, reason } = object(item, '重核标记');
      return { key: text(key, '重核标记', 1000, true), hard: boolean(hard, '重核标记'), chapterId: chapterRef(chapterId, '重核章节'), reason: text(reason, '重核原因', 2000, true) };
    }), '重核标记', row => JSON.stringify([row.chapterId, row.key]));
    if (row.recheckAcks !== undefined) {
      const acks = unique(array(row.recheckAcks, '提醒确认', 50).map(item => {
        const { key, chapterId, reason, revision, planVersion, decidedAt } = object(item, '提醒确认');
        const at = text(decidedAt, '提醒确认时间', 80, true);
        if (!Number.isFinite(Date.parse(at))) invalid('提醒确认时间');
        return { key: text(key, '提醒确认', 1000, true), chapterId: chapterRef(chapterId, '提醒确认章节'),
          reason: text(reason, '提醒确认原因', 2000, true), revision: integer(revision, '提醒确认版本', 0, chapter.version),
          planVersion: integer(planVersion, '提醒确认计划版本', 0, 100000), decidedAt: at };
      }), '提醒确认', item => JSON.stringify([item.chapterId, item.key, item.reason]));
      if (acks.length) chapter.recheckAcks = acks;
    }
    if (row.confirmedHandoff !== undefined) chapter.confirmedHandoff = handoff(row.confirmedHandoff, chapter, '确认交接');
    if (row.handoffDecisions !== undefined) {
      const decisions = unique(array(row.handoffDecisions, '交接裁决', 50).map(item => {
        const source = object(item, '交接裁决');
        const decidedAt = text(source.decidedAt, '交接裁决时间', 80, true);
        if (!Number.isFinite(Date.parse(decidedAt))) invalid('交接裁决时间');
        if (source.chapterId !== chapter.id) invalid('交接裁决来源章');
        return { decision: pick(source.decision, ['adopt-actual'], '交接裁决'), key: text(source.key, '交接裁决', 1000, true), chapterId: chapter.id,
          revision: integer(source.revision, '交接裁决版本', 0, chapter.version), handoffRevision: integer(source.handoffRevision, '交接裁决交接版本', 0, chapter.version),
          value: text(source.value, '交接裁决实际值', 400, true), quote: text(source.quote, '交接裁决原句', 400, true), decidedAt };
      }), '交接裁决', item => item.key);
      if (decisions.length) chapter.handoffDecisions = decisions;
    }
  }
  if (value.production.writingBatch === undefined) return;
  const path = '正文批次';
  const row = object(value.production.writingBatch, path);
  const chapterIds = unique(array(row.chapterIds, path, chapters.size).map(key => chapterRef(key, path)), path, key => key);
  const cursor = integer(row.cursor, '正文批次游标', 0, chapterIds.length);
  const state = pick(row.state, ['running', 'paused', 'done', 'closed'], '正文批次状态');
  const planVersion = planRef(row.planVersion, '正文批次计划版本');
  if (!chapterIds.length || (state === 'done' && cursor !== chapterIds.length) || (state === 'running' && (cursor === chapterIds.length || planVersion !== p.planVersion))) invalid(path);
  const usedCalls = integer(row.usedCalls, '正文批次已用调用数', 0, 100000);
  const chapterUsed = integer(row.chapterUsed ?? 0, '正文批次章节调用数', 0, usedCalls);
  p.writingBatch = { id: identifier(row.id), planVersion, chapterIds, cursor, state: state === 'running' ? 'paused' : state,
    usedCalls, chapterUsed, parts: array(row.parts, '正文批次分段', chapterUsed).map(part => text(part, '正文批次分段', 4000000, true)),
    ...(row.reason !== undefined ? { reason: text(row.reason, '正文批次原因', 2000) } : {}), rewrite: boolean(row.rewrite, path),
    ...(row.chapterFingerprint !== undefined ? { chapterFingerprint: text(row.chapterFingerprint, '正文批次章节指纹', 500000, true) } : {}) };
}

function remapCandidate(source, book) {
  if (!book.production) return;
  const basis = formalBasis(book);
  const candidate = book.production.pendingPlan, original = source.production?.pendingPlan;
  // Only a source-current candidate may follow normalization or a new project ID.
  if (candidate && original) {
    if (original.basePlanVersion === source.production.planVersion && original.basis === formalBasis(source)) candidate.basis = basis;
    else if (candidate.basis === basis) candidate.basis = 'stale:' + candidate.basis;
  }
  const append = book.production?.append, originalAppend = source.production?.append;
  if (append && originalAppend) {
    if (originalAppend.basePlanVersion === source.production.planVersion && originalAppend.basis === formalBasis(source)) append.basis = basis;
    else if (append.basis === basis) append.basis = 'stale:' + append.basis;
  }
}

function smallJson(value, path, maxBytes = 200000) {
  let textValue;
  try { textValue = JSON.stringify(value); } catch { invalid(path); }
  if (typeof textValue !== 'string' || textValue.length > maxBytes) invalid(path);
  return JSON.parse(textValue);
}

function normalizeMigrationCheck(raw, path, maxRevision) {
  const value = object(raw, path);
  const version = integer(value.version ?? 1, path, 1, 100);
  const checkedAt = text(value.checkedAt, path + '时间', 80, true);
  if (!Number.isFinite(Date.parse(checkedAt))) invalid(path + '时间');
  const bodyHash = text(value.bodyHash, path + '指纹', 32, true);
  if (!/^[a-f0-9]{16}$/u.test(bodyHash)) invalid(path + '指纹');
  const revision = integer(value.revision, path + '版本', 0, maxRevision);
  const available = pick(value.available, [true, false], path + '可用性');
  const hard = pick(value.hard, [true, false], path + '硬项');
  const findings = array(value.findings ?? [], path + '命中项', 50).map((item) => {
    const row = object(item, path + '命中项');
    const level = pick(row.level, ['hard', 'warn'], path + '命中级别');
    const kind = pick(row.kind, ['forbidden', 'overlap'], path + '命中类型');
    const message = text(row.message, path + '命中说明', 800, true);
    const out = { level, kind, message };
    if (row.maxRun !== undefined) out.maxRun = integer(row.maxRun, path + '连续重合约', 0, 1000000);
    if (row.ratio !== undefined) {
      if (typeof row.ratio !== 'number' || !Number.isFinite(row.ratio) || row.ratio < 0 || row.ratio > 1) invalid(path + '重合比例');
      out.ratio = row.ratio;
    }
    return out;
  });
  if (hard !== findings.some((item) => item.level === 'hard')) invalid(path + '硬项');
  const note = value.unavailableNote == null ? '' : text(value.unavailableNote, path + '不可用说明', 400);
  return { version, checkedAt, bodyHash, revision, available, hard, findings, ...(note ? { unavailableNote: note } : {}) };
}

function normalizeMigration(raw, book) {
  if (raw === undefined || raw === null) return undefined;
  const path = '迁书资料';
  const value = object(raw, path);
  const chapterIds = new Set(book.chapters.map(chapter => chapter.id));
  const out = { version: integer(value.version ?? 1, path, 1, 20) };
  if (value.source != null) {
    const source = object(value.source, path + '来源');
    const importedAt = text(source.importedAt, path + '导入时间', 80, true);
    if (!Number.isFinite(Date.parse(importedAt))) invalid(path + '导入时间');
    const sha256 = text(source.sha256, path + '来源哈希', 128, true).toLowerCase();
    if (!/^[a-f0-9]{64}$/u.test(sha256)) invalid(path + '来源哈希');
    out.source = {
      sourceId: identifier(source.sourceId), fileName: text(source.fileName ?? '', path, 200),
      ...(typeof source.originPath === 'string' && source.originPath ? { originPath: text(source.originPath, path, 600) } : {}),
      sha256, encoding: text(source.encoding ?? '', path, 40), bytes: integer(source.bytes ?? 0, path, 0),
      chapterCount: integer(source.chapterCount ?? 0, path, 0, 1000), indexCount: integer(source.indexCount ?? source.chapterCount ?? 0, path, 0, 2000),
      charCount: integer(source.charCount ?? 0, path, 0), totalChars: integer(source.totalChars ?? 0, path, 0),
      parserVersion: integer(source.parserVersion ?? 1, path, 1), importedAt,
      copyState: pick(source.copyState ?? 'stored', ['stored', 'cleared'], path),
    };
  } else out.source = null;
  if (value.analysis != null) {
    const analysis = object(value.analysis, path + '分析');
    const state = pick(analysis.state ?? 'idle', ['idle', 'queued', 'running', 'paused', 'failed', 'done'], path + '分析状态');
    // 旧数据里的 callLimit 不再迁移也不再参与拦截；只保留实际调用统计。
    out.analysis = {
      usedCalls: integer(analysis.usedCalls ?? 0, path + '分析调用', 0, 100000),
      reviewCalls: integer(analysis.reviewCalls ?? 0, path + '评审调用', 0, 100000), state: state === 'running' ? 'paused' : state,
      ...(state === 'running' ? { reason: '上次运行中断；已保存的批次保留，可点「继续读书」。' } : typeof analysis.reason === 'string' && analysis.reason ? { reason: text(analysis.reason, path, 600) } : {}),
      progress: smallJson(analysis.progress ?? {}, path + 'AI 读书进度', 20000),
    };
  } else out.analysis = null;
  if (value.profile != null) {
    const rawProfile = text(JSON.stringify(value.profile), path + '蓝图', PROFILE_LIMITS.sizeBytes * 2);
    void rawProfile;
    const profile = normalizeProfile(value.profile);
    const confirmedAt = value.profile.confirmedAt == null ? null : text(value.profile.confirmedAt, path + '蓝图确认时间', 80, true);
    if (confirmedAt !== null && !Number.isFinite(Date.parse(confirmedAt))) invalid(path + '蓝图确认时间');
    profile.confirmedAt = confirmedAt || null;
    profile.droppedIds = array(value.profile.droppedIds ?? [], path + '蓝图剔除项', 200).map(item => text(item, path, 80, true));
    profile.note = text(value.profile.note ?? '', path + '蓝图说明', 2000);
    profile.hash = profileHash(profile);
    if (JSON.stringify(profile).length > PROFILE_LIMITS.sizeBytes) invalid(path + '蓝图');
    out.profile = profile;
  } else out.profile = null;
  if (value.mapping != null) {
    const mapping = object(value.mapping, path + '重构方案');
    const draftRaw = object(mapping.draft, path + '重构方案草案');
    out.mapping = {
      version: integer(mapping.version ?? 1, path + '重构方案版本', 1, 100000), profileHash: text(mapping.profileHash ?? '', path, 64),
      draft: normalizeMappingDraft(draftRaw), warning: text(mapping.warning ?? '', path, 1000),
      generatedAt: text(mapping.generatedAt ?? '', path, 80),
      settings: normalizeSettings(mapping.settings ?? {}),
      ...(typeof mapping.mapError === 'string' && mapping.mapError ? { mapError: text(mapping.mapError, path + '生成失败提示', 600) } : {}),
    };
  } else out.mapping = null;
  if (value.confirmedMapping != null) {
    const map = object(value.confirmedMapping, path + '确认映射');
    const confirmedAt = text(map.confirmedAt, path + '映射确认时间', 80, true);
    if (!Number.isFinite(Date.parse(confirmedAt))) invalid(path + '映射确认时间');
    const targets = array(map.chapterTargets ?? [], path + '目标章落点', 1000).map((rawRow) => {
      const row = object(rawRow, path + '目标章落点');
      const chapterIndex = integer(row.chapterIndex, path + '落点章序', 1, 1000);
      let chapterId = row.chapterId == null ? '' : text(row.chapterId, path + '落点章节', 128);
      if (chapterId && !chapterIds.has(chapterId)) invalid(path + '落点章节');
      if (!chapterId && book.chapters[chapterIndex - 1]) chapterId = book.chapters[chapterIndex - 1].id;
      const range = array(row.sourceRange ?? [], path + '落点范围', 2);
      const sourceRange = [integer(range[0] ?? 1, path, 1), integer(range[1] ?? range[0] ?? 1, path, 1)];
      return { chapterIndex, chapterId, sourceRange, function: text(row.function ?? '', path, 600), role: text(row.role ?? '', path, 120),
        tension: text(row.tension ?? '', path, 60), emotion: text(row.emotion ?? '', path, 60), intensity: integer(row.intensity ?? 5, path, 1, 10),
        hookIn: text(row.hookIn ?? '', path, 240), hookOut: text(row.hookOut ?? '', path, 240), hookType: text(row.hookType ?? '', path, 240),
        payoffTypes: array(row.payoffTypes ?? [], path, 40).map(item => text(item, path, 120)), compressed: Boolean(row.compressed) };
    });
    out.confirmedMapping = {
      mappingVersion: integer(map.mappingVersion ?? 1, path + '映射版本', 1, 100000), confirmedAt, profileHash: text(map.profileHash ?? '', path, 64),
      ...normalizeSettings(map), chapterTargets: targets,
      reconstruction: normalizeMappingDraft(map.reconstruction ?? {}),
      ...(typeof map.warning === 'string' && map.warning ? { warning: text(map.warning, path, 1000) } : {}),
      targetsWarnings: array(map.targetsWarnings ?? [], path, 40).map(item => text(item, path, 600)),
      note: text(map.note ?? '', path, 1000),
    };
  } else out.confirmedMapping = null;
  const provenance = value.provenance == null ? {} : object(value.provenance, path + '记录');
  out.provenance = {
    models: smallJson(array(provenance.models ?? [], path + '模型记录', 100), path + '模型记录', 60000),
    checks: smallJson(array(provenance.checks ?? [], path + '核验记录', 200), path + '核验记录', 60000),
    analysisBatches: smallJson(array(provenance.analysisBatches ?? [], path + '批次记录', 400), path + '批次记录', 60000),
  };
  if (value.settingsSeed != null) out.settingsSeed = normalizeSettings(object(value.settingsSeed, path + '设定草稿'));
  if (value.annotations != null) out.annotations = normalizeSettingsAnnotations(value.annotations);
  if (value.mappingRunning === true) out.mappingRunning = true;
  return out;
}

// 开书素材：只收白名单字段，畸形或超限按既有风格拒绝整份导入；旧作品没有该字段照常。
function normalizeMaterial(raw) {
  const path = '作品素材';
  const value = object(raw, path);
  if (integer(value.version, path + '版本', 1, 1) !== 1) invalid(path + '版本');
  const kind = pick(value.kind, MATERIAL_KIND_VALUES, path + '类型');
  let usage;
  if (value.usage !== undefined) {
    usage = pick(value.usage, MATERIAL_USAGE_VALUES, path + '用法');
    if (kind !== 'manuscript') invalid(path + '用法');
  }
  const rawText = text(value.rawText, path + '原文', MAX_MATERIAL_BYTES, true);
  if (utf8Bytes(rawText) > MAX_MATERIAL_BYTES) invalid(path + '原文长度');
  const issue = materialTextIssue(rawText);
  if (issue.blocking) invalid(path + '原文格式');
  const material = { version: 1, kind, ...(usage ? { usage } : {}), rawText };
  if (value.summary !== undefined) {
    const summary = text(value.summary, path + '摘要', MAX_MATERIAL_SUMMARY_BYTES);
    if (utf8Bytes(summary) > MAX_MATERIAL_SUMMARY_BYTES) invalid(path + '摘要长度');
    material.summary = summary;
  }
  if (value.sections !== undefined) {
    const seen = new Set();
    material.sections = array(value.sections, path + '分段', MAX_MATERIAL_SECTIONS).map((item) => {
      const row = object(item, path + '分段');
      const id = identifier(row.id);
      if (seen.has(id)) invalid(path + '分段：重复标识');
      seen.add(id);
      const start = integer(row.start, path + '分段起点', 0, rawText.length);
      const end = integer(row.end, path + '分段终点', 0, rawText.length);
      if (end <= start) invalid(path + '分段范围');
      const section = { id, title: text(row.title, path + '分段标题', 200, true), start, end };
      if (row.chapterId !== undefined) section.chapterId = text(row.chapterId, path + '分段章节', 128, true);
      if (row.bodyStart !== undefined) section.bodyStart = integer(row.bodyStart, path + '分段正文起点', start, end);
      if (row.bodyEnd !== undefined) section.bodyEnd = integer(row.bodyEnd, path + '分段正文终点', section.bodyStart ?? start, end);
      if (row.owner !== undefined) section.owner = integer(row.owner, path + '分段归属', 1, 100000);
      if (row.startLine !== undefined) section.startLine = integer(row.startLine, path + '分段起始行', 1, 1000000);
      if (row.endLine !== undefined) section.endLine = integer(row.endLine, path + '分段结束行', section.startLine ?? 1, 1000000);
      if (row.titleLine !== undefined) section.titleLine = row.titleLine === null ? null : integer(row.titleLine, path + '分段标题行', 1, 1000000);
      return section;
    });
  }
  if (value.preface !== undefined) {
    const preface = object(value.preface, path + '前言');
    const mode = pick(preface.mode, ['merge', 'exclude'], path + '前言处理');
    const start = integer(preface.start, path + '前言起点', 0, rawText.length);
    const end = integer(preface.end, path + '前言终点', start, rawText.length);
    material.preface = { mode, start, end };
  }
  const createdAt = text(value.createdAt, path + '创建时间', 80, true);
  if (!Number.isFinite(Date.parse(createdAt))) invalid(path + '创建时间');
  material.createdAt = createdAt;
  return material;
}

// 补充范文、写作准备来源/提案/历史/观察/待提交重读：白名单与容量检查；写作规则（rules）永不进入提案。
function normalizeReferences(raw) {
  const path = '补充范文';
  const rows = array(raw, path, MAX_REFERENCES);
  let total = 0;
  const out = rows.map((item) => {
    const value = object(item, path);
    const id = identifier(value.id);
    const rawText = text(value.rawText, path + '原文', MAX_MATERIAL_BYTES, true);
    if (utf8Bytes(rawText) > MAX_MATERIAL_BYTES) invalid(path + '原文长度');
    const issue = materialTextIssue(rawText);
    if (issue.blocking) invalid(path + '原文格式');
    total += utf8Bytes(rawText);
    if (total > MAX_REFERENCES_TOTAL_BYTES) invalid(path + '合计容量');
    const createdAt = text(value.createdAt, path + '创建时间', 80, true);
    const updatedAt = text(value.updatedAt, path + '更新时间', 80, true);
    if (!Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(updatedAt))) invalid(path + '时间');
    if (value.scope !== undefined && (!Array.isArray(value.scope) || value.scope.some((group) => typeof group !== 'string'))) invalid(path + '影响范围');
    const reference = { id, title: text(value.title ?? '', path + '标题', 100), rawText, enabled: value.enabled !== false, scope: normalizeReferenceScope(value.scope), createdAt, updatedAt };
    if (value.summary !== undefined) {
      const summary = text(value.summary, path + '摘要', MAX_MATERIAL_SUMMARY_BYTES);
      if (utf8Bytes(summary) > MAX_MATERIAL_SUMMARY_BYTES) invalid(path + '摘要长度');
      reference.summary = summary;
    }
    return reference;
  });
  if (new Set(out.map((row) => row.id)).size !== out.length) invalid(path + '：重复标识');
  return out;
}
function normalizeProvenanceEntry(row, path) {
  const value = object(row, path);
  if (!PREP_PROVENANCE_ORIGINS.includes(value.origin)) invalid(path + '来源');
  const entry = { origin: value.origin, updatedAt: text(value.updatedAt ?? '', path + '时间', 80) };
  for (const field of ['sourceId', 'chapterId', 'referenceId', 'revision']) if (value[field] !== undefined) entry[field] = text(value[field], path + field, 200);
  if (value.quote !== undefined) entry.quote = text(value.quote, path + '原句', 400);
  if (value.cleared === true) entry.cleared = true;
  if (value.reviewNeeded === true) entry.reviewNeeded = true;
  if (value.reviewNeededAt !== undefined) entry.reviewNeededAt = text(value.reviewNeededAt, path + '复核时间', 80);
  return entry;
}
function normalizePrepProvenance(raw) {
  const path = '写作准备来源';
  const value = object(raw, path);
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof key !== 'string' || key.length > 300) invalid(path);
    out[key] = normalizeProvenanceEntry(item, path);
  }
  if (Object.keys(out).length > 4000) invalid(path);
  return out;
}
function normalizeStoredProposal(raw, path, chapters, referenceIds) {
  const row = object(raw, path);
  const group = pick(row.group, PREP_GROUPS, path + '分组');
  const op = pick(row.op, ['set', 'add'], path + '操作');
  const source = object(row.source, path + '来源');
  const type = pick(source.type, ['chapter', 'reference'], path + '来源类型');
  const sourceOut = { type, revision: text(String(source.revision ?? ''), path + '来源版本', 120), chunkIndex: integer(source.chunkIndex ?? 0, path + '分块', 0, 10000), chunkCount: integer(source.chunkCount ?? 1, path + '分块总数', 1, 10000) };
  if (type === 'chapter') {
    const chapterId = text(source.chapterId, path + '章节', 128, true);
    if (chapters && !chapters.has(chapterId)) invalid(path + '章节');
    sourceOut.chapterId = chapterId;
  } else {
    const referenceId = text(source.referenceId, path + '范文', 128, true);
    if (referenceIds && !referenceIds.has(referenceId)) invalid(path + '范文');
    sourceOut.referenceId = referenceId;
  }
  if (source.title !== undefined) sourceOut.title = text(source.title, path + '范文标题', 100);
  const out = {
    id: text(row.id, path + '标识', 200, true), batchId: text(row.batchId ?? '', path + '批次', 120), group, op,
    targetType: text(row.targetType, path + '目标类型', 40, true), targetId: text(row.targetId ?? '', path + '目标', 128),
    ...(row.tempId !== undefined ? { tempId: text(row.tempId, path + '临时标识', 120) } : {}),
    field: text(row.field, path + '字段', 60, true), value: smallJson(row.value, path + '值', 20000),
    quote: text(row.quote ?? '', path + '原句', 400), certainty: pick(row.certainty, ['explicit', 'inferred'], path + '确定性'),
    reason: text(row.reason ?? '', path + '理由', 400), confidence: typeof row.confidence === 'number' && row.confidence >= 0 && row.confidence <= 1 ? row.confidence : 0.5,
    source: sourceOut, planVersion: integer(row.planVersion ?? 0, path + '计划版本', 0, 100000),
    status: pick(row.status, ['pending', 'applied', 'rejected', 'stale'], path + '状态'), createdAt: text(row.createdAt ?? '', path + '时间', 80),
  };
  for (const key of ['conflict', 'inferred', 'crossChapter', 'major']) if (row[key] === true) out[key] = true;
  if (row.applicable === false) out.applicable = false;
  for (const [key, limit] of [['issue', 500], ['baseOrigin', 20], ['conflictOrigin', 20], ['appliedBy', 30], ['resolution', 500], ['resolvedAt', 80], ['resolvedId', 120]]) if (row[key] !== undefined) out[key] = text(row[key], path + key, limit);
  if (row.baseValue !== undefined) out.baseValue = smallJson(row.baseValue, path + '基准值', 20000);
  if (row.reconcile && typeof row.reconcile === 'object') {
    const r = row.reconcile, rp = path + '实体核对';
    const rec = { pairId: text(r.pairId ?? '', rp, 120), kind: pick(r.kind ?? 'existing', ['existing', 'batch'], rp), verdict: pick(r.verdict ?? 'uncertain', ['same', 'different', 'uncertain'], rp), explicit: r.explicit === true, action: pick(r.action ?? 'different', ['merge', 'pending', 'different'], rp), alias: text(r.alias ?? '', rp, 80), reason: text(r.reason ?? '', rp, 300), evidence: text(r.evidence ?? '', rp, 300) };
    for (const [key, limit] of [['targetId', 128], ['targetProposalId', 200], ['targetTempId', 120], ['targetName', 100], ['targetLabel', 60], ['targetDescription', 2000], ['targetQuote', 400], ['targetChapterId', 128], ['newName', 100], ['newLabel', 60], ['newDescription', 2000], ['newQuote', 400], ['newChapterId', 128]]) if (r[key] !== undefined) rec[key] = text(r[key], rp + key, limit);
    if (Array.isArray(r.reasons)) rec.reasons = r.reasons.slice(0, 6).map((item) => text(item, rp + '原因', 40));
    if (Array.isArray(r.candidates)) rec.candidates = r.candidates.slice(0, 6).map((item) => ({ kind: pick(item?.kind ?? 'existing', ['existing', 'batch'], rp), targetId: text(item?.targetId ?? '', rp, 128), targetProposalId: text(item?.targetProposalId ?? '', rp, 200), targetName: text(item?.targetName ?? '', rp, 100), verdict: pick(item?.verdict ?? 'uncertain', ['same', 'different', 'uncertain'], rp), reason: text(item?.reason ?? '', rp, 300) }));
    if (Array.isArray(r.related)) rec.related = r.related.slice(0, 6).map((item) => ({ pairId: text(item?.pairId ?? '', rp, 120), kind: pick(item?.kind ?? 'existing', ['existing', 'batch'], rp), newName: text(item?.newName ?? '', rp, 100), targetName: text(item?.targetName ?? '', rp, 100), targetId: text(item?.targetId ?? '', rp, 128), targetProposalId: text(item?.targetProposalId ?? '', rp, 200), verdict: pick(item?.verdict ?? 'uncertain', ['same', 'different', 'uncertain'], rp), action: pick(item?.action ?? 'different', ['merge', 'pending', 'different'], rp), explicit: item?.explicit === true, alias: text(item?.alias ?? '', rp, 80), reason: text(item?.reason ?? '', rp, 300) }));
    out.reconcile = rec;
  }
  return out;
}
function normalizePrepProposals(raw, chapters, referenceIds) {
  const path = '写作准备提案';
  const rows = array(raw, path, 400).map((item) => normalizeStoredProposal(item, path, chapters, referenceIds));
  if (new Set(rows.map((row) => row.id)).size !== rows.length) invalid(path + '：重复标识');
  if (utf8Bytes(JSON.stringify(rows)) > 512 * 1024) invalid(path + '容量');
  return rows;
}
function normalizePrepHistory(raw, chapters, referenceIds) {
  const path = '写作准备历史';
  const rows = array(raw, path, 20).map((item) => {
    const row = object(item, path);
    const at = text(row.at, path + '时间', 80, true);
    if (!Number.isFinite(Date.parse(at))) invalid(path + '时间');
    const entries = array(row.entries, path + '条目', 2000).map((entryRaw) => {
      const entry = object(entryRaw, path + '条目');
      const out = {
        key: text(entry.key ?? '', path + '键', 300), group: pick(entry.group, PREP_GROUPS, path + '分组'),
        targetType: text(entry.targetType, path + '目标类型', 40, true), targetId: text(entry.targetId ?? '', path + '目标', 128),
        field: text(entry.field, path + '字段', 60, true),
        before: entry.before === undefined || entry.before === null ? null : smallJson(entry.before, path + '旧值', 20000),
        after: entry.after === undefined || entry.after === null ? null : smallJson(entry.after, path + '新值', 20000),
        ...(entry.created === true ? { created: true } : {}),
        appliedBy: pick(entry.appliedBy ?? 'auto', ['auto', 'manual', 'merge', 'batch-override', 'reconcile-merge', 'reconcile-keep'], path + '方式'),
        ...(entry.proposalId !== undefined ? { proposalId: text(entry.proposalId, path + '提案', 200) } : {}),
      };
      if (entry.beforeProvenance && typeof entry.beforeProvenance === 'object') out.beforeProvenance = normalizeProvenanceEntry(entry.beforeProvenance, path + '旧来源');
      if (entry.source && typeof entry.source === 'object') {
        const source = object(entry.source, path + '来源');
        const type = pick(source.type, ['chapter', 'reference'], path + '来源类型');
        out.source = { type, revision: text(String(source.revision ?? ''), path + '来源版本', 120) };
        if (type === 'chapter' && source.chapterId !== undefined) out.source.chapterId = text(source.chapterId, path + '章节', 128, true);
        if (type === 'reference' && source.referenceId !== undefined) out.source.referenceId = text(source.referenceId, path + '范文', 128, true);
      }
      return out;
    });
    return { id: text(row.id, path + '标识', 200, true), at, batchId: text(row.batchId ?? '', path + '批次', 120), source: row.source && typeof row.source === 'object' ? { type: pick(row.source.type, ['chapter', 'reference'], path + '来源类型') } : { type: 'chapter' }, planVersionBefore: integer(row.planVersionBefore ?? 0, path + '旧版本', 0, 100000), planVersionAfter: integer(row.planVersionAfter ?? 0, path + '新版本', 0, 100000), entries, ...(row.undoneAt ? { undoneAt: text(row.undoneAt, path + '撤销时间', 80) } : {}) };
  });
  if (utf8Bytes(JSON.stringify(rows)) > 512 * 1024) invalid(path + '容量');
  return rows;
}
function normalizePrepObservations(raw, chapters, referenceIds) {
  const path = '写法观察';
  return array(raw, path, 200).map((item) => {
    const row = object(item, path);
    const source = object(row.source, path + '来源');
    const type = pick(source.type, ['chapter', 'reference'], path + '来源类型');
    const sourceOut = { type, id: type === 'chapter' ? text(source.id, path + '章节', 128, true) : text(source.id, path + '范文', 128, true), revision: text(String(source.revision ?? ''), path + '来源版本', 120), chunkIndex: integer(source.chunkIndex ?? 0, path + '分块', 0, 10000), quote: text(source.quote ?? '', path + '原句', 400, true) };
    if (type === 'chapter' && chapters && !chapters.has(sourceOut.id)) invalid(path + '章节');
    if (type === 'reference' && referenceIds && !referenceIds.has(sourceOut.id)) invalid(path + '范文');
    return { id: text(row.id, path + '标识', 200, true), source: sourceOut, text: text(row.text, path + '文本', 600, true), reason: text(row.reason ?? '', path + '理由', 400), confidence: typeof row.confidence === 'number' && row.confidence >= 0 && row.confidence <= 1 ? row.confidence : 0.5, createdAt: text(row.createdAt ?? '', path + '时间', 80), status: pick(row.status, ['candidate', 'saved', 'ignored'], path + '状态') };
  });
}
function normalizePrepPendingReread(raw, chapters, referenceIds) {
  const path = '待提交重读';
  const rows = array(raw, path, 60).map((item) => {
    const row = object(item, path);
    const merged = object(row.merged, path + '结果');
    const proposals = normalizePrepProposals(merged.proposals ?? [], chapters, referenceIds);
    const observations = normalizePrepObservations(merged.observations ?? [], chapters, referenceIds);
    const continuity = merged.continuity && typeof merged.continuity === 'object' ? merged.continuity : {};
    const out = { id: text(row.id, path + '标识', 200, true), batchId: text(row.batchId, path + '批次', 120, true), at: text(row.at ?? '', path + '时间', 80), merged: { proposals, observations, continuity: { handoffs: smallJson(Array.isArray(continuity.handoffs) ? continuity.handoffs : [], path + '交接', 100000), facts: smallJson(Array.isArray(continuity.facts) ? continuity.facts : [], path + '事实', 200000), characters: smallJson(Array.isArray(continuity.characters) ? continuity.characters : [], path + '角色', 200000), mentions: smallJson(Array.isArray(continuity.mentions) ? continuity.mentions : [], path + '转述', 100000) }, chunks: smallJson(Array.isArray(merged.chunks) ? merged.chunks : [], path + '分块', 100000) } };
    if (row.chapterId) {
      const chapterId = text(row.chapterId, path + '章节', 128, true);
      if (chapters && !chapters.has(chapterId)) invalid(path + '章节');
      out.chapterId = chapterId;
      out.version = integer(row.version ?? 0, path + '版本', 0);
      out.revision = integer(row.revision ?? out.version, path + '修订', 0);
    } else {
      const referenceId = text(row.referenceId, path + '范文', 128, true);
      if (referenceIds && !referenceIds.has(referenceId)) invalid(path + '范文');
      out.referenceId = referenceId;
      out.revision = text(row.revision ?? '', path + '修订', 120);
    }
    return out;
  });
  if (utf8Bytes(JSON.stringify(rows)) > 512 * 1024) invalid(path + '容量');
  return rows;
}
function normalizePendingPlanExtras(raw, plan, chapterIds) {
  const path = '候选准备包';
  if (raw.outlineEdits !== undefined) {
    const edits = object(raw.outlineEdits, path + '手写章节安排');
    const out = {};
    for (const [chapterId, item] of Object.entries(edits)) {
      if (!chapterIds.has(chapterId)) invalid(path + '手写章节安排章节');
      const row = object(item, path + '手写章节安排');
      const edit = { id: chapterId };
      for (const [key, limit] of [['title', 100], ['beat', 2000], ['writingBrief', 2000], ['mustDeliver', 1000], ['hold', 1000], ['povId', 80], ['placeId', 80]]) if (row[key] !== undefined) edit[key] = text(row[key], path + key, limit);
      if (row.day !== undefined) edit.day = integer(row.day, path + '日序', 0);
      for (const key of ['referenceIds', 'threadIds']) if (row[key] !== undefined) edit[key] = array(row[key], path + key, 1000).map((keyId) => text(keyId, path + key, 128, true));
      if (row.actions !== undefined) edit.actions = array(row.actions, path + '行动', 100).map((action) => { const rowAction = object(action, path + '行动'); return { actorId: text(rowAction.actorId, path + '行动', 128, true), action: text(rowAction.action ?? '', path + '行动', 1000), cause: text(rowAction.cause ?? '', path + '原因', 1000) }; });
      out[chapterId] = edit;
    }
    plan.outlineEdits = out;
  }
  if (raw.partial !== undefined) {
    const partial = object(raw.partial, path + '半成品分区');
    const out = {};
    for (const kind of ['story', 'world', 'timeline', 'volumes', 'segments', 'outlines']) if (partial[kind] === true) out[kind] = true;
    if (Object.keys(out).length) plan.partial = out;
  }
}

function normalizeProject(raw) {
  const value = object(raw, '作品');
  const book = { id: identifier(value.id), title: text(value.title, '书名', 1000, true), genre: text(value.genre ?? '', '题材', 1000),
    intro: text(value.intro ?? '', '简介'), guide: text(value.guide ?? '', '创作指导') };
  if (value.updatedAt !== undefined) {
    const stamp = text(value.updatedAt, '作品编辑时间', 80, true);
    if (!Number.isFinite(Date.parse(stamp))) invalid('作品编辑时间');
    book.updatedAt = stamp;
  }
  if (value.premise !== undefined) book.premise = text(value.premise, '全书走向');
  if (value.material !== undefined) book.material = normalizeMaterial(value.material);
  book.entries = records(value.entries, '故事资料', (row) => ({ group: pick(row.group, entryGroups.slice(0, 3), '资料分类'),
    name: text(row.name, '资料名称', 1000, true), label: text(row.label ?? '', '资料标签', 1000), description: text(row.description ?? '', '资料详情'),
    ...(Array.isArray(row.aliases) && row.aliases.length ? { aliases: array(row.aliases, '资料别名', 20).map((item) => text(item, '资料别名', 80, true)) } : {}),
    ...(row.character && row.group === '人物' ? { character: { anchor: text(row.character.anchor ?? '', '长期人设', 300), voice: text(row.character.voice ?? '', '台词声线', 240), arc: text(row.character.arc ?? '', '人设变化', 300) } } : {}) }));
  const entries = new Set(book.entries.map((item) => item.id));
  const characters = new Set(book.entries.filter((item) => item.group === '人物').map((item) => item.id));
  const people = new Set(book.entries.filter((item) => item.group !== '世界观').map((item) => item.id));
  book.relations = records(value.relations, '关系', (row) => {
    if (!people.has(row.from) || !people.has(row.to) || row.from === row.to) invalid('关系端点');
    return { from: row.from, to: row.to, label: text(row.label, '关系名称', 1000, true), description: text(row.description ?? '', '关系详情') };
  });
  book.chapters = records(value.chapters, '章节', (row) => {
    const chapter = { title: text(row.title, '章名', 1000, true), state: pick(row.state, stages, '章节状态'), goal: integer(row.goal, '目标字数', 1, 1000000),
      beat: text(row.beat ?? '', '章纲'), body: text(row.body, '正文', 4000000), version: integer(row.version ?? 0, '正文版本'),
      referenceIds: array(row.referenceIds ?? [], '资料引用').map((key) => { if (!entries.has(key)) invalid('资料引用'); return key; }),
      history: records(row.history ?? [], '版本历史', (item) => {
        const at = text(item.at, '快照时间', 80);
        if (!Number.isFinite(Date.parse(at))) invalid('快照时间');
        return { at, label: text(item.label, '快照名称', 200), body: text(item.body, '快照正文', 4000000) };
      }, 100),
    };
    if (row.previousBody !== undefined) chapter.previousBody = text(row.previousBody, '旧稿', 4000000, true);
    if (row.bodyHistoryStart !== undefined) chapter.bodyHistoryStart = integer(row.bodyHistoryStart, '正文历史起点', 1, chapter.version);
    if (row.writingBrief !== undefined) chapter.writingBrief = text(row.writingBrief, '写作要求', 10000);
    if (row.segmentId !== undefined) chapter.segmentId = row.segmentId === '' ? '' : identifier(row.segmentId);
    if (row.planVersion !== undefined) chapter.planVersion = integer(row.planVersion, '计划版本');
    if (isFormal(value) && row.planMeta !== undefined) {
      const meta = object(row.planMeta, '计划章节资料');
      chapter.planMeta = { relativeTime: integer(meta.relativeTime, '相对时间', 1), placeId: identifier(meta.placeId),
        threadIds: array(meta.threadIds, '章节伏笔').map(identifier), mustDeliver: text(meta.mustDeliver, '必交付'), hold: text(meta.hold, '留白'),
        actions: array(meta.actions, '关键动作').map(item => { const row = object(item, '关键动作'); return { actorId: identifier(row.actorId), action: text(row.action, '动作'), cause: text(row.cause, '因果') }; }) };
    }
    if (row.povId) {
      if (!characters.has(row.povId)) invalid('章节视角');
      chapter.povId = row.povId;
    }
    if (row.pendingDraft != null) {
      const draft = object(row.pendingDraft, '待审稿');
      if (draft.kind !== 'draft' || draft.projectId !== book.id || draft.chapterId !== row.id) invalid('待审稿归属');
      const whole = draft.contextVersion === 4;
      if (whole && !isFormal(value)) invalid('正式待审稿归属');
      const after = text(draft.after, '待审稿新增内容', whole ? 4000000 : 8000, true);
      const revision = integer(draft.revision, '待审稿版本');
      const body = text(draft.body, '待审稿正文', 4010000);
      const rewrite = draft.rewrite === true;
      if (whole ? body !== after || revision > chapter.version : rewrite ? body !== after || revision !== chapter.version : revision === chapter.version && body !== chapter.body + (chapter.body.trim() ? '\n\n' : '') + after) invalid('待审稿正文');
      if (draft.techniqueDigest !== undefined) text(draft.techniqueDigest, '待审稿技法摘要', 500);
      const pendingUsage = draft.techniquesUsed === undefined ? [] : normalizeTechniqueUsage(draft.techniquesUsed);
      const pendingOriginality = draft.originality === undefined ? null : normalizeOriginalityReport(draft.originality);
      chapter.pendingDraft = { revision, after, body, ...(rewrite ? { rewrite: true } : {}),
        ...(pendingUsage.length ? { techniquesUsed: pendingUsage } : {}),
        ...(pendingOriginality && pendingOriginality.findings.length ? { originality: pendingOriginality } : {}),
        ...(draft.migrationCheck != null ? { migrationCheck: normalizeMigrationCheck(draft.migrationCheck, '待审稿迁书检查', revision) } : {}) };
    }
    if (row.migrationCheck !== undefined) chapter.migrationCheck = normalizeMigrationCheck(row.migrationCheck, '迁书检查', chapter.version);
    if (row.techniquesUsed !== undefined) {
      const usage = normalizeTechniqueUsage(row.techniquesUsed);
      if (usage.length) chapter.techniquesUsed = usage;
    }
    if (row.originality !== undefined) {
      const report = normalizeOriginalityReport(row.originality);
      if (report && report.findings.length) chapter.originality = report;
    }
    if (row.preparationStale !== undefined) {
      const stale = object(row.preparationStale, '旧筹备标记');
      const at = text(stale.at, '旧筹备标记时间', 80, true);
      if (!Number.isFinite(Date.parse(at))) invalid('旧筹备标记时间');
      chapter.preparationStale = { fromVersion: integer(stale.fromVersion, '旧筹备计划版本', 0, 100000), at,
        ...(typeof stale.reason === 'string' && stale.reason ? { reason: text(stale.reason, '旧筹备标记说明', 400) } : {}) };
    }
    if (row.migrationReview !== undefined) {
      const review = object(row.migrationReview, '迁书评审');
      const revision = integer(review.revision, '迁书评审版本', 0, chapter.version);
      const at = text(review.at, '迁书评审时间', 80, true);
      if (!Number.isFinite(Date.parse(at))) invalid('迁书评审时间');
      chapter.migrationReview = { revision, at, text: text(review.text, '迁书评审建议', 12000, true) };
    }
    if (row.aiReview != null) {
      const review = object(row.aiReview, '审阅建议');
      chapter.aiReview = { key: text(review.key, '审阅依据', 550000), text: text(review.text, '审阅建议', 10000) };
    }
    if (row.paragraphs !== undefined) {
      chapter.paragraphs = records(row.paragraphs, '审阅段落', (item) => ({ text: text(item.text, '段落文本', 4000000, true), finalized: item.finalized === true }), 50000);
    }
    if (row.characterStates !== undefined) {
      const stored = object(row.characterStates, '角色状态');
      chapter.characterStates = { revision: integer(stored.revision, '角色状态版本', 0, chapter.version),
        entries: array(stored.entries ?? [], '角色状态', 20).map(item => {
          const line = object(item, '角色状态');
          return { name: text(line.name, '角色状态', 80, true),
            ...Object.fromEntries(characterStateFields.map(key => [key, text(line[key] ?? '', '角色状态', 240)])), quote: text(line.quote, '角色状态', 400, true) };
        }) };
    }
    if (row.characterMentions !== undefined) {
      const stored = object(row.characterMentions, '他人转述');
      chapter.characterMentions = { revision: integer(stored.revision, '他人转述版本', 0, chapter.version),
        entries: array(stored.entries ?? [], '他人转述', 20).map(item => {
          const line = object(item, '他人转述');
          return { name: text(line.name, '他人转述', 80, true), by: text(line.by ?? '', '他人转述', 80), clue: text(line.clue ?? '', '他人转述', 240), quote: text(line.quote, '他人转述', 400, true) };
        }) };
    }
    if (row.paragraphsBodyHash !== undefined) chapter.paragraphsBodyHash = text(row.paragraphsBodyHash, '段落指纹', 80, true);
    if (row.prepReread !== undefined) {
      const rr = object(row.prepReread, '重读记录');
      chapter.prepReread = { bodyFingerprint: text(rr.bodyFingerprint, '重读指纹', 64, true), version: integer(rr.version, '重读版本', 0, chapter.version), planVersion: integer(rr.planVersion ?? 0, '重读计划版本', 0, 100000), at: text(rr.at ?? '', '重读时间', 80), ...(rr.proposalBatchId !== undefined ? { proposalBatchId: text(rr.proposalBatchId, '重读批次', 120) } : {}) };
    }
    if (row.prepRereadInvalid !== undefined) {
      const inv = object(row.prepRereadInvalid, '重读失效');
      chapter.prepRereadInvalid = { at: text(inv.at ?? '', '失效时间', 80), reason: text(inv.reason ?? '', '失效原因', 500) };
    }
    if (row.supplement !== undefined) {
      const sup = object(row.supplement, '补充正文记录');
      chapter.supplement = { at: text(sup.at ?? '', '补充时间', 80), source: text(sup.source ?? 'supplement', '补充来源', 40), mode: pick(sup.mode ?? 'append', ['append', 'fill', 'new'], '补充方式'), chars: integer(sup.chars ?? 0, '补充字数', 0, 10000000) };
    }
    if (row.imported !== undefined) {
      const imported = object(row.imported, '导入章节');
      const sourceId = text(imported.sourceId, '导入章节来源', 256, true);
      const locked = pick(imported.locked, [true, false], '导入章节锁定');
      const initialFingerprint = text(imported.initialFingerprint, '导入章节指纹', 64, true);
      if (!/^[a-f0-9]{16}$/u.test(initialFingerprint)) invalid('导入章节指纹');
      chapter.imported = { sourceId, locked, initialFingerprint };
    }
    migrateLegacyDraft(chapter);
    if (isFormal(value) && chapter.state === '写作中' && chapter.body.trim()) chapter.state = '已完成';
    return chapter;
  });
  const chapterKeys = new Set(['', ...book.chapters.map((item) => item.id)]);
  if (value.lastChapterId !== undefined) {
    const key = text(value.lastChapterId, '继续位置', 128);
    book.lastChapterId = chapterKeys.has(key) ? key : book.chapters[0]?.id ?? '';
  }
  const chapterRef = (key, path) => { if (!chapterKeys.has(key)) invalid(path); return key; };
  book.threads = records(value.threads, '伏笔', (row) => ({ title: text(row.title, '伏笔名称', 1000, true),
    clue: text(row.clue ?? '', '线索'), secret: text(row.secret ?? '', '真相'), status: pick(row.status, threadStages, '伏笔状态'),
    setupId: chapterRef(row.setupId ?? '', '埋设章节'), payoffId: chapterRef(row.payoffId ?? '', '计划回收章节'), actualId: chapterRef(row.actualId ?? '', '实际回收章节'),
    ...(isFormal(value) && row.closureIntent !== undefined ? { closureIntent: pick(row.closureIntent, ['close', 'carry'], '伏笔收束方式') } : {}) }));
  if (value.facts !== undefined) {
    const links = new Set(['', ...book.threads.map((item) => item.id)]);
    book.facts = records(value.facts, '事实账本', (row) => {
      const scope = pick(row.scope, factScopes, '事实可见范围');
      const threadId = row.threadId ?? '';
      const knownBy = array(row.knownBy ?? [], '知情人物');
      const subjectIds = array(row.subjectIds ?? [], '事实关联资料');
      if (!row.chapterId || !links.has(threadId) || knownBy.some((key) => !characters.has(key)) || subjectIds.some((key) => !entries.has(key)) || (scope === '指定视角' && !knownBy.length)) invalid('事实归属');
      return { kind: pick(row.kind, factKinds, '事实分类'), claim: text(row.claim, '事实表述', 400, true), quote: text(row.quote, '事实证据', 400, true),
        chapterId: chapterRef(row.chapterId, '事实出处'), revision: integer(row.revision, '事实版本'), subjectIds, scope, knownBy, threadId };
    });
  }
  const chapterIdSet = new Set(book.chapters.map((item) => item.id));
  if (value.references !== undefined) book.references = normalizeReferences(value.references);
  const referenceIdSet = new Set((book.references ?? []).map((item) => item.id));
  if (value.prepProvenance !== undefined) book.prepProvenance = normalizePrepProvenance(value.prepProvenance);
  if (value.prepProposals !== undefined) book.prepProposals = normalizePrepProposals(value.prepProposals, chapterIdSet, referenceIdSet);
  if (value.prepHistory !== undefined) book.prepHistory = normalizePrepHistory(value.prepHistory, chapterIdSet, referenceIdSet);
  if (value.prepObservations !== undefined) book.prepObservations = normalizePrepObservations(value.prepObservations, chapterIdSet, referenceIdSet);
  if (value.prepPendingReread !== undefined) book.prepPendingReread = normalizePrepPendingReread(value.prepPendingReread, chapterIdSet, referenceIdSet);
  if (value.review !== undefined) book.review = normalizeReview(value.review);
  if (value.rules !== undefined) book.rules = normalizeRules(value.rules);
  if (value.techniques !== undefined) book.techniques = normalizeTechniques(value.techniques, { chapterIds: new Set(book.chapters.map((item) => item.id)) });
  const migration = normalizeMigration(value.migration, book);
  if (migration) book.migration = migration;
  if (isFormal(value)) {
    normalizeProduction(value.production, book);
    normalizeWriting(value, book);
    remapCandidate(value, book);
    migrateLegacyWritingBatch(book);
  }
  return book;
}

const revisionKinds = ['accept', 'reject', 'undo-accept', 'undo-reject', 'hand-edit', 'rollback'];
const revisionDecisions = ['accepted', 'rejected', 'undone', 'hand-edit', 'rollback'];
const changeKinds = ['primary', 'collateral'];
const changeDecisions = ['pending', 'accepted', 'rejected'];

function nullableText(value, path, limit) {
  return value === null ? null : text(value, path, limit);
}

function normalizeReview(raw) {
  const value = object(raw, '审阅数据');
  const review = { version: integer(value.version ?? 1, '审阅数据版本', 1, 1000) };
  review.counters = Object.fromEntries(Object.entries(object(value.counters ?? {}, '审阅计数器'))
    .map(([key, count]) => [text(key, '计数器名', 40, true), integer(count, '计数', 0)]));
  review.annotations = records(value.annotations ?? [], '批注', (row) => {
    const fingerprints = Object.fromEntries(Object.entries(object(row.fingerprints, '批注指纹'))
      .map(([key, hash]) => [identifier(key), text(hash, '批注指纹', 80, true)]));
    if (!Object.keys(fingerprints).length) invalid('批注指纹');
    const annotation = {
      chapterId: identifier(row.chapterId),
      startParaId: identifier(row.startParaId),
      endParaId: identifier(row.endParaId),
      fingerprints,
      type: optionalPick(row.type, ANNOTATION_TYPES, '批注类型'),
      severity: optionalPick(row.severity, SEVERITIES, '批注严重度'),
      author: pick(row.author ?? 'human', ['human', 'auto'], '批注作者'),
      note: text(row.note ?? '', '批注说明', 8000),
      status: pick(row.status, STATUSES, '批注状态'),
      createdAt: text(row.createdAt, '批注时间', 80, true),
      updatedAt: text(row.updatedAt, '批注时间', 80, true)
    };
    if (Object.hasOwn(row, 'focus')) annotation.focus = row.focus === null ? null : { paraId: identifier(row.focus.paraId), text: text(row.focus.text, '焦点句', 8000, true) };
    if (Object.hasOwn(row, 'characterId')) annotation.characterId = nullableText(row.characterId, '关联角色', 200);
    if (Object.hasOwn(row, 'reference')) annotation.reference = row.reference === null ? null : { chapterId: identifier(row.reference.chapterId), paraId: identifier(row.reference.paraId) };
    if (Object.hasOwn(row, 'settingRef')) annotation.settingRef = row.settingRef === null ? null : { text: text(row.settingRef.text, '设定原文', 8000, true) };
    if (Object.hasOwn(row, 'staleReason')) annotation.staleReason = nullableText(row.staleReason, '失效原因', 400);
    if (Object.hasOwn(row, 'stalePrevStatus')) annotation.stalePrevStatus = row.stalePrevStatus === null ? null : pick(row.stalePrevStatus, STATUSES, '失效前状态');
    return annotation;
  }, 20000);
  review.proposals = records(value.proposals ?? [], '修订提案', (row) => {
    const proposal = {
      annotationId: identifier(row.annotationId),
      chapterId: identifier(row.chapterId),
      createdAt: text(row.createdAt, '提案时间', 80, true),
      providerId: text(row.providerId, '模型接口', 80, true),
      input: object(row.input, '提案输入'),
      changes: records(row.changes ?? [], '提案改动', (item) => {
        const change = {
          paraId: identifier(item.paraId),
          kind: pick(item.kind, changeKinds, '改动类型'),
          before: text(item.before, '改动前文本', 4000000),
          after: text(item.after, '改动后文本', 4000000),
          reason: text(item.reason, '改动理由', 8000),
          decision: pick(item.decision, changeDecisions, '改动决策')
        };
        if (Object.hasOwn(item, 'decidedAt')) change.decidedAt = nullableText(item.decidedAt, '决策时间', 80);
        if (Object.hasOwn(item, 'rejectReason')) change.rejectReason = nullableText(item.rejectReason, '拒绝理由', 2000);
        return change;
      }, 200),
      impact: object(row.impact, '影响面'),
      cannotSatisfy: nullableText(row.cannotSatisfy ?? null, '无法满足的说明', 4000),
      needsWiderScope: row.needsWiderScope === true,
      invalidated: row.invalidated === true
    };
    if (Object.hasOwn(row, 'invalidatedBy')) proposal.invalidatedBy = nullableText(row.invalidatedBy, '失效来源', 40);
    if (Object.hasOwn(row, 'invalidatedReason')) proposal.invalidatedReason = nullableText(row.invalidatedReason, '失效原因', 400);
    return proposal;
  }, 20000);
  review.revisions = records(value.revisions ?? [], '修订记录', (row) => {
    const revision = {
      at: text(row.at, '记录时间', 80, true),
      kind: pick(row.kind, revisionKinds, '记录类型'),
      decision: pick(row.decision, revisionDecisions, '记录决策'),
      chapterId: identifier(row.chapterId),
      reason: text(row.reason ?? '', '记录理由', 8000),
      undone: row.undone === true
    };
    for (const [key, limit] of [['annotationId', 128], ['proposalId', 128], ['changeId', 128], ['paraId', 128], ['snapshotId', 128], ['undoOf', 128], ['providerId', 80]]) {
      if (Object.hasOwn(row, key)) revision[key] = nullableText(row[key], '记录字段', limit);
    }
    if (Object.hasOwn(row, 'before')) revision.before = nullableText(row.before, '替换前文本', 4000000);
    if (Object.hasOwn(row, 'after')) revision.after = nullableText(row.after, '替换后文本', 4000000);
    if (Object.hasOwn(row, 'undoneAt')) revision.undoneAt = nullableText(row.undoneAt, '撤销时间', 80);
    return revision;
  }, 50000);
  review.snapshots = records(value.snapshots ?? [], '章节快照', (row) => ({
    chapterId: identifier(row.chapterId),
    label: text(row.label, '快照说明', 400),
    createdAt: text(row.createdAt, '快照时间', 80, true),
    paragraphs: records(row.paragraphs ?? [], '快照段落', (item) => ({ text: text(item.text, '段落文本', 4000000, true), finalized: item.finalized === true }), 50000)
  }), 1000);
  review.settings = { provider: text(object(value.settings ?? {}, '审阅设置').provider ?? 'zhijian', '模型接口', 80, true) };
  return review;
}

function normalizeRules(raw) {
  const value = object(raw, '写作规则');
  const rules = { version: integer(value.version ?? 1, '写作规则版本', 1, 1000) };
  rules.counters = Object.fromEntries(Object.entries(object(value.counters ?? {}, '规则计数器'))
    .map(([key, count]) => [text(key, '计数器名', 40, true), integer(count, '计数', 0)]));
  rules.items = records(value.items ?? [], '写作规则', (row) => ({
    text: text(row.text, '规则内容', 600, true),
    enabled: row.enabled !== false,
    createdAt: text(row.createdAt, '规则创建时间', 80, true),
    updatedAt: text(row.updatedAt, '规则更新时间', 80, true)
  }), 60);
  const settings = object(value.settings ?? {}, '规则设置');
  rules.settings = { autoSuggest: settings.autoSuggest !== false, provider: text(settings.provider ?? 'zhijian', '规则模型接口', 80, true) };
  return rules;
}

// 导出正文与备份都从这里出，界面只负责触发；测试才对得上界面同一段文本。
// 改动记录随完整 JSON 备份走（换机不丢历史），按时间正序排列，导入时原记录先入、撤回记录后到。
export function exportText(book, format, changes = []) {
  if (format === 'txt') return `${book.title}\n\n${book.chapters.map((item, index) => `第 ${index + 1} 章 ${item.title}\n\n${item.body}`).join('\n\n')}`;
  // 迁书备份只带脱敏后的蓝图与新设定：来源路径、原文、批次笔记、指纹索引都不导出。
  const safe = structuredClone(book);
  if (safe.migration?.source) delete safe.migration.source.originPath;
  return JSON.stringify(changes.length ? { ...safe, changes: changes.filter(row => !(row.chapterVersion < book.chapters.find(chapter => chapter.id === row.chapterId)?.bodyHistoryStart)).reverse() } : safe, null, 2);
}

// 新账只写 AI 改动；白名单保留旧操作，旧备份里的作者记录仍能导入。
const changeSources = ['ai', 'author', 'batch', 'system'];
const changeOps = ['adopt', 'rewrite', 'rollback', 'restore', 'save-manuscript', 'review-accept', 'hand-edit', 'revert'];

// 可选字段：不认识就丢（与现有白名单同一风格），老备份没有这一段也照常导入。
function normalizeChanges(raw) {
  return array(raw ?? [], '改动记录', 20000).map((item) => {
    const row = object(item, '改动记录');
    const at = text(row.at, '改动记录时间', 80, true);
    if (!Number.isFinite(Date.parse(at))) invalid('改动记录时间');
    return { id: identifier(row.id), projectId: text(row.projectId, '改动记录作品', 128, true), chapterId: text(row.chapterId, '改动记录章节', 128, true), at,
      source: pick(row.source, changeSources, '改动来源'), op: pick(row.op, changeOps, '改动操作'), targetKind: pick(row.targetKind, ['chapter.body'], '改动目标'),
      targetId: text(row.targetId, '改动目标', 128, true), field: pick(row.field, ['body'], '改动字段'),
      before: text(row.before ?? '', '改动前文本', 4000000), after: text(row.after ?? '', '改动后文本', 4000000),
      beforeHash: text(row.beforeHash, '改动前指纹', 64, true), afterHash: text(row.afterHash, '改动后指纹', 64, true),
      batchId: text(row.batchId ?? '', '改动批次', 128), chapterVersion: integer(row.chapterVersion, '改动版本'), label: text(row.label ?? '', '改动说明', 200),
      ...(row.revertOf ? { revertOf: identifier(row.revertOf) } : {}) };
  });
}

export function parseBackup(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > maxBackup) throw new Error('备份过大，最多支持 32 MB。');
  let data;
  try { data = JSON.parse(raw.replace(/^\uFEFF/u, '')); }
  catch { throw new Error('不是有效的 JSON 备份。没有导入任何作品。'); }
  object(data, '备份');
  if (Object.hasOwn(data, 'schemaVersion') && ![1, 2].includes(data.schemaVersion)) invalid('工作区版本');
  // 单部作品备份没有工作区级的当前章节，回到该作品记录的继续位置。
  if (!Object.hasOwn(data, 'projects')) {
    const book = normalizeProject(data);
    const changes = normalizeChanges(data.changes);
    return { projects: [book], projectId: book.id, chapterId: book.lastChapterId ?? '', ...(changes.length ? { changes } : {}) };
  }
  const work = records(data.projects, '作品清单', (row) => normalizeProject(row), 250);
  if (!work.length) invalid('作品清单');
  const selected = work.find((item) => item.id === data.projectId) ?? work[0];
  const changes = normalizeChanges(data.changes);
  return { projects: work, projectId: selected.id, chapterId: selected.chapters.some((item) => item.id === data.chapterId) ? data.chapterId : '',
    ...(changes.length ? { changes } : {}) };
}

function fingerprint(book) {
  const canonical = normalizeProject(book);
  canonical.id = '_';
  delete canonical.updatedAt;
  delete canonical.lastChapterId;
  remapCandidate(book, canonical);
  return JSON.stringify(canonical);
}

export function mergeBackup(current, backup, makeId = id) {
  const projects = [...current.projects];
  const keys = new Set(projects.map((item) => item.id));
  const signatures = new Set(projects.map(fingerprint));
  const renamed = new Map();
  let added = 0;
  let copied = 0;
  let skipped = 0;
  let active = '';
  for (const original of backup.projects) {
    const signature = fingerprint(original);
    if (signatures.has(signature)) { skipped++; continue; }
    const book = structuredClone(original);
    if (keys.has(book.id)) {
      book.id = makeId();
      renamed.set(original.id, book.id);
      remapCandidate(original, book);
      copied++;
    }
    keys.add(book.id);
    signatures.add(signature);
    projects.push(book);
    if (!active || original.id === backup.projectId) active = book.id;
    added++;
  }
  const book = projects.find((item) => item.id === active);
  // 改动记录跟着作品走：换了新 id 的副本一起改归属，没导进来的作品的行不带。
  const known = new Set(projects.map((item) => item.id));
  const changes = (backup.changes ?? []).map((row) => ({ ...row, projectId: renamed.get(row.projectId) ?? row.projectId })).filter((row) => known.has(row.projectId));
  return { added, copied, skipped, ...(changes.length ? { changes } : {}), db: { projects, projectId: book?.id ?? current.projectId,
    chapterId: book?.chapters.find((item) => item.id === (book.lastChapterId || backup.chapterId))?.id ?? book?.chapters[0]?.id ?? (book ? '' : current.chapterId) } };
}

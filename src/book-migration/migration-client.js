import { failureCode, transportFailureCopy } from '../model-access/failures.js';
import { parseReplyJson, repairReplyQuotes } from '../model-access/reply-json.js';
import { dialogCopy } from '../shared/ui/dialog.js';
import { preparationEditLocked, preparationLockMessage } from '../project/formal-production.js';
import {
  bindChapterTargets, buildExtractBatches, checkPlanLeak, checkProfileLeak, checkCandidateBody, computeChapterTargets, confirmProfile,
  estimateMigrationCalls, forbiddenTerms, mappingDraftText, migrationAnalysisStatus, migrationModeLabel, migrationSourceCostNote, migrationStage, migrationStepOf, MIGRATION_STEP_LABELS,
  currentMigrationCheck, normalizeMappingDraft, normalizeProfile, normalizeSettings, normalizeSettingsAnnotations, profileCore, rhythmComparison, stableHash, syncMigrationTarget, PROFILE_LIMITS,
  SETTINGS_AI_FIELDS, SETTINGS_LIMITS, SETTINGS_IDEA_LIMIT, SETTINGS_ANNOTATION_FIELDS, SETTINGS_ANNOTATION_LIMITS,
  settingsMissingAiFields, settingsAiTargets, validateAiSettingsReply,
} from './migration-model.mjs';
import { MIGRATION_CHECK_CARDS, renderMigrationCard } from './migration-view.js';

const MAX_BATCH_CHARS = 30000;
const MERGE_INPUT_LIMIT = 45000;

const unwrap = async (promise, message = '本机旧书操作失败。') => {
  const result = await promise;
  if (!result?.ok) throw new Error(result?.error || message);
  return result.value;
};

export function parseMigrationJson(raw, task = 'migration') {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.text === 'string' && Object.keys(raw).length === 1 && /migration-/.test(task)) {
    // formal tasks return raw strings; migration replies may also arrive as objects.
  }
  let value = raw;
  if (typeof raw === 'string') {
    let parsed = parseReplyJson(raw, { allowArray: true });
    if (!parsed.value) {
      const repaired = repairReplyQuotes(raw);
      if (repaired !== raw) parsed = parseReplyJson(repaired, { allowArray: true });
    }
    if (!parsed.value) throw Object.assign(new Error('模型回包不是合法 JSON。'), { failureCode: 'syntax' });
    value = parsed.value;
  }
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, 'text') && typeof value.text === 'string' && Object.keys(value).length === 1) return parseMigrationJson(value.text, task);
    if (Object.hasOwn(value, 'result') && value.result !== undefined && Object.keys(value).filter(k => !['result','errors'].includes(k)).length === 0) return value.result;
    return value;
  }
  throw Object.assign(new Error('模型回包格式无效。'), { failureCode: 'structure' });
}

function extractNotesFrom(result) {
  const list = Array.isArray(result?.notes) ? result.notes : Array.isArray(result) ? result : [];
  return list.filter(item => item && typeof item === 'object').map((item) => {
    const copy = {};
    for (const key of ['chapter','part','of','function','conflict','turn','hookIn','hookOut','intensity','emotion','emotions','payoffTypes','characters','threads','exitState','notes']) {
      if (Object.hasOwn(item, key)) copy[key] = item[key];
    }
    return copy;
  });
}

function normalizeMerged(result) {
  const obj = result && typeof result === 'object' ? (result.analysis ?? result.result ?? result) : {};
  const arr = value => Array.isArray(value) ? value : value == null ? [] : [value];
  return {
    segments: arr(obj.segments), rhythm: arr(obj.rhythm ?? obj.chapters ?? obj.chapterRhythm),
    payoffChains: arr(obj.payoffChains ?? obj.payoff_chains), roleSlots: arr(obj.roleSlots ?? obj.role_slots),
    relationArcs: arr(obj.relationArcs ?? obj.relation_arcs), knowledgeGaps: arr(obj.knowledgeGaps ?? obj.knowledge_gaps ?? obj.knowledge?.gaps),
    exclusiveNames: arr(obj.exclusiveNames ?? obj.exclusive_names ?? obj.names).map(x => typeof x === 'string' ? x : x?.name).filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()).slice(0, 300),
    openItems: arr(obj.openItems ?? obj.open_items), summary: typeof obj.summary === 'string' ? obj.summary.slice(0, 2000) : '',
  };
}

function jsonBytes(value) { return new TextEncoder().encode(JSON.stringify(value)).length; }

function groupByJson(items, limit) {
  const groups = [];
  let current = [];
  for (const item of items) {
    const next = [...current, item];
    if (current.length && jsonBytes(next) > limit) { groups.push(current); current = [item]; }
    else current = next;
  }
  if (current.length) groups.push(current);
  return groups;
}

function genericFailure(error) {
  const code = failureCode(error?.failureCode);
  const [happened] = transportFailureCopy(code, error?.transportHint);
  // 未分类失败（如密钥无法解开、本机保存失败）只保留简短原因，不用笼统文案盖住。
  const detail = code === 'operation' && typeof error?.message === 'string' ? error.message.trim() : '';
  const reason = detail ? detail.slice(0, 120) : happened;
  return reason + ' AI 读书进度已保存在本机，可点「继续读书」重试；已发出的调用可能已计费。';
}

function aiFillFailure(error) {
  const code = failureCode(error?.failureCode);
  if (['syntax', 'structure', 'semantic'].includes(code)) {
    const detail = typeof error?.message === 'string' ? error.message.trim().slice(0, 160) : '';
    return (detail || transportFailureCopy(code, error?.transportHint)[0]) + ' 原有内容未改动，可再点一次 AI 补全重试。';
  }
  const [happened] = transportFailureCopy(code, error?.transportHint);
  const detail = code === 'operation' && typeof error?.message === 'string' && error.message.trim() ? error.message.trim().slice(0, 120) : '';
  return (detail || happened) + ' 原有内容未改动，可再点一次 AI 补全重试；已发出的调用可能已计费。';
}

// 生成前缺项：在共享字段块上标出 aria-invalid 并展开缺项说明；不重绘页面，避免丢掉已输入内容。
function markMissingSettings(ids) {
  if (typeof document === 'undefined') return;
  let first = null;
  for (const id of ids) {
    const input = document.getElementById(id);
    if (!input) continue;
    const details = input.closest?.('details');
    if (details) details.open = true;
    input.setAttribute('aria-invalid', 'true');
    const error = input.closest?.('.ui-field')?.querySelector('.ui-field-error');
    if (error) error.hidden = false;
    if (!first) first = input;
  }
  first?.scrollIntoView?.({ block: 'center' });
  first?.focus();
}

// 设定字段与可编辑卡片：键名沿用模型字段，DOM id 沿用既有入口，便于回归与外部引用。
const SETTINGS_FIELD_INPUTS = Object.freeze({
  idea: 'migration-idea', newGenre: 'migration-new-genre', premise: 'migration-premise',
  worldDirection: 'migration-world-direction', protagonist: 'migration-protagonist',
  characters: 'migration-characters', forbidden: 'migration-forbidden', strategy: 'migration-strategy',
});

export function createMigrationController({ desktop, generate, roleLineLabel, notice, render, resetScroll, showDialog, saveBook, updateBook, getBook, getCurrentChapter, canDraft, editLocked, taskCenter }) {
  // 进入或离开预览等整块切换时回到页首，避免沿用旧滚动位置把标题与步骤条切掉。
  const rerender = (top = false) => { if (top && typeof resetScroll === 'function') resetScroll(); render(); };
  const states = new Map();
  const guards = new Map();
  const jobs = new Map();
  const analysisTasks = new Map();

  function taskFailure(error, fallback = '这一步没有完成。') {
    const code = failureCode(error?.failureCode);
    const [happened] = transportFailureCopy(code, error?.transportHint);
    const detail = code === 'operation' && typeof error?.message === 'string' ? error.message.trim().slice(0, 120) : '';
    return { code, message: detail || (typeof error?.message === 'string' && !/^(AbortError|aborted)$/i.test(error.message.trim()) ? error.message.trim().slice(0, 120) : '') || happened || fallback,
      ...(error?.transportHint && { transportHint: error.transportHint }), ...(error?.diagnostic && { diagnostic: error.diagnostic }) };
  }

  function pauseAnalysis(bookId) {
    const job = jobs.get(bookId);
    if (!job) return false;
    job.controller.abort();
    return true;
  }

  const uiOf = (book) => {
    let ui = states.get(book.id);
    if (!ui) { ui = { step: 0, preview: null, working: null, previewToken: null, commitMode: 'new', splitAt: null, reference: null, chapters: null, copyMissing: false, hydrating: false, mapBusy: false, aiFillBusy: false, aiFillError: '', reviewBusy: false, busy: false, profileTab: '', settingsView: 'choose', settingsMode: 'self', settingsEditingCard: '', annotationDraft: null }; states.set(book.id, ui); }
    return ui;
  };
  const here = book => Boolean(book);
  const migrationRoleLabel = () => (typeof roleLineLabel === 'function' ? roleLineLabel('migration') : '') || '';
  function analysisFields(book) {
    const analysis = book.migration.analysis, status = migrationAnalysisStatus(analysis);
    return { phase: status.phase, progress: { percent: status.percent, done: status.done, total: status.total, callsUsed: analysis?.usedCalls ?? 0 } };
  }
  function updateAnalysisTask(book) {
    const id = analysisTasks.get(book.id);
    if (id) taskCenter?.update?.(id, analysisFields(book));
  }
  function syncAnalysis(book) {
    updateAnalysisTask(book);
    if (here(book)) render();
  }
  const planLocked = book => Boolean(book?.production?.plan);

  async function ensureChapters(book, force = false) {
    const ui = uiOf(book);
    const sourceId = book.migration?.source?.sourceId;
    if (!sourceId) return null;
    if (ui.chapters && !force && ui.chaptersSource === sourceId) return ui.chapters;
    if (!desktop?.migrationIndex) { ui.chapters = null; ui.chaptersSource = sourceId; return null; }
    try {
      const stored = await unwrap(desktop.migrationIndex(book.id), '无法读取本机切章索引。');
      ui.chapters = Array.isArray(stored?.chapters) ? stored.chapters : null;
      ui.chaptersSource = sourceId;
      return ui.chapters;
    } catch { ui.chapters = null; ui.chaptersSource = sourceId; return null; }
  }

  function clearGuard(bookId) { guards.delete(bookId); }

  async function guardFor(book) {
    if (guards.has(book.id)) return guards.get(book.id);
    if (!desktop?.migrationGuard) { const fallback = { available: false, sourceText: '', forbidden: [] }; guards.set(book.id, fallback); return fallback; }
    try {
      const value = await unwrap(desktop.migrationGuard(book.id), '无法读取本机旧书副本。');
      const guard = { available: Boolean(value?.available), sourceText: typeof value?.sourceText === 'string' ? value.sourceText : '', forbidden: Array.isArray(value?.forbidden) ? value.forbidden : [] };
      guards.set(book.id, guard);
      return guard;
    } catch { const fallback = { available: false, sourceText: '', forbidden: [] }; guards.set(book.id, fallback); return fallback; }
  }

  function recordModel(book, task, role = 'migration') {
    const provenance = (book.migration.provenance ??= { models: [], checks: [], analysisBatches: [] });
    const models = provenance.models ??= [];
    models.unshift({ task, role, lineLabel: role === 'migration' ? (roleLineLabel('migration') || '') : (roleLineLabel('review') || ''), at: new Date().toISOString() });
    if (models.length > 60) models.splice(60);
  }

  function hydrate(book) {
    const m = book.migration, ui = uiOf(book);
    if (!m?.source?.sourceId || ui.hydrating) return;
    if (ui.chaptersSource !== m.source.sourceId) {
      ui.hydrating = true;
      const sourceId = m.source.sourceId;
      void (async () => {
        try {
          if (m.source.copyState !== 'cleared' && desktop?.migrationSourceStatus) {
            try { const status = await unwrap(desktop.migrationSourceStatus(book.id)); ui.copyMissing = !status?.exists || !status?.verified; } catch { ui.copyMissing = true; }
          } else ui.copyMissing = false;
          if (m.source.copyState !== 'cleared') await ensureChapters(book, true);
          else { ui.chapters = null; ui.chaptersSource = sourceId; }
        } finally {
          ui.hydrating = false;
          if (getCurrentChapter && here(book) && book.migration === m) render();
        }
      })();
    }
  }

  function planWindow(book) {
    const p = book.production, mode = p.mode;
    if (mode === 'migrationSource') return { costNote: migrationSourceCostNote(p.targetCount || book.migration.source?.chapterCount || 0), migrationSource: true };
    const labels = { formal20: '20 章', formal60: '60 章', formal80: '80 章' };
    return { costNote: '沿用「' + (labels[mode] ?? mode) + '」档：AI 调用按实际次数统计（AI 读书另计）；生成只带旧书结构要点，不带原文。', migrationSource: false };
  }

  // 单一权威来源：已确认读 confirmedMapping；确认前读 settingsSeed，旧数据才回退 mapping.settings。
  function currentSettings(book) {
    const m = book.migration;
    const confirmed = m.confirmedMapping;
    if (confirmed?.confirmedAt) return normalizeSettings(pickSettings(confirmed));
    if (m.settingsSeed) return normalizeSettings(m.settingsSeed);
    if (m.mapping?.settings) return normalizeSettings(m.mapping.settings);
    return normalizeSettings({});
  }
  function mappingForProfile(book) {
    const mapped = book.migration.mapping, profile = book.migration.profile;
    return mapped && profile?.hash && mapped.profileHash === profile.hash ? mapped : null;
  }
  function showingCheck(book) {
    const ui = uiOf(book), m = book.migration;
    return Boolean(m.confirmedMapping?.confirmedAt || mappingForProfile(book) || ui.settingsView === 'read');
  }
  function pickSettings(source) {
    return normalizeSettings({ idea: source.idea, newGenre: source.newGenre, premise: source.premise, worldDirection: source.worldDirection, protagonist: source.protagonist, characters: source.characters, forbidden: source.forbidden, strategy: source.strategy });
  }
  function normalizeSources(raw) {
    const out = {};
    for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
      if (value === 'ai' || value === 'user') out[key] = value;
    }
    return out;
  }
  // 分页面后某些字段不会同时渲染：只覆盖 DOM 中实际存在的字段，其余从种子/草稿合并，绝不读空。
  function readSettingsFromDom(book, { skip = [], markUser = true } = {}) {
    if (typeof document === 'undefined') return null;
    const ui = uiOf(book);
    const base = currentSettings(book, ui);
    const next = { ...base };
    const changed = [];
    let found = false;
    for (const [key, id] of Object.entries(SETTINGS_FIELD_INPUTS)) {
      if (skip.includes(key)) continue;
      const input = document.getElementById(id);
      if (!input) continue;
      found = true;
      const raw = typeof input.value === 'string' ? input.value : (input.innerText ?? input.textContent ?? '');
      const value = input.isContentEditable ? raw.replace(/\r\n?/gu, '\n') : raw;
      if (value !== String(base[key] ?? '')) changed.push(key);
      next[key] = value;
    }
    if (!found) return null;
    const normalized = normalizeSettings(next);
    if (markUser && !planLocked(book) && changed.length) {
      const sources = { ...normalizeSources(book.migration.settingsSources) };
      let dirty = false;
      for (const key of changed) {
        if (normalized[key]) { if (sources[key] !== 'user') { sources[key] = 'user'; dirty = true; } }
        else if (sources[key]) { delete sources[key]; dirty = true; }
      }
      if (dirty) book.migration.settingsSources = sources;
    }
    return normalized;
  }
  function collectSettingsFromDom(book, options = {}) {
    const settings = readSettingsFromDom(book, options);
    if (settings && !planLocked(book)) book.migration.settingsSeed = settings;
    return settings;
  }

  function buildVm(book) {
    const ui = uiOf(book), m = book.migration, stage = migrationStage(book);
    hydrate(book);
    const derivedStep = migrationStepOf(stage);
    const step = ui.step || derivedStep;
    const chapters = ui.chapters;
    const estimate = stage !== 'import' && chapters ? estimateMigrationCalls(chapters) : null;
    const profile = m.profile ?? null;
    const analysis = m.analysis ?? null;
    const settings = currentSettings(book, ui);
    const settingsMode = ['self', 'ai', 'hybrid'].includes(ui.settingsMode) ? ui.settingsMode : 'self';
    const settingsSources = normalizeSources(m.settingsSources);
    const aiFillMissing = settingsAiTargets(settings, { sources: settingsSources, mode: settingsMode });
    const confirmed = m.confirmedMapping ?? null;
    const targetCount = book.production?.targetCount ?? 0;
    const targets = profile?.confirmedAt && targetCount ? computeChapterTargets(profile, targetCount, { sourceChapters: m.source?.chapterCount ?? 0 }) : null;
    const mapped = mappingForProfile(book);
    const draft = mapped ? normalizeMappingDraft(mapped.draft ?? {}) : null;
    const chapterNow = typeof getCurrentChapter === 'function' ? getCurrentChapter() : null;
    const checks = (book.chapters ?? []).map(c => c.migrationCheck).filter(Boolean);
    const vm = {
      book, stage, step: Math.max(1, Math.min(4, step)), derivedStep, production: book.production ?? {}, mode: book.production?.mode,
      source: m.source ?? null, profile, analysis, confirmedMapping: confirmed, mappingDraft: draft, mappingForm: settings,
      settingsView: ['choose', 'form', 'read'].includes(ui.settingsView) ? ui.settingsView : 'choose',
      settingsMode,
      settingsEditingCard: ui.settingsEditingCard || '',
      settingsSources, annotations: normalizeSettingsAnnotations(m.annotations), annotationDraft: ui.annotationDraft || null,
      mappingWarning: mapped?.warning || '', mapError: mapped?.mapError || '', planLocked: planLocked(book), profileLocked: Boolean(profile || confirmed?.confirmedAt),
      copyMissing: ui.copyMissing, desktop: Boolean(desktop?.migrationChooseSource), busy: ui.busy, mapBusy: ui.mapBusy, aiFillBusy: Boolean(ui.aiFillBusy), aiFillError: ui.aiFillError || '', aiFillMissing, reviewBusy: ui.reviewBusy,
      analyzing: analysis?.state === 'running' || Boolean(ui.starting), analysisStatus: ui.starting ? { ...migrationAnalysisStatus(analysis), phase: '准备 AI 读书' } : migrationAnalysisStatus(analysis), analysisStartedAt: analysis?.progress?.startedAt ?? '',
      preview: ui.preview, working: ui.working, commitMode: ui.preview ? (ui.preview.editingIndex ? 'index' : 'new') : 'new', splitAt: ui.splitAt, profileTab: ui.profileTab || '',
      reference: ui.reference, editIndex: Boolean(ui.preview?.editingIndex),
      chapters: ui.chapters, estimate, resumeAnalysis: Boolean(analysis && ['paused','failed'].includes(analysis.state)),
      migrationRouteLabel: migrationRoleLabel(), planWindow: planWindow(book),
      targetPreview: targets,
      mappingStale: Boolean(book.production?.plan && (book.production.plan.mappingVersion ?? 1) !== (book.migration.confirmedMapping?.mappingVersion ?? 1)),
      editLocked: typeof editLocked === 'function' ? Boolean(editLocked(book)) : preparationEditLocked(book, { busy: Boolean(ui.busy || ui.mapBusy || ui.aiFillBusy || ui.reviewBusy) }),
      chapterChecks: checks,
      checksSummary: checks.length ? { checked: checks.length, hard: checks.filter(c => c.hard).length, unavailable: checks.filter(c => c.available === false).length } : null,
      rhythmNotes: (book.production?.plan || book.production?.pendingPlan) ? rhythmComparison(book, book.production.plan ?? book.production.pendingPlan) : [],
      draftable: typeof canDraft === 'function' ? canDraft(book) : false,
      currentChapter: chapterNow ? { id: chapterNow.id, title: chapterNow.title, hasBody: Boolean(chapterNow.body?.trim()), review: chapterNow.migrationReview ?? null,
        check: currentMigrationCheck(chapterNow), staleCheck: Boolean(chapterNow.migrationCheck && !currentMigrationCheck(chapterNow)) } : null,
      canReview: Boolean(chapterNow?.body?.trim() && book.production?.plan),
    };
    vm.canReview &&= Boolean(vm.draftable);
    return vm;
  }

  function setStep(book, step) { uiOf(book).step = step; }

  function previewInfoFrom(result, editingIndex = false) {
    return { token: result.token ?? null, fileName: result.fileName, encoding: result.encoding, bytes: result.bytes, sha256: result.sha256,
      totalChapters: result.totalChapters ?? result.chapters?.length ?? 0, chapterCount: result.chapterCount, charCount: result.charCount,
      totalChars: result.totalChars, chapters: (result.chapters ?? []).map(c => ({ ...c })), warnings: result.warnings ?? [], editingIndex };
  }

  async function discardPreview(ui) {
    if (ui.previewToken && desktop?.migrationDiscardStage) { try { await unwrap(desktop.migrationDiscardStage(ui.previewToken)); } catch {} }
    ui.previewToken = null;
  }

  async function handleFileInput(file) {
    if (!file) return;
    const book = getBook?.();
    if (!book?.migration) return;
    if (!desktop?.migrationImportText) { notice('浏览器预览不能保存旧书；请在桌面版导入 TXT。'); return; }
    if (file.size > 8 * 1024 * 1024) { notice('文本超过 8 MiB，无法导入。'); return; }
    try {
      const buffer = await file.arrayBuffer();
      const result = await unwrap(desktop.migrationImportText(file.name, new Uint8Array(buffer)), '无法读取所选文本。');
      await acceptPreview(book, result);
    } catch (error) { notice(error.message); }
  }

  async function acceptPreview(book, result) {
    const ui = uiOf(book);
    await discardPreview(ui);
    ui.preview = previewInfoFrom(result);
    ui.working = ui.preview.chapters.map(c => ({ ...c }));
    ui.previewToken = result.token;
    ui.splitAt = null;
    ui.commitMode = 'new';
    ui.reference = null;
    ui.step = 1;
    rerender(true);
  }

  function splitWorking(ui, index, offset) {
    const row = ui.working[index];
    if (!row) return;
    const length = row.end - row.start;
    const cut = Math.max(1, Math.min(length - 1, Math.trunc(Number(offset) || Math.floor(length / 2))));
    const absolute = row.start + cut;
    if (absolute <= row.start || absolute >= row.end) return;
    const firstLength = absolute - row.start, total = length;
    const firstWords = Math.round((row.words || 0) * firstLength / total);
    const second = { ...row, start: absolute, title: row.title.slice(0, 76) + '（续）', words: Math.max(0, (row.words || 0) - firstWords), flags: [] };
    row.end = absolute; row.words = firstWords; row.chars = absolute - row.start; row.flags = [];
    ui.working.splice(index + 1, 0, second);
    ui.working = ui.working.map((item, i) => ({ ...item, index: i, chars: item.end - item.start }));
  }

  async function commitSource(book, ui, indexOnly) {
    if (!desktop?.migrationSaveSource && !indexOnly) { notice('当前为浏览器预览，保存旧书需在桌面版使用。'); return; }
    if (indexOnly && planLocked(book)) { notice('写作计划已可使用，章节和标题只能查看。'); return; }
    if (indexOnly && book.migration.profile) { notice('已生成旧书结构后不能直接修改章节；如需大改，请先删除旧书副本和 AI 读书结果，再重新导入。'); return; }
    if (!Array.isArray(ui.working) || !ui.working.length) return;
    ui.busy = true; render();
    try {
      const sourceId = book.migration.source?.sourceId || crypto.randomUUID();
      const result = indexOnly
        ? await unwrap(desktop.migrationSaveIndex(book.id, ui.working), '切章结果未能保存。')
        : await unwrap(desktop.migrationSaveSource({ projectId: book.id, sourceId, token: ui.previewToken, chapters: ui.working }), '旧书未能保存。');
      const source = { ...result.source, sourceId: book.migration.source?.sourceId || sourceId };
      // 快照只存轻量元数据，不存切章索引与原文。
      delete source.chapters;
      book.migration.source = source;
      ui.chapters = result.chapters;
      ui.chaptersSource = source.sourceId;
      ui.copyMissing = false;
      ui.preview = null; ui.working = null; ui.previewToken = null; ui.splitAt = null; ui.reference = null;
      syncMigrationTarget(book, result.chapters);
      clearGuard(book.id);
      ui.step = 2;
      ui.busy = false;
      if (typeof resetScroll === 'function') resetScroll();
      await saveBook(book);
      notice('已保存章节结果；旧书已保存在这台电脑的旧书资料里，原文件未改动。');
    } catch (error) { ui.busy = false; render(); notice(error.message); }
  }

  async function startAnalyzeFlow(book) {
    const ui = uiOf(book), m = book.migration, source = m.source;
    if (jobs.has(book.id) || ui.starting) return;
    if (!source?.sourceId) { notice('请先导入旧书 TXT。'); return; }
    if (source.copyState === 'cleared' || ui.copyMissing) { notice('旧书不在，请先在 ① 重新导入同一本旧书。'); return; }
    if (m.analysis && !['paused','failed'].includes(m.analysis.state)) { notice('AI 读书正在进行或已结束。'); return; }
    if (m.profile && !m.profile.confirmedAt) { notice('旧书结构已生成，请核对并确认，或先在 ③ 前重新开始 AI 读书。'); return; }
    // 点击后先进入启动中状态，等待章节清单时也有反馈且不能重复触发。
    ui.starting = true;
    render();
    try {
      const chapters = await ensureChapters(book);
      if (!chapters?.length) { notice('无法读取章节清单，请重新导入旧书。'); return; }
      if (!m.analysis) m.analysis = { usedCalls: 0, reviewCalls: 0, state: 'queued', reason: '', progress: {} };
      delete m.analysis.callLimit;
      void runAnalysis(book);
    } finally {
      ui.starting = false;
      if (here(book) && !jobs.has(book.id)) render();
    }
  }

  async function runAnalysis(book) {
    if (jobs.has(book.id)) return;
    const m = book.migration, source = m.source;
    const projectId = book.id, sourceId = source.sourceId;
    const ui = uiOf(book);
    const analysis = m.analysis;
    delete analysis.callLimit;
    const controller = new AbortController();
    const job = { controller, book };
    jobs.set(book.id, job);
    analysis.state = 'running'; delete analysis.reason; analysis.progress ??= {};
    analysis.progress.startedAt = new Date().toISOString();
    const signal = controller.signal;
    let finished = false;
    const stop = (state, reason) => { analysis.state = state; analysis.reason = reason; };
    const finishAnalysisTask = (status, extra = {}) => {
      const id = analysisTasks.get(book.id);
      if (id) taskCenter?.finish?.(id, { status, ...extra });
      analysisTasks.delete(book.id);
    };
    const paused = async (reason, state = signal.aborted ? 'paused' : 'failed', code = '') => {
      stop(state, reason);
      jobs.delete(book.id);
      updateAnalysisTask(book);
      finishAnalysisTask(state, { error: { code: code || (state === 'paused' ? 'paused' : 'operation'), message: reason } });
      await saveBook(book).catch(() => {});
    };
    const taskId = taskCenter?.start?.(book, {
      kind: 'migration-analysis', action: 'AI 读书', ...analysisFields(book),
      scope: book.title, target: { view: 'project', migration: true }, source: { type: 'migrationAnalysis' },
      capabilities: { pause: true, resume: { label: '继续读书', action: 'task-resume-migration' }, jump: { label: '查看' }, reader: true, phaseWhenSettled: true },
      handlers: { pause: (task) => {
        if (getBook()?.id !== task.projectId) { notice('请先打开该作品，再暂停 AI 读书。'); return; }
        pauseAnalysis(task.projectId);
      } },
      dedupeKey: 'migration-analysis:' + book.id,
    }) || null;
    if (taskId) analysisTasks.set(book.id, taskId);
    render();
    try {
      const chapters = await ensureChapters(book);
      if (!chapters?.length) return await paused('无法读取章节清单，请重新导入旧书。');
      await saveBook(book);
      const cacheGet = async key => { try { return await unwrap(desktop.migrationCacheGet(projectId, sourceId, key)); } catch { return null; } };
      const cacheSet = async (key, value) => { await unwrap(desktop.migrationCacheSet(projectId, sourceId, key, value), '无法保存 AI 读书中间结果。'); };
      const call = async (task, input) => {
        if (signal.aborted) throw Object.assign(new Error('已暂停'), { migrationStop: true, stopReason: '已暂停；已保存的批次保留，可点「继续读书」。' });
        analysis.usedCalls += 1;
        recordModel(book, task);
        updateAnalysisTask(book);
        await saveBook(book);
        try {
          const raw = await generate(task, input, signal);
          if (signal.aborted) throw Object.assign(new Error('已暂停'), { migrationStop: true, stopReason: '已暂停；已保存的批次保留，可点「继续读书」。' });
          return parseMigrationJson(raw, task);
        } catch (error) {
          if (signal.aborted) throw Object.assign(new Error('已暂停'), { migrationStop: true, stopReason: '已暂停；已保存的批次保留，可点「继续读书」。' });
          throw error;
        }
      };

      // 1) 片段抽取：只读原书范围，笔记只写侧车缓存。
      const batches = buildExtractBatches(chapters);
      analysis.progress.stage = 'extract';
      analysis.progress.extract = { done: 0, total: batches.length };
      syncAnalysis(book);
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const inputHash = stableHash(JSON.stringify([source.sha256, batch.pieces]));
        const cached = await cacheGet('extract-' + i);
        if (cached && cached.inputHash === inputHash && Array.isArray(cached.notes)) { analysis.progress.extract.done = i + 1; syncAnalysis(book); continue; }
        if (signal.aborted) return await paused('已暂停；已保存的批次保留，可点「继续读书」。', 'paused');
        const entries = [];
        for (const piece of batch.pieces) {
          const chapter = chapters.find(item => item.index === piece.chapterIndex);
          if (!chapter) continue;
          const text = await unwrap(desktop.migrationReadRange(projectId, sourceId, piece.start, piece.end), '无法读取旧书副本。');
          entries.push({ chapter: chapter.index + 1, title: chapter.title, part: piece.part, of: piece.of, text });
        }
        const result = await call('migration-extract', { projectId, batch: i + 1, total: batches.length, chapters: entries });
        const notes = extractNotesFrom(result);
        if (!notes.length) throw Object.assign(new Error('模型回包缺少章节笔记。'), { failureCode: 'structure' });
        await cacheSet('extract-' + i, { inputHash, notes, at: new Date().toISOString() });
        analysis.progress.extract.done = i + 1;
        updateAnalysisTask(book);
        await saveBook(book);
      }
      await saveBook(book).catch(() => {});

      // 2) 逐层合并笔记为叙事资产（只读结构化笔记，不重读原文）。
      const allNotes = [];
      for (let i = 0; i < batches.length; i++) {
        const cached = await cacheGet('extract-' + i);
        if (cached?.notes) allNotes.push(...cached.notes);
      }
      if (!allNotes.length) throw Object.assign(new Error('没有可合并的章节笔记。'), { failureCode: 'structure' });
      let levelItems = allNotes, level = 0, merged = null;
      analysis.progress.stage = 'merge';
      analysis.progress.merge = { done: 0, total: Math.max(1, Math.ceil(allNotes.length / 40)) };
      syncAnalysis(book);
      for (let guardLoop = 0; guardLoop < 12; guardLoop++) {
        const groups = groupByJson(levelItems, MERGE_INPUT_LIMIT);
        const outputs = [];
        for (let gi = 0; gi < groups.length; gi++) {
          const group = groups[gi];
          const key = 'merge-' + level + '-' + gi;
          const inputHash = stableHash(JSON.stringify(group));
          const cached = await cacheGet(key);
          if (cached && cached.inputHash === inputHash && cached.analysis) outputs.push(cached.analysis);
          else {
            const input = { projectId, level, part: gi + 1, parts: groups.length, partial: groups.length > 1 || level > 0, ...(level === 0 ? { notes: group } : { partials: group }) };
            const result = await call('migration-merge', input);
            const normalized = normalizeMerged(result);
            if (!normalized.segments.length && !normalized.payoffChains.length && !normalized.roleSlots.length && !normalized.rhythm.length) {
              throw Object.assign(new Error('合并结果缺少叙事资产。'), { failureCode: 'structure' });
            }
            await cacheSet(key, { inputHash, analysis: normalized, at: new Date().toISOString() });
            outputs.push(normalized);
          }
          analysis.progress.merge.done += 1;
          analysis.progress.merge.total = Math.max(analysis.progress.merge.total, analysis.progress.merge.done);
          updateAnalysisTask(book);
          await saveBook(book);
        }
        if (groups.length === 1) { merged = outputs[0]; break; }
        levelItems = outputs; level += 1;
      }
      if (!merged) throw Object.assign(new Error('合并层数过多，未得到旧书结构中间结果。'), { failureCode: 'structure' });
      const mergedForSave = { ...merged, exclusiveNames: merged.exclusiveNames.slice(0, 300) };
      await cacheSet('merged', { analysis: mergedForSave, at: new Date().toISOString() });
      const names = mergedForSave.exclusiveNames.slice(0, 300);

      // 3) 抽象蓝图 + 本地泄漏校验。
      analysis.progress.stage = 'abstract';
      syncAnalysis(book);
      const guard = await guardFor(book);
      if (!guard.available || !guard.sourceText) throw Object.assign(new Error('旧书副本不可用'), { migrationStop: true, stopReason: '旧书副本不可用，无法完成旧书结构检查；请重新导入同一本旧书。' });
      const forbidden = forbiddenTerms([], names);
      const mergedHash = stableHash(JSON.stringify(mergedForSave));
      const cachedAbstract = await cacheGet('abstract');
      let profile = null;
      if (cachedAbstract && cachedAbstract.inputHash === mergedHash && cachedAbstract.profile) {
        profile = normalizeProfile(cachedAbstract.profile);
        const leak = checkProfileLeak(profile, guard.sourceText, forbidden);
        if (!leak.hard) { /* reuse */ } else profile = null;
      }
      if (!profile) {
        let problem = '';
        for (let attempt = 0; attempt < 2 && !profile; attempt++) {
          const result = await call('migration-abstract', { projectId, analysis: mergedForSave, avoidNames: names, previousProblem: problem });
          const candidate = normalizeProfile(result);
          if (profileAllEmpty(candidate)) { problem = '上一次输出没有有效的旧书结构条目，请按固定字段输出完整的旧书结构。'; continue; }
          if (new TextEncoder().encode(JSON.stringify(candidate)).length > PROFILE_LIMITS.sizeBytes) {
            throw Object.assign(new Error('旧书结构过大'), { migrationStop: true, stopReason: '旧书结构超过保存上限（' + Math.round(PROFILE_LIMITS.sizeBytes / 1024) + ' KiB），未保存。' });
          }
          const leak = checkProfileLeak(candidate, guard.sourceText, forbidden);
          if (!leak.hard) { profile = candidate; break; }
          problem = '上一次输出与旧书原文重合或包含旧书专名（未通过检查）。请进一步抽象，不得出现旧书专名、原句或具体场景复述。';
        }
        if (!profile) {
          throw Object.assign(new Error('旧书结构未通过检查'), { migrationStop: true, stopReason: '旧书结构未通过检查（与旧书原文重合或含旧书专名），未保存。可点「继续读书」重试。' });
        }
        await cacheSet('abstract', { inputHash: mergedHash, profile, at: new Date().toISOString() });
      }
      await cacheSet('names', { names, at: new Date().toISOString() });
      profile.confirmedAt = null; profile.droppedIds = []; profile.note = '';
      book.migration.profile = profile;
      ui.profileTab = '';
      analysis.progress.abstract = { done: 1, total: 1 };
      analysis.state = 'done'; delete analysis.reason;
      finished = true;
      jobs.delete(book.id);
      updateAnalysisTask(book);
      finishAnalysisTask('done', { result: { summary: '旧书结构已生成，待你核对确认。' } });
      await saveBook(book);
      notice('旧书结构已生成，请核对并确认。');
    } catch (error) {
      if (jobs.get(book.id) === job) jobs.delete(book.id);
      if (error?.migrationStop) await paused(error.stopReason, error.stopState === 'paused' || signal.aborted ? 'paused' : 'failed', error.failureCode);
      else await paused(genericFailure(error), signal.aborted ? 'paused' : 'failed', error?.failureCode);
    } finally {
      if (jobs.get(book.id) === job) jobs.delete(book.id);
      if (getCurrentChapter && here(book)) render();
    }
  }

  function profileAllEmpty(profile) {
    return !(profile.structure?.segments?.length || profile.rhythm?.chapters?.length || profile.payoffChains?.length || profile.roleSlots?.length || profile.knowledge?.gaps?.length);
  }

  function activateProfileTab(book, key) {
    const profile = book.migration?.profile;
    if (!profile || profile.confirmedAt || !['segments', 'rhythm', 'chains', 'roles', 'gaps'].includes(key)) return;
    uiOf(book).profileTab = key;
    if (typeof document === 'undefined') return;
    const root = document.getElementById('migration-profile-tabs');
    if (!root) { render(); return; }
    // 只改可见性与 ARIA，不重绘：保留补充说明输入和全部勾选状态。
    for (const tab of root.querySelectorAll('[role="tab"]')) {
      const on = tab.dataset.value === key;
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.setAttribute('tabindex', on ? '0' : '-1');
      tab.classList.toggle('is-current', on);
    }
    for (const panel of root.querySelectorAll('[role="tabpanel"]')) panel.hidden = panel.dataset.profilePanel !== key;
    const current = root.querySelector('[data-profile-current]');
    const label = root.querySelector('[role="tab"][data-value="' + key + '"] .prep-tab-name');
    if (current && label) current.textContent = label.textContent;
  }

  async function confirmBlueprint(book) {
    const ui = uiOf(book), m = book.migration, profile = m.profile;
    if (!profile || profile.confirmedAt) return;
    if (planLocked(book)) { notice('写作计划已可使用，参考旧书资料只能查看。'); return; }
    const boxes = typeof document !== 'undefined' ? [...document.querySelectorAll('[data-migration-drop]')] : [];
    let dropped = Array.isArray(profile.droppedIds) ? profile.droppedIds : [];
    if (boxes.length) dropped = boxes.filter(box => !box.checked).map(box => box.dataset.migrationDrop);
    const note = typeof document !== 'undefined' ? (document.getElementById('migration-profile-note')?.value ?? profile.note ?? '') : (profile.note ?? '');
    ui.busy = true; render();
    try {
      const confirmed = confirmProfile(profile, { droppedIds: dropped, note, at: new Date().toISOString() });
      if (new TextEncoder().encode(JSON.stringify(confirmed)).length > PROFILE_LIMITS.sizeBytes) throw new Error('旧书结构超过保存上限，请剔除部分条目后再确认。');
      book.migration.profile = confirmed;
      if (!book.migration.confirmedMapping?.confirmedAt) { book.migration.mapping = null; }
      clearGuard(book.id);
      ui.step = 3; ui.busy = false;
      ui.settingsView = 'choose'; ui.settingsEditingCard = ''; ui.annotationDraft = null; ui.aiFillError = '';
      await saveBook(book);
      notice('旧书结构已确认；请填写新书设定。');
    } catch (error) { ui.busy = false; render(); notice(error.message); }
  }

  function mappingDraftFromBook(book) {
    return mappingForProfile(book);
  }

  function hasAnySettings(settings) {
    const values = settings ?? {};
    return ['idea', 'newGenre', 'premise', 'worldDirection', 'protagonist', 'characters'].some(key => String(values[key] ?? '').trim());
  }
  function hasMappingContent(draft) { return Boolean(mappingDraftText(draft).trim()); }

  function mapFailure(error) {
    const code = failureCode(error?.failureCode);
    const detail = typeof error?.message === 'string' ? error.message.trim().replace(/[。；\s]+$/u, '').slice(0, 120) : '';
    const [happened] = transportFailureCopy(code, error?.transportHint);
    return detail || happened || '生成新书设定未完成';
  }

  async function callSettingsAi(book, { current, missing, mode, sourcesBefore }) {
    const ui = uiOf(book), m = book.migration, profile = m.profile;
    m.analysis ??= { usedCalls: 0, reviewCalls: 0, state: 'done', progress: {} };
    const kept = SETTINGS_AI_FIELDS.filter(key => !missing.includes(key));
    const existing = Object.fromEntries(kept.map(key => [key, current[key]]));
    // 要重写的字段不把旧 AI 内容发给模型，避免旧稿被当成作者设定锚点；作者亲写的字段仍作为硬约束。
    const sentSettings = { ...current };
    for (const key of missing) sentSettings[key] = '';
    const settingsTaskId = taskCenter?.start?.(book, {
      kind: 'migration-settings',
      action: mode === 'hybrid' ? 'AI 生成新书设定' : mode === 'ai' ? 'AI 构思新书设定' : 'AI 补全新书设定',
      scope: book.title,
      phase: (mode === 'hybrid' ? '正在按你的输入生成 ' : mode === 'ai' ? '正在构思 ' : '正在补全 ') + missing.length + ' 项设定',
      progress: { label: missing.length + ' 项设定' },
      source: { type: 'migration-settings' },
      target: { view: 'project', migration: true },
      capabilities: {},
      dedupeKey: 'migration-settings:' + book.id + ':' + missing.slice().sort().join(','),
    }) || null;
    const finishSettingsTask = (status, extra = {}) => { if (settingsTaskId) taskCenter?.finish?.(settingsTaskId, { status, ...extra }); };
    ui.aiFillBusy = true; ui.aiFillError = ''; render();
    const analysis = m.analysis;
    delete analysis.callLimit;
    analysis.usedCalls += 1;
    recordModel(book, 'migration-settings');
    try {
      const guard = await guardFor(book);
      const avoid = forbiddenTerms(current.forbidden, guard?.forbidden ?? []);
      // 作者亲手写下的内容单独置顶随请求发送，提示词与模型先读作者内容，再生成其余字段。
      const authorBasis = Object.fromEntries([['idea', current.idea], ...kept.map(key => [key, current[key]])].filter(([, value]) => String(value ?? '').trim()));
      const input = {
        projectId: book.id, ...(Object.keys(authorBasis).length ? { authorBasis } : {}),
        profile: profileCore(profile), settings: sentSettings, existing, requestedFields: missing, avoidTerms: avoid,
        targetCount: book.production?.targetCount ?? 0, sourceChapters: m.source?.chapterCount ?? 0,
      };
      const raw = await generate('migration-settings', input);
      const result = parseMigrationJson(raw, 'migration-settings');
      const checked = validateAiSettingsReply(result, { requested: missing, forbidden: avoid, sourceText: guard?.available ? guard.sourceText : '' });
      if (!checked.ok) throw Object.assign(new Error(checked.reason), { failureCode: checked.code || 'structure' });
      const nextSettings = normalizeSettings({ ...current, ...checked.settings });
      // 已填字段与核心创意始终保留作者输入，即使模型多返回了这些键也不覆盖。
      for (const key of kept) nextSettings[key] = current[key];
      nextSettings.idea = current.idea;
      m.settingsSeed = nextSettings;
      if (m.mapping) m.mapping = { ...m.mapping, settings: nextSettings };
      // 记录每个字段来源，供 AI 目标判断与重试；切换视图/刷新后都保留。
      const sources = { ...sourcesBefore };
      for (const key of missing) if (nextSettings[key]) sources[key] = 'ai';
      if (mode === 'hybrid' && nextSettings.newGenre && !missing.includes('newGenre') && !sources.newGenre) sources.newGenre = 'user';
      if (nextSettings.idea) sources.idea = 'user'; else delete sources.idea;
      if (nextSettings.forbidden) sources.forbidden = 'user'; else delete sources.forbidden;
      m.settingsSources = sources;
      ui.aiFillBusy = false; ui.aiFillError = '';
      const keptCount = kept.filter(key => String(nextSettings[key] ?? '').trim()).length;
      const unit = mode === 'self' ? ' 个空白字段' : ' 项设定';
      finishSettingsTask('done', { result: { summary: '已生成或补全 ' + missing.length + unit + (keptCount ? '，保留已填写的 ' + keptCount + ' 项' : '') + '。' } });
      await saveBook(book).catch(() => {});
      return { ok: true, settings: nextSettings, keptCount };
    } catch (error) {
      ui.aiFillBusy = false;
      const reason = aiFillFailure(error);
      ui.aiFillError = reason;
      finishSettingsTask('failed', { error: taskFailure(error, reason) });
      render();
      await saveBook(book).catch(() => {});
      return { ok: false, error: reason };
    }
  }

  async function callMapAi(book, settings) {
    const ui = uiOf(book), m = book.migration, profile = m.profile;
    m.analysis ??= { usedCalls: 0, reviewCalls: 0, state: 'done', progress: {} };
    const mapTaskId = taskCenter?.start?.(book, {
      kind: 'migration-map', action: '生成新书设定', scope: book.title,
      phase: '正在生成新书设定', progress: { label: '新书设定' },
      source: { type: 'migration-map' }, target: { view: 'project', migration: true },
      capabilities: {}, dedupeKey: 'migration-map:' + book.id,
    }) || null;
    const finishMapTask = (status, extra = {}) => { if (mapTaskId) taskCenter?.finish?.(mapTaskId, { status, ...extra }); };
    const analysis = m.analysis;
    delete analysis.callLimit;
    analysis.usedCalls += 1;
    recordModel(book, 'migration-map');
    m.mappingRunning = true;
    ui.mapBusy = true;
    render();
    await saveBook(book).catch(() => {});
    try {
      const input = { projectId: book.id, profile: profileCore(profile), settings };
      const raw = await generate('migration-map', input);
      const result = parseMigrationJson(raw, 'migration-map');
      const draft = normalizeMappingDraft(result);
      if (!hasMappingContent(draft)) throw Object.assign(new Error('模型返回的新书设定缺少可用内容。'), { failureCode: 'structure' });
      let warning = '', findings = null;
      const guard = await guardFor(book);
      if (guard.available && guard.sourceText) {
        const leak = checkPlanLeak(mappingDraftText(draft), guard.sourceText, guard.forbidden, { minRun: 12 });
        findings = { hard: leak.hard, maxRun: leak.maxRun, ratio: leak.ratio, forbiddenCount: leak.forbiddenHits.length };
        if (leak.hard) warning = '新书设定与旧书原文存在重合或命中不想保留的内容，建议核对后再进入下一步。';
      }
      const previous = m.mapping;
      m.mapping = { version: (previous?.version ?? 0) + 1, profileHash: profile.hash, draft, warning, findings, settings: normalizeSettings(settings), generatedAt: new Date().toISOString() };
      m.settingsSeed = normalizeSettings(settings);
      delete m.mappingRunning;
      ui.mapBusy = false;
      ui.step = 3;
      finishMapTask('done', { result: { summary: '新书设定已生成。' } });
      return { ok: true, draft };
    } catch (error) {
      delete m.mappingRunning;
      ui.mapBusy = false;
      const reason = mapFailure(error);
      finishMapTask('failed', { error: taskFailure(error, reason) });
      const previous = m.mapping;
      const keepPrevious = Boolean(previous?.draft && hasMappingContent(previous.draft) && previous.profileHash === profile.hash);
      if (keepPrevious) {
        m.mapping = { ...previous, settings: normalizeSettings(settings), mapError: reason };
      } else if (hasAnySettings(settings)) {
        m.mapping = { ...(previous ?? {}), version: previous?.version ?? 0, profileHash: profile.hash, draft: normalizeMappingDraft({}),
          warning: '', findings: null, settings: normalizeSettings(settings), generatedAt: '', mapError: reason };
      } else if (m.mapping && !hasMappingContent(m.mapping.draft)) {
        delete m.mapping;
      }
      return { ok: false, error: reason };
    }
  }

  async function startGeneration(book) {
    const ui = uiOf(book), m = book.migration, profile = m.profile;
    if (ui.aiFillBusy || ui.mapBusy || ui.busy || ui.reviewBusy) return;
    if (!profile?.confirmedAt) { notice('请先确认旧书结构。'); return; }
    if (planLocked(book) && !m.confirmedMapping?.confirmedAt) { notice('写作计划已可使用，参考旧书资料只能查看。'); return; }
    const fromDom = readSettingsFromDom(book);
    const current = normalizeSettings(fromDom ?? currentSettings(book));
    const mode = ['self', 'ai', 'hybrid'].includes(ui.settingsMode) ? ui.settingsMode : 'self';
    if (mode === 'self') {
      const missing = [];
      if (!current.newGenre.trim()) missing.push('migration-new-genre');
      if (!current.premise.trim()) missing.push('migration-premise');
      if (missing.length) {
        if (!planLocked(book)) m.settingsSeed = current;
        markMissingSettings(missing);
        notice('请先填写新题材与新书的主线与结局；已定位到缺项字段。');
        return;
      }
    }
    if (!planLocked(book)) m.settingsSeed = current;
    ui.aiFillError = '';
    ui.settingsView = 'form';
    ui.settingsEditingCard = '';
    ui.annotationDraft = null;
    render();
    const sourcesBefore = normalizeSources(m.settingsSources);
    let settings = current;
    if (mode !== 'self') {
      const missing = settingsAiTargets(current, { sources: sourcesBefore, mode });
      if (missing.length) {
        const filled = await callSettingsAi(book, { current, missing, mode, sourcesBefore });
        if (!filled.ok) {
          ui.settingsView = 'form';
          render();
          await saveBook(book).catch(() => {});
          notice(filled.error);
          return;
        }
        settings = normalizeSettings(filled.settings);
      }
    }
    const mapped = await callMapAi(book, settings);
    if (mapped.ok) {
      ui.settingsView = 'read';
      ui.aiFillError = '';
      ui.step = 3;
      render();
      await saveBook(book).catch(() => {});
      notice('新书设定已生成' + (mode === 'self' ? '' : '，你写的设定已保留') + '。看一遍，想改哪里就点「修改」。');
    } else if (hasAnySettings(settings)) {
      ui.settingsView = 'read';
      ui.aiFillError = '';
      ui.step = 3;
      render();
      await saveBook(book).catch(() => {});
      notice('新书结构这次没有生成成功；你的设定已保留，可重试或直接下一步。');
    } else {
      ui.settingsView = 'form';
      ui.aiFillError = mapped.error;
      render();
      await saveBook(book).catch(() => {});
      notice(mapped.error + '；当前没有可用设定，请再试一次。');
    }
  }

  async function retryMap(book) {
    const ui = uiOf(book), m = book.migration;
    if (ui.aiFillBusy || ui.mapBusy || ui.busy || ui.reviewBusy) return;
    if (!m.profile?.confirmedAt) { notice('请先确认旧书结构。'); return; }
    const settings = currentSettings(book);
    const result = await callMapAi(book, settings);
    if (result.ok) notice('新书设定已重新生成。');
    else notice('新书设定仍未生成成功；已有设定保留，可再试或直接下一步。');
    render();
    await saveBook(book).catch(() => {});
  }

  async function generateMapping(book, settings) {
    const ui = uiOf(book), m = book.migration;
    if (ui.mapBusy || ui.aiFillBusy || ui.busy) return { ok: false };
    if (!m.profile?.confirmedAt) { notice('请先确认旧书结构。'); return { ok: false }; }
    if (planLocked(book) && !m.confirmedMapping?.confirmedAt) { notice('写作计划已可使用，参考旧书资料只能查看。'); return { ok: false }; }
    m.settingsSeed = normalizeSettings(settings);
    return callMapAi(book, m.settingsSeed);
  }

  async function confirmMapping(book) {
    const ui = uiOf(book), m = book.migration, profile = m.profile;
    if (!profile?.confirmedAt) { notice('请先确认旧书结构。'); return false; }
    if (m.confirmedMapping?.confirmedAt) { ui.step = 4; ui.settingsEditingCard = ''; ui.annotationDraft = null; render(); return true; }
    ui.busy = true; render();
    try {
      // 与阅读卡片同一权威来源：作者当前看到的内容，就是确认写入的内容。
      const settings = currentSettings(book);
      const mapped = mappingForProfile(book);
      const draft = normalizeMappingDraft(mapped?.draft ?? {});
      const targetCount = book.production?.targetCount ?? 0;
      if (!targetCount) throw new Error('计划章数尚未确定，请先完成旧书解析。');
      const computed = computeChapterTargets(profile, targetCount, { sourceChapters: m.source?.chapterCount ?? 0 });
      const chapterTargets = bindChapterTargets(computed.targets, book.chapters);
      const previous = m.confirmedMapping;
      const mappingVersion = (previous?.mappingVersion ?? 0) + 1;
      const confirmedMapping = {
        mappingVersion, confirmedAt: new Date().toISOString(), profileHash: profile.hash, ...settings,
        chapterTargets, reconstruction: draft, warning: mapped?.warning || '', targetsWarnings: computed.warnings, note: '',
      };
      // 禁用词表只写侧车（含分析中间体中的原书专名与作者禁用元素），不进快照。
      let names = [];
      if (desktop?.migrationCacheGet && m.source?.sourceId) {
        try { names = (await unwrap(desktop.migrationCacheGet(book.id, m.source.sourceId, 'names')))?.names ?? []; } catch {}
      }
      const terms = forbiddenTerms(settings.forbidden, names);
      if (m.source?.sourceId && desktop?.migrationWriteForbidden) { try { await unwrap(desktop.migrationWriteForbidden(book.id, m.source.sourceId, terms)); } catch {} }
      m.confirmedMapping = confirmedMapping;
      m.settingsSeed = settings;
      if (m.mapping) m.mapping = { ...m.mapping, settings };
      clearGuard(book.id);
      // 映射版本变化后旧候选依据已经不同，主进程校验会要求重建；已应用计划保持不动。
      ui.step = 4; ui.busy = false; ui.settingsEditingCard = ''; ui.annotationDraft = null;
      await saveBook(book);
      notice(previous ? '已更新新书设定（第 ' + mappingVersion + ' 版）；已应用的写作计划不会自动改写。' : '新书设定已确认；可前往「准备进度」开始准备。');
      return true;
    } catch (error) { ui.busy = false; render(); notice(error.message); return false; }
  }

  async function runReview(book) {
    const ui = uiOf(book), m = book.migration, chapter = typeof getCurrentChapter === 'function' ? getCurrentChapter() : null;
    if (!chapter?.body?.trim()) { notice('当前章还没有正文。'); return; }
    if (!book.production?.plan) { notice('写作计划应用后才能点评正文。'); return; }
    if (ui.reviewBusy) return;
    ui.reviewBusy = true; render();
    const reviewTaskId = taskCenter?.start?.(book, {
      kind: 'migration-review', action: '点评当前章', scope: (chapter.title || book.title),
      phase: '正在生成点评建议', progress: { label: '点评建议' },
      source: { type: 'migration-review' }, target: { view: 'project', migration: true },
      capabilities: {}, dedupeKey: 'migration-review:' + book.id + ':' + chapter.id,
    }) || null;
    const finishReviewTask = (status, extra = {}) => { if (reviewTaskId) taskCenter?.finish?.(reviewTaskId, { status, ...extra }); };
    m.analysis ??= { usedCalls: 0, reviewCalls: 0, state: 'done', progress: {} };
    delete m.analysis.callLimit;
    m.analysis.reviewCalls = (m.analysis.reviewCalls ?? 0) + 1;
    recordModel(book, 'migration-review', 'review');
    try {
      const index = book.chapters.findIndex(item => item.id === chapter.id);
      const target = m.confirmedMapping?.chapterTargets?.[index] ?? null;
      const input = { projectId: book.id, chapterId: chapter.id, chapterNumber: index + 1, title: chapter.title, body: chapter.body.slice(-48000),
        slot: target ? { chapter: target.chapterIndex, sourceRange: target.sourceRange, function: target.function, intensity: target.intensity, emotion: target.emotion, hookOut: target.hookOut, payoffTypes: target.payoffTypes } : null,
        profileRef: { payoffTypes: (m.profile?.payoffChains ?? []).slice(0, 8).map(c => ({ id: c.id, type: c.type, payoff: c.payoff, upgrade: c.upgrade })) },
        newSettings: { newGenre: m.confirmedMapping?.newGenre, premise: m.confirmedMapping?.premise } };
      const raw = await generate('migration-review', input);
      const parsed = typeof raw === 'string' ? raw.trim() : (raw?.text ?? JSON.stringify(raw));
      let text = parsed;
      if (raw && typeof raw === 'object' && typeof raw.text === 'string') text = raw.text.trim();
      else { try { const extracted = parseMigrationJson(raw, 'migration-review'); if (typeof extracted?.text === 'string') text = extracted.text.trim(); else if (typeof extracted === 'string') text = extracted.trim(); } catch { text = String(raw ?? '').trim(); } }
      if (!text) throw new Error('模型没有返回评审建议。');
      chapter.migrationReview = { revision: chapter.version, at: new Date().toISOString(), text: text.slice(0, 12000) };
      ui.reviewBusy = false;
      await saveBook(book);
      finishReviewTask('done', { result: { summary: '点评建议已保存（只提建议，不影响能否继续写作，也不改稿）。' } });
      notice('点评建议已保存（只提建议，不影响能否继续写作，也不改稿）。');
    } catch (error) {
      ui.reviewBusy = false;
      const reason = transportFailureCopy(failureCode(error?.failureCode), error?.transportHint)[0];
      finishReviewTask('failed', { error: taskFailure(error, reason) });
      render();
      notice(reason);
    }
  }

  function enterSettingsMode(book, value) {
    const ui = uiOf(book);
    if (ui.aiFillBusy || ui.mapBusy || ui.busy) return;
    if (!['self', 'ai', 'hybrid'].includes(value)) return;
    // 进入专属页或更换模式前先把已输入内容收回种子，重绘不会丢掉作者刚写的内容。
    collectSettingsFromDom(book);
    ui.settingsMode = value;
    ui.settingsView = 'form';
    ui.settingsEditingCard = '';
    ui.annotationDraft = null;
    ui.aiFillError = '';
    rerender(true);
  }

  function settingsFieldLocked(book) {
    const ui = uiOf(book);
    const external = typeof editLocked === 'function'
      ? editLocked(book)
      : preparationEditLocked(book, { busy: Boolean(ui.aiFillBusy || ui.mapBusy || ui.busy || ui.reviewBusy) });
    return Boolean(ui.aiFillBusy || ui.mapBusy || ui.busy || ui.reviewBusy || external);
  }

  function checkReconstruction(book) {
    const m = book.migration;
    if (m.confirmedMapping?.confirmedAt) return normalizeMappingDraft(m.confirmedMapping.reconstruction ?? {});
    const mapped = mappingForProfile(book);
    return normalizeMappingDraft(mapped?.draft ?? {});
  }

  function readCardEditFromDom(book, cardKey) {
    if (typeof document === 'undefined') return null;
    const card = MIGRATION_CHECK_CARDS.find((item) => item.key === cardKey);
    if (!card) return null;
    const root = (typeof document.querySelector === 'function' ? document.querySelector('#migration-card .ui-reading-card[data-settings-card="' + cardKey + '"]') : null)
      || (typeof document.getElementById === 'function' ? document.getElementById(card.id) : null);
    const settingsPatch = {}, reconstructionPatch = {};
    let found = false;
    for (const field of card.fields) {
      let editor = root && typeof root.querySelector === 'function' ? root.querySelector('[data-migration-field-editor="' + field.key + '"]') : null;
      if (!editor && typeof document.getElementById === 'function') editor = document.getElementById(field.editorId);
      if (!editor) continue;
      found = true;
      const raw = typeof editor.value === 'string' ? editor.value : (editor.innerText ?? editor.textContent ?? '');
      const text = String(raw ?? '').replace(/\r\n?/gu, '\n').trim();
      if (field.limit && text.length > field.limit) {
        editor.setAttribute?.('aria-invalid', 'true');
        notice('「' + field.label + '」超过 ' + field.limit + ' 字上限，请精简后再保存。');
        return { ok: false };
      }
      editor.removeAttribute?.('aria-invalid');
      let value;
      if (field.kind === 'list') value = text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
      else if (field.kind === 'line') value = text.replace(/\s*\n\s*/gu, ' ').trim();
      else value = text.replace(/\n{3,}/gu, '\n\n');
      if (field.scope === 'reconstruction') reconstructionPatch[field.key] = value;
      else settingsPatch[field.key] = value;
    }
    if (!found) return null;
    return { ok: true, settingsPatch, reconstructionPatch };
  }

  function updateCheckRailDom(cardId) {
    if (typeof document === 'undefined') return;
    const rail = document.querySelector('#migration-card [data-info-rail]');
    if (!rail) return;
    let current = null;
    for (const link of rail.querySelectorAll('[data-info-rail-link]')) {
      if (link.dataset.infoRailLink === cardId) { link.setAttribute('aria-current', 'location'); current = link; }
      else link.removeAttribute('aria-current');
    }
    const label = rail.querySelector('[data-info-rail-current]');
    if (label && current) {
      const number = current.querySelector('.ui-info-rail-no')?.textContent ?? '';
      const title = current.querySelector('.ui-info-rail-title')?.textContent ?? '';
      label.textContent = [number, title].filter(Boolean).join(' ');
    }
  }

  // 只替换当前这一张卡片的 DOM，其余卡片节点、焦点与滚动位置保持不动。
  function refreshCheckCardDom(book, cardKey, { focus = '' } = {}) {
    if (typeof document === 'undefined') return false;
    const card = MIGRATION_CHECK_CARDS.find((item) => item.key === cardKey);
    if (!card) return false;
    const current = document.getElementById(card.id);
    if (!current) return false;
    const holder = document.createElement('div');
    holder.innerHTML = renderMigrationCard(buildVm(book));
    const next = holder.querySelector('#' + card.id);
    if (!next) return false;
    current.replaceWith(next);
    updateCheckRailDom(card.id);
    if (focus === 'editor') {
      const editor = next.querySelector('[data-migration-inline-editor]');
      if (editor) {
        editor.focus({ preventScroll: true });
        const selection = typeof window !== 'undefined' && typeof window.getSelection === 'function' ? window.getSelection() : null;
        if (selection && typeof document.createRange === 'function') {
          const range = document.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    } else if (focus === 'edit') {
      next.querySelector('.ui-card-edit-btn')?.focus?.({ preventScroll: true });
    }
    return true;
  }

  async function saveEditingCard(book, cardKey, { quiet = false, focus = 'edit' } = {}) {
    const ui = uiOf(book), m = book.migration;
    const card = MIGRATION_CHECK_CARDS.find((item) => item.key === cardKey);
    if (!card) return false;
    if (ui.busy || ui.mapBusy || ui.aiFillBusy) return false;
    const parsed = readCardEditFromDom(book, cardKey);
    if (parsed === null) { ui.settingsEditingCard = ''; return true; }
    if (!parsed.ok) return false;
    const hasSettings = Object.keys(parsed.settingsPatch).length > 0;
    const hasRecon = Object.keys(parsed.reconstructionPatch).length > 0;
    const confirmed = Boolean(m.confirmedMapping?.confirmedAt);
    // 已确认修改走 updateBook；该保存入口把 migrationController 的 busy 当成运行任务锁，先置 busy 会把自己锁住。
    if (!confirmed) ui.busy = true;
    try {
      if (confirmed) {
        const patch = { ...parsed.settingsPatch };
        if (hasRecon) patch.reconstruction = parsed.reconstructionPatch;
        if (Object.keys(patch).length) {
          if (typeof updateBook !== 'function') throw new Error('当前入口不能保存新书设定。');
          await updateBook(book, { migration: patch }, { silent: true });
        }
      } else {
        const settingsNext = hasSettings ? normalizeSettings({ ...currentSettings(book), ...parsed.settingsPatch }) : currentSettings(book);
        const recNext = hasRecon ? normalizeMappingDraft({ ...checkReconstruction(book), ...parsed.reconstructionPatch }) : checkReconstruction(book);
        m.settingsSeed = settingsNext;
        if (m.mapping) m.mapping = { ...m.mapping, settings: settingsNext, draft: recNext, editedAt: new Date().toISOString() };
        else if (hasRecon) m.mapping = { version: 0, profileHash: m.profile?.hash ?? '', draft: recNext, warning: '', findings: null, settings: settingsNext, generatedAt: '' };
        await saveBook(book, { silent: true });
      }
      ui.busy = false;
      ui.settingsEditingCard = '';
      ui.annotationDraft = null;
      const refreshed = refreshCheckCardDom(book, cardKey, { focus });
      if (!refreshed) {
        render();
        if (focus === 'edit') focusAfterRender('#migration-card [data-action="migration-card-edit"][data-value="' + cardKey + '"]');
      }
      if (!quiet) notice(confirmed ? '已保存这一节的修改；已应用的写作计划不会自动改写。' : '已保存这一节的修改。');
      return true;
    } catch (error) {
      ui.busy = false;
      const refreshed = refreshCheckCardDom(book, cardKey, { focus: 'editor' });
      if (!refreshed) render();
      notice(error?.message ? error.message : '保存失败，请重试。');
      return false;
    }
  }

  async function nextFromCheck(book) {
    const ui = uiOf(book), m = book.migration;
    if (ui.busy || ui.mapBusy || ui.aiFillBusy || ui.reviewBusy) return;
    if (ui.settingsEditingCard) {
      const saved = await saveEditingCard(book, ui.settingsEditingCard, { quiet: true, focus: '' });
      if (!saved) return;
    }
    if (!m.confirmedMapping?.confirmedAt) { await confirmMapping(book); return; }
    ui.step = 4;
    ui.settingsEditingCard = '';
    ui.annotationDraft = null;
    render();
    await saveBook(book).catch(() => {});
  }

  function normalizeAnnotationDraft(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const field = SETTINGS_ANNOTATION_FIELDS.includes(raw.field) ? raw.field : '';
    const quote = String(raw.quote ?? '').replace(/\r\n?/gu, '\n').trim().slice(0, SETTINGS_ANNOTATION_LIMITS.quote);
    if (!field || !quote) return null;
    return { id: typeof raw.id === 'string' ? raw.id : '', field, quote, note: String(raw.note ?? '').slice(0, SETTINGS_ANNOTATION_LIMITS.note) };
  }

  function focusAfterRender(selector) {
    if (typeof document === 'undefined' || typeof selector !== 'string') return;
    const element = document.querySelector(selector);
    element?.focus?.({ preventScroll: true });
  }

  async function handleAction(name, value, data) {
    const book = getBook?.();
    if (!book?.migration) { render(); return false; }
    const ui = uiOf(book), m = book.migration;
    if (!name.startsWith('migration-')) return false;
    const busyAnalysis = jobs.has(book.id) || m.analysis?.state === 'running' || ui.starting;
    if (name === 'migration-pause-analysis') { jobs.get(book.id)?.controller.abort(); return true; }
    if (name === 'migration-step') {
      if (ui.aiFillBusy || ui.mapBusy) { notice('AI 正在生成新书设定，请稍候。'); return true; }
      const target = Math.max(1, Math.min(4, Number(value) || 1));
      const derived = migrationStepOf(migrationStage(book));
      if (target === (ui.step || derived)) return true;
      if (target > derived) { notice('先完成第 ' + (target - 1) + ' 步「' + MIGRATION_STEP_LABELS[target - 2] + '」后可进入。'); return true; }
      if (ui.settingsEditingCard && target !== 3) {
        const saved = await saveEditingCard(book, ui.settingsEditingCard, { quiet: true, focus: '' });
        if (!saved) return true;
      }
      const fromDom = collectSettingsFromDom(book);
      if (fromDom && !planLocked(book)) {
        try { await saveBook(book, { silent: true }); }
        catch (error) { notice(error?.message ? error.message + ' 已留在原页。' : '未能保存当前修改，已留在原页。'); render(); return true; }
      }
      ui.aiFillError = '';
      ui.settingsEditingCard = '';
      ui.annotationDraft = null;
      setStep(book, target);
      render();
      return true;
    }
    if (name === 'migration-profile-tab') { activateProfileTab(book, String(value || '')); return true; }
    if (busyAnalysis) { notice('AI 读书正在运行，请先暂停或等待完成。'); return true; }
    if (ui.busy || ui.mapBusy || ui.aiFillBusy || ui.reviewBusy) return true;
    const editBlocked = typeof editLocked === 'function' ? editLocked(book) : preparationEditLocked(book);
    if (editBlocked && ['migration-confirm-profile', 'migration-start-generation', 'migration-confirm-mapping', 'migration-retry-map', 'migration-card-edit', 'migration-card-edit-save', 'migration-annotation-start', 'migration-annotation-edit', 'migration-annotation-save', 'migration-annotation-delete', 'migration-commit-source', 'migration-commit-index', 'migration-edit-index', 'migration-clear-source', 'migration-review', 'migration-check-chapter'].includes(name)) {
      notice(preparationLockMessage); return true;
    }
    const locked = planLocked(book);
    switch (name) {
      case 'migration-choose-source': {
        if (!desktop?.migrationChooseSource) { notice('浏览器预览不能保存旧书；请在桌面版导入或重新导入 TXT。'); return true; }
        try {
          const result = await desktop.migrationChooseSource();
          if (!result.ok) { notice(result.error); return true; }
          if (!result.value) return true;
          await acceptPreview(book, result.value);
        } catch (error) { notice(error.message || '无法读取所选文件。'); }
        return true;
      }
      case 'migration-preview-merge': {
        const index = Number(value);
        if (!ui.working || index <= 0 || index >= ui.working.length) return true;
        const prev = ui.working[index - 1], cur = ui.working[index];
        prev.end = cur.end;
        prev.chars = prev.end - prev.start;
        prev.words = (prev.words || 0) + (cur.words || 0);
        if (prev.kind === 'preface') { prev.title = '卷首+' + cur.title; prev.kind = 'chapter'; prev.ignored = cur.ignored; }
        prev.flags = [];
        ui.working.splice(index, 1);
        ui.working = ui.working.map((item, i) => ({ ...item, index: i }));
        ui.splitAt = null; render(); return true;
      }
      case 'migration-preview-split-open': {
        const index = Number(value);
        ui.splitAt = ui.splitAt === index ? null : index;
        render(); return true;
      }
      case 'migration-preview-split-apply': {
        const index = Number(value);
        const input = document.querySelector('[data-migration-split-input="' + index + '"]');
        ui.splitAt = ui.working ? index : null;
        if (!ui.working || !input) return true;
        splitWorking(ui, index, input.value);
        ui.splitAt = null; render(); return true;
      }
      case 'migration-preview-cancel': {
        await discardPreview(ui);
        ui.preview = null; ui.working = null; ui.splitAt = null; rerender(true); return true;
      }
      case 'migration-commit-source': await commitSource(book, ui, false); return true;
      case 'migration-commit-index': await commitSource(book, ui, true); return true;
      case 'migration-edit-index': {
        if (locked) { notice('旧书原文与分章索引保持只读；确认旧书结构后不能修改分章索引。'); return true; }
        if (m.profile) { notice('已生成旧书结构后不能直接修改章节；如需大改，请先删除旧书副本和 AI 读书结果，再重新导入。'); return true; }
        const chapters = await ensureChapters(book);
        if (!chapters) { notice('无法读取章节清单，请重新导入旧书。'); return true; }
        const source = m.source;
        ui.preview = { token: null, editingIndex: true, fileName: source.fileName, encoding: source.encoding, bytes: source.bytes, sha256: source.sha256,
          totalChapters: chapters.length, chapterCount: chapters.filter(c => !c.ignored).length, charCount: source.charCount, chapters: chapters.map(c => ({ ...c })), warnings: [] };
        ui.working = chapters.map(c => ({ ...c }));
        ui.splitAt = null; ui.reference = null; ui.step = 1; rerender(true); return true;
      }
      case 'migration-reference': {
        if (ui.copyMissing || m.source?.copyState === 'cleared') { notice('旧书副本不在或已删除，请先重新导入同一本旧书。'); return true; }
        const chapters = await ensureChapters(book);
        ui.reference = { open: true, chapters: chapters ?? [], chapter: ui.reference?.chapter ?? null };
        render(); return true;
      }
      case 'migration-reference-chapter': {
        try {
          const chapter = await unwrap(desktop.migrationReadChapter(book.id, m.source.sourceId, Number(value)));
          ui.reference = { ...(ui.reference ?? { open: true, chapters: ui.chapters ?? [] }), open: true, chapter };
          render();
        } catch (error) { notice(error.message); }
        return true;
      }
      case 'migration-reference-close': ui.reference = null; render(); return true;
      case 'migration-clear-source': {
        if (m.source?.copyState === 'cleared') return true;
        showDialog('删除旧书副本和 AI 读书结果', dialogCopy('会删除这台电脑旧书资料里的旧书副本、章节清单、AI 读书中间结果和原文比对索引。', [
          '原文件不会被修改或删除，纸间不会碰它。',
          '删除后：旧书不可再查看，未完成的 AI 读书不能继续，旧书原文比对不可用（不想保留的旧书内容检查保留）；已确认的旧书结构、新书设定与作品正文不受影响。',
          '重新导入同一本旧书（按校验值关联）可恢复查看、重新开始 AI 读书和原文比对。',
        ]), async () => {
          if (book.migration !== m) throw new Error('作品已变化，请回作品重试。');
          await unwrap(desktop.migrationClearSource(book.id), '未能删除旧书副本。');
          book.migration.source = { ...m.source, copyState: 'cleared' };
          ui.chapters = null; ui.chaptersSource = m.source.sourceId; ui.reference = null; ui.preview = null; ui.working = null; ui.copyMissing = false;
          clearGuard(book.id);
          await saveBook(book);
          notice('已删除旧书副本和 AI 读书结果；原文件未改动。');
          return false;
        }, undefined, '', 'danger');
        return true;
      }
      case 'migration-analyze': await startAnalyzeFlow(book); return true;
      case 'migration-confirm-profile': await confirmBlueprint(book); return true;
      case 'migration-start-generation': await startGeneration(book); return true;
      case 'migration-settings-mode': {
        const before = JSON.stringify([book.migration.settingsSeed, book.migration.settingsSources]);
        enterSettingsMode(book, String(value ?? ''));
        if (JSON.stringify([book.migration.settingsSeed, book.migration.settingsSources]) !== before) await saveBook(book).catch(() => {});
        return true;
      }
      case 'migration-settings-back': {
        if (ui.aiFillBusy || ui.mapBusy || ui.busy) return true;
        const before = JSON.stringify([book.migration.settingsSeed, book.migration.settingsSources]);
        collectSettingsFromDom(book);
        ui.settingsView = 'choose';
        ui.settingsEditingCard = '';
        ui.annotationDraft = null;
        ui.aiFillError = '';
        rerender(true);
        if (JSON.stringify([book.migration.settingsSeed, book.migration.settingsSources]) !== before) await saveBook(book).catch(() => {});
        return true;
      }
      case 'migration-card-edit': {
        const cardKey = String(value ?? '');
        if (cardKey === ui.settingsEditingCard) return true;
        if (settingsFieldLocked(book) || !showingCheck(book) || !MIGRATION_CHECK_CARDS.some((card) => card.key === cardKey)) return true;
        if (ui.settingsEditingCard) {
          const saved = await saveEditingCard(book, ui.settingsEditingCard, { quiet: true, focus: '' });
          if (!saved) return true;
        }
        ui.annotationDraft = null;
        ui.settingsEditingCard = cardKey;
        if (!refreshCheckCardDom(book, cardKey, { focus: 'editor' })) {
          render();
          focusAfterRender('#migration-card [data-settings-card="' + cardKey + '"] [data-migration-inline-editor]');
        }
        return true;
      }
      case 'migration-card-edit-save': {
        const cardKey = ui.settingsEditingCard;
        if (!cardKey || settingsFieldLocked(book) || !showingCheck(book)) return true;
        await saveEditingCard(book, cardKey);
        return true;
      }
      case 'migration-card-edit-cancel': {
        if (ui.aiFillBusy || ui.mapBusy || ui.busy) return true;
        const cardKey = ui.settingsEditingCard;
        if (!cardKey) return true;
        ui.settingsEditingCard = '';
        ui.annotationDraft = null;
        if (!refreshCheckCardDom(book, cardKey, { focus: 'edit' })) {
          render();
          focusAfterRender('#migration-card [data-action="migration-card-edit"][data-value="' + cardKey + '"]');
        }
        return true;
      }
      case 'migration-annotation-start': {
        const draft = normalizeAnnotationDraft({ id: '', field: data?.field, quote: data?.quote, note: '' });
        if (settingsFieldLocked(book) || !showingCheck(book) || ui.settingsEditingCard || !draft) return true;
        ui.annotationDraft = draft;
        render();
        focusAfterRender('#migration-annotation-input');
        return true;
      }
      case 'migration-annotation-edit': {
        if (settingsFieldLocked(book) || !showingCheck(book) || ui.settingsEditingCard) return true;
        const annotation = normalizeSettingsAnnotations(m.annotations).find((item) => item.id === String(value ?? ''));
        if (!annotation) return true;
        ui.annotationDraft = { id: annotation.id, field: annotation.field, quote: annotation.quote, note: annotation.note };
        render();
        focusAfterRender('#migration-annotation-input');
        return true;
      }
      case 'migration-annotation-cancel': {
        const field = ui.annotationDraft?.field ?? '';
        ui.annotationDraft = null;
        render();
        if (field) focusAfterRender('#migration-annotation-host-' + field + ', #migration-card [data-annotation-host="' + field + '"]');
        return true;
      }
      case 'migration-annotation-save': {
        if (settingsFieldLocked(book) || !showingCheck(book) || ui.settingsEditingCard) return true;
        const draft = normalizeAnnotationDraft(ui.annotationDraft);
        if (!draft) return true;
        const input = typeof document !== 'undefined' ? document.getElementById('migration-annotation-input') : null;
        const note = String(input?.value ?? draft.note ?? '').trim();
        if (!note) {
          notice('请先填写批注内容。');
          focusAfterRender('#migration-annotation-input');
          return true;
        }
        if (note.length > SETTINGS_ANNOTATION_LIMITS.note) {
          notice('批注内容超过 ' + SETTINGS_ANNOTATION_LIMITS.note + ' 字上限，请精简后再保存。');
          focusAfterRender('#migration-annotation-input');
          return true;
        }
        const list = normalizeSettingsAnnotations(m.annotations);
        const now = new Date().toISOString();
        if (draft.id) {
          const index = list.findIndex((item) => item.id === draft.id);
          if (index >= 0) list[index] = { ...list[index], note, updatedAt: now };
          else list.push({ id: draft.id, field: draft.field, quote: draft.quote, note, at: now, updatedAt: now });
        } else {
          list.push({ id: 'ann-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6), field: draft.field, quote: draft.quote, note, at: now, updatedAt: now });
        }
        m.annotations = normalizeSettingsAnnotations(list);
        ui.annotationDraft = null;
        render();
        await saveBook(book).catch(() => {});
        notice(draft.id ? '批注已更新。' : '批注已保存。');
        return true;
      }
      case 'migration-annotation-delete': {
        if (settingsFieldLocked(book) || !showingCheck(book) || ui.settingsEditingCard) return true;
        const id = String(value ?? '');
        const list = normalizeSettingsAnnotations(m.annotations);
        if (!list.some((item) => item.id === id)) return true;
        m.annotations = list.filter((item) => item.id !== id);
        if (ui.annotationDraft?.id === id) ui.annotationDraft = null;
        render();
        await saveBook(book).catch(() => {});
        notice('批注已删除。');
        return true;
      }
      case 'migration-retry-map': await retryMap(book); return true;
      case 'migration-confirm-mapping': await nextFromCheck(book); return true;
      case 'migration-review': await runReview(book); return true;
      case 'migration-check-chapter': {
        const current = typeof getCurrentChapter === 'function' ? getCurrentChapter() : null;
        if (!current?.body?.trim()) { notice('当前章还没有正文。'); return true; }
        guards.delete(book.id);
        const guard = await guardFor(book);
        const result = checkCandidateBody(current.body, guard?.sourceText ?? '', guard?.forbidden ?? []);
        current.migrationCheck = { ...result, revision: current.version };
        await saveBook(book);
        notice(result.hard ? '本章新旧内容重复检查仍有严重问题（命中不想保留的旧书内容，或与旧书原文大段重合），请改写命中处后重新检查；问题未处理不能写入正文。' : !result.available ? '旧书不在，旧书原文比对不可用；已按不想保留的旧书内容重新检查。' : result.findings.length ? '本章新旧内容重复检查有提示项，建议核对后改写。' : '本章新旧内容重复检查通过。');
        return true;
      }
      default: return false;
    }
  }

  function handleChange(event) {
    const target = event.target;
    if (!target) return;
    if (target.id === 'migration-source-file') { void handleFileInput(target.files?.[0]); return; }
    const book = getBook?.();
    if (!book?.migration) return;
    const ui = uiOf(book);
    if (target.name === 'settingsMode') {
      if (target.checked !== false) enterSettingsMode(book, String(target.value ?? ''));
      return;
    }
    if (target.matches?.('[data-migration-preview-ignore]')) {
      const index = Number(target.dataset.migrationPreviewIgnore);
      if (ui.working?.[index]) { ui.working[index].ignored = target.checked; render(); }
      return;
    }
    if (target.matches?.('[data-migration-title]')) {
      const index = Number(target.dataset.migrationTitle);
      if (ui.working?.[index]) { const title = target.value.trim(); if (title) ui.working[index].title = title.slice(0, 80); }
      return;
    }
    if (target.matches?.('[data-migration-drop]')) {
      const profile = book.migration.profile;
      if (!profile || profile.confirmedAt) return;
      const dropped = new Set(profile.droppedIds ?? []);
      const key = target.dataset.migrationDrop;
      if (target.checked) dropped.delete(key); else dropped.add(key);
      profile.droppedIds = [...dropped];
      if (typeof document !== 'undefined') {
        const count = document.querySelector('[data-profile-dropped]');
        if (count) count.textContent = String(profile.droppedIds.length);
      }
      return;
    }
  }

  return {
    view(book) {
      const vm = buildVm(book);
      return { vm, group: null };
    },
    buildVm,
    handleAction,
    handleChange,
    guardFor,
    checkBody(guard, body) { return checkCandidateBody(body, guard?.sourceText ?? '', guard?.forbidden ?? []); },
    clearGuard,
    invalidateGuard(bookId) { guards.delete(bookId); },
    migrateRoleLabel: migrationRoleLabel,
    isAnalyzing(bookId) { return jobs.has(bookId); },
    pauseAnalysis,
    isBusy(bookId) { const ui = states.get(bookId); return jobs.has(bookId) || Boolean(ui?.busy || ui?.mapBusy || ui?.aiFillBusy || ui?.reviewBusy); },
    abortAll() { for (const job of jobs.values()) job.controller.abort(); },
  };
}

function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/gu, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[mark]); }

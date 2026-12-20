import { failureCode, transportFailureCopy } from '../model-access/failures.js';
import { parseReplyJson, repairReplyQuotes } from '../model-access/reply-json.js';
import { dialogCopy } from '../shared/ui/dialog.js';
import { preparationEditLocked, preparationLockMessage } from '../project/formal-production.js';
import {
  bindChapterTargets, buildExtractBatches, checkPlanLeak, checkProfileLeak, checkCandidateBody, computeChapterTargets, confirmProfile,
  estimateMigrationCalls, forbiddenTerms, mappingDraftText, migrationModeLabel, migrationSourceCostNote, migrationStage, migrationStepOf,
  currentMigrationCheck, normalizeMappingDraft, normalizeProfile, normalizeSettings, profileCore, rhythmComparison, stableHash, syncMigrationTarget, PROFILE_LIMITS,
} from './migration-model.mjs';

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
  return happened + ' 旧书分析进度已保存在本机，可点「继续分析」重试；已发出的调用可能已计费。';
}

export function createMigrationController({ desktop, generate, roleLineLabel, notice, render, showDialog, dialog, saveBook, updateBook, getBook, getCurrentChapter, canDraft, editLocked }) {
  const states = new Map();
  const guards = new Map();
  const jobs = new Map();

  const uiOf = (book) => {
    let ui = states.get(book.id);
    if (!ui) { ui = { step: 0, preview: null, working: null, previewToken: null, commitMode: 'new', splitAt: null, reference: null, chapters: null, copyMissing: false, hydrating: false, mapBusy: false, reviewBusy: false, mapEditing: false, busy: false }; states.set(book.id, ui); }
    return ui;
  };
  const here = book => Boolean(book);
  const migrationRoleLabel = () => (typeof roleLineLabel === 'function' ? roleLineLabel('migration') : '') || '';
  const planLocked = book => Boolean(book?.production?.plan);

  async function ensureChapters(book, force = false) {
    const ui = uiOf(book);
    const sourceId = book.migration?.source?.sourceId;
    if (!sourceId) return null;
    if (ui.chapters && !force && ui.chaptersSource === sourceId) return ui.chapters;
    if (!desktop?.migrationIndex) return null;
    try {
      const stored = await unwrap(desktop.migrationIndex(book.id), '无法读取本机切章索引。');
      ui.chapters = Array.isArray(stored?.chapters) ? stored.chapters : null;
      ui.chaptersSource = sourceId;
      return ui.chapters;
    } catch { ui.chapters = null; return null; }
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
    return { costNote: '准备流程沿用「' + (labels[mode] ?? mode) + '」档：AI 生成次数上限 ' + p.callLimit + ' 次（旧书分析次数另算）；生成输入只带旧书结构要点，不带旧书原文。', migrationSource: false };
  }

  function currentSettings(book, ui) {
    const m = book.migration;
    const confirmed = m.confirmedMapping;
    const base = m.settingsSeed ?? m.mapping?.settings ?? (confirmed ? pickSettings(confirmed) : null) ?? {};
    return { newGenre: '', premise: '', worldDirection: '', protagonist: '', characters: '', forbidden: '', strategy: '守住节奏与爽点位', ...base };
  }
  function pickSettings(source) {
    return normalizeSettings({ newGenre: source.newGenre, premise: source.premise, worldDirection: source.worldDirection, protagonist: source.protagonist, characters: source.characters, forbidden: source.forbidden, strategy: source.strategy });
  }
  function readSettingsFromDom(book) {
    if (typeof document !== 'undefined' && document.getElementById('migration-new-genre')) {
      const value = id => document.getElementById(id)?.value ?? '';
      return normalizeSettings({ newGenre: value('migration-new-genre'), premise: value('migration-premise'), worldDirection: value('migration-world-direction'),
        protagonist: value('migration-protagonist'), characters: value('migration-characters'), forbidden: value('migration-forbidden'), strategy: value('migration-strategy') });
    }
    return null;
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
    const confirmed = m.confirmedMapping ?? null;
    const targetCount = book.production?.targetCount ?? 0;
    const targets = profile?.confirmedAt && targetCount ? computeChapterTargets(profile, targetCount, { sourceChapters: m.source?.chapterCount ?? 0 }) : null;
    const mapped = m.mapping;
    const draft = ui.mapEditing ? null : (mapped?.draft && mapped.profileHash === profile?.hash ? mapped.draft : null);
    const draftUsable = Boolean(draft);
    const chapterNow = typeof getCurrentChapter === 'function' ? getCurrentChapter() : null;
    const checks = (book.chapters ?? []).map(c => c.migrationCheck).filter(Boolean);
    const vm = {
      book, stage, step: Math.max(1, Math.min(4, step)), derivedStep, production: book.production ?? {}, mode: book.production?.mode,
      source: m.source ?? null, profile, analysis, confirmedMapping: confirmed, mappingDraft: draft, mappingForm: settings,
      mappingWarning: mapped?.warning || '', planLocked: planLocked(book), profileLocked: Boolean(profile || confirmed?.confirmedAt),
      copyMissing: ui.copyMissing, desktop: Boolean(desktop?.migrationChooseSource), busy: ui.busy, mapBusy: ui.mapBusy, reviewBusy: ui.reviewBusy,
      preview: ui.preview, working: ui.working, commitMode: ui.preview ? (ui.preview.editingIndex ? 'index' : 'new') : 'new', splitAt: ui.splitAt,
      reference: ui.reference, editIndex: Boolean(ui.preview?.editingIndex),
      chapters: ui.chapters, estimate, resumeAnalysis: Boolean(analysis && ['paused','failed'].includes(analysis.state)),
      migrationRouteLabel: migrationRoleLabel(), planWindow: planWindow(book),
      targetPreview: targets, mappingFormSettings: settings,
      mappingStale: Boolean(book.production?.plan && (book.production.plan.mappingVersion ?? 1) !== (book.migration.confirmedMapping?.mappingVersion ?? 1)),
      editLocked: typeof editLocked === 'function' ? Boolean(editLocked(book)) : preparationEditLocked(book, { busy: Boolean(ui.busy || ui.mapBusy || ui.reviewBusy) }),
      chapterChecks: checks,
      checksSummary: checks.length ? { checked: checks.length, hard: checks.filter(c => c.hard).length, unavailable: checks.filter(c => c.available === false).length } : null,
      rhythmNotes: (book.production?.plan || book.production?.pendingPlan) ? rhythmComparison(book, book.production.plan ?? book.production.pendingPlan) : [],
      draftable: typeof canDraft === 'function' ? canDraft(book) : false,
      currentChapter: chapterNow ? { id: chapterNow.id, title: chapterNow.title, hasBody: Boolean(chapterNow.body?.trim()), review: chapterNow.migrationReview ?? null,
        check: currentMigrationCheck(chapterNow), staleCheck: Boolean(chapterNow.migrationCheck && !currentMigrationCheck(chapterNow)) } : null,
      canReview: Boolean(chapterNow?.body?.trim() && book.production?.plan),
      stageNote: stage === 'parsed' ? '旧书已保存在这台电脑；下一步分析旧书结构。' : stage === 'analyzed' ? '下一步：填写新书设定。' : stage === 'confirmed' ? '可以开始准备了。' : stage === 'cleared' ? '原文件未改动。' : '',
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
    render();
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
    if (indexOnly && book.migration.profile) { notice('已生成旧书结构后不能直接修改章节；如需大改，请先删除旧书副本和分析结果，再重新导入分析。'); return; }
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
      await saveBook(book);
      notice('已保存章节结果；旧书已保存在这台电脑的旧书资料里，原文件未改动。');
    } catch (error) { ui.busy = false; render(); notice(error.message); }
  }

  async function startAnalyzeFlow(book) {
    const m = book.migration, source = m.source;
    if (!source?.sourceId) { notice('请先导入旧书 TXT。'); return; }
    if (source.copyState === 'cleared' || uiOf(book).copyMissing) { notice('旧书不在，请先在 ① 重新导入同一本旧书。'); return; }
    const chapters = await ensureChapters(book);
    if (!chapters?.length) { notice('无法读取章节清单，请重新导入旧书。'); return; }
    const estimate = estimateMigrationCalls(chapters);
    const limit = m.analysis?.callLimit ?? estimate.callLimit;
    const used = m.analysis?.usedCalls ?? 0;
    const route = migrationRoleLabel() || 'DeepSeek 线路（默认）';
    const profileCandidate = Boolean(m.profile && !m.profile.confirmedAt);
    if (profileCandidate) { notice('旧书结构已生成，请核对并确认，或先在 ③ 前重新分析。'); return; }
    showDialog('确认发送旧书并开始分析', dialogCopy('会把旧书正文发送给当前线路（' + escapeHtml(route) + '）的模型服务，仅用于本次分析旧书结构；结果保存在这台电脑上。', [
      '发送范围：本机保存的旧书副本中参与分析章节的正文，分 ' + estimate.extract + ' 批抽取；原文只用于本次分析。',
      '预计使用 AI 约 ' + estimate.estimated + ' 次（片段抽取 ' + estimate.extract + ' · 合并 ' + estimate.merge + ' · 抽象 ' + estimate.abstract + ' · 新书设定 ' + estimate.map + '）。',
      '旧书分析使用单独的 AI 分析次数与上限，不占用写作计划的生成次数；本次 AI 分析次数上限 ' + limit + ' 次' + (used ? '（已用 ' + used + ' 次）' : '') + '，触顶暂停，不自动扩额。',
      '旧书原文、中间结果与校验索引只保存在这台电脑的旧书资料里，不进入作品备份、导出、故事资料或助手；调用记录与错误诊断对旧书分析只留元信息。',
      '可在「模型设置 → 按岗位选模型」把「旧书分析」切到其它线路；已保存的手动选择不覆盖。',
    ]), async () => {
      if (book.migration !== m || source.copyState === 'cleared') throw new Error('作品或旧书状态已变化，请重新确认。');
      if (m.analysis && !['paused','failed'].includes(m.analysis.state)) throw new Error('分析正在进行或已结束。');
      if (!m.analysis) m.analysis = { callLimit: estimate.callLimit, usedCalls: 0, reviewCalls: 0, state: 'queued', reason: '', progress: {} };
      dialog.close();
      void runAnalysis(book);
      return false;
    }, undefined, '', 'confirm');
    dialog.querySelector('.dialog-actions [data-action="close-dialog"]')?.focus();
  }

  async function runAnalysis(book) {
    if (jobs.has(book.id)) return;
    const m = book.migration, source = m.source;
    const projectId = book.id, sourceId = source.sourceId;
    const ui = uiOf(book);
    const analysis = m.analysis;
    const controller = new AbortController();
    const job = { controller, book };
    jobs.set(book.id, job);
    analysis.state = 'running'; delete analysis.reason; analysis.progress ??= {};
    const signal = controller.signal;
    let finished = false;
    const stop = (state, reason) => { analysis.state = state; analysis.reason = reason; };
    const paused = async (reason, state = signal.aborted ? 'paused' : 'failed') => { stop(state, reason); jobs.delete(book.id); await saveBook(book).catch(() => {}); };
    try {
      const chapters = await ensureChapters(book);
      if (!chapters?.length) return await paused('无法读取章节清单，请重新导入旧书。');
      await saveBook(book);
      const cacheGet = async key => { try { return await unwrap(desktop.migrationCacheGet(projectId, sourceId, key)); } catch { return null; } };
      const cacheSet = async (key, value) => { await unwrap(desktop.migrationCacheSet(projectId, sourceId, key, value), '无法保存旧书分析中间结果。'); };
      const call = async (task, input) => {
        if (signal.aborted) throw Object.assign(new Error('已暂停'), { migrationStop: true, stopReason: '已暂停；已保存的批次保留，可点「继续分析」。' });
        if (analysis.usedCalls >= analysis.callLimit) throw Object.assign(new Error('预算'), { migrationStop: true, stopState: 'paused', stopReason: 'AI 分析次数已用完（上限 ' + analysis.callLimit + ' 次），已暂停，不会自动增加。' });
        analysis.usedCalls += 1;
        recordModel(book, task);
        await saveBook(book);
        try {
          const raw = await generate(task, input, signal);
          if (signal.aborted) throw Object.assign(new Error('已暂停'), { migrationStop: true, stopReason: '已暂停；已保存的批次保留，可点「继续分析」。' });
          return parseMigrationJson(raw, task);
        } catch (error) {
          if (signal.aborted) throw Object.assign(new Error('已暂停'), { migrationStop: true, stopReason: '已暂停；已保存的批次保留，可点「继续分析」。' });
          throw error;
        }
      };

      // 1) 片段抽取：只读原书范围，笔记只写侧车缓存。
      const batches = buildExtractBatches(chapters);
      analysis.progress.extract = { done: 0, total: batches.length };
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const inputHash = stableHash(JSON.stringify([source.sha256, batch.pieces]));
        const cached = await cacheGet('extract-' + i);
        if (cached && cached.inputHash === inputHash && Array.isArray(cached.notes)) { analysis.progress.extract.done = i + 1; continue; }
        if (signal.aborted) return await paused('已暂停；已保存的批次保留，可点「继续分析」。', 'paused');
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
      analysis.progress.merge = { done: 0, total: Math.max(1, Math.ceil(allNotes.length / 40)) };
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
          throw Object.assign(new Error('旧书结构未通过检查'), { migrationStop: true, stopReason: '旧书结构未通过检查（与旧书原文重合或含旧书专名），未保存。可点「继续分析」重试。' });
        }
        await cacheSet('abstract', { inputHash: mergedHash, profile, at: new Date().toISOString() });
      }
      await cacheSet('names', { names, at: new Date().toISOString() });
      profile.confirmedAt = null; profile.droppedIds = []; profile.note = '';
      book.migration.profile = profile;
      analysis.progress.abstract = { done: 1, total: 1 };
      analysis.state = 'done'; delete analysis.reason;
      finished = true;
      jobs.delete(book.id);
      await saveBook(book);
      notice('旧书结构已生成，请核对并确认。');
    } catch (error) {
      if (jobs.get(book.id) === job) jobs.delete(book.id);
      if (error?.migrationStop) await paused(error.stopReason, error.stopState === 'paused' || signal.aborted ? 'paused' : 'failed');
      else await paused(genericFailure(error), signal.aborted ? 'paused' : 'failed');
    } finally {
      if (jobs.get(book.id) === job) jobs.delete(book.id);
      if (getCurrentChapter && here(book)) render();
    }
  }

  function profileAllEmpty(profile) {
    return !(profile.structure?.segments?.length || profile.rhythm?.chapters?.length || profile.payoffChains?.length || profile.roleSlots?.length || profile.knowledge?.gaps?.length);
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
      ui.step = 3; ui.busy = false; ui.mapEditing = false;
      await saveBook(book);
      notice('旧书结构已确认；请填写新书设定。');
    } catch (error) { ui.busy = false; render(); notice(error.message); }
  }

  function mappingDraftFromBook(book) {
    const mapped = book.migration.mapping;
    if (!mapped?.draft || mapped.profileHash !== book.migration.profile?.hash) return null;
    return mapped;
  }

  async function generateMapping(book, settings) {
    const ui = uiOf(book), m = book.migration;
    if (ui.mapBusy) return;
    const profile = m.profile;
    if (!profile?.confirmedAt) { notice('请先确认旧书结构。'); return; }
    if (planLocked(book)) { notice('写作计划已可使用，参考旧书资料只能查看。'); return; }
    if (!settings.newGenre.trim() || !settings.premise.trim()) { notice('请先填写新题材与新主线与结局。'); return; }
    if (!m.analysis) m.analysis = { callLimit: estimateMigrationCalls(ui.chapters ?? []).callLimit || 10, usedCalls: 0, reviewCalls: 0, state: 'done', progress: {} };
    if (m.analysis.usedCalls >= m.analysis.callLimit) { notice('AI 分析次数已用完（' + m.analysis.usedCalls + '/' + m.analysis.callLimit + ' 次），不能生成新书设定。'); return; }
    m.settingsSeed = settings;
    showDialog('生成新书设定', dialogCopy('会调用模型 1 次生成新书设定草案。', [
      '发送范围：已确认的旧书结构与新书设定；不发送旧书原文、中间结果或不想保留的内容。',
      '旧书分析次数：本次确认后已用 ' + (m.analysis.usedCalls + 1) + ' / ' + m.analysis.callLimit + ' 次（单独计算，不占用写作计划的生成次数）。',
      '生成后你可以修改新书设定或重新生成，再确认。',
    ]), async () => {
      if (book.migration !== m || m.profile?.hash !== profile.hash) throw new Error('旧书结构已变化，请重新确认。');
      dialog.close();
      await runMapping(book, settings);
      return false;
    }, undefined, '', 'confirm');
  }

  async function runMapping(book, settings) {
    const ui = uiOf(book), m = book.migration, profile = m.profile;
    ui.mapBusy = true; ui.mapEditing = false; render();
    const analysis = m.analysis;
    analysis.usedCalls += 1;
    recordModel(book, 'migration-map');
    m.mappingRunning = true;
    await saveBook(book).catch(() => {});
    try {
      const input = { projectId: book.id, profile: profileCore(profile), settings };
      const raw = await generate('migration-map', input);
      const result = parseMigrationJson(raw, 'migration-map');
      const draft = normalizeMappingDraft(result);
      if (!draft.conflict && !draft.solutions && !draft.costs && !draft.consequences && !draft.worldRules.length && !draft.characters.length) {
        throw Object.assign(new Error('模型返回的新书设定缺少核心内容。'), { failureCode: 'structure' });
      }
      let warning = '', findings = null;
      const guard = await guardFor(book);
      if (guard.available && guard.sourceText) {
        const leak = checkPlanLeak(mappingDraftText(draft), guard.sourceText, guard.forbidden, { minRun: 12 });
        findings = { hard: leak.hard, maxRun: leak.maxRun, ratio: leak.ratio, forbiddenCount: leak.forbiddenHits.length };
        if (leak.hard) warning = '新书设定与旧书存在重合或命中不想保留的内容，更像换皮：建议重设主要冲突、如何解决与胜利的代价后重新生成。';
      }
      m.mapping = { version: (m.mapping?.version ?? 0) + 1, profileHash: profile.hash, draft, warning, findings, settings, generatedAt: new Date().toISOString() };
      delete m.mappingRunning;
      ui.mapBusy = false;
      ui.step = 3;
      await saveBook(book);
      notice('新书设定草案已生成，请核对后确认新书设定。');
    } catch (error) {
      delete m.mappingRunning;
      ui.mapBusy = false; render();
      await saveBook(book).catch(() => {});
      notice(genericFailure(error));
    }
  }

  async function confirmMapping(book) {
    const ui = uiOf(book), m = book.migration, profile = m.profile, mapped = mappingDraftFromBook(book);
    if (!profile?.confirmedAt) { notice('请先确认旧书结构。'); return; }
    if (!mapped) { notice('请先生成新书设定草案。'); return; }
    if (planLocked(book)) { notice('写作计划已可使用，参考旧书资料只能查看。'); return; }
    ui.busy = true; render();
    try {
      const settings = normalizeSettings(mapped.settings ?? m.settingsSeed ?? {});
      const targetCount = book.production?.targetCount ?? 0;
      if (!targetCount) throw new Error('计划章数尚未确定，请先完成旧书解析。');
      const computed = computeChapterTargets(profile, targetCount, { sourceChapters: m.source?.chapterCount ?? 0 });
      const chapterTargets = bindChapterTargets(computed.targets, book.chapters);
      const previous = m.confirmedMapping;
      const mappingVersion = (previous?.mappingVersion ?? 0) + 1;
      const confirmedMapping = {
        mappingVersion, confirmedAt: new Date().toISOString(), profileHash: profile.hash, ...settings,
        chapterTargets, reconstruction: mapped.draft, warning: mapped.warning || '', targetsWarnings: computed.warnings, note: '',
      };
      // 禁用词表只写侧车（含分析中间体中的原书专名与作者禁用元素），不进快照。
      const names = (await unwrap(desktop.migrationCacheGet(book.id, m.source.sourceId, 'names').catch(() => ({ ok: true, value: null }))))?.names ?? [];
      const terms = forbiddenTerms(settings.forbidden, names);
      if (m.source?.sourceId) { try { await unwrap(desktop.migrationWriteForbidden(book.id, m.source.sourceId, terms)); } catch {} }
      m.confirmedMapping = confirmedMapping;
      clearGuard(book.id);
      // 映射版本变化后旧候选依据已经不同，主进程校验会要求重建；已应用计划保持不动。
      ui.step = 4; ui.busy = false; ui.mapEditing = false;
      await saveBook(book);
      notice(previous ? '已更新新书设定（第 ' + mappingVersion + ' 版）；旧工作内容需重新生成，已应用的写作计划未改动。' : '新书设定已确认，可前往「准备进度」开始准备。');
    } catch (error) { ui.busy = false; render(); notice(error.message); }
  }

  async function runReview(book) {
    const ui = uiOf(book), m = book.migration, chapter = typeof getCurrentChapter === 'function' ? getCurrentChapter() : null;
    if (!chapter?.body?.trim()) { notice('当前章还没有正文。'); return; }
    if (!book.production?.plan) { notice('写作计划应用后才能点评正文。'); return; }
    if (ui.reviewBusy) return;
    ui.reviewBusy = true; render();
    m.analysis ??= { callLimit: 0, usedCalls: 0, reviewCalls: 0, state: 'done', progress: {} };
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
      notice('点评建议已保存（只提建议，不影响能否继续写作，也不改稿）。');
    } catch (error) {
      ui.reviewBusy = false; render();
      notice(transportFailureCopy(failureCode(error?.failureCode), error?.transportHint)[0]);
    }
  }

  function openConfirmedSettings(book, m, ui) {
    const confirmed = m.confirmedMapping, draft = confirmed.reconstruction ?? {};
    const lines = (arr, fill) => (arr ?? []).map(item => fill(item).join('|')).join('\n');
    const html = '<label>新题材<input name="newGenre" maxlength="60" value="' + escapeHtml(confirmed.newGenre ?? '') + '"></label>'
      + '<label>新书的主线与结局<textarea name="premise" rows="3">' + escapeHtml(confirmed.premise ?? '') + '</textarea></label>'
      + '<label>世界设定方向<textarea name="worldDirection" rows="2">' + escapeHtml(confirmed.worldDirection ?? '') + '</textarea></label>'
      + '<label>主角起点<textarea name="protagonist" rows="2">' + escapeHtml(confirmed.protagonist ?? '') + '</textarea></label>'
      + '<label>主要角色方向<textarea name="characters" rows="2">' + escapeHtml(confirmed.characters ?? '') + '</textarea></label>'
      + '<label>不想保留的旧书内容<input name="forbidden" maxlength="600" value="' + escapeHtml(confirmed.forbidden ?? '') + '"></label>'
      + '<label>改写方式<select name="strategy"><option value="守住节奏与爽点位"' + ((confirmed.strategy ?? '守住节奏与爽点位') === '守住节奏与爽点位' ? ' selected' : '') + '>保留旧书的起伏与回报</option></select></label>'
      + '<label>新书世界规则（每行一条）<textarea name="recWorldRules" rows="2">' + escapeHtml((draft.worldRules ?? []).join('\n')) + '</textarea></label>'
      + '<label>主要冲突<textarea name="recConflict" rows="2">' + escapeHtml(draft.conflict ?? '') + '</textarea></label>'
      + '<label>如何解决<textarea name="recSolutions" rows="2">' + escapeHtml(draft.solutions ?? '') + '</textarea></label>'
      + '<label>胜利的代价<textarea name="recCosts" rows="2">' + escapeHtml(draft.costs ?? '') + '</textarea></label>'
      + '<label>留下的影响<textarea name="recConsequences" rows="2">' + escapeHtml(draft.consequences ?? '') + '</textarea></label>'
      + '<label>角色作用（每行：旧书角色编号|姓名|想要什么|遇到什么阻碍|成长变化）<textarea name="recCharacters" rows="3">' + escapeHtml(lines(draft.characters, c => [c.slotId, c.name, c.motivation, c.obstacle, c.arc])) + '</textarea></label>'
      + '<label>读者期待与回报（每行：编号|铺垫|压抑|回报|升级）<textarea name="recPayoffs" rows="3">' + escapeHtml(lines(draft.payoffDesign, c => [c.chainId, c.setup, c.pressure, c.payoff, c.upgrade])) + '</textarea></label>'
      + '<label>说明<textarea name="recNotes" rows="2">' + escapeHtml(draft.notes ?? '') + '</textarea></label>';
    showDialog('编辑新书设定', '<p class="prep-drawer-lead">保存即更新当前新书设定；不会自动改写已生成的写作计划或正文，只标记它们仍基于旧设定。</p>' + html, async (values) => {
      const linesOf = key => String(values.get(key) ?? '').split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
      const patch = {
        ...Object.fromEntries(['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters', 'forbidden', 'strategy'].map(key => [key, String(values.get(key) ?? '').trim()])),
        reconstruction: normalizeMappingDraft({
          worldRules: linesOf('recWorldRules'), conflict: String(values.get('recConflict') ?? '').trim(),
          solutions: String(values.get('recSolutions') ?? '').trim(), costs: String(values.get('recCosts') ?? '').trim(),
          consequences: String(values.get('recConsequences') ?? '').trim(),
          characters: linesOf('recCharacters').map(line => { const [slotId = '', name = '', motivation = '', obstacle = '', arc = ''] = line.split('|').map(x => x.trim()); return { slotId, name, motivation, obstacle, arc }; }),
          payoffDesign: linesOf('recPayoffs').map(line => { const [chainId = '', setup = '', pressure = '', payoff = '', upgrade = ''] = line.split('|').map(x => x.trim()); return { chainId, setup, pressure, payoff, upgrade }; }),
          notes: String(values.get('recNotes') ?? '').trim(),
        }),
      };
      if (typeof updateBook !== 'function') throw new Error('当前入口不能保存新书设定。');
      const summary = await updateBook(book, { migration: patch });
      notice('已更新新书设定并保存' + (summary?.applied ? '并应用' : '') + '；已生成计划与正文仍基于旧设定，未自动改写。');
      render();
      return false;
    }, '保存新书设定', '', 'form');
  }

  async function handleAction(name, value, data) {
    const book = getBook?.();
    if (!book?.migration) { render(); return false; }
    const ui = uiOf(book), m = book.migration;
    if (!name.startsWith('migration-')) return false;
    const busyAnalysis = jobs.has(book.id) || m.analysis?.state === 'running';
    if (name === 'migration-pause-analysis') { jobs.get(book.id)?.controller.abort(); return true; }
    if (name === 'migration-step') {
      const fromDom = readSettingsFromDom(book);
      if (fromDom && !planLocked(book)) { m.settingsSeed = fromDom; try { await saveBook(book); } catch {} }
      setStep(book, Math.max(1, Math.min(4, Number(value) || 1)));
      render();
      return true;
    }
    if (busyAnalysis && !['migration-pause-analysis', 'migration-step'].includes(name)) { notice('旧书分析正在运行，请先暂停或等待完成。'); return true; }
    if (ui.busy || ui.mapBusy || ui.reviewBusy) return true;
    const editBlocked = typeof editLocked === 'function' ? editLocked(book) : preparationEditLocked(book);
    if (editBlocked && ['migration-confirm-profile', 'migration-generate-map', 'migration-save-mapping', 'migration-confirm-mapping', 'migration-edit-confirmed', 'migration-commit-source', 'migration-commit-index', 'migration-edit-index', 'migration-clear-source', 'migration-review', 'migration-check-chapter'].includes(name)) {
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
        ui.preview = null; ui.working = null; ui.splitAt = null; render(); return true;
      }
      case 'migration-commit-source': await commitSource(book, ui, false); return true;
      case 'migration-commit-index': await commitSource(book, ui, true); return true;
      case 'migration-edit-index': {
        if (locked) { notice('旧书原文与分章索引保持只读；确认旧书结构后不能修改分章索引。'); return true; }
        if (m.profile) { notice('已生成旧书结构后不能直接修改章节；如需大改，请先删除旧书副本和分析结果，再重新导入分析。'); return true; }
        const chapters = await ensureChapters(book);
        if (!chapters) { notice('无法读取章节清单，请重新导入旧书。'); return true; }
        const source = m.source;
        ui.preview = { token: null, editingIndex: true, fileName: source.fileName, encoding: source.encoding, bytes: source.bytes, sha256: source.sha256,
          totalChapters: chapters.length, chapterCount: chapters.filter(c => !c.ignored).length, charCount: source.charCount, chapters: chapters.map(c => ({ ...c })), warnings: [] };
        ui.working = chapters.map(c => ({ ...c }));
        ui.splitAt = null; ui.reference = null; ui.step = 1; render(); return true;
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
        showDialog('删除旧书副本和分析结果', dialogCopy('会删除这台电脑旧书资料里的旧书副本、章节清单、分析中间结果和原文比对索引。', [
          '原文件不会被修改或删除，纸间不会碰它。',
          '删除后：旧书不可再查看，未完成的分析不能继续，旧书原文比对不可用（不想保留的旧书内容检查保留）；已确认的旧书结构、新书设定与作品正文不受影响。',
          '重新导入同一本旧书（按校验值关联）可恢复查看、再次分析和原文比对。',
        ]), async () => {
          if (book.migration !== m) throw new Error('作品已变化，请回作品重试。');
          await unwrap(desktop.migrationClearSource(book.id), '未能删除旧书副本。');
          book.migration.source = { ...m.source, copyState: 'cleared' };
          ui.chapters = null; ui.chaptersSource = m.source.sourceId; ui.reference = null; ui.preview = null; ui.working = null; ui.copyMissing = false;
          clearGuard(book.id);
          await saveBook(book);
          notice('已删除旧书副本和分析结果；原文件未改动。');
          return false;
        }, undefined, '', 'danger');
        return true;
      }
      case 'migration-analyze': await startAnalyzeFlow(book); return true;
      case 'migration-confirm-profile': await confirmBlueprint(book); return true;
      case 'migration-generate-map': {
        const fromDom = readSettingsFromDom(book);
        const settings = normalizeSettings(fromDom ?? m.settingsSeed ?? m.mapping?.settings ?? (m.confirmedMapping ? pickSettings(m.confirmedMapping) : {}));
        if (!settings.newGenre.trim() || !settings.premise.trim()) { notice('请先填写新题材与新主线与结局。'); return true; }
        m.settingsSeed = settings;
        await generateMapping(book, settings);
        return true;
      }
      case 'migration-edit-mapping': ui.mapEditing = true; render(); return true;
      case 'migration-save-mapping': {
        if (locked) { notice('写作计划已可使用，参考旧书资料只能查看。'); return true; }
        const mapped = m.mapping;
        if (!mapped?.draft) { notice('请先生成新书设定草案。'); return true; }
        const val = id => (typeof document !== 'undefined' ? document.getElementById(id)?.value ?? '' : '');
        const lines = text => String(text).split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
        const characters = lines(val('migration-map-characters')).map(line => { const [slotId = '', name = '', motivation = '', obstacle = '', arc = ''] = line.split('|').map(x => x.trim()); return { slotId, name, motivation, obstacle, arc }; });
        const payoffDesign = lines(val('migration-map-payoffs')).map(line => { const [chainId = '', setup = '', pressure = '', payoff = '', upgrade = ''] = line.split('|').map(x => x.trim()); return { chainId, setup, pressure, payoff, upgrade }; });
        const updated = normalizeMappingDraft({ worldRules: lines(val('migration-map-world')), conflict: val('migration-map-conflict'), solutions: val('migration-map-solutions'), costs: val('migration-map-costs'), consequences: val('migration-map-consequences'), characters, payoffDesign, notes: val('migration-map-notes') });
        if (!updated.conflict && !updated.solutions && !updated.costs && !updated.consequences && !updated.worldRules.length && !updated.characters.length && !updated.payoffDesign.length) { notice('新书设定的核心内容不能全空；可重新生成或至少填写主要冲突。'); return true; }
        let warning = '', findings = mapped.findings ?? null;
        const guard = await guardFor(book);
        if (guard.available && guard.sourceText) {
          const leak = checkPlanLeak(mappingDraftText(updated), guard.sourceText, guard.forbidden, { minRun: 12 });
          findings = { hard: leak.hard, maxRun: leak.maxRun, ratio: leak.ratio, forbiddenCount: leak.forbiddenHits.length };
          if (leak.hard) warning = '新书设定与旧书存在重合或命中不想保留的内容，更像换皮：建议重设主要冲突、如何解决与胜利的代价后重新生成。';
        }
        m.mapping = { ...mapped, draft: updated, warning, findings, editedAt: new Date().toISOString() };
        await saveBook(book);
        notice('新书设定修改已保存；请核对后确认新书设定。');
        return true;
      }
      case 'migration-confirm-mapping': await confirmMapping(book); return true;
      case 'migration-edit-confirmed': {
        if (!m.confirmedMapping?.confirmedAt) { notice('还没有确认新书设定，请先确认。'); return true; }
        if (preparationEditLocked(book, { busy: busyAnalysis || ui.mapBusy || ui.busy })) { notice(preparationLockMessage); return true; }
        openConfirmedSettings(book, m, ui);
        return true;
      }
      case 'migration-review': await runReview(book); return true;
      case 'migration-check-chapter': {
        const current = typeof getCurrentChapter === 'function' ? getCurrentChapter() : null;
        if (!current?.body?.trim()) { notice('当前章还没有正文。'); return true; }
        guards.delete(book.id);
        const guard = await guardFor(book);
        const result = checkCandidateBody(current.body, guard?.sourceText ?? '', guard?.forbidden ?? []);
        current.migrationCheck = { ...result, revision: current.version };
        await saveBook(book);
        notice(result.hard ? '本章新旧内容重复检查仍有严重问题（命中不想保留的旧书内容，或与旧书原文大段重合），请改写命中处后重新检查；问题未处理不能通过审阅。' : !result.available ? '旧书不在，旧书原文比对不可用；已按不想保留的旧书内容重新检查。' : result.findings.length ? '本章新旧内容重复检查有提示项，建议核对后改写。' : '本章新旧内容重复检查通过。');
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
    isBusy(bookId) { const ui = states.get(bookId); return jobs.has(bookId) || Boolean(ui?.busy || ui?.mapBusy || ui?.reviewBusy); },
    abortAll() { for (const job of jobs.values()) job.controller.abort(); },
  };
}

function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/gu, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[mark]); }

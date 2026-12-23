import { countWords, id, makeChapter } from '../chapters/chapter-model.js';
import { EXTRACT_BATCH_CHARS, EXTRACT_OVERLAP_CHARS, MAX_SOURCE_CHAPTERS } from './source-parse.mjs';

export const MIGRATION_VERSION = 1;
export const PROFILE_LIMITS = Object.freeze({
  structureSegments: 40, rhythmChapters: 1000, hookTypes: 20, payoffChains: 60, roleSlots: 12,
  relationArcs: 40, knowledgeGaps: 24, sizeBytes: 512 * 1024, briefBytes: 6000,
});
export const MIGRATION_CHOICES = Object.freeze({
  migration20: { value: 'migration20', mode: 'formal20', count: 20, label: '参考旧书写新书 · 20 章', targetCount: 20 },
  migration60: { value: 'migration60', mode: 'formal60', count: 60, label: '参考旧书写新书 · 60 章', targetCount: 60 },
  migration80: { value: 'migration80', mode: 'formal80', count: 80, label: '参考旧书写新书 · 80 章', targetCount: 80 },
  migrationSource: { value: 'migrationSource', mode: 'migrationSource', count: 0, label: '参考旧书写新书 · 遵循旧书规模', targetCount: 0 },
});
export const MIGRATION_CHOICE_LIST = Object.freeze(Object.values(MIGRATION_CHOICES));
export const migrationStageLabels = Object.freeze({ import: '未导入旧书', parsed: '旧书已导入', analyzed: '旧书结构已确认', confirmed: '新书设定已确认', cleared: '旧书副本已删除', none: '非参考旧书作品' });
export const MIGRATION_STEP_LABELS = Object.freeze(['导入旧书', 'AI 读书', '新书设定', '准备与写作']);

export function isMigrationChoice(choice) { return Object.hasOwn(MIGRATION_CHOICES, choice); }
export function isMigrationProject(book) { return Boolean(book && typeof book === 'object' && book.migration && typeof book.migration === 'object'); }
export function isMigrationSourceMode(book) { return book?.production?.mode === 'migrationSource'; }

export function stableHash(text) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ (code + (i & 7)), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value ?? null);
}

export function migrationCallLimitFor(choice, count = 0) {
  if (choice === 'migration20') return 30;
  if (choice === 'migration60') return 90;
  if (choice === 'migration80') return 84;
  const n = Math.max(1, Math.min(MAX_SOURCE_CHAPTERS, Number.isInteger(count) ? count : 1));
  const batches = 4 + Math.ceil(n / 20) + Math.ceil(n / 5);
  return Math.max(30, Math.ceil(batches * 3.5));
}
export function formalPreparationEstimateForCount(count) {
  const n = Math.max(1, Number.isInteger(count) ? count : 1);
  const segments = Math.ceil(n / 20), outlines = Math.ceil(n / 5);
  return { chapters: n, segments, outlines, batches: 4 + segments + outlines, calls: 4 + segments + outlines };
}

export function migrationProject(details, choice) {
  const spec = MIGRATION_CHOICES[choice];
  if (!spec) throw new Error('请选择参考旧书写新书的档位。');
  const count = spec.targetCount;
  const chapters = Array.from({ length: count }, (_, index) => ({ ...makeChapter('第 ' + (index + 1) + ' 章'), goal: details.defaultGoal ?? 2500 }));
  const callLimit = spec.mode === 'migrationSource' ? 0 : migrationCallLimitFor(choice, count);
  return { ...details, id: id(), chapters, entries: [], relations: [], threads: [],
    migration: { version: MIGRATION_VERSION, source: null, analysis: null, profile: null, confirmedMapping: null, provenance: { models: [], checks: [], analysisBatches: [] }, settingsSeed: null },
    production: { mode: spec.mode, targetCount: count, defaultGoal: details.defaultGoal ?? 2500, phase: 'setup', planVersion: 0, sessionState: 'idle', callLimit, usedCalls: 0, pendingPlan: null, plan: null } };
}

export function migrationStage(book) {
  const m = book?.migration;
  if (!m) return 'none';
  if (m.confirmedMapping?.confirmedAt) return 'confirmed';
  if (m.profile?.confirmedAt) return 'analyzed';
  if (m.source?.copyState === 'cleared') return 'cleared';
  if (m.source?.sha256) return 'parsed';
  return 'import';
}
export function migrationStepOf(stage) {
  return stage === 'confirmed' ? 4 : stage === 'analyzed' ? 3 : stage === 'parsed' || stage === 'cleared' ? 2 : 1;
}
// 完成态只看真实阶段（旧书导入 / 结构确认 / 设定确认），与当前浏览到哪一步无关。
export function migrationStepDone(stage, step) {
  return (step === 1 && (stage === 'parsed' || stage === 'analyzed' || stage === 'confirmed'))
    || (step === 2 && (stage === 'analyzed' || stage === 'confirmed'))
    || (step === 3 && stage === 'confirmed');
}

// ---------- 分析批次规划与预算估算 ----------
export function buildExtractBatches(chapters) {
  const usable = (chapters ?? []).filter(c => !c.ignored && c.end > c.start).sort((a, b) => a.start - b.start);
  const batches = [];
  let current = null;
  const flush = () => { if (current && current.pieces.length) batches.push(current); current = null; };
  for (const chapter of usable) {
    const length = chapter.end - chapter.start;
    if (length > EXTRACT_BATCH_CHARS) {
      flush();
      const pieces = [];
      let start = chapter.start, part = 0;
      for (;;) {
        const end = Math.min(chapter.end, start + EXTRACT_BATCH_CHARS);
        part += 1;
        pieces.push({ chapterIndex: chapter.index, start, end, part });
        if (end >= chapter.end) break;
        start = end - EXTRACT_OVERLAP_CHARS;
      }
      for (const piece of pieces) piece.of = pieces.length;
      // 超长章按片段分次调用，每次输入控制在单批字符预算内，片段间带少量重叠。
      for (const piece of pieces) batches.push({ pieces: [piece], chapters: [chapter.index] });
      continue;
    }
    if (!current || current.chars + length > EXTRACT_BATCH_CHARS) { flush(); current = { pieces: [], chapters: [], chars: 0 }; }
    current.pieces.push({ chapterIndex: chapter.index, start: chapter.start, end: chapter.end, part: 1, of: 1 });
    if (!current.chapters.includes(chapter.index)) current.chapters.push(chapter.index);
    current.chars += length;
  }
  flush();
  return batches.map((batch, index) => ({ ...batch, index }));
}

export function estimateMigrationCalls(chapters) {
  const extract = buildExtractBatches(chapters).length;
  const groups = Math.max(1, Math.ceil(extract / 12));
  const merge = extract <= 1 ? 1 : groups + (groups > 1 ? 1 : 0);
  const abstract = 1, map = 1;
  const estimated = extract + merge + abstract + map;
  return { extract, merge, abstract, map, estimated, effectiveChapters: (chapters ?? []).filter(c => !c.ignored).length };
}

// 分析阶段与整体进度只从已保存的 progress 推导，卡片与任务视图共用同一份口径。
export function migrationAnalysisStatus(analysis) {
  const progress = analysis?.progress ?? {};
  const extract = progress.extract, merge = progress.merge;
  if (analysis?.state === 'done' || progress.abstract?.done) return { stage: 'abstract', phase: 'AI 读书完成', percent: 100, done: 1, total: 1 };
  if (!extract || !(extract.total > 0)) return { stage: 'prepare', phase: '准备 AI 读书', percent: 0, done: 0, total: 0 };
  const part = (item) => item && item.total > 0 ? Math.min(1, Math.max(0, (item.done ?? 0) / item.total)) : 0;
  const stage = progress.stage || (extract.done < extract.total ? 'extract' : merge ? (merge.done < merge.total ? 'merge' : 'abstract') : 'extract');
  if (stage === 'merge' && merge) {
    const done = merge.done ?? 0, total = Math.max(1, merge.total ?? 1);
    return { stage: 'merge', phase: '合并笔记（第 ' + Math.min(done + 1, total) + '/' + total + ' 批）', percent: 60 + Math.round(part(merge) * 25), done, total };
  }
  if (stage === 'abstract') return { stage: 'abstract', phase: '抽象旧书结构', percent: 85, done: merge?.done ?? 0, total: Math.max(1, merge?.total ?? 1) };
  const done = extract.done ?? 0, total = extract.total;
  return { stage: 'extract', phase: done < total ? '抽取第 ' + (done + 1) + '/' + total + ' 批' : '整理章节笔记', percent: Math.round(part(extract) * 60), done, total };
}

// ---------- 原书元数据与阶段 ----------
export function effectiveChapters(chapters) { return (chapters ?? []).filter(c => !c.ignored); }

export function syncMigrationTarget(book, chapters = null) {
  if (!book?.migration) return;
  if (!isMigrationSourceMode(book)) return;
  const p = book.production;
  const parsed = chapters ?? book.migration.source?.chapters;
  if (!Array.isArray(parsed) || p.plan) return;
  const count = parsed.filter(c => !c.ignored).length;
  p.targetCount = count;
  p.callLimit = count ? migrationCallLimitFor('migrationSource', count) : 0;
  if (p.usedCalls > p.callLimit) p.usedCalls = 0;
  if (book.chapters.length !== count) {
    const titles = parsed.filter(c => !c.ignored).map(c => c.title);
    const previous = book.chapters;
    book.chapters = Array.from({ length: count }, (_, index) => previous[index] ?? { ...makeChapter('第 ' + (index + 1) + ' 章'), goal: p.defaultGoal ?? 2500 });
    book.chapters.forEach((chapter) => { chapter.title = '第 ' + (book.chapters.indexOf(chapter) + 1) + ' 章'; });
    p.pendingPlan = null;
    void titles;
  }
}

// ---------- NarrativeProfile ----------
const str = (value, limit = 400) => typeof value === 'string' ? value.trim().slice(0, limit) : (typeof value === 'number' ? String(value).slice(0, limit) : '');
const array = value => Array.isArray(value) ? value : value == null ? [] : [value];
const strList = (value, limit = 400, count = 600) => array(value).map(item => str(item, limit)).filter(Boolean).slice(0, count);

function normalizeRhythmRow(row, at) {
  const obj = row && typeof row === 'object' ? row : {};
  const intensity = Number(obj.intensity);
  return { id: 'rhythm:' + (Number.isSafeInteger(obj.index) ? obj.index : at + 1), index: Number.isSafeInteger(obj.index) && obj.index > 0 ? obj.index : at + 1,
    intensity: Number.isFinite(intensity) ? Math.min(10, Math.max(1, Math.round(intensity))) : 5,
    tension: str(obj.tension, 40), emotion: str(obj.emotion, 40), hookIn: str(obj.hookIn ?? obj.hook_in, 120), hookOut: str(obj.hookOut ?? obj.hook_out ?? obj.hook, 120),
    pressure: str(obj.pressure, 160), payoff: str(obj.payoff ?? obj.payoffType, 120) };
}

export function normalizeProfile(raw) {
  const input = raw && typeof raw === 'object' ? (raw.profile ?? raw.result?.profile ?? raw.result ?? raw) : {};
  const structureInput = input.structure ?? {};
  const segments = array(structureInput.segments).slice(0, PROFILE_LIMITS.structureSegments).map((row, at) => {
    const obj = row && typeof row === 'object' ? row : {};
    const range = array(obj.sourceRange ?? obj.source_range).map(Number);
    const start = Number.isFinite(range[0]) ? Math.max(1, Math.round(range[0])) : 1;
    const end = Number.isFinite(range[1]) ? Math.max(start, Math.round(range[1])) : start;
    return { id: str(obj.id, 60) || 'seg-' + (at + 1), sourceRange: [start, end], role: str(obj.role, 80), function: str(obj.function, 400), turn: str(obj.turn, 300), exitState: str(obj.exitState ?? obj.exit_state, 300) };
  });
  const rhythmInput = input.rhythm ?? {};
  const rhythmRows = array(rhythmInput.chapters).slice(0, PROFILE_LIMITS.rhythmChapters).map(normalizeRhythmRow);
  const hookTypes = strList(rhythmInput.hookTypes ?? rhythmInput.hook_types, 60, PROFILE_LIMITS.hookTypes);
  const payoffChains = array(input.payoffChains ?? input.payoff_chains).slice(0, PROFILE_LIMITS.payoffChains).map((row, at) => {
    const obj = row && typeof row === 'object' ? row : {};
    return { id: str(obj.id, 60) || 'payoff-' + (at + 1), type: str(obj.type, 80), setup: str(obj.setup, 300), pressure: str(obj.pressure, 300), payoff: str(obj.payoff, 300),
      upgrade: str(obj.upgrade, 300), interval: str(obj.interval, 80), expectation: str(obj.expectation, 250), effect: str(obj.effect, 250) };
  });
  const roleSlots = array(input.roleSlots ?? input.role_slots).slice(0, PROFILE_LIMITS.roleSlots).map((row, at) => {
    const obj = row && typeof row === 'object' ? row : {};
    const voice = obj.voice && typeof obj.voice === 'object' ? obj.voice : {};
    return { id: str(obj.id, 60) || 'role-' + (at + 1), function: str(obj.function, 300), motivation: str(obj.motivation, 250), obstacle: str(obj.obstacle, 250), arc: str(obj.arc, 300),
      voice: { sentenceLength: str(voice.sentenceLength ?? voice.sentence_length, 80), directness: str(voice.directness, 80), emotionality: str(voice.emotionality, 80) },
      relations: array(obj.relations).slice(0, 20).map(rel => ({ to: str(rel?.to, 60), tension: str(rel?.tension, 160) })) };
  });
  const relationArcs = array(input.relationArcs ?? input.relation_arcs).slice(0, PROFILE_LIMITS.relationArcs).map((row, at) => {
    const obj = row && typeof row === 'object' ? row : {};
    return { id: str(obj.id, 60) || 'rel-' + (at + 1), from: str(obj.from, 60), to: str(obj.to, 60), tension: str(obj.tension, 200) };
  });
  const knowledgeInput = input.knowledge ?? {};
  const gaps = array(knowledgeInput.gaps ?? input.knowledgeGaps ?? input.knowledge_gaps).slice(0, PROFILE_LIMITS.knowledgeGaps).map((row, at) => {
    const obj = row && typeof row === 'object' ? row : {};
    return { id: str(obj.id, 60) || 'gap-' + (at + 1), whoKnowsSlot: str(obj.whoKnowsSlot ?? obj.who_knows_slot, 120), readerAdvantage: str(obj.readerAdvantage ?? obj.reader_advantage, 300),
      revealAt: str(obj.revealAt ?? obj.reveal_at, 120), holdUntil: str(obj.holdUntil ?? obj.hold_until, 120) };
  });
  const profile = { version: 1, hash: '', confirmedAt: null, droppedIds: [], note: '',
    structure: { segments, beats: strList(structureInput.beats, 300, 60) },
    rhythm: { chapters: rhythmRows, hookTypes },
    payoffChains, roleSlots, relationArcs, knowledge: { gaps },
  };
  profile.hash = profileHash(profile);
  return profile;
}

export function profileCore(profile) {
  const { hash: _h, confirmedAt: _c, droppedIds: _d, note: _n, ...core } = profile;
  return core;
}
export function profileHash(profile) { return stableHash(canonical(profileCore(profile))); }
export function profileBytes(profile) { return new TextEncoder().encode(JSON.stringify(profile)).length; }
export function profileAllText(profile) {
  const parts = [];
  const walk = value => {
    if (typeof value === 'string') parts.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.entries(value).forEach(([key, item]) => { if (!['id', 'hash'].includes(key)) walk(item); });
  };
  walk(profileCore(profile));
  return parts.join('\n');
}
export function filterProfileByDropped(profile, droppedIds = []) {
  const drop = new Set(droppedIds);
  const next = structuredClone(profile);
  next.structure.segments = next.structure.segments.filter(item => !drop.has(item.id) && !drop.has('seg:' + item.id));
  next.rhythm.chapters = next.rhythm.chapters.filter(item => !drop.has(item.id));
  next.payoffChains = next.payoffChains.filter(item => !drop.has(item.id) && !drop.has('payoff:' + item.id));
  next.roleSlots = next.roleSlots.filter(item => !drop.has(item.id) && !drop.has('role:' + item.id));
  next.knowledge.gaps = next.knowledge.gaps.filter(item => !drop.has(item.id) && !drop.has('gap:' + item.id));
  next.relationArcs = next.relationArcs.filter(item => !drop.has(item.id));
  return next;
}
export function confirmProfile(profile, { droppedIds = [], note = '', at = new Date().toISOString() } = {}) {
  const filtered = filterProfileByDropped(profile, droppedIds);
  const hash = profileHash(filtered);
  return { ...filtered, hash, confirmedAt: at, droppedIds: [...new Set(droppedIds)], note: str(note, 2000) };
}

// ---------- 泄漏 / 重合检查 ----------
export function normalizeForOverlap(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function longestCommonRun(candidateText, sourceText, { limit = 40 } = {}) {
  const candidate = typeof candidateText === 'string' && /^[\p{L}\p{N}]+$/u.test(candidateText) ? candidateText : normalizeForOverlap(candidateText);
  const source = typeof sourceText === 'string' && /^[\p{L}\p{N}]+$/u.test(sourceText) ? sourceText : normalizeForOverlap(sourceText);
  if (!candidate || !source) return 0;
  const anchor = Math.min(12, candidate.length);
  if (anchor < 4 || source.length < anchor) return 0;
  let best = 0;
  const step = Math.max(1, Math.floor(anchor / 2));
  for (let start = 0; start + anchor <= candidate.length; start += step) {
    const piece = candidate.slice(start, start + anchor);
    let at = source.indexOf(piece);
    if (at < 0) continue;
    let searched = 0;
    while (at >= 0 && searched < 8) {
      let left = 0;
      while (start - left > 0 && at - left > 0 && candidate[start - left - 1] === source[at - left - 1]) left++;
      let right = anchor;
      while (start + right < candidate.length && at + right < source.length && candidate[start + right] === source[at + right]) right++;
      const run = left + right;
      if (run > best) best = run;
      if (best >= limit) return best;
      searched += 1;
      at = source.indexOf(piece, at + Math.max(1, left + right));
    }
  }
  return best;
}

export function gramOverlapRatio(candidateNorm, sourceNorm, gram = 8) {
  if (candidateNorm.length < gram || sourceNorm.length < gram) return 0;
  const sample = candidateNorm.length > 120000 ? candidateNorm.slice(0, 120000) : candidateNorm;
  const grams = new Set();
  for (let i = 0; i + gram <= sample.length; i++) grams.add(sample.slice(i, i + gram));
  if (!grams.size) return 0;
  const hits = new Set();
  for (let i = 0; i + gram <= sourceNorm.length; i++) {
    const piece = sourceNorm.slice(i, i + gram);
    if (grams.has(piece)) hits.add(piece);
    if (hits.size >= grams.size) break;
  }
  return hits.size / grams.size;
}

export function normalizeTerm(term) { return normalizeForOverlap(term); }

export function forbiddenTerms(userForbidden = [], names = []) {
  const terms = [];
  const add = value => {
    for (const raw of String(value ?? '').split(/[、,，;；\n|/]+/u)) {
      const term = raw.trim();
      if (term.length >= 2 && term.length <= 60 && !terms.includes(term)) terms.push(term);
    }
  };
  array(userForbidden).forEach(item => add(typeof item === 'string' ? item : item?.term));
  array(names).forEach(item => { if (typeof item === 'string' && item.trim().length >= 2 && item.trim().length <= 30) add(item); });
  return terms.slice(0, 400);
}

export function checkProfileLeak(profile, sourceText, forbidden = []) {
  const text = profileAllText(profile);
  const normText = normalizeForOverlap(text);
  const sourceNorm = normalizeForOverlap(sourceText);
  const maxRun = longestCommonRun(normText, sourceNorm, { limit: 30 });
  const ratio = maxRun >= 12 ? 1 : gramOverlapRatio(normText, sourceNorm, 8);
  const hits = forbidden.filter(term => { const n = normalizeTerm(term); return n.length >= 2 && (normText.includes(n) || text.toLowerCase().includes(term.toLowerCase())); });
  const hard = maxRun >= 12 || ratio >= 0.2 || hits.length > 0;
  return { hard, maxRun, ratio: Math.round(ratio * 1000) / 1000, forbiddenHits: hits.slice(0, 20) };
}

export function checkCandidateBody(body, sourceText, forbidden = []) {
  const checkedAt = new Date().toISOString();
  const bodyHash = stableHash(String(body ?? ''));
  const text = String(body ?? '');
  const hasSource = typeof sourceText === 'string' && sourceText.length > 0;
  const norm = normalizeForOverlap(text);
  const findings = [];
  const rawLower = text.toLowerCase();
  const normLower = norm;
  for (const rawTerm of forbidden ?? []) {
    const term = typeof rawTerm === 'string' ? rawTerm.trim() : String(rawTerm?.term ?? '').trim();
    if (term.length < 2) continue;
    const n = normalizeTerm(term);
    if ((n.length >= 2 && normLower.includes(n)) || (term.length >= 2 && rawLower.includes(term.toLowerCase()))) {
      findings.push({ level: 'hard', kind: 'forbidden', message: '命中不想保留的旧书内容（严重问题），禁止采纳，请改写或重写本章。' });
    }
    if (findings.length >= 20) break;
  }
  if (!hasSource) {
    return { version: 1, checkedAt, bodyHash, available: false, hard: findings.some(item => item.level === 'hard'), findings,
      unavailableNote: '旧书不在，旧书原文比对不可用；仍检查不想保留的旧书内容。' };
  }
  const sourceNorm = normalizeForOverlap(sourceText);
  const maxRun = longestCommonRun(norm, sourceNorm, { limit: 30 });
  if (maxRun >= 30) findings.push({ level: 'hard', kind: 'overlap', maxRun, message: '与旧书原文连续重合约 ' + maxRun + ' 字（阈值 30 字），禁止采纳，请改写或重写本章。' });
  else if (maxRun >= 16) findings.push({ level: 'warn', kind: 'overlap', maxRun, message: '与旧书原文连续重合约 ' + maxRun + ' 字（16–29 字提示区间），建议说明或改写。' });
  else if (norm.length >= 200) {
    const ratio = gramOverlapRatio(norm, sourceNorm, 8);
    if (ratio >= 0.35) findings.push({ level: 'hard', kind: 'overlap', ratio, message: '与旧书原文的 8 字片段重合比例约 ' + Math.round(ratio * 100) + '%，禁止采纳，请改写或重写本章。' });
    else if (ratio >= 0.15) findings.push({ level: 'warn', kind: 'overlap', ratio, message: '与旧书原文的 8 字片段重合比例约 ' + Math.round(ratio * 100) + '%，建议核对是否过度贴近原文。' });
  }
  return { version: 1, checkedAt, bodyHash, available: true, hard: findings.some(item => item.level === 'hard'), findings };
}

export function checkPlanLeak(text, sourceText, forbidden = [], { minRun = 12 } = {}) {
  const norm = normalizeForOverlap(text);
  const sourceNorm = normalizeForOverlap(sourceText);
  const maxRun = longestCommonRun(norm, sourceNorm, { limit: Math.max(30, minRun) });
  const hits = (forbidden ?? []).filter(term => norm.includes(normalizeTerm(term)));
  const ratio = maxRun >= minRun ? 1 : gramOverlapRatio(norm, sourceNorm, 8);
  return { hard: maxRun >= minRun || ratio >= 0.2 || hits.length > 0, maxRun, ratio: Math.round(ratio * 1000) / 1000, forbiddenHits: hits.slice(0, 20) };
}

// ---------- 新设定与重构映射 ----------
const MAPPING_STRATEGY = '守住节奏与爽点位';
export const SETTINGS_LIMITS = Object.freeze({ newGenre: 60, premise: 2400, worldDirection: 1200, protagonist: 1200, characters: 1600 });
// 作者亲手写的短创意：不参与 AI 补全字段，只作为 AI 与重构方案的优先约束保存。
export const SETTINGS_IDEA_LIMIT = 600;
export const SETTINGS_AI_FIELDS = Object.freeze(['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']);
const SETTINGS_FIELD_LABELS = Object.freeze({ newGenre: '新题材', premise: '新书的主线与结局', worldDirection: '世界设定方向', protagonist: '主角起点', characters: '主要角色方向' });
const SETTINGS_MIN_LENGTHS = Object.freeze({ newGenre: 2, premise: 60, worldDirection: 30, protagonist: 20, characters: 30 });
const GENERIC_SETTINGS_TEXT = /^(?:一个|一段|一场)?(?:(?:精彩|热血|励志|宏大|感人|有趣|惊险|刺激|充满挑战|跌宕起伏|扣人心弦)(?:的)?)+(?:故事|世界|冒险|旅程|小说|人生|传奇)?$/u;

export function settingsMissingAiFields(settings) {
  const obj = settings && typeof settings === 'object' ? settings : {};
  return SETTINGS_AI_FIELDS.filter(key => !String(obj[key] ?? '').trim());
}

// 本次点击真正需要 AI 生成/重写的字段：只有被用户亲手写过（来源 user 且有内容）的字段才保留；
// 旧 AI 字段与无来源记录的旧内容在「和 AI 一起写 / 全部交给 AI」里都必须重新生成。
export function settingsAiTargets(settings, { sources = {}, mode = 'self' } = {}) {
  const obj = settings && typeof settings === 'object' ? settings : {};
  const src = sources && typeof sources === 'object' ? sources : {};
  const isUser = key => src[key] === 'user' && Boolean(String(obj[key] ?? '').trim());
  if (mode === 'hybrid') {
    const targets = ['premise', 'worldDirection', 'protagonist', 'characters'].filter(key => !isUser(key));
    if (!String(obj.newGenre ?? '').trim()) targets.unshift('newGenre');
    return targets;
  }
  if (mode === 'ai') return SETTINGS_AI_FIELDS.filter(key => !isUser(key));
  return settingsMissingAiFields(obj);
}

function settingsReplyContainer(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) return raw.settings;
  if (raw.result && typeof raw.result === 'object' && !Array.isArray(raw.result)) {
    if (raw.result.settings && typeof raw.result.settings === 'object' && !Array.isArray(raw.result.settings)) return raw.result.settings;
    return raw.result;
  }
  return raw;
}

// AI 填写新书设定只接收请求字段：缺项、超长、空泛、重复填充、命中规避内容或与旧书原文重合都整包拒绝，避免半截脏数据进表单。
export function validateAiSettingsReply(raw, { requested = SETTINGS_AI_FIELDS, forbidden = [], sourceText = '' } = {}) {
  const container = settingsReplyContainer(raw);
  if (!container) return { ok: false, code: 'structure', reason: '模型返回的新书设定格式无效。', settings: null };
  const fields = (Array.isArray(requested) && requested.length ? requested : SETTINGS_AI_FIELDS).filter(key => Object.hasOwn(SETTINGS_LIMITS, key));
  if (!fields.length) return { ok: false, code: 'structure', reason: '没有可填写的字段。', settings: null };
  const out = {}, problems = [], terms = forbiddenTerms(forbidden);
  let code = 'structure';
  for (const key of fields) {
    const label = SETTINGS_FIELD_LABELS[key];
    if (!Object.hasOwn(container, key)) { problems.push('缺少「' + label + '」'); continue; }
    const value = container[key];
    if (typeof value !== 'string' || !value.trim()) { problems.push('「' + label + '」为空或不是文字'); continue; }
    const text = value.trim();
    if (text.length > SETTINGS_LIMITS[key]) { problems.push('「' + label + '」超过 ' + SETTINGS_LIMITS[key] + ' 字上限'); continue; }
    const bare = text.replace(/[\s，。,.!！?？、;；:："'“”‘’（）()]/gu, '');
    if (text.length < (SETTINGS_MIN_LENGTHS[key] ?? 1) || !bare || GENERIC_SETTINGS_TEXT.test(bare)) { problems.push('「' + label + '」过于空泛'); code = 'semantic'; continue; }
    const compact = text.replace(/\s+/gu, '');
    if (compact.length >= 30 && new Set(compact).size / compact.length < 0.12) { problems.push('「' + label + '」内容重复空泛'); code = 'semantic'; continue; }
    const norm = normalizeForOverlap(text);
    const hit = terms.find(term => { const n = normalizeTerm(term); return n.length >= 2 && (norm.includes(n) || text.toLowerCase().includes(term.toLowerCase())); });
    if (hit) { problems.push('「' + label + '」包含不想保留的内容「' + hit + '」'); code = 'semantic'; continue; }
    out[key] = text;
  }
  if (problems.length) return { ok: false, code, reason: problems[0] + '。', settings: null };
  if (sourceText) {
    const leak = checkPlanLeak(Object.values(out).join('\n'), sourceText, [], { minRun: 12 });
    if (leak.hard) return { ok: false, code: 'semantic', reason: '模型返回的新书设定与旧书原文重合。', settings: null };
  }
  return { ok: true, code: '', reason: '', settings: out };
}

export function normalizeSettings(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    idea: mappingText(obj.idea, SETTINGS_IDEA_LIMIT),
    newGenre: mappingText(obj.newGenre, 60), premise: mappingText(obj.premise, 2400), worldDirection: mappingText(obj.worldDirection, 1200),
    protagonist: mappingText(obj.protagonist, 1200), characters: mappingText(obj.characters, 1600), forbidden: mappingText(obj.forbidden, 600),
    strategy: mappingText(obj.strategy, 60) || MAPPING_STRATEGY,
  };
}

export const SETTINGS_ANNOTATION_FIELDS = Object.freeze(['newGenre', 'idea', 'premise', 'worldDirection', 'protagonist', 'characters', 'forbidden']);
export const SETTINGS_ANNOTATION_LIMITS = Object.freeze({ count: 200, quote: 600, note: 1000 });

// 设定批注：与字段和所选原文片段关联；原文被改后仍保留记录，由界面判断是否失效。
export function normalizeSettingsAnnotations(raw) {
  return array(raw).slice(0, SETTINGS_ANNOTATION_LIMITS.count).map((row, at) => {
    const obj = row && typeof row === 'object' ? row : {};
    const field = SETTINGS_ANNOTATION_FIELDS.includes(obj.field) ? obj.field : '';
    const quote = str(obj.quote, SETTINGS_ANNOTATION_LIMITS.quote);
    const note = str(obj.note, SETTINGS_ANNOTATION_LIMITS.note);
    if (!field || !quote || !note) return null;
    const atText = str(obj.at, 80), updatedAt = str(obj.updatedAt, 80);
    return { id: str(obj.id, 80) || 'ann-' + (at + 1), field, quote, note, ...(atText ? { at: atText } : {}), ...(updatedAt ? { updatedAt } : {}) };
  }).filter(Boolean);
}

// 模型可能把字段返回成数组、对象、单数键或别名（solution/cost/worldRule/payoff_design...）：取可见文字并保留有效内容，不静默清空。
const MAPPING_KEY_ALIASES = Object.freeze({
  worldRules: ['worldRules', 'world_rules', 'worldRule', 'world_rule', 'rules', 'ruleSet', 'rule_set'],
  conflict: ['conflict', 'conflicts', 'coreConflict', 'core_conflict', 'mainConflict', 'main_conflict', 'centralConflict', 'central_conflict'],
  solutions: ['solutions', 'solution', 'howToSolve', 'how_to_solve', 'resolution', 'resolutions', 'solve'],
  costs: ['costs', 'cost', 'price', 'prices', 'sacrifice', 'sacrifices', 'victoryCost', 'victory_cost', 'costOfVictory', 'cost_of_victory'],
  consequences: ['consequences', 'consequence', 'impact', 'impacts', 'effects', 'effect', 'outcomes', 'outcome', 'aftermath'],
  characters: ['characters', 'character', 'roles', 'roleCards', 'role_cards', 'cast', 'characterList', 'character_list'],
  payoffDesign: ['payoffDesign', 'payoff_design', 'payoffChains', 'payoff_chains', 'payoffs', 'payoff', 'payoffPlan', 'payoff_plan'],
  notes: ['notes', 'note', 'remarks', 'remark', 'comments', 'comment'],
});
const MAPPING_ROW_KEYS = Object.freeze({
  slotId: ['slotId', 'slot_id', 'roleId', 'role_id', 'roleSlotId', 'role_slot_id', 'id'],
  name: ['name', 'characterName', 'character_name', 'character', 'title', 'label'],
  motivation: ['motivation', 'goal', 'desire', 'want', 'function', 'role', 'pursuit'],
  obstacle: ['obstacle', 'block', 'conflict', 'difficulty', 'challenge'],
  arc: ['arc', 'growth', 'change', 'development', 'storyArc', 'story_arc'],
  chainId: ['chainId', 'chain_id', 'payoffId', 'payoff_id', 'id', 'chain'],
  setup: ['setup', 'hook', 'foreshadow', 'foreshadowing', 'background', 'premise'],
  pressure: ['pressure', 'conflict', 'tension', 'build', 'development', 'struggle'],
  payoff: ['payoff', 'payoffText', 'payoff_text', 'resolution', 'reward', 'result', 'climax'],
  upgrade: ['upgrade', 'escalation', 'escalate', 'upgradeText', 'upgrade_text', 'next', 'growth'],
});
const MAPPING_VISIBLE_KEYS = Object.freeze(['text', 'content', 'value', 'detail', 'description', 'desc', 'label', 'name', 'title', 'summary', 'body', 'item', 'rule', 'setup', 'payoff', 'upgrade', 'note', 'notes']);

function flattenVisibleText(value, depth = 0) {
  if (value == null || depth > 4) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return '';
  if (Array.isArray(value)) return value.map(item => flattenVisibleText(item, depth + 1)).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    const picked = [];
    for (const key of MAPPING_VISIBLE_KEYS) {
      if (!Object.hasOwn(value, key)) continue;
      const text = flattenVisibleText(value[key], depth + 1);
      if (text && !picked.includes(text)) picked.push(text);
    }
    if (picked.length) return picked.join('；');
    const rest = [];
    for (const key of Object.keys(value)) {
      const text = flattenVisibleText(value[key], depth + 1);
      if (text && !rest.includes(text)) rest.push(text);
    }
    if (rest.length) return rest.join('；');
    try { const json = JSON.stringify(value); return json && json !== '{}' && json !== '[]' ? json : ''; } catch { return ''; }
  }
  return '';
}

function mappingText(value, limit = 600) {
  return flattenVisibleText(value).trim().slice(0, limit);
}

function pickAlias(obj, keys) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  for (const key of keys) {
    if (!Object.hasOwn(obj, key)) continue;
    const value = obj[key];
    if (value == null) continue;
    if (typeof value === 'string' && !value.trim()) continue;
    if (Array.isArray(value) && !value.length) continue;
    return value;
  }
  return undefined;
}

function mappingField(obj, keys, limit = 600) {
  return mappingText(pickAlias(obj, keys), limit);
}

function mappingList(value, itemLimit = 300, count = 30) {
  const rows = [];
  const push = (item) => {
    if (rows.length >= count) return;
    const text = flattenVisibleText(item).trim().slice(0, itemLimit);
    if (text) rows.push(text);
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      if (rows.length >= count) break;
      if (typeof item === 'string') for (const line of item.split(/\r?\n/u)) push(line);
      else push(item);
    }
  } else if (value != null) {
    const flat = flattenVisibleText(value);
    for (const line of flat.split(/\r?\n/u)) push(line);
  }
  return rows;
}

function mappingPipeRow(text, keys) {
  const parts = String(text).split('|').map(part => part.trim());
  if (parts.length < 2) return null;
  return Object.fromEntries(keys.map((key, index) => [key, (parts[index] ?? '').slice(0, key === 'arc' || key === 'upgrade' || key === 'motivation' || key === 'obstacle' || key === 'setup' || key === 'pressure' || key === 'payoff' ? 240 : key === 'name' ? 80 : 60)]));
}

function normalizeCharacters(value) {
  const rows = [];
  const MAX = 24;
  const add = (row) => {
    if (rows.length >= MAX || !row) return;
    const item = { slotId: String(row.slotId ?? '').trim().slice(0, 60), name: String(row.name ?? '').trim().slice(0, 80),
      motivation: String(row.motivation ?? '').trim().slice(0, 240), obstacle: String(row.obstacle ?? '').trim().slice(0, 240), arc: String(row.arc ?? '').trim().slice(0, 240) };
    if (item.slotId || item.name || item.motivation || item.obstacle || item.arc) rows.push(item);
  };
  const fromItem = (item) => {
    if (item == null) return;
    if (typeof item === 'string' || typeof item === 'number') {
      const raw = String(item).trim();
      if (!raw) return;
      const piped = mappingPipeRow(raw, ['slotId', 'name', 'motivation', 'obstacle', 'arc']);
      if (piped) return add(piped);
      return add({ slotId: '', name: raw.slice(0, 80), motivation: '', obstacle: '', arc: raw.slice(80, 320) });
    }
    if (Array.isArray(item)) return fromItem(item.map(part => flattenVisibleText(part)).filter(Boolean).join('|'));
    if (typeof item !== 'object') return;
    const row = {
      slotId: mappingField(item, MAPPING_ROW_KEYS.slotId, 60), name: mappingField(item, MAPPING_ROW_KEYS.name, 80),
      motivation: mappingField(item, MAPPING_ROW_KEYS.motivation, 240), obstacle: mappingField(item, MAPPING_ROW_KEYS.obstacle, 240), arc: mappingField(item, MAPPING_ROW_KEYS.arc, 240),
    };
    if (row.slotId || row.name || row.motivation || row.obstacle || row.arc) return add(row);
    const flat = flattenVisibleText(item).trim();
    if (flat) add({ slotId: '', name: flat.slice(0, 80), motivation: '', obstacle: '', arc: flat.slice(80, 320) });
  };
  if (Array.isArray(value)) value.forEach(fromItem);
  else if (value != null) fromItem(value);
  return rows;
}

function normalizePayoffDesign(value) {
  const rows = [];
  const MAX = 60;
  const add = (row, at) => {
    if (rows.length >= MAX || !row) return;
    const item = { chainId: String(row.chainId ?? '').trim().slice(0, 60) || 'payoff-' + (at + 1), setup: String(row.setup ?? '').trim().slice(0, 240),
      pressure: String(row.pressure ?? '').trim().slice(0, 240), payoff: String(row.payoff ?? '').trim().slice(0, 240), upgrade: String(row.upgrade ?? '').trim().slice(0, 240) };
    if (item.chainId || item.setup || item.pressure || item.payoff || item.upgrade) rows.push(item);
  };
  const fromItem = (item, at) => {
    if (item == null) return;
    if (typeof item === 'string' || typeof item === 'number') {
      const raw = String(item).trim();
      if (!raw) return;
      const piped = mappingPipeRow(raw, ['chainId', 'setup', 'pressure', 'payoff', 'upgrade']);
      if (piped) return add(piped, at);
      return add({ chainId: '', setup: raw.slice(0, 240), pressure: '', payoff: '', upgrade: '' }, at);
    }
    if (Array.isArray(item)) return fromItem(item.map(part => flattenVisibleText(part)).filter(Boolean).join('|'), at);
    if (typeof item !== 'object') return;
    const row = {
      chainId: mappingField(item, MAPPING_ROW_KEYS.chainId, 60), setup: mappingField(item, MAPPING_ROW_KEYS.setup, 240),
      pressure: mappingField(item, MAPPING_ROW_KEYS.pressure, 240), payoff: mappingField(item, MAPPING_ROW_KEYS.payoff, 240), upgrade: mappingField(item, MAPPING_ROW_KEYS.upgrade, 240),
    };
    if (row.chainId || row.setup || row.pressure || row.payoff || row.upgrade) return add(row, at);
    const flat = flattenVisibleText(item).trim();
    if (flat) add({ chainId: '', setup: flat.slice(0, 240), pressure: flat.slice(240, 480), payoff: flat.slice(480, 720), upgrade: flat.slice(720, 960) }, at);
  };
  if (Array.isArray(value)) value.forEach((item, at) => fromItem(item, at));
  else if (value != null) fromItem(value, 0);
  return rows;
}

export function normalizeMappingDraft(raw) {
  const root = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let input = root;
  if (root.reconstruction && typeof root.reconstruction === 'object' && !Array.isArray(root.reconstruction)) input = root.reconstruction;
  else if (root.result && typeof root.result === 'object' && !Array.isArray(root.result)) {
    input = root.result.reconstruction && typeof root.result.reconstruction === 'object' && !Array.isArray(root.result.reconstruction) ? root.result.reconstruction : root.result;
  } else if (root.mapping && typeof root.mapping === 'object' && !Array.isArray(root.mapping)) {
    input = root.mapping.reconstruction && typeof root.mapping.reconstruction === 'object' && !Array.isArray(root.mapping.reconstruction) ? root.mapping.reconstruction : root.mapping;
  }
  const obj = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return {
    worldRules: mappingList(pickAlias(obj, MAPPING_KEY_ALIASES.worldRules), 300, 30),
    conflict: mappingField(obj, MAPPING_KEY_ALIASES.conflict, 600), solutions: mappingField(obj, MAPPING_KEY_ALIASES.solutions, 600),
    costs: mappingField(obj, MAPPING_KEY_ALIASES.costs, 600), consequences: mappingField(obj, MAPPING_KEY_ALIASES.consequences, 600),
    characters: normalizeCharacters(pickAlias(obj, MAPPING_KEY_ALIASES.characters)),
    payoffDesign: normalizePayoffDesign(pickAlias(obj, MAPPING_KEY_ALIASES.payoffDesign)),
    notes: mappingField(obj, MAPPING_KEY_ALIASES.notes, 1200),
  };
}
export function mappingDraftText(draft) {
  const obj = draft ?? {};
  return [obj.conflict, obj.solutions, obj.costs, obj.consequences, ...(obj.worldRules ?? []),
    ...(obj.characters ?? []).flatMap(x => [x.name, x.motivation, x.obstacle, x.arc]),
    ...(obj.payoffDesign ?? []).flatMap(x => [x.setup, x.pressure, x.payoff, x.upgrade]), obj.notes].filter(Boolean).join('\n');
}

export function computeChapterTargets(profile, targetCount, { sourceChapters = 0 } = {}) {
  const T = Number.isSafeInteger(targetCount) ? targetCount : 0;
  const rhythm = profile?.rhythm?.chapters ?? [];
  const N = Math.max(sourceChapters || 0, rhythm.length ? Math.max(...rhythm.map(r => r.index || 0)) : 0, 0);
  const warnings = [];
  if (!T || !profile) return { targets: [], warnings: ['尚未完成 AI 读书或没有已确认的旧书结构。'] };
  const rowAt = n => rhythm.find(row => row.index === n) ?? rhythm[Math.min(rhythm.length - 1, Math.max(0, n - 1))] ?? { intensity: 5, tension: '推进', emotion: '紧', hookIn: '', hookOut: '', pressure: '', payoff: '' };
  const segmentFor = n => (profile.structure?.segments ?? []).find(seg => n >= seg.sourceRange[0] && n <= seg.sourceRange[1]) ?? null;
  const targets = [];
  const sourceFor = index => {
    if (N <= 0) return { range: [index + 1, index + 1], peak: index + 1 };
    if (T === N) return { range: [index + 1, index + 1], peak: index + 1 };
    if (T < N) {
      const start = Math.floor(index * N / T) + 1, end = Math.max(start, Math.floor((index + 1) * N / T));
      let peak = start;
      for (let n = start; n <= end; n++) if (rowAt(n).intensity >= rowAt(peak).intensity) peak = n;
      return { range: [start, end], peak };
    }
    const start = Math.min(N, Math.floor(index * N / T) + 1);
    const end = Math.max(start, Math.min(N, Math.floor((index + 1) * N / T)));
    return { range: [start, end], peak: start };
  };
  if (N && T < N) warnings.push('目标 ' + T + ' 章少于旧书 ' + N + ' 章：会压缩支线与次要情节，建议改选 60/80 章或「遵循旧书规模」，或确认接受压缩。');
  if (N && T > N) warnings.push('目标 ' + T + ' 章多于旧书 ' + N + ' 章：部分旧书章节会展开到多章。');
  const unmatched = N && T < N && (profile.payoffChains?.length ?? 0) > 0
    ? (profile.payoffChains ?? []).slice(Math.max(1, T)).map(item => item.id + '（' + (item.type || '读者期待与回报') + '）') : [];
  if (unmatched.length) warnings.push('以下次要的读者期待与回报可能排不进目标章数，列为可舍弃项，不强行塞入：' + unmatched.slice(0, 8).join('、') + (unmatched.length > 8 ? ' 等 ' + unmatched.length + ' 条' : '') + '。');
  for (let index = 0; index < T; index++) {
    const { range, peak } = sourceFor(index);
    const row = rowAt(peak), segment = segmentFor(peak);
    targets.push({ chapterIndex: index + 1, sourceRange: range, function: segment?.function ?? segment?.role ?? '',
      role: segment?.role ?? '', tension: row.tension || '推进', emotion: row.emotion || '紧', intensity: row.intensity ?? 5,
      hookIn: row.hookIn || '', hookOut: row.hookOut || '', hookType: row.hookOut || '', payoffTypes: row.payoff ? [row.payoff] : [], compressed: Boolean(N && T < N) });
  }
  return { targets, warnings, sourceCount: N, targetCount: T };
}

export function bindChapterTargets(targets, chapters) {
  return (targets ?? []).map(item => ({ ...item, chapterId: chapters?.[item.chapterIndex - 1]?.id ?? '' }));
}

export function mappingCore(mapping) {
  if (!mapping || typeof mapping !== 'object') return {};
  const { mappingHash: _h, ...core } = mapping;
  return core;
}
export function mappingFingerprint(mapping) { return stableHash(canonical(mappingCore(mapping))); }

export function migrationReadyFor(book) {
  if (!isMigrationProject(book)) return true;
  const m = book.migration;
  return Boolean(m.profile?.confirmedAt && m.confirmedMapping?.confirmedAt && m.confirmedMapping.profileHash === m.profile.hash);
}
export function migrationNeedsMapping(book) { return isMigrationProject(book) && !migrationReadyFor(book); }

export function formalBasisSuffix(book) {
  if (!isMigrationProject(book) || !migrationReadyFor(book)) return [];
  const m = book.migration;
  return [m.profile.hash, m.confirmedMapping.mappingVersion ?? 1, mappingFingerprint(m.confirmedMapping)];
}

// ---------- 各筹备批次的迁书约束切片 ----------
const MIGRATION_PROTOCOL = Object.freeze({
  story: '迁书约束：新命题、冲突、代价、结局须承接已确认蓝图的主线功能与关键转折，不照搬原事件；写清新世界里的冲突成因、解决手段、胜利代价与后续影响。',
  world: '迁书约束：把蓝图角色功能位与关系张力落到新角色条目（anchor/voice/arc），功能位不遗漏；新世界规则要能承载爽点机制的代价与限制；所有名称与设定必须原创于新题材。',
  timeline: '迁书约束：按蓝图落点安排埋设、兑现与升级链的位置，伏笔回收不早于埋设；新事件必须重设成因与后果。',
  volumes: '迁书约束：新卷的段功能、张弛曲线与读者期待承接蓝图节奏；不是把原书章节换个名字。',
  segments: '迁书约束：段的功能、转折、读者期待、揭晓/暂扣窗口与 arc 情绪强度按给出的目标章落点安排；强度/情绪是估计值。',
  outlines: '迁书约束：每章按给出的迁书落点写功能、章首钩子、章尾变化、兑现与暂留项；不得复用原书专名或复述原事件。',
});
const MIGRATION_AUTHOR_PRIORITY = '最高优先：作者已写的新题材、核心创意（idea）、主线结局与设定是创作依据，必须延续其中的人物、世界与冲突，不得忽略或另起无关设定；';
export function migrationProtocolClause(kind) { return MIGRATION_PROTOCOL[kind] ? MIGRATION_AUTHOR_PRIORITY + MIGRATION_PROTOCOL[kind] : ''; }

export function buildMigrationBrief(book, batch) {
  if (!isMigrationProject(book) || !migrationReadyFor(book)) return null;
  const m = book.migration, mapping = m.confirmedMapping, profile = m.profile;
  const kind = batch?.kind;
  if (!['story', 'world', 'timeline', 'volumes', 'segments', 'outlines'].includes(kind)) return null;
  const clip = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : value;
  const base = {
    kind, idea: clip(mapping.idea ?? '', SETTINGS_IDEA_LIMIT), newGenre: clip(mapping.newGenre ?? '', 60), premise: clip(mapping.premise ?? '', 600),
    worldDirection: clip(mapping.worldDirection ?? '', 300), protagonist: clip(mapping.protagonist ?? '', 260), strategy: mapping.strategy || MAPPING_STRATEGY,
    rule: '以下是题材无关的叙事蓝图与作者新设定：作者已写的新题材、核心创意（idea）、主线与结局、世界与人物设定是最高优先的创作依据，所有生成都必须直接延续它们；蓝图只提供功能、节奏、爽点链与信息差参考，与作者设定冲突时按作者设定改写蓝图落点；不得忽略作者内容另起无关设定；不得复用原书专名或复述原事件。',
    roleSlots: (profile.roleSlots ?? []).slice(0, 8).map(slot => ({ id: slot.id, function: clip(slot.function, 80), motivation: clip(slot.motivation, 60), obstacle: clip(slot.obstacle, 60), arc: clip(slot.arc, 80) })),
    payoffChains: (profile.payoffChains ?? []).slice(0, 10).map(chain => ({ id: chain.id, type: clip(chain.type, 30), setup: clip(chain.setup, 60), pressure: clip(chain.pressure, 50), payoff: clip(chain.payoff, 60), upgrade: clip(chain.upgrade, 50), expectation: clip(chain.expectation, 50) })),
  };
  const targets = mapping.chapterTargets ?? [];
  if (kind === 'segments' || kind === 'outlines') {
    const start = kind === 'outlines' ? (batch.start ?? 0) : (batch.start ?? 0);
    const end = kind === 'outlines' || kind === 'segments' ? Math.min(targets.length, batch.end ?? (start + 20)) : targets.length;
    base.chapterTargets = targets.slice(start, end).map(row => ({ chapter: row.chapterIndex, range: row.sourceRange, function: clip(row.function, 60), role: clip(row.role, 20), tension: row.tension, emotion: row.emotion, intensity: row.intensity, hookIn: clip(row.hookIn, 40), hookOut: clip(row.hookOut, 40), payoffTypes: row.payoffTypes ?? [], compressed: Boolean(row.compressed) }));
  } else if (kind === 'volumes') {
    base.structure = (profile.structure?.segments ?? []).slice(0, 12).map(seg => ({ range: seg.sourceRange, role: clip(seg.role, 20), function: clip(seg.function, 70), turn: clip(seg.turn, 60) }));
  } else if (kind === 'timeline') {
    base.knowledgeGaps = (profile.knowledge?.gaps ?? []).slice(0, 10).map(gap => ({ whoKnowsSlot: clip(gap.whoKnowsSlot, 30), readerAdvantage: clip(gap.readerAdvantage, 60), revealAt: clip(gap.revealAt, 30), holdUntil: clip(gap.holdUntil, 30) }));
  } else if (kind === 'world') {
    base.relationArcs = (profile.relationArcs ?? []).slice(0, 12).map(rel => ({ from: rel.from, to: rel.to, tension: clip(rel.tension, 60) }));
  } else if (kind === 'story') {
    base.structure = (profile.structure?.segments ?? []).slice(0, 8).map(seg => ({ range: seg.sourceRange, function: clip(seg.function, 60), turn: clip(seg.turn, 50) }));
  }
  if (mapping.reconstruction) {
    const r = mapping.reconstruction;
    base.reconstruction = { conflict: clip(r.conflict ?? '', 160), solutions: clip(r.solutions ?? '', 120), costs: clip(r.costs ?? '', 120), consequences: clip(r.consequences ?? '', 120) };
  }
  const bytes = text => new TextEncoder().encode(JSON.stringify(text)).length;
  let size = bytes(base);
  // 超限时只裁蓝图数组，作者写下的 idea/新题材/设定不丢，也不让单元素数组卡在循环里。
  while (size > PROFILE_LIMITS.briefBytes) {
    const dropFrom = ['chapterTargets', 'structure', 'knowledgeGaps', 'relationArcs', 'payoffChains', 'roleSlots'].find(key => Array.isArray(base[key]) && base[key].length);
    if (!dropFrom) { base.truncated = true; break; }
    base[dropFrom] = base[dropFrom].slice(0, Math.floor(base[dropFrom].length / 2));
    if (!base[dropFrom].length) delete base[dropFrom];
    base.truncated = true;
    size = bytes(base);
  }
  return base;
}

// ---------- 三方节奏对照（仅提示，不评分） ----------
const CN_INTERVAL_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function intervalChapters(raw) {
  const values = [...String(raw ?? '').normalize('NFKC').matchAll(/\d+(?:\.\d+)?|[零〇一二两三四五六七八九十]+/gu)].map(([token]) => {
    if (/^\d/u.test(token)) return Number(token);
    if (!token.includes('十')) return CN_INTERVAL_DIGITS[token] ?? NaN;
    const [tens, ones] = token.split('十');
    return (tens ? CN_INTERVAL_DIGITS[tens] ?? NaN : 1) * 10 + (ones ? CN_INTERVAL_DIGITS[ones] ?? NaN : 0);
  }).filter(value => Number.isFinite(value) && value > 0);
  if (!values.length) return null;
  // 「第1-4章」「两到三章」这类区间按覆盖章数计，单个数字（如「五章左右」）直接取该值。
  return values.length >= 2 ? Math.abs(values[0] - values[1]) + 1 : values[0];
}
export function rhythmComparison(book, plan) {
  const notes = [];
  if (!isMigrationProject(book) || !plan) return notes;
  const profile = book.migration.profile;
  const mapping = book.migration.confirmedMapping;
  const sourceRows = profile?.rhythm?.chapters ?? [];
  const targets = mapping?.chapterTargets ?? [];
  const arcs = (plan.segments ?? []).flatMap(seg => seg.arc ?? []);
  const arcByChapter = new Map(arcs.map(row => [row.chapterId, row]));
  const planned = book.chapters.map((chapter, index) => ({ index: index + 1, value: arcByChapter.get(chapter.id)?.intensity ?? targets[index]?.intensity ?? 5 }));
  if (targets.length && sourceRows.length) {
    const sourcePeak = sourceRows.reduce((best, row) => (row.intensity > (best?.intensity ?? 0) ? row : best), null);
    const planPeak = planned.reduce((best, row) => (row.value > (best?.value ?? 0) ? row : best), null);
    if (sourcePeak && planPeak && targets.length >= 6) {
      const sourcePos = (sourcePeak.index - 1) / Math.max(1, Math.max(...sourceRows.map(r => r.index)) - 1);
      const planPos = (planPeak.index - 1) / Math.max(1, planned.length - 1);
      if (Math.abs(sourcePos - planPos) >= 0.25) notes.push('节奏对照：旧书最紧张的部分大约在 ' + Math.round(sourcePos * 100) + '% 进度处，当前计划最紧张的地方在第 ' + planPeak.index + ' 章（约 ' + Math.round(planPos * 100) + '% 进度）：可以检查高潮位置是否合适。');
    }
  }
  let lowRun = 0, lowStart = 0;
  for (const row of planned) {
    if (row.value <= 4) { if (!lowRun) lowStart = row.index; lowRun += 1; }
    else { if (lowRun >= 3) notes.push('节奏对照：第 ' + lowStart + '–' + (lowStart + lowRun - 1) + ' 章计划强度连续偏低（≤4），核对是否需要蓄力、小高潮或兑现。'); lowRun = 0; }
  }
  if (lowRun >= 3) notes.push('节奏对照：第 ' + lowStart + '–' + (lowStart + lowRun - 1) + ' 章计划强度连续偏低（≤4），核对是否需要蓄力、小高潮或兑现。');
  const chains = profile?.payoffChains ?? [];
  if (chains.length >= 2) {
    const intervals = chains.map(item => intervalChapters(item.interval)).filter(value => value != null);
    if (intervals.length >= 2) notes.push('期待与回报的间隔参考：旧书记录的回报大约每隔 ' + Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length) + ' 章出现一次；旧书数据是估算值，只作参考。');
  }
  const bodies = book.chapters.filter(chapter => chapter.body?.trim());
  if (bodies.length) {
    const stats = bodies.map(chapter => {
      const body = chapter.body;
      const dialogue = (body.match(/[“"「][^”"」]{1,400}[”"」]/gu) ?? []).join('').length;
      return { words: countWords(body), dialogueRatio: body.length ? dialogue / body.length : 0 };
    });
    const avgWords = Math.round(stats.reduce((sum, item) => sum + item.words, 0) / stats.length);
    const avgDialogue = Math.round(stats.reduce((sum, item) => sum + item.dialogueRatio, 0) / stats.length * 100);
    notes.push('正文统计：已写 ' + bodies.length + ' 章，平均每章 ' + avgWords + ' 字，对话约占 ' + avgDialogue + '%；和旧书节奏只作进度对照，不打分。');
  }
  return notes.slice(0, 8);
}

export function currentMigrationCheck(chapter) {
  const check = chapter?.migrationCheck;
  if (!check || typeof check !== 'object') return null;
  if (check.revision !== chapter.version) return null;
  if (check.bodyHash && check.bodyHash !== stableHash(String(chapter.body ?? ''))) return null;
  return check;
}

export function migrationModeLabel(mode) {
  return mode === 'migrationSource' ? '遵循旧书规模' : mode === 'formal20' ? '20 章' : mode === 'formal60' ? '60 章' : mode === 'formal80' ? '80 章' : String(mode ?? '');
}
export function migrationSourceCostNote(count) {
  if (!count) return '「遵循旧书规模」按原稿有效章数生成同等数量的章节安排与正文：AI 使用次数、耗时与费用随旧书章数明显增加，远高于 80 章档；解析原稿后给出估算。';
  const estimate = formalPreparationEstimateForCount(count);
  return '「遵循旧书规模」将按原稿 ' + count + ' 章生成 ' + count + ' 章计划与正文：约分 ' + estimate.batches + ' 批生成、预计调用约 ' + estimate.calls + ' 次（按实际调用统计）；AI 使用次数、耗时与费用随旧书章数明显增加，远高于 80 章档。';
}

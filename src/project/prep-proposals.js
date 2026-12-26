// 五组写作准备更新提案（①②③④⑥；⑤写作规则永不参与）：严格校验、字段级来源、冲突矩阵、批量覆盖与撤销。
import { id } from '../chapters/chapter-model.js';
import { fingerprint } from '../review/core/ids.mjs';
import { buildPlannedHandoffs, refreshWritingChecks } from './formal-writing.js';
import { formalBasis, isFormal, mergePlanThreads, validateReleasedPlan } from './formal-production.js';
import { libraryEdits } from '../story-library/formal-library.js';
import { normalizeTechniqueCard, defaultTechniques } from '../techniques/model.mjs';
import { provenanceKey, readProvenance, writeProvenance } from './prep-provenance.js';
import { normalizeReferenceScope } from './references.js';
import { utf8Bytes } from './material.js';

export const PREP_GROUPS = Object.freeze(['outline', 'story', 'world', 'people', 'continuity', 'extras']);
export const PREP_GROUP_TITLES = Object.freeze({
  outline: '① 本章怎么写', story: '② 作品与世界', world: '② 作品与世界', people: '③ 人物与关系', continuity: '④ 伏笔与承接', extras: '⑥ 补充参考',
});
export const PREP_GROUP_LABELS = Object.freeze({
  outline: '① 本章怎么写', story: '② 作品与世界', world: '② 作品与世界', people: '③ 人物与关系', continuity: '④ 伏笔与承接', extras: '⑥ 补充参考',
});
export const MAX_PROPOSALS_PER_CHUNK = 30;
export const MAX_PROPOSALS_PER_GROUP = 10;
export const MAX_QUOTE_CHARS = 400;
export const MAX_STORED_PROPOSALS = 400;
export const MAX_PREP_HISTORY = 20;
export const MAX_PREP_HISTORY_BYTES = 512 * 1024;
export const PREP_ORIGIN_LABELS = Object.freeze({ manual: '手写', body: '正文', reference: '范文', ai: 'AI', unknown: '来源不明', empty: '未填写', cleared: '已清空' });

const FIELD_TABLE = {
  'outline:outline': { title: { text: 100, required: true }, beat: { text: 2000 }, writingBrief: { text: 2000 }, mustDeliver: { text: 1000 }, hold: { text: 1000 }, povId: { text: 80 }, placeId: { text: 80 }, day: { int: true }, threadIds: { ids: true }, referenceIds: { ids: true }, actions: { actions: true } },
  'outline:chapter': { title: { text: 100, required: true }, beat: { text: 2000 }, writingBrief: { text: 2000 } },
  'story:story': { proposition: { text: 4000, required: true }, conflict: { text: 4000 }, stakes: { text: 4000 }, opening: { text: 4000 }, turningPoint: { text: 4000 }, climax: { text: 4000 }, ending: { text: 4000 }, looseEnds: { looseEnds: true } },
  'story:book': { intro: { text: 20000 }, premise: { text: 4000 }, guide: { text: 20000 }, title: { text: 100 }, genre: { text: 60 } },
  'world:entry': { group: { text: 20 }, name: { text: 80, required: true }, label: { text: 60 }, description: { text: 2000 } },
  'world:book': { intro: { text: 20000 }, premise: { text: 4000 }, guide: { text: 20000 } },
  'people:entry': { name: { text: 80, required: true }, label: { text: 60 }, description: { text: 2000 }, 'character.anchor': { text: 300 }, 'character.voice': { text: 240 }, 'character.arc': { text: 300 } },
  'people:relation': { from: { text: 80, required: true }, to: { text: 80, required: true }, label: { text: 60, required: true }, description: { text: 2000 } },
  'continuity:thread': { title: { text: 100, required: true }, clue: { text: 2000 }, secret: { text: 2000 }, closureIntent: { closure: true }, setupId: { text: 80 }, payoffId: { text: 80 } },
  'continuity:event': { chapterId: { text: 80, required: true }, event: { text: 1000, required: true }, subjectIds: { ids: true } },
  'extras:technique': { card: { card: true }, title: { text: 40, required: true }, scope: { text: 20 }, type: { text: 20, required: true }, tags: { ids: true }, logic: { object: true }, avoid: { ids: true } },
  'extras:observation': { text: { text: 600, required: true }, reason: { text: 400 }, confidence: { number: true } },
};
const TARGET_TYPES = {
  outline: ['outline', 'chapter'],
  story: ['story', 'book'],
  world: ['entry', 'book'],
  people: ['entry', 'relation'],
  continuity: ['thread', 'event'],
  extras: ['observation', 'technique'],
};
const ADD_TARGETS = new Set(['entry', 'relation', 'thread', 'event', 'technique']);
// 模型常用同义动词：modify/change/edit/revise/append/create 等归一为 set/add；命中别名记为 opAlias。
const OP_ALIASES = { modify: 'set', change: 'set', edit: 'set', revise: 'set', replace: 'set', append: 'set', patch: 'set', create: 'add', insert: 'add', new: 'add', add_new: 'add' };
export function coerceOp(rawOp) {
  if (rawOp === undefined || rawOp === null || rawOp === '') return { op: 'set', alias: null };
  const op = String(rawOp).trim().toLowerCase();
  if (['set', 'add', 'update'].includes(op)) return { op, alias: op === 'update' ? 'update' : null };
  if (OP_ALIASES[op]) return { op: OP_ALIASES[op], alias: op };
  return null;
}
const FORBIDDEN_KEYS = new Set(['rules', 'rule', 'writingRules', 'styleRules', 'ruleList', 'ruleItems']);
const MAJOR_BOOK_FIELDS = new Set(['title', 'genre', 'premise']);

export const prepInvalid = (reason) => Object.assign(new Error('写作准备提案不合法：' + reason), { prepInvalid: true });
const nowIso = () => new Date().toISOString();
const canonicalText = (value) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ');
const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isEmptyValue = (value) => value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0);

function hasForbiddenKeys(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenKeys(item, depth + 1));
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], depth + 1)) return true;
  }
  return false;
}
function quoteFound(text, quote) {
  if (!quote) return false;
  if (text.includes(quote)) return true;
  const fold = (value) => value.replace(/[“”„‟‘’「」『』"']/gu, '"');
  return fold(text).includes(fold(quote));
}
function normalizeFieldValue(kind, rawValue) {
  if (!kind) return { ok: false };
  if (kind.text !== undefined) {
    if (typeof rawValue !== 'string') return { ok: false };
    const text = rawValue.trim();
    if (text.length > kind.text || (kind.required && !text)) return { ok: false };
    return { ok: true, value: text };
  }
  if (kind.int) return Number.isSafeInteger(rawValue) && rawValue >= 0 ? { ok: true, value: rawValue } : { ok: false };
  if (kind.ids) {
    if (!Array.isArray(rawValue) || rawValue.length > 50 || rawValue.some((item) => typeof item !== 'string' || !item.trim())) return { ok: false };
    return { ok: true, value: [...new Set(rawValue.map((item) => item.trim()))] };
  }
  if (kind.actions) {
    if (!Array.isArray(rawValue) || rawValue.length > 20) return { ok: false };
    const rows = [];
    for (const row of rawValue) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false };
      const actorId = typeof row.actorId === 'string' ? row.actorId.trim() : '';
      const action = typeof row.action === 'string' ? row.action.trim().slice(0, 1000) : '';
      const cause = typeof row.cause === 'string' ? row.cause.trim().slice(0, 1000) : '';
      if (!actorId || !action) return { ok: false };
      rows.push({ actorId, action, cause });
    }
    return { ok: true, value: rows };
  }
  if (kind.looseEnds) {
    if (!Array.isArray(rawValue) || rawValue.length > 20) return { ok: false };
    const rows = [];
    for (const item of rawValue) {
      const text = typeof item === 'string' ? item : item?.text;
      if (typeof text !== 'string' || !text.trim() || text.trim().length > 1000) return { ok: false };
      rows.push({ intent: 'carry', text: text.trim() });
    }
    return { ok: true, value: rows };
  }
  if (kind.closure) return rawValue === 'close' || rawValue === 'carry' ? { ok: true, value: rawValue } : { ok: false };
  if (kind.number) return typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue >= 0 && rawValue <= 1 ? { ok: true, value: rawValue } : { ok: false };
  if (kind.object) return rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue) ? { ok: true, value: rawValue } : { ok: false };
  if (kind.card) {
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) return { ok: false };
    const title = typeof rawValue.title === 'string' ? rawValue.title.trim().slice(0, 40) : '';
    const type = typeof rawValue.type === 'string' ? rawValue.type.trim().slice(0, 20) : '';
    if (!title || !type) return { ok: false };
    return { ok: true, value: rawValue };
  }
  return { ok: false };
}

// 校验并规范化模型返回的五组提案；rules 组/嵌套 rules 字段/范文超范围直接拒收整块回包。
export function normalizePrepProposals(rawProposals, context = {}) {
  if (!Array.isArray(rawProposals)) throw prepInvalid('缺少 prepProposals 列表。');
  if (rawProposals.length > MAX_PROPOSALS_PER_CHUNK) throw prepInvalid('prepProposals 超过每块 ' + MAX_PROPOSALS_PER_CHUNK + ' 条上限。');
  if (hasForbiddenKeys(rawProposals)) throw prepInvalid('不接受写作规则（rules）相关提案。');
  const isReference = context.source?.type === 'reference';
  const scope = isReference ? normalizeReferenceScope(context.scope) : PREP_GROUPS;
  const sourceText = String(context.sourceText ?? '');
  const proposals = [], rejected = [];
  const groupCounts = new Map();
  rawProposals.forEach((raw, index) => {
    const drop = (reason) => rejected.push({ index, reason });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { drop('格式无效'); return; }
    const group = raw.group;
    if (group === 'rules') throw prepInvalid('写作规则（rules）不参与 AI 重读。');
    if (!PREP_GROUPS.includes(group)) throw prepInvalid('group 无效：' + String(group));
    if (isReference && !scope.includes(group)) throw prepInvalid('范文提案超出保存时选择的影响范围（' + group + '）。');
    const targets = TARGET_TYPES[group];
    const targetType = typeof raw.targetType === 'string' && raw.targetType ? raw.targetType : targets[0];
    if (!targets.includes(targetType)) throw prepInvalid('targetType 无效：' + String(targetType));
    const coerced = coerceOp(raw.op);
    if (!coerced) { drop('op 无效'); return; }
    const op = coerced.op === 'update' ? 'set' : coerced.op;
    const opAlias = coerced.alias && coerced.alias !== 'update' ? coerced.alias : '';
    const targetId = typeof raw.targetId === 'string' ? raw.targetId.trim().slice(0, 120) : '';
    const table = FIELD_TABLE[group + ':' + targetType] ?? {};
    let field = typeof raw.field === 'string' ? raw.field.trim() : '';
    let value;
    let tempId = '';
    if (ADD_TARGETS.has(targetType) && op === 'add') {
      tempId = typeof raw.tempId === 'string' && raw.tempId.trim() ? raw.tempId.trim().slice(0, 120) : (targetId || ('new:' + group + ':' + index));
      if (targetType === 'technique') {
        const card = normalizeFieldValue(table.card, raw.value);
        if (!card.ok) { drop('技法卡字段无效'); return; }
        field = 'card'; value = card.value;
      } else {
        // 新增条目时模型可能同时带 field（description/title/event 等），只要 value 是对象就按完整条目解析，不能按 field 再包一层。
        const entityRaw = raw.value && typeof raw.value === 'object' && !Array.isArray(raw.value) ? raw.value : { [field || 'name']: raw.value };
        // 模型天然会把人物特征写成嵌套 character 对象；归一成白名单里的 character.anchor/voice/arc。
        const entity = { ...entityRaw };
        if (entity.character && typeof entity.character === 'object' && !Array.isArray(entity.character)) {
          for (const key of ['anchor', 'voice', 'arc']) if (entity['character.' + key] === undefined && entity.character[key] !== undefined) entity['character.' + key] = entity.character[key];
          delete entity.character;
        }
        // 人物条目新增时模型常附带 group:"人物"（人物分组固定，不写入 value）；仅接受该固定值，其余未知字段仍拒收。
        if (group === 'people' && Object.hasOwn(entity, 'group')) {
          if (String(entity.group ?? '').trim() === '人物') delete entity.group;
        }
        const allowed = Object.keys(table);
        const normalized = {};
        for (const [key, item] of Object.entries(entity)) {
          if (!allowed.includes(key)) { drop('不支持的字段：' + key); return; }
          const checked = normalizeFieldValue(table[key], item);
          if (!checked.ok) { drop('字段值无效：' + key); return; }
          normalized[key] = checked.value;
        }
        if (!Object.keys(normalized).length) { drop('新增条目没有字段'); return; }
        for (const [key, kind] of Object.entries(table)) if (kind.required && !Object.hasOwn(normalized, key)) { drop('缺少必填字段：' + key); return; }
        if (targetType === 'thread' && !String(normalized.secret ?? '').trim()) { drop('新增伏笔缺少真相（secret）；正文尚未揭示时写「尚未揭示」'); return; }
        if (targetType === 'relation' && normalized.from === normalized.to) { drop('关系起点与终点不能相同'); return; }
        field = 'entity'; value = normalized;
      }
      targetId;
    } else {
      if (!field || !Object.hasOwn(table, field)) { drop('字段不在白名单：' + field); return; }
      if (targetType === 'technique' && field !== 'card' && !['title', 'scope', 'type', 'tags', 'logic', 'avoid'].includes(field)) { drop('字段不在白名单'); return; }
      const checked = normalizeFieldValue(table[field], raw.value);
      if (!checked.ok) { drop('字段值无效：' + field); return; }
      value = checked.value;
      const needsTarget = !['book', 'story', 'observation'].includes(targetType);
      if (needsTarget && !targetId) { drop('缺少目标 ID'); return; }
    }
    if (targetType === 'outline' && !targetId) { drop('缺少章节 ID'); return; }
    const quote = typeof raw.quote === 'string' ? raw.quote.trim() : '';
    if (!quote || quote.length > MAX_QUOTE_CHARS || !quoteFound(sourceText, quote)) { drop('quote 未在来源原文逐字出现'); return; }
    const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 400) : '';
    if (!reason) { drop('缺少理由'); return; }
    const certainty = raw.certainty === 'explicit' ? 'explicit' : 'inferred';
    const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.max(0, Math.min(1, raw.confidence)) : 0.5;
    const count = (groupCounts.get(group) ?? 0) + 1;
    if (count > MAX_PROPOSALS_PER_GROUP) throw prepInvalid('同一组提案超过 ' + MAX_PROPOSALS_PER_GROUP + ' 条上限（' + group + '）。');
    groupCounts.set(group, count);
    const source = {
      type: context.source?.type ?? 'chapter',
      ...(isReference ? { referenceId: context.source?.referenceId ?? '' } : { chapterId: context.source?.chapterId ?? '' }),
      revision: context.source?.revision ?? '',
      ...(context.source?.title ? { title: context.source.title } : {}),
      chunkIndex: context.source?.chunkIndex ?? 0,
      chunkCount: context.source?.chunkCount ?? 1,
    };
    proposals.push({
      id: String(context.batchId ?? 'prep') + ':' + String(context.source?.chapterId ?? context.source?.referenceId ?? '') + ':' + String(context.chunkPrefix ?? '') + index,
      batchId: String(context.batchId ?? ''),
      group, op: ADD_TARGETS.has(targetType) && op === 'add' ? 'add' : 'set',
      targetType, targetId, ...(tempId ? { tempId } : {}), ...(opAlias ? { opAlias } : {}), field, value, quote, certainty, reason, confidence,
      source, planVersion: Number.isSafeInteger(context.planVersion) ? context.planVersion : 0,
      status: 'pending', createdAt: context.now ?? nowIso(),
    });
  });
  return { proposals, rejected };
}

// 新增条目必填字段是否齐全（新增伏笔缺 secret 等导致计划校验失败时，用于判断源计划本身是否合法）。
const ADD_REQUIRED = { entry: ['name'], relation: ['from', 'to', 'label'], thread: ['title', 'clue', 'secret'], event: ['chapterId', 'event'], technique: ['title', 'type'] };
export function missingProposalFields(proposal) {
  if (!proposal || proposal.op !== 'add') return [];
  const required = ADD_REQUIRED[proposal.targetType] ?? [];
  const value = proposal.value && typeof proposal.value === 'object' ? proposal.value : {};
  return required.filter((field) => !String(value[field] ?? '').trim());
}

export function normalizePrepObservations(rawList, context = {}) {
  if (rawList === undefined || rawList === null) return [];
  if (!Array.isArray(rawList)) throw prepInvalid('observations 必须是列表。');
  if (rawList.length > 10) throw prepInvalid('observations 超过每块 10 条上限。');
  const isReference = context.source?.type === 'reference';
  const sourceText = String(context.sourceText ?? '');
  const out = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, 600) : '';
    const quote = typeof raw.quote === 'string' ? raw.quote.trim() : '';
    if (!text || !quote || quote.length > MAX_QUOTE_CHARS || !quoteFound(sourceText, quote)) continue;
    out.push({
      id: 'obs-' + id(),
      source: { type: context.source?.type ?? 'chapter', id: isReference ? (context.source?.referenceId ?? '') : (context.source?.chapterId ?? ''), revision: context.source?.revision ?? '', chunkIndex: context.source?.chunkIndex ?? 0, quote },
      text, reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 400) : '',
      confidence: typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.max(0, Math.min(1, raw.confidence)) : 0.5,
      createdAt: nowIso(), status: 'candidate',
    });
  }
  return out;
}

// 五组当前资料快照与稳定 ID 白名单（不含写作规则）；随每次重读块交给模型。
export function prepContextFor(book, chapter = null) {
  const p = book.production;
  const formal = Boolean(p?.plan || p?.pendingPlan);
  const plan = p?.pendingPlan ?? p?.plan ?? null;
  const entries = (book.entries ?? []).map((entry) => ({ id: entry.id, group: entry.group, name: entry.name, label: entry.label ?? '', description: entry.description ?? '', ...(Array.isArray(entry.aliases) && entry.aliases.length ? { aliases: entry.aliases } : {}), ...(entry.character ? { character: entry.character } : {}) }));
  const relations = (book.relations ?? []).map((row) => ({ id: row.id, from: row.from, to: row.to, label: row.label, description: row.description ?? '' }));
  const threads = (book.threads ?? []).map((row) => ({ id: row.id, title: row.title, clue: row.clue ?? '', secret: row.secret ?? '', closureIntent: row.closureIntent ?? 'carry', setupId: row.setupId ?? '', payoffId: row.payoffId ?? '' }));
  const outline = chapter
    ? (plan?.outlines?.find((row) => row.id === chapter.id) ?? (plan?.outlineEdits?.[chapter.id] ? { ...plan.outlineEdits[chapter.id] } : null) ?? (!formal ? { title: chapter.title, beat: chapter.beat ?? '', writingBrief: chapter.writingBrief ?? '' } : null))
    : null;
  return {
    formal,
    groups: {
      outline: { chapterId: chapter?.id ?? '', outline: outline ?? null },
      story: plan?.story ?? { proposition: '', conflict: '', stakes: '', opening: '', turningPoint: '', climax: '', ending: '', closed: true, looseEnds: [] },
      world: { entries: entries.filter((entry) => entry.group !== '人物'), book: { title: book.title ?? '', genre: book.genre ?? '', intro: book.intro ?? '', premise: book.premise ?? '', guide: book.guide ?? '' } },
      people: { entries: entries.filter((entry) => entry.group === '人物'), relations },
      continuity: { threads, events: plan?.timeline?.events ?? [] },
      extras: { techniques: (book.techniques?.cards ?? []).map((card) => ({ id: card.id, title: card.title, scope: card.scope, type: card.type, status: card.status, enabled: card.enabled })) },
    },
    ids: {
      chapters: book.chapters.map((item, index) => ({ id: item.id, order: index + 1, title: item.title })),
      people: entries.filter((entry) => entry.group === '人物').map((entry) => ({ id: entry.id, name: entry.name })),
      places: entries.filter((entry) => entry.group === '世界观').map((entry) => ({ id: entry.id, name: entry.name })),
      threads: threads.map((row) => ({ id: row.id, title: row.title })),
    },
    allowedFields: FIELD_TABLE,
  };
}

function peekStore(book) {
  const p = book.production;
  if (p?.plan && p.plan.status === 'confirmed' && p.plan.planVersion === p.planVersion) return { kind: 'plan', plan: p.plan, formal: true };
  if (isFormal(book)) return { kind: 'pending', plan: p?.pendingPlan ?? null, formal: true };
  return { kind: 'free', formal: false };
}
function ensureStore(book) {
  const store = peekStore(book);
  if (store.kind === 'pending' && !store.plan) {
    const p = book.production;
    p.pendingPlan = { id: id(), basePlanVersion: p.planVersion, basis: formalBasis(book), status: 'draft', partial: {} };
    store.plan = p.pendingPlan;
  }
  return store;
}
function markPartial(store, kind) {
  if (store.kind !== 'pending' || !store.plan) return;
  store.plan.partial ??= {};
  store.plan.partial[kind] = true;
}
const chapterById = (book, chapterId) => book.chapters?.find((chapter) => chapter.id === chapterId) ?? null;

// 解析稳定 ID：先稳定 ID，再同批新增临时 ID，最后唯一同名；同名歧义报错，不按同名合并。
function resolveRef(book, store, kind, raw, tempMap) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return { error: '引用为空' };
  const temp = tempMap.get('temp:' + value);
  if (temp) {
    if (kind === 'thread' && temp.targetType === 'thread') return { id: temp.id };
    if (kind === 'person' && temp.targetType === 'entry' && temp.group === 'people') return { id: temp.id };
    if (kind === 'place' && temp.targetType === 'entry' && temp.group === 'world') return { id: temp.id };
    if (kind === 'any-entry' && temp.targetType === 'entry') return { id: temp.id };
  }
  const byName = tempMap.get(kind + ':name:' + value);
  if (byName) return byName.ambiguous ? { error: '同名歧义：' + value } : { id: byName.id };
  if (kind === 'thread') {
    const threads = store.formal ? store.plan?.timeline?.threads : book.threads;
    return threads?.some((row) => row.id === value) ? { id: value } : { error: '找不到伏笔：' + value };
  }
  if (kind === 'person') {
    const entries = (store.formal ? store.plan?.world?.entries : book.entries) ?? [];
    if (entries.some((row) => row.id === value && row.group === '人物')) return { id: value };
    const matched = entries.filter((row) => row.group === '人物' && row.name === value);
    if (matched.length === 1) return { id: matched[0].id };
    if (matched.length > 1) return { error: '人物同名歧义：' + value };
    return { error: '找不到人物：' + value };
  }
  if (kind === 'place') {
    const entries = (store.formal ? store.plan?.world?.entries : book.entries) ?? [];
    if (entries.some((row) => row.id === value && row.group === '世界观')) return { id: value };
    const matched = entries.filter((row) => row.group === '世界观' && row.name === value);
    if (matched.length === 1) return { id: matched[0].id };
    if (matched.length > 1) return { error: '地点同名歧义：' + value };
    return { error: '找不到地点：' + value };
  }
  if (kind === 'any-entry') {
    const entries = (store.formal ? store.plan?.world?.entries : book.entries) ?? [];
    if (entries.some((row) => row.id === value)) return { id: value };
    const matched = entries.filter((row) => row.name === value);
    if (matched.length === 1) return { id: matched[0].id };
    if (matched.length > 1) return { error: '设定同名歧义：' + value };
    return { error: '找不到设定：' + value };
  }
  if (kind === 'chapter') return chapterById(book, value) ? { id: value } : { error: '找不到章节：' + value };
  return { error: '未知引用类型' };
}
function mapRefs(proposal, value, resolver) {
  const field = proposal.field;
  const single = (kind, raw) => { const result = resolver(kind, raw); if (result.error) throw prepInvalid(result.error); return result.id; };
  if (proposal.targetType === 'outline') {
    if (field === 'povId') return single('person', value);
    if (field === 'placeId') return single('place', value);
    if (field === 'threadIds') return value.map((item) => single('thread', item));
    if (field === 'referenceIds') return value.map((item) => single('any-entry', item));
    if (field === 'actions') return value.map((row) => ({ ...row, actorId: single('person', row.actorId) }));
    return value;
  }
  if (proposal.group === 'people' && proposal.targetType === 'relation') {
    if (proposal.field === 'from' || proposal.field === 'to') return single('person', value);
    if (proposal.field === 'entity') return { ...value, from: single('person', value.from), to: single('person', value.to) };
    return value;
  }
  if (proposal.group === 'continuity' && proposal.targetType === 'thread') {
    if (proposal.field === 'setupId') return value ? single('chapter', value) : '';
    if (proposal.field === 'payoffId') return value ? single('chapter', value) : '';
    if (proposal.field === 'entity') return { ...value, ...(value.setupId ? { setupId: single('chapter', value.setupId) } : {}), ...(value.payoffId ? { payoffId: single('chapter', value.payoffId) } : {}) };
    return value;
  }
  if (proposal.group === 'continuity' && proposal.targetType === 'event') {
    if (proposal.field === 'chapterId') return single('chapter', value);
    if (proposal.field === 'subjectIds') return value.map((item) => single('person', item));
    if (proposal.field === 'entity') return { ...value, chapterId: single('chapter', value.chapterId), subjectIds: (value.subjectIds ?? []).map((item) => single('person', item)) };
    return value;
  }
  return value;
}

function buildTempMap(proposals) {
  const tempMap = new Map();
  const infoById = new Map();
  const prefixOf = (proposal) => ({ entry: 'entry', relation: 'relation', thread: 'thread', event: 'event', technique: 'tech' }[proposal.targetType] ?? 'item');
  const entryGroupOf = (proposal) => (proposal.targetType === 'entry' ? (proposal.group === 'people' ? 'people' : 'world') : '');
  // 先给普通新增分配稳定 ID；合并到已有条目的新增直接指向目标稳定 ID，不再占新 ID。
  for (const proposal of proposals) {
    if (proposal.op !== 'add') continue;
    if (proposal.reconcile?.action === 'merge') {
      const targetId = proposal.reconcile.targetId || (proposal.reconcile.targetProposalId ? '' : '');
      if (targetId) {
        const info = { id: targetId, targetType: 'entry', group: entryGroupOf(proposal), proposalId: '' };
        proposal.resolvedId = targetId;
        infoById.set(proposal.id, info);
      } else if (proposal.reconcile.targetProposalId && infoById.has(proposal.reconcile.targetProposalId)) {
        const info = infoById.get(proposal.reconcile.targetProposalId);
        proposal.resolvedId = info.id;
        infoById.set(proposal.id, info);
      } else {
        proposal.resolvedId = proposal.resolvedId ?? (prefixOf(proposal) + '-' + id());
        infoById.set(proposal.id, { id: proposal.resolvedId, targetType: proposal.targetType, group: entryGroupOf(proposal), proposalId: proposal.id });
      }
      continue;
    }
    proposal.resolvedId = proposal.resolvedId ?? (prefixOf(proposal) + '-' + id());
    infoById.set(proposal.id, { id: proposal.resolvedId, targetType: proposal.targetType, group: entryGroupOf(proposal), proposalId: proposal.id });
  }
  const registerNames = (proposal, info, names) => {
    for (const raw of names) {
      const name = String(raw ?? '').trim();
      if (!name) continue;
      const groupKey = info.targetType === 'entry' ? (info.group === 'people' ? 'person' : info.group === 'world' ? 'place' : 'entry') : proposal.targetType;
      const key = groupKey + ':name:' + name;
      const existing = tempMap.get(key);
      if (existing && existing.id !== info.id) { existing.ambiguous = true; tempMap.set(key, existing); }
      else tempMap.set(key, { id: info.id, ambiguous: false });
      if (info.targetType === 'entry') {
        const anyKey = 'any-entry:name:' + name;
        const anyExisting = tempMap.get(anyKey);
        if (anyExisting && anyExisting.id !== info.id) { anyExisting.ambiguous = true; tempMap.set(anyKey, anyExisting); }
        else tempMap.set(anyKey, { id: info.id, ambiguous: false });
      }
    }
  };
  for (const proposal of proposals) {
    if (proposal.op !== 'add') continue;
    const info = infoById.get(proposal.id);
    tempMap.set('temp:' + (proposal.tempId || proposal.id), info);
    tempMap.set('temp:' + proposal.id, info);
    tempMap.set('id:' + (proposal.tempId || proposal.id), info);
    tempMap.set('id:' + proposal.id, info);
    const name = proposal.targetType === 'entry' ? proposal.value?.name : proposal.targetType === 'thread' ? proposal.value?.title : '';
    registerNames(proposal, info, proposal.reconcile?.action === 'merge' ? [name, proposal.reconcile.alias] : [name]);
  }
  return tempMap;
}

function outlineAccessor(book, store, targetId, field) {
  const chapter = chapterById(book, targetId);
  if (store.kind === 'free') {
    if (!chapter) return null;
    const key = provenanceKey('outline', 'chapter', chapter.id, field);
    return { key, exists: !isEmptyValue(chapter[field]), group: 'outline', targetType: 'chapter', targetId: chapter.id,
      get: () => chapter[field], set: (value) => { chapter[field] = value; } };
  }
  if (!store.plan) return null;
  const plan = store.plan;
  const row = Array.isArray(plan.outlines) ? plan.outlines.find((item) => item.id === targetId) : null;
  let editRow = plan.outlineEdits?.[targetId] ?? null;
  if (!row && !editRow && !chapter && store.kind !== 'pending') return null;
  const read = () => {
    if (row && row[field] !== undefined) return row[field];
    if (editRow && editRow[field] !== undefined) return editRow[field];
    if (chapter) {
      if (field === 'day' && chapter.planMeta?.relativeTime !== undefined) return chapter.planMeta.relativeTime;
      if (field === 'mustDeliver' || field === 'hold' || field === 'actions' || field === 'threadIds' || field === 'placeId') return chapter.planMeta?.[field];
      if (field === 'referenceIds' && chapter.referenceIds !== undefined) return chapter.referenceIds;
      if (field === 'title' || field === 'beat' || field === 'writingBrief' || field === 'povId') return chapter[field];
    }
    return undefined;
  };
  const key = provenanceKey('outline', 'outline', targetId, field);
  return { key, exists: !isEmptyValue(read()), group: 'outline', targetType: 'outline', targetId,
    get: read,
    set: (value) => {
      let target = row ?? editRow;
      if (!target && store.kind === 'pending') {
        plan.outlineEdits ??= {};
        editRow = plan.outlineEdits[targetId] ??= { id: targetId };
        target = editRow;
      }
      if (!target) throw new Error('找不到要修改的章节安排。');
      target[field] = value;
      markPartial(store, 'outlines');
    } };
}

function makeAccessor(book, store, spec) {
  const { group, field } = spec;
  const targetType = spec.targetType;
  const targetId = spec.targetId ?? '';
  if (group === 'outline') return outlineAccessor(book, store, targetId, field);
  if (targetType === 'book') {
    if (!['intro', 'premise', 'guide', 'title', 'genre'].includes(field)) return null;
    const key = provenanceKey(group, 'book', '', field);
    return { key, exists: !isEmptyValue(book[field]), group, targetType: 'book', targetId: '',
      get: () => book[field] ?? '', set: (value) => { book[field] = value; } };
  }
  if (group === 'story' && targetType === 'story') {
    if (!store.plan) return null;
    const plan = store.plan;
    const key = provenanceKey('story', 'story', '', field);
    return { key, exists: !isEmptyValue(plan.story?.[field]), group, targetType: 'story', targetId: '',
      get: () => (plan.story ? plan.story[field] : undefined),
      set: (value) => {
        if (!plan.story) { plan.story = { proposition: '', conflict: '', stakes: '', opening: '', turningPoint: '', climax: '', ending: '', closed: true, looseEnds: [] }; markPartial(store, 'story'); }
        plan.story[field] = value;
        plan.story.closed = true;
      } };
  }
  if (group === 'world' || group === 'people') {
    if (store.formal && !store.plan) return null;
    const plan = store.formal ? store.plan : null;
    if (targetType === 'entry') {
      const entries = store.formal ? plan.world?.entries : book.entries;
      const entry = entries?.find((row) => row.id === targetId);
      if (!entry) return null;
      if (group === 'world' && entry.group === '人物') return null;
      if (group === 'people' && entry.group !== '人物') return null;
      const characterField = field.startsWith('character.') ? field.slice(10) : '';
      const key = provenanceKey(group, 'entry', targetId, field);
      const read = () => (characterField ? (entry.character?.[characterField] ?? '') : entry[field]);
      return { key, exists: !isEmptyValue(read()), group, targetType: 'entry', targetId,
        get: read,
        set: (value) => {
          if (characterField) { entry.character ??= { anchor: '', voice: '', arc: '' }; entry.character[characterField] = value; }
          else entry[field] = value;
          markPartial(store, 'world');
        } };
    }
    if (targetType === 'relation') {
      const relations = store.formal ? plan.world?.relations : book.relations;
      const relation = relations?.find((row) => row.id === targetId);
      if (!relation) return null;
      const key = provenanceKey('people', 'relation', targetId, field);
      return { key, exists: !isEmptyValue(relation[field]), group: 'people', targetType: 'relation', targetId,
        get: () => relation[field], set: (value) => { relation[field] = value; markPartial(store, 'world'); } };
    }
    return null;
  }
  if (group === 'continuity') {
    if (store.formal && !store.plan) return null;
    const plan = store.formal ? store.plan : null;
    if (targetType === 'thread') {
      const threads = store.formal ? plan.timeline?.threads : book.threads;
      const thread = threads?.find((row) => row.id === targetId);
      if (!thread) return null;
      const key = provenanceKey('continuity', 'thread', targetId, field);
      return { key, exists: !isEmptyValue(thread[field]), group, targetType: 'thread', targetId,
        get: () => thread[field],
        set: (value) => { thread[field] = value; if (field === 'closureIntent' && value === 'carry') thread.payoffId = ''; markPartial(store, 'timeline'); } };
    }
    if (targetType === 'event') {
      const events = store.formal ? plan.timeline?.events : book.timelineEvents;
      if (!Array.isArray(events) || !events.length) return null;
      let index = /^\d+$/u.test(targetId) ? Number(targetId) : -1;
      if (index < 0 || index >= events.length) index = events.findIndex((row) => row.chapterId === targetId);
      if (index < 0) return null;
      const event = events[index];
      const key = provenanceKey('continuity', 'event', String(index), field);
      return { key, exists: !isEmptyValue(event[field]), group, targetType: 'event', targetId: String(index),
        get: () => event[field], set: (value) => { event[field] = value; markPartial(store, 'timeline'); } };
    }
    return null;
  }
  if (group === 'extras' && targetType === 'technique') {
    const card = (book.techniques?.cards ?? []).find((row) => row.id === targetId);
    if (!card) return null;
    const key = provenanceKey('extras', 'technique', targetId, field);
    return { key, exists: true, group, targetType: 'technique', targetId, card, get: () => (field === 'card' ? card : card[field]), set: () => {} };
  }
  return null;
}

function fieldOrigin(book, store, proposal, accessor) {
  const prov = readProvenance(book, accessor.key);
  if (prov) return prov;
  const current = accessor.get();
  if (!accessor.exists || isEmptyValue(current)) return { origin: 'empty' };
  const { group, targetType, targetId } = proposal;
  if (group === 'extras' && targetType === 'technique') {
    const card = book.techniques?.cards?.find((row) => row.id === targetId);
    return { origin: card && (card.provenance === 'manual' || card.status === 'ready' || card.enabled === true) ? 'manual' : 'ai' };
  }
  if (store.formal && ['outline', 'story', 'world', 'people', 'continuity'].includes(group)) {
    if (group === 'outline') {
      const edits = store.plan?.outlineEdits?.[targetId];
      if (edits && Object.hasOwn(edits, proposal.field)) return { origin: 'manual' };
    }
    if (group === 'people' || group === 'world') {
      const edits = libraryEdits(book);
      if (edits?.entries?.some((row) => row.id === targetId) || edits?.relations?.some((row) => row.id === targetId)) return { origin: 'manual' };
    }
    return { origin: 'ai' };
  }
  return { origin: 'unknown' };
}

function isMajor(proposal) {
  if (proposal.targetType === 'book' && MAJOR_BOOK_FIELDS.has(proposal.field)) return true;
  return proposal.group === 'story' && proposal.targetType === 'story' && proposal.field === 'ending';
}

function decide(proposal, state) {
  const { exists, current, origin } = state;
  const base = { baseValue: current, baseOrigin: origin.origin };
  if (proposal.source?.type === 'reference') {
    const blocked = exists && !isEmptyValue(current) && !['ai', 'empty'].includes(origin.origin);
    return { status: 'pending', conflict: blocked, applicable: !blocked, ...(blocked ? { issue: '当前值来自' + (PREP_ORIGIN_LABELS[origin.origin] ?? origin.origin) + '，范文优先级更低，已保留当前值。' } : {}), ...base };
  }
  if (proposal.certainty !== 'explicit') return { status: 'pending', inferred: true, conflict: false, applicable: true, ...base };
  if (proposal.issue === 'chunk-conflict') return { status: 'pending', conflict: true, applicable: true, issue: '同一字段在不同分块出现不同提议，需要作者确认。', ...base };
  if (proposal.issue) return { status: 'pending', conflict: true, applicable: false, issue: proposal.issue, ...base };
  if (isMajor(proposal)) return { status: 'pending', conflict: true, applicable: true, major: true, issue: '书级重要字段需要确认。', ...base };
  if (exists && !isEmptyValue(current)) {
    if (origin.origin === 'manual' || origin.origin === 'unknown' || origin.origin === 'cleared') return { status: 'pending', conflict: true, applicable: true, conflictOrigin: origin.origin, ...base };
    if (origin.origin === 'body') {
      if (origin.chapterId && origin.chapterId !== proposal.source?.chapterId) {
        if (canonicalText(current) === canonicalText(proposal.value)) return { status: 'auto', ...base };
        return { status: 'pending', conflict: true, applicable: true, crossChapter: true, conflictOrigin: 'body', ...base };
      }
      return { status: 'auto', ...base };
    }
    if (origin.origin === 'reference' || origin.origin === 'ai') return { status: 'auto', ...base };
    return { status: 'pending', conflict: true, applicable: true, conflictOrigin: origin.origin, ...base };
  }
  return { status: 'auto', ...base };
}

function classify(book, store, proposal) {
  if (proposal.source?.type === 'chapter') {
    const chapter = chapterById(book, proposal.source.chapterId);
    if (!chapter) return { status: 'stale', reason: '来源章节已不存在。' };
    if (chapter.version !== proposal.source.revision) return { status: 'stale', reason: '来源章节版本已变化。' };
  } else {
    const ref = (book.references ?? []).find((row) => row.id === proposal.source?.referenceId);
    if (!ref) return { status: 'stale', reason: '范文已删除。' };
    if ((ref.updatedAt ?? '') !== (proposal.source.revision ?? '')) return { status: 'stale', reason: '范文版本已变化。' };
  }
  if (proposal.planVersion !== undefined && proposal.planVersion !== (book.production?.planVersion ?? 0)) return { status: 'stale', reason: '计划版本已变化。' };
  if (proposal.op === 'add') return decide(proposal, { exists: false, current: undefined, origin: { origin: 'empty' } });
  const accessor = makeAccessor(book, store, proposal);
  if (!accessor) return { status: 'pending', conflict: true, applicable: false, issue: '找不到要修改的目标（可能已删除）。', baseValue: undefined, baseOrigin: 'unknown' };
  const current = accessor.get();
  const origin = fieldOrigin(book, store, proposal, accessor);
  return { ...decide(proposal, { exists: accessor.exists, current, origin }), baseValue: current };
}

function syncSegmentThreads(plan, book) {
  if (!plan || !Array.isArray(plan.segments)) return;
  const threads = plan.timeline?.threads ?? [];
  const chapterIndex = (chapterId) => book.chapters.findIndex((chapter) => chapter.id === chapterId);
  for (const segment of plan.segments) {
    if (!segment || typeof segment !== 'object') continue;
    const first = chapterIndex(segment.firstChapterId), last = chapterIndex(segment.lastChapterId);
    if (first < 0 || last < first) continue;
    const inRange = (chapterId) => { const at = chapterIndex(chapterId); return at >= first && at <= last; };
    segment.setupIds = [...new Set(threads.filter((thread) => thread.setupId && inRange(thread.setupId)).map((thread) => thread.id))];
    segment.payoffIds = [...new Set(threads.filter((thread) => thread.payoffId && inRange(thread.payoffId)).map((thread) => thread.id))];
  }
}

function applyValue(book, store, proposal, value) {
  const now = nowIso();
  if (proposal.op === 'add') {
    const entityId = proposal.resolvedId;
    if (proposal.group === 'extras' && proposal.targetType === 'technique') {
      const card = normalizeTechniqueCard({ ...value, id: entityId, status: 'draft', enabled: false, provenance: 'extracted' });
      if (!card) throw new Error('技法卡候选格式无效。');
      card.enabled = false;
      card.status = 'draft';
      card.origin = { type: proposal.source.type, id: proposal.source.type === 'chapter' ? proposal.source.chapterId : proposal.source.referenceId, revision: proposal.source.revision, chunkIndex: proposal.source.chunkIndex ?? 0, quote: proposal.quote };
      book.techniques ??= defaultTechniques();
      book.techniques.cards ??= [];
      book.techniques.cards.push(card);
      return { targetId: entityId };
    }
    if (store.formal) {
      const plan = store.plan;
      if (proposal.targetType === 'entry') {
        plan.world ??= { entries: [], relations: [] };
        plan.world.entries ??= [];
        const entry = { id: entityId, group: proposal.group === 'people' ? '人物' : (value.group || '世界观'), name: value.name, label: value.label ?? '', description: value.description ?? '' };
        if (proposal.group === 'people') entry.character = { anchor: value['character.anchor'] ?? '', voice: value['character.voice'] ?? '', arc: value['character.arc'] ?? '' };
        plan.world.entries.push(entry);
        markPartial(store, 'world');
        return { targetId: entityId };
      }
      if (proposal.targetType === 'relation') {
        plan.world ??= { entries: [], relations: [] };
        plan.world.relations ??= [];
        plan.world.relations.push({ id: entityId, from: value.from, to: value.to, label: value.label, description: value.description ?? '' });
        markPartial(store, 'world');
        return { targetId: entityId };
      }
      if (proposal.targetType === 'thread') {
        plan.timeline ??= { events: [], threads: [] };
        plan.timeline.threads ??= [];
        const intent = value.closureIntent ?? 'carry';
        const setupId = value.setupId || (proposal.source?.type === 'chapter' ? proposal.source.chapterId : '');
        plan.timeline.threads.push({ id: entityId, title: value.title, clue: value.clue ?? '', secret: value.secret ?? '', closureIntent: intent, setupId, payoffId: intent === 'carry' ? '' : (value.payoffId ?? '') });
        syncSegmentThreads(plan, book);
        markPartial(store, 'timeline');
        return { targetId: entityId };
      }
      if (proposal.targetType === 'event') {
        plan.timeline ??= { events: [], threads: [] };
        plan.timeline.events ??= [];
        const at = book.chapters.findIndex((row) => row.id === value.chapterId);
        const outline = plan.outlines?.find((row) => row.id === value.chapterId);
        const day = Number.isSafeInteger(outline?.day) ? outline.day : (at >= 0 ? at + 1 : 1);
        // 事件按章序有序：新事件插入到下一章事件之前（同章已有事件之后），不追加到末尾破坏章序/日序校验。
        const events = plan.timeline.events;
        const insertAt = events.findIndex((row) => book.chapters.findIndex((item) => item.id === row.chapterId) > at);
        events.splice(insertAt < 0 ? events.length : insertAt, 0, { chapterId: value.chapterId, day, event: value.event, subjectIds: value.subjectIds ?? [] });
        markPartial(store, 'timeline');
        return { targetId: entityId };
      }
    } else {
      if (proposal.targetType === 'entry') {
        book.entries ??= [];
        const entry = { id: entityId, group: proposal.group === 'people' ? '人物' : (value.group || '世界观'), name: value.name, label: value.label ?? '', description: value.description ?? '' };
        if (proposal.group === 'people') entry.character = { anchor: value['character.anchor'] ?? '', voice: value['character.voice'] ?? '', arc: value['character.arc'] ?? '' };
        book.entries.push(entry);
        return { targetId: entityId };
      }
      if (proposal.targetType === 'relation') {
        book.relations ??= [];
        book.relations.push({ id: entityId, from: value.from, to: value.to, label: value.label, description: value.description ?? '' });
        return { targetId: entityId };
      }
      if (proposal.targetType === 'thread') {
        book.threads ??= [];
        const intent = value.closureIntent ?? 'carry';
        const setupId = value.setupId || (proposal.source?.type === 'chapter' ? proposal.source.chapterId : '');
        book.threads.push({ id: entityId, title: value.title, clue: value.clue ?? '', secret: value.secret ?? '', closureIntent: intent, setupId, payoffId: intent === 'carry' ? '' : (value.payoffId ?? ''), actualId: '', status: '待埋设' });
        return { targetId: entityId };
      }
      if (proposal.targetType === 'event') {
        book.timelineEvents ??= [];
        book.timelineEvents.push({ chapterId: value.chapterId, event: value.event, subjectIds: value.subjectIds ?? [] });
        return { targetId: entityId };
      }
    }
    throw new Error('不支持的新增类型：' + proposal.targetType);
  }
  if (proposal.group === 'extras' && proposal.targetType === 'technique') {
    const card = (book.techniques?.cards ?? []).find((row) => row.id === proposal.targetId);
    if (!card) throw new Error('找不到要修改的技法卡。');
    if (proposal.field === 'card') {
      const merged = normalizeTechniqueCard({ ...card, ...value, id: card.id, revision: (card.revision ?? 1) + 1, status: 'draft', enabled: false, provenance: card.provenance ?? 'extracted' });
      if (!merged) throw new Error('技法卡字段无效。');
      merged.enabled = false;
      merged.status = 'draft';
      merged.updatedAt = now;
      if (card.origin) merged.origin = card.origin;
      Object.assign(card, merged);
    } else {
      card[proposal.field] = value;
      card.updatedAt = now;
    }
    return { targetId: card.id };
  }
  const accessor = makeAccessor(book, store, proposal);
  if (!accessor) throw new Error('找不到要修改的目标。');
  accessor.set(value);
  if (store.kind === 'plan' && proposal.group === 'continuity' && proposal.targetType === 'thread') syncSegmentThreads(store.plan, book);
  return { targetId: accessor.targetId };
}

function finalizePlan(book, store, changedGroups = new Set(), touched = new Set()) {
  if (store.kind !== 'plan') return { planVersion: book.production?.planVersion ?? 0, affected: [] };
  const p = book.production, plan = store.plan, now = nowIso();
  const oldPlan = structuredClone(plan);
  const oldVersion = p.planVersion;
  plan.planVersion = ++p.planVersion;
  plan.handoffs = buildPlannedHandoffs(book, plan);
  if (plan.world) {
    book.entries = structuredClone(plan.world.entries ?? []);
    book.relations = structuredClone(plan.world.relations ?? []);
  }
  if (plan.timeline?.threads) book.threads = mergePlanThreads(book, plan.timeline.threads);
  const broad = ['story', 'world', 'people', 'timeline', 'continuity'].some((group) => changedGroups.has(group));
  const affected = [];
  book.chapters.forEach((chapter, index) => {
    const outline = plan.outlines?.[index];
    if (!outline || outline.id !== chapter.id) return;
    const { title, beat, povId, referenceIds, writingBrief, segmentId, day, placeId, threadIds, mustDeliver, hold, actions } = outline;
    const shared = { beat, povId, referenceIds, writingBrief, ...(segmentId ? { segmentId } : {}), planVersion: plan.planVersion, planMeta: { relativeTime: day, placeId, threadIds, mustDeliver, hold, actions } };
    if (chapter.imported?.locked === true) Object.assign(chapter, shared);
    else Object.assign(chapter, { title, ...shared });
    if ((broad || touched.has(chapter.id)) && chapter.imported?.locked !== true && (chapter.body?.trim() || chapter.state === '已完成')) {
      if (!chapter.preparationStale) chapter.preparationStale = { fromVersion: oldVersion, at: now, reason: '写作准备已按作者正文更新，可复核或重写。' };
      affected.push(chapter.id);
    }
  });
  (p.previousPlans ??= []).push(oldPlan);
  if (p.previousPlans.length > 3) p.previousPlans.splice(0, p.previousPlans.length - 3);
  if (book.production?.plan) { try { refreshWritingChecks(book); } catch { /* 结构问题由调用方校验 */ } }
  return { planVersion: plan.planVersion, affected };
}

const proposalSignature = (row) => JSON.stringify([row.source?.type, row.source?.chapterId ?? row.source?.referenceId, row.source?.revision, row.group, row.targetType, row.op === 'add' ? '' : row.targetId, row.field, row.value, row.certainty]);
function upsertStoredProposal(book, proposal) {
  book.prepProposals ??= [];
  const at = book.prepProposals.findIndex((row) => row.id === proposal.id);
  if (at >= 0) book.prepProposals[at] = proposal;
  else book.prepProposals.push(proposal);
}
function restoreBook(book, snapshot) {
  for (const key of Object.keys(book)) if (!Object.hasOwn(snapshot, key)) delete book[key];
  for (const key of Object.keys(snapshot)) book[key] = snapshot[key];
}
function boundProposals(book) {
  const rows = book.prepProposals ?? [];
  if (rows.length <= MAX_STORED_PROPOSALS) return;
  const resolved = rows.filter((row) => row.status !== 'pending');
  const drop = new Set(resolved.slice(0, Math.max(0, rows.length - MAX_STORED_PROPOSALS)).map((row) => row.id));
  book.prepProposals = rows.filter((row) => !drop.has(row.id));
}
function boundHistory(book) {
  const rows = book.prepHistory ?? [];
  while (rows.length > MAX_PREP_HISTORY) rows.shift();
  while (rows.length > 1 && utf8Bytes(JSON.stringify(rows)) > MAX_PREP_HISTORY_BYTES) rows.shift();
}
function boundObservations(book) {
  const rows = book.prepObservations ?? [];
  if (rows.length > 200) book.prepObservations = rows.slice(-200);
}

function mergeEntrySupplement(book, store, proposal, targetId, now, appliedBy = 'reconcile-merge') {
  const list = store.formal ? (store.plan?.world?.entries ?? book.entries) : book.entries;
  const target = list?.find((row) => row.id === targetId);
  if (!target) throw new Error('找不到要合并的已有条目。');
  const historyEntries = [];
  const rec = proposal.reconcile ?? {};
  const source = { origin: proposal.source?.type === 'reference' ? 'reference' : 'body', sourceId: proposal.source?.type === 'chapter' ? proposal.source.chapterId : proposal.source?.referenceId, ...(proposal.source?.type === 'chapter' ? { chapterId: proposal.source.chapterId } : {}), revision: proposal.source?.revision, quote: proposal.quote, updatedAt: now };
  const alias = String(rec.alias || proposal.value?.name || '').trim().slice(0, 80);
  if (alias && alias !== target.name) {
    const beforeList = Array.isArray(target.aliases) ? [...target.aliases] : [];
    if (!beforeList.includes(alias)) {
      const next = [...beforeList, alias].slice(-20);
      target.aliases = next;
      const key = provenanceKey(proposal.group, 'entry', targetId, 'aliases');
      const beforeProv = book.prepProvenance?.[key] ? structuredClone(book.prepProvenance[key]) : null;
      writeProvenance(book, key, source);
      historyEntries.push({ key, group: proposal.group, targetType: 'entry', targetId, field: 'aliases', before: beforeList.length ? beforeList : '', after: next, beforeProvenance: beforeProv, created: false, appliedBy, source: proposal.source ?? null, proposalId: proposal.id });
    }
  }
  const newDescription = String(proposal.value?.description ?? '').trim();
  if (newDescription && !String(target.description ?? '').trim()) {
    const before = target.description ?? '';
    target.description = newDescription;
    const key = provenanceKey(proposal.group, 'entry', targetId, 'description');
    const beforeProv = book.prepProvenance?.[key] ? structuredClone(book.prepProvenance[key]) : null;
    writeProvenance(book, key, source);
    historyEntries.push({ key, group: proposal.group, targetType: 'entry', targetId, field: 'description', before, after: target.description, beforeProvenance: beforeProv, created: false, appliedBy, source: proposal.source ?? null, proposalId: proposal.id });
  }
  if (historyEntries.length && store.formal) markPartial(store, 'world');
  return { targetId, historyEntries };
}

// 提交一批提案：空/AI 字段明确证据自动应用；手写/清空/未知来源/推断/范文进待确认；多章一次提交只增一次 planVersion。
export function commitPrepBatch(book, { batchId, proposals = [], observations = [], source, options = {} } = {}) {
  const now = nowIso();
  const batch = batchId || ('prep-' + id());
  book.prepProposals ??= [];
  book.prepObservations ??= [];
  const addedObservations = [];
  const pushObservation = (obs) => {
    if (!obs || typeof obs.text !== 'string' || !obs.text.trim()) return;
    if (book.prepObservations.some((row) => row.id === obs.id || (row.text === obs.text && row.source?.quote === obs.source?.quote))) return;
    book.prepObservations.push(obs);
    addedObservations.push(obs);
  };
  for (const obs of observations ?? []) pushObservation(obs);
  const actionable = [];
  for (const proposal of proposals) {
    if (proposal.targetType === 'observation') {
      const text = typeof proposal.value === 'string' ? proposal.value.trim() : '';
      if (text) pushObservation({ id: 'obs-' + id(), source: { type: proposal.source?.type ?? 'chapter', id: proposal.source?.type === 'reference' ? proposal.source?.referenceId : proposal.source?.chapterId, revision: proposal.source?.revision ?? '', chunkIndex: proposal.source?.chunkIndex ?? 0, quote: proposal.quote }, text: text.slice(0, 600), reason: proposal.reason ?? '', confidence: proposal.confidence ?? 0.5, createdAt: now, status: 'candidate' });
      proposal.status = 'applied';
      proposal.appliedBy = 'observation';
      proposal.resolvedAt = now;
      upsertStoredProposal(book, proposal);
      continue;
    }
    actionable.push({ ...proposal, batchId: proposal.batchId || batch });
  }
  if (!actionable.length) {
    boundObservations(book);
    return { batchId: batch, applied: [], pending: [], rejected: [], stale: [], planVersion: book.production?.planVersion ?? 0, historyId: '', observations: addedObservations };
  }
  const rejectedSignatures = new Set(book.prepProposals.filter((row) => row.status === 'rejected').map(proposalSignature));
  const tempMap = buildTempMap(actionable);
  // 同批同名新增只保留第一条为实体；引用第二条临时 ID 的字段（如 outline.placeId）改指向第一条，避免重复条目/越界。
  const addNameOf = (row) => row.op === 'add' && (row.targetType === 'entry' || row.targetType === 'thread')
    ? row.group + ':' + row.targetType + ':' + String((row.targetType === 'entry' ? row.value?.name : row.value?.title) ?? '').trim() : '';
  const firstAddInfo = new Map();
  for (const row of actionable) {
    const nameKey = addNameOf(row);
    if (!nameKey || nameKey.endsWith(':')) continue;
    const info = tempMap.get('temp:' + (row.tempId || row.id));
    if (!info) continue;
    const first = firstAddInfo.get(nameKey);
    if (!first) { firstAddInfo.set(nameKey, info); continue; }
    for (const temp of [row.tempId, row.id]) if (temp) { tempMap.set('temp:' + temp, first); tempMap.set('id:' + temp, first); }
  }
  const resolveStore = peekStore(book);
  const resolved = [], unresolved = [];
  for (const row of actionable) {
    // 同批新增条目的临时 ID 作为 set 的 targetId 时，映射到即将生成的稳定 ID（否则找不到目标）。
    const mapped = row.op !== 'add' && row.targetId ? tempMap.get('id:' + row.targetId)?.id : '';
    const proposal = mapped ? { ...row, targetId: mapped } : row;
    try {
      let value = proposal.value;
      if (proposal.group === 'extras' && proposal.targetType === 'technique') { resolved.push({ ...proposal, resolvedValue: value }); continue; }
      value = mapRefs(proposal, value, (kind, raw) => resolveRef(book, resolveStore, kind, raw, tempMap));
      resolved.push({ ...proposal, resolvedValue: value });
    } catch (error) {
      // 同名歧义按既定口径拒绝整批；单条引用无法解析（模型漏建/写错人物 ID）只拒收该条，不拖垮整批。
      if (!error?.prepInvalid || /同名歧义/u.test(error.message || '')) throw error;
      unresolved.push({ ...proposal, status: 'rejected', resolution: '引用无法解析：' + String(error.message || '').replace(/^写作准备提案不合法：/u, ''), resolvedAt: now });
    }
  }
  // 先应用新增条目，再应用引用它们的字段更新（稳定排序）；否则同批 outline/关系引用新条目会被逐条校验误判越界。
  const addRank = (row) => (row.op !== 'add' ? 3 : row.reconcile?.action === 'merge' ? 0.5 : row.targetType === 'entry' ? 0 : row.targetType === 'technique' ? 2 : 1);
  resolved.sort((a, b) => addRank(a) - addRank(b));
  const snapshot = structuredClone(book);
  const planVersionBefore = book.production?.planVersion ?? 0;
  try {
    let store = ensureStore(book);
    // 只拦截本批提案新引入的计划结构错误；源计划本身已有的问题不让整批更新背锅。
    const basePlanErrors = store.kind === 'plan' ? new Set(validateReleasedPlan(book, store.plan)) : new Set();
    const appliedEntries = [], pendingRows = [], rejectedRows = [], staleRows = [], historyEntries = [];
    const changedGroups = new Set(), touched = new Set();
    const addNames = new Map();
    for (const proposal of resolved) {
      let duplicateAdd = '';
      if (proposal.op === 'add' && (proposal.targetType === 'entry' || proposal.targetType === 'thread') && proposal.reconcile?.action !== 'merge' && proposal.reconcile?.action !== 'pending') {
        const name = String((proposal.targetType === 'entry' ? proposal.value?.name : proposal.value?.title) ?? '').trim();
        if (name) {
          const nameKey = proposal.group + ':' + proposal.targetType + ':' + name;
          if (addNames.has(nameKey)) duplicateAdd = '同批已有同名新增「' + name + '」，避免重复创建，请确认保留哪一条。';
          else addNames.set(nameKey, proposal.id);
        }
      }
      const decision = duplicateAdd ? { status: 'pending', conflict: false, applicable: true, issue: duplicateAdd, baseValue: null, baseOrigin: 'empty' } : classify(book, store, proposal);
      if (decision.status === 'stale') {
        proposal.status = 'stale';
        proposal.resolution = decision.reason;
        proposal.resolvedAt = now;
        staleRows.push(proposal);
        upsertStoredProposal(book, proposal);
        continue;
      }
      if (proposal.op === 'add' && proposal.targetType === 'entry' && proposal.reconcile?.action === 'merge' && options.autoApply !== false) {
        const before = structuredClone(book);
        try {
          const merged = mergeEntrySupplement(book, store, proposal, proposal.resolvedId || proposal.reconcile.targetId, now, 'reconcile-merge');
          proposal.status = 'applied';
          proposal.appliedBy = 'reconcile-merge';
          proposal.resolvedAt = now;
          proposal.resolvedId = merged.targetId;
          proposal.baseValue = null;
          historyEntries.push(...merged.historyEntries);
          changedGroups.add(proposal.group);
          upsertStoredProposal(book, proposal);
          appliedEntries.push(proposal);
        } catch (error) {
          restoreBook(book, before);
          store = ensureStore(book);
          proposal.status = 'pending';
          proposal.conflict = false; proposal.inferred = false; proposal.applicable = true; proposal.crossChapter = false; proposal.major = false;
          proposal.issue = '合并到已有条目未完成，请确认后处理：' + (error.message || '找不到目标条目');
          proposal.baseValue = null; proposal.baseOrigin = 'empty'; proposal.conflictOrigin = '';
          proposal.planVersion = book.production?.planVersion ?? 0;
          pendingRows.push(proposal);
          upsertStoredProposal(book, proposal);
        }
        continue;
      }
      if (proposal.op === 'add' && proposal.targetType === 'entry' && proposal.reconcile?.action === 'pending') {
        const rec = proposal.reconcile;
        proposal.status = 'pending';
        proposal.conflict = false;
        proposal.inferred = proposal.certainty !== 'explicit';
        proposal.applicable = true; proposal.crossChapter = false; proposal.major = false;
        proposal.issue = '疑似同一实体：与「' + (rec.targetName || '已有条目') + '」' + (rec.verdict === 'uncertain' ? '是否同一个还不确定' : '可能是同一个') + '。请选择合并到已有条目或保持两条。';
        proposal.baseValue = null; proposal.baseOrigin = 'empty'; proposal.conflictOrigin = '';
        proposal.planVersion = book.production?.planVersion ?? 0;
        pendingRows.push(proposal);
        upsertStoredProposal(book, proposal);
        continue;
      }
      if (proposal.op !== 'add' && rejectedSignatures.has(proposalSignature(proposal))) {
        proposal.status = 'rejected';
        proposal.resolution = 'kept';
        proposal.resolvedAt = now;
        rejectedRows.push(proposal);
        upsertStoredProposal(book, proposal);
        continue;
      }
      if (decision.status === 'auto' && options.autoApply !== false) {
        const key = proposal.op === 'add' ? '' : provenanceKey(proposal.group, proposal.targetType, proposal.targetId, proposal.field);
        const beforeProvenance = key && book.prepProvenance?.[key] ? structuredClone(book.prepProvenance[key]) : null;
        const beforeValue = decision.baseValue ?? null;
        // 单条自动应用先做计划结构校验：依赖同批未确认新增条目/缺必填字段等导致校验失败的，只把这一条退回待确认，不让整批回滚丢失其他有效提案。
        const snapshot = structuredClone(book);
        let result;
        try {
          result = applyValue(book, store, proposal, proposal.resolvedValue);
          if (store.kind === 'plan') {
            const errors = validateReleasedPlan(book, store.plan).filter((message) => !basePlanErrors.has(message));
            if (errors.length) throw Object.assign(new Error(errors.slice(0, 2).join('；')), { planErrors: errors });
          }
        } catch (error) {
          restoreBook(book, snapshot);
          store = ensureStore(book);
          proposal.status = 'pending';
          proposal.conflict = false; proposal.inferred = false; proposal.applicable = true; proposal.crossChapter = false; proposal.major = false;
          proposal.issue = '自动应用未通过校验，请先确认相关新增条目或编辑后应用：' + (error.planErrors?.slice(0, 2).join('；') || error.message);
          proposal.baseValue = beforeValue; proposal.baseOrigin = decision.baseOrigin ?? ''; proposal.conflictOrigin = '';
          proposal.planVersion = book.production?.planVersion ?? 0;
          pendingRows.push(proposal);
          upsertStoredProposal(book, proposal);
          continue;
        }
        proposal.status = 'applied';
        proposal.appliedBy = 'auto';
        proposal.resolvedAt = now;
        proposal.baseValue = beforeValue;
        if (proposal.op === 'add') proposal.resolvedId = result.targetId;
        const entryKey = proposal.op === 'add' ? provenanceKey(proposal.group, proposal.targetType, result.targetId, '__created') : key;
        writeProvenance(book, entryKey, { origin: proposal.source?.type === 'reference' ? 'reference' : 'body', sourceId: proposal.source?.type === 'chapter' ? proposal.source.chapterId : proposal.source?.referenceId, ...(proposal.source?.type === 'chapter' ? { chapterId: proposal.source.chapterId } : { referenceId: proposal.source?.referenceId }), revision: proposal.source?.revision, quote: proposal.quote, updatedAt: now });
        historyEntries.push({ key: entryKey, group: proposal.group, targetType: proposal.targetType, targetId: result.targetId ?? proposal.targetId, field: proposal.op === 'add' ? '__created' : proposal.field, before: beforeValue, after: proposal.op === 'add' ? (proposal.resolvedValue?.name ?? proposal.resolvedValue?.title ?? true) : proposal.resolvedValue, beforeProvenance, created: proposal.op === 'add', appliedBy: 'auto', source: proposal.source ?? null, proposalId: proposal.id });
        upsertStoredProposal(book, proposal);
        appliedEntries.push(proposal);
        changedGroups.add(proposal.group);
        if (proposal.group === 'outline' && proposal.targetType === 'outline') touched.add(proposal.targetId);
      } else {
        proposal.status = 'pending';
        proposal.conflict = Boolean(decision.conflict);
        proposal.inferred = Boolean(decision.inferred);
        proposal.applicable = decision.applicable !== false;
        proposal.crossChapter = Boolean(decision.crossChapter);
        proposal.major = Boolean(decision.major);
        proposal.issue = decision.issue ?? '';
        proposal.baseValue = decision.baseValue ?? null;
        proposal.baseOrigin = decision.baseOrigin ?? '';
        proposal.conflictOrigin = decision.conflictOrigin ?? '';
        proposal.planVersion = book.production?.planVersion ?? 0;
        pendingRows.push(proposal);
        upsertStoredProposal(book, proposal);
      }
    }
    for (const proposal of unresolved) { upsertStoredProposal(book, proposal); rejectedRows.push(proposal); }
    if (store.kind === 'plan' && historyEntries.length) {
      const errors = validateReleasedPlan(book, store.plan);
      if (errors.length) throw new Error('写作准备更新未通过校验：' + errors.slice(0, 3).join('；'));
      finalizePlan(book, store, changedGroups, touched);
    }
    let historyId = '';
    if (historyEntries.length) {
      const record = { id: 'hist-' + id(), at: now, batchId: batch, source: source ?? { type: 'chapter' }, planVersionBefore, planVersionAfter: book.production?.planVersion ?? planVersionBefore, entries: historyEntries };
      book.prepHistory ??= [];
      book.prepHistory.push(record);
      boundHistory(book);
      historyId = record.id;
    }
    boundProposals(book);
    boundObservations(book);
    return { batchId: batch, applied: appliedEntries, pending: pendingRows, rejected: rejectedRows, stale: staleRows, planVersion: book.production?.planVersion ?? 0, historyId, observations: addedObservations, pendingPlanPartial: store.kind === 'pending' && historyEntries.length > 0 };
  } catch (error) {
    restoreBook(book, snapshot);
    throw error;
  }
}

function applyStoredList(book, list, { appliedBy = 'manual', mergedMap = new Map() } = {}) {
  const store = ensureStore(book);
  const snapshot = structuredClone(book);
  const planVersionBefore = book.production?.planVersion ?? 0;
  try {
    const now = nowIso();
    const entries = [];
    const changedGroups = new Set();
    const touched = new Set();
    for (const stored of list) {
      const isReference = stored.source?.type === 'reference';
      const merged = mergedMap.get(stored.id);
      let value = stored.value;
      if (merged !== undefined) {
        if (stored.op === 'add') throw new Error('新增条目不支持编辑合并。');
        const table = FIELD_TABLE[stored.group + ':' + stored.targetType] ?? {};
        const checked = normalizeFieldValue(table[stored.field], merged);
        if (!checked.ok) throw new Error('合并后的内容格式无效。');
        value = checked.value;
      } else if (stored.op !== 'add') {
        const tempMap = buildTempMap([stored]);
        value = mapRefs(stored, stored.value, (kind, raw) => resolveRef(book, store, kind, raw, tempMap));
      } else {
        if (!stored.resolvedId) stored.resolvedId = ({ entry: 'entry', relation: 'relation', thread: 'thread', event: 'event', technique: 'tech' }[stored.targetType] ?? 'item') + '-' + id();
        const tempMap = buildTempMap([stored]);
        if (!(stored.group === 'extras' && stored.targetType === 'technique')) value = mapRefs(stored, stored.resolvedValue ?? stored.value, (kind, raw) => resolveRef(book, store, kind, raw, tempMap));
      }
      const accessor = stored.op === 'add' ? null : makeAccessor(book, store, stored);
      if (stored.op !== 'add' && !accessor) throw new Error('找不到要修改的目标（可能已删除）。');
      const before = stored.op === 'add' ? null : accessor.get();
      const key = stored.op === 'add' ? '' : provenanceKey(stored.group, stored.targetType, stored.targetId, stored.field);
      const beforeProvenance = key && book.prepProvenance?.[key] ? structuredClone(book.prepProvenance[key]) : null;
      const result = applyValue(book, store, stored, value);
      const entryKey = stored.op === 'add' ? provenanceKey(stored.group, stored.targetType, result.targetId, '__created') : key;
      const origin = merged !== undefined ? 'manual' : (isReference ? 'reference' : 'body');
      writeProvenance(book, entryKey, { origin, ...(stored.source?.type === 'chapter' ? { chapterId: stored.source.chapterId } : { referenceId: stored.source?.referenceId }), sourceId: stored.source?.type === 'chapter' ? stored.source.chapterId : stored.source?.referenceId, revision: stored.source?.revision, quote: stored.quote, updatedAt: now });
      stored.status = 'applied';
      stored.appliedBy = merged !== undefined ? 'merge' : appliedBy;
      stored.resolvedAt = now;
      stored.baseValue = before ?? null;
      if (stored.op === 'add') stored.resolvedId = result.targetId;
      entries.push({ key: entryKey, group: stored.group, targetType: stored.targetType, targetId: result.targetId ?? stored.targetId, field: stored.op === 'add' ? '__created' : stored.field, before, after: value, beforeProvenance, created: stored.op === 'add', appliedBy: merged !== undefined ? 'merge' : appliedBy, source: stored.source ?? null, proposalId: stored.id });
      changedGroups.add(stored.group);
      if (stored.group === 'outline' && stored.targetType === 'outline') touched.add(stored.targetId);
    }
    if (store.kind === 'plan' && entries.length) {
      const errors = validateReleasedPlan(book, store.plan);
      if (errors.length) throw new Error('写作准备更新未通过校验：' + errors.slice(0, 3).join('；'));
      finalizePlan(book, store, changedGroups, touched);
    }
    let historyId = '';
    if (entries.length) {
      const record = { id: 'hist-' + id(), at: now, batchId: list[0]?.batchId || ('manual-' + id()), source: list[0]?.source ?? { type: 'chapter' }, planVersionBefore, planVersionAfter: book.production?.planVersion ?? planVersionBefore, entries };
      book.prepHistory ??= [];
      book.prepHistory.push(record);
      boundHistory(book);
      historyId = record.id;
    }
    return { entries, historyId, planVersion: book.production?.planVersion ?? planVersionBefore };
  } catch (error) {
    restoreBook(book, snapshot);
    throw error;
  }
}

export function pendingProposals(book) {
  return (book.prepProposals ?? []).filter((row) => row.status === 'pending');
}
function remapPendingReferences(book, fromKeys, toId) {
  const keys = new Set(fromKeys.filter(Boolean).map(String));
  if (!keys.size || !toId) return;
  const swap = (value) => {
    if (typeof value === 'string') return keys.has(value) ? toId : value;
    if (Array.isArray(value)) return value.map(swap);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swap(item)]));
    return value;
  };
  for (const row of book.prepProposals ?? []) {
    if (row.status !== 'pending') continue;
    if (row.targetId && keys.has(String(row.targetId))) row.targetId = toId;
    if (row.value !== undefined) row.value = swap(row.value);
  }
}
// 疑似同一实体待确认：merge=并入已有条目并加别名；keep=保持两条，正常新建并让同批引用指向新稳定 ID。
export function resolveReconcileProposal(book, proposalId, choice) {
  const stored = (book.prepProposals ?? []).find((row) => row.id === proposalId);
  if (!stored) throw new Error('找不到这条写作准备提案。');
  if (stored.status !== 'pending') throw new Error('这条提案已处理。');
  if (!(stored.op === 'add' && stored.targetType === 'entry' && stored.reconcile?.action === 'pending')) throw new Error('这条提案不是疑似同一实体。');
  if (!['merge', 'keep'].includes(choice)) throw new Error('请选择合并到已有条目或保持两条。');
  const snapshot = structuredClone(book);
  try {
    const store = ensureStore(book);
    const now = nowIso();
    const rec = stored.reconcile;
    const oldKeys = [stored.tempId, stored.id, stored.value?.name].filter(Boolean);
    if (choice === 'merge') {
      let targetId = rec.targetId || '';
      if (!targetId && rec.targetProposalId) {
        const target = (book.prepProposals ?? []).find((row) => row.id === rec.targetProposalId);
        targetId = target?.status === 'applied' ? target.resolvedId : '';
      }
      if (!targetId) throw new Error('要合并到的条目已不存在，请改为保持两条。');
      const before = structuredClone(book);
      let merged;
      try { merged = mergeEntrySupplement(book, store, stored, targetId, now, 'reconcile-merge'); }
      catch (error) { restoreBook(book, before); throw error; }
      stored.status = 'applied';
      stored.appliedBy = 'reconcile-merge';
      stored.resolvedAt = now;
      stored.resolvedId = targetId;
      stored.conflict = false;
      stored.issue = '';
      const planVersionBefore = book.production?.planVersion ?? 0;
      let historyId = '';
      if (merged.historyEntries.length) {
        const record = { id: 'hist-' + id(), at: now, batchId: stored.batchId || ('reconcile-' + id()), source: stored.source ?? { type: 'chapter' }, planVersionBefore, planVersionAfter: planVersionBefore, entries: merged.historyEntries };
        (book.prepHistory ??= []).push(record);
        boundHistory(book);
        historyId = record.id;
      }
      remapPendingReferences(book, oldKeys, targetId);
      if (store.kind === 'plan' && merged.historyEntries.length) {
        const errors = validateReleasedPlan(book, store.plan);
        if (errors.length) throw new Error('写作准备更新未通过校验：' + errors.slice(0, 3).join('；'));
        finalizePlan(book, store, new Set([stored.group]), new Set());
        const history = (book.prepHistory ?? []).find((row) => row.id === historyId);
        if (history) history.planVersionAfter = book.production?.planVersion ?? planVersionBefore;
      }
      return { proposal: stored, historyId, planVersion: book.production?.planVersion ?? planVersionBefore };
    }
    stored.reconcile = { ...rec, action: 'different', resolution: 'keep' };
    const result = applyStoredList(book, [stored], { appliedBy: 'reconcile-keep' });
    remapPendingReferences(book, oldKeys, stored.resolvedId);
    return { proposal: stored, historyId: result.historyId, planVersion: result.planVersion };
  } catch (error) {
    restoreBook(book, snapshot);
    throw error;
  }
}
export function applyPendingProposal(book, proposalId, { mergedValue } = {}) {
  const stored = (book.prepProposals ?? []).find((row) => row.id === proposalId);
  if (!stored) throw new Error('找不到这条写作准备提案。');
  if (stored.status !== 'pending') throw new Error('这条提案已处理。');
  if (stored.reconcile?.action === 'pending') throw new Error('这条是疑似同一实体，请选择合并到已有条目或保持两条。');
  if (mergedValue === undefined && stored.applicable === false) throw new Error(stored.issue || '当前值来自正文或手写，范文提案不覆盖当前值；可保留或编辑合并。');
  const mergedMap = new Map();
  if (mergedValue !== undefined) mergedMap.set(stored.id, mergedValue);
  const result = applyStoredList(book, [stored], { appliedBy: 'manual', mergedMap });
  return { proposal: stored, historyId: result.historyId, planVersion: result.planVersion };
}
export function rejectPendingProposal(book, proposalId) {
  const stored = (book.prepProposals ?? []).find((row) => row.id === proposalId);
  if (!stored) throw new Error('找不到这条写作准备提案。');
  if (stored.status !== 'pending') throw new Error('这条提案已处理。');
  stored.status = 'rejected';
  stored.resolution = 'kept';
  stored.resolvedAt = nowIso();
  return stored;
}
// 确认后「以新正文为准」批量覆盖：仅正文来源的明确证据冲突（手写/未知来源）；排除推断、范文、跨章矛盾与规则。
export function applyBodyOverrideBatch(book, { ids } = {}) {
  const list = (book.prepProposals ?? []).filter((row) => row.status === 'pending' && row.source?.type === 'chapter' && row.certainty === 'explicit'
    && !row.inferred && !row.crossChapter && row.issue !== 'chunk-conflict'
    && ['manual', 'unknown', 'cleared'].includes(row.conflictOrigin)
    && (!Array.isArray(ids) || ids.includes(row.id)));
  if (!list.length) return { entries: [], historyId: '', planVersion: book.production?.planVersion ?? 0 };
  return applyStoredList(book, list, { appliedBy: 'batch-override' });
}
export function undoPrepBatch(book, batchId) {
  const history = (book.prepHistory ?? []).find((row) => row.id === batchId);
  if (!history) throw new Error('找不到这次更新记录。');
  if (history.undoneAt) throw new Error('这次更新已经撤销。');
  const store = ensureStore(book);
  const snapshot = structuredClone(book);
  try {
    const now = nowIso();
    let reverted = 0, skipped = 0;
    const touched = new Set();
    for (const entry of [...history.entries].reverse()) {
      if (entry.created) {
        if (removeCreated(book, store, entry)) reverted += 1; else skipped += 1;
        continue;
      }
      const accessor = makeAccessor(book, store, { group: entry.group, targetType: entry.targetType, targetId: entry.targetId, field: entry.field });
      if (!accessor) { skipped += 1; continue; }
      const current = accessor.get();
      if (!sameValue(current, entry.after)) { skipped += 1; continue; }
      const prov = book.prepProvenance?.[entry.key];
      if (prov && prov.origin === 'manual' && prov.updatedAt && prov.updatedAt > history.at) { skipped += 1; continue; }
      accessor.set(entry.before === null || entry.before === undefined ? '' : entry.before);
      if (entry.beforeProvenance) writeProvenance(book, entry.key, entry.beforeProvenance);
      else writeProvenance(book, entry.key, null);
      reverted += 1;
      if (entry.group === 'outline' && entry.targetType === 'outline') touched.add(entry.targetId);
    }
    if (store.kind === 'plan' && reverted) finalizePlan(book, store, new Set(history.entries.map((entry) => entry.group)), touched);
    history.undoneAt = now;
    return { reverted, skipped, planVersion: book.production?.planVersion ?? 0 };
  } catch (error) {
    restoreBook(book, snapshot);
    throw error;
  }
}
function removeCreated(book, store, entry) {
  const { group, targetType, targetId } = entry;
  const remove = (list) => {
    if (!Array.isArray(list)) return false;
    const at = list.findIndex((row) => row.id === targetId);
    if (at < 0) return false;
    list.splice(at, 1);
    return true;
  };
  if (group === 'extras' && targetType === 'technique') return remove(book.techniques?.cards);
  if (targetType === 'entry') return remove(store.formal ? store.plan?.world?.entries : book.entries);
  if (targetType === 'relation') return remove(store.formal ? store.plan?.world?.relations : book.relations);
  if (targetType === 'thread') return remove(store.formal ? store.plan?.timeline?.threads : book.threads);
  if (targetType === 'event') {
    const list = store.formal ? store.plan?.timeline?.events : book.timelineEvents;
    if (!Array.isArray(list)) return false;
    const at = Number(targetId);
    if (Number.isInteger(at) && at >= 0 && at < list.length) { list.splice(at, 1); return true; }
    return false;
  }
  return false;
}

export function observationActive(book, observation) {
  const source = observation?.source;
  if (!source || !source.quote) return false;
  if (source.type === 'chapter') {
    const chapter = chapterById(book, source.id);
    return Boolean(chapter && chapter.version === source.revision && String(chapter.body ?? '').includes(source.quote));
  }
  if (source.type === 'reference') {
    const ref = (book.references ?? []).find((row) => row.id === source.id);
    return Boolean(ref && (ref.updatedAt ?? '') === source.revision && String(ref.rawText ?? '').includes(source.quote));
  }
  return false;
}
export function ignoreObservation(book, observationId) {
  const row = (book.prepObservations ?? []).find((item) => item.id === observationId);
  if (!row) throw new Error('找不到这条写法观察。');
  row.status = 'ignored';
  return row;
}
// 写法观察只存为停用草稿（draft + enabled:false），不写入或启用写作规则。
export function saveObservationAsDraft(book, observationId) {
  const row = (book.prepObservations ?? []).find((item) => item.id === observationId);
  if (!row) throw new Error('找不到这条写法观察。');
  if (!observationActive(book, row)) throw new Error('原文已变化，这条写法观察已失效。');
  book.techniques ??= defaultTechniques();
  book.techniques.cards ??= [];
  const card = normalizeTechniqueCard({ id: 'tech-' + id(), title: row.text.slice(0, 40), type: '写法观察', scope: 'scene', logic: { formula: row.text.slice(0, 150), hook: row.reason.slice(0, 110) }, status: 'draft', enabled: false, provenance: 'extracted' });
  if (!card) throw new Error('无法保存为技法卡草稿。');
  card.enabled = false;
  card.status = 'draft';
  card.origin = { type: 'observation', id: row.id, revision: row.source?.revision ?? '', quote: row.source?.quote ?? '', chunkIndex: row.source?.chunkIndex ?? 0 };
  book.techniques.cards.push(card);
  row.status = 'saved';
  return card;
}

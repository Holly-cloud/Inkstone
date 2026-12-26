// 外部范本的抽象爽点技法资产：纯数据、选择、裁剪与摘要，不碰界面、存储或网络。
import { isFormal } from '../project/formal-production.js';

export const MAX_SOURCE_CHARS = 30000;
export const MAX_TECHNIQUE_CARDS = 200;
export const DEFAULT_PROMPT_CARDS = 1;
export const MAX_PROMPT_CARDS = 2;
export const MAX_PROMPT_CHARS = 1200;
export const TECHNIQUE_SCOPES = Object.freeze(['scene', 'beat', 'chapter-hook']);
export const SCOPE_LABELS = Object.freeze({ scene: '场景', beat: '桥段', 'chapter-hook': '章末钩子' });
export const ORIGINALITY_LEVELS = Object.freeze(['hard', 'ack']);

const LOGIC_LIMITS = { setup: 110, expectation: 110, pressure: 110, trigger: 110, payoff: 110, change: 110, hook: 110, lengthHint: 60, formula: 150 };
const nowIso = () => new Date().toISOString();
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const cleanList = (value, max, itemMax) => [...new Set((Array.isArray(value) ? value : []).map((item) => cleanText(item, itemMax)).filter(Boolean))].slice(0, max);
const validId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/u.test(value);

export function defaultTechniques() {
  return { version: 1, enabled: false, cards: [], chapterOverrides: {} };
}

function normalizeLogic(raw) {
  const logic = {};
  for (const [key, limit] of Object.entries(LOGIC_LIMITS)) logic[key] = cleanText(raw?.[key], limit);
  logic.emotion = cleanList(raw?.emotion, 8, 12);
  logic.rhythm = (Array.isArray(raw?.rhythm) ? raw.rhythm : [])
    .map((item) => Number(item)).filter((item) => Number.isFinite(item) && item >= 0 && item <= 100).map((item) => Math.round(item)).slice(0, 8);
  return logic;
}

// 只保留抽象字段；evidence、disable 等本机材料不属于作品快照。
export function normalizeTechniqueCard(raw, { now = nowIso(), allowNewId = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const title = cleanText(raw.title, 40);
  const type = cleanText(raw.type, 20);
  if (!title || !type) return null;
  const id = validId(raw.id) ? raw.id : allowNewId ? '' : '';
  if (!id && !allowNewId) return null;
  const createdAt = cleanText(raw.createdAt, 80) || now;
  const updatedAt = cleanText(raw.updatedAt, 80) || createdAt;
  const logic = normalizeLogic(raw.logic);
  const card = {
    id, revision: Number.isSafeInteger(raw.revision) && raw.revision > 0 ? raw.revision : 1,
    title, scope: TECHNIQUE_SCOPES.includes(raw.scope) ? raw.scope : 'scene', type,
    tags: cleanList(raw.tags, 8, 16),
    logic,
    avoid: cleanList(raw.avoid, 20, 40),
    status: raw.status === 'ready' ? 'ready' : 'draft',
    enabled: raw.enabled !== false,
    provenance: raw.provenance === 'manual' ? 'manual' : 'extracted',
    createdAt, updatedAt,
  };
  const sourceId = cleanText(raw.sourceId, 80);
  if (sourceId && card.provenance === 'extracted') card.sourceId = sourceId;
  // 类型化出处（章节/范文/观察候选），与本机范本 sourceId 分开保存。
  if (raw.origin && typeof raw.origin === 'object' && !Array.isArray(raw.origin) && ['chapter', 'reference', 'observation'].includes(raw.origin.type)) {
    const originId = cleanText(raw.origin.id, 80);
    if (originId) {
      const origin = { type: raw.origin.type, id: originId, revision: cleanText(raw.origin.revision, 80), chunkIndex: Number.isSafeInteger(raw.origin.chunkIndex) ? raw.origin.chunkIndex : 0 };
      const quote = cleanText(raw.origin.quote, 400);
      if (quote) origin.quote = quote;
      card.origin = origin;
    }
  }
  return card;
}

export function normalizeTechniqueUsage(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const title = cleanText(item.title, 40);
    const type = cleanText(item.type, 20);
    if (!validId(item.id) || !title || !type) return [];
    return [{ id: item.id, revision: Number.isSafeInteger(item.revision) && item.revision > 0 ? item.revision : 1, title, type }];
  }).slice(0, MAX_PROMPT_CARDS + 2);
}

export function normalizeOriginalityReport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const findings = (Array.isArray(raw.findings) ? raw.findings : []).flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    if (!['hard', 'ack'].includes(item.level) || !['originality-overlap', 'originality-avoid'].includes(item.rule)) return [];
    const paragraph = Number.isSafeInteger(item.paragraph) && item.paragraph > 0 ? item.paragraph : 1;
    const matched = Number.isSafeInteger(item.matched) && item.matched >= 0 ? item.matched : 0;
    return [{ level: item.level, rule: item.rule, paragraph, matched,
      excerpt: cleanText(item.excerpt, 200), message: cleanText(item.message, 400) }];
  }).slice(0, 100);
  const acks = {};
  if (raw.acks && typeof raw.acks === 'object' && !Array.isArray(raw.acks)) {
    for (const [key, value] of Object.entries(raw.acks)) {
      if (typeof key === 'string' && key.length <= 320 && typeof value === 'string' && value.trim()) acks[key] = value.trim().slice(0, 400);
    }
  }
  return { findings, acks };
}

export function normalizeChapterOverrides(raw, chapterIds = null, cardIds = null) {
  const result = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [chapterId, value] of Object.entries(raw)) {
    if (!validId(chapterId) || (chapterIds && !chapterIds.has(chapterId))) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const disabled = value.disabled === true;
    let cardIdsList = Array.isArray(value.cardIds) ? [...new Set(value.cardIds.filter(validId))].slice(0, MAX_PROMPT_CARDS) : [];
    if (cardIds) cardIdsList = cardIdsList.filter((id) => cardIds.has(id));
    if (!disabled && !cardIdsList.length) continue;
    result[chapterId] = { ...(disabled ? { disabled: true } : {}), ...(cardIdsList.length ? { cardIds: cardIdsList } : {}) };
  }
  return result;
}

export function normalizeTechniques(raw, { chapterIds = null } = {}) {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const cards = [];
  const seen = new Set();
  for (const item of Array.isArray(value.cards) ? value.cards : []) {
    const card = normalizeTechniqueCard(item);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
    if (cards.length >= MAX_TECHNIQUE_CARDS) break;
  }
  return { version: 1, enabled: value.enabled === true, cards,
    chapterOverrides: normalizeChapterOverrides(value.chapterOverrides, chapterIds, seen) };
}

export function techniquesOf(book) {
  return book?.techniques ? normalizeTechniques(book.techniques, { chapterIds: book.chapters ? new Set(book.chapters.map((c) => c.id)) : null }) : defaultTechniques();
}

export function ensureTechniques(book) {
  if (!book.techniques) book.techniques = defaultTechniques();
  return book.techniques;
}

export function addTechniqueCard(book, raw) {
  const target = ensureTechniques(book);
  const now = nowIso();
  const id = validId(raw?.id) ? raw.id : 'tech-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
  const card = normalizeTechniqueCard({ ...raw, id, revision: 1, createdAt: now, updatedAt: now, status: raw?.status === 'ready' ? 'ready' : 'draft' }, { now });
  if (!card) throw new Error('技法卡需要名称和类型。');
  if (target.cards.length >= MAX_TECHNIQUE_CARDS) throw new Error('技法卡已达 ' + MAX_TECHNIQUE_CARDS + ' 张上限。');
  if (target.cards.some((item) => item.id === id)) throw new Error('技法卡标识重复。');
  target.cards.push(card);
  return card;
}

export function updateTechniqueCard(book, cardId, patch) {
  const target = ensureTechniques(book);
  const index = target.cards.findIndex((item) => item.id === cardId);
  if (index < 0) throw new Error('技法卡不存在。');
  const existing = target.cards[index];
  const merged = { ...existing, ...patch, id: existing.id, revision: (Number.isSafeInteger(existing.revision) && existing.revision > 0 ? existing.revision : 1) + 1, updatedAt: nowIso() };
  const card = normalizeTechniqueCard(merged);
  if (!card) throw new Error('技法卡需要名称和类型。');
  target.cards[index] = card;
  return card;
}

export function removeTechniqueCard(book, cardId) {
  const target = ensureTechniques(book);
  const before = target.cards.length;
  target.cards = target.cards.filter((item) => item.id !== cardId);
  if (target.cards.length === before) return false;
  for (const [chapterId, override] of Object.entries(target.chapterOverrides)) {
    if (!override.cardIds) continue;
    const kept = override.cardIds.filter((id) => id !== cardId);
    if (kept.length === override.cardIds.length) continue;
    if (!override.disabled && !kept.length) delete target.chapterOverrides[chapterId];
    else if (kept.length) override.cardIds = kept;
    else delete override.cardIds;
  }
  return true;
}

export function setTechniquesEnabled(book, enabled) {
  const target = ensureTechniques(book);
  target.enabled = enabled === true;
  return target;
}

export function setCardEnabled(book, cardId, enabled) {
  return updateTechniqueCard(book, cardId, { enabled: enabled === true });
}

export function setChapterOverride(book, chapterId, override) {
  if (!validId(chapterId)) throw new Error('章节无效。');
  const target = ensureTechniques(book);
  if (!override) { delete target.chapterOverrides[chapterId]; return null; }
  const chapterIds = new Set(book.chapters.map((item) => item.id));
  if (!chapterIds.has(chapterId)) throw new Error('章节不存在。');
  const cardIds = new Set(target.cards.map((item) => item.id));
  const normalized = normalizeChapterOverrides({ [chapterId]: override }, chapterIds, cardIds)[chapterId];
  if (!normalized) { delete target.chapterOverrides[chapterId]; return null; }
  target.chapterOverrides[chapterId] = normalized;
  return normalized;
}

export function clearChapterOverride(book, chapterId) {
  return setChapterOverride(book, chapterId, null);
}

function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function usableTechniqueCards(book) {
  const t = techniquesOf(book);
  return t.cards.filter((card) => card.enabled && card.status === 'ready');
}

// 本章会读取的技法卡（不含禁抄具体词、原文短引、范本名与来源）。
export function selectTechniqueCards(book, chapter) {
  const t = techniquesOf(book);
  if (!t.enabled || !chapter?.id) return [];
  if (Array.isArray(book.chapters) && !book.chapters.some((item) => item.id === chapter.id)) return [];
  if (isFormal(book) && chapter.state === '已完成') return [];
  const usable = t.cards.filter((card) => card.enabled && card.status === 'ready');
  const override = t.chapterOverrides[chapter.id];
  if (override?.disabled) return [];
  if (override?.cardIds?.length) {
    const picked = override.cardIds.map((id) => usable.find((card) => card.id === id)).filter(Boolean).slice(0, MAX_PROMPT_CARDS);
    return picked;
  }
  return usable.slice(0, DEFAULT_PROMPT_CARDS);
}

function projectCard(card) {
  return { title: card.title, type: card.type, logic: { ...card.logic, emotion: [...card.logic.emotion], rhythm: [...card.logic.rhythm] } };
}

// 投影只含白名单抽象字段，总长 ≤ 1,200 字；超长从末尾舍弃整卡。
export function techniqueProjection(book, chapter) {
  const selected = selectTechniqueCards(book, chapter);
  if (!selected.length) return null;
  const input = [], used = [], cards = [];
  let total = 0;
  const length = (value) => JSON.stringify(value).length;
  for (const card of selected) {
    if (cards.length >= MAX_PROMPT_CARDS) break;
    const projected = projectCard(card);
    if (total + length(projected) > MAX_PROMPT_CHARS) break;
    total += length(projected);
    input.push(projected);
    cards.push(card);
    used.push({ id: card.id, revision: card.revision, title: card.title, type: card.type });
  }
  if (!input.length) return null;
  return { input, cards, used, digest: hashText(JSON.stringify(input)) + ':' + used.map((item) => item.id + '@' + item.revision).join(',') };
}

export function techniquePromptInput(book, chapter) {
  return techniqueProjection(book, chapter)?.input ?? null;
}

export function techniqueUsage(book, chapter) {
  return techniqueProjection(book, chapter)?.used ?? [];
}

export function techniqueDigestOf(book, chapter) {
  return techniqueProjection(book, chapter)?.digest ?? null;
}

// 已采纳的使用记录只展示仍存在、可用且单卡启用的技法；已删除或停用的卡不再显示为已用。
export function visibleTechniquesUsed(book, used) {
  const cards = new Map(techniquesOf(book).cards.map((card) => [card.id, card]));
  return (Array.isArray(used) ? used : []).filter((item) => {
    const card = cards.get(item?.id);
    return Boolean(card && card.enabled && card.status === 'ready');
  });
}

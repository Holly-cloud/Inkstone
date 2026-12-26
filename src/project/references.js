// 补充范文独立列表：每份 ≤1 MiB、保存时选择影响范围（默认仅⑥补充参考；⑤写作规则永不参与）。
import { MAX_MATERIAL_SUMMARY_BYTES, MAX_MATERIAL_BYTES, materialLimitMessage, normalizeMaterialText, utf8Bytes } from './material.js';
import { fingerprint } from '../review/core/ids.mjs';

export const MAX_REFERENCES = 20;
export const MAX_REFERENCES_TOTAL_BYTES = 8 * 1024 * 1024;
export const REFERENCE_SCOPE_VALUES = Object.freeze(['outline', 'story', 'world', 'people', 'continuity', 'extras']);
export const REFERENCE_SCOPE_LABELS = Object.freeze({
  outline: '① 本章怎么写',
  story: '② 作品与世界',
  world: '② 作品与世界',
  people: '③ 人物与关系',
  continuity: '④ 伏笔与承接',
  extras: '⑥ 补充参考（写法观察、技法卡候选）',
});
export const DEFAULT_REFERENCE_SCOPE = Object.freeze(['extras']);

export function normalizeReferenceScope(scope) {
  if (!Array.isArray(scope)) return [...DEFAULT_REFERENCE_SCOPE];
  const picked = [...new Set(scope.filter((group) => REFERENCE_SCOPE_VALUES.includes(group)))];
  return picked.length ? picked : [...DEFAULT_REFERENCE_SCOPE];
}
export function referenceScopeLabel(scope) {
  return normalizeReferenceScope(scope).map((group) => REFERENCE_SCOPE_LABELS[group] ?? group).join('、');
}
export const referencesOf = (book) => (Array.isArray(book?.references) ? book.references : []);

export function referenceInput({ title = '', rawText, summary = '', scope, enabled = true } = {}) {
  const text = normalizeMaterialText(rawText);
  if (!text) throw new Error('请先输入要保存的范文内容。');
  const bytes = utf8Bytes(text);
  if (bytes > MAX_MATERIAL_BYTES) throw new Error(materialLimitMessage(bytes));
  const note = String(summary ?? '').trim();
  const summaryBytes = utf8Bytes(note);
  if (summaryBytes > MAX_MATERIAL_SUMMARY_BYTES) throw new Error('摘要超过 6 KiB 上限（当前 ' + summaryBytes + ' 字节），请删减后再保存。');
  const name = String(title ?? '').trim().slice(0, 100);
  return { title: name, rawText: text, ...(note ? { summary: note } : {}), enabled: enabled !== false, scope: normalizeReferenceScope(scope) };
}

export function addReference(book, input, { now = new Date().toISOString() } = {}) {
  const rows = book.references ??= [];
  if (rows.length >= MAX_REFERENCES) throw new Error('范文最多保存 ' + MAX_REFERENCES + ' 份，请先删除不再使用的范文。');
  const value = referenceInput(input);
  const total = rows.reduce((sum, row) => sum + utf8Bytes(row?.rawText ?? ''), 0) + utf8Bytes(value.rawText);
  if (total > MAX_REFERENCES_TOTAL_BYTES) throw new Error('范文原文合计超过 8 MiB 上限，请删减或删除旧范文后再保存。');
  const reference = { id: 'ref-' + globalThis.crypto.randomUUID(), ...value, title: value.title || ('范文 ' + (rows.length + 1)), createdAt: now, updatedAt: now };
  rows.push(reference);
  return reference;
}
export function updateReference(book, referenceId, input, { now = new Date().toISOString() } = {}) {
  const rows = book.references ?? [];
  const index = rows.findIndex((row) => row.id === referenceId);
  if (index < 0) throw new Error('范文不存在或已删除。');
  const value = referenceInput(input);
  const total = rows.reduce((sum, row, at) => sum + utf8Bytes(at === index ? value.rawText : (row?.rawText ?? '')), 0);
  if (total > MAX_REFERENCES_TOTAL_BYTES) throw new Error('范文原文合计超过 8 MiB 上限，请删减或删除旧范文后再保存。');
  const old = rows[index];
  rows[index] = { ...old, ...value, title: value.title || old.title || ('范文 ' + (index + 1)), createdAt: old.createdAt ?? now, updatedAt: now };
  return rows[index];
}
export function removeReference(book, referenceId) {
  const rows = book.references ?? [];
  const next = rows.filter((row) => row.id !== referenceId);
  if (next.length === rows.length) return false;
  if (next.length) book.references = next; else delete book.references;
  return true;
}
// 旧作品没有 references 字段时不写键，保持旧指纹不变。
export function referencesFingerprint(book) {
  const rows = referencesOf(book);
  if (!rows.length) return '';
  return fingerprint(JSON.stringify(rows.map((row) => [row.id, row.title ?? '', fingerprint(row.rawText ?? ''), row.summary ?? '', row.enabled !== false, normalizeReferenceScope(row.scope)])));
}
export function referenceTextFor(book, referenceId) {
  return referencesOf(book).find((row) => row.id === referenceId)?.rawText ?? '';
}

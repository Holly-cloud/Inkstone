// 补充正文：映射到追加已有章末尾 / 填入空白计划章 / 自由写作新建章；重复默认跳过，冲突先预览，多章原子保存。
import { makeChapter, writeBody } from '../chapters/chapter-model.js';
import { MAX_MATERIAL_BYTES, materialChars, materialLimitMessage, normalizeMaterialText, utf8Bytes } from './material.js';
import { refreshWritingChecks } from './formal-writing.js';
import { isFormal } from './formal-production.js';

const nowIso = () => new Date().toISOString();
const compact = (text) => normalizeMaterialText(text).replace(/\s+/gu, '');
const paragraphsOf = (text) => String(text ?? '').split(/\n+/u).map((line) => line.trim()).filter(Boolean);
function bigrams(text) {
  const set = new Set();
  const value = compact(text);
  for (let i = 0; i + 1 < value.length; i++) set.add(value.slice(i, i + 2));
  return set;
}
function similarity(a, b) {
  const left = bigrams(a), right = bigrams(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}
export const SUPPLEMENT_SIMILAR_RATIO = 0.8;

// 与已有章、作品素材、范文比对：完全重复、高相似与同名不同内容分别返回。
export function supplementDuplicateInfo(book, { title = '', body = '' } = {}) {
  const target = normalizeMaterialText(body);
  if (!target) return { exact: [], similar: [], sameTitle: [] };
  const exact = [], similar = [], sameTitle = [];
  const check = (type, rowTitle, text, meta = {}) => {
    if (!String(text ?? '').trim()) return;
    const name = String(rowTitle ?? '').trim();
    if (name && title && name === title && compact(text) !== compact(target)) sameTitle.push({ type, title: name, ...meta });
    if (compact(text) === compact(target)) { exact.push({ type, title: name, ...meta }); return; }
    const ratio = similarity(text, target);
    if (ratio >= SUPPLEMENT_SIMILAR_RATIO) similar.push({ type, title: name, ratio: Math.round(ratio * 100), ...meta });
  };
  for (const [index, chapter] of (book.chapters ?? []).entries()) check('chapter', chapter.title, chapter.body, { chapterId: chapter.id, order: index + 1 });
  if (book.material?.rawText) check('material', '作品素材', book.material.rawText);
  for (const reference of book.references ?? []) check('reference', reference.title || '范文', reference.rawText, { referenceId: reference.id });
  return { exact, similar, sameTitle };
}

// 建议映射：同名/同章序优先；正式档空白计划章可填入、已有正文章追加；自由写作可新建；正式档写满时提示追加续篇。
export function suggestSupplementTargets(book, sections) {
  const formal = isFormal(book);
  const chapters = book.chapters ?? [];
  const used = new Set();
  const entries = [];
  let cursor = 0;
  for (const [sectionIndex, section] of sections.entries()) {
    const title = String(section?.title ?? '').trim();
    const body = String(section?.body ?? '').trim();
    if (!body) { entries.push({ sectionIndex, title, mode: 'skip', reason: '没有正文' }); continue; }
    const ordinalMatch = title.match(/第\s*([0-9０-９]+|[零〇一二三四五六七八九十百千万两]+)\s*(?:章|回)/u);
    let targetIndex = chapters.findIndex((chapter, index) => !used.has(chapter.id) && title && chapter.title === title);
    if (targetIndex < 0 && ordinalMatch) {
      const raw = ordinalMatch[1];
      const digits = /^[0-9０-９]+$/u.test(raw) ? Number(raw.replace(/[０-９]/gu, (d) => String(d.charCodeAt(0) - 0xff10))) : null;
      if (digits && chapters[digits - 1] && !used.has(chapters[digits - 1].id)) targetIndex = digits - 1;
    }
    if (targetIndex < 0 && formal) {
      while (cursor < chapters.length && (used.has(chapters[cursor].id) || chapters[cursor].body?.trim())) cursor += 1;
      if (cursor < chapters.length) targetIndex = cursor;
    }
    if (targetIndex >= 0) {
      const chapter = chapters[targetIndex];
      used.add(chapter.id);
      const mode = chapter.body?.trim() ? 'append' : 'fill';
      entries.push({ sectionIndex, title: title || chapter.title, mode, chapterId: chapter.id, chapterTitle: chapter.title });
      continue;
    }
    if (formal) entries.push({ sectionIndex, title, mode: 'full', reason: '正式档章节已写满或无法对应，请先「追加续篇」' });
    else entries.push({ sectionIndex, title: title || ('补充 ' + (entries.length + 1)), mode: 'new' });
  }
  return { formal, entries, full: entries.some((row) => row.mode === 'full'), guide: formal && entries.some((row) => row.mode === 'full') ? '正式档章节数量已锁定；请先在「章节操作 → 追加续篇」增加章节后再补充正文。' : '' };
}

export function supplementEntryIssues(book, entries = []) {
  const issues = [];
  const formal = isFormal(book);
  let totalBytes = 0;
  for (const [index, entry] of entries.entries()) {
    if (!entry || entry.mode === 'skip') continue;
    const body = normalizeMaterialText(entry.body ?? '');
    if (!body) { issues.push('第 ' + (index + 1) + ' 项没有正文。'); continue; }
    totalBytes += utf8Bytes(body);
    if (entry.mode === 'full') { issues.push('第 ' + (index + 1) + ' 项：' + (entry.reason || '正式档章节已写满，请先「追加续篇」。')); continue; }
    if (entry.mode === 'new') {
      if (formal) issues.push('第 ' + (index + 1) + ' 项：正式档章节数量已锁定，不能新建章节；请使用「追加续篇」。');
      continue;
    }
    const chapter = (book.chapters ?? []).find((row) => row.id === entry.chapterId);
    if (!chapter) { issues.push('第 ' + (index + 1) + ' 项找不到目标章节。'); continue; }
    if (entry.mode === 'fill' && String(chapter.body ?? '').trim()) issues.push('第 ' + (index + 1) + ' 项目标章已有正文，不能按「填入空白章」保存。');
  }
  if (totalBytes > MAX_MATERIAL_BYTES) issues.push(materialLimitMessage(totalBytes));
  return issues;
}

// 多章一次提交：全部校验通过后一次保存；任一步失败整体回滚。不把任意补章标为 imported.locked。
export function saveSupplement(book, entries = [], { source = 'supplement', at = nowIso() } = {}) {
  const issues = supplementEntryIssues(book, entries);
  if (issues.length) throw Object.assign(new Error(issues[0]), { issues });
  const snapshot = structuredClone(book);
  try {
    const updated = [];
    let totalBytes = 0;
    for (const entry of entries) {
      if (!entry || entry.mode === 'skip') continue;
      const body = normalizeMaterialText(entry.body ?? '');
      totalBytes += utf8Bytes(body);
      let chapter;
      if (entry.mode === 'new') {
        chapter = makeChapter(String(entry.title ?? '').trim().slice(0, 100) || '补充章节');
        book.chapters.push(chapter);
        writeBody(chapter, body);
      } else {
        chapter = book.chapters.find((row) => row.id === entry.chapterId);
        if (!chapter) throw new Error('找不到目标章节。');
        const before = String(chapter.body ?? '');
        const next = entry.mode === 'append' && before.trim() ? before.trimEnd() + '\n\n' + body : body;
        if (before === next) continue;
        writeBody(chapter, next, before.trim() ? '补充正文前' : '');
      }
      chapter.state = '已完成';
      delete chapter.proseCheck;
      delete chapter.aiReview;
      chapter.supplement = { at, source, mode: entry.mode, chars: materialChars(body) };
      updated.push(chapter.id);
    }
    if (book.production?.plan) { try { refreshWritingChecks(book); } catch { /* 计划结构问题不阻断保存 */ } }
    return { chapters: updated, totalBytes, count: updated.length };
  } catch (error) {
    for (const key of Object.keys(book)) if (!Object.hasOwn(snapshot, key)) delete book[key];
    for (const key of Object.keys(snapshot)) book[key] = snapshot[key];
    throw error;
  }
}

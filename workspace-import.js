import { stages, entryGroups, threadStages, id } from './model.js';
import { factKinds, factScopes } from './continuity.js';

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

function normalizeProject(raw) {
  const value = object(raw, '作品');
  const book = { id: identifier(value.id), title: text(value.title, '书名', 1000, true), genre: text(value.genre ?? '', '题材', 1000),
    intro: text(value.intro ?? '', '简介'), guide: text(value.guide ?? '', '创作指导') };
  if (value.premise !== undefined) book.premise = text(value.premise, '全书走向');
  book.entries = records(value.entries, '故事资料', (row) => ({ group: pick(row.group, entryGroups.slice(0, 3), '资料分类'),
    name: text(row.name, '资料名称', 1000, true), label: text(row.label ?? '', '资料标签', 1000), description: text(row.description ?? '', '资料详情'),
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
    if (row.writingBrief !== undefined) chapter.writingBrief = text(row.writingBrief, '写作要求', 10000);
    if (row.povId) {
      if (!characters.has(row.povId)) invalid('章节视角');
      chapter.povId = row.povId;
    }
    if (row.pendingDraft != null) {
      const draft = object(row.pendingDraft, '待审稿');
      if (draft.kind !== 'draft' || draft.projectId !== book.id || draft.chapterId !== row.id) invalid('待审稿归属');
      const after = text(draft.after, '待审稿新增内容', 8000, true);
      const revision = integer(draft.revision, '待审稿版本');
      const body = text(draft.body, '待审稿正文', 4010000);
      if (revision === chapter.version && body !== chapter.body + (chapter.body.trim() ? '\n\n' : '') + after) invalid('待审稿正文');
      chapter.pendingDraft = { kind: 'draft', projectId: book.id, chapterId: row.id, revision,
        context: text(draft.context, '待审稿上下文', 500000), ...(draft.contextVersion === 2 ? { contextVersion: 2 } : {}), after, body, ...(draft.edited === true ? { edited: true } : {}) };
    }
    if (row.aiReview != null) {
      const review = object(row.aiReview, '审阅建议');
      chapter.aiReview = { key: text(review.key, '审阅依据', 550000), text: text(review.text, '审阅建议', 10000) };
    }
    return chapter;
  });
  const chapterKeys = new Set(['', ...book.chapters.map((item) => item.id)]);
  const chapterRef = (key, path) => { if (!chapterKeys.has(key)) invalid(path); return key; };
  book.threads = records(value.threads, '伏笔', (row) => ({ title: text(row.title, '伏笔名称', 1000, true),
    clue: text(row.clue ?? '', '线索'), secret: text(row.secret ?? '', '真相'), status: pick(row.status, threadStages, '伏笔状态'),
    setupId: chapterRef(row.setupId ?? '', '埋设章节'), payoffId: chapterRef(row.payoffId ?? '', '计划回收章节'), actualId: chapterRef(row.actualId ?? '', '实际回收章节') }));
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
  return book;
}

export function parseBackup(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > maxBackup) throw new Error('备份过大，最多支持 32 MB。');
  let data;
  try { data = JSON.parse(raw.replace(/^\uFEFF/u, '')); }
  catch { throw new Error('不是有效的 JSON 备份。没有导入任何作品。'); }
  object(data, '备份');
  if (!Object.hasOwn(data, 'projects')) return { projects: [normalizeProject(data)], projectId: data.id, chapterId: '' };
  const work = records(data.projects, '作品清单', (row) => normalizeProject(row), 250);
  if (!work.length) invalid('作品清单');
  const selected = work.find((item) => item.id === data.projectId) ?? work[0];
  return { projects: work, projectId: selected.id, chapterId: selected.chapters.some((item) => item.id === data.chapterId) ? data.chapterId : '' };
}

function fingerprint(book) {
  const canonical = normalizeProject(book);
  canonical.id = '_';
  for (const item of canonical.chapters) if (item.pendingDraft) item.pendingDraft.projectId = '_';
  return JSON.stringify(canonical);
}

export function mergeBackup(current, backup, makeId = id) {
  const projects = [...current.projects];
  const keys = new Set(projects.map((item) => item.id));
  const signatures = new Set(projects.map(fingerprint));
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
      for (const item of book.chapters) if (item.pendingDraft) item.pendingDraft.projectId = book.id;
      copied++;
    }
    keys.add(book.id);
    signatures.add(signature);
    projects.push(book);
    if (!active || original.id === backup.projectId) active = book.id;
    added++;
  }
  const book = projects.find((item) => item.id === active);
  return { added, copied, skipped, db: { projects, projectId: book?.id ?? current.projectId,
    chapterId: book?.chapters.find((item) => item.id === backup.chapterId)?.id ?? book?.chapters[0]?.id ?? (book ? '' : current.chapterId) } };
}

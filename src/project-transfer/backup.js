import { stages, id } from '../chapters/chapter-model.js';
import { entryGroups, threadStages } from '../project/project-model.js';
import { factKinds, factScopes } from '../story-library/continuity.js';
import { ANNOTATION_TYPES, SEVERITIES, STATUSES } from '../review/core/annotation.mjs';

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
    if (row.paragraphs !== undefined) {
      chapter.paragraphs = records(row.paragraphs, '审阅段落', (item) => ({ text: text(item.text, '段落文本', 4000000, true), finalized: item.finalized === true }), 50000);
    }
    if (row.paragraphsBodyHash !== undefined) chapter.paragraphsBodyHash = text(row.paragraphsBodyHash, '段落指纹', 80, true);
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
  if (value.review !== undefined) book.review = normalizeReview(value.review);
  if (value.rules !== undefined) book.rules = normalizeRules(value.rules);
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
      type: pick(row.type, ANNOTATION_TYPES, '批注类型'),
      severity: pick(row.severity, SEVERITIES, '批注严重度'),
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

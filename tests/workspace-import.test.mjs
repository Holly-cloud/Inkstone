import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../src/project/example-project.js';
import { stageDraft, applyGeneratedDraft } from '../src/manuscript/draft-workflow.js';
import { writeBody } from '../src/chapters/chapter-model.js';
import { confirmFact } from '../src/story-library/continuity.js';
import { maxBackup, legacyStorageKey, parseBackup, mergeBackup, exportText } from '../src/project-transfer/backup.js';
import { openReview, runReviewOp } from '../src/review/bridge.mjs';

function project() {
  return structuredClone(seed.projects[0]);
}

function withGeneratedBody(book) {
  const chapter = book.chapters[0];
  chapter.state = '已完成';
  chapter.writingBrief = '保持林岚的视角';
  chapter.povId = 'lin';
  applyGeneratedDraft(book, chapter, stageDraft(book, chapter, '石阶上有一道还没干的水痕。'));
  chapter.aiReview = { key: 'k', text: '仅供参考的审阅建议' };
  book.facts = [confirmFact(book, { chapterId: chapter.id, revision: chapter.version, kind: '事件因果', claim: '林岚回到雾港', quote: '林岚站在轮渡的甲板上', scope: '指定视角', knownBy: ['lin'], subjectIds: ['lin'], threadId: '' })];
  return book;
}

test('常量', () => {
  assert.equal(maxBackup, 32 * 1024 * 1024);
  assert.equal(legacyStorageKey, 'zhijian-workbench-v1');
});

test('往返：导出再导入，作品逐字段一致（含自动应用正文、审阅建议、事实账本）', () => {
  const book = withGeneratedBody(project());
  const raw = JSON.stringify({ projects: [book], projectId: book.id, chapterId: book.chapters[0].id });
  const parsed = parseBackup(raw);
  assert.equal(parsed.projects.length, 1);
  assert.equal(parsed.projectId, book.id);
  assert.equal(parsed.chapterId, book.chapters[0].id);
  assert.deepStrictEqual(parsed.projects[0], book);
});

test('v1 与 v2 工作区备份使用相同预览归一化，不导入原库修订号', () => {
  const book = withGeneratedBody(project());
  const base = { projects: [book], projectId: book.id, chapterId: book.chapters[0].id };
  assert.deepEqual(parseBackup(JSON.stringify({ ...base, schemaVersion: 1 })), base);
  assert.deepEqual(parseBackup(JSON.stringify({ ...base, schemaVersion: 2, revision: 21 })), base);
  assert.throws(() => parseBackup(JSON.stringify({ ...base, schemaVersion: 3 })), /工作区版本/);
});

test('往返：单部作品备份与带 BOM 的文件', () => {
  const book = project();
  const parsed = parseBackup('\uFEFF' + JSON.stringify(book));
  assert.deepStrictEqual(parsed.projects[0], book);
  assert.equal(parsed.projectId, book.id);
});

test('往返：审阅数据（段落、批注、提案、修订记录）保留', async () => {
  const book = project();
  const db = { projects: [book], projectId: book.id, chapterId: book.chapters[0].id };
  await runReviewOp(db, db.chapterId, 'setProvider', { providerId: 'fake' });
  const view = openReview(db, db.chapterId);
  const target = view.chapter.paragraphs[1].id;
  const created = await runReviewOp(db, db.chapterId, 'createAnnotation', { type: 'style', startParaId: target, endParaId: target, note: '太像 AI 写的', focus: { text: '汽笛响了两声' } });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId: created.data.annotationId });
  const proposal = book.review.proposals.find((item) => item.id === generated.data.proposalId);
  await runReviewOp(db, db.chapterId, 'rejectChange', { proposalId: proposal.id, changeId: proposal.changes[0].id, reason: '太夸张' });

  const parsed = parseBackup(JSON.stringify({ projects: [book], projectId: book.id, chapterId: db.chapterId }));
  assert.deepStrictEqual(parsed.projects[0], book);
  assert.equal(parsed.projects[0].review.annotations.length, 1);
  assert.equal(parsed.projects[0].review.proposals.length, 1);
  assert.equal(parsed.projects[0].review.revisions.length, 1);
  assert.equal(parsed.projects[0].chapters[0].paragraphs.length, view.chapter.paragraphs.length);
});

test('拒绝：不是 JSON、过大、重复标识、非法状态、悬空引用、待审稿对不上', () => {
  assert.throws(() => parseBackup('not json'), /不是有效的 JSON/);
  assert.throws(() => parseBackup('x'.repeat(maxBackup + 1)), /备份过大/);
  const book = project();
  book.chapters.push({ ...book.chapters[0] });
  assert.throws(() => parseBackup(JSON.stringify(book)), /重复标识/);
  const badState = project();
  badState.chapters[0].state = '已删除';
  assert.throws(() => parseBackup(JSON.stringify(badState)), /章节状态/);
  const dangling = project();
  dangling.chapters[0].referenceIds = ['nope'];
  assert.throws(() => parseBackup(JSON.stringify(dangling)), /资料引用/);
  const badDraft = project();
  badDraft.chapters[0].pendingDraft = { kind: 'draft', projectId: badDraft.id, chapterId: badDraft.chapters[0].id, revision: 0, context: '{}', after: '新增', body: '对不上的正文' };
  assert.throws(() => parseBackup(JSON.stringify(badDraft)), /待审稿正文/);
  const badReview = project();
  badReview.review = { version: 1, counters: {}, annotations: [{ id: 'a', chapterId: 'x', startParaId: 'p', endParaId: 'p', fingerprints: {}, type: 'style', severity: 'major', author: 'human', note: '', status: 'open', createdAt: 'now', updatedAt: 'now' }], proposals: [], revisions: [], snapshots: [], settings: {} };
  assert.throws(() => parseBackup(JSON.stringify(badReview)), /批注指纹/);
});

test('旧备份中的 pendingDraft 导入时自动应用为最新正文并保留旧正文，新导出不再写 pendingDraft', () => {
  const legacy = project();
  const chapter = legacy.chapters[0];
  const old = chapter.body;
  chapter.pendingDraft = { kind: 'draft', projectId: legacy.id, chapterId: chapter.id, revision: chapter.version, context: '{}', contextVersion: 2,
    after: '石阶上有一道还没干的水痕。', body: old + '\n\n石阶上有一道还没干的水痕。' };
  const restored = parseBackup(JSON.stringify(legacy)).projects[0];
  const migrated = restored.chapters[0];
  assert.equal(migrated.body, old + '\n\n石阶上有一道还没干的水痕。');
  assert.equal(migrated.state, '已完成');
  assert.equal(migrated.previousBody, old);
  assert.equal(migrated.history[0].body, old);
  assert.equal(Object.hasOwn(migrated, 'pendingDraft'), false);
  assert.equal(exportText(restored, 'json').includes('pendingDraft'), false);
});

test('mergeBackup：相同作品跳过、标识冲突保留副本、新作品追加', () => {
  const current = { projects: [project()], projectId: 'fog', chapterId: 'arrive' };
  const same = parseBackup(JSON.stringify(current.projects[0]));
  assert.deepEqual(mergeBackup(current, same).added, 0);
  assert.equal(mergeBackup(current, same).skipped, 1);

  const changed = project();
  writeBody(changed.chapters[0], changed.chapters[0].body + '她又看了一眼。');
  const conflict = parseBackup(JSON.stringify(changed));
  const merged = mergeBackup(current, conflict);
  assert.equal(merged.added, 1);
  assert.equal(merged.copied, 1);
  assert.equal(merged.db.projects.length, 2);
  assert.notEqual(merged.db.projects[1].id, 'fog');

  const fresh = project();
  fresh.id = 'other';
  fresh.title = '另一部';
  const added = mergeBackup(current, parseBackup(JSON.stringify(fresh)));
  assert.equal(added.added, 1);
  assert.equal(added.copied, 0);
  assert.equal(added.db.projectId, 'other');
});

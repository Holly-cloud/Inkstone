import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openStore } from '../src/desktop/storage/store.mjs';
import { recordBodyWrite, revertCheck, revertBody, takeChanges } from '../src/manuscript/change-log.js';
import { fingerprint } from '../src/review/core/ids.mjs';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, releaseFormalPlan } from '../src/project/formal-production.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { exportText, parseBackup, mergeBackup } from '../src/project-transfer/backup.js';
import { makeChapter, writeBody } from '../src/chapters/chapter-model.js';

const root = fileURLToPath(new URL('./artifacts/', import.meta.url));
mkdirSync(root, { recursive: true });
const database = () => join(mkdtempSync(join(root, 'change-log-')), 'writing.sqlite');
const minimalBook = (chapter) => ({ id: 'change-book', title: '潮门', genre: '', intro: '', guide: '', entries: [], relations: [], chapters: [chapter], threads: [] });

async function formalBook(count) {
  const formal = formalProject({ title: '潮门', genre: '悬疑', premise: '选择与代价' }, 'formal' + count);
  const p = formal.production;
  const candidate = p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(formal) };
  let batch;
  while ((batch = nextFormalBatch(formal))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(formal, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    candidate[batch.kind] = batch.kind === 'outlines' ? [...(candidate.outlines ?? []), ...result] : result;
  }
  candidate.status = 'review';
  releaseFormalPlan(formal, JSON.stringify(candidate));
  return formal;
}

test('采纳与撤回落库；作者手改、回退正式正文不记账；旧作者记录不再读出', async () => {
  const path = database();
  const store = openStore(path);
  try {
    const { adoptFormal, stageFormalDraft, rollbackFormal } = await import('../src/project/formal-writing.js');
    const formal = await formalBook(60);
    const projectId = formal.id;
    const snapshot = JSON.stringify({ projects: [{ id: projectId, title: '潮门' }], projectId });
    const chapter = formal.chapters[0];
    chapter.pendingDraft = stageFormalDraft(formal, chapter, { id: 'batch-1', planVersion: 1, parts: [] }, '作者可核对的证据。'.repeat(60), []);
    adoptFormal(formal, [chapter], JSON.stringify([chapter.pendingDraft]));
    const queued = takeChanges();
    assert.equal(queued.length, 1);
    assert.equal(queued[0].source, 'ai');
    assert.equal(queued[0].op, 'adopt');
    assert.equal(queued[0].batchId, 'batch-1');
    assert.equal(queued[0].after, chapter.body);
    assert.equal(store.putSnapshot(snapshot, 0, queued), 1);
    let rows = store.listChanges(projectId, chapter.id, 20);
    assert.equal(rows.length, 1);

    // 撤回：正文回到该条改前值，版本 +1，原记录标成被谁撤回，日志多一条
    const versionAfterAdopt = chapter.version;
    const check = revertCheck(chapter, rows);
    assert.equal(check.status, 'ok');
    revertBody(projectId, chapter, check.target);
    assert.equal(chapter.body, rows[0].before);
    assert.equal(chapter.version, versionAfterAdopt + 1);
    assert.equal(store.putSnapshot(snapshot, 1, takeChanges()), 2);
    rows = store.listChanges(projectId, chapter.id, 20);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].op, 'revert');
    assert.equal(rows[1].revertedBy, rows[0].id);
    assert.equal(rows[1].op, 'adopt');
    assert.equal(revertCheck(chapter, rows).status, 'reverted');

    // 回退正式正文：正文写回快照，账本不新增
    writeBody(chapter, '作者自己接着写的一段');
    rollbackFormal(formal, chapter, chapter.adoption.snapshotId);
    assert.equal(takeChanges().length, 0, '回退正式正文不产生记录');
    const afterRollback = store.putSnapshot(snapshot, 2, []);
    assert.equal(store.listChanges(projectId, chapter.id, 20).length, 2);

    // 作者手改：直接写正文，不经过账本
    const free = makeChapter('手改');
    writeBody(free, '起');
    for (const text of ['一段', '一段二段', '一段二段三段']) writeBody(free, text);
    assert.equal(takeChanges().length, 0);
    const afterHandEdit = store.putSnapshot(snapshot, afterRollback, []);
    assert.equal(store.listChanges(projectId, free.id, 20).length, 0);

    // 旧账里的作者记录留在表里，但不再读出来
    const legacy = { id: 'legacy-author', projectId, chapterId: free.id, at: new Date().toISOString(), source: 'author', op: 'save-manuscript',
      targetKind: 'chapter.body', targetId: free.id, field: 'body', before: '起', after: '旧记录',
      beforeHash: fingerprint('起'), afterHash: fingerprint('旧记录'), chapterVersion: 1, label: '作者手改正文' };
    store.putSnapshot(snapshot, afterHandEdit, [legacy]);
    assert.equal(store.listChanges(projectId, free.id, 20).length, 0);

    // 保存冲突时整批记录一并回滚，不留半条
    assert.ok(recordBodyWrite(projectId, free, 'AI 写的新正文', { op: 'adopt', batchId: 'conflict' }));
    assert.throws(() => store.putSnapshot(snapshot, 99, takeChanges()), /保存冲突/);
    assert.equal(store.listChanges(projectId, free.id, 20).length, 0);
  } finally { store.close(); }
});

test('作者改过正文后撤回 AI 改动不覆盖手改；已定稿章拒绝', () => {
  const chapter = makeChapter('第 1 章');
  writeBody(chapter, '甲');
  const adopt = { seq: 1, id: 'a', op: 'adopt', field: 'body', before: '', after: '甲', afterHash: fingerprint('甲'), revertedBy: '' };
  assert.equal(revertCheck(chapter, [adopt]).status, 'ok');

  // 作者接着改正文：账本里没有这条，只能靠正文与改后值对不上发现
  writeBody(chapter, '甲，作者又添一句');
  assert.equal(revertCheck(chapter, [adopt]).status, 'stale');
  assert.equal(revertBody('book', chapter, adopt), null);
  assert.equal(chapter.body, '甲，作者又添一句', '手改没有被覆盖');

  assert.equal(revertCheck(chapter, [{ ...adopt, revertedBy: 'r1' }]).status, 'reverted');
  assert.equal(revertCheck(makeChapter('空账'), []).status, 'none');
  chapter.state = '已完成';
  assert.equal(revertCheck(chapter, [adopt]).status, 'protected');
});

test('备份带改动记录：导出一致，导入改归属', () => {
  const chapter = makeChapter('第 1 章');
  writeBody(chapter, '甲');
  recordBodyWrite('change-book', chapter, '乙', { op: 'adopt', batchId: 'b1' });
  const changes = takeChanges();
  const book = minimalBook(chapter);
  const backup = parseBackup(exportText(book, 'json', changes));
  assert.equal(backup.changes.length, 1);
  assert.equal(backup.changes[0].after, '乙');
  assert.equal(exportText(book, 'txt', changes).includes('changes'), false);

  const copied = mergeBackup({ projects: [minimalBook(makeChapter('旧'))], projectId: 'change-book', chapterId: '' }, backup);
  assert.equal(copied.added, 1);
  assert.equal(copied.changes[0].projectId, copied.db.projects[1].id);

  const added = mergeBackup({ projects: [], projectId: '', chapterId: '' }, backup);
  assert.equal(added.changes[0].projectId, 'change-book');
  // 导入后条数与导出前一致
  const store = openStore(database());
  try {
    store.putSnapshot(JSON.stringify({ projects: [book], projectId: book.id }), 0, added.changes);
    assert.equal(store.listChanges(book.id, '', 20).length, changes.length);
  } finally { store.close(); }
  assert.equal(parseBackup(JSON.stringify({ projects: [minimalBook(makeChapter('无改动'))], projectId: 'change-book' })).changes, undefined);
});

// 「重写整章」的正文写入发生在采纳那一刻：重写前的整章既进账本，也留在版本历史里可取回。
test('重写整章后采纳：账本记一条，重写前的原稿仍可取回', async () => {
  const store = openStore(database());
  try {
    const { adoptFormal, stageFormalDraft } = await import('../src/project/formal-writing.js');
    const formal = await formalBook(60);
    const chapter = formal.chapters[0];
    const original = '重写前的手稿：她合上门，没有回头。';
    chapter.body = original;
    const snapshot = JSON.stringify({ projects: [{ id: formal.id, title: '潮门' }], projectId: formal.id });
    chapter.pendingDraft = stageFormalDraft(formal, chapter, { id: 'batch-rewrite', planVersion: 1, parts: [], rewrite: true }, '作者可核对的证据。'.repeat(60), []);
    adoptFormal(formal, [chapter], JSON.stringify([chapter.pendingDraft]));
    const [row] = takeChanges();
    assert.equal(row.op, 'adopt');
    assert.equal(row.label, '采纳正式全文');
    assert.equal(row.before, original);
    assert.equal(row.after, chapter.body);
    assert.equal(chapter.history[0].label, '采纳正式全文前');
    assert.equal(chapter.history[0].body, original, '重写前的原稿快照仍可取回');
    assert.equal(store.putSnapshot(snapshot, 0, [row]), 1);
    assert.equal(store.listChanges(formal.id, chapter.id, 20)[0].before, original);
  } finally { store.close(); }
});

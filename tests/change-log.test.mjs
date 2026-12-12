import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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

test('采纳一条、手改三条、撤回一条：记录随快照同事务落库', async () => {
  const path = database();
  const store = openStore(path);
  try {
    const { adoptFormal, stageFormalDraft } = await import('../src/project/formal-writing.js');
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

    // 手改三次（三个时段）→ 三条来源为作者的记录；同一时段连续输入只续写一条
    const free = makeChapter('手改');
    free.body = '起';
    for (const [index, text] of ['一段', '一段二段', '一段二段三段'].entries()) {
      recordBodyWrite(projectId, free, text, { op: 'save-manuscript', source: 'author', batchId: 'burst-' + index, label: '作者手改正文' });
    }
    const handEdits = takeChanges();
    assert.equal(handEdits.length, 3);
    assert.ok(handEdits.every((row) => row.source === 'author'));
    const burst = makeChapter('连打');
    burst.body = '起';
    for (const text of ['起一', '起一二', '起一二三']) recordBodyWrite(projectId, burst, text, { op: 'save-manuscript', source: 'author', batchId: 'burst-same' });
    store.putSnapshot(snapshot, 2, takeChanges());
    const saved = store.listChanges(projectId, burst.id, 20);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].before, '起');
    assert.equal(saved[0].after, '起一二三');

    // 保存冲突时整批记录一并回滚，不留半条
    assert.throws(() => store.putSnapshot(snapshot, 99, handEdits), /保存冲突/);
    assert.equal(store.listChanges(projectId, free.id, 20).length, 0);
  } finally { store.close(); }
});

test('有后继改动默认不撤；已定稿章拒绝', () => {
  const chapter = makeChapter('第 1 章');
  writeBody(chapter, '乙');
  const adopt = { seq: 1, id: 'a', source: 'ai', op: 'adopt', field: 'body', before: '', after: '甲', afterHash: fingerprint('甲'), revertedBy: '' };
  const edit = { seq: 2, id: 'b', source: 'author', op: 'save-manuscript', field: 'body', before: '甲', after: '乙', revertedBy: '' };
  const state = revertCheck(chapter, [edit, adopt]);
  assert.equal(state.status, 'successors');
  assert.equal(state.successors.length, 1);
  assert.equal(state.current, false, '正文已不是这次改动的结果');
  assert.equal(revertBody('book', chapter, adopt), null, '当前值不等于该条改后值时一次也不写');

  // 正文仍等于该条改后值时，界面只给「只撤回这一次」
  const same = makeChapter('第 2 章');
  writeBody(same, '甲');
  const only = revertCheck(same, [edit, adopt]);
  assert.equal(only.status, 'successors');
  assert.equal(only.current, true);

  chapter.state = '已完成';
  assert.equal(revertCheck(chapter, [adopt]).status, 'protected');
});

test('备份带改动记录：导出一致，导入改归属', () => {
  const chapter = makeChapter('第 1 章');
  writeBody(chapter, '甲');
  recordBodyWrite('change-book', chapter, '乙', { op: 'save-manuscript', source: 'author', batchId: 'b1' });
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

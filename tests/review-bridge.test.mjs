import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../src/project/example-project.js';
import { writeBody } from '../src/chapters/chapter-model.js';
import { splitParagraphs } from '../src/review/core/text.mjs';
import { fingerprint } from '../src/review/core/ids.mjs';
import { PROVIDERS, listProviders } from '../src/review/core/provider.mjs';
import {
  openReview, runReviewOp, pendingProposals, reviewOf, revisionIdFor, DEFAULT_PROVIDER, PARAGRAPH_SEPARATOR
} from '../src/review/bridge.mjs';

function workspace() {
  const project = structuredClone(seed.projects[0]);
  return { projects: [project], projectId: project.id, chapterId: project.chapters[0].id };
}

function chapter(db, id = db.chapterId) {
  return db.projects[0].chapters.find((item) => item.id === id);
}

async function useFake(db) {
  await runReviewOp(db, db.chapterId, 'setProvider', { providerId: 'fake' });
}

async function annotate(db, draft) {
  const created = await runReviewOp(db, db.chapterId, 'createAnnotation', { note: '测试批注', ...draft });
  return created.data.annotationId;
}

test('进入审阅时派生段落，id 稳定并持久化到章节上', () => {
  const db = workspace();
  const view = openReview(db, db.chapterId);
  const expected = splitParagraphs(chapter(db).body);
  assert.equal(view.chapter.paragraphs.length, expected.length);
  assert.deepEqual(view.chapter.paragraphs.map((p) => p.text), expected);
  assert.equal(new Set(view.chapter.paragraphs.map((p) => p.id)).size, expected.length);
  const ids = view.chapter.paragraphs.map((p) => p.id);
  assert.deepEqual(chapter(db).paragraphs.map((p) => p.id), ids);
  assert.equal(chapter(db).paragraphsBodyHash, fingerprint(chapter(db).body));
  const again = openReview(db, db.chapterId);
  assert.deepEqual(again.chapter.paragraphs.map((p) => p.id), ids);
});

test('建批注与生成提案不改正文、不改版本', async () => {
  const db = workspace();
  await useFake(db);
  const before = { body: chapter(db).body, version: chapter(db).version, state: chapter(db).state };
  const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
  const annotationId = await annotate(db, { type: 'style', startParaId: target, endParaId: target, note: '太像 AI 写的' });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  assert.equal(generated.data.blocked, false);
  assert.deepEqual({ body: chapter(db).body, version: chapter(db).version, state: chapter(db).state }, before);
  const proposal = generated.view.proposals.find((p) => p.id === generated.data.proposalId);
  assert.equal(proposal.changes.length, 1);
  assert.equal(proposal.changes[0].kind, 'primary');
  assert.notEqual(proposal.changes[0].after, proposal.changes[0].before);
});

test('接受即写入：正文、版本、章节状态与段落结构一起更新', async () => {
  const db = workspace();
  await useFake(db);
  const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
  const annotationId = await annotate(db, { type: 'style', startParaId: target, endParaId: target });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const proposal = reviewOf(db.projects[0]).proposals.find((p) => p.id === generated.data.proposalId);
  const change = proposal.changes[0];
  const versionBefore = chapter(db).version;

  await runReviewOp(db, db.chapterId, 'acceptChange', { proposalId: proposal.id, changeId: change.id });

  assert.equal(chapter(db).paragraphs.find((p) => p.id === target).text, change.after);
  assert.equal(chapter(db).body, chapter(db).paragraphs.map((p) => p.text).join(PARAGRAPH_SEPARATOR));
  assert.equal(chapter(db).version, versionBefore + 1);
  assert.equal(chapter(db).state, '写作中');
  assert.equal(chapter(db).paragraphsBodyHash, fingerprint(chapter(db).body));
  const revision = reviewOf(db.projects[0]).revisions.at(-1);
  assert.equal(revision.kind, 'accept');
  assert.equal(revision.annotationId, annotationId);
  assert.equal(revision.before, change.before);
  assert.equal(revision.after, change.after);
  assert.equal(pendingProposals(db, db.chapterId).proposals.length, 0);

  await runReviewOp(db, db.chapterId, 'undoRevision', { revisionId: revision.id });
  assert.equal(chapter(db).paragraphs.find((p) => p.id === target).text, change.before);
  assert.equal(chapter(db).body, chapter(db).paragraphs.map((p) => p.text).join(PARAGRAPH_SEPARATOR));
});

test('拒绝不动正文，理由进入下一次修订的输入', async () => {
  const db = workspace();
  await useFake(db);
  const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
  const annotationId = await annotate(db, { type: 'emotion', startParaId: target, endParaId: target });
  const first = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const proposal = reviewOf(db.projects[0]).proposals.find((p) => p.id === first.data.proposalId);
  const body = chapter(db).body;

  await runReviewOp(db, db.chapterId, 'rejectChange', { proposalId: proposal.id, changeId: proposal.changes[0].id, reason: '动作太夸张' });
  assert.equal(chapter(db).body, body);

  const second = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const next = reviewOf(db.projects[0]).proposals.find((p) => p.id === second.data.proposalId);
  assert.equal(next.input.history[0].changes[0].rejectReason, '动作太夸张');
  assert.equal(chapter(db).body, body);
});

test('纸间侧注入的补充输入：契约、角色状态卡、场景简报', async () => {
  const db = workspace();
  await useFake(db);
  chapter(db).povId = 'lin';
  const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
  const annotationId = await annotate(db, { type: 'character', startParaId: target, endParaId: target, characterId: '林岚' });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const proposal = reviewOf(db.projects[0]).proposals.find((p) => p.id === generated.data.proposalId);
  assert.equal(proposal.input.chapterContract.beat, chapter(db).beat);
  assert.equal(proposal.input.chapterContract.pov, '林岚');
  assert.equal(proposal.input.characterCards.length, 1);
  assert.equal(proposal.input.characterCards[0].name, '林岚');
  assert.ok(proposal.input.characterCards[0].profile.length > 0);
  assert.ok(Array.isArray(proposal.input.sceneBrief.characters));
});

test('写作阶段的自由编辑让批注 stale、旧提案作废；重新定位后恢复', async () => {
  const db = workspace();
  await useFake(db);
  const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
  const annotationId = await annotate(db, { type: 'style', startParaId: target, endParaId: target });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const proposalId = generated.data.proposalId;
  const original = chapter(db).paragraphs.find((p) => p.id === target).text;

  // 写作阶段的自由编辑：改掉被批注的那一段
  writeBody(chapter(db), chapter(db).body.replace(original, original + '她没有回头。'));

  const view = openReview(db, db.chapterId);
  const annotation = view.annotations.find((a) => a.id === annotationId);
  assert.equal(annotation.status, 'stale');
  assert.match(annotation.staleReason, /指纹不匹配/);
  assert.equal(view.proposals.find((p) => p.id === proposalId).invalidated, true);
  assert.equal(pendingProposals(db, db.chapterId).proposals.length, 0);
  assert.equal(pendingProposals(db, db.chapterId).paragraphsCurrent, true);

  const relocated = await runReviewOp(db, db.chapterId, 'relocateAnnotation', { annotationId, startParaId: target, endParaId: target });
  assert.equal(relocated.view.annotations.find((a) => a.id === annotationId).status, 'open');
});

test('插入、删除与改写段落时的 id 与失效原因', async () => {
  const db = workspace();
  await useFake(db);
  const first = openReview(db, db.chapterId);
  const ids = first.chapter.paragraphs.map((p) => p.id);
  const texts = first.chapter.paragraphs.map((p) => p.text);
  const onSecond = await annotate(db, { type: 'pace', startParaId: ids[1], endParaId: ids[1] });
  const onLast = await annotate(db, { type: 'pace', startParaId: ids.at(-1), endParaId: ids.at(-1) });

  // 开头插入一段、中间改写一段、末尾删掉一段
  const rewritten = texts[1] + '她没有回头。';
  const body = ['新插入的一段。', texts[0], rewritten, ...texts.slice(2, -1)].join(PARAGRAPH_SEPARATOR);
  writeBody(chapter(db), body);

  const view = openReview(db, db.chapterId);
  assert.equal(view.chapter.paragraphs.length, texts.length);
  assert.equal(view.chapter.paragraphs[0].text, '新插入的一段。');
  assert.notEqual(view.chapter.paragraphs[0].id, ids[0]);
  assert.equal(view.chapter.paragraphs[1].id, ids[0], '没变的段落沿用原 id');
  assert.equal(view.chapter.paragraphs[2].id, ids[1], '被改写的段落沿用原 id');
  assert.equal(view.chapter.paragraphs.at(-1).id, ids.at(-2), '删除一段后，后面没变的段落仍对应原 id');
  const second = view.annotations.find((a) => a.id === onSecond);
  const last = view.annotations.find((a) => a.id === onLast);
  assert.equal(second.status, 'stale');
  assert.match(second.staleReason, /指纹不匹配/);
  assert.equal(last.status, 'stale');
  assert.match(last.staleReason, /锚定段落已不存在/);
});

test('已通过审阅的章节也能修订，接受后回到写作中', async () => {
  const db = workspace();
  await useFake(db);
  chapter(db).state = '已完成';
  const target = openReview(db, db.chapterId).chapter.paragraphs[0].id;
  const annotationId = await annotate(db, { type: 'pace', startParaId: target, endParaId: target });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const proposal = reviewOf(db.projects[0]).proposals.find((p) => p.id === generated.data.proposalId);
  await runReviewOp(db, db.chapterId, 'acceptChange', { proposalId: proposal.id, changeId: proposal.changes[0].id });
  assert.equal(chapter(db).state, '写作中');
});

test('默认走纸间真实线路；假实现要显式切换', async () => {
  const db = workspace();
  assert.equal(reviewOf(db.projects[0]).settings.provider, DEFAULT_PROVIDER);
  assert.equal(DEFAULT_PROVIDER, 'zhijian');
  assert.ok(PROVIDERS.zhijian);
  assert.equal(PROVIDERS.zhijian.available, true);
  assert.equal(listProviders().filter((p) => p.available).length, 2);
  await useFake(db);
  assert.equal(reviewOf(db.projects[0]).settings.provider, 'fake');
  assert.equal(openReview(db, db.chapterId).settings.provider, 'fake');
});

test('continuity 批注可以引用另一章的段落', async () => {
  const db = workspace();
  await useFake(db);
  const other = chapter(db, 'deadletter');
  writeBody(other, '旧邮局的值班人拒绝让她查看登记簿。');
  const view = openReview(db, db.chapterId);
  const otherPara = view.otherChapters.find((c) => c.id === 'deadletter').paragraphs[0];
  const target = view.chapter.paragraphs[0].id;
  const annotationId = await annotate(db, {
    type: 'continuity',
    startParaId: target,
    endParaId: target,
    reference: { chapterId: 'deadletter', paraId: otherPara.id }
  });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const proposal = reviewOf(db.projects[0]).proposals.find((p) => p.id === generated.data.proposalId);
  assert.equal(proposal.input.referencedExcerpt.text, other.body);
  assert.match(proposal.changes[0].reason, /旧邮局/);
});

test('没有入口的引擎操作不开放', async () => {
  const db = workspace();
  await assert.rejects(() => runReviewOp(db, db.chapterId, 'importChapter', { title: 'x', text: 'y' }), /未知的审阅操作/);
  await assert.rejects(() => runReviewOp(db, db.chapterId, 'createSnapshot', {}), /未知的审阅操作/);
});

test('可撤销记录查询', async () => {
  const db = workspace();
  await useFake(db);
  const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
  const annotationId = await annotate(db, { type: 'style', startParaId: target, endParaId: target });
  const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId });
  const proposal = reviewOf(db.projects[0]).proposals.find((p) => p.id === generated.data.proposalId);
  assert.equal(revisionIdFor(reviewOf(db.projects[0]), proposal.id, proposal.changes[0].id), null);
  await runReviewOp(db, db.chapterId, 'rejectChange', { proposalId: proposal.id, changeId: proposal.changes[0].id });
  const revisionId = revisionIdFor(reviewOf(db.projects[0]), proposal.id, proposal.changes[0].id);
  assert.ok(revisionId);
  await runReviewOp(db, db.chapterId, 'undoRevision', { revisionId });
  assert.equal(revisionIdFor(reviewOf(db.projects[0]), proposal.id, proposal.changes[0].id), null);
});

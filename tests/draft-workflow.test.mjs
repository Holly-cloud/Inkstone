import test from 'node:test';
import assert from 'node:assert/strict';
import { applyGeneratedDraft, draftIsCurrent, draftProblem, stageDraft } from '../src/manuscript/draft-workflow.js';

const legacyContext = '{"book":"作品","genre":"悬疑","intro":"简介","guide":"指导","chapter":2,"title":"本章","goal":100,"beat":"章纲","note":"","references":[],"threads":[],"previous":{"title":"前章","beat":"前纲","ending":"前文"},"bodyEnding":"原稿"}';
const currentContext = '{"book":"作品","genre":"悬疑","intro":"简介","guide":"指导","chapter":2,"title":"本章","goal":100,"beat":"章纲","note":"","references":[],"threads":[],"previous":{"title":"前章","beat":"前纲"},"bodyEnding":"原稿","sceneBrief":{"characters":[],"relations":[],"facts":[]}}';

function fixture() {
  const existing = { id: 'history-1', body: '早期稿', label: '作者快照', at: '2026-01-01T00:00:00.000Z' };
  const chapter = { id: 'current', title: '本章', goal: 100, beat: '章纲', body: '原稿', version: 7, referenceIds: [], history: [existing], state: '写作中' };
  const previous = { id: 'previous', title: '前章', beat: '前纲', body: '前文', state: '写作中' };
  const project = { id: 'demo', title: '作品', genre: '悬疑', intro: '简介', guide: '指导', chapters: [previous, chapter], entries: [], threads: [], relations: [] };
  const proposal = { kind: 'draft', projectId: project.id, chapterId: chapter.id, revision: 7, after: '续写继续。', body: '原稿\n\n续写继续。' };
  return { project, chapter, previous, proposal, existing };
}

for (const [version, fields] of [['旧版', { context: legacyContext }], ['新版', { contextVersion: 2, context: currentContext }]]) {
  test(version + '草稿生成完成后自动应用一次，保留此前正文与历史且不再产生待审稿', () => {
    const { project, chapter, proposal, existing } = fixture();
    if (fields.contextVersion === 2) assert.deepEqual(stageDraft(project, chapter, proposal.after), { ...proposal, ...fields });
    const staged = { ...proposal, ...fields };
    const restored = JSON.parse(JSON.stringify(project));
    const current = restored.chapters[1];
    assert.equal(draftIsCurrent(restored, current, staged), true);
    assert.equal(draftProblem(restored, current, staged), '');
    assert.equal(applyGeneratedDraft(restored, current, staged), true);
    assert.equal(current.state, '已完成');
    assert.equal(current.body, proposal.body);
    assert.equal(current.version, 8);
    assert.equal(Object.hasOwn(current, 'pendingDraft'), false);
    assert.equal(current.history[0].body, '原稿');
    assert.equal(current.history[0].label, 'AI 写入前');
    assert.deepEqual(current.history.slice(1), [existing]);
    assert.equal(draftIsCurrent(restored, current, staged), false, '应用后原草稿不再是当前依据');
  });

  test(version + '草稿依据变化后拒绝自动应用，不改正文、版本或快照', () => {
    const { project, chapter, previous, proposal } = fixture();
    const staged = { ...proposal, ...fields };
    if (fields.contextVersion === 2) project.chapters.reverse();
    else previous.body = '改过的前文';
    const before = structuredClone(project);
    assert.equal(draftIsCurrent(project, chapter, staged), false);
    assert.throws(() => applyGeneratedDraft(project, chapter, staged), /依据已变化|未写入正文/u);
    assert.deepEqual(project, before);
  });
}

test('多次连续自动应用都保留最近一版旧稿，旧稿不会被覆盖丢失', () => {
  const { project, chapter } = fixture();
  const first = stageDraft(project, chapter, '第一段续写。');
  applyGeneratedDraft(project, chapter, first);
  assert.equal(chapter.body, '原稿\n\n第一段续写。');
  assert.equal(chapter.history[0].body, '原稿');
  const second = stageDraft(project, chapter, '第二段续写。');
  applyGeneratedDraft(project, chapter, second);
  assert.equal(chapter.body, '原稿\n\n第一段续写。\n\n第二段续写。');
  assert.equal(chapter.history[0].body, '原稿\n\n第一段续写。', '最近一版旧稿保留在版本历史最前');
  assert.equal(chapter.history[1].body, '原稿');
  assert.equal(chapter.version, 9);
});

test('整章重写自动应用替换正文并把旧正文存入历史与旧稿', () => {
  const { project, chapter } = fixture();
  chapter.state = '已完成';
  const proposal = stageDraft(project, chapter, '整章重写后的正文。', 2, { rewrite: true });
  applyGeneratedDraft(project, chapter, proposal);
  assert.equal(chapter.body, '整章重写后的正文。');
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.history[0].body, '原稿');
  assert.equal(chapter.history[0].label, 'AI 重写前');
});

test('生成后的基础校验不通过按本次失败处理，保留旧正文且不产生待审稿', () => {
  const { project, chapter } = fixture();
  const before = structuredClone(chapter);
  const bad = stageDraft(project, chapter, '');
  assert.match(draftProblem(project, chapter, bad), /为空|自动校验/u);
  assert.throws(() => applyGeneratedDraft(project, chapter, bad), /为空|自动校验/u);
  assert.equal(chapter.body, before.body);
  assert.equal(chapter.state, before.state);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
});

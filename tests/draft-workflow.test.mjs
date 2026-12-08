import test from 'node:test';
import assert from 'node:assert/strict';
import { approveChapter, draftIsCurrent, stageDraft } from '../src/manuscript/draft-workflow.js';

const legacyContext = '{"book":"作品","genre":"悬疑","intro":"简介","guide":"指导","chapter":2,"title":"本章","goal":100,"beat":"章纲","note":"","references":[],"threads":[],"previous":{"title":"前章","beat":"前纲","ending":"前文"},"bodyEnding":"原稿"}';
const currentContext = '{"book":"作品","genre":"悬疑","intro":"简介","guide":"指导","chapter":2,"title":"本章","goal":100,"beat":"章纲","note":"","references":[],"threads":[],"previous":{"title":"前章","beat":"前纲"},"bodyEnding":"原稿","sceneBrief":{"characters":[],"relations":[],"facts":[]}}';

function fixture() {
  const existing = { id: 'history-1', body: '早期稿', label: '作者快照', at: '2026-01-01T00:00:00.000Z' };
  const chapter = { id: 'current', title: '本章', goal: 100, beat: '章纲', body: '原稿', version: 7, referenceIds: [], history: [existing], state: '写作中' };
  const previous = { id: 'previous', title: '前章', beat: '前纲', body: '前文', state: '写作中' };
  const project = { id: 'demo', title: '作品', genre: '悬疑', intro: '简介', guide: '指导', chapters: [previous, chapter], entries: [], threads: [], relations: [] };
  const proposal = { kind: 'draft', projectId: project.id, chapterId: chapter.id, revision: 7, after: '续写', body: '原稿\n\n续写' };
  return { project, chapter, previous, proposal, existing };
}

for (const [version, fields] of [['旧版', { context: legacyContext }], ['新版', { contextVersion: 2, context: currentContext }]]) {
  test(version + '持久化待审稿可采纳一次，保留此前正文与历史', () => {
    const { project, chapter, proposal, existing } = fixture();
    if (fields.contextVersion === 2) assert.deepEqual(stageDraft(project, chapter, proposal.after), { ...proposal, ...fields });
    chapter.pendingDraft = { ...proposal, ...fields };
    const restored = JSON.parse(JSON.stringify(project));
    const current = restored.chapters[1];
    assert.equal(draftIsCurrent(restored, current, current.pendingDraft), true);
    assert.equal(approveChapter(restored, current), true);
    assert.equal(current.state, '已完成');
    assert.equal(current.body, proposal.body);
    assert.equal(current.version, 8);
    assert.equal(Object.hasOwn(current, 'pendingDraft'), false);
    assert.equal(current.history[0].body, '原稿');
    assert.equal(current.history[0].label, '采纳 AI 稿件前');
    assert.deepEqual(current.history.slice(1), [existing]);
    const accepted = structuredClone(current);
    assert.equal(approveChapter(restored, current), true);
    assert.deepEqual(current, accepted);
    assert.equal(draftIsCurrent(restored, current, { ...proposal, ...fields }), false);
  });

  test(version + '待审稿依据变化后拒绝采纳，不改正文、版本或快照', () => {
    const { project, chapter, previous, proposal } = fixture();
    chapter.pendingDraft = { ...proposal, ...fields };
    if (fields.contextVersion === 2) project.chapters.reverse();
    else previous.body = '改过的前文';
    const before = structuredClone(project);
    assert.equal(draftIsCurrent(project, chapter, chapter.pendingDraft), false);
    assert.equal(approveChapter(project, chapter), false);
    assert.deepEqual(project, before);
  });
}

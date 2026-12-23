import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../src/project/example-project.js';
import { stages, workflowStages, chapterNumber, chapterLabel, chapterStatus, chapterMatches, makeChapter, writeBody, saveVersion } from '../src/chapters/chapter-model.js';
import { threadStages, entryGroups, stageMove, stageBatch, stageBatchProblem, stageBootstrap, canBootstrap, applyPlanProposal, payoffConflict, assistantSnapshot } from '../src/project/project-model.js';
import { stageDraft, draftIsCurrent, draftProblem, draftContext, applyGeneratedDraft } from '../src/manuscript/draft-workflow.js';
import { protectedSecrets, activePosition } from '../src/foreshadowing/thread-context.js';

function book() {
  return structuredClone(seed.projects[0]);
}

function chapterOf(project, id) {
  return project.chapters.find((item) => item.id === id);
}

test('阶段常量与章节编号、标签、状态', () => {
  assert.deepEqual(stages, ['已规划', '写作中', '已完成']);
  assert.deepEqual(workflowStages, ['已规划', '写作中', '已完成']);
  assert.deepEqual(threadStages, ['待埋设', '已埋设', '已回收']);
  assert.deepEqual(entryGroups, ['人物', '世界观', '组织', '关系']);
  const project = book();
  assert.equal(chapterNumber(project, 'arrive'), 1);
  assert.equal(chapterNumber(project, 'nope'), 0);
  assert.equal(chapterLabel(project, 'map'), '第 3 章 · 地图上的空白');
  assert.equal(chapterLabel(project, 'nope'), '未指定');
  assert.equal(chapterStatus(chapterOf(project, 'arrive')), '写作中');
  assert.equal(chapterStatus(chapterOf(project, 'deadletter')), '已规划');
  const pending = chapterOf(project, 'arrive');
  pending.pendingDraft = { kind: 'draft' };
  assert.equal(chapterStatus(pending), '写作中', '不再出现待审阅状态');
});

test('章节目录搜索：章号或章名', () => {
  const project = book();
  const chapters = project.chapters;
  assert.equal(chapterMatches(chapters[1], 1, ''), true);
  assert.equal(chapterMatches(chapters[1], 1, '2'), true);
  assert.equal(chapterMatches(chapters[1], 1, '第 2 章'), true);
  assert.equal(chapterMatches(chapters[1], 1, '3'), false);
  assert.equal(chapterMatches(chapters[2], 2, '地图'), true);
  assert.equal(chapterMatches(chapters[2], 2, '无人'), false);
});

test('writeBody：版本、状态与可选快照', () => {
  const project = book();
  const chapter = chapterOf(project, 'deadletter');
  assert.equal(chapter.version, 0);
  writeBody(chapter, '新的正文。', '手动快照');
  assert.equal(chapter.version, 1);
  assert.equal(chapter.state, '写作中');
  assert.equal(chapter.history.length, 1);
  assert.equal(chapter.history[0].label, '手动快照');
  writeBody(chapter, '新的正文。');
  assert.equal(chapter.version, 1, '正文没变时不递增版本');
  writeBody(chapter, '   ');
  assert.equal(chapter.state, '已规划');
});

test('saveVersion 最多保留 30 条', () => {
  const chapter = makeChapter('测试');
  for (let index = 0; index < 35; index++) saveVersion(chapter, '快照 ' + index);
  assert.equal(chapter.history.length, 30);
  assert.equal(chapter.history[0].label, '快照 34');
});

test('生成稿件：依据未变且没有泄漏真相时才有效', () => {
  const project = book();
  const chapter = chapterOf(project, 'arrive');
  const proposal = stageDraft(project, chapter, '石阶上有一道还没干的水痕。');
  assert.equal(proposal.kind, 'draft');
  assert.equal(proposal.body, chapter.body + '\n\n' + proposal.after);
  assert.equal(draftIsCurrent(project, chapter, proposal), true);
  assert.equal(draftProblem(project, chapter, proposal), '');
  assert.equal(applyGeneratedDraft(project, chapter, proposal), true);
  assert.equal(chapter.state, '已完成');
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);

  const leaked = stageDraft(project, chapter, protectedSecrets(project, chapter)[0]);
  assert.equal(draftIsCurrent(project, chapter, leaked), false, '含未揭晓真相的稿件无效');

  const stale = stageDraft(project, chapter, '第二份。');
  writeBody(chapter, chapter.body + '她又看了一眼。');
  assert.equal(draftIsCurrent(project, chapter, stale), false, '正文变了之后旧稿失效');
  assert.throws(() => applyGeneratedDraft(project, chapter, stale), /依据已变化|未写入正文/u);
});

test('自动应用：生成完成直接写入正文并把章节标为已完成，旧稿进版本历史', () => {
  const project = book();
  const chapter = chapterOf(project, 'arrive');
  const before = chapter.body;
  applyGeneratedDraft(project, chapter, stageDraft(project, chapter, '石阶上有一道还没干的水痕。'));
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
  assert.equal(chapter.state, '已完成');
  assert.ok(chapter.body.endsWith('石阶上有一道还没干的水痕。'));
  assert.equal(chapter.history[0].body, before);
  assert.equal(chapter.history[0].label, 'AI 写入前');
  const empty = chapterOf(project, 'deadletter');
  assert.throws(() => applyGeneratedDraft(project, empty, stageDraft(project, empty, '')), /为空|未写入正文/u);
});

test('protectedSecrets 与 activePosition：回收之前不揭晓', () => {
  const project = book();
  const secrets = (id) => protectedSecrets(project, chapterOf(project, id));
  assert.equal(secrets('arrive').length, 2);
  assert.equal(secrets('map').length, 1, '本章回收的伏笔不再受保护');
  assert.equal(secrets('tide').length, 0);
  const bridge = project.threads.find((item) => item.id === 'bridge');
  assert.equal(activePosition(project, bridge, 'arrive'), '埋设 · 不揭晓');
  assert.equal(activePosition(project, bridge, 'deadletter'), '未到回收 · 不揭晓');
  assert.equal(activePosition(project, bridge, 'map'), '本章回收');
  assert.equal(activePosition(project, bridge, 'tide'), null);
});

test('伏笔回收调整与冲突提示', () => {
  const project = book();
  const thread = project.threads.find((item) => item.id === 'bridge');
  assert.equal(stageMove(project, thread, ''), null);
  assert.equal(stageMove(project, thread, 'map'), null, '回收章没变');
  const move = stageMove(project, thread, 'deadletter');
  assert.deepEqual({ kind: move.kind, before: move.before, after: move.after }, { kind: 'thread', before: 'map', after: 'deadletter' });
  assert.equal(payoffConflict(project, thread), false);
  thread.actualId = 'deadletter';
  assert.equal(payoffConflict(project, thread), true, '实际回收早于计划');

  const midBook = { id: 'x', title: '中途埋设', clue: '', secret: '', status: '待埋设', setupId: 'deadletter', payoffId: 'tide', actualId: '' };
  assert.equal(stageMove(project, midBook, 'arrive'), null, '回收不能早于埋设');
  assert.equal(stageMove(project, midBook, 'deadletter').after, 'deadletter', '回收章等于埋设章是允许的');
});

test('stageBatch：简介、指导、章纲、伏笔回收；快照不一致时不应用', () => {
  const project = book();
  const batch = stageBatch(project, [
    { action: 'intro', text: '新的简介' },
    { action: 'guide', text: '新的指导' },
    { action: 'outline', chapterId: 'arrive', text: '新的章纲' },
    { action: 'payoff', threadId: 'bridge', chapterId: 'deadletter' }
  ]);
  assert.equal(batch.changes.length, 4);
  assert.equal(stageBatch(project, []), null);
  assert.equal(stageBatch(project, [{ action: 'intro', text: project.intro }]), null, '没有变化的修改不生成');
  assert.equal(stageBatch(project, [{ action: 'intro', text: 'a' }, { action: 'intro', text: 'b' }]), null, '同一目标不重复');
  assert.equal(stageBatch(project, [{ action: 'unknown', text: 'a' }]), null);
  assert.equal(stageBatch(project, [{ action: 'outline', chapterId: 'nope', text: 'a' }]), null);

  project.guide = '期间被改掉的指导';
  assert.equal(applyPlanProposal(project, batch), false, '运行期间设定变了，旧方案不应用');
  const fresh = stageBatch(project, [{ action: 'intro', text: '新的简介' }]);
  assert.equal(applyPlanProposal(project, fresh), true);
  assert.equal(project.intro, '新的简介');
});

test('改动校验失败时说明第几项、为什么，判定不变', () => {
  const project = book();
  assert.equal(stageBatchProblem(project, []), '改动项为空或超过 8 项（1 至 8 项）。');
  const title = stageBatchProblem(project, [{ action: 'outline', chapterId: '第 1 章', text: '新章纲' }]);
  assert.match(title, /第 1 项：章节 id 「第 1 章」 不在本作品/);
  assert.match(title, /不要用章节标题/);
  assert.equal(stageBatch(project, [{ action: 'outline', chapterId: '第 1 章', text: '新章纲' }]), null, '仍然不放行');
  assert.match(stageBatchProblem(project, [{ action: 'intro', text: project.intro }]), /与现有内容相同/);
  assert.match(stageBatchProblem(project, [{ action: 'intro', text: 'a' }, { action: 'intro', text: 'b' }]), /重复修改同一目标/);
  assert.match(stageBatchProblem(project, [{ action: 'unknown', text: 'a' }]), /不在允许范围/);
  assert.equal(stageBatchProblem(project, [{ action: 'intro', text: '新的简介' }]), '');
});

test('起步方案只给空白作品', () => {
  const project = book();
  assert.equal(canBootstrap(project), false);
  const blank = { id: 'blank', title: '新书', genre: '', intro: '简介', guide: '', chapters: [], entries: [], relations: [], threads: [] };
  assert.equal(canBootstrap(blank), true);
  const plan = { premise: '全书走向', chapters: [{ title: '第一章', beat: '开篇', goal: 2000 }], entries: [{ group: '人物', name: '主角', label: '', description: '描述' }] };
  const staged = stageBootstrap(blank, plan);
  assert.equal(staged.kind, 'bootstrap');
  assert.equal(stageBootstrap(blank, { ...plan, chapters: [] }), null);
  assert.equal(applyPlanProposal(blank, staged), true);
  assert.equal(blank.chapters.length, 1);
  assert.equal(blank.entries.length, 1);
  assert.equal(canBootstrap(blank), false);
});

test('draftContext：擦除未揭晓真相，带上场景简报', () => {
  const project = book();
  const chapter = chapterOf(project, 'arrive');
  const context = draftContext(project, chapter);
  const secrets = protectedSecrets(project, chapter);
  assert.ok(context.sceneBrief, '新版上下文带场景简报');
  assert.equal(draftContext(project, chapter, true).sceneBrief, undefined, '旧版上下文不带');
  assert.equal(context.bodyEnding, chapter.body.slice(-6000));
  assert.equal(assistantSnapshot(project).includes(secrets[0]), false);

  chapter.beat = '林岚发现：' + secrets[0];
  const scrubbed = draftContext(project, chapter);
  assert.equal(scrubbed.beat.includes(secrets[0]), false, '未揭晓的真相不发给模型');
  assert.ok(scrubbed.beat.includes('［未揭晓］'));
  assert.equal(JSON.stringify(scrubbed).includes(secrets[0]), false);
});

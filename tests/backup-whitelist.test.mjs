import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seed } from '../src/project/example-project.js';
import { stageDraft, queueDraft } from '../src/manuscript/draft-workflow.js';
import { confirmFact } from '../src/story-library/continuity.js';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalBatch, releaseFormalPlan } from '../src/project/formal-production.js';
import { buildPlannedHandoffs } from '../src/project/formal-writing.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { openReview, runReviewOp } from '../src/review/bridge.mjs';
import { parseBackup, mergeBackup } from '../src/project-transfer/backup.js';

/**
 * 逐字段比对导出前后的对象：只报告缺了哪条路径，不靠整对象 diff 猜。
 * 白名单没跟上数据模型时，这里会指出具体字段。
 */
function lostPaths(source, restored, trail = '') {
  if (Array.isArray(source)) {
    if (!Array.isArray(restored) || source.length !== restored.length) return [trail + '.length'];
    return source.flatMap((item, index) => lostPaths(item, restored[index], `${trail}[${index}]`));
  }
  if (source && typeof source === 'object') {
    if (!restored || typeof restored !== 'object') return [trail];
    return Object.entries(source).flatMap(([key, item]) => Object.hasOwn(restored, key)
      ? lostPaths(item, restored[key], trail ? `${trail}.${key}` : key)
      : [trail ? `${trail}.${key}` : key]);
  }
  return source === restored ? [] : [trail];
}

// 导出与界面同路：单部作品导出就是 JSON.stringify(book)。
function roundTrip(book) {
  return mergeBackup({ projects: [], projectId: '', chapterId: '' }, parseBackup(JSON.stringify(book, null, 2))).db.projects[0];
}

function expectRoundTrip(book) {
  const restored = roundTrip(book);
  assert.deepEqual(lostPaths(book, restored), [], '导出再导入后这些字段对不上：');
  return restored;
}

async function manualBook() {
  const book = structuredClone(seed.projects[0]);
  book.updatedAt = '2026-12-10T12:00:00.000Z';
  book.lastChapterId = 'map';
  book.premise = '被抹掉的街道，最后还是要画回地图上。';
  const [first, second] = book.chapters;
  first.state = '已完成';
  queueDraft(book, first, stageDraft(book, first, '石阶上有一道还没干的水痕。', 3));
  first.pendingDraft.edited = true;
  second.state = '写作中';
  second.writingBrief = '保持林岚的视角';
  second.povId = 'lin';
  queueDraft(book, second, stageDraft(book, second, '她沿着那道水痕走到栈桥尽头。'));
  book.facts = [
    confirmFact(book, { chapterId: first.id, revision: first.version, kind: '事件因果', claim: '林岚回到雾港', quote: '林岚站在轮渡的甲板上', scope: '指定视角', knownBy: ['lin'], subjectIds: ['lin'], threadId: 'bridge' }),
    confirmFact(book, { chapterId: first.id, revision: first.version, kind: '物品', claim: '旧船票还在她口袋里', quote: '林岚把口袋里的旧船票往里按了按', scope: '不限视角', subjectIds: ['harbor'], threadId: '' }),
  ];
  book.rules = { version: 1, counters: { suggested: 2 },
    items: [{ id: 'r1', text: '少用感叹号', enabled: true, createdAt: '2026-12-10T08:00:00.000Z', updatedAt: '2026-12-10T08:00:00.000Z' },
      { id: 'r2', text: '避免总结式收尾', enabled: false, createdAt: '2026-12-10T08:00:00.000Z', updatedAt: '2026-12-10T08:30:00.000Z' }],
    settings: { autoSuggest: false, provider: 'zhijian' } };

  const db = { projects: [book], projectId: book.id, chapterId: first.id };
  await runReviewOp(db, first.id, 'setProvider', { providerId: 'fake' });
  const target = openReview(db, first.id).chapter.paragraphs[1].id;
  const annotation = await runReviewOp(db, first.id, 'createAnnotation', { type: 'style', startParaId: target, endParaId: target, note: '开头可以更慢', focus: { text: '汽笛响了两声' } });
  const proposal = await runReviewOp(db, first.id, 'generateProposal', { annotationId: annotation.data.annotationId });
  const change = book.review.proposals.find((item) => item.id === proposal.data.proposalId).changes[0];
  await runReviewOp(db, first.id, 'rejectChange', { proposalId: proposal.data.proposalId, changeId: change.id, reason: '太夸张' });
  book.review.snapshots.push({ id: 'snap-a', chapterId: first.id, label: '段落修订前', createdAt: '2026-12-10T09:00:00.000Z',
    paragraphs: [{ id: 'snap-p', text: '林岚站在轮渡的甲板上。', finalized: true }] });
  return book;
}

async function formalBook() {
  const book = formalProject({ title: '完整备份', genre: '悬疑', premise: '选择的代价' }, 'formal60');
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalBatch(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  releaseFormalPlan(book, JSON.stringify(p.pendingPlan));
  book.updatedAt = '2026-12-10T09:30:00.000Z';
  // 作者改过计划后再发一版：留下上一版计划，把 production.previousPlans 也纳入往返
  p.previousPlans = [{ ...structuredClone(p.plan), basePlanVersion: 0, planVersion: 1 }];
  Object.assign(p.plan, { basePlanVersion: 1, planVersion: 2 });
  p.planVersion = 2;
  for (const chapter of book.chapters) chapter.planVersion = 2;
  p.plan.handoffs = buildPlannedHandoffs(book, p.plan);
  p.previousPlans[0].handoffs = buildPlannedHandoffs(book, p.previousPlans[0]);

  const [first, second] = book.chapters;
  book.lastChapterId = second.id;
  const person = book.entries.find((entry) => entry.group === '人物').id;
  first.version = 3;
  first.body = '她把两处记号分别抄下来。';
  first.state = '已完成';
  first.history = [{ id: 'snap-1', at: '2026-12-10T09:00:00.000Z', label: '采纳前', body: '旧的开头。' }];
  first.paragraphs = [{ id: 'para-1', text: '她把两处记号分别抄下来。', finalized: true }];
  first.paragraphsBodyHash = 'hash-1';
  first.aiReview = { key: '审阅依据', text: '这里可以再慢一点。' };
  first.writingInputs = [{ key: '章尾预定结果', chapterId: first.id, source: 'plan', value: '找到证据', hard: true, revision: 3, day: 1, povIds: [person] }];
  // 角色状态曾经是白名单漏项的那一类字段：往返测试必须带着它。
  first.characterStates = { revision: 3, entries: [{ name: '许灯', location: '潮门港登记处', goal: '核对签章', state: '疲惫', abilities: '抄写与查档', relationships: '与宁舟共同值守', knowledge: '印痕只剩半边', openThreads: '第二枚印章', quote: '她把两处记号分别抄下来。' }] };
  first.characterMentions = { revision: 3, entries: [{ name: '航标员', by: '许灯', clue: '航标员保留了另一半印章', quote: '她把两处记号分别抄下来。' }] };
  first.writingInputs.push({ key: 'characterState:c0:许灯', name: '许灯', chapterId: first.id, source: 'character-state', revision: 3, value: '{"name":"许灯","source":"回溯值"}', hard: false });
  first.recheck = [{ key: '章尾预定结果', hard: true, chapterId: second.id, reason: '上游交接变了' }];
  first.confirmedHandoff = { revision: 3,
    rows: [{ key: '章尾预定结果', value: '找到证据', quote: '她把两处记号分别抄下来。', status: 'same' }],
    facts: [{ kind: '物品', claim: '她把两处记号分别抄下来。', quote: '她把两处记号分别抄下来。' }] };
  first.adoption = { revision: 3, snapshotId: 'snap-1', batchId: 'batch-1' };
  first.reviewFeedback = '请换成更克制的写法';
  first.confirmedHandoff.definition = 'handoff-definition-1';
  first.approvalAttempt = { id: 'attempt-1', draftId: 'draft-1', revision: 3, inputFingerprint: 'fp-in', fingerprint: 'fp-out', batchId: 'batch-1', used: 2 };
  first.handoffDecisions = [{ decision: 'adopt-actual', key: first.id + ':章尾预定结果', chapterId: first.id, revision: 3, handoffRevision: 3,
    value: '实际结果', quote: '她把两处记号分别抄下来。', decidedAt: '2026-12-10T10:15:00.000Z' }];
  second.handoffReview = { revision: 0, rows: [{ key: '章尾预定结果', value: '找到证据', quote: '她把两处记号分别抄下来。', status: 'unknown' }] };
  second.pendingDraft = { kind: 'draft', id: 'draft-1', projectId: book.id, chapterId: second.id, revision: 0, contextVersion: 4,
    context: '{"书":"完整备份"}', inputFingerprint: 'draft-input-fingerprint', after: '第二段的候选正文。', body: '第二段的候选正文。', batchId: 'batch-1', planVersion: 2,
    inputs: [{ key: '章尾预定结果', chapterId: first.id, source: 'confirmed', value: '找到证据', hard: true }] };
  p.writingBatch = { id: 'batch-1', planVersion: 2, chapterIds: [first.id, second.id], cursor: 1, state: 'paused',
    usedCalls: 2, callLimit: 4, chapterUsed: 1, perChapterLimit: 4, parts: ['她先把记号抄了下来。'], reason: '等待作者确认',
    rewrite: false, chapterFingerprint: 'fingerprint-1' };
  return book;
}

test('全字段作品导出再导入，逐字段一致', async () => {
  const manual = await manualBook();
  expectRoundTrip(manual);

  const formal = await formalBook();
  expectRoundTrip(formal);

  const workspace = { projects: [manual, formal], projectId: formal.id, chapterId: formal.chapters[1].id, schemaVersion: 2, revision: 12 };
  const parsed = parseBackup(JSON.stringify(workspace));
  assert.equal(parsed.projectId, formal.id);
  assert.equal(parsed.chapterId, formal.chapters[1].id);
  assert.deepEqual(lostPaths(workspace.projects[0], parsed.projects[0]), [], '整本导出后这些字段对不上：');
  assert.deepEqual(lostPaths(workspace.projects[1], parsed.projects[1]), [], '整本导出后这些字段对不上：');
});

test('旧备份没有交接裁决照常导入；畸形裁决按白名单拒绝', async () => {
  const legacy = structuredClone(seed.projects[0]);
  for (const chapter of legacy.chapters ?? []) delete chapter.handoffDecisions;
  assert.equal(mergeBackup({ projects: [], projectId: '', chapterId: '' }, parseBackup(JSON.stringify(legacy))).added, 1);
  const formal = await formalBook();
  const legacyFormal = parseBackup(JSON.stringify(formal).replace('"handoffDecisions":', '"droppedHandoffDecisions":'));
  assert.equal(legacyFormal.projects[0].chapters[0].handoffDecisions, undefined, '缺字段的旧备份不受影响');
  const broken = structuredClone(formal);
  broken.chapters[0].handoffDecisions = [{ decision: 'adopt-actual', key: 'k', chapterId: 'other-chapter', revision: 3, handoffRevision: 3, value: 'x', quote: 'y', decidedAt: '2026-12-10T10:15:00.000Z' }];
  assert.throws(() => parseBackup(JSON.stringify(broken)), /交接裁决来源章/u);
});

test('单作品导入回到该作品上次读到的章节', () => {
  const book = structuredClone(seed.projects[0]);
  book.lastChapterId = 'map';
  const backup = parseBackup(JSON.stringify(book));
  assert.equal(backup.chapterId, 'map');
  assert.equal(mergeBackup({ projects: [], projectId: '', chapterId: '' }, backup).db.chapterId, 'map');
  delete book.lastChapterId;
  assert.equal(mergeBackup({ projects: [], projectId: '', chapterId: '' }, parseBackup(JSON.stringify(book))).db.chapterId, book.chapters[0].id, '旧导出没记录位置时从第一章开始');
});

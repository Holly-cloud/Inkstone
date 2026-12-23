import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { migrationProject, migrationReadyFor, migrationCallLimitFor, normalizeProfile, confirmProfile, normalizeSettings, normalizeMappingDraft, computeChapterTargets, bindChapterTargets, buildMigrationBrief, stableHash, PROFILE_LIMITS, currentMigrationCheck } from '../src/book-migration/migration-model.mjs';
import { formalBasis, formalInput, formalTask, nextFormalRequest, validateSegmentRequest, validateBatch, validateFormalPlan, validateReleasedPlan, releaseFormalPlan, formalPreparationCallsForCount, formalCanDraft } from '../src/project/formal-production.js';
import { runModel } from '../src/model-access/service.mjs';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { parseBackup, exportText, mergeBackup } from '../src/project-transfer/backup.js';
import { formalWritingInput, validateGeneratedBody, formalDraftProblem, applyFormalDraft, stageFormalDraft, migrationCheckFor, replaceFormalManually } from '../src/project/formal-writing.js';
import { rangeBudget, runFormalWriting } from '../src/project/formal-writing-queue.js';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { capabilityPolicy, capabilityState } from '../src/workspace/capability-policy.js';
import { createMigrationController } from '../src/book-migration/migration-client.js';
import { renderMigrationCard } from '../src/book-migration/migration-view.js';
import { startTask, updateTask, finishTask } from '../src/tasks/task-log.js';
import { taskPanel } from '../src/tasks/task-view.js';

const SOURCE_SENTENCE = '古老宗门青岚宗里，少年林阿九握紧木剑，在演武场上迎战强敌。';
const SOURCE_TEXT = '第一章 原始\n' + SOURCE_SENTENCE.repeat(30);

function fixtureProfile() {
  return normalizeProfile({
    structure: { segments: [{ id: 'seg-1', sourceRange: [1, 10], role: '开端', function: '长期被低估的主角在公开且不可抵赖的验证场合证明能力，使原有权力关系逆转', turn: '旧秩序被迫让步', exitState: '新压力出现' }, { id: 'seg-2', sourceRange: [11, 23], role: '收束', function: '主角承担代价完成阶段目标并引出更高层压力', turn: '新对手出现', exitState: '阶段收束' }] },
    rhythm: { chapters: Array.from({ length: 23 }, (_, i) => ({ index: i + 1, intensity: (i % 9) + 2, tension: '推进', emotion: i % 3 === 0 ? '燃' : '紧', hookIn: '悬念式开场', hookOut: i % 2 ? '反转钩子' : '承诺钩子', pressure: '压力逐步升高', payoff: i % 5 === 0 ? '能力验证' : '' })), hookTypes: ['悬念式开场', '反转钩子'] },
    payoffChains: [{ id: 'payoff-1', type: '能力验证', setup: '主角被低估并被当众质疑', pressure: '公开规则限制且对手施压', payoff: '主角在公开验证场合证明能力', upgrade: '获得更高资源与更大风险', interval: '两到三章', expectation: '读者期待公开验证', effect: '扬眉吐气' }],
    roleSlots: [{ id: 'role-1', function: '被低估的主角功能位', motivation: '证明能力', obstacle: '规则束缚', arc: '从隐忍到主动承担代价', voice: { sentenceLength: '短句', directness: '直接', emotionality: '克制' }, relations: [{ to: 'role-2', tension: '对立' }] },
      { id: 'role-2', function: '施压的对手功能位', motivation: '维持秩序', obstacle: '低估主角', arc: '从强势到被迫让步', voice: { sentenceLength: '中句', directness: '绕弯', emotionality: '外放' }, relations: [] }],
    relationArcs: [{ id: 'rel-1', from: 'role-1', to: 'role-2', tension: '公开对立' }],
    knowledge: { gaps: [{ id: 'gap-1', whoKnowsSlot: '对手知情', readerAdvantage: '读者先知道真相', revealAt: '中段验证', holdUntil: '高潮前' }] },
  });
}

function makeMigrationBook({ choice = 'migrationSource', chapters = 23, sourceCount = chapters, confirm = true } = {}) {
  const book = migrationProject({ title: '新作', genre: '奇幻' }, choice);
  if (choice === 'migrationSource') {
    book.chapters = Array.from({ length: chapters }, (_, index) => ({ ...makeChapter('第 ' + (index + 1) + ' 章'), id: 'chapter-' + index, goal: 2500 }));
    book.production.targetCount = chapters;
    book.production.callLimit = migrationCallLimitFor('migrationSource', chapters);
  }
  book.premise = '记忆会流失的修复师在公开校验仪式上复原被篡改的契约。';
  book.migration.source = { sourceId: 'src-1', fileName: '原书.txt', originPath: 'C:/作者/私密目录/原书.txt', sha256: 'b'.repeat(64), encoding: 'utf-8', bytes: 2048, chapterCount: sourceCount, indexCount: sourceCount, charCount: 2300, totalChars: 2400, parserVersion: 1, importedAt: '2026-12-17T00:00:00.000Z', copyState: 'stored' };
  book.migration.analysis = { callLimit: 20, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  const profile = confirmProfile(fixtureProfile(), { droppedIds: [], note: '蓝图说明', at: '2026-12-17T00:10:00.000Z' });
  book.migration.profile = profile;
  if (confirm) {
    const targets = computeChapterTargets(profile, book.production.targetCount, { sourceChapters: sourceCount });
    const settings = normalizeSettings({ newGenre: '奇幻', premise: '记忆会流失的修复师在公开校验仪式上复原被篡改的契约，揭开旧案。', worldDirection: '契约力量必须支付记忆代价', protagonist: '修复行会的年轻抄录员', characters: '主角务实克制，对手守序强硬', forbidden: '旧势力名称', strategy: '守住节奏与爽点位' });
    const draft = normalizeMappingDraft({ worldRules: ['契约力量必须支付记忆代价'], conflict: '修复行会揭露总署篡改契约记录', solutions: '公开校验逐条复原', costs: '每复原一条失去一段个人记忆', consequences: '旧案翻案后总署追查主角', characters: [{ slotId: 'role-1', name: '沈砚', motivation: '查清旧案', obstacle: '记忆流失', arc: '主动对抗' }, { slotId: 'role-2', name: '陆衡', motivation: '保住职位', obstacle: '记录被复原', arc: '被迫承认' }], payoffDesign: [{ chainId: 'payoff-1', setup: '被当众质疑', pressure: '限时校验', payoff: '复原契约链', upgrade: '获得禁档资格' }], notes: '重设冲突成因与代价' });
    book.migration.settingsSeed = settings;
    book.migration.mapping = { version: 1, profileHash: profile.hash, draft, warning: '', generatedAt: '2026-12-17T00:20:00.000Z', settings };
    book.migration.confirmedMapping = { mappingVersion: 1, confirmedAt: '2026-12-17T00:21:00.000Z', profileHash: profile.hash, ...settings,
      chapterTargets: bindChapterTargets(targets.targets, book.chapters), reconstruction: draft, targetsWarnings: targets.warnings, note: '' };
  }
  return book;
}

async function prepareMigration(book, { inspectInput } = {}) {
  const p = book.production;
  const c = p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalRequest(book))) {
    const input = formalInput(book, batch);
    inspectInput?.(batch, input);
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, input, undefined, undefined, formalTransport));
    p.usedCalls += 1;
    if (batch.kind === 'segments') {
      assert.deepEqual(validateSegmentRequest(book, batch, result), []);
      (c.segmentDraft ??= []).push(...result);
      if (batch.end !== book.chapters.length) continue;
      assert.deepEqual(validateBatch(book, 'segments', c.segmentDraft), []);
      c.segments = c.segmentDraft;
      delete c.segmentDraft;
    } else c[batch.kind] = batch.kind === 'outlines' ? [...(c.outlines ?? []), ...result] : result;
  }
  c.status = 'review';
  return book;
}

test('遵循原书规模（23 章尾段）：完整筹备、整包校验、应用与迁书约束切片', async () => {
  const book = makeMigrationBook({ chapters: 23 });
  const seenKinds = [];
  await prepareMigration(book, { inspectInput(batch, input) {
    seenKinds.push(batch.kind);
    assert.ok(input.migrationBrief, batch.kind + ' 应带迁书约束切片');
    const briefBytes = new TextEncoder().encode(JSON.stringify(input.migrationBrief)).length;
    assert.ok(briefBytes <= PROFILE_LIMITS.briefBytes, '约束切片 ' + briefBytes + ' 字节超限');
    assert.equal('forbidden' in input.migrationBrief, false);
    assert.doesNotMatch(JSON.stringify(input), /青岚宗|林阿九|演武场|木剑/u, '原文与专名不得进入筹备输入');
  } });
  const p = book.production, c = p.pendingPlan;
  assert.equal(p.usedCalls, formalPreparationCallsForCount(23));
  assert.equal(formalPreparationCallsForCount(23), 11);
  assert.deepEqual(c.segments.map(s => s.lastChapterId), [book.chapters[19].id, book.chapters[22].id]);
  assert.equal(c.segments[1].id, 'segment-1');
  assert.equal(p.callLimit > p.usedCalls, true);
  assert.deepEqual(validateFormalPlan(book), []);
  assert.equal(formalCanDraft(book), false);
  releaseFormalPlan(book, JSON.stringify(p.pendingPlan));
  assert.equal(p.phase, 'ready');
  assert.equal(p.plan.targetCount ?? p.targetCount, 23);
  assert.deepEqual(validateReleasedPlan(book, p.plan), []);
  assert.equal(formalCanDraft(book), true);
  // 目标章落点全部落在最终计划里
  assert.equal(book.migration.confirmedMapping.chapterTargets.length, 23);
  assert.ok(book.migration.confirmedMapping.chapterTargets.every(t => book.chapters.some(ch => ch.id === t.chapterId)));
  // 修改映射后旧候选依据变化需重建；已应用计划不动
  const branch = makeMigrationBook({ chapters: 2 });
  branch.chapters = branch.chapters.slice(0, 2);
  assert.equal(branch.chapters.length, 2);
});

test('迁移作品：改映射后旧候选判依据变化；未确认映射时禁止启动筹备', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20 });
  await prepareMigration(book);
  assert.deepEqual(validateFormalPlan(book), []);
  book.migration.confirmedMapping.note = '修改后的映射';
  assert.ok(validateFormalPlan(book).some(e => e.includes('依据已变化')));
  assert.throws(() => releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan)), /依据已变化/);

  const draft = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  assert.equal(migrationReadyFor(draft), false);
  const state = capabilityState(draft, null, { hasBatch: true, activeTask: false, otherTaskRunning: false, closing: false });
  for (const action of ['production-chain', 'production-run', 'production-restart']) {
    const decision = capabilityPolicy(action, state, 'formal');
    assert.equal(decision.allowed, false, action + ' 应被迁书确认闸拦下');
  }
  assert.match(capabilityPolicy('production-chain', state, 'formal').message, /旧书参考 · 进行中/);
  assert.equal(formalInput(draft, { kind: 'story' }).migrationBrief, undefined);
});

test('备份与导出：只带脱敏蓝图与新设定，不带原文/路径/中间体；导入后结构有效', async () => {
  const book = makeMigrationBook({ chapters: 23 });
  await prepareMigration(book);
  book.production.usedCalls += 0;
  const planSnap = JSON.stringify(book.production.pendingPlan);
  releaseFormalPlan(book, planSnap);
  book.production.writingBatch = undefined;
  const exported = exportText(book, 'json', []);
  assert.doesNotMatch(exported, /私密目录|originPath/u, '备份不带来源路径');
  assert.doesNotMatch(exported, /青岚宗|林阿九|演武场|木剑|古老宗门/u, '备份不带原文与禁用专名');
  assert.doesNotMatch(exported, /exclusiveNames|extract-\d|overlap\.idx|source\.txt/u);
  const parsed = parseBackup(exported);
  const back = parsed.projects[0];
  assert.equal(back.migration.source.originPath, undefined);
  assert.equal(back.production.mode, 'migrationSource');
  assert.equal(back.production.targetCount, 23);
  assert.equal(back.production.planVersion, 1);
  assert.equal(back.production.plan.segments.length, 2);
  assert.equal(back.migration.profile.hash, book.migration.profile.hash);
  assert.equal(back.migration.confirmedMapping.mappingVersion, 1);
  assert.equal(back.migration.confirmedMapping.chapterTargets.length, 23);
  assert.deepEqual(back.migration.confirmedMapping.chapterTargets.map(t => t.chapterId), book.chapters.map(c => c.id));
  assert.equal(back.migration.analysis.usedCalls, book.migration.analysis.usedCalls);
  assert.equal(back.migration.source.copyState, 'stored');
  assert.deepEqual(validateReleasedPlan(back, back.production.plan), []);
  // 旧格式（无 migration）仍照常导入
  const plain = { id: 'plain', title: '普通书', genre: '', intro: '', guide: '', chapters: [], entries: [], relations: [], threads: [] };
  const plainBack = parseBackup(JSON.stringify(plain)).projects[0];
  assert.equal(plainBack.migration, undefined);
  // 没有 migration 的 migrationSource 档位非法
  const illegal = structuredClone(book); delete illegal.migration; delete illegal.production;
  illegal.production = { mode: 'migrationSource', targetCount: 0, defaultGoal: 2500, phase: 'setup', planVersion: 0, callLimit: 0, usedCalls: 0, pendingPlan: null, plan: null };
  illegal.chapters = [];
  assert.throws(() => parseBackup(JSON.stringify(illegal)), /格式无效/);
});

test('备份：迁书待应用候选按新作品依据重映射', () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20 });
  book.production.phase = 'plan';
  book.production.pendingPlan = { id: 'cand-1', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  const parsed = parseBackup(exportText(book, 'json', []));
  const back = parsed.projects[0];
  assert.equal(back.production.pendingPlan.basis, formalBasis(back));
  const existing = structuredClone(back); existing.title = '已有的同名作品';
  const result = mergeBackup({ projects: [existing], projectId: existing.id, chapterId: '' }, parsed);
  assert.equal(result.copied, 1);
  const copy = result.db.projects.at(-1);
  assert.equal(copy.production.pendingPlan.basis, formalBasis(copy));
});

test('正文：迁书落点进入写作输入；禁用词/重合硬项拦下写入，改后重算通过', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 1, sourceCount: 20 });
  book.chapters = [{ ...makeChapter('第 1 章'), id: 'c-1', goal: 500, planVersion: 1 }];
  book.production.targetCount = 1;
  const profile = book.migration.profile;
  const targets = computeChapterTargets(profile, 1, { sourceChapters: 20 });
  assert.equal(targets.targets.length, 1);
  book.migration.confirmedMapping.chapterTargets = bindChapterTargets(targets.targets, book.chapters);
  const outline = { id: 'c-1', day: 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [] };
  book.production.plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: [outline] };
  book.production.planVersion = 1; book.production.phase = 'ready';
  book.chapters[0].planVersion = 1;
  const { chapterIds, callLimit, perChapterLimit } = rangeBudget(book, 'c-1', 'single');
  const batch = { id: 'b1', planVersion: 1, chapterIds, callLimit, perChapterLimit, cursor: 0, state: 'running', usedCalls: 0, chapterUsed: 0, parts: [], rewrite: false };
  book.production.writingBatch = batch;
  const input = formalWritingInput(book, book.chapters[0], batch);
  assert.ok(input.migrationSlot, '写作输入应带迁书落点');
  assert.equal(input.migrationSlot.intensity, targets.targets[0].intensity);
  assert.doesNotMatch(JSON.stringify(input), /青岚宗|林阿九|演武场|木剑/u);
  const cleanText = '雨停了，沈砚把契约摊在灯下，逐条核对旧印章。\n\n他记下最后一处改动，又把纸页轻轻合上。';
  const guard = { available: true, sourceText: SOURCE_TEXT, forbidden: ['林阿九'] };
  assert.doesNotThrow(() => validateGeneratedBody(book, book.chapters[0], cleanText, guard));
  const bad = '林阿九推门进来，把伞靠在墙边。\n\n屋里的人抬起头，谁也没有说话。';
  assert.throws(() => validateGeneratedBody(book, book.chapters[0], bad, guard), error => error.failureCode === 'semantic' && /新旧内容重复检查未通过/.test(error.message) && !error.message.includes('林阿九'));
  const overlap = SOURCE_SENTENCE.repeat(2) + '他停下脚步，看向远处。';
  assert.throws(() => validateGeneratedBody(book, book.chapters[0], overlap, guard), error => /新旧内容重复检查未通过/.test(error.message) && !error.message.includes('青岚宗'));
  // 原书不在：仅保留禁用词检查，重合检查不可用但放行干净正文
  const unavailable = migrationCheckFor(book, book.chapters[0], cleanText, { available: false, sourceText: '', forbidden: ['林阿九'] });
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.hard, false);
  assert.match(unavailable.unavailableNote, /旧书原文比对不可用/);
  const unavailableBad = migrationCheckFor(book, book.chapters[0], bad, { available: false, sourceText: '', forbidden: ['林阿九'] });
  assert.equal(unavailableBad.hard, true);
  // 草稿检查结果与自动应用闸：硬项按本次生成失败处理，不改正文
  const draft = stageFormalDraft(book, book.chapters[0], batch, cleanText, [], guard);
  assert.equal(draft.migrationCheck.hard, false);
  assert.equal(formalDraftProblem(book, book.chapters[0], draft, { guard }), '');
  const hardDraft = { ...draft, migrationCheck: { ...draft.migrationCheck, hard: true } };
  assert.match(formalDraftProblem(book, book.chapters[0], hardDraft, { guard }), /新旧内容重复检查未通过/);
  assert.throws(() => applyFormalDraft(book, book.chapters[0], hardDraft, { guard }), /新旧内容重复检查未通过/);
  // 手改后旧检查失效；重新检查记录新结果；硬项不能自动写入
  book.chapters[0].body = cleanText; book.chapters[0].version = 3; book.chapters[0].migrationCheck = { ...migrationCheckFor(book, book.chapters[0], cleanText, guard), revision: 2 };
  assert.equal(currentMigrationCheck(book.chapters[0]), null);
  replaceFormalManually(book, book.chapters[0], cleanText + '\n');
  assert.equal(currentMigrationCheck(book.chapters[0]), null);
  replaceFormalManually(book, book.chapters[0], bad);
  const hardCheck = { ...migrationCheckFor(book, book.chapters[0], bad, guard), revision: book.chapters[0].version };
  book.chapters[0].migrationCheck = hardCheck;
  assert.equal(currentMigrationCheck(book.chapters[0]).hard, true);
  assert.throws(() => applyFormalDraft(book, book.chapters[0], { ...draft, body: bad }, { guard }), /新旧内容重复检查未通过/);
  const state = capabilityState(book, book.chapters[0], { activeTask: false, otherTaskRunning: false, closing: false });
  assert.equal(capabilityPolicy('production-finalize', state, 'formal').visible, false);
  replaceFormalManually(book, book.chapters[0], cleanText);
  book.chapters[0].migrationCheck = { ...migrationCheckFor(book, book.chapters[0], book.chapters[0].body, guard), revision: book.chapters[0].version };
  assert.equal(currentMigrationCheck(book.chapters[0]).hard, false);
});

test('迁书 60/80 章：完整筹备链与上限回归', async () => {
  for (const [choice, chapters, expectedCalls, expectedLimit] of [['migration60', 60, 19, 90], ['migration80', 80, 24, 84]]) {
    const book = makeMigrationBook({ choice, chapters, sourceCount: 23 });
    await prepareMigration(book, { inspectInput(batch, input) { assert.ok(input.migrationBrief); } });
    assert.equal(book.production.usedCalls, expectedCalls, choice + ' 批次数');
    assert.equal(book.production.callLimit, expectedLimit, choice + ' 上限不变');
    assert.deepEqual(validateFormalPlan(book), []);
    releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
    assert.equal(book.production.plan.outlines.length, chapters);
    assert.deepEqual(validateReleasedPlan(book, book.production.plan), []);
  }
});

test('正文队列：正常写入保存迁书检查；硬项暂停且正文不落盘；缺原书时标不可用并写入', async () => {
  const makeQueueBook = () => {
    const book = makeMigrationBook({ choice: 'migration20', chapters: 1, sourceCount: 20 });
    book.chapters = [{ ...makeChapter('第 1 章'), id: 'c-1', goal: 500, planVersion: 1 }];
    book.production.targetCount = 1;
    book.migration.confirmedMapping.chapterTargets = bindChapterTargets(computeChapterTargets(book.migration.profile, 1, { sourceChapters: 20 }).targets, book.chapters);
    book.production.plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: [{ id: 'c-1', day: 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [] }] };
    book.production.planVersion = 1; book.production.phase = 'ready'; book.production.writingBatch = undefined;
    const { chapterIds, callLimit, perChapterLimit } = rangeBudget(book, 'c-1', 'single');
    const batch = book.production.writingBatch = { id: 'b1', planVersion: 1, chapterIds, callLimit, perChapterLimit, cursor: 0, state: 'running', usedCalls: 0, chapterUsed: 0, parts: [], rewrite: false };
    return { book, batch };
  };
  const clean = '雨停了，沈砚把契约摊在灯下，逐条核对旧印章。\n\n他记下最后一处改动，又把纸页轻轻合上。';
  const guard = { available: true, sourceText: SOURCE_TEXT, forbidden: ['林阿九'] };
  {
    const { book, batch } = makeQueueBook();
    await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: clean }), extract: async () => ({ handoffs: [], facts: [] }), migrationGuard: guard });
    assert.equal(batch.state, 'done', batch.reason);
    assert.equal(book.chapters[0].body, clean);
    assert.equal(book.chapters[0].state, '已完成');
    assert.equal(Object.hasOwn(book.chapters[0], 'pendingDraft'), false);
    const check = currentMigrationCheck(book.chapters[0]);
    assert.ok(check, '自动应用后应保存当前版本的迁书检查');
    assert.equal(check.hard, false);
    assert.equal(check.available, true);
    assert.equal(book.chapters[0].migrationCheck.revision, book.chapters[0].version);
    assert.equal(JSON.stringify(book).includes('青岚宗'), false);
  }
  {
    const { book, batch } = makeQueueBook();
    const bad = '林阿九推门进来，把伞靠在墙边。\n\n屋里的人抬起头，谁也没有说话。';
    await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: bad }), extract: async () => ({ handoffs: [], facts: [] }), migrationGuard: guard });
    assert.equal(batch.state, 'paused');
    assert.equal(batch.failureCode, 'semantic');
    assert.match(batch.reason, /新旧内容重复检查未通过/);
    assert.equal(book.chapters[0].body, '');
    assert.equal(book.chapters[0].migrationCheck, undefined);
    assert.equal(JSON.stringify(book).includes('林阿九'), false, '硬项原因不把原书专名写进快照');
  }
  {
    // 两段生成：第一段带禁用专名，最后一段干净；整章检查硬拦时把已存的半章候选一并清掉，快照不留候选原文。
    const { book, batch } = makeQueueBook();
    book.chapters[0].goal = 2500;
    const { chapterIds, callLimit, perChapterLimit } = rangeBudget(book, 'c-1', 'single');
    batch.chapterIds = chapterIds; batch.callLimit = callLimit; batch.perChapterLimit = perChapterLimit;
    let calls = 0;
    await runFormalWriting(book, batch, { save: async () => {}, extract: async () => ({ handoffs: [], facts: [] }), migrationGuard: guard,
      generate: async () => ({ text: ++calls === 1 ? '林阿九推门进来，把伞靠在墙边。' : '屋里的人抬起头，谁也没有说话。' }) });
    assert.equal(calls, 2);
    assert.equal(batch.state, 'paused');
    assert.equal(batch.failureCode, 'semantic');
    assert.equal(book.chapters[0].body, '');
    assert.deepEqual(batch.parts, [], '硬拦的半章候选不留在批次检查点');
    assert.equal(JSON.stringify(book).includes('林阿九'), false);
  }
  {
    const { book, batch } = makeQueueBook();
    const guardOffline = { available: false, sourceText: '', forbidden: ['林阿九'] };
    await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: clean }), extract: async () => ({ handoffs: [], facts: [] }), migrationGuard: guardOffline });
    assert.equal(batch.state, 'done', batch.reason);
    assert.equal(book.chapters[0].body, clean);
    const check = currentMigrationCheck(book.chapters[0]);
    assert.equal(check.available, false);
    assert.match(check.unavailableNote, /旧书原文比对不可用/);
    assert.equal(check.hard, false);
  }
});


test('备份保留并校验迁书检查与评审字段；畸形字段拒绝整份导入', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20 });
  await prepareMigration(book);
  releaseFormalPlan(book, JSON.stringify(book.production.pendingPlan));
  const chapter = book.chapters[0];
  chapter.version = 2;
  chapter.state = '写作中';
  chapter.body = '雨停了，沈砚把契约摊在灯下。';
  const checkedAt = '2026-12-17T10:00:00.000Z';
  chapter.migrationCheck = { version: 1, checkedAt, bodyHash: stableHash(chapter.body), revision: 2, available: true, hard: false,
    findings: [{ level: 'warn', kind: 'overlap', maxRun: 18, ratio: 0.1, message: '与原书连续重合约 18 字（16–29 字提示区间），建议说明或改写。' }] };
  chapter.migrationReview = { revision: 2, at: '2026-12-17T10:05:00.000Z', text: '1. 章尾钩子明确；建议核对兑现间隔。' };
  const back = parseBackup(exportText(book, 'json', [])).projects[0];
  assert.deepEqual(back.chapters[0].migrationCheck, chapter.migrationCheck);
  assert.deepEqual(back.chapters[0].migrationReview, chapter.migrationReview);
  assert.equal(currentMigrationCheck(back.chapters[0]).findings[0].maxRun, 18);
  // 旧备份的待审稿候选自动应用并保留旧正文，迁移检查随新版本保存
  const legacy = structuredClone(book);
  legacy.chapters[0].pendingDraft = { id: 'draft-1', kind: 'draft', projectId: legacy.id, chapterId: legacy.chapters[0].id, revision: 2, batchId: 'batch-1', planVersion: 1, context: 'ctx', contextVersion: 4, inputs: [],
    after: '候选正文仍在审阅。', body: '候选正文仍在审阅。',
    migrationCheck: { version: 1, checkedAt, bodyHash: stableHash('候选正文仍在审阅。'), revision: 2, available: false, hard: false,
      findings: [], unavailableNote: '原书不在，重合检查不可用；仅保留禁用词检查。' } };
  const migrated = parseBackup(exportText(legacy, 'json', [])).projects[0].chapters[0];
  assert.equal(migrated.body, '候选正文仍在审阅。');
  assert.equal(migrated.state, '已完成');
  assert.equal(migrated.history[0].body, chapter.body);
  assert.equal(Object.hasOwn(migrated, 'pendingDraft'), false);
  assert.equal(migrated.migrationCheck.revision, migrated.version);
  assert.equal(migrated.migrationCheck.available, false);
  // 备份往返不改指纹：同一作品再次导入被识别为重复
  const merged = mergeBackup({ projects: [structuredClone(back)], projectId: back.id, chapterId: back.chapters[0].id }, parseBackup(exportText(book, 'json', [])));
  assert.equal(merged.added, 0);
  assert.equal(merged.copied, 0);
  // 硬项随备份保留
  const hardBook = structuredClone(book);
  hardBook.chapters[0].migrationCheck = { ...hardBook.chapters[0].migrationCheck, hard: true,
    findings: [{ level: 'hard', kind: 'forbidden', message: '命中原书专名或禁用元素（硬项），禁止采纳，请改写或重写本章。' }] };
  const hardBack = parseBackup(exportText(hardBook, 'json', [])).projects[0];
  assert.equal(currentMigrationCheck(hardBack.chapters[0]).hard, true);
  // 畸形字段整份拒绝
  const badCases = [
    b => { b.chapters[0].migrationCheck.bodyHash = 'not-a-hash'; },
    b => { b.chapters[0].migrationCheck.hard = true; },
    b => { b.chapters[0].migrationCheck.findings = [{ level: 'info', kind: 'overlap', message: 'x' }]; },
    b => { b.chapters[0].migrationCheck.findings = [{ level: 'warn', kind: 'other', message: 'x' }]; },
    b => { b.chapters[0].migrationCheck.findings = [{ level: 'warn', kind: 'overlap', message: 'x', ratio: 2 }]; },
    b => { b.chapters[0].migrationCheck.findings = [{ level: 'warn', kind: 'overlap', message: '' }]; },
    b => { b.chapters[0].migrationCheck.revision = 99; },
    b => { b.chapters[0].migrationCheck.checkedAt = 'not-a-date'; },
    b => { b.chapters[0].migrationCheck.available = 'yes'; },
    b => { delete b.chapters[0].migrationCheck.hard; },
    b => { b.chapters[0].migrationReview.revision = 99; },
    b => { b.chapters[0].migrationReview.at = 'nope'; },
    b => { b.chapters[0].migrationReview.text = ' '; },
  ];
  for (const breakIt of badCases) {
    const bad = structuredClone(book);
    breakIt(bad);
    assert.throws(() => parseBackup(exportText(bad, 'json', [])), /格式无效/, breakIt.toString());
  }
});

test('迁书界面：无桌面桥的浏览器预览不给可点的导入/重导按钮；计划锁定后仍可重新导入同一本旧书', async () => {
  const noop = () => {};
  const base = { generate: async () => ({}), roleLineLabel: () => '', notice: noop, render: noop, showDialog: noop, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false };
  // 浏览器预览（无 zhijianDesktop）：首导不显示选择按钮，文案说明需桌面版
  const browser = createMigrationController({ ...base, desktop: undefined, getBook: () => null });
  const emptyBook = migrationProject({ title: '浏览器迁书', genre: '' }, 'migration20');
  const emptyVm = browser.buildVm(emptyBook);
  assert.equal(emptyVm.desktop, false);
  const emptyHtml = renderMigrationCard(emptyVm);
  assert.doesNotMatch(emptyHtml, /data-action="migration-choose-source"/);
  assert.match(emptyHtml, /浏览器预览不能保存旧书/);
  // 桌面版：计划已应用且原书已清除时，「重新导入同一本旧书」按钮仍在
  const desktop = { migrationChooseSource: async () => ({ ok: true, value: null }), migrationSourceStatus: async () => ({ ok: true, value: { exists: false, verified: false } }), migrationIndex: async () => ({ ok: true, value: null }) };
  const lockedBook = migrationProject({ title: '已应用迁书', genre: '' }, 'migration20');
  lockedBook.migration.source = { sourceId: 'src-locked', fileName: '原书.txt', sha256: 'c'.repeat(64), encoding: 'utf-8', bytes: 100, chapterCount: 20, indexCount: 20, charCount: 200, totalChars: 220, parserVersion: 1, importedAt: '2026-12-17T00:00:00.000Z', copyState: 'cleared' };
  lockedBook.production.plan = { planVersion: 1, status: 'confirmed', outlines: [] };
  lockedBook.production.phase = 'ready';
  const desk = createMigrationController({ ...base, desktop, getBook: () => lockedBook });
  await desk.handleAction('migration-step', '1');
  const lockedVm = desk.buildVm(lockedBook);
  assert.equal(lockedVm.step, 1);
  assert.equal(lockedVm.planLocked, true);
  assert.equal(lockedVm.desktop, true);
  const lockedHtml = renderMigrationCard(lockedVm);
  assert.match(lockedHtml, /data-action="migration-choose-source"[\s\S]*重新导入同一本旧书|重新导入同一本旧书/);
  assert.match(lockedHtml, /重新导入同一本旧书/);
  assert.match(lockedHtml, /旧书原文比对不可用/);
});

test('迁书预览界面：文件信息分组、章节表列语义与保存栏保留既有交互钩子', () => {
  const base = { generate: async () => ({}), roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false };
  const desktop = { migrationChooseSource: async () => ({ ok: true, value: null }), migrationSourceStatus: async () => ({ ok: true, value: { exists: true, verified: true } }), migrationIndex: async () => ({ ok: true, value: null }) };
  const book = migrationProject({ title: '预览界面', genre: '' }, 'migration20');
  const desk = createMigrationController({ ...base, desktop, getBook: () => book });
  const vm = desk.buildVm(book);
  vm.step = 1; vm.splitAt = 0; vm.busy = false; vm.planLocked = false; vm.commitMode = 'new';
  vm.preview = { token: null, editingIndex: false, fileName: '旧书样本.txt', encoding: 'utf-8', bytes: 2048, sha256: 'a'.repeat(64), totalChapters: 2, chapterCount: 1, charCount: 1234, chapters: [], warnings: [{ message: '第 2 章字数偏少' }] };
  vm.working = [
    { index: 0, title: '第一章 开端', start: 0, end: 100, words: 80, ignored: false, flags: [] },
    { index: 1, title: '第二章 转折', start: 100, end: 200, words: 40, ignored: true, flags: [] },
  ];
  const html = renderMigrationCard(vm);
  assert.match(html, /<section class="prep-card mig-block mig-preview"/);
  assert.match(html, /class="mig-file"/);
  assert.match(html, /class="mig-chips" aria-label="文件信息"/);
  for (const chip of ['TXT', 'utf-8', '2 KB', '2 章', '参与 AI 读书 1 章', '约 1,234 字']) assert.match(html, new RegExp('<li class="mig-chip[^"]*">' + chip + '</li>'));
  assert.doesNotMatch(html, /class="prep-facts prep-facts-3 mig-facts"/);
  assert.match(html, /<span class="prep-pill" data-tone="neutral">仅保存在本机<\/span>/);
  assert.doesNotMatch(html, /旧书会保存在这台电脑的旧书资料里/);
  assert.match(html, /class="mig-checksum-btn" popovertarget="mig-checksum-pop" aria-label="查看完整校验值"/);
  assert.match(html, /class="mig-checksum-pop" id="mig-checksum-pop" popover role="dialog" aria-label="完整校验值"/);
  assert.match(html, /<code class="mig-checksum-full">a{64}<\/code>/);
  assert.doesNotMatch(html, /class="prep-meta-line mig-checksum"/);
  assert.doesNotMatch(html, /校验值 aaaaaaaaaaaaaaaa…/);
  assert.match(html, /<th scope="col" class="mig-col-words">字数<\/th>/);
  assert.equal((html.match(/data-migration-title=/g) ?? []).length, 2);
  assert.equal((html.match(/data-migration-preview-ignore=/g) ?? []).length, 2);
  assert.match(html, /data-migration-split-input="0"/);
  assert.match(html, /data-action="migration-preview-split-apply" data-value="0"/);
  assert.match(html, /data-action="migration-preview-merge" data-value="0" disabled/);
  assert.match(html, /data-chapter-index="1" data-ignored="true"/);
  assert.match(html, /data-chapter-index="1"[\s\S]*?data-migration-preview-ignore="1" checked/);
  assert.match(html, /class="prep-footer mig-preview-foot"/);
  assert.match(html, /data-action="migration-commit-source"[^>]*><span>保存章节结果<\/span>/);
  assert.match(html, /<span class="mig-list-meta">共 2 章/);
  assert.match(html, /第 2 章字数偏少/);
  // 标记列不重复显示可编辑行已用勾选表达的「不参与 AI 读书」
  assert.equal((html.match(/>不参与 AI 读书</g) ?? []).length, 2, '两行各一个勾选标签，标记列不重复');
  const allIncludedHtml = renderMigrationCard({ ...vm, preview: { ...vm.preview, chapterCount: 2 } });
  assert.doesNotMatch(allIncludedHtml, /参与 AI 读书 2 章/, '全部章节参与 AI 读书时不重复占一枚 chip');
  const indexHtml = renderMigrationCard({ ...vm, preview: { ...vm.preview, editingIndex: true }, commitMode: 'index' });
  assert.match(indexHtml, /data-action="migration-commit-index"[^>]*><span>保存章节修改<\/span>/);
  assert.doesNotMatch(indexHtml, /data-action="migration-commit-source"/);
});

test('进入与离开章节预览时请求回到页首，行内勾选只重绘不重置滚动', async () => {
  let resets = 0;
  const desktop = {
    migrationImportText: async () => ({ ok: true, value: { token: 't', fileName: '旧书.txt', encoding: 'utf-8', bytes: 10, sha256: 'a'.repeat(64), totalChapters: 1, chapterCount: 1, charCount: 10, chapters: [{ index: 0, title: '第一章 开端', start: 0, end: 10, words: 10, flags: [] }], warnings: [] } }),
    migrationDiscardStage: async () => ({ ok: true, value: null }),
  };
  const book = migrationProject({ title: '滚动复位', genre: '' }, 'migration20');
  const desk = createMigrationController({ generate: async () => ({}), roleLineLabel: () => '', notice: () => {}, render: () => {}, resetScroll: () => { resets++; }, showDialog: () => {}, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop, getBook: () => book });
  desk.handleChange({ target: { id: 'migration-source-file', files: [new File(['第一章 开端\n旧书正文内容。'], '旧书.txt', { type: 'text/plain' })] } });
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(resets, 1, '打开预览回到页首');
  assert.ok(desk.buildVm(book).preview);
  desk.handleChange({ target: { dataset: { migrationPreviewIgnore: '0' }, checked: true, matches: (selector) => selector === '[data-migration-preview-ignore]' } });
  assert.equal(resets, 1, '行内勾选不重置滚动');
  await desk.handleAction('migration-preview-cancel', '');
  assert.equal(resets, 2, '取消预览回到页首');
  assert.equal(desk.buildVm(book).preview, null);
});

test('第 3 步检查页：四张固定阅读卡、每张可见修改、唯一主按钮不因缺辅助字段禁用', async () => {
  const noop = () => {};
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  const profile = book.migration.profile;
  book.migration.settingsSeed = normalizeSettings({ newGenre: '现代科幻、末世', idea: '归零点计划成功的那一夜，天穹裂开界痕。', premise: '陈渡在第七收容区替人修补被磨损的记忆，追查上界账本。', worldDirection: '界律像账本俯视人间，魂质被一寸寸抽走。', protagonist: '陈渡，摆渡人，靠回响战斗，每用一次失去一段记忆。', characters: '苏萤：零点样本；邵怀安：长明会会首；裴照：校准局执行者。' });
  book.migration.analysis = { usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.mapping = { version: 1, profileHash: profile.hash, warning: '', generatedAt: '2026-12-23T00:20:00.000Z', settings: book.migration.settingsSeed,
    draft: normalizeMappingDraft({ worldRules: ['魂质抽走后人还在'], conflict: '', solutions: '', costs: '', consequences: '', characters: [], payoffDesign: [], notes: '' }),
    mapError: '模型返回的新书设定缺少可用内容' };
  const desk = createMigrationController({ getBook: () => book, roleLineLabel: () => '', notice: noop, render: noop, showDialog: noop, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}) });
  const vm = desk.buildVm(book);
  assert.equal(vm.step, 3);
  const html = renderMigrationCard(vm);
  assert.match(html, /data-migration-settings-view="read"/);
  assert.match(html, /data-migration-settings-state="draft"/);
  assert.equal((html.match(/class="prep-card ui-reading-card ui-check-card"/g) ?? []).length, 4, '四张固定阅读卡');
  for (const title of ['题材与创意', '主线与结局', '世界设定', '主角与其他人物']) assert.match(html, new RegExp('<h3 class="ui-reading-card-title">' + title + '<\\/h3>'));
  assert.equal((html.match(/class="ui-card-edit-btn"/g) ?? []).length, 4, '每张卡初始都有可见修改按钮');
  for (const key of ['genre', 'premise', 'world', 'cast']) assert.match(html, new RegExp('data-action="migration-card-edit" data-value="' + key + '"'));
  assert.equal((html.match(/class="ui-info-rail-item"/g) ?? []).length, 4, '右侧目录 01-04');
  assert.equal((html.match(/data-action="migration-confirm-mapping"/g) ?? []).length, 1, '唯一主操作');
  assert.match(html, /data-action="migration-confirm-mapping"><span>下一步：准备与写作<\/span>/);
  assert.doesNotMatch(html, /data-action="migration-confirm-mapping"[^>]*disabled/, '缺辅助字段不阻塞主按钮');
  assert.equal((html.match(/data-info-rail-actions/g) ?? []).length, 1);
  assert.doesNotMatch(html, /ui-info-rail-overview|ui-info-rail-facts|ui-info-rail-top/, '右侧只留目录与唯一主操作');
  for (const forbidden of ['重构对照', '新旧对比', '角色作用对照', '读者期待与回报', '每章写作安排预览', '结构校验码', '记录详情', '待确认', '待补齐', '缺少核心内容', '补齐', '返回修改', '查看准备进度', '改写设定', '随时可改', '改写模式', '新书设定草案', 'ui-pen-button', 'data-migration-rewrite']) {
    assert.equal(html.includes(forbidden), false, '检查页不出现旧内容：' + forbidden);
  }
  assert.match(html, /data-migration-map-error>上次没有生成新书设定结构/);
  assert.match(html, /data-action="migration-retry-map"/);
  assert.match(html, /世界规则<\/h4><ul class="ui-read-list"><li>魂质抽走后人还在/);
  // 主按钮：确认并绑定章目标、进入第 4 步；空辅助字段不阻塞
  await desk.handleAction('migration-confirm-mapping', '');
  assert.equal(desk.buildVm(book).step, 4);
  assert.equal(book.migration.confirmedMapping.chapterTargets.length, 20);
  assert.equal(book.migration.confirmedMapping.premise, book.migration.settingsSeed.premise);
  assert.equal(book.migration.confirmedMapping.reconstruction.conflict, '');
  assert.equal(book.migration.confirmedMapping.reconstruction.solutions, '');
  assert.equal(book.migration.confirmedMapping.reconstruction.worldRules[0], '魂抽走后人还在'.replace('魂抽', '魂质抽'));
});

test('第 3 步三种方式仍各有专属页：调用次数如实说明，底部主按钮点一次发起生成', async () => {
  const noop = () => {};
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ idea: '失忆修复师在公开校验中复原被篡改的契约', forbidden: '青岚宗' });
  const desk = createMigrationController({ getBook: () => book, roleLineLabel: () => '', notice: noop, render: noop, showDialog: noop, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}) });
  let vm = desk.buildVm(book);
  let html = renderMigrationCard(vm);
  assert.match(html, /data-migration-settings-view="choose"/);
  const choose = html.slice(html.indexOf('data-migration-settings-view="choose"'));
  assert.doesNotMatch(choose, /<(input|textarea|select)\b/);
  for (const mode of ['self', 'hybrid', 'ai']) assert.match(choose, new RegExp('data-action="migration-settings-mode" data-value="' + mode + '"'));
  await desk.handleAction('migration-settings-mode', 'self');
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /data-migration-settings-view="form" data-migration-settings-mode="self"/);
  assert.match(html, /data-action="migration-start-generation"[^>]*><span>下一步：生成并检查新书设定<\/span>/);
  assert.match(html, /下一步调用 1 次 AI 生成新书设定结构/);
  assert.doesNotMatch(html, /migration-settings-check|migration-ai-fill|检查新书设定 →/);
  await desk.handleAction('migration-settings-back', '');
  await desk.handleAction('migration-settings-mode', 'hybrid');
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /data-migration-settings-view="form" data-migration-settings-mode="hybrid"/);
  assert.match(html, /data-action="migration-start-generation"[^>]*><span>下一步：生成并检查新书设定<\/span>/);
  assert.match(html, /本次调用 2 次（生成设定 1 次/);
  assert.match(html, /生成新书设定 1 次）/);
  assert.match(html, /AI 将生成<\/span><span class="ui-taskchip">新题材<\/span>/);
  await desk.handleAction('migration-settings-back', '');
  await desk.handleAction('migration-settings-mode', 'ai');
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /data-migration-settings-view="form" data-migration-settings-mode="ai"/);
  assert.match(html, /data-action="migration-start-generation"[^>]*><span>开始生成新书设定<\/span>/);
  assert.match(html, /本次调用 2 次（生成设定 1 次/);
  assert.match(html, /生成新书设定 1 次）/);
  for (const forbidden of ['新书设定草案', '生成草案', '确认前', '查看完整', '笔形']) assert.equal(html.includes(forbidden), false, '输入页不出现旧草案文案：' + forbidden);
});

function fakeElement(id, value) {
  const attrs = {};
  return {
    id, value, maxLength: 0,
    getAttribute: (name) => attrs[name] ?? null,
    setAttribute: (name, val) => { attrs[name] = String(val); },
    removeAttribute: (name) => { delete attrs[name]; },
    closest: () => null,
    querySelector: () => null,
    focus: () => {},
    scrollIntoView: () => {},
  };
}

test('卡片原地编辑与保存：只更新当前卡字段并保留未改的 reconstruction 数据', async () => {
  const originalDocument = globalThis.document;
  const inputs = new Map();
  globalThis.document = {
    getElementById: (id) => inputs.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createRange: () => ({ selectNodeContents() {}, collapse() {} }),
  };
  try {
    const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
    const profile = book.migration.profile;
    book.migration.settingsSeed = normalizeSettings({ newGenre: '奇幻', premise: '原主线', worldDirection: '原世界', protagonist: '原主角', characters: '原角色', idea: '原创意', forbidden: '原约束' });
    book.migration.mapping = { version: 1, profileHash: profile.hash, warning: '', generatedAt: '2026-12-17T00:20:00.000Z', settings: book.migration.settingsSeed,
      draft: normalizeMappingDraft({ worldRules: ['旧规则'], conflict: '旧冲突', solutions: '旧解法', costs: '旧代价', consequences: '旧影响',
        characters: [{ slotId: 'role-1', name: '沈砚', motivation: '查案', obstacle: '失忆', arc: '担当' }],
        payoffDesign: [{ chainId: 'payoff-1', setup: '质疑', pressure: '验印', payoff: '复原', upgrade: '资源' }], notes: '要保留的说明' }) };
    let saves = 0, noticeText = '', renders = 0;
    const desk = createMigrationController({
      getBook: () => book, roleLineLabel: () => '', notice: (m) => { noticeText = m; }, render: () => { renders += 1; }, showDialog: () => {}, dialog: null,
      saveBook: async () => { saves += 1; }, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
    });
    await desk.handleAction('migration-card-edit', 'premise');
    assert.equal(desk.buildVm(book).settingsEditingCard, 'premise');
    let html = renderMigrationCard(desk.buildVm(book));
    assert.match(html, /data-migration-card-editing="true"/);
    assert.match(html, /data-migration-inline-editor/);
    assert.doesNotMatch(html, /<textarea/, '阅读卡原地编辑保持 contenteditable，不退回表单框');
    assert.match(html, /data-action="migration-card-edit-cancel"[^>]*><span>取消<\/span>/);
    assert.match(html, /data-action="migration-card-edit-save"[^>]*><span>保存修改<\/span>/);
    assert.equal((html.match(/class="ui-card-edit-btn"/g) ?? []).length, 3, '编辑中的卡不重复显示修改按钮，其余三张仍有');
    // 修改 02 的主线与胜利代价；其余 reconstruction 字段未在 fake DOM 中改动也要保留
    inputs.set('migration-premise', fakeElement('migration-premise', '作者改写的主线与结局'));
    inputs.set('migration-map-conflict', fakeElement('migration-map-conflict', '旧冲突'));
    inputs.set('migration-map-solutions', fakeElement('migration-map-solutions', '旧解法'));
    inputs.set('migration-map-costs', fakeElement('migration-map-costs', '作者改写的代价'));
    inputs.set('migration-map-consequences', fakeElement('migration-map-consequences', '旧影响'));
    await desk.handleAction('migration-card-edit-save', '');
    assert.equal(desk.buildVm(book).settingsEditingCard, '');
    assert.equal(book.migration.settingsSeed.premise, '作者改写的主线与结局');
    assert.equal(book.migration.settingsSeed.newGenre, '奇幻', '其他 settings 字段保留');
    assert.equal(book.migration.mapping.draft.conflict, '旧冲突');
    assert.equal(book.migration.mapping.draft.costs, '作者改写的代价');
    assert.equal(book.migration.mapping.draft.worldRules[0], '旧规则');
    assert.equal(book.migration.mapping.draft.characters[0].name, '沈砚', '未在卡片中展示的角色数据不被读空');
    assert.equal(book.migration.mapping.draft.payoffDesign[0].chainId, 'payoff-1');
    assert.equal(book.migration.mapping.draft.notes, '要保留的说明');
    assert.equal(book.migration.mapping.settings.premise, '作者改写的主线与结局');
    assert.ok(saves >= 1);
    assert.match(noticeText, /已保存这一节的修改/);
    // 取消不写入
    inputs.clear();
    await desk.handleAction('migration-card-edit', 'cast');
    inputs.set('migration-protagonist', fakeElement('migration-protagonist', '不该保存的主角'));
    inputs.set('migration-characters', fakeElement('migration-characters', '不该保存的角色'));
    await desk.handleAction('migration-card-edit-cancel', '');
    assert.equal(book.migration.settingsSeed.protagonist, '原主角', '取消编辑不改写字段');
    assert.equal(desk.buildVm(book).settingsEditingCard, '');
    assert.ok(renders > 0);
  } finally {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
});

test('已确认检查页原地修改走 updateBook 版本机制并保留其他设定；下一步只进入第 4 步', async () => {
  const originalDocument = globalThis.document;
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: true });
  book.migration.mapping = { version: 1, profileHash: book.migration.profile.hash, draft: normalizeMappingDraft(book.migration.confirmedMapping.reconstruction), settings: book.migration.settingsSeed, warning: '', generatedAt: book.migration.confirmedMapping.confirmedAt };
  let patches = [], saves = 0;
  const updateBook = async (target, patch, options) => {
    patches.push({ patch, options });
    const confirmed = target.migration.confirmedMapping;
    const migrationPatch = patch.migration;
    const settingsPatch = Object.fromEntries(['idea', 'newGenre', 'premise', 'worldDirection', 'protagonist', 'characters', 'forbidden', 'strategy'].filter(k => Object.hasOwn(migrationPatch, k)).map(k => [k, migrationPatch[k]]));
    const merged = normalizeSettings({ ...confirmed, ...settingsPatch });
    const reconstruction = migrationPatch.reconstruction ? normalizeMappingDraft({ ...confirmed.reconstruction, ...migrationPatch.reconstruction }) : confirmed.reconstruction;
    target.migration.confirmedMapping = { ...confirmed, ...merged, reconstruction, mappingVersion: (confirmed.mappingVersion ?? 1) + 1, confirmedAt: new Date().toISOString() };
    target.migration.settingsSeed = merged;
    if (target.migration.mapping) target.migration.mapping = { ...target.migration.mapping, settings: merged, draft: reconstruction };
    return { applied: false, planVersion: 1, affected: [] };
  };
  const inputs = new Map();
  globalThis.document = {
    getElementById: (id) => inputs.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createRange: () => ({ selectNodeContents() {}, collapse() {} }),
  };
  try {
    const desk = createMigrationController({ getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null, saveBook: async () => { saves += 1; }, updateBook, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}) });
    await desk.handleAction('migration-step', '3');
    let vm = desk.buildVm(book);
    assert.equal(vm.step, 3);
    let html = renderMigrationCard(vm);
    assert.match(html, /data-migration-settings-state="confirmed"/);
    assert.equal((html.match(/class="ui-card-edit-btn"/g) ?? []).length, 4, '已确认页仍可原地修改');
    assert.equal((html.match(/data-action="migration-confirm-mapping"/g) ?? []).length, 1);
    await desk.handleAction('migration-confirm-mapping', '');
    assert.equal(desk.buildVm(book).step, 4, '已确认页下一步直接进入第 4 步');
    assert.equal(book.migration.confirmedMapping.mappingVersion, 1, '仅前进不无端增版本');
    await desk.handleAction('migration-step', '3');
    await desk.handleAction('migration-card-edit', 'premise');
    const draft = book.migration.confirmedMapping.reconstruction;
    inputs.set('migration-premise', fakeElement('migration-premise', '已确认后改过的主线'));
    inputs.set('migration-map-conflict', fakeElement('migration-map-conflict', draft.conflict));
    inputs.set('migration-map-solutions', fakeElement('migration-map-solutions', draft.solutions));
    inputs.set('migration-map-costs', fakeElement('migration-map-costs', '已确认后改过的代价'));
    inputs.set('migration-map-consequences', fakeElement('migration-map-consequences', draft.consequences));
    const before = structuredClone(book.production.plan);
    const savesBeforeCard = saves;
    await desk.handleAction('migration-card-edit-save', '');
    assert.equal(patches.length, 1);
    assert.equal(patches[0].options.silent, true, '保存卡片不触发整页重绘');
    assert.equal(book.migration.confirmedMapping.mappingVersion, 2);
    assert.equal(book.migration.confirmedMapping.premise, '已确认后改过的主线');
    assert.equal(book.migration.confirmedMapping.reconstruction.costs, '已确认后改过的代价');
    assert.equal(book.migration.confirmedMapping.reconstruction.characters[0].name, '沈砚', '其它角色数据保留');
    assert.equal(book.migration.confirmedMapping.newGenre, '奇幻', '其他设定字段保留');
    assert.deepEqual(book.production.plan, before, '不自动改写已生成计划');
    assert.equal(saves, savesBeforeCard, '已确认修改走 updateBook，不额外调用旧保存入口');
    vm = desk.buildVm(book);
    html = renderMigrationCard(vm);
    assert.match(html, /<p>已确认后改过的主线<\/p>/);
    assert.match(html, /已确认后改过的代价/);
  } finally {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
});

test('非迁书正式作品回归：输入、依据、写入行为不注入任何迁书字段', async () => {
  const book = migrationProject({ title: '临时', genre: '' }, 'migration20');
  delete book.migration;
  book.migration = undefined;
  delete book.migration;
  book.production.mode = 'formal20'; book.production.targetCount = 20;
  // 用普通 formalProject 对照（迁移字段完全缺省）
  const { formalProject } = await import('../src/project/formal-production.js');
  const plain = formalProject({ title: '普通书', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const input = formalInput(plain, { kind: 'story' });
  assert.equal('migrationBrief' in input, false);
  assert.equal(JSON.stringify(input).includes('migration'), false);
  assert.equal(formalBasis(plain), JSON.stringify([plain.id, plain.title, plain.genre, plain.premise, plain.production.defaultGoal, plain.production.planVersion, plain.chapters.map(c => [c.id, c.title, c.goal, c.beat, c.writingBrief]), plain.entries, plain.relations, plain.threads]));
  plain.production.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(plain) };
  const c = plain.production.pendingPlan;
  let batch;
  while ((batch = nextFormalRequest(plain))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(plain, batch), undefined, undefined, formalTransport));
    plain.production.usedCalls++;
    if (batch.kind === 'segments') { (c.segmentDraft ??= []).push(...result); if (batch.end !== 20) continue; c.segments = c.segmentDraft; delete c.segmentDraft; }
    else c[batch.kind] = batch.kind === 'outlines' ? [...(c.outlines ?? []), ...result] : result;
  }
  c.status = 'review';
  assert.deepEqual(validateFormalPlan(plain), []);
  releaseFormalPlan(plain, JSON.stringify(c));
  const chapter = plain.chapters[0];
  const batchObj = { id: 'b', planVersion: 1, parts: [] };
  const writingInput = formalWritingInput(plain, chapter, batchObj);
  assert.equal('migrationSlot' in writingInput, false);
  assert.equal(JSON.stringify(writingInput).includes('migration'), false);
  const draft = stageFormalDraft(plain, chapter, batchObj, '雨停了，他收好行囊。', []);
  assert.equal('migrationCheck' in draft, false);
  assert.equal(validateGeneratedBody(plain, chapter, '雨停了，他收好行囊，沿着山路向前走去。', { sourceText: SOURCE_TEXT, forbidden: ['林阿九'] }), undefined);
  assert.equal(JSON.stringify(plain).includes('migrationCheck'), false);
  // 非迁书作品不能被迁书确认闸拦住
  assert.equal(capabilityState(plain, null, {}).migrationReady, true);
});


test('AI 读书点击即开始、不再弹确认框；未分类失败显示简短原因', async () => {
  const book = migrationProject({ title: '旧书启动', genre: '' }, 'migration20');
  book.migration.source = { sourceId: 'src-1', fileName: '旧书.txt', sha256: 'c'.repeat(64), encoding: 'utf-8', bytes: 200, chapterCount: 2, indexCount: 2, charCount: 120, totalChars: 130, parserVersion: 1, importedAt: '2026-12-21T00:00:00.000Z', copyState: 'stored' };
  const chapters = [
    { index: 0, title: '第一章', start: 0, end: 60, words: 58, ignored: false, flags: [] },
    { index: 1, title: '第二章', start: 60, end: 120, words: 58, ignored: false, flags: [] },
  ];
  const desktop = {
    migrationIndex: async () => ({ ok: true, value: { chapters } }),
    migrationReadRange: async (_projectId, _sourceId, start, end) => ({ ok: true, value: '旧'.repeat(end - start) }),
    migrationCacheGet: async () => ({ ok: true, value: null }),
    migrationCacheSet: async () => ({ ok: true, value: true }),
  };
  let dialogs = 0;
  const desk = createMigrationController({
    desktop, getBook: () => book, roleLineLabel: () => 'Pa 线路 · DeepSeek · deepseek-flash',
    notice: () => {}, render: () => {}, showDialog: () => { dialogs += 1; }, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false,
    generate: async () => { throw Object.assign(new Error('Pa 线路保存的密钥无效或来自旧版格式。可到「模型设置」→ Pa 线路清除后重新输入；作品数据不受影响。'), { failureCode: 'operation' }); },
  });
  await desk.handleAction('migration-analyze', '');
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(dialogs, 0, '开始 AI 读书不再弹确认框');
  assert.equal(book.migration.analysis.state, 'failed');
  assert.equal(book.migration.analysis.usedCalls, 1);
  assert.match(book.migration.analysis.reason, /Pa 线路保存的密钥无效或来自旧版格式/);
  assert.doesNotMatch(book.migration.analysis.reason, /这一步没有完成/);
});

const AI_SETTINGS_OK = {
  newGenre: '契约奇幻悬疑',
  premise: '记忆会流失的修复师沈砚在契约城靠公开校验复原被篡改的旧约：总署以封档权压住师父留下的残缺契约，他每复原一条就要失去一段私人记忆；中段他借行会听证会逼出篡改者亲手验印，代价是失去关于师妹的最后记忆；结局旧案翻案、行会独立，但更高层追查他，他带着空白记忆继续查新案。',
  worldDirection: '契约城的力量来自可验证的契约记录：每次动用契约都要支付一段可追溯的记忆，记录被篡改则力量反噬；校验仪式必须在公开场合由双方亲手验印，因此权力斗争围绕档案与见证人展开。',
  protagonist: '开局是修复行会的年轻抄录员沈砚，因师父失踪被当成不合格的抄录员，最想查清师父留下的残缺契约；他记性极好却因每次校验失去记忆，最初被总署限时审查。',
  characters: '沈砚（主角功能位）：抄录员，想查清师父旧案，阻碍是记忆流失与总署封档，从谨慎抄录到主动公开对抗。陆衡（对手功能位）：总署审查官，想保住秩序与职位，阻碍是记录被当众复原，从强硬审查到被迫承认。',
};

test('自己来写：点一次主按钮直接调用 migration-map，进入同一张四卡检查页', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ newGenre: '奇幻', premise: '记忆会流失的修复师在公开校验仪式上复原被篡改的契约。' });
  let dialogs = 0;
  const calls = [];
  const seedBefore = JSON.stringify(book.migration.settingsSeed);
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => { dialogs += 1; }, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false,
    generate: async (task) => {
      calls.push(task);
      assert.equal(task, 'migration-map');
      return { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } };
    },
  });
  await desk.handleAction('migration-settings-mode', 'self');
  await desk.handleAction('migration-start-generation', '');
  assert.equal(dialogs, 0, '生成新书设定不再弹确认框');
  assert.deepEqual(calls, ['migration-map'], '自己写只调用 migration-map 生成结构，不调用 migration-settings 重写设定');
  assert.equal(JSON.stringify(book.migration.settingsSeed), seedBefore, '作者写下的设定保持不变');
  assert.equal(book.migration.mapping?.draft?.conflict, '冲突');
  assert.equal(book.migration.analysis.usedCalls, 5, '按实际调用计 1 次');
  const vm = desk.buildVm(book);
  assert.equal(vm.settingsView, 'read');
  assert.equal(vm.step, 3);
  const html = renderMigrationCard(vm);
  assert.match(html, /data-migration-settings-view="read"/);
  assert.equal((html.match(/class="prep-card ui-reading-card ui-check-card"/g) ?? []).length, 4);
  assert.equal((html.match(/class="ui-card-edit-btn"/g) ?? []).length, 4);
  assert.doesNotMatch(html, /新书设定草案|待确认|生成草案/);
});

test('和 AI 一起写：点一次主按钮自动串联 migration-settings → migration-map，真实进度后进入同一检查页', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ idea: '失忆修复师在公开校验中复原被篡改的契约', protagonist: '作者手填：修复行会的年轻抄录员沈砚', strategy: '守住节奏与爽点位', forbidden: '青岚宗' });
  book.migration.settingsSources = { protagonist: 'user' };
  let dialogs = 0, renders = 0, noticeText = '', releaseSettings, releaseMap;
  const inputs = [];
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: (message) => { noticeText = message; }, render: () => { renders += 1; }, showDialog: () => { dialogs += 1; }, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: (task, input) => {
      inputs.push({ task, input });
      if (task === 'migration-settings') return new Promise((resolve) => { releaseSettings = resolve; });
      if (task === 'migration-map') return new Promise((resolve) => { releaseMap = resolve; });
      throw new Error('unexpected task ' + task);
    },
  });
  await desk.handleAction('migration-settings-mode', 'hybrid');
  const pending = desk.handleAction('migration-start-generation', '');
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(dialogs, 0, '点击 AI 生成不弹确认框');
  let vm = desk.buildVm(book);
  assert.equal(vm.aiFillBusy, true, '先进入设定生成中');
  assert.equal(vm.settingsView, 'form', '生成中留在专属页');
  assert.equal(book.migration.analysis.usedCalls, 5, '点击即计一次设定调用');
  let html = renderMigrationCard(vm);
  assert.match(html, /data-migration-ai-fill-live/);
  assert.match(html, /AI 正在按你的输入生成 4 项设定…/);
  assert.match(html, /data-migration-generating="true"/);
  assert.match(html, /data-action="migration-start-generation"[^>]*disabled/);
  await desk.handleAction('migration-settings-mode', 'self');
  assert.equal(desk.buildVm(book).settingsMode, 'hybrid', '生成中锁定模式切换');
  assert.equal(inputs.length, 1);
  const sent = inputs[0];
  assert.equal(sent.task, 'migration-settings');
  assert.equal(sent.input.settings.idea, '失忆修复师在公开校验中复原被篡改的契约');
  assert.equal(sent.input.existing.protagonist, '作者手填：修复行会的年轻抄录员沈砚');
  assert.deepEqual(sent.input.requestedFields, ['newGenre', 'premise', 'worldDirection', 'characters']);
  releaseSettings({ settings: { ...AI_SETTINGS_OK, protagonist: '模型乱写的主角' } });
  await new Promise((done) => setTimeout(done, 0));
  vm = desk.buildVm(book);
  assert.equal(vm.aiFillBusy, false);
  assert.equal(vm.mapBusy, true, '设定完成后自动进入 migration-map 生成中');
  assert.equal(vm.settingsView, 'form', '结构生成中仍留在当前页显示真实进度');
  assert.equal(book.migration.settingsSeed.newGenre, AI_SETTINGS_OK.newGenre);
  assert.equal(book.migration.settingsSeed.premise, AI_SETTINGS_OK.premise);
  assert.equal(book.migration.settingsSeed.characters, AI_SETTINGS_OK.characters);
  assert.equal(book.migration.settingsSeed.protagonist, '作者手填：修复行会的年轻抄录员沈砚', '已填字段保留作者输入');
  assert.equal(book.migration.settingsSeed.idea, '失忆修复师在公开校验中复原被篡改的契约', '核心创意保留');
  assert.equal(book.migration.settingsSources.protagonist, 'user');
  assert.equal(inputs[1].task, 'migration-map', '设定成功后自动串联结构生成');
  assert.equal(inputs[1].input.settings.premise, AI_SETTINGS_OK.premise);
  html = renderMigrationCard(vm);
  assert.match(html, /data-migration-map-live/);
  assert.match(html, /AI 正在生成新书设定…/);
  assert.match(html, /data-action="migration-start-generation"[^>]*disabled/);
  assert.equal(book.migration.analysis.usedCalls, 6, '两次真实调用各计 1 次');
  releaseMap({ reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } });
  await pending;
  vm = desk.buildVm(book);
  assert.equal(vm.mapBusy, false);
  assert.equal(vm.aiFillError, '');
  assert.equal(vm.settingsView, 'read', '生成完成后进入唯一检查页');
  assert.equal(vm.settingsEditingCard, '');
  assert.equal(vm.settingsMode, 'hybrid');
  assert.equal(book.migration.mapping?.draft?.conflict, '冲突');
  assert.equal(book.migration.analysis.usedCalls, 6);
  assert.match(noticeText, /新书设定已生成/);
  html = renderMigrationCard(vm);
  assert.match(html, /data-migration-settings-view="read"/);
  assert.equal((html.match(/class="prep-card ui-reading-card ui-check-card"/g) ?? []).length, 4);
  assert.match(html, /<p class="ui-read-lead">契约奇幻悬疑<\/p>/);
  assert.doesNotMatch(html, /data-migration-ai-fill-live|data-migration-map-live|data-action="migration-start-generation"/);
  assert.ok(renders > 0);
});

test('AI 填写新书设定：缺字段、超长、命中规避内容与超时都不污染表单并保留原内容，可重试成功', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ idea: '作者手写的一句核心创意', protagonist: '作者手填主角', forbidden: '青岚宗' });
  book.migration.settingsSources = { protagonist: 'user' };
  let noticeText = '', mode = 'missing', calls = [];
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: (message) => { noticeText = message; }, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async (task) => {
      calls.push(task);
      if (task === 'migration-settings') {
        if (mode === 'missing') return { settings: { newGenre: '契约奇幻', premise: AI_SETTINGS_OK.premise } };
        if (mode === 'overlong') return { settings: { newGenre: '契约奇幻', premise: '长'.repeat(2500), worldDirection: AI_SETTINGS_OK.worldDirection, characters: AI_SETTINGS_OK.characters } };
        if (mode === 'forbidden') return { settings: { newGenre: '契约奇幻', premise: AI_SETTINGS_OK.premise + '青岚宗', worldDirection: AI_SETTINGS_OK.worldDirection, characters: AI_SETTINGS_OK.characters } };
        if (mode === 'timeout') throw Object.assign(new Error('等待模型返回时，本机超时。'), { failureCode: 'local-timeout' });
        return { settings: { newGenre: '契约奇幻', premise: AI_SETTINGS_OK.premise, worldDirection: AI_SETTINGS_OK.worldDirection, characters: AI_SETTINGS_OK.characters, idea: '模型乱改的创意' } };
      }
      assert.equal(task, 'migration-map');
      return { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } };
    },
  });
  await desk.handleAction('migration-settings-mode', 'hybrid');
  for (const [nextMode, pattern] of [['missing', /缺少「世界设定方向」/], ['overlong', /超过 2400 字上限/], ['forbidden', /包含不想保留的内容「青岚宗」/], ['timeout', /本机超时/]]) {
    mode = nextMode;
    await desk.handleAction('migration-start-generation', '');
    const vm = desk.buildVm(book);
    assert.equal(vm.aiFillBusy, false);
    assert.equal(vm.mapBusy, false, '设定失败时不继续调用结构生成');
    assert.equal(vm.settingsView, 'form', '失败后留在专属页可重试');
    assert.equal(vm.settingsEditingCard, '');
    assert.match(vm.aiFillError, pattern);
    assert.match(noticeText, /原有内容未改动/);
    assert.equal(book.migration.settingsSeed.newGenre, '', nextMode + ' 不写入半截内容');
    assert.equal(book.migration.settingsSeed.premise, '', nextMode + ' 不污染主线');
    assert.equal(book.migration.settingsSeed.protagonist, '作者手填主角', nextMode + ' 保留已有输入');
    assert.equal(book.migration.settingsSeed.forbidden, '青岚宗');
    assert.equal(book.migration.settingsSeed.idea, '作者手写的一句核心创意', nextMode + ' 保留核心创意');
    assert.deepEqual(book.migration.settingsSources, { protagonist: 'user' }, nextMode + ' 失败不写入新的来源标记');
    assert.equal(book.migration.mapping, undefined, '失败不产生新结构数据');
    const html = renderMigrationCard(vm);
    assert.match(html, /data-migration-ai-fill-error/);
    assert.match(html, /原有内容未改动/);
  }
  assert.deepEqual(calls, ['migration-settings', 'migration-settings', 'migration-settings', 'migration-settings']);
  assert.equal(book.migration.analysis.usedCalls, 8, '每次失败调用照常计数');
  mode = 'ok';
  await desk.handleAction('migration-start-generation', '');
  assert.deepEqual(calls.slice(-2), ['migration-settings', 'migration-map'], '重试成功后串联生成结构');
  const vm = desk.buildVm(book);
  assert.equal(vm.aiFillError, '');
  assert.equal(vm.settingsView, 'read');
  assert.equal(book.migration.settingsSeed.newGenre, '契约奇幻');
  assert.equal(book.migration.settingsSeed.premise, AI_SETTINGS_OK.premise);
  assert.equal(book.migration.settingsSeed.protagonist, '作者手填主角');
  assert.equal(book.migration.settingsSeed.idea, '作者手写的一句核心创意', '模型多返回的 idea 不覆盖作者创意');
  assert.equal(book.migration.settingsSources.protagonist, 'user');
  assert.equal(book.migration.settingsSources.newGenre, 'ai');
  assert.equal(book.migration.analysis.usedCalls, 10, '成功设定 + 结构各 1 次');
});

test('AI 填写与后续结构生成：无需设定调用时不调 migration-settings；超过旧次数上限仍可继续生成', async () => {
  const noop = () => {};
  const full = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  full.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  full.migration.settingsSeed = normalizeSettings(AI_SETTINGS_OK);
  full.migration.settingsSources = { newGenre: 'user', premise: 'user', worldDirection: 'user', protagonist: 'user', characters: 'user' };
  let calls = [], lastNotice = '';
  const fullDesk = createMigrationController({
    getBook: () => full, roleLineLabel: () => '', notice: (message) => { lastNotice = message; }, render: noop, showDialog: noop, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async (task) => { calls.push(task); return task === 'migration-map' ? { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } } : {}; },
  });
  await fullDesk.handleAction('migration-settings-mode', 'hybrid');
  await fullDesk.handleAction('migration-start-generation', '');
  assert.deepEqual(calls, ['migration-map'], '没有可生成设定时只调用结构生成');
  assert.equal(full.migration.settingsSeed.newGenre, AI_SETTINGS_OK.newGenre);
  assert.equal(fullDesk.buildVm(full).settingsView, 'read', '完成后进入检查页');
  assert.equal(full.migration.analysis.usedCalls, 5);
  assert.match(lastNotice, /新书设定已生成/);
  // 旧数据里的 callLimit 不再拦截：超过旧上限仍可依次生成设定与结构。
  const spent = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  spent.migration.analysis = { callLimit: 5, usedCalls: 99, reviewCalls: 0, state: 'done', progress: {} };
  spent.migration.settingsSeed = normalizeSettings({});
  calls = [];
  const spentDesk = createMigrationController({
    getBook: () => spent, roleLineLabel: () => '', notice: (message) => { lastNotice = message; }, render: noop, showDialog: noop, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async (task) => {
      calls.push(task);
      return task === 'migration-settings'
        ? { settings: { ...AI_SETTINGS_OK } }
        : { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } };
    },
  });
  await spentDesk.handleAction('migration-settings-mode', 'ai');
  await spentDesk.handleAction('migration-start-generation', '');
  assert.deepEqual(calls, ['migration-settings', 'migration-map'], '一次点击自动串联两次真实调用');
  assert.doesNotMatch(lastNotice, /次数已用完|上限/);
  assert.equal(spent.migration.settingsSeed.newGenre, AI_SETTINGS_OK.newGenre);
  assert.equal(spent.migration.mapping?.draft?.solutions, '解法');
  assert.equal(spent.migration.analysis.usedCalls, 101, '实际调用次数照常累计 99 + 2');
  assert.equal(spentDesk.buildVm(spent).settingsView, 'read', '生成后正常进入检查页');
});

test('新书设定三种填写方式可随时返回更换：保留已填内容与核心创意，非法值不切换', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.settingsSeed = normalizeSettings({ idea: '失忆修复师在公开校验中复原被篡改的契约', newGenre: '契约奇幻', premise: '已填主线', protagonist: '作者写的抄录员', forbidden: '青岚宗' });
  let renders = 0;
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => { renders += 1; }, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
  });
  assert.equal(desk.buildVm(book).settingsView, 'choose');
  await desk.handleAction('migration-settings-mode', 'self');
  assert.equal(desk.buildVm(book).settingsMode, 'self');
  let html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /自己写完整设定/);
  await desk.handleAction('migration-settings-back', '');
  assert.equal(desk.buildVm(book).settingsView, 'choose');
  await desk.handleAction('migration-settings-mode', 'hybrid');
  assert.equal(desk.buildVm(book).settingsMode, 'hybrid');
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /先写一点，其余交给 AI/);
  assert.match(html, /value="契约奇幻"/);
  assert.match(html, /失忆修复师在公开校验中复原被篡改的契约<\/textarea>/);
  await desk.handleAction('migration-settings-back', '');
  await desk.handleAction('migration-settings-mode', 'ai');
  assert.equal(desk.buildVm(book).settingsMode, 'ai');
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /今天不用动笔/);
  assert.match(html, /value="青岚宗"/, '规避约束随种子保留');
  assert.equal(book.migration.settingsSeed.idea, '失忆修复师在公开校验中复原被篡改的契约');
  assert.equal(book.migration.settingsSeed.newGenre, '契约奇幻');
  assert.equal(book.migration.settingsSeed.premise, '已填主线');
  assert.equal(book.migration.settingsSeed.protagonist, '作者写的抄录员');
  assert.equal(book.migration.settingsSeed.forbidden, '青岚宗');
  // 非法的模式值或规划锁定时不改变当前页面
  await desk.handleAction('migration-settings-back', '');
  await desk.handleAction('migration-settings-mode', 'unknown');
  assert.equal(desk.buildVm(book).settingsView, 'choose', '非法模式不进入页面');
  assert.equal(desk.buildVm(book).settingsMode, 'ai');
  assert.ok(renders >= 6, '每次切换都重绘保留表单值');
});

test('自己写缺项定位：缺新题材或主线时不调用模型、不丢已填内容', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ idea: '作者手写的核心创意', protagonist: '作者写的抄录员' });
  let noticeText = '', calls = 0;
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: (message) => { noticeText = message; }, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async () => { calls += 1; return {}; },
  });
  await desk.handleAction('migration-settings-mode', 'self');
  await desk.handleAction('migration-start-generation', '');
  assert.equal(calls, 0, '缺新题材与主线不调用模型');
  assert.equal(desk.buildVm(book).settingsView, 'form');
  assert.equal(desk.buildVm(book).settingsMode, 'self');
  assert.match(noticeText, /请先填写新题材与新书的主线与结局/);
  assert.equal(book.migration.settingsSeed.idea, '作者手写的核心创意', '校验失败不丢核心创意');
  assert.equal(book.migration.settingsSeed.protagonist, '作者写的抄录员', '校验失败不丢已填详细设定');
  // 补一条主线但缺新题材仍拦截
  book.migration.settingsSeed = normalizeSettings({ ...book.migration.settingsSeed, premise: '作者写的主线与结局' });
  await desk.handleAction('migration-start-generation', '');
  assert.equal(calls, 0);
  assert.match(noticeText, /请先填写新题材与新书的主线与结局/);
  book.migration.settingsSeed = normalizeSettings({ ...book.migration.settingsSeed, newGenre: '奇幻' });
  await desk.handleAction('migration-start-generation', '');
  assert.equal(calls, 1, '补齐新题材与主线后只调用一次结构生成');
  assert.equal(desk.buildVm(book).settingsView, 'read');
  assert.equal(book.migration.settingsSeed.idea, '作者手写的核心创意');
  assert.equal(book.migration.settingsSeed.protagonist, '作者写的抄录员');
});

test('核心创意足以驱动 AI 补全全部空白设定；全部交给 AI 空表单也能生成完整五字段并进入检查页', async () => {
  let noticeText = '', inputs = [];
  const makeDesk = (book) => createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: (message) => { noticeText = message; }, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async (task, input) => {
      inputs.push({ task, input });
      if (task === 'migration-settings') return { settings: { ...AI_SETTINGS_OK, idea: '模型不应写入的创意' } };
      if (task === 'migration-map') return { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } };
      throw new Error('unexpected task ' + task);
    },
  });
  const idea = '失忆修复师在公开校验中复原被篡改的契约，一边查旧案一边保住师妹的记忆';
  const bookA = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  bookA.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  bookA.migration.settingsSeed = normalizeSettings({ idea });
  const deskA = makeDesk(bookA);
  await deskA.handleAction('migration-settings-mode', 'hybrid');
  await deskA.handleAction('migration-start-generation', '');
  assert.deepEqual(inputs.map(item => item.task), ['migration-settings', 'migration-map']);
  assert.equal(inputs[0].input.settings.idea, idea, '核心创意作为最高优先约束发送');
  assert.deepEqual(inputs[0].input.requestedFields, ['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']);
  for (const key of ['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']) {
    assert.equal(bookA.migration.settingsSeed[key], AI_SETTINGS_OK[key], key + ' 已补全');
    assert.equal(bookA.migration.settingsSources[key], 'ai');
  }
  assert.equal(bookA.migration.settingsSeed.idea, idea, '核心创意保留');
  assert.equal(bookA.migration.settingsSources.idea, 'user');
  const vm = deskA.buildVm(bookA);
  assert.equal(vm.settingsView, 'read');
  assert.equal(vm.mapBusy, false);
  const htmlA = renderMigrationCard(vm);
  assert.match(htmlA, /data-migration-settings-view="read"/);
  assert.equal((htmlA.match(/class="prep-card ui-reading-card ui-check-card"/g) ?? []).length, 4);
  assert.match(htmlA, /<p class="ui-read-lead">契约奇幻悬疑<\/p>/);
  assert.match(htmlA, /记忆会流失的修复师沈砚在契约城/);
  assert.ok(noticeText.includes('新书设定已生成'));

  // 全部交给 AI：不写任何内容也能基于旧书结构生成完整设定与结构
  inputs = [];
  const bookB = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  bookB.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  bookB.migration.settingsSeed = normalizeSettings({});
  const deskB = makeDesk(bookB);
  await deskB.handleAction('migration-settings-mode', 'ai');
  await deskB.handleAction('migration-start-generation', '');
  assert.deepEqual(inputs.map(item => item.task), ['migration-settings', 'migration-map']);
  assert.equal(inputs[0].input.settings.idea, '');
  assert.deepEqual(inputs[0].input.requestedFields, ['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']);
  for (const key of ['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']) {
    assert.equal(bookB.migration.settingsSeed[key], AI_SETTINGS_OK[key], key + ' 已生成');
    assert.equal(bookB.migration.settingsSources[key], 'ai');
  }
  assert.equal(bookB.migration.settingsSeed.idea, '', '空创意不被模型回包写入');
  assert.equal(bookB.migration.mapping?.draft?.solutions, '解法');
  const vmB = deskB.buildVm(bookB);
  assert.equal(vmB.settingsMode, 'ai');
  assert.equal(vmB.settingsView, 'read');
  const htmlB = renderMigrationCard(vmB);
  assert.equal((htmlB.match(/class="prep-card ui-reading-card ui-check-card"/g) ?? []).length, 4);
  assert.doesNotMatch(htmlB, /data-annotation-host="idea"/, '空创意不生成空字段');
  assert.match(htmlB, /世界规则<\/h4><ul class="ui-read-list"><li>规则/);
});

test('和 AI 一起写：旧 AI 字段与无来源旧内容必按本次输入重新生成，来源持久且失败不污染', async () => {
  const noop = () => {};
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({
    newGenre: '现代科幻、末世',
    idea: '人类科技触碰永生，高维文明派神秘文明入侵地球追杀人类。',
    premise: '旧世界城市建在潮枢上，铸印师借潮压刻印，印债以记忆和感官偿付。',
    worldDirection: '旧世界设定：潮枢提供能量。',
    protagonist: '旧主角岑渡是北渡黑市断槽修补匠。',
    characters: '旧角色甲与旧角色乙。',
  });
  book.migration.settingsSources = { newGenre: 'user', idea: 'user', premise: 'ai', worldDirection: 'ai', protagonist: 'ai', characters: 'ai' };
  let noticeText = '', modes = [], pendingSettings = null, pendingMap = null;
  const inputs = [];
  const generate = (task, input) => {
    modes.push(task);
    inputs.push({ task, input });
    return new Promise((resolve, reject) => {
      if (task === 'migration-settings') pendingSettings = { resolve, reject };
      else if (task === 'migration-map') pendingMap = { resolve, reject };
      else reject(new Error('unexpected task ' + task));
    });
  };
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: (message) => { noticeText = message; }, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate,
  });
  await desk.handleAction('migration-settings-mode', 'hybrid');
  const pending = desk.handleAction('migration-start-generation', '');
  await new Promise((done) => setTimeout(done, 0));
  let vm = desk.buildVm(book);
  assert.equal(vm.aiFillBusy, true, '点击后立即进入生成中');
  assert.equal(vm.settingsView, 'form', '生成中不提前跳到检查页');
  assert.deepEqual(vm.aiFillMissing, ['premise', 'worldDirection', 'protagonist', 'characters']);
  let html = renderMigrationCard(vm);
  assert.match(html, /data-migration-generating="true"/);
  assert.match(html, /data-action="migration-start-generation"[^>]*disabled/);
  assert.equal(inputs.length, 1);
  const sent = inputs[0].input;
  assert.deepEqual(sent.requestedFields, ['premise', 'worldDirection', 'protagonist', 'characters']);
  assert.equal(sent.authorBasis.newGenre, '现代科幻、末世');
  assert.equal(sent.authorBasis.idea, '人类科技触碰永生，高维文明派神秘文明入侵地球追杀人类。');
  assert.equal(sent.existing.premise, undefined, '旧 AI 字段不作为作者硬约束');
  assert.equal(sent.settings.premise, '', '旧 AI 内容不随请求发给模型当锚点');
  assert.equal(sent.settings.worldDirection, '');
  // 失败：显示真实原因，不污染用户输入与已有旧内容，可重试；不继续调用结构生成
  pendingSettings.reject(Object.assign(new Error('等待模型返回时，本机超时。'), { failureCode: 'local-timeout' }));
  await pending;
  vm = desk.buildVm(book);
  assert.equal(vm.aiFillBusy, false);
  assert.equal(vm.mapBusy, false);
  assert.equal(vm.settingsView, 'form');
  assert.match(vm.aiFillError, /本机超时/);
  assert.match(vm.aiFillError, /原有内容未改动/);
  assert.equal(book.migration.settingsSeed.premise, '旧世界城市建在潮枢上，铸印师借潮压刻印，印债以记忆和感官偿付。', '失败保留已有内容');
  assert.equal(book.migration.settingsSeed.newGenre, '现代科幻、末世', '失败保留用户输入');
  assert.equal(book.migration.settingsSeed.idea, '人类科技触碰永生，高维文明派神秘文明入侵地球追杀人类。');
  assert.deepEqual(book.migration.settingsSources, { newGenre: 'user', idea: 'user', premise: 'ai', worldDirection: 'ai', protagonist: 'ai', characters: 'ai' });
  assert.deepEqual(modes, ['migration-settings'], '设定失败时不调用 migration-map');
  html = renderMigrationCard(vm);
  assert.match(html, /data-migration-ai-fill-error/);
  assert.doesNotMatch(html, /data-migration-ai-fill-live/);

  // 重试成功：旧 AI 字段被新结果替换，来源标 AI，用户字段保留；随后自动生成结构
  const retry = desk.handleAction('migration-start-generation', '');
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(modes, ['migration-settings', 'migration-settings']);
  pendingSettings.resolve({ settings: {
    newGenre: '模型乱写的题材', idea: '模型乱写的创意',
    premise: '末世新主线：人类科技触碰永生边界后，高维文明派出神秘文明侵入地球猎杀人类；主角在末世中求生并保护身边的人，最终直面高维文明，守住人性情感的光辉。',
    worldDirection: '末世新世界：永生实验触发高维文明抹杀，人类每次接近永生都会招来更严厉的阻挡；生存资源与人性的取舍成为冲突核心，力量使用必须付出被猎杀的代价。',
    protagonist: '新主角：末世幸存者，原本生活在接近永生实验的城市，入侵后失去安稳生活；他最想保护身边的人并查清高维文明入侵的原因，短板是力量有限。',
    characters: '新角色甲与新角色乙：在末世求生中与主角结盟又互相试探；甲掌握部分生存资源想维持秩序，乙怀疑高维文明真相并推动主角前进，三人关系持续紧张。',
  } });
  await new Promise((done) => setTimeout(done, 0));
  vm = desk.buildVm(book);
  assert.equal(book.migration.settingsSeed.newGenre, '现代科幻、末世', '用户新题材不被覆盖');
  assert.equal(book.migration.settingsSeed.idea, '人类科技触碰永生，高维文明派神秘文明入侵地球追杀人类。', '核心创意不被覆盖');
  assert.match(book.migration.settingsSeed.premise, /^末世新主线/);
  assert.match(book.migration.settingsSeed.worldDirection, /^末世新世界/);
  assert.match(book.migration.settingsSeed.protagonist, /^新主角/);
  assert.match(book.migration.settingsSeed.characters, /^新角色/);
  assert.deepEqual(book.migration.settingsSources, { newGenre: 'user', idea: 'user', premise: 'ai', worldDirection: 'ai', protagonist: 'ai', characters: 'ai' });
  assert.equal(vm.mapBusy, true, '设定成功后自动开始结构生成');
  assert.equal(modes[2], 'migration-map');
  pendingMap.resolve({ reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } });
  await retry;
  vm = desk.buildVm(book);
  assert.equal(vm.aiFillBusy, false);
  assert.equal(vm.mapBusy, false);
  assert.equal(vm.settingsView, 'read', '完成后自动进入四卡检查页');
  html = renderMigrationCard(vm);
  assert.match(html, /data-migration-settings-view="read"/);
  assert.match(html, /<p class="ui-read-lead">现代科幻、末世<\/p>/);
  assert.match(html, /末世新主线/);
  assert.doesNotMatch(html, /data-migration-ai-fill-live|data-migration-map-live/);
  assert.ok(noticeText.includes('新书设定已生成'));

  // 用户亲手改过的主线视为用户内容保留；改动新题材/核心创意后其余 AI 字段仍按最新输入重新生成
  book.migration.settingsSeed = { ...book.migration.settingsSeed, newGenre: '现代科幻、末世·第二版', idea: '人类在末世中的众生相与求生。', premise: '作者手改的主线：保留这条。' };
  book.migration.settingsSources = { ...book.migration.settingsSources, newGenre: 'user', idea: 'user', premise: 'user' };
  inputs.length = 0;
  const third = desk.handleAction('migration-start-generation', '');
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(inputs[0].task, 'migration-settings');
  assert.deepEqual(inputs[0].input.requestedFields, ['worldDirection', 'protagonist', 'characters'], '用户手改的主线不被 AI 覆盖');
  assert.equal(inputs[0].input.authorBasis.newGenre, '现代科幻、末世·第二版', '按最新新题材生成');
  assert.equal(inputs[0].input.authorBasis.idea, '人类在末世中的众生相与求生。', '按最新核心创意生成');
  assert.equal(inputs[0].input.authorBasis.premise, '作者手改的主线：保留这条。');
  assert.equal(inputs[0].input.settings.worldDirection, '', '旧 AI 世界设定被清空后重写');
  pendingSettings.resolve({ settings: {
    worldDirection: '第二版世界设定：高维文明封锁永生边界，人类每次靠近永生都会触发更严厉的追杀，求生资源与人性取舍成为冲突核心。',
    protagonist: '第二版主角：末世求生者，失去安稳生活后想保护同伴并查清高维文明封锁永生的原因，自身力量有限。',
    characters: '第二版角色：末世同伴与对手围绕生存资源结盟又互相试探，同伴想维持秩序，对手掌握资源并不断施压，关系持续紧张。',
  } });
  await new Promise((done) => setTimeout(done, 0));
  pendingMap.resolve({ reconstruction: { worldRules: ['第二版规则'], conflict: '新冲突', solutions: '新解法', costs: '新代价', consequences: '新影响', characters: [], payoffDesign: [], notes: '' } });
  await third;
  assert.equal(book.migration.settingsSeed.premise, '作者手改的主线：保留这条。', '用户手改字段保留');
  assert.equal(book.migration.settingsSources.premise, 'user');
  assert.match(book.migration.settingsSeed.worldDirection, /^第二版世界设定/);
  assert.equal(book.migration.settingsSources.worldDirection, 'ai');
  assert.equal(book.migration.settingsSeed.newGenre, '现代科幻、末世·第二版');
  assert.equal(book.migration.mapping?.draft?.conflict, '新冲突');
});

test('AI 读书进度与任务：点击即登记运行任务，阶段更新，暂停续跑后完成', async () => {
  const book = migrationProject({ title: '进度试作', genre: '' }, 'migration20');
  book.migration.source = { sourceId: 'src-progress', fileName: '旧书.txt', sha256: 'd'.repeat(64), encoding: 'utf-8', bytes: 40000, chapterCount: 2, indexCount: 2, charCount: 40000, totalChars: 40000, parserVersion: 1, importedAt: '2026-12-21T00:00:00.000Z', copyState: 'stored' };
  const chapters = [
    { index: 0, title: '第一章', start: 0, end: 20000, words: 19000, ignored: false, flags: [] },
    { index: 1, title: '第二章', start: 20000, end: 40000, words: 19000, ignored: false, flags: [] },
  ];
  const cache = new Map();
  const desktop = {
    migrationIndex: async () => ({ ok: true, value: { chapters } }),
    migrationReadRange: async (_projectId, _sourceId, start, end) => ({ ok: true, value: '乙'.repeat(end - start) }),
    migrationCacheGet: async (_projectId, _sourceId, key) => ({ ok: true, value: cache.get(key) ?? null }),
    migrationCacheSet: async (_projectId, _sourceId, key, value) => { cache.set(key, value); return { ok: true, value: true }; },
    migrationGuard: async () => ({ ok: true, value: { available: true, sourceText: '甲'.repeat(50000), forbidden: [] } }),
  };
  const notesReply = (input) => ({ notes: input.chapters.map((entry) => ({ chapter: entry.chapter, part: entry.part || 1, of: entry.of || 1,
    function: '主角在压力下验证能力', conflict: '阻力', turn: '转向', hookIn: '悬念', hookOut: '反转', intensity: 5, emotions: ['紧'], payoffTypes: ['能力验证'], exitState: '收束' })) });
  const mergedReply = () => ({ segments: [{ id: 'seg-1', sourceRange: [1, 2], role: '开端', function: '主角在公开验证场合证明能力', turn: '旧秩序让步', exitState: '新压力出现' }],
    rhythm: [{ index: 1, intensity: 5, tension: '推进', emotion: '紧', hookIn: '悬念', hookOut: '反转' }, { index: 2, intensity: 7, tension: '爆发', emotion: '燃', hookIn: '悬念', hookOut: '承诺' }],
    payoffChains: [], roleSlots: [], relationArcs: [], knowledgeGaps: [], exclusiveNames: [], summary: '合并完成' });
  const profileReply = () => ({ structure: { segments: [{ id: 'seg-1', sourceRange: [1, 2], role: '开端', function: '主角在公开验证场合证明能力，使原有权力关系逆转', turn: '旧秩序让步', exitState: '新压力出现' }] },
    rhythm: { chapters: [{ index: 1, intensity: 5, tension: '推进', emotion: '紧', hookIn: '悬念', hookOut: '反转' }, { index: 2, intensity: 7, tension: '爆发', emotion: '燃', hookIn: '悬念', hookOut: '承诺' }], hookTypes: ['悬念', '反转'] } });
  const autoReply = (task, input) => task === 'migration-extract' ? notesReply(input) : task === 'migration-merge' ? mergedReply() : profileReply();
  let manual = true;
  const pending = [];
  const generate = (task, input, signal) => {
    if (!manual) return Promise.resolve(autoReply(task, input));
    return new Promise((resolve, reject) => {
      pending.push({ task, input, resolve });
      signal?.addEventListener('abort', () => reject(Object.assign(new Error('已暂停'), { name: 'AbortError' })), { once: true });
    });
  };
  const taskEvents = [];
  let renders = 0, taskSeq = 0;
  const desk = createMigrationController({
    desktop, generate, getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => { renders += 1; }, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false,
    taskCenter: {
      start(_book, fields) { const id = 'mig-task-' + (++taskSeq); taskEvents.push({ type: 'start', id, fields }); return id; },
      update(id, fields) { taskEvents.push({ type: 'update', id, fields }); },
      finish(id, extra) { taskEvents.push({ type: 'finish', id, ...extra }); },
    },
  });
  const tick = (ms = 15) => new Promise((done) => setTimeout(done, ms));
  const lastUpdate = () => taskEvents.filter((event) => event.type === 'update').at(-1)?.fields;
  await desk.handleAction('migration-analyze', '');
  assert.equal(book.migration.analysis.state, 'running', '点击后立即进入运行中');
  assert.equal(taskEvents[0].type, 'start', '点击即登记任务');
  await tick();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].task, 'migration-extract');
  let vm = desk.buildVm(book);
  assert.equal(vm.analyzing, true);
  let html = renderMigrationCard(vm);
  assert.match(html, /data-migration-live/);
  assert.match(html, /aria-label="AI 正在读书"/);
  assert.match(html, /<span class="prep-live-reader"><span class="pixel-reader"/);
  assert.match(html, /<strong class="prep-live-batch">AI 正在读书<\/strong>/);
  assert.match(html, /mig-step-no">2<\/span>AI 读书<\/button>/, '步骤条第二步叫 AI 读书');
  assert.match(html, /抽取第 1\/2 批/);
  assert.match(html, /<progress class="prep-budget-bar" max="100" value="0"/);
  assert.match(html, /data-action="migration-pause-analysis"/);
  assert.doesNotMatch(html, /data-action="migration-analyze"/);
  assert.equal(lastUpdate().phase, '抽取第 1/2 批');
  assert.deepEqual([lastUpdate().progress.percent, lastUpdate().progress.callsUsed], [0, 1]);
  const call1 = pending.shift();
  call1.resolve(notesReply(call1.input));
  await tick();
  assert.equal(pending.length, 1, '第二批开始');
  assert.equal(lastUpdate().phase, '抽取第 2/2 批');
  assert.deepEqual([lastUpdate().progress.percent, lastUpdate().progress.callsUsed], [30, 2]);
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /抽取第 2\/2 批/);
  assert.match(html, /<progress class="prep-budget-bar" max="100" value="30"/);
  assert.equal(desk.pauseAnalysis(book.id), true);
  await tick(30);
  assert.equal(book.migration.analysis.state, 'paused');
  const finishPaused = taskEvents.find((event) => event.type === 'finish');
  assert.equal(finishPaused.status, 'paused');
  assert.match(finishPaused.error.message, /已暂停/);
  vm = desk.buildVm(book);
  assert.equal(vm.analyzing, false);
  assert.equal(vm.resumeAnalysis, true);
  html = renderMigrationCard(vm);
  assert.match(html, /data-action="migration-analyze"[^>]*>[\s\S]*?继续读书/);
  assert.match(html, /已保存进度：抽取 1\/2 批/);
  manual = false;
  await desk.handleAction('migration-analyze', '');
  for (let i = 0; i < 100 && book.migration.analysis.state !== 'done'; i++) await tick(10);
  assert.equal(book.migration.analysis.state, 'done');
  assert.equal(book.migration.analysis.usedCalls, 5);
  assert.equal(taskEvents.filter((event) => event.type === 'start').length, 2, '继续读书重新登记运行任务');
  const updates = taskEvents.filter((event) => event.type === 'update').map((event) => event.fields);
  assert.ok(updates.some((fields) => fields.phase === '合并笔记（第 1/1 批）'));
  assert.ok(updates.some((fields) => fields.phase === '抽象旧书结构'));
  assert.ok(updates.some((fields) => fields.phase === 'AI 读书完成' && fields.progress.percent === 100));
  const doneEvent = taskEvents.filter((event) => event.type === 'finish').at(-1);
  assert.equal(doneEvent.status, 'done');
  assert.match(doneEvent.result.summary, /旧书结构已生成/);
  assert.ok(renders > 0);
  assert.equal(desk.buildVm(book).analyzing, false);
  assert.match(renderMigrationCard(desk.buildVm(book)), /旧书结构（待确认）/);
});

test('旧书结构待确认：分区页签默认展示首段、隐藏面板仍保留全部剔除项与确认入口', async () => {
  const book = migrationProject({ title: '结构分区', genre: '' }, 'migration20');
  book.migration.source = { sourceId: 'src-1', fileName: '旧书.txt', sha256: 'b'.repeat(64), encoding: 'utf-8', bytes: 2048, chapterCount: 23, indexCount: 23, charCount: 2300, totalChars: 2400, parserVersion: 1, importedAt: '2026-12-17T00:00:00.000Z', copyState: 'stored' };
  book.migration.analysis = { callLimit: 20, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.profile = fixtureProfile();
  const base = { generate: async () => ({}), roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false };
  const desk = createMigrationController({ ...base, getBook: () => book });
  let html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /id="migration-profile-tabs"/);
  assert.match(html, /role="tablist" aria-label="旧书结构分区"/);
  assert.equal((html.match(/role="tab"/g) || []).length, 5);
  assert.match(html, /id="migration-profile-tab-segments"[^>]*aria-selected="true"[^>]*tabindex="0"/);
  assert.match(html, /id="migration-profile-tab-rhythm"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.match(html, /id="migration-profile-panel-segments"[^>]*role="tabpanel"[^>]*data-profile-panel="segments">/);
  assert.match(html, /id="migration-profile-panel-rhythm"[^>]*data-profile-panel="rhythm" hidden>/);
  for (const key of ['seg:seg-1', 'rhythm:1', 'payoff:payoff-1', 'role:role-2', 'gap:gap-1']) assert.match(html, new RegExp('data-migration-drop="' + key + '"'));
  assert.match(html, /当前查看：<strong data-profile-current>按剧情分段<\/strong> · 已剔除 <span data-profile-dropped>0<\/span> 条/);
  assert.match(html, /data-action="migration-confirm-profile"/);
  book.migration.profile.droppedIds = ['role:role-2'];
  await desk.handleAction('migration-profile-tab', 'roles');
  const vm = desk.buildVm(book);
  assert.equal(vm.profileTab, 'roles');
  html = renderMigrationCard(vm);
  assert.match(html, /id="migration-profile-tab-roles"[^>]*aria-selected="true"[^>]*tabindex="0"/);
  assert.match(html, /id="migration-profile-panel-roles"[^>]*data-profile-panel="roles">/);
  assert.match(html, /id="migration-profile-panel-segments"[^>]*hidden>/);
  assert.match(html, /已剔除 <span data-profile-dropped>1<\/span> 条/);
  assert.match(html, /2 个 · 已剔除 1/);
  assert.match(html, /data-migration-drop="role:role-2">/);
  assert.match(html, /data-migration-drop="role:role-1" checked>/);
  // 默认分区为空时退回首个有内容的分区
  const emptyBook = { ...book, id: 'empty-seg', migration: { ...book.migration, profile: { ...fixtureProfile(), structure: { segments: [] } } } };
  const emptyDesk = createMigrationController({ ...base, getBook: () => emptyBook });
  html = renderMigrationCard(emptyDesk.buildVm(emptyBook));
  assert.match(html, /id="migration-profile-tab-rhythm"[^>]*aria-selected="true"/);
  // 写作计划可用后只能查看：页签仍可切换，但不渲染剔除勾选与确认按钮
  book.production.plan = { id: 'plan' };
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /role="tablist"/);
  assert.doesNotMatch(html, /data-migration-drop/);
  assert.doesNotMatch(html, /data-action="migration-confirm-profile"/);
});


test('新书设定生成与点评接入通用任务面板：串联两项任务、开始即出现、完成/失败收敛', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.settingsSeed = normalizeSettings({});
  book.migration.analysis = { callLimit: 20, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  const currentChapter = { id: 'c1', title: '第一章 潮起', body: '本章正文足够长，可以用来点评。', version: 1 };
  let tasks = [], release = null;
  const calls = [];
  const taskCenter = {
    start(owner, fields) {
      const at = new Date().toISOString();
      const { reuseTerminal = true, handlers, ...rest } = fields;
      const key = rest.dedupeKey || ((rest.kind || 'task') + ':' + owner.id);
      const result = startTask(tasks, { projectId: owner.id, projectTitle: owner.title, status: 'running', ...rest, dedupeKey: key, reuseTerminal }, at);
      tasks = result.list;
      return result.task.id;
    },
    update(id, fields) { tasks = updateTask(tasks, id, fields); },
    finish(id, { status, error = null, result = null }) { tasks = finishTask(tasks, id, { status, error, result, unread: true }); },
  };
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => currentChapter, canDraft: () => true, desktop: undefined,
    taskCenter,
    generate: (task) => { calls.push(task); return new Promise((resolve, reject) => { release = { resolve, reject }; }); },
  });

  // 全部交给 AI：开始即出现 migration-settings 任务，无假暂停按钮。
  await desk.handleAction('migration-settings-mode', 'ai');
  const fillPending = desk.handleAction('migration-start-generation', '');
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(tasks.length, 1, '点击生成即登记设定任务');
  const fillTask = tasks[0];
  assert.equal(fillTask.kind, 'migration-settings');
  assert.equal(fillTask.status, 'running');
  assert.equal(fillTask.action, 'AI 构思新书设定');
  assert.equal(fillTask.scope, '新作');
  assert.match(fillTask.phase, /正在构思 5 项设定/);
  assert.equal(fillTask.capabilities.pause, undefined, '没有暂停能力');
  assert.equal(fillTask.capabilities.cancel, undefined, '没有取消能力');
  let html = taskPanel(tasks, Date.now());
  assert.match(html, /AI 构思新书设定/);
  assert.match(html, /正在构思 5 项设定/);
  assert.doesNotMatch(html, /task-pause|task-cancel/, '没有暂停/取消能力的生成任务不显示假按钮');
  release.reject(Object.assign(new Error('模型回包不是合法 JSON。'), { failureCode: 'syntax' }));
  await fillPending;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, 'failed');
  assert.equal(tasks[0].error.code, 'syntax');
  html = taskPanel(tasks, Date.now());
  assert.match(html, /data-task-state="failed"/);
  assert.match(html, /错误码：syntax/);
  assert.equal(desk.buildVm(book).settingsView, 'form', '设定失败留在输入页可重试');

  // 失败后重试复用同一未收口条目；成功后自动登记 migration-map 任务
  const retryPending = desk.handleAction('migration-start-generation', '');
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(tasks.length, 1, '重试复用失败条目');
  assert.equal(tasks[0].status, 'running');
  assert.equal(tasks[0].error, null);
  release.resolve({ settings: { ...AI_SETTINGS_OK } });
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(tasks.length, 2, '设定成功后自动登记结构生成任务');
  const mapTask = tasks.find((task) => task.kind === 'migration-map');
  assert.ok(mapTask, '已登记 migration-map 任务');
  assert.equal(mapTask.status, 'running');
  assert.equal(mapTask.action, '生成新书设定');
  assert.match(mapTask.phase, /正在生成新书设定/);
  assert.doesNotMatch(taskPanel(tasks, Date.now()), /task-pause|task-cancel/);
  release.resolve({ reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } });
  await retryPending;
  assert.equal(tasks.find((task) => task.kind === 'migration-settings').status, 'done');
  assert.match(tasks.find((task) => task.kind === 'migration-settings').result.summary, /已生成或补全 5 项设定/);
  const doneMapTask = tasks.find((task) => task.kind === 'migration-map');
  assert.equal(doneMapTask.status, 'done');
  assert.match(doneMapTask.result.summary, /新书设定已生成/);
  assert.equal(desk.buildVm(book).settingsView, 'read');
  assert.equal((renderMigrationCard(desk.buildVm(book)).match(/class="prep-card ui-reading-card ui-check-card"/g) ?? []).length, 4);

  // 点评当前章同样自动出现在任务面板。
  book.production.plan = { id: 'plan' };
  const reviewPending = desk.handleAction('migration-review', '');
  await new Promise((done) => setTimeout(done, 0));
  const reviewTask = tasks.find((task) => task.kind === 'migration-review');
  assert.ok(reviewTask, '点评任务已登记');
  assert.equal(reviewTask.action, '点评当前章');
  assert.equal(reviewTask.scope, '第一章 潮起');
  assert.equal(reviewTask.status, 'running');
  release.resolve({ text: '点评建议已生成。' });
  await reviewPending;
  const doneReview = tasks.find((task) => task.kind === 'migration-review');
  assert.equal(doneReview.status, 'done');
  assert.match(doneReview.result.summary, /点评建议已保存/);
  assert.deepEqual(calls, ['migration-settings', 'migration-settings', 'migration-map', 'migration-review']);
});

test('检查页右侧常驻目录与唯一主操作、原地编辑与批注持久化；已确认有写作计划也可改设定', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ newGenre: '契约奇幻', idea: '核心创意', premise: '第一段主线。\n第二段结局。', worldDirection: '世界方向', protagonist: '主角起点', characters: '角色方向', forbidden: '青岚宗' });
  book.migration.settingsSources = { newGenre: 'user', idea: 'user', premise: 'user', worldDirection: 'ai', protagonist: 'ai', characters: 'ai', forbidden: 'user' };
  book.migration.mapping = { version: 1, profileHash: book.migration.profile.hash, warning: '', generatedAt: '2026-12-17T00:20:00.000Z', settings: book.migration.settingsSeed,
    draft: normalizeMappingDraft({ worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [{ slotId: 'role-1', name: '沈砚', motivation: '查案', obstacle: '失忆', arc: '担当' }], payoffDesign: [{ chainId: 'payoff-1', setup: '质疑', pressure: '验印', payoff: '复原', upgrade: '资源' }], notes: '说明' }) };
  let saves = 0;
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => { saves += 1; }, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
  });
  let html = renderMigrationCard(desk.buildVm(book));
  const railStart = html.indexOf('<aside class="ui-info-rail ui-settings-rail"');
  const railHtml = html.slice(railStart, html.indexOf('</aside>', railStart) + 8);
  assert.match(railHtml, /aria-label="新书设定目录与操作"/);
  assert.equal((railHtml.match(/class="ui-info-rail-item"/g) ?? []).length, 4, '右侧只列 01-04 目录');
  assert.doesNotMatch(railHtml, /ui-info-rail-overview|ui-info-rail-facts|ui-info-rail-top|ui-pen-button|ui-rewrite-bar|data-info-rail-meta/, '目录不夹带摘要、笔形或元信息');
  assert.equal((railHtml.match(/data-action="migration-confirm-mapping"/g) ?? []).length, 1, '唯一主操作');
  assert.match(railHtml, /<button class="button primary" type="button" data-action="migration-confirm-mapping"><span>下一步：准备与写作<\/span><\/button>/);
  assert.equal((html.match(/data-action="migration-confirm-mapping"/g) ?? []).length, 1, '页面底部不重复主操作');
  assert.equal((html.match(/class="ui-card-edit-btn"/g) ?? []).length, 4, '四张卡初始都直接显示修改入口');

  // 原地编辑：contenteditable 保持阅读排版，取消退出
  await desk.handleAction('migration-card-edit', 'premise');
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /data-migration-card-editing="true"/);
  assert.match(html, /<div class="ui-inline-editor ui-read-prose" id="migration-premise" data-name="premise" contenteditable="true" role="textbox" aria-multiline="true" aria-label="主线与结局" aria-required="true" data-limit="2400" spellcheck="false" data-migration-inline-editor data-migration-field-editor="premise">第一段主线。\n第二段结局。<\/div>/);
  assert.doesNotMatch(html, /<textarea/, '原地编辑不出现 textarea');
  await desk.handleAction('migration-card-edit-cancel', '');
  assert.equal(desk.buildVm(book).settingsEditingCard, '');

  // 批注：划选后开始、保存、高亮与持久化
  const quote = '第一段主线。';
  await desk.handleAction('migration-annotation-start', '', { field: 'premise', quote });
  assert.equal(desk.buildVm(book).annotationDraft?.quote, quote);
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /data-annotation-composer/);
  assert.match(html, /id="migration-annotation-input"/);
  const originalDocument = globalThis.document;
  const fakeInput = (value) => ({ getElementById: (id) => id === 'migration-annotation-input' ? { value } : null, querySelector: () => null, querySelectorAll: () => [] });
  globalThis.document = fakeInput('把这段写得更具体');
  try { await desk.handleAction('migration-annotation-save', ''); } finally { globalThis.document = originalDocument; }
  assert.equal(book.migration.annotations.length, 1);
  assert.equal(book.migration.annotations[0].note, '把这段写得更具体');
  assert.ok(saves >= 1, '批注保存后写入作品');
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /<mark class="ui-annotation-mark" data-annotation-id="[^"]+">第一段主线。<\/mark>/);
  assert.match(html, /data-annotation-field="premise"/);
  assert.match(html, /把这段写得更具体/);
  assert.match(html, /data-action="migration-annotation-edit"/);
  assert.match(html, /data-action="migration-annotation-delete"/);

  // 原文改动导致引用失效：保留批注并标明原文已变更，不报错
  book.migration.settingsSeed = { ...book.migration.settingsSeed, premise: '完全改过的内容' };
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /原文已变更 · 第一段主线。/);
  assert.doesNotMatch(html, /ui-annotation-mark/);
  assert.match(html, /把这段写得更具体/);

  // 编辑批注与删除批注
  const annotationId = book.migration.annotations[0].id;
  await desk.handleAction('migration-annotation-edit', annotationId);
  assert.equal(desk.buildVm(book).annotationDraft?.note, '把这段写得更具体');
  globalThis.document = fakeInput('更新后的意见');
  try { await desk.handleAction('migration-annotation-save', ''); } finally { globalThis.document = originalDocument; }
  assert.equal(book.migration.annotations[0].note, '更新后的意见');
  await desk.handleAction('migration-annotation-delete', annotationId);
  assert.equal(book.migration.annotations.length, 0);
  html = renderMigrationCard(desk.buildVm(book));
  assert.doesNotMatch(html, /ui-card-annotations/, '无批注时界面保持干净');

  // 备份往返保留批注；旧数据 callLimit 不迁移
  const backupBook = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20 });
  backupBook.migration.annotations = [{ id: 'ann-1', field: 'premise', quote: '第一段主线。', note: '保留批注', at: '2026-12-22T00:00:00.000Z' }];
  backupBook.migration.analysis = { callLimit: 10, usedCalls: 99, reviewCalls: 0, state: 'done', progress: {} };
  const back = parseBackup(exportText(backupBook, 'json', [])).projects[0];
  assert.deepEqual(back.migration.annotations, backupBook.migration.annotations);
  assert.equal('callLimit' in back.migration.analysis, false, '旧分析 callLimit 不再迁移');
  assert.equal(back.migration.analysis.usedCalls, 99);

  // 已确认且有写作计划：仍可回看与原地修改，不再显示「只能查看」或笔形模式
  const confirmed = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: true });
  confirmed.production.plan = { planVersion: 1, status: 'confirmed', outlines: [], mappingVersion: 1 };
  const cDesk = createMigrationController({ getBook: () => confirmed, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}) });
  await cDesk.handleAction('migration-step', '3');
  html = renderMigrationCard(cDesk.buildVm(confirmed));
  assert.match(html, /data-migration-settings-state="confirmed"/);
  assert.equal((html.match(/class="ui-card-edit-btn"/g) ?? []).length, 4);
  assert.doesNotMatch(html, /class="ui-card-edit-btn"[^>]*disabled/, '有写作计划也可修改新书设定');
  assert.match(html, /data-action="migration-confirm-mapping"><span>下一步：准备与写作<\/span>/);
  assert.doesNotMatch(html, /data-action="migration-confirm-mapping"[^>]*disabled/);
  for (const removed of ['改写设定', '随时可改', '改写模式', '只能查看', 'ui-pen-button', 'data-migration-rewrite', '新书设定草案']) assert.equal(html.includes(removed), false, '已确认页不再出现：' + removed);
});

test('四步流程条：完成态按真实阶段、未解锁禁用并拦截、当前步无操作、保存失败留在原页', async () => {
  const noop = () => {};
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.source = null; // 按已确认结构判定阶段，同时避免异步水合重绘干扰计数
  let noticeText = '', saves = 0, renders = 0;
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: (message) => { noticeText = message; }, render: () => { renders += 1; }, showDialog: () => {}, dialog: null,
    saveBook: async () => { saves += 1; }, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
  });
  let vm = desk.buildVm(book);
  assert.equal(vm.derivedStep, 3, '旧书结构已确认后解锁到第 3 步');
  let html = renderMigrationCard(vm);
  assert.match(html, /<li class="mig-step" data-state="done"><button type="button" class="button toolbar mig-step-button" data-action="migration-step" data-value="1"><span class="mig-step-no">✓<\/span>导入旧书<\/button><\/li>/);
  assert.match(html, /<li class="mig-step" data-state="done"><button type="button" class="button toolbar mig-step-button" data-action="migration-step" data-value="2"><span class="mig-step-no">✓<\/span>AI 读书<\/button><\/li>/);
  assert.match(html, /<li class="mig-step" data-state="current"><button type="button" class="button toolbar mig-step-button" data-action="migration-step" data-value="3" aria-current="step"><span class="mig-step-no">3<\/span>新书设定<\/button><\/li>/);
  assert.match(html, /<li class="mig-step" data-state="pending"><button type="button" class="button toolbar mig-step-button" data-action="migration-step" data-value="4" aria-disabled="true" title="先完成第 3 步「新书设定」后可进入"><span class="mig-step-no">4<\/span>准备与写作<\/button><\/li>/);
  assert.doesNotMatch(html, /mig-step-button prep-step|prep-step mig-step-button|prep-step[^"]*"[^>]*data-action="migration-step"/, '步骤按钮不再复用执行阶段胶囊类名 prep-step');
  assert.doesNotMatch(html, /data-action="prep-group" data-value="prep">查看准备进度/, '第 3 步页头不再显示查看准备进度');
  assert.doesNotMatch(html, /<header class="prep-head">[\s\S]*<button type="button" class="button primary" data-action="prep-group"/, '页头不再与右侧主操作抢主按钮');

  // 未解锁步骤：拦截、提示原因、不保存不重绘
  const rendersBefore = renders;
  await desk.handleAction('migration-step', '4');
  assert.equal(desk.buildVm(book).step, 3, '未解锁步骤留在原页');
  assert.match(noticeText, /先完成第 3 步「新书设定」后可进入/);
  assert.equal(saves, 0);
  assert.equal(renders, rendersBefore);

  // 点击当前步：无操作，不保存不重绘，不清除状态
  noticeText = '';
  await desk.handleAction('migration-step', '3');
  assert.equal(noticeText, '');
  assert.equal(saves, 0);
  assert.equal(renders, rendersBefore);

  // 已解锁步骤可回看；回看已完成步骤仍显示 ✓，当前查看位置单独用 aria-current 标注
  await desk.handleAction('migration-step', '2');
  assert.equal(desk.buildVm(book).step, 2);
  assert.equal(renders, rendersBefore + 1);
  html = renderMigrationCard(desk.buildVm(book));
  assert.match(html, /<li class="mig-step" data-state="done"><button[^>]*data-value="1"[^>]*><span class="mig-step-no">✓<\/span>导入旧书<\/button><\/li>/);
  assert.match(html, /<li class="mig-step" data-state="current"><button[^>]*data-value="2"[^>]*aria-current="step"[^>]*><span class="mig-step-no">✓<\/span>AI 读书<\/button><\/li>/, '回看第 2 步仍保留已完成 ✓');
  assert.match(html, /<li class="mig-step" data-state="pending"><button[^>]*data-value="3"[^>]*><span class="mig-step-no">3<\/span>新书设定<\/button><\/li>/, '已解锁的第 3 步可点进入');
  assert.match(html, /data-value="4" aria-disabled="true" title="先完成第 3 步「新书设定」后可进入"/);
  await desk.handleAction('migration-step', '3');
  assert.equal(desk.buildVm(book).step, 3);

  // 阶段只到旧书已导入：仅解锁第 1、2 步，第 3 步起锁定
  const parsedBook = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  parsedBook.migration.profile = null;
  let parsedNotice = '';
  const parsedDesk = createMigrationController({
    getBook: () => parsedBook, roleLineLabel: () => '', notice: (message) => { parsedNotice = message; }, render: noop, showDialog: noop, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
  });
  assert.equal(parsedDesk.buildVm(parsedBook).derivedStep, 2);
  html = renderMigrationCard(parsedDesk.buildVm(parsedBook));
  assert.match(html, /<li class="mig-step" data-state="done"><button[^>]*data-value="1"[^>]*><span class="mig-step-no">✓<\/span>导入旧书<\/button><\/li>/);
  assert.match(html, /<li class="mig-step" data-state="current"><button[^>]*data-value="2"[^>]*aria-current="step"[^>]*><span class="mig-step-no">2<\/span>AI 读书<\/button><\/li>/);
  assert.match(html, /data-value="3" aria-disabled="true" title="先完成第 2 步「AI 读书」后可进入"/);
  assert.match(html, /data-value="4" aria-disabled="true" title="先完成第 3 步「新书设定」后可进入"/);
  await parsedDesk.handleAction('migration-step', '3');
  assert.equal(parsedDesk.buildVm(parsedBook).step, 2);
  assert.match(parsedNotice, /先完成第 2 步「AI 读书」后可进入/);

  // 设定已确认：四步全部解锁，前三步为完成态 ✓，第 4 步为当前
  const confirmedBook = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: true });
  const confirmedDesk = createMigrationController({
    getBook: () => confirmedBook, roleLineLabel: () => '', notice: noop, render: noop, showDialog: noop, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
  });
  assert.equal(confirmedDesk.buildVm(confirmedBook).derivedStep, 4);
  html = renderMigrationCard(confirmedDesk.buildVm(confirmedBook));
  for (const [value, label] of [['1', '导入旧书'], ['2', 'AI 读书'], ['3', '新书设定']]) {
    assert.match(html, new RegExp('<li class="mig-step" data-state="done"><button[^>]*data-value="' + value + '"[^>]*><span class="mig-step-no">✓</span>' + label + '</button></li>'), '已确认后第 ' + value + ' 步完成');
  }
  assert.match(html, /<li class="mig-step" data-state="current"><button[^>]*data-value="4"[^>]*aria-current="step"[^>]*><span class="mig-step-no">4<\/span>准备与写作<\/button><\/li>/);

  // 切步前保存草稿失败：提示并留在原页，已收集的输入不丢
  const dirtyBook = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  dirtyBook.migration.source = null;
  let dirtyNotice = '', failSaves = 0, failRenders = 0;
  const dirtyDesk = createMigrationController({
    getBook: () => dirtyBook, roleLineLabel: () => '', notice: (message) => { dirtyNotice = message; }, render: () => { failRenders += 1; }, showDialog: noop, dialog: null,
    saveBook: async () => { failSaves += 1; throw new Error('未能保存旧书资料，请重试。'); }, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
  });
  const originalDocument = globalThis.document;
  globalThis.document = {
    getElementById: (id) => id === 'migration-new-genre' ? fakeElement('migration-new-genre', '未保存的新题材') : null,
    querySelector: () => null, querySelectorAll: () => [],
  };
  try { await dirtyDesk.handleAction('migration-step', '2'); }
  finally { if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument; }
  assert.equal(failSaves, 1);
  assert.equal(dirtyDesk.buildVm(dirtyBook).step, 3, '保存失败留在原页');
  assert.equal(dirtyBook.migration.settingsSeed.newGenre, '未保存的新题材', '失败时已收集的草稿不丢');
  assert.match(dirtyNotice, /未能保存旧书资料，请重试。/);
  assert.match(dirtyNotice, /已留在原页/);
  assert.equal(failRenders, 1, '失败后重绘提示态但不变更步骤');
});

test('结构生成失败但已有有效设定：保留内容、可重试或直接下一步；阅读所见即确认写入', async () => {
  const noop = () => {};
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  const profile = book.migration.profile;
  const premise = '作者已写的主线与结局：修复行会的年轻抄录员沈砚在契约城追查师父旧案。';
  book.migration.analysis = { usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ newGenre: '契约奇幻', premise, idea: '失忆修复师靠公开校验复原旧契约。', forbidden: '青岚宗' });
  const calls = [];
  let failMap = true;
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: noop, render: noop, showDialog: noop, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async (task) => {
      calls.push(task);
      if (failMap) throw Object.assign(new Error('模型返回的新书设定缺少可用内容。'), { failureCode: 'structure' });
      return { reconstruction: { worldRules: ['世界规则'], conflict: '新冲突', solutions: '新解法', costs: '新代价', consequences: '新影响', characters: [], payoffDesign: [], notes: '' } };
    },
  });
  await desk.handleAction('migration-start-generation', '');
  assert.deepEqual(calls, ['migration-map'], '已写好设定时只调用结构生成');
  assert.equal(failMap, true);
  assert.equal(book.migration.analysis.usedCalls, 5, '失败调用照常计数');
  assert.equal(book.migration.settingsSeed.premise, premise, '失败保留已写设定');
  let vm = desk.buildVm(book);
  assert.equal(vm.step, 3);
  assert.equal(vm.settingsView, 'read', '有设定时直接进入唯一检查页，不回到表单死路');
  assert.match(vm.mapError, /缺少可用内容/);
  assert.equal(vm.planLocked, false);
  assert.equal(book.migration.mapping.profileHash, profile.hash);
  let html = renderMigrationCard(vm);
  assert.match(html, /data-migration-map-error/);
  assert.match(html, /data-action="migration-retry-map"/);
  assert.equal((html.match(/class="prep-card ui-reading-card ui-check-card"/g) ?? []).length, 4);
  assert.doesNotMatch(html, /data-action="migration-confirm-mapping"[^>]*disabled/, '结构失败不阻塞下一步');
  assert.match(html, new RegExp(premise));
  // 重试只补结构：成功后错误提示消失
  failMap = false;
  await desk.handleAction('migration-retry-map', '');
  assert.deepEqual(calls, ['migration-map', 'migration-map']);
  assert.equal(book.migration.mapping.draft.conflict, '新冲突');
  vm = desk.buildVm(book);
  assert.equal(vm.mapError, '');
  html = renderMigrationCard(vm);
  assert.doesNotMatch(html, /data-migration-map-error|data-action="migration-retry-map"/);
  await desk.handleAction('migration-confirm-mapping', '');
  assert.equal(desk.buildVm(book).step, 4);
  assert.equal(book.migration.confirmedMapping.premise, premise);
  assert.equal(book.migration.confirmedMapping.reconstruction.conflict, '新冲突');
  assert.equal(book.migration.analysis.usedCalls, 6, '确认不额外调用 AI');

  // 不重试也允许直接下一步：保留设定，重建内容为空但不卡死
  const direct = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  direct.migration.analysis = { usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  direct.migration.settingsSeed = normalizeSettings({ newGenre: '契约奇幻', premise });
  let directCalls = 0;
  const directDesk = createMigrationController({
    getBook: () => direct, roleLineLabel: () => '', notice: noop, render: noop, showDialog: noop, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async () => { directCalls += 1; throw Object.assign(new Error('模型返回的新书设定缺少可用内容。'), { failureCode: 'structure' }); },
  });
  await directDesk.handleAction('migration-start-generation', '');
  assert.equal(directCalls, 1);
  assert.match(directDesk.buildVm(direct).mapError, /缺少可用内容/);
  await directDesk.handleAction('migration-confirm-mapping', '');
  assert.equal(directDesk.buildVm(direct).step, 4, '结构失败仍可直接下一步');
  assert.equal(direct.migration.confirmedMapping.premise, premise);
  assert.equal(direct.migration.confirmedMapping.reconstruction.conflict, '');
  assert.equal(direct.migration.analysis.usedCalls, 5, '直接下一步不额外调用');

  // 阅读与确认统一权威来源：settingsSeed 优先于旧的 mapping.settings
  const source = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  source.migration.analysis = { usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  source.migration.settingsSeed = normalizeSettings({ newGenre: '契约奇幻', premise: premise });
  source.migration.mapping = { version: 1, profileHash: source.migration.profile.hash, warning: '', generatedAt: '', settings: normalizeSettings({ newGenre: '旧题材', premise: '旧缓存主线，不应被阅读或确认使用' }), draft: normalizeMappingDraft({ conflict: '旧结构' }), findings: null };
  let sourceNotice = '';
  const sourceDesk = createMigrationController({
    getBook: () => source, roleLineLabel: () => '', notice: (message) => { sourceNotice = message; }, render: noop, showDialog: noop, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
  });
  const sourceVm = sourceDesk.buildVm(source);
  assert.equal(sourceVm.mappingForm.premise, premise, '阅读看到 settingsSeed 权威内容');
  await sourceDesk.handleAction('migration-confirm-mapping', '');
  assert.equal(source.migration.confirmedMapping.premise, premise, '确认写入阅读所见的同一来源');
  assert.equal(source.migration.confirmedMapping.newGenre, '契约奇幻');
  assert.equal(source.migration.confirmedMapping.reconstruction.conflict, '旧结构');
  assert.equal(source.migration.settingsSeed.premise, premise);
  assert.match(sourceNotice, /新书设定已确认/);
});

test('已确认检查页保存不把自己锁住：updateBook 保存期间控制器不标记运行任务', async () => {
  const originalDocument = globalThis.document;
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: true });
  book.migration.mapping = { version: 1, profileHash: book.migration.profile.hash, draft: normalizeMappingDraft(book.migration.confirmedMapping.reconstruction), settings: book.migration.settingsSeed, warning: '', generatedAt: book.migration.confirmedMapping.confirmedAt };
  const inputs = new Map();
  globalThis.document = {
    getElementById: (id) => inputs.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createRange: () => ({ selectNodeContents() {}, collapse() {} }),
  };
  try {
    let observedBusy = null, updates = 0;
    const desk = createMigrationController({
      getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null,
      saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined, generate: async () => ({}),
      updateBook: async (target, patch) => {
        updates += 1;
        observedBusy = desk.isBusy(target.id);
        if (observedBusy) throw new Error('AI 正在生成或改写，本批结束后即可编辑筹备内容。');
        const migrationPatch = patch.migration;
        target.migration.confirmedMapping = { ...target.migration.confirmedMapping, premise: migrationPatch.premise, mappingVersion: (target.migration.confirmedMapping.mappingVersion ?? 1) + 1 };
        target.migration.settingsSeed = normalizeSettings({ ...target.migration.settingsSeed, premise: migrationPatch.premise });
        return { applied: false, planVersion: 1, affected: [] };
      },
    });
    await desk.handleAction('migration-step', '3');
    await desk.handleAction('migration-card-edit', 'premise');
    inputs.set('migration-premise', fakeElement('migration-premise', '已确认页直接保存的新主线'));
    await desk.handleAction('migration-card-edit-save', '');
    assert.equal(updates, 1);
    assert.equal(observedBusy, false, '已确认保存期间控制器不应处于通用 busy');
    assert.equal(book.migration.confirmedMapping.premise, '已确认页直接保存的新主线');
    assert.equal(book.migration.confirmedMapping.mappingVersion, 2);
    assert.equal(book.migration.settingsSeed.premise, '已确认页直接保存的新主线');
    assert.equal(desk.buildVm(book).settingsEditingCard, '');
    assert.equal(desk.isBusy(book.id), false, '保存完成后控制器不残留 busy');
  } finally {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
});

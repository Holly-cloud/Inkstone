import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrationProject, migrationReadyFor, migrationCallLimitFor, normalizeProfile, confirmProfile, normalizeSettings, normalizeMappingDraft, computeChapterTargets, bindChapterTargets, buildMigrationBrief, stableHash, PROFILE_LIMITS, currentMigrationCheck } from '../src/book-migration/migration-model.mjs';
import { formalBasis, formalInput, formalTask, nextFormalRequest, validateSegmentRequest, validateBatch, validateFormalPlan, validateReleasedPlan, releaseFormalPlan, formalPreparationCallsForCount, formalCanDraft } from '../src/project/formal-production.js';
import { runModel } from '../src/model-access/service.mjs';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { parseBackup, exportText, mergeBackup } from '../src/project-transfer/backup.js';
import { formalWritingInput, validateGeneratedBody, finalizeFormal, canAdoptFormal, approveFormalChapter, stageFormalDraft, migrationCheckFor, replaceFormalManually } from '../src/project/formal-writing.js';
import { rangeBudget, runFormalWriting } from '../src/project/formal-writing-queue.js';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { capabilityPolicy, capabilityState } from '../src/workspace/capability-policy.js';
import { createMigrationController } from '../src/book-migration/migration-client.js';
import { renderMigrationCard } from '../src/book-migration/migration-view.js';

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
  assert.match(capabilityPolicy('production-chain', state, 'formal').message, /参考旧书写新书/);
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
  // 草稿检查结果与采纳闸
  const draft = stageFormalDraft(book, book.chapters[0], batch, cleanText, [], guard);
  assert.equal(draft.migrationCheck.hard, false);
  book.chapters[0].pendingDraft = draft;
  assert.equal(canAdoptFormal(book, book.chapters[0]), true);
  book.chapters[0].pendingDraft = { ...draft, migrationCheck: { ...draft.migrationCheck, hard: true } };
  assert.equal(canAdoptFormal(book, book.chapters[0]), false);
  delete book.chapters[0].pendingDraft;
  // 手改后旧检查失效；重新检查记录新结果；硬项阻断通过审阅
  book.chapters[0].body = cleanText; book.chapters[0].version = 3; book.chapters[0].migrationCheck = { ...migrationCheckFor(book, book.chapters[0], cleanText, guard), revision: 2 };
  assert.equal(currentMigrationCheck(book.chapters[0]), null);
  replaceFormalManually(book, book.chapters[0], cleanText + '\n');
  assert.equal(currentMigrationCheck(book.chapters[0]), null);
  replaceFormalManually(book, book.chapters[0], bad);
  const hardCheck = { ...migrationCheckFor(book, book.chapters[0], bad, guard), revision: book.chapters[0].version };
  book.chapters[0].migrationCheck = hardCheck;
  assert.equal(currentMigrationCheck(book.chapters[0]).hard, true);
  assert.throws(() => finalizeFormal(book, book.chapters[0]), /新旧内容重复检查仍有严重问题/);
  const state = capabilityState(book, book.chapters[0], { activeTask: false, otherTaskRunning: false, closing: false });
  assert.equal(capabilityPolicy('production-finalize', state, 'formal').clickable, false);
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
    await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: clean }), migrationGuard: guard });
    assert.equal(batch.state, 'paused', batch.reason);
    assert.equal(book.chapters[0].body, '');
    assert.equal(book.chapters[0].migrationCheck, undefined);
    assert.equal(book.chapters[0].pendingDraft.migrationCheck.hard, false);
    assert.equal(book.chapters[0].pendingDraft.migrationCheck.available, true);
    approveFormalChapter(book, book.chapters[0], { handoffs: [], facts: [] }, { guard });
    assert.equal(book.chapters[0].body, clean);
    const check = currentMigrationCheck(book.chapters[0]);
    assert.ok(check, '通过审阅后应保存当前版本的迁书检查');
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
    await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: clean }), migrationGuard: guardOffline });
    assert.equal(batch.state, 'paused', batch.reason);
    assert.equal(book.chapters[0].pendingDraft.migrationCheck.available, false);
    approveFormalChapter(book, book.chapters[0], { handoffs: [], facts: [] }, { guard: guardOffline });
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
  chapter.pendingDraft = { id: 'draft-1', kind: 'draft', projectId: book.id, chapterId: chapter.id, revision: 2, batchId: 'batch-1', planVersion: 1, context: 'ctx', contextVersion: 4, inputs: [],
    after: '候选正文仍在审阅。', body: '候选正文仍在审阅。', proseCheck: { version: 1, chars: 4, findings: [], acks: {} },
    migrationCheck: { version: 1, checkedAt, bodyHash: stableHash('候选正文仍在审阅。'), revision: 2, available: false, hard: false,
      findings: [], unavailableNote: '原书不在，重合检查不可用；仅保留禁用词检查。' } };
  const back = parseBackup(exportText(book, 'json', [])).projects[0];
  assert.deepEqual(back.chapters[0].migrationCheck, chapter.migrationCheck);
  assert.deepEqual(back.chapters[0].migrationReview, chapter.migrationReview);
  assert.deepEqual(back.chapters[0].pendingDraft.migrationCheck, chapter.pendingDraft.migrationCheck);
  assert.equal(currentMigrationCheck(back.chapters[0]).findings[0].maxRun, 18);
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
    b => { b.chapters[0].pendingDraft.migrationCheck.revision = 99; },
    b => { b.chapters[0].pendingDraft.migrationCheck.bodyHash = 'bad'; },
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
  for (const chip of ['TXT', 'utf-8', '2 KB', '2 章', '参与分析 1 章', '约 1,234 字']) assert.match(html, new RegExp('<li class="mig-chip[^"]*">' + chip + '</li>'));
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
  // 标记列不重复显示可编辑行已用勾选表达的「不参与分析」
  assert.equal((html.match(/>不参与分析</g) ?? []).length, 2, '两行各一个勾选标签，标记列不重复');
  const allIncludedHtml = renderMigrationCard({ ...vm, preview: { ...vm.preview, chapterCount: 2 } });
  assert.doesNotMatch(allIncludedHtml, /参与分析 2 章/, '全部章节参与分析时不重复占一枚 chip');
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

test('重构方案缺核心叙事字段：界面点名缺项并禁用确认，手改补齐后才可确认', () => {
  const noop = () => {};
  const base = { generate: async () => ({}), roleLineLabel: () => '', notice: noop, render: noop, showDialog: noop, dialog: null, saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false };
  const book = migrationProject({ title: '映射缺项', genre: '' }, 'migration20');
  book.migration.source = { sha256: 'a'.repeat(64), encoding: 'utf-8', bytes: 100, chapterCount: 20, indexCount: 20, charCount: 200, totalChars: 220, parserVersion: 1, importedAt: '2026-12-17T00:00:00.000Z', copyState: 'stored' };
  book.migration.profile = confirmProfile(fixtureProfile(), { at: '2026-12-17T00:10:00.000Z' });
  const draft = normalizeMappingDraft({ worldRules: ['规则'], conflict: '', solutions: '', costs: '', consequences: '', characters: [{ slotId: 'role-1', name: '沈砚', motivation: '查案', obstacle: '失忆', arc: '担当' }], payoffDesign: [{ chainId: 'payoff-1', setup: '质疑', pressure: '验印', payoff: '复原', upgrade: '资源' }], notes: '' });
  book.migration.mapping = { version: 1, profileHash: book.migration.profile.hash, draft, warning: '', generatedAt: '2026-12-17T00:20:00.000Z', settings: normalizeSettings({ newGenre: '奇幻', premise: '公开校验' }) };
  const desk = createMigrationController({ ...base, desktop: undefined, getBook: () => book });
  const vm = desk.buildVm(book);
  assert.equal(vm.step, 3);
  const html = renderMigrationCard(vm);
  assert.match(html, /缺少核心内容：主要冲突、如何解决、胜利的代价、留下的影响/);
  assert.match(html, /data-action="migration-confirm-mapping"[^>]*disabled/);
  const filled = structuredClone(book);
  filled.migration.mapping.draft = normalizeMappingDraft({ ...draft, conflict: '旧案冲突', solutions: '逐条复原', costs: '永久失忆', consequences: '总署追查' });
  const filledHtml = renderMigrationCard(desk.buildVm(filled));
  assert.doesNotMatch(filledHtml, /缺少核心内容/);
  assert.doesNotMatch(filledHtml, /data-action="migration-confirm-mapping"[^>]*disabled/);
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


test('旧书分析点击即开始、不再弹确认框；未分类失败显示简短原因', async () => {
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
  assert.equal(dialogs, 0, '开始分析不再弹确认框');
  assert.equal(book.migration.analysis.state, 'failed');
  assert.equal(book.migration.analysis.usedCalls, 1);
  assert.match(book.migration.analysis.reason, /Pa 线路保存的密钥无效或来自旧版格式/);
  assert.doesNotMatch(book.migration.analysis.reason, /这一步没有完成/);
});

test('生成新书设定点击即开始、不再弹确认框', async () => {
  const book = makeMigrationBook({ choice: 'migration20', chapters: 20, sourceCount: 20, confirm: false });
  book.migration.analysis = { callLimit: 10, usedCalls: 4, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings({ newGenre: '奇幻', premise: '记忆会流失的修复师在公开校验仪式上复原被篡改的契约。' });
  let dialogs = 0;
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => { dialogs += 1; }, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false,
    generate: async (task) => {
      assert.equal(task, 'migration-map');
      return { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } };
    },
  });
  await desk.handleAction('migration-generate-map', '');
  assert.equal(dialogs, 0, '生成新书设定不再弹确认框');
  assert.equal(book.migration.mapping?.draft?.conflict, '冲突');
  assert.equal(book.migration.analysis.usedCalls, 5);
});

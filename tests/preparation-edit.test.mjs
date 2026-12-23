import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalRequest, validateFormalPlan, applyPreparation, updatePreparation, preparationEditLocked, formalCanDraft, planUsesOldSettings, preparationLockMessage, mergePlanThreads } from '../src/project/formal-production.js';
import { formalWritingInput, stageFormalDraft, applyFormalDraft, handoffCurrent } from '../src/project/formal-writing.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { preparationSaveViolation } from '../src/desktop/preparation-guard.mjs';
import { parseBackup } from '../src/project-transfer/backup.js';

async function prepare(count = 20) {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择的代价' }, 'formal' + count);
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  let batch;
  while ((batch = nextFormalRequest(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls += 1;
    if (batch.kind === 'segments') {
      (p.pendingPlan.segmentDraft ??= []).push(...result);
      if (batch.end !== count) continue;
      p.pendingPlan.segments = p.pendingPlan.segmentDraft;
      delete p.pendingPlan.segmentDraft;
    } else p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  return book;
}
async function ready(count = 20) {
  const book = await prepare(count);
  applyPreparation(book);
  return book;
}

test('六类齐备且全量校验通过后自动应用：plan、章节、资料、伏笔与交接更新且 planVersion++', async () => {
  const book = await prepare();
  const p = book.production;
  assert.equal(formalCanDraft(book), false);
  assert.deepEqual(validateFormalPlan(book), []);
  const applied = applyPreparation(book);
  assert.equal(applied.planVersion, 1);
  assert.equal(p.planVersion, 1);
  assert.equal(p.phase, 'ready');
  assert.equal(p.pendingPlan, null);
  assert.equal(formalCanDraft(book), true);
  assert.equal(p.plan.status, 'confirmed');
  assert.ok(p.plan.handoffs.length > 0);
  assert.ok(book.entries.some((row) => row.name === '许灯'));
  assert.ok(book.threads.length > 0);
  assert.ok(book.chapters.every((chapter) => chapter.planVersion === 1 && chapter.writingBrief && chapter.planMeta));
  assert.equal(book.chapters[0].body, '');
});

test('随时编辑作品层与六类筹备：保存即应用并更新投影；无效或缺项失败且不产生半有效状态', async () => {
  const book = await ready();
  const before = structuredClone(book);
  const entry = book.entries.find((row) => row.group === '人物');
  const relation = book.relations[0];
  const thread = book.threads[0];
  const volume = book.production.plan.volumes[0];
  const segment = book.production.plan.segments[0];
  const outline = book.production.plan.outlines[0];
  const otherEntry = book.entries.find((row) => row.group === '世界观');
  const summary = updatePreparation(book, {
    book: { title: '潮门·改', premise: '新的主线与结局' },
    story: { proposition: '新命题必须足够具体', looseEnds: ['新悬念留给续篇'] },
    world: { entries: [{ id: entry.id, name: '许灯改', description: '新的详细人物设定描述文本内容' }, { id: otherEntry.id, label: '新标签' }], relations: [{ id: relation.id, label: '新关系', description: '新关系详情' }] },
    timeline: { events: [{ index: 0, event: '新的时间线事件文本', subjectIds: [entry.id] }], threads: [{ id: thread.id, title: '新伏笔标题', clue: '新线索', secret: '新真相', closureIntent: 'carry' }, ...(book.production.plan.timeline.threads.filter((row) => row.id !== thread.id).map((row) => ({ id: row.id })))] },
    volumes: [{ id: volume.id, title: '新卷名', coreEvent: '新的核心事件', entryState: '新入卷状态', exitState: '新出卷状态', function: '发展', payoff: '新的回报', wordRange: { min: 1000, max: 9000 } }],
    segments: [{ id: segment.id, title: '新段名', goal: '新的分段目标内容', turn: '新的转折内容', entryState: segment.entryState, exitState: '新出段状态', readerExpectation: '新的读者期待', openNow: ['揭晓一'], holdNow: ['保留一'], payoffIds: [], arc: [{ chapterId: segment.arc[0].chapterId, tension: '爆发', emotion: '燃', intensity: 9 }] }, ...(book.production.plan.segments[1] ? [{ id: book.production.plan.segments[1].id, entryState: '新出段状态' }] : [])],
    outlines: [{ id: outline.id, title: '新章名', beat: '新的详细章纲内容文本足够长一些', writingBrief: '新的写作提示内容文本足够长一些', mustDeliver: '新的必交付内容', hold: '新的保留内容', povId: outline.povId, placeId: outline.placeId, referenceIds: [outline.povId, outline.placeId], threadIds: [thread.id], actions: [{ actorId: entry.id, action: '新的行动描述', cause: '新的行动原因描述' }] }],
  });
  assert.equal(summary.applied, true);
  assert.equal(summary.planVersion, 2);
  assert.equal(book.title, '潮门·改');
  assert.equal(book.production.planVersion, 2);
  assert.equal(book.production.plan.outlines[0].title, '新章名');
  assert.equal(book.chapters[0].title, '新章名');
  assert.equal(book.chapters[0].beat, '新的详细章纲内容文本足够长一些');
  assert.equal(book.entries.find((row) => row.id === entry.id).name, '许灯改');
  assert.equal(book.entries.find((row) => row.id === entry.id).description, '新的详细人物设定描述文本内容');
  assert.equal(book.relations.find((row) => row.id === relation.id).label, '新关系');
  assert.equal(book.threads.find((row) => row.id === thread.id).title, '新伏笔标题');
  assert.equal(book.threads.find((row) => row.id === thread.id).closureIntent, 'carry');
  assert.equal(book.threads.find((row) => row.id === thread.id).payoffId, '');
  assert.equal(book.production.plan.volumes[0].title, '新卷名');
  assert.equal(book.production.plan.segments[0].readerExpectation, '新的读者期待');
  assert.equal(book.production.plan.segments[0].arc[0].intensity, 9);
  assert.equal(book.production.plan.story.looseEnds[0].text, '新悬念留给续篇');

  // 无效保存：空标题失败、字段错误、整体不变
  const snapshot = structuredClone(book);
  assert.throws(() => updatePreparation(book, { book: { title: '   ' } }), /书名不能为空/);
  assert.throws(() => updatePreparation(book, { outlines: [{ id: outline.id, title: '' }] }), (error) => error.fieldErrors?.length > 0 && /第 1 章/.test(error.message));
  assert.throws(() => updatePreparation(book, { segments: [{ id: segment.id, firstChapterId: 'other' }] }), /不支持修改/);
  assert.throws(() => updatePreparation(book, { outlines: [{ id: outline.id, povId: 'not-a-person' }] }), /缺少有效角色|引用越界/);
  assert.deepEqual(book, snapshot);
});

test('部分生成时只校验已生成范围；已有完整计划后重新生成进入工作内容，未通过前保留旧计划并禁用正文生成', async () => {
  const partial = formalProject({ title: '半程', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  partial.production.phase = 'plan';
  partial.production.pendingPlan = {
    id: 'work', status: 'draft', basePlanVersion: 0, basis: formalBasis(partial),
    story: { proposition: '一个命题', conflict: '一个具体冲突', stakes: '一个失败代价', opening: '一个故事开局', turningPoint: '一个关键转折', climax: '一个故事高潮', ending: '一个故事结局', closed: true, looseEnds: [] },
    world: { entries: [{ id: 'lead', group: '人物', name: '许灯', description: '港务抄写员想保住交接记录' }, { id: 'port', group: '世界观', name: '潮门港', description: '开闸须双人签章越权即停职' }], relations: [] },
  };
  updatePreparation(partial, { story: { proposition: '改过的命题' } });
  assert.equal(partial.production.pendingPlan.story.proposition, '改过的命题');
  assert.equal(partial.production.plan, null);
  assert.throws(() => updatePreparation(partial, { story: { proposition: '' } }), /story.proposition|具体命题/);
  assert.equal(partial.production.pendingPlan.story.proposition, '改过的命题');

  const book = await ready();
  const p = book.production, oldPlan = structuredClone(p.plan);
  // 模拟重新生成：新工作内容只含故事主线
  p.pendingPlan = { id: 'regen', status: 'draft', basePlanVersion: 1, basis: formalBasis(book), story: structuredClone(oldPlan.story) };
  p.phase = 'ready';
  updatePreparation(book, { story: { opening: '重新生成的新开局' } });
  assert.equal(p.planVersion, 1);
  assert.deepEqual(p.plan, oldPlan);
  assert.equal(p.pendingPlan.story.opening, '重新生成的新开局');
  assert.equal(formalCanDraft(book), false, '新内容未全量通过前禁用正文生成');
  // 缺失分区编辑时从旧计划补入工作副本，不清空已应用计划
  updatePreparation(book, { volumes: [{ id: oldPlan.volumes[0].id, title: '重新生成时编辑分卷' }] });
  assert.equal(p.pendingPlan.volumes[0].title, '重新生成时编辑分卷');
  assert.deepEqual(p.plan, oldPlan);
  assert.equal(p.planVersion, 1);
});

test('筹备变更只标记受影响章节基于旧筹备，不重写已自动应用的正文与历史', async () => {
  const book = await ready();
  const p = book.production;
  const batch = { id: 'batch', planVersion: p.planVersion, parts: [] };
  const [c0, c1, c2] = book.chapters;
  applyFormalDraft(book, c1, stageFormalDraft(book, c1, batch, '雨停了，她把登记簿放回柜中。门外传来一阵脚步声，她合上账本，起身走向窗边。', formalWritingInput(book, c1, batch).inputs));
  applyFormalDraft(book, c2, stageFormalDraft(book, c2, batch, '风停了，他把潮门记录合上。潮水退去以后，码头上只剩几盏昏黄的灯还亮着。', formalWritingInput(book, c2, batch).inputs));
  assert.equal(c1.state, '已完成');
  assert.equal(c2.state, '已完成');
  const before = [structuredClone(c1), structuredClone(c2)];
  // 修改第 10 章章纲：没有正文的第 2、3 章正文不被改写
  updatePreparation(book, { outlines: [{ id: book.chapters[9].id, beat: '第 10 章换成新的详细剧情内容' }] });
  assert.equal(c1.body, before[0].body);
  assert.equal(c2.body, before[1].body);
  assert.deepEqual(c1.history, before[0].history);
  assert.deepEqual(c2.history, before[1].history);
  assert.equal(c1.preparationStale, undefined, '无关章节不标旧筹备');
  assert.equal(c2.preparationStale, undefined, '无关章节不标旧筹备');
  // 修改第 2 章章纲：第 2 章标基于旧筹备，正文保持已自动应用的最新版
  updatePreparation(book, { outlines: [{ id: c1.id, beat: '第 2 章换成新的详细剧情内容文本' }] });
  assert.equal(c1.body, before[0].body, '筹备变更不重写正文');
  assert.equal(c1.state, '已完成');
  assert.ok(c1.preparationStale, '受影响章节标记基于旧筹备');
  assert.ok(c1.recheck?.some((row) => row.key === 'preparation' && /基于旧筹备/.test(row.reason)));
  // 修改第 1 章章尾预定结果：下游第 2 章因交接定义变化标记旧筹备，仍不重写正文
  const latest = structuredClone(c1.body);
  updatePreparation(book, { outlines: [{ id: c0.id, mustDeliver: '换成一个新的章尾预定结果' }] });
  assert.equal(c1.body, latest);
  assert.ok(c1.preparationStale);
});

test('已有正文与已通过章节不被改写：只标记基于旧筹备/需复核，不自动重写', async () => {
  const book = await ready();
  const p = book.production;
  const [c0, c1, c2] = book.chapters;
  Object.assign(c0, { state: '已完成', body: '第一章作者正文。', version: 2, history: [{ id: 'snap-1', at: '2026-01-01T00:00:00.000Z', label: '旧稿', body: '旧正文' }], confirmedHandoff: { revision: 2, definition: 'old', rows: [] } });
  Object.assign(c2, { state: '已完成', body: '第三章作者正文。', version: 1, history: [] });
  book.facts = [{ id: 'fact-1', chapterId: c0.id, revision: 2, kind: '物品', claim: '第一章事实', quote: '第一章作者正文。', scope: '不限视角', subjectIds: [], knownBy: [], threadId: '' }];
  const factBefore = structuredClone(book.facts);
  const bodyBefore = c0.body, historyBefore = structuredClone(c0.history);
  updatePreparation(book, { outlines: [{ id: c1.id, beat: '第二章换成新的详细剧情内容文本' }] });
  assert.equal(c0.body, bodyBefore);
  assert.deepEqual(c0.history, historyBefore);
  assert.deepEqual(book.facts, factBefore);
  assert.equal(c1.state === '已完成', false);
  assert.ok(c2.preparationStale, '下游已通过章节标记基于旧筹备');
  assert.equal(c2.body, '第三章作者正文。');
  assert.ok(c2.recheck?.some((row) => row.key === 'preparation' && /基于旧筹备/.test(row.reason)));
  assert.equal(handoffCurrent(book, c0), false, '上游交接定义变化后旧确认交接失效');
});

test('统一生成锁：运行中任务锁定并提示；暂停批次可编辑且旧批次失效', async () => {
  const book = await ready();
  const p = book.production;
  p.writingBatch = { id: 'w', planVersion: p.planVersion, chapterIds: [book.chapters[0].id], cursor: 0, state: 'running', usedCalls: 0, callLimit: 10, chapterUsed: 0, perChapterLimit: 5, parts: [] };
  assert.equal(preparationEditLocked(book), true);
  assert.throws(() => updatePreparation(book, { story: { proposition: '不能改的命题' } }), new RegExp(preparationLockMessage));
  p.writingBatch.state = 'paused';
  assert.equal(preparationEditLocked(book), false);
  const before = book.production.planVersion;
  updatePreparation(book, { story: { proposition: '暂停期间可以修改的命题' } });
  assert.equal(book.production.planVersion, before + 1);

  const partial = formalProject({ title: '半程锁', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  partial.production.phase = 'plan';
  partial.production.preparation = { state: 'paused', index: 1, total: 6, kind: 'world', reason: '已暂停' };
  partial.production.pendingPlan = { id: 'work', status: 'draft', basePlanVersion: 0, basis: formalBasis(partial),
    story: { proposition: '一个命题', conflict: '一个具体冲突', stakes: '一个失败代价', opening: '一个故事开局', turningPoint: '一个关键转折', climax: '一个故事高潮', ending: '一个故事结局', closed: true, looseEnds: [] } };
  updatePreparation(partial, { story: { proposition: '暂停批次期间的新命题' } });
  assert.equal(partial.production.preparation.stale, true);
  assert.match(partial.production.preparation.reason, /失效/);

  const migrationBook = await ready();
  migrationBook.migration = { confirmedMapping: { confirmedAt: '2026-01-01T00:00:00.000Z', mappingVersion: 1, newGenre: '奇幻', premise: '原主线', worldDirection: '规则', protagonist: '主角', characters: '角色', forbidden: '', strategy: '守住节奏与爽点位', profileHash: 'h', chapterTargets: [], reconstruction: {} }, profile: { confirmedAt: '2026-01-01T00:00:00.000Z', hash: 'h' } };
  migrationBook.production.plan.mappingVersion = 1;
  migrationBook.migration.analysis = { state: 'running' };
  assert.equal(preparationEditLocked(migrationBook), true);
  migrationBook.migration.analysis.state = 'done';
  migrationBook.migration.mappingRunning = true;
  assert.equal(preparationEditLocked(migrationBook), true);
  migrationBook.migration.mappingRunning = false;
  migrationBook.production.importedHandoff = { state: 'running' };
  assert.equal(preparationEditLocked(migrationBook), true);
  migrationBook.production.importedHandoff.state = 'paused';
  assert.equal(preparationEditLocked(migrationBook), false);
});

test('迁书设定确认后可改：保存即更新当前设定，不改已生成计划或正文，只标记基于旧设定', async () => {
  const book = await ready();
  book.migration = { confirmedMapping: { confirmedAt: '2026-01-01T00:00:00.000Z', mappingVersion: 1, newGenre: '奇幻', premise: '原主线', worldDirection: '规则', protagonist: '主角', characters: '角色', forbidden: '', strategy: '守住节奏与爽点位', profileHash: 'h', chapterTargets: [], reconstruction: { conflict: '旧冲突', solutions: '旧解法', costs: '旧代价', consequences: '旧影响', worldRules: ['旧规则'], characters: [{ slotId: 'role-1', name: '沈砚', motivation: '查案', obstacle: '失忆', arc: '担当' }], payoffDesign: [{ chainId: 'payoff-1', setup: '质疑', pressure: '验印', payoff: '复原', upgrade: '资源' }], notes: '保留说明' } }, profile: { confirmedAt: '2026-01-01T00:00:00.000Z', hash: 'h' } };
  book.migration.mapping = { version: 1, profileHash: 'h', draft: structuredClone(book.migration.confirmedMapping.reconstruction) };
  book.production.plan.mappingVersion = 1;
  book.chapters[0].body = '作者正文';
  const planBefore = structuredClone(book.production.plan);
  const bodyBefore = book.chapters[0].body;
  updatePreparation(book, { migration: { premise: '新的主线与结局', forbidden: '旧元素', reconstruction: { costs: '作者改过的代价', solutions: '' } } });
  assert.equal(book.migration.confirmedMapping.mappingVersion, 2);
  assert.equal(book.migration.confirmedMapping.premise, '新的主线与结局');
  assert.equal(book.migration.confirmedMapping.reconstruction.costs, '作者改过的代价');
  assert.equal(book.migration.confirmedMapping.reconstruction.solutions, '', '空的辅助字段可保存');
  assert.equal(book.migration.confirmedMapping.reconstruction.conflict, '旧冲突', '未在补丁中的重建字段保留');
  assert.equal(book.migration.confirmedMapping.reconstruction.worldRules[0], '旧规则');
  assert.equal(book.migration.confirmedMapping.reconstruction.characters[0].name, '沈砚');
  assert.equal(book.migration.confirmedMapping.reconstruction.payoffDesign[0].chainId, 'payoff-1');
  assert.equal(book.migration.confirmedMapping.reconstruction.notes, '保留说明');
  assert.equal(book.migration.mapping.draft.costs, '作者改过的代价');
  assert.deepEqual(book.production.plan, planBefore, '不自动改写已生成计划');
  assert.equal(book.chapters[0].body, bodyBefore, '不改已生成正文');
  assert.equal(planUsesOldSettings(book), true);
});

test('资料与伏笔按稳定 ID 合并：保留作者修改的实际回收与状态，编辑器统一走 updatePreparation', async () => {
  const book = await ready();
  const thread = book.threads[0];
  const entry = book.entries.find((row) => row.group === '人物');
  const relation = book.relations[0];
  thread.actualId = book.chapters[0].id;
  thread.status = '已回收';
  const planBefore = structuredClone(book.production.plan);
  updatePreparation(book, {
    world: { entries: [{ id: entry.id, name: '改名后的人物', label: '新标签' }], relations: [{ id: relation.id, label: '改名后的关系' }] },
    timeline: { threads: [{ id: thread.id, title: '改名后的伏笔', clue: '改后的线索', secret: '改后的真相' }] },
  });
  assert.equal(book.production.planVersion, 2);
  assert.equal(book.production.plan.world.entries.find((row) => row.id === entry.id).name, '改名后的人物');
  assert.equal(book.production.plan.world.relations.find((row) => row.id === relation.id).label, '改名后的关系');
  assert.equal(book.production.plan.timeline.threads.find((row) => row.id === thread.id).title, '改名后的伏笔');
  assert.equal(book.entries.find((row) => row.id === entry.id).name, '改名后的人物');
  assert.equal(book.relations.find((row) => row.id === relation.id).label, '改名后的关系');
  assert.equal(book.threads.find((row) => row.id === thread.id).title, '改名后的伏笔');
  assert.equal(book.threads.find((row) => row.id === thread.id).actualId, book.chapters[0].id, '保留实际回收章');
  assert.equal(book.threads.find((row) => row.id === thread.id).status, '已回收', '保留作者改过的状态');
  assert.notDeepEqual(book.production.plan, planBefore);
});

test('备份往返保留旧筹备标记与计划设定版本；读取不写库', async () => {
  const book = await ready();
  const [, c1, c2] = book.chapters;
  Object.assign(c2, { state: '已完成', body: '第三章正文。', version: 1 });
  updatePreparation(book, { outlines: [{ id: c1.id, beat: '第二章换成新的详细剧情内容文本' }] });
  assert.ok(c2.preparationStale?.fromVersion === 1);
  book.production.plan.mappingVersion = 3;
  const restored = parseBackup(JSON.stringify(book)).projects[0];
  assert.equal(restored.production.plan.mappingVersion, 3);
  assert.deepEqual(restored.chapters[2].preparationStale, c2.preparationStale);
  assert.equal(restored.chapters[2].body, '第三章正文。');
});

test('主进程差异保护：放行 AI 检查点，拒绝绕过编辑，不影响导航与其他作品', async () => {
  const book = formalProject({ title: '潮门', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const other = formalProject({ title: '其他作品', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  const db = { projects: [book, other], projectId: book.id, chapterId: book.chapters[0].id };
  // 准备运行中：保存运行标记与新增章节是检查点
  book.production.phase = 'plan';
  book.production.preparation = { state: 'running', index: 1, total: 6, kind: 'story' };
  book.production.pendingPlan = { id: 'work', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  const prev = structuredClone(db);
  const checkpoint = structuredClone(db);
  checkpoint.projects[0].production.pendingPlan.story = { proposition: '模型刚生成的新命题', conflict: '模型生成的冲突', stakes: '模型生成的代价', opening: '模型生成的开局', turningPoint: '模型生成的转折', climax: '模型生成的高潮', ending: '模型生成的结局', closed: true, looseEnds: [] };
  checkpoint.projects[0].production.usedCalls += 1;
  assert.equal(preparationSaveViolation(prev, checkpoint), '', 'AI 检查点保存放行');
  const bypass = structuredClone(prev);
  bypass.projects[0].title = '绕过修改书名';
  assert.match(preparationSaveViolation(prev, bypass), /不能改动作品信息/);
  const prevFull = structuredClone(db);
  prevFull.projects[0].production.pendingPlan.story = { proposition: '模型已保存的命题', conflict: '模型已保存的冲突', stakes: '模型已保存的代价', opening: '模型已保存的开局', turningPoint: '模型已保存的转折', climax: '模型已保存的高潮', ending: '模型已保存的结局', closed: true, looseEnds: [] };
  const bypassPending = structuredClone(prevFull);
  bypassPending.projects[0].production.pendingPlan.story.proposition = '绕过修改工作内容';
  assert.match(preparationSaveViolation(prevFull, bypassPending), /不能编辑筹备内容/);
  const nav = structuredClone(prev);
  nav.projects[0].lastChapterId = 'other-chapter';
  nav.projectId = other.id;
  nav.projects[1].updatedAt = '2026-01-01T00:00:00.000Z';
  assert.equal(preparationSaveViolation(prev, nav), '', '导航与其他作品保存不受影响');
});

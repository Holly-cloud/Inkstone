import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  migrationProject, normalizeProfile, confirmProfile, normalizeSettings, normalizeMappingDraft,
  buildMigrationBrief, profileCore, PROFILE_LIMITS, SETTINGS_IDEA_LIMIT,
} from '../src/book-migration/migration-model.mjs';
import { createMigrationController } from '../src/book-migration/migration-client.js';
import { renderMigrationCard } from '../src/book-migration/migration-view.js';
import { runModel } from '../src/model-access/service.mjs';

const USER_GENRE = '现代题材末世。';
const USER_IDEA = '讲的呢，当时人类科技已经非常的先进他们的科技甚至已经开始触碰到人类永生的层次。但是他们没有注意到原来在这个世界之外，还有一个更高维度的文明正在管理着这个世界。于是。当人类即将触碰到永生的边界的时候，这个高维的文明开始出手阻挡他们。也就是将人类文明进行抹杀。他们派出了一个神秘的文明侵入地球。开始对整个星球的人类进行全方位的追杀吸取他们的灵魂带走所有的人类以确保这个文明不会触碰到永生的边界。这个故事进行过程中。我们要体现的便是人类在末世。在末世之中的众生相，他们。在这个世界中，求生的种种。求生的种种表现。无不再散发人性情感的光辉';

function fixtureProfile() {
  return normalizeProfile({
    structure: { segments: [{ id: 'seg-1', sourceRange: [1, 20], role: '开端', function: '长期被低估的主角在公开且不可抵赖的验证场合证明能力，使原有权力关系逆转', turn: '旧秩序被迫让步', exitState: '新压力出现' }] },
    rhythm: { chapters: [{ index: 1, intensity: 5, tension: '推进', emotion: '紧', hookIn: '悬念', hookOut: '反转', pressure: '压力', payoff: '能力验证' }], hookTypes: ['悬念', '反转'] },
    payoffChains: [{ id: 'payoff-1', type: '能力验证', setup: '主角被低估并被质疑', pressure: '规则限制且对手施压', payoff: '主角证明能力', upgrade: '获得更高资源与风险', interval: '两章', expectation: '读者期待公开验证', effect: '扬眉吐气' }],
    roleSlots: [{ id: 'role-1', function: '被低估的主角功能位', motivation: '证明能力', obstacle: '规则束缚', arc: '从隐忍到主动承担代价', voice: { sentenceLength: '短句', directness: '直接', emotionality: '克制' }, relations: [{ to: 'role-2', tension: '对立' }] },
      { id: 'role-2', function: '施压的对手功能位', motivation: '维持秩序', obstacle: '低估主角', arc: '从强势到被迫让步', voice: { sentenceLength: '中句', directness: '绕弯', emotionality: '外放' }, relations: [] }],
    relationArcs: [{ id: 'rel-1', from: 'role-1', to: 'role-2', tension: '公开对立' }],
    knowledge: { gaps: [] },
  });
}

function makeBook(seed = {}) {
  const book = migrationProject({ title: '新作', genre: '' }, 'migration20');
  book.migration.profile = confirmProfile(fixtureProfile(), { at: '2026-12-22T00:00:00.000Z' });
  book.migration.analysis = { callLimit: 30, usedCalls: 0, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.settingsSeed = normalizeSettings(seed);
  return book;
}

const FOLLOW_IDEA = {
  newGenre: '现代末世科幻',
  premise: '人类科技逼近永生边界时，更高维度的文明派出神秘文明侵入地球，全方位追杀并带走人类，阻止人类触碰永生。主角在末世中求生并见证众生相，最终在一次次牺牲与选择中守住人性情感的光辉，走向人类与高维文明正面相对的结局。',
  worldDirection: '世界仍以现代科技为基础，永生边界是力量与禁忌的临界点；更高维度文明通过神秘文明执行猎杀，人类每一次接近永生都会触发更严厉的阻挡，求生资源与人性的取舍由此成为冲突核心。',
  protagonist: '开局是接近永生实验边缘的普通人，在神秘文明入侵后失去安稳生活，最想弄清高维文明为何阻挡人类并保护身边的人；他的短板是力量有限，必须在末世求生中做出取舍。',
  characters: '主角（主角功能位）：在末世求生中坚持人性光辉，想查清高维文明阻挡人类的原因，阻碍是神秘文明的猎杀与自身力量不足，从被动求生到主动寻找真相。同伴（对手功能位）：掌握部分末世生存资源，想维持秩序，阻碍是主角不断挑战其决定，从强硬到被迫合作。',
};

test('和 AI 一起写：完整用户新题材与核心创意进入模型请求和系统提示，已填字段不被覆盖', async () => {
  const book = makeBook({ newGenre: USER_GENRE, idea: USER_IDEA, forbidden: '青岚宗' });
  const inputs = [];
  let saved = 0;
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => { saved += 1; }, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async (task, input) => {
      inputs.push({ task, input });
      if (task === 'migration-settings') {
        // 模型故意多返回 idea/newGenre，验证作者输入不会被覆盖。
        return { settings: { ...FOLLOW_IDEA, newGenre: '模型另写的无关题材', idea: '模型另写的无关创意' } };
      }
      assert.equal(task, 'migration-map');
      return { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } };
    },
  });
  await desk.handleAction('migration-settings-mode', 'hybrid');
  await desk.handleAction('migration-start-generation', '');
  assert.deepEqual(inputs.map(item => item.task), ['migration-settings', 'migration-map'], '一次点击自动串联设定与结构生成');
  assert.equal(inputs[0].task, 'migration-settings');
  const sent = inputs[0].input;
  assert.equal(sent.settings.idea, USER_IDEA, '完整核心创意随 settings 发送');
  assert.equal(sent.settings.newGenre, USER_GENRE, '完整新题材随 settings 发送');
  assert.equal(sent.authorBasis.idea, USER_IDEA, '完整核心创意随 authorBasis 置顶发送');
  assert.equal(sent.authorBasis.newGenre, USER_GENRE, '完整新题材随 authorBasis 置顶发送');
  assert.equal(sent.existing.newGenre, USER_GENRE, '已填新题材列为硬约束');
  assert.deepEqual(sent.requestedFields, ['premise', 'worldDirection', 'protagonist', 'characters']);
  assert.equal(sent.settings.forbidden, '青岚宗');
  assert.equal(book.migration.settingsSeed.idea, USER_IDEA, '完整核心创意保留');
  assert.equal(book.migration.settingsSeed.newGenre, USER_GENRE, '用户新题材不被 AI 覆盖');
  assert.equal(book.migration.settingsSeed.forbidden, '青岚宗');
  for (const key of ['premise', 'worldDirection', 'protagonist', 'characters']) assert.equal(book.migration.settingsSeed[key], FOLLOW_IDEA[key], key + ' 已补全');
  assert.equal(book.migration.settingsSources.idea, 'user');
  assert.equal(book.migration.settingsSources.newGenre, 'user');
  assert.equal(book.migration.settingsSources.premise, 'ai');
  assert.ok(saved > 0);

  // 用真实请求组装把同一份 input 交给 runModel，检查模型实际收到的 system 与 user 提示。
  let body;
  const config = { mode: 'live', model: 'stub-model', protocol: 'chat-completions', line: 'deepseek', endpoint: 'https://example.invalid/model' };
  const result = await runModel(config, 'migration-settings', sent, null, null, async (_endpoint, req) => {
    body = JSON.parse(req.body);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ settings: FOLLOW_IDEA }) } }] });
  });
  assert.ok(result?.settings?.premise, '调用仍返回模型结果');
  assert.equal(body.messages[0].role, 'system');
  const system = body.messages[0].content;
  const user = body.messages[1].content;
  assert.ok(system.includes(USER_IDEA), '系统提示逐字包含完整核心创意');
  assert.ok(system.includes(USER_GENRE), '系统提示逐字包含完整新题材');
  assert.match(system, /最高优先的创作依据/);
  assert.match(system, /不得忽略作者创意另起一套无关的世界/);
  assert.match(system, /直接延续上述作者内容的题材、世界背景、人物/);
  assert.match(system, /旧书蓝图只提供功能位、节奏与爽点链参考/);
  assert.match(system, /把蓝图落点改写到作者的故事上/);
  assert.match(system, /本次需要生成或重写的字段：premise（新书的主线与结局）/);
  const userInput = JSON.parse(user);
  assert.equal(userInput.settings.idea, USER_IDEA);
  assert.equal(userInput.authorBasis.idea, USER_IDEA);
  assert.equal(userInput.authorBasis.newGenre, USER_GENRE);
});

test('全部交给 AI：不含作者已写内容时不注入作者依据块，仍按旧书结构原创五字段', async () => {
  const book = makeBook({});
  const inputs = [];
  const desk = createMigrationController({
    getBook: () => book, roleLineLabel: () => '', notice: () => {}, render: () => {}, showDialog: () => {}, dialog: null,
    saveBook: async () => {}, getCurrentChapter: () => null, canDraft: () => false, desktop: undefined,
    generate: async (task, input) => {
      inputs.push({ task, input });
      return task === 'migration-settings'
        ? { settings: FOLLOW_IDEA }
        : { reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } };
    },
  });
  await desk.handleAction('migration-settings-mode', 'ai');
  await desk.handleAction('migration-start-generation', '');
  assert.deepEqual(inputs.map(item => item.task), ['migration-settings', 'migration-map'], '空表单先由 AI 构思设定，再生成结构');
  const sent = inputs[0].input;
  assert.equal('authorBasis' in sent, false, '空表单不带作者依据块');
  assert.equal(sent.settings.idea, '');
  assert.deepEqual(sent.requestedFields, ['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']);
  for (const key of ['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']) assert.equal(book.migration.settingsSeed[key], FOLLOW_IDEA[key]);
  assert.equal(book.migration.settingsSeed.idea, '');
  assert.equal(desk.buildVm(book).settingsMode, 'ai');

  let body;
  const config = { mode: 'live', model: 'stub-model', protocol: 'chat-completions', endpoint: 'https://example.invalid/model' };
  await runModel(config, 'migration-settings', sent, null, null, async (_endpoint, req) => {
    body = JSON.parse(req.body);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ settings: FOLLOW_IDEA }) } }] });
  });
  const system = body.messages[0].content;
  assert.doesNotMatch(system, /作者亲手写下的内容（最高优先的创作依据/);
  assert.match(system, /只有作者内容为空（全部交给 AI）时，才按旧书蓝图自由原创整套新设定/);
  assert.match(system, /全局|旧书抽象蓝图|migration-settings/);
});

test('迁移草案与后续筹备：核心创意持续进入提示词与 migrationBrief，不被蓝图或截断丢掉', async () => {
  const book = makeBook({ newGenre: USER_GENRE, idea: USER_IDEA, premise: FOLLOW_IDEA.premise, worldDirection: FOLLOW_IDEA.worldDirection, protagonist: FOLLOW_IDEA.protagonist, characters: FOLLOW_IDEA.characters });
  const settings = book.migration.settingsSeed;
  const profile = book.migration.profile;

  // 草案生成请求同样把作者已确认设定/创意放在系统提示最优先位置。
  let body;
  const config = { mode: 'live', model: 'stub-model', protocol: 'chat-completions', endpoint: 'https://example.invalid/model' };
  await runModel(config, 'migration-map', { projectId: book.id, profile: profileCore(profile), settings }, null, null, async (_endpoint, req) => {
    body = JSON.parse(req.body);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ reconstruction: { worldRules: ['规则'], conflict: '冲突', solutions: '解法', costs: '代价', consequences: '影响', characters: [], payoffDesign: [], notes: '' } }) } }] });
  });
  const system = body.messages[0].content;
  assert.ok(system.includes(USER_IDEA), '草案系统提示逐字包含完整核心创意');
  assert.ok(system.includes(USER_GENRE), '草案系统提示逐字包含完整新题材');
  assert.match(system, /作者已确认的新书设定（最高优先的创作依据/);
  assert.match(system, /不得忽略或另起无关设定/);
  assert.match(system, /冲突时按作者设定改写蓝图落点/);
  assert.match(system, /conflict、solutions、costs、consequences 四个核心字段必须是内容充实的非空字符串字面量/);
  assert.match(system, /不得返回数组、对象、数字、单数\/别名键或省略/);
  assert.equal(JSON.parse(body.messages[1].content).settings.idea, USER_IDEA);

  // 后续筹备的 migrationBrief 必须带 idea / newGenre / premise，且不得超过字节上限。
  const full = structuredClone(book);
  full.migration.confirmedMapping = { mappingVersion: 1, confirmedAt: '2026-12-22T00:00:00.000Z', profileHash: profile.hash, ...settings, chapterTargets: [], reconstruction: normalizeMappingDraft({ conflict: '冲突' }) };
  for (const kind of ['story', 'world', 'timeline', 'volumes', 'segments', 'outlines']) {
    const brief = buildMigrationBrief(full, { kind, start: 0, end: 5 });
    assert.equal(brief.idea, USER_IDEA, kind + ' 切片保留完整核心创意');
    assert.equal(brief.newGenre, USER_GENRE, kind + ' 切片保留新题材');
    assert.equal(brief.premise, FOLLOW_IDEA.premise, kind + ' 切片保留主线与结局');
    assert.match(brief.rule, /核心创意（idea）.*最高优先的创作依据/);
    assert.ok(new TextEncoder().encode(JSON.stringify(brief)).length <= PROFILE_LIMITS.briefBytes);
  }

  // 超长创意与堆满蓝图数组时，只裁蓝图数组，不丢作者创意，也不会卡在循环里。
  const longIdea = '末'.repeat(SETTINGS_IDEA_LIMIT);
  const huge = structuredClone(full);
  huge.migration.confirmedMapping.idea = longIdea;
  huge.migration.profile.roleSlots = Array.from({ length: 12 }, (_, i) => ({ ...profile.roleSlots[0], id: 'role-' + i, function: '长'.repeat(300), arc: '长'.repeat(300) }));
  huge.migration.profile.payoffChains = Array.from({ length: 60 }, (_, i) => ({ ...profile.payoffChains[0], id: 'payoff-' + i, setup: '长'.repeat(240), pressure: '长'.repeat(240), payoff: '长'.repeat(240), upgrade: '长'.repeat(240) }));
  const trimmed = buildMigrationBrief(huge, { kind: 'story' });
  assert.equal(trimmed.idea, longIdea, '超限裁剪不丢核心创意');
  assert.equal(trimmed.truncated, true);
  assert.ok(new TextEncoder().encode(JSON.stringify(trimmed)).length <= PROFILE_LIMITS.briefBytes);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrationProject, isMigrationProject, migrationStage, migrationStepOf, estimateMigrationCalls, buildExtractBatches, normalizeProfile, confirmProfile, profileHash, profileBytes, filterProfileByDropped, checkProfileLeak, checkCandidateBody, checkPlanLeak, computeChapterTargets, bindChapterTargets, normalizeSettings, normalizeMappingDraft, mappingFingerprint, migrationReadyFor, buildMigrationBrief, formalBasisSuffix, rhythmComparison, forbiddenTerms, stableHash, currentMigrationCheck, migrationCallLimitFor, migrationSourceCostNote, PROFILE_LIMITS } from '../src/book-migration/migration-model.mjs';
import { formalBasis, formalProject, validateFormalPlan, inspectFormalReply, nextFormalRequest, formalInput, formalPreparationCallsForCount, formalCount } from '../src/project/formal-production.js';

const chaptersOf = (counts, { ignored = [] } = {}) => {
  let cursor = 0;
  return counts.map((len, index) => {
    const item = { index, title: '第' + (index + 1) + '章', start: cursor, end: cursor + len, chars: len, words: Math.round(len * 0.9), ignored: ignored.includes(index), kind: 'chapter' };
    cursor += len;
    return item;
  });
};

const baseProfile = () => normalizeProfile({
  structure: { segments: [{ id: 'seg-1', sourceRange: [1, 2], role: '开端', function: '长期被低估的主角在公开且不可抵赖的验证场合证明能力，使原有权力关系逆转', turn: '旧秩序被迫让步', exitState: '新压力出现' }] },
  rhythm: { chapters: [{ index: 1, intensity: 4, tension: '推进', emotion: '紧', hookIn: '悬念', hookOut: '反转', pressure: '压迫', payoff: '能力验证' }, { index: 2, intensity: 8, tension: '爆发', emotion: '燃', hookIn: '悬念', hookOut: '承诺', pressure: '高潮', payoff: '身份揭晓' }], hookTypes: ['悬念', '反转'] },
  payoffChains: [{ id: 'payoff-1', type: '能力验证', setup: '主角被低估并被当众质疑', pressure: '规则限制与对手施压', payoff: '主角在公开验证场合证明能力', upgrade: '获得更高资源与更大风险', interval: '两章', expectation: '读者等待公开验证', effect: '扬眉吐气' }],
  roleSlots: [{ id: 'role-1', function: '被低估的主角功能位', motivation: '证明能力', obstacle: '规则束缚', arc: '从隐忍到主动承担代价', voice: { sentenceLength: '短句', directness: '直接', emotionality: '克制' }, relations: [{ to: 'role-2', tension: '对立' }] },
    { id: 'role-2', function: '施压的对手功能位', motivation: '维持秩序', obstacle: '低估主角', arc: '从强势到被迫让步', voice: { sentenceLength: '中句', directness: '绕弯', emotionality: '外放' }, relations: [] }],
  relationArcs: [{ id: 'rel-1', from: 'role-1', to: 'role-2', tension: '公开对立' }],
  knowledge: { gaps: [{ id: 'gap-1', whoKnowsSlot: '对手知情', readerAdvantage: '读者先知道真相', revealAt: '中段验证', holdUntil: '高潮前' }] },
});

function migratedBook({ choice = 'migration20', count = 20, sourceCount = 20, profile = baseProfile(), confirm = true } = {}) {
  const book = migrationProject({ title: '新作', genre: '奇幻' }, choice);
  if (book.production.targetCount !== count) {
    book.production.targetCount = count;
    book.chapters = Array.from({ length: count }, (_, index) => ({ ...book.chapters[0], id: 'chapter-' + index, title: '第 ' + (index + 1) + ' 章', goal: 2500 }));
  }
  const source = '第1章 原始\n' + '古老宗门青岚宗里，少年林阿九握紧木剑，在演武场上迎战强敌。'.repeat(20);
  book.migration.source = { sourceId: 'src-1', fileName: '原书.txt', originPath: 'C:/用户/原书.txt', sha256: 'a'.repeat(64), encoding: 'utf-8', bytes: 1000, chapterCount: sourceCount, indexCount: sourceCount, charCount: 1000, totalChars: 1000, parserVersion: 1, importedAt: '2026-12-17T00:00:00.000Z', copyState: 'stored' };
  book.migration.analysis = { callLimit: 12, usedCalls: 3, reviewCalls: 0, state: 'done', progress: {} };
  book.migration.profile = confirm ? confirmProfile(profile, { droppedIds: [], note: '蓝图说明', at: '2026-12-17T00:10:00.000Z' }) : profile;
  if (confirm) {
    const targets = computeChapterTargets(book.migration.profile, book.production.targetCount, { sourceChapters: sourceCount });
    const settings = normalizeSettings({ newGenre: '奇幻', premise: '记忆会流失的修复师公开复原被篡改的契约，揭开旧案。', worldDirection: '契约力量必须支付记忆代价', protagonist: '修复行会的年轻抄录员', characters: '主角务实克制，对手守序强硬', forbidden: '青岚宗, 林阿九', strategy: '守住节奏与爽点位' });
    book.migration.settingsSeed = settings;
    book.migration.mapping = { version: 1, profileHash: book.migration.profile.hash, draft: normalizeMappingDraft({ conflict: '新冲突', solutions: '新手段', costs: '新代价', consequences: '新后果', worldRules: ['契约规则'], characters: [{ slotId: 'role-1', name: '沈砚', motivation: '查清旧案', obstacle: '记忆流失', arc: '主动对抗' }], payoffDesign: [{ chainId: 'payoff-1', setup: '被质疑', pressure: '公开校验', payoff: '复原契约', upgrade: '获得禁档资格' }] }), warning: '', generatedAt: '2026-12-17T00:20:00.000Z', settings };
    book.migration.confirmedMapping = { mappingVersion: 1, confirmedAt: '2026-12-17T00:21:00.000Z', profileHash: book.migration.profile.hash, ...settings,
      chapterTargets: bindChapterTargets(targets.targets, book.chapters), reconstruction: book.migration.mapping.draft, targetsWarnings: targets.warnings, note: '' };
  }
  return { book, source };
}

test('迁书建项：20/60/80 与遵循原书规模，正式档上限不变', () => {
  for (const [choice, mode, count, limit] of [['migration20', 'formal20', 20, 30], ['migration60', 'formal60', 60, 90], ['migration80', 'formal80', 80, 84]]) {
    const book = migrationProject({ title: '书', genre: '' }, choice);
    assert.equal(book.production.mode, mode);
    assert.equal(book.production.targetCount, count);
    assert.equal(book.chapters.length, count);
    assert.equal(book.production.callLimit, limit);
    assert.equal(isMigrationProject(book), true);
    assert.equal(migrationStage(book), 'import');
    assert.equal(book.production.plan, null);
  }
  const source = migrationProject({ title: '书', genre: '' }, 'migrationSource');
  assert.equal(source.production.mode, 'migrationSource');
  assert.equal(source.production.targetCount, 0);
  assert.equal(source.chapters.length, 0);
  assert.equal(source.production.callLimit, 0);
  assert.equal(migrationCallLimitFor('migrationSource', 23) > formalPreparationCallsForCount(23) * 2, true);
  assert.match(migrationSourceCostNote(23), /更高|明显增加/);
  assert.match(migrationSourceCostNote(0), /更高|明显增加/);
});

test('迁书阶段派生与目标同步（遵循原书规模按有效章数）', () => {
  const book = migrationProject({ title: '书', genre: '' }, 'migrationSource');
  book.migration.source = { sourceId: 's', sha256: 'a'.repeat(64), copyState: 'stored' };
  assert.equal(migrationStage(book), 'parsed');
  assert.equal(migrationStepOf('parsed'), 2);
  book.migration.profile = { confirmedAt: '2026-01-01T00:00:00Z', hash: 'h' };
  assert.equal(migrationStage(book), 'analyzed');
  book.migration.confirmedMapping = { confirmedAt: '2026-01-02T00:00:00Z', profileHash: 'h' };
  assert.equal(migrationStage(book), 'confirmed');
  assert.equal(migrationStepOf('confirmed'), 4);
  book.migration.source.copyState = 'cleared';
  assert.equal(migrationStage(book), 'confirmed');
});

test('抽取分片：超长章切片并带重叠，预算随分片增加，单独预算公式稳定', () => {
  const chapters = chaptersOf([10000, 10000, 70000, 10000]);
  const batches = buildExtractBatches(chapters);
  assert.equal(batches.length, 5);
  const longPieces = batches.filter(b => b.chapters.includes(2));
  assert.equal(longPieces.length, 3);
  const pieces = longPieces.map(b => b.pieces[0]);
  assert.equal(pieces.length, 3);
  assert.deepEqual(pieces.map(p => p.of), [3, 3, 3]);
  assert.deepEqual(pieces.map(p => p.part), [1, 2, 3]);
  for (let i = 1; i < pieces.length; i++) assert.equal(pieces[i].start, pieces[i - 1].end - 400);
  for (const batch of longPieces) assert.ok(batch.pieces[0].end - batch.pieces[0].start <= 30000);
  const estimate = estimateMigrationCalls(chapters);
  assert.equal(estimate.extract, 5);
  assert.ok(estimate.callLimit > estimate.estimated);
  assert.equal(estimate.effectiveChapters, 4);
  const ignored = chaptersOf([20000, 20000, 20000], { ignored: [0] });
  assert.equal(estimateMigrationCalls(ignored).extract, 2);
});

test('蓝图归一化、剔除、哈希与快照体积上限', () => {
  const raw = baseProfile();
  assert.equal(raw.hash, profileHash(raw));
  assert.ok(raw.roleSlots.length === 2 && raw.payoffChains.length === 1);
  const dropped = filterProfileByDropped(raw, ['role:role-2', 'payoff:payoff-1']);
  assert.equal(dropped.roleSlots.length, 1);
  assert.equal(dropped.payoffChains.length, 0);
  const confirmed = confirmProfile(raw, { droppedIds: ['role:role-2'], note: '保留说明' });
  assert.equal(confirmed.roleSlots.length, 1);
  assert.notEqual(confirmed.hash, raw.hash);
  assert.equal(confirmed.note, '保留说明');
  assert.ok(profileBytes(confirmed) < PROFILE_LIMITS.sizeBytes);
  // 超出上限的列表归一化时被截断到白名单上限。
  const many = normalizeProfile({ payoffChains: Array.from({ length: 80 }, (_, i) => ({ id: 'p' + i, type: 't' })), roleSlots: Array.from({ length: 20 }, () => ({})) });
  assert.equal(many.payoffChains.length, 60);
  assert.equal(many.roleSlots.length, 12);
});

test('蓝图泄漏校验：原句/专名/长重合被拒，抽象表达通过', () => {
  const source = '第1章 原始\n' + '古老宗门青岚宗里，少年林阿九握紧木剑，在演武场上迎战强敌。'.repeat(20);
  const clean = baseProfile();
  assert.equal(checkProfileLeak(clean, source, forbiddenTerms(['青岚宗'], ['林阿九'])).hard, false);
  const named = structuredClone(clean);
  named.roleSlots[0].function = '林阿九在青岚宗比武';
  assert.equal(checkProfileLeak(named, source, forbiddenTerms([], ['林阿九'])).hard, true);
  const copied = structuredClone(clean);
  copied.structure.segments[0].function = '少年林阿九握紧木剑，在演武场上迎战强敌';
  const leak = checkProfileLeak(copied, source, []);
  assert.equal(leak.hard, true);
  assert.ok(leak.maxRun >= 12);
});

test('正文防泄漏检查：禁用词与原文重合硬拦，16–29 字提示，原书不在时仅保留禁用词', () => {
  const source = '第1章 原始\n' + '古老宗门青岚宗里，少年林阿九握紧木剑，在演武场上迎战强敌。'.repeat(20);
  const forbidden = forbiddenTerms(['林阿九', '潮门港'], []);
  const clean = checkCandidateBody('雨夜里，少年收好行囊，沿着山路独自向前走去。' + '远处的灯火在雾气里忽明忽暗，他握紧了手里的旧钥匙。'.repeat(3), source, forbidden);
  assert.equal(clean.available, true);
  assert.equal(clean.hard, false);
  assert.equal(clean.findings.length, 0);
  const named = checkCandidateBody('林阿九推门而入，屋里一片寂静。', source, forbidden);
  assert.equal(named.hard, true);
  assert.equal(named.findings[0].kind, 'forbidden');
  assert.equal('term' in named.findings[0], false, '检查结果不携带原书专名');
  assert.doesNotMatch(named.findings[0].message, /林阿九/);
  const copied = checkCandidateBody('古老宗门青岚宗里，少年林阿九握紧木剑，在演武场上迎战强敌。古老宗门青岚宗里，少年林阿九握紧木剑，不肯退让半步。', source, []);
  assert.equal(copied.hard, true);
  assert.ok(copied.findings.some(f => f.kind === 'overlap' && f.level === 'hard'));
  const short = checkCandidateBody('少年林阿九握紧木剑在演武场上迎战，不肯退后半步。', source, []);
  assert.equal(short.hard, false);
  assert.ok(short.findings.some(f => f.kind === 'overlap' && f.level === 'warn'));
  const unavailable = checkCandidateBody('林阿九推门而入。', '', forbidden);
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.hard, true);
  assert.match(unavailable.unavailableNote, /旧书原文比对不可用/);
  const unavailableClean = checkCandidateBody('雨夜里，少年收好行囊。', '', forbidden);
  assert.equal(unavailableClean.available, false);
  assert.equal(unavailableClean.hard, false);
  assert.equal(currentMigrationCheck({ version: 2, body: 'abc', migrationCheck: { revision: 2, bodyHash: stableHash('abc'), hard: false } }).hard, false);
  assert.equal(currentMigrationCheck({ version: 3, body: 'abc', migrationCheck: { revision: 2, bodyHash: stableHash('abc'), hard: false } }), null);
  assert.equal(currentMigrationCheck({ version: 2, body: 'abcd', migrationCheck: { revision: 2, bodyHash: stableHash('abc'), hard: false } }), null);
});

test('目标章落点：按原书规模逐章对齐，压缩到 20 章给出警告与可舍弃项', () => {
  const profile = baseProfile();
  const same = computeChapterTargets(profile, 2, { sourceChapters: 2 });
  assert.equal(same.targets.length, 2);
  assert.deepEqual(same.targets.map(t => t.sourceRange), [[1, 1], [2, 2]]);
  assert.equal(same.targets[1].intensity, 8);
  assert.equal(same.warnings.length, 0);
  const compressed = computeChapterTargets(profile, 20, { sourceChapters: 2 });
  assert.equal(compressed.targets.length, 20);
  assert.ok(compressed.warnings.some(w => w.includes('多于旧书')));
  const big = computeChapterTargets({ ...profile, payoffChains: Array.from({ length: 25 }, (_, i) => ({ ...profile.payoffChains[0], id: 'payoff-' + i })), rhythm: { chapters: Array.from({ length: 300 }, (_, i) => ({ index: i + 1, intensity: (i % 10) + 1, tension: '推进', emotion: '紧' })) } }, 20, { sourceChapters: 300 });
  assert.ok(big.warnings.some(w => w.includes('压缩')));
  assert.ok(big.warnings.some(w => w.includes('可舍弃项')));
  assert.equal(big.targets[0].sourceRange[0], 1);
  assert.equal(big.targets.at(-1).sourceRange[1], 300);
});

test('正式筹备接入：无迁移的 formalBasis 逐字节不变；确认映射后才追加指纹与约束切片', () => {
  const plain = formalProject({ title: '普通书', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const legacy = JSON.stringify([plain.id, plain.title, plain.genre, plain.premise, plain.production.defaultGoal, plain.production.planVersion, plain.chapters.map(c => [c.id, c.title, c.goal, c.beat, c.writingBrief]), plain.entries, plain.relations, plain.threads]);
  assert.equal(formalBasis(plain), legacy);
  const { book: migrated, source } = migratedBook({ confirm: false });
  assert.equal(formalBasisSuffix(migrated).length, 0);
  assert.equal(migrationReadyFor(migrated), false);
  assert.equal(buildMigrationBrief(migrated, { kind: 'story' }), null);
  assert.equal('migrationBrief' in formalInput(migrated, { kind: 'story' }), false);
  const full = migratedBook({ confirm: true }).book;
  full.production.pendingPlan = {};
  assert.equal(migrationReadyFor(full), true);
  const suffix = formalBasisSuffix(full);
  assert.equal(suffix.length, 3);
  assert.equal(suffix[0], full.migration.profile.hash);
  assert.ok(formalBasis(full).endsWith(JSON.stringify(suffix).slice(1, -1) + ']'));
  const changed = structuredClone(full);
  changed.migration.confirmedMapping.confirmedAt = '2026-12-18T00:00:00.000Z';
  assert.notEqual(mappingFingerprint(changed.migration.confirmedMapping), mappingFingerprint(full.migration.confirmedMapping));
  assert.notEqual(formalBasis(changed), formalBasis(full));
  for (const kind of ['story','world','timeline','volumes','segments','outlines']) {
    const batch = kind === 'segments' ? { kind, start: 0, end: 20 } : kind === 'outlines' ? { kind, start: 0, end: 5 } : { kind };
    const input = formalInput(full, batch);
    assert.ok(input.migrationBrief, kind + ' 缺少迁书约束');
    assert.ok(new TextEncoder().encode(JSON.stringify(input.migrationBrief)).length <= PROFILE_LIMITS.briefBytes);
    assert.equal('forbidden' in input.migrationBrief, false, '禁用词表不进入模型输入');
    assert.equal('forbidden' in (input.migrationBrief.reconstruction ?? {}), false);
    const json = JSON.stringify(input);
    assert.doesNotMatch(json, /青岚宗|林阿九/u, '原书专名不进入正式筹备输入');
    assert.doesNotMatch(json, /演武场|木剑/u, '原书原文不进入正式筹备输入');
  }
  const plainInput = formalInput(plain, { kind: 'story' });
  assert.equal('migrationBrief' in plainInput, false);
});

test('目标章落点绑定章节 ID；节奏三方对照只给提示不评分', () => {
  const { book } = migratedBook();
  const targets = computeChapterTargets(book.migration.profile, 20, { sourceChapters: 20 });
  const bound = bindChapterTargets(targets.targets, book.chapters);
  assert.equal(bound[0].chapterId, book.chapters[0].id);
  book.migration.confirmedMapping.chapterTargets = bound;
  book.production.plan = { segments: [{ arc: [{ chapterId: book.chapters[0].id, tension: '推进', emotion: '紧', intensity: 3 }] }] };
  const notes = rhythmComparison(book, book.production.plan);
  assert.ok(Array.isArray(notes));
  for (const note of notes) assert.doesNotMatch(note, /分$|评分/u);
  assert.ok(booksAreNoop());
});
test('兑现间隔对照按区间覆盖章数或单值解析，不把章号区间拼成巨大数字', () => {
  const { book } = migratedBook();
  const base = book.migration.profile.payoffChains[0];
  book.migration.profile.payoffChains = [
    { ...base, id: 'p1', interval: '第1-4章' },
    { ...base, id: 'p2', interval: '第3-8章' },
    { ...base, id: 'p3', interval: '两到三章' },
    { ...base, id: 'p4', interval: '五章左右' },
  ];
  const notes = rhythmComparison(book, { segments: [] });
  const line = notes.find(note => note.startsWith('期待与回报的间隔参考'));
  assert.ok(line, '应给出兑现间隔参考');
  const value = Number(line.match(/每隔 (\d+) 章/u)[1]);
  assert.ok(value >= 2 && value <= 8, line);
});
function booksAreNoop() { return true; }

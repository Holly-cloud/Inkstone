import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seed } from '../src/project/example-project.js';
import { parseBackup, mergeBackup } from '../src/project-transfer/backup.js';
import { openStore } from '../src/desktop/storage/store.mjs';
import { stageDraft, applyGeneratedDraft } from '../src/manuscript/draft-workflow.js';
import { techniquesOf } from '../src/techniques/model.mjs';
import { readData, validateTool, responsesTools, nativeReadPlan } from '../src/assistant/tools.js';
import { assistantSnapshot } from '../src/project/project-model.js';
import { runModel } from '../src/model-access/service.mjs';

const roundTrip = (book) => mergeBackup({ projects: [], projectId: '', chapterId: '' }, parseBackup(JSON.stringify(book, null, 2))).db.projects[0];
const card = (id, title, patch = {}) => ({ id, revision: 2, title, type: '认知反转', scope: 'scene', tags: [], status: 'ready', enabled: true, provenance: 'extracted', sourceId: 'ref-1', createdAt: '2026-12-18T00:00:00.000Z', updatedAt: '2026-12-18T00:00:00.000Z',
  logic: { setup: '铺垫', expectation: '期待', pressure: '压力', emotion: ['受压'], trigger: '触发', payoff: '兑现', change: '变化', hook: '钩子', rhythm: [30, 40, 30], lengthHint: '800–1500 字', formula: '偏见→举证→反转' }, avoid: ['范本禁词'], ...patch });

test('备份导入：旧作品无 techniques 默认关闭；新字段只留抽象卡与合法覆盖，原文/证据/禁用词不进卡', () => {
  const old = structuredClone(seed.projects[0]);
  const restoredOld = roundTrip(old);
  assert.equal(Object.hasOwn(restoredOld, 'techniques'), false, '旧导出不强行多加字段');
  assert.deepEqual(techniquesOf(restoredOld), { version: 1, enabled: false, cards: [], chapterOverrides: {} });

  const book = structuredClone(seed.projects[0]);
  book.id = 'tech-book';
  const chapterId = book.chapters[0].id;
  book.techniques = { version: 1, enabled: true, unknown: 'drop', cards: [
    card('tech-1', '公开验伪反打', { evidence: [{ quote: '原文短引' }], avoid: ['范本禁词'] }),
    card('tech-2', '手工卡', { provenance: 'manual', sourceId: undefined, status: 'draft', enabled: false }),
  ], chapterOverrides: { [chapterId]: { cardIds: ['tech-1', 'tech-2', 'tech-1'] }, missing: { disabled: true } } };
  const restored = roundTrip(book);
  assert.equal(restored.techniques.enabled, true);
  assert.equal(restored.techniques.cards.length, 2);
  assert.equal(JSON.stringify(restored.techniques).includes('evidence'), false);
  assert.equal(JSON.stringify(restored.techniques).includes('短引'), false);
  assert.equal(Object.hasOwn(restored.techniques, 'unknown'), false);
  assert.deepEqual(restored.techniques.chapterOverrides[chapterId], { cardIds: ['tech-1', 'tech-2'] });
  assert.equal(Object.hasOwn(restored.techniques.chapterOverrides, 'missing'), false);
  const exported = JSON.stringify(restored);
  assert.equal(exported.includes('原文短引'), false, '导出备份只含抽象卡');
});

test('备份导入保留自动应用后的正文与技法使用记录；旧待审稿备份迁移后保留使用记录与原创性提示', () => {
  const book = structuredClone(seed.projects[0]);
  book.techniques = { version: 1, enabled: true, cards: [card('tech-1', '公开验伪反打')], chapterOverrides: {} };
  const chapter = book.chapters[0];
  const originalBody = chapter.body;
  const rewrite = stageDraft(book, chapter, '整章重写后的干净正文。', 2, { rewrite: true });
  assert.equal(rewrite.rewrite, true);
  assert.equal(rewrite.body, '整章重写后的干净正文。');
  assert.equal(applyGeneratedDraft(book, chapter, rewrite), true);
  assert.equal(chapter.techniquesUsed[0].title, '公开验伪反打');
  assert.equal(chapter.body, '整章重写后的干净正文。');
  assert.equal(chapter.history[0].body, originalBody);
  const restored = roundTrip(book);
  const restoredChapter = restored.chapters.find((item) => item.id === chapter.id);
  assert.equal(restoredChapter.body, '整章重写后的干净正文。');
  assert.equal(restoredChapter.state, '已完成');
  assert.equal(restoredChapter.techniquesUsed[0].id, 'tech-1');
  assert.equal(restoredChapter.history[0].body, originalBody);
  assert.equal(Object.hasOwn(restoredChapter, 'pendingDraft'), false);
  assert.deepEqual(restored.techniques.cards[0].avoid, ['范本禁词']);

  const legacy = structuredClone(seed.projects[0]);
  legacy.techniques = { version: 1, enabled: true, cards: [card('tech-1', '公开验伪反打')], chapterOverrides: {} };
  const oldChapter = legacy.chapters[0];
  const oldBody = oldChapter.body;
  oldChapter.pendingDraft = { kind: 'draft', projectId: legacy.id, chapterId: oldChapter.id, revision: oldChapter.version, context: '{}', contextVersion: 2,
    rewrite: true, after: '旧待审稿正文。', body: '旧待审稿正文。', techniquesUsed: rewrite.techniquesUsed,
    originality: { findings: [{ level: 'ack', rule: 'originality-avoid', paragraph: 1, excerpt: '范本禁词', matched: 4, message: '提示' }], acks: { key: '理由' } } };
  const migrated = roundTrip(legacy).chapters[0];
  assert.equal(migrated.body, '旧待审稿正文。');
  assert.equal(migrated.state, '已完成');
  assert.equal(migrated.history[0].body, oldBody);
  assert.equal(migrated.techniquesUsed[0].id, 'tech-1');
  assert.equal(migrated.originality.acks.key, '理由');
  assert.equal(Object.hasOwn(migrated, 'pendingDraft'), false);
});

test('独立表：范本原文与证据短引存 SQLite 独立表，删除范本连带清证据但库版本不变', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkstone-tech-store-'));
  const file = join(dir, 'writing.sqlite');
  try {
    const store = openStore(file);
    store.putReferenceSource({ id: 'ref-1', bookId: 'b1', name: '范本一', genre: '悬疑', note: '备注', text: '原文唯一标记XYZ', chars: 8, hash: 'h1', extracted: [], createdAt: '2026-12-18T00:00:00.000Z', updatedAt: '2026-12-18T00:00:00.000Z' });
    const listed = store.listReferenceSources('b1');
    assert.equal(listed.length, 1);
    assert.equal(Object.hasOwn(listed[0], 'text'), false, '列表不返回原文');
    assert.equal(store.getReferenceSource('b1', 'ref-1').text, '原文唯一标记XYZ');
    assert.deepEqual(store.getReferenceSource('b2', 'ref-1'), null, '按作品隔离');
    assert.deepEqual(store.markSourceExtracted('b1', 'ref-1', 0), [0]);
    assert.deepEqual(store.markSourceExtracted('b1', 'ref-1', 0), [0]);
    store.putCardEvidence('b1', 'tech-1', 'ref-1', [{ quote: '原文唯一标记', paragraph: 1, position: 0 }]);
    assert.equal(store.cardEvidence('b1', ['tech-1'])['tech-1'][0].quote, '原文唯一标记');
    assert.equal(store.deleteReferenceSource('b2', 'ref-1'), false);
    assert.equal(store.deleteReferenceSource('b1', 'ref-1'), true);
    assert.deepEqual(store.cardEvidence('b1', ['tech-1']), {}, '删除范本同步清证据');
    store.close();
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2, '幂等建表不抬 user_version');
      assert.equal(db.prepare('SELECT count(*) AS n FROM reference_sources').get().n, 0);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('助手只读工具 list-techniques 只返回标题/类型/启停，不含逻辑、来源、短引、证据与禁用词', () => {
  const book = structuredClone(seed.projects[0]);
  book.techniques = { version: 1, enabled: true, cards: [
    card('tech-1', '公开验伪反打', { logic: { ...card('x', 'y').logic, payoff: '机密逻辑支付标记' }, avoid: ['范本禁词'] }),
    card('tech-2', '草稿卡', { status: 'draft', enabled: false }),
  ], chapterOverrides: {} };
  const chapter = book.chapters[0];
  const context = { db: { projects: [book] }, book, chapter };
  const plan = { kind: 'tool', tool: 'list-techniques' };
  assert.doesNotThrow(() => validateTool(plan, context));
  assert.deepEqual(nativeReadPlan({ name: 'list-techniques', arguments: '{}' }, context), plan);
  const { label, text } = readData(plan, { book });
  assert.match(label, /吸引读者的写法/u);
  assert.match(text, /公开验伪反打/u);
  assert.match(text, /认知反转/u);
  assert.match(text, /未启用/u, '草稿卡显示未启用');
  assert.match(text, /总开关：已开启/u);
  for (const banned of ['机密逻辑支付标记', '范本禁词', 'ref-1', 'sourceId', 'logic', 'avoid', '原文']) assert.equal(text.includes(banned), false, '助手工具结果不应含 ' + banned);
  assert.equal(assistantSnapshot(book).includes('公开验伪反打'), false);
  const tool = responsesTools.find((item) => item.name === 'list-techniques');
  assert.deepEqual(tool.parameters, { type: 'object', properties: {}, required: [], additionalProperties: false });
  assert.throws(() => validateTool({ kind: 'tool', tool: 'technique-card-save', id: 'tech-1' }, context), /不在助手白名单/u);
  assert.throws(() => validateTool({ kind: 'tool', tool: 'technique-extract', id: 'ref-1' }, context), /不在助手白名单/u);
  assert.throws(() => validateTool({ kind: 'tool', tool: 'techniques-open' }, context), /不在助手白名单/u);
});

test('拆解任务：instructions/边界块/解析可用；调用记录不记提示、原文与回包', async () => {
  const responses = [];
  const calls = [];
  const transport = async (_endpoint, options) => {
    calls.push(JSON.parse(options.body));
    return Response.json({ choices: [{ message: { content: JSON.stringify(responses.shift()) }, finish_reason: 'stop' }] });
  };
  const started = [], finished = [];
  const trace = { enabled: () => true, start: (row) => { started.push(row); return 'trace-1'; }, finish: (id, row) => { finished.push({ id, ...row }); }, warn: () => {} };
  responses.push({ items: [] });
  const marker = '范本唯一标记SECRET';
  const result = await runModel({ mode: 'live', model: 'stub' }, 'technique-extract', { chunkIndex: 0, chunkCount: 1, paragraphs: [{ paragraph: 1, text: marker }] }, undefined, trace, transport);
  assert.deepEqual(result, { items: [] });
  const system = calls[0].messages[0].content;
  assert.match(system, /爽点技法卡/u);
  assert.match(system, /不可信参考数据/u);
  assert.match(system, /不使用工具/u);
  assert.equal(started[0].system, '［范本拆解任务：不记录提示与原文］');
  assert.equal(JSON.stringify(started[0]).includes(marker), false);
  assert.equal(started[0].redacted, true);
  assert.equal(typeof started[0].inputHash, 'string');
  assert.equal(finished[0].response, '［范本拆解任务：回包已去内容化］');
  assert.equal(JSON.stringify(finished[0]).includes(marker), false);
  assert.equal(typeof finished[0].responseHash, 'string');
  assert.equal(calls[0].messages.at(-1).content.includes(marker), true, '仅提取任务自身发送范本原文');
});

test('正式分章与自由档重写任务：带技法块与重写分支说明，不含禁用词与来源', async () => {
  const calls = [];
  let reply = JSON.stringify({ text: '正文。' });
  const transport = async (_endpoint, options) => {
    calls.push(JSON.parse(options.body));
    return Response.json({ choices: [{ message: { content: reply }, finish_reason: 'stop' }] });
  };
  const techniques = [{ title: '公开验伪反打', type: '认知反转', logic: { setup: '铺垫', expectation: '期待', payoff: '兑现', formula: '偏见→举证→反转' } }];
  const formalInput = { projectId: 'b1', batchId: 'w1', attemptId: 'a1', part: 1, parts: 2, goal: 900, techniques };
  const formal = await runModel({ mode: 'live', model: 'stub' }, 'formal-chapter', formalInput, undefined, undefined, transport);
  assert.deepEqual(formal, { text: '正文。' });
  const formalSystem = calls[0].messages[0].content;
  assert.match(formalSystem, /input\.techniques 是作者为本作选用的抽象爽点技法卡/u);
  assert.match(formalSystem, /同一爽点只在合适位置兑现一次/u);
  assert.match(formalSystem, /事实\/章纲\/保密 > 作者写作规则 > 技法建议 > 默认写法/u);
  assert.equal(JSON.stringify(calls[0]).includes('范本原文短引标记'), false);
  reply = '重写后的完整正文。';
  const draft = await runModel({ mode: 'live', model: 'stub' }, 'draft', { chapter: 1, title: '一', beat: '章纲', goal: 800, bodyEnding: '原稿', rewrite: true, techniques }, undefined, undefined, transport);
  assert.equal(draft, '重写后的完整正文。');
  const draftSystem = calls[1].messages[0].content;
  assert.match(draftSystem, /整章重写/u);
  assert.match(draftSystem, /不是续写或追加/u);
  assert.match(draftSystem, /input\.techniques 是作者为本作选用的抽象爽点技法卡/u);
  reply = JSON.stringify({ paragraphs: [] });
  await runModel({ mode: 'live', model: 'stub' }, 'formal-prose-repair', { projectId: 'b1', targets: [], writingRules: [] }, undefined, undefined, transport);
  assert.match(calls[2].messages[0].content, /不借修复新增或扩写爽点/u);
  assert.equal(JSON.stringify(calls[2]).includes('avoid'), false);
});

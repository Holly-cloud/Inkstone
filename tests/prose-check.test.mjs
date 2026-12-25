import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seed } from '../src/project/example-project.js';
import { checkChapter, unresolvedFindings } from '../src/manuscript/prose-check/index.mjs';
import { applyGeneratedDraft, draftProblem, stageDraft } from '../src/manuscript/draft-workflow.js';
import { applyFormalDraft, formalWritingInput, stageFormalDraft } from '../src/project/formal-writing.js';
import { parseBackup, mergeBackup } from '../src/project-transfer/backup.js';
import { editor, writingWorkflow } from '../src/manuscript/manuscript-view.js';
import { migrateLegacyDraft, migrateLegacyWritingBatch } from '../src/chapters/chapter-model.js';

const rules = (text) => checkChapter(text).findings.map((item) => item.rule);
const levelOf = (text, rule) => checkChapter(text).findings.find((item) => item.rule === rule)?.level;
const paragraphs = (...blocks) => blocks.join(String.fromCharCode(10, 10));

// 每条规则 1 正 1 负：判据是纯形态，不调模型、不改正文。
const cases = [
  ['meta-leak', '他翻开细纲，找到第三场。', '他翻开那本旧笔记，找到第三页。'],
  ['placeholder-leak', '他写到这里，（此处省略三百字）。', '他推开门，屋里没有人。'],
  ['verbatim-repeat', '她沿着那道水痕走到栈桥尽头。她沿着那道水痕走到栈桥尽头。她沿着那道水痕走到栈桥尽头。', '她沿着那道水痕走到栈桥尽头。栈桥尽头没有灯。她把手插进口袋。'],
  ['truncated', '他推开门，屋里没有人', '他推开门，屋里没有人。'],
  ['cliche-density-tic', '仿佛犹如，宛若如同，一丝一抹，些许几分。', '他推开门，屋里没有人。'],
  ['abstract-summary-tic', '这一刻，他终于明白。从这一刻开始，新的开始。', '他推开门，屋里没有人。'],
  ['trailer-summary', '他关上门。这一夜注定无人入眠。', paragraphs('这一夜注定无人入眠。', '他推开门，屋里没有人。'.repeat(80))],
  ['voice-contrast', '声音不大，第一句却压住了整个大厅。', '他的声音很轻，落在雨里。'],
  ['not-is-comparison', '他不是来道歉的，是来收账的。', '他是不是来道歉的？'],
  ['reverse-not-is', '他是来收账的，不是来道歉的。', '就是这样，不是他。'],
  ['quote-emphasis-tic', '“规矩”很清楚，“分寸”也懂，“火候”更准，“门面”不少，“来路”干净，“底细”明白，“人情”练达，“场面”见过。', '“规矩”很清楚，“分寸”也懂。'],
];

for (const [rule, hit, miss] of cases) {
  test(rule + '：命中与不命中', () => {
    assert.ok(rules(hit).includes(rule), rule + ' 应命中：' + hit);
    assert.equal(rules(miss).includes(rule), false, rule + ' 不应命中：' + miss);
  });
}

test('三档分级：hard 与 ack 触发自动返工，density 只提示', () => {
  assert.equal(levelOf('他翻开细纲。', 'meta-leak'), 'hard');
  assert.equal(unresolvedFindings(checkChapter('他翻开细纲。')).length, 1);

  const ack = checkChapter('他关上门。这一夜注定无人入眠。');
  const finding = ack.findings.find((item) => item.rule === 'trailer-summary');
  assert.equal(finding.level, 'ack');
  assert.equal(unresolvedFindings(ack).length, 1, '需说明项与硬项一样触发一次返工');

  const density = checkChapter('仿佛犹如，宛若如同，一丝一抹，些许几分。');
  assert.ok(density.findings.length);
  assert.ok(density.findings.every((item) => item.level === 'density'));
  assert.equal(unresolvedFindings(density).length, 0, '密度项只列出提示，不触发返工');
});

test('引号内台词豁免：写作术语在台词里降为只提示', () => {
  assert.equal(levelOf('“细纲。”他说。', 'meta-leak'), 'density');
});

test('文笔质控问题不再阻断自由写作自动应用，旧正文保留在版本历史', () => {
  const book = structuredClone(seed.projects[0]);
  const chapter = book.chapters[0];
  const before = chapter.body;
  const bad = stageDraft(book, chapter, '他翻开细纲。');
  assert.equal(unresolvedFindings(checkChapter(bad.body)).length, 1);
  assert.equal(draftProblem(book, chapter, bad), '');
  bad.proseCheck = checkChapter(bad.body);
  bad.proseReworked = true;
  assert.equal(applyGeneratedDraft(book, chapter, bad), true);
  assert.equal(chapter.body, bad.body, '文笔问题不阻断自动应用');
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.history[0].body, before, '旧正文保留在版本历史');
  assert.equal(chapter.proseCheck.reworked, true);
  assert.equal(chapter.proseCheck.revision, chapter.version);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
  const good = stageDraft(book, chapter, '他推开那扇旧门，屋里没有人。');
  assert.equal(applyGeneratedDraft(book, chapter, good), true);
  assert.equal(chapter.state, '已完成');
});

test('正文界面不再出现待审稿、通过审阅、微调或退回入口', () => {
  const book = structuredClone(seed.projects[0]);
  const chapter = book.chapters[0];
  const options = { state: { chapterFeedback: new Map() }, review: null, proposals: [], reviewUi: {} };
  const html = writingWorkflow(book, chapter, options);
  assert.doesNotMatch(html, /approve-chapter|通过审阅|退回重写|待审稿|形态提示/u);
  const editorArgs = { directoryOpen: false, directoryQuery: '', editingChapter: '', reviewMode: false, reviewState: null, ...options,
    dock: '', reviewPanel: '', trialRunning: false, handoff: null, busy: false };
  const editorHtml = editor(book, chapter, editorArgs);
  assert.doesNotMatch(editorHtml, /candidate-preview|待审稿|通过审阅|微调待审稿|未处理完，暂不能采纳/u);
  assert.match(editorHtml, /AI 生成续写/u);
});

test('正式档：文笔质控问题不阻断自动应用，干净正文同样自动应用', () => {
  const chapter = { id: 'ch1', title: '第一章', goal: 2500, state: '写作中', beat: '', body: '', referenceIds: [], history: [], version: 3, planVersion: 1 };
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: [{ id: 'ch1', day: 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [] }] };
  const book = { id: 'book', title: '书', genre: '', intro: '', guide: '', chapters: [chapter], threads: [], entries: [], relations: [], production: { phase: 'ready', planVersion: 1, plan } };
  const batch = { id: 'batch', planVersion: 1, parts: [] };
  const bad = '他推开门，屋里没有人';
  const badDraft = stageFormalDraft(book, chapter, batch, bad, formalWritingInput(book, chapter, batch).inputs);
  assert.equal(unresolvedFindings(badDraft.proseCheck).length > 0, true);
  const good = '他推开门，屋里没有人。';
  const goodDraft = stageFormalDraft(book, chapter, batch, good, formalWritingInput(book, chapter, batch).inputs);
  badDraft.proseReworked = true;
  applyFormalDraft(book, chapter, badDraft);
  assert.equal(chapter.body, bad);
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.proseCheck.reworked, true);
  applyFormalDraft(book, chapter, goodDraft);
  assert.equal(chapter.body, good + '');
  assert.equal(chapter.state, '已完成');
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
});

// 本地桩靠重复填充凑字数，会被复读规则判中并挡住采纳；桩文本必须每句只出现一次。
test('本地桩正文不含任何形态提示', async () => {
  const { formalWritingTransport } = await import('../src/model-access/formal-stub.mjs');
  const signal = new AbortController().signal;
  for (const [part, parts, goal] of [[1, 2, 1250], [2, 2, 1250], [1, 1, 2500]]) {
    const body = JSON.stringify({ messages: [{}, { content: JSON.stringify({ part, parts, goal }) }] });
    const response = await formalWritingTransport('', { body, signal });
    const { text } = JSON.parse((await response.json()).choices[0].message.content);
    assert.deepEqual(checkChapter(text).findings, [], part + '/' + parts + ' 桩正文不应命中形态提示');
  }
});

test('旧备份里的待审稿形态提示可安全导入，候选正文自动应用且不保留待审稿字段', () => {
  const book = structuredClone(seed.projects[0]);
  book.updatedAt = '2026-12-11T12:00:00.000Z';
  book.lastChapterId = book.chapters[0].id;
  const chapter = book.chapters[0];
  const old = chapter.body;
  const text = '他关上门。这一夜注定无人入眠。';
  const check = checkChapter(text);
  const finding = check.findings.find((item) => item.rule === 'trailer-summary');
  assert.ok(finding);
  chapter.pendingDraft = { kind: 'draft', projectId: book.id, chapterId: chapter.id, revision: chapter.version, context: '{}', contextVersion: 2,
    after: text, body: old + '\n\n' + text, proseCheck: check };
  const restored = mergeBackup({ projects: [], projectId: '', chapterId: '' }, parseBackup(JSON.stringify(book, null, 2))).db.projects[0];
  assert.equal(restored.chapters[0].body, old + '\n\n' + text);
  assert.equal(restored.chapters[0].state, '已完成');
  assert.equal(restored.chapters[0].history[0].body, old);
  assert.equal(Object.hasOwn(restored.chapters[0], 'pendingDraft'), false);
});

test('旧待审阅批次原因兼容迁移：推进已应用章节、清旧审阅字段，不误伤正常暂停原因', () => {
  const book = { chapters: [
    { id: 'c1', title: '一', state: '已完成', body: '已应用正文。', version: 2, priorDraftBodies: ['旧'], approvalAttempt: { id: 'a' }, reviewFeedback: '旧' },
    { id: 'c2', title: '二', state: '未生成', body: '', version: 0 },
  ] };
  book.production = { writingBatch: { id: 'b', planVersion: 1, chapterIds: ['c1', 'c2'], cursor: 0, state: 'paused', usedCalls: 4, callLimit: 30,
    chapterUsed: 0, perChapterLimit: 6, parts: ['半截'], reason: '待作者审阅：「一」的正文候选已生成，请通过审阅、微调或退回后再继续。' } };
  assert.equal(migrateLegacyWritingBatch(book), true);
  assert.equal(book.production.writingBatch.cursor, 1, '已应用的待审阅章节已跳过');
  assert.equal(book.production.writingBatch.state, 'paused', '还有未生成章节时可继续正文生成');
  assert.equal(book.production.writingBatch.reason, undefined);
  assert.equal(book.production.writingBatch.attempt, undefined);
  assert.deepEqual(book.production.writingBatch.parts, []);
  assert.equal(migrateLegacyDraft(book.chapters[0]), true);
  assert.equal(Object.hasOwn(book.chapters[0], 'priorDraftBodies'), false);
  assert.equal(Object.hasOwn(book.chapters[0], 'approvalAttempt'), false);
  assert.equal(Object.hasOwn(book.chapters[0], 'reviewFeedback'), false);
  assert.equal(book.chapters[0].body, '已应用正文。', '清理旧字段不改正文');
  const tail = { production: { writingBatch: { chapterIds: ['c1'], cursor: 0, state: 'paused', reason: '待作者审阅：「一」的正文候选已生成，请通过审阅、微调或退回后再继续。' } },
    chapters: [{ id: 'c1', state: '已完成', body: '已应用。' }] };
  assert.equal(migrateLegacyWritingBatch(tail), true);
  assert.equal(tail.production.writingBatch.state, 'done');
  assert.equal(tail.production.writingBatch.cursor, 1);
  const conflict = { production: { writingBatch: { chapterIds: ['c1', 'c2'], cursor: 1, state: 'paused', failureCode: 'author-review', reason: '发现需要你裁决的冲突。 请先处理冲突，再决定是否继续。' } }, chapters: [] };
  assert.equal(migrateLegacyWritingBatch(conflict), false, '正常交接冲突暂停原因不被当成旧待审阅');
  assert.equal(conflict.production.writingBatch.state, 'paused');
});

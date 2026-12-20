import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seed } from '../src/project/example-project.js';
import { ackFinding, checkChapter, proseCheckBlocked } from '../src/manuscript/prose-check/index.mjs';
import { approveChapter, queueDraft, stageDraft } from '../src/manuscript/draft-workflow.js';
import { canAdoptFormal, formalApprovalFingerprint } from '../src/project/formal-writing.js';
import { parseBackup, mergeBackup } from '../src/project-transfer/backup.js';
import { editor, writingWorkflow } from '../src/manuscript/manuscript-view.js';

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

test('三档分级：硬项阻断、需说明要理由、密度只提示', () => {
  assert.equal(levelOf('他翻开细纲。', 'meta-leak'), 'hard');
  assert.equal(proseCheckBlocked(checkChapter('他翻开细纲。')), true);

  const ack = checkChapter('他关上门。这一夜注定无人入眠。');
  const finding = ack.findings.find((item) => item.rule === 'trailer-summary');
  assert.equal(finding.level, 'ack');
  assert.equal(proseCheckBlocked(ack), true, '需说明项没写理由时不能放行');
  const acked = ackFinding(ack, finding.key, '这一句是作者有意收尾。');
  assert.equal(proseCheckBlocked(acked), false);
  assert.equal(acked.acks[finding.key], '这一句是作者有意收尾。');
  assert.throws(() => ackFinding(ack, finding.key, '  '), /保留理由不能为空/);
  assert.throws(() => ackFinding(ack, 'meta-leak:无', '理由'), /不需要保留理由/);

  const density = checkChapter('仿佛犹如，宛若如同，一丝一抹，些许几分。');
  assert.ok(density.findings.length);
  assert.ok(density.findings.every((item) => item.level === 'density'));
  assert.equal(proseCheckBlocked(density), false, '密度项只列出，不挡路');
});

test('引号内台词豁免：写作术语在台词里降为只提示', () => {
  assert.equal(levelOf('“细纲。”他说。', 'meta-leak'), 'density');
});

test('只闸 AI 新生成候选：edited 为真的候选跳过形态判定', () => {
  const book = structuredClone(seed.projects[0]);
  const chapter = book.chapters[0];
  const before = chapter.body;
  const text = '他翻开细纲。';
  assert.equal(queueDraft(book, chapter, stageDraft(book, chapter, text)), true);
  assert.equal(proseCheckBlocked(chapter.pendingDraft.proseCheck), true);
  assert.equal(approveChapter(book, chapter), false, '硬项未处理不能通过审阅');
  assert.equal(chapter.body, before, '被拦下时正文不动');
  chapter.pendingDraft = { ...chapter.pendingDraft, edited: true };
  assert.equal(approveChapter(book, chapter), true, '作者改过的候选不再判形态');
});

test('待审稿形态未处理时禁用通过并说明；人工微调后解除并改提示', () => {
  const book = structuredClone(seed.projects[0]);
  const chapter = book.chapters[0];
  assert.equal(queueDraft(book, chapter, stageDraft(book, chapter, '他关上门。这一夜注定无人入眠。')), true);
  const options = { state: { chapterFeedback: new Map() }, review: null, proposals: [], reviewUi: {} };
  const html = writingWorkflow(book, chapter, options);
  assert.match(html, /data-action="approve-chapter"[^>]*disabled/u);
  assert.match(html, /形态提示还有未处理项/u);
  const edited = { ...chapter, pendingDraft: { ...chapter.pendingDraft, edited: true } };
  const editedHtml = writingWorkflow(book, edited, options);
  assert.doesNotMatch(editedHtml, /data-action="approve-chapter"[^>]*disabled/u);
  assert.doesNotMatch(editedHtml, /形态提示还有未处理项/u);
  const editorArgs = { directoryOpen: false, directoryQuery: '', editingChapter: '', reviewMode: false, reviewState: null, ...options,
    dock: '', reviewPanel: '', trialRunning: false, handoff: null, busy: false };
  assert.match(editor(book, chapter, editorArgs), /未处理完，暂不能采纳/u);
  assert.match(editor(book, edited, editorArgs), /已人工微调，仅作参考/u);
});

test('正式档：硬项未处理不能通过审阅，作者微调后按编辑候选重验', () => {
  const chapter = { id: 'ch1', title: '第一章', goal: 2500, state: '写作中', beat: '', body: '', referenceIds: [], history: [], version: 3, planVersion: 1 };
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: [{ id: 'ch1', day: 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [] }] };
  const book = { id: 'book', title: '书', genre: '', intro: '', guide: '', chapters: [chapter], threads: [], entries: [], relations: [], production: { phase: 'ready', planVersion: 1, plan } };
  const text = '他推开门，屋里没有人';
  const inputFingerprint = formalApprovalFingerprint(book, chapter);
  chapter.pendingDraft = { id: 'draft-1', kind: 'draft', projectId: 'book', chapterId: 'ch1', revision: 3, contextVersion: 4, planVersion: 1, context: '', inputFingerprint, inputs: [], after: text, body: text, proseCheck: checkChapter(text) };
  assert.equal(canAdoptFormal(book, chapter), false);
  chapter.pendingDraft = { ...chapter.pendingDraft, edited: true };
  assert.equal(canAdoptFormal(book, chapter), true);
  chapter.pendingDraft = { ...chapter.pendingDraft, inputFingerprint: 'changed' };
  assert.equal(canAdoptFormal(book, chapter), false, '输入指纹变化使候选过期');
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

test('形态提示与保留理由随整库快照导出再导入不丢', () => {
  const book = structuredClone(seed.projects[0]);
  book.updatedAt = '2026-12-11T12:00:00.000Z';
  book.lastChapterId = book.chapters[0].id;
  const chapter = book.chapters[0];
  const text = '他关上门。这一夜注定无人入眠。';
  assert.equal(queueDraft(book, chapter, stageDraft(book, chapter, text)), true);
  const finding = chapter.pendingDraft.proseCheck.findings.find((item) => item.rule === 'trailer-summary');
  chapter.pendingDraft = { ...chapter.pendingDraft, proseCheck: ackFinding(chapter.pendingDraft.proseCheck, finding.key, '作者有意收尾。') };
  const restored = mergeBackup({ projects: [], projectId: '', chapterId: '' }, parseBackup(JSON.stringify(book, null, 2))).db.projects[0];
  assert.deepEqual(restored.chapters[0].pendingDraft.proseCheck, chapter.pendingDraft.proseCheck);
  assert.equal(restored.chapters[0].pendingDraft.proseCheck.acks[finding.key], '作者有意收尾。');
});

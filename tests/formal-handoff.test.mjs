import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { applyFormalHandoff, formalHandoffInput, formalWritingInput, handoffDefinition, refreshWritingChecks, stageHandoff, writingFingerprint } from '../src/project/formal-writing.js';

function fixture() {
  const chapters = ['c0', 'c1', 'c2'].map((id, i) => ({ ...makeChapter('章节'), id, goal: 1250, planVersion: 1 }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
  })) };
  const book = { id: 'book', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], production: { phase: 'ready', planVersion: 1, plan } };
  return { book, chapters };
}

test('正文应用后自动提取：候选须有原句，通过后自动写入并供后章，拒绝的不流入，空列表也自动写入', () => {
  const { book, chapters: [a, b, c] } = fixture();
  a.body = '她把两处记号分别抄下来。\n她用细麻线系好凭证，合上登记簿。';
  a.state = '已完成';
  assert.equal(a.state, '已完成');
  assert.equal(a.confirmedHandoff, undefined, '出向交接未确认前不算已确认');
  const input = formalHandoffInput(book, a);
  assert.deepEqual(input.keys.map(row => row.key), ['c0:章尾预定结果', 'c0:前章时间地点']);
  assert.ok(input.excerpt.includes('细麻线'));
  assert.equal(writingFingerprint(formalHandoffInput(book, a)), writingFingerprint(input), '重算输入与已保存尝试对齐');
  const reviewA = stageHandoff(book, a, { handoffs: [
    { key: 'c0:章尾预定结果', status: 'same', value: '找到证据', quote: '她把两处记号分别抄下来。' },
    { key: '模型瞎编的键', status: 'same', value: '找到证据', quote: '她把两处记号分别抄下来。' },
  ], facts: [
    { kind: '物品', claim: '许灯系好凭证。', quote: '她用细麻线系好凭证，合上登记簿。' },
    { kind: '物品', claim: '编造的事实。', quote: '正文里没有这句。' },
  ] });
  assert.equal(reviewA.rows.length, 2, '计划键逐条出候选，缺证据的标未核对');
  assert.equal(reviewA.rows[0].status, 'same');
  assert.equal(reviewA.rows[1].status, 'unknown');
  assert.equal(reviewA.facts.length, 1, '引文不在正文的事实不进候选');
  applyFormalHandoff(book, a, reviewA);
  assert.ok(a.confirmedHandoff.definition);
  assert.deepEqual(a.confirmedHandoff.rows.map(row => [row.key, row.status]), [['c0:章尾预定结果', 'same'], ['c0:前章时间地点', 'unknown']]);
  assert.deepEqual(book.facts.map(fact => fact.claim), ['许灯系好凭证。']);
  assert.equal(a.handoffReview, undefined);
  assert.equal(a.handoffAttempt, undefined);
  const next = formalWritingInput(book, b, { planVersion: 1, parts: [] });
  assert.ok(next.inputs.some(row => row.key === 'c0:章尾预定结果' && row.source === 'confirmed' && row.value === '找到证据'), '后章用实测交接');
  assert.ok(!next['计划假设，未确认实现'].some(row => row.key === 'c0:章尾预定结果'), '计划值不再顶替');
  assert.ok(JSON.stringify(next.inputs).includes('许灯系好凭证。'), '确认的事实进入后章');

  b.body = '她把另一处记号抄下来。';
  b.state = '已完成';
  const reviewB = stageHandoff(book, b, { handoffs: [], facts: [{ kind: '事件因果', claim: '没有原句依据的事实。', quote: '正文里没有这句话。' }] });
  assert.equal(reviewB.rows[0].status, 'unknown', '没有原句的交接不自动降成实际值');
  assert.equal(reviewB.facts.length, 0, '正文里找不到原句的事实不入账');
  applyFormalHandoff(book, b, reviewB);
  assert.equal(b.confirmedHandoff.revision, b.version);
  assert.equal(b.confirmedHandoff.rows.length, 2);
  assert.ok(b.confirmedHandoff.rows.every((row) => row.status === 'unknown'));
  assert.ok(b.confirmedHandoff.definition, '自动交接记录保存交接定义指纹');
  assert.equal(book.facts.length, 1, '空提取不入账');
  const later = formalWritingInput(book, c, { planVersion: 1, parts: [] });
  assert.ok(!JSON.stringify(later.inputs).includes('没有原句依据的事实。'));
});

test('级联到第二跳：上游交接变了，中游与下游都标重核，已完成正文不动', () => {
  const { book, chapters: [a, b, c] } = fixture();
  a.body = '她把两处记号分别抄下来。';
  a.state = '已完成';
  a.confirmedHandoff = { revision: a.version, definition: handoffDefinition(book, a), rows: [{ key: 'c0:章尾预定结果', status: 'same', value: '找到证据', quote: '她把两处记号分别抄下来。' }] };
  b.body = '本节正文。';
  b.state = '已完成';
  b.confirmedHandoff = { revision: b.version, definition: handoffDefinition(book, b), rows: [{ key: 'c1:章尾预定结果', status: 'same', value: '找到证据', quote: '本节正文。' }] };
  b.writingInputs = [{ key: 'c0:章尾预定结果', chapterId: 'c0', hard: true, day: 1, povIds: ['lead'], value: '找到证据', source: 'confirmed', revision: 1 }];
  c.writingInputs = [{ key: 'c1:章尾预定结果', chapterId: 'c1', hard: true, day: 2, povIds: ['lead'], value: '找到证据', source: 'confirmed', revision: 1 }];
  refreshWritingChecks(book);
  assert.equal(b.recheck, undefined);
  assert.equal(c.recheck, undefined);
  a.confirmedHandoff.rows[0].value = '换成了另一件事';
  refreshWritingChecks(book);
  assert.equal(b.recheck.some(row => row.hard), true);
  assert.equal(c.recheck.some(row => row.hard), true, '第二跳也要阻塞');
  assert.equal(b.body, '本节正文。');
  assert.equal(c.body, '');
});

test('交接候选原句容忍引号差异并安全截到 400 字，自动提取仍可写入', () => {
  const { book, chapters: [a] } = fixture();
  a.body = '「往下之前。」他抬起头，「第二条完了。名册呢。」' + '长句。'.repeat(200);
  a.state = '已完成';
  const longQuote = a.body.slice(0, 470);
  const review = stageHandoff(book, a, {
    handoffs: [
      { key: 'c0:章尾预定结果', status: 'same', value: '找到证据', quote: '“往下之前。”他抬起头，“第二条完了。名册呢。”' },
      { key: 'c0:前章时间地点', status: 'same', value: '1 / port', quote: longQuote },
    ],
    facts: [],
  });
  assert.equal(review.rows[0].status, 'same');
  assert.equal(review.rows[0].quote, '「往下之前。」他抬起头，「第二条完了。名册呢。」', '存正文里的实际引号');
  assert.equal(review.rows[1].status, 'same');
  assert.equal(review.rows[1].quote.length, 400);
  assert.ok(a.body.includes(review.rows[1].quote), '截断后的前缀仍是正文原句');
  applyFormalHandoff(book, a, review);
  assert.equal(a.confirmedHandoff.rows.length, 2);
  assert.ok(a.confirmedHandoff.rows.every((row) => row.status === 'same' && a.body.includes(row.quote)));
});

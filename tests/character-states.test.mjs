import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { acknowledgeRecheck, applyFormalHandoff, confirmHandoff, finalizeFormal, formalWritingInput, refreshWritingChecks, stageHandoff } from '../src/project/formal-writing.js';
import { formalProject } from '../src/project/formal-production.js';
import { directoryRows } from '../src/chapters/chapter-views.js';
import { parseBackup } from '../src/project-transfer/backup.js';

// 小样：每章视角都是许灯；南星只在按需引用时才算在场。
function fixture(count = 2) {
  const chapters = Array.from({ length: count }, (_, i) => ({ ...makeChapter('章节'), id: 'c' + i, goal: 1250, planVersion: 1, povId: 'lead' }));
  const entries = [
    { id: 'lead', group: '人物', name: '许灯', label: '', description: '' },
    { id: 'guard', group: '人物', name: '宁舟', label: '', description: '' },
    { id: 'star', group: '人物', name: '南星', label: '', description: '' },
    { id: 'port', group: '世界观', name: '潮门港', label: '', description: '' },
  ];
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
  })) };
  const book = { id: 'book', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters, entries, threads: [], relations: [],
    production: { phase: 'ready', planVersion: 1, plan } };
  return { book, chapters };
}

const quote = '她把两处记号分别抄下来。';
const candidate = (extra = {}) => ({ name: '许灯', location: '登记处', goal: '核对签章', state: '疲惫', abilities: '', relationships: '',
  knowledge: '印痕只剩半边', openThreads: '第二枚印章', quote, ...extra });
const relayQuote = '他说南星去了外地找朋友，走之前看着很难过。';
const relay = (extra = {}) => ({ name: '南星', by: '许灯', clue: '去了外地找朋友，走之前看着很难过。', quote: relayQuote, ...extra });
const section = (input) => input['本章在场角色当前状态'];

test('未确认的角色状态不生效：起稿输入里只能标成本章首次登场', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = '这一章没有点名任何人。';
  finalizeFormal(book, a);
  const input = formalWritingInput(book, b, { planVersion: 1, parts: [] });
  const [row] = section(input);
  assert.equal(row.name, '许灯');
  assert.equal(row.source, '本章首次登场');
  assert.equal(row.chapter, undefined);
  assert.equal(row.when, undefined);
  assert.match(row.note, /不要编造/);
  assert.ok(!input.inputs.some((item) => item.source === 'character-state'), '首次登场不产生级联引用');
});

test('确认后才进下一章输入：标成上一章确认值，状态放在「当时」而不是现状', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = quote;
  finalizeFormal(book, a);
  a.handoffReview = stageHandoff(book, a, { handoffs: [], facts: [], characters: [candidate(), candidate({ name: '宁舟', quote: '正文里没有这句。' })] });
  assert.deepEqual(a.handoffReview.characters.map((row) => row.name), ['许灯'], '没有原句的候选不进列表');
  confirmHandoff(book, a, [], [], [0], []);
  assert.deepEqual(a.characterStates, { revision: a.version, entries: [candidate()] });

  const input = formalWritingInput(book, b, { planVersion: 1, parts: [] });
  const [row] = section(input);
  assert.equal(row.source, '上一章确认值');
  assert.equal(row.chapter, 1);
  assert.equal(row.gap, 1);
  assert.equal(row.quote, quote);
  assert.deepEqual(row.when, { location: '登记处', goal: '核对签章', state: '疲惫', knowledge: '印痕只剩半边', openThreads: '第二枚印章' });
  assert.ok(!('location' in row) && !('state' in row), '当时的样子不摊平成现状字段');
  const ref = input.inputs.find((item) => item.source === 'character-state');
  assert.equal(ref.name, '许灯');
  assert.equal(ref.key, 'characterState:c0:许灯');
  assert.equal(ref.chapterId, a.id);
  assert.equal(ref.revision, a.version);
  assert.deepEqual(JSON.parse(ref.value), row);
});

test('上一章没出场时回溯到最近一次带状态的章，并带上章号与间隔', () => {
  const { book, chapters: [a, b, c] } = fixture(3);
  a.body = '她核对了两处记号。';
  a.state = '已完成';
  a.planMeta = { relativeTime: 3, actions: [] };
  a.characterStates = { revision: a.version, entries: [candidate()] };
  b.body = '这一章只写了潮水。';
  b.state = '已完成';
  c.planMeta = { relativeTime: 9, actions: [] };
  const input = formalWritingInput(book, c, { planVersion: 1, parts: [] });
  const [row] = section(input);
  assert.equal(row.source, '回溯值', '隔了一章就不是上一章确认值');
  assert.equal(row.chapter, 1);
  assert.equal(row.gap, 2);
  assert.equal(row.time, '第 3 天 → 第 9 天（相隔 6 天）');
  assert.equal(row.quote, quote);
  assert.deepEqual(row.when, { location: '登记处', goal: '核对签章', state: '疲惫', knowledge: '印痕只剩半边', openThreads: '第二枚印章' });
  assert.match(row.note, /第 1 章的记载/);
  assert.match(row.note, /当时/);
  assert.match(row.note, /不要当成已确认/);
  assert.ok(!JSON.stringify(section(input)).includes('现在是'), '回溯值不给现状结论');
});

test('隔多章不出现仍能找到最后一次露面', () => {
  const { book, chapters } = fixture(7);
  const [a, , , , , , target] = chapters;
  a.body = '她核对了两处记号。';
  a.state = '已完成';
  a.characterStates = { revision: a.version, entries: [candidate()] };
  for (const chapter of chapters.slice(1, 6)) { chapter.body = '这一章只写了潮水。'; chapter.state = '已完成'; }
  const [row] = section(formalWritingInput(book, target, { planVersion: 1, parts: [] }));
  assert.equal(row.source, '回溯值');
  assert.equal(row.chapter, 1);
  assert.equal(row.gap, 6);
});

test('只靠他人转述也能回溯：标成听来的说法，品质提示写明可能不准', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = relayQuote;
  a.state = '已完成';
  a.characterMentions = { revision: a.version, entries: [relay()] };
  b.referenceIds = ['star'];
  const input = formalWritingInput(book, b, { planVersion: 1, parts: [] });
  const row = section(input).find((item) => item.name === '南星');
  assert.equal(row.source, '听来的说法');
  assert.equal(row.chapter, 1);
  assert.equal(row.by, '许灯');
  assert.equal(row.clue, '去了外地找朋友，走之前看着很难过。');
  assert.equal(row.quote, relayQuote);
  assert.equal(row.when, undefined, '转述没有结构化状态，只给原句');
  assert.match(row.note, /可能不准/);
  assert.match(row.note, /不要当成已确认/);
  const ref = input.inputs.find((item) => item.source === 'character-state' && item.name === '南星');
  assert.equal(ref.chapterId, a.id);
});

test('同章既有本人在场又有他人转述时，以本人在场为准', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = '南星回到登记处。' + relayQuote;
  a.state = '已完成';
  a.characterStates = { revision: a.version, entries: [{ name: '南星', location: '登记处', state: '已经缓过来', quote: relayQuote }] };
  a.characterMentions = { revision: a.version, entries: [relay()] };
  b.referenceIds = ['star'];
  const row = section(formalWritingInput(book, b, { planVersion: 1, parts: [] })).find((item) => item.name === '南星');
  assert.equal(row.source, '上一章确认值');
  assert.deepEqual(row.when, { location: '登记处', state: '已经缓过来' });
  assert.equal(row.by, undefined, '在场记录压过转述');

  // 提取时把在场角色的转述过滤掉，避免同一人两条账。
  const c = a;
  c.handoffReview = stageHandoff(book, c, { handoffs: [], facts: [], mentions: [relay({ name: '许灯' }), relay()] });
  assert.deepEqual(c.handoffReview.mentions.map((item) => item.name), ['南星'], '许灯在场，转述不重复入账');
});

test('全书未出现的角色标成首次登场，不给状态也不编', () => {
  const { book, chapters: [, b] } = fixture();
  b.referenceIds = ['star'];
  const row = section(formalWritingInput(book, b, { planVersion: 1, parts: [] })).find((item) => item.name === '南星');
  assert.equal(row.source, '本章首次登场');
  assert.equal(row.chapter, undefined);
  assert.equal(row.quote, undefined);
  assert.equal(row.when, undefined);
  assert.match(row.note, /不要编造/);
});

test('回溯来源章改版或重新确认后，下游按角色级引用标重核', () => {
  const { book, chapters: [a, b, c] } = fixture(3);
  a.body = quote;
  a.state = '已完成';
  a.characterStates = { revision: a.version, entries: [candidate()] };
  b.body = '这一章只写了潮水。';
  b.state = '已完成';
  c.body = '本节正文。';
  c.state = '写作中';
  c.pendingDraft = { contextVersion: 4, inputs: formalWritingInput(book, c, { planVersion: 1, parts: [] }).inputs };
  refreshWritingChecks(book);
  assert.equal(c.recheck, undefined);

  a.version += 1;
  refreshWritingChecks(book);
  const bumped = c.recheck.find((row) => row.key === 'characterState:c0:许灯');
  assert.ok(bumped, '来源章改版要能追到引用它的章');
  assert.equal(bumped.hard, false);
  assert.match(bumped.reason, /角色状态/);

  a.version -= 1;
  a.characterStates.entries[0].state = '已经能签章了';
  refreshWritingChecks(book);
  assert.ok(c.recheck.some((row) => row.key === 'characterState:c0:许灯'), '同版本重新确认内容变了也要重核');
  assert.equal(c.body, '本节正文。');
});

test('推测值不进账本：起稿输入里的回溯与转述不改任何已确认数据', () => {
  const { book, chapters: [a, b, c] } = fixture(3);
  a.body = '她核对了两处记号。';
  a.state = '已完成';
  a.characterStates = { revision: a.version, entries: [candidate()] };
  const before = structuredClone(a.characterStates);
  b.body = '这一章只写了潮水。';
  b.state = '已完成';
  c.referenceIds = ['star'];
  const rows = section(formalWritingInput(book, c, { planVersion: 1, parts: [] }));
  assert.equal(rows.find((row) => row.name === '许灯').source, '回溯值');
  assert.deepEqual(a.characterStates, before, '账本不变');
  assert.equal(c.characterStates, undefined, '目标章不写推测');
  assert.equal(c.characterMentions, undefined);
});

test('他人转述同样要作者勾选才入账；没候选时不动已确认的', () => {
  const { book, chapters: [a] } = fixture();
  a.body = '她把两处记号抄下来。' + relayQuote;
  finalizeFormal(book, a);
  a.handoffReview = stageHandoff(book, a, { handoffs: [], facts: [], characters: [], mentions: [relay()] });
  assert.deepEqual(a.handoffReview.mentions.map((row) => row.name), ['南星']);
  confirmHandoff(book, a, [], [], [], []);
  assert.equal(a.characterMentions, undefined, '未勾选不入账');

  a.handoffReview = stageHandoff(book, a, { handoffs: [], facts: [], characters: [], mentions: [relay()] });
  confirmHandoff(book, a, [], [], [], [0]);
  assert.deepEqual(a.characterMentions, { revision: a.version, entries: [relay()] });

  a.handoffReview = stageHandoff(book, a, { handoffs: [], facts: [], characters: [], mentions: [] });
  confirmHandoff(book, a, [], [], [], []);
  assert.deepEqual(a.characterMentions, { revision: a.version, entries: [relay()] }, '这次没给候选就不动已确认的');
});

test('本章已确认状态与正文、计划对不上时标重核，只提醒不阻塞', () => {
  const { book, chapters: [a] } = fixture();
  a.body = quote;
  finalizeFormal(book, a);
  a.handoffReview = stageHandoff(book, a, { handoffs: [], facts: [], characters: [candidate()] });
  confirmHandoff(book, a, [], [], [0], []);
  refreshWritingChecks(book);
  assert.equal(a.recheck, undefined, '一致时不加标记');

  a.version += 1;
  refreshWritingChecks(book);
  assert.match(a.recheck.find((row) => row.key === '角色状态').reason, /已改版/);
  assert.equal(a.recheck.some((row) => row.hard), false);

  a.characterStates.revision = a.version;
  a.body = '正文里没有那句原话。';
  refreshWritingChecks(book);
  assert.match(a.recheck.find((row) => row.key === '角色状态').reason, /原句/);

  a.body = quote;
  a.planMeta = { actions: [{ actorId: 'guard', action: '开门', cause: '必须放行' }] };
  refreshWritingChecks(book);
  assert.match(a.recheck.find((row) => row.key === '角色状态').reason, /计划中的本章角色/);
});

test('老作品没有角色状态字段：校验、起稿输入与导出导入都不受影响', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = '旧稿正文。';
  a.state = '已完成';
  assert.doesNotThrow(() => refreshWritingChecks(book));
  assert.equal(a.recheck, undefined);
  assert.equal(b.characterStates, undefined);
  const restored = parseBackup(JSON.stringify(book)).projects[0];
  assert.equal(restored.chapters[0].characterStates, undefined, '缺字段不报错、也不凭空补');
  assert.equal(restored.chapters[0].characterMentions, undefined);
  assert.doesNotThrow(() => formalWritingInput(book, b, { planVersion: 1, parts: [] }));
});

test('导出再导入：角色状态与转述逐字段保留，坏字段被拒', () => {
  const { book: sample, chapters: [a] } = fixture();
  a.body = quote;
  a.state = '已完成';
  a.characterStates = { revision: a.version, entries: [candidate()] };
  a.characterMentions = { revision: a.version, entries: [relay()] };
  const restored = parseBackup(JSON.stringify(sample)).projects[0].chapters[0];
  assert.deepEqual(restored.characterStates, a.characterStates);
  assert.deepEqual(restored.characterMentions, a.characterMentions);

  const broken = structuredClone(sample);
  broken.chapters[0].characterStates.entries[0].quote = '';
  assert.throws(() => parseBackup(JSON.stringify(broken)), /角色状态/, '没有原句的状态拒绝导入');
  const future = structuredClone(sample);
  future.chapters[0].characterMentions.revision = 9;
  assert.throws(() => parseBackup(JSON.stringify(future)), /他人转述版本/, '版本不能超过正文版本');
});

test('角色状态原句：引号样式不同仍按正文实际片段收录，超长原句截到上限，不入正文的不收', () => {
  const { book, chapters: [a] } = fixture();
  a.body = '「往下之前。」他抬起头，「第二条完了。名册呢。」' + '长句。'.repeat(200);
  finalizeFormal(book, a);
  const longQuote = a.body.slice(0, 470);
  const review = stageHandoff(book, a, { handoffs: [], facts: [], characters: [
    candidate({ name: '许灯', quote: '“往下之前。”他抬起头，“第二条完了。名册呢。”' }),
    candidate({ name: '宁舟', quote: longQuote }),
    candidate({ name: '南星', quote: '正文里没有的句子。' }),
  ] });
  assert.deepEqual(review.characters.map((row) => row.name), ['许灯', '宁舟']);
  assert.equal(review.characters[0].quote, '「往下之前。」他抬起头，「第二条完了。名册呢。」', '存正文里的实际引号');
  assert.ok(a.body.includes(review.characters[0].quote));
  assert.equal(review.characters[1].quote.length, 400);
  assert.ok(a.body.includes(review.characters[1].quote));
});

test('软提醒只留在根因章，不再沿引用链扩散成引用章的重核行', () => {
  const { book, chapters: [a, b] } = fixture();
  a.body = quote;
  a.state = '已完成';
  a.characterStates = { revision: a.version, entries: [candidate()] };
  a.planMeta = { relativeTime: 1, placeId: 'port', threadIds: [], mustDeliver: '找到证据', hold: '暂时保密', actions: [{ actorId: 'guard', action: '开门', cause: '必须放行' }] };
  b.body = '本章正文。';
  b.state = '已完成';
  b.writingInputs = [{ key: '章尾片段', chapterId: a.id, source: 'tail', revision: a.version, value: a.body.slice(-600), hard: true }];
  refreshWritingChecks(book);
  assert.ok(a.recheck.some((row) => !row.hard && /计划中的本章角色/.test(row.reason)), '根因章保留软提醒');
  assert.equal((b.recheck ?? []).filter((row) => /来源章需重核/.test(row.reason)).length, 0, '引用章不再复制软提醒');
});

test('作者确认软提醒后清晰收起并持久化，不改正文/计划/版本；硬项不能确认；改版或重提取后失效', () => {
  const { book, chapters: [a] } = fixture();
  a.body = quote;
  a.state = '已完成';
  a.characterStates = { revision: a.version, entries: [candidate()] };
  a.planMeta = { relativeTime: 1, placeId: 'port', threadIds: [], mustDeliver: '找到证据', hold: '暂时保密', actions: [{ actorId: 'guard', action: '开门', cause: '必须放行' }] };
  refreshWritingChecks(book);
  const row = a.recheck.find((item) => !item.hard);
  assert.ok(row && /计划中的本章角色/.test(row.reason));
  const before = JSON.stringify({ body: a.body, version: a.version, state: a.state, plan: book.production.plan });
  const ack = acknowledgeRecheck(book, a, row.key, row.chapterId);
  assert.equal(ack.key, row.key);
  assert.equal(a.recheck, undefined, '确认后软提醒收起');
  assert.equal(a.recheckAcks.length, 1);
  assert.equal(JSON.stringify({ body: a.body, version: a.version, state: a.state, plan: book.production.plan }), before, '不改正文、计划或版本');
  refreshWritingChecks(book);
  assert.equal(a.recheck, undefined, '重算后仍保持已确认');
  assert.equal(a.recheckAcks.length, 1);

  const formalBook = formalProject({ title: '备份检查', genre: '悬疑', premise: '校验' }, 'formal20');
  const backupAck = { ...a.recheckAcks[0], chapterId: formalBook.chapters[0].id };
  formalBook.chapters[0].recheckAcks = [backupAck];
  const restored = parseBackup(JSON.stringify(formalBook)).projects[0].chapters[0];
  assert.equal(restored.recheckAcks.length, 1, '备份导出导入保留确认');
  assert.deepEqual(restored.recheckAcks[0], backupAck);
  const plain = formalProject({ title: '旧作', genre: '悬疑', premise: '校验' }, 'formal20');
  assert.equal(parseBackup(JSON.stringify(plain)).projects[0].chapters[0].recheckAcks, undefined, '旧作品无字段照常打开');

  applyFormalHandoff(book, a, { rows: [], facts: [], characters: a.characterStates.entries, mentions: [] });
  assert.equal(a.recheckAcks, undefined, '重新提取后旧确认清理');
  assert.ok(a.recheck?.some((item) => /计划中的本章角色/.test(item.reason)), '重新提取后仍缺角色则重新提醒');
  const secondRow = a.recheck.find((item) => !item.hard);
  const again = acknowledgeRecheck(book, a, secondRow.key, secondRow.chapterId);
  assert.equal(again.key, secondRow.key);

  a.version += 1;
  a.characterStates.revision = a.version;
  refreshWritingChecks(book);
  assert.ok(a.recheck?.some((item) => /计划中的本章角色/.test(item.reason)), '改版后旧确认失效，提醒重新出现');
  assert.equal(a.recheckAcks, undefined, '失效确认被清理');

  a.recheck.push({ key: '硬项', chapterId: a.id, hard: true, reason: '硬性冲突' });
  assert.throws(() => acknowledgeRecheck(book, a, '硬项', a.id), /硬性重核/);
  assert.ok(a.recheck.some((item) => item.hard), '硬项不被确认清除');
});

test('已通过章节的目录状态不显示软提醒，硬项仍标阻塞', () => {
  const formal = formalProject({ title: '目录状态', genre: '悬疑', premise: '校验' }, 'formal20');
  const chapter = formal.chapters[0];
  chapter.state = '已完成';
  chapter.body = '正文。';
  chapter.version = 1;
  chapter.recheck = [{ key: '角色状态', chapterId: chapter.id, hard: false, reason: '需补全角色' }];
  let html = directoryRows(formal, chapter, '');
  assert.match(html, /已通过/);
  assert.doesNotMatch(html, /需重核/);
  chapter.recheck = [{ key: '硬项', chapterId: chapter.id, hard: true, reason: '硬阻塞' }];
  html = directoryRows(formal, chapter, '');
  assert.match(html, /已通过 · 需重核（阻塞）/);
});

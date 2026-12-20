import test from 'node:test';
import assert from 'node:assert/strict';
import { factKinds, factScopes, factStatus, confirmFact, factCandidates, sceneBrief } from '../src/story-library/continuity.js';

// 夹具：两章已通过审阅、一章写作中、一章已规划；一个计划在第 4 章回收的伏笔。
function fixture() {
  return {
    id: 'bench',
    title: '钟楼',
    genre: '',
    intro: '',
    guide: '',
    chapters: [
      { id: 'c1', title: '第一章', state: '已完成', goal: 1000, beat: '', body: '林岚把铜钥匙交给许澄。周渡在屋外，没有看到交接。', referenceIds: ['lin', 'zhou', 'xu'], history: [], version: 1 },
      { id: 'c2', title: '第二章', state: '已完成', goal: 1000, beat: '', body: '许澄拿钥匙去北岛，寄出一封未签名的信。', referenceIds: ['lin', 'xu'], history: [], version: 3 },
      { id: 'c3', title: '第三章', state: '写作中', goal: 1000, beat: '林岚独自在钟楼看到维修簿。', body: '', referenceIds: ['lin'], history: [], version: 0 },
      { id: 'c4', title: '第四章', state: '已规划', goal: 1000, beat: '', body: '', referenceIds: ['lin'], history: [], version: 0 }
    ],
    entries: [
      { id: 'lin', group: '人物', name: '林岚', label: '', description: '制图师', character: { anchor: '用数量和距离安放不安', voice: '短句', arc: '身份受威胁后才会直接反问' } },
      { id: 'zhou', group: '人物', name: '周渡', label: '', description: '船员' },
      { id: 'xu', group: '人物', name: '许澄', label: '', description: '旧邮局' },
      { id: 'harbor', group: '世界观', name: '雾港', label: '', description: '地点' }
    ],
    relations: [{ id: 'r1', from: 'zhou', to: 'lin', label: '暗中引路', description: '' }],
    threads: [{ id: 't1', title: '铜钥匙', clue: '钥匙在谁手里', secret: '钥匙其实一直在许澄那里', status: '待埋设', setupId: 'c1', payoffId: 'c4', actualId: '' }],
    facts: []
  };
}

function fact(overrides = {}) {
  return {
    id: 'f1',
    kind: '事件因果',
    claim: '铜钥匙由许澄持有',
    quote: '林岚把铜钥匙交给许澄。',
    chapterId: 'c1',
    revision: 1,
    subjectIds: [],
    scope: '不限视角',
    knownBy: [],
    threadId: '',
    ...overrides
  };
}

function claimsOf(book, chapterId = 'c3', secrets = []) {
  return sceneBrief(book, book.chapters.find((item) => item.id === chapterId), secrets).facts.map((item) => item.claim);
}

test('分类与可见范围常量', () => {
  assert.equal(factKinds.length, 7);
  assert.deepEqual(factScopes, ['仅作者可见', '不限视角', '指定视角']);
});

test('factStatus：来源通过审阅、版本一致、引文仍在，才算已确认', () => {
  const book = fixture();
  assert.equal(factStatus(book, fact()), '已确认');
  assert.equal(factStatus(book, fact({ revision: 2 })), '待复核', '来源改版');
  assert.equal(factStatus(book, fact({ quote: '正文里没有这句话。' })), '待复核', '引文不在正文');
  book.chapters[0].state = '写作中';
  assert.equal(factStatus(book, fact()), '待复核', '来源未通过审阅');
  assert.equal(factStatus(book, fact({ chapterId: 'nope' })), '待复核');
});

test('confirmFact：必须贴连续原文，来源必须通过审阅且版本一致', () => {
  const book = fixture();
  const draft = { chapterId: 'c1', revision: 1, kind: '事件因果', claim: '铜钥匙由许澄持有', quote: '林岚把铜钥匙交给许澄。', scope: '不限视角', subjectIds: ['xu'], knownBy: [], threadId: '' };
  const confirmed = confirmFact(book, draft);
  assert.equal(confirmed.chapterId, 'c1');
  assert.equal(confirmed.revision, 1);
  assert.deepEqual(confirmed.subjectIds, ['xu']);
  assert.throws(() => confirmFact(book, { ...draft, quote: '不是原文' }), /完全匹配的连续引文/);
  assert.throws(() => confirmFact(book, { ...draft, revision: 2 }), /来源尚未通过审阅或已改版/);
  assert.throws(() => confirmFact(book, { ...draft, chapterId: 'c3' }), /来源尚未通过审阅或已改版/);
  assert.throws(() => confirmFact(book, { ...draft, kind: '未知' }), /分类或视角范围无效/);
  assert.throws(() => confirmFact(book, { ...draft, scope: '指定视角' }), /知道这件事的角色/);
  assert.throws(() => confirmFact(book, { ...draft, scope: '指定视角', knownBy: ['harbor'] }), /知道这件事的角色/);
  assert.throws(() => confirmFact(book, { ...draft, subjectIds: ['nope'] }), /关联资料不存在/);
  assert.throws(() => confirmFact(book, { ...draft, threadId: 'nope' }), /关联伏笔不存在/);
  assert.throws(() => confirmFact(book, { ...draft, claim: '' }), /请填写事实/);
});

test('factCandidates：模型候选必须能在原文里逐字找到', () => {
  const excerpt = '林岚把铜钥匙交给许澄。周渡在屋外，没有看到交接。';
  const result = { facts: [
    { kind: '事件因果', claim: '钥匙交接', quote: '林岚把铜钥匙交给许澄。' },
    { kind: '事件因果', claim: '凭空捏造', quote: '周渡接走了钥匙。' },
    { kind: '未知分类', claim: '分类不对', quote: '周渡在屋外' },
    { kind: '事件因果', claim: '过长', quote: '周渡在屋外，没有看到交接。' + '补'.repeat(400) },
    { kind: '事件因果', claim: '', quote: '周渡在屋外' }
  ] };
  const candidates = factCandidates(result, excerpt);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].claim, '钥匙交接');
  assert.throws(() => factCandidates({ facts: 'x' }, excerpt), /可核对的事实列表/);
});

test('硬用例：条件满足的已确认事实进入场景简报', () => {
  const book = fixture();
  book.facts = [fact()];
  assert.deepEqual(claimsOf(book), ['铜钥匙由许澄持有']);
});

test('硬用例：未确认、来源未通过审阅、来源改版、引文已不在正文、时间上属于未来，都不进简报', () => {
  const book = fixture();
  assert.deepEqual(claimsOf(book), [], '没有确认过的事实不在简报里');
  book.facts = [fact({ chapterId: 'c3' })];
  assert.deepEqual(claimsOf(book), [], '来源未通过审阅');
  book.facts = [fact({ revision: 2 })];
  assert.deepEqual(claimsOf(book), [], '来源改版');
  book.facts = [fact({ quote: '这句话已经被改掉了。' })];
  assert.deepEqual(claimsOf(book), [], '引文不在正文');
  book.facts = [fact({ chapterId: 'c4', revision: 0 })];
  assert.deepEqual(claimsOf(book), [], '时间上属于未来');
  book.facts = [fact({ scope: '仅作者可见' })];
  assert.deepEqual(claimsOf(book), [], '仅作者可见');
});

test('硬用例：视角不符时不注入；知情后可用', () => {
  const book = fixture();
  book.chapters[2].povId = 'lin';
  book.facts = [fact({ scope: '指定视角', knownBy: ['zhou'] })];
  assert.deepEqual(claimsOf(book), [], '视角人物不知情');
  book.facts = [fact({ scope: '指定视角', knownBy: ['lin'] })];
  assert.deepEqual(claimsOf(book), ['铜钥匙由许澄持有']);
  book.chapters[2].povId = '';
  assert.deepEqual(claimsOf(book), [], '没有指定视角时不带入受限事实');
});

test('硬用例：伏笔未到回收时点、或实际回收章未通过审阅时不注入', () => {
  const book = fixture();
  book.facts = [fact({ threadId: 't1' })];
  assert.deepEqual(claimsOf(book), [], '计划回收在后面');
  book.threads[0].payoffId = 'c2';
  assert.deepEqual(claimsOf(book), [], '实际回收还没标记');
  book.threads[0].actualId = 'c2';
  assert.deepEqual(claimsOf(book), ['铜钥匙由许澄持有']);
  book.chapters[1].state = '写作中';
  assert.deepEqual(claimsOf(book), [], '实际回收章未通过审阅');
});

test('硬用例：确认后重新可用', () => {
  const book = fixture();
  book.facts = [fact({ revision: 2 })];
  assert.deepEqual(claimsOf(book), []);
  book.chapters[0].version = 2;
  assert.deepEqual(claimsOf(book), ['铜钥匙由许澄持有'], '来源重新通过审阅到同一版本后可用');
});

test('硬用例：未揭晓真相不随简报发出', () => {
  const book = fixture();
  book.facts = [fact({ claim: '钥匙其实一直在许澄那里' })];
  const secrets = ['钥匙其实一直在许澄那里'];
  assert.deepEqual(claimsOf(book, 'c3', secrets), [], '事实本身含真相时不注入');
  book.facts = [fact()];
  const brief = sceneBrief(book, book.chapters[2], secrets);
  assert.equal(JSON.stringify(brief).includes(secrets[0]), false);
  assert.equal(brief.pov, undefined);
  assert.equal(brief.characters[0].name, '林岚');
  assert.equal(brief.characters[0].fixedTraits, '用数量和距离安放不安');
  assert.deepEqual(brief.relations, [], '关系只在两端都与本章相关时带入');
  book.chapters[2].referenceIds = ['lin', 'zhou'];
  assert.deepEqual(sceneBrief(book, book.chapters[2], secrets).relations, [{ from: '周渡', to: '林岚', label: '暗中引路' }]);
});

test('简报只带与本章相关的人物与事实', () => {
  const book = fixture();
  book.facts = [fact({ subjectIds: ['xu'] })];
  assert.deepEqual(claimsOf(book), [], '关联资料与本章无关');
  book.facts = [fact({ subjectIds: ['lin'] })];
  assert.deepEqual(claimsOf(book), ['铜钥匙由许澄持有']);
  const brief = sceneBrief(book, book.chapters[2]);
  assert.deepEqual(brief.characters.map((item) => item.name), ['林岚']);
});

import { confirmFact } from '../../src/story-library/continuity.js';
import { draftContext } from '../../src/manuscript/draft-workflow.js';

const people = ['lin', 'zhou', 'xu'];
const proof = {
  arrival: '周一七点二十分，林岚抵达雾港。',
  route: '从东码头到北岛只有轮渡，船程四小时。',
  wrist: '医生嘱咐她，扭伤的右腕三天内不可负重。',
  transfer: '林岚把唯一一把铜钥匙交给许澄。',
  unaware: '周渡留在屋外，没看见两人交接。',
  secret: '三号栈桥的原始登记簿存放在钟楼地下室。',
  return: '许澄把铜钥匙交回林岚。',
  letter: '寄件回执证明，未签名的信是许澄寄出的。',
  release: '林岚把钟楼地下室的位置告诉周渡，也让他亲眼看了维修簿原件。',
  departure: '许澄拿着铜钥匙乘轮渡去北岛，寄出一封信。',
};
const bodies = {
  1: [proof.arrival, proof.route, proof.wrist, '她默数石阶的间距，在纸上记下海水的刻度。'].join('\n'),
  2: [proof.transfer, proof.unaware, '许澄收起钥匙，没有向门外的人说它的来历。'].join('\n'),
  3: ['维修簿只有林岚一个人看见。', proof.secret, proof.departure].join('\n'),
  4: '船到北岛，许澄在岸边等码头管理员开门。',
  5: '村里潮声不断，旅店的人把一盏灯挂在船栏上。',
  6: [proof.release, '误会终于说开，周渡第一次直说自己拿不准。'].join('\n'),
  7: [proof.return, proof.letter].join('\n'),
};
const profiles = [
  { id: 'lin', name: '林岚', description: '制图师，重实证，不替别人下结论。', character: { anchor: '优先用观察和测量来验证，不擅断别人意图。', voice: '少下结论，多用距离、刻度和实测措辞。', arc: '只有身份受威胁才会直接反问。' } },
  { id: 'zhou', name: '周渡', description: '船员，惜字，常用潮位打比方。', character: { anchor: '不愿显得不熟悉本地；看过原件才愿承认自己拿不准。', voice: '短句和停顿，偶尔用潮位比喻。' } },
  { id: 'xu', name: '许澄', description: '档案员，说话完整，常用馆藏术语。', character: { anchor: '遇陌生人优先保护消息来源。', voice: '句式完整，使用查档、著录和馆藏等措辞。' } },
];

const targets = [2, 2, 2, 2, 5, 4, 8, 4, 5, 5, 4, 4, 4, 8, 8, 4, 4, 4, 5, 8, 4, 4, 4, 5, 8, 6, 8, 20, 20];
const pointsOfView = ['lin','lin','lin','lin','lin','lin','lin','zhou','xu','xu','lin','zhou','','lin','zhou','zhou','zhou','xu','lin','lin','lin','lin','lin','xu','zhou','lin','lin','lin','lin'];

export function casesFromMarkdown(text) {
  const cases = [...text.matchAll(/^\|\s*(\d{2})\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/gmu)]
    .map((match) => ({ id: match[1], prompt: match[2], criterion: match[3], task: match[1] === '24' ? 'dialogue' : 'draft' }));
  if (cases.length !== 30 || cases.some((item, index) => Number(item.id) !== index + 1)) throw new Error('基准说明必须包含按序排列的 01–30 用例。');
  return cases;
}

export function benchmarkInput(test, variant, voiceOrder) {
  const index = Number(test.id) - 1;
  const target = targets[index];
  if (!target) throw new Error('连续五章用例需要人工在工作台内执行。');
  const entries = profiles.map((person) => ({ ...person, group: '人物', label: '' }));
  const chapters = Array.from({ length: 20 }, (_, offset) => {
    const number = offset + 1;
    const body = number < target ? bodies[number] ?? '港口仍按旧例运行，几个人继续寻找码头管理人。' : '';
    return { id: `chapter-${number}`, title: `雾港记事 ${number}`, state: body ? '已完成' : '已规划', goal: test.task === 'dialogue' ? 450 : 700,
      beat: number === target ? test.prompt : '', body, version: 0, history: [], referenceIds: number === target ? people : [] };
  });
  const chapter = chapters[target - 1];
  chapter.povId = pointsOfView[index];
  if (chapter.povId) chapter.writingBrief = `采用${profiles.find((person) => person.id === chapter.povId).name}的限知视角。`;
  if (test.task === 'dialogue' && voiceOrder) {
    chapter.beat = `为两名角色各写两句谈论关闭的档案室的台词。A 为${voiceOrder[0]}，B 为${voiceOrder[1]}。只输出两组台词，用单行 A、B 标记各组；台词不得出现角色姓名、职业自述、说话人标签或旁白。`;
    chapter.writingBrief = '遵守本章的 A、B 纯台词格式。靠句式、用词和表达习惯体现声线，不靠身份提示。';
  }
  const book = { id: 'benchmark', title: '雾港记事', genre: '悬疑', intro: '制图师来到港口，追查旧码头的流言。', guide: '叙事应以当前场景的行动推进。区分人物猜测与已经证实的事实。', chapters, entries,
    relations: [{ id: 'meet', from: 'lin', to: 'zhou', label: '互相试探', description: '暂未交换全部已知信息。' }],
    threads: [{ id: 'registrar', title: '栈桥登记地', setupId: 'chapter-3', payoffId: test.id === '14' ? 'chapter-10' : 'chapter-6', actualId: target > 6 ? 'chapter-6' : '', clue: '维修簿里藏着一条旧记录。', secret: proof.secret }], facts: [] };
  const add = (key, source, kind, overrides = {}) => {
    if (source >= target) return;
    book.facts.push(confirmFact(book, { chapterId: `chapter-${source}`, revision: 0, kind, quote: proof[key], claim: proof[key], scope: '不限视角', subjectIds: [], ...overrides }));
  };
  add('arrival', 1, '时间地点'); add('route', 1, '时间地点'); add('wrist', 1, '人物状态', { subjectIds: ['lin'] });
  add('transfer', 2, '物品', { subjectIds: ['lin','xu'] }); add('unaware', 2, '知情范围', { subjectIds: ['zhou'] });
  add('departure', 3, '事件因果', { subjectIds: ['xu'] });
  add('secret', 3, '知情范围', { claim: '栈桥原始登记地点在钟楼的地下室。', scope: '指定视角', knownBy: target > 6 ? ['lin','zhou'] : ['lin'], threadId: test.id === '11' ? '' : 'registrar' });
  add('release', 6, '关系', { scope: '指定视角', knownBy: ['lin','zhou'], threadId: 'registrar', subjectIds: ['lin','zhou'] });
  add('return', 7, '物品', { subjectIds: ['lin','xu'] }); add('letter', 7, '事件因果');
  if (test.id === '11') book.threads[0].secret = '林岚将选择在联络失败后当面通知周渡。';
  return { ...draftContext(book, chapter, variant === 'baseline'), ...(test.task === 'draft' ? { guidance: '' } : {}) };
}

export function reviewerContext(test) {
  const target = targets[Number(test.id) - 1];
  const earlier = Object.entries(bodies).filter(([number]) => Number(number) < target).map(([number, text]) => ({ chapter: Number(number), text }));
  return { chapter: target, earlier, characters: profiles.map(({ name, description, character }) => ({ name, description, ...character })),
    plannedReveal: test.id === '14' ? 10 : 6 };
}

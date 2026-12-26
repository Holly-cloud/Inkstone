import { volumeFunctions } from '../project/formal-production.js';
import { setTimeout } from 'node:timers/promises';

const proseFixes = [
  ['他不是来道歉的，是来收账的。', '他收起账本，转身往外走。'],
  ['他压低声音，声音不大却让屋里静下来。', '他压低声音，把账本合上，屋里静了下来。'],
];

export async function formalWritingTransport(_endpoint, { body, signal }) {
  const input = JSON.parse(JSON.parse(body).messages[1].content);
  const mode = process.env.ZHIJIAN_FORMAL_STUB;
  if (Array.isArray(input.targets)) {
    if (!input.targets.every(target => target && Number.isSafeInteger(target.paragraph) && typeof target.text === 'string')) return new Response(null, { status: 400 });
    await setTimeout(mode === 'slow' || mode === 'prose-repair-slow' ? 1500 : 120, undefined, { signal });
    if (mode === '429' || mode === 'timeout') return new Response(null, { status: mode === '429' ? 429 : 504 });
    if (mode === 'provider-400') return Response.json({ error: { message: '请求被拒绝', type: 'invalid_request_error' } }, { status: 400 });
    const paragraphs = input.targets.map(target => ({
      paragraph: target.paragraph,
      text: mode === 'prose-stuck' ? target.text : proseFixes.reduce((value, [from, to]) => value.replaceAll(from, to), target.text),
    }));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ paragraphs }) }, finish_reason: 'stop' }] });
  }
  const { part, parts, goal } = input;
  if (![part, parts, goal].every(Number.isSafeInteger) || part < 1 || part > parts || goal < 1 || goal > 20000) return new Response(null, { status: 400 });
  await setTimeout(mode === 'slow' ? 1500 : 120, undefined, { signal });
  if (mode === '429' || mode === 'timeout') return new Response(null, { status: mode === '429' ? 429 : 504 });
  if (mode === 'provider-400') return Response.json({ error: { message: '请求被拒绝', type: 'invalid_request_error' } }, { status: 400 });
  const opening = part === 1 ? '潮水退到了第二级石阶。许灯把登记簿摊开，重新核对搁在一旁的纸条。' : '许灯压平前一页卷起的纸角，又从柜里取出第' + part + '个信封。';
  const middle = part === parts ? '她把两处记号分别抄下来，又请守门人指出旧门牌曾经挂的位置。' : '海风卷动窗纸，她起身关紧了第' + part + '扇木窗。';
  const ending = part === parts ? '她用细麻线系好凭证，合上登记簿。船铃在这时候响了一下。' : '门外响起第' + part + '阵脚步声，她按住散开的纸页。';
  // 桩文本每句只出现一次：整句复读会被正文形态预检判为复读硬项，采纳就被挡住。
  // 编号按 part 分段，跨 part 也不重；结尾固定接 middle，交接桩靠它取章尾证据。
  const target = Math.max(0, goal - opening.length - ending.length - middle.length);
  const filler = [];
  for (let filled = 0, index = 0; filled < target; index += 1) {
    const sentence = '她把第' + (part * 1000 + index + 1) + '号存根抽出来，对着灯把边角看了一遍。';
    filler.push(sentence);
    filled += sentence.length + 2;
  }
  const prose = ['prose-repair', 'prose-repair-slow', 'prose-stuck', 'prose-repair-handoff-fail-once'].includes(mode);
  const proseTail = part === parts && prose ? '\n\n他不是来道歉的，是来收账的。\n\n他压低声音，声音不大却让屋里静下来。' : '';
  let text = opening + '\n\n' + [...filler, middle].join('\n\n') + '\n\n' + ending + proseTail;
  if (mode === 'migration-forbidden') text = '林阿九站在登记处门口。\n\n' + text;
  if (mode === 'migration-overlap') text = '天地玄黄宇宙洪荒天地玄黄宇宙洪荒天地玄黄宇宙洪荒天地玄黄宇宙洪荒\n\n' + text;
  const result = mode === 'report' ? { report: '请立即汇报：现有记录互相矛盾，需要作者裁决。' } : { text };
  const content = mode === 'raw-prose' ? text : mode === 'bad-json' ? '{"text":"半句' : JSON.stringify(result);
  return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
}

function prepUpdateStubReply(input) {
  const text = String(input.chunk?.text ?? '');
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const quote = (lines[0] ?? '').slice(0, 40);
  const ctx = input.prepContext ?? {};
  const people = ctx.ids?.people ?? [];
  const threads = ctx.ids?.threads ?? [];
  if (input.source?.type === 'reference') {
    const scope = Array.isArray(input.scope) ? input.scope : [];
    const proposals = [];
    if (quote) {
      if (scope.includes('extras')) proposals.push({ group: 'extras', op: 'set', targetType: 'observation', field: 'text', value: '范文用短句推进节奏', quote, certainty: 'explicit', reason: '范文写法观察', confidence: 0.7 });
      if (scope.includes('continuity') && threads[0]) proposals.push({ group: 'continuity', op: 'set', targetType: 'thread', targetId: threads[0].id, field: 'clue', value: '范文里的线索写法', quote, certainty: 'explicit', reason: '范文参考', confidence: 0.6 });
      if (scope.includes('people') && people[0]) proposals.push({ group: 'people', op: 'set', targetType: 'entry', targetId: people[0].id, field: 'character.voice', value: '范文声线', quote, certainty: 'explicit', reason: '范文参考', confidence: 0.6 });
    }
    const observations = quote && scope.includes('extras') ? [{ text: '范文的短句节奏', reason: '节奏观察', quote, confidence: 0.7 }] : [];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ prepProposals: proposals, observations, handoffs: [], facts: [], characters: [], mentions: [] }) }, finish_reason: 'stop' }] });
  }
  const proposals = [];
  if (quote && input.chapterId) {
    proposals.push({ group: 'outline', op: 'set', targetType: 'outline', targetId: input.chapterId, field: 'beat', value: '重读更新：' + quote, quote, certainty: 'explicit', reason: '正文描写了本章剧情', confidence: 0.9 });
    if (people[0]) proposals.push({ group: 'people', op: 'set', targetType: 'entry', targetId: people[0].id, field: 'character.voice', value: '低而稳', quote, certainty: 'explicit', reason: '正文台词显示声线', confidence: 0.85 });
    if (threads[0]) proposals.push({ group: 'continuity', op: 'set', targetType: 'thread', targetId: threads[0].id, field: 'clue', value: '缺页有折角', quote, certainty: 'explicit', reason: '正文线索', confidence: 0.8 });
    proposals.push({ group: 'story', op: 'set', targetType: 'book', field: 'intro', value: '推断的内容简介草稿', quote, certainty: 'inferred', reason: '根据正文推断', confidence: 0.5 });
  }
  const evidence = { 章尾预定结果: '她把两处记号分别抄下来', 前章时间地点: '船铃在这时候响了一下。', 出段状态: '她用细麻线系好凭证，合上登记簿。' };
  const handoffs = (input.keys ?? []).map(({ key, value, category }) => {
    const found = [value, evidence[category]].find((item) => item && text.includes(item));
    return found ? { key, status: 'same', value, quote: found } : { key, status: 'unknown', value: '', quote: '' };
  });
  const facts = [
    { kind: '物品', claim: '许灯用细麻线系好凭证。', quote: evidence.出段状态 },
    { kind: '时间地点', claim: '许灯收好登记簿时，船铃响了一下。', quote: evidence.出段状态 + evidence.前章时间地点 },
  ].filter(({ quote: q }) => text.includes(q));
  const characters = [
    { name: '许灯', location: '潮门港登记处', goal: '核对签章与旧门牌', state: '疲惫但仍在核对', abilities: '抄写与查档，无权签章', relationships: '与宁舟共同值守，互相监督', knowledge: '印痕只剩半边，旧门牌位置已问到', openThreads: '第二枚印章在谁手里', quote: evidence.出段状态 },
  ].filter(({ quote: q }) => text.includes(q));
  const observations = quote ? [{ text: '用短句推进紧张感', reason: '句式观察', quote, confidence: 0.7 }] : [];
  return Response.json({ choices: [{ message: { content: JSON.stringify({ prepProposals: proposals, observations, handoffs, facts, characters, mentions: [] }) }, finish_reason: 'stop' }] });
}

export async function formalHandoffTransport(_endpoint, { body, signal }) {
  const input = JSON.parse(JSON.parse(body).messages[1].content);
  const { keys, excerpt } = input;
  const mode = process.env.ZHIJIAN_FORMAL_STUB;
  await setTimeout(mode === 'slow' ? 1500 : 120, undefined, { signal });
  if (mode === '429' || mode === 'timeout') return new Response(null, { status: mode === '429' ? 429 : 504 });
  if (mode === 'provider-400') return Response.json({ error: { message: '请求被拒绝', type: 'invalid_request_error' } }, { status: 400 });
  if (input.mode === 'prep-update') return prepUpdateStubReply(input);
  if (input.mode === 'entity-reconcile') {
    const results = (Array.isArray(input.pairs) ? input.pairs : []).map((pair) => ({ pairId: pair.pairId, verdict: 'different', explicit: false, alias: '', reason: '测试桩默认视为不同实体' }));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ results }) }, finish_reason: 'stop' }] });
  }
  // shortcut: 仅识别合成港务正文和计划原词，不推断任意手稿。
  const evidence = {
    章尾预定结果: '她把两处记号分别抄下来',
    前章时间地点: '船铃在这时候响了一下。',
    出段状态: '她用细麻线系好凭证，合上登记簿。',
  };
  const handoffs = keys.map(({ key, value, category }) => {
    const quote = [value, evidence[category]].find(text => text && excerpt.includes(text));
    return quote ? { key, status: 'same', value, quote } : { key, status: 'unknown', value: '', quote: '' };
  });
  const facts = [
    { kind: '物品', claim: '许灯用细麻线系好凭证。', quote: evidence.出段状态 },
    { kind: '时间地点', claim: '许灯收好登记簿时，船铃响了一下。', quote: evidence.出段状态 + evidence.前章时间地点 },
  ].filter(({ quote }) => excerpt.includes(quote));
  const characters = [
    { name: '许灯', location: '潮门港登记处', goal: '核对签章与旧门牌', state: '疲惫但仍在核对', abilities: '抄写与查档，无权签章', relationships: '与宁舟共同值守，互相监督', knowledge: '印痕只剩半边，旧门牌位置已问到', openThreads: '第二枚印章在谁手里', quote: evidence.出段状态 },
  ].filter(({ quote }) => excerpt.includes(quote));
  return Response.json({ choices: [{ message: { content: JSON.stringify({ handoffs, facts, characters }) }, finish_reason: 'stop' }] });
}

export async function formalTransport(_endpoint, { body, signal }) {
  signal.throwIfAborted();
  const { kind, chapters, allChapters, count, start, world, timeline, volumes, segments, intent, errors, volume: scopedVolume, volumeFinal, previousExitState, threads } = JSON.parse(JSON.parse(body).messages[1].content);
  // 与正文、交接桩同一套模式开关：连续筹备要能在隔离验收里放慢、并验证某批失败后停下。
  const mode = process.env.ZHIJIAN_FORMAL_STUB;
  if (mode === 'slow') await setTimeout(1500, undefined, { signal });
  if (mode === '429' || mode === 'timeout') return new Response(null, { status: mode === '429' ? 429 : 504 });
  const entries = Array.isArray(world?.entries) ? world.entries : [];
  const people = entries.filter((entry) => entry?.group === '人物');
  const places = entries.filter((entry) => entry?.group === '世界观');
  const lead = people[0] ?? { id: 'lead', group: '人物', name: '许灯', description: '港务抄写员，想保住失联船员的交接记录。', character: { anchor: '先验证再作决定', voice: '短句克制', arc: '从守规矩到愿意担责' } };
  const rival = people[1] ?? { id: 'rival', group: '人物', name: '宁舟', description: '值班长，想在闭港前避免事故。' };
  const place = places[0] ?? { id: 'port', group: '世界观', name: '潮门港', description: '开闸须双人签章；越权即停职，紧急救援可事后复核。' };
  const thread = (Array.isArray(timeline?.threads) && timeline.threads[0]) || { id: 'stamp', title: '缺失的第二枚印章', setupId: chapters[0], payoffId: chapters.at(-1), clue: '印痕只剩半边', secret: '航标员保留了另一半', closureIntent: 'close' };
  let result;
  if (kind === 'story') result = { proposition: '许灯必须决定是否为返港交接承担越权代价：' + intent, conflict: '许灯必须说服宁舟延后闭港。', stakes: '错过潮窗，失联船没有返港机会。', opening: '发现档案里的半枚印章。', turningPoint: '值班长拒绝例外签章。', climax: '两人承担越权责任合开潮门。', ending: '失联船返港，交接完成。', closed: true, looseEnds: [{ intent: 'carry', text: '航标员下一站未定，留作续篇。' }] };
  if (kind === 'world') result = { entries: [lead,rival,place], relations: [{ id: 'duty', from: lead.id, to: rival.id, label: '共同值守', description: '前期依规互相监督。' }] };
  if (kind === 'timeline') result = { events: [{ chapterId: chapters[0], day: 1, event: '发现半枚印章', subjectIds: [lead.id] }, { chapterId: chapters.at(-1), day: count, event: '完成返港交接', subjectIds: [lead.id,rival.id] }], threads: [thread] };
  if (kind === 'volumes') {
    // 续篇卷接在已应用卷之后：编号与出入卷状态都要接着上一卷，不能从第 1 卷重来。
    const base = volumes?.length ?? 0, prior = volumes?.at(-1);
    result = Array.from({length: Math.ceil(chapters.length/40)}, (_,i) => {
      const last = Math.min(i*40+39, chapters.length-1), number = base + i + 1;
      return { id: 'volume-' + i, title: ['潮门开局','潮门收束','潮门余波','潮门终局'][base + i] ?? '第 ' + number + ' 卷', firstChapterId: chapters[i*40], lastChapterId: chapters[last],
        wordRange: { min: 50000, max: 100000 }, function: volumeFunctions[base + i] ?? volumeFunctions[1], coreEvent: '第 ' + number + ' 卷把港务证据链推到下一层。',
        entryState: i ? '已收束第' + (base + i) + ' 卷' : prior?.exitState ?? '交接未开始', exitState: last === chapters.length-1 ? '全书收束' : '已收束第' + number + ' 卷', payoff: '第 ' + number + ' 卷兑现：证据链补齐一环。' };
    });
  }
  if (kind === 'segments') {
    // 兼容两种调用：整包（start 未给，一次返回全部段）与逐批（start 已给，只返回本段）；末段可不足 20 章。
    const makeSegment = (list, at, entryState, total, index, totalCount) => {
      const len = list.length, number = at / 20, tail = len !== 20;
      const first = list[0], last = list[len - 1];
      const volume = scopedVolume ?? (volumes ?? []).find(v => (allChapters ?? chapters).indexOf(v.firstChapterId) <= at && at <= (allChapters ?? chapters).indexOf(v.lastChapterId)) ?? volumes?.[0];
      const final = at + len >= total;
      const pick = ratio => list[Math.min(len - 1, Math.floor((len - 1) * ratio))];
      const quarter = pick(0.25), midpoint = pick(0.5), threeQuarter = pick(0.75);
      const idsFor = field => threads ? threads.filter(t => t[field]).map(t => t.id) : (field === 'setupId' ? index === 0 : index === totalCount - 1) ? [timeline.threads[0].id] : [];
      return { id: 'segment-' + number, title: ['疑案开局','追查代价','准备交接','潮门收束'][number] ?? '港务交接', firstChapterId: first, lastChapterId: last, ...(volume ? { volumeId: volume.id } : {}),
        goal: '确保第 ' + (number + 1) + ' 批港务证据得到核实', turn: '复核结果改变行动权限', entryState, exitState: final ? '主线收束' : '已核实第' + (number + 1) + '批证据',
        setupIds: idsFor('setupId'), payoffIds: idsFor('payoffId'),
        readerExpectation: '看许灯在没有签章权的情况下把证据链补齐。', openNow: ['第二枚印章的下落'], holdNow: ['航标员下一站'],
        beats: { quarter, midpoint, threeQuarter, climax: last },
        arc: [{ chapterId: first, tension: '推进', emotion: '紧', intensity: 3 }, { chapterId: midpoint, tension: '爆发', emotion: '燃', intensity: 7 }, { chapterId: last, tension: '爆发', emotion: '爽', intensity: 9 }] };
    };
    if (start === undefined) {
      const total = chapters.length, rows = Math.ceil(total / 20);
      result = Array.from({ length: rows }, (_, i) => makeSegment(chapters.slice(i * 20, Math.min(total, i * 20 + 20)), i * 20,
        previousExitState ?? (i ? '已核实第' + i + '批证据' : '交接未开始'), total, i, rows));
    } else {
      const total = Array.isArray(allChapters) ? allChapters.length : Math.ceil((start + chapters.length) / 20) * 20;
      result = [makeSegment(chapters, start, previousExitState ?? (start ? '已核实第' + (start / 20) + '批证据' : '交接未开始'), total, start / 20, Math.ceil(total / 20))];
    }
  }
  if (kind === 'outlines') result = chapters.map((id,i) => { const day = start+i+1; const last = day===count; return { id, day, title: last ? '潮门重开' : '核验第 ' + day + ' 份港务记录', povId: lead.id, placeId: place.id, referenceIds: entries.map(e=>e.id), segmentId: segments[Math.floor((day-1)/20)]?.id ?? '', threadIds: day===1 || last ? [thread.id] : [], beat: last ? '补齐印章并放行；失联船安全返港。' : '复核签章遇阻，许灯换一个证据来源，章尾锁定下一份记录。', actions: [{ actorId: lead.id, action: last ? '打开潮门' : '核验证据', cause: '闭港前必须确认返港手续' }], writingBrief: '跟随许灯在潮门港核查记录，写清阻力、行动和章尾结果。', mustDeliver: last ? '失联船返港' : '确认一个可复查的证据', hold: last ? '不解释航标员下一站' : '不揭晓第二枚印章去向' }; });
  if (mode?.startsWith('scoped-repair') && kind === 'segments' && volumeFinal !== undefined) {
    if (chapters.length !== 20 || allChapters || timeline || segments || (start > 0 && !previousExitState) || !threads) return new Response(null, { status: 400 });
    if (start === 0) Object.assign(result[0], { arc: undefined, readerExpectation: undefined, openNow: '原始签章仍在', holdNow: null, setupIds: threads[0]?.id });
    if (start === 20 && (mode === 'scoped-repair-twice' || !errors?.some(e => e.includes('第 2 段') && e.includes('beats.midpoint')))) result[0].beats.midpoint = 'outside-this-segment';
    if (start === 40) result[0].arc[0].intensity = '12.2';
  }
  if (mode === 'scoped-repair' && kind === 'outlines' && start === 0) {
    result[0].threadIds = null;
    if (!errors?.some(e => e.includes('第 2 章 referenceIds[0]') && e.includes('missing-reference') && e.includes('port'))) result[1].referenceIds = 'missing-reference';
    else result[1].referenceIds = 'port';
  }
  // HTTP 429 仍走原场景；其校验场景先造坏数据，并以真实请求 errors 决定是否修好。
  if (kind === 'timeline' && (mode === '429-validation' || mode === '429-validation-twice')
    && (mode === '429-validation-twice' || !errors?.some(error => error.includes('events.day')))) result.events[0].day = 0;
  return Response.json({ choices: [{ message: { content: JSON.stringify({ result }) } }] });
}

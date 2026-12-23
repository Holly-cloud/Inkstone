import { setTimeout } from 'node:timers/promises';

let abstractCalls = 0;
let settingsCalls = 0;
let failOnce = false;
let hangUsed = false;
let callCount = 0;

const json = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] });

function collect(input, key) {
  const list = Array.isArray(input[key]) ? input[key] : [];
  return list;
}

function sortNotes(notes) {
  return [...notes].sort((a, b) => Number(a.chapter || 0) - Number(b.chapter || 0) || Number(a.part || 1) - Number(b.part || 1));
}

function mergedFrom(input) {
  const notes = input.notes ? sortNotes(input.notes) : [];
  const partials = Array.isArray(input.partials) ? input.partials : [];
  const allSegments = [...partials.flatMap(p => p.segments ?? []), ...(notes.length ? [] : [])];
  const allRhythm = [...partials.flatMap(p => p.rhythm ?? [])];
  const allChains = [...partials.flatMap(p => p.payoffChains ?? [])];
  const allRoles = [...partials.flatMap(p => p.roleSlots ?? [])];
  const allArcs = [...partials.flatMap(p => p.relationArcs ?? [])];
  const allGaps = [...partials.flatMap(p => p.knowledgeGaps ?? [])];
  const names = [...new Set(partials.flatMap(p => p.exclusiveNames ?? []))];
  if (notes.length) {
    const chapters = [...new Set(notes.map(n => Number(n.chapter) || 1))].sort((a, b) => a - b);
    const first = chapters[0] ?? 1, last = chapters.at(-1) ?? first;
    const mid = chapters[Math.floor((chapters.length - 1) / 2)] ?? first;
    const segments = [{ id: 'seg-' + first + '-' + mid, sourceRange: [first, mid], role: '开端与推进', function: '主要人物在限制下确认目标并验证自身能力', turn: '关键发现改变了行动方向', exitState: '旧问题解决，新的压力出现' }];
    if (last > mid) segments.push({ id: 'seg-' + (mid + 1) + '-' + last, sourceRange: [mid + 1, last], role: '高潮与收束', function: '主要人物在公开压力下承担代价并完成逆转', turn: '对手让步但更高层压力浮现', exitState: '主线阶段收束，留下后续问题' });
    const rhythm = notes.map((note, index) => ({ index: Number(note.chapter) || index + 1, intensity: Math.max(1, Math.min(10, Number(note.intensity) || 5)), tension: '推进', emotion: (Array.isArray(note.emotions) && note.emotions[0]) || '紧', hookIn: String(note.hookIn || '悬念式开场').slice(0, 60), hookOut: String(note.hookOut || '反转钩子').slice(0, 60), pressure: '压力逐步升高', payoff: Array.isArray(note.payoffTypes) ? String(note.payoffTypes[0] || '') : '' }));
    const payoffChains = [{ id: 'payoff-1', type: '能力验证', setup: '主角被低估并被当众质疑', pressure: '公开场合规则限制且对手连续施压', payoff: '主角在不可抵赖的验证场合证明能力', upgrade: '胜利换来更高层级的关注与风险', interval: '两到三章', expectation: '读者期待公开验证后的权力关系逆转', effect: '扬眉吐气并引出更大舞台' }, { id: 'payoff-2', type: '身份揭晓', setup: '关键人物的旧关系被刻意隐去', pressure: '知情者保持沉默并误导', payoff: '关键场合旧关系被证据揭开', upgrade: '新身份带来资源也带来新敌人', interval: '五章左右', expectation: '读者等待揭晓时刻', effect: '关系格局重排' }];
    return { segments, rhythm, payoffChains, roleSlots: baseRoles(), relationArcs: baseArcs(), knowledgeGaps: baseGaps(), exclusiveNames: ['林阿九', '青岚宗'], openItems: [], summary: '逐层合并完成' };
  }
  return { segments: allSegments.length ? allSegments : [{ id: 'seg-all', sourceRange: [1, 10], role: '推进', function: '主要人物在压力下成长', turn: '关键发现改变方向', exitState: '阶段收束' }], rhythm: allRhythm, payoffChains: allChains.length ? allChains : baseChains(), roleSlots: allRoles.length ? allRoles : baseRoles(), relationArcs: allArcs.length ? allArcs : baseArcs(), knowledgeGaps: allGaps.length ? allGaps : baseGaps(), exclusiveNames: names.length ? names : ['林阿九', '青岚宗'], openItems: [], summary: '合并上一层结果' };
}
function baseChains() {
  return [{ id: 'payoff-1', type: '能力验证', setup: '主角被低估并被当众质疑', pressure: '公开场合规则限制且对手连续施压', payoff: '主角在不可抵赖的验证场合证明能力', upgrade: '胜利换来更高层级的关注与风险', interval: '两到三章', expectation: '读者期待公开验证后的关系逆转', effect: '扬眉吐气并引出更大舞台' }];
}
function baseRoles() {
  return [{ id: 'role-1', function: '长期被低估、靠硬本事破局的主角功能位', motivation: '证明能力并护住重要的人', obstacle: '规则束缚与资源不足', arc: '从隐忍守规到主动承担代价', voice: { sentenceLength: '短句为主', directness: '直接', emotionality: '克制' }, relations: [{ to: 'role-2', tension: '互相试探' }] },
    { id: 'role-2', function: '掌握资源、不断施压的对手功能位', motivation: '维持既有秩序与自身利益', obstacle: '低估了主角的成长速度', arc: '从强势压制到被迫让步', voice: { sentenceLength: '中长句', directness: '绕弯', emotionality: '外放' }, relations: [{ to: 'role-1', tension: '对立' }] }];
}
function baseArcs() { return [{ id: 'rel-1', from: 'role-1', to: 'role-2', tension: '公开对立，私下互相试探' }]; }
function baseGaps() { return [{ id: 'gap-1', whoKnowsSlot: '对手功能位知情，主角不知情', readerAdvantage: '读者比主角先知道真实身份', revealAt: '中段公开验证后', holdUntil: '高潮前不揭晓' }]; }

export async function migrationTransport(_endpoint, { body, signal }) {
  signal?.throwIfAborted?.();
  const input = JSON.parse(JSON.parse(body).messages[1].content);
  const mode = process.env.ZHIJIAN_MIGRATION_STUB || '';
  const tokens = new Set(mode.split(',').map(item => item.trim()).filter(Boolean));
  const task = typeof input === 'object' && Array.isArray(input.chapters) && input.chapters.every(c => c && typeof c.text === 'string') ? 'migration-extract'
    : Array.isArray(input.requestedFields) ? 'migration-settings'
      : input.settings ? 'migration-map'
        : input.body ? 'migration-review'
          : input.analysis && input.avoidNames ? 'migration-abstract'
            : 'migration-merge';
  callCount += 1;
  // hang-second：第 2 次调用挂起直到被中止，让“分析中暂停”落在确定的批次上。
  if (((tokens.has('hang-once') && !hangUsed) || (tokens.has('hang-second') && callCount === 2 && !hangUsed))) {
    hangUsed = true;
    await new Promise((_, reject) => {
      const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
  const delay = tokens.has('slow') ? 600 : tokens.has('settings-slow') && task === 'migration-settings' ? 1500 : tokens.has('map-slow') && task === 'migration-map' ? 1500 : 10;
  await setTimeout(delay, undefined, { signal });
  if (tokens.has('429')) return new Response(null, { status: 429 });
  if (tokens.has('fail-once') && !failOnce) { failOnce = true; return new Response(null, { status: 500 }); }
  if (task === 'migration-extract') {
    const notes = input.chapters.map((entry) => ({
      chapter: entry.chapter, part: entry.part || 1, of: entry.of || 1,
      function: '主要人物推进目标并遇到新的阻碍', conflict: '外部阻力与内部顾虑互相牵制', turn: '一条关键线索改变行动方向',
      hookIn: '悬念式开场', hookOut: entry.chapter % 2 ? '反转钩子' : '承诺钩子', intensity: 4 + (Number(entry.chapter) % 4),
      emotions: ['紧', '燃'], payoffTypes: ['能力验证', '身份揭晓'], characters: ['主角临时标签', '对手临时标签'],
      threads: [{ type: 'setup', label: '一件未被解释的旧物' }], exitState: '局面暂时稳定，新的压力出现',
    }));
    return json({ notes });
  }
  if (task === 'migration-merge') return json({ result: mergedFrom(input) });
  if (task === 'migration-abstract') {
    abstractCalls += 1;
    const merged = input.analysis ?? {};
    const rhythm = Array.isArray(merged.rhythm) && merged.rhythm.length ? merged.rhythm : [{ index: 1, intensity: 5, tension: '推进', emotion: '紧', hookIn: '悬念开场', hookOut: '反转钩子', pressure: '压力上升', payoff: '能力验证' }];
    const profile = {
      structure: { segments: merged.segments?.length ? merged.segments : [{ id: 'seg-1', sourceRange: [1, rhythm.length], role: '推进', function: '主角在压力下验证能力', turn: '关键发现改变方向', exitState: '阶段收束' }], beats: [] },
      rhythm: { chapters: rhythm.map((row) => ({ index: row.index ?? 1, intensity: row.intensity ?? 5, tension: row.tension || '推进', emotion: row.emotion || '紧', hookIn: row.hookIn || '悬念', hookOut: row.hookOut || '反转', pressure: row.pressure || '压力', payoff: row.payoff || '' })), hookTypes: ['悬念式开场', '反转钩子'] },
      payoffChains: merged.payoffChains?.length ? merged.payoffChains : baseChains(),
      roleSlots: merged.roleSlots?.length ? merged.roleSlots : baseRoles(),
      relationArcs: merged.relationArcs?.length ? merged.relationArcs : baseArcs(),
      knowledge: { gaps: merged.knowledgeGaps?.length ? merged.knowledgeGaps : baseGaps() },
    };
    if (tokens.has('leak-abstract-once') && abstractCalls === 1) {
      const forbidden = Array.isArray(input.avoidNames) && input.avoidNames[0] ? input.avoidNames[0] : '林阿九';
      profile.roleSlots = [...profile.roleSlots, { id: 'role-leak', function: '疑似保留原名 ' + forbidden, motivation: '测试', obstacle: '测试', arc: '测试', voice: { sentenceLength: '', directness: '', emotionality: '' }, relations: [] }];
    }
    return json({ profile });
  }
  if (task === 'migration-settings') {
    settingsCalls += 1;
    const existing = input.existing && typeof input.existing === 'object' ? input.existing : {};
    const requested = Array.isArray(input.requestedFields) && input.requestedFields.length ? input.requestedFields : ['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters'];
    const all = {
      newGenre: '契约奇幻悬疑',
      premise: '记忆会流失的修复师沈砚在契约城靠公开校验复原被篡改的旧约：总署以封档权压住师父留下的残缺契约，他每复原一条就要失去一段私人记忆；中段他借行会听证会逼出篡改者亲手验印，代价是失去关于师妹的最后记忆；结局旧案翻案、行会独立，但更高层追查他，他带着空白记忆继续查新案。',
      worldDirection: '契约城的力量来自可验证的契约记录：每次动用契约都要支付一段可追溯的记忆，记录被篡改则力量反噬；校验仪式必须在公开场合由双方亲手验印，因此权力斗争围绕档案与见证人展开。',
      protagonist: '开局是修复行会的年轻抄录员沈砚，因师父失踪被当成不合格的抄录员，最想查清师父留下的残缺契约；他记性极好却因每次校验失去记忆，最初被总署限时审查。',
      characters: '沈砚（主角功能位）：抄录员，想查清师父旧案，阻碍是记忆流失与总署封档，从谨慎抄录到主动公开对抗。陆衡（对手功能位）：总署审查官，想保住秩序与职位，阻碍是记录被当众复原，从强硬审查到被迫承认。',
    };
    if (tokens.has('settings-invalid-once') && settingsCalls === 1) return json({ settings: { premise: all.premise } });
    if (tokens.has('settings-overlong-once') && settingsCalls === 1) return json({ settings: { ...all, premise: '长'.repeat(2500) } });
    const authorGenre = String(input.authorBasis?.newGenre ?? input.settings?.newGenre ?? '').trim();
    const authorIdea = String(input.authorBasis?.idea ?? input.settings?.idea ?? '').trim();
    const stamp = authorGenre || authorIdea ? '（依据：' + [authorGenre, authorIdea.slice(0, 16)].filter(Boolean).join('｜') + '）' : '';
    const settings = {};
    for (const key of requested) {
      if (!Object.hasOwn(all, key) || Object.hasOwn(existing, key)) continue;
      settings[key] = ['premise', 'worldDirection', 'protagonist', 'characters'].includes(key) ? all[key] + stamp : all[key];
    }
    return json({ settings });
  }
  if (task === 'migration-map') {
    return json({ reconstruction: {
      worldRules: ['力量来自可验证的契约，每次动用都要支付可追溯的代价'],
      conflict: '新世界里主角所在的修复行会，必须揭露总署篡改契约记录以掩盖旧案。',
      solutions: '主角用公开校验仪式逐条复原记录，并让对手亲手确认结果。',
      costs: '每复原一条记录，主角就失去一段与之绑定的个人记忆。',
      consequences: '旧案翻案后行会独立，但总署更高层开始追查主角。',
      characters: [
        { slotId: 'role-1', name: '沈砚', motivation: '查清师父留下的残缺契约', obstacle: '记忆不断流失', arc: '从谨慎抄录到主动公开对抗' },
        { slotId: 'role-2', name: '陆衡', motivation: '保住总署的秩序与职位', obstacle: '记录被当众复原', arc: '从强硬审查到被迫承认' },
      ],
      payoffDesign: [
        { chainId: 'payoff-1', setup: '沈砚被当成不合格的抄录员', pressure: '校验仪式限时且陆衡不断打断', payoff: '沈砚当众复原契约链证明能力', upgrade: '获得查阅禁档的资格与更大风险' },
        { chainId: 'payoff-2', setup: '师父留下半句警告', pressure: '契约自动遮蔽关键名字', payoff: '公开校验时名字显现', upgrade: '旧案牵出更高层' },
      ],
      notes: '参考原书节奏与爽点链功能，重设冲突成因与代价。',
    } });
  }
  if (task === 'migration-review') return json({ text: '1. 本章在公开校验处兑现了压力，逆转有代价。\n2. 章尾留下未解问题，建议后续核对兑现间隔。' });
  return new Response(null, { status: 400 });
}

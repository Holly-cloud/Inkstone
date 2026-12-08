// 模型调用抽象：provider 接口 + 注册表。首版只有假实现；真模型只留接口占位，不读任何本机配置或凭据。
//
// 接口约定：
//   provider.id            字符串，注册表键
//   provider.name          界面显示名
//   provider.available     是否可用
//   provider.generateRevision(input) -> Promise<RevisionOutput>
//
// RevisionOutput：
//   changes[]        { paraId, kind, before, after, reason }  每处改动的理由必须指向具体约束
//   impact           { primary[], collateral[], summary }      影响面声明
//   cannotSatisfy    无法满足时的说明（没有改动时必填）
//   needsWiderScope  需要超出连带上限的范围时为 true，并给出说明
import { splitSentences, truncate } from './text.mjs';
import { TYPE_LABELS } from './annotation.mjs';
import { paraLabel } from './ids.mjs';

export const PROVIDER_INTERFACE_VERSION = 1;

/** 真模型占位：只有接口，不实现网络调用，不读取本机任何配置或凭据。 */
export class NotWiredProvider {
  constructor() {
    this.id = 'openai-compatible';
    this.name = 'OpenAI 兼容接口（未接线）';
    this.available = false;
    this.note = '首版只留接口：没有网络调用，不读取任何本机模型配置或凭据。之后接真模型时在这里实现 generateRevision。';
  }

  async generateRevision() {
    throw new Error('首版未接真模型：openai-compatible 只有接口占位。请在「设置」里切回「假实现」。');
  }
}

export class FakeRevisionProvider {
  constructor() {
    this.id = 'fake';
    this.name = '假实现（首版）';
    this.available = true;
    this.note = '按批注类型生成确定性的改写，用来跑通整条链路；不联网、不读配置。';
  }

  async generateRevision(input) {
    return buildFakeRevision(input);
  }
}

export const PROVIDERS = {
  fake: new FakeRevisionProvider(),
  'openai-compatible': new NotWiredProvider()
};

/** 注册一个 provider。纸间侧装配审阅模块时用它挂上真实线路；引擎与假实现都不感知。 */
export function registerProvider(id, provider) {
  if (typeof id !== 'string' || !id || !provider || typeof provider.generateRevision !== 'function') {
    throw new TypeError('provider 注册参数无效。');
  }
  PROVIDERS[id] = provider;
  return provider;
}

export function hasProvider(id) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, id);
}

export function getProvider(id) {
  return hasProvider(id) ? PROVIDERS[id] : PROVIDERS.fake;
}

export function listProviders() {
  return Object.values(PROVIDERS).map((p) => ({ id: p.id, name: p.name, available: p.available, note: p.note }));
}

// ───────────────────────── 假实现 ─────────────────────────

const EMOTION_MAP = [
  ['害怕', '手指发凉，呼吸不自觉放轻'],
  ['恐惧', '后颈一阵发紧'],
  ['愤怒', '指节攥得发白'],
  ['生气', '把手里的东西捏变了形'],
  ['难过', '喉咙像被什么堵住'],
  ['悲伤', '眼眶发热'],
  ['紧张', '手心沁出一层薄汗'],
  ['焦虑', '反复摩挲着衣角'],
  ['开心', '嘴角压不住地往上翘'],
  ['高兴', '脚步轻了半拍'],
  ['惊讶', '动作停在半空'],
  ['震惊', '愣了足足两秒'],
  ['失望', '肩膀一点点垮下去'],
  ['绝望', '手从门把上滑了下来'],
  ['委屈', '把下唇咬得发白'],
  ['兴奋', '呼吸快了一拍']
];
const INTENSIFIERS = '非常|十分|极其|特别|格外|无比';
const EMOTION_RE = new RegExp(
  `(?:心里|心中|内心)?(?:(?:${INTENSIFIERS}))?(?:${EMOTION_MAP.map(([k]) => k).join('|')})`
);

const STYLE_MAP = [
  ['空气仿佛凝固', '没有人说话'],
  ['心中五味杂陈', '说不清是什么滋味'],
  ['仿佛在诉说着', '像在说'],
  ['显得格外', '很'],
  ['不由自主', ''],
  ['忍不住', ''],
  ['不禁', ''],
  ['仿佛', ''],
  ['似乎', ''],
  ['忽然', ''],
  ['突然', ''],
  ['顿时', '立刻'],
  ['好像', '像是'],
  ['非常', ''],
  ['十分', ''],
  ['极其', '']
];

const NUMBER_UNIT = '[零一二三四五六七八九十百千万两\\d]+(?:天|年|月|日|岁|里|米|步|个|次|小时|分钟)';

function cite(input) {
  const ann = input.annotation;
  const label = TYPE_LABELS[ann.type] ?? ann.type;
  return `批注 ${ann.id}（${label}）${ann.note ? `说明「${ann.note}」` : '未填说明'}；`;
}

function sentencesOf(text) {
  return splitSentences(text);
}

function replaceSentence(text, index, newSentence) {
  const sents = sentencesOf(text);
  const target = sents[index];
  if (!target) return text;
  return text.slice(0, target.start) + newSentence + text.slice(target.end);
}

function insertBeforeFinalPunct(sentence, clause) {
  const m = sentence.match(/[。！？!?…”」』）)]*$/);
  const tail = m ? m[0] : '';
  return sentence.slice(0, sentence.length - tail.length) + clause + tail;
}

function stripTrailingPunct(s) {
  return String(s ?? '').replace(/[。！？!?…”」』）)]+$/, '');
}

function appendSentence(text, sentence) {
  const base = text.replace(/\s*$/, '');
  const needsPunct = !/[。！？!?…”」』）)]$/.test(base);
  return base + (needsPunct ? '。' : '') + sentence;
}

function pickSentence(text, { focusText, prefer = 'first' } = {}) {
  const sents = sentencesOf(text);
  if (!sents.length) return null;
  if (focusText) {
    const i = sents.findIndex((s) => s.text.includes(focusText) || focusText.includes(s.text.trim()));
    if (i >= 0) return { index: i, ...sents[i] };
  }
  if (prefer === 'last') return { index: sents.length - 1, ...sents[sents.length - 1] };
  if (prefer === 'longest') {
    let best = 0;
    sents.forEach((s, i) => {
      if (s.text.length > sents[best].text.length) best = i;
    });
    return { index: best, ...sents[best] };
  }
  return { index: 0, ...sents[0] };
}

function describeTarget(input, para, target) {
  const focus = input.annotation.focus?.text;
  if (focus) return `焦点句「${truncate(focus, 18)}」`;
  if (target) return `第 ${target.index + 1} 句「${truncate(target.text, 18)}」`;
  return `${paraLabel(para.id)} 本段`;
}

function extractKeyTerm(text) {
  const clauses = String(text ?? '')
    .split(/[，。！？；：、,!?;:\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const clause of clauses) {
    const stripped = clause.replace(/^(直到|因为|所以|但是|然后|后来|当|在|把|被|而|就|也|还|又|的|了)+/, '');
    if (stripped.length >= 3 && stripped.length <= 12) return stripped;
  }
  const first = clauses[0] ?? '';
  if (first.length > 12) return first.slice(0, 12);
  return first.length >= 2 ? first : null;
}

function pickBridge(tail) {
  if (/[走跑离转]/.test(tail)) return '脚步声还没散尽，';
  if (/[说问答喊唤]/.test(tail)) return '话音落下之后，';
  if (/[门窗]/.test(tail)) return '门在身后合上，';
  if (/[雨雪风雾]/.test(tail)) return '等这一阵过去，';
  return '过了片刻，';
}

function emptyImpact() {
  return { primary: [], collateral: [], summary: '无改动' };
}

function blocked(input, explanation) {
  return { changes: [], needsWiderScope: false, cannotSatisfy: explanation, impact: emptyImpact() };
}

// ── 各类型的改写策略 ──

function strategyEmotion(input, para) {
  const ann = input.annotation;
  const target = pickSentence(para.text, { focusText: ann.focus?.text, prefer: 'last' });
  const sentence = target ? target.text : para.text;
  const desc = describeTarget(input, para, target);
  const m = EMOTION_RE.exec(sentence);
  if (m) {
    const hit = EMOTION_MAP.find(([k]) => m[0].includes(k));
    const replacement = hit[1];
    const newSentence = sentence.replace(m[0], replacement);
    const after = target ? replaceSentence(para.text, target.index, newSentence) : newSentence;
    return {
      after,
      reason: `${cite(input)}把${desc}里的情绪词「${m[0]}」换成可观察的身体反应「${replacement}」；约束：情绪由动作和身体反应承担，不靠形容词直接声明。`
    };
  }
  const clause = '，手指不自觉地收紧了一下';
  const newSentence = insertBeforeFinalPunct(sentence, clause);
  const after = target ? replaceSentence(para.text, target.index, newSentence) : para.text + clause;
  return {
    after,
    reason: `${cite(input)}在${desc}句末补一个可观察的身体反应「${clause.replace(/^，/, '')}」；约束：情绪由动作和身体反应承担，不靠形容词直接声明。`
  };
}

function strategyTransition(input, para) {
  const prev = input.context.before[input.context.before.length - 1] ?? null;
  const prevTail = prev ? stripTrailingPunct(sentencesOf(prev.text).at(-1)?.text ?? prev.text) : '';
  const bridge = pickBridge(prevTail);
  const after = bridge + para.text;
  const reason = `${cite(input)}在 ${paraLabel(para.id)} 段首补一句过渡「${bridge}」${prev ? `，承接上一段 ${paraLabel(prev.id)} 结尾「${truncate(prevTail, 14)}」` : '（前面没有更早的段落，用时间标记起头）'}；约束：场景切换必须交代时间或空间落点，不能直接跳切。`;

  let collateral = null;
  const next = input.context.after[0] ?? null;
  if (next) {
    const finalized = new Set(input.finalizedBoundary.finalizedParaIds);
    if (finalized.has(next.id)) {
      return {
        after,
        reason: reason + `下一段 ${paraLabel(next.id)} 已定稿，未做连带修改。`
      };
    }
    const connector = '紧接着，';
    const nextFirst = sentencesOf(next.text)[0]?.text ?? next.text;
    collateral = {
      paraId: next.id,
      kind: 'collateral',
      before: next.text,
      after: connector + next.text,
      reason: `${cite(input)}连带：下一段 ${paraLabel(next.id)} 与本段之间缺承接，在其首句「${truncate(nextFirst, 16)}」前补「${connector}」；约束：连带只补衔接词，不改下一段的事件。`
    };
  }
  return { after, reason, collateral };
}

function strategyCharacter(input, para) {
  const ann = input.annotation;
  const name = ann.characterId;
  const sents = sentencesOf(para.text);
  let idx = sents.findIndex((s) => s.text.includes(name));
  if (idx < 0) idx = 0;
  const sentence = sents[idx].text;
  const hasDialogue = /[「“"].+[」”"]/.test(sentence);
  const clause = hasDialogue ? '，没有立刻接话' : '，动作比话更先到';
  const newSentence = insertBeforeFinalPunct(sentence, clause);
  const after = replaceSentence(para.text, idx, newSentence);
  const cards = input.characterCards?.length ? '按角色状态卡' : '按批注说明';
  return {
    after,
    reason: `${cite(input)}角色「${name}」在第 ${idx + 1} 句「${truncate(sentence, 18)}」里的反应与其人设不符，补「${clause.replace(/^，/, '')}」把反应压回人设允许的范围；约束：角色行为${cards}执行，不能为剧情方便改性格。`
  };
}

function strategyContinuity(input, para) {
  const ref = input.referencedExcerpt;
  if (!ref || !ref.text) {
    return { blocked: '被引用的前文章节段落已不存在，无法核对原文；请重新指定引用。' };
  }
  const keyTerm = extractKeyTerm(ref.text);
  if (!keyTerm) {
    return { blocked: '被引用段落里没有可回扣的短语，假实现给不出改写；请换一个引用段落。' };
  }
  const addition = `这让她想起${keyTerm}的事。`;
  const after = appendSentence(para.text, addition);
  return {
    after,
    reason: `${cite(input)}与 ${ref.chapterTitle} ${paraLabel(ref.paraId)} 原文「${truncate(ref.text, 20)}」对不上；在 ${paraLabel(para.id)} 末尾补一句「${addition}」回扣前文原话；约束：两处说法必须与被引用段落原文一致。`
  };
}

function strategyLogic(input, para) {
  const ann = input.annotation;
  const target = pickSentence(para.text, { focusText: ann.focus?.text, prefer: 'last' });
  const sentence = target.text;
  const newSentence = sentence.includes('，') ? sentence.replace('，', '，于是') : '于是，' + sentence;
  const after = replaceSentence(para.text, target.index, newSentence);
  return {
    after,
    reason: `${cite(input)}在第 ${target.index + 1} 句「${truncate(sentence, 18)}」补上因果连接「于是」，把前一句的动作写成这一句结果的因；约束：章节内部的因果链必须显式可读，不能让读者自己补。`
  };
}

function strategyPace(input, para) {
  const sents = sentencesOf(para.text);
  if (input.target.length === 1 && sents.length >= 8) {
    return { wider: `节奏问题跨到 ${paraLabel(para.id)} 之后的两段，超出连带上限（前后各 1 段）；请重新框选更大的段落范围。` };
  }
  let best = 0;
  sents.forEach((s, i) => {
    if (s.text.length > sents[best].text.length) best = i;
  });
  const sentence = sents[best].text;
  const commas = [...sentence.matchAll(/，/g)].map((m) => m.index);
  if (commas.length) {
    const mid = commas[Math.floor((commas.length - 1) / 2)];
    const newSentence = sentence.slice(0, mid) + '。' + sentence.slice(mid + 1);
    const after = replaceSentence(para.text, best, newSentence);
    return {
      after,
      reason: `${cite(input)}把最长句「${truncate(sentence, 18)}」（${sentence.length} 字）在第 ${mid} 字处的逗号断开，拆成两句；约束：节奏靠句长与停顿控制，不靠加形容词。`
    };
  }
  const stripped = sentence.replace(/突然|忽然|不禁|忍不住/g, '');
  if (stripped === sentence) {
    return { blocked: '本段没有可拆分的逗号，也没有可删的填充词，假实现给不出不同改写；请补充说明。' };
  }
  const after = replaceSentence(para.text, best, stripped);
  return {
    after,
    reason: `${cite(input)}删掉最长句「${truncate(sentence, 18)}」里的填充词；约束：节奏靠句长与停顿控制，不靠加形容词。`
  };
}

function strategyStyle(input, para) {
  let after = para.text;
  const hits = [];
  for (const [from, to] of STYLE_MAP) {
    if (after.includes(from)) {
      hits.push(`「${from}」${to ? `→「${to}」` : '（删）'}`);
      after = after.split(from).join(to);
    }
  }
  after = after.replace(/，{2,}/g, '，').replace(/^[，、]/, '').trim();
  if (after !== para.text && after.length) {
    return {
      after,
      reason: `${cite(input)}按文风约束清理 ${paraLabel(para.id)}：${hits.join('、')}；约束：删掉模板化的情绪与程度词，不靠换同义词。`
    };
  }
  const sents = sentencesOf(para.text);
  if (sents.length >= 2) {
    const last = sents[sents.length - 1];
    const trimmed = para.text.slice(0, last.start).trimEnd();
    return {
      after: trimmed,
      reason: `${cite(input)}删掉末句「${truncate(last.text, 18)}」，让段落停在前一句的动作上；约束：文风问题靠删冗余解决，不靠换同义词。`
    };
  }
  return { blocked: '本段没有可删的 AI 味词，也没有可裁的末句，假实现给不出不同改写；请补充说明。' };
}

function strategyFact(input, para) {
  const setting = input.settingText;
  if (!setting) return { blocked: '缺少设定原文，无法核对；请在批注里写明是哪条设定。' };
  const settingNums = [...setting.matchAll(new RegExp(NUMBER_UNIT, 'g'))].map((m) => m[0]);
  const paraNums = [...para.text.matchAll(new RegExp(NUMBER_UNIT, 'g'))].map((m) => m[0]);
  if (settingNums.length && paraNums.length && settingNums[0] !== paraNums[0]) {
    const from = paraNums[0];
    const to = settingNums[0];
    const after = para.text.replace(from, to);
    return {
      after,
      reason: `${cite(input)}与设定「${truncate(setting, 20)}」冲突：把 ${paraLabel(para.id)} 里的「${from}」改成设定里的「${to}」；约束：正文必须与设定条目一致。`
    };
  }
  const key = extractKeyTerm(setting);
  if (!key) return { blocked: '设定原文里没有可对齐的短语；请把设定写得更具体。' };
  const clause = `，与「${key}」的规矩一致`;
  const sents = sentencesOf(para.text);
  const idx = sents.length - 1;
  const newSentence = insertBeforeFinalPunct(sents[idx].text, clause);
  const after = replaceSentence(para.text, idx, newSentence);
  return {
    after,
    reason: `${cite(input)}与设定「${truncate(setting, 20)}」冲突：在末句补「${clause.replace(/^，/, '')}」，把本段说法拉回设定；约束：正文必须与设定条目一致。`
  };
}

function strategyOther(input, para) {
  const styled = strategyStyle(input, para);
  if (styled.after && styled.after !== para.text) return styled;
  return strategyPace(input, para);
}

const STRATEGIES = {
  emotion: strategyEmotion,
  transition: strategyTransition,
  character: strategyCharacter,
  continuity: strategyContinuity,
  logic: strategyLogic,
  pace: strategyPace,
  style: strategyStyle,
  fact: strategyFact,
  other: strategyOther
};

function pickPrimary(input) {
  const focusParaId = input.annotation.focus?.paraId;
  const byFocus = input.target.find((p) => p.id === focusParaId);
  return byFocus ?? input.target[0];
}

function buildFakeRevision(input) {
  if (input.chapter.finalizedAt) {
    return blocked(input, '本章已定稿，按定稿边界不可改动；请先回滚到快照。');
  }
  const finalized = new Set(input.finalizedBoundary.finalizedParaIds);
  const locked = input.target.filter((p) => finalized.has(p.id));
  if (locked.length) {
    return blocked(input, `被批注段落 ${locked.map((p) => paraLabel(p.id)).join('、')} 已定稿，按定稿边界不可改动；请先把它转回草稿。`);
  }

  const primary = pickPrimary(input);
  const strategy = STRATEGIES[input.annotation.type] ?? strategyOther;
  const result = strategy(input, primary);

  if (result.wider) {
    return { changes: [], needsWiderScope: true, cannotSatisfy: result.wider, impact: emptyImpact() };
  }
  if (result.blocked) return blocked(input, result.blocked);
  if (!result.after || result.after === primary.text) {
    return blocked(input, '假实现未能在该段找到可改写的成分，给不出与原文不同的修订；请补充说明或换一个更具体的批注类型。');
  }

  const changes = [
    { paraId: primary.id, kind: 'primary', before: primary.text, after: result.after, reason: result.reason }
  ];
  if (result.collateral) changes.push(result.collateral);

  const primaryIds = changes.filter((c) => c.kind === 'primary').map((c) => c.paraId);
  const collateralIds = changes.filter((c) => c.kind === 'collateral').map((c) => c.paraId);
  const summary = `主改 ${primaryIds.length} 段（${primaryIds.map(paraLabel).join('、')}）`
    + (collateralIds.length
      ? `；连带 ${collateralIds.length} 段（${collateralIds.map(paraLabel).join('、')}），需单独接受`
      : '；无连带');

  return {
    changes,
    needsWiderScope: false,
    cannotSatisfy: null,
    impact: { primary: primaryIds, collateral: collateralIds, summary }
  };
}

import { splitSentences } from '../../review/core/text.mjs';
import { compact, insideRanges, isStructural, maskQuoted, quotedRanges, stripQuoted, visibleChars } from './metrics.mjs';

// 三档语义：hard = 正文里永不合法，未处理不能采纳（因而不能通过审阅）；ack = 作者可能有意保留，
// 要写一句理由才可采纳；density = 密度型，只列出来，不挡路。分级照参考项目的
// blocking / review_required / advisory，但删掉「脚本退出码不清零不许提交」那层门禁。
const finding = (rule, level, paragraph, excerpt, message) => ({ rule, level, paragraph, excerpt: compact(excerpt), message });
const scan = (pattern, text) => {
  const re = new RegExp(pattern.source, 'gu');
  const matches = [];
  let match;
  while ((match = re.exec(text)) !== null) matches.push(match);
  return matches;
};

// ---- 工程词泄漏 ----
// tier1 是纸间自己的提示词词汇（章纲、简报、目标情绪、交接），模型漏进正文的概率比参考项目更高。
// tier2 是章节结构词，穿书、写作题材或角色真身是作者时合法，只提示。
const META_TIER1 = /细纲|章纲|简报|(?<!剧)情节点|卷纲|功能标签|目标情绪|字数目标|字数口径|章首钩子|章尾钩子|这章不能说破|本章禁止提前释放|排纲笔记|排纲底稿|节尾停在哪|结尾承接/;
const META_TIER2 = /第[一二三四五六七八九十百千万两0-9]+章|本章|这一章|上一章|下一章|上章|下章|前一章|后一章|前文|后文|伏笔|读者|任务描述|主角|男主|女主|反派/;
const CHAPTER_HEADING = /^第[零〇一二三四五六七八九十百千万两0-9]+[章节回](?:$|[\s_：:——-]+[^\n。；;]{0,28}$)/;
const PANEL = /【[^】\n]*】/g;

function detectMetaLeak(paragraphs) {
  const findings = [];
  for (const { index, text } of paragraphs) {
    if (CHAPTER_HEADING.test(text)) continue;
    let match = META_TIER1.exec(maskQuoted(text));
    let quoted = false;
    if (!match) { match = META_TIER1.exec(text); quoted = Boolean(match); }
    if (match) {
      findings.push(finding('meta-leak', quoted ? 'density' : 'hard', index, text.slice(Math.max(0, match.index - 6), match.index + 18),
        quoted ? '「' + match[0] + '」是写作流水线术语；角色在故事内真实讨论创作时，台词里可能合法。'
          : '正文出现写作术语「' + match[0] + '」，读者会当场出戏；改成角色当下可感知的表达。'));
      continue;
    }
    match = META_TIER2.exec(text.replace(PANEL, (segment) => ' '.repeat(segment.length)));
    if (match) findings.push(finding('meta-leak', 'density', index, text.slice(Math.max(0, match.index - 6), match.index + 18),
      '「' + match[0] + '」像章节结构词；穿书、写作题材或角色真身是作者时可能合法。'));
  }
  return findings;
}

// ---- 占位与拒绝语 ----
// hard 信号扫整行；soft 自指与拒绝语只扫引号外，角色台词里「我无法答应你」是正常对话。
const PLACEHOLDER = [
  { re: /作为(一个)?(AI|人工智能|大?语言模型|智能助手|聊天助手)(?:语言模型|大?模型|助手|机器人)?(?=[，,。、；;：:！!？?\s）)」』"】]|我|无法|不能|没法|$)/, label: 'AI 自指', soft: true },
  { re: /\uFFFD/, label: '乱码', soft: false },
  { re: /^(Sure|Certainly|Here'?s|As an AI|I (?:cannot|can't|am unable|apologize))/, label: '英文 AI 腔', soft: false },
  { re: /[（(](此处|以下|这里|下文|后续)?\s*(省略|略)(去|过)?[^）)]{0,10}[）)]/, label: '括号省略占位', soft: false },
  { re: /(未完待续|TODO|占位符|placeholder)/, label: '占位符', soft: false },
  { re: /我(无法|不能)(继续(写|创作|生成|下去)|生成(内容|文本|正文)?|创作|续写|完成(这个|本)?(章|篇|创作|请求))/, label: '生成拒绝语', soft: true },
];

function detectPlaceholder(paragraphs) {
  const findings = [];
  for (const { index, text } of paragraphs) {
    const outside = maskQuoted(text);
    for (const { re, label, soft } of PLACEHOLDER) {
      const match = re.exec(soft ? outside : text);
      if (!match) continue;
      findings.push(finding('placeholder-leak', 'hard', index, text.slice(Math.max(0, match.index - 4), match.index + 20),
        label + '：正文混入元信息、拒绝语或占位符，重写本段。'));
      break;
    }
  }
  return findings;
}

// ---- 复读 ----
// 短句、纯台词与弹幕复沓是体裁手法，只数引号外叙述。
const REPEAT_MIN_CHARS = 12;
const REPEAT_MIN_COUNT = 3;
const ADJACENT_MIN_CHARS = 8;

function detectVerbatimRepeat(paragraphs) {
  const findings = [];
  for (let i = 1; i < paragraphs.length; i += 1) {
    const current = paragraphs[i];
    if (current.text !== paragraphs[i - 1].text) continue;
    if (visibleChars(stripQuoted(current.text)) < ADJACENT_MIN_CHARS) continue;
    findings.push(finding('verbatim-repeat', 'hard', current.index, current.text, '紧邻两段一模一样，疑似模型打转；删掉重复的一段。'));
  }
  const counts = new Map();
  for (const { text } of paragraphs) {
    for (const { text: sentence } of splitSentences(stripQuoted(text))) {
      const trimmed = sentence.trim();
      if (visibleChars(trimmed) < REPEAT_MIN_CHARS) continue;
      counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
    }
  }
  const reported = new Set();
  for (const { index, text } of paragraphs) {
    for (const { text: sentence } of splitSentences(stripQuoted(text))) {
      const trimmed = sentence.trim();
      const count = counts.get(trimmed) ?? 0;
      if (count < REPEAT_MIN_COUNT || reported.has(trimmed)) continue;
      reported.add(trimmed);
      findings.push(finding('verbatim-repeat', 'hard', index, trimmed, '同一句出现 ' + count + ' 次，疑似模型打转；只保留一处。'));
    }
  }
  return findings;
}

// ---- 截断 ----
// 截断只能程序发现，模型不会自报。整章只判末段。
const END_SIGNOFF = /^[-—~～＜<【\[（(《\s]*(?:全文完|正文完|全书完|本卷完|完结|完|END|The\s+End)[-—~～＞>】\]）)》.。！!\s]*$/i;

function detectTruncated(paragraphs) {
  const body = paragraphs.filter(({ text }) => !END_SIGNOFF.test(text));
  if (!body.length) return [];
  const last = body[body.length - 1];
  if (/(?:[。！？!?…~”"』」）)】]|\.{3,})$/.test(last.text)) return [];
  return [finding('truncated', 'hard', last.index, last.text.slice(-24), '结尾没有收尾标点，疑似被截断；补完结尾或重写收尾。')];
}

// ---- 套话密度 ----
// 词表只收 banned-words 里标为高危的形态，不是通用词表；双门槛同时达标才报。
const CLICHE_PATTERNS = [
  /仿佛|犹如|宛若|如同/,
  /一丝|一抹|些许|几分|隐约/,
  /深吸一口气|缓缓|微微|轻轻|淡淡/,
  /眼中闪过|嘴角勾起|眸光微微一闪|指节泛白|目光锐利|眼神锐利/,
  /心中涌起一股|心头一震|心中一动|心下了然|心中暗道|心中一凛/,
  /不容置疑|不容置喙|不易察觉|显而易见|毫无疑问|不可否认/,
  /声音不大[，,]?却带着|语气平静无波|平静无波|声音平直|听不出情绪/,
  /不知何时|唾手可得|无声翻涌|沉默(?:在[^。！？!?\n]{0,16})?蔓延|难以言说/,
  /散发着一股|冰冷的光|格外刺眼|深邃而冰冷/,
];
const CLICHE_MIN_HITS = 8;
const CLICHE_PER_KILO = 12;

function detectCliche(paragraphs) {
  let hits = 0;
  let chars = 0;
  let first = null;
  const samples = [];
  for (const { index, text } of paragraphs) {
    if (isStructural(text)) continue;
    const narrative = stripQuoted(text);
    chars += visibleChars(narrative);
    for (const pattern of CLICHE_PATTERNS) {
      for (const match of scan(pattern, narrative)) {
        hits += 1;
        if (first === null) first = index;
        if (samples.length < 8 && !samples.includes(match[0])) samples.push(match[0]);
      }
    }
  }
  if (!chars || hits < CLICHE_MIN_HITS) return [];
  const perKilo = (hits / chars) * 1000;
  if (perKilo < CLICHE_PER_KILO) return [];
  return [finding('cliche-density-tic', 'density', first, samples.join(' '),
    '套话偏多：高危套词 ' + hits + ' 处（' + perKilo.toFixed(1) + '/千字）；删掉或改成直白情绪与角色利害判断。')];
}

// ---- 盖章式总结 ----
const ABSTRACT_SUMMARY_PATTERNS = [
  /这一刻[，,]?[^\n。！？!?]{0,24}(?:终于|才)(?:明白|意识到)/,
  /从这一刻开始/,
  /(?:命运|宿命)[^\n。！？!?]{0,28}(?:齿轮|棋局|獠牙|改写|推向|安排)/,
  /早已[^\n。！？!?]{0,8}(?:布好|安排好)[^\n。！？!?]{0,8}(?:棋局|局)/,
  /前所未有的(?:决意|清醒|勇气|力量|恐惧|平静|信念)/,
  /(?:反击|复仇|战争|较量|故事|命运)[^\n。！？!?]{0,12}才刚刚开始/,
  /(?:新的开始|全新的开始)/,
];
const ABSTRACT_SUMMARY_MIN_HITS = 3;
const ABSTRACT_SUMMARY_PER_KILO = 4;

function detectAbstractSummary(paragraphs) {
  let hits = 0;
  let chars = 0;
  let first = null;
  const samples = [];
  for (const { index, text } of paragraphs) {
    if (isStructural(text)) continue;
    const narrative = stripQuoted(text);
    chars += visibleChars(narrative);
    for (const pattern of ABSTRACT_SUMMARY_PATTERNS) {
      for (const match of scan(pattern, narrative)) {
        hits += 1;
        if (first === null) first = index;
        const sample = compact(match[0]);
        if (samples.length < 6 && !samples.includes(sample)) samples.push(sample);
      }
    }
  }
  if (!chars || hits < ABSTRACT_SUMMARY_MIN_HITS) return [];
  const perKilo = (hits / chars) * 1000;
  if (perKilo < ABSTRACT_SUMMARY_PER_KILO) return [];
  return [finding('abstract-summary-tic', 'density', first, samples.join(' | '),
    '作者盖章式总结 ' + hits + ' 处（' + perKilo.toFixed(1) + '/千字）；删掉总结，回到角色当下的处境与后果。')];
}

// ---- 章尾预告体 ----
// 只扫文末 600 字窗口，按行取整：正文中段的「没人知道」多为普通叙述，不误伤。
const TRAILER_WINDOW_CHARS = 600;
const TRAILER_SUMMARY_PATTERN = /这一(?:夜|天|刻|战|年|局|役)[，,]?[^。！？!?，,\n]{0,6}(?<!命中)(?<!是)注定[^。！？!?\n]{0,8}[。！]|就这样[，,][^。！？!?，,\n]{0,8}(?:一切|全部)[^。！？!?，,\n]{0,4}(?:结束了|落幕|收场)[。！]|这一切[，,]?[^。！？!?，,\n]{0,6}(?:都)?(?:说明|意味着|结束了)(?!的)(?:(?!什么)[^。！？!?\n]){0,6}[。！]|(?:新的篇章|新的旅程|崭新的篇章|新的人生)[^。！？!?\n]{0,6}(?:开始|拉开|展开)|命运[^。！？!?\n]{0,6}齿轮/;

function detectTrailerSummary(paragraphs) {
  const window = [];
  let accumulated = 0;
  for (let i = paragraphs.length - 1; i >= 0 && accumulated < TRAILER_WINDOW_CHARS; i -= 1) {
    if (isStructural(paragraphs[i].text)) continue;
    window.unshift(paragraphs[i]);
    accumulated += visibleChars(stripQuoted(paragraphs[i].text));
  }
  const findings = [];
  for (const { index, text } of window) {
    for (const match of scan(TRAILER_SUMMARY_PATTERN, maskQuoted(text))) {
      findings.push(finding('trailer-summary', 'ack', index, text.slice(match.index, match.index + match[0].length),
        '章尾总结体：把结尾设定写成了总结句；停在最后一个具体决定、动作、画面或台词上。'));
    }
  }
  return findings;
}

// ---- 音量反差腔 ----
const VOICE_CONTRAST_PATTERN = /声音(?:并)?不[大高响亮][^。！？!?\n]{0,16}[却但偏]/;

function detectVoiceContrast(paragraphs) {
  const findings = [];
  for (const { index, text } of paragraphs) {
    if (isStructural(text)) continue;
    for (const match of scan(VOICE_CONTRAST_PATTERN, maskQuoted(text))) {
      findings.push(finding('voice-contrast', 'ack', index, text.slice(match.index, match.index + match[0].length),
        '音量反差腔：「声音不大…却…」是模板句；删掉音量铺垫，直接写声音落进场子的效果。'));
    }
  }
  return findings;
}

// ---- 否定对比句 ----
// 「不是A，(而)是B」。排除表逐条照搬参考实现：是不是问句、是的/是啊承接语、
// 就是/也是/只是 等合成词、句尾反问助词。跨分隔符只认「，是」「，而是」——
// 「，他是」故意不认，因为误报代价高于漏报。
const MAX_NEGATIVE_SPAN = 80;
const MAX_POSITIVE_SPAN = 80;
const STOP_CHARS = new Set(['。', '！', '？', '!', '?', '\n']);
const SOFT_SEPARATORS = new Set(['，', ',', '、', '；', ';', '：', ':']);
const HARD_SEPARATORS = new Set(['。', '.', '！', '!', '？', '?']);
const COMPACT_EITHER_OR_PREV = new Set(['不', '就', '也']);
const TAG_PARTICLES = new Set(['吗', '吧', '嘛']);
const AFFIRMATION_TAG_PARTICLES = new Set(['的', '啊', '呀', '呢']);
const AFFIRMATION_TAG_BOUNDARY = new Set(['', '，', ',', '。', '.', '！', '!', '？', '?', '、', '；', ';', '：', ':', '\n', '\r', '\t', ' ']);

const startsWithAt = (text, index, needle) => text.slice(index, index + needle.length) === needle;
const isInlineSpace = (char) => char === ' ' || char === '\t' || char === '\r';

function skipGap(text, index) {
  let position = index;
  while (position < text.length && (isInlineSpace(text[position]) || text[position] === '\n')) position += 1;
  return position;
}

function isAffirmationTagAt(text, index) {
  if (text[index] !== '是') return false;
  if (!AFFIRMATION_TAG_PARTICLES.has(text[index + 1])) return false;
  return AFFIRMATION_TAG_BOUNDARY.has(text[index + 2] || '');
}

function findPositiveFlipEnd(candidate) {
  let index = 2;
  let scanned = 0;
  let crossedSeparator = false;
  while (index < candidate.length && scanned <= MAX_NEGATIVE_SPAN) {
    const char = candidate[index];
    if (startsWithAt(candidate, index, '而是')) return index + 2;
    if (SOFT_SEPARATORS.has(char)) {
      const next = skipGap(candidate, index + 1);
      if (startsWithAt(candidate, next, '而是')) return next + 2;
      if (candidate[next] === '是' && !TAG_PARTICLES.has(candidate[next + 1]) && !isAffirmationTagAt(candidate, next)) return next + 1;
      crossedSeparator = true;
    }
    if (HARD_SEPARATORS.has(char)) {
      const next = skipGap(candidate, index + 1);
      if (candidate[next] === '是' && !TAG_PARTICLES.has(candidate[next + 1]) && !isAffirmationTagAt(candidate, next)) return next + 1;
      if (char !== '.') break;
      crossedSeparator = true;
    }
    if (STOP_CHARS.has(char)) break;
    if (char === '是' && !COMPACT_EITHER_OR_PREV.has(candidate[index - 1]) && !crossedSeparator) return index + 1;
    index += 1;
    scanned += 1;
  }
  return -1;
}

function extractFinding(candidate, markerEnd) {
  let end = markerEnd;
  const limit = Math.min(candidate.length, markerEnd + MAX_POSITIVE_SPAN);
  while (end < limit) {
    if (STOP_CHARS.has(candidate[end])) break;
    end += 1;
  }
  return candidate.slice(0, end);
}

const trimTrailingNoise = (text) => text.replace(/[\s|）)】\]]+$/u, '');

// shortcut: 对比句按段扫描，跨段翻转（「不是A。」空行「是B」）不追；正文里几乎不出现，
// 需要时再改成整章偏移扫描。
function detectNotIs(paragraphs) {
  const findings = [];
  for (const { index, text } of paragraphs) {
    if (isStructural(text)) continue;
    const quoted = quotedRanges(text);
    let offset = 0;
    while (offset < text.length) {
      const start = text.indexOf('不是', offset);
      if (start === -1) break;
      if (insideRanges(start, quoted) || (start > 0 && text[start - 1] === '是')) { offset = start + 2; continue; }
      const candidate = text.slice(start);
      const markerEnd = findPositiveFlipEnd(candidate);
      if (markerEnd === -1) { offset = start + 2; continue; }
      const raw = trimTrailingNoise(extractFinding(candidate, markerEnd));
      if (raw.length >= 4) findings.push(finding('not-is-comparison', 'ack', index, raw, '「不是A，是B」是 AI 高频对比句；删掉否定铺垫，直接写后项。'));
      offset = start + Math.max(raw.length, 2);
    }
  }
  return findings;
}

// ---- 反序对比句 ----
// 「是A，不是B」。前字排除表是 30 个「X是」合成词：就是/也是/只是/还是/可是/但是…
const REVERSE_NOT_IS_PATTERN = /是([^。！？!?\n，,]{1,12})[，,]\s*(?:而)?不是([^。！？!?\n]{1,20})/;
const REVERSE_NOT_IS_PREV_EXCLUDE = new Set([...COMPACT_EITHER_OR_PREV, '还', '只', '可', '但', '于', '倒', '像', '若', '要', '正', '便', '总', '老', '更', '最', '算', '怕', '凡', '或', '即', '自', '竟', '原', '本', '仍', '许', '净', '光', '单', '尽']);

function detectReverseNotIs(paragraphs) {
  const findings = [];
  for (const { index, text } of paragraphs) {
    if (isStructural(text)) continue;
    const masked = maskQuoted(text);
    for (const match of scan(REVERSE_NOT_IS_PATTERN, masked)) {
      const start = match.index;
      if (REVERSE_NOT_IS_PREV_EXCLUDE.has(masked[start - 1])) continue;
      if (masked[start + 1] === '不') continue;
      if (isAffirmationTagAt(masked, start)) continue;
      if (/^[吗么吧]/.test(match[2])) continue;
      findings.push(finding('reverse-not-is', 'ack', index, text.slice(start, start + match[0].length),
        '「是A，不是B」与「不是A，是B」同族；删掉后置否定，直接写 A 的具体表现。'));
    }
  }
  return findings;
}

// ---- 给词加引号强调 ----
// 只数叙述层 1–4 字成对引号片段；台词、碑匾、拟声词、专名后缀一律排除。
const QUOTE_EMPHASIS_MIN_HITS = 8;
const QUOTE_EMPHASIS_MAX_VISIBLE = 4;
const QUOTE_EMPHASIS_SPEECH_VERB = /[说道问喊答念叫回吼骂写读唱笑叹应哼嗤啐呸嘀咕]|开口|摇头|点头|出声|冷笑|苦笑|轻声|低声|沉声/;
const QUOTE_EMPHASIS_PROPER_SUFFIX = /[氏府堂号铺庄坊印匾]$/;
const QUOTE_EMPHASIS_INSCRIPTION_BEFORE = /刻着|写着|印着|挂着|贴着/;
const QUOTE_EMPHASIS_ONOMATOPOEIA = /^(?:啪|噼啪|咔哒|咔嚓|咣当|砰|咚|哗啦|哗|哇|嗡|嘶|滴答|叮|叮咚|哐当|轰隆|呼啦|嘎吱)$/;

function detectQuoteEmphasis(paragraphs, scale) {
  let hits = 0;
  let first = null;
  const samples = [];
  for (const { index, text } of paragraphs) {
    if (isStructural(text)) continue;
    if (visibleChars(stripQuoted(text)) === 0) continue;
    const ranges = quotedRanges(text);
    for (const [start, end] of ranges) {
      if (text[start] === '【') continue;
      if (ranges.some(([s2, e2]) => s2 <= start && end <= e2 && (s2 !== start || e2 !== end))) continue;
      const inner = text.slice(start + 1, end - 1);
      const visible = visibleChars(inner);
      if (visible < 1 || visible > QUOTE_EMPHASIS_MAX_VISIBLE) continue;
      if (/[。！？!?…，,；;：:—]|\.{2,}/.test(inner)) continue;
      if (QUOTE_EMPHASIS_PROPER_SUFFIX.test(inner)) continue;
      if (QUOTE_EMPHASIS_ONOMATOPOEIA.test(inner)) continue;
      const before = text.slice(Math.max(0, start - 8), start);
      const after = text.slice(end, end + 6);
      if (QUOTE_EMPHASIS_INSCRIPTION_BEFORE.test(before)) continue;
      if (QUOTE_EMPHASIS_SPEECH_VERB.test(before) || QUOTE_EMPHASIS_SPEECH_VERB.test(after)) continue;
      if (/^(?:的|地)?一?[声下响]/.test(after)) continue;
      hits += 1;
      if (first === null) first = index;
      if (samples.length < 6 && !samples.includes(inner)) samples.push(inner);
    }
  }
  if (hits < Math.max(QUOTE_EMPHASIS_MIN_HITS, Math.round(4 * scale))) return [];
  return [finding('quote-emphasis-tic', 'density', first, samples.join(' '),
    '给词加引号强调 ' + hits + ' 处；只留反讽或转述必要的一两处，其余去掉引号直写。')];
}

export function detectAll(paragraphs, scale) {
  return [
    ...detectMetaLeak(paragraphs),
    ...detectPlaceholder(paragraphs),
    ...detectVerbatimRepeat(paragraphs),
    ...detectTruncated(paragraphs),
    ...detectCliche(paragraphs),
    ...detectAbstractSummary(paragraphs),
    ...detectTrailerSummary(paragraphs),
    ...detectVoiceContrast(paragraphs),
    ...detectNotIs(paragraphs),
    ...detectReverseNotIs(paragraphs),
    ...detectQuoteEmphasis(paragraphs, scale),
  ].sort((first, second) => first.paragraph - second.paragraph);
}

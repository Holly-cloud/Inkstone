// 新增条目的同组别名/同指核对：只在准备新建条目且本地命中候选时调用模型分辨；明确别名才自动合并，推断/不确定进待确认。
const STOP_BIGRAMS = new Set(['一个', '一件', '一座', '一名', '一位', '没有', '什么', '自己', '这个', '那个', '就是', '不是', '可以', '他们', '她们', '我们', '因为', '所以', '但是', '已经', '以及', '还有', '这里', '那里', '起来', '出来', '时候', '地方', '东西', '知道', '看着', '只见', '他的', '她的', '它的', '那个', '这片', '那片']);

export function normalizeEntityName(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}
function stripQualifier(name) {
  const re = /^(?:东南|东北|西南|西北|东|西|南|北|上|下|前|后|旧|老|新|大|小|古)(?:坡|湾|山|村|镇|城|港|岛|河|湖|岸|边|口|头|尾|侧)?/u;
  let out = String(name ?? '');
  for (let i = 0; i < 3; i++) {
    const next = out.replace(re, '');
    if (next === out || next.length < 2) break;
    out = next;
  }
  return out;
}
// 只在同类别内比较：人物只比人物；世界条目按标签分地点/组织，具体类别不同不比较，未标具体类别时可与同类世界条目比较。
export function entryCategory(group, entry) {
  if (group === 'people' || entry?.group === '人物') return 'people';
  const label = String(entry?.label ?? '');
  if (/地点|场所|建筑|地标|区域|城市|城镇|村庄|港口|岛|山|河|湖|路|街|塔|关卡|宫殿|遗址/u.test(label)) return 'place';
  if (/组织|机构|势力|门派|帮会|公司|社团|家族|商会|军队|王朝|教派|阵营|帮派/u.test(label)) return 'org';
  return 'world';
}
function sameCategory(a, b) {
  if (a === 'people' || b === 'people') return a === b;
  if (a === 'world' || b === 'world') return true;
  return a === b;
}
function entityFromEntry(entry) {
  return { name: String(entry?.name ?? '').trim(), label: String(entry?.label ?? '').trim(), description: String(entry?.description ?? '').trim(), aliases: Array.isArray(entry?.aliases) ? entry.aliases.map((item) => String(item).trim()).filter(Boolean) : [] };
}
function entityFromProposal(proposal) {
  const value = proposal?.value && typeof proposal.value === 'object' ? proposal.value : {};
  return {
    name: String(value.name ?? '').trim(),
    label: String(value.label ?? '').trim(),
    description: String(value.description ?? '').trim(),
    aliases: [],
    category: entryCategory(proposal?.group, value),
  };
}
export function nameMatchReasons(aNames, bNames) {
  const reasons = [];
  const listA = [...new Set(aNames.map(normalizeEntityName).filter(Boolean))];
  const listB = [...new Set(bNames.map(normalizeEntityName).filter(Boolean))];
  for (const a of listA) for (const b of listB) {
    if (a === b) { reasons.push('名称相同'); continue; }
    const short = a.length <= b.length ? a : b, long = a.length <= b.length ? b : a;
    if (short.length >= 2 && long.includes(short)) reasons.push('名称包含');
    const sa = stripQualifier(a), sb = stripQualifier(b);
    if (sa.length >= 2 && sa === sb && a !== b) reasons.push('去掉方位或修饰词后相同');
  }
  return [...new Set(reasons)];
}
function contentBigrams(text) {
  const cleaned = String(text ?? '').normalize('NFKC').replace(/[^\p{Script=Han}a-zA-Z0-9]/gu, '');
  const set = new Set();
  for (let i = 0; i < cleaned.length - 1; i++) {
    const gram = cleaned.slice(i, i + 2);
    if (!STOP_BIGRAMS.has(gram)) set.add(gram);
  }
  return set;
}
function descriptionOverlap(a, b) {
  const sa = contentBigrams(a), sb = contentBigrams(b);
  const smaller = Math.min(sa.size, sb.size);
  if (smaller < 4) return false;
  let shared = 0;
  for (const gram of sa) if (sb.has(gram)) shared += 1;
  return shared >= 4 && shared / smaller >= 0.35;
}
function pairReasons(a, b) {
  const reasons = nameMatchReasons([a.name, ...(a.aliases ?? [])], [b.name, ...(b.aliases ?? [])]);
  if (descriptionOverlap(a.description, b.description)) reasons.push('描述明显重合');
  return reasons;
}
function chapterBody(book, chapterId) {
  return String((book.chapters ?? []).find((chapter) => chapter.id === chapterId)?.body ?? '');
}
function chapterOrderLabel(book, chapterId) {
  const at = (book.chapters ?? []).findIndex((chapter) => chapter.id === chapterId);
  return at >= 0 ? '第 ' + (at + 1) + ' 章' : '';
}
export function contextAroundQuote(text, quote, span = 160) {
  const body = String(text ?? '');
  const needle = String(quote ?? '').trim();
  if (!body) return needle;
  if (!needle) return body.slice(0, span);
  const at = body.indexOf(needle);
  if (at < 0) return needle;
  const start = Math.max(0, at - 60), end = Math.min(body.length, at + needle.length + 100);
  return (start > 0 ? '…' : '') + body.slice(start, end) + (end < body.length ? '…' : '');
}
function existingEntryQuote(book, entryId) {
  for (const [key, prov] of Object.entries(book.prepProvenance ?? {})) {
    if (prov && prov.quote && String(key).includes(':' + entryId + ':')) return { quote: prov.quote, chapterId: prov.chapterId ?? prov.sourceId ?? '' };
  }
  return null;
}
// 本地候选筛选：只比较准备新增的条目与同类别已有条目/同批其他新增条目；不命中返回空数组，不调用模型。
export function reconcileCandidatePairs(book, proposals = []) {
  const adds = proposals.filter((p) => p && p.op === 'add' && p.targetType === 'entry' && (p.group === 'world' || p.group === 'people')
    && p.source?.type !== 'reference' && !p.reconcile && String(p.value?.name ?? '').trim());
  const existing = (book.entries ?? []).filter((entry) => entry && (entry.group === '人物' || entry.group === '世界观'));
  const pairs = [];
  const perNew = new Map();
  const addPair = (newProposal, kind, target, reasons) => {
    const count = perNew.get(newProposal.id) ?? 0;
    if (count >= 3 || pairs.length >= 18) return;
    perNew.set(newProposal.id, count + 1);
    const targetEntity = kind === 'existing' ? entityFromEntry(target) : entityFromProposal(target);
    pairs.push({ id: 'pair-' + (pairs.length + 1), kind, newProposal, targetEntry: kind === 'existing' ? target : null, targetProposal: kind === 'batch' ? target : null, reasons, newEntity: entityFromProposal(newProposal), targetEntity });
  };
  for (const proposal of adds) {
    const np = entityFromProposal(proposal);
    for (const entry of existing) {
      const cat = entryCategory(entry.group === '人物' ? 'people' : 'world', entry);
      if (!sameCategory(np.category, cat)) continue;
      const reasons = pairReasons(np, entityFromEntry(entry));
      if (reasons.length) addPair(proposal, 'existing', entry, reasons);
    }
  }
  for (let i = 0; i < adds.length; i++) for (let j = i + 1; j < adds.length; j++) {
    const earlier = adds[i], later = adds[j];
    const a = entityFromProposal(earlier), b = entityFromProposal(later);
    if (!sameCategory(a.category, b.category)) continue;
    const reasons = pairReasons(b, a);
    if (reasons.length) addPair(later, 'batch', earlier, reasons);
  }
  return pairs;
}

function pairEntities(book, pair) {
  const newProposal = pair.newProposal;
  const targetEntry = pair.targetEntry;
  const targetProposal = pair.targetProposal;
  const body = chapterBody(book, newProposal.source?.chapterId);
  const quote = String(newProposal.quote ?? '');
  const newEntity = {
    name: pair.newEntity.name, label: pair.newEntity.label, description: pair.newEntity.description,
    source: { chapter: chapterOrderLabel(book, newProposal.source?.chapterId), quote, context: contextAroundQuote(body, quote) },
  };
  let existingEntity, targetNames, targetAliases, targetQuote = '', targetChapterId = '';
  if (targetEntry) {
    const existing = entityFromEntry(targetEntry);
    const found = existingEntryQuote(book, targetEntry.id);
    targetQuote = found?.quote ?? '';
    targetChapterId = found?.chapterId ?? '';
    existingEntity = { id: targetEntry.id, ...existing, ...(found ? { source: { chapter: chapterOrderLabel(book, targetChapterId), quote: found.quote, context: contextAroundQuote(chapterBody(book, targetChapterId), found.quote) } } : {}) };
    targetNames = [existing.name];
    targetAliases = existing.aliases;
  } else {
    const target = entityFromProposal(targetProposal);
    const tBody = chapterBody(book, targetProposal.source?.chapterId);
    targetQuote = String(targetProposal.quote ?? '');
    targetChapterId = targetProposal.source?.chapterId ?? '';
    existingEntity = { id: '', proposalId: targetProposal.id, ...target, source: { chapter: chapterOrderLabel(book, targetChapterId), quote: targetQuote, context: contextAroundQuote(tBody, targetQuote) } };
    targetNames = [target.name];
    targetAliases = [];
  }
  return { newEntity, existingEntity, targetNames, targetAliases, targetQuote, targetChapterId };
}
// 批量模型输入：一对只含两边条目信息与原文上下文；同轮候选合并成少量调用。
export function entityReconcileInput(book, pairs, { batchId = '' } = {}) {
  return {
    protocol: 1, mode: 'entity-reconcile', projectId: book.id, batchId, bookTitle: book.title ?? '',
    pairs: pairs.map((pair) => {
      const { newEntity, existingEntity } = pairEntities(book, pair);
      return { pairId: pair.id, group: pair.newProposal.group, reasons: pair.reasons, newEntity, existingEntity };
    }),
  };
}
export function normalizeReconcileReply(raw, pairs) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.results)) throw new Error('实体核对模型回包缺少 results 列表。');
  const byId = new Map();
  for (const row of raw.results) if (row && typeof row === 'object' && typeof row.pairId === 'string') byId.set(row.pairId, row);
  return pairs.map((pair) => {
    const row = byId.get(pair.id);
    const verdict = ['same', 'different', 'uncertain'].includes(row?.verdict) ? row.verdict : 'uncertain';
    return {
      pairId: pair.id, verdict, explicit: row?.explicit === true,
      alias: typeof row?.alias === 'string' ? row.alias.trim().slice(0, 80) : '',
      reason: typeof row?.reason === 'string' ? row.reason.trim().slice(0, 300) : (row ? '' : '模型未返回这一对的判断。'),
    };
  });
}
// 正文直接写明别名/同一（如「当地人也叫它灯塔」「灯塔就是北坡那座」）才算明确。
export function explicitIdentitySentence(text, newName, targetNames = [], targetAliases = []) {
  const body = String(text ?? '');
  const nn = normalizeEntityName(newName);
  if (!body || nn.length < 2) return '';
  const targetNorms = targetNames.map(normalizeEntityName).filter(Boolean);
  const extraTokens = new Set();
  for (const alias of targetAliases) {
    const norm = normalizeEntityName(alias);
    if (norm.length >= 2 && norm !== nn) extraTokens.add(norm);
  }
  for (const name of targetNames) {
    const norm = normalizeEntityName(name);
    if (!norm || norm === nn) continue;
    if (norm.includes(nn)) {
      for (let i = 0; i < norm.length - 1; i++) {
        const gram = norm.slice(i, i + 2);
        if (!nn.includes(gram)) extraTokens.add(gram);
      }
    } else if (nn.includes(norm)) extraTokens.add(norm);
  }
  const linkRe = /(?:也叫|又称|又名|别名|别称|俗称|简称|也称为|称作|叫做|叫作|就是|便是|正是|即|指的是|说的就是|同一(?:座|个|处|人|家)?|同一个人|同一处|名为)/u;
  const sameName = targetNorms.some((name) => name === nn);
  const sentenceRe = /[^。！？!?；;\n]+[。！？!?；;]?/gu;
  let match;
  while ((match = sentenceRe.exec(body))) {
    const sentence = match[0].trim();
    if (!sentence) continue;
    const norm = normalizeEntityName(sentence);
    if (!norm.includes(nn)) continue;
    const hasTarget = sameName || targetNorms.some((name) => name && name !== nn && norm.includes(name)) || [...extraTokens].some((token) => token.length >= 2 && norm.includes(token));
    if (!hasTarget) continue;
    if (linkRe.test(sentence)) return sentence.slice(0, 200);
  }
  return '';
}
// 从明确句（如「当地人也叫它灯塔」）提取别名，供同名重复合并时保留别名。
export function extractAliasFromSentence(sentence, excludeNames = []) {
  const excluded = new Set(excludeNames.map(normalizeEntityName).filter(Boolean));
  const match = String(sentence ?? '').match(/(?:也叫|又称|又名|别名|别称|俗称|简称|也称为|称作|叫做|叫作|名为|称)(?:它|他|她|作|做)?\s*([\p{Script=Han}A-Za-z0-9·]{1,20})/u);
  if (!match) return '';
  const candidate = match[1].replace(/[的之了与和及]$/u, '').trim().slice(0, 80);
  const norm = normalizeEntityName(candidate);
  if (norm.length < 2 || excluded.has(norm)) return '';
  return candidate;
}
// 把模型裁决写回提案：明确同一→自动合并加别名；推断同一/不确定→待确认疑似同一实体卡片；不同→正常新建。
export function applyReconcileVerdicts(book, pairs, results) {
  const byPair = new Map(pairs.map((pair) => [pair.id, pair]));
  const byResult = new Map(results.map((row) => [row.pairId, row]));
  const perNew = new Map();
  for (const pair of pairs) {
    const result = byResult.get(pair.id);
    if (!result) continue;
    const meta = pairEntities(book, pair);
    const body = chapterBody(book, pair.newProposal.source?.chapterId);
    const explicitSentence = explicitIdentitySentence(body, meta.newEntity.name, meta.targetNames, meta.targetAliases);
    const targetName = meta.existingEntity.name;
    const sameName = normalizeEntityName(meta.newEntity.name) === normalizeEntityName(targetName);
    const explicit = result.verdict === 'same' && (sameName || (result.explicit === true && Boolean(explicitSentence)));
    const action = result.verdict === 'different' ? 'different' : result.verdict === 'same' ? (explicit ? 'merge' : 'pending') : 'pending';
    let alias = result.alias && result.alias !== targetName && !meta.targetAliases.includes(result.alias) ? result.alias : '';
    if (!alias && !sameName) alias = meta.newEntity.name !== targetName ? meta.newEntity.name : '';
    if (!alias && explicitSentence) alias = extractAliasFromSentence(explicitSentence, [targetName, meta.newEntity.name, ...meta.targetAliases]);
    const annotation = {
      pairId: pair.id, kind: pair.kind, verdict: result.verdict, explicit, action, alias,
      reason: result.reason || '', evidence: explicitSentence || '', reasons: pair.reasons,
      targetId: pair.targetEntry?.id ?? '', targetProposalId: pair.targetProposal?.id ?? '',
      targetTempId: pair.targetProposal ? String(pair.targetProposal.tempId || pair.targetProposal.id) : '',
      targetName, targetLabel: meta.existingEntity.label || '', targetDescription: meta.existingEntity.description || '',
      targetQuote: meta.targetQuote || '', targetChapterId: meta.targetChapterId || '',
      newName: meta.newEntity.name, newLabel: meta.newEntity.label || '', newDescription: meta.newEntity.description || '',
      newQuote: meta.newEntity.source.quote || '', newChapterId: pair.newProposal.source?.chapterId ?? '',
    };
    const list = perNew.get(pair.newProposal.id) ?? [];
    list.push(annotation);
    perNew.set(pair.newProposal.id, list);
  }
  for (const pair of pairs) {
    const list = perNew.get(pair.newProposal.id) ?? [];
    if (!list.length) continue;
    const merges = list.filter((row) => row.action === 'merge');
    const pendings = list.filter((row) => row.action === 'pending');
    const related = list.map((row) => ({ pairId: row.pairId, kind: row.kind, newName: row.newName, targetName: row.targetName, targetId: row.targetId, targetProposalId: row.targetProposalId, verdict: row.verdict, action: row.action, explicit: row.explicit, alias: row.alias, reason: row.reason, reasons: row.reasons }));
    let chosen;
    if (merges.length === 1 && !pendings.length) chosen = { ...merges[0] };
    else if (merges.length || pendings.length) {
      const primary = pendings.find((row) => row.kind === 'existing') ?? pendings[0] ?? merges[0];
      chosen = {
        ...primary, action: 'pending', explicit: false,
        candidates: list.map((row) => ({ kind: row.kind, targetId: row.targetId, targetProposalId: row.targetProposalId, targetName: row.targetName, targetQuote: row.targetQuote, targetChapterId: row.targetChapterId, verdict: row.verdict, reason: row.reason, alias: row.alias, explicit: row.explicit })),
      };
    } else chosen = { ...list[0], action: 'different' };
    pair.newProposal.reconcile = { ...chosen, related };
  }
  return pairs;
}

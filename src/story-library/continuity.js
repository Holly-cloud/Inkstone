export const factKinds = ['人设', '人物状态', '知情范围', '关系', '时间地点', '物品', '事件因果'];
export const factScopes = ['仅作者可见', '不限视角', '指定视角'];

const currentFact = (chapter, fact) => chapter && (chapter.state === '已完成' || chapter.confirmedHandoff?.revision === chapter.version) && chapter.version === fact.revision && chapter.body.includes(fact.quote);

export function factStatus(book, fact) {
  const chapter = book.chapters.find((item) => item.id === fact.chapterId);
  if (!currentFact(chapter, fact)) return '待复核';
  return '已确认';
}

export function confirmFact(book, draft) {
  const source = book.chapters.find((item) => item.id === draft.chapterId);
  if (!source || source.state !== '已完成' || source.version !== draft.revision) throw new Error('来源尚未通过审阅或已改版，请重新核对出处。');
  if (!factKinds.includes(draft.kind) || !factScopes.includes(draft.scope)) throw new Error('事实分类或视角范围无效。');
  const claim = draft.claim?.trim();
  const quote = draft.quote?.trim();
  if (!claim || claim.length > 400 || !quote || quote.length > 400 || !source.body.includes(quote)) throw new Error('请填写事实，并粘贴来源正文中完全匹配的连续引文（各不超过 400 字）。');
  const subjectIds = [...new Set(draft.subjectIds ?? [])].sort();
  const knownBy = draft.scope === '指定视角' ? [...new Set(draft.knownBy ?? [])].sort() : [];
  if (subjectIds.some((key) => !book.entries.some((item) => item.id === key))) throw new Error('关联资料不存在。');
  if ((draft.scope === '指定视角' && !knownBy.length) || knownBy.some((key) => !book.entries.some((item) => item.id === key && item.group === '人物'))) throw new Error('请选择知道这件事的角色。');
  const threadId = draft.threadId || '';
  if (threadId && !book.threads.some((thread) => thread.id === threadId)) throw new Error('关联伏笔不存在。');
  return { id: draft.id || globalThis.crypto.randomUUID(), kind: draft.kind, claim, quote, chapterId: source.id, revision: source.version,
    subjectIds, scope: draft.scope, knownBy, threadId };
}

export function factCandidates(result, excerpt) {
  if (!Array.isArray(result?.facts)) throw new Error('模型没有返回可核对的事实列表。');
  return result.facts.slice(0, 12).flatMap((item) => {
    const claim = typeof item?.claim === 'string' ? item.claim.trim() : '';
    const quote = typeof item?.quote === 'string' ? item.quote.trim() : '';
    if (!claim || !quote || claim.length > 400 || quote.length > 400 || !factKinds.includes(item.kind) || !excerpt.includes(quote)) return [];
    return [{ kind: item.kind, claim, quote }];
  });
}

export function sceneBrief(book, chapter, secrets = [], libraryIds) {
  const scrub = (text, limit) => secrets.reduce((value, secret) => value.replaceAll(secret, '［未揭晓］'), text).slice(0, limit);
  const chapterIndex = new Map(book.chapters.map((item, index) => [item.id, index]));
  const chapters = new Map(book.chapters.map((item) => [item.id, item]));
  const entries = new Map(book.entries.map((item) => [item.id, item]));
  const threads = new Map(book.threads.map((item) => [item.id, item]));
  const current = chapterIndex.get(chapter.id);
  const pov = entries.get(chapter.povId);
  const sample = [chapter.beat, chapter.writingBrief || '', chapter.body.slice(-1600)].join('\n');
  const relevant = new Set(chapter.referenceIds ?? []);
  if (pov) relevant.add(pov.id);
  for (const entry of book.entries) if (entry.name.trim() && sample.includes(entry.name)) relevant.add(entry.id);
  const characters = [...relevant].map((key) => entries.get(key)).filter((item) => item?.group === '人物').slice(0, 10).filter(item => !libraryIds?.has(item.id)).map((item) => ({
    name: scrub(item.name, 80), ...(item.character?.anchor ? { fixedTraits: scrub(item.character.anchor, 300) } : {}),
    ...(item.character?.voice ? { voice: scrub(item.character.voice, 240) } : {}),
    ...(item.character?.arc ? { changeBoundary: scrub(item.character.arc, 300) } : {}),
    ...(item.description ? { profile: scrub(item.description, 320) } : {}),
  }));
  const relations = book.relations.filter((item) => relevant.has(item.from) && relevant.has(item.to) && entries.has(item.from) && entries.has(item.to)).slice(0, 8).filter(item => !libraryIds?.has(item.id)).map((item) => ({
    from: scrub(entries.get(item.from).name, 80), to: scrub(entries.get(item.to).name, 80), label: scrub(item.label, 80),
  }));
  const facts = (book.facts ?? []).flatMap((fact) => {
    const sourceIndex = chapterIndex.get(fact.chapterId);
    if (current === undefined || sourceIndex === undefined || sourceIndex >= current) return [];
    if (fact.scope === '指定视角' && !(pov && fact.knownBy.includes(pov.id))) return [];
    if (!['不限视角', '指定视角'].includes(fact.scope)) return [];
    if (fact.subjectIds.length && !fact.subjectIds.some((key) => relevant.has(key))) return [];
    const source = chapters.get(fact.chapterId);
    if (!currentFact(source, fact)) return [];
    if (fact.threadId) {
      const thread = threads.get(fact.threadId);
      const planned = chapterIndex.get(thread?.payoffId);
      const actual = chapterIndex.get(thread?.actualId);
      if (planned === undefined || planned > current || actual === undefined || actual >= current || chapters.get(thread.actualId)?.state !== '已完成') return [];
    }
    if (secrets.some((secret) => fact.claim.includes(secret) || fact.quote.includes(secret))) return [];
    return [{ fact, sourceIndex }];
  }).sort((first, second) => Number(Boolean(second.fact.subjectIds.length)) - Number(Boolean(first.fact.subjectIds.length)) || second.sourceIndex - first.sourceIndex)
    .slice(0, 12).map(({ fact, sourceIndex }) => ({ kind: fact.kind, claim: scrub(fact.claim, 280), sourceChapter: sourceIndex + 1,
      ...(fact.scope === '指定视角' ? { knownByPOVOnly: true } : {}) }));
  return { ...(pov ? { pov: scrub(pov.name, 80) } : {}), characters, relations, facts };
}

// 字段级来源标记：记录每个写作准备字段来自手写、正文、范文还是 AI/计划生成。
export const PREP_PROVENANCE_ORIGINS = Object.freeze(['manual', 'body', 'reference', 'ai', 'unknown']);
export const provenanceKey = (group, targetType, targetId, field) => [group, targetType, targetId ?? '', field].join(':');
export function readProvenance(book, key) {
  const row = book?.prepProvenance?.[key];
  if (!row || typeof row !== 'object') return null;
  return PREP_PROVENANCE_ORIGINS.includes(row.origin) ? row : null;
}
export function writeProvenance(book, key, value) {
  if (!key) return;
  book.prepProvenance ??= {};
  if (!value) { delete book.prepProvenance[key]; if (!Object.keys(book.prepProvenance).length) delete book.prepProvenance; return; }
  book.prepProvenance[key] = value;
}
const entryGroup = (book, work, entryId) => {
  const fromWork = work?.world?.entries?.find((row) => row.id === entryId);
  const fromBook = book?.entries?.find((row) => row.id === entryId);
  return fromWork?.group ?? fromBook?.group ?? '';
};
// 手写编辑（含主动清空、新增/删除）后把对应字段记为 manual，AI 提案不再静默覆盖。
export function markManualProvenance(book, patch, work = null, { now = new Date().toISOString() } = {}) {
  if (!patch || typeof patch !== 'object') return;
  const set = (group, targetType, targetId, field, extra = {}) => {
    const key = provenanceKey(group, targetType, targetId, field);
    book.prepProvenance ??= {};
    book.prepProvenance[key] = { origin: 'manual', updatedAt: now, ...extra };
  };
  if (patch.book && typeof patch.book === 'object') {
    for (const field of ['title', 'genre', 'intro', 'guide', 'premise']) if (Object.hasOwn(patch.book, field)) set('story', 'book', '', field, { cleared: !String(patch.book[field] ?? '').trim() });
  }
  if (patch.story && typeof patch.story === 'object') {
    for (const field of ['proposition', 'conflict', 'stakes', 'opening', 'turningPoint', 'climax', 'ending', 'looseEnds']) if (Object.hasOwn(patch.story, field)) set('story', 'story', '', field, { cleared: !String(patch.story[field] ?? '').trim() });
  }
  if (patch.world && typeof patch.world === 'object') {
    for (const item of Array.isArray(patch.world.entries) ? patch.world.entries : []) {
      if (!item || typeof item !== 'object') continue;
      const group = item.group === '人物' || entryGroup(book, work, item.id) === '人物' ? 'people' : 'world';
      if (item.create === true) { set(group, 'entry', item.id ?? '', '__created'); continue; }
      for (const field of ['group', 'name', 'label', 'description']) if (Object.hasOwn(item, field)) set(group, 'entry', item.id, field, { cleared: !String(item[field] ?? '').trim() });
      if (item.character && typeof item.character === 'object') for (const field of ['anchor', 'voice', 'arc']) if (Object.hasOwn(item.character, field)) set(group, 'entry', item.id, 'character.' + field, { cleared: !String(item.character[field] ?? '').trim() });
    }
    for (const item of Array.isArray(patch.world.relations) ? patch.world.relations : []) {
      if (!item || typeof item !== 'object') continue;
      if (item.create === true) { set('people', 'relation', item.id ?? '', '__created'); continue; }
      for (const field of ['label', 'description']) if (Object.hasOwn(item, field)) set('people', 'relation', item.id, field, { cleared: !String(item[field] ?? '').trim() });
    }
  }
  if (patch.timeline && typeof patch.timeline === 'object') {
    for (const item of Array.isArray(patch.timeline.threads) ? patch.timeline.threads : []) {
      if (!item || typeof item !== 'object') continue;
      if (item.create === true) { set('continuity', 'thread', item.id ?? '', '__created'); continue; }
      for (const field of ['title', 'clue', 'secret', 'closureIntent', 'setupId', 'payoffId']) if (Object.hasOwn(item, field)) set('continuity', 'thread', item.id, field, { cleared: !String(item[field] ?? '').trim() });
    }
    for (const item of Array.isArray(patch.timeline.events) ? patch.timeline.events : []) {
      if (!item || typeof item !== 'object') continue;
      const target = item.index !== undefined ? 'index:' + item.index : (item.chapterId ?? '');
      if (item.create === true) { set('continuity', 'event', target, '__created'); continue; }
      for (const field of ['event', 'subjectIds', 'chapterId']) if (Object.hasOwn(item, field)) set('continuity', 'event', target, field, { cleared: !String(item[field] ?? '').trim() });
    }
  }
  for (const item of Array.isArray(patch.outlines) ? patch.outlines : []) {
    if (!item || typeof item !== 'object') continue;
    for (const field of ['title', 'beat', 'writingBrief', 'mustDeliver', 'hold', 'povId', 'placeId', 'day', 'threadIds', 'referenceIds', 'actions']) if (Object.hasOwn(item, field)) set('outline', 'outline', item.id, field, { cleared: !String(item[field] ?? '').trim() });
  }
}

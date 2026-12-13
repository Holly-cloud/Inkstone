// 只识别完整 ASCII 十六进制 8-4-4-4-12（不分大小写），不得从相邻 ASCII 字母或数字中截取。
const uuid = /(?<![a-z0-9])[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?![a-z0-9])/giu;
export const hasInternalId = text => typeof text === 'string' && text.search(uuid) >= 0;
export const internalIdNotice = '含内部 ID，需重写';
const list = value => Array.isArray(value) ? value : [];

// 只校验契约里的展示字段；结构化引用、定位键和编号原样保留。
const displayFields = {
  story: { proposition:1, conflict:1, stakes:1, opening:1, turningPoint:1, climax:1, ending:1, looseEnds:[{text:1}] },
  world: { entries:[{name:1, description:1, character:{anchor:1, voice:1, arc:1}}], relations:[{label:1, description:1}] },
  timeline: { events:[{event:1}], threads:[{title:1, clue:1, secret:1}] },
  volumes: [{title:1, coreEvent:1, entryState:1, exitState:1, payoff:1}],
  segments: [{title:1, goal:1, turn:1, entryState:1, exitState:1, readerExpectation:1, openNow:[1], holdNow:[1]}],
  outlines: [{title:1, beat:1, writingBrief:1, mustDeliver:1, hold:1, actions:[{action:1, cause:1}]}],
};

export function formalCopyErrors(plan) {
  const paths = [];
  const visit = (value, fields, path) => {
    if (fields === 1) { if (hasInternalId(value)) paths.push(path); }
    else if (Array.isArray(fields)) list(value).forEach((item, i) => visit(item, fields[0], path + '[' + i + ']'));
    else if (value && typeof value === 'object') for (const [key, field] of Object.entries(fields)) visit(value[key], field, path ? path + '.' + key : key);
  };
  visit(plan, displayFields, '');
  return paths.length ? [internalIdNotice + '：' + paths.slice(0, 8).join('、') + (paths.length > 8 ? ' 等 ' + paths.length + ' 处' : '') + '。引用请只写名称或标题，保留结构化引用字段，并重发当前批次。'] : [];
}

export function formalDisplayText(book) {
  const names = new Map();
  const add = (key, label) => {
    if (typeof key === 'string' && typeof label === 'string' && label.trim() && !hasInternalId(label)) names.set(key.toLowerCase(), label);
  };
  for (const row of [...list(book.chapters), ...list(book.entries), ...list(book.threads)]) add(row?.id, row?.name || row?.title);
  for (const plan of [book.production?.plan, book.production?.pendingPlan, book.production?.append]) {
    for (const row of [...list(plan?.outlines), ...list(plan?.volumes), ...list(plan?.segments), ...list(plan?.world?.entries), ...list(plan?.timeline?.threads)]) add(row?.id, row?.name || row?.title);
    for (const row of list(plan?.timeline?.events)) add(row?.id, row?.event);
  }
  return text => typeof text === 'string' ? text.replace(uuid, match => names.get(match.toLowerCase()) ?? '未知条目') : text;
}

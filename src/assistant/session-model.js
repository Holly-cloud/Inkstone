// 助手会话的整理、截断与序列化：只做纯数据变换，不碰磁盘、不依赖 Electron，主进程与界面共用。
// 历史只用于重发上下文；会话文件是旁路文件，不进作品库、整库快照与备份。

export const historyLimits = { turns: 8, chars: 6000, messageChars: 2000, keep: 200 };

export function clipText(text) {
  return typeof text === 'string' ? text.slice(0, historyLimits.messageChars) : '';
}

export function omittedNotice(omitted) {
  return '（更早的 ' + omitted + ' 轮已略去）';
}

// 界面里作者说的是 human，助手那侧记 system；发给模型时统一成 user / assistant。
const requestRole = (role) => role === 'human' || role === 'user' ? 'user' : role === 'system' || role === 'assistant' ? 'assistant' : '';

// 最近 8 条与 6000 字双限，超了从最早丢；丢过就在最早一条前面留一行占位，让模型知道前文不完整。
export function toHistory(messages) {
  const items = (Array.isArray(messages) ? messages : []).flatMap((item) => {
    const role = requestRole(item?.role), text = clipText(item?.text);
    return role && text.trim() ? [{ role, text }] : [];
  });
  const size = (list) => list.reduce((sum, item) => sum + item.text.length, 0);
  let start = 0;
  while (items.length - start > historyLimits.turns || size(items.slice(start)) > historyLimits.chars) start += 1;
  const turns = items.slice(start);
  if (start && turns.length) turns[0] = { role: turns[0].role, text: omittedNotice(start) + '\n' + turns[0].text };
  return { turns, omitted: start };
}

// 主进程用同一套规则再裁一次：界面传来的历史不是可信输入。
export function historyTurns(input) {
  return Array.isArray(input?.sessionHistory) ? toHistory(input.sessionHistory).turns : [];
}

// 文件里只认这两种角色；时间、提案指针格式不对就丢掉那一项，不丢整条消息。
const storedRole = (role) => role === 'human' || role === 'system' ? role : '';

export function normalizeSession(raw, projectId) {
  const messages = (Array.isArray(raw?.messages) ? raw.messages : []).flatMap((item) => {
    const role = storedRole(item?.role);
    const text = typeof item?.text === 'string' ? item.text.slice(0, 20000) : '';
    if (!role || !text.trim()) return [];
    const at = typeof item?.at === 'string' && !Number.isNaN(Date.parse(item.at)) ? item.at : '';
    const kind = typeof item?.proposal?.kind === 'string' ? item.proposal.kind.slice(0, 40) : '';
    const chapterId = typeof item?.proposal?.chapterId === 'string' ? item.proposal.chapterId.slice(0, 64) : '';
    return [{ role, text, ...(at ? { at } : {}), ...(kind ? { proposal: { kind, chapterId } } : {}) }];
  }).slice(-historyLimits.keep);
  const updatedAt = typeof raw?.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : new Date().toISOString();
  return { version: 1, projectId, updatedAt, messages };
}

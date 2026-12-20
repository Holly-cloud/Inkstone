import { splitParagraphs } from '../../review/core/text.mjs';
import { densityScale, visibleChars } from './metrics.mjs';
import { detectAll } from './detect.mjs';

export const PROSE_CHECK_VERSION = 1;

// 三档：hard 未处理不能采纳（因而不能通过审阅）；ack 需作者写一句保留理由；density 只列出。
export const PROSE_LEVELS = ['hard', 'ack', 'density'];
export const PROSE_LEVEL_LABELS = { hard: '必须改', ack: '需说明', density: '可以不改' };

// 作者保留理由按「规则 + 原句摘录」记，不按段落序号：正文一改，序号就漂。
export const findingKey = (finding) => finding.rule + ':' + finding.excerpt;

export function checkChapter(text, previous = null) {
  const paragraphs = splitParagraphs(text).map((value, position) => ({ index: position + 1, text: value }));
  const chars = visibleChars(text);
  const findings = detectAll(paragraphs, densityScale(chars)).map((item) => ({ ...item, key: findingKey(item) }));
  const acks = {};
  if (previous) {
    const keys = new Set(findings.map((item) => item.key));
    for (const [key, reason] of Object.entries(previous.acks ?? {})) if (keys.has(key)) acks[key] = reason;
  }
  return { version: PROSE_CHECK_VERSION, chars, findings, acks };
}

export const unresolvedFindings = (check) => (check?.findings ?? [])
  .filter((item) => item.level === 'hard' || (item.level === 'ack' && !check.acks?.[item.key]?.trim()));

export const proseCheckBlocked = (check) => unresolvedFindings(check).length > 0;

export function ackFinding(check, key, reason) {
  const text = String(reason ?? '').trim();
  if (!text) throw new Error('保留理由不能为空。');
  if (!check?.findings.some((item) => item.key === key && item.level === 'ack')) throw new Error('这条提示不需要保留理由，或已随正文变化。');
  return { ...check, acks: { ...check.acks, [key]: text } };
}

import { splitParagraphs } from '../../review/core/text.mjs';
import { densityScale, visibleChars } from './metrics.mjs';
import { detectAll } from './detect.mjs';

export const PROSE_CHECK_VERSION = 1;

// 三档：hard 与未说明的 ack 都会在生成后的自动校验里拦下；density 只列出。
export const PROSE_LEVELS = ['hard', 'ack', 'density'];
export const PROSE_LEVEL_LABELS = { hard: '必须改', ack: '需说明', density: '可以不改' };

// 作者保留理由按「规则 + 原句摘录」记，不按段落序号：正文一改，序号就漂。
export const findingKey = (finding) => finding.rule + ':' + finding.excerpt;

export function checkChapter(text) {
  const paragraphs = splitParagraphs(text).map((value, position) => ({ index: position + 1, text: value }));
  const chars = visibleChars(text);
  const findings = detectAll(paragraphs, densityScale(chars)).map((item) => ({ ...item, key: findingKey(item) }));
  return { version: PROSE_CHECK_VERSION, chars, findings };
}

export const unresolvedFindings = (check) => (check?.findings ?? [])
  .filter((item) => item.level === 'hard' || item.level === 'ack');

export const proseCheckBlocked = (check) => unresolvedFindings(check).length > 0;

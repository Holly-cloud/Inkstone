import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGINALITY_LIMITS, normalizeOriginalityText, checkOriginality, chapterOriginalityReport, originalityBlocked, ackOriginality, originalityFindingKey } from '../src/techniques/originality.mjs';
import { setTechniqueSourceTexts, clearTechniqueSourceTexts } from '../src/techniques/source-cache.mjs';

const SOURCE = '前缀绝密范本内容甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥天地玄黄宇宙洪荒日月盈昃后置唯一标记';
const c30 = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥天地玄黄宇宙洪荒'; // 30 chars
assert.equal([...c30].length, 30);

const card = (patch = {}) => ({ id: 'tech-1', title: '卡', type: '认知反转', sourceId: 'ref-1', avoid: [], ...patch });
const sources = new Map([['ref-1', SOURCE]]);

test('规范化只留汉字/字母/数字并统一大小写，去掉空白与标点', () => {
  assert.equal(normalizeOriginalityText(' Ａb，字！\n'), 'ab字');
  assert.equal(ORIGINALITY_LIMITS.hardLength, 30);
  assert.equal(ORIGINALITY_LIMITS.ackLength, 15);
  assert.equal(ORIGINALITY_LIMITS.gram, 8);
  assert.equal(ORIGINALITY_LIMITS.coverage, 0.015);
});

test('≥30 字连续重合记 hard；29 字只记 ack；14 字不记重合', () => {
  const hard = checkOriginality('前文。' + c30 + '。', { cards: [card()], sources });
  assert.equal(hard.findings.length, 1);
  assert.equal(hard.findings[0].level, 'hard');
  assert.equal(hard.findings[0].rule, 'originality-overlap');
  assert.equal(hard.findings[0].matched >= 30, true);
  assert.equal(originalityBlocked(hard), true);
  assert.equal(hard.findings[0].message.includes('范本'), true);
  assert.equal(JSON.stringify(hard.findings).includes('前缀绝密范本'), false, '提示不贴范本整段');
  const ack29 = checkOriginality('前文。' + c30.slice(0, 29) + '。', { cards: [card()], sources });
  assert.equal(ack29.findings[0].level, 'ack');
  assert.equal(originalityBlocked(ack29), false);
  const filler = '无关长文'.repeat(160);
  const short14 = checkOriginality(filler + c30.slice(0, 14) + '。', { cards: [card()], sources });
  assert.equal(short14.findings.some((item) => item.rule === 'originality-overlap'), false);
  const coverageHit = checkOriginality(filler.slice(0, 120) + c30.slice(0, 10) + filler.slice(120, 240) + c30.slice(10, 20) + '。', { cards: [card()], sources });
  assert.equal(coverageHit.findings[0].level, 'ack', '8-gram 覆盖率超过 1.5% 时提示');
  assert.match(coverageHit.findings[0].message, /覆盖率/u);
  const short15 = checkOriginality('前文。' + c30.slice(0, 15) + '。', { cards: [card()], sources });
  assert.equal(short15.findings[0].level, 'ack');
  assert.equal(short15.findings[0].matched, 15);
});

test('禁抄清单命中只记 ack；作品自有角色名不误伤；原文已删仍查禁用词', () => {
  const report = checkOriginality('林岚走进门，桌上留着一块原作专名。', { cards: [card({ avoid: ['原作专名', '林岚'] })], sources, ownNames: ['林岚'] });
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].rule, 'originality-avoid');
  assert.equal(report.findings[0].level, 'ack');
  assert.equal(messageNoTerm(report), true);
  assert.equal(originalityBlocked(report), false);
  const deleted = checkOriginality('桌上留着一块原作专名。', { cards: [card({ avoid: ['原作专名'] })], sources: new Map(), ownNames: [] });
  assert.equal(deleted.findings[0].rule, 'originality-avoid');
});
const messageNoTerm = (report) => report.findings.every((item) => !item.message.includes('原作专名'));

test('范本与当前作品同名角色不因范本重合而误判为禁用词', () => {
  const report = checkOriginality('林岚在旧港查账。', { cards: [card({ avoid: ['林岚'] })], sources, ownNames: ['林岚'] });
  assert.equal(report.findings.length, 0);
});

test('通过 source-cache 的原文参与整章检查；原文删除后只保留禁用清单检查', () => {
  const book = { id: 'book-1', title: '作品', chapters: [{ id: 'c1', title: '一', body: '', beat: '', goal: 100, version: 1, referenceIds: [], history: [], state: '写作中' }],
    entries: [{ id: 'e1', name: '林岚', group: '人物' }],
    techniques: { version: 1, enabled: true, cards: [{ id: 'tech-1', revision: 1, title: '反打', type: '认知反转', scope: 'scene', status: 'ready', enabled: true, provenance: 'extracted', sourceId: 'ref-1',
      logic: { setup: '误解', expectation: '等证明', payoff: '公开验证', formula: '误解→验证→反转' }, avoid: ['雾港密卷'] }], chapterOverrides: {} } };
  setTechniqueSourceTexts('book-1', { 'ref-1': SOURCE });
  const chapter = book.chapters[0];
  const hard = chapterOriginalityReport(book, chapter, '开头。' + c30 + '。');
  assert.equal(originalityBlocked(hard), true);
  const ack = chapterOriginalityReport(book, chapter, '开头。' + c30.slice(0, 20) + '。');
  assert.equal(originalityBlocked(ack), false);
  assert.equal(ack.findings[0].level, 'ack');
  clearTechniqueSourceTexts('book-1');
  const gone = chapterOriginalityReport(book, chapter, '开头。' + c30 + '。');
  assert.equal(gone.findings.length, 0, '原文不可用时不做重合比对');
  const avoidOnly = chapterOriginalityReport(book, chapter, '他拿出雾港密卷。');
  assert.equal(avoidOnly.findings[0].rule, 'originality-avoid');
  // ack 可以写保留理由；hard 不能
  const key = originalityFindingKey(ack.findings[0]);
  const noted = ackOriginality(ack, key, '通用场景描述');
  assert.equal(noted.acks[key], '通用场景描述');
  assert.throws(() => ackOriginality(hard, originalityFindingKey(hard.findings[0]), '不'), /不需要保留理由/);
});

test('禁用清单命中与原文重合同现时合并升级为 hard；单独命中仍为 ack', () => {
  const filler = '无关长文'.repeat(160);
  const softBody = filler + c30.slice(0, 20) + '范本禁词。';
  const comboSoft = checkOriginality(softBody, { cards: [card({ avoid: ['范本禁词'] })], sources, ownNames: [] });
  assert.equal(originalityBlocked(comboSoft), true, '15–29 字重合 + 禁用词命中应阻断');
  assert.equal(comboSoft.findings.length, 2);
  assert.equal(comboSoft.findings.every((item) => item.level === 'hard'), true, '所有命中共现时都升级为 hard');
  assert.equal(comboSoft.findings.find((item) => item.rule === 'originality-overlap').message.includes('禁用照搬清单'), true, '保留重合说明并注明合并');
  assert.equal(comboSoft.findings.find((item) => item.rule === 'originality-avoid').message.includes('硬性阻断'), true, '保留禁用清单说明');
  const comboHard = checkOriginality(c30 + '范本禁词。', { cards: [card({ avoid: ['范本禁词'] })], sources, ownNames: [] });
  assert.equal(originalityBlocked(comboHard), true);
  assert.equal(comboHard.findings.length, 2);
  assert.equal(comboHard.findings.every((item) => item.level === 'hard'), true, '30 字硬重合 + 禁用词不降级');
  assert.equal(comboHard.findings.find((item) => item.rule === 'originality-overlap').matched >= 30, true);
  const avoidOnly = checkOriginality('桌上留着一块原作专名。', { cards: [card({ avoid: ['原作专名'] })], sources, ownNames: [] });
  assert.equal(avoidOnly.findings.length, 1);
  assert.equal(avoidOnly.findings[0].level, 'ack', '单独禁用词命中仍按既定 ack');
  const overlapOnly = checkOriginality(filler + c30.slice(0, 20) + '。', { cards: [card()], sources, ownNames: [] });
  assert.equal(overlapOnly.findings[0].level, 'ack', '单独 15–29 字重合仍按既定 ack');
});

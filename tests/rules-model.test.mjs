import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../src/project/example-project.js';
import { parseBackup } from '../src/project-transfer/backup.js';
import { rulesOf, ruleItems, enabledRuleTexts, addRule, updateRule, removeRule, setRuleEnabled, setAutoSuggest, MAX_RULES, MAX_RULE_TEXT } from '../src/writing-rules/rules-model.mjs';
import { rulesPromptInput } from '../src/writing-rules/bridge.mjs';

const workspace = () => ({ projects: [structuredClone(seed.projects[0])], projectId: 'fog', chapterId: 'arrive' });

test('写作规则：手写、保存、编辑、启停都落在当前作品上', () => {
  const db = workspace();
  const book = db.projects[0];
  assert.deepEqual(ruleItems(book), [], '没有规则时不凭空创建');
  const first = addRule(book, '  对话里不写心理活动  ');
  assert.equal(first.id, 'rule-1');
  assert.equal(first.text, '对话里不写心理活动', '保存时去掉首尾空白');
  assert.equal(first.enabled, true, '新规则默认启用');
  const second = addRule(book, '每段只推进一个动作');
  assert.equal(second.id, 'rule-2');
  assert.equal(updateRule(book, 'rule-1', '对话里不写心理活动，只写动作').text, '对话里不写心理活动，只写动作');
  assert.equal(setRuleEnabled(book, 'rule-2', false).enabled, false);
  assert.equal(updateRule(book, 'nope', 'x'), null);
  assert.equal(setRuleEnabled(book, 'nope', true), null);
  assert.deepEqual(ruleItems(book).map((rule) => rule.id), ['rule-1', 'rule-2']);
  assert.equal(removeRule(book, 'rule-2'), true);
  assert.equal(removeRule(book, 'nope'), false);
  assert.deepEqual(ruleItems(book).map((rule) => rule.id), ['rule-1']);
});

test('写作规则：只有已保存且启用的规则进入模型输入', () => {
  const db = workspace();
  const book = db.projects[0];
  addRule(book, '对话里不写心理活动');
  const off = addRule(book, '每段只推进一个动作');
  setRuleEnabled(book, off.id, false);
  assert.deepEqual(enabledRuleTexts(book), ['对话里不写心理活动']);
  assert.deepEqual(rulesPromptInput(book), { writingRules: ['对话里不写心理活动'] });
  assert.deepEqual(rulesPromptInput({}), {}, '没有规则时不带这个字段');
  setRuleEnabled(book, off.id, true);
  assert.equal(rulesPromptInput(book).writingRules.length, 2);
});

test('写作规则：作品之间互相隔离', () => {
  const db = workspace();
  const other = structuredClone(db.projects[0]);
  other.id = 'other';
  db.projects.push(other);
  addRule(db.projects[0], '雾港：对话里不写心理活动');
  assert.deepEqual(enabledRuleTexts(db.projects[1]), []);
  addRule(db.projects[1], '另一部：每段只推进一个动作');
  assert.deepEqual(enabledRuleTexts(db.projects[0]), ['雾港：对话里不写心理活动']);
  assert.deepEqual(enabledRuleTexts(db.projects[1]), ['另一部：每段只推进一个动作']);
});

test('写作规则：空内容、超长与数量上限', () => {
  const db = workspace();
  const book = db.projects[0];
  assert.equal(addRule(book, '   '), null);
  assert.equal(addRule(book, ''), null);
  assert.equal(addRule(book, 'x'.repeat(MAX_RULE_TEXT + 50)), null);
  const boundary = 'x'.repeat(MAX_RULE_TEXT - 1) + '尾';
  const long = addRule(book, boundary);
  assert.equal(long.text, boundary);
  const before = structuredClone(long);
  assert.equal(updateRule(book, long.id, boundary + '外'), null);
  assert.deepEqual(long, before);
  assert.equal(updateRule(book, long.id, '头' + boundary.slice(1)).text, '头' + boundary.slice(1));
  for (let index = ruleItems(book).length; index < MAX_RULES; index++) addRule(book, `规则 ${index}`);
  assert.equal(ruleItems(book).length, MAX_RULES);
  assert.equal(addRule(book, '超出上限'), null);
  assert.equal(updateRule(book, long.id, '   '), null, '编辑成空白不生效');
});

test('写作规则：自动建议开关是作品级设置', () => {
  const db = workspace();
  const book = db.projects[0];
  assert.equal(rulesOf(book).settings.autoSuggest, true, '默认打开');
  assert.equal(setAutoSuggest(book, false), false);
  assert.equal(rulesOf(book).settings.autoSuggest, false);
});

test('写作规则：导出再导入，规则、标识与设置原样保留', () => {
  const db = workspace();
  const book = db.projects[0];
  addRule(book, '对话里不写心理活动');
  const second = addRule(book, '每段只推进一个动作');
  setRuleEnabled(book, second.id, false);
  setAutoSuggest(book, false);
  const back = parseBackup(JSON.stringify(db)).projects[0];
  assert.deepEqual(back.rules.items.map((rule) => [rule.id, rule.text, rule.enabled]), [
    ['rule-1', '对话里不写心理活动', true],
    ['rule-2', '每段只推进一个动作', false]
  ]);
  assert.equal(back.rules.settings.autoSuggest, false);
  assert.equal(back.rules.settings.provider, 'zhijian');
  assert.deepEqual(enabledRuleTexts(back), ['对话里不写心理活动']);
});

test('写作规则：备份里缺字段的规则被拒，不导入任何作品', () => {
  const db = workspace();
  addRule(db.projects[0], '对话里不写心理活动');
  const broken = structuredClone(db);
  broken.projects[0].rules.items[0].text = '';
  assert.throws(() => parseBackup(JSON.stringify(broken)), /规则内容/);
  const noId = structuredClone(db);
  delete noId.projects[0].rules.items[0].id;
  assert.throws(() => parseBackup(JSON.stringify(noId)), /条目标识/);
});

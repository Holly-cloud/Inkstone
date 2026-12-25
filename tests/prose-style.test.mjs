import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PROSE_STYLE_GUIDE_VERSION, proseStyleGuide } from '../src/manuscript/prose-style-guide.mjs';
import { runModel } from '../src/model-access/service.mjs';

const config = { mode: 'live', endpoint: 'https://stub.test/v1/chat/completions', model: 'stub-model', headers: {}, line: 'stub', redaction: { sanitize: value => value, redact: value => value } };
const replyFor = task => task === 'formal-chapter' ? JSON.stringify({ text: '桩正文。' }) : task === 'formal-prose-repair' ? JSON.stringify({ paragraphs: [] }) : task === 'formal-handoff' ? JSON.stringify({ handoffs: [], facts: [] }) : '桩回包';

async function systemOf(task, input, trace) {
  let seen = '';
  const transport = async (_endpoint, request) => {
    seen = JSON.parse(request.body).messages[0].content;
    return Response.json({ id: 'stub', choices: [{ message: { content: replyFor(task) }, finish_reason: 'stop' }] });
  };
  await runModel(config, task, input, undefined, trace, transport);
  return seen;
}

test('正文写法提示：版本、长度与关键约束齐全', () => {
  assert.ok(Number.isInteger(PROSE_STYLE_GUIDE_VERSION) && PROSE_STYLE_GUIDE_VERSION > 0);
  assert.equal(typeof proseStyleGuide, 'string');
  assert.ok(proseStyleGuide.length > 300 && proseStyleGuide.length <= 1400);
  for (const part of ['以这些输入为准', '作者写作规则优先于本组默认写法', '破折号要克制', '动作与物件', '不越出视角', '全知叙述或说书腔', '比喻要么有画面，要么删', '换质感，不换同义词', '例外：', '不得照抄']) {
    assert.ok(proseStyleGuide.includes(part), '缺少：' + part);
  }
});

test('正文写法模块保留上游 MIT 出处与许可声明，许可不进提示', () => {
  const source = readFileSync(new URL('../src/manuscript/prose-style-guide.mjs', import.meta.url), 'utf8');
  for (const part of ['https://github.com/chy90607002-byte/novel-humanizer-zh', 'Copyright (c) 2026 Eleven0609', 'MIT License', 'Permission is hereby granted']) {
    assert.ok(source.includes(part), '缺少：' + part);
  }
  assert.equal(proseStyleGuide.includes('MIT License'), false);
  assert.equal(proseStyleGuide.includes('Copyright (c)'), false);
});

test('正式档注入正文写法并补写作规则提示，顺序在文风与续写约束之后', async () => {
  const system = await systemOf('formal-chapter', { part: 1, parts: 1, writingRules: ['只用短句'] });
  const styleAt = system.indexOf(proseStyleGuide);
  assert.ok(styleAt > system.indexOf('正文会经过自动文笔质控检查'), '正文写法应在文风与续写约束之后');
  assert.ok(system.includes('输入里的 writingRules 是作者为本部作品设定的写作规则'));
  const withoutRules = await systemOf('formal-chapter', { part: 1, parts: 1 });
  assert.ok(withoutRules.includes(proseStyleGuide));
  assert.equal(withoutRules.includes('输入里的 writingRules 是作者为本部作品设定的写作规则'), false);
});

test('自由写作 draft 注入正文写法，位于连贯性约束之后、写作规则提示之前', async () => {
  const system = await systemOf('draft', { sceneBrief: { pov: '阿青' }, writingRules: ['只用短句'] });
  const guideAt = system.indexOf(proseStyleGuide);
  assert.ok(guideAt > system.indexOf('若输入含场景简报'));
  assert.ok(system.indexOf('输入里的 writingRules 是作者为本部作品设定的写作规则') > guideAt);
  const withoutRules = await systemOf('draft', {});
  assert.ok(withoutRules.includes(proseStyleGuide));
  assert.equal(withoutRules.includes('输入里的 writingRules 是作者为本部作品设定的写作规则'), false);
});

const excluded = ['formal-prepare', 'formal-prose-repair', 'formal-handoff', 'trial-chapter', 'outline', 'extract', 'brainstorm', 'dialogue', 'intro', 'bootstrap', 'review', 'rule-complete', 'rule-polish', 'facts'];
for (const task of excluded) {
  test('任务 ' + task + ' 不注入正文写法', async () => {
    const system = await systemOf(task, { part: 1, sceneBrief: {}, writingRules: ['只用短句'] });
    assert.equal(system.includes(proseStyleGuide), false);
  });
}

test('修订 revise 仍保留写作规则提示但不注入正文写法', async () => {
  const system = await systemOf('revise', { sceneBrief: {}, writingRules: ['只用短句'] });
  assert.equal(system.includes(proseStyleGuide), false);
  assert.ok(system.includes('输入里的 writingRules 是作者为本部作品设定的写作规则'));
});

test('正文修复提示写明只改命中句段、不编造事实，并优先遵守作者写作规则', async () => {
  const system = await systemOf('formal-prose-repair', { targets: [{ paragraph: 2, text: '他不是来道歉的，是来收账的。' }], writingRules: ['只用短句'] });
  assert.ok(system.includes('只改写 targets 里命中规则的问题句段'));
  assert.ok(system.includes('不改未命中的句子和其他段落，不重写整章'));
  assert.ok(system.includes('不补写没有依据的信息'));
  assert.ok(system.includes('作者写作规则优先'));
  assert.ok(system.includes('输入里的 writingRules 是作者为本部作品设定的写作规则'));
  assert.equal(system.includes(proseStyleGuide), false);
});

test('调用记录分块包含正文写法且拼接等于完整 system', async () => {
  let row;
  const trace = { enabled: () => true, start: value => { row = value; return 'trace-1'; }, finish: () => {}, warn: () => {} };
  await systemOf('formal-chapter', { part: 1, parts: 1 }, trace);
  assert.ok(row.systemParts.some(part => part.label === '正文写法' && part.text === proseStyleGuide));
  assert.equal(row.systemParts.map(part => part.text).join('\n'), row.system);
});

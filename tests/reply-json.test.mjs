import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseReplyJson } from '../src/model-access/reply-json.js';

test('容错代码围栏、前后说明文字与未转义换行', () => {
  const fenced = parseReplyJson('以下是结果：\n\`\`\`json\n{"result":{"text":"第一行\n第二行"}}\n\`\`\`\n请查收。');
  assert.deepEqual(fenced.value, { result: { text: '第一行\n第二行' } });

  const explained = parseReplyJson('说明在前 {"result":{"title":"潮门","note":"保留「书名号」"}} 说明在后');
  assert.deepEqual(explained.value, { result: { title: '潮门', note: '保留「书名号」' } });
});

test('容错全角引号与全角标点，保留正文里的「」', () => {
  const parsed = parseReplyJson('{「result」：{「text」：「进展正常，伏笔仍是「待埋设」。」}}');
  assert.deepEqual(parsed.value, { result: { text: '进展正常，伏笔仍是「待埋设」。' } });
});

test('仍是非法 JSON 时给出位置与原因', () => {
  const truncated = parseReplyJson('{"result":{"text":"半句');
  assert.equal(truncated.error instanceof SyntaxError, true);
  assert.equal(truncated.reason, 'JSON 不完整，可能被截断');
  assert.match(truncated.at, /^第 \d+ 个字符附近$/u);
  assert.match(truncated.detail, /回包 JSON 语法错误：JSON 不完整，可能被截断（第 \d+ 个字符附近）/u);

  const missing = parseReplyJson('{"a":1 "b":2}');
  assert.equal(missing.reason, '缺少逗号、引号或括号不匹配');
  assert.match(missing.detail, /第 \d+ 个字符附近/u);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { nativePlainText, normalizePastedText } from '../src/workspace/clipboard-text.js';

test('普通换行按原生规则归一，不触发自定义插入', () => {
  assert.equal(nativePlainText('甲\r\n乙\r丙\n丁'), '甲\n乙\n丙\n丁');
  assert.equal(normalizePastedText('甲\r\n乙\r丙\n丁'), nativePlainText('甲\r\n乙\r丙\n丁'));
  assert.equal(normalizePastedText('一\n\n\n二'), '一\n\n\n二');
  assert.equal(nativePlainText('甲\r\n乙\n丙', true), '甲 乙 丙');
});

test('清理带格式文本里的不可见字符与不换行空格', () => {
  assert.equal(normalizePastedText('空\u00A0格\u200B\uFEFF止'), '空 格止');
  assert.equal(normalizePastedText('甲\u00A0\r\n乙\u200B'), '甲 \n乙');
  assert.equal(normalizePastedText('👩\u200D💻 与\u00A0字'), '👩\u200D💻 与 字');
  assert.equal(normalizePastedText('甲\u200B\r\n乙', true), '甲 乙');
});

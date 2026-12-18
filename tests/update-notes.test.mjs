import assert from 'node:assert/strict';
import test from 'node:test';
import { parseUpdateNotes } from '../src/workspace/update-notes.mjs';
import { notesText } from '../src/desktop/update/manifest.mjs';

const RAW_LONG = [
  '开书窗口新增素材区，支持识别素材、自由写作导入与首次筹备确认。',
  '新增迁书：导入旧书 TXT 后分析重构方案，支持手改方案字段并在放行后继续写作流程。',
  '新增范本与爽点面板、按章选卡、正文原创性检查与自由档整章重写。',
  '修复正文粘贴并补齐右键编辑菜单，补填自由作品主线与结局，待审稿通过限制与助手入口对齐。',
  '补齐备份兼容、数据隔离与更新发布细节。',
];
const SHORT_FINAL = [
  '开书窗口新增素材区、素材识别、自由写作导入与首次筹备确认。',
  '新增迁书：导入旧书 TXT 分析重构，可手改方案字段、放行续写。',
  '新增范本、爽点面板，按章选卡、正文原创性检查与自由档整章重写。',
  '修复正文粘贴与右键菜单，补填自由作品主线、结局；对齐待审稿限制与助手入口。',
  '补齐备份兼容、数据隔离与更新发布细节。',
];

test('原始 5 条长日志：按行拆 5 条，标题识别且原文不被改写', () => {
  const source = '本次更新：\r\n' + RAW_LONG.map((line) => '• ' + line).join('\r\n');
  const before = String(source);
  const parsed = parseUpdateNotes(source);
  assert.equal(source, before, '不修改传入的 notes 字符串');
  assert.equal(parsed.title, '本次更新');
  assert.deepEqual(parsed.items, RAW_LONG);
  assert.equal(parsed.items.length, 5);
});

test('精简 5 条终稿：保留顺序与标点，首条可折叠其余可展开', () => {
  const parsed = parseUpdateNotes('本次更新：\n' + SHORT_FINAL.map((line) => '- ' + line).join('\n'));
  assert.equal(parsed.title, '本次更新');
  assert.deepEqual(parsed.items, SHORT_FINAL);
  assert.deepEqual(parsed.items.slice(0, 1), [SHORT_FINAL[0]]);
  assert.equal(parsed.items.slice(1).length, 4);
});

test('空、空白、仅标题行：返回空条目，不渲染占位', () => {
  for (const value of ['', '   ', '\n\r\n', '本次更新：', undefined, null, 42]) {
    assert.deepEqual(parseUpdateNotes(value), { title: '本次更新', items: [] });
  }
});

test('普通段落按句末标点分句并保留标点，分号不拆', () => {
  const parsed = parseUpdateNotes('修复导入失败提示；新增失败原因说明。优化窄窗布局！支持取消？保持原文');
  assert.deepEqual(parsed.items, ['修复导入失败提示；新增失败原因说明。', '优化窄窗布局！', '支持取消？', '保持原文']);
});

test('混排列表符号：1.、-、•、1、、1) 均去前缀且不重复', () => {
  const parsed = parseUpdateNotes([
    '本次更新：',
    '1. 第一条',
    '- 第二条',
    '• 第三条',
    '2、第四条',
    '3) 第五条',
    '• ',
    '',
  ].join('\n'));
  assert.equal(parsed.title, '本次更新');
  assert.deepEqual(parsed.items, ['第一条', '第二条', '第三条', '第四条', '第五条']);
});

test('{ title, items } 经 notesText 拼接后可还原分区标题与条目', () => {
  const text = notesText({ title: '本次更新', items: ['第一条', '第二条'] });
  assert.equal(text, '本次更新\n第一条\n第二条');
  assert.deepEqual(parseUpdateNotes(text), { title: '本次更新', items: ['第一条', '第二条'] });
  const plain = notesText({ title: '修复说明', items: ['甲', '乙。丙'] });
  assert.deepEqual(parseUpdateNotes(plain), { title: '修复说明', items: ['甲', '乙。', '丙'] });
});

test('长标题带冒号不吞为分区标题，仍按正文处理', () => {
  const title = '这是一个比较长的标题用于测试不识别成分区标题的情况：';
  const parsed = parseUpdateNotes(title + '\n• 条目一');
  assert.equal(parsed.title, '本次更新');
  assert.deepEqual(parsed.items, [title, '条目一']);
});

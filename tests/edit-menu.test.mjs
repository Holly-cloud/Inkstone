import assert from 'node:assert/strict';
import test from 'node:test';
import { editContextMenuTemplate } from '../src/desktop/edit-menu.mjs';

const labels = (items) => items.map((item) => item.type === 'separator' ? '-' : `${item.label}:${item.role}:${item.enabled}`);

test('可编辑正文提供完整编辑菜单并按可用状态启用', () => {
  const items = editContextMenuTemplate({ isEditable: true, selectionText: '', formControlType: 'text-area', editFlags: { canUndo: true, canRedo: false, canCut: false, canCopy: false, canPaste: true, canSelectAll: true } });
  assert.deepEqual(labels(items), ['撤销:undo:true', '重做:redo:false', '-', '剪切:cut:false', '复制:copy:false', '粘贴:paste:true', '-', '全选:selectAll:true']);
});

test('只读正文有选区时可复制和全选，没有选区时只给全选', () => {
  const selected = editContextMenuTemplate({ isEditable: false, selectionText: '雾是从海上来的', formControlType: 'text-area', editFlags: { canCopy: true, canPaste: false, canSelectAll: true } });
  assert.deepEqual(labels(selected), ['复制:copy:true', '全选:selectAll:true']);
  const empty = editContextMenuTemplate({ isEditable: false, selectionText: '', formControlType: 'text-area', editFlags: { canCopy: false, canPaste: false, canSelectAll: true } });
  assert.deepEqual(labels(empty), ['全选:selectAll:true']);
  assert.equal(empty.some((item) => item.role === 'paste'), false);
});

test('只读单行输入框同样可全选，普通页面空白处不弹菜单，选中的非输入文字可复制', () => {
  assert.deepEqual(labels(editContextMenuTemplate({ isEditable: false, formControlType: 'input-text', editFlags: { canSelectAll: true } })), ['全选:selectAll:true']);
  assert.deepEqual(editContextMenuTemplate({ isEditable: false, selectionText: '', formControlType: 'none', editFlags: { canSelectAll: true } }), []);
  assert.deepEqual(labels(editContextMenuTemplate({ isEditable: false, selectionText: '批注原文', formControlType: 'none', editFlags: { canCopy: true } })), ['复制:copy:true']);
  assert.deepEqual(editContextMenuTemplate({}), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { toolGuide, toolGuideFor, toolMap, validateTool } from '../src/assistant/tools.js';
import { formalProject } from '../src/project/formal-production.js';

const chapter = { id: 'chapter-a' };
const book = { chapters: [chapter], rules: { items: [{ id: 'rule-a' }] } };
const context = { db: { projects: [book] }, book, chapter };
const call = (tool, params) => validateTool({ kind: 'tool', tool, ...params }, context);

test('助手只接受工作区稳定 ID，并在本地分级', () => {
  assert.equal(call('write', { id: chapter.id }).level, 'read');
  assert.equal(call('save-manuscript', { id: chapter.id, fields: { body: '新稿' } }).level, 'write');
  assert.equal(call('rule-save', { id: 'rule-a', fields: { text: '保留人物语气' } }).level, 'write');
  for (const id of [0, '0', 'chapter-b']) assert.throws(() => call('write', { id }), /章节 ID/);
  assert.throws(() => call('rule-toggle', { id: 'rule-b' }), /规则 ID/);
  assert.equal(toolMap.has('focus'), false, '专注模式工具已移除');
});

test('助手拒绝未知工具、缺参、多参、错类型与伪造档位', () => {
  assert.throws(() => call('constructor'), /白名单/);
  assert.throws(() => call('write'), /缺少/);
  assert.throws(() => call('ledger', { level: 'read' }), /未声明/);
  assert.throws(() => call('ledger', { id: 'extra' }), /不接受/);
  assert.throws(() => call('save-manuscript', { id: chapter.id, fields: { body: '新稿', extra: true } }), /未声明/);
  for (const fields of [{}, { body: 1 }, { body: ' ' }]) {
    assert.throws(() => call('save-manuscript', { id: chapter.id, fields }), /body/);
  }
});

test('破坏性动作不会出现在对模型的工具清单，也不能越级执行', () => {
  for (const name of ['clear-data', 'delete-project', 'clear-model-key', 'import', 'import-file', 'migrate']) {
    assert.equal(toolMap.has(name), false);
    assert.equal(toolGuide.split('\n').some((line) => line.startsWith(name + ' ·')), false);
    assert.throws(() => call(name, { level: 'read' }), /破坏性/);
  }
});

test('自由档作品在校验层被拒绝调用 production-*，正式档仍可用准备工具', () => {
  const free = { ...book, id: 'free-book' };
  const productionTools = [...toolMap.keys()].filter((name) => name.startsWith('production-'));
  assert.ok(productionTools.length >= 15, '正式档工具全部纳入校验');
  for (const removed of ['production-adopt', 'production-adopt-all', 'production-finalize', 'production-reopen']) assert.equal(toolMap.has(removed), false, removed + ' 已移除');
  for (const tool of productionTools) {
    assert.throws(() => validateTool({ kind: 'tool', tool, id: free.id }, { book: free, chapter }), /普通（自由档）作品不能调用正式档操作：/u);
  }
  assert.doesNotMatch(toolGuideFor(false), /(^|\n)production-/u);
  assert.match(toolGuideFor(false), /(^|\n)get-chapter ·/u);
  assert.match(toolGuideFor(true), /(^|\n)production-prepare ·/u);
  const formal = formalProject({ title: '合成正式档', genre: '悬疑', premise: '合成前提', intro: '', guide: '' });
  assert.equal(validateTool({ kind: 'tool', tool: 'production-status', id: formal.id }, { book: formal, chapter: formal.chapters[0] }).level, 'read');
});

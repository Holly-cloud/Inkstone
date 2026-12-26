import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis } from '../src/project/formal-production.js';
import { MAX_MATERIAL_BYTES, materialLimitMessage } from '../src/project/material.js';
import { suggestSupplementTargets, supplementDuplicateInfo, supplementEntryIssues, saveSupplement } from '../src/project/supplement.js';
import { addReference, updateReference, removeReference, referencesFingerprint, normalizeReferenceScope } from '../src/project/references.js';

test('补充正文映射：正式档填入空白计划章/追加已有章、写满提示追加续篇、不隐式新建；自由写作可新建', () => {
  const book = formalProject({ title: '补充', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  book.chapters[0].body = '已有正文。';
  book.chapters[0].state = '已完成';
  const sections = [
    { title: '第 1 章', body: '追加到第一章的内容。' },
    { title: '新片段', body: '填入空白计划章的内容。' },
  ];
  const suggested = suggestSupplementTargets(book, sections);
  assert.equal(suggested.formal, true);
  assert.deepEqual(suggested.entries.map((row) => row.mode), ['append', 'fill']);
  assert.equal(suggested.entries[0].chapterId, book.chapters[0].id);
  assert.equal(suggested.entries[1].chapterId, book.chapters[1].id);
  for (const chapter of book.chapters) { chapter.body = '已有'; chapter.state = '已完成'; }
  const full = suggestSupplementTargets(book, [{ title: '无法对应', body: '写满后的补充。' }]);
  assert.equal(full.full, true);
  assert.equal(full.entries[0].mode, 'full');
  assert.match(full.guide, /追加续篇/u);
  const issues = supplementEntryIssues(book, [{ mode: 'new', title: '新章', body: '正式档不能新建章节。' }]);
  assert.match(issues[0], /章节数量已锁定/u);

  const free = { id: 'free', title: '自由写作', chapters: [{ id: 'f1', title: '第一章', body: '旧正文。', version: 2, state: '已完成', history: [] }] };
  const freeSuggested = suggestSupplementTargets(free, [{ title: '新章节', body: '自由写作新内容。' }]);
  assert.equal(freeSuggested.formal, false);
  assert.equal(freeSuggested.entries[0].mode, 'new');
  const saved = saveSupplement(free, [{ mode: 'new', title: '新章节', body: '自由写作新内容。' }]);
  assert.equal(saved.count, 1);
  assert.equal(free.chapters.length, 2);
  assert.equal(free.chapters[1].title, '新章节');
  assert.equal(free.chapters[1].body, '自由写作新内容。');
  assert.equal(free.chapters[1].state, '已完成');
});

test('重复与相似检测：完全重复默认跳过、高相似列出段落、同名不同内容提示差异', () => {
  const book = formalProject({ title: '去重', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  const text = '许灯把缺页藏进衣袋，转身走进雨里。宁舟在码头等他，灯影摇晃。';
  book.chapters[0].body = text;
  const exact = supplementDuplicateInfo(book, { title: '第 1 章', body: text });
  assert.equal(exact.exact.length, 1);
  assert.equal(exact.exact[0].chapterId, book.chapters[0].id);
  assert.equal(exact.exact[0].type, 'chapter');
  const similar = supplementDuplicateInfo(book, { title: '另一章', body: text + '只是多了一句收尾。' });
  assert.ok(similar.similar.length >= 1, '高相似章节被列出');
  assert.ok(similar.similar[0].ratio >= 80);
  const sameTitle = supplementDuplicateInfo(book, { title: '第 1 章', body: '完全不同的另一段正文内容。' });
  assert.equal(sameTitle.sameTitle.length, 1, '章名相同内容不同列出差异');
  book.material = { rawText: text, kind: 'manuscript', usage: 'reference' };
  const material = supplementDuplicateInfo(book, { title: '素材', body: text });
  assert.ok(material.exact.some((row) => row.type === 'material'));
});

test('补充正文原子保存：追加/填入一次提交、版本历史与状态更新、不标 imported.locked、不覆盖作品素材、超 1 MiB 拒绝、失败整体回滚', () => {
  const book = formalProject({ title: '保存', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  const first = book.chapters[0], second = book.chapters[1];
  first.body = '原有第一章正文。';
  first.version = 3;
  first.state = '已完成';
  first.proseCheck = { findings: [] };
  book.material = { version: 1, kind: 'manuscript', usage: 'reference', rawText: '作品素材原文不动。' };
  const beforeMaterial = JSON.stringify(book.material);
  const saved = saveSupplement(book, [
    { mode: 'append', chapterId: first.id, body: '追加段一。' },
    { mode: 'fill', chapterId: second.id, body: '填入第二章的正文。' },
  ]);
  assert.deepEqual(saved.chapters, [first.id, second.id]);
  assert.equal(first.body, '原有第一章正文。\n\n追加段一。');
  assert.equal(first.version, 4, '版本递增');
  assert.equal(first.history[0].label, '补充正文前');
  assert.equal(first.history[0].body, '原有第一章正文。');
  assert.equal(first.state, '已完成');
  assert.equal(first.proseCheck, undefined);
  assert.equal(first.supplement.mode, 'append');
  assert.equal(first.imported, undefined, '不把任意补章标为 imported.locked');
  assert.equal(second.body, '填入第二章的正文。');
  assert.equal(second.version, 1);
  assert.equal(second.state, '已完成');
  assert.equal(second.supplement.mode, 'fill');
  assert.equal(JSON.stringify(book.material), beforeMaterial, '作品素材原文不被追加或改写');

  // 多章一次提交失败整体回滚：第 2 项无效时第 1 项也不落盘
  const versionBefore = first.version;
  const bodyBefore = first.body;
  assert.throws(() => saveSupplement(book, [
    { mode: 'append', chapterId: first.id, body: '不该保存的追加。' },
    { mode: 'fill', chapterId: first.id, body: '目标已有正文，不能填入。' },
  ]), /不能按「填入空白章」保存/u);
  assert.equal(first.version, versionBefore);
  assert.equal(first.body, bodyBefore, '失败整体回滚');

  // 单次提交超过 1 MiB 拒绝并显示实际字节
  const tooBig = 'a'.repeat(MAX_MATERIAL_BYTES + 1);
  assert.throws(() => saveSupplement(book, [{ mode: 'append', chapterId: first.id, body: tooBig }]), (error) => error.message.includes('1 MiB 上限') && error.message.includes(String(MAX_MATERIAL_BYTES + 1)));
  assert.equal(first.body, bodyBefore);
  assert.equal(supplementEntryIssues(book, [{ mode: 'skip' }]).length, 0);
});

test('补充范文数据模型：1 MiB/摘要 6 KiB/范围不含 rules/更新与删除/指纹进入 formalBasis', () => {
  const book = formalProject({ title: '范文', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  assert.equal(referencesFingerprint(book), '');
  const basisBefore = formalBasis(book);
  const ref = addReference(book, { title: '第一篇', rawText: '范文正文一。', summary: '写法参考', scope: ['extras'] });
  assert.deepEqual(ref.scope, ['extras']);
  assert.ok(ref.id.startsWith('ref-'));
  assert.notEqual(formalBasis(book), basisBefore, '范文纳入准备依据指纹');
  const updated = updateReference(book, ref.id, { title: '第一篇改', rawText: '范文正文一改。', scope: ['extras', 'outline', 'rules'] });
  assert.equal(updated.title, '第一篇改');
  assert.deepEqual(updated.scope, ['extras', 'outline']);
  assert.equal(updated.createdAt, ref.createdAt);
  assert.notEqual(updated.updatedAt, undefined);
  assert.throws(() => updateReference(book, ref.id, { title: 'x', rawText: 'a'.repeat(MAX_MATERIAL_BYTES + 1) }), /1 MiB 上限/u);
  assert.throws(() => updateReference(book, ref.id, { title: 'x', rawText: '正文', summary: 'a'.repeat(6 * 1024 + 1) }), /6 KiB/u);
  for (let i = 0; i < 19; i++) addReference(book, { title: '范文' + i, rawText: '范文' + i, scope: ['extras'] });
  assert.equal(book.references.length, 20);
  assert.throws(() => addReference(book, { title: '第21份', rawText: '超出数量' }), /最多保存 20 份/u);
  assert.equal(removeReference(book, ref.id), true);
  assert.equal(book.references.length, 19);
  assert.deepEqual(normalizeReferenceScope(['rules']), ['extras']);
});

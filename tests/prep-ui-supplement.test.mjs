import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalCanDraft } from '../src/project/formal-production.js';
import { capabilityPolicy, capabilityState } from '../src/workspace/capability-policy.js';
import { prepRereadHeaderHtml, prepUpdatePanelHtml, supplementDialogHtml, extrasReferencesHtml } from '../src/project/prep-update-view.js';
import { addReference } from '../src/project/references.js';
import { parseBackup } from '../src/project-transfer/backup.js';
import { materialFromInput } from '../src/project/material.js';

function pendingProposal(overrides = {}) {
  return {
    id: 'p1', batchId: 'b1', group: 'people', op: 'set', targetType: 'entry', targetId: 'lead', field: 'character.voice',
    value: '低而稳', quote: '许灯把缺页藏进衣袋。', certainty: 'explicit', reason: '正文台词', confidence: 0.9,
    source: { type: 'chapter', chapterId: 'c1', revision: 1, chunkIndex: 0, chunkCount: 1 },
    planVersion: 1, status: 'pending', conflict: true, conflictOrigin: 'manual', applicable: true, baseValue: '作者手写声线', baseOrigin: 'manual', createdAt: '2026-12-26T00:00:00.000Z',
    ...overrides,
  };
}
function bookWithProposals() {
  const book = formalProject({ title: '面板', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  book.entries = [{ id: 'lead', group: '人物', name: '许灯', label: '', description: '港务抄写员', character: { anchor: '谨慎', voice: '作者手写声线', arc: '学会越权' } }];
  book.prepProvenance = { 'people:entry:lead:character.voice': { origin: 'manual', updatedAt: '2026-12-26T00:00:00.000Z' } };
  book.prepProposals = [
    pendingProposal(),
    pendingProposal({ id: 'p2', group: 'story', targetType: 'book', targetId: '', field: 'intro', value: '推断简介', certainty: 'inferred', inferred: true, conflict: false, conflictOrigin: '', baseValue: '', baseOrigin: 'empty' }),
    pendingProposal({ id: 'p3', group: 'outline', targetType: 'outline', targetId: book.chapters[0].id, field: 'beat', value: '重读更新', conflict: false, conflictOrigin: '', baseValue: '', baseOrigin: 'empty' }),
  ];
  book.prepObservations = [{ id: 'obs1', source: { type: 'chapter', id: book.chapters[0].id, revision: 0, chunkIndex: 0, quote: '许灯把缺页藏进衣袋。' }, text: '用短句推进紧张感', reason: '句式', confidence: 0.7, createdAt: '2026-12-26T00:00:00.000Z', status: 'candidate' }];
  return book;
}

test('写作准备更新宽面板：五组筛选无写作规则；手写冲突、推断、范文提案与批量覆盖二次确认结构', () => {
  const book = bookWithProposals();
  const html = prepUpdatePanelHtml(book, { status: 'all', group: 'all' }, { failed: [{ label: '第 3 章', reason: '模型失败' }], sourceLabel: '第 1 章' });
  assert.match(html, /写作准备更新/u);
  assert.match(html, /自动应用 0/u);
  assert.match(html, /待确认 2/u);
  assert.match(html, /推断待确认 1/u);
  assert.match(html, /未完成章 1/u);
  assert.match(html, /1 章未完成，可重试/u);
  for (const label of ['① 本章怎么写', '② 作品与世界', '③ 人物与关系', '④ 伏笔与承接', '⑥ 补充参考']) assert.ok(html.includes(label), '包含组筛选：' + label);
  assert.equal(html.includes('⑤ 写作规则'), false, '面板不出现写作规则组');
  assert.equal(html.includes('data-value="rules"'), false, '没有写作规则筛选');
  assert.match(html, /手写/u);
  assert.match(html, /推断 · 需确认/u);
  assert.match(html, /以新正文为准（覆盖 1 项手写）/u);
  assert.match(html, /写法观察/u);
  assert.match(html, /填入写作规则…/u);
  assert.match(html, /编辑合并/u);
  assert.match(html, /正文 · 第 1 章/u);
  // 状态/组筛选
  const inferredOnly = prepUpdatePanelHtml(book, { status: 'inferred', group: 'all' });
  assert.ok(inferredOnly.includes('推断简介'));
  assert.equal(inferredOnly.includes('低而稳'), false);
  const extrasOnly = prepUpdatePanelHtml(book, { status: 'all', group: 'extras' });
  assert.ok(extrasOnly.includes('写法观察'));
  assert.equal(extrasOnly.includes('低而稳'), false);
  // 批量覆盖二次确认 alertdialog
  const alertHtml = prepUpdatePanelHtml(book, { status: 'all', group: 'all', alertOpen: true, selected: new Set(['p1']) });
  assert.match(alertHtml, /role="alertdialog"/u);
  assert.match(alertHtml, /以新正文为准/u);
  assert.match(alertHtml, /覆盖后可撤销，后续再手改的字段不会回退/u);
  assert.match(alertHtml, /确认覆盖（1 项）/u);
  // 范文提案：来源标签与保留当前
  const refBook = bookWithProposals();
  refBook.prepProposals.push(pendingProposal({ id: 'p4', source: { type: 'reference', referenceId: 'ref-1', title: '写法范文', revision: 'r1', chunkIndex: 0, chunkCount: 1 }, conflict: true, applicable: false, issue: '当前值来自手写，范文优先级更低，已保留当前值。' }));
  const refHtml = prepUpdatePanelHtml(refBook, { status: 'all', group: 'all' });
  assert.match(refHtml, /范文提案/u);
  assert.match(refHtml, /范文 · 写法范文/u);
  assert.match(refHtml, /已保留当前值/u);
  const emptyHtml = prepUpdatePanelHtml(formalProject({ title: '空', genre: '', premise: '' }, 'formal20'), { status: 'all', group: 'all' });
  assert.match(emptyHtml, /没有需要更新的写作准备/u);
});

test('顶栏 AI 重读按钮：无改动无计费提示；有改动显示章数/字数/预计次数与计费提示；运行中禁用', () => {
  const book = formalProject({ title: '顶栏', genre: '', premise: '' }, 'formal20');
  const none = prepRereadHeaderHtml(book);
  assert.match(none, /data-action="prep-reread"/u);
  assert.match(none, />AI 重读</u);
  assert.equal(none.includes('计费'), false);
  book.chapters[0].body = '许灯把缺页藏进衣袋。';
  book.chapters[0].version = 1;
  const withChange = prepRereadHeaderHtml(book);
  assert.match(withChange, /AI 重读 · 1 章待重读（约 \d+ 字 · 预计 1 次模型调用）/u);
  assert.match(withChange, /将调用模型，可随时取消；已发出的请求仍可能计费/u);
  const running = prepRereadHeaderHtml(book, { running: true, progress: '第 1/1 章 · 第 1/1 块' });
  assert.match(running, /disabled/u);
  assert.match(running, /第 1\/1 章 · 第 1\/1 块/u);
});

test('补充材料弹窗：补充正文映射与范文范围（默认仅⑥、⑤置灰不可选、保存并分析/仅保存）', () => {
  const book = formalProject({ title: '弹窗', genre: '', premise: '' }, 'formal20');
  const bodyHtml = supplementDialogHtml(book, { tab: 'body', bodyText: '第 1 章 新章\n许灯把缺页藏进衣袋。', bodyEntries: [{ sectionIndex: 0, title: '第 1 章 新章', body: '许灯把缺页藏进衣袋。', mode: 'append', chapterId: book.chapters[0].id, duplicate: { exact: [], similar: [], sameTitle: [] } }] });
  assert.match(bodyHtml, /补充正文/u);
  assert.match(bodyHtml, /补充范文/u);
  assert.match(bodyHtml, /追加已有章末尾/u);
  assert.match(bodyHtml, /填入空白计划章/u);
  assert.equal(bodyHtml.includes('新建章节'), false, '正式档不提供隐式新建章节');
  assert.match(bodyHtml, /保存正文/u);
  const refHtml = supplementDialogHtml(book, { tab: 'reference', refText: '范文正文', refScope: ['extras'] });
  assert.match(refHtml, /仅保存/u);
  assert.match(refHtml, /保存并分析/u);
  assert.match(refHtml, /data-ref-scope="extras" checked/u);
  assert.match(refHtml, /⑤ 写作规则（不参与范文分析）/u);
  assert.match(refHtml, /<input type="checkbox" disabled>/u);
  assert.equal(refHtml.includes('data-ref-scope="rules"'), false);
  // 自由写作允许新建章节
  const free = { id: 'f', title: '自由', chapters: [{ id: 'f1', title: '第一章', body: '', version: 0 }] };
  const freeHtml = supplementDialogHtml(free, { tab: 'body', bodyText: '自由正文', bodyEntries: [{ sectionIndex: 0, title: '自由正文', body: '自由正文', mode: 'new', chapterId: '', duplicate: { exact: [], similar: [], sameTitle: [] } }] });
  assert.match(freeHtml, /新建章节/u);
  // 06 作品素材卡：无素材也显示补充入口
  const extras = extrasReferencesHtml(book, { locked: false, material: null });
  assert.match(extras, /补充正文/u);
  assert.match(extras, /补充范文/u);
  const ref = addReference(book, { title: '范文一', rawText: '范文内容。', scope: ['extras'] });
  const withRef = extrasReferencesHtml(book, { locked: false, material: { kindLabel: '已有正文', chars: 10, sectionCount: 1, unit: '章' } });
  assert.match(withRef, /查看原文/u);
  assert.match(withRef, /分析范文/u);
  assert.ok(withRef.includes(ref.id));
});

test('写作准备完成前开放正文编辑/补充：编辑资格与生成资格解耦；生成资格保持受限', () => {
  const book = formalProject({ title: '未完成准备', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  assert.equal(formalCanDraft(book), false, '写作准备未完成时不能生成');
  const state = capabilityState(book, book.chapters[0], { desktop: true });
  assert.equal(capabilityPolicy('workspace-write', state).visible, true, '有章节即可编辑/补充正文');
  const single = capabilityPolicy('production-single', state, 'formal');
  assert.equal(single.allowed, false, '生成本章仍要求写作准备完成');
  assert.equal(capabilityPolicy('workspace-write', capabilityState(book, null)).visible, false, '没有章节时不显示正文编辑区');
});

test('备份往返：references / prepProvenance / prepProposals / prepHistory / prepObservations / prepReread / supplement 与素材 1 MiB 保留；规则组提案拒收', () => {
  const book = formalProject({ title: '备份新字段', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const chapter = book.chapters[0];
  chapter.body = '许灯把缺页藏进衣袋。';
  chapter.version = 2;
  chapter.state = '已完成';
  chapter.prepReread = { bodyFingerprint: 'abcdef0123456789', version: 2, planVersion: 0, at: '2026-12-26T00:00:00.000Z', proposalBatchId: 'b1' };
  chapter.supplement = { at: '2026-12-26T00:00:00.000Z', source: 'supplement', mode: 'append', chars: 10 };
  book.references = [addReference(book, { title: '范文甲', rawText: '范文正文。', summary: '摘要', scope: ['extras', 'continuity'] })];
  book.prepProvenance = { 'people:entry:lead:character.voice': { origin: 'manual', updatedAt: '2026-12-26T00:00:00.000Z', cleared: false } };
  book.entries = [...(book.entries ?? []), { id: 'entry-north', group: '世界观', name: '北坡灯塔', label: '地点', description: '旧灯塔', aliases: ['灯塔'] }];
  const storedProposal = pendingProposal({ id: 'pp1', source: { type: 'chapter', chapterId: chapter.id, revision: 2, chunkIndex: 0, chunkCount: 1 } });
  storedProposal.reconcile = { pairId: 'pair-1', kind: 'existing', verdict: 'uncertain', explicit: false, action: 'pending', alias: '灯塔', reason: '可能同一个', targetId: 'entry-north', targetName: '北坡灯塔', newName: '灯塔' };
  book.prepProposals = [storedProposal];
  book.prepHistory = [{ id: 'h1', at: '2026-12-26T00:00:00.000Z', batchId: 'b1', source: { type: 'chapter' }, planVersionBefore: 0, planVersionAfter: 0, entries: [{ key: 'people:entry:lead:character.voice', group: 'people', targetType: 'entry', targetId: 'lead', field: 'character.voice', before: '旧声线', after: '低而稳', appliedBy: 'auto', proposalId: 'pp1' }] }];
  book.prepObservations = [{ id: 'obs1', source: { type: 'chapter', id: chapter.id, revision: 2, chunkIndex: 0, quote: '许灯把缺页藏进衣袋。' }, text: '短句推进', reason: '观察', confidence: 0.7, createdAt: '2026-12-26T00:00:00.000Z', status: 'candidate' }];
  book.material = materialFromInput({ rawText: 'a'.repeat(400 * 1024), kind: 'outline' });
  const parsed = parseBackup(JSON.stringify(book));
  const restored = parsed.projects[0];
  assert.equal(restored.references[0].title, '范文甲');
  assert.deepEqual(restored.references[0].scope, ['extras', 'continuity']);
  assert.equal(restored.prepProvenance['people:entry:lead:character.voice'].origin, 'manual');
  assert.equal(restored.prepProposals[0].id, 'pp1');
  assert.equal(restored.prepProposals[0].reconcile.action, 'pending');
  assert.equal(restored.prepProposals[0].reconcile.targetId, 'entry-north');
  assert.deepEqual(restored.entries.find((entry) => entry.id === 'entry-north').aliases, ['灯塔']);
  assert.equal(restored.prepHistory[0].entries[0].after, '低而稳');
  assert.equal(restored.prepObservations[0].text, '短句推进');
  assert.equal(restored.chapters[0].prepReread.bodyFingerprint, 'abcdef0123456789');
  assert.equal(restored.chapters[0].supplement.mode, 'append');
  assert.ok(restored.material.rawText.length === 400 * 1024, '超过旧 256 KiB 的素材在新版本正常往返');
  // 畸形/规则组提案拒收整份备份
  const bad = structuredClone(book);
  bad.prepProposals = [pendingProposal({ group: 'rules', field: 'text' })];
  assert.throws(() => parseBackup(JSON.stringify(bad)), /格式无效/u);
  const badRef = structuredClone(book);
  badRef.references[0].rawText = 'a'.repeat(1024 * 1024 + 1);
  assert.throws(() => parseBackup(JSON.stringify(badRef)), /格式无效/u);
});

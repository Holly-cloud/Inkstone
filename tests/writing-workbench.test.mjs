import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { buildPlannedHandoffs, formalWritingInput, writingInputSummary } from '../src/project/formal-writing.js';
import { writingWorkbench, WORKBENCH_GROUPS } from '../src/project/writing-workbench.js';
import { workbenchPage, workbenchMigrationStage, migrationArchiveDrawer } from '../src/project/workbench-view.js';
import { formationTestBook } from './helpers/workbench-fixture.mjs';
import { migrationProject } from '../src/book-migration/migration-model.mjs';

const FORBIDDEN = /土壤|农作物|生长|修剪|待审稿|通过审阅|退回重写|微调待审稿|收口本批/u;

test('写作台聚合器只读派生六组直接输入：与正式起稿共用同一套摘要与筛选', () => {
  const { book } = formationTestBook();
  const snapshot = structuredClone(book);
  const before = JSON.stringify(book);
  const wb = writingWorkbench(book, book.chapters[1].id);
  assert.equal(JSON.stringify(book), before, '聚合器不改作品数据');
  assert.deepEqual(wb.groups.map((g) => g.name), WORKBENCH_GROUPS.map((g) => g.name));
  assert.deepEqual(wb.groups.map((g) => g.scope), ['仅本章', '全书共用', '全书共用', '自动提取', '全书共用', '按预算进入']);
  assert.equal(wb.formal, true);
  assert.equal(wb.released, true);
  assert.equal(wb.chapterIndex, 2);
  assert.equal(wb.outline.beat, book.production.plan.outlines[1].beat);
  assert.equal(wb.outline.povId, 'lead');
  assert.equal(wb.outline.placeId, 'port');
  assert.equal(wb.groups.find((g) => g.id === 'rules').brief, '启用 1 / 2 条');
  assert.match(wb.groups.find((g) => g.id === 'continuity').brief, /1 条伏笔 · 1 条事实/);
  assert.equal(wb.edits, false);
  assert.equal(wb.locked, false);
  // 与真实 formalWritingInput 同源：资料库、场景简报、规则、事实一致
  const batch = { id: 'b1', planVersion: 1, chapterIds: book.chapters.map((c) => c.id), cursor: 0, state: 'running', usedCalls: 0, callLimit: 30, chapterUsed: 0, perChapterLimit: 10, parts: [], rewrite: false };
  const input = formalWritingInput(book, book.chapters[1], batch);
  const summary = writingInputSummary(book, book.chapters[1]);
  assert.deepEqual(summary.currentLibrary, input.currentLibrary);
  assert.deepEqual(summary.scene, input.sceneBrief);
  assert.deepEqual(summary.rules, input.writingRules);
  assert.equal(input.writingRules.length, 1);
  assert.equal(input.writingRules[0], '规则一', '停用规则不进入');
  assert.equal(wb.confirmedFacts.length, 1);
  assert.equal(wb.pendingFacts.length, 0);
  assert.equal(wb.sceneFacts.length, 1);
  // 作者改资料条目后，视图标出改动并按 writingLibrary 读取
  book.entries[0].description = '作者改过的人物说明';
  const edited = writingWorkbench(book, book.chapters[1].id);
  assert.equal(edited.edits, true);
  assert.match(edited.groups.find((g) => g.id === 'world').brief, /3 条设定/);
  assert.equal(wb.migration.archived, false);
  assert.ok(snapshot.title);
});


test('写作台三栏与可移动中轴标记：窄摘要无输入框，展开态含 6 组、右侧目录条与 02 真实表单', () => {
  const { book } = formationTestBook();
  const wb = writingWorkbench(book, book.chapters[0].id);
  const body = workbenchPage(book, wb, { bodyHtml: '<article class="paper"></article>' });
  assert.match(body, /data-wb-mode="body"/);
  assert.match(body, /class="wb-stage"/);
  const narrow = body.slice(body.indexOf('wb-prep-narrow'), body.indexOf('wb-prep-wide'));
  assert.doesNotMatch(narrow, /<(input|textarea|select)\b/u, '窄摘要不显示输入框');
  assert.equal((narrow.match(/class="wb-rail-item"/g) ?? []).length, 6, '窄摘要列出 6 组');
  assert.match(narrow, /<div class="wb-rail-entry" role="listitem"><button type="button" class="wb-rail-item"/, '列表项容器保留 button 语义');
  assert.doesNotMatch(narrow, /class="wb-rail-item" role="listitem"/);
  const open = (body.match(/class="wb-group is-open" data-wb-group="[^"]+"/g) ?? []).map((row) => row.match(/data-wb-group="([^"]+)"/u)[1]);
  assert.deepEqual(open, ['outline', 'world'], '默认展开 01、02 两组');
  assert.equal((body.match(/class="wb-group-head"/g) ?? []).length, 6);
  assert.equal((body.match(/class="wb-bm-item/g) ?? []).length, 6, '展开态右侧 6 项类别目录');
  assert.match(body, /aria-current="location"/);
  assert.match(body, /01 \/ 06 本章怎么写/);
  assert.match(body, /跳转到 03 人物与关系/);
  assert.match(body, /data-wb-form="outline"/);
  assert.match(body, /data-wb-form="world"/);
  assert.match(body, /name="bookTitle"/);
  assert.match(body, /name="bookGenre"/);
  assert.match(body, /name="bookPremise"/);
  assert.match(body, /name="wbBeat"/);
  assert.match(body, /name="entryDesc:port"/, '02 组展示真实世界条目');
  assert.match(body, /class="wb-body-thumb"/);
  assert.match(body, /wb-body-full/);
  const prep = workbenchPage(book, wb, { bodyHtml: '', mode: 'prep', openGroups: ['outline', 'world', 'people'], activeGroup: 'people' });
  assert.match(prep, /data-wb-mode="prep"/);
  assert.match(prep, /03 \/ 06 人物与关系/);
  assert.match(prep, /class="wb-group is-open" data-wb-group="people"/);
  assert.match(prep, /class="wb-bm-item is-current" data-action="wb-bookmark" data-value="people"/);
  assert.doesNotMatch(body, FORBIDDEN);
  assert.doesNotMatch(prep, FORBIDDEN);
});


test('写作准备展开态布局方案 A：弹性主区、缩略卡只留约定项、长字段舒适度与真实令牌', () => {
  const { book } = formationTestBook();
  const wb = writingWorkbench(book, book.chapters[0].id);
  const prep = workbenchPage(book, wb, { bodyHtml: '', mode: 'prep' });
  assert.match(prep, /class="wb-thumb-card"/);
  assert.match(prep, /class="wb-thumb-mode">写作准备中</);
  assert.match(prep, /class="wb-thumb-chapter">第 1 章</);
  assert.match(prep, /class="wb-thumb-words"/);
  assert.match(prep, /class="wb-thumb-state"/);
  assert.match(prep, /class="wb-thumb-progress" role="progressbar"/);
  assert.match(prep, /class="button primary wb-thumb-back"|wb-thumb-back/);
  assert.doesNotMatch(prep, /wb-back|wb-thumb-excerpt|wb-thumb-tip|wb-thumb-empty|这一章还没有正文|正在查看写作准备|wb-save-sub/u);
  assert.doesNotMatch(prep, /保存后在下一次生成或重写本章时读取|修改保存后，下一次生成或重写本章时读取|改动保存后，下一次生成或重写本章时读取/u);
  assert.match(prep, /只列直接参与正文生成的资料。/);
  assert.match(prep, /class="wb-axis-fold"[^>]*aria-expanded="false"/);
  const css = fs.readFileSync(new URL('../src/workspace/ui/pages/workbench.css', import.meta.url), 'utf8');
  for (const warm of ['#f0eeeb', '#fbfaf7', '#fffdf9', '#f7f4ee', '#fbf9f5', '#f1eee8', '#edeae5', '#ecd9b8', '#7a5729', '#fffdfb', '#faf8f4']) assert.equal(css.includes(warm), false, '不得保留旧暖色 ' + warm);
  assert.match(css, /--wb-thumb-w: 208px/);
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) var\(--wb-axis-w\) var\(--wb-thumb-w\)/);
  assert.match(css, /\.wb-form \.ui-textarea\[name="wbBeat"\] \{ min-height: 136px; \}/);
  assert.match(css, /field-sizing: content/);
  assert.match(css, /max-width: 1279px/);
  assert.match(css, /max-width: 999px/);
  assert.match(css, /max-width: 619px/);
  assert.match(css, /input::placeholder \{ color: var\(--wb-muted\); \}/);
});

test('写作台聚合器标明准备锁、待复核事实与迁书归档蓝图约束', () => {
  const { book, migration } = formationTestBook({ migration: true });
  book.chapters[0].state = '已完成';
  book.chapters[0].body = '线索就在账本里。她把手停在那一页。';
  book.facts.push({ id: 'f-pending', chapterId: book.chapters[0].id, revision: 2, kind: '物品', claim: '待复核事实', quote: '不在正文里的句子', scope: '不限视角', knownBy: [], subjectIds: [], threadId: '' });
  const wb = writingWorkbench(book, book.chapters[0].id, { busy: true });
  assert.equal(wb.locked, true);
  assert.match(wb.lockMessage, /本批结束后即可编辑筹备内容/);
  assert.equal(wb.pendingFacts.length, 1);
  assert.equal(wb.confirmedFacts.length, 1);
  assert.equal(wb.migration.is, true);
  assert.equal(wb.migration.archived, true);
  assert.equal(wb.migration.ready, true);
  assert.ok(wb.migrationSlot);
  assert.equal(wb.migrationSlot.function, '推进');
  assert.equal(wb.migrationSlot.sourceRange[0], 1);
  const html = workbenchPage(book, wb, {
    bodyHtml: '<div class="stub-body"></div>',
    activeGroup: 'extras',
    archiveOpen: true,
    archiveVm: { chapters: [{ index: 0, title: '旧书首页', words: 100 }] },
  });
  assert.match(html, /写作准备/);
  assert.match(html, /第 1 章的写作准备/);
  assert.match(html, /本章怎么写/);
  assert.match(html, /来源旧书蓝图|来自旧书蓝图/);
  assert.match(html, /旧书参考/);
  assert.match(html, /已归档/);
  assert.match(html, /旧书原文与分章索引/);
  assert.match(html, /只读保留/);
  assert.doesNotMatch(html, FORBIDDEN);
  assert.doesNotMatch(html, /通过审阅|待审稿|退回重写|approve-chapter|return-draft/u);
});

test('写作台视图文案只用直白产品用语，迁书进行中走临时入口', () => {
  const { book, migration, migrationLive } = formationTestBook({ migration: true });
  const wb = writingWorkbench(book, book.chapters[0].id);
  const html = workbenchPage(book, wb, { bodyHtml: '<article class="paper"></article>', activeGroup: 'continuity' });
  for (const text of ['写作准备', '正文', '和 AI 改稿', '章节操作', '上游筹备与生成过程', '自动提取', '本章怎么写', '作品与世界', '人物与关系', '伏笔与承接', '写作规则', '补充参考']) {
    assert.ok(html.includes(text), text);
  }
  assert.doesNotMatch(html, FORBIDDEN);
  assert.match(workbenchMigrationStage(book, '<div id="migration-card"></div>', wb), /新建阶段/);
  const archive = migrationArchiveDrawer(book, { chapters: [] }, wb);
  assert.match(archive, /旧书参考/);
  assert.match(archive, /蓝图映射与新书设定/);
  assert.match(archive, /保留的旧书数据（只读）/);
  assert.doesNotMatch(archive, FORBIDDEN);
  assert.ok(migration && migrationLive);
});

test('自由作品同样渲染写作台且不显示待审稿或旧审批入口', () => {
  const { book } = formationTestBook({ formal: false });
  book.production = undefined;
  const wb = writingWorkbench(book, book.chapters[0].id);
  assert.equal(wb.formal, false);
  const html = workbenchPage(book, wb, { bodyHtml: '<article class="paper"></article>', activeGroup: 'outline' });
  assert.match(html, /写作准备/);
  assert.match(html, /目标字数/);
  assert.doesNotMatch(html, FORBIDDEN);
});

test('遵循旧书规模的新书尚无章节时聚合与迁书入口不报错', () => {
  const book = migrationProject({ title: '遵循原书规模试作', genre: '', intro: '', guide: '' }, 'migrationSource');
  assert.equal(book.chapters.length, 0);
  const wb = writingWorkbench(book, '');
  assert.equal(wb.chapter, null);
  assert.equal(wb.migration.is, true);
  assert.equal(wb.migration.archived, false);
  assert.equal(wb.groups.length, WORKBENCH_GROUPS.length);
  const html = workbenchMigrationStage(book, '<div id="migration-card"></div>', wb);
  assert.match(html, /新建阶段/);
  assert.doesNotMatch(html, FORBIDDEN);
});

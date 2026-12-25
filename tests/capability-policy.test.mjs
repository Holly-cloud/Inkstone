import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capabilityPolicy, capabilityState } from '../src/workspace/capability-policy.js';
import { formalProject, preparationLockMessage } from '../src/project/formal-production.js';
import { seed } from '../src/project/example-project.js';
import { outlinePage } from '../src/chapters/chapter-views.js';
import { writingWorkbench } from '../src/project/writing-workbench.js';
import { workbenchPage } from '../src/project/workbench-view.js';
import { libraryPage } from '../src/story-library/library-view.js';
import { threadsPage } from '../src/foreshadowing/thread-view.js';
import { contextDock } from '../src/manuscript/chapter-context-view.js';

test('正式筹备编辑入口可按统一锁禁用，窗口与导航不锁', () => {
  const book = formalProject({ title: '能力矩阵', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  book.production.plan = { planVersion: 1, status: 'confirmed', outlines: [] };
  book.production.planVersion = 1;
  book.production.phase = 'ready';
  const idle = capabilityState(book, book.chapters[0], { desktop: true });
  for (const name of ['edit-project', 'edit-entry', 'edit-thread', 'prep-edit']) {
    const decision = capabilityPolicy(name, idle);
    assert.equal(decision.allowed, true, name);
  }
  book.production.writingBatch = { id: 'w', planVersion: 1, chapterIds: [book.chapters[0].id], cursor: 0, state: 'running', usedCalls: 0, callLimit: 10, chapterUsed: 0, perChapterLimit: 5, parts: [] };
  const locked = capabilityState(book, book.chapters[0], { desktop: true });
  assert.equal(locked.editLocked, true);
  for (const name of ['edit-project', 'edit-entry', 'edit-thread', 'prep-edit']) {
    const decision = capabilityPolicy(name, locked);
    assert.equal(decision.allowed, false, name);
    assert.equal(decision.message, preparationLockMessage, name);
  }
  for (const name of ['home', 'switcher', 'open-project', 'navigate', 'prep-drawer', 'production-pause']) {
    assert.equal(capabilityPolicy(name, locked).allowed, true, name);
  }
  book.production.writingBatch.state = 'paused';
  assert.equal(capabilityState(book, book.chapters[0], { desktop: true }).editLocked, false);
});

test('正式档不再有人工应用入口，准备与正文动作按状态决定', () => {
  const base = { formal: true, desktop: true, draftable: true, hasChapter: true };
  const decide = (name, flags) => capabilityPolicy('production-' + name, { ...base, ...flags }, 'formal');
  assert.equal(decide('release', {}).visible, false);
  assert.equal(decide('append-release', { released: true, hasAppend: true, appendStatus: 'review', errors: [] }).visible, false);
  assert.equal(decide('finalize', { hasBody: true }).visible, false);
  assert.equal(decide('reopen', { finalized: true }).visible, false);
  assert.equal(decide('body', { draftable: true, hasBody: true }).allowed, true, '已完成章节允许直接编辑正文');
  assert.equal(decide('chain', { draftable: false, hasBatch: true }).allowed, true, '未应用时可继续准备');
  assert.equal(decide('run', { phase: 'writing', draftable: true, hasBatch: true }).visible, false, '已应用不再显示批次生成');
  assert.equal(decide('restart', { hasPlan: true }).visible, true, '已应用仍可用当前资料重新生成');
  const writing = capabilityPolicy('production-single', { formal: true, draftable: false, hasChapter: true, canStart: true }, 'formal');
  assert.equal(writing.allowed, false, '新内容未应用前禁用正文生成');
  for (const name of ['approve-chapter', 'return-draft', 'tweak-draft', 'close']) {
    assert.equal(decide(name, { pending: true, resumable: true }).visible, false, name + ' 旧审批入口不再存在');
  }
  const resume = decide('resume', { resumable: true, batchState: 'paused', batchVersionMatches: true });
  assert.equal(resume.allowed, true);
  const append = decide('append', { released: true, hasAppend: false, draftable: true });
  assert.equal(append.allowed, true);
  assert.equal(decide('append', { released: true, hasAppend: false, draftable: false }).allowed, false, '筹备未应用不能追加');
  const cancel = decide('append-cancel', { released: true, hasAppend: true });
  assert.equal(cancel.allowed, true);
});

test('正式资料编辑器可用但章节数与章序锁定，页面入口保留', () => {
  const book = formalProject({ title: '页面入口', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  book.production.phase = 'setup';
  const chapter = book.chapters[0];
  const free = structuredClone(seed.projects[0]);
  const pages = [libraryPage(book, '人物'), threadsPage(book), outlinePage(book), contextDock(book, chapter)];
  assert.equal(pages[2].includes('data-action="edit-project"'), true);
  assert.equal(pages[2].includes('data-action="edit-chapter"'), false, '正式档章纲在准备结果里编辑');
  assert.equal(pages[0].includes('data-action="edit-entry"'), false, '空资料页不出现新建条目按钮');
  assert.match(pages[0], /还没有这类条目/u);
  assert.match(pages[1], /准备内容生成并应用后，如有伏笔安排会在此显示/u);
  assert.match(pages[2], /每章写作安排将在准备完成后显示/u);
  assert.equal(outlinePage(free).includes('data-action="edit-chapter"'), true);
  const formalPage = workbenchPage(book, writingWorkbench(book, chapter.id), { bodyHtml: '' });
  const freePage = workbenchPage(free, writingWorkbench(free, free.chapters[0].id), { bodyHtml: '' });
  assert.equal(formalPage.includes('data-action="add-chapter"'), false);
  assert.equal(freePage.includes('data-action="add-chapter"'), true);
  const capability = capabilityState(book, null, { activeTask: false });
  assert.equal(capabilityPolicy('workspace-write', capability).visible, false);
  assert.equal(capabilityPolicy('workspace-write', { formal: false, draftable: true }).visible, true);
});

test('旧调用次数用尽不再拦截：继续生成与重启仍可用', () => {
  const state = batch => capabilityState({ id: 'b', production: { mode: 'formal60', writingBatch: {
    id: 'w', planVersion: 1, chapterIds: ['c1'], cursor: 0, state: 'paused', parts: [], callLimit: 10, perChapterLimit: 10, usedCalls: 10, chapterUsed: 10, ...batch,
  } } }, null, {});
  const s = state({});
  assert.equal(Object.hasOwn(s, 'budgetSpent'), false);
  assert.equal(capabilityPolicy('production-resume', s).allowed, true, '旧上限用尽也可继续正文生成');
  const fresh = state({ state: 'done', cursor: 1, chapterIds: ['c1'] });
  assert.equal(capabilityPolicy('production-restart', fresh).allowed, true);
});

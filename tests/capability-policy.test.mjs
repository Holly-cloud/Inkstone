import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capabilityPolicy, capabilityState } from '../src/workspace/capability-policy.js';
import { formalProject } from '../src/project/formal-production.js';
import { seed } from '../src/project/example-project.js';
import { chapterPage, chapterDirectory } from '../src/chapters/chapter-views.js';
import { libraryPage } from '../src/story-library/library-view.js';
import { threadsPage } from '../src/foreshadowing/thread-view.js';
import { contextDock } from '../src/manuscript/chapter-context-view.js';

const phases = ['setup', 'plan', 'ready', 'writing'];
const chapters = {
  '未生成': {}, '待审': { pendingDraft: { contextVersion: 4 } },
  '已采纳': { body: '正文', adoption: { snapshotId: 's' } }, '未定稿': { body: '正文' },
  '已定稿': { state: '已完成', body: '正文' }, '追加': { planVersion: 0 },
};
const actions = [
  ['edit-entry', 'library'], ['edit-thread', 'threads'], ['edit-chapter', 'context'], ['edit-thread', 'context'],
  ['edit-chapter', 'chapters'], ['edit-chapter', 'outline'], ['edit-chapter', 'manuscript'],
  ['add-chapter', 'chapters'], ['add-chapter', 'directory'], ['reorder-up', 'chapters'], ['reorder-down', 'outline'],
  ['review-toggle', 'manuscript'], ['restore', 'history'],
];

function fixture(formal, phase, flags) {
  const book = formal ? formalProject({ title: '能力矩阵' }) : structuredClone(seed.projects[0]);
  const chapter = book.chapters[0];
  Object.assign(chapter, { body: '', state: '写作中', version: 1, planVersion: 1 }, flags);
  if (formal) Object.assign(book.production, { phase, planVersion: 1, plan: ['ready', 'writing'].includes(phase) ? { planVersion: 1 } : null });
  return { book, chapter };
}

for (const formal of [false, true]) for (const phase of phases) test('入口矩阵 · ' + (formal ? '正式' : '自由') + ' · ' + phase, () => {
  for (const [status, flags] of Object.entries(chapters)) {
    const { book, chapter } = fixture(formal, phase, flags);
    const state = capabilityState(book, chapter, { desktop: true });
    for (const [action, surface] of actions) {
      const visible = surface !== 'outline' || !action.startsWith('reorder-');
      const clickable = visible && !(formal && surface !== 'history');
      const d = capabilityPolicy(action, state, surface);
      assert.deepEqual([d.visible, d.clickable, d.allowed, d.mismatch], [clickable, clickable, !formal, clickable !== !formal], status + ' ' + action + ' ' + surface);
      assert.equal(Boolean(d.message), formal);
      assert.equal(d.reason + d.nextStep, d.message);
    }
    const eligible = formal && ['ready', 'writing'].includes(phase);
    const done = status === '已定稿', pending = status === '待审', written = ['已采纳', '未定稿'].includes(status);
    for (const [action, visible, allowed] of [
      ['body', written, !done && !pending], ['edit', pending, pending], ['finalize', written, written],
      ['reopen', done, done], ['handoff', done, done], ['rewrite', written || pending, true],
      ['rollback', status === '已采纳', !done && !pending], ['confirm-handoff', false, false],
    ]) {
      const d = capabilityPolicy('production-' + action, state, 'formal');
      assert.deepEqual([d.visible, d.clickable, d.allowed], [visible, visible, eligible && allowed], status + ' ' + action);
    }
  }
});

test('保留先活动任务、后正式档；拒绝文案按资料场景和发布状态说明', () => {
  const state = { formal: true, phase: 'writing' };
  const decide = (extra) => capabilityPolicy('edit-entry', { ...state, ...extra }, 'library');
  assert.match(decide({}).message, /故事资料由正式筹备生成.*编辑作品.*故事主线与结局/u);
  assert.match(decide({ released: true }).message, /故事资料已随计划发布.*编辑作品.*故事主线与结局/u);
  const busy = decide({ released: true, activeTask: true });
  assert.equal(busy.message, '请先暂停或等准备批次完成。');
  assert.equal(busy.clickable, false);
  assert.equal(capabilityPolicy('production-write-pause', { activeTask: true }).allowed, true);
  assert.equal(capabilityPolicy('edit-thread', state, 'context').feedback, 'context');
  assert.equal(capabilityPolicy('edit-thread', { ...state, activeTask: true }, 'context').feedback, 'notice');
});

test('版本与硬冲突不把显示和执行的旧差别抹掉', () => {
  const base = { formal: true, desktop: true, draftable: true, hasChapter: true };
  const decide = (name, flags) => capabilityPolicy('production-' + name, { ...base, ...flags }, 'formal');
  assert.deepEqual([decide('resume', { batchState: 'paused', resumable: true }).clickable, decide('resume', { batchState: 'paused', resumable: true }).allowed], [true, false]);
  assert.equal(decide('resume', { batchState: 'paused', resumable: true, batchVersionMatches: true }).allowed, true);
  const hard = decide('confirm-handoff', { finalized: true, reviewCurrent: true, hard: true });
  assert.deepEqual([hard.visible, hard.clickable, hard.allowed, hard.restriction], [true, false, true, 'display']);
  assert.equal(decide('handoff', { finalized: true, hard: true }).allowed, false);
  assert.equal(decide('finalize', { hasBody: true, hard: true }).allowed, true, '定稿对话框后的领域校验不移动');
  assert.equal(decide('body', { draftable: false }).allowed, false);
  const writing = decide('run', { phase: 'writing', hasBatch: true });
  assert.deepEqual([writing.visible, writing.allowed], [false, true]);
  const append = decide('append-release', { released: true, hasAppend: true, appendStatus: 'review', errors: ['追加未齐'] });
  assert.deepEqual([append.visible, append.clickable, append.allowed, append.message], [true, false, false, '追加未齐']);
});

test('筹备前后正式资料只读，自由档入口和查看路径仍可用', () => {
  for (const formal of [false, true]) for (const phase of ['setup', 'ready']) {
    const { book, chapter } = fixture(formal, phase, {});
    const pages = [libraryPage(book, '人物'), threadsPage(book), chapterPage(book, true, '全部'), chapterPage(book, false, '全部'), contextDock(book, chapter)];
    for (const [index, editor] of ['edit-entry', 'edit-thread', 'edit-chapter', 'edit-chapter', 'edit-chapter'].entries()) {
      const html = pages[index];
      assert.equal(html.includes('data-action="' + editor + '"'), !formal);
      assert.equal(html.includes('data-action="edit-project"'), formal);
      assert.equal(html.includes('故事主线与结局'), formal);
    }
    assert.doesNotMatch(pages[2], /data-action="reorder-up"/u);
    assert.equal(pages[3].includes('data-action="reorder-up"'), !formal);
    assert.equal(chapterDirectory(book, chapter, '').includes('data-action="add-chapter"'), !formal);
    assert.match(pages[2], /data-action="write"/u);
    assert.match(pages[4], /data-action="ledger"/u);
    if (formal && phase === 'setup') {
      assert.match(pages[0], /筹备放行后，如有这类资料/u);
      assert.match(pages[1], /筹备放行后，如有伏笔安排/u);
      assert.match(pages[2], /章纲将在筹备放行后显示/u);
    }
  }
});

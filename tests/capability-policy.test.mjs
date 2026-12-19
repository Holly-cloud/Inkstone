import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capabilityPolicy, capabilityState } from '../src/workspace/capability-policy.js';
import { formalProject } from '../src/project/formal-production.js';
import { seed } from '../src/project/example-project.js';
import { outlinePage, chapterDirectory } from '../src/chapters/chapter-views.js';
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
  ['edit-thread', 'threads'], ['edit-chapter', 'context'], ['edit-thread', 'context'],
  ['edit-chapter', 'outline'], ['edit-chapter', 'manuscript'],
  ['add-chapter', 'directory'], ['reorder-up', 'outline'], ['reorder-down', 'outline'],
  ['restore', 'history'],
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
      // 章序调整在自由档的「剧情大纲」上可用，正式档隐藏；其余组合都可见。
      const visible = surface === 'outline' && action.startsWith('reorder-') ? !formal : true;
      const clickable = visible && !(formal && surface !== 'history');
      const d = capabilityPolicy(action, state, surface);
      assert.deepEqual([d.visible, d.clickable, d.allowed, d.mismatch], [clickable, clickable, !formal, clickable !== !formal], status + ' ' + action + ' ' + surface);
      assert.equal(Boolean(d.message), formal);
      assert.equal(d.reason + d.nextStep, d.message);
    }
    const eligible = formal && ['ready', 'writing'].includes(phase);
    const done = status === '已定稿', pending = status === '待审', written = ['已采纳', '未定稿'].includes(status);
    const review = capabilityPolicy('review-toggle', state, 'manuscript');
    assert.deepEqual([review.visible, review.allowed], Array(2).fill(!formal || eligible && written));
    for (const [action, visible, allowed] of [
      ['body', written, !done], ['edit', false, false], ['finalize', written, written],
      ['reopen', done, done], ['handoff', written || done, written || done], ['rewrite', written, true],
      ['rollback', false, false], ['confirm-handoff', false, false],
    ]) {
      const d = capabilityPolicy('production-' + action, state, 'formal');
      assert.deepEqual([d.visible, d.clickable, d.allowed], [visible, visible, eligible && allowed], status + ' ' + action);
    }
  }
});

test('正式资料在空闲时可编辑、活动任务时仍拒绝编辑', () => {
  const state = { formal: true, phase: 'writing' };
  const decide = (extra) => capabilityPolicy('edit-entry', { ...state, ...extra }, 'library');
  for (const released of [false, true]) assert.equal(decide({ released }).allowed, true);
  const busy = decide({ released: true, activeTask: true });
  assert.equal(busy.message, '请先暂停或等准备批次完成。');
  assert.equal(busy.clickable, false);
  assert.equal(capabilityPolicy('production-write-pause', { activeTask: true }).allowed, true);
  assert.equal(capabilityPolicy('edit-thread', state, 'context').feedback, 'context');
  assert.equal(capabilityPolicy('edit-thread', { ...state, activeTask: true }, 'context').feedback, 'notice');
});

test('筹备运行中窗口与导航全放行，只拒绝运行作品的写入与破坏性操作', () => {
  const busy = { formal: true, activeTask: true };
  for (const name of ['home', 'switcher', 'open-project', 'pick-project', 'new-project', 'model-settings', 'dev-mode', 'model-group',
    'rules-open', 'dock', 'export', 'update-panel', 'update-check', 'update-download', 'navigate', 'prep-group', 'prep-result-tab',
    'task-center', 'close-dialog', 'open-assistant', 'close-dock', 'view-artifact', 'preparation-details', 'close-task-panel',
    'task-pause', 'task-cancel', 'task-jump', 'copy-failure-diagnostic', 'production-pause', 'production-status', 'prompt']) {
    assert.equal(capabilityPolicy(name, busy).allowed, true, name);
  }
  for (const name of ['edit-project', 'edit-entry', 'edit-thread', 'edit-chapter', 'add-chapter', 'reorder-up', 'reorder-down',
    'edit-fact', 'add-fact', 'edit-character-state', 'edit-character-mention', 'manual-edit', 'save-manuscript', 'restore',
    'snapshot', 'revert-change', 'approve-chapter', 'tweak-draft', 'return-draft', 'import', 'migrate', 'clear-data']) {
    const decision = capabilityPolicy(name, busy);
    assert.equal(decision.allowed, false, name);
    assert.equal(decision.message, '请先暂停或等准备批次完成。', name);
  }
  assert.equal(capabilityPolicy('edit-entry', busy).clickable, false);
});

test('任务按作品作用域：其他作品不锁写、不能误停或重复发起', () => {
  const other = { formal: true, activeTask: false, otherTaskRunning: true, phase: 'setup', hasBatch: true, draftable: false, desktop: true };
  assert.equal(capabilityPolicy('edit-entry', other, 'library').allowed, true);
  assert.equal(capabilityPolicy('edit-fact', other).allowed, true);
  assert.equal(capabilityPolicy('import', other).allowed, false);
  assert.equal(capabilityPolicy('production-pause', other, 'formal').visible, false);
  for (const name of ['production-chain', 'production-run', 'production-release', 'production-restart']) {
    const decision = capabilityPolicy(name, other, 'formal');
    assert.equal(decision.allowed, false, name);
    assert.equal(decision.message, '另一作品的任务正在运行，请等它结束或先切回暂停。', name);
  }
  const writing = { ...other, phase: 'writing', draftable: true, hasChapter: true, canStart: true, batchState: '' };
  const single = capabilityPolicy('production-single', writing, 'formal');
  assert.deepEqual([single.allowed, single.message], [false, '另一作品的任务正在运行，请等它结束或先切回暂停。']);
  const own = { ...other, activeTask: true, otherTaskRunning: false };
  assert.equal(capabilityPolicy('production-pause', own, 'formal').allowed, true);
});

test('版本与硬冲突不把显示和执行的旧差别抹掉', () => {
  const base = { formal: true, desktop: true, draftable: true, hasChapter: true };
  const decide = (name, flags) => capabilityPolicy('production-' + name, { ...base, ...flags }, 'formal');
  assert.deepEqual([decide('resume', { batchState: 'paused', resumable: true }).clickable, decide('resume', { batchState: 'paused', resumable: true }).allowed], [true, false]);
  assert.equal(decide('resume', { batchState: 'paused', resumable: true, batchVersionMatches: true }).allowed, true);
  const spent = decide('resume', { batchState: 'paused', resumable: true, batchVersionMatches: true, budgetSpent: true });
  assert.deepEqual([spent.visible, spent.clickable, spent.allowed], [true, false, false]);
  const hard = decide('handoff', { finalized: true, hasBody: true, hard: true });
  assert.deepEqual([hard.visible, hard.clickable, hard.allowed, hard.restriction], [true, false, false, 'execution']);
  assert.equal(decide('handoff', { finalized: true, hard: true }).allowed, false);
  assert.equal(decide('finalize', { hasBody: true, hard: true }).allowed, true, '定稿对话框后的领域校验不移动');
  assert.equal(decide('body', { draftable: false }).allowed, false);
  const writing = decide('run', { phase: 'writing', hasBatch: true });
  assert.deepEqual([writing.visible, writing.allowed], [false, false]);
  const append = decide('append-release', { released: true, hasAppend: true, appendStatus: 'review', errors: ['追加未齐'] });
  assert.deepEqual([append.visible, append.clickable, append.allowed, append.message], [true, false, false, '追加未齐']);
});

test('正式资料可编辑，伏笔和章纲仍只读', () => {
  for (const formal of [false, true]) for (const phase of ['setup', 'ready']) {
    const { book, chapter } = fixture(formal, phase, {});
    const pages = [libraryPage(book, '人物'), threadsPage(book), outlinePage(book), contextDock(book, chapter)];
    for (const [index, editor] of ['edit-entry', 'edit-thread', 'edit-chapter', 'edit-chapter'].entries()) {
      const html = pages[index];
      assert.equal(html.includes('data-action="' + editor + '"'), !formal || index === 0);
      assert.equal(html.includes('data-action="edit-project"'), formal && index > 0);
      assert.equal(html.includes('故事主线与结局'), formal && index === 3);
    }
    // 章序调整从被删的「全部章节」搬到「剧情大纲」：自由档可用，正式档隐藏。
    assert.equal(pages[2].includes('data-action="reorder-up"'), !formal);
    assert.equal(chapterDirectory(book, chapter, '').includes('data-action="add-chapter"'), !formal);
    assert.match(pages[2], /data-action="write"/u);
    assert.match(pages[3], /data-action="ledger"/u);
    if (formal && phase === 'setup') {
      assert.match(pages[0], /还没有这类条目/u);
      assert.match(pages[1], /准备完成并定稿后，如有伏笔安排/u);
      assert.match(pages[2], /每章写作安排将在准备完成并定稿后显示/u);
    }
  }
});

test('正文最后一位额度为提取保留，检查点存在时仍可续跑', () => {
  const spent = batch => capabilityState({ id: 'b', production: { writingBatch: {
    id: 'w', planVersion: 1, chapterIds: ['c1'], cursor: 0, state: 'paused', parts: [], callLimit: 10, perChapterLimit: 10, ...batch,
  } } }, null, {}).budgetSpent;
  assert.equal(spent({ usedCalls: 8, chapterUsed: 8 }), false);
  assert.equal(spent({ usedCalls: 9, chapterUsed: 9 }), true);
  assert.equal(spent({ usedCalls: 9, chapterUsed: 9, extraction: { validated: true } }), false);
  assert.equal(spent({ usedCalls: 10, chapterUsed: 10, extraction: { validated: true } }), true);
  assert.equal(spent({ usedCalls: 9, chapterUsed: 8 }), true, '整批只剩提取预留位时同样不能再起草');
});

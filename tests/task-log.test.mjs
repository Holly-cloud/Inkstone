import test from 'node:test';
import assert from 'node:assert/strict';
import { createTask, addTask, updateTask, resumeTask, finishTask, markRead, pruneTasks, findActiveTask, startTask, displayState, deriveStartupTasks, tasksForProject } from '../src/tasks/task-log.js';
import { taskTrigger, taskPanel } from '../src/tasks/task-view.js';

const at = (seconds) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();

test('任务条目开始后即可投影，终态保留结果且只收口一次', () => {
  let list = addTask([], { id: 't1', kind: 'handoff', action: '安排AI重读', projectId: 'p', projectTitle: '雾港', chapterId: 'c1', at: at(0) });
  assert.equal(list[0].status, 'running');
  assert.equal(list[0].lastAt, at(0));
  list = updateTask(list, 't1', { phase: '正在等模型返回' }, at(5));
  assert.equal(list[0].phase, '正在等模型返回');
  list = finishTask(list, 't1', { status: 'done', result: { summary: '已更新 2 条事实、1 条角色状态。' }, at: at(8), unread: true });
  assert.equal(list[0].status, 'done');
  assert.equal(list[0].endedAt, at(8));
  assert.equal(list[0].unread, true);
  list = updateTask(list, 't1', { phase: '迟到' }, at(9));
  assert.equal(list[0].phase, '正在等模型返回', '终态后迟到事件不修改任务');
  list = finishTask(list, 't1', { status: 'failed', error: { message: '迟到失败' }, at: at(9) });
  assert.equal(list[0].status, 'done', '结束只记一次');
});

test('暂停或中断的批次继续生成时复用原任务条目，不留下旧暂停项', () => {
  let list = addTask([], { id: 't1', kind: 'formal-writing', action: '生成本章', status: 'paused', error: { message: '额度用完' }, startedAt: at(0), endedAt: at(2), lastAt: at(2), unread: true });
  list = resumeTask(list, 't1', { phase: '正在等模型返回', progress: { done: 0, total: 1, unit: '章', callsUsed: 0, callLimit: 4 } }, at(10));
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'running');
  assert.equal(list[0].error, null);
  assert.equal(list[0].phase, '正在等模型返回');
  assert.equal(list[0].unread, false);
  assert.equal(list[0].startedAt, at(10));
});

test('去重按 dedupeKey 找进行中条目，未读可全部或单条清除', () => {
  let list = addTask([], { id: 't1', action: '生成正文', dedupeKey: 'k1', at: at(0) });
  list = addTask(list, { id: 't2', action: '另一条', dedupeKey: 'k1', at: at(0) });
  assert.equal(findActiveTask(list, 'k1').id, 't2', '同键取最新进行中的一条');
  list = finishTask(list, 't2', { status: 'done', at: at(1), unread: true });
  assert.equal(findActiveTask(list, 'k1').id, 't1');
  assert.equal(markRead(list, 't2')[0].unread, false);
  assert.equal(markRead(list)[0].unread, false);
  assert.equal(markRead(list)[1].unread, false);
});

test('超过上限时优先淘汰最旧的已收口条目，保留进行中', () => {
  let list = [];
  for (let i = 0; i < 6; i++) list = addTask(list, { id: 'done-' + i, action: '旧任务', status: 'running', at: at(i) });
  list = list.map((task) => ({ ...task, status: 'done', endedAt: at(20) }));
  list = addTask(list, { id: 'live', action: '进行中', at: at(30) });
  const kept = pruneTasks(list, 3);
  assert.equal(kept.length, 3);
  assert.ok(kept.some((task) => task.id === 'live'));
  assert.ok(kept.some((task) => task.id === 'done-5'));
});

test('长时间没有新活动只是展示为「没有新动静」，不改写任务状态', () => {
  const task = createTask({ id: 't1', action: '处理指令', at: at(0) });
  assert.equal(displayState(task, Date.parse(at(0)) + 30000), 'running');
  assert.equal(displayState(task, Date.parse(at(0)) + 60000), 'stale');
  assert.equal(task.status, 'running');
  const done = { ...task, status: 'done', lastAt: at(0) };
  assert.equal(displayState(done, Date.parse(at(999))), 'done');
});

test('重启从既有持久状态派生中断提示，并清理残留 handoffAttempt', () => {
  const chapterId = 'c1';
  const book = {
    id: 'p1', title: '雾港来信',
    production: { writingBatch: { id: 'b1', state: 'paused', chapterIds: ['c0', chapterId], cursor: 1, usedCalls: 4, callLimit: 12, rewrite: false, reason: '上次运行中断；不会自动调用。可从已保存分段继续。' } },
    chapters: [
      { id: 'c0', title: '第一章' },
      { id: chapterId, title: '第二章', handoffAttempt: { id: 'a1', revision: 3 } },
    ],
  };
  const tasks = deriveStartupTasks(book, { recoveredBatchIds: ['b1'], at: at(0) });
  assert.equal(tasks.length, 2);
  const batchTask = tasks.find((task) => task.kind === 'formal-writing');
  assert.equal(batchTask.status, 'interrupted');
  assert.equal(batchTask.action, '上次正文生成');
  assert.deepEqual([batchTask.progress.done, batchTask.progress.total, batchTask.progress.callsUsed], [1, 2, 4]);
  assert.equal(batchTask.chapterId, chapterId);
  assert.equal(batchTask.chapterLabel, '第 2 章 · 第二章');
  assert.equal(batchTask.unread, true);
  const handoffTask = tasks.find((task) => task.kind === 'handoff');
  assert.equal(handoffTask.status, 'interrupted');
  assert.equal(handoffTask.chapterId, chapterId);
  assert.equal(handoffTask.target.dock, 'context');
  assert.equal(book.chapters[1].handoffAttempt, undefined, '残留交接尝试在派生时清掉');
});

test('已收口或没有未完成章节的批次不派生任务；普通暂停不冒充中断', () => {
  const closed = { id: 'p', title: '书', production: { writingBatch: { id: 'b', state: 'closed', chapterIds: ['c1'], cursor: 0 } }, chapters: [] };
  assert.deepEqual(deriveStartupTasks(closed), []);
  const paused = { id: 'p', title: '书', production: { writingBatch: { id: 'b', state: 'paused', chapterIds: ['c1'], cursor: 0, usedCalls: 1, callLimit: 5, failureCode: 'operation', reason: '模型服务暂时不可用' } }, chapters: [{ id: 'c1', title: '一' }] };
  const [task] = deriveStartupTasks(paused, { at: at(0) });
  assert.equal(task.status, 'paused');
  assert.equal(task.action, '生成本章正文');
  assert.equal(task.unread, false);
  assert.match(task.error.message, /暂时不可用/);
  assert.equal(Object.hasOwn(task.progress, 'callLimit'), false);
});

test('顶栏按钮区分进行中数字、未读圆点与默认静默；面板列出分组与失败原因', () => {
  const tasks = [
    createTask({ id: 'run', kind: 'formal-writing', action: '生成本章正文', projectId: 'p', projectTitle: '雾港', chapterId: 'c1', chapterLabel: '第 3 章 · 地图上的空白', progress: { done: 1, total: 2, unit: '章', callsUsed: 5, callLimit: 10 }, capabilities: { pause: true }, at: at(0) }),
    createTask({ id: 'bad', action: '审阅生成修订', projectId: 'p', projectTitle: '雾港', chapterId: 'c1', chapterLabel: '第 3 章 · 地图上的空白', status: 'failed', error: { message: '当前没有可用的模型线路。' }, startedAt: at(0), endedAt: at(2), lastAt: at(2), unread: true }),
    createTask({ id: 'done', action: '安排AI重读', projectId: 'p', projectTitle: '雾港', chapterId: 'c1', chapterLabel: '第 3 章 · 地图上的空白', status: 'done', result: { summary: '已更新 2 条事实、1 条角色状态。' }, startedAt: at(0), endedAt: at(3), lastAt: at(3), unread: true }),
  ];
  const active = taskTrigger(tasks);
  assert.match(active, /task-trigger is-active/);
  assert.match(active, /task-count">1</);
  assert.match(active, /data-action="task-center"/);
  const unreadOnly = taskTrigger(tasks.filter((task) => task.status !== 'running'));
  assert.match(unreadOnly, /task-pip is-danger/);
  assert.doesNotMatch(unreadOnly, /task-count/);
  const read = taskTrigger(tasks.filter((task) => task.status === 'done').map((task) => ({ ...task, unread: false })));
  assert.doesNotMatch(read, /task-pip|task-count/);
  const html = taskPanel(tasks, Date.parse(at(5)));
  assert.ok(html.includes('进行中 <small>1</small>'));
  assert.ok(html.includes('最近 <small>2</small>'));
  assert.ok(html.includes('本批 1/2 章 · 调用 5 次'));
  assert.match(html, /这一步没有完成/);
  assert.match(html, /当前没有可用的模型线路。/);
  assert.match(html, /已更新 2 条事实、1 条角色状态。/);
  assert.match(html, /data-action="task-pause" data-value="run"/);
  assert.match(html, /data-action="task-jump" data-value="done"/);
  assert.match(html, /data-action="task-jump" data-value="bad"/);
});

test('筹备任务在面板显示当前批次、已完成数、计时与诊断，且不被判成没有新动静', () => {
  const prep = createTask({ id: 'prep', kind: 'formal-prepare', action: '筹备基础资料', projectId: 'p', projectTitle: '潮门',
    phase: '第 3/19 批 · 时间线与伏笔 · 正在调用模型',
    progress: { batchIndex: 3, batchTotal: 19, done: 2, total: 19, callsUsed: 6, callLimit: 90, batchStartedAt: at(0) },
    capabilities: { pause: true, keepActive: true, jump: { label: '查看准备进度' } }, at: at(0) });
  const trigger = taskTrigger([prep]);
  assert.match(trigger, /task-count">1</);
  const html = taskPanel([prep], Date.parse(at(65)));
  assert.match(html, /第 3\/19 批 · 时间线与伏笔 · 正在调用模型/u);
  assert.match(html, /第 3\/19 批 · 已完成 2\/19 批 · 调用 6 次/u);
  assert.match(html, /本批已用 <time data-task-elapsed="[^"]+">1 分 5 秒<\/time>/u);
  assert.match(html, /data-action="task-pause"/);
  assert.equal(displayState(prep, Date.parse(at(120))), 'running');
  const failed = createTask({ id: 'bad', kind: 'formal-prepare', action: '筹备基础资料', projectId: 'p', projectTitle: '潮门', status: 'failed',
    capabilities: { jump: { label: '查看准备进度' } },
    error: { code: 'structure', message: '第 3/19 批「时间线与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）。',
      diagnostic: { code: 'structure', parseError: { reason: '请将 result 改为本批契约要求的非空对象。' } } }, at: at(0), endedAt: at(2) });
  const failedHtml = taskPanel([failed], Date.parse(at(3)));
  assert.match(failedHtml, /模型返回的格式不符合本批要求/u);
  assert.match(failedHtml, /错误码：structure/u);
  assert.match(failedHtml, /查看诊断详情/u);
  assert.match(failedHtml, /查看准备进度/u);
  assert.match(failedHtml, /data-action="task-jump"/);
  assert.doesNotMatch(failedHtml, /failure-attempts|降级提示/u, '旧任务没有 attempts 时不新增区块');
});

test('任务面板的两次尝试与降级提示在旧诊断上不出现、新版同时显示', () => {
  const failed = createTask({ id: 'mixed', kind: 'formal-prepare', action: '筹备基础资料', projectId: 'p', projectTitle: '潮门', status: 'failed',
    error: { code: 'syntax', message: '第 5/9 批「叙事段」：模型返回的格式不符合本批要求。',
      diagnostic: { code: 'syntax', fallbackNotice: 'AI刚才流口水了，正在让deepseek接手。',
        attempts: [
          { role: 'primary', lineLabel: 'BL 线路 · GPT · gpt-6.2-sol', failureCode: 'syntax', message: '主岗位回了 Markdown 细纲。' },
          { role: 'base', lineLabel: 'Pa 线路 · DeepSeek · deepseek-flash', failureCode: 'structure', message: '基础岗位把章节 UUID 填进 setupIds。' },
        ] } }, at: at(0), endedAt: at(2) });
  const html = taskPanel([failed], Date.parse(at(3)));
  assert.match(html, /错误码：syntax/u);
  assert.match(html, /aria-label="降级提示">AI刚才流口水了，正在让deepseek接手。</u);
  assert.match(html, /data-attempt="primary"[\s\S]*主岗位[\s\S]*BL 线路 · GPT · gpt-6\.2-sol[\s\S]*→ syntax[\s\S]*主岗位回了 Markdown 细纲。/u);
  assert.match(html, /data-attempt="base"[\s\S]*基础岗位[\s\S]*Pa 线路 · DeepSeek · deepseek-flash[\s\S]*→ structure[\s\S]*基础岗位把章节 UUID 填进 setupIds。/u);
  assert.match(html, /降级提示：AI刚才流口水了，正在让deepseek接手。/u);
});

test('重启派生筹备失败或暂停任务，保留批次与诊断', () => {
  const book = { id: 'p', title: '潮门', chapters: [], production: { usedCalls: 5, callLimit: 90,
    preparation: { state: 'failed', index: 3, total: 19, kind: 'timeline', failureCode: 'structure',
      reason: '第 3/19 批「时间线与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）。',
      diagnostic: { code: 'structure', parseError: { reason: '请将 result 改为本批契约要求的非空对象。' } }, at: at(0) } } };
  const tasks = deriveStartupTasks(book, { at: at(1) });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].kind, 'formal-prepare');
  assert.equal(tasks[0].status, 'failed');
  assert.match(tasks[0].phase, /第 3\/19 批 · 事件与伏笔 · 等待重试/u);
  assert.equal(tasks[0].progress.batchIndex, 3);
  assert.equal(tasks[0].progress.callsUsed, 5);
  assert.equal(tasks[0].error.diagnostic.parseError.reason, '请将 result 改为本批契约要求的非空对象。');
  assert.equal(tasks[0].unread, true);
});

test('追加章节任务：显示章纲进度、取消操作与查看续篇，长调用不判成没有新动静', () => {
  const running = createTask({ id: 'append', kind: 'formal-append', action: '追加章节', projectId: 'p', projectTitle: '潮门续篇验收', status: 'running',
    phase: '正在生成章纲 · 第 6–10/20 章', progress: { done: 5, total: 20, unit: '章', callsUsed: 6, callLimit: 800 },
    target: { view: 'write', continuation: true }, capabilities: { cancel: true, keepActive: true, jump: { label: '查看续篇' } }, at: at(0) });
  assert.equal(displayState(running, Date.parse(at(120))), 'running');
  assert.match(taskTrigger([running]), /task-count">1</);
  const runningHtml = taskPanel([running], Date.parse(at(65)));
  assert.match(runningHtml, /追加章节/u);
  assert.match(runningHtml, /正在生成章纲 · 第 6–10\/20 章/u);
  assert.match(runningHtml, /本批 5\/20 章 · 调用 6 次/u);
  assert.match(runningHtml, /data-action="task-cancel" data-value="append"/);
  const done = { ...running, status: 'done', phase: '已完成', result: { summary: '已生成追加 20 章的续篇章纲候选，检查后发布新计划版。' }, endedAt: at(2), lastAt: at(2), unread: false };
  const doneHtml = taskPanel([done], Date.parse(at(3)));
  assert.match(doneHtml, /查看续篇/u);
  assert.match(doneHtml, /已生成追加 20 章的续篇章纲候选，检查后发布新计划版。/u);
});

test('重启派生进行中的追加候选为中断任务，清掉残留尝试但保留候选', () => {
  const book = { id: 'p', title: '潮门续篇验收', chapters: [{ id: 'c1', title: '尾章' }, { id: 'c81', title: '第八十一章' }],
    production: { usedCalls: 7, callLimit: 800, attempt: { id: 'a1', errors: ['旧错误'] },
      append: { id: 'ap1', status: 'draft', requestedCount: 20, chapterIds: ['c81'], outlines: [], volumes: [], segments: [] } } };
  const tasks = deriveStartupTasks(book, { at: at(0) });
  assert.equal(tasks.length, 1);
  const task = tasks[0];
  assert.equal(task.kind, 'formal-append');
  assert.equal(task.action, '追加章节');
  assert.equal(task.status, 'interrupted');
  assert.equal(task.phase, '上次追加每章写作安排生成中断');
  assert.equal(task.chapterId, 'c81');
  assert.match(task.error.message, /已生成的候选仍保留/u);
  assert.deepEqual(task.progress, { done: 0, total: 20, unit: '章', callsUsed: 7 });
  assert.deepEqual(task.target, { view: 'write', continuation: true });
  assert.equal(task.unread, true);
  assert.equal(book.production.attempt, undefined);
  assert.equal(book.production.append.status, 'draft');
  const partial = { ...book, chapters: [{ id: 'c1', title: '尾章' }, { id: 'c81', title: '八十一' }, { id: 'c82', title: '八十二' }],
    production: { ...book.production, append: { ...book.production.append, outlines: [{ id: 'c81' }], chapterIds: ['c81', 'c82'] } } };
  assert.equal(deriveStartupTasks(partial, { at: at(0) })[0].chapterId, 'c82');
  const staged = { ...book, production: { ...book.production, append: { ...book.production.append, status: 'review' } } };
  assert.deepEqual(deriveStartupTasks(staged, { at: at(0) }), []);
});

test('任务列表按作品过滤：只显示当前作品，未关联作品的旧任务不串入', () => {
  const all = [
    createTask({ id: 'a', action: '筹备基础资料', projectId: 'p1', projectTitle: '斗破', status: 'running', at: at(0) }),
    createTask({ id: 'b', action: '筹备基础资料', projectId: 'p2', projectTitle: '斗破天穹', status: 'failed', error: { message: '这一批没有完成。' }, at: at(0) }),
    createTask({ id: 'legacy', action: '旧任务', projectId: '', projectTitle: '', at: at(0) }),
  ];
  assert.deepEqual(tasksForProject(all, 'p1').map((task) => task.id), ['a']);
  assert.deepEqual(tasksForProject(all, 'p2').map((task) => task.id), ['b']);
  assert.deepEqual(tasksForProject(all, ''), []);
  assert.deepEqual(tasksForProject(all, 'missing'), []);
  const p1Trigger = taskTrigger(tasksForProject(all, 'p1'));
  assert.match(p1Trigger, /task-count">1</);
  const p2Panel = taskPanel(tasksForProject(all, 'p2'), Date.parse(at(1)));
  assert.match(p2Panel, /斗破天穹/);
  assert.doesNotMatch(p2Panel, /斗破(?!天穹)|旧任务/u);
});

test('AI 读书任务：面板显示阶段进度、暂停/继续操作与重启派生', () => {
  const list = addTask([], { id: 'm1', kind: 'migration-analysis', action: 'AI 读书', projectId: 'p', projectTitle: '迁书试作',
    phase: '抽取第 2/3 批', progress: { percent: 40, done: 1, total: 3, callsUsed: 4 },
    capabilities: { pause: true, resume: { label: '继续读书', action: 'task-resume-migration' }, jump: { label: '查看' }, reader: true, phaseWhenSettled: true }, at: at(0) });
  const runningHtml = taskPanel(list, Date.parse(at(0)) + 1000);
  assert.match(runningHtml, /AI 读书/);
  assert.match(runningHtml, /pixel-reader/);
  assert.match(runningHtml, /task-reader/);
  assert.doesNotMatch(runningHtml, /class="task-dot"/, '进行中的 AI 读书任务用像素小人替换状态点');
  assert.match(runningHtml, /抽取第 2\/3 批/);
  assert.match(runningHtml, /进度 40% · 调用 4 次/u);
  assert.match(runningHtml, /data-action="task-pause" data-value="m1"/);
  assert.match(runningHtml, /data-task-state="running"/);
  const paused = finishTask(list, 'm1', { status: 'paused', error: { code: 'paused', message: '已暂停；已保存的批次保留。' }, at: at(5), unread: false });
  const pausedHtml = taskPanel(paused, Date.parse(at(5)) + 1000);
  assert.match(pausedHtml, /data-task-state="paused"/);
  assert.match(pausedHtml, /已暂停；已保存的批次保留。/);
  assert.match(pausedHtml, /进度 40% · 调用 4 次/u);
  assert.match(pausedHtml, /data-action="task-resume-migration" data-value="m1"/);
  assert.match(pausedHtml, /继续读书/);
  assert.doesNotMatch(pausedHtml, /task-reader/, '暂停后不再显示像素小人');
  const failedHtml = taskPanel(finishTask(list, 'm1', { status: 'failed', error: { code: 'operation', message: 'Pa 线路保存的密钥无效。' }, at: at(6) }), Date.parse(at(6)) + 1000);
  assert.match(failedHtml, /data-task-state="failed"/);
  assert.match(failedHtml, /Pa 线路保存的密钥无效。/);
  assert.match(failedHtml, /data-action="task-resume-migration" data-value="m1"/);
  const book = { id: 'p1', title: '迁书试作', migration: { analysis: { state: 'paused', usedCalls: 2, reason: '已暂停；已保存的批次保留。',
    progress: { stage: 'extract', extract: { done: 1, total: 3 } } } } };
  const [derived] = deriveStartupTasks(book, { at: at(0) });
  assert.equal(derived.kind, 'migration-analysis');
  assert.equal(derived.action, 'AI 读书');
  assert.equal(derived.status, 'paused');
  assert.equal(derived.phase, '抽取第 2/3 批');
  assert.deepEqual([derived.progress.percent, derived.progress.callsUsed], [20, 2]);
  assert.equal('callLimit' in derived.progress, false, '迁书任务不再带上限元数据');
  assert.deepEqual(derived.target, { view: 'project', migration: true });
  assert.equal(derived.unread, false);
  const failedBook = structuredClone(book);
  failedBook.migration.analysis.state = 'failed';
  failedBook.migration.analysis.reason = '模型回包不是合法 JSON。';
  const [failedTask] = deriveStartupTasks(failedBook, { at: at(0) });
  assert.equal(failedTask.status, 'failed');
  assert.equal(failedTask.unread, true);
  assert.equal(failedTask.error.message, '模型回包不是合法 JSON。');
  assert.equal(failedTask.phase, '抽取第 2/3 批');
});


test('同一键重复发起复用未收口条目，不留下僵尸旧项', () => {
  let list = addTask([], { id: 'a', kind: 'future-task', action: '生成草案', dedupeKey: 'k', status: 'failed', error: { message: '第一次失败' }, at: at(0) });
  const retry = startTask(list, { kind: 'future-task', action: '生成草案', dedupeKey: 'k', reuseTerminal: true, phase: '正在重试', capabilities: { cancel: true } }, at(1));
  assert.equal(retry.list.length, 1);
  assert.equal(retry.task.id, 'a');
  assert.equal(retry.task.status, 'running');
  assert.equal(retry.task.error, null);
  assert.equal(retry.task.phase, '正在重试');
  assert.deepEqual(retry.task.capabilities, { cancel: true });
  const again = startTask(retry.list, { kind: 'future-task', action: '生成草案', dedupeKey: 'k', reuseTerminal: true, phase: '再次触发' }, at(2));
  assert.equal(again.list.length, 1);
  assert.equal(again.task.id, 'a');
  assert.equal(again.task.phase, '再次触发');
  const finished = finishTask(again.list, 'a', { status: 'done', result: { summary: '完成' }, at: at(3) });
  const next = startTask(finished, { kind: 'future-task', action: '生成草案', dedupeKey: 'k', reuseTerminal: true, phase: '新一次' }, at(4));
  assert.equal(next.list.length, 2, '已完成条目保留为历史，新一次另起条目');
  assert.notEqual(next.task.id, 'a');
});

test('新增任务类型只需提供通用元数据即可出现在面板并显示运行、完成、失败与操作', () => {
  const spec = { id: 'synth', kind: 'future-ai-generation', action: '生成世界观草案', scope: '雾港 · 设定卷',
    phase: '正在生成 3 个候选', progress: { label: '候选', done: 1, total: 3, unit: '项' },
    capabilities: { pause: true, keepActive: true, jump: { label: '查看草案' } }, target: { view: 'project' }, at: at(0) };
  const list = addTask([], spec);
  const runningHtml = taskPanel(list, Date.parse(at(30)));
  assert.match(runningHtml, /生成世界观草案/);
  assert.match(runningHtml, /雾港 · 设定卷/);
  assert.match(runningHtml, /正在生成 3 个候选/);
  assert.match(runningHtml, /候选 · 本批 1\/3 项/);
  assert.match(runningHtml, /data-action="task-pause" data-value="synth"/);
  assert.equal(displayState(list[0], Date.parse(at(120))), 'running', 'keepActive 由元数据声明');
  const doneHtml = taskPanel(finishTask(list, 'synth', { status: 'done', result: { summary: '已生成 3 个候选。' }, at: at(40), unread: true }), Date.parse(at(45)));
  assert.match(doneHtml, /data-task-state="done"/);
  assert.match(doneHtml, /已生成 3 个候选。/);
  assert.match(doneHtml, /data-action="task-jump" data-value="synth"[^>]*><span>查看草案<\/span>/);
  const failedHtml = taskPanel(finishTask(addTask([], { ...spec, id: 'synth2' }), 'synth2', { status: 'failed', error: { code: 'operation', message: '模型没有返回。' }, at: at(40) }), Date.parse(at(45)));
  assert.match(failedHtml, /data-task-state="failed"/);
  assert.match(failedHtml, /模型没有返回。/);
  assert.match(failedHtml, /查看草案/);
  const noPauseHtml = taskPanel(addTask([], { id: 'plain', kind: 'future-no-pause', action: '静默生成', capabilities: {}, at: at(0) }), Date.parse(at(1)));
  assert.doesNotMatch(noPauseHtml, /task-pause/, '没有暂停能力时不显示假暂停按钮');
  const empty = taskPanel([], Date.parse(at(0)));
  assert.match(empty, /AI 生成/);
  assert.doesNotMatch(empty, /发起正文生成、重新提取事实或审阅修订/u);
});

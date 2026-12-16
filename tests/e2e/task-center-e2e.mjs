import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { openStore } from '../../src/desktop/storage/store.mjs';

// 任务聚合查看点：隔离 userData + 合成模型桩，不读 .env、不连真实模型、不碰真实数据目录。
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'task-center-e2e-');
const profile = join(dir, 'profile');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/iu.test(key)));
let app;
let page;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function load() {
  const db = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
  try {
    const snapshot = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
    return snapshot.projects.find((book) => book.id === snapshot.projectId);
  } finally { db.close(); }
}
async function until(what, done, timeout = 120000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let book = null;
    try { book = load(); } catch { /* 与保存撞车时下一轮再读 */ }
    if (book && done(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + what);
    await sleep(50);
  }
}
const action = (name) => page.locator('[data-action="' + name + '"]');
const dialog = () => page.locator('#dialog');
const submitWriting = () => dialog().locator('[data-action="production-writing-confirm"]');
const toast = () => page.locator('#toast');

async function launch() {
  app = await electron.launch({ executablePath: electronPath, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  await page.setViewportSize({ width: 1424, height: 921 });
}
async function stop() {
  if (app?.process().exitCode === null) {
    const exit = once(app.process(), 'exit');
    await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
    await exit;
  }
  app = undefined;
  page = undefined;
}
async function openPanel() {
  await page.locator('.task-trigger').click();
  await page.locator('.task-panel').waitFor();
}
async function closePanel() {
  await page.locator('.task-panel [data-action="close-task-panel"]').click();
  await page.locator('.task-panel').waitFor({ state: 'detached' });
}
const stub = (mode) => app.evaluate((_, value) => {
  if (value) process.env.ZHIJIAN_FORMAL_STUB = value;
  else delete process.env.ZHIJIAN_FORMAL_STUB;
}, mode);

try {
  seedDesktopFixture(profile);
  await launch();
  await openHomeProject(page, '雾港来信');
  await page.getByRole('button', { name: '返回首页' }).click();
  await page.click('.home [data-action="new-project"]');
  await page.getByRole('radio', { name: '计划写作 · 60 章' }).check();
  await page.fill('[name="title"]', '任务聚合验收');
  await page.fill('[name="genre"]', '悬疑');
  await page.fill('[name="premise"]', '选择的代价');
  await page.getByRole('button', { name: '创建作品', exact: true }).click();
  await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
  await stub('slow');
  await page.getByRole('button', { name: '启动筹备', exact: true }).click();
  await toast().filter({ hasText: '已开始：筹备第 1/19 批' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
  await openPanel();
  const prepRun = page.locator('.task-panel .task-view[data-task-state="running"]');
  await prepRun.waitFor();
  const prepRunText = await prepRun.innerText();
  assert.match(prepRunText, /筹备基础资料/);
  assert.match(prepRunText, /第 \d+\/19 批/);
  assert.match(prepRunText, /本批已用/);
  assert.match(prepRunText, /已完成 \d+\/19 批/u);
  await page.waitForFunction(() => /^[1-9]/u.test(document.querySelector('.task-panel [data-task-elapsed]')?.textContent ?? ''), null, { timeout: 5000 });
  await closePanel();
  await until('准备放行', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
  await toast().filter({ hasText: '全部基础内容已准备并放行' }).waitFor();
  await openPanel();
  const prepDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '筹备基础资料' }).first();
  await prepDone.waitFor();
  assert.match(await prepDone.innerText(), /全部 19\/19 批基础内容已准备并放行/);
  await closePanel();
  await page.locator('.page-rail-item[data-value="results"]').click();
  await page.getByRole('button', { name: '前往正文', exact: true }).click();
  await page.locator('.task-trigger').waitFor();
  assert.equal(await page.locator('.task-trigger .task-count, .task-trigger .task-pip').count(), 0, '已读完成后顶栏入口保持静默');
  console.log('✓ 筹备任务：开始 toast / 顶栏数字 / 面板批次与计时 / 完成条目');

  // 正文批次：开始即 toast、顶栏数字、面板可见进度，可在面板暂停并从控制台收口。
  await stub('slow');
  await action('production-single').click();
  await submitWriting().click();
  await toast().filter({ hasText: '已开始：生成本章' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
  await openPanel();
  const runningItem = page.locator('.task-panel .task-view[data-task-state="running"]');
  await runningItem.waitFor();
  const runningText = await runningItem.innerText();
  assert.match(runningText, /生成本章/);
  assert.match(runningText, /本批 \d+\/1 章/);
  assert.match(runningText, /调用 \d+\/\d+/);
  await runningItem.locator('[data-action="task-pause"]').click();
  await dialog().getByRole('heading', { name: '暂停正文生成' }).waitFor();
  await submitWriting().click();
  await until('批次已暂停', (book) => book.production.writingBatch?.state === 'paused');
  const pausedItem = page.locator('.task-panel .task-view[data-task-state="paused"]');
  await pausedItem.waitFor();
  assert.match(await pausedItem.innerText(), /已暂停/);
  assert.match(await pausedItem.innerText(), /已按你的操作停止/);
  await closePanel();
  await action('production-close').click();
  await submitWriting().click();
  await until('批次已收口', (book) => book.production.writingBatch?.state === 'closed');
  await openPanel();
  const closedItem = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '已收口本批' });
  await closedItem.waitFor();
  await closePanel();
  await stub('');
  await action('production-single').click();
  await submitWriting().click();
  const generated = await until('第一章生成完成', (book) => book.production.writingBatch?.state === 'done' && book.chapters[0].body);
  assert.ok(generated.chapters[0].confirmedHandoff, '生成完成即写入事实与交接');
  await openPanel();
  await page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '生成本章' }).first().waitFor();
  await closePanel();
  console.log('✓ 正文批次：toast / 顶栏数字 / 面板进度 / 暂停与收口');

  // 手改正文制造过期，再验证重新提取的就地提示、取消与成功统计。
  const sentence = '潮水退去时，登记簿的最后一页留下一道浅蓝的水痕。';
  const body = await action('production-body').click().then(() => dialog().locator('[name="text"]').inputValue());
  await dialog().locator('[name="text"]').fill(body + '\n\n' + sentence);
  await submitWriting().click();
  await until('正文已手改', (book) => book.chapters[0].body.includes(sentence));
  const reextract = page.locator('.paper [data-action="review-reextract"]');
  await reextract.waitFor();
  await stub('slow');
  await reextract.click();
  await submitWriting().click();
  const runningNotice = page.locator('.review-notice.is-running');
  await runningNotice.waitFor();
  assert.match(await runningNotice.innerText(), /正在重新提取事实与角色状态/);
  await page.locator('.console-job').waitFor();
  await toast().filter({ hasText: '已开始：重新提取第 1 章事实与角色状态' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
  await until('尝试已落盘', (book) => Boolean(book.chapters[0].handoffAttempt));
  await runningNotice.locator('[data-action="task-cancel"]').click();
  await until('取消后残留已清理', (book) => !book.chapters[0].handoffAttempt);
  await reextract.waitFor();
  await openPanel();
  const cancelled = page.locator('.task-panel .task-view[data-task-state="cancelled"]');
  await cancelled.waitFor();
  assert.match(await cancelled.innerText(), /已取消，原正文和资料未改动/);
  await closePanel();
  await stub('');
  await reextract.click();
  await submitWriting().click();
  await until('重新提取完成', (book) => book.chapters[0].characterStates?.revision === book.chapters[0].version);
  await page.locator('.paper .review-notice').waitFor({ state: 'detached' });
  await toast().filter({ hasText: '重新提取完成' }).waitFor();
  await openPanel();
  const handoffDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '重新提取事实与角色状态' }).first();
  await handoffDone.waitFor();
  assert.match(await handoffDone.innerText(), /已更新 2 条事实、1 条角色状态。/);
  await closePanel();
  console.log('✓ 重新提取：就地提示 / console-job / 取消清理 / 成功统计');

  // 审阅：生成修订与接受写回记轻量完成条目，未读圆点与跳转可用。
  await action('review-toggle').click();
  const paragraph = page.locator('[data-review="text"]').first();
  await paragraph.click();
  await action('review-compose').click();
  await page.locator('#review-composer-note').fill('调整这一段');
  await page.locator('#review-composer-note').press('Enter');
  await page.locator('.review-card').waitFor();
  await page.locator('.review-card [data-action="review-generate"]').click();
  await page.locator('.review-change').first().waitFor();
  await openPanel();
  const reviewDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '审阅生成修订' }).first();
  await reviewDone.waitFor();
  assert.match(await reviewDone.innerText(), /已生成修订提案/);
  await closePanel();
  const beforeAccept = load().chapters[0].version;
  await page.locator('.review-change [data-action="review-accept"]').first().click();
  await until('接受修订写入正文', (book) => book.chapters[0].version > beforeAccept);
  await page.locator('.task-trigger .task-pip').waitFor();
  await openPanel();
  const writeDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '接受修订并写入正文' }).first();
  await writeDone.waitFor();
  await writeDone.locator('[data-action="task-jump"]').click();
  await page.locator('.task-panel').waitFor({ state: 'detached' });
  await page.locator('.review-dock').waitFor();
  await page.waitForFunction(() => !document.querySelector('.task-trigger .task-pip, .task-trigger .task-count'));
  console.log('✓ 审阅：生成修订 / 接受写回 / 未读提示 / 跳回批注');

  // 重启派生：制造运行中批次与残留交接尝试，重启后应变为中断任务并清理残留。
  await stub('');
  await stop();
  const store = openStore(join(profile, 'writing.sqlite'));
  let snapshot;
  try {
    snapshot = JSON.parse(store.getSnapshot());
    const book = snapshot.projects.find((item) => item.title === '任务聚合验收');
    book.production.writingBatch = { id: 'recovered-batch', planVersion: book.production.planVersion, chapterIds: [book.chapters[0].id, book.chapters[1].id], cursor: 0, state: 'running', usedCalls: 1, callLimit: 4, chapterUsed: 1, perChapterLimit: 4, parts: [] };
    book.chapters[0].handoffAttempt = { id: 'recovered-handoff', revision: book.chapters[0].version, fingerprint: 'stale' };
    store.putSnapshot(JSON.stringify(snapshot));
  } finally { store.close(); }
  await launch();
  await openHomeProject(page, '任务聚合验收');
  await page.locator('.task-trigger .task-pip').waitFor();
  await openPanel();
  await page.waitForFunction(() => document.querySelectorAll('.task-panel .task-view[data-task-state="interrupted"]').length >= 2);
  const panelText = await page.locator('.task-panel').innerText();
  assert.match(panelText, /上次正文生成/);
  assert.match(panelText, /重新提取事实与角色状态/);
  assert.match(panelText, /上次提取中断/);
  await until('清理已随导航保存', (book) => !book.chapters[0].handoffAttempt && book.production.writingBatch?.state === 'paused');
  console.log('✓ 重启派生：运行中批次与残留交接显示为中断任务并清理残留');

  console.log('PASS task-center: formal writing, handoff cancel/summary, review writeback, restart recovery');
} finally {
  try { await stop(); } finally { cleanup(); }
}

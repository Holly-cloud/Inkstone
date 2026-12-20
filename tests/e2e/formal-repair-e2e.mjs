import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

// 正式正文形态修复：命中 prose-check 后自动定向改写、整章复验，达到轮次上限才暂停。
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'formal-repair-e2e-');
const profile = join(dir, 'profile');
const artifacts = join(root, 'tests', 'artifacts');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|ZHIJIAN_FORMAL_STUB|WRITING_AI_.*)$/iu.test(key)));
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
    try { book = load(); } catch { /* 读写撞车时下一轮再读 */ }
    if (book && done(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + what + ' · ' + JSON.stringify(book?.production?.writingBatch ?? null));
    await sleep(40);
  }
}
const action = (name) => page.locator('[data-action="' + name + '"]');
const dialog = () => page.locator('#dialog');
const submitWriting = () => dialog().locator('[data-action="production-writing-confirm"]');
const toast = () => page.locator('#toast');
const stub = (mode) => app.evaluate((_, value) => {
  if (value) process.env.ZHIJIAN_FORMAL_STUB = value;
  else delete process.env.ZHIJIAN_FORMAL_STUB;
}, mode);
const traces = () => JSON.parse(readFileSync(join(profile, 'developer', 'model-traces.json'), 'utf8'));

async function launch() {
  app = await electron.launch({ executablePath: electronPath, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width: 1424, height: 921 });
}

try {
  mkdirSync(artifacts, { recursive: true });
  seedDesktopFixture(profile);
  await launch();
  await openHomeProject(page, '雾港来信');
  await page.getByRole('button', { name: '返回首页' }).click();
  await page.click('.home [data-action="new-project"]');
  await page.locator('[data-create-next]').click();
  await page.locator('.step[data-step="info"]').waitFor();
  await page.fill('[name="title"]', '正文修复验收');
  await page.fill('[name="genre"]', '悬疑');
  await page.fill('[name="premise"]', '选择的代价');
  await page.getByRole('button', { name: '新建作品', exact: true }).click();
  await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
  await page.getByRole('button', { name: '开始准备', exact: true }).click();
  await until('准备自动应用', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
  await page.locator('.page-rail-item[data-value="results"]').click();
  await page.getByRole('button', { name: '去写正文', exact: true }).click();

  // 1) 命中两条形态规则 → 一次定向修复 → 整章复验通过 → 写入正本。
  await stub('prose-repair-slow');
  await action('production-single').click();
  await submitWriting().click();
  await toast().filter({ hasText: '已开始：生成本章' }).waitFor();
  await page.locator('.task-trigger').click();
  await page.locator('.task-panel').waitFor();
  await page.locator('.task-panel .task-phase').filter({ hasText: '正在改写命中句段' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'formal-repair-after-1424x921.png'), animations: 'disabled' });
  const staged = await until('修复后进入待审稿', (book) => book.production.writingBatch?.state === 'paused' && Boolean(book.chapters[0].pendingDraft?.body));
  const pending = staged.chapters[0];
  assert.equal(pending.body, '', '通过审阅前不写正本');
  assert.match(pending.pendingDraft.body, /他收起账本，转身往外走。/u);
  assert.match(pending.pendingDraft.body, /他压低声音，把账本合上，屋里静了下来。/u);
  assert.doesNotMatch(pending.pendingDraft.body, /不是来道歉的，是来收账的。/u);
  assert.doesNotMatch(pending.pendingDraft.body, /声音不大却/u);
  const repairRows = traces().filter((row) => row.task === 'formal-prose-repair');
  assert.equal(repairRows.length, 1);
  const repairInput = JSON.parse(repairRows[0].user);
  assert.equal(repairInput.chapterId, pending.id);
  assert.equal(repairInput.round, 1);
  assert.equal(repairInput.targets.length, 2);
  assert.match(repairInput.targets[0].text, /不是来道歉的，是来收账的/u);
  assert.match(repairInput.targets[1].text, /声音不大却/u);
  assert.ok(repairRows[0].system.includes('只改写 targets 里命中规则的问题句段'));
  if (await page.locator('.task-panel').count()) await page.locator('.task-panel [data-action="close-task-panel"]').click();
  await page.locator('.task-panel').waitFor({ state: 'detached' });
  await page.getByRole('complementary', { name: '写作控制台' }).getByRole('button', { name: '通过审阅' }).click();
  const repaired = await until('通过审阅后写入正本', (book) => book.production.writingBatch?.state === 'done' && Boolean(book.chapters[0].body));
  const first = repaired.chapters[0];
  assert.equal(first.state, '已完成');
  assert.match(first.body, /他收起账本，转身往外走。/u);
  assert.match(first.body, /他压低声音，把账本合上，屋里静了下来。/u);
  assert.doesNotMatch(first.body, /不是来道歉的，是来收账的。/u);
  assert.doesNotMatch(first.body, /声音不大却/u);
  assert.equal(first.previousBody, undefined);
  assert.equal(repaired.production.writingBatch.usedCalls, 4, '2 段正文 + 1 次修复 + 1 次审批提取');
  assert.equal(repaired.production.writingBatch.chapterUsed, 0);
  console.log('PASS 修复成功：命中→定向改写→复验进入待审稿→通过审阅写入正本，调用 4 次');

  // 2) 四轮修复仍不通过 → 暂停，且任务面板与批次原因完整列出全部未处理项。
  await page.locator('.chapter-nav .chapter-tab').nth(1).click();
  await stub('prose-stuck');
  await action('production-single').click();
  await submitWriting().click();
  const stuck = await until('四轮修复后暂停', (book) => book.production.writingBatch?.state === 'paused' && Boolean(book.production.writingBatch.chapterIds[book.production.writingBatch.cursor]));
  const batch = stuck.production.writingBatch;
  assert.equal(batch.failureCode, 'semantic');
  assert.equal(batch.usedCalls, 6, '2 段正文 + 4 次修复，未调用提取');
  assert.equal(batch.chapterUsed, 6);
  assert.equal(batch.repair, undefined);
  assert.equal(stuck.chapters[1].body, '');
  for (const part of ['不是来道歉的，是来收账的', '声音不大却', '不是A，是B', '音量反差腔']) {
    assert.ok(batch.reason.includes(part), '暂停原因缺少：' + part + ' · ' + batch.reason);
  }
  assert.equal((batch.reason.match(/正文第 \d+ 段/gu) ?? []).length, 2, '暂停原因要逐条列出全部未处理项：' + batch.reason);
  assert.doesNotMatch(batch.reason, /另有 \d+ 条未处理/u);
  const stuckRows = traces().filter((row) => row.task === 'formal-prose-repair' && JSON.parse(row.user).chapterId === stuck.chapters[1].id);
  assert.equal(stuckRows.length, 4);
  assert.deepEqual(stuckRows.map((row) => JSON.parse(row.user).round).sort(), [1, 2, 3, 4]);
  await page.locator('.task-trigger').click();
  await page.locator('.task-panel').waitFor();
  const pausedText = await page.locator('.task-panel .task-view[data-task-state="failed"]').filter({ hasText: '生成本章' }).first().innerText();
  assert.equal((pausedText.match(/正文第 \d+ 段/gu) ?? []).length, 2);
  assert.match(pausedText, /不是A，是B/u);
  assert.match(pausedText, /音量反差腔/u);
  await page.screenshot({ path: join(artifacts, 'formal-repair-stuck-1424x921.png'), animations: 'disabled' });
  console.log('PASS 四轮上限：暂停并完整展示全部未处理项，调用 6 次');
  console.log('PASS formal repair: targeted rewrite, whole-chapter recheck, cap and full findings');
} finally {
  try {
    if (app?.process().exitCode === null) {
      const exit = once(app.process(), 'exit');
      await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
      await exit;
    }
  } finally { cleanup(); }
}

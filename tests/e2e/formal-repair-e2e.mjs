import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPrepCard, openWorkbenchDrawer, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

// 正式正文文笔质控：hard/ack 命中自动定向返工一次，返工后无论结果都应用并保留提示。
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
  await openPrepCard(page);
  await page.getByRole('button', { name: '开始准备', exact: true }).click();
  await until('准备自动应用', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
  await openWorkbenchDrawer(page, 'results');
  await page.getByRole('button', { name: '去写正文', exact: true }).click();
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();

  // 1) 命中两条形态规则 → 一次定向修复 → 整章复验通过 → 写入正本。
  await stub('prose-repair-slow');
  await action('production-single').click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
  await toast().filter({ hasText: '已开始：生成本章' }).waitFor();
  await page.locator('.task-trigger').click();
  await page.locator('.task-panel').waitFor();
  await page.locator('.task-panel .task-phase').filter({ hasText: '正在改写命中句段' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'formal-repair-after-1424x921.png'), animations: 'disabled' });
  const repaired = await until('修复后自动应用正文', (book) => book.production.writingBatch?.state === 'done' && book.chapters[0].state === '已完成' && Boolean(book.chapters[0].body));
  const pending = repaired.chapters[0];
  assert.match(pending.body, /他收起账本，转身往外走。/u);
  assert.match(pending.body, /他压低声音，把账本合上，屋里静了下来。/u);
  assert.doesNotMatch(pending.body, /不是来道歉的，是来收账的。/u);
  assert.doesNotMatch(pending.body, /声音不大却/u);
  assert.equal(Object.hasOwn(pending, 'pendingDraft'), false);
  assert.equal(repaired.chapters[0].proseCheck.reworked, true);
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
  const first = repaired.chapters[0];
  assert.equal(first.state, '已完成');
  assert.equal(first.previousBody, undefined);
  assert.equal(repaired.production.writingBatch.usedCalls, 4, '2 段正文 + 1 次修复 + 1 次自动提取');
  assert.equal(repaired.production.writingBatch.chapterUsed, 0);
  assert.equal(repaired.production.writingBatch.cursor, 1);
  assert.ok(first.confirmedHandoff, '正文自动应用后自动提取交接');
  console.log('PASS 修复成功：命中→定向改写→复验自动应用→自动提取写入资料，调用 4 次');

  // 2) 返工一次后仍命中 hard/ack → 不再循环返工，照样应用正文并给出可见提示。
  await page.locator('.chapter-nav .chapter-tab').nth(1).click();
  await stub('prose-stuck');
  await action('production-single').click();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
  const stuck = await until('返工后仍命中仍自动应用', (book) => book.production.writingBatch?.state === 'done' && book.chapters[1].state === '已完成' && Boolean(book.chapters[1].body));
  const batch = stuck.production.writingBatch;
  assert.equal(batch.usedCalls, 4, '2 段正文 + 1 次返工 + 1 次自动提取');
  assert.equal(batch.repair, undefined);
  const applied = stuck.chapters[1];
  assert.match(applied.body, /不是来道歉的，是来收账的/u, '返工后仍有问题也应用正文');
  assert.match(applied.body, /声音不大却/u);
  assert.equal(applied.proseCheck.reworked, true);
  const remaining = applied.proseCheck.findings.filter((item) => item.level === 'hard' || item.level === 'ack');
  assert.equal(remaining.length, 2, '质控结果继续记录');
  const stuckRows = traces().filter((row) => row.task === 'formal-prose-repair' && JSON.parse(row.user).chapterId === applied.id);
  assert.equal(stuckRows.length, 1, '最多只返工一次');
  assert.equal(JSON.parse(stuckRows[0].user).round, 1);
  const hint = page.locator('[data-prose-check]').first();
  await hint.waitFor();
  const hintText = await hint.innerText();
  assert.match(hintText, /文笔质控提示 2 条/u);
  assert.match(hintText, /正文已应用/u);
  assert.match(hintText, /已自动返工 1 次/u);
  assert.doesNotMatch(await page.locator('.writing-control').innerText(), /待审稿|通过审阅|退回重写/u);
  await page.screenshot({ path: join(artifacts, 'formal-repair-stuck-applied-1424x921.png'), animations: 'disabled' });
  console.log('PASS 单次返工：返工后仍命中 hard/ack 也应用正文，提示可见，调用 4 次');
  console.log('PASS formal repair: targeted rewrite once, apply after rework, visible prose hint');
} finally {
  try {
    if (app?.process().exitCode === null) {
      const exit = once(app.process(), 'exit');
      await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
      await exit;
    }
  } finally { cleanup(); }
}

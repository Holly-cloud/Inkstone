import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { resolve, join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialCount, trialDirectory } from '../../src/project/trial-production.js';

const root = resolve(import.meta.dirname, '../..');
const { dir, cleanup } = trialTemp(root, 'trial-production-e2e-');
const profile = join(dir, 'Inkstone');
const executablePath = (await import('electron')).default;
let app;
let page;
async function start() {
  app = await electron.launch({ executablePath, args: [join(root, "tests/fixtures/transport-entry.mjs"), '--inkstone-test-transports', '--user-data-dir=' + profile], cwd: root });
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('试用不允许联网'); }; });
  page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  await page.waitForSelector('.home');
}
const action = (name) => page.locator('[data-action="' + name + '"]');
// Reading through preload would reset the live editor's CAS baseline.
function load(scope) {
  const db = new DatabaseSync(scope ? join(profile, scope, 'writing.sqlite') : join(profile, 'writing.sqlite'), { readOnly: true });
  try { return JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? null); }
  finally { db.close(); }
}
const traces = () => page.evaluate(async () => (await window.zhijianDesktop.modelTraces()).value);
async function create(title) {
  await action('switcher').click();
  await action('new-project').click();
  await page.locator('#dialog [name="title"]').fill(title);
  await page.locator('#dialog [name="mode"][value="' + trialDirectory + '"]').check();
  await page.locator('#dialog [type="submit"]').click();
  await page.locator('.nav [data-value=write]').click();
  await action('trial-cancel').waitFor();
}
async function saved() {
  await page.waitForFunction(() => !document.querySelector('[data-saved]').textContent.includes('正在保存'));
  assert.match(await page.locator('[data-saved]').innerText(), /已保存到本地/);
}

try {
  seedDesktopFixture(profile);
  await start();
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value=write]').click();
  const normalBefore = load();
  await action('model-settings').click();
  await page.locator('#developer-mode').check();
  await action('model-traces').waitFor();
  await page.locator('.dialog-head [data-action="close-dialog"]').click();
  await create('断点试用');
  await page.waitForFunction(() => document.querySelectorAll('.chapter-nav [data-state="已生成 · 待审阅"]').length >= 2, null, { polling: 15 });
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(10000) });
  if (process.platform === 'win32') {
    const killed = spawnSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { encoding: 'utf8' });
    assert.equal(killed.status, 0, killed.stderr);
  } else app.process().kill('SIGKILL');
  await exited;
  app = null;
  await start();
  assert.equal(await page.locator('.home button.home-card', { hasText: '断点试用' }).count(), 0);
  assert.deepEqual(load(), normalBefore);
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value=write]').click();
  const normalAfterOpen = load();
  await action('switcher').click();
  await action('pick-project').filter({ hasText: '断点试用' }).click();
  await page.locator('.nav [data-value=write]').click();
  await action('trial-resume').waitFor();
  const before = (await load(trialDirectory)).projects[0];
  assert.ok(before.production.next >= 2 && before.production.next < trialCount);
  assert.ok(before.chapters.slice(before.production.next).every((chapter) => !chapter.pendingDraft && !chapter.body));
  assert.deepEqual(load(), normalAfterOpen);
  assert.ok(existsSync(join(profile, trialDirectory, 'writing.sqlite')));
  console.log('✓ 真实进程中断，隔离库恢复已保存检查点，无半章');
  await action('trial-resume').click();
  await page.getByText('已生成完毕，请逐章审阅', { exact: true }).waitFor();
  const book = (await load(trialDirectory)).projects[0];
  assert.equal(book.chapters.length, trialCount);
  assert.ok(book.chapters.every((chapter) => chapter.pendingDraft?.after.length >= 100 && !chapter.body));
  const completed = (await traces()).filter((row) => row.task === 'trial-chapter' && row.status === 'ok').map((row) => JSON.parse(row.user).chapterId);
  assert.deepEqual(new Set(completed), new Set(book.chapters.map((chapter) => chapter.id)));
  for (const chapter of before.chapters.slice(0, before.production.next)) assert.equal(completed.filter((id) => id === chapter.id).length, 1);
  await action('model-settings').click();
  await action('model-traces').click();
  await page.locator('.trace-list summary').first().waitFor();
  assert.match(await page.locator('.trace-list').innerText(), /trial20-stub|trial-chapter/);
  await page.locator('.dialog-head [data-action="close-dialog"]').click();
  console.log('✓ 足量待审稿与固定线路记录；已落盘章未重复请求');
  for (let i = 0; i < trialCount; i++) {
    const row = page.locator('.chapter-nav .chapter-tab').nth(i);
    await row.click();
    assert.match(await page.locator('.candidate-copy').innerText(), /许灯/);
    const approve = action('approve-chapter');
    assert.ok(await approve.isEnabled(), '第 ' + (i + 1) + ' 章审批按钮不可用');
    await approve.click();
    assert.match(await row.innerText(), /已完成/);
  }
  await saved();
  assert.ok((await load(trialDirectory)).projects[0].chapters.every((chapter) => chapter.body && chapter.version === 1 && chapter.history[0].body === '' && !chapter.pendingDraft));
  console.log('✓ 二十章均可打开并逐章审批，保存原正文历史');
  await create('取消试用');
  await page.waitForFunction(() => Boolean(document.querySelector('.chapter-nav [data-state="已生成 · 待审阅"]')), null, { polling: 15 });
  await action('trial-cancel').click();
  await action('trial-resume').waitFor();
  await saved();
  const cancelled = (await load(trialDirectory)).projects.find((item) => item.title === '取消试用');
  assert.equal(cancelled.production.sessionState, 'paused');
  assert.ok(cancelled.production.next > 0 && cancelled.production.next < trialCount);
  assert.ok(cancelled.chapters.slice(0, cancelled.production.next).every((chapter) => chapter.pendingDraft?.after.length >= 100 && !chapter.body));
  assert.ok(cancelled.chapters.slice(cancelled.production.next).every((chapter) => !chapter.pendingDraft && !chapter.body));
  console.log('✓ 取消仅保留先前存好的整章，没有残留半章');
  await app.close();
  app = null;
} finally {
  // An unsaved-work modal must not hide the original test failure.
  if (app?.process().exitCode === null) {
    const child = app.process();
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    else child.kill('SIGKILL');
    await exited;
  }
  cleanup();
}

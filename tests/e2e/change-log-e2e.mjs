// 段一：正文级 AI 改动日志与「撤回最近一次 AI 改动」的桌面端到端。
//   自由写作档：助手把整章写进来（模型用桩，不联网）→ 一条 AI 记录 → 撤回 → 正文复原；
//   作者手改、恢复历史版本：账本不新增，手改后撤回按钮拒绝（不覆盖手改）；
//   定稿章：通过审阅（采纳+定稿）后撤回按钮不可点，并说明原因；
//   全程用隔离数据目录与合成作品，不碰真实作品库。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject } from '../fixtures/desktop-work.mjs';
import { trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';
import { seed } from '../../src/project/example-project.js';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { stageDraft, queueDraft } from '../../src/manuscript/draft-workflow.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'change-log-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
const database = path.join(profile, 'writing.sqlite');
let app;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function rows() {
  let db;
  try { db = new DatabaseSync(database, { readOnly: true }); }
  catch { return []; }
  try { return db.prepare('SELECT * FROM change_log ORDER BY seq DESC').all(); }
  catch { return []; }
  finally { db.close(); }
}
async function until(what, done, timeout = 30000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (done()) return;
    if (Date.now() > deadline) throw new Error('等待超时：' + what);
    await sleep(60);
  }
}

try {
  // 合成作品：第一章有正文，第二章带一份「AI 已生成」的整章候选（不调模型，用应用自己的函数生成）
  const workspace = structuredClone(seed);
  const book = workspace.projects[0];
  const waiting = book.chapters[1];
  waiting.body = '';
  assert.ok(queueDraft(book, waiting, stageDraft(book, waiting, '她拆开那封信，纸上有海水的味道。信纸边缘有一道折痕，像是被人反复摊开又合上。她把信举到灯下，看见日期是七年前。')));
  fs.mkdirSync(profile, { recursive: true });
  const store = openStore(database);
  try { store.putSnapshot(JSON.stringify(workspace), 0); } finally { store.close(); }

  app = await electron.launch({ executablePath, cwd: root, args: trialArgs({ root, profile, fallback }), env: trialEnv(process.env, fallback) });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, book.title);
  await page.waitForSelector('.ai-button');

  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
      if (task !== 'assistant') throw new Error('Unexpected model task');
      return { ok: true, value: JSON.stringify({ kind: 'tool', tool: 'save-manuscript', id: input.currentChapter, fields: { body: '替身' } }) };
    });
  });
  await page.reload();
  await openHomeProject(page, book.title);
  await page.waitForSelector('.ai-button');

  const chapter = () => {
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      const snapshot = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
      const data = snapshot.projects.find((item) => item.id === snapshot.projectId);
      return { chapter: data.chapters.find((item) => item.id === snapshot.chapterId), data };
    } finally { db.close(); }
  };
  const original = chapter().chapter.body;
  assert.ok(original.trim(), '第一章要有正文');

  // 助手写整章 → 一条来源为 AI 的记录
  const rewrite = async (prompt) => {
    await page.click('.ai-button');
    await page.getByText('已配置 · 三条任务线路').waitFor();
    await page.fill('#assistant-input', prompt);
    await page.locator('#composer [type=submit]').click();
    const confirm = page.getByRole('dialog', { name: '将要执行的操作' });
    await confirm.waitFor();
    await confirm.getByRole('button', { name: '确认执行' }).click();
    await confirm.waitFor({ state: 'hidden' });
    await page.locator('[data-saved]').getByText('已保存到本地').waitFor();
    await page.click('.ai-button');
    await page.locator('#change-log summary').waitFor();
  };

  await rewrite('把这一章改成新的写法');
  await until('写入了正文并记下一条 AI 记录', () => rows().length === 1 && chapter().chapter.body !== original);
  const [written] = rows();
  assert.equal(written.source, 'ai');
  assert.equal(written.op, 'rewrite');
  assert.equal(written.before, original);
  assert.equal(written.after, chapter().chapter.body);
  const afterWrite = chapter().chapter;
  console.log('✓ 自由档：AI 写入整章 → 一条 source=ai / op=rewrite 的记录');

  // 改动记录面板：只有 AI 记录，撤回按钮可点
  await page.click('#change-log summary');
  const revert = page.locator('#change-log-body [data-action="revert-change"]');
  await revert.waitFor();
  assert.match(await page.locator('#change-log-body').innerText(), /重写整章/u);
  assert.equal((await page.locator('#change-log-body').innerText()).includes('作者'), false, '列表只列 AI 改动');
  assert.equal(await revert.isDisabled(), false);
  console.log('✓ 面板：当前章看得到这条 AI 记录，撤回按钮可点，不列作者记录');

  // 撤回：正文复原、版本 +1、原记录标成被撤回、日志多一条
  await revert.click();
  const dialog = page.locator('#dialog');
  await dialog.getByText('撤回这次 AI 改动？').waitFor();
  await dialog.locator('button[type="submit"]').click();
  await page.locator('[data-saved]').getByText('已保存到本地').waitFor();
  await until('撤回记录落库', () => rows().length === 2 && chapter().chapter.body === original);
  const [revertRow, adoptRow] = rows();
  assert.equal(revertRow.op, 'revert');
  assert.equal(adoptRow.reverted_by, revertRow.id);
  assert.equal(chapter().chapter.version, afterWrite.version + 1);
  assert.equal(await page.locator('#manuscript').inputValue(), original);
  await page.click('#change-log summary');
  await page.locator('#change-log-body').getByText('已被撤回', { exact: false }).waitFor();
  assert.equal(await page.locator('#change-log-body [data-action="revert-change"]').isDisabled(), true);
  console.log('✓ 撤回：正文复原、版本 +1、原记录「已被撤回」、日志多一条');

  // 再改写一次后被作者手改：账本不新增，撤回被拒绝（不覆盖手改）
  await rewrite('再改一版');
  await until('第二条 AI 改写记录', () => rows().length === 3 && chapter().chapter.body === '替身');
  assert.equal(rows()[0].op, 'rewrite');
  await page.click('[data-action="manual-edit"]');
  await page.fill('#manuscript', '替身，作者自己补的结尾。');
  await page.locator('[data-saved]').getByText('已保存到本地').waitFor();
  await until('手改已落盘', () => chapter().chapter.body === '替身，作者自己补的结尾。');
  assert.equal(rows().length, 3, '作者手改不产生记录');
  await page.click('#change-log summary');
  const blocked = page.locator('#change-log-body [data-action="revert-change"]');
  await blocked.waitFor();
  assert.equal(await blocked.isDisabled(), true, '手改之后撤回不可点');
  assert.match(await page.locator('#change-log-body').innerText(), /正文在此之后被改过/u);
  assert.equal(await page.locator('#manuscript').inputValue(), '替身，作者自己补的结尾。');
  console.log('✓ 作者手改：账本不新增，撤回被拒且正文保持作者的手改');

  // 恢复历史版本：正文回到旧稿，账本不新增
  await page.click('[data-action="history"]');
  const versions = page.locator('#dialog');
  await versions.getByText('版本历史').first().waitFor();
  await versions.locator('summary').first().click();
  await versions.getByRole('button', { name: '恢复此版本' }).first().click();
  const restoreDialog = page.locator('#dialog');
  await restoreDialog.getByText('恢复此版本？').waitFor();
  await restoreDialog.locator('button[type="submit"]').click();
  await page.locator('[data-saved]').getByText('已保存到本地').waitFor();
  await until('恢复历史版本落盘', () => chapter().chapter.body === original);
  assert.equal(rows().length, 3, '恢复历史版本不产生记录');
  console.log('✓ 恢复历史版本：正文回到旧稿，账本一条不增');

  // 定稿章：通过审阅（采纳 + 定稿）→ 一条采纳记录；此后撤回按钮不可点
  await page.locator('.chapter-nav .chapter-tab').nth(1).click();
  await page.locator('[data-action="approve-chapter"]').click();
  await page.locator('[data-saved]').getByText('已保存到本地').waitFor();
  await until('采纳候选并定稿', () => chapter().chapter.state === '已完成' && rows().length === 4);
  assert.equal(rows()[0].op, 'adopt');
  await page.locator('#change-log summary').click();
  const protectedButton = page.locator('#change-log-body [data-action="revert-change"]');
  await protectedButton.waitFor();
  assert.equal(await protectedButton.isDisabled(), true);
  assert.match(await page.locator('#change-log-body').innerText(), /本章已定稿/u);
  console.log('✓ 定稿章：撤回按钮不可点，说明「要先重开本章」');

  assert.deepEqual(errors, []);
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

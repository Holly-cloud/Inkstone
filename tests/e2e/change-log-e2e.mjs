// 段一：正文级 AI 改动日志与「撤回最近一次 AI 改动」的桌面端到端。
//   自由写作档：助手整章替换需要确认，不保留改前正文。
//   自动应用的章：生成完成即写入正文并标为已完成，此后撤回按钮不可点，并说明原因；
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
  // 合成作品：第一章有正文，第二章留空，稍后由生成任务自动应用
  const workspace = structuredClone(seed);
  const book = workspace.projects[0];
  const waiting = book.chapters[1];
  waiting.body = '';
  waiting.state = '已规划';
  const generatedText = '她拆开那封信，纸上有海水的味道。信纸边缘有一道折痕，像是被人反复摊开又合上。她把信举到灯下，看见日期是七年前。';
  fs.mkdirSync(profile, { recursive: true });
  const store = openStore(database);
  try { store.putSnapshot(JSON.stringify(workspace), 0); } finally { store.close(); }

  app = await electron.launch({ executablePath, cwd: root, args: trialArgs({ root, profile, fallback }), env: trialEnv(process.env, fallback) });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, book.title);
  await page.locator('.nav [data-value="workbench"]').click();
  await page.waitForSelector('.assistant-ball');

  await app.evaluate(({ ipcMain }, generatedText) => {
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
      if (task === 'draft') return { ok: true, value: generatedText };
      if (task !== 'assistant') throw new Error('Unexpected model task');
      return { ok: true, value: JSON.stringify({ kind: 'tool', tool: 'save-manuscript', id: input.currentChapter, fields: { body: '替身' } }) };
    });
  }, generatedText);
  await page.reload();
  await openHomeProject(page, book.title);
  await page.locator('.nav [data-value="workbench"]').click();
  await page.waitForSelector('.assistant-ball');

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

  const targetId = chapter().chapter.id;
  await page.click('.assistant-ball');
  await page.getByText('已配置 · 四条任务线路').waitFor();
  const confirm = page.getByRole('dialog', { name: '改写草稿 · 雾抵达之前' });
  const propose = async prompt => {
    await page.fill('#assistant-input', prompt);
    await page.locator('#composer [type=submit]').click();
    await page.locator('.assistant-artifact').filter({ hasText: '改写草稿' }).last().locator('[data-action="view-artifact"]').click();
    await confirm.getByText('确认后将替换本章旧正文并保存旧稿到版本历史。').waitFor();
  };
  await propose('把这一章改成新的写法');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(chapter().chapter.body, original);
  await propose('重新改写');
  await confirm.getByRole('button', { name: '确认使用' }).click();
  await confirm.waitFor({ state: 'hidden' });
  await until('重写已保存', () => chapter().chapter.body === '替身');
  assert.equal(chapter().chapter.id, targetId);
  assert.equal(rows().length, 0);
  await page.locator('#tool-dock [data-action="close-dock"]').click();
  await page.locator('#tool-dock').waitFor({ state: 'detached' });
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();
  await page.click('#change-log summary');
  const revert = page.locator('#change-log-body [data-action="revert-change"]');
  await revert.waitFor();
  assert.equal(await revert.isDisabled(), true);
  await page.click('[data-action="wb-console-close"]');
  await page.waitForFunction(() => !document.querySelector('.wb-console-open'));
  await page.click('[data-action="history"]');
  assert.equal(await page.getByRole('button', { name: '恢复此版本' }).count(), 0);
  await page.keyboard.press('Escape');
  console.log('✓ 自由档：确认才替换，旧稿未入账，没有恢复或撤回入口');

  // 自动应用的章：生成完成直接写入正文并标为已完成 → 一条采纳记录；此后撤回按钮不可点
  await page.locator('.chapter-nav .chapter-tab').nth(1).click();
  await page.click('[data-action="wb-console-toggle"]');
  await page.locator('.ai-control').waitFor();
  await page.locator('[data-action="continue"]').click();
  await page.locator('[data-saved]').getByText('已保存到本地').waitFor();
  await until('生成完成自动应用', () => chapter().chapter.body === generatedText && chapter().chapter.state === '已完成' && rows().length === 1);
  assert.equal(rows()[0].op, 'adopt');
  assert.equal(Object.hasOwn(chapter().chapter, 'pendingDraft'), false);
  await page.locator('#change-log summary').click();
  const protectedButton = page.locator('#change-log-body [data-action="revert-change"]');
  await protectedButton.waitFor();
  assert.equal(await protectedButton.isDisabled(), true);
  assert.match(await page.locator('#change-log-body').innerText(), /本章已完成/u);
  console.log('✓ 已完成章节：撤回按钮不可点，说明不自动撤回');

  assert.deepEqual(errors, []);
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

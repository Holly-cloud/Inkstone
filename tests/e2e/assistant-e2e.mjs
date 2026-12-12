import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-assistant-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
let app;
try {
  seedDesktopFixture(profile);
  app = await electron.launch({ executablePath, cwd: root, args: trialArgs({ root, profile, fallback }), env: trialEnv(process.env, fallback) });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '雾港来信');
  await page.waitForSelector('.ai-button');
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
      if (task !== 'assistant') throw new Error('Unexpected model task');
      const tool = input.request === '读' ? { tool: 'search-chapters', id: '地图' }
        : input.request === '危险' ? { tool: 'clear-data' }
        : { tool: 'save-manuscript', id: input.currentChapter, fields: { body: '合成夹具：确认后写入的新稿。' } };
      return { ok: true, value: JSON.stringify({ kind: 'tool', ...tool }) };
    });
  });
  await page.reload();
  // 重载回首页：view 是模块级状态，刷新后不会自动回到刚才的作品，要重新打开。
  await openHomeProject(page, '雾港来信');
  await page.click('.ai-button');
  await page.getByText('已配置 · 三条任务线路').waitFor();
  const send = async (value) => {
    await page.fill('#assistant-input', value);
    await page.locator('#composer [type=submit]').click();
  };
  const snapshot = () => page.evaluate(async () => (await window.zhijianDesktop.load()).value);
  const body = page.locator('#manuscript');
  const original = await body.inputValue();
  await send('读');
  assert.equal(await page.getByRole('button', { name: '允许并继续' }).count(), 0);
  await page.waitForFunction(() => document.querySelector('#directory-search')?.value === '地图');
  assert.equal(await page.getByRole('dialog', { name: '将要执行的操作' }).count(), 0);
  console.log('✓ read：直接执行章节搜索');

  // 每次 desktop.load() 都会把 preload 的修订号基线刷成库里的值，其后保存必撞冲突；
  // 所以写入期间不读存储，读只放在最后一次写入之后。
  const written = '合成夹具：确认后写入的新稿。';
  const confirm = page.getByRole('dialog', { name: '将要执行的操作' });
  await send('写');
  await confirm.getByText('影响范围：', { exact: false }).waitFor();
  assert.equal(await body.inputValue(), original);
  await confirm.getByRole('button', { name: '确认执行' }).click();
  await confirm.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !document.querySelector('[data-saved]')?.textContent.includes('正在保存'));
  assert.match(await page.locator('[data-saved]').textContent(), /已保存到本地/);
  const data = JSON.parse(await snapshot());
  const chapter = data.projects.find(({ id }) => id === data.projectId).chapters.find(({ id }) => id === data.chapterId);
  assert.equal(await body.inputValue(), written);
  assert.equal(chapter.body, written);
  assert.equal(chapter.history[0].body, original);
  console.log('✓ write：确认前不写入，确认后更新界面并落库，原稿保留为快照');

  await send('写');
  await confirm.getByText('影响范围：', { exact: false }).waitFor();
  assert.equal(await body.inputValue(), written);
  await confirm.getByRole('button', { name: '取消' }).click();
  assert.equal(await body.inputValue(), written);
  assert.equal(await snapshot(), JSON.stringify(data));
  console.log('✓ write：取消后不写入');

  await send('危险');
  await page.getByText('破坏性操作只能由作者在界面执行。', { exact: true }).waitFor();
  assert.equal(await confirm.count(), 0);
  assert.equal(await snapshot(), JSON.stringify(data));
  assert.deepEqual(errors, []);
  console.log('✓ destructive：拒绝且不落库');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

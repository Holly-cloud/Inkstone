import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';

// 任务视图的验收：隔离 userData + 合成模型桩，不读 .env、不连真实模型、不碰 %APPDATA%\Inkstone。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-task-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
// 截图留在仓库 .tmp 下（已忽略），不写进用户数据目录。
const shots = path.join(root, '.tmp', 'task-view-evidence');
mkdirSync(shots, { recursive: true });
const shot = (page, name, locator) => locator.screenshot({ path: path.join(shots, name) });
let app;
try {
  seedDesktopFixture(profile);
  app = await electron.launch({ executablePath, cwd: root, args: trialArgs({ root, profile, fallback }), env: trialEnv(process.env, fallback) });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value=write]').click();
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile, '数据库与用户数据都在隔离目录里');
  // 合成桩：每次请求延迟 4 秒，够看清「正在等模型返回」和走动的时钟。
  await app.evaluate(({ ipcMain }) => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', async (_event, _requestId, task, input) => {
      if (task !== 'assistant') throw new Error('Unexpected model task');
      const fed = (Array.isArray(input.sessionHistory) ? input.sessionHistory : [])
        .filter((turn) => typeof turn.text === 'string' && turn.text.startsWith('{"tool"'));
      await wait(6000);
      if (input.request === '慢查') {
        if (!fed.length) return { ok: true, value: JSON.stringify({ kind: 'tool', tool: 'get-chapter', id: 'arrive' }) };
        return { ok: true, value: JSON.stringify({ kind: 'message', text: '合成夹具：两步都做完了。' }) };
      }
      // 走真实的失败通道：主进程回 ok:false，客户端抛错，界面显示干净的原因。
      if (input.request === '坏') return { ok: false, error: '合成夹具：模型线路不可用。', failureCode: 'no-route' };
      return { ok: true, value: JSON.stringify({ kind: 'message', text: '合成夹具：只答一句。' }) };
    });
  });
  await page.reload();
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value=write]').click();
  await page.click('.ai-button');
  await page.getByText('已配置 · 四条任务线路').waitFor();
  const send = async (value) => {
    await page.fill('#assistant-input', value);
    await page.locator('#composer [type=submit]').click();
  };
  const task = page.locator('#assistant-task');

  // —— 执行中：等模型返回 ——
  await send('慢查');
  await task.waitFor();
  assert.equal(await task.getAttribute('data-task-state'), 'running');
  const waiting = await task.innerText();
  assert.match(waiting, /正在等模型返回/u, '说清当前在等模型');
  assert.match(waiting, /仍在进行/u, '区分仍在进行');
  assert.equal(await task.locator('.task-index').count(), 0, '还没走到第一步，就不编序号');
  assert.equal(await task.locator('[data-task-clock]').innerText(), '刚刚');
  // 时钟自己走：同一处文字会变成「N 秒前」，不需要任何操作。
  await page.waitForFunction(() => /秒前/u.test(document.querySelector('[data-task-clock]')?.textContent ?? ''), null, { timeout: 12000 });
  const ticked = await task.locator('[data-task-clock]').innerText();
  assert.match(ticked, /秒前/u, '最近活动是走动的相对时间');
  assert.equal(await task.getAttribute('data-task-state'), 'running', '还没到 45 秒阈值，仍是进行中');
  await shot(page, 'task-running-waiting.png', task);
  console.log('✓ 执行中：正在等模型返回 + 第 0 步 + 时钟从「刚刚」走到「' + ticked + '」');

  // —— 执行中：第一步做完，接着等第二步 ——
  await task.locator('.task-step').first().waitFor();
  assert.equal((await task.locator('.task-index').innerText()).replace(/\s+/gu, ' '), '第 1 / 2 步');
  assert.match(await task.innerText(), /正在等模型决定下一步/u);
  await shot(page, 'task-running-step.png', task);
  console.log('✓ 执行中：取数完成后显示「第 1 / 2 步」与这一步的名字');

  // —— 已结束：步骤序列与结论留在面板上 ——
  await page.waitForSelector('#assistant-task[data-task-state="done"]', { timeout: 20000 });
  const done = await task.innerText();
  assert.match(done, /已完成/u);
  assert.equal(await page.getByText('合成夹具：两步都做完了。', { exact: true }).count(), 1, '结论只在对话里出现一次，面板不重复');
  assert.match(done, /结束，用时 \d+ 秒/u);
  assert.equal(await task.locator('.task-step').count(), 1, '取过一步就留一步');
  assert.equal(await task.locator('.task-step.is-fail').count(), 0);
  assert.equal((await task.locator('.task-index').innerText()).replace(/\s+/gu, ' '), '走到第 1 / 2 步', '结束后说清走到第几步，不冒充走完');
  assert.equal(await task.locator('[data-action="cancel-ai"]').count(), 0, '结束后没有取消按钮');
  await shot(page, 'task-done.png', task);
  console.log('✓ 已结束：已走过的步骤保留，取消按钮撤掉，结论只在对话里出现一次');

  // —— 失败：失败的那一步单独标出来，不混进成功序列 ——
  await send('坏');
  await page.waitForSelector('#assistant-task[data-task-state="failed"]', { timeout: 20000 });
  const failed = await task.innerText();
  assert.match(failed, /未完成/u);
  assert.equal(await task.locator('.task-step').count(), 1, '新的一次任务从空步骤开始，不继承上一次');
  assert.equal(await task.locator('.task-step.is-fail').count(), 1, '失败的那一步单独标记');
  assert.match(failed, /这一步没有完成/u);
  assert.match(failed, /当前没有可用的模型线路。/u, '失败原因写在面板里');
  await shot(page, 'task-failed.png', task);
  console.log('✓ 失败：那一步标成失败并写明原因，成功步骤不会被混进来');

  await shot(page, 'task-window.png', page.locator('.workspace'));
  assert.deepEqual(errors, []);
  console.log('截图：' + shots);
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

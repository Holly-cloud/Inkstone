import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';
import { formalProject } from '../../src/project/formal-production.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-assistant-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
let app;
try {
  // 正式档：与截图里那次一样处于 setup、0/60 已准备；用来验证助手不再撞兜底句。
  const formal = formalProject({ title: '合成正式档', genre: '悬疑', premise: '合成前提：选择的代价', intro: '', guide: '' });
  seedDesktopFixture(profile, [formal]);
  app = await electron.launch({ executablePath, cwd: root, args: trialArgs({ root, profile, fallback }), env: trialEnv(process.env, fallback) });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '雾港来信');
  await page.waitForSelector('.ai-button');
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  // 合成夹具：桩模型与下面断言用的正文都是测试假数据，只在隔离试用容器里跑，不代表真实模型行为。
  await app.evaluate(({ ipcMain }) => {
    globalThis.__assistantCalls = [];
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
      if (task !== 'assistant') throw new Error('Unexpected model task');
      const turns = Array.isArray(input.sessionHistory) ? input.sessionHistory : [];
      const feeds = turns.flatMap((turn) => {
        if (typeof turn.text !== 'string' || !turn.text.startsWith('{"tool"')) return [];
        try { return [JSON.parse(turn.text)]; } catch { return []; }
      });
      const reply = (body) => {
        globalThis.__assistantCalls.push({ request: input.request, fed: feeds.length, tool: body.tool ?? body.kind, roles: turns.map((turn) => turn.role) });
        return { ok: true, value: JSON.stringify(body) };
      };
      // 导航类：循环里只作建议，界面不应被切走。
      if (input.request === '读') return reply({ kind: 'tool', tool: 'search-chapters', id: '地图' });
      // 先查再答：第二步的答复只能从第一步回喂的真实章节资料里拼出来。
      if (input.request === '查') {
        if (!feeds.length) return reply({ kind: 'tool', tool: 'get-chapter', id: 'arrive' });
        const summary = feeds.at(-1).summary ?? '';
        const title = summary.match(/《([^》]+)》/u)?.[1] ?? '（没取到）';
        return reply({ kind: 'message', text: '第 2 步取到：' + title + '，' + (summary.includes('三号栈桥') ? '章纲提到三号栈桥' : '章纲没提到三号栈桥') });
      }
      // 超过步数上限：每次都还要再取一次。
      if (input.request === '多查') return reply({ kind: 'tool', tool: 'get-chapter', id: 'arrive' });
      if (input.request === '写') return reply({ kind: 'tool', tool: 'save-manuscript', id: input.currentChapter, fields: { body: '合成夹具：确认后写入的新稿。' } });
      if (input.request === '危险') return reply({ kind: 'tool', tool: 'clear-data' });
      // 正式档：模型按旧习惯回 changes，正是截图那次的回包形状。
      if (input.request === '安排') return reply({ kind: 'changes', items: [{ action: 'intro', text: '合成夹具：模型擅自改写的简介。' }] });
      // 拿到作品 id 与准备批次后，模型可以直接提议准备批次，而不是猜。
      if (input.request === '安排二') {
        if (!input.projectId || input.production?.phase !== 'setup') throw new Error('正式档输入缺少作品 id 或阶段');
        return reply({ kind: 'tool', tool: 'production-prepare', id: input.projectId });
      }
      throw new Error('Unexpected request');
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
  const calls = () => app.evaluate(() => globalThis.__assistantCalls.map(({ request, fed, tool, roles }) => ({ request, fed, tool, roles })));
  const snapshot = () => page.evaluate(async () => (await window.zhijianDesktop.load()).value);
  const body = page.locator('#manuscript');
  const original = await body.inputValue();
  const confirm = page.getByRole('dialog', { name: '将要执行的操作' });

  await send('读');
  await page.getByText('助手建议：搜索章节', { exact: false }).waitFor();
  assert.equal(await page.locator('#directory-search').inputValue(), '', '导航类工具只作建议，不执行');
  assert.equal(await confirm.count(), 0);
  assert.deepEqual((await calls()).map(({ request, tool }) => [request, tool]), [['读', 'search-chapters']]);
  console.log('✓ 导航：降级为建议，不切界面、不续跑');

  await send('查');
  await page.getByText('第 2 步取到：雾抵达之前，章纲提到三号栈桥', { exact: true }).waitFor();
  await page.getByText('第 1/2 步 · 读取章节资料', { exact: false }).waitFor();
  const afterData = (await calls()).filter(({ request }) => request === '查');
  assert.deepEqual(afterData.map(({ fed, tool }) => [fed, tool]), [[0, 'get-chapter'], [1, 'message']], '一次发送内两步：先取数，再按真实资料作答');
  assert.equal(await confirm.count(), 0);
  assert.equal(await body.inputValue(), original, '只读多步不改正文');
  console.log('✓ 先查再答：一次发送内两次请求，第二次答复引用第一步取回的作品数据');

  const beforeBudget = (await calls()).length;
  await send('多查');
  await page.getByText('还需要 1 步，是否继续', { exact: false }).waitFor();
  await page.waitForTimeout(400);
  const budgetCalls = (await calls()).slice(beforeBudget);
  assert.deepEqual(budgetCalls.map(({ fed, tool }) => [fed, tool]), [[0, 'get-chapter'], [1, 'get-chapter'], [2, 'get-chapter']], 'K=2：两次取数后第三次只收到回包，不再执行');
  assert.deepEqual(budgetCalls.at(-1).roles.slice(-3), ['user', 'assistant', 'user'], '两步之间补助手轮次，user / assistant 交替');
  assert.equal((await calls()).length, beforeBudget + 3, '步数用尽后不自行续跑');
  assert.equal(await body.inputValue(), original);
  console.log('✓ 步数上限：K=2 用尽给文案，自行停在第三次请求');

  // 每次 desktop.load() 都会把 preload 的修订号基线刷成库里的值，其后保存必撞冲突；
  // 所以写入期间不读存储，读只放在最后一次写入之后。
  const written = '合成夹具：确认后写入的新稿。';
  const beforeWrite = (await calls()).length;
  await send('写');
  await confirm.getByText('影响范围：', { exact: false }).waitFor();
  assert.equal(await body.inputValue(), original);
  assert.equal((await calls()).length, beforeWrite + 1, '写操作不自动连跑第二步');
  await confirm.getByRole('button', { name: '确认执行' }).click();
  await confirm.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !document.querySelector('[data-saved]')?.textContent.includes('正在保存'));
  assert.match(await page.locator('[data-saved]').textContent(), /已保存到本地/);
  assert.equal((await calls()).length, beforeWrite + 1, '确认执行后本轮立即结束');
  const data = JSON.parse(await snapshot());
  const chapter = data.projects.find(({ id }) => id === data.projectId).chapters.find(({ id }) => id === data.chapterId);
  assert.equal(await body.inputValue(), written);
  assert.equal(chapter.body, written);
  assert.equal(chapter.history[0].body, original);
  console.log('✓ 写：确认前不写入，确认后落库并立即结束本轮，原稿保留为快照');

  await send('写');
  await confirm.getByText('影响范围：', { exact: false }).waitFor();
  assert.equal(await body.inputValue(), written);
  await confirm.getByRole('button', { name: '取消' }).click();
  assert.equal(await body.inputValue(), written);
  assert.equal(await snapshot(), JSON.stringify(data));
  console.log('✓ 写：取消后不写入');

  await send('危险');
  // 同样的原因现在也会出现在任务视图的失败步骤里，所以这里只认对话里的那条。
  await page.locator('.messages').getByText('破坏性操作只能由作者在界面执行。', { exact: true }).waitFor();
  assert.equal(await confirm.count(), 0);
  assert.equal(await snapshot(), JSON.stringify(data));
  assert.deepEqual(errors, []);
  console.log('✓ destructive：拒绝且不落库');

  // 正式档（截图里的形态）：作者说「你来安排」，模型若回 changes，要给可执行下一步，不能只给兜底句。
  await page.reload();
  await openHomeProject(page, '合成正式档');
  // 正式档准备度页的助手入口是 AI 控制区里的「AI 助手」按钮，不是写作台的 .ai-button。
  if (!(await page.locator('#assistant-input').isVisible())) await page.click('[data-action="dock"][data-value="assistant"]');
  await page.locator('#assistant-input').waitFor();
  const beforeFormal = await snapshot();
  await send('安排');
  await page.locator('.messages').getByText('正式档作品的简介、全书指导与章纲由「准备」批次生成', { exact: false }).waitFor();
  assert.equal(await page.getByText('模型建议使用未支持的操作', { exact: false }).count(), 0, '不再是看不懂的兜底句');
  assert.ok(await page.getByText('作品没有改动', { exact: false }).count(), '仍明确说作品没有改动');
  assert.equal(await snapshot(), beforeFormal, '被拦下的改动没有落库');
  console.log('✓ 正式档：changes 被拦时说明下一步，不落库');

  await send('安排二');
  // 准备批次走它自己的确认框：作品、阶段、批次、影响范围、发送范围、调用上限。
  const batchDialog = page.getByRole('dialog', { name: '确认准备批次' });
  await batchDialog.getByText('批次：故事骨架', { exact: false }).waitFor();
  assert.match(await batchDialog.innerText(), /影响范围：仅保存本批候选，不改正典。/u);
  await batchDialog.getByRole('button', { name: '取消' }).click();
  assert.equal(await snapshot(), beforeFormal);
  console.log('✓ 正式档：输入带作品 id 后，模型可直接提议准备批次');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

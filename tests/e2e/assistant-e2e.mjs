import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPage, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';
import { formalProject } from '../../src/project/formal-production.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-assistant-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
const normal = process.argv.includes('--normal');
let app;
try {
  // 正式档：与截图里那次一样处于 setup、0/60 已准备；用来验证助手不再撞兜底句。
  const formal = formalProject({ title: '合成正式档', genre: '悬疑', premise: '合成前提：选择的代价', intro: '', guide: '' });
  seedDesktopFixture(profile, [formal]);
  const args = normal ? [root, '--user-data-dir=' + profile] : trialArgs({ root, profile, fallback });
  app = await electron.launch({ executablePath, cwd: root, args, env: trialEnv(process.env, fallback) });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value=write]').click();
  await page.waitForSelector('.ai-button');
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  // 合成夹具：桩模型与下面断言用的正文都是测试假数据，只在隔离试用容器里跑，不代表真实模型行为。
  await app.evaluate(({ ipcMain }) => {
    globalThis.__assistantCalls = [];
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
      if (task === 'draft') return { ok: true, value: '合成夹具：预览续写，未写入。' };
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
      if (input.request === '首页发信') {
        if (input.currentChapter !== 'arrive') throw new Error('首页发送没有恢复原章节');
        return reply({ kind: 'message', text: '首页发送成功，已恢复原章节。' });
      }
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
      if (input.request === '准备资料') {
        if (!feeds.length) return reply({ kind: 'tool', tool: 'get-chapter', id: 'arrive' });
        return reply({ kind: 'artifact', title: '合成资料', type: '资料条目', text: '长资料段落\n'.repeat(120) + '合成资料末尾。' });
      }
      if (input.request === '准备章纲') return reply({ kind: 'changes', items: [{ action: 'outline', chapterId: input.currentChapter, text: '合成章纲新内容。' }] });
      if (input.request === '续写') return reply({ kind: 'tool', tool: 'continue', id: input.currentChapter });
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
  await page.locator('.nav [data-value=write]').click();
  await page.click('.ai-button');
  await page.getByText('已配置 · 四条任务线路').waitFor();
  const send = async (value) => {
    await page.fill('#assistant-input', value);
    await page.locator('#composer [type=submit]').click();
  };
  const calls = () => app.evaluate(() => globalThis.__assistantCalls.map(({ request, fed, tool, roles }) => ({ request, fed, tool, roles })));
  const snapshot = () => page.evaluate(async () => (await window.zhijianDesktop.load()).value);
  const body = page.locator('#manuscript');
  const original = await body.inputValue();
  const confirm = page.locator('#dialog[open]');

  await send('读');
  await page.getByText('助手建议：搜索章节', { exact: false }).waitFor();
  assert.equal(await page.locator('#directory-search').inputValue(), '', '导航类工具只作建议，不执行');
  assert.equal(await confirm.count(), 0);
  assert.deepEqual((await calls()).map(({ request, tool }) => [request, tool]), [['读', 'search-chapters']]);
  console.log('✓ 导航：降级为建议，不切界面、不续跑');

  await send('查');
  await page.getByText('第 2 步取到：雾抵达之前，章纲提到三号栈桥', { exact: true }).waitFor();
  await page.getByText('第 1/4 步 · 读取章节资料', { exact: false }).waitFor();
  const afterData = (await calls()).filter(({ request }) => request === '查');
  assert.deepEqual(afterData.map(({ fed, tool }) => [fed, tool]), [[0, 'get-chapter'], [1, 'message']], '一次发送内两步：先取数，再按真实资料作答');
  assert.equal(await confirm.count(), 0);
  assert.equal(await body.inputValue(), original, '只读多步不改正文');
  console.log('✓ 先查再答：一次发送内两次请求，第二次答复引用第一步取回的作品数据');

  const navigate = (view) => openPage(page, view);
  const floating = page.locator('.assistant-floating');
  const input = page.locator('#assistant-input');
  const draft = '未发送的指令';
  await page.setViewportSize({ width: 1920, height: 900 });
  await input.fill(draft);
  await navigate('models');
  await floating.waitFor();
  const replyText = '第 2 步取到：雾抵达之前，章纲提到三号栈桥';
  const history = await floating.locator('.messages .message').allTextContents();
  const requestsBeforeReturn = (await calls()).length;
  assert.equal(await floating.locator('#assistant-input').inputValue(), draft);
  await navigate('write');
  const inline = page.locator('.ai-control .assistant-inline');
  await inline.waitFor();
  assert.equal(await floating.count(), 0);
  assert.equal(await inline.locator('#assistant-input').inputValue(), draft);
  assert.ok(await inline.getByText(replyText, { exact: true }).isVisible());
  assert.deepEqual(await inline.locator('.messages .message').allTextContents(), history);
  assert.equal((await calls()).length, requestsBeforeReturn, '往返没有发送草稿');
  if (normal) await page.screenshot({ path: path.join(root, 'tests', 'artifacts', 'assistant-inline-return-normal.png') });
  console.log('✓ 写作台 → 模型 → 写作台：恢复内联；草稿「未发送的指令」和完整对话仍在，未新增请求');
  await navigate('models');
  const pageBounds = await page.locator('.main-scroll').boundingBox();
  const model = await floating.boundingBox();
  const cards = await page.locator('.model-page .page-body').boundingBox();
  assert.ok(model.x >= cards.x + cards.width, '宽屏默认不盖模型岗位卡片');
  assert.equal(await floating.locator('#assistant-task').getAttribute('data-task-state'), 'done', '任务进度跟随助手');
  if (normal) await page.screenshot({ path: path.join(root, 'tests', 'artifacts', 'assistant-floating-normal.png') });
  const handle = floating.locator('[data-assistant-handle]');
  const title = await handle.boundingBox();
  await page.mouse.move(title.x + 20, title.y + 12);
  await page.mouse.down();
  await page.mouse.move(title.x - 160, title.y - 88, { steps: 5 });
  await page.mouse.up();
  const moved = await floating.boundingBox();
  assert.deepEqual([moved.x, moved.y], [model.x - 180, model.y - 100]);
  assert.deepEqual(await page.locator('.main-scroll').boundingBox(), pageBounds, '拖动不改变底层页面布局');
  await navigate('outline');
  assert.deepEqual(await floating.boundingBox(), moved, '导航后窗口不跳回默认位置');
  await handle.press('ArrowLeft');
  const keys = await floating.boundingBox();
  assert.equal(keys.x, moved.x - 24);
  const ball = page.locator('.assistant-ball');
  await floating.getByRole('button', { name: '收起 AI 助手' }).click();
  await floating.waitFor({ state: 'hidden' });
  await ball.waitFor();
  assert.equal(await ball.getAttribute('aria-label'), 'AI 助手');
  assert.ok((await ball.getAttribute('title'))?.includes('AI 助手'));
  const ballSize = await ball.boundingBox();
  assert.ok(ballSize.width >= 44 && ballSize.width <= 48 && ballSize.height === ballSize.width, '悬浮球约 44–48px：' + ballSize.width);
  assert.equal(await ball.evaluate((node) => node === document.activeElement), true, '收起后焦点回到悬浮球');
  await page.keyboard.press('Enter');
  await floating.waitFor();
  assert.deepEqual(await floating.boundingBox(), keys, '从悬浮球展开后回到原位置');
  await page.setViewportSize({ width: 840, height: 560 });
  const clamped = await floating.boundingBox();
  assert.ok(clamped.x >= 12 && clamped.y >= 12 && clamped.x + clamped.width <= 840 && clamped.y + clamped.height <= 560);
  await page.setViewportSize({ width: 1920, height: 900 });
  assert.deepEqual(await floating.boundingBox(), keys, '缩放后恢复已选位置');
  await navigate('library');
  await page.click('.brand[data-action="home"]');
  await page.locator('.home').waitFor();
  assert.deepEqual(await floating.boundingBox(), keys);
  assert.equal(await input.inputValue(), draft);
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value=write]').click();
  await navigate('write');
  await page.locator('.ai-control .assistant-inline').waitFor();
  assert.equal(await input.inputValue(), draft);
  assert.ok(await page.locator('.assistant-inline .messages').getByText('第 2 步取到：雾抵达之前，章纲提到三号栈桥', { exact: true }).isVisible());
  await navigate('models');
  await floating.getByRole('button', { name: '关闭面板' }).press('Escape');
  await floating.waitFor({ state: 'hidden' });
  await ball.waitFor();
  assert.equal(await ball.evaluate((node) => node === document.activeElement), true, 'Esc 回到悬浮球');
  assert.equal(await page.locator('.nav [aria-current="page"]:focus').count(), 0);
  const ballBefore = await ball.boundingBox();
  await page.mouse.move(ballBefore.x + ballBefore.width / 2, ballBefore.y + ballBefore.height / 2);
  await page.mouse.down();
  await page.mouse.move(ballBefore.x + ballBefore.width / 2 - 120, ballBefore.y + ballBefore.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  const ballMoved = await ball.boundingBox();
  assert.notDeepEqual([ballMoved.x, ballMoved.y], [ballBefore.x, ballBefore.y], '悬浮球可拖动');
  assert.equal(await floating.count(), 0, '拖动不触发展开');
  for (const [viewKey, label] of [['outline', '大纲'], ['project', '写作准备'], ['library', '资料'], ['threads', '伏笔']]) {
    await navigate(viewKey);
    assert.equal(await page.locator('.assistant-ball').count(), 1, label + '页有且只有一个悬浮球');
    assert.deepEqual(await page.locator('.assistant-ball').boundingBox(), ballMoved, label + '页悬浮球位置保持');
  }
  await page.click('.brand[data-action="home"]');
  await page.locator('.home').waitFor();
  assert.equal(await page.locator('.assistant-ball').count(), 1, '首页常驻悬浮球');
  assert.deepEqual(await page.locator('.assistant-ball').boundingBox(), ballMoved, '首页悬浮球位置保持');
  await openHomeProject(page, '雾港来信');
  await page.locator('.assistant-ball').waitFor();
  assert.deepEqual(await page.locator('.assistant-ball').boundingBox(), ballMoved, '返回作品后位置保持');
  await navigate('models');
  await navigate('write');
  assert.equal(await page.locator('.assistant-ball').count(), 0, '写作台不显示悬浮球');
  await page.click('.ai-button');
  assert.equal(await input.inputValue(), draft, '关闭后再打开仍保留草稿');
  console.log('✓ 悬浮球：非写作台常驻、可拖动保留位置，收起/关闭回到悬浮球；切页不丢对话或草稿');

  await page.click('.brand[data-action="home"]');
  await page.locator('.home').waitFor();
  await floating.getByRole('button', { name: '新会话' }).waitFor();
  await input.fill('首页发信');
  await floating.getByRole('button', { name: '发送指令' }).click();
  await floating.locator('.messages').getByText('首页发送成功，已恢复原章节。', { exact: true }).waitFor();
  assert.equal((await calls()).filter(({ request }) => request === '首页发信').length, 1);
  assert.equal(await page.locator('.page-rail[aria-label="写作准备分组"]').isVisible(), true);
  await navigate('write');
  console.log('✓ 首页：发送返回原作品的写作准备，指令仅送出一次');

  const beforeBudget = (await calls()).length;
  await send('多查');
  await page.getByText('还需要 1 步，是否继续', { exact: false }).waitFor();
  await page.waitForTimeout(400);
  const budgetCalls = (await calls()).slice(beforeBudget);
  assert.deepEqual(budgetCalls.map(({ fed, tool }) => [fed, tool]), [[0, 'get-chapter'], [1, 'get-chapter'], [2, 'get-chapter'], [3, 'get-chapter'], [4, 'get-chapter']], 'K=4：四次取数后第五次只收到回包，不再执行');
  assert.deepEqual(budgetCalls.at(-1).roles.slice(-3), ['user', 'assistant', 'user'], '两步之间补助手轮次，user / assistant 交替');
  assert.equal((await calls()).length, beforeBudget + 5, '步数用尽后不自行续跑');
  assert.equal(await body.inputValue(), original);
  console.log('✓ 步数上限：K=4 用尽给文案，自行停在第五次请求');

  // 每次 desktop.load() 都会把 preload 的修订号基线刷成库里的值，其后保存必撞冲突；
  // 所以写入期间不读存储，读只放在最后一次写入之后。
  await send('准备资料');
  const infoCard = page.locator('.messages .assistant-artifact').filter({ hasText: '合成资料' });
  await infoCard.waitFor();
  const info = page.getByRole('dialog', { name: '合成资料' });
  const chat = page.locator('.messages');
  assert.match(await chat.innerText(), /要使用这份产物吗/);
  assert.doesNotMatch(await chat.innerText(), /长资料段落|合成资料末尾/);
  assert.equal(await info.count(), 0);
  await infoCard.getByRole('button').click();
  const contents = info.getByRole('region', { name: '产物内容' });
  assert.equal(await contents.locator('.proposal-text').textContent(), '长资料段落\n'.repeat(120) + '合成资料末尾。');
  assert.ok(await contents.evaluate(el => el.scrollHeight > el.clientHeight));
  assert.deepEqual(await info.getByRole('button').allTextContents(), ['']);
  await info.getByRole('button', { name: '关闭' }).click();
  await info.waitFor({ state: 'hidden' });
  await infoCard.getByRole('button').press('Enter');
  await info.waitFor();
  await page.keyboard.press('Escape');
  await info.waitFor({ state: 'hidden' });
  assert.deepEqual((await calls()).filter(({ request }) => request === '准备资料').map(({ fed, tool }) => [fed, tool]), [[0, 'get-chapter'], [1, 'artifact']]);
  console.log('✓ 资料产物：取数后出卡，全文仅在可滚动预览，支持关闭和键盘重开');

  await send('准备章纲');
  const outlineCard = chat.locator('.assistant-artifact').filter({ hasText: '章纲 · 雾抵达之前' });
  await outlineCard.waitFor();
  assert.doesNotMatch(await chat.innerText(), /合成章纲新内容/);
  await outlineCard.getByRole('button').click();
  const outline = page.getByRole('dialog', { name: '章纲 · 雾抵达之前' });
  await outline.getByText('合成章纲新内容。', { exact: true }).waitFor();
  await outline.getByRole('button', { name: '确认使用' }).click();
  await outline.waitFor({ state: 'hidden' });
  assert.equal(await body.inputValue(), original);
  console.log('✓ 章纲产物：仅确认后采纳，不改正文');

  await send('续写');
  const continuation = page.getByRole('dialog', { name: '续写草稿 · 雾抵达之前' });
  await chat.locator('.assistant-artifact').filter({ hasText: '续写草稿' }).getByRole('button').click();
  await continuation.getByText('合成夹具：预览续写，未写入。', { exact: false }).waitFor();
  await continuation.getByRole('button', { name: '取消' }).click();
  assert.equal(await body.inputValue(), original);
  console.log('✓ 助手续写：产物可预览，关闭不进入待审稿区');

  const written = '合成夹具：确认后写入的新稿。';
  const writeView = page.getByRole('dialog', { name: '改写草稿 · 雾抵达之前' });
  const writeCard = chat.locator('.assistant-artifact').filter({ hasText: '改写草稿' });
  const beforeWrite = (await calls()).length;
  await send('写');
  await writeCard.getByRole('button').click();
  await writeView.getByText('影响范围：', { exact: false }).waitFor();
  assert.doesNotMatch(await chat.innerText(), /确认后写入的新稿/);
  assert.equal(await body.inputValue(), original);
  assert.match(await page.locator('.workflow-card').innerText(), /^(?![\s\S]*请审阅本章稿件)/u);
  await writeView.getByRole('button', { name: '关闭', exact: true }).click();
  assert.equal(await body.inputValue(), original);
  await writeCard.getByRole('button').click();
  await writeView.getByText(written, { exact: true }).waitFor();
  assert.equal((await calls()).length, beforeWrite + 1, '写操作不自动连跑第二步');
  await writeView.getByRole('button', { name: '确认使用' }).click();
  await writeView.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !document.querySelector('[data-saved]')?.textContent.includes('正在保存'));
  assert.match(await page.locator('[data-saved]').textContent(), /已保存到本地/);
  assert.equal((await calls()).length, beforeWrite + 1, '确认执行后本轮立即结束');
  const data = JSON.parse(await snapshot());
  const chapter = data.projects.find(({ id }) => id === data.projectId).chapters.find(({ id }) => id === data.chapterId);
  assert.equal(await body.inputValue(), written);
  assert.equal(chapter.body, written);
  assert.deepEqual(chapter.history, [], '现行替换操作清理旧版本，不在交付层改变');
  assert.equal(chapter.beat, '合成章纲新内容。');
  assert.equal(chapter.pendingDraft, undefined);
  console.log('✓ 写：确认前不写入，确认后落库并立即结束本轮，保留现有替换语义');

  await send('写');
  await writeCard.last().getByRole('button').click();
  await writeView.getByText('影响范围：', { exact: false }).waitFor();
  assert.equal(await body.inputValue(), written);
  await writeView.getByRole('button', { name: '取消' }).click();
  assert.equal(await body.inputValue(), written);
  assert.equal(await snapshot(), JSON.stringify(data));
  console.log('✓ 写：取消后不写入');

  await send('危险');
  // 对话只显示统一失败提示；安全边界用无弹窗、无写入与无续跑断言。
  await page.locator('.messages').getByText(/这一步没有完成。.*作品和此前的对话不变/u).last().waitFor();
  assert.equal((await calls()).at(-1).request, '危险');
  assert.equal(await confirm.count(), 0);
  assert.equal(await snapshot(), JSON.stringify(data));
  assert.deepEqual(errors, []);
  console.log('✓ destructive：拒绝且不落库');

  // 正式档（截图里的形态）：作者说「你来安排」，模型若回 changes，要给可执行下一步，不能只给兜底句。
  await page.reload();
  await openHomeProject(page, '合成正式档');
  // 正式档准备度页的助手入口是全局悬浮球，不是写作台的 .ai-button。
  if (!(await page.locator('#assistant-input').isVisible())) await page.click('.assistant-ball');
  await page.locator('#assistant-input').waitFor();
  const beforeFormal = await snapshot();
  const replies = page.locator('.messages .message.system');
  const beforeReplies = await replies.count();
  await send('安排');
  await replies.nth(beforeReplies).waitFor({ timeout: 8000 });
  assert.match(await replies.last().innerText(), /作品和此前的对话不变|作品没有改动/u);
  assert.equal(await page.getByText('模型建议使用未支持的操作', { exact: false }).count(), 0, '不再是看不懂的兜底句');
  assert.equal(await snapshot(), beforeFormal, '被拦下的改动没有落库');
  console.log('✓ 正式档：changes 被拦时说明下一步，不落库');

  await send('安排二');
  // 准备批次走它自己的确认框：作品、阶段、批次、影响范围、发送范围、调用上限。
  const batchDialog = page.getByRole('dialog', { name: '准备下一批' });
  await batchDialog.locator('.dialog-summary').getByText('故事骨架', { exact: false }).waitFor();
  assert.match(await batchDialog.innerText(), /只保存本批候选，不改正典。/u);
  await batchDialog.getByRole('button', { name: '取消' }).click();
  assert.equal(await snapshot(), beforeFormal);
  console.log('✓ 正式档：输入带作品 id 后，模型可直接提议准备批次');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

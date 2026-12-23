import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPage, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { DatabaseSync } from 'node:sqlite';
import { cleanEnv, launchDesktop, stopApp } from './helpers/desktop-session.mjs';
import { trialEnv } from '../../src/desktop/trial/paths.mjs';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, releaseFormalPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { failureText } from '../../src/model-access/failures.js';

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
  const launched = await launchDesktop({
    root,
    profile,
    mode: normal ? 'app' : 'trial',
    fallback,
    env: normal ? trialEnv(cleanEnv(), fallback) : undefined,
  });
  app = launched.app;
  const page = launched.page;
  const errors = launched.errors;
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="workbench"]').click();
  await page.waitForSelector('.assistant-ball');
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  // 合成夹具：桩模型与下面断言用的正文都是测试假数据，只在隔离试用容器里跑，不代表真实模型行为。
  await app.evaluate(({ ipcMain }) => {
    globalThis.__assistantCalls = [];
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
      if (task === 'draft') return { ok: true, value: '合成夹具：预览续写，未写入。' };
      if (task === 'formal-prepare') return new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: '测试桩未提供准备批次。', failureCode: 'operation' }), 3000));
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
      if (input.request === '直接确认简介') return reply({ kind: 'changes', items: [{ action: 'intro', text: '合成夹具：点用直接确认的简介。' }] });
      if (input.request === '越权正式') return reply({ kind: 'tool', tool: 'production-prepare', id: input.projectId });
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
  await page.locator('.nav [data-value="workbench"]').click();
  await page.click('.assistant-ball');
  await page.getByText('已配置 · 四条任务线路').waitFor();
  const send = async (value) => {
    await page.fill('#assistant-input', value);
    await page.locator('#composer [type=submit]').click();
  };
  const calls = () => app.evaluate(() => globalThis.__assistantCalls.map(({ request, fed, tool, roles }) => ({ request, fed, tool, roles })));
  // 直接读库核对落盘状态，避免调用 desktop.load 重置 preload 的修订号基线。
  const snapshot = () => { const db = new DatabaseSync(path.join(profile, 'writing.sqlite'), { readOnly: true }); try { return db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? ''; } finally { db.close(); } };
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
  assert.doesNotMatch(await floating.locator('.dock-bar h2').innerText(), /实验性/, '助手浮窗标题不带实验性徽标');
  assert.equal(await floating.locator('.dock-bar h2 .badge').count(), 0, '助手浮窗标题无徽标');
  const replyText = '第 2 步取到：雾抵达之前，章纲提到三号栈桥';
  const history = await floating.locator('.messages .message').allTextContents();
  const requestsBeforeReturn = (await calls()).length;
  assert.equal(await floating.locator('#assistant-input').inputValue(), draft);
  await navigate('write');
  await floating.waitFor();
  assert.equal(await page.locator('.assistant-ball').count(), 0, '浮窗打开时悬浮球隐藏');
  assert.equal(await page.locator('.assistant-inline, .assistant-region, .ai-control .ai-button').count(), 0, '正文页无内联助手');
  assert.equal(await floating.locator('#assistant-input').inputValue(), draft);
  assert.ok(await floating.getByText(replyText, { exact: true }).isVisible());
  assert.deepEqual(await floating.locator('.messages .message').allTextContents(), history);
  assert.equal((await calls()).length, requestsBeforeReturn, '往返没有发送草稿');
  if (normal) await page.screenshot({ path: path.join(root, 'tests', 'artifacts', 'assistant-floating-write-normal.png') });
  console.log('✓ 写作台 → 模型 → 写作台：保持浮窗；草稿「未发送的指令」和完整对话仍在，未新增请求');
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
  await page.locator('.nav [data-value="workbench"]').click();
  await navigate('write');
  await floating.waitFor();
  assert.equal(await input.inputValue(), draft);
  assert.ok(await floating.locator('.messages').getByText('第 2 步取到：雾抵达之前，章纲提到三号栈桥', { exact: true }).isVisible());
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
  assert.equal(await page.locator('.assistant-ball').count(), 1, '写作台常驻悬浮球');
  await page.click('.assistant-ball');
  await floating.waitFor();
  assert.equal(await input.inputValue(), draft, '关闭后再打开仍保留草稿');
  console.log('✓ 悬浮球：各页常驻、可拖动保留位置，收起/关闭回到悬浮球；切页不丢对话或草稿');

  await page.click('.brand[data-action="home"]');
  await page.locator('.home').waitFor();
  await floating.getByRole('button', { name: '新会话' }).waitFor();
  await input.fill('首页发信');
  await floating.getByRole('button', { name: '发送指令' }).click();
  await floating.locator('.messages').getByText('首页发送成功，已恢复原章节。', { exact: true }).waitFor();
  assert.equal((await calls()).filter(({ request }) => request === '首页发信').length, 1);
  assert.equal(await page.locator('.wb').isVisible(), true);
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
  const outlineCard = chat.locator('.assistant-artifact').filter({ hasText: '每章写作安排 · 雾抵达之前' });
  await outlineCard.waitFor();
  assert.doesNotMatch(await chat.innerText(), /合成章纲新内容/);
  await outlineCard.locator('[data-action="view-artifact"]').click();
  const outline = page.getByRole('dialog', { name: '每章写作安排 · 雾抵达之前' });
  await outline.getByText('合成章纲新内容。', { exact: true }).waitFor();
  await outline.getByRole('button', { name: '确认使用' }).click();
  await outline.waitFor({ state: 'hidden' });
  assert.equal(await body.inputValue(), original);
  console.log('✓ 章纲产物：仅确认后采纳，不改正文');

  await send('直接确认简介');
  const directCard = chat.locator('.assistant-artifact').filter({ hasText: '内容简介' }).last();
  await directCard.waitFor();
  assert.equal(await directCard.locator('[data-action="apply-artifact"]').count(), 1, '可确认方案提供用按钮');
  await directCard.locator('[data-action="apply-artifact"]').click();
  await chat.getByText('已执行所确认的操作。', { exact: true }).last().waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-saved]')?.textContent.includes('正在保存'));
  assert.equal(await page.locator('#dialog[open]').count(), 0, '点「用」直接确认，不弹预览框');
  assert.equal(await directCard.locator('[data-action="apply-artifact"]').count(), 0, '确认后不再提供用按钮');
  console.log('✓ 待用方案：点「用」直接确认并落库，不弹预览框');

  await send('续写');
  await chat.getByText('续写已生成并自动写入正文。', { exact: true }).waitFor();
  const continued = original + '\n\n合成夹具：预览续写，未写入。';
  await page.waitForFunction((value) => document.querySelector('#manuscript')?.value === value, continued);
  assert.equal(await body.inputValue(), continued);
  assert.equal(await page.locator('.assistant-artifact').filter({ hasText: '续写草稿' }).count(), 0, '续写直接自动应用，不再出预览产物卡');
  assert.equal(await page.locator('#dialog[open]').count(), 0, '续写不再弹确认框');
  await page.waitForFunction(() => !document.querySelector('[data-saved]')?.textContent.includes('正在保存'));
  const afterContinue = JSON.parse(await snapshot());
  const continuedChapter = afterContinue.projects.find(({ id }) => id === afterContinue.projectId).chapters.find(({ id }) => id === afterContinue.chapterId);
  assert.equal(continuedChapter.state, '已完成');
  assert.equal(continuedChapter.pendingDraft, undefined);
  assert.equal(continuedChapter.history[0].body, original, '自动应用前保存旧正文');
  console.log('✓ 助手续写：直接生成并自动写入正文，保留旧稿，无待审稿');

  const written = '合成夹具：确认后写入的新稿。';
  const writeView = page.getByRole('dialog', { name: '改写草稿 · 雾抵达之前' });
  const writeCard = chat.locator('.assistant-artifact').filter({ hasText: '改写草稿' });
  const beforeWrite = (await calls()).length;
  await send('写');
  await writeCard.locator('[data-action="view-artifact"]').click();
  await writeView.getByText('影响范围：', { exact: false }).waitFor();
  assert.doesNotMatch(await chat.innerText(), /确认后写入的新稿/);
  assert.equal(await body.inputValue(), continued);
  assert.doesNotMatch(await page.locator('.workflow-card').innerText(), /待审稿|通过审阅|请审阅本章稿件/u);
  await writeView.getByRole('button', { name: '关闭', exact: true }).click();
  assert.equal(await body.inputValue(), continued);
  await writeCard.locator('[data-action="view-artifact"]').click();
  await writeView.getByText(written, { exact: true }).waitFor();
  assert.equal((await calls()).length, beforeWrite + 1, '写操作不自动连跑第二步');
  await writeView.getByRole('button', { name: '确认使用' }).click();
  await writeView.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !document.querySelector('[data-saved]')?.textContent.includes('正在保存'));
  assert.match(await page.locator('[data-saved]').textContent(), /已保存到本地/);
  assert.equal((await calls()).length, beforeWrite + 1, '确认执行后本轮立即结束');
  const data = JSON.parse(await snapshot());
  const projectData = data.projects.find(({ id }) => id === data.projectId);
  assert.equal(projectData.intro, '合成夹具：点用直接确认的简介。', '点「用」确认的简介已落库');
  const chapter = projectData.chapters.find(({ id }) => id === data.chapterId);
  assert.equal(await body.inputValue(), written);
  assert.equal(chapter.body, written);
  assert.equal(chapter.history[0].body, continued, '替换正文前保存旧正文到版本历史');
  assert.equal(chapter.history[0].label, '替换正文前');
  assert.equal(chapter.history[1].body, original);
  assert.equal(chapter.beat, '合成章纲新内容。');
  assert.equal(chapter.pendingDraft, undefined);
  console.log('✓ 写：确认前不写入，确认后落库并立即结束本轮，保留现有替换语义');

  await send('写');
  await writeCard.last().locator('[data-action="view-artifact"]').click();
  await writeView.getByText('影响范围：', { exact: false }).waitFor();
  assert.equal(await body.inputValue(), written);
  await writeView.getByRole('button', { name: '取消' }).click();
  assert.equal(await body.inputValue(), written);
  assert.equal(await snapshot(), JSON.stringify(data));
  console.log('✓ 写：取消后不写入');

  await send('危险');
  // 对话只显示统一失败提示；安全边界用无弹窗、无写入与无续跑断言。
  await page.locator('.messages').getByText(/这一步没有完成。.*破坏性操作只能由作者在界面执行。.*作品和此前的对话不变/u).last().waitFor();
  assert.equal((await calls()).at(-1).request, '危险');
  assert.equal(await confirm.count(), 0);
  assert.equal(await snapshot(), JSON.stringify(data));
  assert.deepEqual(errors, []);
  console.log('✓ destructive：拒绝且不落库');

  const bodyBeforeReject = await body.inputValue();
  await send('越权正式');
  await page.locator('.messages').getByText(/普通（自由档）作品不能调用正式档操作：production-prepare。/u).last().waitFor();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '自由档越权不弹确认框');
  assert.equal(await body.inputValue(), bodyBeforeReject, '自由档越权不改正文');
  assert.equal(await snapshot(), JSON.stringify(data), '自由档越权不改作品');
  assert.equal(await page.waitForSelector('#assistant-task[data-task-state="failed"]').then(() => true), true);
  console.log('✓ 自由档：校验层拦住 production-*，对话与任务面板保留具体原因');

  // 正式档（截图里的形态）：作者说「你来安排」，模型若回 changes，要给可执行下一步，不能只给兜底句。
  await page.reload();
  await openHomeProject(page, '合成正式档');
  // 正式档准备度页的助手入口是全局悬浮球。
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
  // 助手提议准备批次：点击启动直接开始，不再弹确认框。
  await page.locator('#toast').filter({ hasText: '已开始：准备第 1/' }).waitFor();
  assert.equal(await page.locator('#dialog[open]').count(), 0, '准备批次不再弹确认框');
  await page.locator('#toast').filter({ hasText: '准备停在第 1/19 批' }).waitFor();
  console.log('✓ 正式档：输入带作品 id 后，模型可直接提议准备批次，点击启动直接开始');
} finally {
  try { await stopApp(app); } finally { cleanup(); }
}

// 合并自 assistant-paused-e2e：正式档暂停批次下助手提议单章生成。
async function runAssistantPaused() {
  const { dir, cleanup } = trialTemp(root, 'assistant-paused-e2e-');
  const profile = path.join(dir, 'profile');
  let app;
  try {
    const paused = formalProject({ title: '合成正式档暂停', genre: '悬疑', premise: '合成前提：选择的代价', intro: '', guide: '' }, 'formal60');
    const p = paused.production;
    p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(paused) };
    let batch;
    while ((batch = nextFormalBatch(paused))) {
      const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(paused, batch), undefined, undefined, formalTransport));
      p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
    }
    releaseFormalPlan(paused, JSON.stringify(p.pendingPlan));
    p.writingBatch = { id: 'paused-batch', planVersion: p.planVersion, chapterIds: [paused.chapters[0].id], cursor: 0, state: 'paused', usedCalls: 1, callLimit: 10, chapterUsed: 1, perChapterLimit: 10, parts: [], rewrite: false };
    seedDesktopFixture(profile, [paused]);
    const launched = await launchDesktop({ root, profile, mode: 'app' });
    app = launched.app;
    const page = launched.page;
    const errors = launched.errors;
    await openHomeProject(page, '合成正式档暂停');
    await page.locator('.nav [data-value="workbench"]').click();
    await page.waitForSelector('.assistant-ball');
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('model:status');
      ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
      ipcMain.removeHandler('model:generate');
      ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
        if (task !== 'assistant') throw new Error('Unexpected model task');
        return { ok: true, value: JSON.stringify({ kind: 'tool', tool: 'production-single', id: input.currentChapter }) };
      });
    });
    await page.reload();
    await openHomeProject(page, '合成正式档暂停');
    await page.locator('.nav [data-value="workbench"]').click();
    if (!(await page.locator('#assistant-input').isVisible())) await page.click('.assistant-ball');
    await page.locator('#assistant-input').waitFor();
    const before = await page.evaluate(async () => (await window.zhijianDesktop.load()).value);
    await page.fill('#assistant-input', '开第一章');
    await page.locator('#composer [type=submit]').click();
    const replies = page.locator('.messages .message.system');
    await replies.filter({ hasText: '上一批正文生成已暂停' }).waitFor({ timeout: 8000 });
    const text = await replies.last().innerText();
    assert.match(text, /上一批正文生成已暂停/);
    assert.match(text, /继续正文生成/);
    assert.equal(text.includes('已核对助手操作'), false);
    assert.equal(await page.locator('#dialog[open]').count(), 0, '被拦下时不弹确认框');
    await page.waitForSelector('#assistant-task[data-task-state="done"]');
    assert.equal(await page.evaluate(async () => (await window.zhijianDesktop.load()).value), before, '被拦下不改作品');
    assert.deepEqual(errors, []);
    console.log('✓ 正式档：暂停批次下助手提议单章生成时给出下一步，不静默停在已核对');

  } finally {
    try { await stopApp(app); } finally { cleanup(); }
  }
}

await runAssistantPaused();

// 合并自 assistant-responses-e2e：助手 Responses 会话、格式容错、429/504 与取消迟到。
async function runAssistantResponses() {
  const { dir, cleanup } = trialTemp(root, 'assistant-responses-e2e-');
  const profile = path.join(dir, 'profile');
  const title = 'Responses 助手：顺序回喂四次取数，拒绝第五次并保留进度';
  const prompt = '请读取章节资料并整理线索';
  const summaries = [
    '【第 1 章《雾抵达之前》】\n状态：写作中 · 目标 2500 字\n每章写作安排：林岚重返雾港，发现地图上不存在的三号栈桥，在那里收到落款为父亲的信。\n正文开头：雾是从海上来的，但最先消失的是街灯。',
    '【第 3 章《地图上的空白》】\n状态：已规划 · 目标 2600 字\n每章写作安排：林岚叠比旧地图，并查出三号栈桥与旧邮局的关系。\n正文开头：（尚无正文）',
    '【第 1 章《雾抵达之前》】\n状态：写作中 · 目标 2500 字\n每章写作安排：林岚重返雾港，发现地图上不存在的三号栈桥，在那里收到落款为父亲的信。\n正文开头：雾是从海上来的，但最先消失的是街灯。',
    '【第 3 章《地图上的空白》】\n状态：已规划 · 目标 2600 字\n每章写作安排：林岚叠比旧地图，并查出三号栈桥与旧邮局的关系。\n正文开头：（尚无正文）',
    '【第 1 章《雾抵达之前》】\n状态：写作中 · 目标 2500 字\n每章写作安排：林岚重返雾港，发现地图上不存在的三号栈桥，在那里收到落款为父亲的信。\n正文开头：雾是从海上来的，但最先消失的是街灯。',
  ];
  const pair = (index, id, summary) => {
    const call_id = 'call_' + index;
    return [{ type: 'function_call', name: 'get-chapter', arguments: JSON.stringify({ id }), call_id },
      { type: 'function_call_output', call_id, output: JSON.stringify({ tool: 'get-chapter', ok: true, summary }) }];
  };
  const final = failureText('budget', 'assistant', '本轮已走 4 步（上限 4 步），助手还想继续取数。还需要 1 步，是否继续？回复「继续」我再接着查，不会自行往下跑。');
  let app;
  try {
    seedDesktopFixture(profile);
    const launched = await launchDesktop({ root, profile, mode: 'transport', entry: path.join(root, 'tests/fixtures/assistant-responses-entry.mjs') });
    app = launched.app;
    const page = launched.page;
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
    await openHomeProject(page, '雾港来信');
    await page.locator('.nav [data-value="models"]').click();
    await page.locator('[data-gateway="pa"]').getByRole('radio', { name: '自定义密钥', exact: true }).check();
    await page.locator('#model-key-input-pa').fill('synthetic-responses-key');
    await page.locator('#model-key-form-pa').getByRole('button', { name: '保存密钥', exact: true }).click();
    await page.getByText('密钥已保存。', { exact: true }).waitFor();
    await page.locator('[data-gateway="bl"]').getByRole('radio', { name: '自定义密钥', exact: true }).check();
    await page.locator('#model-key-input-bl').fill('synthetic-responses-bl-key');
    await page.locator('#model-key-form-bl').getByRole('button', { name: '保存密钥', exact: true }).click();
    await page.locator('[data-gateway="bl"] .model-key-status').filter({ hasText: '已配置' }).waitFor();
    await page.locator('.nav [data-value="workbench"]').click();
    await page.click('.assistant-ball');
    await page.getByText('已配置 · 四条任务线路').waitFor();
    await page.fill('#assistant-input', prompt);
    await page.locator('#composer [type=submit]').click();

    const task = page.locator('#assistant-task');
    const steps = task.locator('.task-step-detail');
    const names = summaries.map(summary => summary.split('\n')[0]);
    const requests = () => app.evaluate(() => globalThis.assistantResponses.requests);
    const release = () => app.evaluate(async () => {
      const stub = globalThis.assistantResponses;
      for (let i = 0; i < 100 && !stub.release; i++) await new Promise(resolve => setTimeout(resolve, 20));
      if (!stub.release) throw new Error('预期 Responses 桩正在等候释放响应');
      const resolve = stub.release;
      stub.release = null;
      resolve();
    });
    const checkProgress = async (step) => {
      await task.getByText('第 ' + step + ' / 4 步', { exact: true }).waitFor();
      assert.equal(await task.getAttribute('data-task-state'), 'running');
      await task.getByRole('status').getByText('正在等模型决定下一步', { exact: true }).waitFor();
      assert.deepEqual(await steps.allTextContents(), names.slice(0, step));
    };
    await checkProgress(1);
    await release();
    await checkProgress(2);
    await release();
    await checkProgress(3);
    await release();
    await checkProgress(4);
    await release();

    await page.waitForSelector('#assistant-task[data-task-state="done"]');
    assert.deepEqual(await steps.allTextContents(), names.slice(0, 4), '结束后保留四次成功取数，第五次只收到回包');
    assert.equal((await task.locator('.task-index').innerText()).replace(/\s+/gu, ' '), '走到第 4 / 4 步');
    assert.equal(await page.getByText(final, { exact: true }).count(), 1);
    assert.equal(await page.locator('.messages').getByText(final, { exact: true }).count(), 1);

    const calls = await requests();
    assert.equal(calls.length, 5, '第五次只收到回包，不取数也不再请求');
    const author = JSON.parse(calls[0].body.input[0].content);
    assert.equal(author.request, prompt);
    assert.equal(author.currentChapter, 'arrive');
    assert.equal(Object.hasOwn(author, 'sessionHistory'), false);
    const pairRows = [pair(1, 'arrive', summaries[0]), pair(2, 'map', summaries[1]), pair(3, 'arrive', summaries[2]), pair(4, 'map', summaries[3])];
    const expected = [[]];
    for (const row of pairRows) expected.push([...expected.at(-1), ...row]);
    for (const [index, { url, method, body }] of calls.entries()) {
      assert.equal(url, 'https://cf.api.fan/v1/responses');
      assert.equal(method, 'POST');
      assert.match(body.instructions, /取数使用声明的原生函数/);
      assert.match(body.instructions, /一轮最多 4 步取数/);
      assert.equal(body.instructions, calls[0].body.instructions);
      assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'model', 'parallel_tool_calls', 'store', 'stream', 'tool_choice', 'tools']);
      assert.equal(body.store, false);
      assert.equal(body.stream, false);
      assert.equal(body.tool_choice, 'auto');
      assert.equal(body.parallel_tool_calls, false);
      assert.deepEqual(body.tools.map(({ type, name, parameters }) => [type, name, parameters.required]), [
        ['function', 'get-chapter', ['id']], ['function', 'get-thread', ['id']], ['function', 'get-entry', ['id']], ['function', 'search-text', ['query']],
        ['function', 'list-techniques', []],
      ]);
      assert.deepEqual(body.input, [{ role: 'user', content: JSON.stringify(author) }, ...expected[index]], '第 ' + (index + 1) + ' 次请求的 input 顺序与摘要');
    }
    console.log('✓ ' + title);
    const send = async (value) => {
      await page.fill('#assistant-input', value);
      await page.locator('#composer [type=submit]').click();
    };
    await send('全角回包');
    const chat = page.locator('.messages');
    await chat.getByText('进展正常，伏笔仍是「待埋设」。', { exact: true }).waitFor();
    assert.equal(await chat.getByText('「kind」', { exact: false }).count(), 0, '全角引号 JSON 修复后不把原文贴给作者');
    assert.equal(await task.getAttribute('data-task-state'), 'done');
    await send('坏格式');
    await chat.getByText(/模型返回的内容无法解析/).last().waitFor();
    assert.equal(await chat.getByText('「kind」', { exact: false }).count(), 0, '坏 JSON 显示失败提示而非原文');
    assert.equal(await task.getAttribute('data-task-state'), 'failed');
    console.log('✓ 模型格式容错：全角引号可恢复，坏 JSON 不再把原文暴露给作者');
    for (const [prompt, count] of [['单次收尾', 1], ['两次收尾', 2], ['非法后修正', 1]]) {
      const start = (await requests()).length;
      await send(prompt);
      const conclusion = page.getByText(prompt + '：已完成。', { exact: true });
      await conclusion.waitFor();
      assert.equal(await conclusion.count(), 1);
      assert.equal(await steps.count(), count);
      const sequence = (await requests()).slice(start).map(({ body }) => body.input);
      assert.equal(sequence.length, prompt === '单次收尾' ? 2 : 3);
      const base = sequence[0];
      assert.ok(base.every(item => ['user', 'assistant'].includes(item.role)), '跨作者轮次仅保留文本项');
      for (const input of sequence) assert.deepEqual(input.slice(0, base.length), base);
      if (prompt === '非法后修正') {
        const [call, result] = sequence[1].slice(-2);
        assert.equal(call.call_id, result.call_id);
        const failure = JSON.parse(result.output);
        assert.equal(failure.ok, false);
        assert.match(failure.summary, /章节 ID/);
      }
    }
    for (const [prompt, message] of [['限流', '模型服务限流或额度不足'], ['超时', '模型服务等待超时']]) {
      await send(prompt);
      await page.locator('.messages').getByText(message, { exact: false }).last().waitFor();
      assert.equal(await task.getAttribute('data-task-state'), 'failed');
    }
    await send('取消');
    await page.waitForSelector('#assistant-task[data-task-state="running"]');
    await app.evaluate(async () => {
      for (let i = 0; i < 100 && !globalThis.assistantResponses.release; i++) await new Promise(resolve => setTimeout(resolve, 20));
      if (!globalThis.assistantResponses.release) throw new Error('取消时没有在途请求');
    });
    const start = (await requests()).length;
    await task.getByRole('button', { name: '取消请求' }).click();
    await release();
    await send('单次收尾');
    await page.waitForFunction(() => [...document.querySelectorAll('.messages .message')].filter(item => item.textContent === '单次收尾：已完成。').length === 2);
    await page.waitForSelector('#assistant-task[data-task-state="done"]');
    assert.equal((await requests()).length, start + 2, '迟到的原生调用不得触发续跑');
    console.log('✓ 单次与连续取数后答复、非法参数回传、429/504 与取消迟到');

  } finally {
    try { await stopApp(app); } finally { cleanup(); }
  }
}

await runAssistantResponses();

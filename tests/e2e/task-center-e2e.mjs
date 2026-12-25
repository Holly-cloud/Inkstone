import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path, { join } from 'node:path';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPrepCard, openWorkbenchDrawer, closeWorkbenchDrawer, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { launchDesktop, readProject, repoRoot, stopApp, until as waitUntil } from './helpers/desktop-session.mjs';

const root = repoRoot;

// 任务聚合查看点：隔离 userData + 合成模型桩，不读 .env、不连真实模型、不碰真实数据目录。
async function runTaskCenter() {
  const { dir, cleanup } = trialTemp(root, 'task-center-e2e-');
  const profile = join(dir, 'profile');
  let app;
  let page;
  const load = () => readProject(profile);
  const until = (what, done, options) => waitUntil(what, done, { read: load, ...options });
  const action = (name) => page.locator('[data-action="' + name + '"]');
  const dialog = () => page.locator('#dialog');
  const submitWriting = () => dialog().locator('[data-action="production-writing-confirm"]');
  const toast = () => page.locator('#toast');

  async function launch() {
    const started = await launchDesktop({ profile, mode: 'transport' });
    app = started.app;
    page = started.page;
    page.setDefaultTimeout(6000);
    await page.setViewportSize({ width: 1424, height: 921 });
  }
  async function stop() {
    await stopApp(app, { viaExit: true });
    app = undefined;
    page = undefined;
  }
  async function openPanel() {
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
  }
  async function closePanel() {
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
  }
  const stub = (mode) => app.evaluate((_, value) => {
    if (value) process.env.ZHIJIAN_FORMAL_STUB = value;
    else delete process.env.ZHIJIAN_FORMAL_STUB;
  }, mode);

  try {
    seedDesktopFixture(profile);
    await launch();
    await openHomeProject(page, '雾港来信');
    await openPanel();
    assert.match(await page.locator('.task-panel .empty').innerText(), /发起 AI 生成/);
    assert.doesNotMatch(await page.locator('.task-panel').innerText(), /发起正文生成、重新提取事实或审阅修订/u);
    await closePanel();
    await page.getByRole('button', { name: '返回首页' }).click();
    await page.click('.home [data-action="new-project"]');
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '任务聚合验收');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '新建作品', exact: true }).click();
    await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
    await stub('slow');
    await openPrepCard(page);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await toast().filter({ hasText: '已开始：准备第 1/19 批' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
    await closeWorkbenchDrawer(page);
    await openPanel();
    const prepRun = page.locator('.task-panel .task-view[data-task-state="running"]');
    await prepRun.waitFor();
    const prepRunText = await prepRun.innerText();
    assert.match(prepRunText, /准备基础内容/);
    assert.match(prepRunText, /第 \d+\/19 批/);
    assert.match(prepRunText, /本批已用/);
    assert.match(prepRunText, /已完成 \d+\/19 批/u);
    await page.waitForFunction(() => /^[1-9]/u.test(document.querySelector('.task-panel [data-task-elapsed]')?.textContent ?? ''), null, { timeout: 5000 });
    await closePanel();
    await until('准备自动应用', (book) => book.production.phase === 'ready' && book.production.planVersion === 1);
    await toast().filter({ hasText: '全部基础内容已生成并应用' }).waitFor();
    await openPanel();
    const prepDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '准备基础内容' }).first();
    await prepDone.waitFor();
    assert.match(await prepDone.innerText(), /全部 19\/19 批基础内容已生成并应用/);
    await closePanel();
    await openWorkbenchDrawer(page, 'results');
    await page.getByRole('button', { name: '去写正文', exact: true }).click();
    await page.click('[data-action="wb-console-toggle"]');
    await page.locator('.ai-control').waitFor();
    await page.locator('.task-trigger').waitFor();
    assert.equal(await page.locator('.task-trigger .task-count, .task-trigger .task-pip').count(), 0, '已读完成后顶栏入口保持静默');
    console.log('✓ 筹备任务：开始 toast / 顶栏数字 / 面板批次与计时 / 完成条目');

    // 正文批次：开始即 toast、顶栏数字、面板可见进度，可在面板暂停并从控制台收口。
    await stub('slow');
    await action('production-single').click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
    await toast().filter({ hasText: '已开始：生成本章' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
    await openPanel();
    const runningItem = page.locator('.task-panel .task-view[data-task-state="running"]');
    await runningItem.waitFor();
    const runningText = await runningItem.innerText();
    assert.match(runningText, /生成本章/);
    assert.match(runningText, /本批 \d+\/1 章/);
    assert.match(runningText, /调用 \d+\/\d+/);
    await runningItem.locator('[data-action="task-pause"]').click();
    await dialog().getByRole('heading', { name: '暂停正文生成' }).waitFor();
    await submitWriting().click();
    await until('批次已暂停', (book) => book.production.writingBatch?.state === 'paused');
    const pausedItem = page.locator('.task-panel .task-view[data-task-state="paused"]');
    await pausedItem.waitFor();
    assert.match(await pausedItem.innerText(), /已暂停/);
    assert.match(await pausedItem.innerText(), /已按你的操作停止/);
    await closePanel();
    await action('production-resume').first().click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '继续正文生成不再弹确认框');
    const generated = await until('第一章自动应用并完成提取', (book) => book.production.writingBatch?.state === 'done' && book.chapters[0].body && book.chapters[0].state === '已完成' && book.chapters[0].confirmedHandoff && !Object.hasOwn(book.chapters[0], 'pendingDraft'), { timeout: 60000 });
    assert.ok(generated.chapters[0].confirmedHandoff, '自动应用后写入事实与交接');
    assert.equal(await page.getByRole('complementary', { name: '写作控制台' }).getByRole('button', { name: '通过审阅' }).count(), 0, '不再提供通过审阅入口');
    await stub('');
    await openPanel();
    await page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '继续正文生成' }).first().waitFor();
    await closePanel();
    console.log('✓ 正文批次：toast / 顶栏数字 / 面板进度 / 暂停与继续至自动应用完成');

    // 手改正文制造过期，再验证重新提取的就地提示、取消与成功统计。
    const sentence = '潮水退去时，登记簿的最后一页留下一道浅蓝的水痕。';
    const body = await action('production-body').click().then(() => dialog().locator('[name="text"]').inputValue());
    await dialog().locator('[name="text"]').fill(body + '\n\n' + sentence);
    await submitWriting().click();
    await until('正文已手改', (book) => book.chapters[0].body.includes(sentence));
    await page.click('[data-action="wb-console-close"]');
    await page.waitForFunction(() => !document.querySelector('.wb-console-open'));
    const reextract = page.locator('.wb-alert.is-stale [data-action="review-reextract"]');
    await reextract.waitFor();
    await stub('slow');
    await reextract.click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '重新提取事实不再弹确认框');
    const runningNotice = page.locator('.wb-top-alert.is-running');
    await runningNotice.waitFor();
    assert.match(await runningNotice.innerText(), /AI 正在重读本章/);
    await page.click('[data-action="wb-console-toggle"]');
    await page.locator('.ai-control').waitFor();
    await page.locator('.console-job').waitFor();
    await toast().filter({ hasText: '已开始：安排AI重读第 1 章' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
    await until('尝试已落盘', (book) => Boolean(book.chapters[0].handoffAttempt));
    await page.click('[data-action="wb-console-close"]');
    await page.waitForFunction(() => !document.querySelector('.wb-console-open'));
    await runningNotice.locator('[data-action="task-cancel"]').click();
    await until('取消后残留已清理', (book) => !book.chapters[0].handoffAttempt);
    await reextract.waitFor();
    await openPanel();
    const cancelled = page.locator('.task-panel .task-view[data-task-state="cancelled"]');
    await cancelled.waitFor();
    assert.match(await cancelled.innerText(), /已取消，原正文和资料未改动/);
    await closePanel();
    await stub('');
    await reextract.click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '重新提取事实不再弹确认框');
    await until('重新提取完成', (book) => book.chapters[0].characterStates?.revision === book.chapters[0].version);
    await page.locator('.wb-top-alert.is-stale').waitFor({ state: 'detached' });
    await toast().filter({ hasText: 'AI 重读完成' }).waitFor();
    await openPanel();
    const handoffDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '安排AI重读' }).first();
    await handoffDone.waitFor();
    assert.match(await handoffDone.innerText(), /已更新 2 条事实、1 条角色状态。/);
    await closePanel();
    console.log('✓ 重新提取：就地提示 / console-job / 取消清理 / 成功统计');

    // 审阅：生成修订与接受写回记轻量完成条目，未读圆点与跳转可用。
    await action('review-toggle').click();
    await page.evaluate(() => {
      const el = document.querySelector('[data-review="text"]');
      el.scrollIntoView({ block: 'center' });
      const node = el.firstChild;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(12, node.textContent.length));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      el.closest('[data-para-id]').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.waitForSelector('#review-composer');
    await page.locator('#review-composer-note').fill('调整这一段');
    await page.locator('#review-composer-note').press('Enter');
    await page.locator('.review-card').waitFor();
    await page.locator('.review-card [data-action="review-generate"]').click();
    await page.locator('.review-change').first().waitFor();
    await openPanel();
    const reviewDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '审阅生成修订' }).first();
    await reviewDone.waitFor();
    assert.match(await reviewDone.innerText(), /已生成修订提案/);
    await closePanel();
    const beforeAccept = load().chapters[0].version;
    await page.locator('.review-change [data-action="review-accept"]').first().click();
    await until('接受修订写入正文', (book) => book.chapters[0].version > beforeAccept);
    await page.locator('.task-trigger .task-pip').waitFor();
    await openPanel();
    const writeDone = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '接受修订并写入正文' }).first();
    await writeDone.waitFor();
    await writeDone.locator('[data-action="task-jump"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    await page.locator('.review-dock').waitFor();
    await page.waitForFunction(() => !document.querySelector('.task-trigger .task-pip, .task-trigger .task-count'));
    console.log('✓ 审阅：生成修订 / 接受写回 / 未读提示 / 跳回批注');

    // 重启派生：制造运行中批次与残留交接尝试，重启后应变为中断任务并清理残留。
    await stub('');
    await stop();
    const store = openStore(join(profile, 'writing.sqlite'));
    let snapshot;
    try {
      snapshot = JSON.parse(store.getSnapshot());
      const book = snapshot.projects.find((item) => item.title === '任务聚合验收');
      book.production.writingBatch = { id: 'recovered-batch', planVersion: book.production.planVersion, chapterIds: [book.chapters[0].id, book.chapters[1].id], cursor: 0, state: 'running', usedCalls: 1, callLimit: 4, chapterUsed: 1, perChapterLimit: 4, parts: [] };
      book.chapters[0].handoffAttempt = { id: 'recovered-handoff', revision: book.chapters[0].version, fingerprint: 'stale' };
      book.production.attempt = { id: 'stale-attempt', errors: ['旧错误'] };
      book.production.append = { id: 'recovered-append', status: 'draft', requestedCount: 2, chapterIds: [book.chapters[0].id, book.chapters[1].id], outlines: [], volumes: [], segments: [] };
      store.putSnapshot(JSON.stringify(snapshot));
    } finally { store.close(); }
    await launch();
    await openHomeProject(page, '任务聚合验收');
    await page.locator('.task-trigger .task-pip').waitFor();
    await openPanel();
    await page.waitForFunction(() => document.querySelectorAll('.task-panel .task-view[data-task-state="interrupted"]').length >= 3);
    const panelText = await page.locator('.task-panel').innerText();
    assert.match(panelText, /上次正文生成/);
    assert.match(panelText, /安排AI重读/);
    assert.match(panelText, /上次 AI 重读中断/);
    assert.match(panelText, /追加章节/);
    assert.match(panelText, /上次追加每章写作安排没有完成；已生成的候选仍保留/);
    assert.match(panelText, /查看续篇/);
    await until('清理已随导航保存', (book) => !book.chapters[0].handoffAttempt && book.production.writingBatch?.state === 'paused' && !book.production.attempt && book.production.append?.status === 'draft');
    console.log('✓ 重启派生：运行中批次、残留交接与进行中的追加显示为中断任务并清理残留');

    console.log('PASS task-center: formal writing, handoff cancel/summary, review writeback, restart recovery');
  } finally {
    try { await stop(); } finally { cleanup(); }
  }

}

await runTaskCenter();

// 合并自 assistant-task-e2e：任务步骤、时钟走动与失败步骤独立展示。
async function runAssistantTask() {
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
    const launched = await launchDesktop({ root, profile, mode: 'trial', fallback });
    app = launched.app;
    const page = launched.page;
    const errors = launched.errors;
    await openHomeProject(page, '雾港来信');
    await page.locator('.nav [data-value="workbench"]').click();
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
        if (input.request === '坏') return { ok: false, error: '合成夹具：模型设置不可用。', failureCode: 'no-route' };
        return { ok: true, value: JSON.stringify({ kind: 'message', text: '合成夹具：只答一句。' }) };
      });
    });
    await page.reload();
    await openHomeProject(page, '雾港来信');
    await page.locator('.nav [data-value="workbench"]').click();
    await page.click('.assistant-ball');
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
    assert.equal((await task.locator('.task-index').innerText()).replace(/\s+/gu, ' '), '第 1 / 4 步');
    assert.match(await task.innerText(), /正在等模型决定下一步/u);
    await shot(page, 'task-running-step.png', task);
    console.log('✓ 执行中：取数完成后显示「第 1 / 4 步」与这一步的名字');

    // —— 已结束：步骤序列与结论留在面板上 ——
    await page.waitForSelector('#assistant-task[data-task-state="done"]', { timeout: 20000 });
    const done = await task.innerText();
    assert.match(done, /已完成/u);
    assert.equal(await page.getByText('合成夹具：两步都做完了。', { exact: true }).count(), 1, '结论只在对话里出现一次，面板不重复');
    assert.match(done, /结束，用时 \d+ 秒/u);
    assert.equal(await task.locator('.task-step').count(), 1, '取过一步就留一步');
    assert.equal(await task.locator('.task-step.is-fail').count(), 0);
    assert.equal((await task.locator('.task-index').innerText()).replace(/\s+/gu, ' '), '走到第 1 / 4 步', '结束后说清走到第几步，不冒充走完');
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
    assert.match(failed, /当前没有可用的模型。/u, '失败原因写在面板里');
    await shot(page, 'task-failed.png', task);
    console.log('✓ 失败：那一步标成失败并写明原因，成功步骤不会被混进来');

    await shot(page, 'task-window.png', page.locator('.workspace'));
    assert.deepEqual(errors, []);
    console.log('截图：' + shots);

  } finally {
    try { await stopApp(app); } finally { cleanup(); }
  }
}

await runAssistantTask();

// 多作品任务隔离：两个作品各自造任务，面板与顶栏只看当前作品；查看准备进度、复制诊断、暂停仍可用。
async function runProjectTaskIsolation() {
  const { dir, cleanup } = trialTemp(root, 'task-isolation-e2e-');
  const profile = join(dir, 'profile');
  let launched;
  try {
    seedDesktopFixture(profile);
    launched = await launchDesktop({ profile, mode: 'transport' });
    const { app, page } = launched;
    page.setDefaultTimeout(8000);
    await page.setViewportSize({ width: 1424, height: 921 });
    const stub = (mode) => app.evaluate((_, value) => {
      if (value) process.env.ZHIJIAN_FORMAL_STUB = value;
      else delete process.env.ZHIJIAN_FORMAL_STUB;
    }, mode);
    const createProject = async (title) => {
      await page.waitForSelector('.home, .topbar');
      if (await page.locator('.wb-overlay').count()) await closeWorkbenchDrawer(page);
      if (await page.locator('.home').count() === 0) {
        await page.getByRole('button', { name: '返回首页' }).click();
        await page.locator('.home').waitFor();
      }
      await page.click('.home [data-action="new-project"]');
      await page.locator('[data-create-next]').click();
      await page.locator('.step[data-step="info"]').waitFor();
      await page.fill('[name="title"]', title);
      await page.fill('[name="genre"]', '悬疑');
      await page.fill('[name="premise"]', '选择的代价');
      await page.getByRole('button', { name: '新建作品', exact: true }).click();
      await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
      if (await page.locator('.task-panel').count()) await page.locator('.task-panel [data-action="close-task-panel"]').click();
    };
    const ensurePanel = async () => {
      if (await page.locator('.task-panel').count() === 0) await page.locator('.task-trigger').click();
      await page.locator('.task-panel').waitFor();
    };

    await createProject('斗破');
    await stub('invalid-response');
    await openPrepCard(page);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await closeWorkbenchDrawer(page);
    await page.locator('.task-trigger .task-pip').waitFor({ timeout: 30000 });
    await ensurePanel();
    let text = await page.locator('.task-panel').innerText();
    assert.match(text, /斗破/);
    assert.ok(!text.includes('斗破天穹'), '不同作品任务不混列');
    const failedItem = page.locator('.task-panel .task-view[data-task-state="failed"]').first();
    await failedItem.locator('[data-action="task-jump"]').filter({ hasText: '查看准备进度' }).waitFor();
    await failedItem.locator('[data-action="copy-failure-diagnostic"]').click();
    await page.locator('#toast').filter({ hasText: '已复制诊断信息。' }).waitFor();

    await createProject('斗破天穹');
    await stub('slow');
    await openPrepCard(page);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await page.locator('#toast').filter({ hasText: '已开始：准备第 1/19 批' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
    await closeWorkbenchDrawer(page);
    await ensurePanel();
    text = await page.locator('.task-panel').innerText();
    assert.match(text, /斗破天穹/);
    assert.ok(!/斗破(?!天穹)/u.test(text), '当前作品面板不显示另一作品的任务');
    const running = page.locator('.task-panel .task-view[data-task-state="running"]');
    await running.waitFor();
    await running.locator('[data-action="task-pause"]').click();
    await page.locator('.task-panel .task-view[data-task-state="paused"]').first().waitFor({ timeout: 15000 });
    assert.match(await page.locator('.task-panel').innerText(), /斗破天穹/);

    await page.getByRole('button', { name: '返回首页' }).click();
    await page.locator('.home').waitFor();
    await openHomeProject(page, '斗破');
    await ensurePanel();
    await page.waitForFunction(() => !/斗破天穹/u.test(document.querySelector('.task-panel')?.innerText ?? ''));
    text = await page.locator('.task-panel').innerText();
    assert.match(text, /斗破/);
    assert.ok(!text.includes('斗破天穹'), '切换到另一作品后只显示该作品任务');
    assert.equal(await page.locator('.task-panel .task-view[data-task-state="failed"]').count(), 1);
    await stub('');
    console.log('✓ 多作品任务隔离：面板与顶栏按当前作品过滤，查看准备进度/复制诊断/暂停可用');
  } finally {
    try { if (launched) await stopApp(launched.app, { viaExit: true }); } finally { cleanup(); }
  }
}

await runProjectTaskIsolation();

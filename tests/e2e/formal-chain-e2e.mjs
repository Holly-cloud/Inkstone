import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalRequest, validateReleasedPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { diagnosticText } from '../../src/model-access/failures.js';
import { fallbackFailedNotice, fallbackSuccessNotice } from '../../src/model-access/compliance-retry.js';

// 连续筹备的验收：隔离 userData + 主进程合成桩，不读 .env、不连真实模型、不碰 %APPDATA%\Inkstone。
// 桩的 ZHIJIAN_FORMAL_STUB 与正文桩同一套：slow 每批 1.5 秒（看得见进度），429 让这一批直接失败。
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const shots = join(root, '.tmp', 'formal-chain-evidence');
mkdirSync(shots, { recursive: true });
const artifacts = join(root, 'tests', 'artifacts');
mkdirSync(artifacts, { recursive: true });
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|ZHIJIAN_FORMAL_STUB|WRITING_AI_.*)$/iu.test(key)));
const stopApp = async (app) => {
  if (app?.process().exitCode !== null) return;
  const exit = once(app.process(), 'exit');
  await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 0); });
  await exit;
};

async function launch(dir, { roleLines = { plan: 'deepseek' } } = {}) {
  const profile = join(dir, 'Inkstone');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'app-config.json'), JSON.stringify({ roleLines }), 'utf8');
  const app = await electron.launch({ executablePath: (await import('electron')).default, args: [join(root, "tests/fixtures/transport-entry.mjs"), '--inkstone-test-transports', '--user-data-dir=' + profile], env: cleanEnv(), cwd: root });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile, '数据库与用户数据都在隔离目录里');
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('专项验收禁止联网'); }; });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  const load = () => {
    const store = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
    try {
      const data = JSON.parse(store.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
      return data.projects.find(book => book.id === data.projectId);
    } finally { store.close(); }
  };
  const until = async (probe, message, timeout = 120000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (probe()) return;
      if (Date.now() > deadline) throw new Error(message);
      await page.waitForTimeout(120);
    }
  };
  return { app, page, load, until };
}

async function checkCard(page, status, calls, action, blocker = null) {
  const card = page.locator('#formal-preparation-card');
  await card.locator('.preparation-state').filter({ hasText: status }).waitFor();
  const line = card.locator('.preparation-progress');
  assert.match(await line.innerText(), calls);
  assert.equal(await card.locator('.preparation-state').count(), 1);
  assert.equal(await line.count(), 1);
  if (action === '前往正文') {
    assert.equal(await card.locator('.button.primary').count(), 0, '已放行后筹备进度卡不重复主操作');
    await page.locator('.page-rail-item[data-value="results"]').click();
    const release = page.locator('#formal-results-card .prep-footer .button.primary');
    assert.equal(await release.count(), 1);
    assert.equal(await release.innerText(), action);
    assert.equal(await release.isEnabled(), true);
    await page.locator('.page-rail-item[data-value="prep"]').click();
  } else {
    const primary = card.locator('.button.primary');
    assert.equal(await primary.count(), 1);
    assert.equal(await primary.innerText(), action);
    assert.equal(await primary.isEnabled(), true);
  }
  const blocked = card.locator('.preparation-blocker');
  assert.equal(await blocked.count(), blocker ? 1 : 0);
  if (blocker) assert.match(await blocked.innerText(), blocker);
  const bar = page.locator('.formal-overview-row');
  if (await bar.count()) {
    assert.doesNotMatch(await bar.innerText(), /调用|预计剩余|正在等模型返回|本批未保存/u);
    const shortcut = bar.locator('[data-action="production-chain"], [data-action="production-run"]');
    if (await shortcut.count()) assert.equal(await shortcut.innerText(), action);
  }
  assert.equal(await card.getByRole('button', { name: 'AI 助手' }).count(), 0);
  assert.equal(await page.locator('.page-actions').count(), 0);
  assert.equal(await page.locator('.assistant-ball').isVisible(), true);
  assert.equal(await page.locator('.page-title, .page-head').count(), 0);
}

test('20 章新建从选档、连续筹备到发布放行', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-20-');
  let app;
  try {
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(460, 480); w.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.click('.home [data-action="new-project"]');
    const dialog = page.getByRole('dialog', { name: '创建作品' });
    await dialog.getByRole('radio', { name: '计划写作 · 20 章' }).check();
    await page.waitForFunction(() => { const node = document.getElementById('dialog'); return node && !node.classList.contains('is-resizing') && node.dataset.creationLayout === 'wide'; });
    assert.equal(await dialog.locator('details, summary, [name="defaultGoal"], [name="callLimit"], [name="intro"], [data-call-hint], [data-mode-hint]').count(), 0);
    assert.ok(await dialog.locator('.create-ext').isVisible());
    assert.ok(await dialog.getByRole('textbox', { name: '全书创作指导' }).isVisible());
    await dialog.locator('[name="title"]').fill('潮门 · 二十章筹备');
    await dialog.locator('[name="genre"]').fill('悬疑');
    await dialog.locator('[name="premise"]').fill('选择的代价');
    await dialog.getByRole('button', { name: '创建作品', exact: true }).click();
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    await page.locator('#formal-preparation-card').waitFor();
    await checkCard(page, /尚未启动筹备/u, /调用：0\/30 · 预计剩余：跑完两批再估算/u, '启动筹备');
    const routeHint = page.locator('#formal-preparation-card [data-prep-route="prepare"]');
    await routeHint.waitFor();
    assert.match(await routeHint.innerText(), /本批模型线路：Pa 线路 · DeepSeek · deepseek-flash（大纲规划岗位/u, '启动前写明本批将走的线路');
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
    await page.getByRole('button', { name: '启动筹备', exact: true }).click();
    await page.locator('#toast').filter({ hasText: '已开始：筹备第 1/9 批 · 故事骨架' }).waitFor();
    await until(() => load().production.usedCalls >= 1, '20 章筹备没有开始');
    await page.locator('.prep-live').waitFor();
    assert.match(await page.locator('#formal-preparation-card').innerText(), /第 \d+\/9 批/u);
    assert.match(await page.locator('#formal-preparation-card').innerText(), /调用：\d+\/30/u);
    await page.screenshot({ path: join(shots, '20-running-1424x921.png') });
    await until(() => load().production.phase === 'ready', '20 章连续筹备没有跑到放行');
    await page.locator('#toast').filter({ hasText: '全部基础内容已准备并放行' }).waitFor();
    const book = load(), state = book.production;
    assert.equal(state.mode, 'formal20');
    assert.equal(state.targetCount, 20);
    assert.equal(state.defaultGoal, 2500);
    assert.equal(state.callLimit, 30);
    assert.equal(book.intro, '');
    assert.equal(book.guide, '');
    assert.equal(state.usedCalls, 9, '20 章共 9 批：4 项基础 + 1 段 + 4 批章纲');
    assert.equal(state.plan.volumes.length, 1);
    assert.equal(state.plan.segments.length, 1);
    assert.equal(state.plan.outlines.length, 20);
    assert.deepEqual(validateReleasedPlan(book, state.plan), []);
    assert.ok(book.chapters.every(chapter => chapter.writingBrief && !chapter.body && chapter.planVersion === 1));
    await checkCard(page, /已放行/u, /^调用：9\/30$/u, '前往正文');
    await page.screenshot({ path: join(shots, '20-released-1424x921.png') });
    await page.locator('.page-rail-item[data-value="results"]').click();
    await page.locator('.prep-tab[data-value="outlines"]').click();
    assert.match(await page.locator('#formal-results-card').innerText(), /20\/20 章已有章纲/u);
    await page.getByRole('button', { name: '前往正文', exact: true }).click();
    await page.locator('.writing-control').getByText('全书 0/20 章').waitFor();
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

test('60 章新建先停在准备度，主动启动后自动放行', { timeout: 180000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-');
  let app;
  try {
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    // 每批 1.5 秒：进度看得见，截图抓得到「第 n/19 批 · 正在调用模型」。
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });

    await page.click('.home [data-action="new-project"]');
    await page.getByRole('radio', { name: '计划写作 · 60 章' }).check();
    await page.fill('[name="title"]', '潮门 · 连续筹备');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '创建作品', exact: true }).click();

    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    await checkCard(page, /尚未启动筹备/u, /调用：0\/90 · 预计剩余：跑完两批再估算/u, '启动筹备');
    assert.match(await page.locator('#formal-preparation-card [data-prep-route="prepare"]').innerText(), /本批模型线路：Pa 线路 · DeepSeek · deepseek-flash/u);
    // 发送范围不再折叠：进页面就能读到，不用先点开。
    await page.getByText(/不含正文、其他作品或密钥/u).waitFor();
    // 首屏（1424×921）：四组索引都在，产出组现在什么状态不用点开就能看到。
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    const firstScreen = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.page-rail-item')];
      const results = document.querySelector('.page-rail-item[data-value="results"]');
      const area = document.querySelector('.main-scroll').getBoundingClientRect();
      return { count: items.length, bottom: Math.round(results.getBoundingClientRect().bottom), area: Math.round(area.bottom), note: results.innerText };
    });
    assert.equal(firstScreen.count, 4, '四组都在索引里');
    assert.ok(firstScreen.bottom <= firstScreen.area, '首屏看得到产出组：' + JSON.stringify(firstScreen));
    await page.screenshot({ path: join(shots, '01-not-started.png') });
    await page.locator('.assistant-ball').click();
    await page.locator('.assistant-floating #assistant-input').waitFor();
    // 621–899px 是助手让位的盲区：在这个区间实测，行内操作不能被浮层盖住。
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(760, 900));
    await page.waitForFunction(() => innerWidth === 760);
    const overlap = await page.evaluate(() => {
      const action = Math.max(...[...document.querySelectorAll('.prep-footer .button')].map(node => node.getBoundingClientRect().right));
      const panel = document.querySelector('.assistant-floating').getBoundingClientRect();
      const scroll = document.querySelector('.main-scroll');
      return { action: Math.round(action), panel: Math.round(panel.left), width: innerWidth, overflow: scroll.scrollWidth - scroll.clientWidth };
    });
    assert.ok(overlap.action <= overlap.panel, '助手停靠时行内操作不被压住：' + JSON.stringify(overlap));
    assert.ok(overlap.overflow <= 1, '窄窗助手停靠时没有横向溢出：' + JSON.stringify(overlap));
    await page.screenshot({ path: join(shots, '01b-assistant-open.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424);
    await page.locator('.assistant-floating [data-action=close-dock]').click();
    await page.locator('#formal-preparation-card').waitFor();
    const overview = page.getByRole('region', { name: '正式档筹备进度' });
    await page.waitForTimeout(1600);
    assert.equal(load().production.phase, 'setup');
    assert.equal(load().production.usedCalls, 0);
    assert.equal(load().production.pendingPlan, null);
    assert.equal(await overview.count(), 0);
    await page.getByRole('button', { name: '启动筹备', exact: true }).click();
    await page.locator('#toast').filter({ hasText: '已开始：筹备第 1/19 批 · 故事骨架' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
    await until(() => load().production.usedCalls >= 1, '点击启动后没有开始筹备');
    assert.equal(await page.locator('#dialog[open]').count(), 0, '连续筹备开始后不再逐批弹确认');
    await page.locator('.preparation-state').filter({ hasText: '正在调用模型' }).waitFor();
    assert.equal(await overview.getAttribute('data-state'), 'running');
    assert.equal(await page.getByRole('button', { name: '暂停准备', exact: true }).isEnabled(), true);
    assert.match(await overview.innerText(), /最近活动/u);
    assert.match(await page.locator('.prep-live').innerText(), /第 \d+\/19 批[\s\S]*正在调用模型[\s\S]*本批已用[\s\S]*已完成 \d+\/19 批/u);
    await page.waitForFunction(() => /^[1-9]/u.test(document.querySelector('[data-prep-live] [data-prep-elapsed]')?.textContent ?? ''), null, { timeout: 5000 });
    assert.equal(await overview.locator('.batch-stage').count(), 6, '批次链覆盖六个阶段');
    assert.ok(await overview.locator('.batch-stage[data-state="running"], .batch-item[data-state="running"]').count() >= 1, '运行中的阶段或当前批高亮');
    const runningKind = await overview.locator('.batch-stage[data-state="running"]').first().getAttribute('data-kind');
    assert.equal(await overview.locator('.batch-radio[value="' + runningKind + '"]').isChecked(), true, '进行中的阶段默认选中');
    assert.equal(await overview.locator('.batch-panel:visible').count(), 1, '右侧只展示当前阶段的批次明细');
    assert.equal(await overview.locator('.batch-panel[data-kind="' + runningKind + '"]').isVisible(), true);
    const runningCols = await overview.locator('.batch-board').evaluate((el) => {
      const stages = el.querySelector('.batch-stages').getBoundingClientRect(), panel = el.querySelector('.batch-panels').getBoundingClientRect();
      return { gap: Math.round(panel.left - stages.right), stagesW: Math.round(stages.width), panelW: Math.round(panel.width) };
    });
    assert.ok(runningCols.gap >= 8 && runningCols.panelW > runningCols.stagesW, '宽屏两栏：左阶段索引、右批次明细：' + JSON.stringify(runningCols));
    const mid = load().production;
    assert.ok(mid.usedCalls >= 1 && mid.usedCalls < 19, '中途仍在批次里：' + mid.usedCalls);
    await overview.screenshot({ path: join(shots, '1-running-task.png') });
    await page.screenshot({ path: join(shots, '2-running-window.png') });

    await page.locator('.preparation-progress').filter({ hasText: '预计剩余：约' }).waitFor();
    await checkCard(page, /第 \d+\/19 批/u, /调用：\d+\/90 · 预计剩余：约/u, '暂停准备');
    await page.screenshot({ path: join(shots, '02-running.png') });
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(460, 480);
      win.setContentSize(460, 740);
    });
    await page.waitForFunction(() => innerWidth <= 470);
    // 460px 窄窗：滚到底也不横向溢出，组标题行与入口仍在窗口内。
    const scrolled = await page.evaluate(() => {
      const main = document.querySelector('.main-scroll');
      main.scrollTop = main.scrollHeight;
      const heading = document.querySelector('.prep-card').getBoundingClientRect();
      return { scroll: Math.round(main.scrollTop), overflow: main.scrollWidth - main.clientWidth, right: Math.round(heading.right), width: innerWidth };
    });
    assert.ok(scrolled.overflow <= 1 && scrolled.right <= scrolled.width, JSON.stringify(scrolled));
    await page.screenshot({ path: join(artifacts, 'formal-preparation-running.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 820));

    // 不停手，直到全部批次跑完并自动放行。
    await until(() => load().production.phase === 'ready', '连续筹备没有跑到放行');
    await page.locator('#toast').filter({ hasText: '全部基础内容已准备并放行' }).waitFor();
    const book = load();
    const state = book.production;
    assert.equal(state.defaultGoal, 2500);
    assert.equal(state.callLimit, 90);
    assert.equal(state.usedCalls, 19, '60 章共 19 批，叙事段分三次调用');
    assert.equal(state.pendingPlan, null, '放行后候选清空');
    assert.equal(state.planVersion, 1);
    assert.equal(state.plan.status, 'confirmed');
    assert.ok(state.plan.story && state.plan.world && state.plan.timeline && state.plan.volumes && state.plan.segments && state.plan.outlines, '六层计划齐全');
    assert.equal(state.plan.outlines.length, 60);
    assert.equal(state.plan.segments.length, 3);
    assert.deepEqual(validateReleasedPlan(book, state.plan), [], '已发布计划通过结构校验');
    assert.ok(book.chapters.every(chapter => chapter.writingBrief && !chapter.body && chapter.planVersion === 1), '每章可写、正文仍空');
    await overview.getByText(/成功完成 19\/19 批/).waitFor();
    assert.match(await overview.innerText(), /成功完成 19\/19 批.*总耗时/su);
    const chain = await overview.innerText();
    for (const label of ['故事骨架', '人物关系与世界规则', '时间线与伏笔', '分卷', '叙事段', '章纲与短简报']) assert.ok(chain.includes(label), '批次链缺少阶段：' + label);
    assert.equal(await overview.locator('.batch-radio[value="outlines"]').isChecked(), true, '完成态默认展示最后一个多批阶段');
    assert.match(chain, /章纲与短简报[\s\S]*第 1–5 章[\s\S]*第 6–10 章/u, '右侧按批列出章纲范围');
    assert.match(chain, /第 56–60 章/u);
    assert.equal(await overview.locator('.batch-stage[data-state="done"]').count(), 6, '完成后六阶段都打勾');
    assert.equal(await overview.locator('.batch-panel:visible').count(), 1, '完成后右侧仍只展示一个阶段的明细');
    await overview.locator('.batch-stage[data-value="segments"]').click();
    await page.waitForFunction(() => document.querySelector('.batch-radio[value="segments"]')?.checked === true);
    const segmentPanel = overview.locator('.batch-panel[data-kind="segments"]');
    await segmentPanel.waitFor();
    assert.match(await segmentPanel.innerText(), /第 1–20 章[\s\S]*第 21–40 章[\s\S]*第 41–60 章/u, '切换阶段后右侧展示叙事段每批范围');
    assert.equal(await overview.locator('.batch-panel[data-kind="segments"]').isVisible(), true);
    await overview.locator('.batch-stage[data-value="outlines"]').click();
    await page.waitForFunction(() => document.querySelector('.batch-radio[value="outlines"]')?.checked === true);
    await checkCard(page, /已放行/u, /^调用：19\/90$/u, '前往正文');
    await page.screenshot({ path: join(artifacts, 'formal-preparation-complete.png') });
    await page.screenshot({ path: join(shots, '06-released.png') });
    // 四组各选一次，留存交付用的实机截图；1424×921 与窄窗各一张。
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    const tops = [];
    for (const [id, name] of [['basics', '07-group-basics'], ['library', '08-group-library'], ['prep', '09-group-prep'], ['results', '10-group-results']]) {
      await page.locator('.page-rail-item[data-value="' + id + '"]').click();
      await page.waitForFunction((key) => document.querySelector('.page-rail-item[aria-current="true"]')?.dataset.value === key, id);
      tops.push(Math.round(await page.locator('.page-main').evaluate(el => el.getBoundingClientRect().top)));
      if (id === 'prep') {
        const layout = await page.evaluate(() => {
          const scroll = document.querySelector('.main-scroll').getBoundingClientRect();
          const card = document.querySelector('#formal-preparation-card').getBoundingClientRect();
          const board = document.querySelector('.batch-board');
          const stages = board.querySelector('.batch-stages').getBoundingClientRect();
          const panel = board.querySelector('.batch-panels').getBoundingClientRect();
          return { cardW: Math.round(card.width), rightGap: Math.round(scroll.right - card.right), colGap: Math.round(panel.left - stages.right), stagesW: Math.round(stages.width), panelW: Math.round(panel.width) };
        });
        assert.ok(layout.cardW > 900, '筹备卡利用宽屏右侧空间：' + JSON.stringify(layout));
        assert.ok(layout.rightGap >= 12 && layout.rightGap <= 24, '卡片右侧留出页面边距：' + JSON.stringify(layout));
        assert.ok(layout.colGap >= 8 && layout.panelW > layout.stagesW, '筹备批次链宽屏两栏：' + JSON.stringify(layout));
      }
      await page.screenshot({ path: join(shots, name + '.png') });
    }
    // 切组时主区顶部基线不动；侧栏是骨架，贴左缘并通到窗口底部。
    console.log('✓ 切组基线：' + JSON.stringify(tops));
    assert.equal(new Set(tops).size, 1, '切组时主区顶部基线不动：' + JSON.stringify(tops));
    // 中窄窗（880 宽）：批次链退回单列纵向展开，阶段索引隐藏，六个阶段明细全部可见且不横向溢出。
    await page.locator('.page-rail-item[data-value="prep"]').click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(880, 921));
    await page.waitForFunction(() => innerWidth === 880 && innerHeight === 921);
    const narrowPrep = await page.evaluate(() => {
      const main = document.querySelector('.main-scroll');
      const scroll = main.getBoundingClientRect();
      const card = document.querySelector('#formal-preparation-card').getBoundingClientRect();
      const stages = document.querySelector('.batch-stages');
      const panels = [...document.querySelectorAll('.batch-panel')];
      const visible = panels.filter(node => getComputedStyle(node).display !== 'none');
      const first = panels[0].getBoundingClientRect(), second = panels[1].getBoundingClientRect();
      const board = document.querySelector('.batch-board').getBoundingClientRect();
      return { overflow: main.scrollWidth - main.clientWidth, cardRight: Math.round(card.right), scrollRight: Math.round(scroll.right), stagesDisplay: getComputedStyle(stages).display, panels: panels.length, visible: visible.length, stacked: Math.round(second.top - first.bottom), boardW: Math.round(board.width), cardW: Math.round(card.width) };
    });
    assert.equal(narrowPrep.stagesDisplay, 'none', '中窄窗隐藏阶段索引：' + JSON.stringify(narrowPrep));
    assert.equal(narrowPrep.visible, 6, '中窄窗六个阶段明细全部纵向展开：' + JSON.stringify(narrowPrep));
    assert.ok(narrowPrep.stacked >= 4, '阶段明细纵向堆叠：' + JSON.stringify(narrowPrep));
    assert.ok(narrowPrep.overflow <= 1 && narrowPrep.cardRight <= narrowPrep.scrollRight, '中窄窗没有横向溢出：' + JSON.stringify(narrowPrep));
    await page.screenshot({ path: join(artifacts, 'formal-preparation-narrow-880.png') });
    await page.screenshot({ path: join(shots, '09b-group-prep-narrow.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.locator('.page-rail-item[data-value="results"]').click();
    // 三页共用度量：左栏是留白里的卡片，主区与左栏同一顶部基线。
    const box = async (selector) => page.locator(selector).first().evaluate((el) => {
      const rect = el.getBoundingClientRect(), style = getComputedStyle(el);
      return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height), radius: style.borderTopLeftRadius, shadow: style.boxShadow !== 'none' };
    });
    const rail = await box('.page-rail');
    const area = await page.locator('.main-scroll').boundingBox();
    assert.equal(rail.x, Math.round(area.x) + 16, '左栏距窗口左缘 16px：' + rail.x);
    assert.equal(rail.y, Math.round(area.y) + 26, '左栏距内容区顶边 26px：' + rail.y);
    const prepCard = await box('.page-body > *');
    await page.locator('.page-rail-item[data-value="basics"]').click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(460, 740));
    await page.waitForFunction(() => innerWidth <= 470);
    await page.screenshot({ path: join(shots, '11-narrow.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424);
    await page.locator('.page-rail-item[data-value="results"]').click();
    await page.getByRole('button', { name: '前往正文', exact: true }).click();
    assert.equal(await page.locator('.writing-control [data-action=production-all]').isEnabled(), true);
    assert.equal(await page.locator('#formal-preparation-card').count(), 0);
    await page.screenshot({ path: join(shots, '4-released-writing.png') });
    // 三页共用一套度量：左栏同宽同起点，标题与首卡同一顶部基线，卡片同一半径。
    const directory = await box('.chapter-directory');
    const paper = await box('.paper');
    assert.equal(directory.w, rail.w, '左栏宽度一致：' + directory.w + ' / ' + rail.w);
    assert.equal(directory.x, rail.x, '左栏左边距一致：' + directory.x + ' / ' + rail.x);
    assert.equal(directory.y, rail.y, '主区顶部基线一致：' + directory.y + ' / ' + rail.y);
    assert.equal(directory.h, rail.h, '左栏上下边一致：' + directory.h + ' / ' + rail.h);
    assert.equal(directory.radius, rail.radius, '左栏圆角一致：' + directory.radius + ' / ' + rail.radius);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(460, 740));
    await page.waitForFunction(() => innerWidth <= 470);
    await page.screenshot({ path: join(shots, '16-writing-narrow.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.locator('.nav [data-value="models"]').click();
    await page.locator('.model-page').waitFor();
    const modelRail = await box('.model-page .page-rail');
    const modelBody = await box('.model-page .page-body');
    const modelCard = await box('.model-page .page-body .sheet');
    const modelMargins = await page.locator('.model-key-sheet p').evaluateAll(nodes => nodes.filter(p => !p.closest('.model-key-head-side')).map(p => getComputedStyle(p).marginTop));
    assert.ok(modelMargins.length >= 3 && modelMargins.every(value => value === '7px'), '模型线路卡内段落间距一致：' + JSON.stringify(modelMargins));
    assert.equal(modelRail.w, rail.w, '三页左栏同宽：' + modelRail.w + ' / ' + rail.w);
    assert.equal(modelRail.x, rail.x, '三页左栏同一左边距：' + modelRail.x + ' / ' + rail.x);
    assert.equal(modelRail.y, directory.y, '三页同一顶部基线：' + modelRail.y + ' / ' + directory.y);
    assert.equal(modelCard.radius, paper.radius, '中部卡片半径一致：' + modelCard.radius + ' / ' + paper.radius);
    assert.equal(modelCard.radius, prepCard.radius, '写作准备卡片半径一致：' + modelCard.radius + ' / ' + prepCard.radius);
    assert.equal(prepCard.y, rail.y, '写作准备首卡与左栏同一顶部基线：' + prepCard.y + ' / ' + rail.y);
    assert.equal(modelBody.y, paper.y, '模型线路内容与正文同一顶部基线：' + modelBody.y + ' / ' + paper.y);
    assert.equal(modelCard.y, modelBody.y, '模型线路首卡贴顶：' + modelCard.y + ' / ' + modelBody.y);
    assert.equal(modelCard.y, prepCard.y, '写作准备与模型线路首卡同一顶部基线：' + modelCard.y + ' / ' + prepCard.y);
    assert.equal(modelCard.x, prepCard.x, '卡片左边距一致：' + modelCard.x + ' / ' + prepCard.x);
    assert.equal(paper.x, prepCard.x, '正文卡片与另两页同一左边距：' + paper.x + ' / ' + prepCard.x);
    console.log('✓ 三页度量：' + JSON.stringify({ rail, prepCard, paper, modelRail, modelCard, modelBody }));
    // 一次只显示一组，切组只换右侧的卡。
    assert.equal(await page.locator('.model-page .page-body > *').count(), 1);
    await page.screenshot({ path: join(shots, '12-models.png') });
    await page.locator('.page-rail-item[data-value="roles"]').click();
    await page.waitForFunction(() => document.querySelector('.page-rail-item[aria-current="true"]')?.dataset.value === 'roles');
    assert.equal(await page.locator('.model-role-sheet').count(), 1);
    assert.equal(await page.locator('.model-key-sheet').count(), 0);
    assert.equal((await box('.model-page .page-body')).y, modelBody.y, '切组不动内容顶部基线');
    assert.equal((await box('.model-page .page-rail')).h, modelRail.h, '切组不动左栏高度');
    await page.screenshot({ path: join(shots, '13-models-roles.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(460, 740));
    await page.waitForFunction(() => innerWidth <= 470);
    await page.screenshot({ path: join(shots, '14-models-narrow.png') });
    await page.locator('.nav [data-value="project"]').click();
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    await page.screenshot({ path: join(shots, '15-prep-narrow.png') });
    console.log('✓ 60 章 19 批连续跑完：调用 ' + state.usedCalls + '/' + state.callLimit + '，phase=' + state.phase + '，pendingPlan=' + state.pendingPlan);
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

test('暂停立刻停在当前批：已完成候选不丢，留得下续跑现场', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-pause-');
  let app;
  try {
    const seeded = formalProject({ title: '可暂停筹备', genre: '悬疑', premise: '选择的代价' }, 'formal60');
    const p = seeded.production;
    p.pendingPlan = { id: 'seeded-pause', status: 'draft', basePlanVersion: 0, basis: formalBasis(seeded) };
    for (const kind of ['story', 'world']) {
      const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(seeded, { kind }), undefined, undefined, formalTransport));
      p.pendingPlan[kind] = result;
      p.usedCalls++;
    }
    seedDesktopFixture(join(dir, 'Inkstone'), [seeded]);
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    // 每批 1.5 秒：等第 3 批真的在等模型时再停，才叫「停在当前批」。
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
    await openHomeProject(page, '可暂停筹备');
    assert.equal(await page.getByRole('region', { name: '正式档筹备进度' }).count(), 0);
    await page.click('[data-action="production-chain"]');
    await page.locator('#dialog').getByRole('button', { name: '继续筹备', exact: true }).click();
    await until(() => load().production.usedCalls === 3 && load().production.attempt, '第 3 批没有进入等模型状态');
    await page.locator('[data-action="production-pause"]').click();
    await until(() => load().production.preparation, '暂停后没有留下现场');
    await page.locator('#toast').filter({ hasText: '已暂停筹备：停在第 3/19 批。' }).waitFor();

    const paused = load().production;
    assert.equal(paused.phase, 'plan', '暂停不放行');
    assert.equal(paused.preparation.state, 'paused');
    assert.equal(paused.preparation.index, 3);
    assert.equal(paused.attempt, undefined, '停下后不留半截额度占位');
    assert.ok(paused.pendingPlan.story && paused.pendingPlan.world, '已完成的两批照旧保留');
    assert.equal(paused.pendingPlan.timeline, undefined, '被打断的这批没有写进候选');
    await checkCard(page, /等待继续/u, /调用：3\/90 · 预计剩余：跑完两批再估算/u, '继续筹备');
    const overview = page.getByRole('region', { name: '正式档筹备进度' });
    assert.equal(await overview.getAttribute('data-state'), 'paused');
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    const pausedPrep = page.locator('.task-panel .task-view[data-task-state="paused"]').filter({ hasText: '筹备基础资料' }).first();
    await pausedPrep.waitFor();
    assert.match(await pausedPrep.innerText(), /已按你的操作停止/u);
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    await page.locator('#formal-preparation-card').getByRole('button', { name: '继续筹备', exact: true }).first().click();
    await page.getByRole('heading', { name: '继续筹备' }).waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.screenshot({ path: join(shots, '03-paused.png') });
    console.log('✓ 暂停停在第 3 批（等模型时取消），前 2 批候选保留，现场写明批次与原因');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

test('调用上限用尽即停：不再发请求，说明卡在哪批且不能继续', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-limit-');
  let app;
  try {
    const seeded = formalProject({ title: '上限筹备', genre: '悬疑', premise: '选择的代价', callLimit: 3 }, 'formal60');
    const p = seeded.production;
    p.pendingPlan = { id: 'seeded-limited', status: 'draft', basePlanVersion: 0, basis: formalBasis(seeded) };
    for (const kind of ['story', 'world']) {
      const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(seeded, { kind }), undefined, undefined, formalTransport));
      p.pendingPlan[kind] = result;
      p.usedCalls++;
    }
    seedDesktopFixture(join(dir, 'Inkstone'), [seeded]);
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await openHomeProject(page, '上限筹备');
    await page.click('[data-action="production-chain"]');
    const dialog = page.locator('#dialog');
    assert.match(await dialog.innerText(), /本次最多 1 次/u);
    await dialog.getByRole('button', { name: '继续筹备', exact: true }).click();
    await until(() => load().production.preparation, '触顶后没有留下现场');

    const stopped = load().production;
    assert.equal(stopped.phase, 'plan');
    assert.equal(stopped.usedCalls, 3, '只用了剩下的 1 次，没有越过上限');
    assert.ok(stopped.pendingPlan.timeline, '在额度内的那一批照旧保存');
    assert.equal(stopped.pendingPlan.volumes, undefined, '触顶后不再发请求');
    assert.equal(stopped.preparation.state, 'blocked');
    assert.equal(stopped.preparation.index, 4);
    assert.equal(stopped.preparation.kind, 'volumes');
    assert.match(stopped.preparation.reason, /已达本次调用上限/u);
    const card = page.locator('#formal-preparation-card');
    await card.getByText('筹备未完成', { exact: true }).waitFor();
    const text = await card.innerText();
    assert.match(text, /调用上限已用尽，不能继续/u);
    assert.match(text, /阻塞项.*目标章数与一章一纲不匹配/su);
    assert.equal(await card.locator('[data-action="production-chain"]').count(), 0, '额度用尽时不再给连续入口');
    await card.screenshot({ path: join(shots, '7-limit-card.png') });
    console.log('✓ 调用上限 3 次：第 3 批后用尽额度即停，第 4 批（分卷）没有请求');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

test('第 3 批本机超时立刻停下：已完成批次保留，界面写明批次与原因，可续跑', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-fail-');
  let app;
  try {
    // 合成候选已完成故事骨架与人物两批（用真实桩生成，形状与线上一致），失败发生在第 3 批。
    const seeded = formalProject({ title: '半程筹备', genre: '悬疑', premise: '选择的代价' }, 'formal60');
    const p = seeded.production;
    p.pendingPlan = { id: 'seeded-candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(seeded) };
    for (const kind of ['story', 'world']) {
      const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(seeded, { kind }), undefined, undefined, formalTransport));
      p.pendingPlan[kind] = result;
      p.usedCalls++;
    }
    seedDesktopFixture(join(dir, 'Inkstone'), [seeded]);
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await openHomeProject(page, '半程筹备');
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();

    await app.evaluate(() => {
      process.env.ZHIJIAN_FORMAL_STUB = 'slow';
      const original = AbortSignal.timeout;
      AbortSignal.timeout = (ms) => {
        if (ms !== 300000) return original(ms);
        AbortSignal.timeout = original;
        return original(20);
      };
    });
    await page.click('[data-action="production-chain"]');
    const dialog = page.locator('#dialog');
    const offer = await dialog.innerText();
    assert.match(offer, /剩余 17 批/u);
    assert.match(offer, /全作 90 次，已用 2 次/u);
    assert.match(offer, /本批模型线路：Pa 线路 · DeepSeek · deepseek-flash（大纲规划岗位/u, '继续筹备确认框写明本批线路');
    await dialog.getByRole('button', { name: '继续筹备', exact: true }).click();
    await until(() => load().production.preparation, '失败后没有留下现场');
    await page.locator('#toast').filter({ hasText: '筹备停在第 3/19 批' }).waitFor();

    const stopped = load().production;
    assert.equal(stopped.phase, 'plan', '失败不放行');
    assert.equal(stopped.usedCalls, 3, '第 3 批占了额度但没有收进来');
    for (const kind of ['story', 'world']) assert.deepEqual(stopped.pendingPlan[kind], p.pendingPlan[kind]);
    assert.equal(stopped.pendingPlan.timeline, undefined, '失败批次没有写入候选');
    assert.equal(stopped.attempt, undefined, '现场不留半截额度占位');
    assert.equal(stopped.preparation.state, 'failed');
    assert.equal(stopped.preparation.index, 3);
    assert.equal(stopped.preparation.total, 19);
    assert.equal(stopped.preparation.kind, 'timeline');
    assert.match(stopped.preparation.reason, /等待模型返回时，本机超时/u);

    const card = page.locator('#formal-preparation-card');
    await checkCard(page, /等待重试/u, /^调用：3\/90 · 本批未保存$/u, '重试本批', /等待模型返回时，本机超时/u);
    const overview = page.getByRole('region', { name: '正式档筹备进度' });
    await page.locator('.page-rail-item[data-value="results"]').click();
    const panel = page.locator('#formal-results-card .prep-content');
    await panel.getByText('等待模型返回时，本机超时').waitFor();
    assert.match(await panel.innerText(), /这一批还没有保存内容/u);
    assert.equal(await panel.locator('[data-action="production-run"]').count(), 1, '失败标签保留重试入口');
    for (const kind of ['story', 'world']) {
      await page.locator('.prep-tab[data-value="' + kind + '"]').click();
      await panel.getByText('候选 · 待发布').waitFor();
      assert.match(await panel.innerText(), kind === 'story' ? /命题/u : /共同值守/u);
    }
    for (const kind of ['volumes', 'segments', 'outlines']) {
      assert.match(await page.locator('.prep-tab[data-value="' + kind + '"]').innerText(), /未开始/u);
    }
    assert.deepEqual(load().production, stopped, '失败时浏览结果不改动停止现场和调用计数');
    await page.locator('.page-rail-item[data-value="prep"]').click();
    await page.screenshot({ path: join(artifacts, 'formal-preparation-failed.png') });
    await page.screenshot({ path: join(shots, 'failed-timeout.png') });
    await card.screenshot({ path: join(shots, '6-failed-card.png') });

    // 恢复线路后从进度条重试第 3 批，再用原入口跑完剩余批次。
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = ''; });
    await page.locator('#formal-preparation-card').getByRole('button', { name: '重试本批', exact: true }).first().click();
    await dialog.getByRole('button', { name: '重试本批', exact: true }).click();
    await until(() => load().production.pendingPlan?.timeline, '进度条没有重试本批');
    assert.equal(load().production.usedCalls, 4, '手动重试只占一次额度');
    await page.click('[data-action="production-chain"]');
    await dialog.getByRole('button', { name: '继续筹备', exact: true }).click();
    await until(() => load().production.phase === 'ready', '续跑没有跑到放行');
    const resumed = load();
    await overview.getByText(/成功完成 19\/19 批/u).waitFor();
    // 历史记录平铺：不用点开就能读到；批次链没有折叠层。
    assert.doesNotMatch(await overview.innerText(), /已处理的历史记录|失败回看|等待模型返回时，本机超时/u, '重试成功并放行后旧失败不再挂到页面');
    assert.equal(await page.locator('#formal-preparation-card .preparation-blocker').count(), 0, '放行后不残留阻塞项');
    assert.equal(await overview.locator('details').count(), 0, '批次链不再使用折叠层');
    assert.equal(await overview.locator('.batch-panel').count(), 6, '六个阶段明细都在 DOM');
    assert.equal(await overview.locator('.batch-panel:visible').count(), 1, '宽屏只显示当前阶段的明细');
    assert.doesNotMatch(await overview.innerText(), /失败回看|批次失败|重试本批/u);
    assert.equal(resumed.production.usedCalls, 20, '失败那次不重跑，剩下 15 批续上');
    assert.equal(resumed.production.pendingPlan, null);
    assert.equal(resumed.production.preparation, undefined, '放行后清掉停止现场');
    assert.deepEqual(validateReleasedPlan(resumed, resumed.production.plan), []);
    assert.equal(resumed.chapters.filter(chapter => chapter.writingBrief).length, 60);
    console.log('✓ 失败停在第 3 批（本机超时），已完成 2 批保留；恢复后续跑剩余 17 批到放行，共 20 次调用');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

for (const twice of [false, true]) test('批次校验' + (twice ? '三次失败后停止' : '回灌后放行'), { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-repair-');
  let app;
  try {
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate((_, mode) => { process.env.ZHIJIAN_FORMAL_STUB = mode; }, twice ? '' : '429-validation');
    await page.click('.home [data-action="new-project"]');
    await page.getByRole('radio', { name: '计划写作 · 60 章' }).check();
    await page.fill('[name="title"]', twice ? '潮门 · 伏笔回灌' : '潮门 · 校验回灌');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '创建作品', exact: true }).click();
    await page.getByRole('button', { name: '启动筹备', exact: true }).click();
    await until(() => { const p = load()?.production; return p?.preparation || p?.phase === 'ready'; }, '未到达校验停止或放行现场');
    const state = load().production;
    assert.equal(state.callLimit, 90);
    if (twice) {
      await page.locator('#toast').filter({ hasText: '筹备停在第 3/19 批' }).waitFor();
      assert.equal(state.phase, 'plan');
      assert.equal(state.usedCalls, 5);
      assert.equal(state.preparation.index, 3);
      const reason = '第 3/19 批「时间线与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）。已自动重试 2 次仍未通过，本批候选未保存。 此前已保存的候选和已发布计划不变。 可以点「重试本批」重新生成这一批。';
      assert.equal(state.preparation.reason, reason);
      const overview = page.getByRole('region', { name: '正式档筹备进度' });
      await page.locator('.preparation-blocker').getByText(reason, { exact: false }).waitFor();
      assert.match(state.preparation.diagnostic.parseError.reason, /第 6 条伏笔「旧台图上的后院库房」.*回收章节.*payoffId/u);
      const traces = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value;
      const replies = traces.filter(row => row.replyCheck?.failure === 'fields');
      assert.equal(replies.length, 3);
      const [third, second, first] = replies;
      assert.match(first.replyCheck.detail, /第 6 条伏笔「旧台图上的后院库房」.*回收章节.*payoffId/u);
      assert.match(second.replyCheck.detail, /第 6 条伏笔「旧台图上的后院库房」.*埋设章节.*setupId/u);
      assert.match(third.replyCheck.detail, /第 6 条伏笔「旧台图上的后院库房」.*回收章节.*payoffId/u);
      assert.deepEqual(JSON.parse(second.user).errors, [first.replyCheck.detail]);
      assert.deepEqual(JSON.parse(third.user).errors, [second.replyCheck.detail]);
      assert.ok(![first.replyCheck.detail, second.replyCheck.detail, third.replyCheck.detail, reason].join(' ').includes('12345678-aaaa-4321-bbbb-1234567890ab'));
      assert.ok(state.pendingPlan.story && state.pendingPlan.world);
      assert.equal(state.pendingPlan.timeline, undefined);
      await page.locator('.task-trigger').click();
      await page.locator('.task-panel').waitFor();
      const failedPrep = page.locator('.task-panel .task-view[data-task-state="failed"]').filter({ hasText: '筹备基础资料' }).first();
      await failedPrep.waitFor();
      assert.match(await failedPrep.innerText(), /模型返回的格式不符合本批要求（不是你的操作问题）/u);
      assert.match(await failedPrep.innerText(), /错误码：structure/u);
      await page.locator('.task-panel [data-action="close-task-panel"]').click();
      await page.locator('.task-panel').waitFor({ state: 'detached' });
      console.log('校验失败停下：第 3 批，第 3 次尝试，usedCalls=5，phase=plan');
    } else {
      // 桩只有读到请求中的 events.day 校验错误才返回合格时间线。
      assert.equal(state.phase, 'ready');
      assert.equal(state.usedCalls, 20);
      assert.equal(state.plan.timeline.events[0].day, 1);
      assert.equal(state.plan.outlines.length, 60);
      assert.notEqual(state.plan.status, 'draft');
      console.log('校验回灌断言通过：events.day 进入下一请求，usedCalls=20/90，phase=ready');
    }
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

for (const twice of [false, true]) test(twice ? 'world 连续坏回包自动重试两次仍失败，手动重试可继续' : '原始 world 语法定位进入第二次请求并接受完整重发', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-world-json-');
  let app;
  try {
    const book = formalProject({ title: '离线 world 回包', genre: '悬疑', premise: '选择的代价' });
    const p = book.production;
    const { result: story } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, { kind: 'story' }), undefined, undefined, formalTransport));
    p.pendingPlan = { id: 'world-json', status: 'draft', basePlanVersion: 0, basis: formalBasis(book), story };
    p.usedCalls = 1;
    seedDesktopFixture(join(dir, 'Inkstone'), [book]);
    const { app: launched, page, load, until } = await launch(dir);
    app = launched;
    await app.evaluate((_, mode) => { process.env.ZHIJIAN_FORMAL_STUB = mode; }, twice ? 'world-twice' : 'world-retry');
    await openHomeProject(page, book.title);
    const retry = async () => {
      await page.locator('#formal-preparation-card .prep-footer [data-action="production-run"]').click();
      await page.locator('#dialog').getByRole('button', { name: load().production.preparation?.state === 'failed' ? '重试本批' : '准备下一批', exact: true }).click();
    };
    await retry();
    await until(() => load().production.preparation || load().production.pendingPlan?.world, 'world 未到达停止或保存现场');
    const overview = page.getByRole('region', { name: '正式档筹备进度' });
    if (twice) {
      assert.equal(load().production.pendingPlan.world, undefined);
      assert.match(load().production.preparation.reason, /模型返回的格式不符合本批要求/u);
      assert.match(load().production.preparation.diagnostic.parseError.reason, /请将 result 改为本批契约要求的非空对象/u);
      await page.locator('.preparation-blocker').filter({ hasText: '模型返回的格式不符合本批要求' }).waitFor();
      await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'world-valid'; });
      await retry();
      await until(() => load().production.pendingPlan?.world, '合法重发没有保存');
    }
    const state = load().production;
    assert.equal(state.pendingPlan.world.entries.length, 8);
    assert.equal(state.pendingPlan.world.relations.length, 4);
    assert.equal(state.usedCalls, twice ? 5 : 3);
    const rows = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value.reverse();
    assert.deepEqual(rows.map(row => row.replyCheck?.failure ?? 'accepted'), twice ? ['syntax', 'syntax', 'fields', 'accepted'] : ['syntax', 'accepted']);
    assert.equal(rows[0].replyCheck.detail, '回包 JSON 语法错误：缺少逗号、引号或括号不匹配（第 909 个字符附近）');
    assert.match(JSON.parse(rows[1].user).errors[0], /不是合法 JSON：第 909 个字符附近.*完整重发当前批次.*不要只补片段/u);
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

for (const twice of [false, true]) test(twice ? '第 2 段三次失败，重启仅续跑未通过的段' : '叙事段仅重跑第 2 段，章纲精确回灌，规范化不计调用', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-scoped-repair-');
  let app;
  try {
    const seeded = formalProject({ title:'逐段筹备', genre:'悬疑', premise:'选择的代价' });
    const p = seeded.production;
    p.pendingPlan = { id:'scoped', status:'draft', basePlanVersion:0, basis:formalBasis(seeded) };
    for (const kind of ['story','world','timeline','volumes']) {
      const { result } = JSON.parse(await runModel({ mode:'live', model:'stub' }, formalTask, formalInput(seeded, { kind }), undefined, undefined, formalTransport));
      p.pendingPlan[kind] = result;
      p.usedCalls++;
    }
    seedDesktopFixture(join(dir, 'Inkstone'), [seeded]);
    let view = await launch(dir);
    ({ app } = view);
    const run = async mode => {
      await app.evaluate((_, value) => { process.env.ZHIJIAN_FORMAL_STUB = value; }, mode);
      await openHomeProject(view.page, '逐段筹备');
      await view.page.locator('#formal-preparation-card [data-action=production-chain]').click();
      await view.page.locator('#dialog').getByRole('button', { name:'继续筹备', exact:true }).click();
      await view.until(() => {
        const state = view.load().production;
        return state.phase === 'ready' || (state.usedCalls > 7 && state.preparation) || (twice && mode.endsWith('twice') && state.preparation);
      }, '没有到达停止或放行现场');
    };
    let saved;
    if (twice) {
      await run('scoped-repair-twice');
      const stopped = view.load().production;
      assert.equal(stopped.usedCalls, 8, '前四批加第 1 段一次、第 2 段三次');
      assert.equal(stopped.preparation.index, 6);
      assert.equal(stopped.preparation.total, 19);
      assert.equal(stopped.preparation.start, 20);
      assert.match(stopped.preparation.reason, /第 6\/19 批「叙事段 · 第 21–40 章」：模型返回的格式不符合本批要求/u);
      assert.match(stopped.preparation.diagnostic.parseError.reason, /第 2 段「追查代价」的中点落点不在本段章节内/u);
      assert.equal(stopped.pendingPlan.segments, undefined);
      assert.equal(stopped.pendingPlan.segmentDraft.length, 1);
      [saved] = stopped.pendingPlan.segmentDraft;
      await checkCard(view.page, /等待重试/u, /^调用：8\/90 · 本批未保存$/u, '重试本批', /第 6\/19 批「叙事段 · 第 21–40 章」：模型返回的格式不符合本批要求/u);
      const bar = view.page.locator('.formal-overview-row');
      assert.match(await bar.innerText(), /第 6\/19 批.*批次失败/u);
      assert.doesNotMatch(await bar.innerText(), /已完成/u);
      const failedStage = view.page.locator('.formal-overview .batch-stage[data-kind="segments"]');
      assert.equal(await failedStage.locator('.batch-radio').isChecked(), true, '失败阶段默认选中');
      const failedPanel = view.page.locator('.formal-overview .batch-panel[data-kind="segments"]');
      assert.equal(await failedPanel.isVisible(), true, '失败阶段右侧明细默认展示');
      const failedBatch = failedPanel.locator('.batch-item[data-state="failed"]');
      await failedBatch.getByText('第 21–40 章', { exact: true }).waitFor();
      assert.match(await failedBatch.innerText(), /模型返回的格式不符合本批要求/u, '失败的批写明作者可读原因');
      assert.equal(await failedBatch.locator('[data-action="production-run"]').isVisible(), true, '失败批接回现有重试入口');
      assert.match(await view.page.locator('.formal-plan-summary').innerText(), /^计划尚未放行/u);
      assert.equal(stopped.pendingPlan.outlines, undefined);
      assert.match(await view.page.locator('.page-rail-item[data-value="results"]').innerText(), /候选待放行/u, '产出组现状在索引里就能看到');
      assert.match(await view.page.locator('#formal-preparation-card').innerText(), /模型发送范围/u, '发送范围平铺，不用点开');
      assert.equal(await view.page.locator(".page-shell .chapter-directory").count(), 0);
      const failedScreen = await view.page.evaluate(() => {
        const item = document.querySelector('.page-rail-item[data-value="results"]');
        const area = document.querySelector('.main-scroll').getBoundingClientRect();
        return { bottom: Math.round(item.getBoundingClientRect().bottom), area: Math.round(area.bottom), text: item.innerText };
      });
      assert.ok(failedScreen.bottom <= failedScreen.area, '失败态首屏也看得到产出组：' + JSON.stringify(failedScreen));
      await view.page.screenshot({ path: join(shots, '04-failed.png') });
      await stopApp(app);
      view = await launch(dir);
      ({ app } = view);
    }
    await run('scoped-repair');
    const state = view.load().production;
    assert.equal(state.phase, 'ready');
    assert.equal(state.usedCalls, twice ? 24 : 21, '只给失败的第 2 段和首批章纲各修一次');
    assert.equal(state.pendingPlan, null);
    const [first, second, third] = state.plan.segments;
    if (saved) assert.deepEqual(first, saved);
    assert.equal(second.entryState, first.exitState);
    assert.equal(third.entryState, second.exitState);
    assert.deepEqual(first.setupIds, ['stamp']);
    assert.deepEqual(first.openNow, ['原始签章仍在']);
    assert.deepEqual(first.holdNow, []);
    assert.equal(first.readerExpectation, first.goal);
    assert.equal(first.arc[0].placeholder, true);
    assert.equal(third.arc[0].intensity, 10);
    assert.deepEqual(state.plan.outlines[0].threadIds, []);
    assert.deepEqual(state.plan.outlines[1].referenceIds, ['port']);
    assert.deepEqual(validateReleasedPlan(view.load(), state.plan), []);
    const overview = view.page.getByRole('region', { name:'正式档筹备进度' });
    const shown = await overview.innerText();
    assert.doesNotMatch(shown, /失败回看|批次失败|模型返回的格式不符合本批要求|模型返回的内容不符合本次写作或计划约束|missing-reference/u, '已修复批次的旧失败与错误 ID 不挂到完成页');
    assert.ok(!shown.includes('missing-reference'), '错误 ID 只进入模型回灌');
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

test('筹备 invalid-response 同线路自动重试两次，三次失败保留脱敏诊断并提示换线', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-invalid-response-');
  let app;
  try {
    const seed = formalProject({ title: '筹备解析失败', genre: '悬疑', premise: '选择的代价' });
    seed.production.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(seed) };
    seedDesktopFixture(join(dir, 'Inkstone'), [seed]);
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await openHomeProject(page, seed.title);
    await page.locator('#formal-preparation-card .prep-footer [data-action="production-run"]').click();
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'invalid-response'; });
    await page.locator('#dialog').getByRole('button', { name: '准备下一批', exact: true }).click();
    await until(() => load().production.preparation, '未留下失败现场');
    const p = load().production;
    assert.equal(p.usedCalls, 3, '首次失败和两次自动重试各计一次调用');
    assert.equal(p.preparation.state, 'failed');
    assert.equal(p.preparation.failureCode, 'envelope');
    assert.equal(p.preparation.transportHint, 'invalid-response');
    assert.equal(p.preparation.diagnostic.code, 'invalid-response');
    assert.equal(p.preparation.diagnostic.httpStatus, 200);
    assert.equal(p.preparation.diagnostic.responseKind, 'html');
    assert.equal(p.preparation.diagnostic.task, 'formal-prepare');
    assert.match(p.preparation.diagnostic.preview, /Bad Gateway/u);
    const traces = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value.filter((row) => row.task === 'formal-prepare');
    assert.equal(traces.length, 3, '自动重试的三次调用都进入追踪');
    assert.ok(traces.every((row) => row.failureCode === 'envelope' && row.transportStage === 'invalid-response' && row.diagnostic?.code === 'invalid-response'));
    assert.match(p.preparation.reason, /网关返回了网页或 HTML 错误页；已自动重试 2 次仍失败/u);
    assert.match(p.preparation.reason, /更换岗位所用线路或检查线路设置/u);
    const card = page.locator('#formal-preparation-card');
    await card.getByText('错误码：invalid-response', { exact: true }).waitFor();
    await card.locator('details[data-error-probe] summary').click();
    const probeText = await card.locator('details[data-error-probe] pre').innerText();
    assert.match(probeText, /原始错误：/u);
    assert.match(probeText, /上游响应原文：[\s\S]*Bad Gateway/u, '真实错误探针直接给出上游响应原文');
    await card.getByRole('button', { name: '复制诊断', exact: true }).click();
    await page.locator('#toast').filter({ hasText: '已复制诊断信息' }).waitFor();
    await card.locator('details.failure-diagnostic summary').click();
    const detailText = await card.locator('details.failure-diagnostic pre').innerText();
    assert.match(detailText, /HTTP 状态：200/u);
    assert.match(detailText, /响应归类：网关返回了网页或 HTML 错误页/u);
    assert.match(detailText, /任务：formal-prepare/u);
    assert.match(detailText, /解析位置与原因：/u);
    assert.doesNotMatch(detailText, /Authorization|Bearer/u);
    // 同线路重试一次成功：恢复失败一次模式，再重试后只多占一次调用并保存候选。
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'invalid-response-once'; });
    await page.locator('#formal-preparation-card .prep-footer [data-action="production-run"]').click();
    await page.locator('#dialog').getByRole('button', { name: '重试本批', exact: true }).click();
    await until(() => load().production.pendingPlan?.story, '重试一次后未保存本批候选');
    assert.equal(load().production.usedCalls, 5);
    assert.equal(load().production.preparation, undefined);
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

test('筹备 invalid-response 自动重试后仍格式失败：共享两次重试后即停，不叠加两套重试', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-invalid-then-bad-');
  let app;
  try {
    const seeded = formalProject({ title: '异常后格式失败', genre: '悬疑', premise: '选择的代价' }, 'formal60');
    const p = seeded.production;
    p.pendingPlan = { id: 'seeded-invalid-bad', status: 'draft', basePlanVersion: 0, basis: formalBasis(seeded) };
    for (const kind of ['story', 'world']) {
      const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(seeded, { kind }), undefined, undefined, formalTransport));
      p.pendingPlan[kind] = result;
      p.usedCalls++;
    }
    seedDesktopFixture(join(dir, 'Inkstone'), [seeded]);
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'invalid-then-bad'; });
    await openHomeProject(page, seeded.title);
    await page.locator('#formal-preparation-card [data-action="production-chain"]').click();
    await page.locator('#dialog').getByRole('button', { name: '继续筹备', exact: true }).click();
    await until(() => load().production.preparation, '未到达停止现场');
    const stopped = load().production;
    assert.equal(stopped.usedCalls, 5, '预置 2 次加本批 3 次：响应异常重试与格式修正共享 2 次自动重试');
    assert.equal(stopped.preparation.state, 'failed');
    assert.equal(stopped.preparation.failureCode, 'structure');
    assert.match(stopped.preparation.reason, /第 3\/19 批「时间线与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）/u);
    assert.match(stopped.preparation.reason, /已自动重试 2 次仍未通过/u);
    assert.match(stopped.preparation.diagnostic.parseError.reason, /日序必须是正整数/u);
    assert.equal(stopped.pendingPlan.timeline, undefined);
    const traces = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value.filter((row) => row.task === 'formal-prepare');
    assert.equal(traces.length, 3, '三次调用都进入追踪');
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

test('筹备运行中可切页阅读与后台继续：任务面板与回筹备接上进度', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-background-');
  let app;
  try {
    const seeded = formalProject({ title: '后台筹备阅读', genre: '悬疑', premise: '选择的代价' }, 'formal60');
    const p = seeded.production;
    p.pendingPlan = { id: 'seeded-background', status: 'draft', basePlanVersion: 0, basis: formalBasis(seeded) };
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(seeded, { kind: 'story' }), undefined, undefined, formalTransport));
    p.pendingPlan.story = result;
    p.usedCalls = 1;
    seedDesktopFixture(join(dir, 'Inkstone'), [seeded]);
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
    await openHomeProject(page, seeded.title);
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    const railText = await page.locator('.page-rail').innerText();
    assert.match(railText, /作品与规则[\s\S]*故事资料[\s\S]*筹备进度[\s\S]*产出与发布/u, '左栏保留顺序并改名为筹备进度 / 产出与发布');
    await page.locator('#formal-preparation-card [data-action="production-chain"]').click();
    await page.locator('#dialog').getByRole('button', { name: '继续筹备', exact: true }).click();
    await until(() => load().production.usedCalls >= 2, '继续筹备没有进入下一批');

    // 启动后切到正文：不被策略拦下，任务入口保留进行中计数与面板。
    await page.locator('.nav [data-value="write"]').click();
    await page.waitForFunction(() => document.querySelector('.main-scroll')?.dataset.viewKey?.includes(':write:'));
    assert.equal(await page.locator('.task-trigger .task-count').innerText(), '1');
    await page.locator('.task-trigger').click();
    const runningTask = page.locator('.task-panel .task-view[data-task-state="running"]').filter({ hasText: '筹备基础资料' }).first();
    await runningTask.waitFor();
    assert.match(await runningTask.innerText(), /第 \d+\/19 批[\s\S]*本批已用/u);
    await page.locator('.task-panel [data-action="close-task-panel"]').click();

    // 在正文页停留期间后台批次继续完成，且完成后不自动跳回筹备页。
    await until(() => load().production.pendingPlan?.world, '切页后批次没有继续完成');
    assert.ok((await page.locator('.main-scroll').getAttribute('data-view-key')).includes(':write:'), '批次结束不强制拉回筹备页');
    assert.equal(await page.locator('#formal-preparation-card').count(), 0);

    // 回到写作准备的产出与发布组：横向标签 + 运行中 AI 过程 + 已完成候选可读。
    await page.locator('.nav [data-value="project"]').click();
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    await page.locator('.page-rail-item[data-value="results"]').click();
    await page.locator('#formal-results-card .prep-tabs').waitFor();
    assert.equal(await page.locator('.prep-tab').count(), 6, '六个横向标签');
    assert.equal(await page.locator('.prep-tab[aria-selected="true"]').getAttribute('data-state'), 'running', '运行中默认选中当前批次');
    const livePanel = page.locator('#formal-results-card .prep-content');
    await livePanel.locator('.prep-live').waitFor();
    const liveText = await livePanel.innerText();
    assert.match(liveText, /正在调用模型|解析校验中|写入候选/u);
    assert.match(liveText, /解析校验中|写入候选|本批已用/u);
    assert.match(liveText, /本批已用/u);

    await page.locator('.prep-tab[data-value="story"]').click();
    await page.locator('#formal-results-card .prep-content').getByText('候选 · 待发布').waitFor();
    assert.match(await page.locator('#formal-results-card .prep-content').innerText(), /命题|冲突/u);
    await page.locator('.prep-tab[data-value="world"]').click();
    await page.locator('#formal-results-card .prep-content').getByText('候选 · 待发布').waitFor();
    assert.match(await page.locator('#formal-results-card .prep-content').innerText(), /共同值守/u);
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.prep-reader').getAttribute('data-selected'), 'world', '手动选中的标签不会随后台阶段推进跳走');

    // 在产出页打开任务面板暂停：停在本批，仍留在产出页；任务面板「查看筹备」再回进度接上现场。
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    await page.locator('.task-panel .task-view[data-task-state="running"] [data-action="task-pause"]').click();
    await until(() => load().production.preparation, '暂停后没有留下现场');
    assert.equal(load().production.preparation.state, 'paused');
    assert.equal(await page.locator('.page-rail-item[aria-current="true"]').getAttribute('data-value'), 'results', '暂停后保留用户所在页面');
    const pausedTask = page.locator('.task-panel .task-view[data-task-state="paused"]').filter({ hasText: '筹备基础资料' }).first();
    await pausedTask.locator('[data-action="task-jump"]').click();
    await page.locator('#formal-preparation-card').waitFor();
    assert.equal(await page.locator('.page-rail-item[aria-current="true"]').getAttribute('data-value'), 'prep');
    await page.locator('#formal-preparation-card').getByText('等待继续').waitFor();
    await page.locator('#formal-preparation-card').getByRole('button', { name: '继续筹备', exact: true }).first().waitFor();
  } catch (error) { console.error(error.message); throw error; }
  finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

test('筹备运行中留在产出阅读区：阶段推进局部刷新，选中标签与滚动保持', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-reader-local-');
  let app;
  try {
    const seeded = formalProject({ title: '产出阅读局部刷新', genre: '悬疑', premise: '选择的代价' }, 'formal60');
    const p = seeded.production;
    p.pendingPlan = { id: 'seeded-reader', status: 'draft', basePlanVersion: 0, basis: formalBasis(seeded) };
    for (const kind of ['story', 'world', 'timeline', 'volumes']) {
      const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(seeded, { kind }), undefined, undefined, formalTransport));
      p.pendingPlan[kind] = result;
      p.usedCalls++;
    }
    const segReq = nextFormalRequest(seeded);
    const { result: segDraft } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(seeded, segReq), undefined, undefined, formalTransport));
    p.pendingPlan.segmentDraft = segDraft;
    p.usedCalls++;
    seedDesktopFixture(join(dir, 'Inkstone'), [seeded]);
    const view = await launch(dir);
    ({ app } = view);
    const { page } = view;
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
    await openHomeProject(page, seeded.title);
    await page.locator('#formal-preparation-card .button.primary').click();
    await page.locator('#dialog').getByRole('button', { name: '继续筹备', exact: true }).click();
    await page.locator('.page-rail-item[data-value="results"]').click();
    await page.locator('#formal-results-card .prep-live-reader').waitFor();
    assert.equal(await page.locator('.prep-tab[aria-selected="true"]').getAttribute('data-value'), 'segments', '默认选中运行中的叙事段');
    const liveText = await page.locator('#formal-results-card .prep-live').innerText();
    assert.match(liveText, /调用：\d+\/90/u, '运行过程显示调用数');

    // 在当前阅读区滚动并打标记；下一次阶段推进后标记还在、滚动与选中标签不变。
    await page.waitForFunction(() => { const el = document.querySelector('.main-scroll'); return el.scrollHeight - el.clientHeight >= 40; });
    const before = await page.evaluate(() => {
      const el = document.querySelector('.main-scroll');
      const top = Math.min(60, el.scrollHeight - el.clientHeight);
      el.scrollTop = top;
      el.__noFullRender = 'local';
      return { top: el.scrollTop, selected: document.querySelector('.prep-tab[aria-selected="true"]')?.dataset.value, stage: document.querySelector('.prep-live-stage')?.textContent };
    });
    assert.equal(before.selected, 'segments');
    await page.waitForFunction((stage) => { const node = document.querySelector('.prep-live-stage'); return node && node.textContent !== stage; }, before.stage, { timeout: 10000 });
    const after = await page.evaluate(() => {
      const el = document.querySelector('.main-scroll');
      return { keep: el.__noFullRender, top: el.scrollTop, selected: document.querySelector('.prep-tab[aria-selected="true"]')?.dataset.value, live: Boolean(document.querySelector('#formal-results-card .prep-live-reader')), tables: document.querySelectorAll('#formal-results-card').length };
    });
    assert.equal(after.keep, 'local', '阶段推进不能整页重绘');
    assert.equal(after.top, before.top, '阶段推进保持主滚动位置');
    assert.equal(after.selected, 'segments', '阶段推进保持选中的内容标签');
    assert.equal(after.live, true);
    assert.equal(after.tables, 1);
    assert.match(await page.locator('#formal-results-card .prep-live').innerText(), /调用：\d+\/90/u);

    // 手动切到已完成的故事骨架：卡片局部替换，不整页重绘，焦点落到新标签。
    await page.evaluate(() => { document.querySelector('.main-scroll').scrollTop = 0; });
    await page.locator('.prep-tab[data-value="story"]').click();
    await page.locator('#formal-results-card .prep-content').getByText('候选 · 待发布').waitFor();
    const switched = await page.evaluate(() => ({
      keep: document.querySelector('.main-scroll').__noFullRender,
      selected: document.querySelector('.prep-tab[aria-selected="true"]')?.dataset.value,
      focus: document.activeElement?.id,
    }));
    assert.equal(switched.keep, 'local', '切换内容标签也不能整页重绘');
    assert.equal(switched.selected, 'story');
    assert.equal(switched.focus, 'prep-tab-story');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});
test('筹备主线路不合规时临时用基础岗位模型重试成功，后续批次仍走原线路', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-compliance-fallback-');
  let app;
  try {
    const view = await launch(dir, { roleLines: { plan: 'bl' } });
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'compliance-fallback-once'; });
    await page.evaluate(() => {
      window.__notices = [];
      const node = document.getElementById('toast');
      const record = () => {
        const text = node.textContent.trim();
        if (text && window.__notices.at(-1) !== text) window.__notices.push(text);
      };
      record();
      new MutationObserver(record).observe(node, { childList: true, subtree: true, characterData: true, attributes: true });
    });
    await page.click('.home [data-action="new-project"]');
    await page.getByRole('radio', { name: '计划写作 · 60 章' }).check();
    await page.fill('[name="title"]', '潮门 · 基础回退');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '创建作品', exact: true }).click();
    await page.getByRole('button', { name: '启动筹备', exact: true }).click();
    await until(() => load().production.phase === 'ready', '基础岗位重试后没有跑到放行');
    const state = load().production;
    assert.equal(state.usedCalls, 19, '回退只算原任务一次调用，后续批次正常各计一次');
    assert.equal(state.pendingPlan, null);
    assert.equal(state.plan.story.closed, true);
    const notices = await page.evaluate(() => window.__notices);
    assert.ok(notices.includes('AI刚才流口水了，正在让deepseek接手。'), '降级时先显示接手提示：' + JSON.stringify(notices));
    assert.ok(notices.includes(fallbackSuccessNotice), '成功后界面要有克制说明：' + JSON.stringify(notices));
    assert.ok(notices.indexOf('AI刚才流口水了，正在让deepseek接手。') < notices.indexOf(fallbackSuccessNotice), '先提示降级，再提示成功');
    const rows = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value
      .filter((row) => row.task === 'formal-prepare').reverse();
    assert.equal(rows.length, 20, '19 批加一次基础岗位重试');
    assert.equal(rows[0].line, 'bl');
    assert.equal(rows[0].replyCheck?.failure, 'syntax');
    assert.equal(rows[1].line, 'deepseek');
    assert.equal(rows[1].replyCheck?.failure ?? 'accepted', 'accepted');
    assert.ok(rows.slice(2).every((row) => row.line === 'bl' && (row.replyCheck?.failure ?? 'accepted') === 'accepted'), '后续任务仍走原岗位线路');
    assert.equal(rows.slice(2).length, 18);
  } catch (error) { console.error(error.message); throw error; }
  finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

test('筹备主线路与基础岗位都失败时保留首次失败并记录双方脱敏尝试', { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-compliance-fail-');
  let app;
  try {
    const view = await launch(dir, { roleLines: { plan: 'bl' } });
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'compliance-fallback-mixed'; });
    await page.evaluate(() => {
      window.__notices = [];
      const node = document.getElementById('toast');
      const record = () => {
        const text = node.textContent.trim();
        if (text && window.__notices.at(-1) !== text) window.__notices.push(text);
      };
      record();
      new MutationObserver(record).observe(node, { childList: true, subtree: true, characterData: true, attributes: true });
    });
    await page.click('.home [data-action="new-project"]');
    await page.getByRole('radio', { name: '计划写作 · 60 章' }).check();
    await page.fill('[name="title"]', '潮门 · 回退失败');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '创建作品', exact: true }).click();
    await page.getByRole('button', { name: '启动筹备', exact: true }).click();
    await until(() => load().production.preparation, '没有留下失败现场');
    const state = load().production;
    assert.equal(state.usedCalls, 1, '两个模型都失败后停止，不叠加旧重试额度');
    assert.equal(state.preparation.state, 'failed');
    assert.equal(state.preparation.failureCode, 'syntax');
    assert.match(state.preparation.reason, /已尝试基础岗位重试仍失败/u);
    assert.equal(state.preparation.diagnostic.retryNotice, fallbackFailedNotice);
    assert.equal(state.preparation.diagnostic.fallbackNotice, 'AI刚才流口水了，正在让deepseek接手。');
    assert.deepEqual(state.preparation.diagnostic.attempts.map((item) => [item.role, item.line, item.failureCode]), [['primary', 'bl', 'syntax'], ['base', 'deepseek', 'structure']]);
    const notices = await page.evaluate(() => window.__notices);
    assert.ok(notices.includes('AI刚才流口水了，正在让deepseek接手。'), '降级进行中提示：' + JSON.stringify(notices));
    assert.ok(notices.includes(fallbackFailedNotice), '基础岗位也失败后的说明：' + JSON.stringify(notices));
    const diagnostic = diagnosticText(state.preparation.diagnostic);
    assert.match(diagnostic, /降级提示：AI刚才流口水了，正在让deepseek接手。/u);
    assert.match(diagnostic, /原模型尝试：BL 线路 · GPT · gpt-6\.2-sol.*错误码 syntax/u);
    assert.match(diagnostic, /基础岗位尝试：Pa 线路 · DeepSeek · deepseek-flash.*错误码 structure/u);
    const card = page.locator('#formal-preparation-card');
    await card.getByText('错误码：syntax', { exact: true }).waitFor();
    await card.locator('.failure-attempts').waitFor();
    const attemptsText = await card.locator('.failure-attempts').innerText();
    assert.match(attemptsText, /主岗位[\s\S]*BL 线路 · GPT · gpt-6\.2-sol[\s\S]*→ syntax[\s\S]*基础岗位[\s\S]*Pa 线路 · DeepSeek · deepseek-flash[\s\S]*→ structure/u);
    assert.match(await card.locator('.failure-fallback').innerText(), /^AI刚才流口水了，正在让deepseek接手。$/u);
    await card.locator('details[data-error-probe] summary').click();
    const probe = await card.locator('details[data-error-probe] pre').innerText();
    assert.match(probe, /主岗位原始错误：错误码 syntax/u);
    assert.match(probe, /基础岗位原始错误：错误码 structure/u);
    assert.match(probe, /降级提示：AI刚才流口水了，正在让deepseek接手。/u, '探针与降级机制并存');
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(460, 480); w.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.screenshot({ path: join(shots, 'fallback-diagnostic-1424x921.png') });
    await card.locator('details.failure-diagnostic summary').click();
    const detail = await card.locator('details.failure-diagnostic pre').innerText();
    assert.match(detail, /重试情况：模型未按要求返回，已尝试基础岗位重试仍失败/u);
    assert.match(detail, /降级提示：AI刚才流口水了，正在让deepseek接手。/u);
    assert.match(detail, /原模型尝试：BL 线路 · GPT · gpt-6\.2-sol/u);
    assert.match(detail, /基础岗位尝试：Pa 线路 · DeepSeek · deepseek-flash/u);
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    const failedTask = page.locator('.task-panel .task-view[data-task-state="failed"]').filter({ hasText: '筹备基础资料' }).first();
    await failedTask.waitFor();
    const taskText = await failedTask.innerText();
    assert.match(taskText, /基础岗位/u);
    assert.match(taskText, /BL 线路 · GPT · gpt-6\.2-sol[\s\S]*Pa 线路 · DeepSeek · deepseek-flash/u);
    assert.match(taskText, /AI刚才流口水了，正在让deepseek接手。/u);
    const rows = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value
      .filter((row) => row.task === 'formal-prepare').reverse();
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => row.line), ['bl', 'deepseek']);
  } catch (error) { console.error(error.message); throw error; }
  finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

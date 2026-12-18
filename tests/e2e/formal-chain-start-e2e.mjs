// 筹备连续链 · 新建选档、准备度、连续筹备放行与页面度量（由原 formal-chain-e2e.mjs 按主题拆分）
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalRequest, validateReleasedPlan } from '../../src/project/formal-production.js';
import { root, shots, artifacts, launch, stopApp, checkCard } from './helpers/formal-chain.mjs';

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
    const dialog = page.getByRole('dialog', { name: '开书' });
    await dialog.getByRole('radio', { name: '计划写作 · 20 章' }).check();
    await page.waitForFunction(() => { const node = document.getElementById('dialog'); return node && !node.classList.contains('is-resizing') && node.dataset.creationLayout === 'wide'; });
    assert.equal(await dialog.locator('details, summary, [name="defaultGoal"], [name="callLimit"], [name="intro"], [data-call-hint], [data-mode-hint]').count(), 0);
    assert.ok(await dialog.locator('.create-ext').isVisible());
    assert.ok(await dialog.getByRole('textbox', { name: '全书创作指导' }).isVisible());
    await dialog.locator('[name="title"]').fill('潮门 · 二十章筹备');
    await dialog.locator('[name="genre"]').fill('悬疑');
    await dialog.locator('[name="premise"]').fill('选择的代价');
    await dialog.getByRole('button', { name: '开书', exact: true }).click();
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
    await page.getByRole('button', { name: '开书', exact: true }).click();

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
    // 窄窗（621–899px）打开助手也走覆盖浮层：不改底层布局、不被裁出窗口。
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(760, 900));
    await page.waitForFunction(() => innerWidth === 760);
    const beforeOpen = await page.evaluate(() => {
      const card = document.querySelector('.prep-card').getBoundingClientRect();
      const scroll = document.querySelector('.main-scroll');
      return { card: { left: Math.round(card.left), width: Math.round(card.width), right: Math.round(card.right) }, paddingRight: getComputedStyle(scroll).paddingRight, overflow: scroll.scrollWidth - scroll.clientWidth };
    });
    await page.locator('.assistant-ball').click();
    await page.locator('.assistant-floating #assistant-input').waitFor();
    const overlay = await page.evaluate(() => {
      const panel = document.querySelector('.assistant-floating');
      const rect = panel.getBoundingClientRect();
      const card = document.querySelector('.prep-card').getBoundingClientRect();
      const scroll = document.querySelector('.main-scroll');
      return { panel: { left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom) }, position: getComputedStyle(panel).position, card: { left: Math.round(card.left), width: Math.round(card.width), right: Math.round(card.right) }, paddingRight: getComputedStyle(scroll).paddingRight, overflow: scroll.scrollWidth - scroll.clientWidth, width: innerWidth, height: innerHeight };
    });
    assert.equal(overlay.position, 'fixed', '助手浮窗是覆盖浮层：' + JSON.stringify(overlay));
    assert.equal(overlay.paddingRight, '0px', '打开助手不挤占正文宽度：' + JSON.stringify(overlay));
    assert.deepEqual(overlay.card, beforeOpen.card, '打开助手不改底层布局：' + JSON.stringify({ beforeOpen, overlay }));
    assert.ok(overlay.panel.left >= 0 && overlay.panel.top >= 0 && overlay.panel.right <= overlay.width && overlay.panel.bottom <= overlay.height, '窄窗助手浮窗不被裁出窗口：' + JSON.stringify(overlay));
    assert.ok(overlay.overflow <= 1 && beforeOpen.overflow <= 1, '窄窗打开助手没有横向溢出：' + JSON.stringify({ beforeOpen, overlay }));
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

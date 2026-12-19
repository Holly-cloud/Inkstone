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
    const dialog = page.getByRole('dialog', { name: '新建作品' });
    await dialog.getByRole('radio', { name: '计划写作 · 20 章' }).check();
    await page.waitForFunction(() => { const node = document.getElementById('dialog'); return node && !node.classList.contains('is-resizing') && node.dataset.creationLayout === 'wide'; });
    assert.equal(await dialog.locator('details, summary, [name="defaultGoal"], [name="callLimit"], [name="intro"], [data-call-hint], [data-mode-hint]').count(), 0);
    assert.ok(await dialog.locator('.create-ext').isVisible());
    assert.ok(await dialog.getByRole('textbox', { name: '全书写作指导' }).isVisible());
    await dialog.locator('[name="title"]').fill('潮门 · 二十章筹备');
    await dialog.locator('[name="genre"]').fill('悬疑');
    await dialog.locator('[name="premise"]').fill('选择的代价');
    await dialog.getByRole('button', { name: '新建作品', exact: true }).click();
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    await page.locator('#formal-preparation-card').waitFor();
    await checkCard(page, /尚未开始/u, /AI 已用 0 \/ 30 次 · 预计剩余：跑完两批再估算/u, '开始准备');
    const routeHint = page.locator('#formal-preparation-card [data-prep-route="prepare"]');
    await routeHint.waitFor();
    assert.match(await routeHint.innerText(), /本批模型：Pa 线路 · DeepSeek · deepseek-flash（大纲规划岗位，可在「模型设置」按岗位切换）/u, '启动前写明本批将走的线路');
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await page.locator('#toast').filter({ hasText: '已开始：准备第 1/9 批 · 故事主线' }).waitFor();
    await until(() => load().production.usedCalls >= 1, '20 章筹备没有开始');
    await page.locator('.prep-live').waitFor();
    assert.match(await page.locator('#formal-preparation-card').innerText(), /第 \d+\/9 批/u);
    assert.match(await page.locator('#formal-preparation-card').innerText(), /AI 已用 \d+ \/ 30 次/u);
    await page.screenshot({ path: join(shots, '20-running-1424x921.png') });
    await until(() => load().production.phase === 'ready', '20 章连续筹备没有跑到放行');
    await page.locator('#toast').filter({ hasText: '全部基础内容已准备完成' }).waitFor();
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
    await checkCard(page, /已完成/u, /^AI 已用 9 \/ 30 次$/u, '去写正文');
    await page.screenshot({ path: join(shots, '20-released-1424x921.png') });
    await page.locator('.page-rail-item[data-value="results"]').click();
    await page.locator('.prep-tab[data-value="outlines"]').click();
    assert.match(await page.locator('#formal-results-card').innerText(), /20\/20 章已有安排/u);
    await page.getByRole('button', { name: '去写正文', exact: true }).click();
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
    await page.getByRole('button', { name: '新建作品', exact: true }).click();

    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    await checkCard(page, /尚未开始/u, /AI 已用 0 \/ 90 次 · 预计剩余：跑完两批再估算/u, '开始准备');
    assert.match(await page.locator('#formal-preparation-card [data-prep-route="prepare"]').innerText(), /本批模型：Pa 线路 · DeepSeek · deepseek-flash/u);
    // 发送范围不再折叠：进页面就能读到，不用先点开。
    await page.locator('.prep-scope summary').click();
    await page.getByText(/不含正文、其他作品或密钥/u).waitFor();
    await page.locator('.prep-scope summary').click();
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
    const overview = page.getByRole('region', { name: '生成阶段' });
    await page.waitForTimeout(1600);
    assert.equal(load().production.phase, 'setup');
    assert.equal(load().production.usedCalls, 0);
    assert.equal(load().production.pendingPlan, null);
    assert.equal(await overview.count(), 0);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await page.locator('#toast').filter({ hasText: '已开始：准备第 1/19 批 · 故事主线' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
    await until(() => load().production.usedCalls >= 1, '点击启动后没有开始筹备');
    assert.equal(await page.locator('#dialog[open]').count(), 0, '连续筹备开始后不再逐批弹确认');
    await page.locator('.preparation-state').filter({ hasText: 'AI 正在生成' }).waitFor();
    assert.equal(await overview.getAttribute('data-state'), 'running');
    assert.equal(await page.getByRole('button', { name: '暂停生成', exact: true }).isEnabled(), true);
    assert.match(await overview.innerText(), /最近活动/u);
    assert.match(await page.locator('.prep-live').innerText(), /第 \d+\/19 批[\s\S]*AI 正在生成[\s\S]*本批已用[\s\S]*已完成 \d+\/19 批/u);
    await page.waitForFunction(() => /^[1-9]/u.test(document.querySelector('[data-prep-live] [data-prep-elapsed]')?.textContent ?? ''), null, { timeout: 5000 });
    assert.equal(await overview.locator('.batch-stage').count(), 6, '批次链覆盖六个阶段');
    assert.ok(await overview.locator('.batch-stage[data-state="running"], .batch-item[data-state="running"]').count() >= 1, '运行中的阶段或当前批高亮');
    const runningKind = await overview.locator('.batch-stage[data-state="running"]').first().getAttribute('data-kind');
    assert.equal(await overview.locator('details.batch-group[data-kind="' + runningKind + '"]').evaluate(el => el.open), true, '进行中的阶段默认打开');
    assert.equal(await overview.locator('.batch-panel:visible').count(), 1, '右侧只展示当前阶段的批次明细');
    assert.equal(await overview.locator('.batch-panel[data-kind="' + runningKind + '"]').isVisible(), true);
    const mid = load().production;
    assert.ok(mid.usedCalls >= 1 && mid.usedCalls < 19, '中途仍在批次里：' + mid.usedCalls);
    await overview.screenshot({ path: join(shots, '1-running-task.png') });
    await page.screenshot({ path: join(shots, '2-running-window.png') });

    await page.locator('.preparation-progress').filter({ hasText: '预计剩余：约' }).waitFor();
    await checkCard(page, /第 \d+\/19 批/u, /AI 已用 \d+ \/ 90 次 · 预计剩余：约/u, '暂停生成');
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
    await page.locator('#toast').filter({ hasText: '全部基础内容已准备完成' }).waitFor();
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
    await overview.getByText(/19 \/ 19 批全部完成/).waitFor();
    assert.match(await overview.innerText(), /19 \/ 19 批全部完成.*总耗时/su);
    const chain = await overview.innerText();
    for (const label of ['故事主线', '人物与世界设定', '事件与伏笔', '分卷', '按剧情分段', '每章写作安排']) assert.ok(chain.includes(label), '批次链缺少阶段：' + label);
    assert.equal(await overview.locator('details.batch-group[data-kind="outlines"]').evaluate(el => el.open), true, '完成态默认展示最后一个多批阶段');
    assert.match(chain, /每章写作安排[\s\S]*第 1–5 章[\s\S]*第 6–10 章/u, '展开后按批列出每章写作安排范围');
    assert.match(chain, /第 56–60 章/u);
    assert.equal(await overview.locator('.batch-stage[data-state="done"]').count(), 6, '完成后六阶段都打勾');
    assert.equal(await overview.locator('.batch-panel:visible').count(), 1, '完成后右侧仍只展示一个阶段的明细');
    await overview.locator('.batch-stage[data-value="segments"]').click();
    await page.waitForFunction(() => document.querySelector('#formal-preparation-card details.batch-group[data-kind="segments"]')?.open === true);
    const segmentPanel = overview.locator('.batch-panel[data-kind="segments"]');
    await segmentPanel.waitFor();
    assert.match(await segmentPanel.innerText(), /第 1–20 章[\s\S]*第 21–40 章[\s\S]*第 41–60 章/u, '切换阶段后右侧展示叙事段每批范围');
    assert.equal(await overview.locator('.batch-panel[data-kind="segments"]').isVisible(), true);
    await overview.locator('.batch-stage[data-value="outlines"]').click();
    await page.waitForFunction(() => document.querySelector('#formal-preparation-card details.batch-group[data-kind="outlines"]')?.open === true);
    await checkCard(page, /已完成/u, /^AI 已用 19 \/ 90 次$/u, '去写正文');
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
          return { cardW: Math.round(card.width), rightGap: Math.round(scroll.right - card.right) };
        });
        assert.ok(layout.cardW >= 860, '准备卡在宽屏有足够宽度：' + JSON.stringify(layout));
        assert.ok(layout.rightGap >= 60, '准备页居中留出边距：' + JSON.stringify(layout));
      }
      await page.screenshot({ path: join(shots, name + '.png') });
    }
    // 切组时主区顶部基线不动；侧栏是骨架，贴左缘并通到窗口底部。
    console.log('✓ 切组基线：' + JSON.stringify(tops));
    assert.equal(new Set(tops).size, 1, '切组时主区顶部基线不动：' + JSON.stringify(tops));
    // 中窄窗（880 宽）：生成阶段仍按手风琴只展开一个阶段，不横向溢出。
    await page.locator('.page-rail-item[data-value="prep"]').click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(880, 921));
    await page.waitForFunction(() => innerWidth === 880 && innerHeight === 921);
    const narrowPrep = await page.evaluate(() => {
      const main = document.querySelector('.main-scroll');
      const scroll = main.getBoundingClientRect();
      const card = document.querySelector('#formal-preparation-card').getBoundingClientRect();
      const stages = [...document.querySelectorAll('#formal-preparation-card details.batch-group')];
      return { overflow: main.scrollWidth - main.clientWidth, cardRight: Math.round(card.right), scrollRight: Math.round(scroll.right), stages: stages.length, open: stages.filter(d => d.open).length, openPanel: stages.filter(d => d.open && d.querySelector('.batch-panel')?.getBoundingClientRect().height > 0).length };
    });
    assert.equal(narrowPrep.stages, 6, '六个生成阶段都在：' + JSON.stringify(narrowPrep));
    assert.equal(narrowPrep.open, 1, '窄窗只展开一个阶段：' + JSON.stringify(narrowPrep));
    assert.equal(narrowPrep.openPanel, 1, '展开的阶段显示批次明细：' + JSON.stringify(narrowPrep));
    assert.ok(narrowPrep.overflow <= 1 && narrowPrep.cardRight <= narrowPrep.scrollRight, '中窄窗没有横向溢出：' + JSON.stringify(narrowPrep));
    await page.screenshot({ path: join(artifacts, 'formal-preparation-narrow-880.png') });
    await page.screenshot({ path: join(shots, '09b-group-prep-narrow.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.locator('.page-rail-item[data-value="results"]').click();
    const prepLayout = await page.evaluate(() => {
      const main = document.querySelector('.main-scroll');
      const rail = document.querySelector('.page-rail').getBoundingClientRect();
      const card = document.querySelector('.page-body > *').getBoundingClientRect();
      return { railW: Math.round(rail.width), cardW: Math.round(card.width), overflow: main.scrollWidth - main.clientWidth, right: Math.round(card.right), width: innerWidth };
    });
    assert.equal(prepLayout.railW, 224, '准备页左栏 224px：' + JSON.stringify(prepLayout));
    assert.ok(prepLayout.cardW >= 860 && prepLayout.right <= prepLayout.width + 1 && prepLayout.overflow <= 1, '准备页宽屏主区充足且不溢出：' + JSON.stringify(prepLayout));
    await page.locator('.page-rail-item[data-value="basics"]').click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(460, 740));
    await page.waitForFunction(() => innerWidth <= 470);
    assert.ok(await page.evaluate(() => document.querySelector('.main-scroll').scrollWidth - document.querySelector('.main-scroll').clientWidth <= 1), '准备页窄窗不横向溢出');
    await page.screenshot({ path: join(shots, '11-narrow.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424);
    await page.locator('.page-rail-item[data-value="results"]').click();
    await page.getByRole('button', { name: '去写正文', exact: true }).click();
    assert.equal(await page.locator('.writing-control [data-action=production-all]').isEnabled(), true);
    assert.equal(await page.locator('#formal-preparation-card').count(), 0);
    await page.screenshot({ path: join(shots, '4-released-writing.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(460, 740));
    await page.waitForFunction(() => innerWidth <= 470);
    assert.ok(await page.evaluate(() => document.querySelector('.main-scroll').scrollWidth - document.querySelector('.main-scroll').clientWidth <= 1), '正文窄窗不横向溢出');
    await page.screenshot({ path: join(shots, '16-writing-narrow.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await page.locator('.nav [data-value="models"]').click();
    await page.locator('.model-page').waitFor();
    assert.equal(await page.locator('.model-key-sheet').count(), 1, '模型设置页默认显示线路与密钥');
    assert.equal(await page.locator('.model-page .page-body > *').count(), 1);
    await page.screenshot({ path: join(shots, '12-models.png') });
    await page.locator('.page-rail-item[data-value="roles"]').click();
    await page.waitForFunction(() => document.querySelector('.page-rail-item[aria-current="true"]')?.dataset.value === 'roles');
    assert.equal(await page.locator('.model-role-sheet').count(), 1);
    assert.equal(await page.locator('.model-key-sheet').count(), 0);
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

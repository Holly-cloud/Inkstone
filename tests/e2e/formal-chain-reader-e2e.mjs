// 筹备连续链 · 筹备后台继续、切页阅读与产出局部刷新（由原 formal-chain-e2e.mjs 按主题拆分）
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture, openWorkbenchDrawer, openPrepCard, closeWorkbenchDrawer } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalRequest, validateReleasedPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { root, launch, stopApp } from './helpers/formal-chain.mjs';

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
    await page.locator('.wb').waitFor();
    assert.deepEqual(await page.locator('.wb-group-name').allInnerTexts(), ['本章怎么写', '作品与世界', '人物与关系', '伏笔与承接', '写作规则', '补充参考'], '写作台只列直接参与正文生成的六组资料');
    await openPrepCard(page);
    await page.locator('#formal-preparation-card [data-action="production-chain"]').click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '继续准备不再弹确认框');
    await until(() => load().production.usedCalls >= 2, '继续准备没有进入下一批');

    // 启动后切回正文区：不被策略拦下，任务入口保留进行中计数与面板。
    await closeWorkbenchDrawer(page);
    await page.locator('.nav [data-value="workbench"]').click();
    await page.waitForFunction(() => document.querySelector('.main-scroll')?.dataset.viewKey?.includes(':workbench:'));
    assert.equal(await page.locator('.task-trigger .task-count').innerText(), '1');
    await page.locator('.task-trigger').click();
    const runningTask = page.locator('.task-panel .task-view[data-task-state="running"]').filter({ hasText: '准备基础内容' }).first();
    await runningTask.waitFor();
    assert.match(await runningTask.innerText(), /第 \d+\/19 批[\s\S]*本批已用/u);
    await page.locator('.task-panel [data-action="close-task-panel"]').click();

    // 在正文页停留期间后台批次继续完成，且完成后不自动跳回筹备页。
    await until(() => load().production.pendingPlan?.world, '切页后批次没有继续完成');
    assert.ok((await page.locator('.main-scroll').getAttribute('data-view-key')).includes(':workbench:'), '批次结束不强制拉回准备抽屉');
    assert.equal(await page.locator('#formal-preparation-card').count(), 0);

    // 打开写作台生成结果抽屉：横向标签 + 运行中 AI 过程 + 已完成候选可读。
    await openWorkbenchDrawer(page, 'results');
    await page.locator('#formal-results-card .prep-tabs').waitFor();
    assert.equal(await page.locator('.prep-tab').count(), 6, '六个横向标签');
    assert.equal(await page.locator('.prep-tab[aria-selected="true"]').getAttribute('data-state'), 'running', '运行中默认选中当前批次');
    const livePanel = page.locator('#formal-results-card .prep-content');
    await livePanel.locator('.prep-live').waitFor();
    const liveText = await livePanel.innerText();
    assert.match(liveText, /AI 正在生成|检查内容|保存结果/u);
    assert.match(liveText, /检查内容|保存结果|本批已用/u);
    assert.match(liveText, /本批已用/u);

    await page.locator('.prep-tab[data-value="story"]').click();
    await page.locator('#formal-results-card .prep-content').getByText('当前工作内容').waitFor();
    assert.match(await page.locator('#formal-results-card .prep-content').innerText(), /核心主题|主要冲突/u);
    await page.locator('.prep-tab[data-value="world"]').click();
    await page.locator('#formal-results-card .prep-content').getByText('当前工作内容').waitFor();
    assert.match(await page.locator('#formal-results-card .prep-content').innerText(), /许灯/u);
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.prep-reader').getAttribute('data-selected'), 'world', '手动选中的标签不会随后台阶段推进跳走');

    // 关闭抽屉后从顶栏任务面板暂停：停在本批；任务面板「查看准备进度」回到准备抽屉接上现场。
    await closeWorkbenchDrawer(page);
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    await page.locator('.task-panel .task-view[data-task-state="running"] [data-action="task-pause"]').click();
    await until(() => load().production.preparation, '暂停后没有留下现场');
    assert.equal(load().production.preparation.state, 'paused');
    assert.ok((await page.locator('.main-scroll').getAttribute('data-view-key')).includes(':workbench:'), '暂停后仍留在写作台');
    const pausedTask = page.locator('.task-panel .task-view[data-task-state="paused"]').filter({ hasText: '准备基础内容' }).first();
    await pausedTask.locator('[data-action="task-jump"]').click();
    await page.locator('#formal-preparation-card').waitFor();
    assert.equal(await page.locator('.wb-secondary-drawer').count(), 1, '任务跳转打开准备抽屉');
    await page.locator('#formal-preparation-card .preparation-state').filter({ hasText: '已暂停' }).waitFor();
    await page.locator('#formal-preparation-card').getByRole('button', { name: '继续准备', exact: true }).first().waitFor();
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
    await openPrepCard(page);
    await page.locator('#formal-preparation-card .button.primary').click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '继续准备不再弹确认框');
    await openWorkbenchDrawer(page, 'results');
    await page.locator('#formal-results-card .prep-live-reader').waitFor();
    assert.equal(await page.locator('.prep-tab[aria-selected="true"]').getAttribute('data-value'), 'segments', '默认选中运行中的叙事段');
    const liveText = await page.locator('#formal-results-card .prep-live').innerText();
    assert.match(liveText, /AI 已用 \d+\/90 次/u, '运行过程显示 AI 已用次数');

    // 在当前结果抽屉内滚动并打标记；下一次阶段推进后标记还在、滚动与选中标签不变。
    await page.waitForFunction(() => { const el = document.querySelector('.wb-drawer-body'); return el.scrollHeight - el.clientHeight >= 40; });
    const before = await page.evaluate(() => {
      const el = document.querySelector('.wb-drawer-body');
      const top = Math.min(60, el.scrollHeight - el.clientHeight);
      el.scrollTop = top;
      el.__noFullRender = 'local';
      return { top: el.scrollTop, selected: document.querySelector('.prep-tab[aria-selected="true"]')?.dataset.value, stage: document.querySelector('.prep-live-stage')?.textContent };
    });
    assert.equal(before.selected, 'segments');
    // 阶段文字只停留几毫秒，轮询会漏过并跨过多个批次；用 MutationObserver 抓第一次变化。
    await page.evaluate((stage) => new Promise((resolve, reject) => {
      const el = document.querySelector('.wb-drawer-body');
      const timer = setTimeout(() => { observer.disconnect(); reject(new Error('阶段推进没有发生：' + stage)); }, 10000);
      const observer = new MutationObserver(() => {
        const node = el.querySelector('.prep-live-stage');
        if (node && node.textContent !== stage) { clearTimeout(timer); observer.disconnect(); resolve(node.textContent); }
      });
      observer.observe(el, { childList: true, subtree: true, characterData: true });
    }), before.stage);
    const after = await page.evaluate(() => {
      const el = document.querySelector('.wb-drawer-body');
      return { keep: el.__noFullRender, top: el.scrollTop, selected: document.querySelector('.prep-tab[aria-selected="true"]')?.dataset.value, live: Boolean(document.querySelector('#formal-results-card .prep-live-reader')), tables: document.querySelectorAll('#formal-results-card').length };
    });
    assert.equal(after.keep, 'local', '阶段推进不能整页重绘');
    assert.equal(after.top, before.top, '阶段推进保持抽屉滚动位置');
    assert.equal(after.selected, 'segments', '阶段推进保持选中的内容标签');
    assert.equal(after.live, true);
    assert.equal(after.tables, 1);
    assert.match(await page.locator('#formal-results-card .prep-live').innerText(), /AI 已用 \d+\/90 次/u);

    // 手动切到已完成的故事骨架：卡片局部替换，不整页重绘，焦点落到新标签。
    await page.evaluate(() => { document.querySelector('.wb-drawer-body').scrollTop = 0; });
    await page.locator('.prep-tab[data-value="story"]').click();
    await page.locator('#formal-results-card .prep-content').getByText('当前工作内容').waitFor();
    const switched = await page.evaluate(() => ({
      keep: document.querySelector('.wb-drawer-body').__noFullRender,
      selected: document.querySelector('.prep-tab[aria-selected="true"]')?.dataset.value,
      focus: document.activeElement?.id,
    }));
    assert.equal(switched.keep, 'local', '切换内容标签也不能整页重绘');
    assert.equal(switched.selected, 'story');
    assert.equal(switched.focus, 'prep-tab-story');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

// 筹备连续链 · 批次校验回灌、world 回包解析与叙事段精确续跑（由原 formal-chain-e2e.mjs 按主题拆分）
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture, openPrepCard, openWorkbenchDrawer, closeWorkbenchDrawer } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalRequest, validateReleasedPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { root, shots, launch, stopApp, checkCard } from './helpers/formal-chain.mjs';

for (const twice of [false, true]) test('批次校验' + (twice ? '三次失败后停止' : '回灌后自动应用'), { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-repair-');
  let app;
  try {
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate((_, mode) => { process.env.ZHIJIAN_FORMAL_STUB = mode; }, twice ? '' : '429-validation');
    await page.click('.home [data-action="new-project"]');
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', twice ? '潮门 · 伏笔回灌' : '潮门 · 校验回灌');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '新建作品', exact: true }).click();
    await openPrepCard(page);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await until(() => { const p = load()?.production; return (p?.preparation && p.preparation.state !== 'running') || p?.phase === 'ready'; }, '未到达校验停止或自动应用现场');
    const state = load().production;
    assert.equal(Object.hasOwn(state, 'callLimit'), false, '新计划不再设置本地调用上限');
    if (twice) {
      await page.locator('#toast').filter({ hasText: '准备停在第 3/19 批' }).waitFor();
      assert.equal(state.phase, 'plan');
      assert.equal(state.usedCalls, 5);
      assert.equal(state.preparation.index, 3);
      const reason = '第 3/19 批「事件与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）。已自动重试 2 次仍未通过，本批候选未保存。 此前已保存的工作内容和已应用的写作计划不变。 可以点「重试本批」重新生成这一批。';
      assert.equal(state.preparation.reason, reason);
      const overview = page.getByRole('region', { name: '生成阶段' });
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
      await closeWorkbenchDrawer(page);
      await page.locator('.task-trigger').click();
      await page.locator('.task-panel').waitFor();
      const failedPrep = page.locator('.task-panel .task-view[data-task-state="failed"]').filter({ hasText: '准备基础内容' }).first();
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
      console.log('校验回灌断言通过：events.day 进入下一请求，usedCalls=20，phase=ready');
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
    await openPrepCard(page);
    const retry = async () => {
      await page.locator('#formal-preparation-card .prep-footer [data-action="production-run"]').click();
      assert.equal(await page.locator('#dialog[open]').count(), 0, '重试本批/准备下一批不再弹确认框');
    };
    await retry();
    await until(() => { const s = load().production; return (s.preparation && s.preparation.state !== 'running') || Boolean(s.pendingPlan?.world); }, 'world 未到达停止或保存现场');
    const overview = page.getByRole('region', { name: '生成阶段' });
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
      await openPrepCard(view.page);
      const previousPrep = JSON.stringify(view.load().production.preparation ?? null);
      await view.page.locator('#formal-preparation-card [data-action=production-chain]').click();
      await view.until(() => {
        const state = view.load().production;
        return state.phase === 'ready' || (state.preparation && state.preparation.state !== 'running' && JSON.stringify(state.preparation) !== previousPrep);
      }, '没有到达停止或自动应用现场');
    };
    let saved;
    if (twice) {
      await run('scoped-repair-twice');
      const stopped = view.load().production;
      assert.equal(stopped.usedCalls, 8, '前四批加第 1 段一次、第 2 段三次');
      assert.equal(stopped.preparation.index, 6);
      assert.equal(stopped.preparation.total, 19);
      assert.equal(stopped.preparation.start, 20);
      assert.match(stopped.preparation.reason, /第 6\/19 批「按剧情分段 · 第 21–40 章」：模型返回的格式不符合本批要求/u);
      assert.match(stopped.preparation.diagnostic.parseError.reason, /第 2 段「追查代价」的中点落点不在本段章节内/u);
      assert.equal(stopped.pendingPlan.segments, undefined);
      assert.equal(stopped.pendingPlan.segmentDraft.length, 1);
      [saved] = stopped.pendingPlan.segmentDraft;
      await checkCard(view.page, /等待重试/u, /^AI 已用 8 次 · 本批未保存$/u, '重试本批', /第 6\/19 批「按剧情分段 · 第 21–40 章」：模型返回的格式不符合本批要求/u);
      const bar = view.page.locator('.formal-overview-row');
      assert.match(await bar.innerText(), /第 6\/19 批.*本批未完成/u);
      assert.doesNotMatch(await bar.innerText(), /已完成/u);
      const failedGroup = view.page.locator('.formal-overview details.batch-group[data-kind="segments"]');
      assert.equal(await failedGroup.evaluate(el => el.open), true, '失败阶段默认打开');
      const failedPanel = view.page.locator('.formal-overview .batch-panel[data-kind="segments"]');
      assert.equal(await failedPanel.isVisible(), true, '失败阶段右侧明细默认展示');
      const failedBatch = failedPanel.locator('.batch-item[data-state="failed"]');
      await failedBatch.getByText('第 21–40 章', { exact: true }).waitFor();
      assert.match(await failedBatch.innerText(), /模型返回的格式不符合本批要求/u, '失败的批写明作者可读原因');
      assert.equal(await failedBatch.locator('[data-action="production-run"]').isVisible(), true, '失败批接回现有重试入口');
      assert.match(await view.page.locator('.formal-plan-summary').innerText(), /^尚未应用/u);
      assert.equal(stopped.pendingPlan.outlines, undefined);
      await openWorkbenchDrawer(view.page, 'results');
      assert.match(await view.page.locator('#formal-results-card').innerText(), /已保存工作内容/u, '生成结果现状在结果抽屉里可见');
      await openWorkbenchDrawer(view.page, 'prep');
      const scope = view.page.locator('#formal-preparation-card .prep-scope');
      assert.match(await scope.locator('summary').innerText(), /AI 将使用哪些内容/u, '发送范围收在折叠块里');
      await scope.locator('summary').click();
      assert.match(await scope.innerText(), /不含正文、其他作品或密钥/u, '点开后能看到完整发送范围');
      assert.equal(await view.page.locator(".page-shell .chapter-directory").count(), 0);
      const failedScreen = await view.page.locator('.wb-secondary-drawer').evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const body = node.querySelector('.wb-drawer-body');
        return { left: Math.round(rect.left), right: Math.round(rect.right), width: innerWidth, overflow: body.scrollWidth - body.clientWidth };
      });
      assert.ok(failedScreen.left >= 0 && failedScreen.right <= failedScreen.width + 1 && failedScreen.overflow <= 1, '失败态准备抽屉完整可见：' + JSON.stringify(failedScreen));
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
    const overview = view.page.getByRole('region', { name:'生成阶段' });
    const shown = await overview.innerText();
    assert.doesNotMatch(shown, /失败回看|批次失败|模型返回的格式不符合本批要求|模型返回的内容不符合本次写作或计划约束|missing-reference/u, '已修复批次的旧失败与错误 ID 不挂到完成页');
    assert.ok(!shown.includes('missing-reference'), '错误 ID 只进入模型回灌');
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

// 筹备连续链 · 暂停、调用上限与批次失败停止现场（由原 formal-chain-e2e.mjs 按主题拆分）
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalRequest, validateReleasedPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { root, shots, artifacts, launch, stopApp, checkCard } from './helpers/formal-chain.mjs';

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
    assert.equal(await page.getByRole('region', { name: '生成阶段' }).count(), 0);
    await page.click('[data-action="production-chain"]');
    await page.locator('#dialog').getByRole('button', { name: '继续准备', exact: true }).click();
    await until(() => load().production.usedCalls === 3 && load().production.attempt, '第 3 批没有进入等模型状态');
    await page.locator('[data-action="production-pause"]').click();
    await until(() => load().production.preparation, '暂停后没有留下现场');
    await page.locator('#toast').filter({ hasText: '已暂停准备：停在第 3/19 批。' }).waitFor();

    const paused = load().production;
    assert.equal(paused.phase, 'plan', '暂停不应用计划');
    assert.equal(paused.preparation.state, 'paused');
    assert.equal(paused.preparation.index, 3);
    assert.equal(paused.attempt, undefined, '停下后不留半截额度占位');
    assert.ok(paused.pendingPlan.story && paused.pendingPlan.world, '已完成的两批照旧保留');
    assert.equal(paused.pendingPlan.timeline, undefined, '被打断的这批没有写进候选');
    await checkCard(page, /已暂停/u, /AI 已用 3 \/ 90 次 · 预计剩余：跑完两批再估算/u, '继续准备');
    const overview = page.getByRole('region', { name: '生成阶段' });
    assert.equal(await overview.getAttribute('data-state'), 'paused');
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    const pausedPrep = page.locator('.task-panel .task-view[data-task-state="paused"]').filter({ hasText: '准备基础内容' }).first();
    await pausedPrep.waitFor();
    assert.match(await pausedPrep.innerText(), /已按你的操作停止/u);
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    await page.locator('#formal-preparation-card').getByRole('button', { name: '继续准备', exact: true }).first().click();
    await page.getByRole('heading', { name: '继续准备' }).waitFor();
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
    await dialog.getByRole('button', { name: '继续准备', exact: true }).click();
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
    await card.locator('.preparation-state').filter({ hasText: '未能完成' }).waitFor();
    const text = await card.innerText();
    assert.match(text, /AI 生成次数已用完，不能继续生成/u);
    assert.match(text, /还不能继续.*目标章数与一章一纲不匹配/su);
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
    assert.match(offer, /本批模型：Pa 线路 · DeepSeek · deepseek-flash（大纲规划岗位；可在「模型设置」切换）/u, '继续准备确认框写明本批线路');
    await dialog.getByRole('button', { name: '继续准备', exact: true }).click();
    await until(() => load().production.preparation, '失败后没有留下现场');
    await page.locator('#toast').filter({ hasText: '准备停在第 3/19 批' }).waitFor();

    const stopped = load().production;
    assert.equal(stopped.phase, 'plan', '失败不应用计划');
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
    await checkCard(page, /等待重试/u, /^AI 已用 3 \/ 90 次 · 本批未保存$/u, '重试本批', /等待模型返回时，本机超时/u);
    const overview = page.getByRole('region', { name: '生成阶段' });
    await page.locator('.page-rail-item[data-value="results"]').click();
    const panel = page.locator('#formal-results-card .prep-content');
    await panel.getByText('等待模型返回时，本机超时').waitFor();
    assert.match(await panel.innerText(), /这一批还没有保存内容/u);
    assert.equal(await panel.locator('[data-action="production-run"]').count(), 1, '失败标签保留重试入口');
    for (const kind of ['story', 'world']) {
      await page.locator('.prep-tab[data-value="' + kind + '"]').click();
      await panel.getByText('当前工作内容').waitFor();
      assert.match(await panel.innerText(), kind === 'story' ? /核心主题/u : /许灯/u);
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
    await dialog.getByRole('button', { name: '继续准备', exact: true }).click();
    await until(() => load().production.phase === 'ready', '续跑没有跑到自动应用');
    const resumed = load();
    await overview.getByText(/19 \/ 19 批全部完成/u).waitFor();
    // 历史记录平铺：不用点开就能读到；批次链没有折叠层。
    assert.doesNotMatch(await overview.innerText(), /已处理的历史记录|失败回看|等待模型返回时，本机超时/u, '重试成功并应用后旧失败不再挂到页面');
    assert.equal(await page.locator('#formal-preparation-card .preparation-blocker').count(), 0, '应用后不残留阻塞项');
    assert.equal(await overview.locator('details.batch-group').count(), 6, '生成阶段使用六个折叠块');
    assert.equal(await overview.locator('.batch-panel').count(), 6, '六个阶段明细都在 DOM');
    assert.equal(await overview.locator('.batch-panel:visible').count(), 1, '默认只展开当前阶段的明细');
    assert.doesNotMatch(await overview.innerText(), /失败回看|批次失败|重试本批/u);
    assert.equal(resumed.production.usedCalls, 20, '失败那次不重跑，剩下 15 批续上');
    assert.equal(resumed.production.pendingPlan, null);
    assert.equal(resumed.production.preparation, undefined, '应用后清掉停止现场');
    assert.deepEqual(validateReleasedPlan(resumed, resumed.production.plan), []);
    assert.equal(resumed.chapters.filter(chapter => chapter.writingBrief).length, 60);
    console.log('✓ 失败停在第 3 批（本机超时），已完成 2 批保留；恢复后续跑剩余 17 批到自动应用，共 20 次调用');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

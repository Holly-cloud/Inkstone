// 筹备连续链 · 响应格式异常（invalid-response）自动重试与诊断（由原 formal-chain-e2e.mjs 按主题拆分）
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture, openPrepCard } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, formalInput, formalTask, nextFormalRequest, validateReleasedPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { root, launch, stopApp } from './helpers/formal-chain.mjs';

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
    await openPrepCard(page);
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'invalid-response'; });
    await page.locator('#formal-preparation-card .prep-footer [data-action="production-run"]').click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '准备下一批不再弹确认框');
    await until(() => { const s = load().production; return s.preparation && s.preparation.state !== 'running'; }, '未留下失败现场');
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
    assert.equal(await page.locator('#dialog[open]').count(), 0, '重试本批不再弹确认框');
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
    await openPrepCard(page);
    await page.locator('#formal-preparation-card [data-action="production-chain"]').click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '继续准备不再弹确认框');
    await until(() => { const s = load().production; return s.preparation && s.preparation.state !== 'running'; }, '未到达停止现场');
    const stopped = load().production;
    assert.equal(stopped.usedCalls, 5, '预置 2 次加本批 3 次：响应异常重试与格式修正共享 2 次自动重试');
    assert.equal(stopped.preparation.state, 'failed');
    assert.equal(stopped.preparation.failureCode, 'structure');
    assert.match(stopped.preparation.reason, /第 3\/19 批「事件与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）/u);
    assert.match(stopped.preparation.reason, /已自动重试 2 次仍未通过/u);
    assert.match(stopped.preparation.diagnostic.parseError.reason, /日序必须是正整数/u);
    assert.equal(stopped.pendingPlan.timeline, undefined);
    const traces = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value.filter((row) => row.task === 'formal-prepare');
    assert.equal(traces.length, 3, '三次调用都进入追踪');
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

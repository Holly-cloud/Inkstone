// 筹备连续链 · 主线路不合规时的基础岗位回退与失败诊断（由原 formal-chain-e2e.mjs 按主题拆分）
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { diagnosticText } from '../../src/model-access/failures.js';
import { fallbackFailedNotice, fallbackSuccessNotice } from '../../src/model-access/compliance-retry.js';
import { root, shots, launch, stopApp } from './helpers/formal-chain.mjs';
import { openPrepCard, closeWorkbenchDrawer } from '../fixtures/desktop-work.mjs';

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
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '潮门 · 基础回退');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '新建作品', exact: true }).click();
    await openPrepCard(page);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    await until(() => load().production.phase === 'ready', '基础岗位重试后没有跑到自动应用');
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
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '潮门 · 回退失败');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.getByRole('button', { name: '新建作品', exact: true }).click();
    await openPrepCard(page);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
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
    assert.match(diagnostic, /原模型尝试：BL 线路 · GPT · gpt-6\.3-astra.*错误码 syntax/u);
    assert.match(diagnostic, /基础岗位尝试：Pa 线路 · DeepSeek · deepseek-flash.*错误码 structure/u);
    const card = page.locator('#formal-preparation-card');
    await card.getByText('错误码：syntax', { exact: true }).waitFor();
    await card.locator('.failure-attempts').waitFor();
    const attemptsText = await card.locator('.failure-attempts').innerText();
    assert.match(attemptsText, /主岗位[\s\S]*BL 线路 · GPT · gpt-6\.3-astra[\s\S]*→ syntax[\s\S]*基础岗位[\s\S]*Pa 线路 · DeepSeek · deepseek-flash[\s\S]*→ structure/u);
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
    assert.match(detail, /原模型尝试：BL 线路 · GPT · gpt-6\.3-astra/u);
    assert.match(detail, /基础岗位尝试：Pa 线路 · DeepSeek · deepseek-flash/u);
    await closeWorkbenchDrawer(page);
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    const failedTask = page.locator('.task-panel .task-view[data-task-state="failed"]').filter({ hasText: '准备基础内容' }).first();
    await failedTask.waitFor();
    const taskText = await failedTask.innerText();
    assert.match(taskText, /基础岗位/u);
    assert.match(taskText, /BL 线路 · GPT · gpt-6\.3-astra[\s\S]*Pa 线路 · DeepSeek · deepseek-flash/u);
    assert.match(taskText, /AI刚才流口水了，正在让deepseek接手。/u);
    const rows = (await page.evaluate(() => window.zhijianDesktop.modelTraces())).value
      .filter((row) => row.task === 'formal-prepare').reverse();
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => row.line), ['bl', 'deepseek']);
  } catch (error) { console.error(error.message); throw error; }
  finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

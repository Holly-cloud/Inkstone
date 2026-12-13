import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, formalInput, formalTask, validateReleasedPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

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

async function launch(dir) {
  const profile = join(dir, 'Inkstone');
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

test('60 章新建后一口气跑完，自动放行进入可写正文', { timeout: 180000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-');
  let app;
  try {
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    // 每批 1.5 秒：进度看得见，截图抓得到「第 n/17 批 · 正在等模型返回」。
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });

    await page.click('.home [data-action="new-project"]');
    await page.selectOption('[name="mode"]', 'formal60');
    await page.fill('[name="title"]', '潮门 · 连续筹备');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.check('[name="formalConsent"]');
    await page.getByRole('button', { name: '创建作品', exact: true }).click();

    // 建完就自己开始：没有点「准备下一批」，第一颗调用已经发出，也没有逐批确认弹窗。
    await until(() => (load()?.production?.usedCalls ?? 0) >= 1, '新建后没有自动开始筹备');
    assert.equal(await page.locator('#dialog[open]').count(), 0, '连续筹备开始后不再逐批弹确认');
    const task = page.locator('#assistant-task');
    await task.waitFor();
    assert.equal(await task.getAttribute('data-task-state'), 'running');
    assert.match(await task.innerText(), /全书基础筹备/u);
    assert.equal(await task.locator('[data-action="cancel-ai"]').count(), 1, '运行中能停下');
    await page.waitForFunction(() => /第 \d+\/17 批 · /u.test(document.querySelector('#assistant-task')?.innerText ?? ''), null, { timeout: 30000 });
    const progress = await task.innerText();
    assert.match(progress, /正在等模型返回/u, '说清在等什么');
    assert.match(progress, /最近活动/u);
    const mid = load().production;
    assert.ok(mid.usedCalls >= 1 && mid.usedCalls < 17, '中途仍在批次里：' + mid.usedCalls);
    await task.screenshot({ path: join(shots, '1-running-task.png') });
    await page.screenshot({ path: join(shots, '2-running-window.png') });

    const overview = page.getByRole('region', { name: '正式档筹备进度' });
    await overview.getByText(/预计剩余：约/).waitFor();
    assert.match(await overview.innerText(), /第 \d+\/17 批.*调用 \d+\/45.*最近活动/su);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(460, 480);
      win.setContentSize(460, 740);
    });
    await page.waitForFunction(() => innerWidth <= 470);
    const scrolled = await page.evaluate(() => {
      const main = document.querySelector('.main-scroll');
      main.scrollTop = 260;
      const bar = document.querySelector('.formal-overview').getBoundingClientRect();
      return { scroll: main.scrollTop, bar: bar.top, main: main.getBoundingClientRect().top, right: bar.right, width: innerWidth };
    });
    assert.ok(scrolled.scroll > 100 && Math.abs(scrolled.bar - scrolled.main) < 2 && scrolled.right <= scrolled.width, JSON.stringify(scrolled));
    await page.screenshot({ path: join(artifacts, 'formal-preparation-running.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 820));

    // 不停手，直到全部批次跑完并自动放行。
    await until(() => load().production.phase === 'ready', '连续筹备没有跑到放行');
    await page.getByRole('region', { name: '正文生产进度', exact: true }).waitFor();
    const book = load();
    const state = book.production;
    assert.equal(state.callLimit, 45);
    assert.equal(state.usedCalls, 17, '60 章共 17 批，每批一次调用');
    assert.equal(state.pendingPlan, null, '放行后候选清空');
    assert.equal(state.planVersion, 1);
    assert.equal(state.plan.status, 'confirmed');
    assert.ok(state.plan.story && state.plan.world && state.plan.timeline && state.plan.volumes && state.plan.segments && state.plan.outlines, '六层计划齐全');
    assert.equal(state.plan.outlines.length, 60);
    assert.equal(state.plan.segments.length, 3);
    assert.deepEqual(validateReleasedPlan(book, state.plan), [], '已发布计划通过结构校验');
    assert.ok(book.chapters.every(chapter => chapter.writingBrief && !chapter.body && chapter.planVersion === 1), '每章可写、正文仍空');
    // 放行后 AI 控制区换成正文生产卡：这就是「各章正文可生成」的入口。
    await page.getByRole('heading', { name: '正式正文 · 计划版本 1', exact: true }).waitFor();
    assert.equal(await page.locator('.workflow-card [data-action="production-all"]').isEnabled(), true, '放行后可以直接生成正文');
    await overview.getByText(/已完成/).waitFor();
    assert.match(await overview.innerText(), /第 17\/17 批.*调用 17\/45.*总耗时.*无失败记录/su);
    await page.screenshot({ path: join(artifacts, 'formal-preparation-complete.png') });
    await page.screenshot({ path: join(shots, '3-released-window.png') });
    await page.getByRole('region', { name: '正文生产进度', exact: true }).screenshot({ path: join(shots, '4-released-writing.png') });
    console.log('✓ 60 章 17 批连续跑完：调用 ' + state.usedCalls + '/' + state.callLimit + '，phase=' + state.phase + '，pendingPlan=' + state.pendingPlan);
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
    await page.locator('#dialog').getByRole('button', { name: '开始连续筹备', exact: true }).click();
    await until(() => load().production.usedCalls === 3 && load().production.attempt, '第 3 批没有进入等模型状态');
    await page.locator('[data-action="production-pause"]').click();
    await until(() => load().production.preparation, '暂停后没有留下现场');

    const paused = load().production;
    assert.equal(paused.phase, 'plan', '暂停不放行');
    assert.equal(paused.preparation.state, 'paused');
    assert.equal(paused.preparation.index, 3);
    assert.equal(paused.attempt, undefined, '停下后不留半截额度占位');
    assert.ok(paused.pendingPlan.story && paused.pendingPlan.world, '已完成的两批照旧保留');
    assert.equal(paused.pendingPlan.timeline, undefined, '被打断的这批没有写进候选');
    const card = page.locator('.workflow-card');
    await card.getByText('停在第 3/17 批 · 时间线与伏笔', { exact: false }).waitFor();
    const text = await card.innerText();
    assert.match(text, /原因：已暂停，保留已保存批次/u);
    assert.match(text, /可以继续/u);
    const overview = page.getByRole('region', { name: '正式档筹备进度' });
    await overview.getByRole('status').filter({ hasText: '已暂停' }).waitFor();
    await overview.getByText('查看停止原因').click();
    assert.match(await overview.innerText(), /保留已保存批次/u);
    await overview.getByRole('button', { name: '继续筹备' }).click();
    await page.getByRole('heading', { name: '连续完成全部基础筹备？' }).waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await card.screenshot({ path: join(shots, '8-paused-card.png') });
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
    await dialog.getByRole('button', { name: '开始连续筹备', exact: true }).click();
    await until(() => load().production.preparation, '触顶后没有留下现场');

    const stopped = load().production;
    assert.equal(stopped.phase, 'plan');
    assert.equal(stopped.usedCalls, 3, '只用了剩下的 1 次，没有越过上限');
    assert.ok(stopped.pendingPlan.timeline, '在额度内的那一批照旧保存');
    assert.equal(stopped.pendingPlan.volumes, undefined, '触顶后不再发请求');
    assert.equal(stopped.preparation.state, 'blocked');
    assert.equal(stopped.preparation.index, 4);
    assert.equal(stopped.preparation.kind, 'volumes');
    assert.match(stopped.preparation.reason, /已达调用上限 3 次/u);
    const card = page.locator('.workflow-card');
    await card.getByText('停在第 4/17 批 · 分卷', { exact: false }).waitFor();
    const text = await card.innerText();
    assert.match(text, /调用上限已用尽，不能继续/u);
    assert.match(text, /已达调用上限，尚有未完成批次/u);
    assert.equal(await card.locator('[data-action="production-chain"]').count(), 0, '额度用尽时不再给连续入口');
    await card.screenshot({ path: join(shots, '7-limit-card.png') });
    console.log('✓ 调用上限 3 次：第 3 批后用尽额度即停，第 4 批（分卷）没有请求');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

test('某批失败立刻停下：已完成批次保留，界面写明批次与原因，可续跑', { timeout: 120000 }, async () => {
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
    await page.getByRole('heading', { name: '正式档准备度' }).waitFor();

    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = '429'; });
    await page.click('[data-action="production-chain"]');
    const dialog = page.locator('#dialog');
    const offer = await dialog.innerText();
    assert.match(offer, /剩余批次：15 批/u);
    assert.match(offer, /全作 45 次，已用 2 次/u);
    await dialog.getByRole('button', { name: '开始连续筹备', exact: true }).click();
    await until(() => load().production.preparation, '失败后没有留下现场');

    const stopped = load().production;
    assert.equal(stopped.phase, 'plan', '失败不放行');
    assert.equal(stopped.usedCalls, 3, '第 3 批占了额度但没有收进来');
    assert.ok(stopped.pendingPlan.story && stopped.pendingPlan.world, '已完成的两批候选保留');
    assert.equal(stopped.pendingPlan.timeline, undefined, '失败批次没有写入候选');
    assert.equal(stopped.attempt, undefined, '现场不留半截额度占位');
    assert.equal(stopped.preparation.state, 'failed');
    assert.equal(stopped.preparation.index, 3);
    assert.equal(stopped.preparation.total, 17);
    assert.equal(stopped.preparation.kind, 'timeline');
    assert.match(stopped.preparation.reason, /限流或额度不足/u);

    const card = page.locator('.workflow-card');
    await card.getByText('停在第 3/17 批 · 时间线与伏笔', { exact: false }).waitFor();
    const text = await card.innerText();
    assert.match(text, /原因：.*限流或额度不足/u);
    assert.match(text, /已完成 2 批候选已保存/u);
    assert.match(text, /可以继续/u);
    assert.equal(await card.locator('[data-action="production-chain"]').count(), 1, '保留继续入口');
    assert.equal(await card.locator('[data-action="production-release"]').isDisabled(), true, '失败时不能手动放行');
    const overview = page.getByRole('region', { name: '正式档筹备进度' });
    await overview.getByText(/批次失败/).waitFor();
    await overview.getByText(/失败回看|查看停止原因/).click();
    assert.match(await overview.innerText(), /原因：.*限流或额度不足/u);
    await overview.getByRole('button', { name: '查看详情' }).click();
    assert.equal(await card.evaluate(el => document.activeElement === el), true);
    await page.screenshot({ path: join(artifacts, 'formal-preparation-failed.png') });
    await page.screenshot({ path: join(shots, '5-failed-window.png') });
    await card.screenshot({ path: join(shots, '6-failed-card.png') });

    // 恢复线路后从进度条重试第 3 批，再用原入口跑完剩余批次。
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = ''; });
    await overview.getByRole('button', { name: '重试本批' }).click();
    await dialog.getByRole('button', { name: '确认执行', exact: true }).click();
    await until(() => load().production.pendingPlan?.timeline, '进度条没有重试本批');
    await page.click('[data-action="production-chain"]');
    await dialog.getByRole('button', { name: '开始连续筹备', exact: true }).click();
    await until(() => load().production.phase === 'ready', '续跑没有跑到放行');
    const resumed = load();
    await overview.getByText(/失败回看 · 1 批/).click();
    assert.match(await overview.innerText(), /第 3.*限流或额度不足/su);
    assert.equal(resumed.production.usedCalls, 18, '失败那次不重跑，剩下 15 批续上');
    assert.equal(resumed.production.pendingPlan, null);
    assert.equal(resumed.production.preparation, undefined, '放行后清掉停止现场');
    assert.deepEqual(validateReleasedPlan(resumed, resumed.production.plan), []);
    assert.equal(resumed.chapters.filter(chapter => chapter.writingBrief).length, 60);
    console.log('✓ 失败停在第 3 批（限流），已完成 2 批保留；恢复后续跑到放行，共 18 次调用');
  } catch (error) { console.error(error.message); throw error; }
  finally { try { await stopApp(app); } finally { cleanup(); } }
});

for (const twice of [false, true]) test('批次校验' + (twice ? '两次失败后停止' : '回灌后放行'), { timeout: 120000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'formal-chain-repair-');
  let app;
  try {
    const view = await launch(dir);
    ({ app } = view);
    const { page, load, until } = view;
    await app.evaluate((_, mode) => { process.env.ZHIJIAN_FORMAL_STUB = mode; }, twice ? '429-validation-twice' : '429-validation');
    await page.click('.home [data-action="new-project"]');
    await page.selectOption('[name="mode"]', 'formal60');
    await page.fill('[name="title"]', '潮门 · 校验回灌');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '选择的代价');
    await page.check('[name="formalConsent"]');
    await page.getByRole('button', { name: '创建作品', exact: true }).click();
    await until(() => { const p = load()?.production; return p?.preparation || p?.phase === 'ready'; }, '未到达校验停止或放行现场');
    const state = load().production;
    assert.equal(state.callLimit, 45);
    if (twice) {
      assert.equal(state.phase, 'plan');
      assert.equal(state.usedCalls, 4);
      assert.equal(state.preparation.index, 3);
      assert.match(state.preparation.reason, /第 2 次尝试.*events.day/u);
      assert.equal(state.pendingPlan.timeline, undefined);
      console.log('校验失败停下：第 3 批，第 2 次尝试，usedCalls=4，phase=plan');
    } else {
      // 桩只有读到请求中的 events.day 校验错误才返回合格时间线。
      assert.equal(state.phase, 'ready');
      assert.equal(state.usedCalls, 18);
      assert.equal(state.plan.timeline.events[0].day, 1);
      assert.equal(state.plan.outlines.length, 60);
      assert.notEqual(state.plan.status, 'draft');
      console.log('校验回灌断言通过：events.day 进入下一请求，usedCalls=18/45，phase=ready');
    }
  } finally { try { if (app) await stopApp(app); } finally { cleanup(); } }
});

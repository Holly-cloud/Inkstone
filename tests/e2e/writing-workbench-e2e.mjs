// 写作台（方案 A 双区工作台）E2E：双区读写、准备保存与下一章读取、次级抽屉、迁书归档、批阅入口、章节切换与响应式。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture, openHomeProject } from '../fixtures/desktop-work.mjs';
import { launchDesktop, readSnapshot, stopApp } from './helpers/desktop-session.mjs';
import { formationTestBook } from '../helpers/workbench-fixture.mjs';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, applyPreparation } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'writing-workbench-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
const shots = path.join(root, 'tests', 'artifacts', 'writing-workbench');
fs.mkdirSync(shots, { recursive: true });
const consoleErrors = [];
const FORBIDDEN = /土壤|农作物|生长|修剪|待审稿|通过审阅|退回重写|微调待审稿|收口本批/u;

async function buildFormalBook() {
  const book = formalProject({ title: '写作台·规划书', genre: '悬疑', intro: '', guide: '', premise: '林晚回到雾港查清父亲失踪的真相' }, 'formal20');
  const p = book.production;
  p.pendingPlan = { id: 'cand', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
  for (let batch; (batch = nextFormalBatch(book));) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  applyPreparation(book);
  // 测试桩里的占位句会触发占位稿保护；换成具体文本后走真实的保存校验。
  book.production.plan.story.conflict = '林岚必须查清父亲失踪真相，并承担公开旧案的代价。';
  for (const entry of book.production.plan.world.entries) if (entry.id === 'lead') entry.description = '夜班抄写员林晚，习惯从旧账本里寻找线索。';
  for (const outline of book.production.plan.outlines) outline.writingBrief = outline.writingBrief.replace('许灯', '林晚').replace('潮门港', '雾港');
  const first = book.chapters[0];
  first.body = '雾从海面漫上来，她翻开旧账本。';
  first.state = '已完成';
  first.version = 1;
  return book;
}
const formal = await buildFormalBook();
const archived = formationTestBook({ migration: true }).book; archived.title = '写作台·迁书归档'; archived.id = 'wb-archived';
const active = formationTestBook({ migration: true }).book; active.title = '写作台·迁书进行中'; active.id = 'wb-active';
active.migration.source = null; active.migration.profile = null; active.migration.confirmedMapping = null; active.migration.analysis = null;
seedDesktopFixture(profile, [formal, archived, active]);

const loadBook = (_page, title) => readSnapshot(profile).projects.find((book) => book.title === title);
const goHome = async (page) => { await page.locator('.topbar .brand').click(); await page.waitForSelector('.home'); };
const settle = (page) => page.waitForFunction(() => { const node = document.querySelector('[data-saved]'); return Boolean(node && node.textContent.includes('已保存到本地') && !node.textContent.includes('正在保存')); });
const overflowAt = (page) => page.evaluate(() => ({
  doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  main: (document.querySelector('#main')?.scrollWidth ?? 0) - (document.querySelector('#main')?.clientWidth ?? 0),
}));

const { app, page } = await launchDesktop({ root, profile, mode: 'trial', fallback, timeout: 90000, consoleErrors });
page.setDefaultTimeout(15000);
try {
  await page.waitForSelector('.home', { timeout: 30000 });
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
  await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);

  // ── 自由作品：双区工作台、草稿保留、切换章节、批阅入口、章节操作与次级抽屉 ──
  console.log('STEP free open');
  await openHomeProject(page, '雾港来信');
  await page.locator('.wb').waitFor();
  assert.deepEqual(await page.locator('.nav [data-value]').evaluateAll((nodes) => nodes.map((n) => n.dataset.value)), ['workbench', 'models']);
  assert.match(await page.locator('.wb-prep-title').innerText(), /第 1 章的写作准备/u);
  assert.match(await page.locator('.wb-body-title').innerText(), /第 1 章 · 雾抵达之前/u);
  assert.match(await page.locator('.wb-body-actions .wb-review').innerText(), /我要修改/u);
  assert.doesNotMatch(await page.locator('body').innerText(), FORBIDDEN);

  await page.locator('[data-wb-form] [name="beat"]').fill('她回到雾港，在旧码头找到父亲留下的潮汐表。');
  assert.match(await page.locator('[data-wb-save-note]').innerText(), /有未保存的修改/u);
  await page.locator('[data-action="wb-group"][data-value="world"]').click();
  await page.locator('.wb-group.is-active [data-wb-group], .wb-group.is-active').first().waitFor();
  assert.equal(await page.locator('[data-wb-form]').count(), 0, '切到其他组只换内容区');
  await page.locator('[data-action="wb-group"][data-value="outline"]').click();
  assert.equal(await page.locator('[data-wb-form] [name="beat"]').inputValue(), '她回到雾港，在旧码头找到父亲留下的潮汐表。', '切换分组不丢未保存草稿');
  await page.locator('[data-action="wb-save-prep"]').click();
  await page.waitForFunction(() => document.querySelector('[data-wb-save-note]')?.textContent.includes('已保存'));
  const freeSaved = await loadBook(page, '雾港来信');
  assert.equal(freeSaved.chapters[0].beat, '她回到雾港，在旧码头找到父亲留下的潮汐表。', '保存写入本地作品');
  assert.equal(freeSaved.chapters[0].body.includes('雾是从海上来的'), true, '修改写作准备不覆盖已有正文');
  await settle(page);

  await page.locator('.chapter-tab').nth(2).click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('第 3 章'));
  await settle(page);
  await page.locator('.chapter-tab').first().click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('第 1 章'));
  await settle(page);

  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.locator('.paper.is-review').waitFor();
  assert.ok(await page.locator('.review-paragraphs .review-para').count() > 0, '批阅模式在正文里显示段落');
  await settle(page);
  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.locator('.paper:not(.is-review)').waitFor();
  await settle(page);

  await page.locator('[data-action="wb-console-toggle"]').click();
  await page.locator('.wb.wb-console-open .ai-control').waitFor();
  assert.match(await page.locator('.ai-control').innerText(), /让 AI|续写|整章重写/u);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-console-open'));

  await page.locator('.wb-upstream > summary').first().click();
  await page.locator('[data-action="wb-secondary"][data-value="basics"]').click();
  await page.locator('.wb-secondary-drawer').waitFor();
  assert.match(await page.locator('.wb-secondary-drawer').innerText(), /作品信息|基础信息/u);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-secondary-drawer'));
  await page.screenshot({ path: path.join(shots, 'free-1424x921.png'), animations: 'disabled' });

  console.log('STEP free done');
  // ── 正式档：直接输入可编辑保存、下一章读取、自动提取状态与入口、次级筹备抽屉 ──
  await goHome(page);
  await openHomeProject(page, '写作台·规划书');
  await page.locator('.wb').waitFor();
  const groupNames = await page.locator('.wb-group-name').allInnerTexts();
  assert.deepEqual(groupNames, ['本章怎么写', '作品与世界', '人物与关系', '伏笔与承接', '写作规则', '补充参考']);
  assert.doesNotMatch(await page.locator('body').innerText(), FORBIDDEN);

  console.log('STEP formal open');
  // 第 1 章：编辑剧情并保存（自动应用计划、不改正文）
  await page.locator('[data-wb-form] [name="beat"]').fill('林晚在旧灯塔发现潮汐表背面的刻痕。');
  await page.locator('[data-action="wb-save-prep"]').click();
  await page.locator('#toast').filter({ hasText: /已保存并应用/u }).waitFor();
  let savedFormal = await loadBook(page, '写作台·规划书');
  assert.equal(savedFormal.production.plan.outlines[0].beat, '林晚在旧灯塔发现潮汐表背面的刻痕。');
  assert.equal(savedFormal.chapters[0].body, '雾从海面漫上来，她翻开旧账本。', '准备保存不改正文');

  console.log('STEP formal saved1');
  // 第 2 章：切章后从写作准备生成本章，保存，再切回读取
  await page.locator('.chapter-tab').nth(1).click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('第 2 章'));
  assert.match(await page.locator('.wb-body-title').innerText(), /第 2 章/u);
  assert.equal(await page.locator('.wb-body-actions [data-action="wb-generate-chapter"]').innerText(), '从写作准备生成本章');
  await page.locator('[data-wb-form] [name="writingBrief"]').fill('保持雾夜冷色调，先写潮声再写人物对话。');
  await page.locator('[data-action="wb-save-prep"]').click();
  await page.locator('#toast').filter({ hasText: /已保存并应用/u }).waitFor();
  savedFormal = await loadBook(page, '写作台·规划书');
  assert.equal(savedFormal.production.plan.outlines[1].writingBrief, '保持雾夜冷色调，先写潮声再写人物对话。');
  await page.locator('.chapter-tab').first().click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('第 1 章'));
  assert.equal(await page.locator('[data-wb-form] [name="beat"]').inputValue(), '林晚在旧灯塔发现潮汐表背面的刻痕。', '下一章读取已保存的写作准备');

  console.log('STEP formal chapter2');
  // 自动提取入口：正文与提取不一致时给出重新提取入口；批阅入口常驻
  assert.match(await page.locator('.wb-body-actions .wb-primary').innerText(), /生成下一章 · 第 2 章/u);
  assert.match(await page.locator('.wb-body-actions .wb-review').innerText(), /我要修改/u);
  assert.ok((await page.locator('.wb-body-actions [data-action="review-toggle"]').count()) === 1, '常驻唯一我要修改入口');
  assert.equal(await page.locator('.paper-toolbar .review-button').isVisible(), false, '纸面不重复第二套批阅按钮');
  await page.locator('[data-action="wb-group"][data-value="continuity"]').click();
  assert.match(await page.locator('.wb-group.is-active').innerText(), /事实与角色状态未更新/u);
  assert.ok(await page.locator('.wb-group.is-active [data-action="review-reextract"]').count() >= 1, '重新提取入口可达');

  console.log('STEP formal continuity');
  // 章节操作与次级抽屉：准备进度 / 生成结果
  await page.locator('[data-action="wb-console-toggle"]').click();
  assert.match(await page.locator('.ai-control').innerText(), /本章/u);
  await page.locator('[data-action="wb-console-close"]').click();
  await page.locator('.wb-upstream > summary').first().click();
  await page.locator('[data-action="wb-secondary"][data-value="prep"]').click();
  await page.locator('#formal-preparation-card').waitFor();
  assert.match(await page.locator('.wb-secondary-drawer').innerText(), /准备进度|生成阶段/u);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-secondary-drawer'));
  await page.locator('.wb-upstream > summary').first().click();
  await page.locator('[data-action="wb-secondary"][data-value="results"]').click();
  await page.locator('#formal-results-card').waitFor();
  assert.match(await page.locator('.wb-secondary-drawer').innerText(), /生成结果/u);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-secondary-drawer'));

  console.log('STEP formal drawers');
  // 响应式与截图（1424 / 1100 / 960 / 620）
  await page.screenshot({ path: path.join(shots, 'formal-1424x921.png'), animations: 'disabled' });
  for (const [width, height] of [[1100, 921], [960, 800], [620, 800]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    const overflow = await overflowAt(page);
    assert.ok(overflow.doc <= 1 && overflow.main <= 1, width + ' 无横向溢出 ' + JSON.stringify(overflow));
    if (width === 1100) {
      assert.equal(await page.locator('.writing-stage > .chapter-directory').isVisible(), false, '1100 宽章节目录收起');
      assert.equal(await page.locator('.writing-stage > .mobile-directory').isVisible(), true);
    }
    if (width === 960) {
      const prepBox = await page.locator('.wb-prep').boundingBox();
      assert.ok(!prepBox || prepBox.x + prepBox.width < 2, '960 宽写作准备收进抽屉');
      assert.equal(await page.locator('.wb-prep-toggle').isVisible(), true);
      await page.locator('.wb-prep-toggle').click();
      await page.locator('.wb.wb-prep-open .wb-prep').waitFor();
      const openBox = await page.locator('.wb-prep').boundingBox();
      assert.ok(openBox.x >= -1 && openBox.width <= 960, '准备抽屉不越界');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.wb-prep-open'));
    }
    if (width === 620) {
      const primaryBox = await page.locator('.wb-body-actions .wb-primary').boundingBox();
      assert.ok(primaryBox && primaryBox.x >= 0 && primaryBox.x + primaryBox.width <= 620, '620 宽主操作不越界');
      const box = await page.locator('.wb-body-head').boundingBox();
      assert.ok(box.width <= 620);
    }
    assert.doesNotMatch(await page.locator('body').innerText(), FORBIDDEN, width + ' 宽无讨论比喻与旧审批词');
    await page.screenshot({ path: path.join(shots, 'formal-' + width + 'x' + height + '.png'), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1424, height: 921 });

  console.log('STEP responsive done');
  // ── 迁书归档：主结构回归写作准备 + 正文，旧书参考只读收进右上角抽屉 ──
  await goHome(page);
  await openHomeProject(page, '写作台·迁书归档');
  await page.locator('.wb').waitFor();
  assert.equal(await page.locator('#migration-card').count(), 0, '归档后不再占主区');
  assert.match(await page.locator('.archive-btn').innerText(), /旧书参考\s*已归档/u);
  assert.doesNotMatch(await page.locator('.wb-prep').innerText(), /旧书原文与分章索引/u);
  await page.locator('.archive-btn').click();
  await page.locator('.wb-archive-drawer').waitFor();
  const archiveText = await page.locator('.wb-archive-drawer').innerText();
  for (const text of ['旧书原文与分章索引', '旧书分析（AI 读书）', '蓝图映射与新书设定', '保留的旧书数据（只读）', '旧账本的缺页']) assert.ok(archiveText.includes(text), text);
  await page.screenshot({ path: path.join(shots, 'archive-1424x921.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-archive-drawer'));
  await page.locator('[data-action="wb-group"][data-value="extras"]').click();
  assert.match(await page.locator('.wb-group.is-active').innerText(), /来自旧书蓝图/u);
  assert.match(await page.locator('.wb-group.is-active').innerText(), /旧书第 1–3 章/u);

  console.log('STEP archived done');
  // ── 迁书进行中：临时整页入口保留迁书流程 ──
  await goHome(page);
  await openHomeProject(page, '写作台·迁书进行中');
  await page.locator('#migration-card').waitFor();
  assert.equal(await page.locator('.nav [data-value="workbench"]').count(), 1);
  assert.match(await page.locator('.archive-btn').innerText(), /旧书参考\s*进行中/u);
  await page.getByRole('button', { name: '查看准备进度' }).click();
  await page.locator('.wb-secondary-drawer').waitFor();
  assert.match(await page.locator('.wb-secondary-drawer').innerText(), /准备进度|写作准备/u);
  await page.keyboard.press('Escape');
  await page.locator('#migration-card').waitFor();
  await page.screenshot({ path: path.join(shots, 'migration-active-1424x921.png'), animations: 'disabled' });

  assert.equal(consoleErrors.length, 0, consoleErrors.slice(0, 3).join(' | '));
  console.log('✓ 写作台 E2E 全部通过，截图输出到 ' + shots);
} catch (error) {
  try { await page.screenshot({ path: path.join(shots, 'failure.png'), animations: 'disabled' }); } catch {}
  console.error('✗ 写作台 E2E 失败：' + (error?.stack || error));
  try { console.error('STATE', JSON.stringify({ home: await page.locator('.home').count(), toast: await page.locator('#toast').innerText(), top: (await page.locator('.topbar').innerText()).slice(0, 80), view: await page.locator('#main').getAttribute('data-view-key') })); } catch {}
  process.exitCode = 1;
} finally {
  try { await stopApp(app); } finally { cleanup(); }
}

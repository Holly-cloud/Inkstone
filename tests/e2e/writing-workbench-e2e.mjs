// 写作台（可移动章节目录中轴）E2E：三栏几何、两态切换、右侧目录跳转、真实保存、批阅/章节操作/次级抽屉、迁书归档与响应式。
import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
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
const implShots = path.join(root, 'tests', 'artifacts', 'prep-expanded-layout-impl');
fs.mkdirSync(implShots, { recursive: true });
const implShot = (page, name) => page.screenshot({ path: path.join(implShots, name), animations: 'disabled' });
const globalShots = path.join(root, 'tests', 'artifacts', 'settings-global');
fs.mkdirSync(globalShots, { recursive: true });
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
const waitMode = (page, mode) => page.waitForFunction((value) => document.querySelector('.wb')?.dataset.wbMode === value, mode);
const waitStable = (page) => page.waitForTimeout(420);
const layout = (page) => page.evaluate(() => {
  const rect = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) };
  };
  const main = document.querySelector('#main');
  return {
    mode: document.querySelector('.wb')?.dataset.wbMode ?? '',
    prep: rect('.wb-prep'), axis: rect('.wb-axis'), body: rect('.wb-body'), thumb: rect('.wb-body-thumb'), bookmarks: rect('.wb-bookmarks'),
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    main: main ? main.scrollWidth - main.clientWidth : 0,
  };
});
const smallText = (page) => page.evaluate(() => {
  const bad = [];
  const roots = [document.querySelector('.wb'), document.querySelector('.topbar'), document.querySelector('.bottom-bar')].filter(Boolean);
  for (const rootNode of roots) {
    for (const el of rootNode.querySelectorAll('*')) {
      const own = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent.trim()).join('');
      if (!own) continue;
      let hidden = false;
      for (let p = el; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) { hidden = true; break; }
      }
      if (hidden) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 1 || b.height < 1) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 12.9) bad.push({ text: own.slice(0, 24), size, cls: typeof el.className === 'string' ? el.className : el.tagName });
    }
  }
  return bad.slice(0, 12);
});
const assertNoOverflow = async (page, label) => {
  const m = await layout(page);
  assert.ok(m.doc <= 1 && m.main <= 1, label + ' 无横向溢出 ' + JSON.stringify({ doc: m.doc, main: m.main }));
  return m;
};
const assertReadable = async (page, label) => {
  const bad = await smallText(page);
  assert.equal(bad.length, 0, label + ' 可见文字不小于 13px：' + JSON.stringify(bad));
  assert.doesNotMatch(await page.locator('body').innerText(), FORBIDDEN, label + ' 无讨论比喻与旧审批词');
};
const shot = (page, name) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });

const { app, page } = await launchDesktop({ root, profile, mode: 'trial', fallback, timeout: 90000, consoleErrors });
page.setDefaultTimeout(15000);
try {
  await page.waitForSelector('.home', { timeout: 30000 });
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
  await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);

  // ── 自由作品：三栏默认、两态切换、草稿保留、目录跳转、保存、切章、批阅与章节操作 ──
  console.log('STEP free open');
  await openHomeProject(page, '雾港来信');
  await page.locator('.wb').waitFor();
  await page.waitForTimeout(250);
  assert.deepEqual(await page.locator('.nav [data-value]').evaluateAll((nodes) => nodes.map((n) => n.dataset.value)), ['workbench', 'models']);
  await waitMode(page, 'body');
  assert.match(await page.locator('.wb-narrow-title').innerText(), /第 1 章写作准备/u);
  assert.match(await page.locator('.wb-body-title').innerText(), /第 1 章 · 雾抵达之前/u);
  assert.equal(await page.locator('.wb-prep-narrow .wb-rail-item').count(), 6, '窄摘要列出 6 组');
  assert.equal(await page.locator('.wb-prep-narrow input, .wb-prep-narrow textarea, .wb-prep-narrow select').count(), 0, '窄摘要没有任何输入框');
  assert.equal(await page.locator('.wb-prep input:visible, .wb-prep textarea:visible, .wb-prep select:visible').count(), 0, '正文模式写作准备不显示输入框');
  const bodyLayout = await assertNoOverflow(page, '1424 正文模式');
  assert.equal(bodyLayout.mode, 'body');
  assert.ok(Math.abs(bodyLayout.prep.w - 192) <= 2, '正文模式准备窄栏 192：' + JSON.stringify(bodyLayout.prep));
  assert.ok(Math.abs(bodyLayout.axis.w - 200) <= 2, '正文模式目录中轴 200：' + JSON.stringify(bodyLayout.axis));
  assert.ok(Math.abs(bodyLayout.body.w - 980) <= 3, '正文模式正文最大：' + JSON.stringify(bodyLayout.body));
  assert.equal(bodyLayout.prep.y, bodyLayout.axis.y, '三栏顶边对齐');
  assert.equal(bodyLayout.axis.y, bodyLayout.body.y, '三栏顶边对齐');
  assert.equal(bodyLayout.prep.bottom, bodyLayout.body.bottom, '三栏底边对齐');
  assert.ok(bodyLayout.axis.x > bodyLayout.prep.right && bodyLayout.body.x > bodyLayout.axis.right, '三栏有栏间距');
  assert.equal(await page.locator('.wb-body-full').isVisible(), true);
  assert.equal(await page.locator('.wb-body-thumb').isVisible(), false);
  assert.equal(await page.locator('.wb-group.is-open').count(), 2, '默认展开 01、02 两组');
  assert.equal(await page.locator('.wb-bookmarks .wb-bm-item').count(), 6);
  assert.match(await page.locator('#wb-bm-progress').textContent(), /01 \/ 06 本章怎么写/u);
  assert.match(await page.locator('.wb-body-actions .wb-review').innerText(), /和 AI 改稿/u);
  assert.match(await page.locator('.wb-body-tools').innerText(), /章节资料/u, '次级工具条在纸外顶部');
  assert.ok(await page.locator('.wb-body-actions [data-action="wb-console-toggle"]').isVisible());
  assert.ok(await page.locator('.wb-body-actions .wb-primary').isVisible());
  await assertReadable(page, 'free 正文模式 1424');
  await shot(page, 'free-axis-body-1424x921.png');

  // 全局设置入口：作品内常驻、同一弹窗、各宽度可见且不溢出
  console.log('STEP global settings');
  const settingsEntry = page.locator('.topbar [data-action="model-settings"]');
  assert.equal(await settingsEntry.count(), 1, '作品内顶栏只渲染一份设置入口');
  assert.equal(await settingsEntry.getAttribute('aria-label'), '设置');
  assert.equal(await settingsEntry.getAttribute('title'), '设置');
  for (const width of [1424, 1100, 960, 760]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(150);
    const fit = await page.evaluate(() => {
      const bar = document.querySelector('.topbar');
      const btn = document.querySelector('.topbar [data-action="model-settings"]');
      const b = btn.getBoundingClientRect();
      const span = btn.querySelector('span');
      return { visible: b.width > 0 && b.height > 0 && b.left >= 0 && b.right <= innerWidth + 0.5, overflow: bar.scrollWidth > bar.clientWidth + 1, label: span ? getComputedStyle(span).display !== 'none' : false };
    });
    assert.ok(fit.visible && !fit.overflow, width + 'px 设置入口可见且顶栏不溢出：' + JSON.stringify(fit));
    assert.equal(fit.label, width >= 1100, width + 'px 设置文字显隐');
    if (width === 1424) await page.screenshot({ path: path.join(globalShots, 'workbench-settings-1424.png'), animations: 'disabled' });
    if (width === 760) await page.screenshot({ path: path.join(globalShots, 'workbench-settings-760.png'), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1424, height: 921 });
  await page.waitForTimeout(200);
  await settingsEntry.click();
  const settingsDialog = page.locator('#dialog[open]');
  await settingsDialog.getByRole('heading', { name: '高级设置', exact: true }).waitFor();
  assert.equal(await settingsDialog.locator('[data-action="open-model-page"]').count(), 1, '高级设置提供模型设置直达入口');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
  assert.equal(await page.locator('.wb').count(), 1, '关闭设置回到原页面');
  await settingsEntry.click();
  await settingsDialog.locator('[data-action="open-model-page"]').click();
  await page.locator('.model-page').waitFor();
  assert.equal(await page.locator('.nav [data-value="models"]').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('[data-action="model-settings"]').count(), 1, '模型设置页只渲染一份设置入口');
  await page.screenshot({ path: path.join(globalShots, 'model-page-settings-1424.png'), animations: 'disabled' });
  await page.locator('.nav [data-value="workbench"]').click();
  await page.locator('.wb').waitFor();
  await waitMode(page, 'body');
  await page.waitForTimeout(250);


  // 输入草稿后切到准备模式：中轴右移、准备区展开、正文缩略、草稿保留
  console.log('STEP free mode switch');
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  const prepLayout = await assertNoOverflow(page, '1424 写作准备模式');
  assert.ok(Math.abs(prepLayout.prep.w - 984) <= 3, '准备模式准备区弹性 984：' + JSON.stringify(prepLayout.prep));
  assert.ok(Math.abs(prepLayout.axis.w - 184) <= 2, '准备模式目录 184：' + JSON.stringify(prepLayout.axis));
  assert.ok(prepLayout.axis.x >= 1004 && prepLayout.axis.x <= 1012, '中轴右移到约 1008：' + JSON.stringify(prepLayout.axis));
  assert.ok(Math.abs(prepLayout.body.w - 208) <= 3, '正文退为 208 缩略卡：' + JSON.stringify(prepLayout.body));
  assert.ok(prepLayout.axis.x - bodyLayout.axis.x > 400, '中轴真实移动');
  assert.equal(await page.locator('.wb-prep-wide').isVisible(), true);
  assert.equal(await page.locator('.wb-prep-narrow').isVisible(), false);
  assert.equal(await page.locator('.wb-body-thumb').isVisible(), true);
  assert.equal(await page.locator('.wb-body-full').isVisible(), false);
  assert.equal(await page.locator('.wb-body-full').evaluate((node) => node.inert), true, '准备模式正文完整视图不可交互');
  assert.equal(await page.locator('.wb-thumb-chapter').innerText(), '第 1 章');
  assert.equal(await page.locator('.wb-thumb-title').innerText(), '雾抵达之前');
  assert.match(await page.locator('.wb-thumb-words').innerText(), /\d[\d,]* \/ 2,500 字/u);
  assert.match(await page.locator('.wb-thumb-state').innerText(), /未生成|已完成|写作中|生成中/u);
  assert.equal(await page.locator('.wb-thumb-progress').evaluate((node) => node.getAttribute('role') === 'progressbar' && getComputedStyle(node).display !== 'none'), true, '进度条表达已保存字数占比');
  assert.equal(await page.locator('.wb-thumb-mode').innerText(), '写作准备中');
  assert.ok(await page.locator('.wb-thumb-back').isVisible());
  const thumbBack = await page.locator('.wb-thumb-back').evaluate((node) => { const s = getComputedStyle(node); const r = node.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), bg: s.backgroundColor, color: s.color }; });
  assert.ok(thumbBack.h >= 36 && thumbBack.w >= 150, '缩略主按钮整行可点：' + JSON.stringify(thumbBack));
  assert.equal(await page.locator('.wb-thumb-excerpt, .wb-thumb-tip, .wb-thumb-empty, .wb-back').count(), 0, '旧缩略摘要/空状态句/底部说明/头部重复返回均移除');
  assert.doesNotMatch(await page.locator('.wb-body-thumb').innerText(), /这一章还没有正文|正在查看写作准备|正文 · 缩略/u);
  assert.equal(await page.locator('.wb-body-thumb').evaluate((node) => node.querySelectorAll('button').length), 1, '缩略区只留一个回到正文操作');
  const prepHeadText = await page.locator('.wb-prep-wide').innerText();
  assert.match(prepHeadText, /只列直接参与正文生成的资料。/u);
  assert.doesNotMatch(prepHeadText, /保存后在下一次生成或重写本章时读取|修改保存后，下一次生成或重写本章时读取/u, '准备区说明去重');
  assert.doesNotMatch(await page.locator('.wb-wide-save').innerText(), /修改保存后/u, '保存栏只留一行状态与按钮');
  assert.equal(await page.locator('.wb-wide-save .wb-save-sub').count(), 0);
  assert.doesNotMatch(await page.locator('[data-wb-form="outline"] .wb-meta-line').innerText(), /改动保存后/u, '组内 meta 精简');
  const formMetrics = await page.evaluate(() => {
    const beat = document.querySelector('#wb-outline-beat');
    const brief = document.querySelector('#wb-outline-brief');
    const areas = [...document.querySelectorAll('.wb-prep-wide .wb-form textarea')];
    const field = document.querySelector('.wb-prep-wide [data-wb-form="outline"]').getBoundingClientRect();
    return { beat: parseFloat(getComputedStyle(beat).minHeight), brief: parseFloat(getComputedStyle(brief).minHeight), lh: getComputedStyle(beat).lineHeight, fs: parseFloat(getComputedStyle(beat).fontSize), pad: getComputedStyle(beat).padding, width: Math.round(field.width), minAll: Math.min(...areas.map((n) => parseFloat(getComputedStyle(n).minHeight))) };
  });
  assert.ok(formMetrics.beat >= 136 && formMetrics.brief >= 92 && formMetrics.minAll >= 92, '长字段最小高度：' + JSON.stringify(formMetrics));
  assert.ok(formMetrics.width >= 824 && formMetrics.width <= 850, '1424 表单可用宽约 842（扣边框/滚动条约 828）：' + JSON.stringify(formMetrics));
  assert.equal(formMetrics.fs, 16);
  assert.ok(Math.abs(parseFloat(formMetrics.lh) - 27.2) <= 0.5, '表单行高 1.7：' + JSON.stringify(formMetrics));
  assert.equal(formMetrics.pad, '11px 13px');
  assert.ok(Math.abs(prepLayout.bookmarks.w - 54) <= 1, '目录条宽 54：' + JSON.stringify(prepLayout.bookmarks));
  const bmBoxes = await page.locator('.wb-bookmarks .wb-bm-item').evaluateAll((nodes) => nodes.map((node) => { const b = node.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }));
  assert.ok(bmBoxes.every(([w, h]) => w >= 43 && h >= 43), '目录项点击区约 44×44：' + JSON.stringify(bmBoxes));
  const bmFonts = await page.locator('.wb-bookmarks .wb-bm-item *').evaluateAll((nodes) => nodes.map((node) => parseFloat(getComputedStyle(node).fontSize)));
  assert.ok(bmFonts.every((size) => size >= 13), '目录项文字不小于 13px：' + JSON.stringify(bmFonts));

  await page.locator('[data-wb-form="outline"] [name="wbBeat"]').fill('她回到雾港，在旧码头找到父亲留下的潮汐表。');
  await page.locator('[data-wb-form="world"] [name="bookGenre"]').fill('悬疑 / 海雾');
  await page.locator('[data-wb-form="world"] textarea[name="entryDesc:harbor"]').fill('入雾后街道与地图并不总是一一对应，旧码头是少数能对上的坐标。');
  assert.match(await page.locator('.wb-wide-save [data-wb-save-note]').innerText(), /有未保存的修改/u);
  assert.match(await page.locator('.wb-prep').getAttribute('class'), /is-dirty/u);

  // 未保存保护：新建章节 / 回首页 / 切换作品都不能静默丢草稿
  await page.locator('.wb-axis [data-action="add-chapter"]').click();
  await page.waitForFunction(() => document.getElementById('toast')?.textContent.includes('新建章节'));
  assert.equal(await page.locator('#dialog[open]').count(), 0, '有未保存草稿时不打开新建章节弹窗');
  await page.locator('.topbar .brand').click();
  await page.waitForFunction(() => document.getElementById('toast')?.textContent.includes('返回首页'));
  assert.equal(await page.locator('.home').count(), 0, '有未保存草稿时不能直接回首页');
  assert.equal(await page.locator('.wb').count(), 1);
  await page.locator('.topbar .project-switch').click();
  await page.waitForFunction(() => document.getElementById('toast')?.textContent.includes('切换作品'));
  assert.equal(await page.locator('#dialog[open]').count(), 0, '有未保存草稿时不打开切换作品弹窗');
  assert.equal(await page.locator('[data-wb-form="outline"] [name="wbBeat"]').inputValue(), '她回到雾港，在旧码头找到父亲留下的潮汐表。', '拦截后草稿仍在');

  // 滚动位置与未保存草稿在切换模式后保留
  await page.locator('.wb-scroll').evaluate((node) => { node.scrollTop = 260; });
  const scrollBefore = await page.locator('.wb-scroll').evaluate((node) => node.scrollTop);
  await page.locator('.wb-thumb-back').click();
  await waitMode(page, 'body');
  await waitStable(page);
  assert.equal(await page.locator('.wb-body-full').isVisible(), true);
  const backLayout = await layout(page);
  assert.ok(Math.abs(backLayout.axis.x - bodyLayout.axis.x) <= 2, '中轴移回正文位置');
  assert.equal(await page.locator('[data-wb-form="outline"] [name="wbBeat"]').inputValue(), '她回到雾港，在旧码头找到父亲留下的潮汐表。', '切回正文不丢未保存草稿');
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  assert.equal(await page.locator('.wb-scroll').evaluate((node) => node.scrollTop), scrollBefore, '切回准备模式保留滚动位置');
  assert.equal(await page.locator('[data-wb-form="outline"] [name="wbBeat"]').inputValue(), '她回到雾港，在旧码头找到父亲留下的潮汐表。');
  assert.equal(await page.locator('[data-wb-form="world"] [name="bookGenre"]').inputValue(), '悬疑 / 海雾');
  assert.equal(await page.locator('[data-wb-form="world"] textarea[name="entryDesc:harbor"]').inputValue(), '入雾后街道与地图并不总是一一对应，旧码头是少数能对上的坐标。');
  assert.equal(await page.locator('.wb-group.is-open').count(), 2, '切换模式保留已展开分组');

  // 窄摘要任意一组进入准备模式并展开该组
  console.log('STEP free bookmark & group');
  await page.locator('.wb-thumb-back').click();
  await waitMode(page, 'body');
  await waitStable(page);
  await page.locator('.wb-rail-item[data-value="rules"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  assert.equal(await page.locator('.wb-group[data-wb-group="rules"]').evaluate((node) => node.classList.contains('is-open')), true, '窄摘要点组自动展开');
  assert.match(await page.locator('#wb-bm-progress').innerText(), /05 \/ 06 写作规则/u);
  assert.equal(await page.locator('.wb-bm-item[data-value="rules"]').getAttribute('aria-current'), 'location');

  // Esc（非输入态）回到正文；输入态不退出
  await page.locator('[data-wb-form="outline"] [name="wbBeat"]').focus();
  await page.keyboard.press('Escape');
  assert.equal((await layout(page)).mode, 'prep', '输入框内 Esc 不退出写作准备');
  await page.locator('.wb-wide-title').click();
  await page.keyboard.press('Escape');
  await waitMode(page, 'body');
  assert.equal(await page.locator('[data-wb-form="outline"] [name="wbBeat"]').inputValue(), '她回到雾港，在旧码头找到父亲留下的潮汐表。', 'Esc 返回正文不丢草稿');

  // 右侧目录跳转、自动展开、高亮锁定、滚动高亮、键盘与重新对齐
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  await page.locator('.wb-bm-item[data-value="people"]').click();
  await page.waitForFunction(() => document.querySelector('#wb-bm-progress')?.textContent.includes('03 / 06 人物与关系'));
  assert.equal(await page.locator('.wb-group[data-wb-group="people"]').evaluate((node) => node.classList.contains('is-open')), true, '点击 03 自动展开');
  await page.waitForFunction(() => {
    const scroller = document.querySelector('.wb-scroll');
    const group = document.querySelector('.wb-group[data-wb-group="people"]');
    if (!scroller || !group) return false;
    const offset = group.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    return offset >= 0 && offset <= 34;
  });
  assert.equal(await page.locator('.wb-bm-item[data-value="people"]').getAttribute('aria-current'), 'location');
  await shot(page, 'prep-1424-bookmark-03.png');
  await page.locator('.wb-bm-item[data-value="continuity"]').click();
  await page.waitForFunction(() => document.querySelector('#wb-bm-progress')?.textContent.includes('04 / 06 伏笔与承接'));
  assert.equal(await page.locator('.wb-group[data-wb-group="continuity"]').evaluate((node) => node.classList.contains('is-open')), true, '点击 04 自动展开');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.wb-bm-item[data-value="continuity"]').getAttribute('aria-current'), 'location');
  await shot(page, 'prep-1424-bookmark-04.png');

  // 键盘在 6 项之间移动焦点
  await page.locator('.wb-bm-item[data-value="continuity"]').focus();
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.value), 'people');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.value), 'continuity');
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.value), 'outline');
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.value), 'extras');

  // 点击当前项重新对齐；折叠后点击自动展开；滚动时高亮更新
  await page.locator('.wb-bm-item[data-value="outline"]').click();
  await page.waitForFunction(() => {
    const scroller = document.querySelector('.wb-scroll');
    const group = document.querySelector('.wb-group[data-wb-group="outline"]');
    if (!scroller || !group) return false;
    return Math.abs((group.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - 14) <= 12;
  });
  await page.locator('.wb-group-head[data-value="people"]').click();
  assert.equal(await page.locator('.wb-group-head[data-value="people"]').getAttribute('aria-expanded'), 'false');
  await page.locator('.wb-bm-item[data-value="people"]').click();
  assert.equal(await page.locator('.wb-group[data-wb-group="people"]').evaluate((node) => node.classList.contains('is-open')), true, '折叠组点击目录自动展开');
  await page.waitForTimeout(500);
  await page.locator('.wb-scroll').evaluate((node) => { node.scrollTop = 0; node.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); node.dispatchEvent(new Event('scroll')); });
  await page.waitForFunction(() => document.querySelector('#wb-bm-progress')?.textContent.includes('01 / 06 本章怎么写'));
  await page.locator('.wb-bm-item[data-value="extras"]').click();
  await page.waitForFunction(() => document.querySelector('#wb-bm-progress')?.textContent.includes('06 / 06 补充参考'));
  assert.equal(await page.locator('.wb-group[data-wb-group="extras"]').evaluate((node) => node.classList.contains('is-open')), true, '点击 06 自动展开');
  assert.equal(await page.locator('[data-wb-form="outline"] [name="wbBeat"]').inputValue(), '她回到雾港，在旧码头找到父亲留下的潮汐表。', '目录跳转不丢未保存草稿');

  // 保存真实数据
  console.log('STEP free save');
  await page.locator('.wb-save').click();
  await page.waitForFunction(() => document.querySelector('[data-wb-save-note]')?.textContent.includes('已保存'));
  await settle(page);
  const freeSaved = await loadBook(page, '雾港来信');
  assert.equal(freeSaved.chapters[0].beat, '她回到雾港，在旧码头找到父亲留下的潮汐表。', '保存写入本地作品');
  assert.equal(freeSaved.chapters[0].body.includes('雾是从海上来的'), true, '修改写作准备不覆盖已有正文');
  assert.equal(freeSaved.genre, '悬疑 / 海雾');
  assert.equal(freeSaved.entries.find((row) => row.id === 'harbor').description, '入雾后街道与地图并不总是一一对应，旧码头是少数能对上的坐标。');
  assert.equal(await page.locator('.wb').getAttribute('data-wb-mode'), 'prep', '保存后仍在写作准备模式');

  // 切章、搜索与两态标题
  console.log('STEP free chapter switch & search');
  await page.locator('.wb-thumb-back').click();
  await waitMode(page, 'body');
  await waitStable(page);
  await page.locator('.wb-axis .chapter-tab').nth(2).click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('第 3 章'));
  await settle(page);
  assert.match(await page.locator('.wb-narrow-title').innerText(), /第 3 章写作准备/u);
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  assert.match(await page.locator('.wb-wide-title').innerText(), /第 3 章的写作准备/u);
  assert.equal(await page.locator('[data-wb-form="outline"] [name="wbTitle"]').inputValue(), '地图上的空白');
  await page.locator('#directory-search').fill('潮汐');
  await page.waitForFunction(() => document.querySelector('#wb-axis-count')?.textContent.includes('匹配 1 / 4 章'));
  assert.equal(await page.locator('.wb-axis .chapter-tab').count(), 1);
  await page.locator('#directory-search').fill('不存在');
  await page.waitForFunction(() => document.querySelector('#wb-axis-count')?.textContent.includes('匹配 0 / 4 章'));
  assert.match(await page.locator('.wb-axis .directory-empty').innerText(), /未找到匹配章节/u);
  await page.locator('#directory-search').fill('');
  await page.waitForFunction(() => document.querySelector('#wb-axis-count')?.textContent.includes('共 4 章'));
  await page.locator('.wb-thumb-back').click();
  await waitMode(page, 'body');
  await waitStable(page);
  await page.locator('.wb-axis .chapter-tab').first().click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('第 1 章'));
  await settle(page);

  // 批阅、章节操作与次级抽屉
  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.locator('.paper.is-review').waitFor();
  assert.ok(await page.locator('.review-paragraphs .review-para').count() > 0, '批阅模式在正文里显示段落');
  await settle(page);
  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.locator('.paper:not(.is-review)').waitFor();
  await settle(page);
  await page.locator('[data-action="wb-console-toggle"]').click();
  await page.locator('.wb.wb-console-open .ai-control').waitFor();
  assert.match(await page.locator('.ai-control').innerText(), /章节操作|整章重写/u);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-console-open'));
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  await page.locator('.wb-upstream > summary').first().click();
  await page.locator('[data-action="wb-secondary"][data-value="basics"]').click();
  await page.locator('.wb-secondary-drawer').waitFor();
  assert.match(await page.locator('.wb-secondary-drawer').innerText(), /作品信息|基础信息/u);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-secondary-drawer'));
  assert.equal((await layout(page)).mode, 'prep', '关闭次级抽屉不退出写作准备模式');

  console.log('STEP free done');
  // ── 正式档：02 内联真实保存、下一章读取、自动提取入口、次级筹备抽屉 ──
  await goHome(page);
  await openHomeProject(page, '写作台·规划书');
  await page.locator('.wb').waitFor();
  await waitMode(page, 'body');
  await page.waitForTimeout(250);
  const groupNames = await page.locator('.wb-group-name').allTextContents();
  assert.deepEqual(groupNames, ['本章怎么写', '作品与世界', '人物与关系', '伏笔与承接', '写作规则', '补充参考']);
  assert.doesNotMatch(await page.locator('body').innerText(), FORBIDDEN);
  await assertReadable(page, 'formal 正文模式 1424');
  await shot(page, 'axis-body-1424x921.png');

  console.log('STEP formal prep & save');
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  await assertReadable(page, 'formal 写作准备 1424');
  await shot(page, 'axis-prep-1424x921.png');
  assert.equal(await page.locator('[data-wb-form="world"] [name="bookTitle"]').inputValue(), '写作台·规划书');
  assert.equal(await page.locator('[data-wb-form="world"] [name="bookGenre"]').inputValue(), '悬疑');
  assert.match(await page.locator('[data-wb-form="world"] [name="bookPremise"]').inputValue(), /林晚回到雾港/u);
  const entryArea = page.locator('[data-wb-form="world"] textarea[name^="entryDesc:"]').first();
  const entryName = await entryArea.getAttribute('name');
  const entryId = entryName.slice('entryDesc:'.length);
  await entryArea.fill('旧灯塔与潮汐表共同记录了失落的航线。');
  await page.locator('[data-wb-form="world"] [name="bookGenre"]').fill('悬疑推理');
  await page.locator('[data-wb-form="outline"] [name="wbBeat"]').fill('林晚在旧灯塔发现潮汐表背面的刻痕。');
  await page.locator('.wb-save').click();
  await page.locator('#toast').filter({ hasText: /已保存并应用/u }).waitFor();
  let savedFormal = await loadBook(page, '写作台·规划书');
  assert.equal(savedFormal.production.plan.outlines[0].beat, '林晚在旧灯塔发现潮汐表背面的刻痕。');
  assert.equal(savedFormal.genre, '悬疑推理', '02 书名/题材/主题保存到作品');
  assert.equal(savedFormal.entries.find((row) => row.id === entryId).description, '旧灯塔与潮汐表共同记录了失落的航线。', '02 世界条目保存到资料库');
  assert.equal(savedFormal.chapters[0].body, '雾从海面漫上来，她翻开旧账本。', '准备保存不改正文');
  assert.equal((await layout(page)).mode, 'prep', '保存后仍在写作准备模式');
  assert.match(await page.locator('.wb-wide-save [data-wb-save-note]').innerText(), /已保存/u);

  console.log('STEP formal chapter2');
  await page.locator('.wb-axis .chapter-tab').nth(1).click();
  await page.waitForFunction(() => document.querySelector('.wb-wide-title')?.textContent.includes('第 2 章的写作准备'));
  assert.match(await page.locator('.wb-body-title').textContent(), /第 2 章/u);
  await page.locator('[data-wb-form="outline"] [name="wbWritingBrief"]').fill('保持雾夜冷色调，先写潮声再写人物对话。');
  await page.locator('.wb-save').click();
  await page.locator('#toast').filter({ hasText: /已保存并应用/u }).waitFor();
  savedFormal = await loadBook(page, '写作台·规划书');
  assert.equal(savedFormal.production.plan.outlines[1].writingBrief, '保持雾夜冷色调，先写潮声再写人物对话。');
  await page.locator('.wb-axis .chapter-tab').first().click();
  await page.waitForFunction(() => document.querySelector('.wb-wide-title')?.textContent.includes('第 1 章的写作准备'));
  assert.equal(await page.locator('[data-wb-form="outline"] [name="wbBeat"]').inputValue(), '林晚在旧灯塔发现潮汐表背面的刻痕。', '切回本章读取已保存的写作准备');
  assert.equal(await page.locator('[data-wb-form="world"] [name="bookGenre"]').inputValue(), '悬疑推理', '全书共用字段切章读取');
  assert.equal(await page.locator('[data-wb-form="world"] textarea[name="entryDesc:' + entryId + '"]').inputValue(), '旧灯塔与潮汐表共同记录了失落的航线。');
  assert.match(await page.locator('.wb-group[data-wb-group="continuity"]').innerText(), /本章正文已变化，可点顶部「AI 重读」整理写作准备/u);
  assert.equal(await page.locator('.topbar [data-action="prep-reread"]').count(), 1, '顶栏纸外全局 AI 重读入口可达');

  // 自动提取、章节操作与次级抽屉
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
  await page.locator('.wb-thumb-back').click();
  await waitMode(page, 'body');
  await waitStable(page);
  await page.locator('[data-action="wb-console-toggle"]').click();
  assert.match(await page.locator('.ai-control').innerText(), /章节操作|整章重写/u);
  await page.locator('[data-action="wb-console-close"]').click();
  await page.waitForFunction(() => !document.querySelector('.wb-console-open'));
  assert.match(await page.locator('.wb-body-actions .wb-review').innerText(), /和 AI 改稿/u);
  assert.match(await page.locator('.wb-body-tools').innerText(), /章节资料/u, '次级工具条在纸外顶部');
  assert.ok((await page.locator('.wb-body-actions [data-action="review-toggle"]').count()) === 1, '常驻唯一和 AI 改稿入口');
  assert.equal(await page.locator('.paper button, .paper-toolbar, .paper .review-notice').count(), 0, '纸面内只有正文文字，没有按钮、工具条与提示条');

  // 目录跳转截图（正式档）
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  await page.locator('.wb-bm-item[data-value="people"]').click();
  await page.waitForFunction(() => document.querySelector('#wb-bm-progress')?.textContent.includes('03 / 06 人物与关系'));
  await page.waitForTimeout(550);
  await shot(page, 'axis-prep-1424x921-bookmark-03.png');
  await page.locator('.wb-bm-item[data-value="continuity"]').click();
  await page.waitForFunction(() => document.querySelector('#wb-bm-progress')?.textContent.includes('04 / 06 伏笔与承接'));
  await page.waitForTimeout(550);
  await shot(page, 'axis-prep-1424x921-bookmark-04.png');

  // ── 响应式四档：1424 / 1100 / 960 / 760 ──
  console.log('STEP responsive');
  const sizes = [[1100, 921], [960, 900], [760, 900]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(420);
    if ((await layout(page)).mode !== 'prep') {
      await page.locator('[data-action="wb-prep-open"]').click();
      await waitMode(page, 'prep');
      await waitStable(page);
    }
    const prep = await assertNoOverflow(page, width + ' 准备模式');
    await assertReadable(page, width + ' 准备模式');
    const bmNarrow = await page.locator('.wb-bookmarks .wb-bm-item').evaluateAll((nodes) => nodes.map((node) => { const b = node.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }));
    assert.ok(bmNarrow.every(([w, h]) => w >= 43 && h >= 43), width + ' 目录项点击区仍约 44×44：' + JSON.stringify(bmNarrow));
    if (width === 960 || width === 760) {
      const state = await page.locator('.wb-axis .chapter-row-state').first().evaluate((node) => { const s = getComputedStyle(node); return { wordBreak: s.wordBreak, sw: node.scrollWidth, cw: node.clientWidth, text: node.textContent }; });
      assert.equal(state.wordBreak, 'keep-all', width + ' 状态整词不拆：' + JSON.stringify(state));
      assert.ok(state.sw <= state.cw + 1, width + ' 状态不横向溢出：' + JSON.stringify(state));
    }
    if (width === 1100) {
      assert.ok(Math.abs(prep.prep.w - 708) <= 3, '1100 准备弹性 708：' + JSON.stringify(prep));
      assert.ok(Math.abs(prep.axis.w - 172) <= 2, '1100 目录 172：' + JSON.stringify(prep.axis));
      assert.ok(Math.abs(prep.body.w - 180) <= 3, '1100 缩略卡 180：' + JSON.stringify(prep.body));
      assert.ok(Math.abs(prep.bookmarks.w - 50) <= 1, '1100 目录条 50：' + JSON.stringify(prep.bookmarks));
      assert.equal(await page.locator('.wb-thumb-excerpt').count(), 0, '1100 不再渲染旧缩略摘要');
      assert.equal(await page.locator('.wb-thumb-card').evaluate((node) => getComputedStyle(node).flexDirection), 'column', '1100 缩略为竖向卡片');
      assert.equal(await page.locator('.wb-thumb-progress').isVisible(), true, '1100 缩略卡保留进度条');
    }
    if (width === 960 || width === 760) {
      const expectPrep = width - 16 - 8 - 152;
      assert.ok(Math.abs(prep.prep.w - expectPrep) <= 3, width + ' 两栏准备 ' + expectPrep + '：' + JSON.stringify(prep));
      assert.ok(Math.abs(prep.axis.w - 152) <= 2, width + ' 目录 152：' + JSON.stringify(prep.axis));
      assert.ok(Math.abs(prep.body.w - (width - 16)) <= 3, width + ' 底部条横跨两栏：' + JSON.stringify(prep.body));
      assert.ok(Math.abs(prep.body.h - 52) <= 2, width + ' 底部条 52px：' + JSON.stringify(prep.body));
      assert.ok(prep.body.y >= prep.prep.bottom + 4 && prep.body.x <= prep.prep.x + 1, width + ' 底部条位于两栏下方：' + JSON.stringify(prep.body));
      assert.equal(await page.locator('.wb-body').isVisible(), true, width + ' 底部条可见');
      assert.equal(await page.locator('.wb-body-full').isVisible(), false, width + ' 正文完整视图仍隐藏');
      assert.equal(await page.locator('.wb-body-thumb').isVisible(), true, width + ' 缩略底部条可见');
      assert.equal(await page.locator('.wb-thumb-card').evaluate((node) => getComputedStyle(node).flexDirection), 'row', width + ' 底部条横向排列');
      assert.ok(Math.abs(prep.bookmarks.w - 50) <= 1);
      assert.equal(await page.locator('.wb-bookmarks .wb-bm-item').evaluateAll((nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)), true, width + ' 目录条不换行溢出');
      const barOverflow = await page.locator('.wb-body-thumb').evaluate((node) => ({ sw: node.scrollWidth, cw: node.clientWidth, overflowY: getComputedStyle(node).overflowY }));
      assert.ok(barOverflow.sw <= barOverflow.cw + 1, width + ' 底部条不横向溢出：' + JSON.stringify(barOverflow));
    }
    if (width === 760) {
      await page.locator('.wb-axis .chapter-tab').nth(1).click();
      await page.waitForFunction(() => document.querySelector('.wb-wide-title')?.textContent.includes('第 2 章的写作准备'));
      await page.locator('.wb-axis .chapter-tab').first().click();
      await page.waitForFunction(() => document.querySelector('.wb-wide-title')?.textContent.includes('第 1 章的写作准备'));
    }
    await shot(page, 'axis-prep-' + width + 'x' + height + '.png');
    await page.locator('.wb-thumb-back').click();
    await waitMode(page, 'body');
    await waitStable(page);
    const body = await assertNoOverflow(page, width + ' 正文模式');
    await assertReadable(page, width + ' 正文模式');
    if (width === 1100) {
      assert.ok(Math.abs(body.prep.w - 176) <= 2, '1100 正文准备 176：' + JSON.stringify(body));
      assert.ok(Math.abs(body.axis.w - 184) <= 2);
      assert.ok(Math.abs(body.body.w - 696) <= 4);
    }
    if (width === 960) {
      assert.ok(Math.abs(body.prep.w - 160) <= 2, '960 正文准备 160：' + JSON.stringify(body));
      assert.ok(Math.abs(body.axis.w - 168) <= 2);
      assert.ok(Math.abs(body.body.w - 596) <= 4);
    }
    if (width === 760) {
      assert.ok(Math.abs(body.prep.w - 144) <= 2, '760 正文准备 144：' + JSON.stringify(body));
      assert.ok(Math.abs(body.axis.w - 152) <= 2);
      assert.ok(Math.abs(body.body.w - 432) <= 4, '760 正文纸面仍可读：' + JSON.stringify(body));
      assert.equal(await page.locator('.wb-prep-narrow').isVisible(), true, '760 正文模式仍三栏');
    }
    if (width === 960 || width === 760) {
      const narrow = await page.evaluate(() => {
        const pick = (selector) => {
          const node = document.querySelector(selector);
          const s = getComputedStyle(node);
          const b = node.getBoundingClientRect();
          return { wordBreak: s.wordBreak, lineHeight: parseFloat(s.lineHeight), height: b.height, sw: node.scrollWidth, cw: node.clientWidth };
        };
        return { save: pick('.wb-narrow-save'), sub: pick('.wb-narrow-sub'), brief: pick('.wb-rail-brief'), title: pick('.wb-narrow-title') };
      });
      for (const [name, value] of Object.entries(narrow)) assert.equal(value.wordBreak, 'keep-all', width + ' ' + name + ' 整词换行：' + JSON.stringify(value));
      assert.ok(narrow.save.height <= narrow.save.lineHeight * 2 + 1, width + ' 窄栏页脚最多两行：' + JSON.stringify(narrow.save));
      assert.ok(narrow.save.sw <= narrow.save.cw + 1 && narrow.sub.sw <= narrow.sub.cw + 1 && narrow.brief.sw <= narrow.brief.cw + 1 && narrow.title.sw <= narrow.title.cw + 1, width + ' 窄栏文字不横向溢出：' + JSON.stringify(narrow));
    }
    await shot(page, 'axis-body-' + width + 'x' + height + '.png');
  }
  await page.setViewportSize({ width: 1424, height: 921 });
  await page.waitForTimeout(300);

  // ── 写作准备展开态实现截图与窄屏核对：1424 / 1200 / 760 / 360 ──
  console.log('STEP prep expanded layout shots');
  await page.locator('[data-action="wb-prep-open"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  const longBeat = '林晚在旧灯塔里翻到父亲留下的潮汐表，表页背面写着一串名字。'.repeat(14);
  await page.locator('[data-wb-form="outline"] [name="wbBeat"]').fill(longBeat);
  await page.locator('.wb-save').click();
  await page.locator('#toast').filter({ hasText: /已保存并应用/u }).waitFor();
  await settle(page);
  await page.waitForFunction(() => { const t = document.getElementById('toast'); return !t || !t.textContent.trim() || t.hidden || getComputedStyle(t).opacity === '0' || t.getBoundingClientRect().height <= 1; }, null, { timeout: 9000 }).catch(() => {});
  await page.evaluate(() => { const s = document.querySelector('.wb-scroll'); if (s) s.scrollTop = 0; });
  await waitStable(page);
  const beatGrow = await page.locator('#wb-outline-beat').evaluate((node) => { const s = getComputedStyle(node); return { h: Math.round(node.getBoundingClientRect().height), maxH: s.maxHeight, fs: s.fieldSizing || s.getPropertyValue('field-sizing') || '', sw: node.scrollWidth, cw: node.clientWidth }; });
  assert.ok(beatGrow.h >= 136 && beatGrow.h <= 340, '长文本字段渐进增高且不超过上限：' + JSON.stringify(beatGrow));
  await implShot(page, 'prep-1424.png');
  const warmCheck = async (label) => {
    const found = await page.evaluate(() => {
      const banned = new Set(['rgb(240, 238, 235)', 'rgb(251, 250, 247)', 'rgb(255, 253, 249)', 'rgb(247, 244, 238)', 'rgb(251, 249, 245)', 'rgb(241, 238, 232)', 'rgb(237, 234, 229)', 'rgb(236, 217, 184)', 'rgb(122, 87, 41)', 'rgb(255, 253, 251)', 'rgb(250, 248, 244)', 'rgb(244, 242, 238)', 'rgb(250, 248, 243)', 'rgb(245, 241, 232)', 'rgb(251, 246, 236)']);
      const bad = [];
      for (const el of document.querySelectorAll('.wb, .wb *')) {
        const s = getComputedStyle(el);
        for (const key of ['backgroundColor', 'color', 'borderTopColor', 'borderBottomColor', 'borderLeftColor', 'borderRightColor']) if (banned.has(s[key])) { bad.push({ cls: typeof el.className === 'string' ? el.className : el.tagName, key, value: s[key] }); break; }
      }
      return bad.slice(0, 10);
    });
    assert.equal(found.length, 0, label + ' 不残留旧暖色：' + JSON.stringify(found));
  };
  await warmCheck('1424 写作准备');
  const phColor = await page.evaluate(() => getComputedStyle(document.querySelector('#directory-search'), '::placeholder').color);
  assert.equal(phColor, 'rgb(86, 94, 112)', '搜索框占位文字使用 muted 提高对比度：' + phColor);
  for (const width of [1200, 760, 360]) {
    await page.setViewportSize({ width, height: width === 1200 ? 900 : width === 760 ? 900 : 720 });
    await page.waitForTimeout(460);
    await page.evaluate(() => { const s = document.querySelector('.wb-scroll'); if (s) s.scrollTop = 0; });
    const m = await assertNoOverflow(page, width + ' 写作准备展开');
    await assertReadable(page, width + ' 写作准备展开');
    await warmCheck(width + ' 写作准备');
    if (width === 1200) {
      assert.ok(Math.abs(m.prep.w - 808) <= 3, '1200 准备 808：' + JSON.stringify(m));
      assert.ok(Math.abs(m.axis.w - 172) <= 2 && Math.abs(m.body.w - 180) <= 3, '1200 目录 172 / 缩略 180：' + JSON.stringify(m));
      await implShot(page, 'prep-1200.png');
    } else if (width === 760) {
      assert.ok(Math.abs(m.prep.w - 584) <= 3 && Math.abs(m.axis.w - 152) <= 2 && Math.abs(m.body.w - 744) <= 3 && Math.abs(m.body.h - 52) <= 2, '760 两栏 584/152 + 52 底部条：' + JSON.stringify(m));
      await implShot(page, 'prep-760.png');
    } else {
      const narrow = await page.evaluate(() => {
        const box = (sel) => { const n = document.querySelector(sel); if (!n) return null; const b = n.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
        return { prep: box('.wb-prep'), axis: box('.wb-axis'), body: box('.wb-body'), fold: box('.wb-axis-fold'), head: box('.wb-axis-head'), modeVisible: getComputedStyle(document.querySelector('.wb-thumb-head')).display !== 'none' };
      });
      assert.ok(narrow.axis.h === 44 && narrow.fold && narrow.modeVisible === false, '360 目录折叠为 44px 顶部条并优先隐藏模式 chip：' + JSON.stringify(narrow));
      assert.ok(narrow.prep.w >= 340 && narrow.body.w >= 340 && narrow.body.y >= narrow.prep.y + narrow.prep.h + 4, '360 真正单列：' + JSON.stringify(narrow));
      await implShot(page, 'prep-360-collapsed.png');
      await page.locator('.wb-axis-fold').click();
      await page.waitForTimeout(120);
      const expanded = await page.evaluate(() => { const a = document.querySelector('.wb-axis').getBoundingClientRect(); const btn = document.querySelector('.wb-axis-fold'); return { h: Math.round(a.height), expanded: btn.getAttribute('aria-expanded'), label: btn.textContent }; });
      assert.ok(expanded.h > 44 && expanded.expanded === 'true' && expanded.label === '收起目录', '360 顶部条可展开目录：' + JSON.stringify(expanded));
      await assertNoOverflow(page, '360 目录展开');
      await implShot(page, 'prep-360.png');
      await page.locator('.wb-axis-fold').click();
      await page.waitForTimeout(100);
    }
  }
  await page.setViewportSize({ width: 1424, height: 921 });
  await page.waitForTimeout(460);

  console.log('STEP responsive done');
  // ── 迁书归档：主结构回归写作准备 + 正文，旧书参考只读收进右上角抽屉 ──
  await goHome(page);
  await openHomeProject(page, '写作台·迁书归档');
  await page.locator('.wb').waitFor();
  await waitMode(page, 'body');
  assert.equal(await page.locator('#migration-card').count(), 0, '归档后不再占主区');
  assert.match(await page.locator('.archive-btn').innerText(), /旧书参考\s*已归档/u);
  assert.doesNotMatch(await page.locator('.wb-prep').innerText(), /旧书原文与分章索引/u);
  await page.locator('.archive-btn').click();
  await page.locator('.wb-archive-drawer').waitFor();
  const archiveText = await page.locator('.wb-archive-drawer').innerText();
  for (const text of ['旧书原文与分章索引', '旧书分析（AI 读书）', '蓝图映射与新书设定', '保留的旧书数据（只读）', '旧账本的缺页']) assert.ok(archiveText.includes(text), text);
  await shot(page, 'archive-1424x921.png');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.wb-archive-drawer'));
  await page.locator('.wb-rail-item[data-value="extras"]').click();
  await waitMode(page, 'prep');
  await waitStable(page);
  assert.match(await page.locator('.wb-group[data-wb-group="extras"]').innerText(), /来自旧书蓝图/u);
  assert.match(await page.locator('.wb-group[data-wb-group="extras"]').innerText(), /旧书第 1–3 章/u);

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
  await shot(page, 'migration-active-1424x921.png');

  assert.equal(consoleErrors.length, 0, consoleErrors.slice(0, 3).join(' | '));
  console.log('✓ 写作台 E2E 全部通过，截图输出到 ' + shots);
} catch (error) {
  try { await page.screenshot({ path: path.join(shots, 'failure.png'), animations: 'disabled' }); } catch {}
  console.error('✗ 写作台 E2E 失败：' + (error?.stack || error));
  try { console.error('STATE', JSON.stringify({ home: await page.locator('.home').count(), toast: await page.locator('#toast').innerText(), top: (await page.locator('.topbar').innerText()).slice(0, 120), mode: await page.locator('.wb').getAttribute('data-wb-mode'), scroll: await page.evaluate(() => { const s = document.querySelector('.wb-scroll'); if (!s) return null; const sr = s.getBoundingClientRect(); return { top: s.scrollTop, height: s.clientHeight, scrollHeight: s.scrollHeight, groups: [...document.querySelectorAll('.wb-scroll [data-wb-group]')].map((g) => ({ id: g.dataset.wbGroup, open: g.classList.contains('is-open'), top: Math.round(g.getBoundingClientRect().top - sr.top) })), progress: document.querySelector('#wb-bm-progress')?.textContent }; }) })); } catch (e) { console.error('STATE-ERR', e.message); }
  process.exitCode = 1;
} finally {
  try { await stopApp(app); } finally { cleanup(); }
}

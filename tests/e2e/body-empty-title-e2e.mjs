// 新建作品首屏写作准备、准备区主按钮直接生成、六组资料手动写入与正文空状态/纸面纯净验收。
// 隔离 profile + 主进程桩模型，不读 .env、真实密钥或默认数据目录，不跑 test:live。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject } from '../fixtures/desktop-work.mjs';
import { launch, stopApp } from './helpers/formal-chain.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = path.join(root, 'tests', 'artifacts', 'body-empty-title-fix');
fs.mkdirSync(shots, { recursive: true });
const { dir, cleanup } = trialTemp(root, 'body-empty-title-e2e-');
const consoleErrors = [];
let app = null;
let page = null;
let load = null;
let until = null;

const setSize = async (width, height) => {
  await page.setViewportSize({ width, height });
  await page.waitForFunction((size) => innerWidth === size.width && innerHeight === size.height, { width, height });
  await page.waitForTimeout(240);
};
const shot = (name) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });
const smallText = () => page.evaluate(() => {
  const bad = [];
  const roots = [document.querySelector('.wb'), document.querySelector('.topbar'), document.querySelector('.bottom-bar')].filter(Boolean);
  for (const rootNode of roots) for (const el of rootNode.querySelectorAll('*')) {
    const own = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent.trim()).join('');
    if (!own) continue;
    let hidden = false;
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) { hidden = true; break; }
    }
    if (hidden) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size < 12.9) bad.push({ text: own.slice(0, 24), size, cls: typeof el.className === 'string' ? el.className : el.tagName });
  }
  return bad.slice(0, 10);
});
const overflow = () => page.evaluate(() => {
  const main = document.querySelector('#main');
  const wb = document.querySelector('.wb');
  const wide = document.querySelector('.wb-prep-wide');
  const wideVisible = Boolean(wide && getComputedStyle(wide).visibility !== 'hidden');
  return {
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    main: main ? main.scrollWidth - main.clientWidth : 0,
    wb: wb ? wb.scrollWidth - wb.clientWidth : 0,
    wide: wideVisible ? wide.scrollWidth - wide.clientWidth : 0,
  };
});
const assertReadable = async (label) => {
  const bad = await smallText();
  assert.equal(bad.length, 0, label + ' 可见文字不小于 13px：' + JSON.stringify(bad));
  const o = await overflow();
  assert.ok(o.doc <= 1 && o.main <= 1 && o.wb <= 1 && o.wide <= 1, label + ' 无横向溢出 ' + JSON.stringify(o));
};
const firstScreen = () => page.evaluate(() => {
  const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const wide = document.querySelector('.wb-prep-wide');
  const scroll = document.querySelector('.wb-scroll');
  const btn = document.querySelector('.wb-prep-start [data-action="wb-prep-start"]');
  const bodyFull = document.querySelector('.wb-body-full');
  const thumb = document.querySelector('.wb-body-thumb');
  return {
    mode: document.querySelector('.wb')?.dataset.wbMode ?? '',
    wideHidden: wide?.getAttribute('aria-hidden'),
    wideVisible: Boolean(wide && wide.getClientRects().length && getComputedStyle(wide).visibility !== 'hidden'),
    start: rect('.wb-prep-start'), button: rect('.wb-prep-start [data-action="wb-prep-start"]'),
    buttonText: btn?.innerText ?? '', buttonDisabled: Boolean(btn?.disabled),
    scrollTop: scroll?.scrollTop ?? 0, innerWidth, innerHeight,
    bodyFullVisibility: bodyFull ? getComputedStyle(bodyFull).visibility : '',
    thumbVisibility: thumb ? getComputedStyle(thumb).visibility : '',
  };
});
const fillDialog = async (fields) => {
  for (const [name, value] of Object.entries(fields)) {
    const node = page.locator('#dialog[open] [name="' + name + '"]');
    const tag = await node.evaluate((el) => el.tagName);
    if (tag === 'SELECT') await node.selectOption(value);
    else await node.fill(value);
  }
  await page.locator('#dialog[open] button[type="submit"]').click();
  await page.locator('#dialog[open]').waitFor({ state: 'hidden' });
};
const savePrep = async (probe, what) => {
  await page.locator('[data-action="wb-save-prep"]').click();
  await until(probe, what);
};

try {
  const first = await launch(dir);
  app = first.app; page = first.page; load = first.load; until = first.until;
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.waitForSelector('.home', { timeout: 30000 });
  await setSize(1424, 921);

  // ── 新建作品：默认首屏为写作准备展开态，顶部主按钮可见可点 ──
  await page.click('.home [data-action="new-project"]');
  const dialog = page.getByRole('dialog', { name: '新建作品' });
  await dialog.locator('[name="chapterCount"][value="formal20"]').check();
  await dialog.locator('[data-create-next]').click();
  await dialog.locator('.step[data-step="info"]').waitFor();
  await dialog.locator('[name="title"]').fill('首屏与手写验收');
  await dialog.locator('[name="genre"]').fill('悬疑');
  await dialog.locator('[name="premise"]').fill('选择的代价');
  await dialog.getByRole('button', { name: '新建作品', exact: true }).click();
  await page.locator('.wb').waitFor();
  await until(() => load()?.title === '首屏与手写验收', '新作品没有落库');
  const created = load();
  const ch0 = created.chapters[0];
  assert.equal(await page.locator('.wb').getAttribute('data-wb-mode'), 'prep', '新建作品默认进入写作准备模式');
  for (const [width, height] of [[1424, 921], [760, 900]]) {
    await setSize(width, height);
    const info = await firstScreen();
    assert.equal(info.mode, 'prep', width + ' 首屏为写作准备模式');
    assert.equal(info.wideVisible, true, width + ' 写作准备展开可见');
    assert.equal(info.buttonText, '开始生成写作准备', width + ' 首屏主按钮文案');
    assert.equal(info.buttonDisabled, false, width + ' 首屏主按钮可点');
    assert.ok(info.start && info.button, width + ' 主按钮条与按钮存在');
    assert.ok(info.button.top >= 0 && info.button.bottom <= info.innerHeight && info.button.left >= 0 && info.button.right <= info.innerWidth, width + ' 主按钮首屏无需滚动可见 ' + JSON.stringify({ button: info.button, vh: info.innerHeight }));
    assert.ok(info.start.top >= 0 && info.start.bottom <= info.innerHeight, width + ' 主按钮条在首屏内');
    assert.ok(info.button.left >= info.start.left - 1 && info.button.right <= info.start.right + 1, width + ' 主按钮在准备区宽度内');
    assert.equal(info.scrollTop, 0, width + ' 首屏未滚动');
    assert.equal(info.bodyFullVisibility, 'hidden', width + ' 正文编辑区不主导首屏');
    assert.equal(info.thumbVisibility, 'visible', width + ' 正文缩略可见');
    await assertReadable('新建作品首屏 ' + width);
    await shot('after-new-project-prep-' + width + '.png');
  }
  await setSize(1424, 921);

  // ── 六组资料手动写入并保存（不调用 AI）──
  await page.locator('#wb-outline-title').fill('手写第一章');
  await page.locator('#wb-outline-beat').fill('许灯在码头核对交接簿，发现缺页。');
  await page.locator('#wb-outline-brief').fill('克制悬疑，先铺线索。');
  await savePrep(() => load().production.pendingPlan?.outlineEdits?.[ch0.id]?.title === '手写第一章', '手写章纲保存');
  await page.locator('#wb-book-premise').fill('新的主题：选择的代价');
  await savePrep(() => load().premise === '新的主题：选择的代价', '作品主题保存');

  await page.locator('[data-action="prep-edit"][data-kind="world-entry-new"][data-group="世界观"]').click();
  await page.locator('#dialog[open]').waitFor();
  await fillDialog({ name: '潮门港', description: '开闸须双人签章，越权即停职。' });
  await until(() => load().production.pendingPlan?.world?.entries?.some((row) => row.name === '潮门港'), '手写世界设定保存');

  await page.locator('[data-action="wb-toggle-group"][data-value="people"]').click();
  for (const [name, description] of [['许灯', '港务抄写员，想保住交接记录。'], ['宁舟', '值班长，想在闭港前避免事故。']]) {
    await page.locator('[data-action="prep-edit"][data-kind="world-entry-new"][data-group="人物"]').click();
    await page.locator('#dialog[open]').waitFor();
    await fillDialog({ name, description });
    await until(() => load().production.pendingPlan?.world?.entries?.some((row) => row.name === name), '手写人物保存 ' + name);
  }
  await page.locator('[data-action="prep-edit"][data-kind="world-relation-new"]').click();
  await page.locator('#dialog[open]').waitFor();
  await fillDialog({ label: '共同值守', description: '前期依规互相监督。' });
  await until(() => load().production.pendingPlan?.world?.relations?.some((row) => row.label === '共同值守'), '手写人物关系保存');

  await page.locator('[data-action="wb-toggle-group"][data-value="continuity"]').click();
  await page.locator('[data-action="prep-edit"][data-kind="timeline-thread-new"]').click();
  await page.locator('#dialog[open]').waitFor();
  await fillDialog({ title: '缺页的交接簿', clue: '账本少了第七页', secret: '第七页被主角藏起', closureIntent: 'carry' });
  await until(() => load().production.pendingPlan?.timeline?.threads?.some((row) => row.title === '缺页的交接簿'), '手写伏笔保存');

  await page.locator('[data-action="wb-toggle-group"][data-value="rules"]').click();
  await page.locator('[data-action="rules-open"]').click();
  await page.locator('[data-action="rule-new"]').click();
  await page.locator('#rule-draft').fill('对白里的情绪只用动作和停顿表现。');
  assert.equal(await page.locator('#rule-draft').inputValue(), '对白里的情绪只用动作和停顿表现。', '写作规则可直接手写输入');
  assert.equal(await page.locator('[data-action="rule-save"]').isEnabled(), true, '无模型/离线时规则保存按钮直接可用');
  await page.locator('[data-action="rule-save"]').click();
  await until(() => (load().rules?.items ?? []).some((row) => row.text === '对白里的情绪只用动作和停顿表现。' && row.enabled === true), '手写写作规则保存');
  await page.locator('[data-action="rule-new"]').click();
  await page.locator('#rule-draft').fill('停用的规则不进入生成输入。');
  await page.locator('[data-action="rule-save"]').click();
  await until(() => (load().rules?.items ?? []).some((row) => row.text === '停用的规则不进入生成输入。'), '第二条手写规则保存');
  const secondRuleCard = page.locator('.rules-card').filter({ hasText: '停用的规则不进入生成输入。' });
  await secondRuleCard.locator('[data-action="rule-toggle"]').click();
  await until(() => (load().rules?.items ?? []).find((row) => row.text === '停用的规则不进入生成输入。')?.enabled === false, '规则停用保存');
  const firstRuleCard = page.locator('.rules-card').filter({ hasText: '对白里的情绪只用动作和停顿表现。' });
  await firstRuleCard.locator('[data-action="rule-edit"]').click();
  await page.locator('#rule-draft').fill('对白里的情绪只用动作和停顿表现，不写解释。');
  assert.equal(await page.locator('[data-action="rule-save"]').isEnabled(), true, '编辑已有规则也可直接保存');
  await page.locator('[data-action="rule-save"]').click();
  await until(() => (load().rules?.items ?? []).some((row) => row.text === '对白里的情绪只用动作和停顿表现，不写解释。' && row.enabled === true), '手写规则编辑保存');
  await shot('after-manual-rules-1424.png');
  await page.locator('[data-action="rules-close"]').click();
  await page.waitForFunction(() => !document.querySelector('#rules-dialog') || document.querySelector('#rules-dialog').getAttribute('open') === null);

  await page.locator('[data-action="wb-toggle-group"][data-value="extras"]').click();
  await page.locator('[data-action="techniques-open"]').click();
  assert.equal(await page.locator('#techniques-dialog [data-action="technique-card-new"]').isVisible(), true, '补充参考入口直接打开手工技法卡');
  await page.locator('#techniques-dialog [data-action="technique-card-new"]').click();
  await page.locator('#techniques-dialog [name="card-title"]').fill('章尾留钩');
  await page.locator('#techniques-dialog [name="card-type"]').fill('悬念');
  await page.locator('#techniques-dialog [data-action="technique-card-save"]').click();
  await until(() => (load().techniques?.cards ?? []).some((card) => card.title === '章尾留钩'), '手写补充参考技法卡保存');
  await page.locator('#techniques-dialog .technique-card [data-action="technique-card-edit"]').first().click();
  await page.locator('#techniques-dialog [name="card-title"]').fill('章尾留钩·改');
  await page.locator('#techniques-dialog [data-action="technique-card-save"]').click();
  await until(() => (load().techniques?.cards ?? []).some((card) => card.title === '章尾留钩·改'), '手写补充参考技法卡编辑保存');
  const cardToggle = page.locator('#techniques-dialog .technique-card [data-action="technique-card-toggle"]').first();
  await cardToggle.click();
  await until(() => load().techniques?.cards?.find((card) => card.title === '章尾留钩·改')?.enabled === false, '补充参考技法卡停用');
  await cardToggle.click();
  await until(() => load().techniques?.cards?.find((card) => card.title === '章尾留钩·改')?.enabled === true, '补充参考技法卡启用');
  await shot('after-manual-supplement-1424.png');
  await page.locator('#techniques-dialog [data-action="techniques-close"]').click();
  await page.waitForFunction(() => !document.querySelector('#techniques-dialog[open]'));

  await assertReadable('手动写入后的写作准备 1424');
  await shot('after-manual-prep-1424.png');
  await setSize(760, 900);
  await assertReadable('手动写入后的写作准备 760');
  await shot('after-manual-prep-760.png');

  // ── 重开应用：已有作品默认正文模式；未准备完成时空状态在纸外，标题只出现一次 ──
  await stopApp(app);
  const second = await launch(dir);
  app = second.app; page = second.page; load = second.load; until = second.until;
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, '首屏与手写验收');
  await page.locator('.wb').waitFor();
  const reopened = load();
  assert.ok((reopened.rules?.items ?? []).some((row) => row.text === '对白里的情绪只用动作和停顿表现，不写解释。' && row.enabled === true), '重开后启用的手写规则仍在');
  assert.ok((reopened.rules?.items ?? []).some((row) => row.text === '停用的规则不进入生成输入。' && row.enabled === false), '重开后停用的手写规则状态仍在');
  assert.ok((reopened.techniques?.cards ?? []).some((card) => card.title === '章尾留钩·改' && card.enabled === true), '重开后手写补充参考仍在');
  assert.equal(await page.locator('.wb').getAttribute('data-wb-mode'), 'body', '已有作品打开仍为正文模式');
  assert.equal(await page.locator('.wb-body-empty').count(), 1, '未准备完成显示正文空状态');
  assert.equal(await page.locator('.wb .paper').count(), 0, '未生成章节不渲染纸面');
  assert.equal(await page.locator('.wb-body-editor h1, .wb-body-editor h2').count(), 0, '正文区不重复章号/标题');
  assert.equal(await page.locator('#chapter-heading').count(), 1, '章节标题只在顶部出现一次');
  assert.match(await page.locator('.wb-body-empty').innerText(), /写作准备尚未完成或正在更新，完成后即可生成正文。/);
  assert.equal(await page.locator('.wb-body-empty [data-action="wb-prep-open"]').isVisible(), true, '纸外空状态有前往写作准备入口');
  for (const [width, height] of [[1424, 921], [760, 900]]) {
    await setSize(width, height);
    const geo = await page.evaluate(() => {
      const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
      const ws = r('.prep-locked .paper-workspace');
      const card = r('.wb-body-empty');
      const wsStyle = document.querySelector('.prep-locked .paper-workspace') ? getComputedStyle(document.querySelector('.prep-locked .paper-workspace')) : null;
      return { ws, card, padTop: wsStyle ? parseFloat(wsStyle.paddingTop) : 0, padLeft: wsStyle ? parseFloat(wsStyle.paddingLeft) : 0, wsOverflow: (() => { const el = document.querySelector('.prep-locked .paper-workspace'); return el ? el.scrollWidth - el.clientWidth : 0; })() };
    });
    assert.ok(geo.ws && geo.card, width + ' 空状态与工作区存在');
    assert.ok(geo.card.top >= geo.ws.top + geo.padTop - 1 && geo.card.bottom <= geo.ws.bottom - geo.padTop + 1, width + ' 空状态上下留白正常 ' + JSON.stringify(geo));
    assert.ok(Math.abs((geo.card.left + geo.card.right) / 2 - (geo.ws.left + geo.ws.right) / 2) <= 2, width + ' 空状态水平居中不贴边 ' + JSON.stringify(geo));
    assert.ok(geo.card.left >= geo.ws.left + geo.padLeft - 1, width + ' 空状态不贴工作区左缘');
    assert.ok(geo.wsOverflow <= 1, width + ' 空状态工作区无横向溢出');
    await assertReadable('未准备完成正文空状态 ' + width);
    await shot('after-locked-empty-' + width + '.png');
  }
  await setSize(1424, 921);

  // ── 进入写作准备：手写内容仍在；点击顶部主按钮直接启动既有生成流程 ──
  await page.locator('.wb-body-empty [data-action="wb-prep-open"]').click();
  await page.waitForFunction(() => document.querySelector('.wb')?.dataset.wbMode === 'prep' && getComputedStyle(document.querySelector('.wb-prep-wide')).visibility === 'visible');
  assert.equal(await page.locator('#wb-outline-title').inputValue(), '手写第一章', '重开后手写章纲仍在');
  assert.match(await page.locator('.wb-prep-wide').innerText(), /潮门港|许灯/u, '重开后手写世界仍在');
  await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'slow'; });
  await page.locator('.wb-prep-start [data-action="wb-prep-start"]').click();
  await page.locator('#toast').filter({ hasText: '已开始：准备第' }).waitFor();
  await until(() => load().production.preparation?.state === 'running', '主按钮没有启动既有准备流程');
  await page.locator('.wb-prep-start .wb-prep-start-title').filter({ hasText: '正在生成写作准备' }).waitFor();
  assert.equal(await page.locator('.wb-prep-start [data-action="wb-prep-start"]').isDisabled(), true, '生成中主按钮禁用');
  assert.equal(await page.locator('.wb-prep-start [data-action="production-pause"]').isVisible(), true, '生成中可暂停');
  await page.locator('.wb-prep-start-progress').waitFor();
  await shot('after-prep-running-1424.png');
  await until(() => load().production.phase === 'ready' && load().production.planVersion === 1, '连续准备没有跑到自动应用', 120000);
  await page.locator('#toast').filter({ hasText: '全部基础内容已生成并应用' }).waitFor();
  const applied = load();
  assert.equal(applied.production.plan.outlines[0].title, '手写第一章', '生成后手写章纲未被覆盖');
  assert.equal(applied.production.plan.outlines[0].beat, '许灯在码头核对交接簿，发现缺页。');
  assert.ok(applied.production.plan.outlines[1].title, '其余章节由既有流程补齐');
  assert.ok(applied.entries.some((row) => row.name === '潮门港') && applied.entries.some((row) => row.name === '许灯') && applied.entries.some((row) => row.name === '宁舟'), '手写人物与世界进入作品');
  assert.ok(applied.relations.some((row) => row.label === '共同值守'), '手写人物关系进入作品');
  assert.ok(applied.threads.some((row) => row.title === '缺页的交接簿'), '手写伏笔进入作品');
  assert.ok((applied.rules?.items ?? []).some((row) => row.text === '对白里的情绪只用动作和停顿表现，不写解释。' && row.enabled === true), '手写并启用的规则保留');
  assert.ok((applied.rules?.items ?? []).some((row) => row.text === '停用的规则不进入生成输入。' && row.enabled === false), '停用规则状态保留');
  assert.ok((applied.techniques?.cards ?? []).some((card) => card.title === '章尾留钩·改' && card.enabled === true), '手写补充参考技法卡保留');
  await page.locator('.wb-prep-start .wb-prep-start-title').filter({ hasText: '写作准备已生成' }).waitFor();
  assert.match(await page.locator('.wb-prep-start').innerText(), /重新生成写作准备/);
  for (const [width, height] of [[1424, 921], [760, 900]]) {
    await setSize(width, height);
    await assertReadable('准备完成后的写作准备 ' + width);
    await shot('after-prep-released-' + width + '.png');
  }
  await setSize(1424, 921);

  // ── 准备完成后按既有流程回到正文：纸面只含正文，改稿模式同样纯净 ──
  await page.locator('.topbar [data-action="wb-mode-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('.wb')?.dataset.wbMode === 'body');
  await page.waitForSelector('.paper-prose');
  assert.equal(await page.locator('.paper').count(), 1, '准备完成后正文恢复纸面');
  assert.equal(await page.locator('.paper .paper-prose').getAttribute('contenteditable'), 'true', '正文纸面可直接编辑');
  assert.equal(await page.locator('.paper h1, .paper h2, .paper h3, .paper button, .paper [data-action]').count(), 0, '纸面内只有正文文字，没有标题/按钮');
  assert.equal(await page.locator('.editor-pane h1, .editor-pane h2').count(), 0, '正文编辑区不重复章节标题');
  assert.equal(await page.locator('#chapter-heading').count(), 1, '章节标题只在顶部出现一次');
  await page.locator('#manuscript').click();
  await page.keyboard.type('第一段正文。');
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  await until(() => load().chapters[0].body.includes('第一段正文。'), '正文直接输入保存');
  await shot('after-released-body-1424.png');
  // 切到下一章再切回，刷新正文区头部（此时已有正文，「和 AI 改稿」入口出现）。
  await page.locator('.wb-axis .chapter-tab').nth(1).click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('核验第 2 份港务记录'));
  await page.locator('.wb-axis .chapter-tab').nth(0).click();
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('手写第一章'));
  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.waitForSelector('.paper.is-review .paper-prose');
  assert.equal(await page.locator('.paper.is-review .paper-prose').getAttribute('contenteditable'), 'true', '改稿模式纸面仍可直接编辑');
  assert.equal(await page.locator('.paper h1, .paper h2, .paper h3, .paper button, .paper [data-action]').count(), 0, '改稿模式纸面内无标题/按钮');
  await shot('after-review-1424.png');
  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.waitForFunction(() => !document.querySelector('.paper.is-review'));
  await setSize(760, 900);
  await assertReadable('准备完成后的正文 760');
  await shot('after-released-body-760.png');
  await setSize(1424, 921);

  assert.equal(consoleErrors.length, 0, '运行期间没有控制台报错：' + consoleErrors.slice(0, 3).join(' | '));
  console.log('✓ 新建作品首屏/准备主按钮/六组手写/正文空状态 E2E 通过，截图输出到 ' + shots);
} catch (error) {
  try { if (page) await page.screenshot({ path: path.join(shots, 'failure.png'), animations: 'disabled' }); } catch {}
  console.error('✗ 新建作品首屏/准备主按钮/正文空状态 E2E 失败：' + (error?.stack || error));
  process.exitCode = 1;
} finally {
  try { await stopApp(app); } finally { cleanup(); }
}

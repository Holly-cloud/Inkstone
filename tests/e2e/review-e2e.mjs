// 核心链路端到端：在真实运行的应用里走一遍（双重隔离：工作区内假 profile + 试用标记）
// 载入一章 → 建批注 → 生成修订提案 → 行内与双栏对比 → 接受即写入 → 撤销 → 拒绝并填理由 → 再生成 → 修订记录可查，
// 并核对「未经接受，正文不变」与「原文改动后批注 stale、旧提案作废」。
// 修订用离线假实现；真实线路只验证「没有密钥时会打开模型设置对话框、不发请求」。
import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { MARKER_FILE, trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importDesktopFixture, openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ELECTRON = (await import('electron')).default;
// 双重隔离：兜底目录与隔离目录都建在工作区里，并带试用标记；启动前保护会把应用数据切到 PROFILE。
const { dir: BASE, cleanup } = trialTemp(ROOT, 'trial-review-e2e-');
const WORK = path.join(BASE, 'files');
fs.mkdirSync(WORK);
const PROFILE = path.join(BASE, 'profile');
const FALLBACK = path.join(BASE, 'fallback');
const artifactsRoot = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(artifactsRoot, { recursive: true });
const ARTIFACTS = fs.mkdtempSync(path.join(artifactsRoot, 'review-e2e-'));

// 窗口内容尺寸：默认 1440×900；用 E2E_WIDTH / E2E_HEIGHT 换成别的宽度再跑一遍。
const WIDTH = Number(process.env.E2E_WIDTH || 1440);
const HEIGHT = Number(process.env.E2E_HEIGHT || 900);
const TAG = `${WIDTH}x${HEIGHT}`;
const PRIMARY = WIDTH === 1440 && HEIGHT === 900;
// 1440×900 这一组沿用原来的文件名（就地更新截图），其他尺寸加尺寸前缀。
const shotPath = (name) => path.join(ARTIFACTS, PRIMARY ? `e2e-${name}.png` : `e2e-${TAG}-${name}.png`);
const reportPath = PRIMARY ? path.join(ARTIFACTS, 'review-e2e-report.json') : path.join(ARTIFACTS, `review-e2e-report-${TAG}.json`);

const results = [];
const consoleErrors = [];
let step = '';
function check(name, ok, detail) {
  results.push({ step, name, ok: Boolean(ok), detail: detail == null ? '' : String(detail) });
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (!ok && detail != null ? ' — ' + detail : ''));
}
async function run(name, fn) {
  step = name;
  console.log('\n[' + name + ']');
  try { await fn(); } catch (error) {
    check('步骤执行完成', false, String(error && error.message ? error.message : error).split('\n')[0]);
    try {
      const slug = name.replace(/[^\u4e00-\u9fffA-Za-z0-9]+/g, '-');
      await page.screenshot({ path: path.join(ARTIFACTS, 'e2e-fail-' + TAG + '-' + slug + '.png') });
      fs.writeFileSync(path.join(ARTIFACTS, 'e2e-fail-' + TAG + '-' + slug + '.html'), await page.content(), 'utf8');
      const dump = path.join(ARTIFACTS, 'e2e-fail-' + TAG + '-' + slug + '.json');
      await first.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, dump);
      await page.click('.export-button');
      await page.waitForSelector('dialog[open] [data-action="download"][data-value="json"]', { timeout: 4000 });
      await page.click('dialog[open] [data-action="download"][data-value="json"]');
      await page.waitForTimeout(500);
    } catch {}
  }
}

async function launch(title) {
  const app = await electron.launch({ executablePath: ELECTRON, args: [...trialArgs({ root: ROOT, profile: PROFILE, fallback: FALLBACK }), '--inkstone-test-transports'], cwd: ROOT, env: trialEnv(process.env, FALLBACK), timeout: 90000 });
  const page = await app.firstWindow();
  page.on('console', (message) => { if (message.type() === 'error') { const at = message.location?.(); consoleErrors.push(message.text() + (at?.url ? ' @ ' + at.url + ':' + at.lineNumber : '')); } });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, title);
  await page.locator('.nav [data-value="workbench"]').click();
  check('隔离生效：数据库与标记在隔离目录里，兜底目录里没有数据库', fs.existsSync(path.join(PROFILE, 'writing.sqlite')) && fs.existsSync(path.join(PROFILE, MARKER_FILE)) && !fs.existsSync(path.join(FALLBACK, 'writing.sqlite')));
  // 按 E2E_WIDTH × E2E_HEIGHT 设定窗口内容尺寸，并确认渲染层真的按这个尺寸布局。
  await app.evaluate(({ BrowserWindow }, size) => { BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height); }, { width: WIDTH, height: HEIGHT });
  await page.waitForFunction((size) => window.innerWidth === size.width && window.innerHeight === size.height, { width: WIDTH, height: HEIGHT }, { timeout: 15000 });
  return { app, page };
}

// 布局检查：三栏与正文尺寸只在面板开关前后比对（见「面板接管 AI 控制区」这一步）；
// 这里查溢出、面板不透明、按钮不被裁切、入口可达，以及窄窗口的整幅覆盖。
const NARROW = WIDTH < 1000;

// 量一次当前帧：三栏、正文、AI 控制区、面板与关闭按钮。
async function frame() {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const q = (sel) => document.querySelector(sel);
    const dock = q('#tool-dock[data-dock="review"]');
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      dir: rect(q('.chapter-directory')),
      pane: rect(q('.editor-pane')),
      paper: rect(q('.paper')),
      stage: rect(q('.writing-stage')),
      main: rect(q('.main-scroll')),
      dock: rect(dock),
      dockPosition: dock ? getComputedStyle(dock).position : '',
      close: rect(dock?.querySelector('[data-action="close-dock"]') ?? null),
      consoleOpen: Boolean(q('.wb-console-open')),
      paneScroll: q('.paper-workspace')?.scrollTop ?? 0,
      mainScroll: q('.main-scroll')?.scrollTop ?? 0,
      dockOverflowX: dock ? dock.scrollWidth - dock.clientWidth : 0
    };
  });
}

async function layout(label, { dock = true, split = false, relocate = false, toast = false } = {}) {
  const tag = `[${label}] `;
  const base = await page.evaluate(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const q = (sel) => document.querySelector(sel);
    const alpha = (color) => { const m = /rgba?\(([^)]+)\)/.exec(color || ''); if (!m) return 0; const parts = m[1].split(',').map((x) => Number(x.trim())); return parts.length > 3 ? parts[3] : 1; };
    const dockEl = q('#tool-dock[data-dock="review"]');
    const main = q('.main-scroll');
    const pane = q('.editor-pane');
    const toast = q('#toast');
    const card = dockEl ? dockEl.querySelector('.review-card') : null;
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      dock: dockEl ? rect(dockEl) : null,
      dockPosition: dockEl ? getComputedStyle(dockEl).position : '',
      dockAlpha: dockEl ? alpha(getComputedStyle(dockEl).backgroundColor) : null,
      cardAlpha: card ? alpha(getComputedStyle(card).backgroundColor) : null,
      main: main ? rect(main) : null,
      pane: pane ? rect(pane) : null,
      stage: q('.writing-stage') ? rect(q('.writing-stage')) : null,
      paper: q('.paper') ? rect(q('.paper')) : null,
      close: dockEl?.querySelector('[data-action="close-dock"]') ? rect(dockEl.querySelector('[data-action="close-dock"]')) : null,
      mainOverflow: main ? main.scrollWidth - main.clientWidth : 0,
      paneOverflow: pane ? pane.scrollWidth - pane.clientWidth : 0,
      toast: toast && !toast.hidden ? rect(toast) : null,
      dockButtons: dockEl ? [...dockEl.querySelectorAll('button')].map(rect) : []
    };
  });
  const hit = (a, b) => Boolean(a && b) && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  const clip = (a, b) => (a && b ? { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) } : null);
  const withinX = (a, b) => Boolean(a && b) && a.left >= b.left - 0.5 && a.right <= b.right + 0.5;
  const span = (a) => (a ? `${Math.round(a.left)}–${Math.round(a.right)} × ${Math.round(a.top)}–${Math.round(a.bottom)}` : '无');
  // 只量真正参与布局的元素：面板打开时 AI 控制区是 display:none。
  const measure = (selector) => page.evaluate((sel) => {
    const els = [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length);
    if (!els.length) return null;
    els[0].scrollIntoView({ block: 'center' });
    const box = document.querySelector('.editor-pane') || document.querySelector('.main-scroll');
    const p = box.getBoundingClientRect();
    return {
      vw: window.innerWidth,
      box: { left: p.left, right: p.right, top: p.top, bottom: p.bottom },
      items: els.map((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })
    };
  }, selector);

  check(tag + '窗口内容尺寸为 ' + TAG, base.vw === WIDTH && base.vh === HEIGHT, `${base.vw}×${base.vh}`);
  check(tag + '正文区没有横向滚动', base.mainOverflow <= 1 && base.paneOverflow <= 1, `main ${base.mainOverflow}px / pane ${base.paneOverflow}px`);
  check(tag + (dock ? '批注面板已打开' : '批注面板默认收起'), dock ? Boolean(base.dock) : !base.dock, base.dock ? '' : '没有面板');
  if (dock && base.dock) {
    // 旧断言「面板不压正文区」已被推翻：面板接管 AI 控制区那一列，不再挤压正文。
    check(tag + '面板背景不透明', base.dockAlpha === 1 && (base.cardAlpha === null || base.cardAlpha === 1), `面板 ${base.dockAlpha} / 卡片 ${base.cardAlpha}`);
    check(tag + '面板里的按钮没有被横向裁切', base.dockButtons.length > 0 && base.dockButtons.every((b) => withinX(b, base.dock) && b.right <= base.vw + 0.5), `${base.dockButtons.filter((b) => !withinX(b, base.dock)).length} 个越界`);
    const inStage = Boolean(base.dock && base.stage) && base.dock.left >= base.stage.left - 0.5 && base.dock.right <= base.stage.right + 0.5;
    check(tag + '批注面板作为浮层盖在正文区右侧，不改变正文列宽', base.dockPosition === 'absolute' && inStage && base.dock.right <= base.vw + 0.5, `面板 ${span(base.dock)} / 舞台 ${span(base.stage)}`);
    if (!NARROW) {
      const toggle = await measure('[data-action="review-toggle"]');
      check(tag + '「和 AI 改稿」开关完整可见、不被面板盖住', Boolean(toggle) && toggle.items.every((it) => withinX(it, { left: 0, right: base.vw }) && !hit(it, base.dock)), toggle ? toggle.items.map(span).join(' | ') : '没有入口');
    }
    const aiEntry = await measure('[data-action="review-ai"]');
    check(tag + '「AI 辅助审阅」在面板头部可见', Boolean(aiEntry) && aiEntry.items.every((it) => hit(it, base.dock) && withinX(it, { left: 0, right: base.vw })), aiEntry ? aiEntry.items.map(span).join(' | ') : '没有入口');
    if (NARROW) {
      const covers = WIDTH <= 620 ? base.dock.left <= base.stage.left + 16 && base.dock.right >= base.stage.right - 16 : true;
      check(tag + '窄窗口批注面板完整落在窗口内' + (WIDTH <= 620 ? '并覆盖正文区宽度' : ''), Boolean(base.dock) && base.dock.left >= -0.5 && base.dock.right <= base.vw + 0.5 && base.dock.top >= -0.5 && base.dock.bottom <= base.vh + 0.5 && covers, `面板 ${span(base.dock)} / 舞台 ${span(base.stage)} / 窗口 ${base.vw}×${base.vh}`);
      check(tag + '窄窗口关闭按钮完整可见', Boolean(base.close) && base.close.left >= base.dock.left - 0.5 && base.close.right <= Math.min(base.dock.right, base.vw) + 0.5 && base.close.top >= base.dock.top - 0.5 && base.close.bottom <= Math.min(base.dock.bottom, base.vh) + 0.5, `关闭按钮 ${span(base.close)}`);
    }
  }
  if (split) {
    const m = await measure('.review-split-col');
    check(tag + '双栏对比在面板里完整可见', Boolean(m) && m.items.length === 2 && m.items.every((it) => withinX(it, { left: 0, right: m.vw }) && hit(it, base.dock)), m ? m.items.map(span).join(' | ') : '没有对比栏');
  }
  if (toast) {
    const contentVisible = clip(base.pane, base.main);
    check(tag + '提示条不盖正文与提案', Boolean(base.toast) && !hit(base.toast, contentVisible), base.toast ? `提示条 ${span(base.toast)} / 内容可见区 ${span(contentVisible)}` : '此刻没有提示条');
  }
  if (relocate) {
    await page.locator('[data-action="review-relocate"]').first().scrollIntoViewIfNeeded();
    const geo = await page.evaluate(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const toast = document.getElementById('toast');
      const relocateEl = document.querySelector('[data-action="review-relocate"]');
      const dockEl = document.querySelector('#tool-dock[data-dock="review"]');
      return { toast: toast && !toast.hidden ? rect(toast) : null, relocate: relocateEl ? rect(relocateEl) : null, dock: dockEl ? rect(dockEl) : null };
    });
    // 窄窗口下提示条会压住整幅面板的背景，但必须仍不盖住要点的按钮。
    const toastClear = Boolean(geo.toast) && !hit(geo.toast, geo.relocate) && (NARROW || !hit(geo.toast, geo.dock));
    check(tag + '提示条不盖住「重新定位」按钮', toastClear, geo.toast ? `提示条 ${span(geo.toast)} / 按钮 ${geo.relocate ? span(geo.relocate) : '无'}` : '此刻没有提示条');
  }
}

const paraTexts = (page) => page.$$eval('.review-text', (els) => els.map((el) => el.textContent));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const waitFor = (page, selector, timeout = 8000) => page.waitForSelector(selector, { state: 'visible', timeout });
const waitText = (page, selector, text, timeout = 8000) => page.waitForFunction((args) => {
  const el = document.querySelector(args[0]);
  return !!el && el.textContent.includes(args[1]);
}, [selector, text], { timeout });
const waitToast = (page, text, timeout = 8000) => page.waitForFunction((t) => document.getElementById('toast').textContent.includes(t), text, { timeout });
const cardOf = (page, annotationId) => page.locator('.review-card[data-annotation-id="' + annotationId + '"]');
const proposalOf = (page, annotationId) => page.locator('.review-proposal').filter({ has: page.locator('.review-proposal-head strong:text-is("' + annotationId + '")') });
const paragraphText = (page, index) => page.evaluate((i) => document.querySelectorAll('.review-text')[i]?.textContent ?? '', index);

// 一段正文的排版度量：宽度、高度、行高、行数。用来证明加批注不改排版。
const paraMetrics = (page, index) => page.evaluate((i) => {
  const el = document.querySelectorAll('.review-text')[i];
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const range = document.createRange();
  const text = el.firstChild;
  range.setStart(text, 0);
  range.setEnd(text, text.textContent.length);
  return {
    width: Math.round(box.width),
    height: Math.round(box.height),
    lineHeight: style.lineHeight,
    fontSize: style.fontSize,
    lines: [...range.getClientRects()].filter((r) => r.height > 1).length
  };
}, index);

// 在正文里真的拖选一段文字，松手后小窗出现。
async function selectReviewText(page, { index, text, block = 'center' }) {
  // 窄窗口下面板整幅覆盖正文，划词前先关掉它。
  await closePanel(page);
  const lines = await page.evaluate(({ index, text, block }) => {
    const els = [...document.querySelectorAll('.review-text')];
    const el = index == null ? els.find((node) => node.textContent.includes(text)) : els[index];
    if (!el) return null;
    el.scrollIntoView({ block });
    const node = el.firstChild;
    const at = node.textContent.indexOf(text);
    if (at < 0) return null;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    window.getSelection().removeAllRanges();
    return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
  }, { index, text, block });
  if (!lines?.length) throw new Error('要划的文字不在正文里：' + text);
  const first = lines[0];
  await page.mouse.move(first.x + 1, first.y + first.h / 2);
  await page.mouse.down();
  for (const line of lines) await page.mouse.move(line.x + line.w - 1, line.y + line.h / 2, { steps: 8 });
  await page.mouse.up();
  // 拖选的落点偶尔差一两个字、或者根本没落成选区：按精确选区补齐，再走同一条 mouseup 路径。
  const opened = (await page.locator('#review-composer').count()) > 0;
  const selected = opened ? await page.evaluate(() => window.getSelection()?.toString().trim() ?? '') : '';
  if (!selected.includes(text)) {
    await page.evaluate(({ index, text }) => {
      const el = document.querySelectorAll('.review-text')[index];
      const node = el.firstChild;
      const at = node.textContent.indexOf(text);
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      el.closest('[data-para-id]').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }, { index, text });
    await waitFor(page, '#review-composer');
  }
  return lines;
}

// 跨段落选区：a 段开头到 b 段中间。用真实文档选区，再发一次 mouseup 走同一条新建路径。
async function selectAcross(page, a, b) {
  await closePanel(page);
  const ok = await page.evaluate(({ a, b }) => {
    const els = [...document.querySelectorAll('.review-text')];
    if (!els[a] || !els[b]) return false;
    const startNode = els[a].firstChild;
    const endNode = els[b].firstChild;
    els[b].scrollIntoView({ block: 'center' });
    const range = document.createRange();
    range.setStart(startNode, 0);
    range.setEnd(endNode, Math.min(6, endNode.textContent.length));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    els[b].closest('[data-para-id]').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return true;
  }, { a, b });
  if (!ok) throw new Error('没有可跨段选择的段落');
  await waitFor(page, '#review-composer');
}

async function openPanel(page) {
  if (await page.locator('#tool-dock[data-dock="review"]').count()) return;
  // 直接走与纸面批注计数按钮相同的 data-action 点击，避免测试点击自动滚动正文。
  await page.evaluate(() => document.querySelector('.review-count')?.click());
  await waitFor(page, '#tool-dock[data-dock="review"]');
}

async function closePanel(page) {
  if (!(await page.locator('#tool-dock[data-dock="review"]').count())) return;
  await page.click('#tool-dock [data-action="close-dock"]');
  await page.waitForFunction(() => !document.getElementById('tool-dock'));
}

// 在卡片上事后补问题类型（选填标签）。
async function setType(page, annotationId, type) {
  const card = cardOf(page, annotationId);
  await card.locator('[data-action="review-edit-open"]').click();
  await waitFor(page, '#review-edit-form');
  await card.locator(`[data-action="review-edit-type"][data-value="${type}"]`).click();
  await card.locator('#review-edit-form button[type="submit"]').click();
  await waitToast(page, '批注已更新');
}

async function createAnnotation(page, type, note, { index = 1, text = '' } = {}) {
  const target = text || (await paragraphText(page, index)).slice(0, 12);
  await selectReviewText(page, { index, text: target });
  await page.keyboard.type(note);
  await page.keyboard.press('Enter');
  await waitToast(page, '批注已保存');
  const annotationId = (await page.textContent('#toast')).replace('批注已保存：', '').trim();
  await openPanel(page);
  if (type) await setType(page, annotationId, type);
  return annotationId;
}

seedDesktopFixture(PROFILE);
let first = await launch('雾港来信');
let page = first.page;
let original = [];
await importDesktopFixture(first.app, page, WORK);
await page.locator('.nav [data-value="workbench"]').click();

async function exportBody() {
  const target = path.join(WORK, 'snapshot-' + results.length + '.json');
  await first.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, target);
  await page.click('.export-button');
  await waitFor(page, 'dialog[open] [data-action="download"][data-value="json"]');
  await page.click('dialog[open] [data-action="download"][data-value="json"]');
  await waitToast(page, '导出已完成');
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

let baselinePara = null;
let cardBox = null;

await run('载入一章并进入审阅', async () => {
  check('启动后看到章节正文', (await readBody(page)).includes('雾是从海上来的'));
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '.review-paragraphs .review-para');
  original = await paraTexts(page);
  check('正文按段落显示', original.length === 8);
  check('批注面板默认收起', (await page.locator('#tool-dock').count()) === 0);
  baselinePara = await paraMetrics(page, 1);
  console.log('  排版基线（无批注） ' + JSON.stringify(baselinePara));
  await layout('进入审阅（面板收起）', { dock: false });
  check('进入改稿不再弹出冗余提示条', !(await page.locator('#toast').isVisible()) || !(await page.textContent('#toast')).includes('已进入改稿'));
  await page.screenshot({ path: shotPath('01-review') });
});

let styleAnn = '';
let emotionAnn = '';

await run('划词新建：小窗贴着选区，回车保存', async () => {
  const overlap = (a, b) => Boolean(a && b) && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  const same = (a, b) => Boolean(a && b) && Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.top - b.top) <= 0.5 && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;
  await page.evaluate(() => document.querySelectorAll('.review-text')[1].scrollIntoView({ block: 'center' }));
  const before = await frame();
  await selectReviewText(page, { index: 1, text: '汽笛响了两声' });
  const geo = await page.evaluate(() => {
    const el = document.getElementById('review-composer');
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const highlight = document.getElementById('review-selection-highlight');
    const range = highlight ? highlight.getBoundingClientRect() : null;
    return {
      radius: style.borderTopLeftRadius,
      padding: style.paddingTop,
      controlRadius: getComputedStyle(document.documentElement).getPropertyValue('--control-radius').trim(),
      composer: { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height },
      selection: range && range.width ? { left: range.left, right: range.right, top: range.top, bottom: range.bottom } : null,
      placement: el.dataset.placement,
      focused: document.activeElement?.id ?? '',
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label')
    };
  });
  const after = await frame();
  console.log('  小窗实测 ' + JSON.stringify({
    viewport: { w: after.vw, h: after.vh },
    目录: [Math.round(before.dir.width), Math.round(after.dir.width)],
    正文: [Math.round(before.paper.width), Math.round(before.paper.height), Math.round(after.paper.width), Math.round(after.paper.height)],
    小窗: { left: Math.round(geo.composer.left), top: Math.round(geo.composer.top), width: Math.round(geo.composer.width), height: Math.round(geo.composer.height) },
    选区: geo.selection ? { left: Math.round(geo.selection.left), top: Math.round(geo.selection.top), right: Math.round(geo.selection.right), bottom: Math.round(geo.selection.bottom) } : null,
    落位: geo.placement,
    正文left: [Math.round(before.paper.left), Math.round(after.paper.left)],
    滚动: [[before.paneScroll, before.mainScroll], [after.paneScroll, after.mainScroll]]
  }));
  check('小窗是浮层：三栏与正文尺寸一个像素都不变', same(before.dir, after.dir) && same(before.pane, after.pane) && same(before.paper, after.paper), `目录 ${Math.round(after.dir.width)} / 正文 ${Math.round(after.paper.width)}×${Math.round(after.paper.height)}`);
  check('弹出小窗：正文横向零位移、纵向不跳', before.paper.left === after.paper.left && before.paneScroll === after.paneScroll && before.mainScroll === after.mainScroll, `正文 left ${Math.round(before.paper.left)}→${Math.round(after.paper.left)} / 滚动 ${before.paneScroll}→${after.paneScroll}`);
  check('小窗不盖住选区', Boolean(geo.selection) && !overlap(geo.composer, geo.selection), `小窗 ${Math.round(geo.composer.top)}–${Math.round(geo.composer.bottom)} / 选区 ${JSON.stringify(geo.selection)}`);
  check('小窗紧贴选区（默认在下方，贴底翻到上方）', Boolean(geo.selection) && Math.min(Math.abs(geo.composer.top - geo.selection.bottom), Math.abs(geo.selection.top - geo.composer.bottom)) <= 12, `落位 ${geo.placement} · 间距 ${geo.selection ? Math.round(geo.composer.top - geo.selection.bottom) : '无'}`);
  check('小窗完整落在窗口内', geo.composer.left >= 0 && geo.composer.right <= WIDTH && geo.composer.top >= 0 && geo.composer.bottom <= HEIGHT, `${Math.round(geo.composer.left)}–${Math.round(geo.composer.right)} × ${Math.round(geo.composer.top)}–${Math.round(geo.composer.bottom)}`);
  check('小窗与选区留出稳定间距（8px，不贴字不压字）', Boolean(geo.selection) && Math.min(Math.abs(geo.composer.top - geo.selection.bottom), Math.abs(geo.selection.top - geo.composer.bottom)) >= 6 && Math.min(Math.abs(geo.composer.top - geo.selection.bottom), Math.abs(geo.selection.top - geo.composer.bottom)) <= 12, geo.selection ? String(Math.round(Math.min(Math.abs(geo.composer.top - geo.selection.bottom), Math.abs(geo.selection.top - geo.composer.bottom)))) : '无选区');
  check('小窗沿用现有控件的圆角与内边距', geo.radius === geo.controlRadius && geo.padding === '10px', `圆角 ${geo.radius} / 变量 ${geo.controlRadius} / 内边距 ${geo.padding}`);
  check('小窗打开后焦点直接进输入框', geo.focused === 'review-composer-note', geo.focused);
  check('小窗对读屏可读、不靠颜色区分', geo.role === 'group' && geo.label === '新建批注', `${geo.role} / ${geo.label}`);

  await page.screenshot({ path: shotPath('01a-composer-open') });
  await page.keyboard.type('第一行');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('第二行');
  check('Shift+回车换行，不提交', (await page.inputValue('#review-composer-note')).includes('\n') && (await page.locator('.review-card').count()) === 0);

  // 小窗开着时再选另一段：应换成新选区的小窗，而不是退化成「已选 ¶x」。
  // 用真实文档选区 + 一次 mouseup，落点精确；这条路径与鼠标拖选进入的是同一个 mouseup 处理器。
  const switchTo = (index, text) => page.evaluate(({ index, text }) => {
    const el = document.querySelectorAll('.review-text')[index];
    const node = el.firstChild;
    const at = node.textContent.indexOf(text);
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    el.closest('[data-para-id]').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }, { index, text });
  const composerState = () => page.evaluate(() => ({
    composer: Boolean(document.getElementById('review-composer')),
    bar: document.querySelectorAll('.review-bar').length,
    text: document.getElementById('review-selection-highlight')?.dataset.reviewText ?? window.getSelection()?.toString().trim() ?? ''
  }));

  const fourthText = (await paragraphText(page, 4)).slice(0, 8);
  await switchTo(4, fourthText);
  const switched = await composerState();
  check('小窗开着再选另一段：换成新选区的小窗，不退化成段落选择', switched.composer && switched.bar === 0 && switched.text === fourthText, JSON.stringify(switched));

  // 同一条路径覆盖「拖选落点差一两个字」的补齐：再派发一次 mouseup，小窗跟着换、不消失。
  const fifthText = (await paragraphText(page, 5)).slice(0, 6);
  await switchTo(5, fifthText);
  const retried = await composerState();
  check('补齐路径：再派发一次 mouseup，小窗换成新选区、不消失', retried.composer && retried.bar === 0 && retried.text === fifthText, JSON.stringify(retried));

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('review-composer'));
  check('Esc 取消：小窗收起，没有留下批注', (await page.locator('.review-card').count()) === 0);
  check('Esc 后焦点回到正文原处', await page.evaluate(() => document.activeElement?.id === 'manuscript' && Boolean(document.activeElement?.closest?.('.paper.is-review'))));
  const afterEsc = await frame();
  check('收起小窗后正文尺寸、滚动位置与面板状态不变', same(afterEsc.dir, after.dir) && same(afterEsc.pane, after.pane) && same(afterEsc.paper, after.paper) && afterEsc.paneScroll === after.paneScroll && afterEsc.mainScroll === after.mainScroll && !afterEsc.dock, `滚动 ${after.paneScroll}→${afterEsc.paneScroll} / 主滚动 ${after.mainScroll}→${afterEsc.mainScroll}`);

  await selectReviewText(page, { index: 1, text: '汽笛响了两声' });
  await page.keyboard.type('收尾太像 AI 写的');
  await page.keyboard.press('Enter');
  await waitToast(page, '批注已保存');
  styleAnn = (await page.textContent('#toast')).replace('批注已保存：', '').trim();
  check('回车即保存为该处批注', Boolean(styleAnn), styleAnn);
  check('保存后焦点回到正文原处', await page.evaluate(() => document.activeElement?.id === 'manuscript' && Boolean(document.activeElement?.closest?.('.paper.is-review'))));
  await openPanel(page);
  const card = cardOf(page, styleAnn);
  const cardText = await card.textContent();
  check('卡片显示说明与焦点句', cardText.includes('收尾太像 AI 写的') && cardText.includes('汽笛响了两声'), cardText.slice(0, 120));
  check('空类型与空严重度显示未分类、未分级', cardText.includes('未分类') && cardText.includes('未分级'), cardText.slice(0, 80));
  cardBox = await page.evaluate(() => {
    const card = document.querySelector('.review-card');
    const style = getComputedStyle(card);
    const inner = card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const note = card.querySelector('.review-card-note') ?? card;
    const font = parseFloat(getComputedStyle(note).fontSize);
    return {
      dockWidth: Math.round(document.getElementById('tool-dock').getBoundingClientRect().width),
      cardWidth: Math.round(card.getBoundingClientRect().width),
      inner: Math.round(inner),
      fontSize: font,
      charsPerLine: Math.floor(inner / font)
    };
  });
  console.log('  卡片实测 ' + JSON.stringify(cardBox));
  check('卡片定出最小可读宽度（内容 ≥180px，每行 ≥13 字）', cardBox.inner >= 180 && cardBox.charsPerLine >= 13, JSON.stringify(cardBox));
  const afterPara = await paraMetrics(page, 1);
  check('加批注不改正文行高、段高与每行字数', JSON.stringify(afterPara) === JSON.stringify(baselinePara), `${JSON.stringify(baselinePara)} → ${JSON.stringify(afterPara)}`);
  await setType(page, styleAnn, 'style');
  check('可以在卡片上事后补问题类型', (await card.textContent()).includes('文风或 AI 味'));

  // 选区贴到窗口下沿：小窗整幅翻到上方，不被裁掉。压矮窗口让最后一段落在下沿附近。
  await page.setViewportSize({ width: WIDTH, height: 620 });
  await page.waitForFunction(() => window.innerHeight === 620);
  const tailText = await paragraphText(page, 7);
  await selectReviewText(page, { index: 7, text: tailText.slice(-8), block: 'end' });
  const flip = await page.evaluate(() => {
    const el = document.getElementById('review-composer');
    const box = el.getBoundingClientRect();
    const highlight = document.getElementById('review-selection-highlight');
    const range = highlight ? highlight.getBoundingClientRect() : null;
    return { placement: el.dataset.placement, top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height, vw: innerWidth, vh: innerHeight, selectionTop: range ? range.top : null, selectionBottom: range ? range.bottom : null };
  });
  // 落位是纯几何：下方放得下就在下方，放不下才翻到上方。这里核对规则本身，
  // 而不是把「一定翻上去」钉死——那取决于段落落在窗口的哪个位置，跟着排版走。
  const roomBelow = flip.vh - 12 - (flip.selectionBottom + 8);
  check('贴着下沿时落位与几何一致，小窗不出窗口也不压选区',
    flip.top >= 0 && flip.bottom <= flip.vh && flip.left >= 0 && flip.right <= flip.vw
    && (flip.placement === 'below' ? roomBelow >= flip.height && flip.top >= flip.selectionBottom : flip.bottom <= flip.selectionTop),
    JSON.stringify({ ...flip, roomBelow }));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('review-composer'));
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.waitForFunction((size) => window.innerWidth === size.w && window.innerHeight === size.h, { w: WIDTH, h: HEIGHT });
  await openPanel(page);
  await page.screenshot({ path: shotPath('01b-card') });
});

let crossAnn = '';
await run('跨段落划词落到首尾段落', async () => {
  const ids = await page.$$eval('.review-text[data-para-id]', (els) => els.map((el) => el.dataset.paraId));
  await selectAcross(page, 5, 6);
  await page.keyboard.type('这两段接得太硬');
  await page.keyboard.press('Enter');
  await waitToast(page, '批注已保存');
  crossAnn = (await page.textContent('#toast')).replace('批注已保存：', '').trim();
  await openPanel(page);
  const meta = await cardOf(page, crossAnn).locator('.review-card-meta').textContent();
  check('跨段批注的锚点是首尾段落', meta.includes('¶' + ids[5]) && meta.includes('¶' + ids[6]) && meta.includes('2 段'), meta);
});

await run('批注面板浮在正文上：开关不改正文尺寸与滚动', async () => {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('tool-dock'));
  // 先把正文滚到非零位置：打开/关闭批注面板不能挤动正文或重置滚动。
  await page.evaluate(() => { const el = document.querySelector('.paper-workspace'); if (el) el.scrollTop = Math.min(160, el.scrollHeight - el.clientHeight); });
  const before = await frame();
  console.log('  正文与面板状态 ' + JSON.stringify({ 滚动: before.paneScroll, 主滚动: before.mainScroll, 控制台: before.consoleOpen }));
  check('面板收起时正文正常、章节操作抽屉未展开', Boolean(before.paper) && !before.dock && !before.consoleOpen, before.paper ? `正文 ${Math.round(before.paper.left)}–${Math.round(before.paper.right)}` : '没有正文');
  await openPanel(page);
  const after = await frame();
  const same = (a, b) => Boolean(a && b) && Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.right - b.right) <= 0.5 && Math.abs(a.top - b.top) <= 0.5 && Math.abs(a.bottom - b.bottom) <= 0.5;
  check('打开面板后正文列宽与尺寸不变', same(before.pane, after.pane) && same(before.paper, after.paper) && same(before.stage, after.stage),
    `正文 ${Math.round(before.paper.width)}×${Math.round(before.paper.height)}→${Math.round(after.paper.width)}×${Math.round(after.paper.height)} / 舞台 ${Math.round(before.stage.width)}×${Math.round(before.stage.height)}→${Math.round(after.stage.width)}×${Math.round(after.stage.height)} / 面板 ${JSON.stringify([before.pane, after.pane])}`);
  console.log('  面板实测 ' + JSON.stringify({
    收起时: { 正文: [Math.round(before.paper.width), Math.round(before.paper.height)], 舞台: [Math.round(before.stage.width), Math.round(before.stage.height)] },
    打开后: { 正文: [Math.round(after.paper.width), Math.round(after.paper.height)], 面板: [Math.round(after.dock.left), Math.round(after.dock.right)], 舞台: [Math.round(after.stage.width), Math.round(after.stage.height)] },
    正文left: [Math.round(before.paper.left), Math.round(after.paper.left)],
    滚动: [[before.paneScroll, before.mainScroll], [after.paneScroll, after.mainScroll]]
  }));
  check('开关面板：正文横向零位移、滚动不跳', before.paper.left === after.paper.left && before.mainScroll === after.mainScroll && after.paneScroll === before.paneScroll, `正文 left ${Math.round(before.paper.left)}→${Math.round(after.paper.left)} / 滚动 ${before.paneScroll}→${after.paneScroll}`);
  check('面板浮在正文区右侧且落在正文区内', after.dockPosition === 'absolute' && after.dock.left >= after.stage.left - 0.5 && after.dock.right <= after.stage.right + 0.5 && after.dock.right <= after.vw + 0.5, `面板 ${Math.round(after.dock.left)}–${Math.round(after.dock.right)} / 舞台 ${Math.round(after.stage.left)}–${Math.round(after.stage.right)}`);
  check('面板宽度够读卡片（≥300px）', after.dock.width >= 299.5, String(Math.round(after.dock.width)));
  check('面板内容没有横向溢出', after.dockOverflowX <= 1, String(after.dockOverflowX));
  check('面板打开时章节操作抽屉未展开', !after.consoleOpen, String(after.consoleOpen));
  await page.click('#tool-dock [data-action="close-dock"]');
  await page.waitForFunction(() => !document.getElementById('tool-dock'));
  const closed = await frame();
  check('关闭面板：正文尺寸不变、滚动位置不重置', same(closed.paper, before.paper) && closed.paneScroll === after.paneScroll && closed.mainScroll === before.mainScroll && closed.paper.left === after.paper.left, `滚动 ${after.paneScroll}→${closed.paneScroll}`);
  check('关闭面板后章节操作抽屉保持收起', !closed.consoleOpen, String(closed.consoleOpen));
});

await run('真实线路：没有密钥时跳到模型设置页，不生成提案', async () => {
  await openPanel(page);
  check('默认修订模型是纸间线路', (await page.inputValue('#review-provider')) === 'zhijian');
  await cardOf(page, styleAnn).locator('[data-action="review-generate"]').click();
  await waitFor(page, '.nav [data-value="models"][aria-current="page"]');
  check('没有密钥时跳到模型设置页而非打开弹窗', (await page.locator('dialog[open]').count()) === 0);
  await page.locator('.nav [data-value="workbench"]').click();
  await waitFor(page, '.review-paragraphs .review-para');
  await openPanel(page);
  check('返回写作后保留原批注且没有产生提案', (await cardOf(page, styleAnn).count()) === 1 && (await page.locator('.review-proposal').count()) === 0);
  check('正文未变', same(await paraTexts(page), original));
  await page.selectOption('#review-provider', 'fake');
  await waitToast(page, '已切换修订模型');
  check('可切换到离线假实现', (await page.inputValue('#review-provider')) === 'fake');
});

await run('焦点句 + 生成修订提案（假实现）', async () => {
  emotionAnn = await createAnnotation(page, 'emotion', '情绪太直白，像在替读者总结', { index: 1, text: '汽笛响了两声，第二声比第一声短得多。' });
  check('批注卡片带着焦点句', (await cardOf(page, emotionAnn).textContent()).includes('焦点句'));
  check('该段出现两条色条与计数 2', (await page.locator('.review-para >> nth=1 >> .review-mark').count()) === 2 && (await page.locator('.review-para >> nth=1 >> .review-count').getAttribute('data-review-count')) === '2');
  await cardOf(page, emotionAnn).locator('[data-action="review-generate"]').click();
  await waitFor(page, '.review-proposals .review-proposal');
  check('提案进入待审区，正文未变', same(await paraTexts(page), original));
  const snapshot = await exportBody();
  check('导出数据里正文未变（未经接受只进暂存区）', snapshot.chapters[0].body === original.join('\n\n'));
  const card = proposalOf(page, emotionAnn);
  check('提案里有改动项', (await card.locator('.review-change').count()) === 1);
  const parts = await card.locator('.review-diff > *').evaluateAll((els) => els.map((el) => ({ tag: el.tagName.toLowerCase(), text: el.textContent })));
  const before = parts.filter((part) => part.tag !== 'ins').map((part) => part.text).join('');
  const after = parts.filter((part) => part.tag !== 'del').map((part) => part.text).join('');
  check('行内 diff 能拼回原文与修订后文本', before === original[1] && after !== before && after.includes('手指不自觉地收紧了一下'), after);
  check('理由指向具体约束', (await card.locator('.review-reason').textContent()).includes('情绪太直白'));
  check('有影响面声明', (await card.locator('.review-impact').textContent()).includes('主改 1 段'));
  await card.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await card.locator('.review-actions').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: shotPath('02-proposal-inline') });
  await layout('提案行内对比', {});
  await card.locator('[data-action="review-diff-mode"][data-value="split"]').click();
  await waitFor(page, '.review-split');
  check('可切换双栏对照', (await card.locator('.review-split-col').count()) === 2);
  await card.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await card.locator('.review-split').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shotPath('03-proposal-split') });
  await layout('提案双栏对比', { split: true });
  await card.locator('[data-action="review-diff-mode"][data-value="inline"]').click();
  await waitFor(page, '.review-proposal .review-diff ins');
});

await run('接受即写入，再撤销', async () => {
  await proposalOf(page, emotionAnn).locator('[data-action="review-accept"]').click();
  await page.waitForFunction((before) => document.querySelectorAll('.review-text')[1].textContent !== before, original[1]);
  const after = await paraTexts(page);
  check('接受后正文写入修订', after[1].includes('手指不自觉地收紧了一下'), after[1]);
  check('其他段落未变', same(after.filter((_, i) => i !== 1), original.filter((_, i) => i !== 1)));
  check('段落上挂改因标签', (await page.locator('.review-para >> nth=1 >> .review-tag').count()) === 1);
  const snapshot = await exportBody();
  check('导出数据里正文已写入', snapshot.chapters[0].body === after.join('\n\n'));
  check('章节版本递增、状态回到写作中', snapshot.chapters[0].version === 1 && snapshot.chapters[0].state === '写作中');
  await page.screenshot({ path: shotPath('04-accepted') });

  await page.click('.review-log > summary');
  await waitFor(page, '.review-rev');
  check('修订记录里有这次接受', (await page.textContent('.review-log')).includes('接受') && (await page.textContent('.review-log')).includes(emotionAnn));
  await page.locator('.review-log [data-action="review-undo"]').first().click();
  await page.waitForFunction((before) => document.querySelectorAll('.review-text')[1].textContent === before, original[1]);
  check('撤销后正文恢复', same(await paraTexts(page), original));
  await page.screenshot({ path: shotPath('05-undone') });
});

await run('拒绝并填理由，再生成一次', async () => {
  const card = proposalOf(page, emotionAnn);
  await card.locator('[data-action="review-reject-open"]').click();
  await waitFor(page, '#review-reject-reason');
  await page.fill('#review-reject-reason', '动作太夸张，换成更克制的');
  await card.locator('[data-action="review-reject-confirm"]').click();
  await waitText(page, '.review-card[data-annotation-id="' + emotionAnn + '"]', '已拒绝');
  check('拒绝后正文未变', same(await paraTexts(page), original));
  check('提案离开待审区', (await page.locator('.review-proposal').count()) === 0);

  await cardOf(page, emotionAnn).locator('[data-action="review-generate"]').click();
  await waitFor(page, '.review-proposals .review-proposal');
  const next = proposalOf(page, emotionAnn);
  // 开发者模式默认开启：先显式关掉，确认正常模式不显示输入摘要，再打开。
  await page.locator('.top-actions [data-action="model-settings"]').click();
  await page.locator('#developer-mode').uncheck();
  await page.locator('#dialog[open] .dialog-head [data-action="close-dialog"]').click();
  if (await next.locator('[data-action="review-toggle-input"]').count()) throw new Error('正常模式不应显示输入摘要');
  await page.locator('.top-actions [data-action="model-settings"]').click();
  await page.locator('#developer-mode').check();
  await page.locator('[data-action="model-traces"]').waitFor();
  await page.locator('#dialog[open] .dialog-head [data-action="close-dialog"]').click();
  await next.locator('[data-action="review-toggle-input"]').click();
  await waitFor(page, '.review-input');
  const inputView = await next.locator('.review-input').textContent();
  check('拒绝理由进入下一次输入', inputView.includes('动作太夸张，换成更克制的'));
  check('输入带场景简报与本章契约', inputView.includes('场景简报') && inputView.includes('本章契约'));
  check('再次生成后正文仍未变', same(await paraTexts(page), original));
  await page.screenshot({ path: shotPath('06-rejected-regenerated') });
});

let transitionAnn = '';
await run('连带修改单独审批', async () => {
  transitionAnn = await createAnnotation(page, 'transition', '从甲板到船员这段跳得太快', { index: 4 });
  await cardOf(page, transitionAnn).locator('[data-action="review-generate"]').click();
  await waitFor(page, '.review-proposals .review-proposal >> nth=1');
  const card = proposalOf(page, transitionAnn);
  check('影响面区分主改与连带', (await card.locator('.review-impact').textContent()).includes('连带 1 段'));
  check('连带项单独成块', (await card.locator('.review-change.is-collateral').count()) === 1);
  check('生成连带提案后正文未变', same(await paraTexts(page), original));
  await card.locator('[data-action="review-accept-all-open"]').click();
  await waitFor(page, '.review-confirm');
  check('全部接受先出二次确认', (await page.textContent('.review-confirm')).includes('确认接受全部 2 处'));
  check('确认前正文未变', same(await paraTexts(page), original));
  await page.click('.review-confirm [data-action="review-accept-all-confirm"]');
  await page.waitForFunction((before) => document.querySelectorAll('.review-text')[5].textContent !== before, original[5]);
  const after = await paraTexts(page);
  check('主改写入', after[4] !== original[4] && after[4].startsWith('话音落下之后，'), after[4]);
  check('连带写入', after[5].startsWith('紧接着，'), after[5]);
  await page.screenshot({ path: shotPath('07-collateral') });
});

let paceAnn = '';
await run('写作阶段的自由编辑让批注 stale，旧提案作废', async () => {
  paceAnn = await createAnnotation(page, 'emotion', '这一段收得太仓促', { index: 2 });
  await cardOf(page, paceAnn).locator('[data-action="review-generate"]').click();
  await waitFor(page, '.review-proposals .review-proposal >> nth=1');
  const before = await paraTexts(page);
  check('生成后正文未变', before[2] === '她还是回了头。');

  await closePanel(page);
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '#manuscript[contenteditable="true"]');
  const body = await readBody(page);
  const previousWorkflow = await page.locator('.workflow-card').elementHandle();
  await page.fill('#manuscript', body.replace('她还是回了头。', '她还是回了头。她没有说话。'));
  check('直接改正文后立即局部刷新工作流', await previousWorkflow.evaluate((card) => !card.isConnected));
  await previousWorkflow.dispose();
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '.review-paragraphs .review-para');
  check('重新进入审阅时批注面板仍默认收起', (await page.locator('#tool-dock').count()) === 0);
  await page.click('.review-para >> nth=2 >> .review-count');
  await waitFor(page, '#tool-dock[data-dock="review"]');
  await waitText(page, '.review-card[data-annotation-id="' + paceAnn + '"]', '已失效');
  // 让提示条在面板打开时出现一次，量它有没有盖住「重新定位」。
  await page.selectOption('#review-provider', 'zhijian');
  await waitToast(page, '已切换修订模型');
  await page.locator('[data-action="review-relocate"]').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: shotPath('08b-toast-relocate') });
  await layout('失效批注 + 提示条', { relocate: true });
  await page.selectOption('#review-provider', 'fake');
  await waitToast(page, '已切换修订模型');
  check('被改段落的批注失效', (await cardOf(page, paceAnn).textContent()).includes('指纹不匹配'));
  check('未改段落的批注仍然有效', !(await cardOf(page, emotionAnn).textContent()).includes('已失效'));
  check('旧提案作废并离开待审区', (await proposalOf(page, paceAnn).count()) === 0);
  check('失效批注没有生成按钮', (await cardOf(page, paceAnn).locator('[data-action="review-generate"]').count()) === 0);
  check('只有被改的那一段变化', (await paraTexts(page)).filter((text, index) => index !== 2).join('|') === before.filter((text, index) => index !== 2).join('|'));
  await page.screenshot({ path: shotPath('08-stale') });

  await cardOf(page, paceAnn).locator('[data-action="review-relocate"]').click();
  await waitFor(page, '.review-notice');
  await closePanel(page);
  await page.click('.review-para >> nth=2');
  await waitFor(page, '.review-bar');
  await page.click('[data-action="review-relocate-confirm"]');
  await openPanel(page);
  await waitText(page, '.review-card[data-annotation-id="' + paceAnn + '"]', '待处理');
  check('重新定位后恢复待处理', true);
});

await run('修订记录可查', async () => {
  const open = await page.locator('.review-log > summary').getAttribute('open');
  if (open === null) await page.click('.review-log > summary');
  await waitFor(page, '.review-rev');
  const log = await page.textContent('.review-log');
  check('有接受记录', log.includes('接受'));
  check('有拒绝记录与理由', log.includes('拒绝') && log.includes('动作太夸张'));
  check('有撤销记录', log.includes('撤销接受'));
  check('记录挂改因标签', log.includes('改因 ' + emotionAnn));
  await page.screenshot({ path: shotPath('09-revisions') });
});

await run('显式注入的续写直接自动应用为最新正文', async () => {
  await closePanel(page);
  await page.click('[data-action="review-toggle"]');
  await waitBody(page);
  const before = await readBody(page);
  await first.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _id, task) => task === 'draft'
      ? { ok: true, value: '她把来信折好，走到门边听了一会儿。街上的脚步声停了，楼上的灯还亮着。' }
      : { ok: false, error: '测试只允许续写。' });
  });
  await page.reload();
  await openHomeProject(page, '桌面验收 · 潮汐档案');
  await page.locator('.nav [data-value="workbench"]').click();
  await waitBody(page);
  await page.click('[data-action="wb-console-toggle"]');
  await waitFor(page, '.ai-control');
  const original = await readBody(page);
  await page.click('[data-action="continue"]');
  await bodyMatches(page, original + '\n\n她把来信折好，走到门边听了一会儿。街上的脚步声停了，楼上的灯还亮着。');
  const applied = await readBody(page);
  check('显式注入的续写自动应用为最新正文', applied === original + '\n\n她把来信折好，走到门边听了一会儿。街上的脚步声停了，楼上的灯还亮着。');
  check('不再有待审稿、通过审阅与退回重写入口', (await page.locator('.candidate-preview, [data-action="approve-chapter"], [data-action="tweak-draft"], [data-action="return-draft"]').count()) === 0);
  check('工作流显示本章已完成', (await page.textContent('.workflow-card')).includes('本章已完成') && (await page.textContent('.wb-body-title-row .chapter-state')).includes('已完成'));
  await page.click('[data-action="wb-console-close"]');
  await page.waitForFunction(() => !document.querySelector('.wb-console-open'));
  await layout('续写自动应用后的写作台', { dock: false });
  await page.screenshot({ path: shotPath('10-auto-applied') });
});

await run('重启后数据仍在', async () => {
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '.review-paragraphs .review-para');
  const before = { paragraphs: await paraTexts(page), cards: await page.locator('.review-card').count() };
  await first.app.close();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  first = await launch('桌面验收 · 潮汐档案');
  page = first.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '.review-paragraphs .review-para');
  check('重启后正文一致', same(await paraTexts(page), before.paragraphs));
  check('重启后批注数一致', (await page.locator('.review-card').count()) === before.cards);
  await page.screenshot({ path: shotPath('11-restart') });
});

try {
  await first?.app.close();
} finally {
  cleanup();
}

step = '控制台';
check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

const failed = results.filter((item) => !item.ok);
fs.writeFileSync(reportPath, JSON.stringify({ finishedAt: new Date().toISOString(), width: WIDTH, height: HEIGHT, total: results.length, passed: results.length - failed.length, failed: failed.length, consoleErrors, results }, null, 2), 'utf8');
console.log('Evidence: ' + ARTIFACTS);
console.log('\n==== ' + (results.length - failed.length) + '/' + results.length + ' 通过，失败 ' + failed.length + ' ====');
process.exit(failed.length ? 1 : 0);

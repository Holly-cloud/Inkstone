// 核心链路端到端：在真实运行的应用里走一遍（双重隔离：工作区内假 profile + 试用标记）
// 载入一章 → 建批注 → 生成修订提案 → 行内与双栏对比 → 接受即写入 → 撤销 → 拒绝并填理由 → 再生成 → 修订记录可查，
// 并核对「未经接受，正文不变」与「原文改动后批注 stale、旧提案作废」。
// 修订用离线假实现；真实线路只验证「没有密钥时会打开模型线路对话框、不发请求」。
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
  const app = await electron.launch({ executablePath: ELECTRON, args: trialArgs({ root: ROOT, profile: PROFILE, fallback: FALLBACK }), cwd: ROOT, env: trialEnv(process.env, FALLBACK), timeout: 90000 });
  const page = await app.firstWindow();
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, title);
  check('隔离生效：数据库与标记在隔离目录里，兜底目录里没有数据库', fs.existsSync(path.join(PROFILE, 'writing.sqlite')) && fs.existsSync(path.join(PROFILE, MARKER_FILE)) && !fs.existsSync(path.join(FALLBACK, 'writing.sqlite')));
  // 按 E2E_WIDTH × E2E_HEIGHT 设定窗口内容尺寸，并确认渲染层真的按这个尺寸布局。
  await app.evaluate(({ BrowserWindow }, size) => { BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height); }, { width: WIDTH, height: HEIGHT });
  await page.waitForFunction((size) => window.innerWidth === size.width && window.innerHeight === size.height, { width: WIDTH, height: HEIGHT }, { timeout: 15000 });
  return { app, page };
}

// 布局检查：面板不压正文、正文区没有横向滚动、面板不透明、按钮不被裁切、提示条不盖按钮。
// 元素先滚进可视区再量；被滚动容器裁掉的部分不算「被面板盖住」。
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
      dockAlpha: dockEl ? alpha(getComputedStyle(dockEl).backgroundColor) : null,
      cardAlpha: card ? alpha(getComputedStyle(card).backgroundColor) : null,
      main: main ? rect(main) : null,
      pane: pane ? rect(pane) : null,
      stage: q('.writing-stage') ? rect(q('.writing-stage')) : null,
      paper: q('.paper') ? rect(q('.paper')) : null,
      mainOverflow: main ? main.scrollWidth - main.clientWidth : 0,
      paneOverflow: pane ? pane.scrollWidth - pane.clientWidth : 0,
      toast: toast && !toast.hidden ? rect(toast) : null,
      dockButtons: dockEl ? [...dockEl.querySelectorAll('button')].map(rect) : []
    };
  });
  const hit = (a, b) => Boolean(a && b) && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  const clip = (a, b) => (a && b ? { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) } : null);
  const withinX = (a, b) => Boolean(a && b) && a.left >= b.left - 0.5 && a.right <= b.right + 0.5;
  const span = (a) => `${Math.round(a.left)}–${Math.round(a.right)} × ${Math.round(a.top)}–${Math.round(a.bottom)}`;
  // 把元素滚进可视区再量：既要完整可见，也不能被面板盖住。
  const measure = (selector) => page.evaluate((sel) => {
    const els = [...document.querySelectorAll(sel)];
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
  const allVisible = (m) => Boolean(m) && m.items.every((it) => withinX(it, { left: 0, right: m.vw }) && it.top >= m.box.top - 0.5 && it.bottom <= m.box.bottom + 0.5 && !hit(it, base.dock));

  check(tag + '窗口内容尺寸为 ' + TAG, base.vw === WIDTH && base.vh === HEIGHT, `${base.vw}×${base.vh}`);
  check(tag + '正文区没有横向滚动', base.mainOverflow <= 1 && base.paneOverflow <= 1, `main ${base.mainOverflow}px / pane ${base.paneOverflow}px`);
  check(tag + (dock ? '批注面板已打开' : '批注面板默认收起'), dock ? Boolean(base.dock) : !base.dock, base.dock ? '' : '没有面板');
  if (dock && base.dock) {
    const stageVisible = clip(base.stage, base.main);
    const paperVisible = clip(clip(base.paper, base.pane), base.main);
    check(tag + '面板不压正文区', !hit(stageVisible, base.dock) && !hit(paperVisible, base.dock), `面板 ${span(base.dock)} / 正文可见区 ${span(stageVisible)}`);
    check(tag + '面板背景不透明', base.dockAlpha === 1 && (base.cardAlpha === null || base.cardAlpha === 1), `面板 ${base.dockAlpha} / 卡片 ${base.cardAlpha}`);
    check(tag + '面板里的按钮没有被横向裁切', base.dockButtons.length > 0 && base.dockButtons.every((b) => withinX(b, base.dock) && b.right <= base.vw + 0.5), `${base.dockButtons.filter((b) => !withinX(b, base.dock)).length} 个越界`);
    for (const [name, selector] of [['「审阅」开关', '[data-action="review-toggle"]'], ['「AI 辅助审阅」', '[data-action="review-ai"]']]) {
      const m = await measure(selector);
      if (!m) continue;
      check(tag + name + '完整可见、不被面板盖住', allVisible(m), m.items.map(span).join(' | '));
    }
  }
  if (split) {
    const m = await measure('.review-split-col');
    check(tag + '双栏对比完整可见、不被面板盖住', Boolean(m) && m.items.length === 2 && allVisible(m), m ? m.items.map(span).join(' | ') : '没有对比栏');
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
    check(tag + '提示条不盖住面板与「重新定位」', Boolean(geo.toast) && !hit(geo.toast, geo.dock) && !hit(geo.toast, geo.relocate), geo.toast ? `提示条 ${span(geo.toast)} / 按钮 ${geo.relocate ? span(geo.relocate) : '无'}` : '此刻没有提示条');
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
async function createAnnotation(page, type, note, { focusText = '', index = 1 } = {}) {
  if (focusText) {
    // 焦点句可能跨行：先把这一段滚进视口，再按每一行的片段从起点拖到终点。
    const lines = await page.evaluate((text) => {
      const el = document.querySelectorAll('.review-text')[1];
      el.scrollIntoView({ block: 'center' });
      const node = el.firstChild;
      const start = node.textContent.indexOf(text);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      window.getSelection().removeAllRanges();
      return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
    }, focusText);
    if (!lines.length) throw new Error('焦点句没有可框选的片段');
    const first = lines[0];
    await page.mouse.move(first.x + 1, first.y + first.h / 2);
    await page.mouse.down();
    for (const line of lines) await page.mouse.move(line.x + line.w - 1, line.y + line.h / 2, { steps: 10 });
    await page.mouse.up();
    await waitFor(page, '.review-chip.is-focus');
  } else {
    await page.click('.review-para >> nth=' + index);
    await waitFor(page, '.review-bar');
  }
  await page.click('[data-action="review-annotate"]');
  await waitFor(page, '#review-ann-form');
  await page.selectOption('#review-type', type);
  if (note) await page.fill('#review-note', note);
  await page.click('#review-ann-form button[type="submit"]');
  await waitToast(page, '批注已保存');
  return (await page.textContent('#toast')).replace('批注已保存：', '').trim();
}

seedDesktopFixture(PROFILE);
let first = await launch('雾港来信');
let page = first.page;
let original = [];
await importDesktopFixture(first.app, page, WORK);

async function exportBody() {
  const target = path.join(WORK, 'snapshot-' + results.length + '.json');
  await first.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, target);
  await page.click('.export-button');
  await waitFor(page, 'dialog[open] [data-action="download"][data-value="json"]');
  await page.click('dialog[open] [data-action="download"][data-value="json"]');
  await waitToast(page, '导出已完成');
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

await run('载入一章并进入审阅', async () => {
  check('启动后看到章节正文', (await page.locator('#manuscript').inputValue()).includes('雾是从海上来的'));
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '.review-paragraphs .review-para');
  original = await paraTexts(page);
  check('正文按段落显示', original.length === 8);
  check('批注面板默认收起', (await page.locator('#tool-dock').count()) === 0);
  await layout('进入审阅（面板收起）', { dock: false, toast: true });
  await page.screenshot({ path: shotPath('01-review') });
});

let styleAnn = '';
let emotionAnn = '';
await run('真实线路：没有密钥时只打开模型线路对话框，不发请求', async () => {
  styleAnn = await createAnnotation(page, 'style', '收尾太像 AI 写的', { index: 1 });
  check('默认修订模型是纸间线路', (await page.inputValue('#review-provider')) === 'zhijian');
  await cardOf(page, styleAnn).locator('[data-action="review-generate"]').click();
  await waitFor(page, 'dialog[open]');
  check('没有密钥时打开模型线路对话框', (await page.textContent('dialog[open]')).includes('模型线路'));
  check('没有产生提案', (await page.locator('.review-proposal').count()) === 0);
  check('正文未变', same(await paraTexts(page), original));
  await page.click('dialog[open] [data-action="close-dialog"]');
  await page.selectOption('#review-provider', 'fake');
  await waitToast(page, '已切换修订模型');
  check('可切换到离线假实现', (await page.inputValue('#review-provider')) === 'fake');
});

await run('焦点句 + 生成修订提案（假实现）', async () => {
  emotionAnn = await createAnnotation(page, 'emotion', '情绪太直白，像在替读者总结', { focusText: '汽笛响了两声，第二声比第一声短得多。' });
  check('批注卡片带着焦点句', (await cardOf(page, emotionAnn).textContent()).includes('焦点句'));
  check('该段出现两条色条与计数 2', (await page.locator('.review-para >> nth=1 >> .review-mark').count()) === 2 && (await page.textContent('.review-para >> nth=1 >> .review-count')) === '2');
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
  if (await next.locator('[data-action="review-toggle-input"]').count()) throw new Error('正常模式不应显示输入摘要');
  await page.locator('[data-action="model-settings"]').click();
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
  await page.click('.review-para >> nth=4');
  await waitFor(page, '.review-bar');
  await page.click('[data-action="review-annotate"]');
  await waitFor(page, '#review-ann-form');
  await page.selectOption('#review-type', 'transition');
  await page.fill('#review-note', '从甲板到船员这段跳得太快');
  await page.click('#review-ann-form button[type="submit"]');
  await waitToast(page, '批注已保存');
  transitionAnn = (await page.textContent('#toast')).replace('批注已保存：', '').trim();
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
  await page.click('.review-para >> nth=2');
  await waitFor(page, '.review-bar');
  await page.click('[data-action="review-annotate"]');
  await waitFor(page, '#review-ann-form');
  await page.selectOption('#review-type', 'emotion');
  await page.click('#review-ann-form button[type="submit"]');
  await waitToast(page, '批注已保存');
  paceAnn = (await page.textContent('#toast')).replace('批注已保存：', '').trim();
  await cardOf(page, paceAnn).locator('[data-action="review-generate"]').click();
  await waitFor(page, '.review-proposals .review-proposal >> nth=1');
  const before = await paraTexts(page);
  check('生成后正文未变', before[2] === '她还是回了头。');

  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '#manuscript');
  await page.click('[data-action="manual-edit"]');
  const body = await page.inputValue('#manuscript');
  const previousWorkflow = await page.locator('.workflow-card').elementHandle();
  await page.fill('#manuscript', body.replace('她还是回了头。', '她还是回了头。她没有说话。'));
  check('手动改正文后立即局部刷新工作流', await previousWorkflow.evaluate((card) => !card.isConnected));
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
  await page.click('.review-para >> nth=2');
  await page.click('[data-action="review-relocate-confirm"]');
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

await run('同一个待审区里同时看到待审稿与修订提案', async () => {
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '#manuscript');
  await page.click('[data-action="continue"]');
  await waitFor(page, '.candidate-preview');
  check('演示续写进入待审稿', (await page.textContent('.workflow-card')).includes('请审阅本章稿件'));
  check('同一张工作流卡片里有修订提案', (await page.locator('.workflow-card .review-proposals .review-proposal').count()) >= 1);
  await layout('待审稿与提案同卡片（面板收起）', { dock: false, toast: true });
  await page.screenshot({ path: shotPath('10-both-pending') });
  await page.click('[data-action="approve-chapter"]');
  await waitToast(page, '本章已通过人工审阅');
  check('通过审阅后章节标为已完成', (await page.textContent('.chapter-kicker')).includes('已完成'));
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

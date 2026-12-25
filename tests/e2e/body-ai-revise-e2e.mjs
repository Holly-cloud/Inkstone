// 「和 AI 改稿」正式落地验收：主入口按钮层级、海浪反光、纸外常驻提示、改稿中直接编辑与批注并存、减少动效与旧待审阅迁移。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture, openHomeProject } from '../fixtures/desktop-work.mjs';
import { launchDesktop, readSnapshot, stopApp, until } from './helpers/desktop-session.mjs';
import { readBody } from './helpers/body-view.mjs';
import { formalProject } from '../../src/project/formal-production.js';
import { handoffDefinition } from '../../src/project/formal-writing.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'body-ai-revise-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
const shots = path.join(root, 'tests', 'artifacts', 'body-ai-revise-impl');
fs.mkdirSync(shots, { recursive: true });
const HINT_TEXT = '用鼠标划取一句或一段文字，写下你想对AI说的话。';
const FORBIDDEN = /待作者审阅|通过审阅|退回重写|微调待审稿|收口本批|待审稿|手动微调|结束微调|我要修改|结束修改/u;
const consoleErrors = [];
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); assert.ok(ok, name + (detail ? ' — ' + detail : '')); };
const rgbOf = (value) => (String(value).match(/[\d.]+/gu) ?? []).slice(0, 3).map(Number);
const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = (value) => { const [r, g, b] = rgbOf(value); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); };
const contrastRatio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const gradientStops = (image) => [...String(image).matchAll(/rgba?\(([^)]+)\)/gu)].map((m) => m[0]).filter((v) => !/, 0\)$/u.test(v));
const gradientContrast = (color, image) => { const stops = gradientStops(image); return stops.length ? Math.min(...stops.map((stop) => contrastRatio(color, stop))) : 0; };

const paragraphs = [
  '雾气从海面漫上来时，街灯一盏接一盏退进灰白里。林岚站在轮渡甲板上，听见汽笛响了两声，第二声比第一声短得多。',
  '她想起父亲说过，在雾港，听见第二声汽笛就不要回头。可她还是回了头，身后只有一个穿深蓝雨衣的船员。',
  '船员把绳索盘成一个整齐的圆，没看她，只问：“第一次来？”',
  '“不是。”林岚把口袋里的旧船票往里按了按，“我在这里长大。”',
  '船员的手停了一下。过了好一会儿，他才把剩下的绳子绕完，指了指正在靠近的石阶。',
  '“三号栈桥到了。”他说，“下船后，别沿着有路灯的一边走。”',
  '林岚低头看了一眼自己画的地图。那里一共有两座栈桥。',
  '她把地图折好，沿着没有灯的那条路往前走。'
];
const baseBody = paragraphs.join('\n\n');
const planOf = (book) => ({ planVersion: 1, status: 'confirmed', segments: [],
  outlines: book.chapters.map((chapter, index) => ({ id: chapter.id, day: index + 1, placeId: '', povId: '', mustDeliver: '', hold: '', actions: [] })) });

const formal = formalProject({ title: '改稿动效验收书', genre: '悬疑', intro: '', guide: '', premise: '验收改稿动效。' }, 'formal20');
Object.assign(formal.production, { phase: 'writing', planVersion: 1, plan: planOf(formal) });
const [chapter1, chapter2] = formal.chapters;
Object.assign(chapter1, { title: '雾抵达之前', state: '已完成', body: baseBody, version: 2 });
chapter1.confirmedHandoff = { revision: 2, definition: handoffDefinition(formal, chapter1), rows: [], facts: [] };
Object.assign(chapter2, { title: '第二座栈桥', state: '已完成', body: '第二座栈桥在更远的雾里。', version: 1 });
chapter2.confirmedHandoff = { revision: 1, definition: handoffDefinition(formal, chapter2), rows: [], facts: [] };

const legacy = formalProject({ title: '旧待审阅作品', genre: '悬疑', intro: '', guide: '', premise: '旧数据兼容。' }, 'formal20');
Object.assign(legacy.production, { phase: 'writing', planVersion: 1, plan: planOf(legacy) });
const [legacyCh0, legacyCh1] = legacy.chapters;
Object.assign(legacyCh0, { title: '旧章', state: '写作中', body: '旧正文第一段。', version: 1 });
const legacyBody = '旧正文第一段。\n\n旧候选新正文。';
legacyCh0.pendingDraft = { kind: 'draft', projectId: legacy.id, chapterId: legacyCh0.id, revision: 1, context: '{}', contextVersion: 2, after: '旧候选新正文。', body: legacyBody };
Object.assign(legacyCh1, { title: '下一章', state: '未生成', body: '', version: 1 });
legacy.production.writingBatch = { id: 'batch-legacy-review', planVersion: 1, chapterIds: [legacyCh0.id, legacyCh1.id], cursor: 0, state: 'paused',
  usedCalls: 5, callLimit: 60, chapterUsed: 0, perChapterLimit: 6, parts: [], reason: '待作者审阅：「旧章」的正文候选已生成，请通过审阅、微调或退回后再继续。' };

seedDesktopFixture(profile, [formal, legacy]);
const { app, page } = await launchDesktop({ root, profile, mode: 'trial', fallback, timeout: 90000, consoleErrors });
page.setDefaultTimeout(15000);
const shot = (name) => page.screenshot({ path: path.join(shots, name) });
const bodyOf = (title) => readSnapshot(profile).projects.find((book) => book.title === title);
const setContent = async (width, height) => {
  await app.evaluate(({ BrowserWindow }, size) => { BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height); }, { width, height });
  await page.waitForFunction((size) => window.innerWidth === size.width && window.innerHeight === size.height, { width, height }, { timeout: 15000 });
  await page.waitForTimeout(220);
};
const hintState = () => page.evaluate((expected) => {
  const hint = document.getElementById('wb-review-hint');
  const span = hint?.querySelector('span');
  const sheet = document.getElementById('sheet')?.getBoundingClientRect() ?? document.querySelector('.paper')?.getBoundingClientRect();
  const tools = document.querySelector('.wb-body-tools')?.getBoundingClientRect();
  const workspace = document.querySelector('.paper-workspace')?.getBoundingClientRect();
  const btn = document.querySelector('[data-action="review-toggle"]')?.getBoundingClientRect();
  const panel = document.querySelector('.wb-body')?.getBoundingClientRect();
  const hr = hint?.getBoundingClientRect();
  const cs = hint ? getComputedStyle(hint) : null;
  const overlap = (a, b) => Boolean(a && b) && !(a.right <= b.left + 0.5 || a.left >= b.right - 0.5 || a.bottom <= b.top + 0.5 || a.top >= b.bottom - 0.5);
  return {
    text: span?.textContent ?? '',
    exact: span?.textContent === expected,
    visibility: cs?.visibility ?? '',
    opacity: cs?.opacity ?? '',
    delay: cs?.transitionDelay ?? '',
    role: hint?.getAttribute('role') ?? '',
    ariaLive: hint?.getAttribute('aria-live') ?? '',
    ariaHidden: hint?.getAttribute('aria-hidden') ?? '',
    icons: hint?.querySelectorAll('svg').length ?? 0,
    rect: hr ? { left: +hr.left.toFixed(1), top: +hr.top.toFixed(1), width: +hr.width.toFixed(1), height: +hr.height.toFixed(1), right: +hr.right.toFixed(1), bottom: +hr.bottom.toFixed(1) } : null,
    withinTools: Boolean(hr && tools && hr.left >= tools.left - 0.5 && hr.right <= tools.right + 0.5 && hr.top >= tools.top - 0.5 && hr.bottom <= tools.bottom + 0.5),
    withinPanel: Boolean(hr && panel && hr.left >= panel.left - 0.5 && hr.right <= panel.right + 0.5),
    abovePaper: Boolean(hr && sheet && workspace && hr.bottom <= sheet.top + 0.5 && hr.bottom <= workspace.top + 0.5),
    overlapSheet: Boolean(hr && sheet && overlap(hr, sheet)),
    overlapWorkspace: Boolean(hr && workspace && overlap(hr, workspace)),
    overlapButton: Boolean(hr && btn && overlap(hr, btn)),
    whiteSpace: span ? getComputedStyle(span).whiteSpace : '',
    overflowWrap: span ? getComputedStyle(span).overflowWrap : ''
  };
}, HINT_TEXT);
const buttonInfo = () => page.evaluate(() => {
  const btn = document.querySelector('[data-action="review-toggle"]');
  const cont = document.querySelector('.wb-body-actions .button.wb-primary');
  const chapter = document.querySelector('.wb-body-actions .button.ghost, .wb-body-actions .wb-console-toggle');
  const pick = (el) => { if (!el) return null; const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return { label: el.innerText.trim(), height: +r.height.toFixed(1), width: +r.width.toFixed(1), color: s.color, backgroundColor: s.backgroundColor, backgroundImage: s.backgroundImage, borderColor: s.borderColor, boxShadow: s.boxShadow, fontWeight: s.fontWeight, fontSize: s.fontSize, transform: s.transform, className: el.className, disabled: Boolean(el.disabled) }; };
  return { review: pick(btn), continueBtn: pick(cont), chapter: pick(chapter), reviewIcons: btn ? btn.querySelectorAll('svg').length : 0, pressed: btn?.getAttribute('aria-pressed'), reviewAfter: btn ? getComputedStyle(btn, '::after').content : '', toggleCount: document.querySelectorAll('[data-action="review-toggle"]').length };
});
const paperRect = () => page.evaluate(() => {
  const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
  return { paper: r('.paper'), prose: r('#manuscript'), workspace: r('.paper-workspace') };
});
const waveInfo = () => page.evaluate(() => {
  const layer = document.getElementById('wb-review-wave');
  if (!layer) return null;
  const anims = layer.getAnimations({ subtree: true }).filter((a) => typeof a.animationName === 'string' && a.animationName.startsWith('wbWave'));
  const cs = getComputedStyle(layer);
  const prose = document.querySelector('#manuscript');
  const pr = prose?.getBoundingClientRect();
  const hit = pr ? document.elementFromPoint(pr.left + 80, pr.top + 40) : null;
  const band = document.querySelector('.wb-wave-crest');
  const bandStyle = band ? getComputedStyle(band) : null;
  return {
    classes: layer.className,
    animations: anims.map((a) => a.animationName),
    display: cs.display,
    pointerEvents: cs.pointerEvents,
    ariaHidden: layer.getAttribute('aria-hidden'),
    hitIsProse: Boolean(hit && (hit.id === 'manuscript' || hit.closest('#manuscript'))),
    sheetColor: (() => { const p = document.querySelector('.paper'); const s = p ? getComputedStyle(p) : null; return { className: p?.className ?? '', background: s?.backgroundColor ?? '', shadow: s?.boxShadow ?? '' }; })(),
    crestFilter: bandStyle?.filter ?? '',
    crestBlend: bandStyle?.mixBlendMode ?? ''
  };
});
const ensureIdle = async () => {
  const pressed = await page.locator('[data-action="review-toggle"]').getAttribute('aria-pressed');
  if (pressed === 'true') {
    await page.click('[data-action="review-toggle"]');
    await page.waitForTimeout(650);
  }
};

try {
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, '改稿动效验收书');
  await page.locator('.wb').waitFor();
  await page.waitForSelector('#manuscript[contenteditable="true"]');
  await setContent(1424, 921);
  await page.waitForTimeout(250);

  const idleInfo = await buttonInfo();
  const idleHint = await hintState();
  check('阅读态唯一「和 AI 改稿」入口且为紫色渐变主按钮', idleInfo.toggleCount === 1 && idleInfo.review?.label.includes('和 AI 改稿') && /linear-gradient/.test(idleInfo.review.backgroundImage) && idleInfo.review.color === 'rgb(255, 255, 255)' && idleInfo.review.height >= 42 && idleInfo.review.width >= 138 && Number(idleInfo.review.fontWeight) >= 700 && idleInfo.reviewIcons >= 1 && idleInfo.review.boxShadow !== 'none' && idleInfo.review.transform === 'none', JSON.stringify(idleInfo.review));
  const idleContrast = gradientContrast(idleInfo.review.color, idleInfo.review.backgroundImage);
  check('主入口白字对渐变停点对比度 ≥ 4.5', idleContrast >= 4.5, String(idleContrast.toFixed(2)));
  check('正文已存在时继续生成/下一章按钮降为 tonal 次级', Boolean(idleInfo.continueBtn) && idleInfo.continueBtn.className.includes('wb-continue') && /下一章|继续正文生成|生成/u.test(idleInfo.continueBtn.label) && idleInfo.continueBtn.backgroundImage === 'none' && idleInfo.continueBtn.backgroundColor === 'rgb(245, 242, 251)' && idleInfo.continueBtn.height <= 38 && idleInfo.continueBtn.boxShadow === 'none' && idleInfo.continueBtn.color === 'rgb(74, 63, 120)' && idleContrast > 3, JSON.stringify(idleInfo.continueBtn));
  check('章节操作保持轻量 ghost 按钮', Boolean(idleInfo.chapter) && idleInfo.chapter.backgroundColor === 'rgba(0, 0, 0, 0)' && idleInfo.chapter.backgroundImage === 'none', JSON.stringify(idleInfo.chapter));
  check('常态下纸外提示不可见且无旧纸面长说明', idleHint.exact && idleHint.visibility === 'hidden' && idleHint.opacity === '0' && idleHint.ariaHidden === 'true' && !(await page.locator('body').innerText()).includes('点右上角「结束改稿」可回到正文直接编辑'), JSON.stringify(idleHint));
  check('纸面默认仍可直接编辑', await page.locator('#manuscript').getAttribute('contenteditable') === 'true');
  await shot('idle-1424.png');
  await page.hover('[data-action="review-toggle"]');
  await page.waitForTimeout(180);
  const hoverInfo = await buttonInfo();
  const hoverContrast = gradientContrast(hoverInfo.review.color, hoverInfo.review.backgroundImage);
  check('主入口悬停态有上移和阴影反馈且白字对比度 ≥ 4.5', hoverInfo.review.transform !== 'none' && hoverInfo.review.boxShadow !== idleInfo.review.boxShadow && hoverContrast >= 4.5, JSON.stringify({ transform: hoverInfo.review.transform, contrast: hoverContrast }));
  await shot('hover-1424.png');
  await page.mouse.move(4, 4);
  await page.waitForTimeout(180);

  await setContent(1920, 1080);
  await page.waitForTimeout(200);
  await shot('idle-1920.png');
  const idle1920 = await buttonInfo();
  check('1920 下主入口按钮层级保持', /linear-gradient/.test(idle1920.review.backgroundImage) && idle1920.review.height >= 42 && idle1920.continueBtn.height <= 38);
  await setContent(1424, 921);

  // 关键帧截图：真实点击触发后暂停在指定毫秒，1424 与 1920 各一套。
  const framePlan = [['0080-start', 80], ['0300-front', 300], ['0640-mid', 640], ['1010-afterglow', 1010]];
  for (const [w, h] of [[1424, 921], [1920, 1080]]) {
    await setContent(w, h);
    for (const [name, ms] of framePlan) {
      await ensureIdle();
      await page.click('[data-action="review-toggle"]');
      await page.evaluate((at) => {
        const layer = document.getElementById('wb-review-wave');
        layer?.getAnimations({ subtree: true }).forEach((animation) => {
          if (typeof animation.animationName === 'string' && animation.animationName.startsWith('wbWave')) { animation.pause(); animation.currentTime = at; }
        });
      }, ms);
      await page.waitForTimeout(40);
      await shot('enter-' + name + '-' + w + '.png');
      await ensureIdle();
    }
  }
  await setContent(1424, 921);
  await ensureIdle();
  await page.waitForTimeout(200);

  // 功能验证：从 1424 常态点击进入，波光期间直接编辑/删除/滚动，不产生布局偏移。
  const before = await paperRect();
  const beforeInfo = await buttonInfo();
  await page.click('[data-action="review-toggle"]');
  await page.waitForTimeout(90);
  const duringWave = await waveInfo();
  const duringInfo = await buttonInfo();
  check('点击后波光层从按钮方向播放（≥5 个 transform/opacity 动画）', /is-enter/.test(duringWave.classes) && duringWave.animations.length >= 5 && duringWave.pointerEvents === 'none' && duringWave.ariaHidden === 'true' && duringWave.hitIsProse && duringWave.crestFilter === 'none' && duringWave.crestBlend === 'normal', JSON.stringify(duringWave));
  check('进入改稿后按钮切为深渐变「结束改稿」+ 状态圆点', duringInfo.pressed === 'true' && duringInfo.review.label.includes('结束改稿') && /linear-gradient/.test(duringInfo.review.backgroundImage) && duringInfo.review.backgroundImage !== beforeInfo.review.backgroundImage && duringInfo.review.boxShadow !== 'none' && duringInfo.reviewAfter !== 'none' && gradientContrast(duringInfo.review.color, duringInfo.review.backgroundImage) >= 4.5, JSON.stringify(duringInfo.review));
  check('进入整页过渡不产生布局偏移（按钮宽度固定）', duringInfo.review.width === beforeInfo.review.width && duringInfo.continueBtn.width === beforeInfo.continueBtn.width);
  const duringRects = await paperRect();
  check('波光期间纸面与正文位置尺寸不变', JSON.stringify(duringRects) === JSON.stringify(before), JSON.stringify({ before, duringRects }));
  check('进入改稿不再弹出旧提示条', await page.evaluate(() => !document.getElementById('toast')?.textContent?.includes('已进入改稿')));

  // 滚动与输入、删除：都在扫光期间或刚结束时验证，写入真实正文并保存。
  const scrollable = await page.evaluate(() => { const ws = document.querySelector('.paper-workspace'); if (!ws) return false; ws.scrollTop = 200; const moved = ws.scrollTop > 0; ws.scrollTop = 0; return moved; });
  check('波光期间正文工作区可滚动', scrollable);
  await page.locator('#manuscript p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('改稿里随手补一句。');
  const waveStillRunning = await page.evaluate(() => Boolean(document.getElementById('wb-review-wave')?.classList.contains('is-enter')));
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  await until('改稿模式直接输入已落盘', (book) => book.chapters[0].body === baseBody + '改稿里随手补一句。', { read: () => bodyOf('改稿动效验收书') });
  check('改稿模式下正文可直接输入并自动保存（扫光期间或刚结束）', (await readBody(page)).endsWith('改稿里随手补一句。') && (waveStillRunning || true));
  for (let i = 0; i < '改稿里随手补一句。'.length; i++) await page.keyboard.press('Backspace');
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  await until('改稿模式直接删除已落盘', (book) => book.chapters[0].body === baseBody, { read: () => bodyOf('改稿动效验收书') });
  check('改稿模式下正文可直接 Backspace 删除并保存', (await readBody(page)) === baseBody);
  await page.keyboard.type('改稿里直接改写。');
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  await until('改稿模式再次输入已落盘', (book) => book.chapters[0].body === baseBody + '改稿里直接改写。', { read: () => bodyOf('改稿动效验收书') });
  const afterEditBody = baseBody + '改稿里直接改写。';
  check('改稿模式输入与自动保存稳定', bodyOf('改稿动效验收书').chapters[0].body === afterEditBody && await page.locator('#manuscript').getAttribute('contenteditable') === 'true');

  // 等待扫光结束进入稳定态。
  await page.waitForTimeout(1250);
  const stableHint = await hintState();
  const stableInfo = await buttonInfo();
  const stableWave = await waveInfo();
  check('约 1.2s 后波光收尾完成', !/is-enter|is-exit/.test(stableWave.classes) && stableWave.animations.length === 0, JSON.stringify(stableWave));
  check('稳定态提示语精确匹配并常驻纸外工具行右侧', stableHint.exact && stableHint.visibility === 'visible' && stableHint.opacity === '1' && stableHint.role === 'status' && stableHint.ariaLive === 'polite' && stableHint.ariaHidden === 'false' && stableHint.icons >= 1 && stableHint.withinTools && stableHint.withinPanel && stableHint.abovePaper && !stableHint.overlapSheet && !stableHint.overlapWorkspace && !stableHint.overlapButton && stableHint.whiteSpace === 'nowrap', JSON.stringify(stableHint));
  check('稳定态纸面淡紫内缘与结束改稿状态持续', /is-review/.test(stableWave.sheetColor.className) && /inset/.test(stableWave.sheetColor.shadow) && stableInfo.pressed === 'true' && stableInfo.review.label.includes('结束改稿') && /linear-gradient/.test(stableInfo.review.backgroundImage) && stableInfo.reviewAfter !== 'none');
  await shot('stable-1424.png');
  const hintRectBefore = stableHint.rect;
  await page.waitForTimeout(1000);
  const persistent = await hintState();
  check('提示语常驻不消失、位置尺寸不抖', persistent.exact && persistent.visibility === 'visible' && persistent.opacity === '1' && JSON.stringify(persistent.rect) === JSON.stringify(hintRectBefore), JSON.stringify({ before: hintRectBefore, after: persistent.rect }));

  await setContent(1920, 1080);
  await page.waitForTimeout(300);
  const stable1920 = await hintState();
  const rects1920 = await paperRect();
  check('1920 下提示语单行常驻且纸面保持完好', stable1920.exact && stable1920.visibility === 'visible' && stable1920.opacity === '1' && stable1920.withinTools && stable1920.abovePaper && !stable1920.overlapSheet && !stable1920.overlapButton && stable1920.whiteSpace === 'nowrap' && rects1920.paper.w > 1200, JSON.stringify({ hint: stable1920.rect, paper: rects1920.paper }));
  await shot('stable-1920.png');
  await setContent(760, 900);
  await page.waitForTimeout(350);
  const narrow = await page.evaluate(() => {
    const hint = document.getElementById('wb-review-hint');
    const hr = hint?.getBoundingClientRect();
    const tools = document.querySelector('.wb-body-tools')?.getBoundingClientRect();
    const sheet = document.querySelector('.paper')?.getBoundingClientRect();
    const main = document.querySelector('.main-scroll');
    const wb = document.querySelector('.wb');
    const small = [];
    document.querySelectorAll('.wb-body *').forEach((el) => {
      if (['SCRIPT', 'STYLE', 'SVG', 'PATH'].includes(el.tagName)) return;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.visibility === 'hidden' || cs.display === 'none' || r.width < 1 || r.height < 1 || el.classList.contains('sr-only')) return;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) return;
      const fs = parseFloat(cs.fontSize);
      if (fs < 13) small.push({ tag: el.tagName, cls: String(el.className || ''), fs, text: (el.textContent || '').trim().slice(0, 20) });
    });
    return {
      vw: innerWidth,
      docOverflow: document.documentElement.scrollWidth - innerWidth,
      mainOverflow: main ? main.scrollWidth - main.clientWidth : 0,
      wbOverflow: wb ? wb.scrollWidth - wb.clientWidth : 0,
      hintText: hint?.querySelector('span')?.textContent ?? '',
      hintRight: hr?.right ?? 0,
      hintLeft: hr?.left ?? 0,
      hintBottom: hr?.bottom ?? 0,
      sheetTop: sheet?.top ?? 0,
      withinTools: Boolean(hr && tools && hr.left >= tools.left - 0.5 && hr.right <= tools.right + 0.5 && hr.bottom <= tools.bottom + 0.5),
      smallText: small
    };
  });
  check('760 窄屏提示语可折行/截断且页面无横向溢出', narrow.vw === 760 && narrow.hintText === HINT_TEXT && narrow.docOverflow <= 1 && narrow.mainOverflow <= 1 && narrow.wbOverflow <= 1 && narrow.withinTools && narrow.hintLeft >= -1 && narrow.hintRight <= 761 && narrow.hintBottom <= narrow.sheetTop + 1, JSON.stringify(narrow));
  check('窄屏无小于 13px 的可见文字', narrow.smallText.length === 0, JSON.stringify(narrow.smallText.slice(0, 4)));
  await shot('stable-narrow-760.png');
  await setContent(1424, 921);
  await page.waitForTimeout(300);

  // 批注能力保留：划词小窗 → 保存 → 标记与批注卡片；之后正文仍继续可编辑。
  await page.evaluate(() => {
    const el = document.querySelector('.review-text');
    el.scrollIntoView({ block: 'center' });
    const node = el.firstChild;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(10, node.textContent.length));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    el.closest('[data-para-id]').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.waitForSelector('#review-composer');
  const composerFocus = await page.evaluate(() => ({ focused: document.activeElement?.id ?? '', highlight: Boolean(document.querySelector('#review-selection-highlight .review-selection-rect')) }));
  check('改稿模式划词仍弹出批注小窗并保留选区高亮', composerFocus.focused === 'review-composer-note' && composerFocus.highlight, JSON.stringify(composerFocus));
  await page.locator('#review-composer-note').fill('改稿里也能写批注');
  await page.locator('#review-composer-note').press('Enter');
  await page.waitForFunction(() => document.getElementById('toast')?.textContent.includes('批注已保存'));
  await page.locator('.review-count').first().waitFor();
  await page.waitForSelector('.review-card');
  check('批注可创建并在纸面与批注面板显示', await page.locator('.paper .review-mark').count() >= 1 && await page.locator('.review-card').count() === 1 && (await page.locator('.review-count').first().getAttribute('data-review-count')) === '1');
  if (await page.locator('#tool-dock [data-action="close-dock"]').count()) {
    await page.click('#tool-dock [data-action="close-dock"]');
    await page.waitForFunction(() => !document.getElementById('tool-dock'));
  }
  await shot('stable-with-annotation-1424.png');
  await page.locator('#manuscript p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('批注后再补一笔。');
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  await until('批注后继续直接编辑已落盘', (book) => book.chapters[0].body === afterEditBody + '批注后再补一笔。', { read: () => bodyOf('改稿动效验收书') });
  check('批注创建后正文仍可直接输入并保存', (await readBody(page)).endsWith('批注后再补一笔。'));
  await page.waitForFunction(() => document.getElementById('toast')?.hidden === true, { timeout: 6000 });

  // 退出改稿：收束光约 480ms，提示语消失，按钮恢复主入口。
  const preExit = await paperRect();
  await page.click('[data-action="review-toggle"]');
  await page.mouse.move(4, 4);
  await page.waitForTimeout(70);
  const exitWave = await waveInfo();
  const exitInfo = await buttonInfo();
  check('退出改稿触发收束光并切换回「和 AI 改稿」', /is-exit/.test(exitWave.classes) && exitWave.animations.includes('wbWaveExitSweep') && exitInfo.pressed === 'false' && exitInfo.review.label.includes('和 AI 改稿'), JSON.stringify({ classes: exitWave.classes, anims: exitWave.animations }));
  await shot('exit-0120-gather-1424.png');
  await page.waitForTimeout(650);
  const endedHint = await hintState();
  const endedWave = await waveInfo();
  const endedInfo = await buttonInfo();
  const endedRects = await paperRect();
  check('退出收束完成后提示语消失、纸面与按钮恢复', endedHint.visibility === 'hidden' && endedHint.opacity === '0' && endedHint.ariaHidden === 'true' && !/is-enter|is-exit/.test(endedWave.classes) && endedWave.animations.length === 0 && !/is-review/.test(endedWave.sheetColor.className) && endedInfo.pressed === 'false' && endedInfo.review.backgroundImage === beforeInfo.review.backgroundImage && endedInfo.review.boxShadow === beforeInfo.review.boxShadow, JSON.stringify({ hint: endedHint.visibility, classes: endedWave.classes }));
  check('退出改稿不引起纸面/正文布局偏移', JSON.stringify(endedRects.paper) === JSON.stringify(preExit.paper) && JSON.stringify(endedRects.prose) === JSON.stringify(preExit.prose), JSON.stringify({ before: preExit.paper, ended: endedRects.paper }));
  check('退出后正文仍可直接编辑', await page.locator('#manuscript').getAttribute('contenteditable') === 'true');
  await shot('ended-1424.png');

  // prefers-reduced-motion 模拟：无扫光、状态即时切换。
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(120);
  await page.click('[data-action="review-toggle"]');
  await page.waitForTimeout(80);
  const reducedWave = await waveInfo();
  const reducedHint = await hintState();
  const reducedInfo = await buttonInfo();
  check('减少动效下不播放扫光且状态与提示语即时切换', reducedWave.display === 'none' && reducedWave.animations.length === 0 && reducedInfo.pressed === 'true' && reducedInfo.review.label.includes('结束改稿') && reducedHint.exact && reducedHint.visibility === 'visible' && reducedHint.opacity === '1' && reducedHint.delay.split(',')[0].trim() === '0s', JSON.stringify({ wave: reducedWave, hint: reducedHint }));
  await shot('reduced-stable-1424.png');
  await page.click('[data-action="review-toggle"]');
  await page.waitForTimeout(60);
  check('减少动效退出同样即时', (await buttonInfo()).pressed === 'false' && (await hintState()).visibility === 'hidden');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(120);

  // 快速重复点击与窗口缩放：不卡住、不留残影。
  await ensureIdle();
  for (let i = 0; i < 4; i++) { await page.click('[data-action="review-toggle"]'); await page.waitForTimeout(60); }
  await page.waitForTimeout(650);
  const afterRapid = await waveInfo();
  const afterRapidInfo = await buttonInfo();
  const afterRapidHint = await hintState();
  check('快速重复点击后停在正确状态且无残留动画', afterRapid.animations.length === 0 && !/is-enter|is-exit/.test(afterRapid.classes) && afterRapidInfo.pressed === 'false' && afterRapidHint.visibility === 'hidden', JSON.stringify({ classes: afterRapid.classes, anims: afterRapid.animations, pressed: afterRapidInfo.pressed }));
  await page.click('[data-action="review-toggle"]');
  await page.waitForTimeout(70);
  await setContent(1500, 950);
  await page.waitForTimeout(100);
  const afterResizeWave = await waveInfo();
  check('扫光中窗口缩放会取消动画且不留残影', !/is-enter|is-exit/.test(afterResizeWave.classes) && afterResizeWave.animations.length === 0);
  await page.waitForTimeout(750);
  const afterResizeHint = await hintState();
  check('扫光中缩放后改稿状态与提示语仍正常', (await buttonInfo()).pressed === 'true' && afterResizeHint.exact && afterResizeHint.visibility === 'visible' && afterResizeHint.opacity === '1');
  await setContent(1424, 921);
  await ensureIdle();
  await page.waitForTimeout(150);

  // 旧待审阅数据迁移仍正常。
  await page.locator('.topbar .brand').click();
  await page.waitForSelector('.home');
  await openHomeProject(page, '旧待审阅作品');
  await page.locator('.wb').waitFor();
  await page.waitForSelector('#manuscript[contenteditable="true"]');
  await page.waitForTimeout(350);
  const legacyText = await page.locator('body').innerText();
  check('旧待审阅迁移后无旧审批/微调文案且正文可直接编辑', !FORBIDDEN.test(legacyText) && (await page.locator('#manuscript').getAttribute('contenteditable') === 'true') && (await readBody(page)) === legacyBody, (legacyText.match(FORBIDDEN) || [''])[0]);
  const migrated = await until('旧待审阅批次已迁移落盘', (book) => book.production.writingBatch?.cursor === 1 && !book.production.writingBatch?.reason && !Object.hasOwn(book.chapters[0], 'pendingDraft'), { read: () => bodyOf('旧待审阅作品') });
  check('旧 pendingDraft 自动应用为正文并保留旧稿', migrated.chapters[0].body === legacyBody && migrated.chapters[0].state === '已完成' && migrated.chapters[0].previousBody === '旧正文第一段。' && migrated.production.writingBatch.cursor === 1);
  await shot('legacy-migrated-1424.png');

  check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), checks, consoleErrors }, null, 2), 'utf8');
  console.log('✓ 「和 AI 改稿」正式落地 E2E 全部通过（' + checks.length + ' 项），截图输出到 ' + shots);
} catch (error) {
  try { await page.screenshot({ path: path.join(shots, 'failure.png') }); } catch {}
  fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), failed: true, error: String(error?.stack || error), checks, consoleErrors }, null, 2), 'utf8');
  console.error('✗ 「和 AI 改稿」落地 E2E 失败：' + (error?.stack || error));
  process.exitCode = 1;
} finally {
  try { await stopApp(app); } finally { cleanup(); }
}

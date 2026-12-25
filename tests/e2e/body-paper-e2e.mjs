// 正文「舒适宽纸」版面验收：五档纸宽/文字栏/字号、纸面纯净、纸外工具条与过期提示、单滚动到底、
// 批注/审阅/手动微调/旧稿/空正文/导入保护，并输出正式截图到 tests/artifacts/body-editor-impl。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture, openHomeProject } from '../fixtures/desktop-work.mjs';
import { launchDesktop, readSnapshot, stopApp } from './helpers/desktop-session.mjs';
import { formalProject } from '../../src/project/formal-production.js';
import { handoffDefinition } from '../../src/project/formal-writing.js';
import { materialFromInput } from '../../src/project/material.js';
import { makeChapter } from '../../src/chapters/chapter-model.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'body-paper-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
const shots = path.join(root, 'tests', 'artifacts', 'body-editor-impl');
fs.mkdirSync(shots, { recursive: true });
const consoleErrors = [];
const FORBIDDEN = /土壤|农作物|生长|修剪|待审稿|待审阅|通过审阅|退回重写|微调待审稿|收口本批/u;

const longParagraph = (index) => '第 ' + (index + 1) + ' 段，雾从海面漫上来，她翻开旧账本，沿着潮声一直走到栈桥尽头，灯光在水面上碎成一条细长的路。';
const longBody = Array.from({ length: 34 }, (_, index) => longParagraph(index)).join('\n\n');
const planOf = (book) => ({
  planVersion: 1, status: 'confirmed', segments: [],
  outlines: book.chapters.map((chapter, index) => ({ id: chapter.id, day: index + 1, placeId: '', povId: '', mustDeliver: '', hold: '', actions: [] })),
});

const formal = formalProject({ title: '纸面验收 · 规划书', genre: '悬疑', intro: '', guide: '', premise: '林岚查清旧案。' }, 'formal20');
Object.assign(formal.production, { phase: 'writing', planVersion: 1, plan: planOf(formal) });
const [normalCh, staleCh, emptyCh, shortCh] = formal.chapters;
Object.assign(normalCh, { title: '长夜渡口', state: '已完成', body: longBody, version: 2, previousBody: '旧稿第一段。\n\n旧稿第二段。' });
normalCh.confirmedHandoff = { revision: 2, definition: handoffDefinition(formal, normalCh), rows: [], facts: [] };
Object.assign(staleCh, { title: '过期的一章', state: '已完成', body: '过期章节第一段。\n\n过期章节第二段。', version: 2 });
staleCh.confirmedHandoff = { revision: 1, definition: handoffDefinition(formal, staleCh), rows: [], facts: [] };
Object.assign(emptyCh, { title: '空白页', state: '未生成', body: '', version: 1 });
Object.assign(shortCh, { title: '短章', state: '已完成', body: '短章第一段。\n\n短章第二段。', version: 2 });
shortCh.confirmedHandoff = { revision: 2, definition: handoffDefinition(formal, shortCh), rows: [], facts: [] };

const imported = formalProject({ title: '纸面验收 · 导入保护', genre: '悬疑', intro: '', guide: '', premise: '旧稿续写。' }, 'formal20');
Object.assign(imported.production, { phase: 'writing', planVersion: 1, plan: planOf(imported) });
imported.material = materialFromInput({ rawText: '第一章 旧章\n这是导入的已有正文。\n\n第二段。', kind: 'manuscript', usage: 'continuation' });
const importedCh = imported.chapters[0];
Object.assign(importedCh, { title: '旧章', state: '已完成', body: '这是导入的已有正文。\n\n第二段。', version: 1, imported: { locked: true } });
importedCh.confirmedHandoff = { revision: 1, definition: handoffDefinition(imported, importedCh), rows: [], facts: [] };

const freeCh = makeChapter('自由章节');
Object.assign(freeCh, { beat: '自由写作。', goal: 1200, state: '写作中', version: 1, body: '自由正文第一段。\n\n自由正文第二段。' });
const freeBook = { id: 'body-free', title: '纸面验收 · 自由', genre: '悬疑', intro: '', premise: '', guide: '', entries: [], relations: [], threads: [],
  rules: { version: 1, counters: {}, items: [], settings: { autoSuggest: false, provider: 'zhijian' } }, chapters: [freeCh], lastChapterId: freeCh.id };

seedDesktopFixture(profile, [formal, imported, freeBook]);

const { app, page } = await launchDesktop({ root, profile, mode: 'trial', fallback, timeout: 90000, consoleErrors });
page.setDefaultTimeout(15000);
const shot = (name) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });
const setSize = async (width, height) => {
  await page.setViewportSize({ width, height });
  await page.waitForFunction((size) => innerWidth === size.width && innerHeight === size.height, { width, height });
  await page.waitForTimeout(220);
};
const openChapter = async (index, title) => {
  await page.locator('.wb-axis .chapter-tab').nth(index).click();
  await page.waitForFunction((text) => document.querySelector('.wb-body-title')?.textContent.includes(text), title);
  await page.waitForTimeout(120);
};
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
const measurePaper = () => page.evaluate(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const paper = document.querySelector('.paper');
  const workspace = document.querySelector('.paper-workspace');
  const prose = document.querySelector('.paper-prose');
  const paragraph = prose?.querySelector('p');
  const style = paper ? getComputedStyle(paper) : null;
  const proseStyle = prose ? getComputedStyle(prose) : null;
  const paraStyle = paragraph ? getComputedStyle(paragraph) : null;
  const wsStyle = workspace ? getComputedStyle(workspace) : null;
  const nestedScrollers = paper ? [...paper.querySelectorAll('*')].filter((node) => ['auto', 'scroll'].includes(getComputedStyle(node).overflowY)).length : 0;
  const paperControls = paper ? [...paper.querySelectorAll('button, h1, h2, h3, textarea, input, select, [data-action], .badge, .chapter-kicker, .paper-toolbar, .paper-foot, .review-notice, .material-import-banner')].map((node) => node.tagName + '.' + (typeof node.className === 'string' ? node.className : '')) : [];
  const minHeight = workspace && paper ? Math.round(Math.min(paper.getBoundingClientRect().width * 1.414, workspace.clientHeight * 1.25)) : 0;
  const paperRect = paper ? paper.getBoundingClientRect() : null;
  const lastText = paper ? paper.querySelector('.paper-prose p:last-child') ?? paper.querySelector('.review-para:last-child .review-text') : null;
  const lastRect = lastText ? lastText.getBoundingClientRect() : null;
  const padTop = style ? parseFloat(style.paddingTop) : 0;
  const padBottom = style ? parseFloat(style.paddingBottom) : 0;
  const proseHeight = prose ? prose.scrollHeight : (paper?.querySelector('.paper-review')?.scrollHeight ?? 0);
  const paperNoOverflow = Boolean(paper && paper.scrollHeight <= paper.clientHeight + 1);
  const paperCoversContent = Boolean(paperRect && paper && paperRect.height + 1 >= proseHeight + padTop + padBottom);
  const lastParaInside = Boolean(paperRect && lastRect && lastRect.bottom <= paperRect.bottom - padBottom + 1 && lastRect.top >= paperRect.top + padTop - 1);
  return {
    vw: innerWidth, vh: innerHeight,
    paper: box(paper), workspace: box(workspace), prose: box(prose), paragraphCount: prose ? prose.querySelectorAll('p').length : 0,
    paperStyle: style ? { radius: style.borderRadius, background: style.backgroundColor, borderColor: style.borderTopColor, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, paddingLeft: style.paddingLeft, overflowY: style.overflowY, minHeight: style.minHeight, boxShadow: style.boxShadow } : null,
    proseStyle: proseStyle ? { fontSize: parseFloat(proseStyle.fontSize), lineHeight: parseFloat(proseStyle.lineHeight), fontFamily: proseStyle.fontFamily, letterSpacing: proseStyle.letterSpacing } : null,
    paraStyle: paraStyle ? { textIndent: parseFloat(paraStyle.textIndent), marginBottom: parseFloat(paraStyle.marginBottom), fontSize: parseFloat(paraStyle.fontSize) } : null,
    wsStyle: wsStyle ? { paddingLeft: wsStyle.paddingLeft, paddingTop: wsStyle.paddingTop, background: wsStyle.backgroundColor, overflowY: wsStyle.overflowY } : null,
    minHeight, nestedScrollers, paperControls,
    paperNoOverflow, paperCoversContent, lastParaInside,
    contentHeight: Math.round(proseHeight), lastParagraph: lastText ? lastText.textContent : '', lastRect: box(lastText),
    scroll: workspace ? { top: workspace.scrollTop, height: workspace.clientHeight, scrollHeight: workspace.scrollHeight } : null,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    wsOverflow: workspace ? workspace.scrollWidth - workspace.clientWidth : 0,
    toolsOverflow: document.querySelector('.wb-body-tools') ? document.querySelector('.wb-body-tools').scrollWidth - document.querySelector('.wb-body-tools').clientWidth : 0,
    paperOverflow: paper ? paper.scrollWidth - paper.clientWidth : 0,
    paperInside: Boolean(paper && workspace && paper.getBoundingClientRect().left >= workspace.getBoundingClientRect().left - 1 && paper.getBoundingClientRect().right <= workspace.getBoundingClientRect().right + 1),
    alert: box(document.querySelector('.wb-alert.is-stale')),
    tools: box(document.querySelector('.wb-body-tools')),
  };
});
const SPECS = {
  1920: { paper: 1434, prose: 840, fontSize: 20, lineHeight: 38, wsPad: 20, padTop: 76, padBottom: 88 },
  1424: { paper: 938, prose: 798, fontSize: 19, lineHeight: 36.1, wsPad: 20, padTop: 64, padBottom: 72 },
  1100: { paper: 674, prose: 618, fontSize: 18, lineHeight: 34.2, wsPad: 10, padTop: 48, padBottom: 56 },
  960: { paper: 578, prose: 538, fontSize: 18, lineHeight: 33.3, wsPad: 8, padTop: 40, padBottom: 48 },
  760: { paper: 418, prose: 386, fontSize: 18, lineHeight: 33.3, wsPad: 6, padTop: 32, padBottom: 40 },
};
const SIZES = [[1920, 1080], [1424, 921], [1100, 921], [960, 900], [760, 900]];

try {
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, '纸面验收 · 规划书');
  await page.locator('.wb').waitFor();
  await page.waitForSelector('.paper-prose');
  const report = {};

  // ── 五档尺寸：纸宽 / 文字栏 / 字号 / 行高 / 纸内边距 / 单滚动 / 无纸内控件 ──
  for (const [width, height] of SIZES) {
    await setSize(width, height);
    await page.evaluate(() => { const ws = document.querySelector('.paper-workspace'); if (ws) ws.scrollTop = 0; });
    const m = await measurePaper();
    const spec = SPECS[width];
    const tag = width + '×' + height;
    assert.ok(Math.abs(m.paper.width - spec.paper) <= 3, tag + ' 纸宽 ' + m.paper.width + ' ≈ ' + spec.paper);
    assert.ok(Math.abs(m.prose.width - spec.prose) <= 3, tag + ' 文字栏 ' + m.prose.width + ' ≈ ' + spec.prose);
    assert.ok(Math.abs(m.proseStyle.fontSize - spec.fontSize) < 0.1, tag + ' 字号 ' + m.proseStyle.fontSize);
    assert.ok(Math.abs(m.proseStyle.lineHeight - spec.lineHeight) <= 0.8, tag + ' 行高 ' + m.proseStyle.lineHeight + ' ≈ ' + spec.lineHeight);
    assert.ok(Math.abs(parseFloat(m.wsStyle.paddingLeft) - spec.wsPad) <= 0.5, tag + ' 工作区边距 ' + m.wsStyle.paddingLeft);
    assert.ok(Math.abs(parseFloat(m.paperStyle.paddingTop) - spec.padTop) <= 0.5, tag + ' 纸内上边距 ' + m.paperStyle.paddingTop);
    assert.ok(Math.abs(parseFloat(m.paperStyle.paddingBottom) - spec.padBottom) <= 0.5, tag + ' 纸内下边距 ' + m.paperStyle.paddingBottom);
    assert.equal(m.paperStyle.radius, '4px', tag + ' 纸页圆角 4px');
    assert.equal(m.paperStyle.overflowY, 'visible', tag + ' 纸页不内部滚动');
    assert.equal(m.nestedScrollers, 0, tag + ' 纸内嵌套滚动容器为 0');
    assert.equal(m.wsStyle.overflowY, 'auto', tag + ' 工作区是滚动容器');
    assert.ok(Math.abs(m.paraStyle.textIndent - m.paraStyle.fontSize * 2) <= 0.2, tag + ' 首行缩进 2em');
    const gapRatio = m.paraStyle.marginBottom / m.paraStyle.fontSize;
    assert.ok(Math.abs(gapRatio - (width >= 1000 ? 0.65 : 0.5)) <= 0.02, tag + ' 段距 ' + gapRatio + 'em');
    assert.equal(m.paperControls.length, 0, tag + ' 纸面内无按钮/标题/状态/页脚：' + JSON.stringify(m.paperControls));
    assert.ok(m.paperInside, tag + ' 纸页铺满正文面板且在工作区内 ' + JSON.stringify({ paper: m.paper, workspace: m.workspace, wsPad: m.wsStyle }));
    assert.ok(m.docOverflow <= 1 && m.wsOverflow <= 1 && m.toolsOverflow <= 1 && m.paperOverflow <= 1, tag + ' 无横向溢出 ' + JSON.stringify({ doc: m.docOverflow, ws: m.wsOverflow, tools: m.toolsOverflow, paper: m.paperOverflow }));
    assert.ok(m.scroll.scrollHeight > m.scroll.height, tag + ' 长文可滚动');
    assert.ok(m.paperNoOverflow, tag + ' 纸页不截断正文（无内容溢出纸面） ' + JSON.stringify({ scrollHeight: m.paper?.height, contentHeight: m.contentHeight, paperHeight: m.paper.height }));
    assert.ok(m.paperCoversContent, tag + ' 纸页高度包住全部内容 ' + JSON.stringify({ paperHeight: Math.round(m.paper.height), contentHeight: m.contentHeight, minHeight: m.minHeight }));
    assert.ok(m.lastParaInside, tag + ' 最后一段位于纸页矩形内 ' + JSON.stringify({ paper: m.paper, last: m.lastRect }));
    const atBottom = await page.evaluate(() => { const ws = document.querySelector('.paper-workspace'); ws.scrollTop = ws.scrollHeight; return { top: ws.scrollTop, max: ws.scrollHeight - ws.clientHeight }; });
    assert.ok(atBottom.top > 0 && atBottom.top + 1 >= atBottom.max, tag + ' 单滚动可滚到底 ' + JSON.stringify(atBottom));
    const bottomGeo = await page.evaluate(() => {
      const paper = document.querySelector('.paper').getBoundingClientRect();
      const para = document.querySelector('.paper-prose p:last-child').getBoundingClientRect();
      const ws = document.querySelector('.paper-workspace');
      return { paperBottom: paper.bottom, paraBottom: para.bottom, paperTop: paper.top, paraTop: para.top, scrollTop: ws.scrollTop, max: ws.scrollHeight - ws.clientHeight, paperHeight: paper.height, scrollHeight: ws.scrollHeight };
    });
    assert.ok(bottomGeo.paperBottom >= bottomGeo.paraBottom - 1 && bottomGeo.paperBottom - bottomGeo.paraBottom >= spec.padBottom - 2, tag + ' 滚到底后最后一段仍在纸页内且底部留白正常 ' + JSON.stringify(bottomGeo));
    assert.ok(bottomGeo.paperHeight >= bottomGeo.scrollHeight - 2 * spec.wsPad - 2, tag + ' 纸页覆盖整个工作区 scrollHeight ' + JSON.stringify(bottomGeo));
    assert.equal((await smallText()).length, 0, tag + ' 可见文字不小于 13px：' + JSON.stringify(await smallText()));
    assert.doesNotMatch(await page.locator('.wb-body-full').innerText(), FORBIDDEN, tag + ' 无旧审批与讨论比喻词');
    report[tag] = { paperWidth: Math.round(m.paper.width * 10) / 10, proseWidth: Math.round(m.prose.width * 10) / 10, fontSize: m.proseStyle.fontSize, lineHeight: Math.round(m.proseStyle.lineHeight * 10) / 10, wsPad: parseFloat(m.wsStyle.paddingLeft), sheetPad: [parseFloat(m.paperStyle.paddingTop), parseFloat(m.paperStyle.paddingBottom)], paperHeight: Math.round(m.paper.height), contentHeight: m.contentHeight, minHeight: m.minHeight, coversContent: m.paperCoversContent && m.paperNoOverflow && m.lastParaInside, scrollMax: atBottom.max };
  }
  console.log('长文实测 ' + JSON.stringify(report));

  // ── 短文：纸页至少一页高且完整包住正文 ──
  await openChapter(3, '短章');
  for (const [width, height] of SIZES) {
    await setSize(width, height);
    const m = await measurePaper();
    const tag = width + '×' + height;
    assert.ok(m.paperNoOverflow && m.paperCoversContent && m.lastParaInside, tag + ' 短文纸页完整包住正文 ' + JSON.stringify({ paperHeight: Math.round(m.paper.height), contentHeight: m.contentHeight }));
    assert.ok(m.paper.height >= m.minHeight - 2 && m.paper.height <= m.minHeight + 2, tag + ' 短文纸页至少一页高 ' + JSON.stringify({ paperHeight: Math.round(m.paper.height), minHeight: m.minHeight }));
    assert.ok(Math.abs(m.paper.width - SPECS[width].paper) <= 3, tag + ' 短文纸宽 ' + m.paper.width);
    report[tag].short = { paperWidth: Math.round(m.paper.width * 10) / 10, paperHeight: Math.round(m.paper.height), contentHeight: m.contentHeight, minHeight: m.minHeight, coversContent: m.paperCoversContent && m.paperNoOverflow && m.lastParaInside };
  }
  console.log('含短文实测 ' + JSON.stringify(report));

  // ── 长文滚动到中段与底部截图（1920 / 1424） ──
  await openChapter(0, '长夜渡口');
  for (const [width, height] of [[1920, 1080], [1424, 921]]) {
    await setSize(width, height);
    await page.evaluate(() => { const ws = document.querySelector('.paper-workspace'); ws.scrollTop = Math.round((ws.scrollHeight - ws.clientHeight) / 2); });
    await page.waitForTimeout(120);
    const mid = await page.evaluate(() => { const ws = document.querySelector('.paper-workspace'); return { top: ws.scrollTop, max: ws.scrollHeight - ws.clientHeight }; });
    assert.ok(mid.top > 0 && mid.top < mid.max, width + ' 长文中段滚动位置有效 ' + JSON.stringify(mid));
    await shot('body-long-mid-' + width + 'x' + height + '.png');
    await page.evaluate(() => { const ws = document.querySelector('.paper-workspace'); ws.scrollTop = ws.scrollHeight; });
    await page.waitForTimeout(120);
    await shot('body-long-bottom-' + width + 'x' + height + '.png');
  }

  // ── 1920 / 1424 正常正文截图与纸外顶部布局 ──
  for (const [width, height] of [[1920, 1080], [1424, 921]]) {
    await setSize(width, height);
    await page.evaluate(() => { const ws = document.querySelector('.paper-workspace'); if (ws) ws.scrollTop = 0; });
    await page.waitForTimeout(120);
    await shot('body-normal-' + width + 'x' + height + '.png');
  }
  await setSize(1424, 921);
  const toolsText = await page.locator('.wb-body-tools').innerText();
  assert.match(toolsText, /章节资料/);
  assert.match(toolsText, /引用 \d+ 条资料、\d+ 条伏笔/);
  const order = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const head = r('.wb-body-head'), tools = r('.wb-body-tools'), ws = r('.paper-workspace'), paper = r('.paper');
    return { headBottom: head?.bottom, toolsTop: tools?.top, toolsBottom: tools?.bottom, wsTop: ws?.top, paperTop: paper?.top, paperLeft: paper?.left, paperRight: paper?.right, wsLeft: ws?.left, wsRight: ws?.right };
  });
  assert.ok(order.headBottom <= order.toolsTop + 1 && order.toolsBottom <= order.wsTop + 1 && order.wsTop <= order.paperTop + 1, '头部 → 工具条 → 工作区 → 纸面顺序 ' + JSON.stringify(order));
  assert.ok(order.paperLeft >= order.wsLeft && order.paperRight <= order.wsRight, '纸面在工作区内铺满');
  // 章节资料入口打开章节资料面板
  await page.locator('.wb-body-tools [data-action="dock"]').click();
  await page.waitForSelector('#tool-dock[data-dock="context"]');
  assert.match(await page.locator('#tool-dock').innerText(), /章节资料/);
  await page.locator('#tool-dock [data-action="close-dock"]').click();
  await page.waitForFunction(() => !document.getElementById('tool-dock'));
  // 查看旧稿仍在纸外工具条且可用
  await page.locator('.wb-body-tools [data-action="previous-body"]').click();
  await page.waitForSelector('#dialog[open]');
  assert.equal(await page.locator('#dialog[open] textarea[aria-label="旧稿"]').inputValue(), '旧稿第一段。\n\n旧稿第二段。');
  await page.locator('#dialog[open] [data-action="close-dialog"]').first().click();
  await page.waitForFunction(() => !document.querySelector('#dialog[open]'));

  // ── 过期态：琥珀提示条与「安排AI重读」在头部下方、纸外；标题旁徽标 ──
  await openChapter(1, '过期的一章');
  await page.waitForSelector('.wb-alert.is-stale');
  assert.match(await page.locator('.wb-alert.is-stale').innerText(), /这章的正文被修改了，建议让AI重读这一章以了解新设定。/);
  assert.equal(await page.locator('.wb-alert.is-stale').getByRole('button', { name: '安排AI重读' }).isVisible(), true);
  assert.match(await page.locator('.wb-body-title-row').innerText(), /需 AI 重读/);
  for (const [width, height] of [[1920, 1080], [1424, 921]]) {
    await setSize(width, height);
    const staleGeo = await page.evaluate(() => {
      const r = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
      const alert = r('.wb-alert.is-stale'), head = r('.wb-body-head'), tools = r('.wb-body-tools'), paper = r('.paper'), ws = r('.paper-workspace');
      const button = document.querySelector('.wb-alert.is-stale .wb-reextract')?.getBoundingClientRect() ?? null;
      const style = document.querySelector('.wb-alert.is-stale') ? getComputedStyle(document.querySelector('.wb-alert.is-stale')) : null;
      return { alert: alert && { top: alert.top, bottom: alert.bottom, left: alert.left, right: alert.right }, head, tools, paper, ws, button: button && { top: button.top, bottom: button.bottom, right: button.right }, bg: style?.backgroundColor, color: style?.color, buttonBg: document.querySelector('.wb-alert.is-stale .wb-reextract') ? getComputedStyle(document.querySelector('.wb-alert.is-stale .wb-reextract')).backgroundColor : '' };
    });
    assert.ok(staleGeo.alert && staleGeo.alert.top >= staleGeo.head.bottom - 1 && staleGeo.alert.bottom <= staleGeo.tools.top + 1, width + ' 过期提示条位于头部正下方、工具条之上 ' + JSON.stringify(staleGeo));
    assert.ok(staleGeo.tools.bottom <= staleGeo.ws.top + 1 && staleGeo.alert.bottom <= staleGeo.paper.top, width + ' 过期提示条在纸外与滚动区外');
    assert.ok(staleGeo.button && staleGeo.button.right <= staleGeo.alert.right + 1 && staleGeo.button.bottom <= staleGeo.alert.bottom + 1, width + ' 安排AI重读按钮完整可见');
    assert.equal(staleGeo.bg, 'rgb(251, 241, 226)', width + ' 琥珀色提示条底色');
    assert.equal(staleGeo.buttonBg, 'rgb(122, 87, 41)', width + ' 安排AI重读深琥珀实心按钮');
    assert.equal(await page.locator('.paper .wb-alert, .paper [data-action="review-reextract"], .paper .review-notice').count(), 0, width + ' 过期提示与按钮不在纸内');
    assert.equal(await page.locator('.wb-alert.is-stale .wb-reextract').isDisabled(), false, width + ' 安排AI重读可点');
    await page.waitForTimeout(100);
    await shot('body-stale-' + width + 'x' + height + '.png');
  }

  // ── 空正文：纸面空白，空态提示与「尚无引用资料与伏笔」在纸外 ──
  await openChapter(2, '空白页');
  await page.waitForSelector('.wb-alert.is-empty');
  assert.equal(await page.locator('.paper-prose p').count(), 0, '空正文纸面没有任何段落');
  assert.match(await page.locator('.wb-body-tools').innerText(), /尚无引用资料与伏笔/);
  assert.match(await page.locator('.wb-alert.is-empty').innerText(), /本章还没有正文/);
  assert.equal(await page.locator('.paper .wb-alert, .paper button, .paper textarea').count(), 0, '空正文纸面没有提示与控件');
  assert.equal(await page.locator('.wb-body-actions .wb-primary').innerText(), '从写作准备生成本章');
  for (const [width, height] of [[1920, 1080], [1424, 921]]) {
    await setSize(width, height);
    const m = await measurePaper();
    assert.ok(Math.abs(m.paper.height - m.minHeight) <= 2, width + ' 空正文纸页保持一页观感 ' + JSON.stringify({ height: m.paper.height, minHeight: m.minHeight }));
    assert.ok(m.paperNoOverflow, width + ' 空正文纸页无溢出');
    assert.ok(m.minHeight > m.workspace.height * 1.15, width + ' 纸页高度约为工作区可视高度 1.25 倍 ' + JSON.stringify({ minHeight: m.minHeight, wsHeight: m.workspace.height }));
    await page.waitForTimeout(100);
    await shot('body-empty-' + width + 'x' + height + '.png');
  }

  // ── 批注 / 审阅态：纸面仍是段落视图与批注标记，字号与截图检查 ──
  await openChapter(0, '长夜渡口');
  await setSize(1424, 921);
  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.waitForSelector('.paper.is-review .review-paragraphs .review-para');
  assert.equal(await page.locator('.paper.is-review .review-para').count(), 34, '审阅态按段落显示');
  await page.evaluate(() => {
    const el = document.querySelector('.review-text');
    el.scrollIntoView({ block: 'center' });
    const node = el.firstChild;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(12, node.textContent.length));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    el.closest('[data-para-id]').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.waitForSelector('#review-composer');
  await page.locator('#review-composer-note').fill('这一句可以更克制');
  await page.locator('#review-composer-note').press('Enter');
  await page.waitForSelector('.review-count');
  await page.locator('.review-count').first().click();
  await page.waitForSelector('#tool-dock[data-dock="review"]');
  assert.ok(await page.locator('.paper .review-mark').count() >= 1, '审阅纸面显示批注标记');
  for (const [width, height] of [[1920, 1080], [1424, 921]]) {
    await setSize(width, height);
    const m = await measurePaper();
    assert.ok(Math.abs(m.paper.width - SPECS[width].paper) <= 3, width + ' 审阅态纸宽不变 ' + m.paper.width);
    assert.ok(m.paperNoOverflow && m.paperCoversContent, width + ' 审阅态纸页完整包住全部段落 ' + JSON.stringify({ paperHeight: Math.round(m.paper.height), contentHeight: m.contentHeight }));
    assert.equal(await page.locator('.paper h1, .paper .chapter-kicker, .paper .paper-toolbar, .paper .paper-foot, .paper .badge, .paper [data-action="dock"], .paper [data-action="review-reextract"], .paper [data-action="previous-body"], .paper [data-action="manual-edit"], .paper [data-action="edit-chapter"]').count(), 0, width + ' 审阅态纸面内仍无标题/工具条/外层按钮');
    await page.waitForTimeout(100);
    await shot('body-review-' + width + 'x' + height + '.png');
  }
  await setSize(1424, 921);
  await page.locator('#tool-dock [data-action="close-dock"]').click();
  await page.waitForFunction(() => !document.getElementById('tool-dock'));
  await page.locator('.wb-body-head [data-action="review-toggle"]').click();
  await page.waitForSelector('.paper-prose p');
  assert.equal(await page.locator('.paper.is-review').count(), 0, '退出审阅回到纸面正文');

  // ── 默认就是可编辑纸面、自动保存（自由作品），不再需要先点编辑态开关 ──
  await page.locator('.topbar .brand').click();
  await page.waitForSelector('.home');
  await openHomeProject(page, '纸面验收 · 自由');
  await page.locator('.wb').waitFor();
  await page.waitForSelector('.paper-prose p');
  assert.match(await page.locator('.wb-body-tools').innerText(), /章节设置/);
  assert.doesNotMatch(await page.locator('.wb-body-tools').innerText(), /手动微调|结束微调/);
  assert.equal(await page.locator('.wb-body-tools [data-action="manual-edit"]').count(), 0, '不再需要先进入编辑模式');
  assert.equal(await page.locator('#manuscript').getAttribute('contenteditable'), 'true', '默认打开正文即可直接编辑');
  const editedBody = '自由正文第一段。\n\n自由正文第二段。\n\n默认直接编辑补一句。';
  await page.locator('#manuscript').fill(editedBody);
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  assert.equal(await page.locator('#manuscript').count(), 1, '正文纸面始终是可编辑区域');
  assert.match(await page.locator('#manuscript').innerText(), /默认直接编辑补一句。/);
  const savedFree = readSnapshot(profile).projects.find((book) => book.title === '纸面验收 · 自由');
  assert.equal(savedFree.chapters[0].body, editedBody, '默认编辑自动保存');
  assert.equal(await page.locator('.wb-body-tools [data-action="edit-chapter"]').count(), 1, '章节设置在纸外工具条可达');

  // ── 导入已有正文受保护提示在纸外，纸面只有正文 ──
  await page.locator('.topbar .brand').click();
  await page.waitForSelector('.home');
  await openHomeProject(page, '纸面验收 · 导入保护');
  await page.locator('.wb').waitFor();
  await page.waitForSelector('.paper-prose p');
  assert.match(await page.locator('.material-import-banner').innerText(), /已导入作品素材中的已有正文前 1 章（受保护，AI 不会重写）/);
  assert.match(await page.locator('.imported-chapter-notice').innerText(), /受保护，AI 不会重写/);
  assert.match(await page.locator('.wb-body-title-row').innerText(), /作者导入 · 受保护/);
  assert.equal(await page.locator('.paper .material-import-banner, .paper .imported-chapter-notice, .paper .review-notice').count(), 0, '导入提示不在纸内');
  const bannerGeo = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const paper = r('.paper'), ws = r('.paper-workspace'), banner = r('.material-import-banner'), notice = r('.imported-chapter-notice');
    return { paper, ws, banner, notice };
  });
  assert.ok(bannerGeo.banner && bannerGeo.banner.bottom <= bannerGeo.ws.top + 1 && bannerGeo.notice && bannerGeo.notice.bottom <= bannerGeo.ws.top + 1, '导入提示位于纸外与滚动区外 ' + JSON.stringify(bannerGeo));
  await shot('body-import-1424x921.png');

  assert.equal(consoleErrors.length, 0, '运行期间没有控制台报错：' + consoleErrors.slice(0, 3).join(' | '));
  fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), report }, null, 2), 'utf8');
  console.log('✓ 正文版面 E2E 全部通过，截图输出到 ' + shots);
} catch (error) {
  try { await page.screenshot({ path: path.join(shots, 'failure.png'), animations: 'disabled' }); } catch {}
  console.error('✗ 正文版面 E2E 失败：' + (error?.stack || error));
  process.exitCode = 1;
} finally {
  try { await stopApp(app); } finally { cleanup(); }
}

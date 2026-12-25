// 正文纸面始终可直接编辑 + 移除旧「待作者审阅」拦截的验收：
// 普通/已完成/需重读/空白/导入保护章节打开即可直接点击输入与删除；旧 pendingDraft 与旧批次待审阅原因迁移后不显示阻断；
// 批注改稿模式仍可用且可一键回到直接编辑；输入中 AI 写回不丢用户输入。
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
import { materialFromInput } from '../../src/project/material.js';
import { makeChapter } from '../../src/chapters/chapter-model.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'body-editable-e2e-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
const shots = path.join(root, 'tests', 'artifacts', 'body-always-editable');
fs.mkdirSync(shots, { recursive: true });
const consoleErrors = [];
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); assert.ok(ok, name + (detail ? ' — ' + detail : '')); };
const FORBIDDEN = /待作者审阅|通过审阅|退回重写|微调待审稿|收口本批|待审稿|手动微调|结束微调|我要修改|结束修改/u;
const rgbOf = (value) => (String(value).match(/[\d.]+/gu) ?? []).slice(0, 3).map(Number);
const luminance = (value) => {
  const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = rgbOf(value);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const contrastRatio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const gradientStops = (image) => [...String(image).matchAll(/rgba?\(([^)]+)\)/gu)].map((m) => m[0]).filter((v) => !/, 0\)$/u.test(v));
const gradientContrast = (color, image) => {
  const stops = gradientStops(image);
  if (!stops.length) return 0;
  return Math.min(...stops.map((stop) => contrastRatio(color, stop)));
};

const planOf = (book) => ({ planVersion: 1, status: 'confirmed', segments: [],
  outlines: book.chapters.map((chapter, index) => ({ id: chapter.id, day: index + 1, placeId: '', povId: '', mustDeliver: '', hold: '', actions: [] })) });

// 1) 正式档普通书：已完成正文、需 AI 重读章节、空白章节
const formal = formalProject({ title: '始终可编辑 · 正式书', genre: '悬疑', intro: '', guide: '', premise: '验收正文直接编辑。' }, 'formal20');
Object.assign(formal.production, { phase: 'writing', planVersion: 1, plan: planOf(formal) });
const [normalCh, staleCh, emptyCh] = formal.chapters;
Object.assign(normalCh, { title: '空城里的登记大会', state: '已完成', body: '早晨七点十二分，送餐机的轮子滚过第七层走廊。\n\n楼里的感应灯在他走近时逐段亮起。', version: 2 });
normalCh.confirmedHandoff = { revision: 2, definition: handoffDefinition(formal, normalCh), rows: [], facts: [] };
Object.assign(staleCh, { title: '需重读的一章', state: '已完成', body: '过期章节第一段。\n\n过期章节第二段。', version: 2 });
staleCh.confirmedHandoff = { revision: 1, definition: handoffDefinition(formal, staleCh), rows: [], facts: [] };
Object.assign(emptyCh, { title: '空白页', state: '未生成', body: '', version: 1 });

// 2) 旧数据：待审阅 pendingDraft + 批次 paused 旧审阅原因
const legacy = formalProject({ title: '旧待审阅作品', genre: '悬疑', intro: '', guide: '', premise: '旧待审阅数据兼容。' }, 'formal20');
Object.assign(legacy.production, { phase: 'writing', planVersion: 1, plan: planOf(legacy) });
const [legacyCh0, legacyCh1] = legacy.chapters;
Object.assign(legacyCh0, { title: '空城里的登记大会', state: '写作中', body: '旧正文第一段。', version: 1 });
const legacyBody = '旧正文第一段。\n\n旧候选新正文。';
legacyCh0.pendingDraft = { kind: 'draft', projectId: legacy.id, chapterId: legacyCh0.id, revision: 1, context: '{}', contextVersion: 2, after: '旧候选新正文。', body: legacyBody };
Object.assign(legacyCh1, { title: '下一章', state: '未生成', body: '', version: 1 });
legacy.production.writingBatch = { id: 'batch-legacy-review', planVersion: 1, chapterIds: [legacyCh0.id, legacyCh1.id], cursor: 0, state: 'paused',
  usedCalls: 5, callLimit: 60, chapterUsed: 0, perChapterLimit: 6, parts: [], reason: '待作者审阅：「空城里的登记大会」的正文候选已生成，请通过审阅、微调或退回后再继续。' };

// 3) 导入已有正文受保护章节：AI 不重写，但正文可手动直接改
const imported = formalProject({ title: '导入保护作品', genre: '悬疑', intro: '', guide: '', premise: '导入正文保护。' }, 'formal20');
Object.assign(imported.production, { phase: 'writing', planVersion: 1, plan: planOf(imported) });
imported.material = materialFromInput({ rawText: '第一章 旧章\n这是导入的已有正文。\n\n第二段。', kind: 'manuscript', usage: 'continuation' });
const importedCh = imported.chapters[0];
Object.assign(importedCh, { title: '旧章', state: '已完成', body: '这是导入的已有正文。\n\n第二段。', version: 1, imported: { locked: true } });
importedCh.confirmedHandoff = { revision: 1, definition: handoffDefinition(imported, importedCh), rows: [], facts: [] };

// 4) 自由作品：验证输入中 AI 写回不丢用户输入
const freeCh = makeChapter('自由章节');
Object.assign(freeCh, { beat: '自由写作。', goal: 1200, state: '写作中', version: 1, body: '自由正文第一段。\n\n自由正文第二段。' });
const freeBook = { id: 'body-editable-free', title: '始终可编辑 · 自由书', genre: '悬疑', intro: '', premise: '', guide: '', entries: [], relations: [], threads: [],
  rules: { version: 1, counters: {}, items: [], settings: { autoSuggest: false, provider: 'zhijian' } }, chapters: [freeCh], lastChapterId: freeCh.id };

seedDesktopFixture(profile, [formal, legacy, imported, freeBook]);
const { app, page } = await launchDesktop({ root, profile, mode: 'trial', fallback, timeout: 90000, consoleErrors });
page.setDefaultTimeout(15000);
const shot = (name) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });
const bodyOf = (title) => readSnapshot(profile).projects.find((book) => book.title === title);
const openBook = async (title) => {
  await page.locator('.topbar .brand').click();
  await page.waitForSelector('.home');
  await openHomeProject(page, title);
  await page.locator('.wb').waitFor();
  await page.waitForSelector('#manuscript');
};
const openChapter = async (index, title) => {
  await page.locator('.wb-axis .chapter-tab').nth(index).click();
  await page.waitForFunction((text) => document.querySelector('.wb-body-title')?.textContent.includes(text), title);
  await page.waitForTimeout(150);
};
const textOfPage = () => page.locator('body').innerText();
const typeAtEnd = async (text) => {
  const area = page.locator('#manuscript');
  await area.click({ position: { x: 24, y: 12 } });
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
};

try {
  await page.waitForSelector('.home', { timeout: 30000 });

  // ── 正式档：默认打开即可直接点击、输入、删除、保存 ──
  await openHomeProject(page, '始终可编辑 · 正式书');
  await page.locator('.wb').waitFor();
  await page.waitForSelector('#manuscript');
  await page.waitForTimeout(200);
  const area = page.locator('#manuscript');
  check('默认打开正式章节正文就是可编辑纸面', await area.getAttribute('contenteditable') === 'true' && await area.evaluate((el) => el.isContentEditable && getComputedStyle(el).textIndent !== '0px'));
  const initialText = await textOfPage();
  check('正式章节默认态没有旧审阅/微调/我要修改阻断文案', !FORBIDDEN.test(initialText), (initialText.match(FORBIDDEN) || [''])[0]);
  check('不再有手动微调入口，改稿按钮叫和 AI 改稿', await page.locator('[data-action="manual-edit"]').count() === 0 && (await page.locator('[data-action="review-toggle"]').innerText()).includes('和 AI 改稿'));
  await shot('01-formal-default-editable.png');

  const startBody = await readBody(page);
  await area.locator('p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('现场直接补写。');
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  const afterType = await readBody(page);
  check('点击纸面直接输入后正文立即包含新文字', afterType === startBody + '现场直接补写。', afterType);
  await until('直接输入已落盘', (book) => book.chapters[0].body === startBody + '现场直接补写。', { read: () => bodyOf('始终可编辑 · 正式书') });
  const savedType = bodyOf('始终可编辑 · 正式书').chapters[0];
  check('直接输入后自动保存且保持已完成', savedType.state === '已完成' && savedType.body === startBody + '现场直接补写。');
  await shot('02-formal-typed-saved.png');

  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.waitForFunction(() => document.querySelector('[data-saved]')?.textContent.includes('已保存到本地'));
  await until('直接删除已落盘', (book) => book.chapters[0].body === startBody, { read: () => bodyOf('始终可编辑 · 正式书') });
  check('纸面直接 Backspace 删除生效并保存', (await readBody(page)) === startBody);

  // ── 需 AI 重读章节：提示保留，但正文仍可直接编辑 ──
  await openChapter(1, '需重读的一章');
  check('需重读章节的旧提示不是阻断，且正文可直接编辑', await page.locator('.wb-alert.is-stale').count() === 1 && await page.locator('#manuscript').getAttribute('contenteditable') === 'true');
  const staleBefore = await readBody(page);
  await typeAtEnd('重读前也能改。');
  await until('需重读章节直接编辑保存', (book) => book.chapters[1].body === staleBefore + '重读前也能改。', { read: () => bodyOf('始终可编辑 · 正式书') });
  check('需重读章节直接编辑已保存', (await readBody(page)).endsWith('重读前也能改。') && bodyOf('始终可编辑 · 正式书').chapters[1].state === '已完成');
  await shot('03-stale-editable.png');

  // ── 空白章节：点纸面空白也能直接写 ──
  await openChapter(2, '空白页');
  check('空白章节纸面仍可直接编辑', await page.locator('#manuscript').getAttribute('contenteditable') === 'true');
  await page.locator('.paper').click({ position: { x: 120, y: 180 } });
  await page.keyboard.type('空白页直接写下的开头。');
  await until('空白章节直接输入保存', (book) => book.chapters[2].body === '空白页直接写下的开头。', { read: () => bodyOf('始终可编辑 · 正式书') });
  check('空白纸面点击后可直接输入并保存', (await readBody(page)) === '空白页直接写下的开头。');

  // ── 改稿/批注模式仍可用，退出后直接继续编辑；开启态悬停与键盘聚焦仍保持深紫底白字 ──
  await openChapter(0, '空城里的登记大会');
  const reviewToggle = page.locator('[data-action="review-toggle"]');
  await reviewToggle.click();
  await page.waitForSelector('.paper.is-review .review-paragraphs .review-para');
  check('进入改稿模式后按钮显示结束改稿且批注段落视图可用', (await reviewToggle.innerText()).includes('结束改稿') && await page.locator('.paper.is-review .review-text').count() >= 2);
  await reviewToggle.hover();
  await page.waitForTimeout(260);
  const hoverStyle = await reviewToggle.evaluate((el) => { const s = getComputedStyle(el); return { pressed: el.getAttribute('aria-pressed'), text: el.innerText.trim(), color: s.color, background: s.backgroundColor, backgroundImage: s.backgroundImage, borderColor: s.borderColor, outlineStyle: s.outlineStyle, boxShadow: s.boxShadow }; });
  const hoverContrast = gradientContrast(hoverStyle.color, hoverStyle.backgroundImage);
  check('鼠标悬停「结束改稿」时保持深紫渐变底白字且对比度达标', hoverStyle.pressed === 'true' && hoverStyle.text.includes('结束改稿') && /linear-gradient/.test(hoverStyle.backgroundImage) && hoverContrast >= 4.5 && hoverStyle.boxShadow !== 'none', JSON.stringify({ ...hoverStyle, contrast: Number(hoverContrast.toFixed(2)) }));
  await shot('04-review-mode.png');
  await page.mouse.move(8, 8);
  await reviewToggle.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(260);
  const focusStyle = await reviewToggle.evaluate((el) => { const s = getComputedStyle(el); return { pressed: el.getAttribute('aria-pressed'), focused: el === document.activeElement, focusVisible: el.matches(':focus-visible'), color: s.color, background: s.backgroundColor, backgroundImage: s.backgroundImage, borderColor: s.borderColor, outlineStyle: s.outlineStyle, outlineColor: s.outlineColor }; });
  const focusContrast = gradientContrast(focusStyle.color, focusStyle.backgroundImage);
  check('键盘 focus-visible「结束改稿」同样深紫渐变底白字且有清晰轮廓', focusStyle.pressed === 'true' && focusStyle.focused && focusStyle.focusVisible && focusStyle.outlineStyle === 'solid' && /linear-gradient/.test(focusStyle.backgroundImage) && focusContrast >= 4.5, JSON.stringify({ ...focusStyle, contrast: Number(focusContrast.toFixed(2)) }));
  await reviewToggle.click();
  await page.waitForSelector('#manuscript[contenteditable="true"]');
  check('结束改稿后正文直接恢复可编辑，不需要额外模式按钮', await page.locator('[data-action="review-toggle"]').innerText().then((text) => text.includes('和 AI 改稿')));
  const reviewExitText = await readBody(page);
  await page.locator('#manuscript p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('改稿后继续写。');
  await until('改稿退出后直接编辑保存', (book) => book.chapters[0].body === reviewExitText + '改稿后继续写。', { read: () => bodyOf('始终可编辑 · 正式书') });
  check('退出改稿模式后可继续直接编辑并保存', bodyOf('始终可编辑 · 正式书').chapters[0].body === reviewExitText + '改稿后继续写。');

  // ── 旧待审阅数据：打开即迁移，显示正文可编辑、无待审阅提示、继续正文生成入口正常 ──
  await openBook('旧待审阅作品');
  await page.waitForTimeout(400);
  const legacyText = await textOfPage();
  check('旧待审阅作品打开后没有任何待审阅阻断提示', !FORBIDDEN.test(legacyText), (legacyText.match(FORBIDDEN) || [''])[0]);
  const migratedBook = (await until('旧待审阅批次已迁移落盘', (book) => book.production.writingBatch?.cursor === 1 && !book.production.writingBatch?.reason && !Object.hasOwn(book.chapters[0], 'pendingDraft'), { read: () => bodyOf('旧待审阅作品') }));
  check('旧 pendingDraft 自动应用为正文，旧正文保留在历史', migratedBook.chapters[0].body === legacyBody && migratedBook.chapters[0].state === '已完成' && migratedBook.chapters[0].previousBody === '旧正文第一段。');
  check('旧批次推进到下一章并保持可继续生成', migratedBook.production.writingBatch.state === 'paused' && migratedBook.production.writingBatch.cursor === 1 && !migratedBook.production.writingBatch.failureCode);
  await page.waitForFunction(() => document.querySelector('.wb-body-title')?.textContent.includes('空城里的登记大会'));
  check('旧作品打开后正文就是可编辑纸面', await page.locator('#manuscript').getAttribute('contenteditable') === 'true' && (await readBody(page)) === legacyBody);
  check('旧作品头部保留继续正文生成且可用', await page.locator('.wb-body-actions .wb-primary').innerText().then((text) => text.includes('继续正文生成')) && await page.locator('.wb-body-actions .wb-primary').isEnabled());
  await shot('05-legacy-pending-migrated.png');
  const legacyBeforeEdit = await readBody(page);
  await page.locator('#manuscript p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('旧作品直接改。');
  await until('旧作品直接编辑保存', (book) => book.chapters[0].body === legacyBeforeEdit + '旧作品直接改。', { read: () => bodyOf('旧待审阅作品') });
  check('旧作品迁移后可直接删改并保存', true);

  // ── 导入锁定的作者正文：既有 AI 保护提示保留，手动直接编辑可用 ──
  await openBook('导入保护作品');
  check('导入保护章节仍标明 AI 不会重写', (await page.locator('.imported-chapter-notice').innerText()).includes('受保护，AI 不会重写'));
  check('导入保护章节正文仍可直接编辑', await page.locator('#manuscript').getAttribute('contenteditable') === 'true');
  const importedBefore = await readBody(page);
  await page.locator('#manuscript p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('作者手动补一句。');
  await until('导入章节手动修改保存', (book) => book.chapters[0].body === importedBefore + '作者手动补一句。', { read: () => bodyOf('导入保护作品') });
  check('导入章节手动编辑已保存且保持已完成', bodyOf('导入保护作品').chapters[0].state === '已完成');
  await shot('06-imported-locked.png');

  // ── 输入进行中 AI 写回：不静默覆盖用户刚写的正文 ──
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _id, task) => new Promise((resolve) => {
      if (task !== 'draft') { resolve({ ok: false, error: '测试只允许续写。' }); return; }
      setTimeout(() => resolve({ ok: true, value: 'AI 写回的新续写段落。' }), 2200);
    }));
  });
  await page.reload();
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, '始终可编辑 · 自由书');
  await page.locator('.wb').waitFor();
  await page.waitForSelector('#manuscript[contenteditable="true"]');
  await page.locator('[data-action="wb-console-toggle"]').click();
  await page.locator('.ai-control').waitFor();
  const freeBefore = await readBody(page);
  await page.locator('[data-action="continue"]').click();
  await page.waitForFunction(() => String(document.body.innerText).includes('已开始：AI 生成续写') || Boolean(document.querySelector('.job-row')));
  const typing = '用户正在写的新句子。';
  await page.locator('#manuscript p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(typing);
  const expectedFree = freeBefore + typing;
  await until('编辑中用户输入已落盘', (book) => book.chapters[0].body === expectedFree, { read: () => bodyOf('始终可编辑 · 自由书') });
  await page.waitForFunction(() => String(document.body.innerText).includes('生成期间正文') || String(document.body.innerText).includes('旧稿未写入'), null, { timeout: 12000 });
  const afterAi = bodyOf('始终可编辑 · 自由书').chapters[0].body;
  check('AI 写回期间用户输入没有丢失，也没有被 AI 旧稿覆盖', afterAi === expectedFree && afterAi.includes(typing) && !afterAi.includes('AI 写回的新续写段落') && (await readBody(page)) === expectedFree, afterAi);
  await shot('07-ai-writeback-preserved.png');

  check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), checks }, null, 2), 'utf8');
  console.log('✓ 正文始终可编辑与旧待审阅迁移 E2E 全部通过，截图输出到 ' + shots);
} catch (error) {
  try { await page.screenshot({ path: path.join(shots, 'failure.png'), animations: 'disabled' }); } catch {}
  fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), failed: true, error: String(error?.stack || error), checks, consoleErrors }, null, 2), 'utf8');
  console.error('✗ 正文始终可编辑 E2E 失败：' + (error?.stack || error));
  process.exitCode = 1;
} finally {
  try { await stopApp(app); } finally { cleanup(); }
}

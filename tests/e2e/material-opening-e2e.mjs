// 自定义开书 P1 专项验收：自由写作素材导入/起步方案、正式档素材确认与覆盖范围、导出备份。
// 隔离 profile + 主进程桩模型；不读 .env、真实密钥或默认数据目录，不调用真实模型。
import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openPrepCard, openWorkbenchDrawer, closeWorkbenchDrawer, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { cleanEnv, launchDesktop, readSnapshot, stopApp, until } from './helpers/desktop-session.mjs';
import { launch as launchFormal, stopApp as stopFormal } from './helpers/formal-chain.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manuscriptText = '第一章 来信\n林岚回到雾港，在旧屋门口发现父亲留下的信。\n\n第二章 旧案\n她沿着码头找到当年的仓库。\n\n第三章 真相\n父亲承认当年改过记录。';

async function launchFree(profile) {
  const errors = [];
  const launched = await launchDesktop({
    root, profile, mode: 'transport', env: cleanEnv(), timeout: 90000,
    blockFetch: '自定义开书验收禁止联网', consoleErrors: errors,
    beforePage: (app) => app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('model:status');
      ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
      ipcMain.removeHandler('model:generate');
      ipcMain.handle('model:generate', (_event, _id, task, input) => {
        globalThis.__calls = globalThis.__calls ?? [];
        globalThis.__calls.push({ task, input });
        if (task === 'material-chapter-split') {
          const lines = String(input?.text || '').split('\n').map((row) => { const at = row.indexOf('|'); return at >= 0 ? row.slice(at + 1) : row; });
          const found = [];
          lines.forEach((line, index) => { const t = line.trim(); const m = t.match(/^第\s*([一二三四五六七八九十0-9]+)\s*[章回]/u); if (m && t.length <= 60 && !/[。！？]$/u.test(t)) found.push({ line: index + 1, text: t }); });
          if (found.length) {
            const segments = found.map((item, index) => ({ title: item.text, titleLine: item.line, startLine: item.line, suggestedOwner: index + 1, confidence: 0.92, basis: '独立成行' }));
            return { ok: true, value: JSON.stringify({ splitSource: 'headings', layoutFeature: null, segments, preface: segments[0].startLine > 1 ? { startLine: 1, endLine: segments[0].startLine - 1 } : null, notes: '' }) };
          }
          const nonEmpty = [];
          lines.forEach((line, index) => { if (line.trim()) nonEmpty.push(index + 1); });
          const starts = nonEmpty.length > 1 ? [nonEmpty[0], nonEmpty[Math.ceil(nonEmpty.length / 2)]] : [nonEmpty[0] || 1];
          return { ok: true, value: JSON.stringify({ splitSource: 'semantic', layoutFeature: null, segments: starts.map((line, index) => ({ title: lines[line - 1].trim().slice(0, 12), titleLine: null, startLine: line, suggestedOwner: index + 1, confidence: 0.5, basis: '按内容转折与篇幅理解切分' })), preface: null, notes: '未发现明确章标题，AI 已按内容与你的排版特征切分，请核对' }) };
        }
        if (task === 'bootstrap') return { ok: true, value: JSON.stringify({ premise: '林岚查清旧案，与父亲和解。', chapters: [{ title: '来信', beat: '林岚收到父亲留下的旧信。', goal: 2500 }, { title: '旧案', beat: '她沿着码头找到旧仓库。', goal: 2500 }], entries: [{ group: '人物', name: '林岚', label: '记者', description: '回到雾港查案的实习记者。' }] }) };
        if (task === 'draft') return { ok: true, value: '新的续写段落。' };
        return { ok: false, error: '桩模型未支持任务：' + task };
      });
    }),
  });
  const { app, page } = launched;
  await page.locator('.home').waitFor();
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
  await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
  page.setDefaultTimeout(15000);
  return { app, page, errors };
}

const closeDialogIfAny = async (page) => {
  if (await page.locator('#dialog[open]').count()) await page.locator('#dialog[open]').evaluate((node) => node.close());
};

test('自定义开书 P1：自由写作导入、无简介起步、正式档素材确认与备份', { timeout: 300000 }, async () => {
  const shotsDir = path.join(root, 'tests', 'artifacts', 'material-gaps-1424x921');
  fs.mkdirSync(shotsDir, { recursive: true });
  const shot = (page, name) => page.screenshot({ path: path.join(shotsDir, name), animations: 'disabled' });
  // —— 自由写作阶段：素材导入、默认写作中/可选定为已完成、无章标题处理、超限拦截、无简介起步方案 ——
  const freeTemp = trialTemp(root, 'material-free-');
  let profile = path.join(freeTemp.dir, 'profile');
  let launched;
  try {
    seedDesktopFixture(profile);
    launched = await launchFree(profile);
    let { app, page, errors } = launched;
    const bookOf = (title) => readSnapshot(profile).projects.find((book) => book.title === title);
    const openCreate = async (mode = '自由写作') => {
      await page.locator('.topbar .brand').click().catch(() => {});
      await page.locator('.home').waitFor();
      await page.locator('[data-action="new-project"]').first().click();
      await page.locator('#dialog[open]').waitFor();
      if (mode === '自由写作') await page.locator('[name="modeFamily"][value="free"]').check();
      else await page.locator('[name="modeFamily"][value="plan"]').check();
      await page.locator('[name="materialEnabled"]').check();
      await page.locator('[data-create-next]').click();
      await page.locator('.step[data-step="material"]').waitFor();
    };
    const fillInfo = async (title, genre, premise = '') => {
      await page.fill('[name="title"]', title);
      await page.fill('[name="genre"]', genre);
      if (premise) await page.fill('[name="premise"]', premise);
    };
    const goInfo = async () => {
      await page.locator('[data-create-next]').click();
      await page.locator('.step[data-step="info"]').waitFor();
    };

    // 1) 已有正文分三章：渐进入口 → 直接输入 → AI 识别 → 创建时直接写入并锁定，留第 K+1 章继续写，不再二次弹窗。
    await openCreate();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    assert.equal(await page.locator('[data-material-usage]').isVisible(), true);
    assert.equal(await page.locator('[name="materialUsage"][value="continuation"]').isChecked(), true, '用法默认正文续写');
    assert.equal(await page.locator('[data-mi-intake]').count(), 2, '渐进式入口只显示两个入口');
    await page.locator('[data-mi-intake="input"]').click();
    await page.fill('[name="materialText"]', manuscriptText);
    await page.locator('[data-summary-toggle]').click();
    await page.fill('[name="materialSummary"]', '旧稿前三章');
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('.mi-overview').innerText(), /识别到 3 章 · 共 \d+ 字[\s\S]*已写第 1–3 章 · 从第 4 章续写/u);
    assert.equal(await page.locator('[name="materialUsageAck"]').count(), 0, '没有确认勾选框');
    await goInfo();
    await fillInfo('自由导入书', '悬疑');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    assert.equal(await page.locator('#dialog[open]').count(), 0, '自由写作创建后不再弹二次导入弹窗');
    let saved = await until('导入三章', (book) => book && book.chapters.length === 4, { read: () => bookOf('自由导入书') });
    assert.ok(saved.material && saved.material.kind === 'manuscript', '创建时已保存素材');
    assert.equal(saved.material.summary, '旧稿前三章');
    assert.deepEqual(saved.chapters.slice(0, 3).map((chapter) => chapter.title), ['第一章 来信', '第二章 旧案', '第三章 真相']);
    assert.ok(saved.chapters.slice(0, 3).every((chapter) => chapter.state === '已完成' && chapter.imported?.locked === true && chapter.body.length > 0), '前 K 章导入并锁定为已完成');
    assert.equal(saved.chapters[3].title, '第 4 章');
    assert.equal(saved.chapters[3].body, '');
    assert.deepEqual(saved.material.sections.map((section) => section.chapterId), saved.chapters.slice(0, 3).map((chapter) => chapter.id));
    await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('第 4 章'));
    await page.locator('[data-action="wb-generate-free"]').click();
    await bodyEndsWith(page, '新的续写段落。');
    assert.equal(await page.locator('.candidate-preview').count(), 0, '续写自动应用，不再进入待审稿');

    // 重启后原稿与素材一致，定位在第 K+1 章并可生成续写。
    await stopApp(app, { force: true });
    launched = await launchFree(profile);
    ({ app, page, errors } = launched);
    await page.locator('.home-card', { hasText: '自由导入书' }).click();
    await page.waitForSelector('.topbar');
    await page.locator('.nav [data-value="workbench"]').click();
    await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('第 4 章'));
    assert.equal(bookOf('自由导入书').material.rawText, manuscriptText.trim(), '重启后素材原文保持');
    await bodyEndsWith(page, '新的续写段落。');
    assert.equal(await page.locator('.candidate-preview').count(), 0, '初稿自动应用，不再进入待审稿');

    // 2) 无章标题正文：AI 继续按版式/理解切分，不再停在整段一章。
    await openCreate();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.locator('[data-mi-intake="input"]').click();
    await page.fill('[name="materialText"]', '林岚回到雾港，在旧屋门口发现父亲留下的信。\n\n她沿着码头找到当年的仓库。');
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.equal(await page.locator('[data-mi-seg]').count(), 2, '无标题时 AI 继续切分');
    assert.match(await page.locator('[data-mi-no-title]').innerText(), /未发现明确章标题，AI 已按内容与你的排版特征切分，请核对/u);
    await goInfo();
    await fillInfo('分段导入书', '悬疑');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    const splitBook = await until('无标题切分写入', (book) => book && book.chapters.length === 3, { read: () => bookOf('分段导入书') });
    assert.ok(splitBook.chapters.slice(0, 2).every((chapter) => chapter.imported?.locked === true && chapter.state === '已完成'));
    assert.equal(splitBook.chapters[2].body, '');

    // 4) 超过 1 MiB UI 阻止提交并显示当前字节数，不新增作品。
    await openCreate();
    const beforeCount = readSnapshot(profile).projects.length;
    await page.locator('[name="materialText"]').fill('a'.repeat(1048577));
    await page.waitForTimeout(400);
    assert.match(await page.locator('[data-mi-stats]').innerText(), /1048577 字节.*超出上限/u);
    await page.locator('[data-create-next]').click();
    await page.locator('[data-mi-error]').waitFor();
    assert.match(await page.locator('[data-mi-error]').innerText(), /1 MiB 上限（当前 1048577 字节/u);
    assert.equal(await page.locator('.step[data-step="material"]').isVisible(), true, '超限留在已有内容步就地提示');
    assert.equal(readSnapshot(profile).projects.length, beforeCount, '超限阻止创建');
    await closeDialogIfAny(page);

    // 5) 自由写作 + 大纲：无简介也能生成起步方案，请求携带素材且经作者确认后写入。
    await openCreate();
    await page.getByRole('radio', { name: '小说大纲', exact: true }).check();
    await page.fill('[name="materialText"]', '主线：林岚回到雾港查清旧案，最终与父亲和解。\n人物：林岚、父亲\n结局：真相公开。');
    await goInfo();
    await fillInfo('大纲起步书', '悬疑');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    await openWorkbenchDrawer(page, 'basics');
    assert.match(await page.locator('.wb-secondary-drawer').innerText(), /作品素材/u);
    assert.match(await page.locator('.wb-secondary-drawer').innerText(), /生成起步方案/u);
    await page.locator('[data-action="ai-bootstrap"]').click();
    await closeWorkbenchDrawer(page);
    await page.locator('[data-action="apply-artifact"]').first().waitFor();
    await page.locator('[data-action="apply-artifact"]').first().click();
    if (await page.locator('.assistant-floating [data-action="close-dock"]').count()) await page.locator('.assistant-floating [data-action="close-dock"]').click();
    const boot = await until('起步方案写入', (book) => book.chapters.length === 2 && book.premise.includes('林岚'), { read: () => bookOf('大纲起步书') });
    assert.equal(boot.entries.length, 1);
    assert.equal(boot.intro, '', '不自动把大纲填进简介');
    const bootstrapCall = await app.evaluate(() => globalThis.__calls.find((call) => call.task === 'bootstrap'));
    assert.ok(bootstrapCall, '调用过起步方案');
    assert.equal(bootstrapCall.input.authorMaterial.kind, 'outline');
    assert.match(bootstrapCall.input.authorMaterial.note, /原文共/u);

    // 6) 自由写作 + 已有正文「范本参考」：不导入章节、不算已写章节；不要求勾选，可基于参考生成起步方案。
    await openCreate();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.getByRole('radio', { name: '范本参考', exact: true }).check();
    await page.locator('[data-mi-intake="input"]').click();
    await page.fill('[name="materialText"]', manuscriptText);
    assert.equal(await page.locator('[data-mi-ai]').count(), 0, '范本参考不走 AI 识别');
    await goInfo();
    await fillInfo('自由参考书', '悬疑');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    await openWorkbenchDrawer(page, 'basics');
    assert.equal(await page.locator('#dialog[open]').count(), 0, '范本参考不弹导入章节确认');
    const freeRef = bookOf('自由参考书');
    assert.equal(freeRef.material.kind, 'manuscript');
    assert.equal(freeRef.material.usage, 'reference');
    assert.equal(freeRef.chapters.length, 0, '范本参考不导入章节');
    const freeRefPage = await page.locator('.wb-secondary-drawer').innerText();
    assert.match(freeRefPage, /已有正文 · 范本参考/u);
    assert.doesNotMatch(freeRefPage, /导入已有正文/u);
    await page.locator('[data-action="ai-bootstrap"]').click();
    await closeWorkbenchDrawer(page);
    await page.locator('[data-action="apply-artifact"]').first().waitFor();
    await page.locator('[data-action="apply-artifact"]').first().click();
    if (await page.locator('.assistant-floating [data-action="close-dock"]').count()) await page.locator('.assistant-floating [data-action="close-dock"]').click();
    const refBoot = await until('参考起步方案写入', (book) => book.chapters.length === 2 && book.premise.includes('林岚'), { read: () => bookOf('自由参考书') });
    assert.equal(refBoot.material.usage, 'reference');
    const refBootstrapCall = await app.evaluate(() => globalThis.__calls.filter((call) => call.task === 'bootstrap').at(-1));
    assert.equal(refBootstrapCall.input.authorMaterial.kind, 'manuscript');
    assert.deepEqual(errors, [], '自由写作流程不应有控制台报错');
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    freeTemp.cleanup();
  }

  // —— 正式档阶段：素材创建、首次启动发送确认与覆盖范围、计划写作+已有正文显式确认、备份导出 ——
  const formalTemp = trialTemp(root, 'material-formal-');
  let view;
  try {
    view = await launchFormal(formalTemp.dir);
    const { app, page, load, until: poll } = view;
    await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(460, 480); win.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    const longOutline = Array.from({ length: 40 }, (_, i) => '第 ' + (i + 1) + ' 节 线索' + (i + 1) + '\n' + ('主线线索：主角在第 ' + (i + 1) + ' 阶段发现证据并推进旧案。人物行动与关系变化。'.repeat(12))).join('\n\n');
    await page.click('.home [data-action="new-project"]');
    await page.locator('[name="chapterCount"][value="formal20"]').check();
    await page.locator('[name="materialEnabled"]').check();
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="material"]').waitFor();
    await page.getByRole('radio', { name: '小说大纲', exact: true }).check();
    await page.fill('[name="materialText"]', longOutline);
    await page.locator('[data-summary-toggle]').click();
    await page.fill('[name="materialSummary"]', '全书摘要：从旧信查到真相。');
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '素材正式档');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '查清旧案。');
    await page.locator('#dialog button[type="submit"]').click();
    await openPrepCard(page);
    let book = load();
    assert.equal(book.production.usedCalls, 0, '创建和保存素材不调用模型');
    assert.equal(book.material.kind, 'outline');
    assert.equal(book.material.summary, '全书摘要：从旧信查到真相。');
    await page.locator('#formal-preparation-card .prep-scope summary').click();
    const coverage = await page.locator('#formal-preparation-card [data-material-coverage]').innerText();
    assert.match(coverage, /作品素材：小说大纲/u);
    assert.match(coverage, /不是全文/u);
    assert.match(await page.locator('#formal-preparation-card').innerText(), /未做全书 AI 忠实度校验/u);
    // 首次启动有素材：发送范围与批次数留在卡片里，点击直接开始，不再弹确认框。
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '开始准备不再弹确认框');
    await poll(() => load().production.phase === 'ready', '素材正式档筹备计划未应用', 60000);
    book = load();
    assert.equal(book.production.usedCalls, 9);
    assert.ok(book.material && book.material.kind === 'outline', '筹备后素材仍保留');
    assert.ok(book.production.plan.outlines.length === 20);
    // 导出 JSON 备份自然带上素材；TXT 不含素材原文。
    await closeWorkbenchDrawer(page);
    const exportedJson = path.join(formalTemp.dir, 'material-export.json');
    const exportedTxt = path.join(formalTemp.dir, 'material-export.txt');
    await app.evaluate(({ dialog }, paths) => {
      dialog.showSaveDialog = async (_window, options) => ({ canceled: false, filePath: options.filters?.[0]?.extensions?.[0] === 'txt' ? paths.txt : paths.json });
    }, { json: exportedJson, txt: exportedTxt });
    await page.click('.export-button');
    await page.locator('#dialog[open] [data-action="download"][data-value="json"]').click();
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('导出已完成'));
    const backup = JSON.parse(fs.readFileSync(exportedJson, 'utf8'));
    assert.equal(backup.material.kind, 'outline');
    assert.equal(backup.material.rawText, longOutline.trim());
    await page.click('.export-button');
    await page.locator('#dialog[open] [data-action="download"][data-value="txt"]').click();
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('导出已完成'));
    assert.equal(fs.readFileSync(exportedTxt, 'utf8').includes('主线线索：主角在第 1 阶段'), false, 'TXT 只导出章节正文');
    await page.keyboard.press('Escape');
    await page.locator('.main-scroll').waitFor();

    // 计划写作 + 已有正文「范本参考」：二选一，默认正文续写；切到范本参考后确认句对齐预览，不导入章节。
    await page.locator('.topbar .brand').click();
    await page.locator('.home').waitFor();
    await page.click('.home [data-action="new-project"]');
    await page.locator('[name="materialEnabled"]').check();
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="material"]').waitFor();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    assert.equal(await page.locator('[data-material-usage]').isVisible(), true);
    assert.equal(await page.locator('[name="materialUsage"][value="continuation"]').isChecked(), true, '用法默认正文续写');
    await page.getByRole('radio', { name: '范本参考', exact: true }).check();
    await page.locator('[data-mi-intake="input"]').click();
    await page.fill('[name="materialText"]', manuscriptText);
    assert.equal(await page.locator('[data-mi-ai]').count(), 0, '范本参考不显示 AI 识别');
    assert.equal(await page.locator('[name="materialUsageAck"]').count(), 0, '没有确认勾选框');
    assert.doesNotMatch(await page.locator('#dialog').innerText(), /我已核对|我知道|不占章节|不导入正文|粘贴|规模不一致|内容需压缩|目标 60 章/u);
    await shot(page, '01-formal-reference-opening-scale.png');
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '范本参考书');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '查清旧案。');
    await page.locator('#dialog button[type="submit"]').click();
    await openPrepCard(page);
    assert.equal(await page.locator('#dialog[open]').count(), 0, '计划写作+已有正文范本参考不弹导入章节确认');
    const reference = load();
    assert.equal(reference.title, '范本参考书');
    assert.equal(reference.chapters.length, 60);
    assert.ok(reference.chapters.every((chapter) => !chapter.body && !chapter.imported), '范本参考不导入正文');
    assert.equal(reference.material.kind, 'manuscript');
    assert.equal(reference.material.usage, 'reference');
    await page.locator('#formal-preparation-card .prep-scope summary').click();
    assert.match(await page.locator('#formal-preparation-card [data-material-coverage]').innerText(), /已有正文 · 范本参考/u);
    // 范本参考与规模差异提示留在页面卡片里，点击直接开始，不再弹确认框。
    const referenceCard = await page.locator('#formal-preparation-card').innerText();
    assert.match(referenceCard, /范本参考/u);
    await shot(page, '02-formal-reference-card.png');
    await closeWorkbenchDrawer(page);

    // 计划写作 + 已有正文「正文续写」：前 K 章占名额并受保护；人工核对发布；提取事实交接后从第 K+1 章续写。
    const continuationText = ['第一章 原稿一', '林岚回到雾港，确认一个可复查的证据。', '', '第二章 原稿二', '她沿着码头找到仓库，确认一个可复查的证据。', '', '第三章 原稿三', '父亲承认旧事，确认一个可复查的证据。'].join('\n');
    await page.locator('.topbar .brand').click();
    await page.locator('.home').waitFor();
    await page.click('.home [data-action="new-project"]');
    await page.locator('[name="chapterCount"][value="formal20"]').check();
    await page.locator('[name="materialEnabled"]').check();
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="material"]').waitFor();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.locator('[data-mi-intake="input"]').click();
    await page.fill('[name="materialText"]', continuationText);
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('.mi-overview').innerText(), /识别到 3 章 · 共 \d+ 字[\s\S]*已写第 1–3 章 · 从第 4 章续写/u);
    assert.equal(await page.locator('[data-material-scale-note]').count(), 0, '正常续写不再提示规模不一致');
    assert.doesNotMatch(await page.locator('#dialog').innerText(), /规模不一致|需压缩|目标 20 章/u);
    await shot(page, '06-formal-continuation-opening-scale.png');
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '正文续写书');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '查清旧案。');
    await page.locator('#dialog button[type="submit"]').click();
    await openPrepCard(page);
    let cont = load();
    assert.equal(cont.title, '正文续写书');
    assert.equal(cont.material.kind, 'manuscript');
    assert.equal(cont.material.usage, 'continuation');
    assert.equal(cont.chapters.length, 20, '总章数不变');
    assert.deepEqual(cont.chapters.slice(0, 3).map((chapter) => chapter.title), ['第一章 原稿一', '第二章 原稿二', '第三章 原稿三']);
    assert.ok(cont.chapters.slice(0, 3).every((chapter) => chapter.imported?.locked === true && chapter.state === '已完成' && chapter.body.length > 0), '前 K 章导入并占名额');
    assert.equal(cont.chapters[3].imported, undefined);
    assert.equal(cont.chapters[3].body, '');
    await page.locator('#formal-preparation-card .prep-scope summary').click();
    const coverageText = await page.locator('#formal-preparation-card [data-material-coverage]').innerText();
    assert.match(coverageText, /已有正文 · 正文续写 · .*已导入前 3 章/u);
    assert.match(coverageText, /已导入前 3 章已有正文（当前正文共 \d+ 字节，完整提供、不截断）/u);
    assert.match(await page.locator('#formal-preparation-card [data-material-check]').innerText(), /前 3 章为作者原稿并受保护，不会由 AI 重写/u);
    assert.match(coverageText, /第 4–20 章为后续规划|第 4–20 章/u);
    await page.getByRole('button', { name: '开始准备', exact: true }).click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '开始准备不再弹确认框');
    await poll(() => Boolean(load().production.plan) && load().production.phase === 'ready' && load().production.pendingPlan === null, '含导入正文未自动应用计划', 60000);
    cont = load();
    assert.ok(cont.production.plan, '全量通过后自动应用计划');
    assert.equal(cont.production.planVersion, 1);
    assert.equal(cont.material.usage, 'continuation');
    assert.equal(await page.locator('#formal-results-card [data-action="production-release"]').count(), 0, '不再有人工终审入口');
    assert.deepEqual(cont.chapters.slice(0, 3).map((chapter) => [chapter.title, chapter.imported?.locked === true, chapter.body.length > 0]), [
      ['第一章 原稿一', true, true], ['第二章 原稿二', true, true], ['第三章 原稿三', true, true],
    ]);
    // 发布后提取已导入章节事实与交接。
    await openWorkbenchDrawer(page, 'prep');
    const handoffPanel = page.locator('#formal-preparation-card .imported-handoff-panel');
    await handoffPanel.waitFor();
    assert.match(await handoffPanel.innerText(), /已导入正文事实与交接/u);
    assert.match(await handoffPanel.innerText(), /已提取 0\/3 章 · 待提取 3 章/u);
    await handoffPanel.locator('[data-action="production-import-handoff"]').click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '提取已导入正文事实不再弹确认框');
    await poll(() => load().production.importedHandoff?.state === 'done', '已导入正文提取未完成', 30000);
    cont = load();
    assert.ok(cont.chapters.slice(0, 3).every((chapter) => chapter.confirmedHandoff?.revision === chapter.version), '前 3 章事实交接已提取');
    assert.match(await handoffPanel.innerText(), /已导入前 3 章的事实与交接提取完成，可从第 4 章续写/u);
    // 从第 4 章续写；生成后前 3 章原稿逐字不变。
    await openWorkbenchDrawer(page, 'results');
    await page.getByRole('button', { name: '去写正文', exact: true }).click();
    await page.locator('#chapter-heading').waitFor();
    assert.match(await page.locator('#chapter-heading').innerText(), /核验第 4 份港务记录/u);
    assert.match(await page.locator('.material-import-banner').innerText(), /已导入作品素材中的已有正文前 3 章（受保护，AI 不会重写）；后续从第 4 章续写/u);
    const importedBodies = cont.chapters.slice(0, 3).map((chapter) => chapter.body);
    await page.locator('[data-action="wb-generate-chapter"]').click();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
    await poll(() => { const current = load(); return current.production.writingBatch?.state === 'done' && current.chapters[3].body.trim().length > 0 && current.chapters[3].state === '已完成' && current.chapters[3].confirmedHandoff?.revision === current.chapters[3].version && !Object.hasOwn(current.chapters[3], 'pendingDraft'); }, '第 4 章未自动应用并提取', 60000);
    const written = load();
    assert.deepEqual(written.chapters.slice(0, 3).map((chapter) => chapter.body), importedBodies, '前 3 章导入正文逐字不变');
    assert.ok(written.chapters.slice(0, 3).every((chapter) => chapter.imported?.locked === true));
    await stopFormal(app);
  } finally {
    await stopFormal(view?.app).catch(() => {});
    formalTemp.cleanup();
  }
});

// 自定义开书 P1 专项验收：自由写作素材导入/起步方案、正式档素材确认与覆盖范围、导出备份。
// 隔离 profile + 主进程桩模型；不读 .env、真实密钥或默认数据目录，不调用真实模型。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture } from '../fixtures/desktop-work.mjs';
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

test('自定义开书 P1：自由写作导入、无简介起步、正式档素材确认与备份', { timeout: 240000 }, async () => {
  // —— 自由写作阶段：素材导入、默认写作中/可选定稿、无章标题处理、超限拦截、无简介起步方案 ——
  const freeTemp = trialTemp(root, 'material-free-');
  let profile = path.join(freeTemp.dir, 'profile');
  let launched;
  try {
    seedDesktopFixture(profile);
    launched = await launchFree(profile);
    let { app, page, errors } = launched;
    const bookOf = (title) => readSnapshot(profile).projects.find((book) => book.title === title);
    const openCreate = async (title, genre, mode = '自由写作') => {
      await page.locator('.topbar .brand').click().catch(() => {});
      await page.locator('.home').waitFor();
      await page.locator('[data-action="new-project"]').first().click();
      await page.locator('#dialog[open]').waitFor();
      if (mode === '自由写作') await page.getByRole('radio', { name: '自由写作', exact: true }).check();
      else await page.getByRole('radio', { name: mode, exact: true }).check();
      await page.fill('[name="title"]', title);
      await page.fill('[name="genre"]', genre);
    };

    // 1) 已有正文分三章，创建只保存素材不导入；确认后才写章节，默认写作中。
    await openCreate('自由导入书', '悬疑');
    await page.locator('[name="materialEnabled"]').check();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.fill('[name="materialText"]', manuscriptText);
    await page.fill('[name="materialSummary"]', '旧稿前三章');
    await page.waitForTimeout(120);
    assert.match(await page.locator('[data-material-preview]').innerText(), /识别到 3 章/u);
    assert.match(await page.locator('[data-material-note]').innerText(), /将识别并导入已有章节/u);
    await page.locator('#dialog button[type="submit"]').click();
    await page.getByRole('heading', { name: '导入已有正文' }).waitFor();
    let saved = bookOf('自由导入书');
    assert.ok(saved.material && saved.material.kind === 'manuscript', '创建时已保存只读素材');
    assert.equal(saved.chapters.length, 0, '创建只保存作品和素材，不导入章节');
    assert.equal(saved.material.summary, '旧稿前三章');
    const dialogText = await page.locator('#dialog[open]').innerText();
    assert.match(dialogText, /识别到 3 章/u);
    assert.match(dialogText, /默认保持「写作中」/u);
    assert.match(dialogText, /导入后将这些章节标记为已完成（定稿）/u);
    assert.equal(await page.locator('#dialog [name="materialFinalize"]').isChecked(), false, '定稿选项默认不勾选');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('真相'));
    saved = await until('导入三章', (book) => book.chapters.length === 3, { read: () => bookOf('自由导入书') });
    assert.deepEqual(saved.chapters.map((chapter) => chapter.title), ['第一章 来信', '第二章 旧案', '第三章 真相']);
    assert.ok(saved.chapters.every((chapter) => chapter.state === '写作中' && chapter.body.length > 0), '默认写作中，不替作者定稿');
    const banner = await page.locator('.material-import-banner').innerText();
    assert.match(banner, /继续本章/u);
    assert.match(banner, /新建下一章/u);
    assert.match(await page.locator('#chapter-heading').innerText(), /第三章 真相/u, '默认定位最后导入的章节');
    await page.locator('.material-import-banner [data-action="continue"]').click();
    await page.waitForSelector('.candidate-preview');
    await page.locator('.assistant-floating [data-action="close-dock"]').click().catch(() => {});
    await page.locator('.material-import-banner [data-action="add-chapter"]').click();
    await page.getByRole('heading', { name: '新建章节' }).waitFor();
    await page.fill('#dialog [name="title"]', '第四章 新章');
    await page.fill('#dialog [name="beat"]', '林岚整理旧信。');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('第四章 新章'));
    await until('新建下一章', (book) => book.chapters.length === 4, { read: () => bookOf('自由导入书') });

    // 重启后原稿与素材一致，继续定位在章节并可生成续写。
    await stopApp(app, { force: true });
    launched = await launchFree(profile);
    ({ app, page, errors } = launched);
    await page.locator('.home-card', { hasText: '自由导入书' }).click();
    await page.waitForSelector('.topbar');
    await page.locator('.nav [data-value="write"]').click();
    await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('第四章 新章'));
    assert.equal(bookOf('自由导入书').material.rawText, manuscriptText.trim(), '重启后素材原文保持');
    await page.locator('.material-import-banner [data-action="continue"]').click();
    await page.waitForSelector('.candidate-preview');
    await page.locator('.assistant-floating [data-action="close-dock"]').click().catch(() => {});

    // 2) 预览勾选定稿 -> 导入后标记已完成。
    await openCreate('定稿导入书', '悬疑');
    await page.locator('[name="materialEnabled"]').check();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.fill('[name="materialText"]', manuscriptText);
    await page.locator('#dialog button[type="submit"]').click();
    await page.getByRole('heading', { name: '导入已有正文' }).waitFor();
    await page.locator('#dialog [name="materialFinalize"]').check();
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('真相'));
    const finalized = await until('定稿导入', (book) => book.chapters.length === 3, { read: () => bookOf('定稿导入书') });
    assert.ok(finalized.chapters.every((chapter) => chapter.state === '已完成'));

    // 3) 无章标题正文：整篇作为第 1 章；选「仅作素材」则不导入。
    await openCreate('整篇导入书', '悬疑');
    await page.locator('[name="materialEnabled"]').check();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.fill('[name="materialText"]', '林岚回到雾港，在旧屋门口发现父亲留下的信。\n\n她沿着码头找到当年的仓库。');
    await page.waitForTimeout(100);
    assert.match(await page.locator('[data-material-preview]').innerText(), /未识别到独立章标题/u);
    await page.locator('#dialog button[type="submit"]').click();
    await page.getByRole('heading', { name: '导入已有正文' }).waitFor();
    await page.getByRole('radio', { name: '整篇作为第 1 章' }).check();
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#chapter-heading'));
    const whole = await until('整篇作为第 1 章', (book) => book.chapters.length === 1, { read: () => bookOf('整篇导入书') });
    assert.equal(whole.chapters[0].state, '写作中');
    assert.match(whole.chapters[0].body, /林岚回到雾港/u);

    // 4) 超过 256 KiB UI 阻止提交并显示当前字节数，不新增作品。
    await openCreate('超限书', '悬疑');
    await page.locator('[name="materialEnabled"]').check();
    await page.getByRole('radio', { name: '小说大纲', exact: true }).check();
    const beforeCount = readSnapshot(profile).projects.length;
    await page.locator('[name="materialText"]').evaluate((node) => { node.value = 'a'.repeat(262145); node.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(120);
    assert.match(await page.locator('[data-material-stats]').innerText(), /262145 字节.*超出上限/u);
    await page.locator('#dialog button[type="submit"]').click();
    await page.locator('.form-error:not([hidden])').waitFor();
    assert.match(await page.locator('.form-error:not([hidden])').innerText(), /256 KiB 上限（当前 262145 字节）/u);
    assert.equal(readSnapshot(profile).projects.length, beforeCount, '超限阻止创建');
    await closeDialogIfAny(page);

    // 5) 自由写作 + 大纲：无简介也能生成起步方案，请求携带素材且经作者确认后写入。
    await openCreate('大纲起步书', '悬疑');
    await page.locator('[name="materialEnabled"]').check();
    await page.getByRole('radio', { name: '小说大纲', exact: true }).check();
    await page.fill('[name="materialText"]', '主线：林岚回到雾港查清旧案，最终与父亲和解。\n人物：林岚、父亲\n结局：真相公开。');
    await page.waitForTimeout(100);
    assert.match(await page.locator('[data-material-note]').innerText(), /生成起步方案，作者确认后才写入/u);
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    await page.locator('.page-main').waitFor();
    assert.match(await page.locator('.page-body').innerText(), /开书素材/u);
    assert.match(await page.locator('.page-body').innerText(), /生成起步方案/u);
    await page.locator('[data-action="ai-bootstrap"]').click();
    await page.locator('[data-action="apply-artifact"]').first().waitFor();
    await page.locator('[data-action="apply-artifact"]').first().click();
    const boot = await until('起步方案写入', (book) => book.chapters.length === 2 && book.premise.includes('林岚'), { read: () => bookOf('大纲起步书') });
    assert.equal(boot.entries.length, 1);
    assert.equal(boot.intro, '', '不自动把大纲填进简介');
    const bootstrapCall = await app.evaluate(() => globalThis.__calls.find((call) => call.task === 'bootstrap'));
    assert.ok(bootstrapCall, '调用过起步方案');
    assert.equal(bootstrapCall.input.authorMaterial.kind, 'outline');
    assert.match(bootstrapCall.input.authorMaterial.note, /原文共/u);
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
    await page.getByRole('radio', { name: '计划写作 · 20 章' }).check();
    await page.fill('[name="title"]', '素材正式档');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '查清旧案。');
    await page.locator('[name="materialEnabled"]').check();
    await page.getByRole('radio', { name: '小说大纲', exact: true }).check();
    await page.fill('[name="materialText"]', longOutline);
    await page.fill('[name="materialSummary"]', '全书摘要：从旧信查到真相。');
    await page.waitForTimeout(150);
    assert.match(await page.locator('[data-material-note]').innerText(), /筹备全书，模型会分批收到摘要与相关原文片段/u);
    await page.locator('#dialog button[type="submit"]').click();
    await page.locator('#formal-preparation-card').waitFor();
    let book = load();
    assert.equal(book.production.usedCalls, 0, '创建和保存素材不调用模型');
    assert.equal(book.material.kind, 'outline');
    assert.equal(book.material.summary, '全书摘要：从旧信查到真相。');
    const coverage = await page.locator('#formal-preparation-card [data-material-coverage]').innerText();
    assert.match(coverage, /开书素材：小说大纲/u);
    assert.match(coverage, /不是全文/u);
    assert.match(await page.locator('#formal-preparation-card').innerText(), /未做全书 AI 忠实度校验/u);
    // 首次启动有素材：先弹明确发送确认；取消不扣额度。
    await page.getByRole('button', { name: '启动筹备', exact: true }).click();
    const confirm = page.locator('#dialog[open]');
    await confirm.waitFor();
    const confirmText = await confirm.innerText();
    assert.match(confirmText, /会按开书素材开始筹备/u);
    assert.match(confirmText, /发送范围：/u);
    assert.match(confirmText, /不是全文/u);
    assert.match(confirmText, /本次不生成正文/u);
    assert.match(confirmText, /共 9 批/u);
    await confirm.getByRole('button', { name: '取消' }).click();
    assert.equal(load().production.usedCalls, 0, '取消首次确认不扣调用');
    await page.getByRole('button', { name: '启动筹备', exact: true }).click();
    await page.locator('#dialog[open]').getByRole('button', { name: '确认发送并启动' }).click();
    await poll(() => load().production.phase === 'ready', '素材正式档筹备未放行', 60000);
    book = load();
    assert.equal(book.production.usedCalls, 9);
    assert.ok(book.material && book.material.kind === 'outline', '筹备后素材仍保留');
    assert.ok(book.production.plan.outlines.length === 20);
    // 导出 JSON 备份自然带上素材；TXT 不含素材原文。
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

    // 计划写作 + 已有正文：仅作开篇参考，必须显式确认；不导入章节。
    await page.locator('.topbar .brand').click();
    await page.locator('.home').waitFor();
    await page.click('.home [data-action="new-project"]');
    await page.getByRole('radio', { name: '计划写作 · 60 章' }).check();
    await page.fill('[name="title"]', '开篇参考书');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '查清旧案。');
    await page.locator('[name="materialEnabled"]').check();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.fill('[name="materialText"]', manuscriptText);
    await page.waitForTimeout(120);
    assert.match(await page.locator('[data-material-note]').innerText(), /当前仅用作开篇参考，系统仍从第一章规划和生成；不会把原稿当作已写章节/u);
    assert.equal(await page.locator('[data-material-reference-row]').isVisible(), true);
    await page.locator('#dialog button[type="submit"]').click();
    await page.locator('.form-error:not([hidden])').waitFor();
    assert.match(await page.locator('.form-error:not([hidden])').innerText(), /请先勾选确认.*仅作开篇参考/u);
    await page.locator('[name="materialReferenceAck"]').check();
    await page.locator('#dialog button[type="submit"]').click();
    await page.locator('#formal-preparation-card').waitFor();
    assert.equal(await page.locator('#dialog[open]').count(), 0, '计划写作+已有正文不弹导入章节确认');
    const reference = load();
    assert.equal(reference.title, '开篇参考书');
    assert.equal(reference.chapters.length, 60);
    assert.ok(reference.chapters.every((chapter) => !chapter.body), '原稿不写入章节');
    assert.equal(reference.material.kind, 'manuscript');
    assert.match(await page.locator('#formal-preparation-card [data-material-coverage]').innerText(), /已有正文/u);
    await stopFormal(app);
  } finally {
    await stopFormal(view?.app).catch(() => {});
    formalTemp.cleanup();
  }
});

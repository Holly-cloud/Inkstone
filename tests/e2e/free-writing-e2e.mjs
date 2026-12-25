// 自由写作全流程回归：开书选自由写作 → 写作准备 / 编辑作品补主线 → 生成自动校验失败不写正文 → 生成自动应用 → 续写自动应用 → 手动微调 → 切换作品 → 导出 → 重启。
// 隔离 profile + 主进程桩模型，不读 .env、真实密钥或默认数据目录，不调用真实模型。
import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { cleanEnv, launchDesktop, readSnapshot, stopApp, until } from './helpers/desktop-session.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'free-writing-e2e-');
const profile = path.join(dir, 'profile');
const exportedJson = path.join(dir, 'free-export.json');
const exportedTxt = path.join(dir, 'free-export.txt');
const consoleErrors = [];
const bookOf = (title) => readSnapshot(profile).projects.find((book) => book.title === title);

async function launch() {
  const launched = await launchDesktop({
    root, profile, mode: 'transport', env: cleanEnv(), timeout: 90000,
    blockFetch: '自由写作 E2E 禁止联网', consoleErrors,
    beforePage: (app) => app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('model:status');
      ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
      ipcMain.removeHandler('model:generate');
      ipcMain.handle('model:generate', (_event, _id, task, input) => {
        if (task === 'formal-prose-repair') {
          globalThis.__repairCalls = (globalThis.__repairCalls ?? 0) + 1;
          // 返工只把截断段补好，保留第一段的 ack 问题，验证“返工后仍有问题也应用”。
          return { ok: true, value: { paragraphs: [{ paragraph: 1, text: '她不是害怕，而是担心。' }, { paragraph: 2, text: '林岚把信折好，塞进口袋。' }] } };
        }
        if (task !== 'draft') return { ok: false, error: '自由写作 E2E 只接受草稿与返工任务。' };
        globalThis.__draftCalls = (globalThis.__draftCalls ?? 0) + 1;
        const drafts = [
          '她不是害怕，而是担心。\n\n林岚把信折好，塞进口袋',
          '林岚把信折好，塞进口袋。\n\n雨停以后，她沿着栈桥往回走。',
          '夜深了，她把灯芯拨亮，屋里安静下来。',
        ];
        return { ok: true, value: drafts[Math.min(globalThis.__draftCalls - 1, drafts.length - 1)] };
      });
    }),
  });
  await launched.page.waitForSelector('.home', { timeout: 30000 });
  await launched.app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
  await launched.page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
  launched.page.setDefaultTimeout(12000);
  return launched;
}
const closeAssistant = async (page) => {
  if (await page.locator('.assistant-floating').count()) await page.getByRole('button', { name: '关闭面板' }).click();
  await page.waitForFunction(() => !document.querySelector('.assistant-floating'));
};
const createFreeBook = async (page, title, genre) => {
  await page.locator('[data-action="new-project"]').first().click();
  await page.locator('#dialog[open]').waitFor();
  await page.getByRole('radio', { name: '自由写作', exact: true }).check();
  await page.locator('[data-create-next]').click();
  await page.locator('.step[data-step="info"]').waitFor();
  await page.fill('[name="title"]', title);
  await page.fill('[name="genre"]', genre);
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction((name) => document.querySelector('.project-switch')?.textContent.includes(name), title);
};

let app;
try {
  seedDesktopFixture(profile);
  let launched = await launch();
  app = launched.app;
  let page = launched.page;

  await createFreeBook(page, '自由写作验收书', '悬疑');
  await page.locator('.assistant-floating').waitFor();
  const guideText = await page.locator('.assistant-floating').innerText();
  assert.match(guideText, /点顶部「写作台」/u, '自由写作向导应指向当前实际入口');
  assert.doesNotMatch(guideText, /「大纲」/u, '向导不再指向已移出顶部导航的旧入口');
  await closeAssistant(page);
  assert.ok(await page.locator('.wb-prep').isVisible() && await page.locator('.wb-body').isVisible(), '写作台同时显示写作准备与正文');
  await page.locator('[data-action="wb-prep-open"]').click();
  await page.waitForFunction(() => document.querySelector('.wb')?.dataset.wbMode === 'prep');
  await page.locator('.wb-upstream > summary').first().click();
  assert.match(await page.locator('.wb-upstream').innerText(), /内容简介[\s\S]*未填写/u);
  await page.getByRole('button', { name: '编辑作品', exact: true }).click();
  await page.getByRole('heading', { name: '编辑作品' }).waitFor();
  assert.equal(await page.locator('#dialog [name="premise"]').count(), 1, '自由作品也能补填主线与结局');
  await page.fill('#dialog [name="intro"]', '一个关于旧案与亲情的悬疑故事。');
  await page.fill('#dialog [name="premise"]', '她回到雾港查清旧案，最终与父亲和解。');
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
  await until('主线与结局已保存', (book) => book.premise === '她回到雾港查清旧案，最终与父亲和解。', { read: () => bookOf('自由写作验收书') });
  assert.match(await page.locator('.wb-upstream').textContent(), /她回到雾港查清旧案，最终与父亲和解/u, '补齐后的主线显示在写作准备的上游入口里');

  await page.locator('.nav [data-value="workbench"]').click();
  await page.locator('[data-action="add-chapter"]').first().click();
  await page.getByRole('heading', { name: '新建章节' }).waitFor();
  await page.fill('[name="title"]', '第一章 来信');
  await page.fill('[name="beat"]', '林岚收到父亲的信。');
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('来信'));
  await page.locator('[data-action="wb-console-toggle"]').click();
  await page.locator('.ai-control').waitFor();
  await page.fill('#draft-brief', '先铺悬念');

  await page.locator('[data-action="continue"]').click();
  await until('首稿有问题自动返工一次并应用', (book) => book.chapters[0].body.includes('林岚把信折好，塞进口袋。') && book.chapters[0].state === '已完成' && !Object.hasOwn(book.chapters[0], 'pendingDraft'), { read: () => bookOf('自由写作验收书') });
  assert.equal(await app.evaluate(() => globalThis.__repairCalls), 1, '文笔质控只自动返工一次');
  const firstApplied = bookOf('自由写作验收书').chapters[0];
  assert.match(firstApplied.body, /她不是害怕，而是担心。/, '返工后仍有 hard/ack 也应用正文');
  assert.match(firstApplied.body, /林岚把信折好，塞进口袋。/);
  assert.equal(firstApplied.proseCheck?.reworked, true);
  assert.ok(firstApplied.proseCheck.findings.some((item) => item.level === 'hard' || item.level === 'ack'));
  assert.equal(await page.locator('.candidate-preview').count(), 0, '不再显示待审稿候选预览');
  for (const name of ['approve-chapter', 'tweak-draft', 'return-draft']) {
    assert.equal(await page.locator('[data-action="' + name + '"]').count(), 0, name + ' 入口已移除');
  }
  assert.doesNotMatch(await page.locator('.workflow-card').innerText(), /待审稿|通过审阅|退回重写|微调待审稿/u);
  const proseHint = page.locator('[data-prose-check]').first();
  await proseHint.waitFor();
  assert.match(await proseHint.innerText(), /文笔质控提示 1 条 · 正文已应用，可参考修改（已自动返工 1 次）/u);
  await bodyIncludes(page, '林岚把信折好，塞进口袋。');

  await page.locator('[data-action="continue"]').click();
  await until('续写自动应用', (book) => book.chapters[0].body.includes('雨停以后，她沿着栈桥往回走。') && book.chapters[0].state === '已完成', { read: () => bookOf('自由写作验收书') });
  assert.equal(await app.evaluate(() => globalThis.__repairCalls), 1, '没有 hard/ack 的续写不触发返工');
  await bodyIncludes(page, '雨停以后，她沿着栈桥往回走。');
  await page.waitForFunction(() => document.querySelector('.chapter-state')?.textContent.includes('已完成'));
  assert.equal(await page.locator('.candidate-preview').count(), 0);
  await page.screenshot({ path: path.join(root, 'tests', 'artifacts', 'free-writing-auto-apply.png'), animations: 'disabled' });

  await page.locator('[data-action="continue"]').click();
  await until('续写自动应用而非替换', (book) => book.chapters[0].body.includes('林岚把信折好，塞进口袋。') && book.chapters[0].body.endsWith('夜深了，她把灯芯拨亮，屋里安静下来。') && book.chapters[0].state === '已完成', { read: () => bookOf('自由写作验收书') });
  await bodyEndsWith(page, '夜深了，她把灯芯拨亮，屋里安静下来。');

  assert.equal(await page.locator('#manuscript').getAttribute('contenteditable'), 'true');
  const body = await readBody(page);
  await page.locator('#manuscript').fill(body + '\n\n补一句。');
  await until('手动微调已保存', (book) => book.chapters[0].body.endsWith('补一句。'), { read: () => bookOf('自由写作验收书') });
  assert.equal(await page.locator('[data-action="approve-chapter"]').count(), 0, '手改后无需再点通过审阅');

  await page.locator('.topbar .brand').click();
  await page.waitForSelector('.home');
  await createFreeBook(page, '第二部自由书', '都市');
  await closeAssistant(page);
  await page.locator('.nav [data-value="workbench"]').click();
  assert.ok(await page.locator('[data-action="add-chapter"]').count() > 0);
  await page.locator('.project-switch').click();
  await page.locator('#dialog[open] .switch-list').waitFor();
  await page.locator('#dialog[open] .switch-list .button', { hasText: '自由写作验收书' }).click();
  await page.waitForFunction(() => document.querySelector('.project-switch')?.textContent.includes('自由写作验收书'));
  await page.locator('.nav [data-value="workbench"]').click();
  await bodyEndsWith(page, '补一句。');

  await app.evaluate(({ dialog }, paths) => {
    dialog.showSaveDialog = async (_window, options) => ({ canceled: false, filePath: options.filters?.[0]?.extensions?.[0] === 'txt' ? paths.txt : paths.json });
  }, { json: exportedJson, txt: exportedTxt });
  await page.click('.export-button');
  await page.locator('#dialog[open] [data-action="download"][data-value="json"]').click();
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('导出已完成'));
  const backup = JSON.parse(fs.readFileSync(exportedJson, 'utf8'));
  assert.equal(backup.title, '自由写作验收书');
  assert.ok(backup.chapters[0].body.endsWith('补一句。'));
  assert.equal(backup.premise, '她回到雾港查清旧案，最终与父亲和解。');
  await page.click('.export-button');
  await page.locator('#dialog[open] [data-action="download"][data-value="txt"]').click();
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('导出已完成'));
  assert.match(fs.readFileSync(exportedTxt, 'utf8'), /第 1 章 第一章 来信[\s\S]*补一句。/u);
  await page.keyboard.press('Escape');
  await page.locator('.main-scroll').waitFor();

  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.minimize(); win.restore(); win.blur(); win.focus(); });
  await page.waitForTimeout(200);
  assert.match(await page.locator('#chapter-heading').innerText(), /来信/u);

  await stopApp(app, { force: true });
  launched = await launch();
  app = launched.app;
  page = launched.page;
  await page.locator('.home-card', { hasText: '自由写作验收书' }).click();
  await page.waitForSelector('.topbar');
  await page.locator('.nav [data-value="workbench"]').click();
  await bodyEndsWith(page, '补一句。');
  assert.deepEqual(consoleErrors, [], '运行期间不应有控制台报错');
  console.log('✓ 自由写作全流程回归通过');
} catch (error) {
  console.error('✗ 自由写作全流程回归失败：' + (error?.stack ?? error));
  process.exitCode = 1;
} finally {
  await stopApp(app, { force: true }).catch(() => {});
  cleanup();
}

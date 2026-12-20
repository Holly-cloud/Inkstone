// 自由写作全流程回归：开书选自由写作 → 写作准备 / 编辑作品补主线 → 正文初稿与形态提示 → 微调通过 → 续写 → 手动微调 → 切换作品 → 导出 → 重启。
// 隔离 profile + 主进程桩模型，不读 .env、真实密钥或默认数据目录，不调用真实模型。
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
      ipcMain.handle('model:generate', (_event, _id, task) => {
        if (task !== 'draft') return { ok: false, error: '自由写作 E2E 只接受草稿任务。' };
        globalThis.__draftCalls = (globalThis.__draftCalls ?? 0) + 1;
        return { ok: true, value: globalThis.__draftCalls === 1
          ? '她不是害怕，而是担心。\n\n林岚把信折好，塞进口袋'
          : '雨停以后，她沿着栈桥往回走。' };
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
  assert.match(guideText, /点顶部「正文」/u, '自由写作向导应指向当前实际入口');
  assert.doesNotMatch(guideText, /「大纲」/u, '向导不再指向已移出顶部导航的旧入口');
  await closeAssistant(page);
  assert.match(await page.locator('.page-rail').innerText(), /缺内容简介、主线、写作指导/u);
  await page.getByRole('button', { name: '编辑作品', exact: true }).click();
  await page.getByRole('heading', { name: '编辑作品' }).waitFor();
  assert.equal(await page.locator('#dialog [name="premise"]').count(), 1, '自由作品也能补填主线与结局');
  await page.fill('#dialog [name="intro"]', '一个关于旧案与亲情的悬疑故事。');
  await page.fill('#dialog [name="premise"]', '她回到雾港查清旧案，最终与父亲和解。');
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
  await until('主线与结局已保存', (book) => book.premise === '她回到雾港查清旧案，最终与父亲和解。', { read: () => bookOf('自由写作验收书') });
  assert.doesNotMatch(await page.locator('.page-rail').innerText(), /故事主线与结局/u, '补齐后不再永久标缺主线');

  await page.locator('.nav [data-value="write"]').click();
  await page.locator('[data-action="add-chapter"]').first().click();
  await page.getByRole('heading', { name: '新建章节' }).waitFor();
  await page.fill('[name="title"]', '第一章 来信');
  await page.fill('[name="beat"]', '林岚收到父亲的信。');
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#chapter-heading')?.textContent.includes('来信'));
  await page.fill('#draft-brief', '先铺悬念');

  await page.locator('[data-action="continue"]').click();
  await page.waitForSelector('.candidate-preview');
  const proseText = await page.locator('.prose-check').innerText();
  assert.match(proseText, /必须改/u);
  assert.match(proseText, /需说明/u);
  const approve = page.locator('[data-action="approve-chapter"]');
  assert.equal(await approve.isDisabled(), true, '形态硬项与需说明未处理时通过按钮禁用');
  assert.match(await page.locator('.workflow-card').innerText(), /形态提示还有未处理项/u);

  await page.locator('[data-action="tweak-draft"]').click();
  await page.getByRole('heading', { name: '微调待审稿' }).waitFor();
  await page.fill('[name="candidate"]', (await page.locator('[name="candidate"]').inputValue()) + '。');
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
  assert.match(await page.locator('.prose-check').innerText(), /已人工微调，仅作参考/u);
  assert.equal(await approve.isDisabled(), false, '人工微调后可采纳');
  await approve.click();
  await page.waitForFunction(() => !document.querySelector('.candidate-preview'));
  await page.waitForFunction(() => document.querySelector('.chapter-state')?.textContent.includes('已完成'));
  await until('初稿已写入', (book) => book.chapters[0].body.includes('林岚把信折好，塞进口袋。'), { read: () => bookOf('自由写作验收书') });

  await page.locator('[data-action="continue"]').click();
  await page.waitForSelector('.candidate-preview');
  await page.locator('[data-action="approve-chapter"]').click();
  await page.waitForFunction(() => !document.querySelector('.candidate-preview'));
  await until('续写追加而非替换', (book) => book.chapters[0].body.includes('林岚把信折好，塞进口袋。') && book.chapters[0].body.endsWith('雨停以后，她沿着栈桥往回走。'), { read: () => bookOf('自由写作验收书') });

  await page.locator('[data-action="manual-edit"]').click();
  assert.equal(await page.locator('#manuscript').evaluate((element) => element.readOnly), false);
  const body = await page.locator('#manuscript').inputValue();
  await page.locator('#manuscript').fill(body + '\n\n补一句。');
  await until('手动微调已保存', (book) => book.chapters[0].body.endsWith('补一句。'), { read: () => bookOf('自由写作验收书') });
  await page.locator('[data-action="approve-chapter"]').click();
  await page.waitForFunction(() => document.querySelector('.chapter-state')?.textContent.includes('已完成'));

  await page.locator('.topbar .brand').click();
  await page.waitForSelector('.home');
  await createFreeBook(page, '第二部自由书', '都市');
  await closeAssistant(page);
  await page.locator('.nav [data-value="write"]').click();
  assert.ok(await page.locator('[data-action="add-chapter"]').count() > 0);
  await page.locator('.project-switch').click();
  await page.locator('#dialog[open] .switch-list').waitFor();
  await page.locator('#dialog[open] .switch-list .button', { hasText: '自由写作验收书' }).click();
  await page.waitForFunction(() => document.querySelector('.project-switch')?.textContent.includes('自由写作验收书'));
  await page.locator('.nav [data-value="write"]').click();
  await page.waitForFunction(() => document.querySelector('#manuscript')?.value.endsWith('补一句。'));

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
  await page.locator('.nav [data-value="write"]').click();
  await page.waitForFunction(() => document.querySelector('#manuscript')?.value.endsWith('补一句。'));
  assert.deepEqual(consoleErrors, [], '运行期间不应有控制台报错');
  console.log('✓ 自由写作全流程回归通过');
} catch (error) {
  console.error('✗ 自由写作全流程回归失败：' + (error?.message ?? error));
  process.exitCode = 1;
} finally {
  await stopApp(app, { force: true }).catch(() => {});
  cleanup();
}

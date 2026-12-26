// 大文本分块 AI 切分 UI 验收：>130 KiB 原文按行分块、超长单行分片、合并全文校验后写入正文；不联网、用桩模型。
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { cleanEnv, launchDesktop, readSnapshot, stopApp, until } from './helpers/desktop-session.mjs';
import { repoRoot } from './helpers/desktop-session.mjs';

const root = repoRoot;

test('超过 130 KiB 的已有正文分块识别章节，超长单行不制造章节边界', { timeout: 180000 }, async () => {
  const temp = trialTemp(root, 'material-chunk-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    const errors = [];
    launched = await launchDesktop({
      root, profile, mode: 'transport', env: cleanEnv(), timeout: 90000,
      blockFetch: '分块切分验收禁止联网', consoleErrors: errors,
      beforePage: (app) => app.evaluate(() => {
        const transports = globalThis[Symbol.for('inkstone.testTransports')];
        const original = transports.materialTransport;
        globalThis.__splitChunkCalls = 0;
        transports.materialTransport = async (endpoint, options) => {
          try {
            const body = JSON.parse(options.body);
            const input = JSON.parse(body.messages.at(-1).content);
            if (input?.protocol === 2) globalThis.__splitChunkCalls += 1;
          } catch { /* 非 JSON 请求交回原实现处理 */ }
          return original(endpoint, options);
        };
      }),
    });
    const { app, page } = launched;
    await page.locator('.home').waitFor();
    await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    page.setDefaultTimeout(30000);

    const longLine = '潮声'.repeat(30000); // 60,000 字 ≈ 180 KB，单行超过分块上限
    const raw = ['旧稿前言', '', '第 1 章 长夜', longLine, '', '第 2 章 终局', '终局段落。'].join('\n');
    assert.ok(Buffer.byteLength(raw, 'utf8') > 130 * 1024);

    await page.locator('.home [data-action="new-project"]').first().click();
    await page.locator('#dialog[open]').waitFor();
    await page.locator('[name="modeFamily"][value="free"]').check();
    await page.locator('[name="materialEnabled"]').check();
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="material"]').waitFor();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    await page.locator('[data-mi-intake="file"]').click();
    await page.locator('#create-file-input').setInputFiles({ name: '长夜.txt', mimeType: 'text/plain', buffer: Buffer.from(raw, 'utf8') });
    await page.locator('.mi-file-card').filter({ hasText: '长夜.txt' }).waitFor();
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();

    const chunkCalls = await app.evaluate(() => globalThis.__splitChunkCalls);
    assert.ok(chunkCalls >= 2, '超过 130 KiB 必须分块请求模型，实际 ' + chunkCalls + ' 块');
    assert.equal(await page.locator('[data-mi-seg]').count(), 2, '超长单行分片不制造新章，仍为 2 章');
    assert.match(await page.locator('.mi-overview').innerText(), /识别到 2 章/u);
    assert.match(await page.locator('[data-mi-seg="seg-1"]').innerText(), /第 1 章 长夜/u);
    assert.match(await page.locator('[data-mi-seg="seg-2"]').innerText(), /第 2 章 终局/u);
    await page.screenshot({ path: path.join(root, 'tests', 'artifacts', 'supplement-upload-impl', 'material-chunk-1424.png'), animations: 'disabled' });

    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '长文分块书');
    await page.fill('[name="genre"]', '悬疑');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    const saved = await until('长文分块书写入', (db) => {
      const book = db.projects.find((row) => row.title === '长文分块书');
      return Boolean(book && book.chapters.length === 3);
    }, { read: () => readSnapshot(profile) });
    const book = saved.projects.find((row) => row.title === '长文分块书');
    assert.equal(book.chapters[0].title, '第 1 章 长夜');
    assert.equal(book.chapters[0].body.length, longLine.length, '超长单行全文合并，不截断');
    assert.equal(book.chapters[0].body, longLine);
    assert.equal(book.chapters[1].title, '第 2 章 终局');
    assert.match(book.chapters[1].body, /终局段落。/u);
    assert.equal(book.material.preface?.mode, 'exclude', '前言默认不并入正文');
    assert.deepEqual(errors, []);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});

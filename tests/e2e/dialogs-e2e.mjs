import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { seed } from '../../src/project/example-project.js';
import { queueDraft, stageDraft } from '../../src/manuscript/draft-workflow.js';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const evidence = join(root, '.tmp', 'dialogs');
const { dir, cleanup } = trialTemp(root, 'dialogs-e2e-');
const profile = join(dir, 'Inkstone');
const book = formalProject({ title: '雾港长篇', genre: '悬疑', premise: '选择的代价' }, 'formal60');
const p = book.production;
p.pendingPlan = { id: 'dialog-candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(book) };
for (let batch; (batch = nextFormalBatch(book));) {
  const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
  p.usedCalls++;
  p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
}
p.pendingPlan.status = 'review';
const draftBook = structuredClone(seed.projects[0]);
draftBook.id = 'dialog-draft-book';
draftBook.title = '海风待审稿';
const chapter = draftBook.chapters[0];
queueDraft(draftBook, chapter, stageDraft(draftBook, chapter, '石阶上有一道还没干的水痕。'));
seedDesktopFixture(profile, [book, draftBook]);
mkdirSync(evidence, { recursive: true });
let app, page;
const server = createServer();
const dialog = () => page.locator('#dialog[open]');
const action = (name, scope = page) => scope.locator('[data-action="' + name + '"]').first();
const footer = () => dialog().locator('.dialog-actions');

async function proof(file, title, kind, focus, danger = false) {
  await dialog().getByRole('heading', { name: title, exact: true }).waitFor();
  assert.equal(await dialog().getAttribute('data-dialog-kind'), kind);
  assert.match(await dialog().innerText(), new RegExp(title));
  assert.doesNotMatch(await dialog().innerText(), /作品编号|章节编号|计划 vd|正文 vd|[da-f]{8}-[da-f]{4}-/iu);
  assert.ok(await dialog().locator('.dialog-summary li').count() <= 3);
  assert.equal(await dialog().locator('details[open]').count(), 0);
  if (kind === 'result') assert.deepEqual(await footer().getByRole('button').allTextContents(), [title === '未能迁移作品' ? '重试' : '关闭']);
  else assert.deepEqual(await footer().getByRole('button').allTextContents(), ['取消', title]);
  assert.equal(await dialog().evaluate((node, selector) => node.querySelector(selector) === document.activeElement, focus), true);
  const visual = await dialog().evaluate(node => ({ width: node.offsetWidth, bg: getComputedStyle(node).backgroundColor, ink: getComputedStyle(node.querySelector('h2')).color, button: getComputedStyle(node.querySelector('.dialog-actions .primary')).backgroundColor }));
  assert.deepEqual(visual, { width: 544, bg: 'rgb(255, 255, 255)', ink: danger ? 'rgb(180, 50, 42)' : 'rgb(31, 27, 24)', button: danger ? 'rgb(180, 50, 42)' : 'rgb(31, 27, 24)' });
  await page.screenshot({ path: join(evidence, file + '.png'), animations: 'disabled' });
}
async function escapeDialog() {
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'hidden' });
}
async function migration(port) {
  await action('switcher').click();
  await action('import', dialog()).click();
  await action('migrate', dialog()).click();
  await dialog().locator('[name="port"]').fill(String(port));
  await footer().getByRole('button', { name: '在浏览器中打开' }).click();
}

test('桌面确认、表单、结果弹窗：七个真实入口及键盘、滚动检查', { timeout: 60000 }, async () => {
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/iu.test(key)));
    app = await electron.launch({ executablePath: (await import('electron')).default, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
    await app.evaluate(({ shell }) => {
      globalThis.fetch = () => { throw new Error('弹窗专项禁止外网'); };
      shell.openExternal = async () => {};
    });
    page = await app.firstWindow();
    page.setDefaultTimeout(7000);
    await page.locator('.home-grid li').filter({ hasText: '雾港长篇' }).getByRole('button', { name: '删除作品', exact: true }).click();
    await proof('03-delete', '删除作品', 'danger', '.dialog-actions button', true);
    await escapeDialog();

    await openHomeProject(page, book.title);
    await page.locator('.page-rail-item[data-value="results"]').click();
    await action('production-release').click();
    await proof('02-release', '发布并放行', 'confirm', '.dialog-actions button');
    await footer().getByRole('button', { name: '发布并放行' }).click();
    await page.getByRole('button', { name: '前往正文' }).click();
    await action('production-single').click();
    await proof('01-generate', '生成本章', 'confirm', '.dialog-actions button');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await dialog().locator('summary').evaluate(node => document.activeElement === node && getComputedStyle(node).outlineStyle !== 'none'), true);
    await page.keyboard.press('Enter');
    assert.match(await dialog().innerText(), /作品：.*计划 v1/su);
    await escapeDialog();

    await action('production-all').click();
    await dialog().locator('summary').click();
    const before = await footer().boundingBox();
    const body = dialog().locator('.dialog-body');
    assert.ok(await body.evaluate(node => { node.scrollTop = node.scrollHeight; return node.scrollTop; }) > 0);
    assert.deepEqual(await footer().boundingBox(), before);
    await escapeDialog();

    await page.getByRole('button', { name: '返回首页' }).click();
    await openHomeProject(page, draftBook.title);
    await page.locator('.nav [data-value=write]').click();
    await action('return-draft').click();
    await proof('04-rewrite', '退回 AI 重写', 'form', '[name="brief"]');
    await escapeDialog();
    await action('model-settings').click();
    await dialog().getByRole('button', { name: '清除整个数据', exact: true }).click();
    await proof('05-clear-data', '清除整个数据', 'danger-form', '[name="clear-confirmation"]', true);
    assert.ok(await footer().getByRole('button', { name: '清除整个数据' }).isDisabled());
    await escapeDialog();

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await migration(port);
    await proof('06-failure', '未能迁移作品', 'result', '.dialog-actions button');
    await escapeDialog();
    await new Promise((done, fail) => server.close(error => error ? fail(error) : done()));
    await migration(port);
    await proof('07-waiting', '等待浏览器确认', 'result', '.dialog-actions button');
    await escapeDialog();
    // Esc 沿原 IPC 取消迁移；同一地址随即可以再次进入等待态。
    await migration(port);
    await dialog().getByRole('heading', { name: '等待浏览器确认', exact: true }).waitFor();
    await footer().getByRole('button', { name: '关闭' }).click();
  } finally {
    if (server.listening) server.close();
    try { await app?.close(); } finally { cleanup(); }
  }
});

// 桌面冒烟：用试用入口的双重隔离（工作区内假 profile + 试用标记）启动纸间，检查渲染、隐藏入口、审阅视图、导入导出往返与重启持久化。
// 不读写真实数据目录，不调用真实模型（隔离目录里没有密钥，模型状态是演示模式）。
import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import fs, { mkdirSync } from 'node:fs';
import path, { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { MARKER_FILE } from '../../src/desktop/trial/paths.mjs';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, applyPreparation } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { launchDesktop, stopApp } from './helpers/desktop-session.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// 双重隔离：兜底目录与隔离目录都建在工作区里，并带试用标记；启动前保护会把应用数据切到 PROFILE。
const { dir: BASE, cleanup } = trialTemp(ROOT, 'trial-smoke-');
const WORK = path.join(BASE, 'files');
fs.mkdirSync(WORK);
const PROFILE = path.join(BASE, 'profile');
const FALLBACK = path.join(BASE, 'fallback');
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');

fs.mkdirSync(ARTIFACTS, { recursive: true });

const results = [];
const consoleErrors = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail == null ? '' : String(detail) });
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (!ok && detail != null ? ' — ' + detail : ''));
}

async function launch() {
  const { app, page } = await launchDesktop({
    root: ROOT,
    profile: PROFILE,
    mode: 'trial',
    fallback: FALLBACK,
    timeout: 90000,
    consoleErrors,
  });
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, '雾港来信');
  // 点导航后等正文视图真的挂上，别让重渲染插进 mousedown/mouseup 之间把点击吞掉。
  await page.locator('.nav [data-value="workbench"]').click();
  await page.locator('#chapter-heading').waitFor();
  check('隔离生效：数据库与标记在隔离目录里，兜底目录里没有数据库', fs.existsSync(path.join(PROFILE, 'writing.sqlite')) && fs.existsSync(path.join(PROFILE, MARKER_FILE)) && !fs.existsSync(path.join(FALLBACK, 'writing.sqlite')));
  return { app, page };
}

// 合并自 dialogs-e2e：七个真实弹窗入口、确认/表单/结果、键盘与滚动检查。
async function runDialogs() {
  const evidence = join(ROOT, '.tmp', 'dialogs');
  const { dir, cleanup } = trialTemp(ROOT, 'dialogs-e2e-');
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
  applyPreparation(book);
  seedDesktopFixture(profile, [book]);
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
    check('弹窗：' + title + '（' + file + '）', true);
  }
  async function escapeDialog() {
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'hidden' });
  }
  async function openUpstream() {
    if ((await page.locator('.wb').getAttribute('data-wb-mode')) !== 'prep') {
      await page.locator('[data-action="wb-prep-open"]').click();
      await page.waitForFunction(() => document.querySelector('.wb')?.dataset.wbMode === 'prep');
    }
    const summary = page.locator('.wb-upstream > summary').first();
    if (!(await page.locator('.wb-upstream[open]').count())) await summary.click();
  }
  async function migration(port) {
    await action('switcher').click();
    await action('import', dialog()).click();
    await action('migrate', dialog()).click();
    await dialog().locator('[name="port"]').fill(String(port));
    await footer().getByRole('button', { name: '在浏览器中打开' }).click();
  }

  try {
      try {
        const launched = await launchDesktop({
          root: ROOT,
          profile,
          mode: 'transport',
          blockFetch: '弹窗专项禁止外网',
          consoleErrors,
        });
        app = launched.app;
        page = launched.page;
        assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
        await app.evaluate(({ shell }) => { shell.openExternal = async () => {}; });
        page.setDefaultTimeout(7000);
        await page.locator('.home-grid li').filter({ hasText: '雾港长篇' }).getByRole('button', { name: '删除作品', exact: true }).click();
        await proof('03-delete', '删除作品', 'danger', '.dialog-actions button', true);
        await escapeDialog();
        check('弹窗：删除确认可用 Esc 关闭', true);

        await openHomeProject(page, book.title);
        await openUpstream();
        await page.locator('[data-action="wb-secondary"][data-value="results"]').click();
        await page.locator('#formal-results-card').waitFor();
        await page.getByRole('button', { name: '去写正文' }).click();
        await action('wb-generate-chapter').click();
        assert.equal(await page.locator('#dialog[open]').count(), 0, '生成本章不再弹确认框');
        // 自动校验通过后直接写入正文并自动提取，不再停在待审稿、也没有收口入口。
        await page.waitForFunction(() => document.querySelector('.chapter-state')?.textContent.includes('已完成'), null, { timeout: 30000 });
        await page.waitForFunction(() => !document.querySelector('.task-trigger .task-count'), null, { timeout: 30000 });
        await action('wb-console-toggle').click();
        await action('production-body').waitFor({ timeout: 20000 });
        await page.getByRole('complementary', { name: '写作控制台' }).getByText('已完成', { exact: true }).first().waitFor();
        check('正文生成自动应用并标为已完成，无待审稿与收口入口', (await page.locator('.candidate-preview, [data-action="production-close"], [data-action="approve-chapter"], [data-action="return-draft"]').count()) === 0);
        await action('production-body').click();
        await proof('02-body', '编辑正文', 'form', '[name="text"]');
        await page.keyboard.press('Shift+Tab');
        assert.equal(await dialog().locator('summary').evaluate(node => document.activeElement === node && getComputedStyle(node).outlineStyle !== 'none'), true);
        await page.keyboard.press('Enter');
        assert.match(await dialog().innerText(), /作品：.*计划 v\d/su);
        await escapeDialog();
        check('弹窗：摘要可用键盘聚焦', true);

        // 较长的筹备表单弹窗：内容区可滚动且底部操作区固定。
        await openUpstream();
        await page.locator('[data-action="wb-secondary"][data-value="results"]').click();
        await page.locator('.prep-tab[data-value="story"]').click();
        await page.locator('#formal-results-card [data-action="prep-edit"]').first().click();
        await dialog().getByRole('heading', { name: '编辑故事主线', exact: true }).waitFor();
        const before = await footer().boundingBox();
        const formBody = dialog().locator('.dialog-body');
        const scrolled = await formBody.evaluate(node => { node.scrollTop = node.scrollHeight; return node.scrollTop; });
        assert.ok(scrolled > 0, '长表单弹窗内容可滚动');
        assert.deepEqual(await footer().boundingBox(), before);
        await escapeDialog();
        check('弹窗：表单滚动时底部操作区固定', true);
        await page.keyboard.press('Escape');
        await page.locator('.wb-secondary-drawer').waitFor({ state: 'detached' });

        await action('model-settings').click();
        await dialog().locator('[data-action="toggle-data-manage"]').click();
        await dialog().getByRole('button', { name: '清除全部数据', exact: true }).click();
        const clearConfirm = dialog().getByRole('alertdialog');
        await clearConfirm.getByRole('heading', { name: '清除全部数据', exact: true }).waitFor();
        assert.equal(await dialog().getAttribute('data-advanced'), '1');
        assert.ok(await clearConfirm.getByRole('button', { name: '清除并重启', exact: true }).isDisabled());
        assert.equal(await dialog().evaluate(node => node.querySelector('#clear-confirm-input') === document.activeElement), true);
        assert.match(await clearConfirm.innerText(), /清除后无法撤销/u);
        await page.screenshot({ path: join(evidence, '05-clear-data.png'), animations: 'disabled' });
        check('弹窗：清除全部数据（05-clear-data）', true);
        await page.keyboard.press('Escape');
        await clearConfirm.waitFor({ state: 'hidden' });
        assert.equal(await dialog().isVisible(), true, 'Esc 先关闭危险确认层，保留高级设置');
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
        check('弹窗：Esc 取消迁移后可再次进入等待态', true);
        await footer().getByRole('button', { name: '关闭' }).click();
      } finally {
        if (server.listening) server.close();
        try { await stopApp(app); } finally { cleanup(); }
      }
  } catch (error) {
    console.log('  [dialogs] ' + String(error?.message ?? error).split('\n').slice(0, 6).join(' | '));
    check('弹窗场景执行完成', false, String(error?.message ?? error).split('\n')[0]);
  }
}

seedDesktopFixture(PROFILE);
let first = await launch();
let page = first.page;

try {
  check('启动后看到顶栏与章节目录', (await page.locator('.chapter-nav .chapter-tab').count()) === 4);
  check('写作台默认显示全局悬浮球', (await page.locator('.assistant-ball').count()) === 1);
  check('载入的是合成工作区（隔离目录里没有用户数据）', (await readBody(page)).includes('雾是从海上来的'));
  check('顶栏：首页换图标且作品选择组件在品牌旁，设置用齿轮图标', await page.evaluate(() => {
    const brand = document.querySelector('.topbar .brand-slot .brand');
    const switcher = document.querySelector('.topbar .brand-slot .project-switch');
    const actions = document.querySelector('.topbar .top-actions');
    const settings = actions?.querySelector('[data-action="model-settings"]');
    const homeIcon = brand?.querySelector('.brand-home-icon svg');
    const gear = settings?.querySelector('svg circle');
    return Boolean(brand && switcher && settings && homeIcon && gear) && settings.getAttribute('aria-label') === '设置' && settings.getAttribute('title') === '设置' && !brand.textContent.includes('首页') && actions.querySelector('.project-switch') === null && brand.getAttribute('aria-label') === '返回首页';
  }));
  check('章节目录含标题、章节数、搜索与列表', await page.evaluate(() => {
    const dir = document.querySelector('.wb-axis.chapter-directory');
    return Boolean(dir && dir.querySelector('.wb-axis-count')?.textContent.includes('共 ') && dir.querySelector('#directory-search') && dir.querySelector('.chapter-nav') && dir.querySelector('h2')?.textContent.includes('章节目录'));
  }));
  check('正文页无专注模式按钮与内联 AI 助手入口', (await page.locator('[data-action="focus"], .focus-mode, .ai-control .ai-button, .ai-control [data-value="assistant"], .assistant-region').count()) === 0);
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const launcher = page.locator('.assistant-ball');
    const panel = page.locator('.assistant-floating');
    const measure = () => page.evaluate(() => {
      const bounds = (element) => element?.getBoundingClientRect().toJSON() ?? null;
      const columns = ['.wb-prep', '.wb-axis', '.wb-body-stage .editor-pane'].map((selector) => bounds(document.querySelector(selector)));
      const assistant = bounds(document.querySelector('.assistant-floating'));
      const overflow = ['.main-scroll', '.chapter-nav', '.paper-workspace', '.ai-control', '.assistant-scroll'].map((selector) => document.querySelector(selector)).filter(Boolean).map((element) => element.scrollWidth - element.clientWidth);
      const paddingRight = getComputedStyle(document.querySelector('.main-scroll')).paddingRight;
      const assistantPosition = document.querySelector('.assistant-floating') ? getComputedStyle(document.querySelector('.assistant-floating')).position : null;
      return { columns, assistant, overflow, paddingRight, assistantPosition };
    });
    const before = await measure();
    const visible = await launcher.isVisible();
    const titleHint = (await launcher.getAttribute('title')) === '打开 AI 助手' && (await launcher.getAttribute('aria-label')) === 'AI 助手';
    let focusVisible = true;
    if (width === 1440) await launcher.click();
    else {
      await launcher.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      focusVisible = await launcher.evaluate((button) => button.matches(':focus-visible') && getComputedStyle(button).outlineStyle === 'solid');
      await page.keyboard.press('Enter');
    }
    await panel.waitFor();
    const opened = await panel.isVisible() && (await page.locator('.assistant-ball').count()) === 0 && await panel.locator('#assistant-input').evaluate((input) => input === document.activeElement);
    const box = await panel.boundingBox();
    const fits = Math.abs(box.width - 376) <= 1 && Math.abs(box.height - 500) <= 1;
    const during = await measure();
    await page.screenshot({ path: path.join(ROOT, '.tmp', 'preview', 'assistant-' + width + '.png'), scale: 'css' });
    if (width === 1440) await panel.getByRole('button', { name: '关闭面板' }).click();
    else await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    await launcher.waitFor();
    const after = await measure();
    const restored = !(await panel.isVisible()) && await launcher.evaluate((element) => element === document.activeElement);
    const sameColumns = JSON.stringify(during.columns) === JSON.stringify(before.columns) && JSON.stringify(after.columns) === JSON.stringify(before.columns) && before.columns[0] && before.columns[1] && before.columns[2];
    check('悬浮球打开 376×500 浮窗覆盖在内容上、不改写作台布局、关闭回到悬浮球（' + width + 'px）', visible && titleHint && focusVisible && opened && fits && restored && during.assistantPosition === 'fixed' && during.paddingRight === '0px' && sameColumns && [before, during, after].every(({ overflow }) => overflow.every((extra) => extra <= 1)), JSON.stringify(during));
    console.log('  布局实测 ' + width + 'px：' + JSON.stringify(during));
  }
  check('专项模型工具入口已隐藏', (await page.locator('.specialist-tools').count()) === 0);
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-01-writing.png') });

  await page.click('[data-action="review-toggle"]');
  await page.waitForSelector('.review-paragraphs .review-para');
  check('进入审阅后正文按段落显示', (await page.locator('.review-paragraphs .review-para').count()) === 8);
  check('批注面板默认收起', (await page.locator('#tool-dock').count()) === 0);
  check('未选中段落时没有操作条', (await page.locator('.review-bar').count()) === 0);
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-02-review.png') });

  await page.click('.review-para >> nth=1', { modifiers: ['Shift'] });
  await page.waitForSelector('.review-bar');
  check('Shift 点选段落后出现操作条（普通点击仍就地编辑）', (await page.locator('.review-bar').count()) === 1);
  // 新建批注走正文划词：拖选一段文字，松手弹出小窗，写一句回车。
  const lines = await page.evaluate(() => {
    const el = document.querySelectorAll('.review-text')[1];
    el.scrollIntoView({ block: 'center' });
    const node = el.firstChild;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(12, node.textContent.length));
    window.getSelection().removeAllRanges();
    return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
  });
  const head = lines[0];
  await page.mouse.move(head.x + 1, head.y + head.h / 2);
  await page.mouse.down();
  for (const line of lines) await page.mouse.move(line.x + line.w - 1, line.y + line.h / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForSelector('#review-composer');
  check('正文划词后弹出小窗、不弹对话框', (await page.locator('dialog[open]').count()) === 0 && (await page.locator('#review-composer').count()) === 1);
  await page.keyboard.type('这一段收尾太像 AI 写的');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('批注已保存'));
  await page.click('.review-count');
  await page.waitForSelector('.review-card');
  check('批注已创建', (await page.locator('.review-card').count()) === 1);
  check('面板接管 AI 控制区那一列', (await page.locator('.writing-stage.has-review-dock > #tool-dock[data-dock="review"]').count()) === 1 && (await page.evaluate(() => getComputedStyle(document.querySelector('.ai-control')).display === 'none')));
  check('段落左侧出现色条与计数', (await page.locator('.review-para >> nth=1 >> .review-mark').count()) === 1 && (await page.locator('.review-para >> nth=1 >> .review-count').count()) === 1);
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-03-annotation.png') });

  // 导入导出往返：把系统对话框换成固定路径（只在测试进程里生效）。
  const exported = path.join(WORK, 'export.json');
  const imported = path.join(WORK, 'import.json');
  await first.app.evaluate(({ dialog }, paths) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths.exported });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.imported] });
  }, { exported, imported });

  await page.click('.export-button');
  await page.waitForSelector('dialog[open] [data-action="download"][data-value="json"]');
  await page.click('dialog[open] [data-action="download"][data-value="json"]');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('导出已完成'));
  const backup = JSON.parse(fs.readFileSync(exported, 'utf8'));
  check('导出 JSON 含审阅数据', Array.isArray(backup.review?.annotations) && backup.review.annotations.length === 1 && Array.isArray(backup.chapters[0].paragraphs));
  backup.title = '雾港来信（导入副本）';
  fs.writeFileSync(imported, JSON.stringify(backup), 'utf8');

  await page.click('[data-action="switcher"]');
  await page.waitForSelector('dialog[open] [data-action="import"]');
  await page.click('dialog[open] [data-action="import"]');
  await page.waitForSelector('dialog[open] [data-action="import-file"]');
  await page.click('dialog[open] [data-action="import-file"]');
  await page.waitForSelector('dialog[open] button[type="submit"]');
  const previewText = await page.textContent('dialog[open]');
  check('导入前有预览，冲突保留副本', previewText.includes('新增 1 部') && previewText.includes('冲突保留副本 1 部'), previewText.slice(0, 120));
  await page.click('dialog[open] button[type="submit"]');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('已导入 1 部作品'));
  await page.click('[data-action="switcher"]');
  await page.waitForSelector('dialog[open] .switch-list');
  check('导入后有 2 部作品', (await page.locator('dialog[open] .switch-list .button').count()) === 2);
  check('导入的副本带着批注', (await page.textContent('dialog[open] .switch-list')).includes('雾港来信（导入副本）'));
  await page.click('dialog[open] [data-action="close-dialog"]');
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-04-imported.png') });
  await page.locator('.nav [data-value="workbench"]').click();
  await page.locator('#chapter-heading').waitFor();

  await page.setViewportSize({ width: 1440, height: 900 });
  const columns = () => page.locator('.wb-prep, .wb-axis, .wb-body-stage .editor-pane').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  const baseline = await columns();
  check('1440px 写作台准备 192 / 中轴 200 / 正文 994（正文最大）', baseline.length === 3 && Math.abs(baseline[0] - 192) < 1 && Math.abs(baseline[1] - 200) < 1 && Math.abs(baseline[2] - 994) < 1, JSON.stringify(baseline));
  console.log('  开发者模式切换前基准宽度：' + JSON.stringify(baseline));
  // 弹窗是覆盖式：打开/关闭不改三栏宽度、不动正文滚动位置，Esc 关闭后焦点回到触发按钮。
  await page.waitForTimeout(300); // 等窗口尺寸调整和正文高度重算落定
  const scrollPaper = () => page.evaluate(() => { const pane = document.querySelector('.paper-workspace'); if (pane) pane.scrollTop = 60; return pane ? pane.scrollTop : 0; });
  const paperTop = () => page.evaluate(() => document.querySelector('.paper-workspace')?.scrollTop ?? 0);
  await scrollPaper();
  await page.waitForTimeout(150);
  const scrollBefore = await paperTop();
  await page.locator('.project-switch').click();
  await page.waitForSelector('dialog[open] .switch-list');
  const openedColumns = await columns();
  const scrollDuring = await paperTop();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  const focused = await page.locator('.project-switch').evaluate((el) => el === document.activeElement);
  const closedColumns = await columns();
  check('弹窗覆盖式：打开不改三栏宽度与正文滚动位置，Esc 关闭后焦点回到触发按钮', scrollBefore > 0 && JSON.stringify(openedColumns) === JSON.stringify(baseline) && JSON.stringify(closedColumns) === JSON.stringify(baseline) && scrollDuring === scrollBefore && (await paperTop()) === scrollBefore && focused, `打开 ${JSON.stringify(openedColumns)} / 关闭 ${JSON.stringify(closedColumns)} / 滚动 ${scrollBefore}→${scrollDuring}→${await paperTop()} / 焦点 ${focused}`);
  await page.locator('.assistant-ball').click();
  await page.locator('.assistant-floating').waitFor();
  const columnsWithAssistant = await columns();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  check('默认开启：开关已勾选、状态栏有提示、诊断入口在 DOM', (await page.locator('#developer-mode').isChecked()) && (await page.locator('[data-action="model-traces"]').count()) === 1 && (await page.locator('.dock-bar [data-action="latest-trace"]').count()) === 1 && (await page.locator('.statusbar [data-action="dev-mode"]').count()) === 1 && JSON.stringify(await columns()) === JSON.stringify(columnsWithAssistant));
  await page.locator('[data-action="model-traces"]').click();
  await page.locator('.trace-list').waitFor();
  await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
  await page.locator('.trace-list').waitFor({ state: 'detached' });
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-dev-default-on.png') });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('#developer-mode').uncheck();
  await page.locator('[data-action="model-traces"]').waitFor({ state: 'detached' });
  check('关闭即时移除诊断 DOM、状态栏提示与保持三栏宽度', !(await page.locator('[data-action="latest-trace"], [data-action="developer-runtime"], [data-trace-warning], .trace-list, .statusbar [data-action="dev-mode"]').count()) && JSON.stringify(await columns()) === JSON.stringify(columnsWithAssistant));
  await page.locator('#dialog[open] .dialog-head [data-action="close-dialog"]').click();
  await stopApp(first.app);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  first = await launch();
  page = first.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  check('显式关闭后重启仍是关闭', !(await page.locator('#developer-mode').isChecked()) && !(await page.locator('[data-action="model-traces"], .statusbar [data-action="dev-mode"]').count()));
  await page.locator('#dialog[open] .dialog-head [data-action="close-dialog"]').click();
  await page.click('[data-action="switcher"]');
  await page.waitForSelector('dialog[open] .switch-list');
  check('重启后 2 部作品仍在', (await page.locator('dialog[open] .switch-list .button').count()) === 2);
  await page.click('dialog[open] [data-action="close-dialog"]');
  await page.click('[data-action="review-toggle"]');
  await page.waitForSelector('.review-paragraphs .review-para');
  check('重启后批注仍在', (await page.locator('.review-para >> nth=1 >> .review-mark').count()) === 1);
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-05-restart.png') });
} catch (error) {
  check('冒烟步骤执行完成', false, String(error && error.message ? error.message : error).split('\n')[0]);
  try {
    await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-fail.png') });
    fs.writeFileSync(path.join(ARTIFACTS, 'smoke-fail.html'), await page.content(), 'utf8');
  } catch {}
} finally {
  try { await stopApp(first.app); } finally {
    cleanup();
  }
}

try { await runDialogs(); } catch (error) {
  check('弹窗场景执行完成', false, String(error?.message ?? error).split('\n')[0]);
}

check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
const failed = results.filter((item) => !item.ok);
console.log('\n==== ' + (results.length - failed.length) + '/' + results.length + ' 通过 ====');
process.exit(failed.length ? 1 : 0);

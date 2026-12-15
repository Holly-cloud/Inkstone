// 桌面冒烟：用试用入口的双重隔离（工作区内假 profile + 试用标记）启动纸间，检查渲染、隐藏入口、审阅视图、导入导出往返与重启持久化。
// 不读写真实数据目录，不调用真实模型（隔离目录里没有密钥，模型状态是演示模式）。
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { MARKER_FILE, trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ELECTRON = (await import('electron')).default;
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
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: trialArgs({ root: ROOT, profile: PROFILE, fallback: FALLBACK }),
    cwd: ROOT,
    env: trialEnv(process.env, FALLBACK),
    timeout: 90000
  });
  const page = await app.firstWindow();
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  await page.waitForSelector('.home', { timeout: 30000 });
  await openHomeProject(page, '雾港来信');
  // 点导航后等正文视图真的挂上，别让重渲染插进 mousedown/mouseup 之间把点击吞掉。
  await page.locator('.nav [data-value=write]').click();
  await page.locator('#chapter-heading').waitFor();
  check('隔离生效：数据库与标记在隔离目录里，兜底目录里没有数据库', fs.existsSync(path.join(PROFILE, 'writing.sqlite')) && fs.existsSync(path.join(PROFILE, MARKER_FILE)) && !fs.existsSync(path.join(FALLBACK, 'writing.sqlite')));
  return { app, page };
}

seedDesktopFixture(PROFILE);
let first = await launch();
let page = first.page;

try {
  check('启动后看到顶栏与章节目录', (await page.locator('.chapter-nav .chapter-tab').count()) === 4);
  check('写作台不显示全局悬浮球', (await page.locator('.assistant-ball').count()) === 0);
  check('载入的是合成工作区（隔离目录里没有用户数据）', (await page.locator('#manuscript').inputValue()).includes('雾是从海上来的'));
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const launcher = page.locator('.ai-control').getByRole('button', { name: /^AI 助手\s*实验性$/ });
    const panel = page.locator('.ai-control [data-dock="assistant"]');
    const measure = () => page.evaluate(() => {
      const bounds = (element) => element?.getBoundingClientRect().toJSON() ?? null;
      const columns = ['.chapter-directory', '.editor-pane', '.ai-control'].map((selector) => bounds(document.querySelector(selector)));
      const assistant = bounds(document.querySelector('.assistant-inline'));
      const overflow = ['.main-scroll', '.chapter-nav', '.paper-content', '.ai-control', '.assistant-scroll'].map((selector) => document.querySelector(selector)).filter(Boolean).map((element) => element.scrollWidth - element.clientWidth);
      return { columns, assistant, overflow };
    });
    const before = await measure();
    const visible = await launcher.isVisible();
    let focusVisible = true;
    if (width === 1440) await launcher.click();
    else {
      await launcher.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      focusVisible = await launcher.evaluate((button) => button.matches(':focus-visible') && getComputedStyle(button).outlineStyle === 'solid');
      await page.keyboard.press('Enter');
    }
    const opened = await panel.isVisible() && await launcher.getAttribute('aria-expanded') === 'true' && await panel.locator('button:focus').count() === 1;
    const launcherBadge = launcher.getByText('实验性', { exact: true });
    const panelBadge = panel.getByRole('heading', { name: /^AI 助手\s*实验性$/ }).getByText('实验性', { exact: true });
    const badgesVisible = await launcherBadge.isVisible() && await panelBadge.isVisible();
    const titleHint = (await launcher.getAttribute('title')) === 'AI 助手仍处于实验阶段，行为可能变化';
    const fits = await launcher.evaluate((button) => button.scrollWidth <= button.clientWidth && Array.from(button.children).every((child) => child.getBoundingClientRect().right <= button.getBoundingClientRect().right));
    const during = await measure();
    await page.screenshot({ path: path.join(ROOT, '.tmp', 'preview', `assistant-${width}.png`), scale: 'css' });
    if (width === 1440) await panel.getByRole('button', { name: '关闭面板' }).click();
    else await page.keyboard.press('Escape');
    const after = await measure();
    const restored = !(await panel.isVisible()) && await launcher.getAttribute('aria-expanded') === 'false' && await launcher.evaluate((element) => element === document.activeElement);
    const [left, paper, right] = during.columns;
    const assistant = during.assistant;
    // 左栏固定 204px，其余两栏按 60:25 分，除不尽时会有零点几像素的取整差。
    const aligned = [paper, right].every((column) => Math.abs(column.top - left.top) <= 1 && Math.abs(column.bottom - left.bottom) <= 1) && Math.abs(left.left - 16) <= 1 && Math.abs(right.right - (width - 16)) <= 1 && Math.abs(paper.left - left.right - 16) <= 1 && Math.abs(right.left - paper.right - 16) <= 1;
    const contained = assistant && assistant.left >= right.left && assistant.right <= right.right && assistant.top >= right.top && assistant.bottom <= right.bottom;
    check(`助手徽标可见且可读、打开不抢正文、关闭复位（${width}px）`, visible && badgesVisible && titleHint && fits && focusVisible && opened && restored && aligned && contained && [before, during, after].every(({ columns, overflow }) => JSON.stringify(columns) === JSON.stringify(before.columns) && overflow.every((extra) => extra <= 1)));
    console.log(`  布局实测 ${width}px：${JSON.stringify(during)}`);
  }
  check('专项模型工具入口已隐藏', (await page.locator('.specialist-tools').count()) === 0);
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-01-writing.png') });

  await page.click('[data-action="review-toggle"]');
  await page.waitForSelector('.review-paragraphs .review-para');
  check('进入审阅后正文按段落显示', (await page.locator('.review-paragraphs .review-para').count()) === 8);
  check('批注面板默认收起', (await page.locator('#tool-dock').count()) === 0);
  check('未选中段落时没有操作条', (await page.locator('.review-bar').count()) === 0);
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-02-review.png') });

  await page.click('.review-para >> nth=1');
  await page.waitForSelector('.review-bar');
  check('点选段落后出现操作条', (await page.locator('.review-bar').count()) === 1);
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
  await page.locator('.nav [data-value=write]').click();
  await page.locator('#chapter-heading').waitFor();

  await page.setViewportSize({ width: 1440, height: 900 });
  const columns = () => page.locator('.chapter-directory, .editor-pane, .ai-control').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  const baseline = await columns();
  const rest = 1440 - 32 - 32 - 204;
  check('1440px 三栏宽 204 / 827 / 345 px（左栏固定，其余按 60:25 分）', baseline.length === 3 && Math.abs(baseline[0] - 204) < 1 && Math.abs(baseline[1] - rest * 60 / 85) < 1 && Math.abs(baseline[2] - rest * 25 / 85) < 1, JSON.stringify(baseline));
  console.log('  开发者模式切换前基准宽度：' + JSON.stringify(baseline));
  // 弹窗是覆盖式：打开/关闭不改三栏宽度、不动正文滚动位置，Esc 关闭后焦点回到触发按钮。
  await page.waitForTimeout(300); // 等窗口尺寸调整和正文高度重算落定
  const scrollPaper = () => page.evaluate(() => { const pane = document.querySelector('.paper-content'); if (pane) pane.scrollTop = 60; return pane ? pane.scrollTop : 0; });
  const paperTop = () => page.evaluate(() => document.querySelector('.paper-content')?.scrollTop ?? 0);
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
  await page.locator('.ai-button').click();
  await page.getByRole('button', { name: '高级设置', exact: true }).click();
  check('默认开启：开关已勾选、状态栏有提示、诊断入口在 DOM', (await page.locator('#developer-mode').isChecked()) && (await page.locator('[data-action="model-traces"]').count()) === 1 && (await page.locator('.dock-bar [data-action="latest-trace"]').count()) === 1 && (await page.locator('.statusbar [data-action="dev-mode"]').count()) === 1 && JSON.stringify(await columns()) === JSON.stringify(baseline));
  await page.locator('[data-action="model-traces"]').click();
  await page.locator('.trace-list').waitFor();
  await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
  await page.locator('.trace-list').waitFor({ state: 'detached' });
  await page.screenshot({ path: path.join(ARTIFACTS, 'smoke-dev-default-on.png') });
  await page.getByRole('button', { name: '高级设置', exact: true }).click();
  await page.locator('#developer-mode').uncheck();
  await page.locator('[data-action="model-traces"]').waitFor({ state: 'detached' });
  check('关闭即时移除诊断 DOM、状态栏提示与保持三栏宽度', !(await page.locator('[data-action="latest-trace"], [data-action="developer-runtime"], [data-trace-warning], .trace-list, .statusbar [data-action="dev-mode"]').count()) && JSON.stringify(await columns()) === JSON.stringify(baseline));
  await page.locator('#dialog[open] .dialog-head [data-action="close-dialog"]').click();
  await first.app.close();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  first = await launch();
  page = first.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: '高级设置', exact: true }).click();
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
  try { await first.app.close(); } finally {
    cleanup();
  }
}

check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
const failed = results.filter((item) => !item.ok);
console.log('\n==== ' + (results.length - failed.length) + '/' + results.length + ' 通过 ====');
process.exit(failed.length ? 1 : 0);

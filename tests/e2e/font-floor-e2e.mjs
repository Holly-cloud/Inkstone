// UI-FONT-001 验收：代表页面 1424 / 760 无横向溢出、无裁切、无小于 13px 的可见文字；截图输出到 tests/artifacts/font-13px-impl/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture, openHomeProject } from '../fixtures/desktop-work.mjs';
import { cleanEnv, launchDesktop, stopApp } from './helpers/desktop-session.mjs';
import { formationTestBook } from '../helpers/workbench-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = path.join(root, 'tests', 'artifacts', 'font-13px-impl');
fs.mkdirSync(shots, { recursive: true });
const { dir, cleanup } = trialTemp(root, 'font-floor-e2e-');
const profile = path.join(dir, 'profile');
const readingBook = formationTestBook({ formal: true }).book;
Object.assign(readingBook, {
  id: 'font-reading', title: '字号验收·新书设定',
  migration: {
    version: 1,
    source: { sourceId: 'src-font', fileName: '归潮.txt', sha256: 'font-sha', chapterCount: 3, charCount: 1200, copyState: 'kept' },
    profile: { version: 2, hash: 'prof-hash', confirmedAt: '2026-12-18T00:00:00.000Z', structure: { segments: [{ id: 's1', role: '开篇', function: '建立旧案', turn: '线索', sourceRange: [1, 3] }] }, rhythm: { chapters: [] }, payoffChains: [], roleSlots: [], knowledge: { gaps: [] } },
    analysis: { state: 'done', usedCalls: 4 },
    settingsSeed: {
      newGenre: '悬疑', idea: '旧信引出的旧案，主角在雾港追查父辈留下的缺页账本。',
      premise: '林晚回到雾港查清父亲失踪的真相，却发现每一条线索都被旧邮局提前改写。',
      worldDirection: '雾港的街道会随潮汐改道，知道旧路的人必须付出记忆作为代价。',
      protagonist: '夜班抄写员林晚，习惯把问题拆成小事逐条核对。',
      characters: '老周守着杂货铺与旧邮局之间的秘密；许灯是唯一敢在雾里带路的人。',
    },
    mapping: {
      version: 1, profileHash: 'prof-hash',
      draft: {
        conflict: '林晚必须查清父亲失踪的真相，同时保住唯一记得旧路的证人。',
        solutions: '她对照缺页账本与潮汐表，设局引出改写记录的人。',
        costs: '每核对一次旧路，她都会失去一段与父亲有关的记忆。',
        consequences: '旧邮局被迫公开账本，雾港的街道重新出现在地图上。',
        worldRules: ['雾起之后，只有记得旧路的人能走出改道的街巷。', '每次核对旧账本，都要交出一段私人记忆。'],
        characters: [{ name: '林晚', motivation: '找回父亲失踪的真相', obstacle: '记忆不断流失', arc: '从回避到主动追问' }],
        payoffDesign: [{ setup: '旧信上的湿邮戳', pressure: '退潮前必须找到缺页', payoff: '缺页账本公开', upgrade: '父亲的名字出现在末页' }],
        notes: '保持限知视角，不提前揭示幕后者身份。',
      },
    },
  },
});
seedDesktopFixture(profile, [readingBook]);

const shot = (page, name) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });

const inspect = (page) => page.evaluate(() => {
  const visible = (el) => {
    if (el.closest('.sr-only')) return false;
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };
  const label = (el) => (typeof el.className === 'string' && el.className.trim() ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : el.tagName.toLowerCase());
  const small = [], clipped = [];
  for (const el of document.querySelectorAll('body *')) {
    const own = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent.trim()).join('');
    if (!own || !visible(el)) continue;
    const style = getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    if (size < 12.9) small.push({ text: own.slice(0, 24), size, el: label(el) });
    const textOverflow = style.textOverflow === 'ellipsis';
    const clipsX = /^(hidden|clip)$/.test(style.overflowX) && !textOverflow && el.scrollWidth > el.clientWidth + 1;
    const clipsY = /^(hidden|clip)$/.test(style.overflowY) && !textOverflow && el.scrollHeight > el.clientHeight + 1 && style.whiteSpace !== 'nowrap';
    if (clipsX || clipsY) clipped.push({ text: own.slice(0, 24), el: label(el), axis: clipsX ? 'x' : 'y', scroll: [el.scrollWidth, el.scrollHeight], client: [el.clientWidth, el.clientHeight] });
  }
  const overflow = [];
  for (const selector of ['html', 'body', '#main', '.main', '.main-scroll', '.home', '.wb', '.topbar', '.bottom-bar', '.task-panel', '#dialog[open]']) {
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const style = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 1 && /^(auto|scroll|hidden|clip)$/.test(style.overflowX)) overflow.push({ selector, scroll: el.scrollWidth, client: el.clientWidth });
    }
  }
  const doc = document.documentElement;
  return { small: small.slice(0, 12), clipped: clipped.slice(0, 12), overflow, docOverflow: doc.scrollWidth - doc.clientWidth, width: innerWidth, height: innerHeight };
});

const assertClean = async (page, label) => {
  const result = await inspect(page);
  assert.ok(result.width >= 740, label + ' 宽度已生效：' + result.width);
  assert.ok(result.docOverflow <= 1, label + ' 文档无横向溢出：' + JSON.stringify(result));
  assert.deepEqual(result.overflow, [], label + ' 可见容器无横向溢出：' + JSON.stringify(result.overflow));
  assert.deepEqual(result.small, [], label + ' 无小于 13px 的可见文字：' + JSON.stringify(result.small));
  assert.deepEqual(result.clipped, [], label + ' 无文字裁切：' + JSON.stringify(result.clipped));
  return result;
};

const setWidth = async (page, width, height = 900) => {
  await page.setViewportSize({ width, height });
  await page.waitForFunction((w) => innerWidth === w, width);
  await page.waitForTimeout(220);
};

const { app, page } = await launchDesktop({ root, profile, mode: 'app', env: cleanEnv(), timeout: 60000 });
page.setDefaultTimeout(15000);
const report = {};
try {
  await page.locator('.home').waitFor({ timeout: 30000 });
  await page.waitForTimeout(200);
  for (const width of [1424, 760]) {
    await setWidth(page, width);
    report['home-' + width] = await assertClean(page, '首页 ' + width);
    await shot(page, 'home-' + width + '.png');
  }

  // 写作台（自由作品）：正文模式 + 任务面板
  await setWidth(page, 1424, 921);
  await openHomeProject(page, '雾港来信');
  await page.locator('.wb').waitFor();
  await page.waitForTimeout(350);
  for (const width of [1424, 760]) {
    await setWidth(page, width, width === 1424 ? 921 : 900);
    report['workbench-' + width] = await assertClean(page, '写作台 ' + width);
    await shot(page, 'workbench-' + width + '.png');
  }

  await setWidth(page, 1424, 921);
  await page.locator('.task-trigger').click();
  await page.locator('.task-panel').waitFor();
  for (const width of [1424, 760]) {
    await setWidth(page, width);
    report['task-panel-' + width] = await assertClean(page, '任务面板 ' + width);
    await shot(page, 'task-panel-' + width + '.png');
  }
  await page.locator('.task-panel [data-action="close-task-panel"]').click();
  await page.locator('.task-panel').waitFor({ state: 'detached' });

  // 新书设定阅读卡（迁书第三步检查页）
  await setWidth(page, 1424, 921);
  await page.locator('.topbar .brand').click();
  await page.locator('.home').waitFor();
  await openHomeProject(page, '字号验收·新书设定');
  await page.locator('#migration-card [data-migration-settings-view="read"]').waitFor();
  await page.waitForTimeout(250);
  for (const width of [1424, 760]) {
    await setWidth(page, width, width === 1424 ? 921 : 900);
    report['reading-card-' + width] = await assertClean(page, '新书设定阅读卡 ' + width);
    await shot(page, 'reading-card-' + width + '.png');
  }

  // 新建作品弹窗
  await setWidth(page, 1424, 921);
  await page.locator('.topbar .brand').click();
  await page.locator('.home').waitFor();
  await page.locator('.home [data-action="new-project"]').click();
  const dialog = page.locator('#dialog[open]');
  await dialog.waitFor();
  for (const width of [1424, 760]) {
    await setWidth(page, width);
    report['dialog-' + width] = await assertClean(page, '新建作品弹窗 ' + width);
    await shot(page, 'dialog-' + width + '.png');
  }
  await dialog.getByRole('button', { name: '取消' }).click();

  fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify(report, null, 2));
  console.log('✓ 字号下限 E2E 通过，截图输出到 ' + shots);
} finally {
  await stopApp(app);
  cleanup();
}

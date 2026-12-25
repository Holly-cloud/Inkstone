import fs from 'node:fs';
import path from 'node:path';
import { seed } from '../../src/project/example-project.js';
import { openStore } from '../../src/desktop/storage/store.mjs';

export const desktopFixtureId = 'desktop-e2e-novel';

export function seedDesktopFixture(profile, extraProjects = []) {
  fs.mkdirSync(profile);
  const store = openStore(path.join(profile, 'writing.sqlite'));
  try { store.putSnapshot(JSON.stringify({ ...seed, projects: [...seed.projects, ...extraProjects] }), 0); }
  finally { store.close(); }
}

export async function openHomeProject(page, title) {
  await page.locator('.home button.home-card[data-action="open-project"]').filter({ has: page.getByText(title, { exact: true }) }).click();
  await page.waitForSelector('.topbar');
}

// 写作台次级抽屉：从「上游筹备与生成过程」入口打开准备进度 / 生成结果 / 作品资料 / 旧书参考。
export async function ensureWorkbench(page) {
  if (!(await page.locator('.wb').count())) {
    const nav = page.locator('.nav [data-value="workbench"]');
    if (await nav.count()) await nav.click();
    else await page.getByRole('button', { name: '写作台', exact: true }).click();
  }
  await page.locator('.wb').waitFor();
}

export async function closeWorkbenchDrawer(page) {
  if (!(await page.locator('.wb-overlay').count())) return;
  await page.keyboard.press('Escape');
  await page.locator('.wb-overlay').first().waitFor({ state: 'detached' });
}

export async function openWorkbenchDrawer(page, key) {
  await ensureWorkbench(page);
  await closeWorkbenchDrawer(page);
  if ((await page.locator('.wb').getAttribute('data-wb-mode')) !== 'prep') {
    await page.locator('[data-action="wb-prep-open"]').click();
    await page.waitForFunction(() => document.querySelector('.wb')?.dataset.wbMode === 'prep');
  }
  const fold = page.locator('.wb-upstream');
  if (await fold.count() && !(await page.locator('.wb-upstream[open]').count())) await page.locator('.wb-upstream > summary').first().click();
  const button = page.locator('[data-action="wb-secondary"][data-value="' + key + '"]').first();
  await button.click();
  const drawer = page.locator('.wb-secondary-drawer');
  await drawer.waitFor();
  await page.waitForTimeout(30);
  return drawer;
}

// 从旧「写作准备」页迁移的测试常用入口：打开准备进度并等进度卡出现。
export async function openPrepCard(page) {
  await openWorkbenchDrawer(page, 'prep');
  const card = page.locator('#formal-preparation-card');
  await card.waitFor();
  return card;
}

// 导航到基础页面（大纲/资料/伏笔从次级抽屉里的入口进入）。
export async function openPage(page, key) {
  if (key === 'project' || key === 'write') key = 'workbench';
  const nav = page.locator('.nav [data-value="' + key + '"]');
  if (await nav.count()) { await nav.click(); return; }
  if (!(await page.locator('.wb').count())) await page.locator('.nav [data-value="workbench"]').click();
  let entry = page.locator('.wb-drawer [data-action="navigate"][data-value="' + key + '"]');
  if (!(await entry.count())) { await openWorkbenchDrawer(page, 'library'); entry = page.locator('.wb-drawer [data-action="navigate"][data-value="' + key + '"]'); }
  if (await entry.count()) { await entry.first().click(); return; }
  await page.keyboard.press('Escape');
}

export async function importDesktopFixture(app, page, work, prepare = () => {}) {
  const book = structuredClone(seed.projects[0]);
  book.id = desktopFixtureId;
  book.title = '桌面验收 · 潮汐档案';
  prepare(book);
  const file = path.join(work, 'synthetic-work.json');
  fs.writeFileSync(file, JSON.stringify(book), { encoding: 'utf8', flag: 'wx' });
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, file);
  await page.click('[data-action="switcher"]');
  await page.click('dialog[open] [data-action="import"]');
  await page.click('dialog[open] [data-action="import-file"]');
  await page.getByRole('button', { name: '导入为新作品', exact: true }).click();
  await page.waitForFunction((title) => document.querySelector('.project-switch')?.textContent.includes(title), book.title);
}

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

// 顶部只剩写作准备、正文、模型线路；大纲、资料、伏笔从写作准备的「故事资料」卡进入。
export async function openPage(page, key) {
  const nav = page.locator('.nav [data-value="' + key + '"]');
  if (await nav.count()) { await nav.click(); return; }
  if (!(await page.locator('.page-rail-item[data-action="prep-group"]').count())) await page.locator('.nav [data-value="project"]').click();
  const entry = page.locator('[data-action="navigate"][data-value="' + key + '"]');
  if (!(await entry.count())) await page.locator('.page-rail-item[data-value="library"]').click();
  await entry.first().click();
}

// 导入全新作品；使用熟悉的合成段落保留焦点句、伏笔等现有断言。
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

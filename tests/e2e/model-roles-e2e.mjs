// 岗位页验收：真实 Electron 里看岗位清单与默认线路、切一个岗位后落盘并在重启后仍在、悬停「i」看到实际职能。
// 用试用入口的双重隔离启动：不读写真实数据目录，不调用真实模型（离线试用没有密钥）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-model-roles-');
const profile = path.join(dir, 'profile');
const fallback = path.join(dir, 'fallback');
const artifacts = path.join(root, 'tests', 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });

const config = () => JSON.parse(fs.readFileSync(path.join(profile, 'app-config.json'), 'utf8'));
let app;
const launch = async () => {
  const instance = await electron.launch({ executablePath, cwd: root, args: trialArgs({ root, profile, fallback }), env: trialEnv(process.env, fallback) });
  const page = await instance.firstWindow();
  page.on('pageerror', (error) => { throw error; });
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="models"]').click();
  await page.locator('.role-row').first().waitFor();
  return { instance, page };
};
const rowOf = (page, role) => page.locator('.role-row').filter({ has: page.locator('[data-role-line="' + role + '"]') });

try {
  seedDesktopFixture(profile);
  let launched = await launch();
  app = launched.instance;
  let page = launched.page;

  const rows = page.locator('.role-row');
  assert.equal(await rows.count(), 9);
  assert.deepEqual(await page.locator('[data-role-line]').evaluateAll((nodes) => nodes.map((node) => [node.dataset.roleLine, node.value])), [
    ['plan', 'gpt'], ['extract', 'gpt'], ['idea', 'gemini'], ['draft', 'deepseek'], ['intro', 'deepseek'],
    ['review', 'deepseek'], ['revise', 'deepseek'], ['assistant', 'deepseek'], ['rules', 'deepseek'],
  ]);
  assert.equal(await page.locator('[data-role-line="draft"] option').count(), 3, '任一岗位都能挑任意一条线路');
  assert.equal(await page.locator('.role-info-pop:visible').count(), 0, '说明默认收起，不占版面');
  await page.screenshot({ path: path.join(artifacts, 'model-roles-01-list.png') });
  console.log('✓ 岗位清单：9 个岗位、默认线路与改造前一致，说明默认收起');

  await page.selectOption('[data-role-line="draft"]', 'gemini');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('已保存'));
  assert.deepEqual(config().roleLines, { draft: 'gemini' }, '选择写进既有配置文件');
  assert.equal(await page.locator('[data-role-line="draft"]').inputValue(), 'gemini');
  await page.screenshot({ path: path.join(artifacts, 'model-roles-02-switched.png') });
  console.log('✓ 切换：初稿与续写改成 Gemini，提示已保存，app-config.json 记下 draft=gemini');

  await rowOf(page, 'draft').locator('.role-info').hover();
  const pop = rowOf(page, 'draft').locator('.role-info-pop');
  await pop.waitFor();
  const text = await pop.innerText();
  assert.match(text, /400 到 900 字/, '说明写的是这条岗位在代码里真实的产出');
  assert.match(text, /待审区/, '说明写清做不好会怎样');
  await page.screenshot({ path: path.join(artifacts, 'model-roles-03-tooltip.png') });
  console.log('✓ 悬停 i：展开这个岗位实际干什么 → ' + text.slice(0, 28) + '…');

  await app.close();
  launched = await launch();
  app = launched.instance;
  page = launched.page;
  assert.equal(await page.locator('[data-role-line="draft"]').inputValue(), 'gemini', '重启后仍是作者选过的线路');
  assert.equal(await page.locator('[data-role-line="assistant"]').inputValue(), 'deepseek', '没改的岗位回到默认');
  assert.deepEqual(config().roleLines, { draft: 'gemini' });
  console.log('✓ 重启：作者选过的岗位照旧，其余岗位仍走默认');
  const lineCards = page.locator('.route-settings > div');
  assert.equal(await lineCards.count(), 3, '三条线路都在，只是不再绑死职能');
  assert.match(await lineCards.nth(1).innerText(), /Gemini · gemini-4-neon/);
  await page.setViewportSize({ width: 620, height: 900 });
  const overflow = await page.locator('.main-scroll').evaluate((element) => element.scrollWidth - element.clientWidth);
  assert.ok(overflow <= 1, '窄窗没有横向溢出：' + overflow);
  console.log('✓ 线路与窄窗：三条线路都在，620px 下岗位行不横向溢出');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

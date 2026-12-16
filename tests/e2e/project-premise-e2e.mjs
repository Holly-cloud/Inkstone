import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const artifacts = join(root, 'tests', 'artifacts');
const { dir, cleanup } = trialTemp(root, 'project-premise-e2e-');
const profile = join(dir, 'profile');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/iu.test(key)));
env.INKSTONE_UPDATE_BASE_URL = 'http://127.0.0.1:1';
let app;
try {
  // 与 npm run desktop 相同的项目入口，仅覆盖数据目录，不开启试用或测试传输。
  mkdirSync(profile);
  app = await electron.launch({ executablePath: (await import('electron')).default, args: ['.', '--user-data-dir=' + profile], env, cwd: root });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  const page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  await page.locator('.home [data-action="new-project"]').click();
  const dialog = page.getByRole('dialog', { name: '创建作品' });
  const mode = dialog.locator('fieldset.mode-options');
  assert.equal(await dialog.locator('select[name="mode"]').count(), 0, '建项方式不再使用下拉框');
  assert.equal(await mode.getByRole('radio', { name: '自由写作', exact: true }).isChecked(), true);
  assert.equal(await dialog.getByText('自由写作（章节自己加）').count(), 0);
  assert.equal(await mode.getByRole('radio').count(), 3);
  const genre = dialog.getByRole('textbox', { name: '题材' });
  await genre.focus();
  const genreOption = dialog.locator('[data-genre-option]');
  assert.ok(await genreOption.count() >= 5);
  await genre.fill('悬');
  assert.equal(await dialog.locator('[data-genre-option]:visible').count(), 1);
  await dialog.locator('[data-genre-option]:visible').click();
  assert.equal(await genre.inputValue(), '悬疑');

  const premise = dialog.getByRole('textbox', { name: '这是个什么故事？' });
  assert.equal(await premise.isVisible(), false);
  await mode.locator('label', { hasText: '计划写作 · 60 章' }).click();
  await premise.waitFor();
  assert.equal(await premise.inputValue(), '');
  const example = dialog.locator('#premise-example');
  assert.match(await example.innerText(), /林岚.*市长.*代价.*失去了父亲的信任/u);
  const candidates = dialog.locator('[data-premise-option]');
  assert.equal(await candidates.count(), 3);
  await candidates.first().click();
  assert.match(await premise.inputValue(), /^实习记者林岚为了查清洪灾真相/u);
  await premise.fill('');
  assert.equal(await dialog.locator('[name="formalConsent"]').count(), 0, '不再出现素材范围勾选项');
  mkdirSync(artifacts, { recursive: true });
  await page.screenshot({ path: join(artifacts, 'project-premise-planned.png'), animations: 'disabled' });

  await dialog.getByRole('textbox', { name: '书名' }).fill('潮门档案');
  await dialog.getByRole('textbox', { name: '题材' }).fill('悬疑');
  await dialog.getByRole('button', { name: '创建作品' }).click();
  const error = dialog.getByRole('alert');
  await error.waitFor();
  assert.equal(await error.innerText(), '请填写这是个什么故事？');
  const window = await app.browserWindow(page);
  await window.evaluate(win => { win.setSize(win.getMinimumSize()[0], 740); });
  await page.waitForFunction(() => innerWidth <= 490);
  assert.ok(await dialog.evaluate(node => [node, ...node.querySelectorAll('.dialog-body, .dialog-foot, [name="premise"], #premise-example')].every(el => el.scrollWidth <= el.clientWidth)));
  await example.scrollIntoViewIfNeeded();
  const layout = await example.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const body = el.closest('.dialog-body').getBoundingClientRect();
    return { top: rect.top - body.top, bottom: body.bottom - rect.bottom, width: innerWidth, height: innerHeight };
  });
  assert.ok(layout.top >= -1 && layout.bottom >= -1, JSON.stringify(layout));
  await page.screenshot({ path: join(artifacts, 'project-premise-required-narrow.png'), animations: 'disabled' });
  console.log('题材候选、建项方式按钮、无勾选项、主线新标题与候选及最小窗口宽度无横溢出：通过');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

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
  const dialog = page.getByRole('dialog', { name: '新建作品' });
  const premise = dialog.getByRole('textbox', { name: '故事主线与结局' });
  assert.equal(await premise.isVisible(), false);
  await dialog.locator('[name="mode"]').selectOption('formal60');
  await premise.waitFor();
  assert.equal(await premise.inputValue(), '');
  const example = dialog.locator('#premise-example');
  assert.match(await example.innerText(), /林岚.*市长.*代价.*失去了父亲的信任/u);
  mkdirSync(artifacts, { recursive: true });
  await page.screenshot({ path: join(artifacts, 'project-premise-planned.png'), animations: 'disabled' });

  await dialog.getByRole('textbox', { name: '书名' }).fill('潮门档案');
  await dialog.getByRole('textbox', { name: '题材' }).fill('悬疑');
  await dialog.locator('[name="formalConsent"]').check();
  await dialog.getByRole('button', { name: '创建作品' }).click();
  const error = dialog.getByRole('alert');
  await error.waitFor();
  assert.equal(await error.innerText(), '请填写故事主线与结局。');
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
  console.log('计划写作选中、必填校验及最小窗口宽度无横溢出：通过');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}

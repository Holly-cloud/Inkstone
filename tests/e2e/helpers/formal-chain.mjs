import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';

// 连续筹备的验收：隔离 userData + 主进程合成桩，不读 .env、不连真实模型、不碰 %APPDATA%\Inkstone。
// 桩的 ZHIJIAN_FORMAL_STUB 与正文桩同一套：slow 每批 1.5 秒（看得见进度），429 让这一批直接失败。
// 各主题用例共用这里的隔离启动、禁网、读库轮询与筹备进度卡断言，截图目录保持与原 formal-chain-e2e 一致。
export const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
export const shots = join(root, '.tmp', 'formal-chain-evidence');
mkdirSync(shots, { recursive: true });
export const artifacts = join(root, 'tests', 'artifacts');
mkdirSync(artifacts, { recursive: true });
export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|ZHIJIAN_FORMAL_STUB|WRITING_AI_.*)$/iu.test(key)));
export const stopApp = async (app) => {
  if (app?.process().exitCode !== null) return;
  const exit = once(app.process(), 'exit');
  await app.evaluate(({ app }) => { setTimeout(() => app.exit(0), 0); });
  await exit;
};

export async function launch(dir, { roleLines = { plan: 'deepseek' } } = {}) {
  const profile = join(dir, 'Inkstone');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'app-config.json'), JSON.stringify({ roleLines }), 'utf8');
  const app = await electron.launch({ executablePath: (await import('electron')).default, args: [join(root, "tests/fixtures/transport-entry.mjs"), '--inkstone-test-transports', '--user-data-dir=' + profile], env: cleanEnv(), cwd: root });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile, '数据库与用户数据都在隔离目录里');
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('专项验收禁止联网'); }; });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  const load = () => {
    const store = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
    try {
      const data = JSON.parse(store.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
      return data.projects.find(book => book.id === data.projectId);
    } finally { store.close(); }
  };
  const until = async (probe, message, timeout = 120000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (probe()) return;
      if (Date.now() > deadline) throw new Error(message);
      await page.waitForTimeout(120);
    }
  };
  return { app, page, load, until };
}

export async function checkCard(page, status, calls, action, blocker = null) {
  const card = page.locator('#formal-preparation-card');
  await card.locator('.preparation-state').filter({ hasText: status }).waitFor();
  const line = card.locator('.preparation-progress');
  assert.match(await line.innerText(), calls);
  assert.equal(await card.locator('.preparation-state').count(), 1);
  assert.equal(await line.count(), 1);
  if (action === '前往正文') {
    assert.equal(await card.locator('.button.primary').count(), 0, '已放行后筹备进度卡不重复主操作');
    await page.locator('.page-rail-item[data-value="results"]').click();
    const release = page.locator('#formal-results-card .prep-footer .button.primary');
    assert.equal(await release.count(), 1);
    assert.equal(await release.innerText(), action);
    assert.equal(await release.isEnabled(), true);
    await page.locator('.page-rail-item[data-value="prep"]').click();
  } else {
    const primary = card.locator('.button.primary');
    assert.equal(await primary.count(), 1);
    assert.equal(await primary.innerText(), action);
    assert.equal(await primary.isEnabled(), true);
  }
  const blocked = card.locator('.preparation-blocker');
  assert.equal(await blocked.count(), blocker ? 1 : 0);
  if (blocker) assert.match(await blocked.innerText(), blocker);
  const bar = page.locator('.formal-overview-row');
  if (await bar.count()) {
    assert.doesNotMatch(await bar.innerText(), /调用|预计剩余|正在等模型返回|本批未保存/u);
    const shortcut = bar.locator('[data-action="production-chain"], [data-action="production-run"]');
    if (await shortcut.count()) assert.equal(await shortcut.innerText(), action);
  }
  assert.equal(await card.getByRole('button', { name: 'AI 助手' }).count(), 0);
  assert.equal(await page.locator('.page-actions').count(), 0);
  assert.equal(await page.locator('.assistant-ball').isVisible(), true);
  assert.equal(await page.locator('.page-title, .page-head').count(), 0);
}
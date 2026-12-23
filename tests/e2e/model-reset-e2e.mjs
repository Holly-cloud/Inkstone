// Windows Electron 正常入口：隔离数据目录、合成密钥与云端会话，不调用真实模型。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-model-reset-');
const profile = path.join(dir, 'profile');
const artifacts = path.join(root, 'tests', 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });

const fakePa = 'synthetic-reset-pa-00000001';
const fakeBl = 'synthetic-reset-bl-00000002';
const cloudSession = JSON.stringify({ baseUrl: 'https://cloud.example.test', account: { id: 'acc_reset', username: 'synthetic-author', status: 'active' } });
const configPath = path.join(profile, 'app-config.json');
const accountPath = path.join(profile, 'account.bin');
const readConfig = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));

seedDesktopFixture(profile);
// 预置自定义密钥（Pa 旧凭据 + BL 网关凭据）、岗位/线路选择与偏好，以及云端会话；重置只应清掉模型线路部分。
const { openStore } = await import('../../src/desktop/storage/store.mjs');
const seededStore = openStore(path.join(profile, 'writing.sqlite'));
seededStore.putCredential(Buffer.from(fakePa, 'utf8'));
seededStore.putGatewayCredential('bl', Buffer.from(fakeBl, 'utf8'));
seededStore.close();
fs.writeFileSync(configPath, JSON.stringify({
  modelSource: 'cloud', cloudBaseUrl: 'https://cloud.example.test',
  roleLines: { draft: 'bl' }, lineModels: { bl: 'gpt-6.3-astra' },
  localKeySource: 'user', gatewayKeySources: { bl: 'user' },
}, null, 2), 'utf8');
fs.writeFileSync(accountPath, cloudSession, 'utf8');

let app;
try {
  app = await electron.launch({ executablePath, cwd: root, args: [path.join(root, 'tests/fixtures/line-diagnosis-entry.mjs'), '--user-data-dir=' + profile, '--inkstone-test-transports'] });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => { throw error; });
  await page.setViewportSize({ width: 1424, height: 921 });
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="models"]').click();
  await page.locator('.page-rail-item[data-value="keys"][aria-current="true"]').waitFor();
  await page.locator('[data-gateway="pa"]').waitFor();

  const resetButton = page.getByRole('button', { name: '全部重置为默认设置', exact: true });
  const dialog = page.locator('#dialog');
  const toast = page.locator('#toast');
  const localStatuses = async () => (await page.evaluate(async () => (await window.zhijianDesktop.modelStatus()).value.localKeys));
  const showGroup = async (key) => {
    await page.locator('.page-rail-item[data-value="' + key + '"]').click();
    await page.waitForFunction((value) => document.querySelector('.page-rail-item[aria-current="true"]')?.dataset.value === value, key);
  };

  assert.equal(await resetButton.isVisible(), true, '重置入口在模型设置页左栏清楚可见');
  assert.equal(await page.locator('[data-gateway="pa"] .model-key-status').innerText(), '已配置');
  assert.equal(await page.locator('[data-gateway="bl"] .model-key-status').innerText(), '已配置');
  await page.screenshot({ path: path.join(artifacts, 'model-reset-01-entry.png') });

  const initialConfig = fs.readFileSync(configPath, 'utf8');
  const initialAccount = fs.readFileSync(accountPath, 'utf8');
  const initialStatuses = await localStatuses();
  assert.deepEqual(initialStatuses.pa, { mode: 'live', credential: 'user', selected: 'user', saved: true });

  // 打开确认框：范围与不受影响项写清楚；取消不改任何东西。
  await resetButton.click();
  await dialog.locator('#dialog-title').filter({ hasText: '全部重置为默认设置' }).waitFor();
  const dialogText = await dialog.innerText();
  for (const text of ['岗位', '模型选择', '密钥来源', '自定义模型密钥', '作品', '云端账号登录', '开发者模式', '更新设置']) assert.ok(dialogText.includes(text), '确认框说明包含：' + text);
  const confirm = dialog.getByRole('button', { name: '确认重置', exact: true });
  assert.equal(await confirm.isVisible(), true);
  assert.equal(await dialog.getByRole('button', { name: '取消', exact: true }).isVisible(), true);
  await page.screenshot({ path: path.join(artifacts, 'model-reset-02-confirm.png') });

  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#dialog')?.open);
  assert.equal(fs.readFileSync(configPath, 'utf8'), initialConfig, '取消不改配置文件');
  assert.deepEqual(await localStatuses(), initialStatuses, '取消不删本机密钥');
  assert.equal(fs.readFileSync(accountPath, 'utf8'), initialAccount, '取消不动云端会话');
  assert.equal(await page.locator('[data-gateway="pa"] .model-key-status').innerText(), '已配置');

  // 失败路径：配置暂时无法写入时提示错误且不删密钥；恢复后重试成功。
  await resetButton.click();
  await dialog.locator('#dialog-title').filter({ hasText: '全部重置为默认设置' }).waitFor();
  fs.renameSync(configPath, configPath + '.hold');
  fs.mkdirSync(configPath);
  await confirm.click();
  await dialog.locator('.form-error').filter({ hasText: '设置未能保存' }).waitFor();
  assert.equal(await dialog.locator('.form-error').isVisible(), true);
  assert.deepEqual(await localStatuses(), initialStatuses, '失败时未删除本机密钥');
  assert.equal(fs.readFileSync(accountPath, 'utf8'), initialAccount, '失败时不动云端会话');
  fs.rmdirSync(configPath);
  fs.renameSync(configPath + '.hold', configPath);

  // 确认重置：立即刷新为默认线路、默认模型选择、auto 密钥来源与未配置密钥状态。
  await confirm.click();
  await toast.filter({ hasText: '模型线路设置已恢复默认。' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#dialog')?.open);
  await page.locator('[data-gateway="pa"] .model-key-status').filter({ hasText: '未配置' }).waitFor();
  assert.equal(await page.locator('[data-gateway="bl"] .model-key-status').innerText(), '未配置');
  assert.equal(await page.locator('[data-gateway="pa"]').getByRole('radio', { name: '内置密钥', exact: true }).isChecked(), true);
  assert.equal(await page.locator('[data-gateway="bl"]').getByRole('radio', { name: '内置密钥', exact: true }).isChecked(), true);
  const afterResetStatus = await page.evaluate(async () => (await window.zhijianDesktop.modelStatus()).value);
  assert.equal(afterResetStatus.source, 'cloud', '重置后仍使用云端来源设置');
  assert.equal(afterResetStatus.account?.username, 'synthetic-author', '云端账号未被退出');
  const afterConfig = readConfig();
  assert.deepEqual(afterConfig.roleLines, {});
  assert.deepEqual(afterConfig.lineModels, {});
  assert.equal(afterConfig.localKeySource, 'auto');
  assert.deepEqual(afterConfig.gatewayKeySources, {});
  assert.equal(afterConfig.modelSource, 'cloud', '不重置模型来源');
  assert.equal(afterConfig.cloudBaseUrl, 'https://cloud.example.test', '不重置云端地址');
  assert.equal(fs.readFileSync(accountPath, 'utf8'), initialAccount, '云端会话文件不变');
  const afterStatuses = await localStatuses();
  assert.deepEqual(afterStatuses.pa, { mode: 'unavailable', selected: 'builtin', saved: false });
  assert.deepEqual(afterStatuses.bl, { mode: 'unavailable', selected: 'builtin', saved: false });
  await page.screenshot({ path: path.join(artifacts, 'model-reset-03-after-keys.png') });

  await showGroup('roles');
  for (const role of ['plan', 'extract', 'idea', 'draft', 'intro', 'review', 'revise', 'assistant', 'exemplar', 'migration', 'rules']) {
    assert.equal(await page.locator('[data-role-line="' + role + '"]').inputValue(), 'deepseek', role + ' 恢复默认线路');
  }
  await page.screenshot({ path: path.join(artifacts, 'model-reset-04-after-roles.png') });

  await page.setViewportSize({ width: 620, height: 900 });
  assert.equal(await page.locator('.main-scroll').evaluate((element) => element.scrollWidth - element.clientWidth <= 1), true, '窄窗无横向溢出');
  assert.equal(await page.getByRole('button', { name: '全部重置为默认设置', exact: true }).isVisible(), true, '窄窗重置入口仍可见');
  await page.screenshot({ path: path.join(artifacts, 'model-reset-05-narrow.png') });

  // 重启后仍是默认状态，配置已落盘。
  await app.close();
  app = null;
  const stored = createConfigCheck(readConfig());
  assert.deepEqual(stored, { roleLines: {}, lineModels: {}, localKeySource: 'auto', gatewayKeySources: {}, modelSource: 'cloud', cloudBaseUrl: 'https://cloud.example.test' });
  console.log('✓ 模型重置：入口、确认框范围、取消、失败提示、成功后默认状态与云端账号保留');
} finally {
  if (app) await app.close();
  cleanup();
}

function createConfigCheck(value) {
  return { roleLines: value.roleLines, lineModels: value.lineModels, localKeySource: value.localKeySource, gatewayKeySources: value.gatewayKeySources, modelSource: value.modelSource, cloudBaseUrl: value.cloudBaseUrl };
}

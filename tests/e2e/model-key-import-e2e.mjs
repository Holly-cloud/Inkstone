// Windows Electron 正常入口：隔离数据目录、合成密钥文件，不读取真实密钥、不调用服务商。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-key-import-');
const profile = path.join(dir, 'profile');
const importsDir = path.join(dir, 'imports');
const artifacts = path.join(root, 'tests', 'artifacts');
fs.mkdirSync(importsDir, { recursive: true });
fs.mkdirSync(artifacts, { recursive: true });

const fakePa = 'synthetic-import-pa-00000001';
const fakeBl = 'synthetic-import-bl-00000002';
const fakePaSecond = 'synthetic-import-pa-00000003';
const fakeGcExisting = 'synthetic-gc-existing-00004';
const fakeUnknown = 'synthetic-import-unknown-00005';
const fakeJsonText = 'synthetic-not-json-00006';

const writeImport = (name, content) => {
  const file = path.join(importsDir, name);
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  return file;
};
const filesUnder = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(directory, entry.name);
  return entry.isDirectory() ? filesUnder(full) : [full];
});
const config = () => JSON.parse(fs.readFileSync(path.join(profile, 'app-config.json'), 'utf8'));

let app;
try {
  seedDesktopFixture(profile);
  app = await electron.launch({ executablePath, cwd: root, args: [path.join(root, 'tests/fixtures/line-diagnosis-entry.mjs'), '--user-data-dir=' + profile, '--inkstone-test-transports'] });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => { throw error; });
  await page.setViewportSize({ width: 1424, height: 921 });
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="models"]').click();
  await page.locator('.page-rail-item[data-value="keys"][aria-current="true"]').waitFor();
  await page.locator('[data-gateway="pa"]').waitFor();

  const importButton = page.getByRole('button', { name: '导入密钥文件', exact: true });
  const toast = page.locator('#toast');
  const statuses = async () => (await page.evaluate(async () => (await window.zhijianDesktop.modelStatus()).value.localKeys));
  const setDialog = (filePath) => app.evaluate(({ dialog }, selected) => {
    dialog.showOpenDialog = async () => selected ? { canceled: false, filePaths: [selected] } : { canceled: true, filePaths: [] };
  }, filePath);
  const clickImport = async () => { await importButton.click(); };
  const cardStatus = (gateway) => page.locator('[data-gateway="' + gateway + '"] .model-key-status');
  const assertNoPlaintext = async (keys) => {
    const content = await page.content();
    const statusText = JSON.stringify(await statuses());
    const toastText = await toast.textContent();
    // 运行中的 SQLite 在本机会返回 EBUSY，关闭应用后再统一扫全部文件。
    const stored = filesUnder(profile).map((file) => { try { return fs.readFileSync(file).toString('latin1'); } catch { return ''; } }).join('\n');
    for (const key of keys) {
      assert.equal(content.includes(key), false, '界面不出现密钥：' + key);
      assert.equal(statusText.includes(key), false, '状态不回传密钥：' + key);
      assert.equal((toastText || '').includes(key), false, '提示不回显密钥：' + key);
      assert.equal(stored.includes(key), false, '数据目录不落明文密钥：' + key);
      assert.equal(JSON.stringify(config()).includes(key), false, '配置文件不写密钥：' + key);
    }
  };

  await importButton.waitFor();
  assert.equal(await importButton.isEnabled(), true);
  await page.screenshot({ path: path.join(artifacts, 'model-import-after-entry.png') });

  // 先保存 GC 线路已有密钥，后续导入只覆盖文件点名的线路，GC 必须原样保留。
  await page.locator('#model-key-input-gc').fill(fakeGcExisting);
  await page.locator('#model-key-form-gc').getByRole('button', { name: '保存密钥', exact: true }).click();
  await cardStatus('gc').filter({ hasText: '已配置' }).waitFor();
  const beforeImport = await statuses();

  const multiFile = writeImport('builtin-key.json', { apiKey: fakePa, gatewayKeys: { bl: fakeBl } });
  await setDialog(multiFile);
  await clickImport();
  await toast.filter({ hasText: '已导入密钥：Pa 线路、BL 线路。' }).waitFor();
  assert.equal(await cardStatus('pa').innerText(), '已配置');
  assert.equal(await cardStatus('bl').innerText(), '已配置');
  assert.equal(await cardStatus('gc').innerText(), '已配置');
  assert.equal(await page.locator('[data-gateway="pa"]').getByRole('radio', { name: '自定义密钥', exact: true }).isChecked(), true);
  assert.equal(await page.locator('[data-gateway="bl"]').getByRole('radio', { name: '自定义密钥', exact: true }).isChecked(), true);
  assert.deepEqual(await statuses(), {
    pa: { mode: 'live', credential: 'user', selected: 'user', saved: true },
    gc: { mode: 'live', credential: 'user', selected: 'user', saved: true },
    bl: { mode: 'live', credential: 'user', selected: 'user', saved: true },
  });
  assert.equal(config().localKeySource, 'user');
  assert.equal(config().gatewayKeySources.bl, 'user');
  await assertNoPlaintext([fakePa, fakeBl, fakeGcExisting]);
  await page.screenshot({ path: path.join(artifacts, 'model-import-after-success.png') });

  // 导入的密钥参与实际连通性检查：Pa 线路与 BL 线路各发一次请求，请求头带上文件中的新密钥。
  const panel = page.locator('.line-diagnosis');
  await panel.locator('select').selectOption('deepseek');
  await panel.getByRole('button', { name: '检查连通性' }).click();
  await panel.getByText('检查成功', { exact: false }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.diagnosisRequests.at(-1))).headers.Authorization, 'Bearer ' + fakePa);
  await panel.locator('select').selectOption('bl');
  await panel.getByRole('button', { name: '检查连通性' }).click();
  await panel.getByText('检查成功', { exact: false }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.diagnosisRequests.at(-1))).headers.Authorization, 'Bearer ' + fakeBl);

  // 文件里有一条无效与一条未知线路：有效的 Pa 导入，其余不导入，GC 已存密钥不被无效值覆盖。
  const partialFile = writeImport('partial-key.json', { apiKey: fakePaSecond, gatewayKeys: { gc: 'short', mystery: fakeUnknown } });
  await setDialog(partialFile);
  await clickImport();
  await toast.filter({ hasText: '已导入：Pa 线路；未导入：GC 线路（密钥格式无效）、mystery（不是已知线路）' }).waitFor();
  const partialStatus = await statuses();
  assert.equal(partialStatus.pa.mode, 'live');
  assert.equal(partialStatus.pa.saved, true);
  assert.deepEqual(partialStatus.gc, beforeImport.gc, 'GC 线路密钥状态不变');
  assert.equal(partialStatus.bl.mode, 'live');
  await assertNoPlaintext([fakePaSecond, fakeUnknown, fakeGcExisting]);
  await page.screenshot({ path: path.join(artifacts, 'model-import-after-partial.png') });
  await panel.locator('select').selectOption('gc');
  await panel.getByRole('button', { name: '检查连通性' }).click();
  for (let attempt = 0; attempt < 100 && (await app.evaluate(() => globalThis.diagnosisRequests?.length ?? 0)) < 3; attempt++) await page.waitForTimeout(30);
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.length), 3, 'GC 检查已发出');
  assert.equal((await app.evaluate(() => globalThis.diagnosisRequests.at(-1))).headers.Authorization, 'Bearer ' + fakeGcExisting, 'GC 仍使用导入前保存的密钥');

  // 全部无效：明确中文错误，不改变已存密钥，也不回显文件里的密钥值。
  const invalidFile = writeImport('invalid-key.json', { apiKey: 'bad key', gatewayKeys: {} });
  const beforeInvalid = await statuses();
  await setDialog(invalidFile);
  await clickImport();
  await toast.filter({ hasText: '没有导入任何密钥：Pa 线路：apiKey 格式无效。' }).waitFor();
  assert.deepEqual(await statuses(), beforeInvalid);
  await assertNoPlaintext(['bad key']);
  await page.screenshot({ path: path.join(artifacts, 'model-import-after-invalid.png') });

  const badJson = writeImport('not-json.json', 'not json ' + fakeJsonText);
  await setDialog(badJson);
  await clickImport();
  await toast.filter({ hasText: '密钥文件不是有效的 JSON。' }).waitFor();
  assert.equal((await toast.textContent()).includes(fakeJsonText), false);

  const huge = writeImport('huge.json', JSON.stringify({ apiKey: fakePa, padding: 'x'.repeat(70 * 1024) }));
  await setDialog(huge);
  await clickImport();
  await toast.filter({ hasText: '密钥文件不能超过 64 KB。' }).waitFor();

  // 取消选择：状态、配置与已存密钥都不变。
  const beforeCancel = { statuses: await statuses(), config: fs.readFileSync(path.join(profile, 'app-config.json'), 'utf8') };
  await setDialog(null);
  await clickImport();
  await page.waitForTimeout(300);
  assert.deepEqual(await statuses(), beforeCancel.statuses);
  assert.equal(fs.readFileSync(path.join(profile, 'app-config.json'), 'utf8'), beforeCancel.config);
  assert.equal(await cardStatus('pa').innerText(), '已配置');

  await app.close();
  app = null;
  const allKeys = [fakePa, fakeBl, fakePaSecond, fakeGcExisting, fakeUnknown, fakeJsonText, 'bad key'];
  const stored = filesUnder(profile).map((file) => fs.readFileSync(file).toString('latin1')).join('\n');
  for (const key of allKeys) assert.equal(stored.includes(key), false, '关闭后数据目录仍无明文密钥：' + key);
  console.log('✓ 导入密钥文件：入口、多线路导入、状态刷新、连通性、部分无效、全无效、非 JSON、大小限制、取消与不泄露');
} finally {
  if (app) await app.close();
  cleanup();
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { seed } from '../../src/project/example-project.js';
import { legacyStore } from '../fixtures/legacy-store.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
mkdirSync(artifacts, { recursive: true });
const profile = mkdtempSync(join(artifacts, 'normal-data-'));
const database = join(profile, 'writing.sqlite');
const packaged = process.argv[2];
const executablePath = packaged || (await import('electron')).default;
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (/^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/i.test(name)) delete env[name];
}
const original = structuredClone(seed);
original.projects[0].title = '旧库夹具 · 潮汐档案';
const raw = JSON.stringify(original);
legacyStore(database, raw).close();

async function launch(dataDir = profile) {
  const app = await electron.launch({ executablePath, args: [...(packaged ? [] : [root]), '--user-data-dir=' + dataDir], env, cwd: root, timeout: 30000 });
  try {
    assert.deepEqual(await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged })), { profile: dataDir, packaged: Boolean(packaged) });
    return app;
  } catch (error) { await app.close(); throw error; }
}

const updated = structuredClone(original);
updated.projects[0].title = '重启夹具 · 潮汐档案';
let app = await launch();
try {
  const page = await app.firstWindow();
  await page.waitForSelector('#manuscript');
  assert.match(await page.locator('.project-switch').innerText(), /旧库夹具/);
  assert.match(await page.locator('#manuscript').inputValue(), /雾是从海上来的/);
  assert.equal(await page.evaluate(async () => (await globalThis.zhijianDesktop.modelStatus()).value.mode), 'demo');
  const backups = readdirSync(profile).filter((name) => name.startsWith('writing.sqlite.pre-v'));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(profile, backups[0]), 'utf8'), raw);
  assert.deepEqual(await page.evaluate((snapshot) => globalThis.zhijianDesktop.save(snapshot), JSON.stringify(updated)), { ok: true, value: true });
} finally { await app.close(); }
console.log('✓ 正常入口加载旧库、保留升级前快照、无密钥演示模式、IPC 保存');

app = await launch();
try {
  const page = await app.firstWindow();
  await page.waitForSelector('#manuscript');
  assert.match(await page.locator('.project-switch').innerText(), /重启夹具/);
  assert.equal(readdirSync(profile).filter((name) => name.startsWith('writing.sqlite.pre-v')).length, 1);
} finally { await app.close(); }
assert.equal(existsSync(database + '.initialized'), true);
console.log('✓ 退出重启恢复作品，不重复升级（' + (packaged ? '打包程序' : '开发入口') + '）');

const fixture = fileURLToPath(new URL('../fixtures/interrupt-store.mjs', import.meta.url));
for (const [point, status] of [['allocated', 71], ['published', 72]]) {
  const dataDir = mkdtempSync(join(artifacts, 'normal-interrupted-'));
  const path = join(dataDir, 'writing.sqlite');
  const interrupted = spawnSync(process.execPath, [fixture, path, point], { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(interrupted.status, status, interrupted.stderr || String(interrupted.error ?? ''));
  assert.equal(existsSync(path + '.initialized'), false);
  app = await launch(dataDir);
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('#manuscript');
    assert.match(await page.locator('#manuscript').inputValue(), /雾是从海上来的/);
    assert.deepEqual(await page.evaluate(() => globalThis.zhijianDesktop.load()), { ok: true, value: null });
    assert.deepEqual(await page.evaluate((snapshot) => globalThis.zhijianDesktop.save(snapshot), JSON.stringify(updated)), { ok: true, value: true });
  } finally { await app.close(); }
  app = await launch(dataDir);
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('#manuscript');
    assert.match(await page.locator('.project-switch').innerText(), /重启夹具/);
    assert.equal(readdirSync(dataDir).some((name) => name.startsWith('writing.sqlite.pre-v')), false);
  } finally { await app.close(); }
  console.log('✓ 首次建库中断后正常启动可重试，写入后重启作品仍在：' + point);
}

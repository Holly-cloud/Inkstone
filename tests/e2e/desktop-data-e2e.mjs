import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { addRule, rulesOf } from '../../src/writing-rules/rules-model.mjs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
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


test('连续编辑后立即关闭，最后一次正文落盘', { timeout: 60000 }, async () => {
  const dataDir = mkdtempSync(join(artifacts, 'normal-save-race-'));
  const last = '最后一个字也必须落盘：字';
  const running = await launch(dataDir);
  const child = running.process();
  try {
    const page = await running.firstWindow();
    await page.waitForSelector('#manuscript');
    await running.evaluate(({ BrowserWindow, ipcMain }, lastText) => {
      const channel = 'workspace:save';
      const save = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, snapshot) => {
        if (snapshot.includes(lastText)) {
          const contents = event.sender;
          await new Promise((release) => {
            const win = BrowserWindow.fromWebContents(contents);
            const resume = () => { contents.removeListener('destroyed', resume); release(); };
            contents.once('destroyed', resume);
            win.once('close', (event) => { if (event.defaultPrevented) resume(); });
            win.close();
          });
        }
        return save(event, snapshot);
      });
    }, last);
    await page.getByRole('button', { name: '手动微调' }).click();
    await page.locator('#manuscript').fill('第一笔');
    await page.locator('#manuscript').fill('第二笔');
    await Promise.all([
      page.locator('#manuscript').fill(last),
      once(child, 'exit', { signal: AbortSignal.timeout(15000) }).then((exit) => assert.deepEqual(exit, [0, null])),
    ]);
  } finally { if (child.exitCode === null && !child.signalCode) child.kill(); }
  const reopened = await launch(dataDir);
  try {
    const page = await reopened.firstWindow();
    await page.waitForSelector('#manuscript');
    assert.equal(await page.locator('#manuscript').inputValue(), last);
  } finally { await reopened.close(); }
});

test('SQLite 写失败时提示作者，且仍可导出未保存正文', { timeout: 60000 }, async () => {
  const dataDir = mkdtempSync(join(artifacts, 'normal-save-failure-'));
  const running = await launch(dataDir);
  const page = await running.firstWindow();
  const text = '这次写入会失败，但正文仍可导出。';
  const exported = join(dataDir, 'failed-save-backup.json');
  const lock = new DatabaseSync(join(dataDir, 'writing.sqlite'));
  try {
    await page.waitForSelector('#manuscript');
    await page.getByRole('button', { name: '手动微调' }).click();
    await page.locator('#manuscript').fill('已落盘的正文');
    await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
    lock.exec('BEGIN IMMEDIATE');
    await page.locator('#manuscript').fill(text);
    await page.locator('#toast', { hasText: '保存失败，请先导出备份。' }).waitFor();
    await page.locator('[data-saved]', { hasText: '未能保存到本地' }).waitFor();
    const snapshot = JSON.parse(lock.prepare('SELECT snapshot FROM workspace WHERE id = 1').get().snapshot);
    assert.equal(snapshot.projects[0].chapters[0].body, '已落盘的正文');
    const warning = await running.evaluate(({ BrowserWindow, dialog }, filePath) => new Promise((resolve) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      dialog.showMessageBoxSync = (_window, options) => { resolve(options); return options.defaultId; };
      BrowserWindow.getAllWindows()[0].close();
    }), exported);
    assert.equal(warning.message, '有修改未能保存到本地。');
    assert.equal(warning.buttons[warning.defaultId], '留在工作台');
    await page.click('.export-button');
    await page.click('dialog[open] [data-action="download"][data-value="json"]');
    await page.locator('#toast', { hasText: '导出已完成' }).waitFor();
    assert.equal(JSON.parse(readFileSync(exported, 'utf8')).chapters[0].body, text);
  } finally {
    lock.close();
    await running.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await running.close();
  }
});

if (!packaged) test('清除数据：取消无副作用，重启后恢复全新工作台', { timeout: 60000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'clear-data-e2e-');
  const appRoot = join(dir, 'app');
  const isolated = join(dir, '纸间');
  const dbPath = join(isolated, 'writing.sqlite');
  const marker = join(isolated, '.clear-data-pending');
  const scratchEnv = join(appRoot, '.env');
  const exampleEnv = join(appRoot, '.env.example');
  const paths = ['src', 'dist', 'tests', 'tools', '.tmp', 'docs'];
  const protectedPaths = paths.filter((name) => name !== '.tmp');
  const originals = () => protectedPaths.map((name) => {
    const path = join(root, name);
    return existsSync(path) ? readdirSync(path, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length : null;
  });
  const before = originals();
  let running;
  const start = () => electron.launch({ executablePath, args: [appRoot, '--user-data-dir=' + isolated], env, cwd: appRoot, timeout: 20000 });
  try {
    mkdirSync(appRoot);
    mkdirSync(isolated);
    cpSync(join(root, 'src'), join(appRoot, 'src'), { recursive: true });
    cpSync(join(root, 'package.json'), join(appRoot, 'package.json'));
    for (const name of paths.slice(1)) {
      mkdirSync(join(appRoot, name));
      writeFileSync(join(appRoot, name, 'keep.txt'), name);
    }
    writeFileSync(scratchEnv, 'RESET_FIXTURE=1');
    writeFileSync(exampleEnv, 'RESET_FIXTURE=');
    const old = structuredClone(updated);
    const project = old.projects[0];
    addRule(project, '清除测试规则');
    rulesOf(project).settings = { autoSuggest: false, provider: 'fake' };
    legacyStore(dbPath, JSON.stringify(old)).close();
    running = await start();
    assert.equal(await running.evaluate(({ app }) => app.getPath('userData')), isolated);
    const page = await running.firstWindow();
    await page.waitForSelector('#manuscript');
    assert.match(await page.locator('.project-switch').innerText(), /重启夹具/);
    await page.click('[data-action="review-toggle"]');
    await page.click('.review-para');
    await page.click('[data-action="review-annotate"]');
    await page.fill('#review-note', '待清除的批注');
    await page.click('#review-ann-form button[type="submit"]');
    await page.locator('.review-card', { hasText: '待清除的批注' }).waitFor();
    await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
    const saved = await page.evaluate(async () => {
      localStorage.setItem('old-setting', 'persisted');
      return { key: await window.zhijianDesktop.configure('save', 'synthetic-fixture-key'), snapshot: JSON.parse((await window.zhijianDesktop.load()).value) };
    });
    assert.deepEqual(saved.key, { ok: true, value: true });
    assert.equal(saved.snapshot.projects[0].review.annotations.length, 1);
    assert.equal(saved.snapshot.projects[0].rules.items.length, 1);
    assert.deepEqual(saved.snapshot.projects[0].rules.settings, { autoSuggest: false, provider: 'fake' });
    await page.click('[data-action="model-settings"]');
    await page.getByRole('button', { name: '清除数据', exact: true }).click();
    const token = page.locator('[name="clear-confirmation"]');
    const submit = page.getByRole('button', { name: '清除并重启' });
    assert.equal(await submit.isDisabled(), true);
    await token.fill('不删');
    assert.equal(await submit.isDisabled(), true);
    assert.equal((await page.evaluate(() => window.zhijianDesktop.clearData('不删'))).ok, false);
    await token.fill('清除');
    assert.equal(await submit.isEnabled(), true);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(existsSync(marker), false);
    assert.equal(existsSync(dbPath), true);
    assert.equal(existsSync(scratchEnv), true);
    assert.equal((await page.evaluate(() => window.zhijianDesktop.modelStatus())).value.mode, 'live');

    const initialized = dbPath + '.initialized';
    writeFileSync(initialized, 'old initialization marker');
    writeFileSync(dbPath + '-journal', 'old journal');
    const backup = readdirSync(isolated).find((name) => name.startsWith('writing.sqlite.pre-v'));
    assert.ok(backup);
    mkdirSync(join(isolated, 'Cache'), { recursive: true });
    const cached = join(isolated, 'Cache', 'old-cache');
    writeFileSync(cached, 'old cache');
    await page.click('[data-action="model-settings"]');
    await page.getByRole('button', { name: '清除数据', exact: true }).click();
    await token.fill('清除');
    const relaunch = join(dir, 'relaunch-requested');
    await running.evaluate(({ app }, { relaunch, marker, dbPath, scratchEnv }) => {
      const { existsSync, writeFileSync } = process.getBuiltinModule('node:fs');
      app.relaunch = () => writeFileSync(relaunch, JSON.stringify([marker, dbPath, scratchEnv].map((path) => existsSync(path))));
    }, { relaunch, marker, dbPath, scratchEnv });
    const exited = once(running.process(), 'exit', { signal: AbortSignal.timeout(10000) });
    await submit.evaluate((button) => setTimeout(() => button.click(), 0));
    assert.deepEqual(await exited, [0, null]);
    assert.equal(readFileSync(relaunch, 'utf8'), '[true,true,true]');
    running = null;
    running = await start();
    const fresh = await running.firstWindow();
    await fresh.waitForSelector('#manuscript');
    assert.equal(await fresh.locator('.project-switch span').innerText(), '雾港来信');
    assert.match(await fresh.locator('#manuscript').inputValue(), /雾是从海上来的/);
    assert.deepEqual(await fresh.evaluate(async () => [await window.zhijianDesktop.load(), (await window.zhijianDesktop.modelStatus()).value.mode, localStorage.getItem('old-setting')]), [{ ok: true, value: null }, 'demo', null]);
    await fresh.click('.rules-button');
    assert.equal(await fresh.locator('[data-action="rule-edit"]').count(), 0);
    await fresh.click('[data-action="rule-new"]');
    await fresh.locator('.rules-options summary').click();
    assert.equal(await fresh.locator('#rules-auto').isChecked(), true);
    assert.equal(await fresh.locator('#rules-provider').inputValue(), 'zhijian');
    await fresh.click('[data-action="rules-close"]');
    await fresh.click('[data-action="review-toggle"]');
    assert.equal(await fresh.locator('.review-mark').count(), 0);
    const clean = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.equal(clean.prepare('SELECT count(*) AS count FROM credentials').get().count, 0);
      const snapshot = JSON.parse(clean.prepare('SELECT snapshot FROM workspace').get().snapshot);
      assert.deepEqual(snapshot.projects.map(({ title }) => title), ['雾港来信']);
      for (const key of ['annotations', 'proposals', 'revisions', 'snapshots']) assert.deepEqual(snapshot.projects[0].review[key], []);
    } finally { clean.close(); }
    assert.match(readFileSync(initialized, 'utf8'), /Zhijian workspace/);
    for (const path of [marker, cached, scratchEnv, dbPath + '-journal', join(isolated, backup)]) assert.equal(existsSync(path), false, path);
    assert.equal(readFileSync(exampleEnv, 'utf8'), 'RESET_FIXTURE=');
    for (const name of paths.slice(1)) assert.equal(readFileSync(join(appRoot, name, 'keep.txt'), 'utf8'), name);
    assert.deepEqual(originals(), before);
  } finally {
    if (running?.process().exitCode === null) await running.close();
    cleanup();
  }
});

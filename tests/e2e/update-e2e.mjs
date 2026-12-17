import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { seed } from '../../src/project/example-project.js';
import { cleanEnv, launchDesktop, stopApp } from './helpers/desktop-session.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
const run = mkdtempSync(join(artifacts, 'update-e2e-'));
const currentVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const [major, minor, patch] = currentVersion.split('.').map(Number);
const nextVersion = [major, minor, patch + 1].join('.');
const olderVersion = patch > 0 ? [major, minor, patch - 1].join('.') : minor > 0 ? [major, minor - 1, 0].join('.') : [major - 1, 0, 0].join('.');
const manifestFor = (version, notes = '示例更新说明') => ({
  channel: 'stable', version,
  url: 'https://github.com/Holly-cloud/Inkstone/releases/download/v' + version + '/Inkstone-Setup-' + version + '-x64.exe',
  size: 123456789, sha256: 'a'.repeat(64),
  publishedAt: '2026-12-16T12:00:00.000Z', notes,
});
const manifest = manifestFor(nextVersion);
const timeout = { timeout: 60000 };

function seedProfile(directory) {
  mkdirSync(directory, { recursive: true });
  const db = openStore(join(directory, 'writing.sqlite'));
  try { db.putSnapshot(JSON.stringify(seed), 0); } finally { db.close(); }
}

async function startStub() {
  const state = { behavior: { kind: '404' }, manifestRequests: 0, otherRequests: 0 };
  const sockets = new Set();
  const timers = new Set();
  const server = createServer((req, res) => {
    if (req.url !== '/update/latest.json') {
      state.otherRequests += 1;
      res.writeHead(404).end();
      return;
    }
    state.manifestRequests += 1;
    const current = state.behavior;
    if (current.kind === 'hang') return;
    if (current.kind === '404') { res.writeHead(404).end(); return; }
    if (current.kind === '403') { res.writeHead(403).end(); return; }
    const respond = () => {
      if (res.destroyed) return;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(current.manifest ?? manifest));
    };
    if (current.kind === 'delayed') {
      const timer = setTimeout(() => { timers.delete(timer); respond(); }, current.delay ?? 600);
      timers.add(timer);
      res.on('close', () => { clearTimeout(timer); timers.delete(timer); });
      return;
    }
    respond();
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    state,
    setBehavior(behavior) { state.behavior = behavior; },
    close() {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      return new Promise((resolveClose) => server.close(resolveClose));
    },
  };
}

async function launch(profile, base) {
  const launched = await launchDesktop({
    root, profile, mode: 'app', timeout: 30000,
    env: cleanEnv({ INKSTONE_UPDATE_BASE_URL: base }),
  });
  launched.page.setDefaultTimeout(10000);
  await launched.page.setViewportSize({ width: 1424, height: 921 });
  return launched;
}

async function openFogSettings(page) {
  await page.locator('.home-card[data-value="fog"]').click();
  await page.locator('.top-actions [data-action="model-settings"]').click();
  const settings = page.locator('#dialog[open]');
  await settings.waitFor();
  return settings;
}

async function checkFromSettings(page) {
  const settings = await openFogSettings(page);
  await settings.locator('[data-action="update-check"]').click();
  const panel = page.locator('#dialog[open][data-update="1"]');
  await panel.waitFor();
  return panel;
}

test('启动检查挂起：首页不阻塞、不弹窗、不进入备用连接', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'hang' });
  const profile = join(run, 'hang');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor({ timeout: 5000 });
    assert.equal(stub.state.manifestRequests, 1, '启动只查一次');
    assert.equal(stub.state.otherRequests, 0);
    assert.equal(await page.locator('dialog[open]').count(), 0, '启动检查不弹窗');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await page.locator('.home [data-action="update-panel"]').count(), 0);
  } finally {
    if (launched) await stopApp(launched.app, { force: true }).catch(() => {});
    await stub.close();
  }
});

test('启动检查成功：只显示有新版本标签，不自动弹面板也不自动下载', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest' });
  const profile = join(run, 'startup-available');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor();
    const chip = page.locator('.home [data-update-slot] [data-action="update-panel"]');
    await chip.waitFor();
    assert.ok((await chip.innerText()).includes('有新版本 ' + nextVersion));
    assert.equal(await page.locator('dialog[open]').count(), 0, '启动发现更新不自动打开面板');
    assert.equal(stub.state.otherRequests, 0, '不自动下载');
    await chip.click();
    const dialog = page.locator('#dialog[open][data-update="1"]');
    await dialog.waitFor();
    const text = await dialog.innerText();
    assert.ok(text.includes('当前 v' + currentVersion + ' → 云端 v' + nextVersion + ' · 有新版本'));
    assert.match(text, /已连接 GitHub/u, '成功拿到清单时明确显示已连接 GitHub');
    assert.equal(await dialog.locator('[data-update-connection="connected"]').count(), 1);
    assert.match(text, /示例更新说明/u);
    assert.match(text, /不会自动下载，也不会自动安装/u);
    assert.equal(await dialog.locator('[data-action="update-download"]').count(), 1);
    assert.equal(await dialog.locator('[data-action="update-install"]').count(), 0);
    assert.equal(stub.state.otherRequests, 0);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('真正失败后重试成功：检查中 → 失败原因与重试 → 有新版本标签', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: '403' });
  const profile = join(run, 'manual-retry');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog[open]').count(), 0, '启动检查失败不弹窗');
    assert.equal(await page.locator('.home [data-update-slot] [data-action="update-panel"]').count(), 0);

    const panel = await checkFromSettings(page);
    await panel.getByText('更新服务暂时限制访问，请稍后再试。', { exact: false }).waitFor();
    assert.match(await panel.innerText(), /未能连接 GitHub/u, '真实网络失败显示未能连接 GitHub');
    assert.equal(await panel.locator('[data-update-connection="connected"]').count(), 0);
    assert.equal(await panel.locator('.form-error').count(), 1, '真实错误显示失败原因');
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 1, '失败面板提供重试');
    assert.match(await panel.innerText(), /重试/u);

    await panel.locator('.dialog-actions [data-action="close-dialog"]').click();
    await page.locator('.top-actions [data-action="model-settings"]').click();
    const failedSettings = page.locator('#dialog[open]');
    await failedSettings.locator('.update-settings-row').waitFor();
    const failedSummary = await failedSettings.locator('.update-settings-row').innerText();
    assert.match(failedSummary, /未能连接 GitHub/u, '高级设置摘要同步显示连接失败');
    assert.match(failedSummary, /暂时限制访问/u);
    await page.keyboard.press('Escape');
    await page.locator('#dialog[open]').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '返回首页' }).click();
    await page.locator('.home').waitFor();

    stub.setBehavior({ kind: 'delayed', delay: 500 });
    const retryPanel = await checkFromSettings(page);
    await retryPanel.getByText('正在连接 GitHub 检查更新…', { exact: false }).waitFor({ timeout: 2000 });
    assert.equal(await retryPanel.locator('[data-action="update-download"]').count(), 0, '检查中不显示下载按钮');
    await retryPanel.getByText('当前 v' + currentVersion + ' → 云端 v' + nextVersion + ' · 有新版本', { exact: false }).waitFor({ timeout: 5000 });
    const text = await retryPanel.innerText();
    assert.match(text, /已连接 GitHub/u);
    assert.equal(await retryPanel.locator('.form-error').count(), 0, '重试成功后清除失败态');
    assert.ok(text.includes('示例更新说明'));
    assert.match(text, /不会自动下载，也不会自动安装/u);
    assert.equal(await retryPanel.locator('[data-action="update-download"]').count(), 1);
    assert.equal(stub.state.otherRequests, 0, '不自动下载');
    await retryPanel.getByRole('button', { name: '稍后', exact: true }).click();
    const chip = page.locator('.statusbar [data-update-slot] [data-action="update-panel"]');
    await chip.waitFor();
    assert.ok((await chip.innerText()).includes('有新版本 ' + nextVersion));
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(stub.state.otherRequests, 0);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('云端版本与当前相同：手动检查成功显示云端版本号，已是最新且无失败样式或重试', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest', manifest: manifestFor(currentVersion) });
  const profile = join(run, 'none-same');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor();
    await page.waitForTimeout(200);
    assert.equal(stub.state.manifestRequests, 1, '启动静默直连检查一次');
    assert.equal(await page.locator('dialog[open]').count(), 0, '启动无新版本不弹窗');
    assert.equal(await page.locator('.home [data-update-slot] [data-action="update-panel"]').count(), 0);

    const summary = '云端版本 v' + currentVersion + ' · 当前 v' + currentVersion + ' · 已是最新';
    const panel = await checkFromSettings(page);
    await panel.getByText(summary, { exact: false }).waitFor();
    const text = await panel.innerText();
    assert.match(text, /已连接 GitHub/u);
    assert.doesNotMatch(text, /失败|连不上|不可用|重试/u);
    assert.equal(await panel.locator('.form-error').count(), 0);
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 0, '成功无新版本不显示重试');
    assert.equal(await panel.locator('[data-action="update-download"]').count(), 0);
    assert.equal(await panel.locator('.dialog-actions button').count(), 1);
    await panel.locator('.dialog-actions [data-action="close-dialog"]').click();

    await page.locator('.top-actions [data-action="model-settings"]').click();
    const settings = page.locator('#dialog[open]');
    await settings.locator('.update-settings-row').waitFor();
    const settingsText = await settings.locator('.update-settings-row').innerText();
    assert.ok(settingsText.includes(summary), '高级设置行也显示云端版本');
    assert.match(settingsText, /已连接 GitHub/u, '高级设置摘要同步显示连接成功');
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('云端版本比当前旧：仍显示云端版本号并说明已是最新，不显示失败或重试', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest', manifest: manifestFor(olderVersion) });
  const profile = join(run, 'none-older');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor();
    const summary = '云端版本 v' + olderVersion + ' · 当前 v' + currentVersion + ' · 云端版本较旧，已是最新';
    const panel = await checkFromSettings(page);
    await panel.getByText(summary, { exact: false }).waitFor();
    const text = await panel.innerText();
    assert.match(text, /已连接 GitHub/u);
    assert.doesNotMatch(text, /失败|连不上|不可用|重试/u);
    assert.equal(await panel.locator('.form-error').count(), 0);
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 0);
    assert.equal(await panel.locator('[data-action="update-download"]').count(), 0);
    await panel.locator('.dialog-actions [data-action="close-dialog"]').click();
    assert.equal(await page.locator('.statusbar [data-update-slot] [data-action="update-panel"]').count(), 0);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('云端尚无清单（404）为中性信息态，不显示失败或重试；之后手动检查仍可发现新版本', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: '404' });
  const profile = join(run, 'empty-404');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor();
    await page.waitForTimeout(200);
    assert.equal(stub.state.manifestRequests, 1);
    assert.equal(await page.locator('dialog[open]').count(), 0, '启动检查 404 不弹窗');
    assert.equal(await page.locator('.home [data-update-slot] [data-action="update-panel"]').count(), 0);

    const panel = await checkFromSettings(page);
    await panel.getByText('云端暂无更新信息。', { exact: false }).waitFor();
    const text = await panel.innerText();
    assert.match(text, /已连接 GitHub/u, '404 清单未发布也是收到 GitHub 响应');
    assert.match(text, /404 响应/u);
    assert.doesNotMatch(text, /失败|连不上|不可用|重试|错误/u);
    assert.equal(await panel.locator('.form-error').count(), 0);
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 0);
    assert.equal(await panel.locator('[data-action="update-download"]').count(), 0);
    assert.equal(await panel.locator('.dialog-actions button').count(), 1);
    await panel.locator('.dialog-actions [data-action="close-dialog"]').click();

    stub.setBehavior({ kind: 'delayed', delay: 400, manifest: manifestFor(nextVersion) });
    await page.locator('.top-actions [data-action="model-settings"]').click();
    await page.locator('#dialog[open] [data-action="update-check"]').click();
    const nextPanel = page.locator('#dialog[open][data-update="1"]');
    await nextPanel.getByText('正在连接 GitHub 检查更新…', { exact: false }).waitFor({ timeout: 2000 });
    await nextPanel.getByText('当前 v' + currentVersion + ' → 云端 v' + nextVersion + ' · 有新版本', { exact: false }).waitFor({ timeout: 5000 });
    assert.match(await nextPanel.innerText(), /已连接 GitHub/u);
    assert.equal(await nextPanel.locator('[data-action="update-download"]').count(), 1);
    await nextPanel.getByRole('button', { name: '稍后', exact: true }).click();
    const chip = page.locator('.statusbar [data-update-slot] [data-action="update-panel"]');
    await chip.waitFor();
    assert.ok((await chip.innerText()).includes('有新版本 ' + nextVersion));
    assert.equal(stub.state.otherRequests, 0);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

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
const versionParts = currentVersion.split('.').map(Number);
versionParts[2] += 1;
const nextVersion = versionParts.join('.');
const fileName = 'Inkstone-Setup-' + nextVersion + '-x64.exe';
const manifest = {
  channel: 'stable', version: nextVersion,
  url: 'https://github.com/Holly-cloud/Inkstone/releases/download/v' + nextVersion + '/' + fileName,
  size: 123456789, sha256: 'a'.repeat(64),
  publishedAt: '2026-12-16T12:00:00.000Z', notes: '示例更新说明',
};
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
    assert.match(await chip.innerText(), new RegExp('有新版本 ' + nextVersion.replace(/\./gu, '\\.'), 'u'));
    assert.equal(await page.locator('dialog[open]').count(), 0, '启动发现更新不自动打开面板');
    assert.equal(stub.state.otherRequests, 0, '不自动下载');
    await chip.click();
    const dialog = page.locator('#dialog[open][data-update="1"]');
    await dialog.waitFor();
    const text = await dialog.innerText();
    assert.match(text, new RegExp('当前 ' + currentVersion.replace(/\./gu, '\\.') + ' → 新版本 ' + nextVersion.replace(/\./gu, '\\.'), 'u'));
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

test('高级设置检查更新失败后重试成功：检查中 → 失败 → 有新版本标签', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: '404' });
  const profile = join(run, 'manual-retry');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog[open]').count(), 0, '启动检查失败不弹窗');
    assert.equal(await page.locator('.home [data-update-slot] [data-action="update-panel"]').count(), 0, '404 不当作已是最新或可用更新');

    await page.locator('.home-card[data-value="fog"]').click();
    await page.locator('.top-actions [data-action="model-settings"]').click();
    const settings = page.locator('#dialog[open]');
    await settings.waitFor();
    assert.match(await settings.innerText(), new RegExp('当前版本 ' + currentVersion.replace(/\./gu, '\\.'), 'u'));
    assert.equal(await settings.locator('[data-action="update-check"]').count(), 1);

    await settings.locator('[data-action="update-check"]').click();
    const panel = page.locator('#dialog[open][data-update="1"]');
    await panel.waitFor();
    await panel.getByText('暂时没有可用的更新信息。', { exact: false }).waitFor();
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 1, '失败面板提供重试');
    assert.match(await panel.innerText(), /重试/u);

    stub.setBehavior({ kind: 'delayed', delay: 500 });
    await panel.locator('[data-action="update-check"]').click();
    await panel.getByText('正在连接 GitHub 检查更新…', { exact: false }).waitFor({ timeout: 2000 });
    assert.equal(await panel.locator('[data-action="update-download"]').count(), 0, '检查中不显示下载按钮');
    await panel.getByText('新版本 ' + nextVersion, { exact: false }).waitFor({ timeout: 5000 });
    const text = await panel.innerText();
    assert.match(text, /示例更新说明/u);
    assert.match(text, /不会自动下载，也不会自动安装/u);
    assert.equal(await panel.locator('[data-action="update-download"]').count(), 1);
    assert.equal(stub.state.otherRequests, 0, '不自动下载');
    await panel.getByRole('button', { name: '稍后', exact: true }).click();
    const chip = page.locator('.statusbar [data-update-slot] [data-action="update-panel"]');
    await chip.waitFor();
    assert.match(await chip.innerText(), new RegExp('有新版本 ' + nextVersion.replace(/\./gu, '\\.'), 'u'));
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(stub.state.otherRequests, 0);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

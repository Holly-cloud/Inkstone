import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { seed } from '../../src/project/example-project.js';
import { cleanEnv, launchDesktop, stopApp } from './helpers/desktop-session.mjs';
import { skipUnless } from './helpers/platform.mjs';

if (skipUnless('win32', '本 E2E 使用 Windows 安装包清单夹具；macOS 更新由单测与 Mac 真机验证覆盖。')) process.exit(0);

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
const run = mkdtempSync(join(artifacts, 'update-e2e-'));
const currentVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const [major, minor, patch] = currentVersion.split('.').map(Number);
const nextVersion = [major, minor, patch + 1].join('.');
const olderVersion = patch > 0 ? [major, minor, patch - 1].join('.') : minor > 0 ? [major, minor - 1, 0].join('.') : [major - 1, 0, 0].join('.');
const fileNameFor = (version) => 'Inkstone-Setup-' + version + '-x64.exe';
const manifestFor = (version, notes = '示例更新说明') => ({
  channel: 'stable', version,
  url: 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v' + version + '/' + fileNameFor(version),
  size: 123456789, sha256: 'a'.repeat(64),
  publishedAt: '2026-12-16T12:00:00.000Z', notes,
});
const SHORT_NOTES = [
  '开书窗口新增素材区、素材识别、自由写作导入与首次筹备确认。',
  '新增迁书：导入旧书 TXT 分析重构，可手改方案字段、放行续写。',
  '新增范本、爽点面板，按章选卡、正文原创性检查与自由档整章重写。',
  '修复正文粘贴与右键菜单，补填自由作品主线、结局；对齐写作流程与助手入口。',
  '补齐备份兼容、数据隔离与更新发布细节。',
];
const notesFor = (items) => '本次更新：\n' + items.map((item) => '• ' + item).join('\n');
const manifest = manifestFor(nextVersion);
const timeout = { timeout: 60000 };

const installer = Buffer.from('synthetic inkstone installer bytes '.repeat(2000));
const installerSha = createHash('sha256').update(installer).digest('hex');
const DOWNLOAD_PATH = '/Holly-Cloud/Inkstone/-/releases/download/v' + nextVersion + '/' + fileNameFor(nextVersion);
const downloadManifestFor = (base, version, notes) => ({
  ...manifestFor(version, notes),
  size: installer.length, sha256: installerSha,
  url: base + '/Holly-Cloud/Inkstone/-/releases/download/v' + version + '/' + fileNameFor(version),
});

function seedProfile(directory) {
  mkdirSync(directory, { recursive: true });
  const db = openStore(join(directory, 'writing.sqlite'));
  try { db.putSnapshot(JSON.stringify(seed), 0); } finally { db.close(); }
}

async function startStub() {
  const state = {
    behavior: { kind: '404' }, manifestRequests: 0, otherRequests: 0, downloadRequests: 0,
    download: { kind: 'ok', bytes: installer, chunks: 10, delayMs: 120 },
  };
  const sockets = new Set();
  const timers = new Set();
  const server = createServer((req, res) => {
    if (req.url !== '/update/latest.json') {
      state.otherRequests += 1;
      if (req.url === DOWNLOAD_PATH) {
        state.downloadRequests += 1;
        const behavior = state.download;
        if (behavior.kind === 'fail') { res.writeHead(500).end(); return; }
        const bytes = behavior.bytes;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length });
        const chunk = Math.max(1, Math.ceil(bytes.length / behavior.chunks));
        let offset = 0, closed = false;
        res.on('close', () => { closed = true; });
        const step = () => {
          if (closed || res.destroyed) return;
          const end = Math.min(offset + chunk, bytes.length);
          res.write(bytes.subarray(offset, end));
          offset = end;
          if (offset >= bytes.length) { res.end(); return; }
          const timer = setTimeout(() => { timers.delete(timer); step(); }, behavior.delayMs ?? 0);
          timers.add(timer);
        };
        step();
        return;
      }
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
    setDownload(download) { state.download = download; },
    close() {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      return new Promise((resolveClose) => server.close(resolveClose));
    },
  };
}

async function launch(profile, base, viewport = { width: 1424, height: 921 }) {
  const launched = await launchDesktop({
    root, profile, mode: 'app', timeout: 30000,
    env: cleanEnv({ INKSTONE_UPDATE_BASE_URL: base }),
  });
  launched.page.setDefaultTimeout(10000);
  await launched.page.setViewportSize(viewport);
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

async function assertConnectedStatusStyle(panel) {
  const status = panel.locator('[data-update-connection="connected"]');
  assert.equal(await status.count(), 1);
  assert.equal(await status.getAttribute('role'), 'status');
  assert.equal(await status.locator('.update-dot').getAttribute('aria-hidden'), 'true');
  assert.equal(await status.innerText(), '已连接更新服务');
  assert.equal(await status.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)', '状态行不再有整行浅绿胶囊');
  assert.equal(await status.evaluate((node) => getComputedStyle(node).fontSize), '13px');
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

test('启动检查成功：只显示有新版本标签，打开弹窗为轻量状态行、版本主标题与「更新」按钮，不自动下载', timeout, async () => {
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
    const headline = dialog.locator('.update-headline');
    assert.equal(await headline.getAttribute('aria-label'), '当前 v' + currentVersion + '，可更新到 v' + nextVersion);
    assert.equal(await headline.textContent(), 'v' + currentVersion + '→v' + nextVersion);
    assert.equal(await headline.locator('[aria-hidden="true"]').count(), 1);
    assert.doesNotMatch(text, /· 有新版本/u, '弹窗不再拼「· 有新版本」');
    assert.doesNotMatch(text, /云端 v/u, '版本主标题不再带云端文案');
    await assertConnectedStatusStyle(dialog);
    const meta = dialog.locator('.update-meta');
    assert.match(await meta.textContent(), /^安装包 117\.7 MB/);
    assert.equal(await meta.getAttribute('title'), fileNameFor(nextVersion));
    assert.ok((await meta.textContent()).includes('，文件名 ' + fileNameFor(nextVersion)), '文件名保留在 title 与读屏文本');
    assert.equal(await meta.locator('.sr-only').count(), 1);
    assert.equal(await meta.evaluate((node) => { const copy = node.cloneNode(true); copy.querySelectorAll('.sr-only').forEach((item) => item.remove()); return copy.textContent; }), '安装包 117.7 MB', '文件名不作为独立可见行');
    assert.match(text, /示例更新说明/u);
    assert.match(text, /点击「更新」后开始下载，不自动下载或安装。/u);
    assert.doesNotMatch(text, /只在你点击|不会自动下载|下载更新包/u);
    const primary = dialog.locator('.dialog-actions .button.primary');
    assert.equal(await primary.innerText(), '更新');
    assert.equal(await primary.getAttribute('data-action'), 'update-download');
    assert.equal(await dialog.locator('.dialog-actions [data-action="update-download"]').count(), 1);
    assert.equal(await dialog.locator('.dialog-actions [data-action="update-install"]').count(), 0);
    const actionsText = await dialog.locator('.dialog-actions').innerText();
    assert.ok(actionsText.indexOf('点击「更新」后开始下载') < actionsText.indexOf('稍后'), '底部说明在按钮行上方');
    assert.equal(await dialog.locator('.update-notes-list li').count(), 1);
    assert.equal(await dialog.locator('[data-update-notes-toggle]').count(), 0, '仅 1 条短日志不显示展开按钮');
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
    assert.match(await panel.innerText(), /未能连接更新服务/u, '真实网络失败显示未能连接更新服务');
    assert.equal(await panel.locator('[data-update-connection="connected"]').count(), 0);
    const failed = panel.locator('[data-update-connection="failed"]');
    assert.equal(await failed.count(), 1);
    assert.equal(await failed.getAttribute('data-tone'), 'danger');
    assert.equal(await failed.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await failed.locator('.update-dot').getAttribute('aria-hidden'), 'true');
    assert.equal(await panel.locator('.form-error').count(), 1, '真实错误显示失败原因');
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 1, '失败面板提供重试');
    assert.match(await panel.innerText(), /重试/u);

    await panel.locator('.dialog-actions [data-action="close-dialog"]').click();
    await page.locator('.top-actions [data-action="model-settings"]').click();
    const failedSettings = page.locator('#dialog[open]');
    await failedSettings.locator('[data-update-cloud]').waitFor();
    const failedSummary = await failedSettings.locator('[data-update-cloud]').innerText();
    assert.match(failedSummary, /未能连接更新服务/u, '高级设置摘要同步显示连接失败');
    assert.match(failedSummary, /暂时限制访问/u);
    await page.keyboard.press('Escape');
    await page.locator('#dialog[open]').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '返回首页' }).click();
    await page.locator('.home').waitFor();

    stub.setBehavior({ kind: 'delayed', delay: 500 });
    const retryPanel = await checkFromSettings(page);
    await retryPanel.getByText('正在连接更新服务…', { exact: false }).waitFor({ timeout: 2000 });
    assert.equal(await retryPanel.locator('[data-action="update-download"]').count(), 0, '检查中不显示下载按钮');
    await retryPanel.locator('[data-action="update-download"]').waitFor({ timeout: 5000 });
    const text = await retryPanel.innerText();
    assert.equal(await retryPanel.locator('.update-headline').getAttribute('aria-label'), '当前 v' + currentVersion + '，可更新到 v' + nextVersion);
    assert.match(text, /已连接更新服务/u);
    assert.equal(await retryPanel.locator('.form-error').count(), 0, '重试成功后清除失败态');
    assert.ok(text.includes('示例更新说明'));
    assert.match(text, /点击「更新」后开始下载，不自动下载或安装。/u);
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

test('云端版本与当前相同：手动检查成功显示已是最新版本，高级设置摘要保持原文案', timeout, async () => {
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
    await panel.getByRole('heading', { name: '已是最新版本', exact: true }).waitFor();
    assert.equal(await panel.locator('.update-meta').innerText(), '当前 v' + currentVersion + ' · 云端 v' + currentVersion);
    const text = await panel.innerText();
    assert.match(text, /已连接更新服务/u);
    assert.doesNotMatch(text, /失败|连不上|不可用|重试/u);
    assert.equal(await panel.locator('.form-error').count(), 0);
    assert.equal(await panel.locator('.update-hint').count(), 0);
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 0, '成功无新版本不显示重试');
    assert.equal(await panel.locator('[data-action="update-download"]').count(), 0);
    assert.equal(await panel.locator('.dialog-actions button').count(), 1);
    await panel.locator('.dialog-actions [data-action="close-dialog"]').click();

    await page.locator('.top-actions [data-action="model-settings"]').click();
    const settings = page.locator('#dialog[open]');
    await settings.locator('[data-update-cloud]').waitFor();
    const settingsText = await settings.locator('[data-update-cloud]').innerText();
    assert.ok(settingsText.includes(summary), '高级设置摘要仍使用原 updateVersionLine 文案');
    assert.match(settingsText, /已连接更新服务/u, '高级设置摘要同步显示连接成功');
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('云端版本比当前旧：主标题已是最新版本，辅助行给版本号并说明无需更新', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest', manifest: manifestFor(olderVersion) });
  const profile = join(run, 'none-older');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    await page.locator('.home').waitFor();
    const panel = await checkFromSettings(page);
    await panel.getByRole('heading', { name: '已是最新版本', exact: true }).waitFor();
    assert.equal(await panel.locator('.update-meta').innerText(), '当前 v' + currentVersion + ' · 云端 v' + olderVersion);
    assert.equal(await panel.locator('.update-hint').innerText(), '云端版本较旧，无需更新。');
    const text = await panel.innerText();
    assert.match(text, /已连接更新服务/u);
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

test('云端尚无清单（404）为中性信息态，不显示 404 术语或失败重试；之后手动检查仍可发现新版本', timeout, async () => {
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
    await panel.getByRole('heading', { name: '云端暂无更新信息', exact: true }).waitFor();
    assert.equal(await panel.locator('.update-meta').innerText(), '当前 v' + currentVersion);
    assert.equal(await panel.locator('.update-hint').innerText(), '更新服务已响应，但还没有发布更新清单；当前版本可继续使用。');
    const text = await panel.innerText();
    assert.match(text, /已连接更新服务/u);
    assert.doesNotMatch(text, /404|失败|连不上|不可用|重试|错误/u);
    assert.equal(await panel.locator('.form-error').count(), 0);
    assert.equal(await panel.locator('[data-action="update-check"]').count(), 0);
    assert.equal(await panel.locator('[data-action="update-download"]').count(), 0);
    assert.equal(await panel.locator('.dialog-actions button').count(), 1);
    await panel.locator('.dialog-actions [data-action="close-dialog"]').click();

    stub.setBehavior({ kind: 'delayed', delay: 400, manifest: manifestFor(nextVersion) });
    await page.locator('.top-actions [data-action="model-settings"]').click();
    await page.locator('#dialog[open] [data-action="update-check"]').click();
    const nextPanel = page.locator('#dialog[open][data-update="1"]');
    await nextPanel.getByText('正在连接更新服务…', { exact: false }).waitFor({ timeout: 2000 });
    await nextPanel.locator('[data-action="update-download"]').waitFor({ timeout: 5000 });
    assert.equal(await nextPanel.locator('.update-headline').getAttribute('aria-label'), '当前 v' + currentVersion + '，可更新到 v' + nextVersion);
    assert.match(await nextPanel.innerText(), /已连接更新服务/u);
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

test('可更新日志：默认 1 条、展开全部 5 条/收起、键盘焦点保持、状态行无底色与文件名可访问', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest', manifest: manifestFor(nextVersion, notesFor(SHORT_NOTES)) });
  const profile = join(run, 'notes-expand');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    const panel = await checkFromSettings(page);
    const toggle = panel.locator('[data-update-notes-toggle]');
    await toggle.waitFor({ timeout: 10000 });
    assert.equal(await panel.locator('.update-notes-head h3').innerText(), '本次更新');
    assert.equal(await toggle.innerText(), '查看全部更新（5）');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.getAttribute('aria-controls'), 'update-notes-list');
    assert.equal(await panel.locator('#update-notes-list').count(), 1);
    assert.equal(await panel.locator('.update-notes-list li').count(), 1);
    assert.equal(await panel.locator('.update-notes-list li').first().innerText(), SHORT_NOTES[0]);
    assert.equal(await panel.locator('.update-notes-list').evaluate((node) => node.classList.contains('is-collapsed')), true);
    assert.equal(await panel.locator('.update-note-text').first().evaluate((node) => getComputedStyle(node).webkitLineClamp), '2');
    const collapsedText = await panel.innerText();
    for (const hiddenItem of SHORT_NOTES.slice(1)) assert.equal(collapsedText.includes(hiddenItem), false, '收起时只显示第 1 条');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), '稍后', '打开后焦点在默认操作区第一个按钮');
    await assertConnectedStatusStyle(panel);
    const status = panel.locator('.update-status');
    assert.equal(await status.getAttribute('data-tone'), 'ok');
    assert.equal(await status.evaluate((node) => getComputedStyle(node).borderRadius), '0px', '状态行不是胶囊圆角');
    const headline = panel.locator('.update-headline');
    assert.equal(await headline.getAttribute('aria-label'), '当前 v' + currentVersion + '，可更新到 v' + nextVersion);
    assert.equal(await headline.textContent(), 'v' + currentVersion + '→v' + nextVersion);
    assert.equal(await headline.locator('[aria-hidden="true"]').count(), 1);
    const meta = panel.locator('.update-meta');
    assert.match(await meta.textContent(), /^安装包 117\.7 MB/);
    assert.equal(await meta.getAttribute('title'), fileNameFor(nextVersion));
    assert.ok((await meta.textContent()).includes('，文件名 ' + fileNameFor(nextVersion)));
    assert.equal(await meta.locator('.sr-only').count(), 1);
    const panelBox = await panel.boundingBox();
    assert.ok(panelBox.width <= 470 && panelBox.x >= 0 && panelBox.x + panelBox.width <= 1424, '1424 视口内弹窗不横向溢出');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, '1424 视口无横向滚动');
    assert.equal(await panel.locator('.update-hint').innerText(), '点击「更新」后开始下载，不自动下载或安装。');
    const primary = panel.locator('.dialog-actions .button.primary');
    assert.equal(await primary.innerText(), '更新');
    assert.equal(await primary.getAttribute('data-action'), 'update-download');
    assert.equal(await panel.locator('.update-action-row .button').count(), 2);
    assert.equal(await panel.locator('.dialog-actions [data-action="close-dialog"]').innerText(), '稍后');

    await toggle.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.update-notes-list li').length === 5);
    assert.deepEqual(await panel.locator('.update-notes-list li').allInnerTexts(), SHORT_NOTES);
    assert.equal(await toggle.innerText(), '收起更新');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await panel.locator('.update-notes-list').evaluate((node) => node.classList.contains('is-collapsed')), false);
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-update-notes-toggle')), true, '展开后焦点留在按钮');

    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelectorAll('.update-notes-list li').length === 1);
    assert.equal(await panel.locator('.update-notes-list li').count(), 1);
    assert.equal(await toggle.innerText(), '查看全部更新（5）');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-update-notes-toggle')), true, '收起后焦点留在按钮');

    await toggle.click();
    await page.waitForFunction(() => document.querySelectorAll('.update-notes-list li').length === 5);
    await panel.locator('.dialog-head [data-action="close-dialog"]').click();
    await page.locator('#dialog[open]').waitFor({ state: 'detached' });
    await page.locator('.top-actions [data-action="model-settings"]').click();
    const reopenedSettings = page.locator('#dialog[open]');
    await reopenedSettings.waitFor();
    await reopenedSettings.locator('[data-action="update-check"]').click();
    const reopened = page.locator('#dialog[open][data-update="1"]');
    await reopened.waitFor();
    await reopened.locator('[data-update-notes-toggle]').waitFor({ timeout: 10000 });
    assert.equal(await reopened.locator('.update-notes-list li').count(), 1, '重新打开回到默认收起');
    assert.equal(await reopened.locator('[data-update-notes-toggle]').getAttribute('aria-expanded'), 'false');
    await page.keyboard.press('Escape');
    await page.locator('#dialog[open]').waitFor({ state: 'detached' });
    assert.equal(stub.state.otherRequests, 0, '未点击更新前不下载');
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('下载中、已就绪：进度条与提示、日志区隐藏、按钮与说明随状态切换', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest', manifest: downloadManifestFor(stub.base, nextVersion, notesFor(SHORT_NOTES)) });
  const profile = join(run, 'download-states');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    const panel = await checkFromSettings(page);
    await panel.locator('[data-update-notes-toggle]').waitFor({ timeout: 10000 });
    assert.equal(stub.state.otherRequests, 0);
    await panel.getByRole('button', { name: '更新', exact: true }).click();
    const progress = panel.locator('.update-progress');
    await progress.waitFor({ timeout: 15000 });
    assert.equal(stub.state.downloadRequests, 1);
    assert.equal(await panel.locator('.update-notes-section').count(), 0, '下载中不显示日志区');
    assert.equal(await panel.locator('[data-update-notes-toggle]').count(), 0);
    assert.match(await panel.locator('.update-progress-top').innerText(), /正在下载更新\s*\d+%/u);
    const track = panel.locator('.update-progress-track');
    assert.equal(await track.getAttribute('role'), 'progressbar');
    assert.equal(await track.getAttribute('aria-label'), '下载更新');
    assert.equal(await track.getAttribute('aria-valuemin'), '0');
    assert.equal(await track.getAttribute('aria-valuemax'), '100');
    const now = Number(await track.getAttribute('aria-valuenow'));
    assert.ok(now >= 0 && now <= 100);
    assert.match(await panel.locator('[data-update-progress]').innerText(), /^\d+%$/);
    assert.equal(await panel.locator('.update-sub').innerText(), '完成后校验安装包。');
    assert.equal(await panel.locator('.dialog-actions .button').count(), 1);
    assert.equal(await panel.locator('.dialog-actions .button').innerText(), '关闭');
    assert.equal(await panel.locator('.update-hint').count(), 0);
    assert.equal(await panel.locator('[data-action="update-install"]').count(), 0, '未就绪前不出现打开安装包');

    await panel.getByRole('button', { name: '打开安装包', exact: true }).waitFor({ timeout: 20000 });
    assert.equal(await panel.locator('.update-notes-section').count(), 0, '已就绪不显示日志区');
    assert.equal(await panel.locator('[data-update-notes-toggle]').count(), 0);
    assert.equal(await panel.locator('.update-callout.is-ok').innerText(), '安装包已下载并通过校验。');
    assert.equal(await panel.locator('.update-hint').innerText(), '点击「打开安装包」会启动安装程序；按安装程序的提示退出纸间即可完成更新。');
    assert.equal(await panel.locator('.dialog-actions [data-action="update-install"]').count(), 1);
    assert.equal(await panel.locator('.dialog-actions [data-action="update-download"]').count(), 0);
    assert.equal(await panel.locator('.dialog-actions .button').count(), 2);
    assert.equal(await panel.locator('.update-headline').getAttribute('aria-label'), '当前 v' + currentVersion + '，v' + nextVersion + ' 安装包已就绪');
    assert.equal(await panel.locator('.update-meta').getAttribute('title'), fileNameFor(nextVersion));
    await assertConnectedStatusStyle(panel);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('下载失败：隐藏日志区并显示原因、稍后与重新下载', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest', manifest: downloadManifestFor(stub.base, nextVersion, notesFor(SHORT_NOTES)) });
  stub.setDownload({ kind: 'fail' });
  const profile = join(run, 'download-failed');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    const panel = await checkFromSettings(page);
    await panel.locator('[data-update-notes-toggle]').waitFor({ timeout: 10000 });
    assert.equal(stub.state.otherRequests, 0);
    await panel.getByRole('button', { name: '更新', exact: true }).click();
    await panel.getByRole('button', { name: '重新下载', exact: true }).waitFor({ timeout: 15000 });
    assert.equal(await panel.locator('.update-notes-section').count(), 0, '下载失败不显示日志区');
    assert.equal(await panel.locator('[data-update-notes-toggle]').count(), 0);
    assert.equal(await panel.locator('.update-status').innerText(), '已连接更新服务');
    const error = panel.locator('.form-error');
    assert.equal(await error.count(), 1);
    assert.equal(await error.getAttribute('role'), 'alert');
    assert.match(await error.innerText(), /^下载没有完成：/u);
    assert.match(await error.innerText(), /500/u);
    assert.equal(await panel.locator('.update-hint').innerText(), '可以稍后重试，不会自动安装。');
    assert.equal(await panel.locator('.dialog-actions .button').count(), 2);
    assert.equal(await panel.locator('.dialog-actions [data-action="update-download"]').count(), 1);
    assert.equal(await panel.locator('.dialog-actions [data-action="update-install"]').count(), 0);
    assert.equal(stub.state.downloadRequests, 1);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('可更新但 notes 为空或只有标题：不渲染日志区、不显示占位或空白分隔线', timeout, async () => {
  for (const [tag, notes] of [['blank', '   '], ['title-only', '本次更新：']]) {
    const stub = await startStub();
    stub.setBehavior({ kind: 'manifest', manifest: manifestFor(nextVersion, notes) });
    const profile = join(run, 'notes-empty-' + tag);
    seedProfile(profile);
    let launched;
    try {
      launched = await launch(profile, stub.base);
      const panel = await checkFromSettings(launched.page);
      await panel.locator('[data-action="update-download"]').waitFor({ timeout: 10000 });
      assert.equal(await panel.locator('.update-notes-section').count(), 0, tag + ' 不渲染日志区');
      assert.equal(await panel.locator('[data-update-notes-toggle]').count(), 0);
      assert.doesNotMatch(await panel.innerText(), /本次更新|查看全部更新|暂无更新/u);
      assert.equal(await panel.locator('.update-hint').innerText(), '点击「更新」后开始下载，不自动下载或安装。');
      assert.equal(await panel.locator('.dialog-actions [data-action="update-download"]').count(), 1);
    } finally {
      if (launched) await stopApp(launched.app).catch(() => {});
      await stub.close();
    }
  }
});

test('窄窗 320px：弹窗与展开日志无横向溢出，展开按钮与底部按钮可达', timeout, async () => {
  const stub = await startStub();
  stub.setBehavior({ kind: 'manifest', manifest: manifestFor(nextVersion, notesFor(SHORT_NOTES)) });
  const profile = join(run, 'narrow-320');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    const panel = await checkFromSettings(page);
    await panel.locator('[data-update-notes-toggle]').waitFor({ timeout: 10000 });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.waitForTimeout(150);
    const overflow = () => page.evaluate(() => {
      const dialog = document.querySelector('#dialog[open][data-update="1"]');
      const body = dialog?.querySelector('.dialog-body');
      return {
        page: document.documentElement.scrollWidth - window.innerWidth,
        dialog: dialog ? dialog.scrollWidth - dialog.clientWidth : null,
        body: body ? body.scrollWidth - body.clientWidth : null,
      };
    });
    let gaps = await overflow();
    assert.ok(gaps.page <= 0 && gaps.dialog <= 0 && gaps.body <= 0, JSON.stringify(gaps));
    const toggle = panel.locator('[data-update-notes-toggle]');
    const toggleBox = await toggle.boundingBox();
    assert.ok(toggleBox.height >= 28 && toggleBox.x >= 0 && toggleBox.x + toggleBox.width <= 320);
    await toggle.click();
    await page.waitForFunction(() => document.querySelectorAll('.update-notes-list li').length === 5);
    gaps = await overflow();
    assert.ok(gaps.page <= 0 && gaps.dialog <= 0 && gaps.body <= 0, JSON.stringify(gaps));
    const buttons = panel.locator('.update-action-row .button');
    assert.equal(await buttons.count(), 2);
    for (let index = 0; index < 2; index += 1) {
      const box = await buttons.nth(index).boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= 320, '按钮不超出视口');
    }
    const panelBox = await panel.boundingBox();
    assert.ok(panelBox && panelBox.y >= 0 && panelBox.y + panelBox.height <= 640, '弹窗保持在视口内');
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

test('单条超长日志：默认 clamp 两行并显示查看全部更新（1），展开完整显示', timeout, async () => {
  const stub = await startStub();
  const longNote = '这是一条很长的更新说明，用来确认默认收起时只显示两行并在展开后完整显示全部内容。'.repeat(4);
  stub.setBehavior({ kind: 'manifest', manifest: manifestFor(nextVersion, notesFor([longNote])) });
  const profile = join(run, 'notes-single-long');
  seedProfile(profile);
  let launched;
  try {
    launched = await launch(profile, stub.base);
    const page = launched.page;
    const panel = await checkFromSettings(page);
    const toggle = panel.locator('[data-update-notes-toggle]');
    await toggle.waitFor({ timeout: 10000 });
    assert.equal(await toggle.innerText(), '查看全部更新（1）');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await panel.locator('.update-notes-list li').count(), 1);
    const note = panel.locator('.update-note-text');
    assert.equal(await note.evaluate((node) => getComputedStyle(node).webkitLineClamp), '2');
    assert.ok(await note.evaluate((node) => node.scrollHeight > node.clientHeight + 1), '超长单条在收起态被 2 行 clamp');
    await toggle.click();
    assert.equal(await toggle.innerText(), '收起更新');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await panel.locator('.update-notes-list li').count(), 1);
    assert.equal(await panel.locator('.update-note-text').innerText(), longNote);
    assert.ok(await panel.locator('.update-note-text').evaluate((node) => node.scrollHeight <= node.clientHeight + 1), '展开后完整可见不截断');
    await toggle.click();
    assert.equal(await toggle.innerText(), '查看全部更新（1）');
    assert.equal(await stub.state.otherRequests, 0);
  } finally {
    if (launched) await stopApp(launched.app).catch(() => {});
    await stub.close();
  }
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { macManifestPath, manifestPath, resolveUpdateSource } from '../src/desktop/update/config.mjs';
import { readManifest } from '../src/desktop/update/manifest.mjs';
import { createUpdateManager } from '../src/desktop/update/manager.mjs';
import { updatePlatformCopy } from '../src/workspace/update-notes.mjs';
import { advancedSettingsHtml, updateTone } from '../src/workspace/advanced-settings-view.js';

const VERSION = '0.3.12';
const macUrl = (version = VERSION, arch = 'arm64') => 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v' + version + '/Inkstone-' + version + '-mac-' + arch + '.dmg';
const winUrl = (version = VERSION) => 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v' + version + '/Inkstone-Setup-' + version + '-x64.exe';
const macManifest = (overrides = {}) => ({
  channel: 'stable', version: VERSION, platform: 'darwin', arch: 'arm64', url: macUrl(),
  size: 123456, sha256: 'a'.repeat(64), publishedAt: '2026-12-25T00:00:00.000Z', notes: 'Mac 更新',
  ...overrides,
});
const macRead = (extra = {}) => ({ channel: 'stable', currentVersion: '0.3.11', platform: 'darwin', arch: 'arm64', ...extra });

test('更新源：Mac 读取独立的 latest-mac.json，Windows 仍读取 latest.json', () => {
  const base = 'https://cnb.cool/Holly-Cloud/Inkstone/-/git/raw/main';
  assert.equal(resolveUpdateSource({}, 'win32').manifestUrl, base + manifestPath);
  assert.equal(resolveUpdateSource({}, 'darwin').manifestUrl, base + macManifestPath);
  assert.equal(resolveUpdateSource({ INKSTONE_UPDATE_BASE_URL: 'http://127.0.0.1:4321' }, 'darwin').manifestUrl, 'http://127.0.0.1:4321' + macManifestPath);
  assert.equal(resolveUpdateSource({ INKSTONE_UPDATE_BASE_URL: 'http://127.0.0.1:4321' }, 'darwin').allowLoopback, true);
  assert.equal(resolveUpdateSource({ INKSTONE_UPDATE_BASE_URL: 'https://example.test' }, 'darwin').allowLoopback, false);
});

test('Mac 清单：只匹配 darwin 当前架构的 DMG；缺资产与旧 Windows 清单优雅返回暂无', () => {
  const valid = readManifest(macManifest(), macRead());
  assert.equal(valid.state, 'available');
  assert.equal(valid.version, VERSION);
  assert.equal(valid.fileName, 'Inkstone-0.3.12-mac-arm64.dmg');
  assert.equal(valid.url, macUrl());
  assert.equal(valid.notes, 'Mac 更新');

  const shared = {
    channel: 'stable', version: VERSION, notes: '共用清单',
    assets: { 'darwin-arm64': { url: macUrl(), size: 321, sha256: 'b'.repeat(64) } },
  };
  assert.equal(readManifest(shared, macRead()).fileName, 'Inkstone-0.3.12-mac-arm64.dmg');
  const wrongArch = readManifest(shared, macRead({ arch: 'x64' }));
  assert.equal(wrongArch.state, 'none');
  assert.equal(wrongArch.noAsset, true);

  const onlyWinAsset = readManifest({ ...shared, assets: { 'win32-x64': { url: winUrl(), size: 1, sha256: 'c'.repeat(64) } } }, macRead());
  assert.equal(onlyWinAsset.state, 'none');
  assert.equal(onlyWinAsset.noAsset, true);

  const legacyWindows = readManifest({
    channel: 'stable', version: VERSION, url: winUrl(), size: 123, sha256: 'c'.repeat(64), notes: '旧 Windows 清单',
  }, macRead());
  assert.equal(legacyWindows.state, 'none');
  assert.equal(legacyWindows.noAsset, true);

  const same = readManifest(macManifest({ version: '0.3.11', url: macUrl('0.3.11') }), macRead());
  assert.equal(same.state, 'none');
  assert.equal(same.noAsset, undefined);
  const older = readManifest(macManifest({ version: '0.3.10', url: macUrl('0.3.10') }), macRead());
  assert.equal(older.state, 'none');
  assert.equal(older.noAsset, undefined);
});

test('Mac 清单：错误平台资产、错误文件名、非白名单主机、凭据/query/hash 与坏哈希一律拒绝', () => {
  const cases = [
    ['平台不是 macOS', macManifest({ platform: 'win32' })],
    ['指向 Windows exe', macManifest({ url: winUrl() })],
    ['指向另一架构的 DMG', macManifest({ url: macUrl(VERSION, 'x64') })],
    ['非白名单主机', macManifest({ url: macUrl().replace('cnb.cool', 'evil.example') })],
    ['旧 GitHub 主机', macManifest({ url: macUrl().replace('https://cnb.cool', 'https://github.com') })],
    ['非 HTTPS', macManifest({ url: macUrl().replace('https:', 'http:') })],
    ['带 query', macManifest({ url: macUrl() + '?download=1' })],
    ['带 hash', macManifest({ url: macUrl() + '#frag' })],
    ['带凭据', macManifest({ url: macUrl().replace('https://', 'https://user:pass@') })],
    ['sha256 非法', macManifest({ sha256: 'abc' })],
    ['大小非法', macManifest({ size: 0 })],
    ['声明文件名与架构不符', macManifest({ fileName: 'Inkstone-0.3.12-mac-x64.dmg' })],
    ['共用清单里的 Mac 资产指向 exe', { channel: 'stable', version: VERSION, notes: 'x', assets: { 'darwin-arm64': { url: winUrl(), size: 1, sha256: 'a'.repeat(64) } } }],
  ];
  for (const [name, payload] of cases) {
    const result = readManifest(payload, macRead());
    assert.equal(result.state, 'invalid', name);
    assert.equal(result.code, 'E_MANIFEST_INVALID', name);
  }
});

const dmg = Buffer.from('synthetic inkstone mac dmg placeholder');
const dmgSha = createHash('sha256').update(dmg).digest('hex');

async function serveMac({ version = '0.3.4', hash = dmgSha, size = dmg.length, manifest = null, manifestStatus = 200, downloadRedirect = null } = {}) {
  const hits = { manifest: 0, downloads: 0 };
  const server = createServer((req, res) => {
    if (req.url === '/update/latest-mac.json') {
      hits.manifest += 1;
      if (manifestStatus !== 200) { res.writeHead(manifestStatus).end(); return; }
      const base = 'http://127.0.0.1:' + server.address().port;
      const payload = manifest ?? {
        channel: 'stable', version, platform: 'darwin', arch: 'arm64',
        url: base + '/Holly-Cloud/Inkstone/-/releases/download/v' + version + '/Inkstone-' + version + '-mac-arm64.dmg',
        size, sha256: hash, publishedAt: '2026-12-25T00:00:00.000Z', notes: 'Mac 示例更新',
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.url.startsWith('/Holly-Cloud/Inkstone/-/releases/download/')) {
      hits.downloads += 1;
      if (downloadRedirect) { res.writeHead(302, { Location: downloadRedirect }).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': dmg.length });
      res.end(dmg);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { base: 'http://127.0.0.1:' + server.address().port, hits, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'inkstone-mac-update-'));
  return { directory, done: () => rm(directory, { recursive: true, force: true }) };
}

const managerFor = (base, directory, extra = {}) => createUpdateManager({
  version: '0.3.3', manifestUrl: base + '/update/latest-mac.json', platform: 'darwin', arch: 'arm64',
  allowLoopback: true, directory, log: () => {}, openPath: async () => '', ...extra,
});

test('Mac 更新流程：下载 DMG 校验通过后就绪，安装动作打开 DMG 文件', async () => {
  const { base, hits, close } = await serveMac();
  const { directory, done } = await scratch();
  const opened = [];
  try {
    const manager = managerFor(base, directory, { openPath: async (path) => { opened.push(path); return ''; } });
    const checked = await manager.check();
    assert.equal(checked.state, 'available');
    assert.equal(checked.platform, 'darwin');
    assert.equal(checked.fileName, 'Inkstone-0.3.4-mac-arm64.dmg');
    assert.equal(hits.downloads, 0, '检查不自动下载');
    const downloaded = await manager.download();
    assert.equal(downloaded.state, 'ready');
    assert.equal(downloaded.fileName, 'Inkstone-0.3.4-mac-arm64.dmg');
    assert.deepEqual(await readdir(directory), ['Inkstone-0.3.4-mac-arm64.dmg']);
    assert.equal((await readFile(join(directory, 'Inkstone-0.3.4-mac-arm64.dmg'))).equals(dmg), true);
    assert.equal(await manager.install(), true);
    assert.deepEqual(opened, [join(directory, 'Inkstone-0.3.4-mac-arm64.dmg')]);
  } finally { await close(); await done(); }
});

test('Mac 云端仅有 Windows 资产、旧 Windows 清单或 404：明确暂无 Mac 更新，不下载也不报连接失败', async () => {
  const windowsOnly = {
    channel: 'stable', version: '0.3.4', notes: '仅 Windows',
    assets: { 'win32-x64': { url: winUrl('0.3.4'), size: 1, sha256: 'a'.repeat(64) } },
  };
  const legacy = { channel: 'stable', version: '0.3.4', url: winUrl('0.3.4'), size: 1, sha256: 'a'.repeat(64), notes: '旧清单' };
  for (const manifest of [windowsOnly, legacy]) {
    const { base, hits, close } = await serveMac({ manifest });
    const { directory, done } = await scratch();
    try {
      const manager = managerFor(base, directory);
      const status = await manager.check();
      assert.equal(status.state, 'none');
      assert.equal(status.connected, true);
      assert.equal(status.noAsset, true);
      assert.equal(status.platform, 'darwin');
      assert.equal(hits.downloads, 0);
      await assert.rejects(manager.download(), (error) => /还没有可下载的更新/u.test(error.publicMessage));
    } finally { await close(); await done(); }
  }
  const { base, hits, close } = await serveMac({ manifestStatus: 404 });
  const { directory, done } = await scratch();
  try {
    const status = await managerFor(base, directory).check();
    assert.equal(status.state, 'none');
    assert.equal(status.empty, true);
    assert.equal(status.connected, true);
    assert.match(status.reason, /Mac 更新/u);
    assert.equal(hits.downloads, 0);
  } finally { await close(); await done(); }
});

test('Mac 旧版本清单：云端较旧或相同都显示已是最新，不提示更新', async () => {
  const { base, close } = await serveMac({ version: '0.3.2' });
  const { directory, done } = await scratch();
  try {
    const status = await managerFor(base, directory).check();
    assert.equal(status.state, 'none');
    assert.equal(status.older, true);
    assert.equal(status.cloudVersion, '0.3.2');
    assert.equal(status.noAsset, undefined);
  } finally { await close(); await done(); }
});

test('Mac 下载 size/SHA-256 校验失败与越界重定向：拒绝并清理临时文件', async () => {
  const tampered = (dmgSha[0] === 'a' ? 'b' : 'a') + dmgSha.slice(1);
  for (const [name, options, pattern] of [
    ['哈希错误', { hash: tampered }, /校验没通过/u],
    ['大小不符', { size: dmg.length + 20 }, /大小/u],
    ['重定向到白名单外', { downloadRedirect: 'https://evil.example/Inkstone-0.3.4-mac-arm64.dmg' }, /不允许的位置/u],
  ]) {
    const { base, close } = await serveMac(options);
    const { directory, done } = await scratch();
    try {
      const manager = managerFor(base, directory);
      await manager.check();
      await assert.rejects(manager.download(), (error) => pattern.test(error.publicMessage), name);
      assert.deepEqual(await readdir(directory), [], name + ' 失败后清理临时文件');
      assert.equal((await manager.status()).state, 'failed', name);
    } finally { await close(); await done(); }
  }
});

test('Mac 清单出现错误平台资产：判为清单不可用，不发起下载', async () => {
  const { base, hits, close } = await serveMac({ manifest: macManifest({ url: winUrl('0.3.4'), version: '0.3.4' }) });
  const { directory, done } = await scratch();
  try {
    const status = await managerFor(base, directory).check();
    assert.equal(status.state, 'error');
    assert.equal(status.code, 'E_MANIFEST_INVALID');
    assert.equal(status.connected, true);
    assert.equal(hits.downloads, 0);
  } finally { await close(); await done(); }
});

test('Mac 更新面板文案与高级设置入口可按平台验证，Windows 文案保持原样', () => {
  const mac = updatePlatformCopy('darwin');
  assert.equal(mac.readyAction, '打开 DMG');
  assert.equal(mac.readyChip, '新版本已就绪 · 打开 DMG');
  assert.match(mac.readyHint, /应用程序/u);
  assert.match(mac.readyHint, /右键/u);
  assert.match(mac.installNotice, /应用程序/u);
  assert.match(mac.installNotice, /正文已保存/u);
  assert.equal(mac.emptyHeadline, '暂无 Mac 更新');
  assert.equal(mac.noAssetHeadline, '暂无 Mac 更新');
  assert.match(mac.noAssetHint, /适用于这台 Mac/u);

  const win = updatePlatformCopy('win32');
  assert.equal(win.readyAction, '打开安装包');
  assert.equal(win.readyChip, '新版本已就绪 · 打开安装包');
  assert.equal(win.readyHint, '点击「打开安装包」会启动安装程序；按安装程序的提示退出纸间即可完成更新。');
  assert.equal(win.installNotice, '安装程序已启动。按它的提示退出纸间即可完成更新；正文已保存。');
  assert.equal(win.emptyHeadline, '云端暂无更新信息');

  const macSettings = advancedSettingsHtml({
    currentVersion: '0.3.15', versionLine: '已连接更新服务 · 云端暂无 Mac 更新',
    updateState: { state: 'idle', currentVersion: '0.3.15', platform: 'darwin' },
  });
  assert.equal((macSettings.match(/data-action="update-check"/gu) || []).length, 1, 'Mac 显示检查更新');
  assert.match(macSettings, /已连接更新服务 · 云端暂无 Mac 更新/u);
  const unsupported = advancedSettingsHtml({
    currentVersion: '0.3.15', versionLine: '此版本不提供应用内更新。',
    updateState: { state: 'unsupported', currentVersion: '0.3.15', message: '此版本不提供应用内更新。' },
  });
  assert.doesNotMatch(unsupported, /data-action="update-check"/u, '未知平台仍隐藏检查更新');
  assert.equal(updateTone({ state: 'none', noAsset: true }), 'neutral');
});

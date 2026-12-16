import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareVersions } from '../src/desktop/update/manifest.mjs';
import { createUpdateManager } from '../src/desktop/update/manager.mjs';

// 合成安装包与合成清单：不读真实安装包、不连真实更新服务。
const installer = Buffer.from('synthetic inkstone installer placeholder');
const sha = createHash('sha256').update(installer).digest('hex');

async function serve({ version = '0.3.4', hash = sha, size = installer.length, downloadRedirect = null } = {}) {
  const hits = { manifest: 0, downloads: 0 };
  const server = createServer((req, res) => {
    if (req.url.startsWith('/update/latest.json')) {
      hits.manifest += 1;
      const fileName = 'Inkstone-Setup-' + version + '-x64.exe';
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        channel: 'stable', version,
        url: 'http://127.0.0.1:' + server.address().port + '/Holly-cloud/Inkstone/releases/download/v' + version + '/' + fileName,
        size, sha256: hash, publishedAt: '2026-12-11T00:00:00.000Z', notes: '示例更新说明',
      }));
      return;
    }
    if (req.url.startsWith('/Holly-cloud/Inkstone/releases/download/')) {
      hits.downloads += 1;
      if (downloadRedirect) {
        res.writeHead(302, { Location: downloadRedirect }).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': installer.length });
      res.end(installer);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { base: 'http://127.0.0.1:' + server.address().port, hits, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'inkstone-update-'));
  return { directory, done: () => rm(directory, { recursive: true, force: true }) };
}

const managerFor = (base, directory, extra = {}) => createUpdateManager({
  version: '0.3.3', manifestUrl: base + '/update/latest.json', allowLoopback: true, directory,
  log: () => {}, openPath: async () => '', ...extra,
});

test('静默检查：清单 0.3.4、当前 0.3.3 → 有更新，且未发生下载', async () => {
  const { base, hits, close } = await serve();
  const { directory, done } = await scratch();
  try {
    const manager = managerFor(base, directory);
    const status = await manager.check();
    assert.equal(status.state, 'available');
    assert.equal(status.version, '0.3.4');
    assert.equal(status.cloudVersion, '0.3.4');
    assert.equal(status.notes, '示例更新说明');
    assert.equal(hits.manifest, 1);
    assert.equal(hits.downloads, 0, '只提示，不自动下载');
    assert.deepEqual(await readdir(directory), [], '检查不应留下任何文件');
    await assert.rejects(manager.install(), (error) => error.publicMessage === '还没有下载完成的更新。');
  } finally { await close(); await done(); }
});

test('清单版本与当前版本相同 → 不提示更新', async () => {
  const { base, hits, close } = await serve({ version: '0.3.3' });
  const { directory, done } = await scratch();
  try {
    const status = await managerFor(base, directory).check();
    assert.equal(status.state, 'none');
    assert.equal(status.version, '0.3.3');
    assert.equal(status.cloudVersion, '0.3.3');
    assert.equal(status.currentVersion, '0.3.3');
    assert.equal(status.code, undefined);
    assert.equal(status.older, undefined);
    assert.equal(hits.downloads, 0);
  } finally { await close(); await done(); }
});

test('哈希正确：下载后校验通过、文件落地，安装交给系统打开', async () => {
  const { base, hits, close } = await serve();
  const { directory, done } = await scratch();
  const opened = [];
  try {
    const manager = managerFor(base, directory, { openPath: async (path) => { opened.push(path); return ''; } });
    await manager.check();
    const status = await manager.download();
    assert.equal(status.state, 'ready');
    assert.deepEqual(await readdir(directory), ['Inkstone-Setup-0.3.4-x64.exe']);
    assert.equal(hits.downloads, 1);
    assert.equal(await manager.install(), true);
    assert.deepEqual(opened, [join(directory, 'Inkstone-Setup-0.3.4-x64.exe')]);
  } finally { await close(); await done(); }
});

test('哈希对不上：拒绝安装、给出人能读懂的提示，不留临时文件', async () => {
  const tampered = (sha[0] === 'a' ? 'b' : 'a') + sha.slice(1);
  const { base, close } = await serve({ hash: tampered });
  const { directory, done } = await scratch();
  try {
    const manager = managerFor(base, directory);
    await manager.check();
    await assert.rejects(manager.download(), (error) => /校验没通过/u.test(error.publicMessage));
    assert.deepEqual(await readdir(directory), [], '失败后删除 .part，不留半截文件');
    assert.equal((await manager.status()).state, 'failed');
    assert.match((await manager.status()).reason, /校验没通过/u);
  } finally { await close(); await done(); }
});

test('大小对不上：拒绝并删掉半截文件', async () => {
  const { base, close } = await serve({ size: installer.length + 20 });
  const { directory, done } = await scratch();
  try {
    const manager = managerFor(base, directory);
    await manager.check();
    await assert.rejects(manager.download(), (error) => /大小/u.test(error.publicMessage));
    assert.deepEqual(await readdir(directory), []);
  } finally { await close(); await done(); }
});

test('连不上服务：静默降级成 error，不抛给启动流程', async () => {
  const { directory, done } = await scratch();
  const lines = [];
  try {
    const manager = createUpdateManager({
      version: '0.3.3', manifestUrl: 'http://127.0.0.1:1/update/latest.json', allowLoopback: true,
      directory, log: (line) => lines.push(line), timeouts: { directMs: 2000 },
    });
    const status = await manager.check();
    assert.equal(status.state, 'error');
    assert.match(status.reason, /连不上/u);
    assert.equal(lines.length, 1, '日志里留一条');
  } finally { await done(); }
});

test('不是 HTTPS 的公网地址不请求；版本比较拒绝预发布后缀', async () => {
  const { directory, done } = await scratch();
  let called = false;
  try {
    const manager = createUpdateManager({
      version: '0.3.3', manifestUrl: 'http://example.com/update/latest.json', directory,
      log: () => {}, fetchImpl: async () => { called = true; },
    });
    const status = await manager.check();
    assert.equal(status.state, 'error');
    assert.equal(status.code, 'E_SOURCE_URL');
    assert.equal(called, false);
  } finally { await done(); }
  assert.equal(compareVersions('0.3.4', '0.3.3'), 1);
  assert.equal(compareVersions('0.3.3', '0.3.3'), 0);
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('v0.3.4', '0.3.3'), 1);
  assert.equal(compareVersions('0.3.4-beta.1', '0.3.3'), null);
  assert.equal(compareVersions('0.3.4+build.1', '0.3.3'), null);
  assert.equal(compareVersions('next', '0.3.3'), null);
});

test('下载重定向到非 GitHub 白名单地址被拒绝并清理临时文件', async () => {
  const { base, hits, close } = await serve({ downloadRedirect: 'https://evil.example/Inkstone-Setup-0.3.4-x64.exe' });
  const { directory, done } = await scratch();
  try {
    const manager = managerFor(base, directory);
    await manager.check();
    await assert.rejects(manager.download(), (error) => /不允许的位置/u.test(error.publicMessage));
    assert.equal(hits.downloads, 1);
    assert.deepEqual(await readdir(directory), []);
    assert.equal((await manager.status()).state, 'failed');
  } finally { await close(); await done(); }
});

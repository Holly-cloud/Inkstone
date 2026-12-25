import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLatestManifest, buildMacManifest, macFileName, manifestForFile, manifestForMacFile } from '../tools/release/make-latest.mjs';
import { resolveToken } from '../tools/release/publish-cnb.mjs';

test('发布清单生成：字段完整，URL 与文件名匹配版本', () => {
  const manifest = buildLatestManifest({
    version: '0.3.12', size: 123456789, sha256: 'A'.repeat(64), notes: '  更新说明  ',
    publishedAt: '2026-12-16T12:00:00.000Z',
  });
  assert.deepEqual(manifest, {
    channel: 'stable', version: '0.3.12',
    url: 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe',
    size: 123456789, sha256: 'a'.repeat(64),
    publishedAt: '2026-12-16T12:00:00.000Z', notes: '更新说明',
  });
  assert.throws(() => buildLatestManifest({ version: '0.3.12-beta.1', size: 1, sha256: 'a'.repeat(64) }), /正式版本/u);
  assert.throws(() => buildLatestManifest({ version: '0.3.12', size: 0, sha256: 'a'.repeat(64) }), /大小/u);
  assert.throws(() => buildLatestManifest({ version: '0.3.12', size: 1, sha256: 'abc' }), /SHA-256/u);
  assert.throws(() => buildLatestManifest({ version: '0.3.12', size: 1, sha256: 'a'.repeat(64), publishedAt: 'not-a-date' }), /发布时间/u);
});

test('发布清单生成：从合成安装包读取大小并计算 SHA-256', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'inkstone-release-'));
  try {
    const file = join(directory, 'Inkstone-Setup-0.3.12-x64.exe');
    const content = Buffer.from('synthetic installer bytes');
    await writeFile(file, content);
    const manifest = await manifestForFile({
      file, version: '0.3.12', notes: '说明', publishedAt: '2026-12-16T12:00:00.000Z',
    });
    assert.equal(manifest.size, content.length);
    assert.equal(manifest.sha256, createHash('sha256').update(content).digest('hex'));
    const wrongName = join(directory, 'Inkstone-Setup-0.3.11-x64.exe');
    await writeFile(wrongName, content);
    await assert.rejects(manifestForFile({ file: wrongName, version: '0.3.12' }), /文件名必须是/u);
    await assert.rejects(manifestForFile({ file, version: '0.3.13' }), /文件名必须是/u);
    await assert.rejects(manifestForFile({ file: join(directory, 'missing', 'Inkstone-Setup-0.3.12-x64.exe'), version: '0.3.12' }));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('CNB 发布令牌只从环境变量或未跟踪文件读取', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'inkstone-release-token-'));
  try {
    const envFile = join(directory, '.env.cnb.local');
    assert.equal(resolveToken({}, join(directory, 'missing')), '');
    assert.equal(resolveToken({ CNB_TOKEN: '  env-token  ' }, envFile), 'env-token');
    await writeFile(envFile, '# local secret\nOTHER=1\nCNB_TOKEN="file-token"\n', 'utf8');
    assert.equal(resolveToken({}, envFile), 'file-token');
    assert.equal(resolveToken({ CNB_TOKEN: 'env-token' }, envFile), 'env-token');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Mac 发布清单生成：独立 latest-mac 字段、DMG 文件名绑定版本与架构', async () => {
  const manifest = buildMacManifest({
    version: '0.3.12', arch: 'arm64', size: 234567890, sha256: 'B'.repeat(64), notes: '  Mac 说明  ',
    publishedAt: '2026-12-25T08:00:00.000Z',
  });
  assert.deepEqual(manifest, {
    channel: 'stable', version: '0.3.12', platform: 'darwin', arch: 'arm64',
    url: 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v0.3.12/Inkstone-0.3.12-mac-arm64.dmg',
    size: 234567890, sha256: 'b'.repeat(64),
    publishedAt: '2026-12-25T08:00:00.000Z', notes: 'Mac 说明',
  });
  assert.equal(macFileName({ version: '0.3.12', arch: 'x64' }), 'Inkstone-0.3.12-mac-x64.dmg');
  assert.throws(() => buildMacManifest({ version: '0.3.12-beta.1', arch: 'arm64', size: 1, sha256: 'a'.repeat(64) }), /正式版本/u);
  assert.throws(() => buildMacManifest({ version: '0.3.12', arch: '../evil', size: 1, sha256: 'a'.repeat(64) }), /架构/u);
  assert.throws(() => buildMacManifest({ version: '0.3.12', arch: 'arm64', size: 0, sha256: 'a'.repeat(64) }), /大小/u);
  assert.throws(() => buildMacManifest({ version: '0.3.12', arch: 'arm64', size: 1, sha256: 'abc' }), /SHA-256/u);
  assert.throws(() => buildMacManifest({ version: '0.3.12', arch: 'arm64', size: 1, sha256: 'a'.repeat(64), publishedAt: 'bad' }), /发布时间/u);

  const directory = await mkdtemp(join(tmpdir(), 'inkstone-release-mac-'));
  try {
    const content = Buffer.from('synthetic macOS dmg bytes');
    const file = join(directory, 'Inkstone-0.3.12-mac-arm64.dmg');
    await writeFile(file, content);
    const fromFile = await manifestForMacFile({
      file, version: '0.3.12', arch: 'arm64', notes: '说明', publishedAt: '2026-12-25T08:00:00.000Z',
    });
    assert.equal(fromFile.platform, 'darwin');
    assert.equal(fromFile.arch, 'arm64');
    assert.equal(fromFile.size, content.length);
    assert.equal(fromFile.sha256, createHash('sha256').update(content).digest('hex'));
    const wrongArch = join(directory, 'Inkstone-0.3.12-mac-x64.dmg');
    await writeFile(wrongArch, content);
    await assert.rejects(manifestForMacFile({ file: wrongArch, version: '0.3.12', arch: 'arm64' }), /文件名必须是/u);
    await assert.rejects(manifestForMacFile({ file, version: '0.3.12', arch: 'x64' }), /文件名必须是/u);
    await assert.rejects(manifestForMacFile({ file: join(directory, 'Inkstone-0.3.13-mac-arm64.dmg'), version: '0.3.12' }));

    const script = fileURLToPath(new URL('../tools/release/publish-cnb.mjs', import.meta.url));
    const secret = 'synthetic-secret-token-do-not-print';
    const macDry = spawnSync(process.execPath, [
      script, '--mac', '--arch', 'arm64', '--version', '0.3.12', '--file', file, '--notes', 'Mac 说明', '--dry-run',
    ], { encoding: 'utf8', env: { ...process.env, CNB_TOKEN: secret } });
    assert.equal(macDry.status, 0, macDry.stderr || macDry.stdout);
    assert.match(macDry.stdout, /darwin-arm64/u);
    assert.match(macDry.stdout, /Inkstone-0\.3\.12-mac-arm64\.dmg/u);
    assert.match(macDry.stdout, /update\/latest-mac\.json/u);
    assert.match(macDry.stdout, /试运行/u);
    assert.doesNotMatch(macDry.stdout + macDry.stderr, new RegExp(secret, 'u'), 'dry-run 不打印令牌');

    const exe = join(directory, 'Inkstone-Setup-0.3.12-x64.exe');
    await writeFile(exe, content);
    const winDry = spawnSync(process.execPath, [
      script, '--version', '0.3.12', '--file', exe, '--notes', 'Windows 说明', '--dry-run',
    ], { encoding: 'utf8', env: { ...process.env, CNB_TOKEN: secret } });
    assert.equal(winDry.status, 0, winDry.stderr || winDry.stdout);
    assert.match(winDry.stdout, /win32-x64/u);
    assert.match(winDry.stdout, /Inkstone-Setup-0\.3\.12-x64\.exe/u);
    assert.match(winDry.stdout, /update\/latest\.json/u);
    assert.doesNotMatch(winDry.stdout + winDry.stderr, new RegExp(secret, 'u'), 'Windows 流程兼容且 dry-run 不打印令牌');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

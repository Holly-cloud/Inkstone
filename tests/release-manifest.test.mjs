import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildLatestManifest, manifestForFile } from '../tools/release/make-latest.mjs';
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

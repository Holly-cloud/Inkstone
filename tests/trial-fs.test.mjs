// 试用目录的文件系统安全检查：路径上不能有链接（含父路径），数据库与旁路文件不能是链接或硬链接。
// 用到的目录、联接与硬链接都建在工作区内的临时目录里，指向的也是工作区内的假目标；不碰正式数据目录。
import assert from 'node:assert/strict';
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { inspectStoreFiles, inspectTrialPath } from '../src/desktop/trial/files.mjs';

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)));
const { dir: CASE, cleanup } = trialTemp(REPO, 'trial-unit-fs-');
const ROOT = join(CASE, 'workspace');
mkdirSync(ROOT);
test.after(cleanup);

// 目录联接不需要额外权限；文件符号链接在本机可能因为权限失败，那种情况跳过。
function junction(target, link) {
  mkdirSync(target, { recursive: true });
  if (!existsSync(link)) symlinkSync(target, link, 'junction');
  return link;
}

test('工作区内的普通目录通过；还不存在的子目录也通过（后面由我们创建）', () => {
  const plain = join(ROOT, 'plain');
  mkdirSync(plain, { recursive: true });
  const existing = inspectTrialPath(ROOT, plain);
  assert.equal(existing.ok, true, JSON.stringify(existing));
  assert.equal(existing.realTarget, plain);
  const missing = inspectTrialPath(ROOT, join(ROOT, 'plain', 'deep', 'deeper'));
  assert.equal(missing.ok, true, JSON.stringify(missing));
  assert.equal(missing.realTarget, join(ROOT, 'plain', 'deep', 'deeper'));
  assert.equal(missing.existing, plain);
});

test('目标本身是目录联接：拒绝', () => {
  const target = join(ROOT, 'link-target');
  const link = junction(target, join(ROOT, 'link-self'));
  const result = inspectTrialPath(ROOT, link);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'link');
  assert.equal(result.detail, link);
});

test('父路径上有目录联接：拒绝（真实目标会落到联接指向的地方）', () => {
  const target = join(CASE, 'parent-target');
  const link = junction(target, join(ROOT, 'link-parent'));
  const result = inspectTrialPath(ROOT, join(link, 'sub', 'deeper'));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'link');
  assert.equal(result.detail, link);
});

test('不在工作区内的路径：拒绝，且不做任何文件系统操作', () => {
  const outside = join(CASE, 'outside-profile');
  const result = inspectTrialPath(ROOT, outside);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'outside-root');
  const sibling = join(CASE, 'workspace-sibling', 'profile');
  assert.equal(inspectTrialPath(ROOT, sibling).code, 'outside-root');
  assert.equal(inspectTrialPath(ROOT, ROOT).code, 'outside-root', '工作区根本身不算专用目录');
});

test('工作区根本身解析不出来：拒绝', () => {
  const result = inspectTrialPath(join(ROOT, 'no-such-root'), join(ROOT, 'no-such-root', 'p'));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'root-unusable');
});

test('数据库与旁路文件：普通文件通过，缺失也通过', () => {
  const profile = join(ROOT, 'store-ok');
  mkdirSync(profile, { recursive: true });
  assert.equal(inspectStoreFiles(profile).ok, true, '空目录');
  writeFileSync(join(profile, 'writing.sqlite'), 'fake', 'utf8');
  writeFileSync(join(profile, 'writing.sqlite-wal'), 'fake', 'utf8');
  assert.equal(inspectStoreFiles(profile).ok, true, '普通文件');
});

test('数据库是硬链接：拒绝（打开它等于打开另一个文件）', () => {
  const profile = join(ROOT, 'store-hardlink');
  mkdirSync(profile, { recursive: true });
  const fake = join(ROOT, 'fake-db');
  writeFileSync(fake, 'fake', 'utf8');
  const db = join(profile, 'writing.sqlite');
  if (!existsSync(db)) linkSync(fake, db);
  assert.equal(lstatSync(db).nlink, 2);
  const result = inspectStoreFiles(profile);
  assert.equal(result.ok, false);
  assert.equal(result.problems[0].reason, 'hardlink');
  assert.equal(result.problems[0].file, db);
});

test('数据库位置是目录或目录联接：拒绝', () => {
  const profile = join(ROOT, 'store-not-file');
  mkdirSync(join(profile, 'writing.sqlite'), { recursive: true });
  const result = inspectStoreFiles(profile);
  assert.equal(result.ok, false);
  assert.equal(result.problems[0].reason, 'not-file');
  const linked = join(ROOT, 'store-link');
  mkdirSync(linked, { recursive: true });
  const target = join(ROOT, 'store-link-target');
  mkdirSync(target, { recursive: true });
  try {
    if (!existsSync(join(linked, 'writing.sqlite'))) symlinkSync(target, join(linked, 'writing.sqlite'), 'junction');
    const viaLink = inspectStoreFiles(linked);
    assert.equal(viaLink.ok, false);
    assert.equal(viaLink.problems[0].reason, 'link');
  } catch (error) {
    if (error?.code !== 'EPERM') throw error;
    // 本机不允许建文件级符号链接时，这一项由目录联接与硬链接两例覆盖。
  }
});

test('旁路文件是硬链接同样拒绝', () => {
  const profile = join(ROOT, 'store-wal-hardlink');
  mkdirSync(profile, { recursive: true });
  const fake = join(ROOT, 'fake-wal');
  writeFileSync(fake, 'fake', 'utf8');
  const wal = join(profile, 'writing.sqlite-wal');
  if (!existsSync(wal)) linkSync(fake, wal);
  const result = inspectStoreFiles(profile);
  assert.equal(result.ok, false);
  assert.equal(result.problems[0].reason, 'hardlink');
  assert.equal(readdirSync(profile).includes('writing.sqlite'), false, '测试不制造数据库本体');
});

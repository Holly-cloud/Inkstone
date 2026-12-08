import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { desktopDatabasePath } from '../src/desktop/storage/data-path.mjs';
import { openStore, storeVersion } from '../src/desktop/storage/store.mjs';
import { legacyStore } from './fixtures/legacy-store.mjs';

const root = fileURLToPath(new URL('./artifacts/', import.meta.url));
mkdirSync(root, { recursive: true });
const database = () => join(mkdtempSync(join(root, 'store-')), 'writing.sqlite');
const snapshot = JSON.stringify({ projects: [{ id: 'test', title: '潮汐档案', settings: { mode: 'quiet' } }], projectId: 'test' });
const backups = (path) => readdirSync(dirname(path)).filter((name) => name.startsWith('writing.sqlite.pre-v'));
const versionOf = (db) => db.prepare('PRAGMA user_version').get().user_version;

test('新库保持路径，重启恢复快照，主库缺失时不以空库替代', () => {
  const path = database();
  let store = openStore(path);
  assert.equal(store.getSnapshot(), null);
  store.putSnapshot(snapshot);
  store.close();
  store = openStore(path);
  assert.equal(store.getSnapshot(), snapshot);
  store.close();
  renameSync(path, path + '.fixture-held');
  assert.throws(() => openStore(path), /主数据库缺失/);
  assert.equal(existsSync(path), false);
});

const interruptFixture = fileURLToPath(new URL('./fixtures/interrupt-store.mjs', import.meta.url));

for (const [point, status] of [['allocated', 71], ['published', 72]]) {
  test('首次建库中断后可重试且以后不覆盖作品：' + point, () => {
    const path = database();
    const result = spawnSync(process.execPath, [interruptFixture, path, point], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, status, result.stderr || String(result.error ?? ''));
    assert.equal(existsSync(path + '.initialized'), false);
    const stages = readdirSync(dirname(path)).filter((name) => name.startsWith('writing.sqlite.init-'));
    assert.equal(stages.length, 1);
    if (point === 'allocated') {
      assert.equal(existsSync(path), false);
      assert.equal(statSync(join(dirname(path), stages[0])).size, 0);
    } else {
      assert.equal(statSync(path).nlink, 2);
    }
    let store = openStore(path);
    try { assert.equal(store.getSnapshot(), null); store.putSnapshot(snapshot); } finally { store.close(); }
    assert.equal(statSync(path).nlink, 1);
    for (let attempt = 0; attempt < 2; attempt++) {
      store = openStore(path);
      try { assert.equal(store.getSnapshot(), snapshot); } finally { store.close(); }
    }
    assert.equal(backups(path).length, 0);
  });
}

test('发布冲突不覆盖晚到的主库，也不接管普通硬链接或损坏文件', () => {
  const path = database();
  const result = spawnSync(process.execPath, [interruptFixture, path, 'collision'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 73, result.stderr || String(result.error ?? ''));
  assert.throws(() => openStore(path), /无法验证|not a database/);
  assert.equal(readFileSync(path, 'utf8'), 'existing fixture');
  const linked = database();
  const original = linked + '.fixture';
  legacyStore(original, snapshot).close();
  linkSync(original, linked);
  assert.throws(() => openStore(linked), /不是独立的普通文件/);
  assert.equal(statSync(linked).nlink, 2);
});

test('已有旧库升级只留作品快照，保留密文且重启不重复备份', () => {
  const path = database();
  const encrypted = Buffer.from('synthetic-ciphertext');
  legacyStore(path, snapshot, { encrypted }).close();
  for (let index = 0; index < 2; index++) {
    const store = openStore(path);
    assert.equal(store.getSnapshot(), snapshot);
    assert.deepEqual(Buffer.from(store.getCredential()), encrypted);
    store.close();
  }
  assert.equal(backups(path).length, 1);
  assert.equal(readFileSync(join(dirname(path), backups(path)[0]), 'utf8'), snapshot);
  const db = new DatabaseSync(path, { readOnly: true });
  try { assert.equal(versionOf(db), storeVersion); } finally { db.close(); }
});

test('阻塞升级提交会回滚原库，保留快照，释放锁后可重试', () => {
  const path = database();
  const reader = legacyStore(path, snapshot);
  try {
    reader.exec('BEGIN');
    assert.equal(reader.prepare('SELECT snapshot FROM workspace').get().snapshot, snapshot);
    assert.throws(() => openStore(path), /升级未完成/);
    assert.equal(versionOf(reader), 0);
    assert.equal(reader.prepare('SELECT snapshot FROM workspace').get().snapshot, snapshot);
    assert.equal(readFileSync(join(dirname(path), backups(path)[0]), 'utf8'), snapshot);
  } finally { reader.close(); }
  const store = openStore(path);
  try { assert.equal(store.getSnapshot(), snapshot); } finally { store.close(); }
  assert.equal(backups(path).length, 2);
});

test('未来版本、错误旧快照、空文件和孤立 WAL 均不回退为示例库', () => {
  for (const [value, options, message] of [[snapshot, { version: 99 }, /版本不受/], ['{}', {}, /无法验证/]]) {
    const path = database();
    legacyStore(path, value, options).close();
    const before = readFileSync(path);
    assert.throws(() => openStore(path), message);
    assert.deepEqual(readFileSync(path), before);
    assert.equal(backups(path).length, 0);
  }
  const empty = database();
  writeFileSync(empty, '');
  assert.throws(() => openStore(empty), /文件为空/);
  assert.equal(readFileSync(empty).length, 0);
  const missing = database();
  writeFileSync(missing + '-wal', 'fixture');
  assert.throws(() => openStore(missing), /主数据库缺失/);
  assert.equal(existsSync(missing), false);
});

test('正常启动遵循 Electron 目录，另一个应用名目录有数据时禁止开空库', () => {
  const appData = dirname(database());
  const official = join(appData, '纸间');
  const alternate = join(appData, 'ink-desk-prototype');
  mkdirSync(official);
  mkdirSync(alternate);
  const established = join(alternate, 'writing.sqlite');
  assert.equal(desktopDatabasePath(official, appData, '纸间'), join(official, 'writing.sqlite'));
  legacyStore(established, snapshot).close();
  assert.throws(() => desktopDatabasePath(official, appData, '纸间'), /另一个应用名/);
  assert.equal(desktopDatabasePath(alternate, appData, 'ink-desk-prototype'), established);
  assert.equal(existsSync(join(official, 'writing.sqlite')), false);
});

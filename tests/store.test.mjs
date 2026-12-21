import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openStore, pruneBackups, storeVersion } from '../src/desktop/storage/store.mjs';
import { legacyStore } from './fixtures/legacy-store.mjs';

const root = fileURLToPath(new URL('./artifacts/', import.meta.url));
mkdirSync(root, { recursive: true });
const database = () => join(mkdtempSync(join(root, 'store-')), 'writing.sqlite');
const snapshot = JSON.stringify({ projects: [{ id: 'test', title: '潮汐档案', settings: { mode: 'quiet' } }], projectId: 'test' });
const savedSnapshot = (revision) => JSON.stringify({ ...JSON.parse(snapshot), schemaVersion: 2, revision });
const backups = (path) => readdirSync(dirname(path)).filter((name) => name.startsWith('writing.sqlite.pre-v'));
const versionOf = (db) => db.prepare('PRAGMA user_version').get().user_version;

test('新库保持路径，重启恢复快照，主库缺失时不以空库替代', () => {
  const path = database();
  let store = openStore(path);
  assert.equal(store.getSnapshot(), null);
  store.putSnapshot(snapshot, 0);
  store.close();
  store = openStore(path);
  assert.equal(store.getSnapshot(), savedSnapshot(1));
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
    try { assert.equal(store.getSnapshot(), null); store.putSnapshot(snapshot, 0); } finally { store.close(); }
    assert.equal(statSync(path).nlink, 1);
    for (let attempt = 0; attempt < 2; attempt++) {
      store = openStore(path);
      try { assert.equal(store.getSnapshot(), savedSnapshot(1)); } finally { store.close(); }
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

test('已有旧库升级只留作品快照，保留凭据字节并改名为明文列，重启不重复备份', () => {
  const path = database();
  const legacyBytes = Buffer.from('synthetic-legacy-bytes');
  legacyStore(path, snapshot, { encrypted: legacyBytes }).close();
  for (let index = 0; index < 2; index++) {
    const store = openStore(path);
    assert.equal(store.getSnapshot(), savedSnapshot(0));
    assert.deepEqual(Buffer.from(store.getCredential()), legacyBytes);
    store.close();
  }
  assert.equal(backups(path).length, 1);
  assert.equal(readFileSync(join(dirname(path), backups(path)[0]), 'utf8'), snapshot);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(versionOf(db), storeVersion);
    assert.deepEqual(db.prepare('PRAGMA table_info(credentials)').all().map((row) => row.name), ['id', 'secret']);
  } finally { db.close(); }
});

test('阻塞升级提交会回滚原库，保留快照，释放锁后可重试', () => {
  const path = database();
  const reader = legacyStore(path, snapshot, { version: 1 });
  try {
    reader.exec('BEGIN');
    assert.equal(reader.prepare('SELECT snapshot FROM workspace').get().snapshot, snapshot);
    assert.throws(() => openStore(path), /升级未完成/);
    assert.equal(versionOf(reader), 1);
    assert.equal(reader.prepare('SELECT snapshot FROM workspace').get().snapshot, snapshot);
    assert.equal(readFileSync(join(dirname(path), backups(path)[0]), 'utf8'), snapshot);
  } finally { reader.close(); }
  const store = openStore(path);
  try { assert.equal(store.getSnapshot(), savedSnapshot(0)); } finally { store.close(); }
  assert.equal(backups(path).length, 1, '重试提交成功后清掉中断留下的孤儿快照');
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
  writeFileSync(missing + '.initialized', 'fixture');
  assert.throws(() => openStore(missing), /主数据库缺失/);
  assert.equal(existsSync(missing), false);
  writeFileSync(missing + '-wal', 'fixture');
  assert.throws(() => openStore(missing), /主数据库缺失/);
  assert.equal(existsSync(missing), false);
});

test('库已是当前版本时，缺 schemaVersion 的旧快照补齐后打开，字段损坏仍拒绝', () => {
  const bare = JSON.stringify({ ...JSON.parse(snapshot), revision: 7 });
  const path = database();
  legacyStore(path, bare, { version: storeVersion }).close();
  const store = openStore(path);
  try { assert.deepEqual(JSON.parse(store.getSnapshot()), { ...JSON.parse(bare), schemaVersion: storeVersion }); }
  finally { store.close(); }
  const db = new DatabaseSync(path, { readOnly: true });
  try { assert.equal(versionOf(db), storeVersion); } finally { db.close(); }
  assert.equal(backups(path).length, 0, '补齐版本号不是升级，不写旁路快照');

  const normal = database();
  const first = openStore(normal);
  try { assert.equal(first.putSnapshot(snapshot, 0), 1); } finally { first.close(); }
  const again = openStore(normal);
  try { assert.equal(again.getSnapshot(), savedSnapshot(1)); } finally { again.close(); }
  assert.equal(backups(normal).length, 0);

  for (const broken of [
    JSON.stringify({ ...JSON.parse(bare), projects: [{ id: 'test', updatedAt: '上个月' }] }),
    JSON.stringify({ ...JSON.parse(bare), revision: -1 }),
  ]) {
    const rejected = database();
    legacyStore(rejected, broken, { version: storeVersion }).close();
    assert.throws(() => openStore(rejected), /无法验证/);
    const kept = new DatabaseSync(rejected, { readOnly: true });
    try {
      assert.equal(versionOf(kept), storeVersion);
      assert.equal(kept.prepare('SELECT snapshot FROM workspace').get().snapshot, broken, '拒绝时不改动原快照');
    } finally { kept.close(); }
  }
});

test('升级成功后只留最近一份旁路快照，清理失败不阻断启动', () => {
  const path = database();
  const dir = dirname(path);
  const exact = (name) => /^writing\.sqlite\.pre-v\d+-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/u.test(name);
  const snapshots = () => readdirSync(dir).filter(exact);
  legacyStore(path, snapshot, { version: 1 }).close();
  for (const stamp of ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']) writeFileSync(join(dir, 'writing.sqlite.pre-v2-' + stamp + '.json'), '{}');
  const decoys = ['writing.sqlite.pre-v2-notes.txt', 'writing.sqlite.pre-v2-00000000-0000-4000-8000-000000000004.json.bak', 'other.sqlite.pre-v2-00000000-0000-4000-8000-000000000005.json'];
  for (const name of decoys) writeFileSync(join(dir, name), '{}');
  const store = openStore(path);
  try { assert.equal(store.getSnapshot(), savedSnapshot(0)); } finally { store.close(); }
  const left = snapshots();
  assert.equal(left.length, 1);
  assert.equal(readFileSync(join(dir, left[0]), 'utf8'), snapshot, '留下的是这次升级写的快照');
  for (const name of decoys) assert.equal(existsSync(join(dir, name)), true, name);

  assert.doesNotThrow(() => pruneBackups(join(dir, 'missing-dir', 'writing.sqlite')));
});

const legacy = {
  projects: [{ id: 'p', chapters: [
    { id: 'c2', body: '正文二', version: 8, referenceIds: ['legacy-orphan'], history: [{ id: 'v1', body: '旧正文' }], pendingDraft: { projectId: 'p', chapterId: 'c2', body: '待审' } },
    { id: 'c1', body: '正文一', unknown: { future: true } },
  ], rules: { items: [{ id: 'r', text: '规则' }] }, review: { unknown: [3, 2, 1] } }, { id: 'other', chapters: [] }],
  projectId: 'p', chapterId: 'c2', extensions: { untouched: true },
};

for (const [label, value, encrypted] of [
  ['有凭据', JSON.stringify(legacy), Buffer.from('fixture-ciphertext')],
  ['无凭据', JSON.stringify(legacy), undefined],
  ['空快照', null, undefined],
]) test('v1 升级：' + label, () => {
  const path = database();
  legacyStore(path, value, { version: 1, encrypted }).close();
  const store = openStore(path);
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try { assert.equal(versionOf(db), 2); } finally { db.close(); }
    assert.equal(readFileSync(join(dirname(path), backups(path)[0]), 'utf8'), value ?? 'null');
    assert.deepEqual(JSON.parse(store.getSnapshot()), value === null ? null : { ...legacy, schemaVersion: 2, revision: 0 });
    assert.deepEqual(store.getCredential() ? Buffer.from(store.getCredential()) : null, encrypted ?? null);
  } finally { store.close(); }
});

test('v1 迁移读到 WAL 中未检查点提交的数据，保留未知大整数', () => {
  const path = database();
  const writer = legacyStore(path, snapshot, { version: 1 });
  try {
    writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
    const latest = JSON.stringify(legacy).replace('"untouched":true', '"large":9007199254740993');
    const mainBefore = readFileSync(path);
    writer.prepare('UPDATE workspace SET snapshot=? WHERE id=1').run(latest);
    assert.deepEqual(readFileSync(path), mainBefore);
    const store = openStore(path);
    try {
      assert.equal(versionOf(writer), 2);
      assert.equal(readFileSync(join(dirname(path), backups(path)[0]), 'utf8'), latest);
      assert.match(store.getSnapshot(), /"large":9007199254740993/);
      assert.equal(JSON.parse(store.getSnapshot()).chapterId, 'c2');
    } finally { store.close(); }
  } finally { writer.close(); }
});

test('升级快照 fsync 失败不写入 v2，原库仍可读', () => {
  const path = database();
  legacyStore(path, snapshot, { version: 1 }).close();
  const child = spawnSync(process.execPath, [interruptFixture, path, 'backup-fsync'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 74, child.stderr);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(versionOf(db), 1);
    assert.equal(db.prepare('SELECT snapshot FROM workspace').get().snapshot, snapshot);
  } finally { db.close(); }
});

test('两个独立连接用 CAS 保存正文与检查点，过期快照不改动已落盘版本', () => {
  const path = database();
  const first = openStore(path);
  const second = openStore(path);
  try {
    assert.equal(first.putSnapshot(snapshot, 0), 1);
    const old = second.getSnapshot();
    const next = JSON.parse(old);
    next.projects[0].chapters = [{ id: 'c', body: '新正文', version: 1 }];
    next.projects[0].production = { checkpoints: [{ id: 'cp', scopeId: 'c', status: 'done' }] };
    assert.equal(first.putSnapshot(JSON.stringify(next)), 2);
    assert.throws(() => second.putSnapshot(old), /保存冲突.*重新读取/);
    assert.deepEqual(JSON.parse(second.getSnapshot()), { ...next, revision: 2 });
    const reread = JSON.parse(second.getSnapshot());
    reread.projects[0].title = '人工合并';
    assert.equal(second.putSnapshot(JSON.stringify(reread)), 3);
    assert.deepEqual(JSON.parse(first.getSnapshot()), { ...reread, revision: 3 });
  } finally { second.close(); first.close(); }
});

test('64 MiB 包含版本字段；恰好等于上限可读写，升级或保存超限保持原库', (t) => {
  const limit = 64 * 1024 * 1024;
  const prefix = snapshot.slice(0, -1) + ',"pad":"';
  const remaining = limit - Buffer.byteLength(prefix + '"}' + ',"schemaVersion":2,"revision":0');
  const fit = prefix + '界'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3) + '"}';
  const path = database();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  legacyStore(path, fit, { version: 1 }).close();
  const store = openStore(path);
  try {
    assert.equal(Buffer.byteLength(store.getSnapshot()), limit);
    assert.equal(store.putSnapshot(fit, 0), 1);
    const oversized = fit.replace(/"}$/, 'x"}');
    assert.throws(() => store.putSnapshot(oversized, 1), /容量限制/);
    assert.equal(JSON.parse(store.getSnapshot()).revision, 1);
    const badPath = join(dirname(path), 'oversized.sqlite');
    legacyStore(badPath, oversized, { version: 1 }).close();
    assert.throws(() => openStore(badPath), /升级未完成.*快照/);
    const db = new DatabaseSync(badPath, { readOnly: true });
    try {
      assert.equal(versionOf(db), 1);
      assert.ok(db.prepare('SELECT snapshot = ? AS unchanged FROM workspace').get(oversized).unchanged);
    } finally { db.close(); }
  } finally { store.close(); }
});

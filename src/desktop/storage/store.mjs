import { closeSync, fsyncSync, linkSync, lstatSync, openSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { inspectStoreFiles } from '../trial/files.mjs';

export const storeVersion = 2;

function stop(publicMessage) { throw Object.assign(new Error(publicMessage), { publicMessage }); }

function validRevision(value) { return Number.isSafeInteger(value) && value >= 0; }

function validateSnapshot(snapshot, current = false) {
  if (typeof snapshot !== 'string' || Buffer.byteLength(snapshot) > 64 * 1024 * 1024) throw new Error('工作区数据格式不正确或已达到容量限制。');
  const data = JSON.parse(snapshot);
  if (!Array.isArray(data?.projects) || (data.projects.length
    ? !data.projects.some((item) => typeof item?.id === 'string' && item.id && item.id === data.projectId)
    : data.projectId !== '' || data.chapterId !== '')) throw new Error('工作区数据不完整。');
  for (const book of data.projects) {
    if (!book || (book.lastChapterId !== undefined && (typeof book.lastChapterId !== 'string' || book.lastChapterId.length > 128)) ||
      (book.updatedAt !== undefined && (typeof book.updatedAt !== 'string' || book.updatedAt.length > 80 || !Number.isFinite(Date.parse(book.updatedAt))))) throw new Error('作品索引字段无效。');
  }
  if (current && (data.schemaVersion !== storeVersion || !validRevision(data.revision))) throw new Error('工作区快照版本或修订号无效。');
  return data;
}

function writeNewFile(path, text) {
  const fd = openSync(path, 'wx', 0o600);
  try { writeFileSync(fd, text, 'utf8'); fsyncSync(fd); }
  finally { closeSync(fd); }
}

// 旧版降级后保存的快照带 revision 却没有 schemaVersion：库已是当前版本时补上版本号继续打开，结构与字段仍按原规则校验。
function adoptUnversioned(db, snapshot) {
  let data;
  try { data = JSON.parse(snapshot); } catch { return snapshot; }
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.hasOwn(data, 'schemaVersion')) return snapshot;
  db.prepare("UPDATE workspace SET snapshot = json_set(snapshot, '$.schemaVersion', ?) WHERE id=1").run(storeVersion);
  return db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot;
}

// 升级提交后只留最近一份旁路快照；删除失败只记日志，不阻断启动，也不碰同目录的其它文件。
export function pruneBackups(path, keep = '') {
  const dir = dirname(path), prefix = basename(path) + '.pre-v';
  try {
    for (const entry of readdirSync(dir)) {
      if (entry === keep || !entry.startsWith(prefix)) continue;
      if (!/^\d+-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/u.test(entry.slice(prefix.length))) continue;
      const file = join(dir, entry);
      try {
        if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) unlinkSync(file);
      } catch (error) { console.warn('Inkstone 未删除旧升级快照 ' + entry + '：' + error.code); }
    }
  } catch (error) { console.warn('Inkstone 未清理旧升级快照：' + error.code); }
}

function upgrade(db, path, existing) {
  let backup;
  try {
    db.exec('BEGIN IMMEDIATE');
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version < 0 || version > storeVersion) stop('数据库版本不受此版 Inkstone 支持，请使用对应或更新版本。');
    if (!existing) {
      db.exec(`CREATE TABLE workspace (id INTEGER PRIMARY KEY CHECK (id = 1), snapshot TEXT NOT NULL CHECK (json_valid(snapshot))) STRICT;
        CREATE TABLE credentials (id INTEGER PRIMARY KEY CHECK (id = 1), encrypted BLOB NOT NULL) STRICT;`);
    }
    if (existing && db.prepare('PRAGMA quick_check').all().some((row) => row.quick_check !== 'ok')) stop('原数据库未通过完整性检查，已停止打开。');
    let snapshot = db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? null;
    if (snapshot !== null) {
      const current = version === storeVersion;
      if (current) snapshot = adoptUnversioned(db, snapshot);
      validateSnapshot(snapshot, current);
    }
    if (version < storeVersion) {
      if (existing) {
        const name = path + '.pre-v' + storeVersion + '-' + randomUUID() + '.json';
        writeNewFile(name, snapshot ?? 'null');
        backup = name;
        if (snapshot !== null) {
          // Compare the entire legacy payload, including references, without rounding unknown JSON numbers.
          db.prepare("UPDATE workspace SET snapshot = json_set(snapshot, '$.schemaVersion', 2, '$.revision', 0) WHERE id=1").run();
          const migrated = db.prepare("SELECT snapshot, json_remove(snapshot, '$.schemaVersion', '$.revision') = json_remove(?, '$.schemaVersion', '$.revision') AS preserved FROM workspace WHERE id=1").get(snapshot);
          if (!migrated?.preserved || validateSnapshot(migrated.snapshot, true).revision !== 0) throw new Error('旧作品数据未完整保留。');
        }
      }
      db.exec('PRAGMA user_version = ' + storeVersion);
    }
    db.exec('COMMIT');
    if (backup) pruneBackups(path, basename(backup));
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    if (error.publicMessage) throw error;
    stop(backup ? '数据库升级未完成。请保留原库和旁路文件。升级前的作品快照：' + backup : '数据库无法验证或升级，未启用工作区。请保留数据库和旁路文件。');
  }
}

export function storeFileExists(path) {
  try { lstatSync(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

export function hasStoreEvidence(dir, name = 'writing.sqlite') {
  try {
    return readdirSync(dir).some((entry) => {
      const file = process.platform === 'win32' ? entry.toLowerCase() : entry;
      return [name, name + '.initialized', name + '-wal', name + '-shm', name + '-journal'].includes(file) || file.startsWith(name + '.pre-v');
    });
  } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function publishNewStore(path) {
  const staged = path + '.init-' + randomUUID();
  closeSync(openSync(staged, 'wx', 0o600));
  const db = new DatabaseSync(staged);
  try {
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA trusted_schema = OFF;');
    upgrade(db, staged, false);
  } finally { db.close(); }
  if (hasStoreEvidence(dirname(path), basename(path))) stop('初始化期间发现已有工作区文件，未发布新库。请重新打开 Inkstone 检查。');
  linkSync(staged, path);
  unlinkSync(staged);
}

function finishInterruptedPublish(path, dir, name) {
  const published = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!published?.isFile() || published.nlink !== 2n || published.ino === 0n || published.size === 0n) return;
  const prefix = name + '.init-';
  for (const entry of readdirSync(dir)) {
    if (!entry.startsWith(prefix) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(entry.slice(prefix.length))) continue;
    const staged = join(dir, entry);
    const candidate = lstatSync(staged, { bigint: true, throwIfNoEntry: false });
    if (candidate?.isFile() && candidate.nlink === 2n && candidate.dev === published.dev && candidate.ino === published.ino) {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        db.exec('PRAGMA trusted_schema = OFF;');
        if (db.prepare('PRAGMA user_version').get().user_version !== storeVersion ||
            db.prepare('SELECT 1 FROM workspace LIMIT 1').get() ||
            db.prepare('SELECT 1 FROM credentials LIMIT 1').get()) return;
      } finally { db.close(); }
      unlinkSync(staged);
      return;
    }
  }
}

export function openStore(path) {
  const dir = dirname(path);
  const name = basename(path);
  const marker = name + '.initialized';
  const sidecars = ['-wal', '-shm', '-journal'].map((suffix) => name + suffix);
  const marked = storeFileExists(join(dir, marker));
  const names = [name, marker, ...sidecars];
  const inspection = inspectStoreFiles(dir, { names });
  if (!inspection.ok) {
    if (!marked && inspection.problems.length === 1 && inspection.problems[0].file === join(dir, name) && inspection.problems[0].reason === 'hardlink' && !sidecars.some((file) => storeFileExists(join(dir, file)))) {
      finishInterruptedPublish(path, dir, name);
    }
    if (!inspectStoreFiles(dir, { names }).ok) stop('数据库、标记或旁路文件不是独立的普通文件，请检查数据目录。');
  }
  const existing = storeFileExists(path);
  if (!existing && hasStoreEvidence(dir, name)) {
    stop('发现已有工作区的标记、升级快照或 SQLite 旁路文件，但主数据库缺失。Inkstone 不会创建空库。');
  }
  if (existing && lstatSync(path).size === 0) stop('数据库文件为空。Inkstone 不会用示例覆盖它。');
  if (!existing) publishNewStore(path);
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA synchronous = FULL; PRAGMA trusted_schema = OFF;');
    upgrade(db, path, true);
    db.exec('PRAGMA journal_mode = WAL;');
    if (!marked) writeNewFile(join(dir, marker), 'Zhijian workspace\n');
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    getSnapshot: () => db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? null,
    putSnapshot(snapshot, expectedRevision) {
      const data = validateSnapshot(snapshot);
      const expected = expectedRevision === undefined ? data.revision : expectedRevision;
      if (!validRevision(expected) || expected === Number.MAX_SAFE_INTEGER) stop('工作区修订号无效，请重新读取后重试。');
      if (data.schemaVersion !== undefined && data.schemaVersion !== storeVersion) stop('工作区快照版本不受支持。');
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = db.prepare("SELECT json_extract(snapshot, '$.revision') AS revision FROM workspace WHERE id=1").get();
        if ((current ? current.revision : 0) !== expected) stop('保存冲突：工作区已被更新，请重新读取并核对修改后重试。');
        const revision = expected + 1;
        const { next } = db.prepare("SELECT json_set(?, '$.schemaVersion', 2, '$.revision', CAST(? AS INTEGER)) AS next").get(snapshot, revision);
        if (validateSnapshot(next, true).revision !== revision) stop('工作区修订号无效，请重新读取后重试。');
        db.prepare('INSERT INTO workspace VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot').run(next);
        db.exec('COMMIT');
        return revision;
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch {}
        throw error;
      }
    },
    getCredential: () => db.prepare('SELECT encrypted FROM credentials WHERE id=1').get()?.encrypted ?? null,
    putCredential: (encrypted) => db.prepare('INSERT INTO credentials VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted').run(encrypted),
    removeCredential: () => db.prepare('DELETE FROM credentials WHERE id=1').run(),
    close: () => db.close(),
  };
}

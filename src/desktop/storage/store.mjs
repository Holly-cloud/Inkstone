import { closeSync, fsyncSync, linkSync, lstatSync, openSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { inspectStoreFiles } from '../trial/files.mjs';

export const storeVersion = 1;

function stop(publicMessage) { throw Object.assign(new Error(publicMessage), { publicMessage }); }

function validateSnapshot(snapshot) {
  if (typeof snapshot !== 'string' || Buffer.byteLength(snapshot) > 64 * 1024 * 1024) throw new Error('工作区数据格式不正确或已达到容量限制。');
  const data = JSON.parse(snapshot);
  if (!Array.isArray(data?.projects) || !data.projects.some((item) => item?.id === data.projectId)) throw new Error('工作区数据不完整。');
}

function writeNewFile(path, text) {
  const fd = openSync(path, 'wx', 0o600);
  try { writeFileSync(fd, text, 'utf8'); fsyncSync(fd); }
  finally { closeSync(fd); }
}

function upgrade(db, path, existing) {
  let backup;
  db.exec('BEGIN IMMEDIATE');
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version < 0 || version > storeVersion) stop('数据库版本不受此版纸间支持，请使用对应或更新版本。');
    if (!existing) {
      db.exec(`CREATE TABLE workspace (id INTEGER PRIMARY KEY CHECK (id = 1), snapshot TEXT NOT NULL CHECK (json_valid(snapshot))) STRICT;
        CREATE TABLE credentials (id INTEGER PRIMARY KEY CHECK (id = 1), encrypted BLOB NOT NULL) STRICT;`);
    }
    const snapshot = db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? null;
    db.prepare('SELECT encrypted FROM credentials WHERE id=1');
    if (snapshot !== null) validateSnapshot(snapshot);
    if (version < storeVersion) {
      if (existing) {
        if (db.prepare('PRAGMA quick_check').all().some((row) => row.quick_check !== 'ok')) stop('原数据库未通过完整性检查，已停止升级。');
        const name = path + '.pre-v' + storeVersion + '-' + randomUUID() + '.json';
        writeNewFile(name, snapshot ?? 'null');
        backup = name;
      }
      db.exec('PRAGMA user_version = ' + storeVersion);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    if (error.publicMessage) throw error;
    stop(backup ? '数据库升级未完成。升级前的作品快照：' + backup : '数据库无法验证或升级，未启用工作区。请保留数据库和旁路文件。');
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
  if (hasStoreEvidence(dirname(path), basename(path))) stop('初始化期间发现已有工作区文件，未发布新库。请重新打开纸间检查。');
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
    stop('发现已有工作区的标记、升级快照或 SQLite 旁路文件，但主数据库缺失。纸间不会创建空库。');
  }
  if (existing && lstatSync(path).size === 0) stop('数据库文件为空。纸间不会用示例覆盖它。');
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
    putSnapshot(snapshot) {
      validateSnapshot(snapshot);
      db.prepare('INSERT INTO workspace VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot').run(snapshot);
    },
    getCredential: () => db.prepare('SELECT encrypted FROM credentials WHERE id=1').get()?.encrypted ?? null,
    putCredential: (encrypted) => db.prepare('INSERT INTO credentials VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted').run(encrypted),
    removeCredential: () => db.prepare('DELETE FROM credentials WHERE id=1').run(),
    close: () => db.close(),
  };
}

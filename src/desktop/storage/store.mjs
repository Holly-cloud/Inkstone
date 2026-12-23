import { closeSync, fsyncSync, linkSync, lstatSync, openSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { inspectStoreFiles } from '../trial/files.mjs';
import { currentPlatform } from '../platform/index.mjs';

export const storeVersion = 2;

// 改动日志只追加，不进快照：换机靠整库备份带出去，崩溃时与快照同一事务，不会「正文写了、历史没写」。
export const changeLimit = 20000;
const changeColumns = 'seq, id, chapter_id, at, source, op, target_kind, target_id, field, before, after, before_hash, after_hash, batch_id, chapter_version, label, reverted_by, superseded_by';
const changeSchema = `CREATE TABLE IF NOT EXISTS change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  at TEXT NOT NULL,
  source TEXT NOT NULL,
  op TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  field TEXT NOT NULL,
  before TEXT NOT NULL,
  after TEXT NOT NULL,
  before_hash TEXT NOT NULL,
  after_hash TEXT NOT NULL,
  batch_id TEXT NOT NULL DEFAULT '',
  chapter_version INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  reverted_by TEXT NOT NULL DEFAULT '',
  superseded_by TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX IF NOT EXISTS change_log_chapter ON change_log (project_id, chapter_id, seq);`;

// 每条线路各存一把密钥：旧版只有 credentials 一行（Pa 线路），其余线路另存这张表，互不覆盖。
// 明文存 UTF-8 字节；旧库的 encrypted 列在打开时改名保留原值。
const gatewayKeySchema = 'CREATE TABLE IF NOT EXISTS gateway_keys (gateway TEXT PRIMARY KEY, secret BLOB NOT NULL) STRICT;';

// 外部范本原文与证据短引只在本机两张独立表，不进作品快照、备份或导出。
const techniqueSchema = `CREATE TABLE IF NOT EXISTS reference_sources (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL, name TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL, chars INTEGER NOT NULL, hash TEXT NOT NULL, extracted TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS card_evidence (
  card_id TEXT NOT NULL, book_id TEXT NOT NULL, source_id TEXT NOT NULL, quote TEXT NOT NULL,
  paragraph INTEGER NOT NULL, position INTEGER NOT NULL,
  PRIMARY KEY (card_id, source_id, position)
) STRICT;
CREATE INDEX IF NOT EXISTS reference_sources_book ON reference_sources (book_id);
CREATE INDEX IF NOT EXISTS card_evidence_source ON card_evidence (book_id, source_id);`;

function changeFields(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('改动记录格式无效。');
  const text = (value, limit, required = false) => {
    if (value === undefined || value === null || value === '') { if (required) throw new Error('改动记录格式无效。'); return ''; }
    if (typeof value !== 'string' || value.length > limit) throw new Error('改动记录格式无效。');
    return value;
  };
  const at = text(raw.at, 80, true);
  if (!Number.isFinite(Date.parse(at))) throw new Error('改动记录格式无效。');
  if (!Number.isSafeInteger(raw.chapterVersion) || raw.chapterVersion < 0) throw new Error('改动记录格式无效。');
  return { id: text(raw.id, 64, true), projectId: text(raw.projectId, 128, true), chapterId: text(raw.chapterId, 128, true), at,
    source: text(raw.source, 20, true), op: text(raw.op, 40, true), targetKind: text(raw.targetKind, 40, true), targetId: text(raw.targetId, 128, true),
    field: text(raw.field, 40, true), before: text(raw.before, 4000000), after: text(raw.after, 4000000),
    beforeHash: text(raw.beforeHash, 64, true), afterHash: text(raw.afterHash, 64, true), batchId: text(raw.batchId, 128),
    chapterVersion: raw.chapterVersion, label: text(raw.label, 200), revertOf: text(raw.revertOf, 64) };
}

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
      } catch (error) { console.warn('纸间未删除旧升级快照 ' + entry + '：' + error.code); }
    }
  } catch (error) { console.warn('纸间未清理旧升级快照：' + error.code); }
}

function upgrade(db, path, existing) {
  let backup;
  try {
    db.exec('BEGIN IMMEDIATE');
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version < 0 || version > storeVersion) stop('数据库版本不受此版纸间支持，请使用对应或更新版本。');
    if (!existing) {
      db.exec(`CREATE TABLE workspace (id INTEGER PRIMARY KEY CHECK (id = 1), snapshot TEXT NOT NULL CHECK (json_valid(snapshot))) STRICT;
        CREATE TABLE credentials (id INTEGER PRIMARY KEY CHECK (id = 1), secret BLOB NOT NULL) STRICT;`);
    }
    // 只追加的表用幂等建表，不抬 user_version：旧版纸间打开这个库只会忽略它，不必为一次加表逼所有作品走升级快照。
    db.exec(changeSchema);
    db.exec(gatewayKeySchema);
    db.exec(techniqueSchema);
    for (const table of ['credentials', 'gateway_keys']) {
      const columns = db.prepare('PRAGMA table_info(' + table + ')').all().map((row) => row.name);
      if (columns.includes('encrypted') && !columns.includes('secret')) db.exec('ALTER TABLE ' + table + ' RENAME COLUMN encrypted TO secret');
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
      const file = currentPlatform().paths.nameKey(entry);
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
    db.exec('PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;');
    db.exec('CREATE TABLE IF NOT EXISTS line_diagnosis (line TEXT PRIMARY KEY, last TEXT NOT NULL, success_at TEXT) STRICT');
    if (!marked) writeNewFile(join(dir, marker), 'Zhijian workspace\n');
  } catch (error) {
    db.close();
    throw error;
  }
  const listChanges = (projectId, chapterId = '', limit = 20) => {
    if (typeof projectId !== 'string' || !projectId) return [];
    const size = Number.isSafeInteger(limit) && limit > 0 && limit <= changeLimit ? limit : 20;
    // 账本只记 AI 写正文：旧库里来源为作者的记录留在表里，不再读出来。
    const rows = chapterId
      ? db.prepare('SELECT ' + changeColumns + " FROM change_log WHERE project_id=? AND chapter_id=? AND source='ai' ORDER BY seq DESC LIMIT ?").all(projectId, chapterId, size)
      : db.prepare('SELECT ' + changeColumns + " FROM change_log WHERE project_id=? AND source='ai' ORDER BY seq DESC LIMIT ?").all(projectId, size);
    return rows.map((row) => ({ seq: row.seq, id: row.id, projectId, chapterId: row.chapter_id, at: row.at, source: row.source, op: row.op,
      targetKind: row.target_kind, targetId: row.target_id, field: row.field, before: row.before, after: row.after,
      beforeHash: row.before_hash, afterHash: row.after_hash, batchId: row.batch_id, chapterVersion: row.chapter_version,
      label: row.label, revertedBy: row.reverted_by, supersededBy: row.superseded_by }));
  };
  // 一行一条操作；撤回不改旧行，只把原记录标成被谁撤回（revertOf → reverted_by）。
  const appendChange = (raw) => {
    const row = changeFields(raw);
    db.prepare('INSERT INTO change_log (id, project_id, chapter_id, at, source, op, target_kind, target_id, field, before, after, before_hash, after_hash, batch_id, chapter_version, label)'
      + ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
      .run(row.id, row.projectId, row.chapterId, row.at, row.source, row.op, row.targetKind, row.targetId, row.field, row.before, row.after, row.beforeHash, row.afterHash, row.batchId, row.chapterVersion, row.label);
    if (row.revertOf) db.prepare('UPDATE change_log SET reverted_by=? WHERE id=? AND project_id=?').run(row.id, row.revertOf, row.projectId);
    // 封顶只删最旧且没被撤回引用的记录；被 revert 引用的原记录是撤回的依据，删了就没依据。
    const excess = db.prepare('SELECT count(*) AS n FROM change_log WHERE project_id=?').get(row.projectId).n - changeLimit;
    if (excess > 0) db.prepare("DELETE FROM change_log WHERE seq IN (SELECT seq FROM change_log WHERE project_id=? AND reverted_by='' ORDER BY seq ASC LIMIT ?)").run(row.projectId, excess);
  };
  const sourceRow = (row) => {
    let extracted = [];
    try { const parsed = JSON.parse(row.extracted); if (Array.isArray(parsed)) extracted = parsed.filter((value) => Number.isSafeInteger(value) && value >= 0); } catch {}
    return { id: row.id, bookId: row.book_id, name: row.name, genre: row.genre, note: row.note, chars: row.chars, hash: row.hash, extracted,
      createdAt: row.created_at, updatedAt: row.updated_at };
  };
  return {
    getSnapshot: () => db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? null,
    listChanges,
    putSnapshot(snapshot, expectedRevision, changes = []) {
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
        if (!Array.isArray(changes) || changes.length > 5000) throw new Error('改动记录格式无效。');
        const starts = new Map();
        for (const book of data.projects) {
          for (const chapter of Array.isArray(book.chapters) ? book.chapters : []) {
            const start = chapter?.bodyHistoryStart;
            if (!validRevision(start) || !start || start > chapter.version) continue;
            starts.set(JSON.stringify([book.id, chapter.id]), start);
            db.prepare("DELETE FROM change_log WHERE project_id=? AND chapter_id=? AND field='body' AND chapter_version<?").run(book.id, chapter.id, start);
          }
        }
        for (const change of changes) {
          if (change?.field === 'body' && change.chapterVersion < starts.get(JSON.stringify([change.projectId, change.chapterId]))) continue;
          appendChange(change);
        }
        db.exec('COMMIT');
        return revision;
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch {}
        throw error;
      }
    },
    lineDiagnosis(line) {
      const row = db.prepare("SELECT last, success_at FROM line_diagnosis WHERE line=?").get(line);
      return row ? { last: JSON.parse(row.last), successAt: row.success_at } : {};
    },
    recordLineDiagnosis(line, result) {
      db.prepare("INSERT INTO line_diagnosis VALUES (?, ?, ?) ON CONFLICT(line) DO UPDATE SET last=excluded.last, success_at=coalesce(excluded.success_at,line_diagnosis.success_at)").run(line, JSON.stringify(result), result.ok ? result.at : null);
    },
    getCredential: () => db.prepare('SELECT secret FROM credentials WHERE id=1').get()?.secret ?? null,
    putCredential: (secret) => db.prepare('INSERT INTO credentials VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET secret=excluded.secret').run(secret),
    removeCredential: () => db.prepare('DELETE FROM credentials WHERE id=1').run(),
    listReferenceSources(projectId) {
      return db.prepare('SELECT id, book_id, name, genre, note, chars, hash, extracted, created_at, updated_at FROM reference_sources WHERE book_id=? ORDER BY created_at ASC, id ASC').all(projectId).map(sourceRow);
    },
    getReferenceSource(projectId, sourceId) {
      const row = db.prepare('SELECT id, book_id, name, genre, note, text, chars, hash, extracted, created_at, updated_at FROM reference_sources WHERE book_id=? AND id=?').get(projectId, sourceId);
      return row ? { ...sourceRow(row), text: row.text } : null;
    },
    putReferenceSource(row) {
      db.prepare('INSERT INTO reference_sources (id, book_id, name, genre, note, text, chars, hash, extracted, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(row.id, row.bookId, row.name, row.genre ?? '', row.note ?? '', row.text, row.chars, row.hash, JSON.stringify(row.extracted ?? []), row.createdAt, row.updatedAt);
      return this.getReferenceSource(row.bookId, row.id);
    },
    markSourceExtracted(projectId, sourceId, chunkIndex) {
      const row = db.prepare('SELECT extracted FROM reference_sources WHERE book_id=? AND id=?').get(projectId, sourceId);
      if (!row) return null;
      let list = []; try { const parsed = JSON.parse(row.extracted); if (Array.isArray(parsed)) list = parsed; } catch {}
      if (!list.includes(chunkIndex)) list.push(chunkIndex);
      list = list.filter((value) => Number.isSafeInteger(value) && value >= 0).sort((a, b) => a - b);
      db.prepare('UPDATE reference_sources SET extracted=?, updated_at=? WHERE book_id=? AND id=?').run(JSON.stringify(list), new Date().toISOString(), projectId, sourceId);
      return list;
    },
    deleteReferenceSource(projectId, sourceId) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM card_evidence WHERE book_id=? AND source_id=?').run(projectId, sourceId);
        const info = db.prepare('DELETE FROM reference_sources WHERE book_id=? AND id=?').run(projectId, sourceId);
        db.exec('COMMIT');
        return info.changes > 0;
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    },
    putCardEvidence(projectId, cardId, sourceId, rows) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM card_evidence WHERE book_id=? AND card_id=? AND source_id=?').run(projectId, cardId, sourceId);
        const insert = db.prepare('INSERT OR REPLACE INTO card_evidence (card_id, book_id, source_id, quote, paragraph, position) VALUES (?,?,?,?,?,?)');
        for (const row of rows ?? []) insert.run(cardId, projectId, sourceId, row.quote, row.paragraph, row.position);
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    },
    cardEvidence(projectId, cardIds) {
      const ids = Array.isArray(cardIds) ? cardIds.filter((id) => typeof id === 'string').slice(0, 200) : [];
      if (!ids.length) return {};
      const marks = ids.map(() => '?').join(',');
      const rows = db.prepare('SELECT card_id, source_id, quote, paragraph, position FROM card_evidence WHERE book_id=? AND card_id IN (' + marks + ') ORDER BY card_id, source_id, position').all(projectId, ...ids);
      const result = {};
      for (const row of rows) (result[row.card_id] ??= []).push({ sourceId: row.source_id, quote: row.quote, paragraph: row.paragraph, position: row.position });
      return result;
    },
    deleteCardEvidence(projectId, cardId) {
      db.prepare('DELETE FROM card_evidence WHERE book_id=? AND card_id=?').run(projectId, cardId);
    },
    deleteTechniqueData(projectId) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM card_evidence WHERE book_id=?').run(projectId);
        db.prepare('DELETE FROM reference_sources WHERE book_id=?').run(projectId);
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    },
    getGatewayCredential: (gateway) => db.prepare('SELECT secret FROM gateway_keys WHERE gateway=?').get(gateway)?.secret ?? null,
    putGatewayCredential: (gateway, secret) => db.prepare('INSERT INTO gateway_keys VALUES (?, ?) ON CONFLICT(gateway) DO UPDATE SET secret=excluded.secret').run(gateway, secret),
    removeGatewayCredential: (gateway) => db.prepare('DELETE FROM gateway_keys WHERE gateway=?').run(gateway),
    clearModelCredentials() {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM credentials').run();
        db.prepare('DELETE FROM gateway_keys').run();
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    },
    close: () => db.close(),
  };
}

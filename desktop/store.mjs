import { DatabaseSync } from 'node:sqlite';

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA trusted_schema = OFF;');
  db.exec(`CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK (id = 1), snapshot TEXT NOT NULL CHECK (json_valid(snapshot))) STRICT;
    CREATE TABLE IF NOT EXISTS credentials (id INTEGER PRIMARY KEY CHECK (id = 1), encrypted BLOB NOT NULL) STRICT;`);
  return {
    getSnapshot: () => db.prepare('SELECT snapshot FROM workspace WHERE id=1').get()?.snapshot ?? null,
    putSnapshot(snapshot) {
      if (typeof snapshot !== 'string' || Buffer.byteLength(snapshot) > 64 * 1024 * 1024) throw new Error('工作区数据格式不正确或已达到容量限制。');
      const data = JSON.parse(snapshot);
      if (!Array.isArray(data?.projects) || !data.projects.some((item) => item?.id === data.projectId)) throw new Error('工作区数据不完整。');
      db.prepare('INSERT INTO workspace VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot').run(snapshot);
    },
    getCredential: () => db.prepare('SELECT encrypted FROM credentials WHERE id=1').get()?.encrypted ?? null,
    putCredential: (encrypted) => db.prepare('INSERT INTO credentials VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted').run(encrypted),
    removeCredential: () => db.prepare('DELETE FROM credentials WHERE id=1').run(),
    close: () => db.close(),
  };
}

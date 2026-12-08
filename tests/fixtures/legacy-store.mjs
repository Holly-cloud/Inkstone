import { DatabaseSync } from 'node:sqlite';

export function legacyStore(path, snapshot, { version = 0, encrypted } = {}) {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE workspace (id INTEGER PRIMARY KEY CHECK (id = 1), snapshot TEXT NOT NULL CHECK (json_valid(snapshot))) STRICT; CREATE TABLE credentials (id INTEGER PRIMARY KEY CHECK (id = 1), encrypted BLOB NOT NULL) STRICT; PRAGMA user_version = ' + version);
  if (snapshot !== null) db.prepare('INSERT INTO workspace VALUES (1, ?)').run(snapshot);
  if (encrypted) db.prepare('INSERT INTO credentials VALUES (1, ?)').run(encrypted);
  return db;
}

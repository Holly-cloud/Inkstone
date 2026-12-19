import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { inspectStoreFiles, inspectTrialPath } from '../trial/files.mjs';

export const traceLimits = Object.freeze({ maxEntryBytes: 512 * 1024, maxFileBytes: 8 * 1024 * 1024, maxEntries: 100 });

export const developerDirectory = 'developer';
const traceName = 'model-traces.json';
const settingName = 'settings.json';
const legacySettingName = 'developer-mode.json';
export const legacyDeveloperFiles = [legacySettingName, traceName].flatMap((name) => [name, name + '.tmp']);

function write(path, text) {
  const temp = path + '.tmp';
  if (!inspectStoreFiles(dirname(path), { names: [basename(path), basename(temp)] }).ok) throw new Error('Unsafe diagnostics file');
  writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600, flush: true });
  let failure;
  // Windows 上目标文件被短暂占用时 rename 会失败；重试几次，仍失败由调用方保留待补全结果。
  for (let attempt = 0; attempt < 4; attempt++) {
    try { renameSync(temp, path); return; }
    catch (error) {
      failure = error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
    }
  }
  throw failure;
}

function read(path, fallback) {
  try {
    if (!inspectStoreFiles(dirname(path), { names: [basename(path)] }).ok) throw new Error('Unsafe diagnostics file');
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

function fitEntry(entry) {
  if (Buffer.byteLength(JSON.stringify(entry)) <= traceLimits.maxEntryBytes) return entry;
  entry.truncated = true;
  // shortcut: 优先保留发送内容；异常大的回包和用量只保留可容纳的部分。
  for (const field of ['response', 'usage', 'user']) {
    const text = entry[field];
    entry[field] = typeof text === 'string' ? '' : null;
    const budget = traceLimits.maxEntryBytes - Buffer.byteLength(JSON.stringify(entry));
    if (budget < 0) continue;
    if (typeof text === 'string') {
      let low = 0, high = text.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (Buffer.byteLength(JSON.stringify(text.slice(0, mid))) - 2 <= budget) low = mid;
        else high = mid - 1;
      }
      entry[field] = text.slice(0, low).replace(/[\ud800-\udbff]$/u, '');
    }
    return entry;
  }
  throw new Error('Trace metadata exceeds the record limit');
}

export function createModelTrace(directory, recording) {
  const developer = join(directory, developerDirectory);
  const setting = join(developer, settingName);
  const path = join(developer, traceName);
  function prepare(oldName, newName, writing = false) {
    if (!inspectTrialPath(directory, developer).ok) throw new Error('Unsafe developer directory');
    const oldNames = [oldName, oldName + '.tmp'];
    const newNames = [newName, newName + '.tmp'];
    if (!inspectStoreFiles(directory, { names: oldNames }).ok || !inspectStoreFiles(developer, { names: [newName] }).ok) throw new Error('Unsafe diagnostics file');
    for (const [index, name] of oldNames.entries()) {
      const source = join(directory, name);
      if (!lstatSync(source, { throwIfNoEntry: false })) continue;
      const target = join(developer, newNames[index]);
      if (lstatSync(target, { throwIfNoEntry: false })) throw new Error('Conflicting legacy diagnostics file');
      mkdirSync(developer, { recursive: true });
      renameSync(source, target);
    }
    if (writing) mkdirSync(developer, { recursive: true });
  }
  let enabled = false;
  let writeFailed = false;
  // 开发者模式默认开启；只有本机明确存过 false（作者关过）才按关闭处理。
  try { prepare(legacySettingName, settingName); enabled = read(setting, true) !== false; } catch { writeFailed = true; }
  try { prepare(traceName, traceName); } catch { writeFailed = true; }
  // 写盘偶发失败时先留在内存：下一次读取/保存会把收尾结果合并进记录，不把调用永远留在 sent。
  const pending = new Map();
  const entries = () => {
    prepare(traceName, traceName);
    const rows = read(path, []);
    for (const row of rows) {
      const done = row?.id && pending.get(row.id);
      if (!done) continue;
      Object.assign(row, done);
      fitEntry(row);
    }
    for (const id of [...pending.keys()]) if (!rows.some((row) => row?.id === id)) pending.delete(id);
    return rows;
  };
  function save(rows) {
    prepare(traceName, traceName, true);
    const records = rows.slice(-traceLimits.maxEntries).map((record) => JSON.stringify(record));
    let bytes = records.reduce((total, record) => total + Buffer.byteLength(record) + 1, 2);
    while (bytes > traceLimits.maxFileBytes) bytes -= Buffer.byteLength(records.shift()) + 1;
    write(path, '[' + records.join(',') + ']');
    for (const id of [...pending.keys()]) if (rows.some((row) => row?.id === id)) pending.delete(id);
  }
  return {
    enabled: () => enabled,
    warn: () => { writeFailed = true; },
    writeFailed: () => enabled && writeFailed,
    setEnabled(value) { prepare(legacySettingName, settingName, true); write(setting, JSON.stringify(value)); enabled = value; return enabled; },
    list: () => entries().reverse(),
    clear: () => { pending.clear(); save([]); },
    start(context) {
      if (!(recording?.() ?? enabled)) return null;
      const id = randomUUID();
      save([...entries(), fitEntry({ id, ...context, status: 'sent' })]);
      return id;
    },
    finish(id, result) {
      if (!id || !(recording?.() ?? enabled)) return false;
      pending.set(id, result);
      try {
        const rows = entries();
        const entry = rows.find((row) => row.id === id);
        if (!entry) { pending.delete(id); return false; }
        fitEntry(Object.assign(entry, result));
        pending.set(id, entry);
        save(rows);
        return true;
      } catch { return false; }
    },
  };
}

// 试用目录的文件系统安全检查：路径上不能有链接（含父路径），数据库与旁路文件不能是链接或硬链接。
// 启动器在拉起 Electron 之前、应用在初始化存储之前都要过这一关。
// 只读元数据（lstat / realpath），不打开任何文件内容；正式数据目录从不被读取或查询。
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { MARKER_FILE, samePath } from './trial-paths.mjs';

// 应用会打开或写入的文件：数据库、它的两个旁路文件，以及保护留下的标记。
export const STORE_FILES = ['writing.sqlite', 'writing.sqlite-wal', 'writing.sqlite-shm', 'writing.sqlite-journal', MARKER_FILE];

function walkDirectories(full, required) {
  const { root } = parse(full);
  let current = root;
  for (const part of full.slice(root.length).split(sep).filter(Boolean)) {
    const next = join(current, part);
    let stats;
    try { stats = lstatSync(next); }
    catch (error) {
      if (!required && error.code === 'ENOENT') break;
      return { ok: false, code: required ? 'root-unusable' : 'unreadable', detail: next };
    }
    if (stats.isSymbolicLink()) return { ok: false, code: 'link', detail: next };
    if (!stats.isDirectory()) return { ok: false, code: 'not-directory', detail: next };
    try {
      if (!samePath(realpathSync.native(next), next)) return { ok: false, code: 'link', detail: next };
    } catch { return { ok: false, code: 'unreadable', detail: next }; }
    current = next;
  }
  return { ok: true, existing: current };
}

export function inspectTrialPath(root, target) {
  const base = resolve(root);
  const full = resolve(target);
  const rel = relative(base, full);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return { ok: false, code: 'outside-root', detail: full };
  if (process.platform === 'win32' && (!/^[A-Za-z]:/.test(full) || full.slice(3).split(sep).some((part) => /[<>:"|?*~]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[.]|$)/i.test(part)))) {
    return { ok: false, code: 'not-directory', detail: full };
  }
  const rootCheck = walkDirectories(base, true);
  if (!rootCheck.ok) return rootCheck;
  const targetCheck = walkDirectories(full, false);
  return targetCheck.ok ? { ...targetCheck, realRoot: base, realTarget: full } : targetCheck;
}

/**
 * 隔离目录里应用会打开的文件：不能是符号链接或目录联接，也不能是硬链接（nlink > 1）。
 * 返回 { ok: true } 或 { ok: false, problems: [{ file, reason, detail }] }。
 */
export function inspectProfileContents(dir) {
  const pending = [dir];
  while (pending.length) {
    const current = pending.pop();
    try {
      for (const name of readdirSync(current)) {
        const file = join(current, name);
        const stats = lstatSync(file);
        if (stats.isSymbolicLink() || !samePath(realpathSync.native(file), file)) return { ok: false, code: 'link', detail: file };
        if (stats.isDirectory()) pending.push(file);
        else if (!stats.isFile() || stats.nlink !== 1) return { ok: false, code: 'unsafe-file', detail: file };
      }
    } catch { return { ok: false, code: 'unreadable', detail: current }; }
  }
  return { ok: true };
}

export function inspectStoreFiles(profile, { names = STORE_FILES } = {}) {
  const problems = [];
  for (const name of names) {
    const file = join(profile, name);
    let stats;
    try {
      stats = lstatSync(file);
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      problems.push({ file, reason: 'unreadable', detail: String(error?.code || error?.message || '未知错误') });
      continue;
    }
    if (stats.isSymbolicLink()) problems.push({ file, reason: 'link', detail: '符号链接或目录联接' });
    else if (!stats.isFile()) problems.push({ file, reason: 'not-file', detail: '不是普通文件' });
    else if (stats.nlink > 1) problems.push({ file, reason: 'hardlink', detail: `nlink=${stats.nlink}` });
  }
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

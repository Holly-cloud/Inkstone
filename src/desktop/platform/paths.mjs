// 平台路径语义：路径比较、大小写、realpath 与系统符号链接差异。
import { posix, win32 } from 'node:path';

const DARWIN_SYSTEM_LINKS = ['/var', '/tmp', '/etc'];

export function createPathSemantics(kind) {
  const path = kind === 'win32' ? win32 : posix;
  const caseInsensitive = kind === 'win32' || kind === 'darwin';
  const sep = kind === 'win32' ? '\\' : '/';

  // macOS 的 /var、/tmp、/etc 是指向 /private 的系统符号链接；比较时统一到真实前缀。
  function canonicalPath(value) {
    const full = path.resolve(String(value));
    if (kind !== 'darwin') return full;
    for (const prefix of DARWIN_SYSTEM_LINKS) {
      if (full === prefix || full.startsWith(prefix + '/')) return '/private' + full;
    }
    return full;
  }

  const nameKey = (name) => caseInsensitive ? String(name).toLowerCase() : String(name);
  const key = (value) => nameKey(canonicalPath(value));

  function samePath(left, right) {
    if (typeof left !== 'string' || typeof right !== 'string' || !left || !right) return false;
    return key(left) === key(right);
  }

  function within(child, parent) {
    if (typeof child !== 'string' || typeof parent !== 'string' || !child || !parent) return false;
    const inner = key(child);
    const outer = key(parent);
    if (inner === outer) return true;
    const prefix = outer.endsWith(sep) ? outer : outer + sep;
    return inner.startsWith(prefix);
  }

  function strictlyInside(child, parent) {
    return within(child, parent) && !samePath(child, parent);
  }

  // 仅 macOS 的 /var、/tmp、/etc 这类系统链接放行：真实目标必须与规范路径一致。
  function isSystemLink(lexical, real) {
    if (kind !== 'darwin') return false;
    const raw = path.resolve(String(lexical));
    const canonical = canonicalPath(raw);
    return raw !== canonical && nameKey(String(real)) === nameKey(canonical);
  }

  function validDirectoryPath(full) {
    if (kind !== 'win32') return true;
    return /^[A-Za-z]:/.test(full) && !full.slice(3).split('\\').some((part) => /[<>:"|?*~]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[.]|$)/i.test(part));
  }

  return {
    kind, caseInsensitive, sep,
    resolve: (value) => path.resolve(value),
    join: (...parts) => path.join(...parts),
    isAbsolute: (value) => path.isAbsolute(value),
    relative: (from, to) => path.relative(from, to),
    parse: (value) => path.parse(value),
    canonicalPath, nameKey, key, samePath, within, strictlyInside, isSystemLink, validDirectoryPath,
  };
}

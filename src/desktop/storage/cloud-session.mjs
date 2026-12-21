import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

// 登录令牌与下发的模型密钥以普通 JSON 存本机会话文件（仅当前用户可读写）。
export function openCloudSession({ file }) {
  return {
    file,
    read() {
      let text;
      try { text = readFileSync(file, 'utf8'); } catch { return null; }
      if (!text) return null;
      try {
        const value = JSON.parse(text);
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
      } catch { return null; }
    },
    write(state) {
      const temp = file + '.tmp';
      try {
        writeFileSync(temp, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
        renameSync(temp, file);
      } finally {
        try { rmSync(temp, { force: true }); } catch {}
      }
    },
    clear() { rmSync(file, { force: true }); },
  };
}

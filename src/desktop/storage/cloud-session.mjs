import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

// 登录令牌与下发的模型密钥只整块交给系统加密后再落盘；文件里没有可读明文。
export function openCloudSession({ file, safeStorage }) {
  const available = () => safeStorage?.isEncryptionAvailable?.() === true &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text');
  return {
    file,
    available,
    read() {
      if (!available()) return null;
      let bytes;
      try { bytes = readFileSync(file); } catch { return null; }
      if (!bytes.length) return null;
      try {
        const value = JSON.parse(safeStorage.decryptString(bytes));
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
      } catch { return null; }
    },
    write(state) {
      if (!available()) throw Object.assign(new Error('系统无法加密保存登录状态。'), { publicMessage: '系统无法加密保存登录状态，云端线路暂不可用。' });
      const temp = file + '.tmp';
      try {
        writeFileSync(temp, safeStorage.encryptString(JSON.stringify(state)), { mode: 0o600 });
        renameSync(temp, file);
      } finally {
        try { rmSync(temp, { force: true }); } catch {}
      }
    },
    clear() { rmSync(file, { force: true }); },
  };
}

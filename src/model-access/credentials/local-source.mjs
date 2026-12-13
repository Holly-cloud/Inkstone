import { gateway, lines, lineFor, packyModelConfig } from '../routes.js';
import { createRedaction } from '../service.mjs';

// 本机密钥只服务 local 主体；账号主体在 index 里转到云端实现，不会落到这里。
const subjectOf = (subject) => {
  if (subject == null || subject === 'local') return 'local';
  throw Object.assign(new Error('未知的凭据主体。'), { publicMessage: '找不到这个账号的模型线路。' });
};

let host;
export function attach(next) { host = next; }

const builtin = () => (typeof host?.builtin === 'string' ? host.builtin : null);
const preference = () => host.keySource?.() ?? 'auto';

const unreadable = '密钥仍保存在本机，只是这台 Windows 账户（或这台电脑）解不开。可清除后重新输入；作品数据不受影响。';

// 与改造前的 credential() 一致：系统无法加密时当作没有密钥，解不开时抛错交给调用方。
function decrypt() {
  const { store, safeStorage } = host;
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) return null;
  const encrypted = store.getCredential();
  return encrypted ? safeStorage.decryptString(Buffer.from(encrypted)) : null;
}

export function status(subject) {
  subjectOf(subject);
  if (preference() === 'builtin') return builtin() ? { mode: 'live', credential: 'builtin' } : { mode: 'unavailable' };
  try {
    if (!host.store.getCredential()) return preference() !== 'user' && builtin() ? { mode: 'live', credential: 'builtin' } : { mode: 'unavailable' };
    return decrypt() ? { mode: 'live', credential: 'user' } : { mode: 'invalid', reason: unreadable };
  } catch { return { mode: 'invalid', reason: unreadable }; }
}

export function keyStatus() {
  const current = status('local');
  const saved = current.mode === 'invalid' || Boolean(host.store.getCredential());
  const selected = preference() === 'auto' ? (saved ? 'user' : 'builtin') : preference();
  return { ...current, selected, saved };
}

export function available(subject) {
  subjectOf(subject);
  if (preference() !== 'auto') return status(subject).mode === 'live';
  try { return Boolean(decrypt() ?? builtin()); } catch { return Boolean(builtin()); }
}

export function catalog(subject) {
  subjectOf(subject);
  return { gateway, lines: Object.entries(lines).map(([lineId, { name, model, purpose }]) => ({ lineId, name, model, purpose, available: true })) };
}

export function resolve(task, subject) {
  subjectOf(subject);
  const line = lineFor(task);
  if (!line) throw Object.assign(new Error('未知的模型任务。'), { publicMessage: '模型任务无法启动。' });
  return resolveLine(line);
}

export function resolveLine(line) {
  let key;
  try {
    key = preference() === 'builtin' ? builtin() : decrypt() ?? (preference() === 'auto' ? builtin() : null);
  } catch {
    throw Object.assign(new Error('本机密钥无法解开。'), { publicMessage: unreadable });
  }
  if (!key) throw Object.assign(new Error('没有可用的密钥。'), { failureCode: 'no-route', publicMessage: '没有可用模型线路，无法生成。请先在「模型线路」中保存 API 密钥。' });
  return { ...packyModelConfig(line, key), name: lines[line].name, redaction: createRedaction(key) };
}

export function clear(subject) {
  subjectOf(subject);
  host.store.removeCredential();
}

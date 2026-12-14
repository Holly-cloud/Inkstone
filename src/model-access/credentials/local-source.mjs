import { gateways, lines, lineFor, lineConfig } from '../routes.js';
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

// 报错点名线路：两条线路各有各的密钥，只说「没有可用密钥」会让作者不知道去填哪一条。
const unreadable = (name) => `${name}的密钥保存在本机，只是这台 Windows 账户（或这台电脑）解不开。可到「模型线路」→ ${name}清除后重新输入；作品数据不受影响。`;

// 旧版只有一把密钥，就是 Pa 线路的；GC 线路的密钥另存一行，两把互不覆盖。
const blobOf = (gateway) => (gateway === 'pa' ? host.store.getCredential() : host.store.getGatewayCredential(gateway));

function decrypt(encrypted) {
  const { safeStorage } = host;
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) return null;
  return encrypted ? safeStorage.decryptString(Buffer.from(encrypted)) : null;
}

// 只有 Pa 线路有安装包自带的密钥；GC 线路只认作者自己保存的那把，也不参与 Pa 的来源开关。
function keyOf(gateway) {
  // 选内置时不碰已存密钥：系统解不开也不该影响「用内置密钥」这条明确选择。
  if (gateway === 'pa' && preference() === 'builtin') return builtin();
  const saved = decrypt(blobOf(gateway));
  if (gateway !== 'pa') return saved;
  return preference() === 'user' ? saved : saved ?? builtin();
}

export function status(subject, gateway = 'pa') {
  subjectOf(subject);
  if (gateway === 'pa' && preference() === 'builtin') return builtin() ? { mode: 'live', credential: 'builtin' } : { mode: 'unavailable' };
  try {
    if (!blobOf(gateway)) return gateway === 'pa' && preference() !== 'user' && builtin() ? { mode: 'live', credential: 'builtin' } : { mode: 'unavailable' };
    return decrypt(blobOf(gateway)) ? { mode: 'live', credential: 'user' } : { mode: 'invalid', reason: unreadable(gateways[gateway].name) };
  } catch { return { mode: 'invalid', reason: unreadable(gateways[gateway].name) }; }
}

export function keyStatus(gateway = 'pa') {
  const current = status('local', gateway);
  const saved = current.mode === 'invalid' || Boolean(blobOf(gateway));
  const selected = gateway === 'pa' ? (preference() === 'auto' ? (saved ? 'user' : 'builtin') : preference()) : saved ? 'user' : 'auto';
  return { ...current, selected, saved };
}

export function keyStatuses() {
  return Object.fromEntries(Object.keys(gateways).map((id) => [id, keyStatus(id)]));
}

// 总状态：哪条线路还没有可用密钥（含解不开）。界面据此点名缺哪条，而不是笼统说全线故障。
export function missingLines() {
  return Object.entries(gateways)
    .map(([id, { name }]) => ({ id, name, mode: keyStatus(id).mode }))
    .filter(({ mode }) => mode !== 'live');
}

export function available(subject) {
  subjectOf(subject);
  if (preference() !== 'auto') return status(subject).mode === 'live';
  try { return Boolean(decrypt(blobOf('pa')) ?? builtin()); } catch { return Boolean(builtin()); }
}

export function catalog(subject) {
  subjectOf(subject);
  return {
    gateways: Object.entries(gateways).map(([id, { name, baseUrl, builtin }]) => ({ id, name, baseUrl, builtin: Boolean(builtin) })),
    lines: Object.entries(lines).map(([lineId, { name, model, purpose, gateway }]) => ({ lineId, name, model, purpose, gateway, available: true })),
  };
}

export function resolve(task, subject) {
  subjectOf(subject);
  const line = lineFor(task);
  if (!line) throw Object.assign(new Error('未知的模型任务。'), { publicMessage: '模型任务无法启动。' });
  return resolveLine(line);
}

export function resolveLine(line) {
  const { name } = gateways[lines[line].gateway];
  let key;
  try {
    key = keyOf(lines[line].gateway);
  } catch {
    throw Object.assign(new Error('本机密钥无法解开。'), { publicMessage: unreadable(name) });
  }
  if (!key) throw Object.assign(new Error('没有可用的密钥。'), { failureCode: 'no-route', publicMessage: `${name}还没有可用的 API 密钥，无法生成。请到「模型线路」→ ${name}填写。` });
  return { ...lineConfig(line, key), name: lines[line].name, redaction: createRedaction(key) };
}

export function saveKey(gateway, encrypted) {
  if (gateway === 'pa') host.store.putCredential(encrypted);
  else host.store.putGatewayCredential(gateway, encrypted);
}

export function clear(subject, gateway = 'pa') {
  subjectOf(subject);
  if (gateway === 'pa') host.store.removeCredential();
  else host.store.removeGatewayCredential(gateway);
}

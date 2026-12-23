import { gateways, lines, lineFor, lineConfig } from '../routes.js';
import { createRedaction } from '../service.mjs';

// 本机密钥只服务 local 主体；账号主体在 index 里转到云端实现，不会落到这里。
const subjectOf = (subject) => {
  if (subject == null || subject === 'local') return 'local';
  throw Object.assign(new Error('未知的凭据主体。'), { publicMessage: '找不到这个账号的模型设置。' });
};

let host;
export function attach(next) { host = next; }

const builtinKeyOf = (gateway) => {
  if (!gateways[gateway]?.builtin) return null;
  if (typeof host?.builtin === 'string') return gateway === 'pa' ? host.builtin : null;
  return typeof host?.builtin?.[gateway] === 'string' ? host.builtin[gateway] : null;
};
const preference = (gateway = 'pa') => {
  if (gateway === 'pa') return host?.keySource?.() ?? 'auto';
  const value = host?.gatewayKeySources?.()?.[gateway];
  return ['auto', 'builtin', 'user'].includes(value) ? value : 'auto';
};

// 报错点名线路：每条线路各有各的密钥，只说「没有可用密钥」会让作者不知道去填哪一条。
const invalid = (name) => `${name}保存的密钥无效或来自旧版格式。可到「模型设置」→ ${name}清除后重新输入；作品数据不受影响。`;

// 旧版只有一把密钥，就是 Pa 线路的；其余线路的密钥按网关各存一行，互不覆盖。
const blobOf = (gateway) => (gateway === 'pa' ? host.store.getCredential() : host.store.getGatewayCredential(gateway));

// 密钥明文存 UTF-8 字节；旧版条目或损坏内容不符合明文密钥格式，按无效处理并提示重输。
const keyPattern = /^[\x21-\x7e]{8,1024}$/u;
function keyText(blob) {
  if (!blob) return null;
  const text = Buffer.from(blob).toString('utf8');
  return keyPattern.test(text) ? text : null;
}

// 带内置密钥的线路（Pa、BL）各自支持内置/自定义来源；没有内置密钥的线路只认作者自己保存的那把。
function keyOf(gateway) {
  const supportsBuiltin = Boolean(gateways[gateway]?.builtin);
  const source = preference(gateway);
  // 选内置时不碰已存密钥：已存条目无效也不该影响「用内置密钥」这条明确选择。
  if (supportsBuiltin && source === 'builtin') return builtinKeyOf(gateway);
  const saved = keyText(blobOf(gateway));
  if (!supportsBuiltin) return saved;
  return source === 'user' ? saved : saved ?? builtinKeyOf(gateway);
}

export function status(subject, gateway = 'pa') {
  subjectOf(subject);
  const supportsBuiltin = Boolean(gateways[gateway]?.builtin);
  const source = preference(gateway);
  const fallback = builtinKeyOf(gateway);
  if (supportsBuiltin && source === 'builtin') return fallback ? { mode: 'live', credential: 'builtin' } : { mode: 'unavailable' };
  try {
    const blob = blobOf(gateway);
    if (!blob) return supportsBuiltin && source !== 'user' && fallback ? { mode: 'live', credential: 'builtin' } : { mode: 'unavailable' };
    return keyText(blob) ? { mode: 'live', credential: 'user' } : { mode: 'invalid', reason: invalid(gateways[gateway].name) };
  } catch { return { mode: 'invalid', reason: invalid(gateways[gateway].name) }; }
}

export function keyStatus(gateway = 'pa') {
  const current = status('local', gateway);
  const saved = current.mode === 'invalid' || Boolean(blobOf(gateway));
  const pref = preference(gateway);
  const selected = gateways[gateway]?.builtin ? (pref === 'auto' ? (saved ? 'user' : 'builtin') : pref) : saved ? 'user' : 'auto';
  return { ...current, selected, saved };
}

export function keyStatuses() {
  return Object.fromEntries(Object.keys(gateways).map((id) => [id, keyStatus(id)]));
}

// 总状态：哪条线路还没有可用密钥（含无效条目）。界面据此点名缺哪条，而不是笼统说全线故障。
export function missingLines() {
  return Object.entries(gateways)
    .map(([id, { name }]) => ({ id, name, mode: keyStatus(id).mode }))
    .filter(({ mode }) => mode !== 'live');
}

export function available(subject) {
  subjectOf(subject);
  if (preference() !== 'auto') return status(subject).mode === 'live';
  try { return Boolean(keyText(blobOf('pa')) ?? builtinKeyOf('pa')); } catch { return Boolean(builtinKeyOf('pa')); }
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
    throw Object.assign(new Error('本机密钥无效。'), { publicMessage: invalid(name) });
  }
  if (!key) {
    let saved;
    try { saved = blobOf(lines[line].gateway); } catch { saved = null; }
    if (saved && !keyText(saved)) throw Object.assign(new Error('本机密钥无效。'), { publicMessage: invalid(name) });
    throw Object.assign(new Error('没有可用的密钥。'), { failureCode: 'no-route', publicMessage: `${name}还没有可用的 API 密钥，无法生成。请到「模型设置」→ ${name}填写。` });
  }
  return { ...lineConfig(line, key), name: lines[line].name, redaction: createRedaction(key) };
}

export function saveKey(gateway, key) {
  const blob = Buffer.from(String(key), 'utf8');
  if (gateway === 'pa') host.store.putCredential(blob);
  else host.store.putGatewayCredential(gateway, blob);
}

export function clear(subject, gateway = 'pa') {
  subjectOf(subject);
  if (gateway === 'pa') host.store.removeCredential();
  else host.store.removeGatewayCredential(gateway);
}

export function clearAll() {
  subjectOf('local');
  host.store.clearModelCredentials();
}

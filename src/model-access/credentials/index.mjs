import * as local from './local-source.mjs';
import * as cloud from './cloud-source.mjs';
import { lineFor, lines } from '../routes.js';

// 凭据边界：来源是配置项 modelSource（本地 app-config.json，默认 local），不再读环境变量。
// subject 取 local、device 或 account:<id>；来源决定由哪个实现出凭据，本机密钥只在 local 用。
let config = { get: () => ({ modelSource: 'local', cloudBaseUrl: '' }) };

const unknownSubject = () => Object.assign(new Error('未知的凭据主体。'), { publicMessage: '找不到这个账号的模型设置。' });

function checked(subject) {
  if (subject == null || subject === 'local' || subject === 'device' || /^account:[A-Za-z0-9_-]{1,64}$/u.test(subject)) return subject;
  throw unknownSubject();
}

function settings() {
  const value = config.get?.() ?? {};
  return { source: value.modelSource === 'cloud' ? 'cloud' : 'local', baseUrl: value.cloudBaseUrl || '' };
}

export function attach(next = {}) {
  if (next.config) config = next.config;
  local.attach(next.local);
  cloud.attach({ ...next.cloud, baseUrl: () => config.get().cloudBaseUrl });
}

export function subject() {
  return settings().source === 'cloud' ? cloud.subject() : 'local';
}

export function status(s) {
  const target = s === undefined ? subject() : checked(s);
  const localStatus = local.status('local');
  if (target === 'local') return { ...localStatus, source: 'local', localMode: localStatus.mode };
  if (target !== null && target !== subject()) throw unknownSubject();
  const cloudStatus = cloud.status();
  if (cloudStatus.mode === 'live') return { ...cloudStatus, localMode: localStatus.mode };
  // 云端不可用时，本机密钥仍可用就继续使用本机线路，只把原因带到设置页。
  if (localStatus.mode === 'live') return { mode: 'live', source: 'local', localMode: 'live', cloud: cloudStatus, reason: cloudStatus.reason };
  return { ...cloudStatus, localMode: localStatus.mode };
}

export const localKeyStatus = local.keyStatus;
export const localKeyStatuses = local.keyStatuses;
export const localMissingLines = local.missingLines;
export const saveLocalKey = local.saveKey;
export const clearLocalKeys = local.clearAll;
export const resolveLocalLine = local.resolveLine;

export function catalog(s) {
  const target = s === undefined ? subject() : checked(s);
  const { baseUrl } = settings();
  if (target === 'local') return { ...local.catalog('local'), source: 'local', service: baseUrl };
  if (target !== null && target !== subject()) throw unknownSubject();
  const cloudCatalog = cloud.catalog();
  return { ...cloudCatalog, source: 'cloud', service: baseUrl || cloudCatalog.service };
}

export async function resolveLine(line, s) {
  const target = s === undefined ? subject() : checked(s);
  if (!Object.hasOwn(lines, line)) throw Object.assign(new Error('模型任务无法启动。'), { publicMessage: '模型任务无法启动。' });
  if (target === 'local') return local.resolveLine(line);
  if (target !== null && target !== subject()) throw unknownSubject();
  try { return await cloud.resolveLine(line, target); }
  catch (error) {
    if (error?.fallbackLocal === true && local.available('local')) {
      return { ...local.resolveLine(line), fallback: true, fallbackReason: error.publicMessage || '云端线路不可用。' };
    }
    throw error;
  }
}

export async function resolve(task, s) {
  const line = lineFor(task);
  if (!line) throw Object.assign(new Error('未知的模型任务。'), { publicMessage: '模型任务无法启动。' });
  return resolveLine(line, s);
}

export async function clear(s = 'local', gateway = 'pa') {
  const target = checked(s);
  if (target === 'local') { local.clear('local', gateway); return; }
  if (target !== subject()) throw unknownSubject();
  await cloud.logout();
}

export async function login(baseUrl, username, password) {
  const result = await cloud.login({ baseUrl, username, password });
  config.update({ modelSource: 'cloud', cloudBaseUrl: result.baseUrl });
  return result.account;
}

export async function logout() {
  await cloud.logout();
  try { config.update({ modelSource: 'local' }); } catch {}
}

export async function refresh() {
  return cloud.refresh();
}

export function invalidate() {
  return cloud.invalidate();
}

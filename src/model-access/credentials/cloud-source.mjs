import { randomBytes } from 'node:crypto';
import { gateways, lineFor, lines, lineConfig } from '../routes.js';
import { createRedaction } from '../service.mjs';

// 云端凭据：登录账号（或匿名设备）后向服务端换一枚模型密钥，按有效期缓存；
// 换新、令牌轮换都在这里完成。密钥只在内存与本机加密块里出现，不写日志、不回给界面。
const APP = 'inkstone';
const VENDOR = 'cfgateway';
const CACHE_SKEW_MS = 5 * 60 * 1000;
const TOKEN_SKEW_MS = 60 * 1000;

let host = null;
let state = null;
let models = [];
let problem = null;

function cloudError(status, code, message, fallbackLocal = false) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.publicMessage = message;
  error.fallbackLocal = fallbackLocal;
  return error;
}

const unknownSubject = () => cloudError(404, 'unknown_subject', '找不到这个账号的模型设置。');
const unknownTask = () => cloudError(400, 'unknown_task', '模型任务无法启动。');

function apiError(status, payload) {
  const code = payload?.error?.code || 'http_' + status;
  const messages = {
    unauthorized: '云端登录已失效，请重新登录。',
    token_expired: '云端登录已过期。',
    token_reuse: '云端登录状态已失效，请重新登录。',
    forbidden: '这个账号已停用或没有权限。',
    account_inactive: '这个账号已停用。',
    no_credential: '云端还没有配置模型密钥。',
    rate_limited: '云端服务限流，请稍后再试。',
  };
  const message = messages[code] || (status >= 500
    ? '云端服务暂时不可用，请稍后再试。'
    : '云端服务拒绝了这次请求（HTTP ' + status + '）。');
  return cloudError(status, code, message, status === 403 || code === 'no_credential');
}

function networkError(origin) {
  return cloudError(0, 'network', '连不上云端服务（' + origin + '）。请确认地址正确、服务已启动。', true);
}

function normalizeBaseUrl(value) {
  let url;
  try { url = new URL(String(value ?? '').trim()); }
  catch { throw cloudError(400, 'invalid_base', '请填写云端服务地址，例如 http://127.0.0.1:8080。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw cloudError(400, 'invalid_base', '云端服务地址只支持 http 或 https，不要带账号、参数或锚点。');
  }
  return (url.origin + url.pathname).replace(/\/+$/u, '');
}

function base() {
  return String(host?.baseUrl?.() ?? '').replace(/\/+$/u, '');
}

async function call(path, { method = 'GET', token, body, baseUrl, timeout = 15000 } = {}) {
  const origin = baseUrl || base();
  if (!origin) throw cloudError(0, 'no_base', '还没有配置云端服务地址。', true);
  const headers = { Accept: 'application/json' };
  const init = { method, headers, signal: AbortSignal.timeout(timeout) };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let response;
  try { response = await (host?.fetch ?? globalThis.fetch)(origin + path, init); }
  catch { throw networkError(origin); }
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw apiError(response.status, payload);
  return payload;
}

function publicAccount() {
  return state?.account ? { ...state.account } : null;
}

export function attach(next) {
  host = next;
  state = next?.secrets?.read?.() ?? null;
  models = [];
  problem = null;
}

export function subject() {
  if (state?.account) return 'account:' + state.account.id;
  if (state?.device) return 'device';
  return null;
}

export function status() {
  if (!host?.secrets?.available?.()) return { mode: 'rejected', source: 'cloud', account: null, reason: '系统无法加密保存登录状态，云端线路暂不可用。' };
  if (problem?.fatal) return { mode: 'rejected', source: 'cloud', account: publicAccount(), reason: problem.reason };
  if (state?.account && state.account.status !== 'active') return { mode: 'rejected', source: 'cloud', account: publicAccount(), reason: '这个账号已停用。' };
  if (!state?.account && !state?.device) return { mode: 'live', source: 'cloud', account: null, anonymous: true, reason: '未登录，按匿名设备使用云端线路。' };
  return { mode: 'live', source: 'cloud', account: publicAccount(), anonymous: !state.account, models: models.length };
}

function clientLines() {
  return Object.entries(lines).map(([lineId, { name, model, purpose, gateway }]) => ({ lineId, name, model, purpose, gateway, available: true }));
}

export function catalog() {
  return {
    gateways: Object.entries(gateways).map(([id, { name, baseUrl, builtin }]) => ({ id, name, baseUrl, builtin: Boolean(builtin) })),
    service: base(),
    source: 'cloud',
    lines: clientLines(),
    models: models.map((item) => ({ ...item })),
    account: publicAccount(),
  };
}

function persist() {
  if (!host?.secrets) return;
  if (!state) { host.secrets.clear?.(); return; }
  host.secrets.write(state);
}

function accountOf(value) {
  if (!value || typeof value.id !== 'string' || !value.id || typeof value.username !== 'string' || !value.username) {
    throw cloudError(502, 'bad_response', '云端服务返回的账号信息不完整。');
  }
  return { id: value.id, username: value.username, app: value.app || APP, status: typeof value.status === 'string' ? value.status : 'active' };
}

function pairOf(payload) {
  if (typeof payload?.accessToken !== 'string' || !payload.accessToken ||
      typeof payload?.refreshToken !== 'string' || !payload.refreshToken) {
    throw cloudError(502, 'bad_response', '云端服务返回的登录信息不完整。');
  }
  return {
    accessToken: payload.accessToken,
    refreshToken: payload.refreshToken,
    accessExpiresAt: typeof payload.accessExpiresAt === 'string' ? payload.accessExpiresAt : null,
    refreshExpiresAt: typeof payload.refreshExpiresAt === 'string' ? payload.refreshExpiresAt : null,
  };
}

async function refreshPair() {
  if (!state?.refreshToken) throw cloudError(401, 'unauthorized', '云端登录已失效，请重新登录。', true);
  let payload;
  try {
    payload = await call('/v1/auth/refresh', { method: 'POST', body: { refreshToken: state.refreshToken } });
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      state = { ...state, accessToken: '', refreshToken: '', credentials: {} };
      problem = { fatal: true, reason: '云端登录已失效，请重新登录。' };
      try { persist(); } catch {}
      error.fallbackLocal = true;
    }
    throw error;
  }
  const pair = pairOf(payload);
  state = { ...state, ...pair, credentials: state.credentials || {} };
  problem = null;
  persist();
  return state.accessToken;
}

async function deviceToken() {
  const expires = Date.parse(state?.device?.expiresAt ?? '');
  if (state?.device?.token && Number.isFinite(expires) && expires - Date.now() > TOKEN_SKEW_MS) return state.device.token;
  const secret = typeof state?.device?.secret === 'string' && state.device.secret.length >= 20 ? state.device.secret : randomBytes(32).toString('hex');
  const payload = await call('/v1/devices/register', { method: 'POST', body: { app: APP, deviceSecret: secret } });
  if (typeof payload?.deviceToken !== 'string' || !payload.deviceToken) throw cloudError(502, 'bad_response', '云端服务没有返回可用的设备凭据。');
  state = { ...(state || {}), device: { secret, token: payload.deviceToken, expiresAt: typeof payload.expiresAt === 'string' ? payload.expiresAt : null } };
  problem = null;
  persist();
  return payload.deviceToken;
}

async function accessToken() {
  if (state?.account) {
    const expires = Date.parse(state.accessExpiresAt ?? '');
    if (state.accessToken && (!Number.isFinite(expires) || expires - Date.now() > TOKEN_SKEW_MS)) return state.accessToken;
    return refreshPair();
  }
  return deviceToken();
}

async function authorized(fn) {
  const token = await accessToken();
  try { return await fn(token); }
  catch (error) {
    if (error.status === 401 && error.code === 'token_expired' && state?.account) return fn(await refreshPair());
    if (error.status === 401 && state?.device && !state.account) {
      state = { ...state, device: { ...state.device, token: null } };
      return fn(await deviceToken());
    }
    throw error;
  }
}

async function loadModels(origin) {
  try {
    const payload = await call('/v1/models', { baseUrl: origin, timeout: 8000 });
    if (Array.isArray(payload?.models)) {
      models = payload.models
        .filter((item) => item && typeof item.id === 'string' && item.id && item.enabled !== false)
        .map((item) => ({
          id: item.id,
          name: typeof item.displayName === 'string' && item.displayName ? item.displayName : item.id,
          model: typeof item.vendorModel === 'string' && item.vendorModel ? item.vendorModel : item.id,
          service: typeof item.service === 'string' ? item.service : '',
          enabled: true,
        }));
    }
  } catch {}
  return models;
}

async function ensureCredential() {
  if (state?.account && state.account.status !== 'active') throw cloudError(403, 'account_inactive', '这个账号已停用。', true);
  const cached = state?.credentials?.[VENDOR];
  const expires = Date.parse(cached?.expiresAt ?? '');
  if (cached?.apiKey && Number.isFinite(expires) && expires - Date.now() > CACHE_SKEW_MS) return cached;
  let payload;
  try {
    payload = await authorized((token) => call('/v1/credentials/issue', { method: 'POST', token, body: { vendor: VENDOR } }));
  } catch (error) {
    if (error.status === 403 && state?.account) {
      state = { ...state, account: { ...state.account, status: 'disabled' }, credentials: {} };
      problem = { fatal: true, reason: '这个账号已停用。' };
      try { persist(); } catch {}
    }
    throw error;
  }
  const apiKey = typeof payload?.apiKey === 'string' ? payload.apiKey : '';
  if (!apiKey) throw cloudError(502, 'bad_response', '云端服务没有返回可用的模型密钥。');
  const record = {
    apiKey,
    baseUrl: typeof payload?.baseUrl === 'string' ? payload.baseUrl : '',
    expiresAt: typeof payload?.expiresAt === 'string' ? payload.expiresAt : null,
    fingerprint: typeof payload?.fingerprint === 'string' ? payload.fingerprint : null,
  };
  state = { ...state, credentials: { ...(state?.credentials || {}), [VENDOR]: record } };
  persist();
  return record;
}

export async function resolveLine(line, s) {
  if (!Object.hasOwn(lines, line)) throw unknownTask();
  const target = s ?? subject();
  if (target?.startsWith('account:') && target !== 'account:' + (state?.account?.id ?? '')) throw unknownSubject();
  if (target === 'device' && !state?.device) throw unknownSubject();
  const credential = await ensureCredential();
  return {
    ...lineConfig(line, credential.apiKey),
    name: lines[line].name,
    redaction: createRedaction(credential.apiKey),
    source: 'cloud',
    expiresAt: credential.expiresAt,
  };
}

export async function resolve(task, s) {
  const line = lineFor(task);
  if (!line) throw unknownTask();
  return resolveLine(line, s);
}

export function invalidate() {
  if (!state?.credentials?.[VENDOR]) return false;
  const credentials = { ...state.credentials };
  delete credentials[VENDOR];
  state = { ...state, credentials };
  try { persist(); } catch {}
  return true;
}

export async function login({ baseUrl, username, password }) {
  if (!host?.secrets?.available?.()) throw cloudError(0, 'no_encryption', '系统无法加密保存登录状态，云端线路暂不可用。');
  const origin = normalizeBaseUrl(baseUrl);
  const user = String(username ?? '').trim();
  const pass = String(password ?? '');
  if (!user || !pass) throw cloudError(400, 'invalid_argument', '请填写用户名和密码。');
  if (user.length < 3 || user.length > 32) throw cloudError(400, 'invalid_argument', '用户名应为 3 到 32 个字符。');
  const previous = state;
  try {
    const payload = await call('/v1/auth/login', {
      method: 'POST', baseUrl: origin, body: { app: APP, username: user, password: pass },
    });
    state = { baseUrl: origin, account: accountOf(payload?.account), ...pairOf(payload), credentials: {} };
    problem = null;
    persist();
    await loadModels(origin);
    return { account: publicAccount(), baseUrl: origin };
  } catch (error) {
    state = previous;
    if (error.status === 401) error.publicMessage = '用户名或密码不正确。';
    if (error.status === 403) error.publicMessage = '这个账号已停用。';
    throw error;
  }
}

export async function logout() {
  const token = state?.account ? state.accessToken : null;
  const origin = base();
  state = null;
  models = [];
  problem = null;
  try { host?.secrets?.clear?.(); } catch {}
  if (token) {
    try { await call('/v1/auth/logout', { method: 'POST', token, baseUrl: origin }); } catch {}
  }
}

export async function refresh() {
  if (!state?.account && !state?.device) {
    if (base()) await loadModels();
    return status();
  }
  try {
    if (state.account) {
      const payload = await authorized((token) => call('/v1/accounts/me', { token }));
      if (payload?.account) state = { ...state, account: { ...state.account, ...accountOf(payload.account) } };
      if (state.account.status !== 'active') problem = { fatal: true, reason: '这个账号已停用。' };
      else problem = null;
      persist();
    }
    await loadModels();
  } catch (error) {
    problem = { fatal: [401, 403].includes(error.status), reason: error.publicMessage || '云端线路暂时不可用。' };
  }
  return status();
}


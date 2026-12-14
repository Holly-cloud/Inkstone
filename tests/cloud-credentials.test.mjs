import test from 'node:test';
import assert from 'node:assert/strict';
import * as credentials from '../src/model-access/credentials/index.mjs';
import { gateways } from '../src/model-access/routes.js';

const iso = (ms) => new Date(ms).toISOString();

function makeConfig() {
  return {
    value: { modelSource: 'local', cloudBaseUrl: 'http://127.0.0.1:8080' },
    get() { return { ...this.value }; },
    update(patch) { this.value = { ...this.value, ...patch }; return { ...this.value }; },
  };
}

function makeSecrets() {
  return {
    value: null,
    available: () => true,
    read() { return this.value ? JSON.parse(JSON.stringify(this.value)) : null; },
    write(next) { this.value = JSON.parse(JSON.stringify(next)); },
    clear() { this.value = null; },
  };
}

const localSecret = 'local-fallback-key';
let localCipher = null;

function attachAll({ fetch, config = makeConfig(), secrets = makeSecrets() }) {
  credentials.attach({
    config,
    local: {
      store: { getCredential: () => localCipher, removeCredential: () => { localCipher = null; } },
      safeStorage: { isEncryptionAvailable: () => true, decryptString: () => localSecret },
    },
    cloud: { secrets, fetch },
  });
  return { config, secrets };
}

function loginPayload(overrides = {}) {
  return {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    accessExpiresAt: iso(Date.now() + 7200000),
    refreshExpiresAt: iso(Date.now() + 30 * 86400000),
    account: { id: 'acc_1', app: 'inkstone', username: 'holly', status: 'active' },
    ...overrides,
  };
}

function modelPayload() {
  return { models: [{ id: 'deepseek-chat', service: 'cfgateway', displayName: 'DeepSeek', vendorModel: 'deepseek-chat', enabled: true }] };
}

function credentialPayload(key = 'server-key-1', expiresAt = Date.now() + 30 * 86400000) {
  return { vendor: 'cfgateway', apiKey: key, baseUrl: 'https://cf.api.fan', issuedAt: iso(Date.now()), expiresAt: iso(expiresAt), fingerprint: 'fp-' + key };
}

function responder(handlers) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ path, method: init.method || 'GET', body, headers: init.headers || {} });
    const handler = handlers[path];
    if (!handler) return new Response(JSON.stringify({ error: { code: 'not_found', message: 'no route' } }), { status: 404 });
    const result = typeof handler === 'function' ? await handler({ url, init, body, calls }) : handler;
    return new Response(JSON.stringify(result.body), { status: result.status || 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch, calls };
}

test('登录后拿到账号、服务端模型清单，来源开关写进配置项', async () => {
  localCipher = null;
  const { fetch, calls } = responder({
    '/v1/auth/login': { body: loginPayload() },
    '/v1/models': { body: modelPayload() },
    '/v1/credentials/issue': { body: credentialPayload() },
  });
  const { config, secrets } = attachAll({ fetch: fetch });
  const account = await credentials.login('http://127.0.0.1:8080/', 'holly', 'correct-horse-battery');
  assert.equal(account.username, 'holly');
  assert.equal(config.value.modelSource, 'cloud');
  assert.equal(config.value.cloudBaseUrl, 'http://127.0.0.1:8080');
  assert.equal(credentials.subject(), 'account:acc_1');
  assert.equal(credentials.status().mode, 'live');
  assert.equal(credentials.status().source, 'cloud');
  const catalog = credentials.catalog();
  assert.equal(catalog.models[0].name, 'DeepSeek');
  assert.equal(catalog.models[0].model, 'deepseek-chat');
  assert.equal(catalog.account.username, 'holly');
  assert.ok(secrets.value.accessToken, '登录令牌进了加密会话块');
  assert.ok(calls.some((call) => call.path === '/v1/models'), '登录后拉取服务端模型清单');
  const loginCall = calls.find((call) => call.path === '/v1/auth/login');
  assert.deepEqual(loginCall.body, { app: 'inkstone', username: 'holly', password: 'correct-horse-battery' });
});

test('凭据按有效期缓存，过期后自动换新，调用方拿不到裸密钥', async () => {
  localCipher = null;
  let issued = 0;
  const { fetch, calls } = responder({
    '/v1/auth/login': { body: loginPayload() },
    '/v1/models': { body: modelPayload() },
    '/v1/credentials/issue': () => { issued += 1; return { body: credentialPayload('server-key-' + issued) }; },
  });
  const { secrets } = attachAll({ fetch });
  await credentials.login('http://127.0.0.1:8080', 'holly', 'correct-horse-battery');

  const first = await credentials.resolve('draft');
  assert.equal(first.source, 'cloud');
  assert.equal(first.endpoint, gateways.pa.baseUrl + '/v1/responses');
  assert.equal(first.headers.Authorization, 'Bearer server-key-1');
  assert.equal(Object.hasOwn(first, 'key'), false);
  assert.equal(first.redaction.redact('Bearer server-key-1'), '［已隐藏］');
  await credentials.resolve('dialogue');
  assert.equal(issued, 1, '有效期内不重复签发');

  secrets.value.credentials.cfgateway.expiresAt = iso(Date.now() - 1000);
  attachAll({ fetch, config: { get: () => ({ modelSource: 'cloud', cloudBaseUrl: 'http://127.0.0.1:8080' }), update: () => {} }, secrets });
  const second = await credentials.resolve('draft');
  assert.equal(second.headers.Authorization, 'Bearer server-key-2');
  assert.equal(issued, 2);
  assert.equal(calls.filter((call) => call.path === '/v1/credentials/issue').length, 2);
});

test('访问令牌过期时先刷新再签发，不要求重新登录', async () => {
  localCipher = null;
  let refreshed = 0;
  const { fetch, calls } = responder({
    '/v1/auth/login': { body: loginPayload() },
    '/v1/models': { body: modelPayload() },
    '/v1/auth/refresh': () => {
      refreshed += 1;
      return { body: loginPayload({ accessToken: 'access-2', refreshToken: 'refresh-2' }) };
    },
    '/v1/credentials/issue': () => ({ body: credentialPayload('server-key-' + (refreshed ? 'rotated' : 'fresh')) }),
  });
  const { secrets } = attachAll({ fetch });
  await credentials.login('http://127.0.0.1:8080', 'holly', 'correct-horse-battery');

  secrets.value.accessExpiresAt = iso(Date.now() - 1000);
  attachAll({ fetch, config: { get: () => ({ modelSource: 'cloud', cloudBaseUrl: 'http://127.0.0.1:8080' }), update: () => {} }, secrets });
  const result = await credentials.resolve('draft');
  assert.equal(refreshed, 1);
  assert.equal(result.headers.Authorization, 'Bearer server-key-rotated');
  assert.equal(secrets.value.accessToken, 'access-2');
  assert.equal(calls.filter((call) => call.path === '/v1/auth/refresh').length, 1);
  assert.equal(calls.filter((call) => call.path === '/v1/credentials/issue').at(-1).headers.Authorization, 'Bearer access-2');
});

test('账号停用时给出可读提示；本机有密钥就回落到本机线路', async () => {
  localCipher = null;
  const { fetch } = responder({
    '/v1/auth/login': { body: loginPayload() },
    '/v1/models': { body: modelPayload() },
    '/v1/credentials/issue': { status: 403, body: { error: { code: 'account_inactive', message: 'account inactive' } } },
  });
  const { secrets } = attachAll({ fetch });
  await credentials.login('http://127.0.0.1:8080', 'holly', 'correct-horse-battery');

  await assert.rejects(credentials.resolve('draft'), (error) => /停用/.test(error.publicMessage));
  const status = credentials.status();
  assert.equal(status.mode, 'rejected', '没有本机密钥时如实显示不可用');
  assert.match(status.reason, /停用/);

  localCipher = Buffer.from('cipher');
  const fallback = await credentials.resolve('draft');
  assert.equal(fallback.source, undefined);
  assert.equal(fallback.headers.Authorization, 'Bearer ' + localSecret);
  assert.equal(fallback.fallback, true);
  assert.match(fallback.fallbackReason, /停用/);
  assert.equal(credentials.status().mode, 'live', '有本机密钥时工作台继续可用');
});

test('退出后来源回到本机，登录失败不切换来源', async () => {
  localCipher = null;
  let valid = false;
  const { fetch, calls } = responder({
    '/v1/auth/login': () => (valid ? { body: loginPayload() } : { status: 401, body: { error: { code: 'unauthorized', message: 'invalid credentials' } } }),
    '/v1/models': { body: modelPayload() },
    '/v1/credentials/issue': { body: credentialPayload() },
    '/v1/auth/logout': { body: { ok: true } },
  });
  const { config, secrets } = attachAll({ fetch });

  await assert.rejects(credentials.login('http://127.0.0.1:8080', 'holly', 'wrong-password'), (error) => /用户名或密码不正确/.test(error.publicMessage));
  assert.equal(config.value.modelSource, 'local');
  assert.equal(secrets.value, null);

  valid = true;
  await credentials.login('http://127.0.0.1:8080', 'holly', 'correct-horse-battery');
  assert.equal(credentials.subject(), 'account:acc_1');
  await credentials.logout();
  assert.equal(config.value.modelSource, 'local');
  assert.equal(secrets.value, null);
  assert.equal(credentials.subject(), 'local');
  assert.ok(calls.some((call) => call.path === '/v1/auth/logout'));
});

test('不登录也能按匿名设备取云端凭据', async () => {
  localCipher = null;
  const config = makeConfig();
  config.value.modelSource = 'cloud';
  let issues = 0;
  const { fetch, calls } = responder({
    '/v1/devices/register': { body: { deviceId: 'dev_1', deviceToken: 'device-token-1', expiresAt: iso(Date.now() + 180 * 86400000) } },
    '/v1/models': { body: modelPayload() },
    '/v1/credentials/issue': () => { issues += 1; return { body: credentialPayload('device-key') }; },
  });
  const { secrets } = attachAll({ fetch, config });
  assert.equal(credentials.status().mode, 'live');
  assert.equal(credentials.status().anonymous, true);
  const result = await credentials.resolve('draft');
  assert.equal(result.headers.Authorization, 'Bearer device-key');
  assert.equal(issues, 1);
  assert.equal(calls.filter((call) => call.path === '/v1/devices/register').length, 1);
  assert.ok(secrets.value.device.secret.length >= 20);
  assert.equal(secrets.value.device.token, 'device-token-1');
});

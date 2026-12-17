import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareVersions, readManifest } from '../src/desktop/update/manifest.mjs';
import { defaultUpdateBaseUrl, isAllowedFetchUrl } from '../src/desktop/update/config.mjs';
import { buildHttpsOptions } from '../src/desktop/update/fetcher.mjs';
import { createUpdateManager } from '../src/desktop/update/manager.mjs';

const manifestUrl = defaultUpdateBaseUrl + '/update/latest.json';
const nextVersion = '0.3.12';
const assetUrl = (version) => 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v' + version + '/Inkstone-Setup-' + version + '-x64.exe';
const manifest = (overrides = {}) => ({
  channel: 'stable', version: nextVersion, url: assetUrl(nextVersion), size: 123456789,
  sha256: 'a'.repeat(64), publishedAt: '2026-12-16T12:00:00.000Z', notes: '修复问题',
  ...overrides,
});
const jsonResponse = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json', ...headers },
});
const createManager = (extra = {}) => createUpdateManager({
  version: '0.3.11', manifestUrl, directory: tmpdir(), log: () => {}, ...extra,
});
const refused = () => Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
const abortingFetch = (onCall) => (url, { signal } = {}) => {
  onCall?.(url);
  return new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
  });
};

test('版本比较：严格正式版，预发布与构建元数据不参与比较', () => {
  assert.equal(compareVersions('0.3.12', '0.3.11'), 1);
  assert.equal(compareVersions('0.3.11', '0.3.11'), 0);
  assert.equal(compareVersions('0.3.10', '0.3.11'), -1);
  assert.equal(compareVersions('v0.3.12', '0.3.11'), 1);
  assert.equal(compareVersions('0.3.12-beta.1', '0.3.11'), null);
  assert.equal(compareVersions('0.3.12+build', '0.3.11'), null);
  assert.equal(compareVersions('0.3', '0.3.11'), null);
  assert.equal(compareVersions('next', '0.3.11'), null);
});

test('清单校验：只接受 stable 正式版、更新服务 Release 附件路径、固定文件名、sha256 与正整数大小', () => {
  const valid = readManifest(manifest(), { channel: 'stable', currentVersion: '0.3.11' });
  assert.equal(valid.state, 'available');
  assert.equal(valid.version, nextVersion);
  assert.equal(valid.fileName, 'Inkstone-Setup-0.3.12-x64.exe');
  assert.equal(valid.notes, '修复问题');
  assert.equal(valid.publishedAt, '2026-12-16T12:00:00.000Z');
  assert.equal(readManifest(manifest({ sha256: 'A'.repeat(64), notes: { title: '标题', items: ['一', '二'] } }), { channel: 'stable', currentVersion: '0.3.11' }).sha256, 'a'.repeat(64));
  assert.equal(readManifest(manifest({ notes: { title: '标题', items: ['一', '二'] } }), { channel: 'stable', currentVersion: '0.3.11' }).notes, '标题\n一\n二');
  assert.equal(readManifest(manifest({ version: '0.3.11', url: assetUrl('0.3.11') }), { channel: 'stable', currentVersion: '0.3.11' }).state, 'none');
  assert.equal(readManifest(manifest({ version: '0.3.10', url: assetUrl('0.3.10') }), { channel: 'stable', currentVersion: '0.3.11' }).state, 'none');

  const cases = [
    ['通道不是 stable', manifest({ channel: 'beta' })],
    ['预发布版本', manifest({ version: '0.4.0-beta.1' })],
    ['构建后缀版本', manifest({ version: '0.4.0+meta' })],
    ['带 v 前缀的清单版本', manifest({ version: 'v0.4.0' })],
    ['非 HTTPS 下载地址', manifest({ url: manifest().url.replace('https:', 'http:') })],
    ['非更新服务主机', manifest({ url: 'https://evil.example/Holly-Cloud/Inkstone/-/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['旧 GitHub 主机', manifest({ url: 'https://github.com/Holly-cloud/Inkstone/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['非本仓库路径', manifest({ url: 'https://cnb.cool/Other/Inkstone/-/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['仓库路径大小写不符', manifest({ url: 'https://cnb.cool/holly-cloud/inkstone/-/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['缺少 /-/ 路径段', manifest({ url: 'https://cnb.cool/Holly-Cloud/Inkstone/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['asset.cnb.cool 不能直接写进清单', manifest({ url: 'https://asset.cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['tag 与版本不一致', manifest({ url: 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v0.3.13/Inkstone-Setup-0.3.12-x64.exe' })],
    ['文件名缺少 x64', manifest({ url: 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v0.3.12/Inkstone-Setup-0.3.12.exe' })],
    ['URL 带查询参数', manifest({ url: manifest().url + '?download=1' })],
    ['sha256 长度错误', manifest({ sha256: 'abc' })],
    ['sha256 含非十六进制', manifest({ sha256: 'g'.repeat(64) })],
    ['缺少 sha256', manifest({ sha256: undefined })],
    ['大小为 0', manifest({ size: 0 })],
    ['大小为负数', manifest({ size: -1 })],
    ['大小不是整数', manifest({ size: 1.5 })],
    ['大小是字符串', manifest({ size: '123' })],
    ['发布时间非法', manifest({ publishedAt: 123 })],
    ['更新说明类型非法', manifest({ notes: 123 })],
    ['更新说明条目非法', manifest({ notes: { title: '标题', items: [1] } })],
  ];
  for (const [name, payload] of cases) {
    const result = readManifest(payload, { channel: 'stable', currentVersion: '0.3.11' });
    assert.equal(result.state, 'invalid', name);
    assert.equal(result.code, 'E_MANIFEST_INVALID', name);
  }
  const loopback = 'http://127.0.0.1:4321/Holly-Cloud/Inkstone/-/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe';
  assert.equal(readManifest(manifest({ url: loopback }), { channel: 'stable', currentVersion: '0.3.11' }).state, 'invalid');
  assert.equal(readManifest(manifest({ url: loopback }), { channel: 'stable', currentVersion: '0.3.11', allowLoopback: true }).state, 'available');
});

test('版本不高于当前时也先校验完整清单，非法旧清单报无效而非 none', () => {
  const cases = [
    ['旧版本 URL 非白名单', manifest({ version: '0.3.10', url: 'https://evil.example/Holly-Cloud/Inkstone/-/releases/download/v0.3.10/Inkstone-Setup-0.3.10-x64.exe' })],
    ['旧版本哈希非法', manifest({ version: '0.3.10', url: assetUrl('0.3.10'), sha256: 'abc' })],
    ['旧版本大小非法', manifest({ version: '0.3.10', url: assetUrl('0.3.10'), size: 0 })],
    ['同版本说明非法', manifest({ version: '0.3.11', url: assetUrl('0.3.11'), notes: 123 })],
  ];
  for (const [name, payload] of cases) {
    const result = readManifest(payload, { channel: 'stable', currentVersion: '0.3.11' });
    assert.equal(result.state, 'invalid', name);
    assert.equal(result.code, 'E_MANIFEST_INVALID', name);
  }
});

test('启动静默检查只直连一次：超时不进入备用连接、不解析 DNS、不重复日志', async () => {
  const lines = [];
  let fetchCalls = 0;
  let resolverCalls = 0;
  const status = await createManager({
    fetchImpl: abortingFetch(() => { fetchCalls += 1; }),
    resolveSystem: async () => { resolverCalls += 1; return ['10.0.0.1']; },
    httpsImpl: async () => { resolverCalls += 1; throw refused(); },
    timeouts: { directMs: 25 }, log: (line) => lines.push(line),
  }).check({ manual: false });
  assert.equal(fetchCalls, 1);
  assert.equal(resolverCalls, 0);
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_TIMEOUT');
  assert.equal(status.fallbackTried, undefined);
  assert.match(status.reason, /连不上更新服务/u);
  assert.equal(lines.length, 1);
});

test('启动静默检查收到 5xx：只记录分类错误，不进入备用连接', async () => {
  let resolverCalls = 0;
  const status = await createManager({
    fetchImpl: async () => new Response('', { status: 503 }),
    resolveSystem: async () => { resolverCalls += 1; return []; },
    httpsImpl: async () => { resolverCalls += 1; throw refused(); },
    log: () => {},
  }).check({ manual: false });
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_HTTP_5XX');
  assert.equal(status.status, 503);
  assert.equal(resolverCalls, 0);
  assert.match(status.reason, /暂时不可用/u);
});

test('手动检查直连超时后走系统 DNS 多 IP，跳过失败地址并标记备用连接', async () => {
  const events = [];
  const attempts = [];
  const optionsSeen = [];
  let fetchCalls = 0;
  const status = await createManager({
    fetchImpl: abortingFetch(() => { fetchCalls += 1; }),
    resolveSystem: async (host) => {
      assert.equal(host, 'cnb.cool');
      return [{ address: '10.0.0.1', family: 4 }, { address: '10.0.0.2', family: 4 }];
    },
    resolveDoh: async () => { throw new Error('不应调用 DoH'); },
    httpsImpl: async (options) => {
      attempts.push(options.host);
      optionsSeen.push(options);
      if (options.host === '10.0.0.1') throw refused();
      return { status: 200, headers: {}, body: JSON.stringify(manifest()) };
    },
    notify: (state) => events.push(state),
    timeouts: { directMs: 25, attemptMs: 100, fallbackBudgetMs: 1000 },
  }).check({ manual: true });
  assert.equal(status.state, 'available');
  assert.equal(status.viaFallback, true);
  assert.equal(status.version, nextVersion);
  assert.equal(fetchCalls, 1);
  assert.deepEqual(attempts, ['10.0.0.1', '10.0.0.2']);
  assert.ok(events.some((event) => event.state === 'checking' && event.phase === 'direct'));
  assert.ok(events.some((event) => event.state === 'fallback' && event.attempt === 0 && event.attempts === 4));
  assert.ok(events.some((event) => event.state === 'fallback' && event.attempt === 1 && event.attempts === 4));
  assert.ok(events.some((event) => event.state === 'fallback' && event.attempt === 2 && event.attempts === 4));
  for (const options of optionsSeen) {
    assert.equal(options.servername, 'cnb.cool');
    assert.equal(options.headers.host, 'cnb.cool');
    assert.equal(options.path, '/Holly-Cloud/Inkstone/-/git/raw/main/update/latest.json');
    assert.equal(options.rejectUnauthorized, undefined);
    assert.equal('checkServerIdentity' in options, false);
    assert.equal(options.agent, false);
  }
});

test('系统 DNS 失败后使用公共 DoH 解析，结果在短 TTL 内复用且只走 HTTPS', async () => {
  let dohCalls = 0;
  const dohFetch = async (url) => {
    dohCalls += 1;
    assert.match(url, /^https:\/\/dns\.alidns\.com\/resolve\?/u);
    assert.match(url, /name=cnb\.cool/u);
    assert.match(url, /type=A/u);
    return jsonResponse({ Status: 0, Answer: [{ name: 'cnb.cool', type: 1, ttl: 60, data: '185.199.108.133' }] });
  };
  const httpsImpl = async (options) => {
    assert.equal(options.host, '185.199.108.133');
    assert.equal(options.servername, 'cnb.cool');
    return { status: 200, headers: {}, body: JSON.stringify(manifest()) };
  };
  const manager = createManager({
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
    dohFetchImpl: dohFetch, httpsImpl,
    resolveSystem: async () => { throw Object.assign(new Error('dns'), { code: 'ENOTFOUND' }); },
    timeouts: { directMs: 25, attemptMs: 100, fallbackBudgetMs: 1000 },
  });
  const first = await manager.check({ manual: true });
  const second = await manager.check({ manual: true });
  assert.equal(first.state, 'available');
  assert.equal(first.viaFallback, true);
  assert.equal(second.state, 'available');
  assert.equal(second.viaFallback, true);
  assert.equal(dohCalls, 1, 'DoH 结果缓存在内存中短 TTL 复用');
});

test('系统 DNS 返回不可达 IP 后调用 DoH 并尝试新地址', async () => {
  const tried = [];
  let dohCalls = 0;
  const status = await createManager({
    fetchImpl: async () => { throw new TypeError('failed'); },
    resolveSystem: async () => ['10.0.0.1'],
    resolveDoh: async () => { dohCalls += 1; return ['10.0.0.2']; },
    httpsImpl: async (options) => {
      tried.push(options.host);
      if (options.host === '10.0.0.1') throw refused();
      return { status: 200, headers: {}, body: JSON.stringify(manifest()) };
    },
    timeouts: { directMs: 20, attemptMs: 100, fallbackBudgetMs: 1000 },
  }).check({ manual: true });
  assert.equal(status.state, 'available');
  assert.equal(status.viaFallback, true);
  assert.equal(dohCalls, 1);
  assert.deepEqual(tried, ['10.0.0.1', '10.0.0.2']);
});

test('系统 DNS 与 DoH 都失败：分类为 DNS 错误且不发起 IP 连接', async () => {
  let httpsCalls = 0;
  const status = await createManager({
    fetchImpl: async () => { throw new TypeError('failed'); },
    dohEndpoints: ['https://dns.alidns.com/resolve'],
    dohFetchImpl: async () => new Response('', { status: 503 }),
    resolveSystem: async () => [],
    httpsImpl: async () => { httpsCalls += 1; return { status: 200, headers: {}, body: '{}' }; },
    timeouts: { directMs: 20, dnsMs: 20, dohMs: 20, attemptMs: 20, fallbackBudgetMs: 500 },
  }).check({ manual: true });
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_DNS');
  assert.equal(status.fallbackTried, true);
  assert.equal(httpsCalls, 0);
  assert.match(status.reason, /连不上更新服务/u);
});

test('备用连接最多尝试 4 个去重 IP，失败后停止且不循环', async () => {
  const tried = [];
  let dohCalls = 0;
  const status = await createManager({
    fetchImpl: async () => { throw new TypeError('failed'); },
    resolveSystem: async () => ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.5', '10.0.0.1'].map((address) => ({ address, family: 4 })),
    resolveDoh: async () => { dohCalls += 1; return ['10.0.0.1']; },
    httpsImpl: async (options) => { tried.push(options.host); throw refused(); },
    timeouts: { directMs: 20, attemptMs: 100, fallbackBudgetMs: 2000, maxAttempts: 4 },
  }).check({ manual: true });
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_NETWORK');
  assert.equal(status.fallbackTried, true);
  assert.equal(status.attempts, 4);
  assert.equal(dohCalls, 1, '系统地址连接失败后仍会尝试 DoH');
  assert.equal(tried.length, 4);
  assert.deepEqual(tried, ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4']);
  assert.equal(new Set(tried).size, 4);
});

test('单 IP 超时与总预算限制：不会无限等待', async () => {
  const started = Date.now();
  let httpsCalls = 0;
  const status = await createManager({
    fetchImpl: async () => { throw new TypeError('failed'); },
    resolveSystem: async () => ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.5'].map((address) => ({ address, family: 4 })),
    resolveDoh: async () => [],
    httpsImpl: () => { httpsCalls += 1; return new Promise(() => {}); },
    timeouts: { directMs: 15, dnsMs: 20, attemptMs: 40, dohMs: 20, fallbackBudgetMs: 100, maxAttempts: 4 },
  }).check({ manual: true });
  const elapsed = Date.now() - started;
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_TIMEOUT');
  assert.equal(status.fallbackTried, true);
  assert.ok(httpsCalls >= 1 && httpsCalls <= 4);
  assert.ok(elapsed >= 80, '尝试应耗到预算：' + elapsed);
  assert.ok(elapsed < 800, '总预算约 100ms，不应无限等待：' + elapsed);
});

test('直连重定向逐跳校验白名单：非白名单主机立即拒绝', async () => {
  const calls = [];
  const status = await createManager({
    fetchImpl: async (url) => {
      calls.push(url);
      return new Response(null, { status: 302, headers: { location: 'https://evil.example/update/latest.json' } });
    },
    resolveSystem: async () => { throw new Error('不应进入备用连接'); },
  }).check({ manual: true });
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_REDIRECT_HOST');
  assert.equal(status.fallbackTried, undefined);
  assert.equal(calls.length, 1);
});

test('白名单内重定向继续请求并成功读取清单', async () => {
  const calls = [];
  const status = await createManager({
    fetchImpl: async (url) => {
      calls.push(url);
      if (calls.length === 1) return new Response(null, { status: 302, headers: { location: 'https://asset.cnb.cool/assets/t/example' } });
      return jsonResponse(manifest());
    },
    log: () => {},
  }).check({ manual: false });
  assert.equal(status.state, 'available');
  assert.deepEqual(calls, [
    'https://cnb.cool/Holly-Cloud/Inkstone/-/git/raw/main/update/latest.json',
    'https://asset.cnb.cool/assets/t/example',
  ]);
});

test('备用连接收到非白名单重定向立即停止，不再尝试更多地址', async () => {
  let attempts = 0;
  let dohCalls = 0;
  const status = await createManager({
    fetchImpl: async () => { throw new TypeError('failed'); },
    resolveSystem: async () => ['10.0.0.1', '10.0.0.2'],
    resolveDoh: async () => { dohCalls += 1; return ['10.0.0.9']; },
    httpsImpl: async () => { attempts += 1; return { status: 302, headers: { Location: 'https://evil.example/x' }, body: '' }; },
    timeouts: { directMs: 20, attemptMs: 100, fallbackBudgetMs: 1000 },
  }).check({ manual: true });
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_REDIRECT_HOST');
  assert.equal(status.fallbackTried, true);
  assert.equal(attempts, 1);
  assert.equal(dohCalls, 0);
});

test('无新版本是检查成功：版本相同与较旧都保留云端版本号且不进入 error', async () => {
  const events = [];
  const lines = [];
  const manager = createManager({
    fetchImpl: async () => jsonResponse(manifest({ version: '0.3.11', url: assetUrl('0.3.11') })),
    notify: (state) => events.push(state),
    log: (line) => lines.push(line),
  });
  const same = await manager.check({ manual: true });
  assert.equal(same.state, 'none');
  assert.equal(same.connected, true);
  assert.equal(same.code, undefined);
  assert.equal(same.empty, undefined);
  assert.equal(same.version, '0.3.11');
  assert.equal(same.cloudVersion, '0.3.11');
  assert.equal(same.currentVersion, '0.3.11');
  assert.equal(same.older, undefined);
  assert.equal(lines.length, 0, '无新版本不记失败日志');
  assert.equal(events.some((event) => event.state === 'error'), false);
  assert.equal(events.at(-1).state, 'none');
  assert.equal(events.at(-1).cloudVersion, '0.3.11');
  assert.equal(manager.status().state, 'none');
  assert.equal(manager.status().cloudVersion, '0.3.11');

  const olderEvents = [];
  const older = await createManager({
    fetchImpl: async () => jsonResponse(manifest({ version: '0.3.10', url: assetUrl('0.3.10') })),
    notify: (state) => olderEvents.push(state),
  }).check({ manual: false });
  assert.equal(older.state, 'none');
  assert.equal(older.code, undefined);
  assert.equal(older.version, '0.3.10');
  assert.equal(older.cloudVersion, '0.3.10');
  assert.equal(older.currentVersion, '0.3.11');
  assert.equal(older.older, true);
  assert.equal(olderEvents.some((event) => event.state === 'error'), false);
  assert.equal(olderEvents.at(-1).state, 'none');
  assert.equal(olderEvents.at(-1).cloudVersion, '0.3.10');
});

test('HTTP 错误分类：404 为云端暂无更新的信息态，403/429 不进入备用连接，5xx 手动进入备用连接', async () => {
  let resolverCalls = 0;
  const notFoundEvents = [];
  const notFound = await createManager({
    fetchImpl: async () => new Response('', { status: 404 }),
    resolveSystem: async () => { resolverCalls += 1; return []; },
    notify: (state) => notFoundEvents.push(state),
    log: () => {},
  }).check({ manual: true });
  assert.equal(notFound.state, 'none');
  assert.equal(notFound.empty, true);
  assert.equal(notFound.connected, true);
  assert.equal(notFound.code, undefined);
  assert.equal(notFound.version, undefined);
  assert.equal(notFound.cloudVersion, undefined);
  assert.equal(notFound.reason, '云端暂无更新信息。');
  assert.equal(notFound.fallbackTried, undefined);
  assert.equal(resolverCalls, 0);
  assert.equal(notFoundEvents.some((event) => event.state === 'error'), false);

  const forbidden = await createManager({ fetchImpl: async () => new Response('', { status: 403 }), log: () => {} }).check({ manual: true });
  assert.equal(forbidden.code, 'E_HTTP_403');
  assert.equal(forbidden.connected, undefined);
  assert.match(forbidden.reason, /限制访问/u);

  const limited = await createManager({
    fetchImpl: async () => new Response('', { status: 429, headers: { 'retry-after': '120' } }), log: () => {},
  }).check({ manual: true });
  assert.equal(limited.code, 'E_HTTP_429');
  assert.equal(limited.retryAfter, '120');

  const events = [];
  let fetchCalls = 0;
  const viaFallback = await createManager({
    fetchImpl: async () => { fetchCalls += 1; return new Response('', { status: 503 }); },
    resolveSystem: async () => ['10.0.0.2'],
    resolveDoh: async () => [],
    httpsImpl: async () => ({ status: 200, headers: {}, body: JSON.stringify(manifest()) }),
    notify: (state) => events.push(state),
    timeouts: { directMs: 20, attemptMs: 100, fallbackBudgetMs: 1000 },
  }).check({ manual: true });
  assert.equal(viaFallback.state, 'available');
  assert.equal(viaFallback.connected, true);
  assert.equal(viaFallback.viaFallback, true);
  assert.equal(fetchCalls, 1);
  assert.ok(events.some((event) => event.state === 'fallback'));

  const allBad = await createManager({
    fetchImpl: async () => new Response('', { status: 500 }),
    resolveSystem: async () => ['10.0.0.2'],
    resolveDoh: async () => [],
    httpsImpl: async () => ({ status: 502, headers: {}, body: '' }),
    log: () => {},
    timeouts: { directMs: 20, attemptMs: 100, fallbackBudgetMs: 1000, maxAttempts: 2 },
  }).check({ manual: true });
  assert.equal(allBad.state, 'error');
  assert.equal(allBad.code, 'E_HTTP_5XX');
  assert.equal(allBad.fallbackTried, true);
  assert.match(allBad.reason, /暂时不可用/u);
});

test('直连网络错误按 cause 分类为 DNS 与 TLS 错误', async () => {
  const dns = await createManager({
    fetchImpl: async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND cnb.cool'), { code: 'ENOTFOUND' }) });
    },
    log: () => {},
  }).check({ manual: false });
  assert.equal(dns.state, 'error');
  assert.equal(dns.code, 'E_DNS');
  assert.equal(dns.fallbackTried, undefined);
  const tls = await createManager({
    fetchImpl: async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }) });
    },
    log: () => {},
  }).check({ manual: false });
  assert.equal(tls.state, 'error');
  assert.equal(tls.code, 'E_TLS');
  assert.match(tls.reason, /证书校验/u);
});

test('损坏 JSON 与不合法清单判为不可用，不下载也不回显内容', async () => {
  const lines = [];
  const broken = await createManager({
    fetchImpl: async () => new Response('{not json', { status: 200, headers: { 'content-type': 'application/json' } }),
    log: (line) => lines.push(line),
  }).check({ manual: true });
  assert.equal(broken.state, 'error');
  assert.equal(broken.connected, true);
  assert.equal(broken.code, 'E_MANIFEST_INVALID');
  assert.equal(broken.reason, '更新服务返回了不可用的信息。');
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /not json/u);

  const prerelease = await createManager({
    fetchImpl: async () => jsonResponse(manifest({ version: '0.4.0-beta.1' })),
    log: () => {},
  }).check({ manual: true });
  assert.equal(prerelease.state, 'error');
  assert.equal(prerelease.code, 'E_MANIFEST_INVALID');
});

test('并发手动检查复用同一请求，不重复访问', async () => {
  let fetchCalls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const events = [];
  const manager = createManager({
    fetchImpl: async () => { fetchCalls += 1; await gate; return jsonResponse(manifest()); },
    notify: (state) => events.push(state),
  });
  const first = manager.check({ manual: true });
  const second = manager.check({ manual: true });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(fetchCalls, 1);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.state, 'available');
  assert.equal(b.state, 'available');
  assert.equal(fetchCalls, 1);
  assert.equal(events.filter((event) => event.state === 'checking').length, 1);
});

test('启动检查进行中触发手动检查：等待并复用直连请求，失败后只接一轮备用连接', async () => {
  let fetchCalls = 0;
  let resolverCalls = 0;
  const events = [];
  const manager = createManager({
    fetchImpl: abortingFetch(() => { fetchCalls += 1; }),
    resolveSystem: async () => { resolverCalls += 1; return ['10.0.0.2']; },
    resolveDoh: async () => [],
    httpsImpl: async () => ({ status: 200, headers: {}, body: JSON.stringify(manifest()) }),
    timeouts: { directMs: 25, attemptMs: 100, fallbackBudgetMs: 500 },
    notify: (state) => events.push(state),
  });
  const startup = manager.check({ manual: false });
  const manual = manager.check({ manual: true });
  const [first, second] = await Promise.all([startup, manual]);
  assert.equal(fetchCalls, 1, '不重复直连请求');
  assert.equal(resolverCalls, 1);
  assert.equal(first.state, 'error');
  assert.equal(first.code, 'E_TIMEOUT');
  assert.equal(second.state, 'available');
  assert.equal(second.viaFallback, true);
  assert.ok(events.some((event) => event.state === 'fallback'));
});

test('HTTPS 连接参数保持 SNI、Host 与默认证书校验，未关闭校验', () => {
  const options = buildHttpsOptions(new URL(manifestUrl), '185.199.108.133');
  assert.equal(options.host, '185.199.108.133');
  assert.equal(options.servername, 'cnb.cool');
  assert.equal(options.headers.host, 'cnb.cool');
  assert.equal(options.rejectUnauthorized, undefined);
  assert.equal('checkServerIdentity' in options, false);
  assert.equal(options.agent, false);
  const source = readFileSync(new URL('../src/desktop/update/fetcher.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /rejectUnauthorized\s*:\s*false/u);
  assert.doesNotMatch(source, /checkServerIdentity\s*:/u);
});

test('Release 附件下载放行 asset.cnb.cool 重定向，非白名单主机仍拒绝', async () => {
  assert.equal(isAllowedFetchUrl('https://cnb.cool/Holly-Cloud/Inkstone/-/git/raw/main/update/latest.json'), true);
  assert.equal(isAllowedFetchUrl('https://asset.cnb.cool/assets/t/123'), true);
  assert.equal(isAllowedFetchUrl('https://asset.cnb.cool.evil.example/assets/t/123'), false);
  assert.equal(isAllowedFetchUrl('https://github.com/Holly-cloud/Inkstone/releases/download/v0.3.12/x.exe'), false);
  assert.equal(isAllowedFetchUrl('https://raw.githubusercontent.com/Holly-cloud/Inkstone/main/update/latest.json'), false);
  assert.equal(isAllowedFetchUrl('https://evil.example/x'), false);
  const content = Buffer.from('synthetic release asset bytes');
  const hash = createHash('sha256').update(content).digest('hex');
  const version = '0.3.12';
  const fileName = 'Inkstone-Setup-0.3.12-x64.exe';
  const asset = assetUrl(version);
  const payload = manifest({ version, url: asset, size: content.length, sha256: hash });
  const releaseAsset = 'https://asset.cnb.cool/assets/t/example-token';
  async function runDownload(redirectTo) {
    const directory = await mkdtemp(join(tmpdir(), 'inkstone-update-redirect-'));
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      if (url === manifestUrl) return jsonResponse(payload);
      if (url === asset) return new Response(null, { status: 302, headers: { location: redirectTo } });
      if (url === releaseAsset) return new Response(content, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
      return new Response('', { status: 404 });
    };
    try {
      const manager = createUpdateManager({ version: '0.3.11', manifestUrl, directory, fetchImpl, log: () => {} });
      await manager.check({ manual: false });
      try {
        const status = await manager.download();
        return { status, calls, saved: await readFile(join(directory, fileName)) };
      } catch (error) {
        return { error, calls };
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  const positive = await runDownload(releaseAsset);
  assert.equal(positive.error, undefined);
  assert.equal(positive.status.state, 'ready');
  assert.equal(positive.saved.equals(content), true);
  assert.deepEqual(positive.calls, [manifestUrl, asset, releaseAsset]);

  const negative = await runDownload('https://asset.cnb.cool.evil.example/assets/t/example-token');
  assert.ok(negative.error);
  assert.match(negative.error.publicMessage, /不允许的位置/u);
  assert.deepEqual(negative.calls, [manifestUrl, asset]);
});

test('备用总预算为硬上限：慢 DoH 多端点不超预算且限制请求次数', async () => {
  async function run(timeouts, budgetMs) {
    let calls = 0;
    let httpsCalls = 0;
    const started = Date.now();
    const status = await createManager({
      fetchImpl: async () => { throw new TypeError('failed'); },
      resolveSystem: async () => [],
      dohEndpoints: ['https://dns.alidns.com/resolve', 'https://doh.pub/dns-query', 'https://cloudflare-dns.com/dns-query'],
      dohFetchImpl: () => { calls += 1; return new Promise(() => {}); },
      httpsImpl: async () => { httpsCalls += 1; throw new Error('不应发起 IP 连接'); },
      timeouts: { directMs: 15, dnsMs: 30, attemptMs: 40, fallbackBudgetMs: budgetMs, maxAttempts: 4, ...timeouts },
    }).check({ manual: true });
    return { status, calls, httpsCalls, elapsed: Date.now() - started };
  }
  const tight = await run({ dohMs: 2500 }, 150);
  assert.equal(tight.status.state, 'error');
  assert.equal(tight.status.fallbackTried, true);
  assert.equal(tight.status.attempts, 0);
  assert.equal(tight.httpsCalls, 0);
  assert.equal(tight.calls, 1, '预算耗尽后不再发起 AAAA 或下一端点');
  assert.ok(tight.elapsed >= 110 && tight.elapsed < 400, '总耗时受 150ms 预算约束：' + tight.elapsed);

  const stepped = await run({ dohMs: 50 }, 150);
  assert.equal(stepped.status.state, 'error');
  assert.equal(stepped.status.fallbackTried, true);
  assert.equal(stepped.status.attempts, 0);
  assert.equal(stepped.httpsCalls, 0);
  assert.ok(stepped.calls >= 1 && stepped.calls <= 3, '多端点慢响应只发有限请求：' + stepped.calls);
  assert.ok(stepped.elapsed >= 110 && stepped.elapsed < 400, '多端点总耗时受 150ms 预算约束：' + stepped.elapsed);
});

test('备用总预算同样约束慢系统 DNS：耗尽后不再查 DoH 或连接 IP', async () => {
  let dohCalls = 0;
  let httpsCalls = 0;
  const started = Date.now();
  const status = await createManager({
    fetchImpl: async () => { throw new TypeError('failed'); },
    resolveSystem: () => new Promise(() => {}),
    resolveDoh: async () => { dohCalls += 1; return ['10.0.0.1']; },
    httpsImpl: async () => { httpsCalls += 1; return { status: 200, headers: {}, body: JSON.stringify(manifest()) }; },
    timeouts: { directMs: 15, dnsMs: 500, attemptMs: 100, fallbackBudgetMs: 100, maxAttempts: 4 },
  }).check({ manual: true });
  const elapsed = Date.now() - started;
  assert.equal(status.state, 'error');
  assert.equal(status.code, 'E_TIMEOUT');
  assert.equal(status.fallbackTried, true);
  assert.equal(dohCalls, 0);
  assert.equal(httpsCalls, 0);
  assert.ok(elapsed >= 70 && elapsed < 350, 'DNS 超时后不继续消耗总预算：' + elapsed);
});

test('备用连接收到 404 也标注已连接更新服务且经过备用连接', async () => {
  const result = await createManager({
    fetchImpl: async () => new Response('', { status: 503 }),
    resolveSystem: async () => ['10.0.0.2'],
    resolveDoh: async () => [],
    httpsImpl: async () => ({ status: 404, headers: {}, body: '' }),
    timeouts: { directMs: 20, attemptMs: 100, fallbackBudgetMs: 1000, maxAttempts: 2 },
  }).check({ manual: true });
  assert.equal(result.state, 'none');
  assert.equal(result.empty, true);
  assert.equal(result.connected, true);
  assert.equal(result.viaFallback, true);
  assert.equal(result.code, undefined);
});

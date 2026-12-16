import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { compareVersions, readManifest } from '../src/desktop/update/manifest.mjs';
import { defaultUpdateBaseUrl } from '../src/desktop/update/config.mjs';
import { buildHttpsOptions } from '../src/desktop/update/github-fetch.mjs';
import { createUpdateManager } from '../src/desktop/update/manager.mjs';

const manifestUrl = defaultUpdateBaseUrl + '/update/latest.json';
const nextVersion = '0.3.12';
const assetUrl = (version) => 'https://github.com/Holly-cloud/Inkstone/releases/download/v' + version + '/Inkstone-Setup-' + version + '-x64.exe';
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

test('清单校验：只接受 stable 正式版、GitHub Release 资产路径、固定文件名、sha256 与正整数大小', () => {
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
    ['非 GitHub 主机', manifest({ url: 'https://evil.example/Holly-cloud/Inkstone/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['非本仓库路径', manifest({ url: 'https://github.com/Other/Inkstone/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe' })],
    ['tag 与版本不一致', manifest({ url: 'https://github.com/Holly-cloud/Inkstone/releases/download/v0.3.13/Inkstone-Setup-0.3.12-x64.exe' })],
    ['文件名缺少 x64', manifest({ url: 'https://github.com/Holly-cloud/Inkstone/releases/download/v0.3.12/Inkstone-Setup-0.3.12.exe' })],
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
  const loopback = 'http://127.0.0.1:4321/Holly-cloud/Inkstone/releases/download/v0.3.12/Inkstone-Setup-0.3.12-x64.exe';
  assert.equal(readManifest(manifest({ url: loopback }), { channel: 'stable', currentVersion: '0.3.11' }).state, 'invalid');
  assert.equal(readManifest(manifest({ url: loopback }), { channel: 'stable', currentVersion: '0.3.11', allowLoopback: true }).state, 'available');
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
  assert.match(status.reason, /连不上 GitHub/u);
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
      assert.equal(host, 'raw.githubusercontent.com');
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
    assert.equal(options.servername, 'raw.githubusercontent.com');
    assert.equal(options.headers.host, 'raw.githubusercontent.com');
    assert.equal(options.path, '/Holly-cloud/Inkstone/main/update/latest.json');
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
    assert.match(url, /name=raw\.githubusercontent\.com/u);
    assert.match(url, /type=A/u);
    return jsonResponse({ Status: 0, Answer: [{ name: 'raw.githubusercontent.com', type: 1, ttl: 60, data: '185.199.108.133' }] });
  };
  const httpsImpl = async (options) => {
    assert.equal(options.host, '185.199.108.133');
    assert.equal(options.servername, 'raw.githubusercontent.com');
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
  assert.match(status.reason, /连不上 GitHub/u);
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

test('直连重定向逐跳校验白名单：非 GitHub 主机立即拒绝', async () => {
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
      if (calls.length === 1) return new Response(null, { status: 302, headers: { location: 'https://github.com/Holly-cloud/Inkstone/raw/main/update/latest.json' } });
      return jsonResponse(manifest());
    },
    log: () => {},
  }).check({ manual: false });
  assert.equal(status.state, 'available');
  assert.deepEqual(calls, [
    'https://raw.githubusercontent.com/Holly-cloud/Inkstone/main/update/latest.json',
    'https://github.com/Holly-cloud/Inkstone/raw/main/update/latest.json',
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

test('HTTP 错误分类：404/403/429 不进入备用连接，5xx 手动进入备用连接', async () => {
  let resolverCalls = 0;
  const notFound = await createManager({
    fetchImpl: async () => new Response('', { status: 404 }),
    resolveSystem: async () => { resolverCalls += 1; return []; },
    log: () => {},
  }).check({ manual: true });
  assert.equal(notFound.state, 'error');
  assert.equal(notFound.code, 'E_HTTP_404');
  assert.match(notFound.reason, /没有可用的更新信息/u);
  assert.equal(notFound.fallbackTried, undefined);
  assert.equal(resolverCalls, 0);

  const forbidden = await createManager({ fetchImpl: async () => new Response('', { status: 403 }), log: () => {} }).check({ manual: true });
  assert.equal(forbidden.code, 'E_HTTP_403');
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
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND raw.githubusercontent.com'), { code: 'ENOTFOUND' }) });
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
  assert.equal(options.servername, 'raw.githubusercontent.com');
  assert.equal(options.headers.host, 'raw.githubusercontent.com');
  assert.equal(options.rejectUnauthorized, undefined);
  assert.equal('checkServerIdentity' in options, false);
  assert.equal(options.agent, false);
  const source = readFileSync(new URL('../src/desktop/update/github-fetch.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /rejectUnauthorized\s*:\s*false/u);
  assert.doesNotMatch(source, /checkServerIdentity\s*:/u);
});

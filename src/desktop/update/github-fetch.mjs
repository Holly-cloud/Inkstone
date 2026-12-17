import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isAllowedFetchUrl } from './config.mjs';

export const defaultTimeouts = Object.freeze({
  directMs: 6000,
  dnsMs: 1500,
  attemptMs: 4000,
  fallbackBudgetMs: 20000,
  dohMs: 2500,
  dohCacheMs: 10 * 60 * 1000,
  maxAttempts: 4,
  maxRedirects: 5,
  maxManifestBytes: 64 * 1024,
});

export const defaultDohEndpoints = Object.freeze([
  'https://dns.alidns.com/resolve',
  'https://doh.pub/dns-query',
  'https://cloudflare-dns.com/dns-query',
]);

export class UpdateFetchError extends Error {
  constructor(code, { status, retryAfter, cause } = {}) {
    super(code);
    this.name = 'UpdateFetchError';
    this.code = code;
    if (status !== undefined) this.status = status;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
    if (cause !== undefined) this.cause = cause;
  }
}

export function updateErrorReason(code) {
  if (code === 'E_HTTP_403' || code === 'E_HTTP_429') return '更新服务暂时限制访问，请稍后再试。';
  if (code === 'E_HTTP_5XX') return '更新服务暂时不可用，稍后再试。';
  if (code === 'E_HTTP_OTHER') return '更新服务返回了异常状态，请稍后再试。';
  if (code === 'E_TLS') return '连接 GitHub 时证书校验没有通过。';
  if (code === 'E_REDIRECT_HOST' || code === 'E_REDIRECT') return '更新地址被重定向到了不允许的位置。';
  if (code === 'E_MANIFEST_INVALID' || code === 'E_RESPONSE_TOO_LARGE') return '更新服务返回了不可用的信息。';
  if (code === 'E_SOURCE_URL') return '更新地址必须使用 HTTPS。';
  return '暂时连不上 GitHub，更新没有检查。';
}

export function shouldFallbackCode(code) {
  return ['E_TIMEOUT', 'E_NETWORK', 'E_DNS', 'E_TLS', 'E_HTTP_5XX'].includes(code);
}

export function normalizeError(error) {
  if (error instanceof UpdateFetchError) return error;
  const codes = [error?.code, error?.cause?.code].map((value) => String(value ?? '').toUpperCase()).filter(Boolean);
  const name = String(error?.name ?? '');
  if (name === 'AbortError' || name === 'TimeoutError' || codes.some((code) => ['ABORT_ERR', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code))) {
    return new UpdateFetchError('E_TIMEOUT', { cause: error });
  }
  if (codes.some((code) => ['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NONAME'].includes(code))) {
    return new UpdateFetchError('E_DNS', { cause: error });
  }
  if (codes.some((code) => /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|TLS|SSL|DEPTH_ZERO|HOSTNAME_MISMATCH|EPROTO/u.test(code))) {
    return new UpdateFetchError('E_TLS', { cause: error });
  }
  const message = String(error?.message ?? '') + ' ' + String(error?.cause?.message ?? '');
  if (/certificate|self[- ]signed|ssl|tls|altname/iu.test(message)) return new UpdateFetchError('E_TLS', { cause: error });
  return new UpdateFetchError('E_NETWORK', { cause: error });
}

export function headerValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return String(headers.get(name) ?? '');
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name.toLowerCase());
  const value = key ? headers[key] : '';
  return Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '');
}

function httpErrorFromStatus(status, headers) {
  if (status === 404) return new UpdateFetchError('E_HTTP_404', { status });
  if (status === 403) return new UpdateFetchError('E_HTTP_403', { status });
  if (status === 429) {
    const retryAfter = headerValue(headers, 'retry-after').trim().slice(0, 40);
    return new UpdateFetchError('E_HTTP_429', { status, ...(retryAfter ? { retryAfter } : {}) });
  }
  if (status >= 500) return new UpdateFetchError('E_HTTP_5XX', { status });
  return new UpdateFetchError('E_HTTP_OTHER', { status });
}

function withTimeout(promise, ms, onTimeout) {
  if (!(ms > 0)) return Promise.reject(new UpdateFetchError('E_TIMEOUT'));
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { onTimeout?.(); } catch {}
      reject(new UpdateFetchError('E_TIMEOUT'));
    }, ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

async function readTextLimited(response, maxBytes) {
  const declared = Number(headerValue(response?.headers, 'content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new UpdateFetchError('E_RESPONSE_TOO_LARGE');
  const body = response?.body;
  if (body && typeof body[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let total = 0;
    for await (const chunk of body) {
      const buffer = Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        try { await body.cancel?.(); } catch {}
        throw new UpdateFetchError('E_RESPONSE_TOO_LARGE');
      }
      chunks.push(buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const text = String(await response.text());
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new UpdateFetchError('E_RESPONSE_TOO_LARGE');
  return text;
}

const isRedirect = (status) => status === 301 || status === 302 || status === 303 || status === 307 || status === 308;

async function fetchFollowingRedirects(fetchImpl, url, { headers, signal, allowLoopback, maxRedirects, maxBytes }) {
  let current = new URL(String(url));
  if (!isAllowedFetchUrl(current.href, { allowLoopback })) throw new UpdateFetchError('E_SOURCE_URL');
  let redirects = 0;
  for (;;) {
    const response = await fetchImpl(current.href, { method: 'GET', headers, redirect: 'manual', signal });
    if (isRedirect(response.status)) {
      const location = headerValue(response.headers, 'location');
      if (!location) throw new UpdateFetchError('E_REDIRECT');
      let next;
      try { next = new URL(location, current); } catch { throw new UpdateFetchError('E_REDIRECT'); }
      if (!isAllowedFetchUrl(next.href, { allowLoopback })) throw new UpdateFetchError('E_REDIRECT_HOST');
      redirects += 1;
      if (redirects > maxRedirects) throw new UpdateFetchError('E_REDIRECT');
      current = next;
      continue;
    }
    if (response.status >= 400) throw httpErrorFromStatus(response.status, response.headers);
    if (response.status < 200 || response.status >= 300) throw new UpdateFetchError('E_NETWORK');
    return { text: await readTextLimited(response, maxBytes), status: response.status };
  }
}

// 保持 Node 默认证书与主机名校验：这里不设置 rejectUnauthorized、checkServerIdentity 或自定义 CA。
export function buildHttpsOptions(url, ip, { accept = 'application/json' } = {}) {
  const target = url instanceof URL ? url : new URL(String(url));
  return {
    host: ip,
    port: target.port ? Number(target.port) : 443,
    servername: target.hostname,
    method: 'GET',
    path: target.pathname + target.search,
    headers: { host: target.host, accept, connection: 'close' },
    family: isIP(ip),
    agent: false,
  };
}

function createDefaultHttpsImpl(maxBytes) {
  return function requestHttps(options, timeoutMs) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let req;
      let timer;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback(value);
      };
      const fail = (error) => finish(reject, normalizeError(error));
      try {
        req = https.request(options, (res) => {
          const chunks = [];
          let total = 0;
          res.on('data', (chunk) => {
            const buffer = Buffer.from(chunk);
            total += buffer.length;
            if (total > maxBytes) {
              try { req.destroy(); } catch {}
              fail(new UpdateFetchError('E_RESPONSE_TOO_LARGE'));
              return;
            }
            chunks.push(buffer);
          });
          res.on('end', () => finish(resolve, { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
          res.on('error', fail);
        });
        timer = setTimeout(() => {
          try { req?.destroy(); } catch {}
          finish(reject, new UpdateFetchError('E_TIMEOUT'));
        }, timeoutMs);
        req.on('error', fail);
        req.setTimeout(timeoutMs, () => {
          try { req?.destroy(); } catch {}
          finish(reject, new UpdateFetchError('E_TIMEOUT'));
        });
        req.end();
      } catch (error) {
        fail(error);
      }
    });
  };
}

function createDohResolver({ fetchImpl, endpoints, timeouts }) {
  const cache = new Map();
  async function query(host, endpoint, type, timeoutMs) {
    let url;
    try { url = new URL(endpoint); } catch { throw new UpdateFetchError('E_DNS'); }
    if (url.protocol !== 'https:') throw new UpdateFetchError('E_DNS');
    url.searchParams.set('name', host);
    url.searchParams.set('type', type);
    const controller = new AbortController();
    const work = (async () => {
      const response = await fetchImpl(url.href, { headers: { accept: 'application/dns-json' }, redirect: 'error', signal: controller.signal });
      if (!response.ok) throw new UpdateFetchError('E_DNS');
      const text = await readTextLimited(response, timeouts.maxManifestBytes);
      let data;
      try { data = JSON.parse(text); } catch { throw new UpdateFetchError('E_DNS'); }
      const answers = Array.isArray(data?.Answer) ? data.Answer : [];
      return answers.map((item) => String(item?.data ?? '')).filter((value) => isIP(value));
    })();
    return withTimeout(work, timeoutMs, () => controller.abort());
  }
  return async function resolveDoh(host, budgetMs) {
    const key = String(host).toLowerCase();
    const now = Date.now();
    const cached = cache.get(key);
    if (cached && cached.expiresAt > now) return cached.ips.slice();
    const deadline = now + Math.max(1, Number.isFinite(budgetMs) ? budgetMs : timeouts.dohMs);
    const left = () => deadline - Date.now();
    const queryBudget = () => Math.min(timeouts.dohMs, left());
    const ips = [];
    const seen = new Set();
    for (const endpoint of endpoints) {
      if (left() <= 0) break;
      let list = [];
      try {
        const first = queryBudget();
        if (first > 0) list = await query(host, endpoint, 'A', first);
      } catch {}
      if (!list.length && left() > 0) {
        try {
          const second = queryBudget();
          if (second > 0) list = await query(host, endpoint, 'AAAA', second);
        } catch {}
      }
      for (const ip of list) if (!seen.has(ip)) { seen.add(ip); ips.push(ip); }
      if (ips.length || left() <= 0) break;
    }
    if (!ips.length) throw new UpdateFetchError('E_DNS');
    cache.set(key, { ips: ips.slice(), expiresAt: now + timeouts.dohCacheMs });
    return ips;
  };
}

export function createGithubFetcher({
  fetchImpl = globalThis.fetch,
  httpsImpl,
  resolveSystem = (host) => lookup(host, { all: true, verbatim: true }),
  resolveDoh,
  dohFetchImpl,
  dohEndpoints = defaultDohEndpoints,
  timeouts: overrides = {},
  allowLoopback = false,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('缺少可用的 fetch。');
  const timeouts = { ...defaultTimeouts, ...overrides };
  const requestHttps = httpsImpl ?? createDefaultHttpsImpl(timeouts.maxManifestBytes);
  const dohResolver = resolveDoh ?? createDohResolver({ fetchImpl: dohFetchImpl ?? fetchImpl, endpoints: dohEndpoints, timeouts });

  async function resolveSystemSafe(host, timeoutMs) {
    try {
      const result = await withTimeout(Promise.resolve().then(() => resolveSystem(host)), timeoutMs);
      const ips = [];
      for (const item of Array.isArray(result) ? result : []) {
        const value = typeof item === 'string' ? item : item?.address;
        if (typeof value === 'string' && isIP(value) && !ips.includes(value)) ips.push(value);
      }
      return ips;
    } catch {
      return [];
    }
  }

  async function directFetchText(url) {
    const controller = new AbortController();
    try {
      const response = await withTimeout(
        fetchFollowingRedirects(fetchImpl, url, {
          headers: { accept: 'application/json' },
          signal: controller.signal,
          allowLoopback,
          maxRedirects: timeouts.maxRedirects,
          maxBytes: timeouts.maxManifestBytes,
        }),
        timeouts.directMs,
        () => controller.abort(),
      );
      return { text: response.text, viaFallback: false };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async function fallbackFetch(sourceUrl, onAttempt) {
    const deadline = Date.now() + Math.max(1, timeouts.fallbackBudgetMs);
    const records = new Map();
    const seenIps = new Set();
    let current = new URL(String(sourceUrl));
    let attempts = 0;
    let redirects = 0;
    let lastError = null;
    const remaining = () => deadline - Date.now();

    async function tryIps(ips) {
      for (const ip of ips) {
        if (seenIps.has(ip)) continue;
        if (attempts >= timeouts.maxAttempts) return null;
        const left = remaining();
        if (left <= 0) {
          lastError ??= new UpdateFetchError('E_TIMEOUT');
          return null;
        }
        seenIps.add(ip);
        attempts += 1;
        try { onAttempt?.({ attempt: attempts, attempts: timeouts.maxAttempts }); } catch {}
        const timeoutMs = Math.max(1, Math.min(timeouts.attemptMs, left));
        const options = buildHttpsOptions(current, ip, { accept: 'application/json' });
        let response;
        try {
          response = await withTimeout(Promise.resolve().then(() => requestHttps(options, timeoutMs)), timeoutMs);
        } catch (error) {
          lastError = normalizeError(error);
          continue;
        }
        if (isRedirect(response.status)) {
          const location = headerValue(response.headers, 'location');
          if (!location) throw new UpdateFetchError('E_REDIRECT');
          let next;
          try { next = new URL(location, current); } catch { throw new UpdateFetchError('E_REDIRECT'); }
          if (!isAllowedFetchUrl(next.href, { allowLoopback })) throw new UpdateFetchError('E_REDIRECT_HOST');
          redirects += 1;
          if (redirects > timeouts.maxRedirects) throw new UpdateFetchError('E_REDIRECT');
          current = next;
          return { redirect: true };
        }
        if (response.status >= 400 && response.status < 500) {
          const error = httpErrorFromStatus(response.status, response.headers);
          error.viaFallback = true;
          throw error;
        }
        if (response.status >= 500) {
          lastError = httpErrorFromStatus(response.status, response.headers);
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          lastError = new UpdateFetchError('E_NETWORK');
          continue;
        }
        const body = String(response.body ?? '');
        if (Buffer.byteLength(body, 'utf8') > timeouts.maxManifestBytes) throw new UpdateFetchError('E_RESPONSE_TOO_LARGE');
        return { text: body };
      }
      return null;
    }

    try {
      while (attempts < timeouts.maxAttempts && remaining() > 0) {
        if (!isAllowedFetchUrl(current.href, { allowLoopback })) throw new UpdateFetchError('E_REDIRECT_HOST');
        const host = current.hostname;
        const key = host.toLowerCase();
        let record = records.get(key);
        if (!record) { record = { system: null, doh: null }; records.set(key, record); }
        if (record.system === null) {
          const left = remaining();
          record.system = left > 0 ? await resolveSystemSafe(host, Math.min(timeouts.dnsMs, left)) : [];
        }
        // 系统 DNS 先试最多 2 个地址，连接失败后给公共 DoH 留出尝试余量；总 IP 尝试上限仍为 4 个。
        let outcome = await tryIps(record.system.slice(0, 2));
        if (outcome?.text !== undefined) return { text: outcome.text, viaFallback: true, attempts };
        if (outcome?.redirect) continue;
        if (attempts < timeouts.maxAttempts && remaining() > 0) {
          if (record.doh === null) {
            const left = remaining();
            if (left > 0) {
              try {
                const dohTask = Promise.resolve().then(() => dohResolver(host, left));
                record.doh = resolveDoh ? await withTimeout(dohTask, left) : await dohTask;
              } catch (error) {
                lastError ??= normalizeError(error);
                record.doh = [];
              }
            } else {
              record.doh = [];
            }
          }
          outcome = await tryIps(record.doh);
          if (outcome?.text !== undefined) return { text: outcome.text, viaFallback: true, attempts };
          if (outcome?.redirect) continue;
        }
        if (attempts < timeouts.maxAttempts && remaining() > 0) {
          outcome = await tryIps(record.system.slice(2));
          if (outcome?.text !== undefined) return { text: outcome.text, viaFallback: true, attempts };
          if (outcome?.redirect) continue;
        }
        break;
      }
      throw lastError ?? new UpdateFetchError('E_TIMEOUT');
    } catch (error) {
      const normalized = normalizeError(error);
      normalized.fallbackTried = true;
      normalized.attempts = attempts;
      throw normalized;
    }
  }

  async function fallbackManifestText(url, { onFallbackStart, onFallbackAttempt } = {}) {
    if (!isAllowedFetchUrl(url, { allowLoopback })) throw new UpdateFetchError('E_SOURCE_URL');
    try { onFallbackStart?.(); } catch {}
    return fallbackFetch(url, onFallbackAttempt);
  }

  async function fetchManifestText(url, { manual = false, onFallbackStart, onFallbackAttempt } = {}) {
    if (!isAllowedFetchUrl(url, { allowLoopback })) throw new UpdateFetchError('E_SOURCE_URL');
    try {
      return await directFetchText(url);
    } catch (error) {
      const normalized = normalizeError(error);
      if (!manual || !shouldFallbackCode(normalized.code)) throw normalized;
      return fallbackManifestText(url, { onFallbackStart, onFallbackAttempt });
    }
  }

  return { maxAttempts: timeouts.maxAttempts, fetchManifestText, fallbackManifestText };
}

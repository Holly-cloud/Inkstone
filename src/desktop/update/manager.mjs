import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { isAllowedFetchUrl } from './config.mjs';
import { createUpdateFetcher, headerValue, normalizeError, shouldFallbackCode, updateErrorReason, UpdateFetchError } from './fetcher.mjs';
import { compareVersions, readManifest } from './manifest.mjs';

const downloadTimeout = 5 * 60 * 1000;
const maxDownloadRedirects = 5;
const isRedirect = (status) => status === 301 || status === 302 || status === 303 || status === 307 || status === 308;

const fail = (message) => Object.assign(new Error(message), { publicMessage: message });

// 只提示，不自动下载、不自动安装：启动静默直连一次；手动检查失败/超时才进入有限备用连接。
export function createUpdateManager({
  version, manifestUrl, channel = 'stable', allowLoopback = false, directory, platform = 'win32', arch = 'x64',
  fetchImpl = globalThis.fetch, openPath, log = (line) => console.error(line), notify = () => {},
  httpsImpl, resolveSystem, resolveDoh, dohFetchImpl, dohEndpoints, timeouts,
}) {
  const fetcher = createUpdateFetcher({ fetchImpl, httpsImpl, resolveSystem, resolveDoh, dohFetchImpl, dohEndpoints, timeouts, allowLoopback });
  let available = null;
  let knownCloudVersion = null;
  let state = { state: 'idle' };
  let inflight = null;
  const status = () => ({ ...state, platform, currentVersion: version, ...(knownCloudVersion == null ? {} : { cloudVersion: knownCloudVersion }) });
  const publish = (next) => { state = next; const snapshot = status(); try { notify(snapshot); } catch {} return snapshot; };

  function failStatus(error) {
    const normalized = normalizeError(error);
    const code = normalized.code || 'E_NETWORK';
    const next = { state: 'error', code, reason: updateErrorReason(code) };
    if (normalized.status) next.status = normalized.status;
    if (normalized.retryAfter) next.retryAfter = normalized.retryAfter;
    if (normalized.fallbackTried) {
      next.fallbackTried = true;
      next.attempts = normalized.attempts ?? 0;
    }
    return next;
  }

  function publishEmpty({ viaFallback = false } = {}) {
    available = null;
    knownCloudVersion = null;
    const reason = platform === 'darwin' ? '云端暂无 Mac 更新信息。' : '云端暂无更新信息。';
    return publish({ state: 'none', empty: true, connected: true, reason, ...(viaFallback ? { viaFallback: true } : {}) });
  }

  function settleFailure(error) {
    const normalized = normalizeError(error);
    if (normalized.code === 'E_HTTP_404') {
      // 仓库还没有发布 update/latest.json 是正常状态，不是检查失败。
      log('[update] 云端暂无更新信息（尚未发布清单）。');
      return publishEmpty({ viaFallback: normalized.viaFallback === true });
    }
    const next = failStatus(normalized);
    log('[update] 检查更新失败（' + next.code + '）：' + next.reason);
    return publish(next);
  }

  function settleManifest(text, viaFallback) {
    let payload;
    try { payload = JSON.parse(text); }
    catch {
      log('[update] 清单不可用：不是有效的 JSON');
      return { state: 'error', code: 'E_MANIFEST_INVALID', connected: true, reason: updateErrorReason('E_MANIFEST_INVALID'), ...(viaFallback ? { viaFallback: true } : {}) };
    }
    const manifest = readManifest(payload, { channel, currentVersion: version, allowLoopback, platform, arch });
    if (manifest.state === 'available') {
      available = manifest;
      knownCloudVersion = manifest.version;
      return {
        state: 'available', connected: true, version: manifest.version, cloudVersion: manifest.version,
        fileName: manifest.fileName, size: manifest.size, notes: manifest.notes, publishedAt: manifest.publishedAt,
        ...(viaFallback ? { viaFallback: true } : {}),
      };
    }
    if (manifest.state === 'none') {
      available = null;
      knownCloudVersion = manifest.version;
      return {
        state: 'none', connected: true, version: manifest.version, cloudVersion: manifest.version,
        ...(manifest.noAsset ? { noAsset: true } : {}),
        ...(compareVersions(manifest.version, version) < 0 ? { older: true } : {}),
        ...(viaFallback ? { viaFallback: true } : {}),
      };
    }
    log('[update] 清单不可用：' + manifest.reason);
    return { state: 'error', code: 'E_MANIFEST_INVALID', connected: true, reason: updateErrorReason('E_MANIFEST_INVALID'), ...(viaFallback ? { viaFallback: true } : {}) };
  }

  const fallbackCallbacks = {
    onFallbackStart: () => publish({ state: 'fallback', attempt: 0, attempts: fetcher.maxAttempts }),
    onFallbackAttempt: ({ attempt, attempts }) => publish({ state: 'fallback', attempt, attempts }),
  };

  async function runCheck(manual) {
    knownCloudVersion = null;
    publish({ state: 'checking', phase: 'direct' });
    if (!isAllowedFetchUrl(manifestUrl, { allowLoopback })) {
      const next = failStatus(new UpdateFetchError('E_SOURCE_URL'));
      log('[update] 检查更新失败（' + next.code + '）：' + next.reason);
      return publish(next);
    }
    try {
      const response = await fetcher.fetchManifestText(manifestUrl, { manual, ...fallbackCallbacks });
      return publish(settleManifest(response.text, response.viaFallback));
    } catch (error) {
      return settleFailure(error);
    }
  }

  async function runFallbackOnly() {
    try {
      const response = await fetcher.fallbackManifestText(manifestUrl, fallbackCallbacks);
      return publish(settleManifest(response.text, true));
    } catch (error) {
      return settleFailure(error);
    }
  }

  async function check({ manual = false } = {}) {
    if (state.state === 'downloading') return status();
    if (inflight) {
      if (!manual || inflight.manual) return inflight.promise;
      const first = inflight.promise;
      const join = (async () => {
        const outcome = await first;
        if (outcome?.state !== 'error' || !shouldFallbackCode(outcome.code)) return outcome;
        if (!isAllowedFetchUrl(manifestUrl, { allowLoopback })) return publish(failStatus(new UpdateFetchError('E_SOURCE_URL')));
        return runFallbackOnly();
      })();
      const entry = { promise: join, manual: true };
      inflight = entry;
      try { return await join; } finally { if (inflight === entry) inflight = null; }
    }
    const run = runCheck(manual);
    const entry = { promise: run, manual };
    inflight = entry;
    try { return await run; } finally { if (inflight === entry) inflight = null; }
  }

  async function openAsset(url, signal) {
    let current = new URL(url);
    let redirects = 0;
    for (;;) {
      const response = await fetchImpl(current.href, { redirect: 'manual', headers: { accept: 'application/octet-stream' }, signal });
      if (!isRedirect(response.status)) return response;
      const location = headerValue(response.headers, 'location');
      if (!location) throw fail('更新下载地址返回了无效的重定向。');
      let next;
      try { next = new URL(location, current); } catch { throw fail('更新下载地址返回了无效的重定向。'); }
      if (!isAllowedFetchUrl(next.href, { allowLoopback })) throw fail('更新下载地址被重定向到了不允许的位置。');
      redirects += 1;
      if (redirects > maxDownloadRedirects) throw fail('更新下载地址重定向次数过多。');
      current = next;
    }
  }

  async function download() {
    if (!available) throw fail('还没有可下载的更新。');
    if (state.state === 'downloading') throw fail('更新包正在下载。');
    const target = join(directory, available.fileName);
    const part = target + '.part';
    await mkdir(directory, { recursive: true });
    publish({ state: 'downloading', version: available.version, progress: 0 });
    try {
      const response = await openAsset(available.url, AbortSignal.timeout(downloadTimeout));
      if (!response.ok || !response.body) throw fail('下载安装包失败（更新服务返回 ' + response.status + '）。');
      const hash = createHash('sha256');
      let written = 0;
      let reported = 0;
      // 边写边算哈希；超过清单大小立刻停，避免写满磁盘。
      const file = await open(part, 'w');
      try {
        for await (const chunk of response.body) {
          written += chunk.length;
          if (written > available.size) throw fail('安装包比清单里写的大，已停止下载。');
          hash.update(chunk);
          await file.write(chunk);
          const progress = Math.min(99, Math.floor((written / available.size) * 100));
          if (progress > reported) {
            reported = progress;
            publish({ state: 'downloading', version: available.version, progress });
          }
        }
      } finally { await file.close(); }
      if (written !== available.size) throw fail('安装包大小与发布清单不一致，已拒绝安装。');
      if (hash.digest('hex') !== available.sha256) throw fail('安装包校验没通过，已拒绝安装。请从官网重新下载。');
      await unlink(target).catch(() => {});
      await rename(part, target);
      return publish({
        state: 'ready', version: available.version, fileName: available.fileName,
        size: available.size, path: target,
      });
    } catch (error) {
      await unlink(part).catch(() => {});
      publish({ state: 'failed', version: available?.version, reason: error?.publicMessage || '下载没有完成。' });
      throw error?.publicMessage ? error : fail('下载安装包失败：' + (error?.message || error));
    }
  }

  // 下载后到点击安装之间文件可能被换掉，安装前再算一次哈希。
  async function install() {
    if (state.state !== 'ready' || !available) throw fail('还没有下载完成的更新。');
    if (typeof openPath !== 'function') throw fail('此环境不能打开安装包。');
    const target = join(directory, available.fileName);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(target)) hash.update(chunk);
    if (hash.digest('hex') !== available.sha256) {
      await unlink(target).catch(() => {});
      publish({ state: 'failed', version: available.version, reason: '安装包在下载后被改动，已拒绝安装。' });
      throw fail('安装包在下载后被改动，已拒绝安装。请重新下载。');
    }
    const problem = await openPath(target);
    if (problem) throw fail('没能打开安装包：' + problem);
    return true;
  }

  return { status, check, download, install };
}

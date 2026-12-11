import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { isTrustedUrl, readManifest } from './manifest.mjs';

const checkTimeout = 8000;
const downloadTimeout = 5 * 60 * 1000;

const fail = (message) => Object.assign(new Error(message), { publicMessage: message });

// 只提示，不自动下载、不自动安装：check 由启动时静默触发一次，download/install 只由作者点击触发。
export function createUpdateManager({
  version, baseUrl, directory, app = 'inkstone', channel = 'stable',
  fetchImpl = globalThis.fetch, openPath, log = (line) => console.error(line), notify = () => {},
}) {
  let available = null;
  let state = { state: 'idle' };
  const status = () => ({ ...state, currentVersion: version, baseUrl });
  const publish = (next) => { state = next; try { notify(status()); } catch {} return status(); };

  async function check() {
    if (!isTrustedUrl(baseUrl)) {
      log('[update] 更新地址必须是 HTTPS（本机联调除外），已跳过检查：' + baseUrl);
      return publish({ state: 'error', reason: '更新地址必须使用 HTTPS。' });
    }
    if (state.state === 'downloading') return status();
    const query = '/v1/releases/' + channel + '/latest?app=' + encodeURIComponent(app)
      + '&platform=win32&arch=x64&current=' + encodeURIComponent(version);
    try {
      const response = await fetchImpl(baseUrl + query, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(checkTimeout),
      });
      if (response.status === 304) return publish({ state: 'none' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const manifest = readManifest(await response.json(), { channel, currentVersion: version });
      if (manifest.state !== 'available') {
        if (manifest.reason) log('[update] 清单不可用：' + manifest.reason);
        available = null;
        return publish({ state: 'none', version: manifest.version });
      }
      available = manifest;
      return publish({
        state: 'available', version: manifest.version, fileName: manifest.fileName,
        size: manifest.size, notes: manifest.notes, publishedAt: manifest.publishedAt,
      });
    } catch (error) {
      // 静默降级：不弹窗、不阻断写作，只在日志里留一条。
      log('[update] 检查更新失败：' + (error?.message || error));
      return publish({ state: 'error', reason: '暂时连不上更新服务。' });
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
      const response = await fetchImpl(available.url, {
        headers: { accept: 'application/octet-stream' },
        signal: AbortSignal.timeout(downloadTimeout),
      });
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

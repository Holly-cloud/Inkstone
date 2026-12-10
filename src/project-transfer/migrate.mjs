import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { maxBackup, parseBackup } from './backup.js';

export function browserMigration(openBrowser, { host = '127.0.0.1', port = 4173, signal } = {}) {
  if (!['127.0.0.1', 'localhost'].includes(host) || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('旧预览地址无效。');
  return new Promise((resolve, reject) => {
    const origin = `http://${host}:${port}`;
    const code = randomBytes(24).toString('hex');
    let done = false;
    let transferring = false;
    const finish = (error, backup) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      server.close();
      server.closeIdleConnections();
      if (error) reject(error); else resolve(backup);
    };
    const reply = (res, status, text, type = 'text/plain') => res.writeHead(status, {
      'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
    }).end(text);
    const server = createServer(async (req, res) => {
      if (req.headers.host !== `${host}:${port}`) { reply(res, 403, '无法访问。'); return; }
      if (req.method === 'GET' && req.url === '/zhijian-migration') {
        reply(res, 200, '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Inkstone · 迁移旧作品</title><h1>迁移浏览器旧作品</h1><p>作品只会传到本机的 Inkstone 桌面版，原数据保持不变。桌面版会在导入前再次预览。</p><button disabled id="send">复制作品到桌面版</button><p id="status" role="status"></p><script src="/zhijian-migration.js" defer></script></html>', 'text/html');
        return;
      }
      if (req.method === 'GET' && req.url === '/zhijian-migration.js') {
        try { reply(res, 200, await readFile(new URL('./migration-page.js', import.meta.url), 'utf8'), 'text/javascript'); }
        catch { reply(res, 500, '无法读取迁移页面。'); }
        return;
      }
      if (req.method !== 'POST' || req.url !== '/zhijian-transfer' || req.headers.origin !== origin || req.headers['x-zhijian-pair'] !== code || transferring || done) {
        reply(res, 403, '此迁移已失效，或请求并非来自旧预览地址。');
        return;
      }
      if (Number(req.headers['content-length']) > maxBackup) { reply(res, 413, '旧工作区过大。请分作品导出 JSON。'); return; }
      transferring = true;
      try {
        const parts = [];
        let size = 0;
        for await (const part of req.iterator({ destroyOnReturn: false })) {
          size += part.length;
          if (size > maxBackup) { reply(res, 413, '旧工作区过大。请分作品导出 JSON。'); req.resume(); return; }
          parts.push(part);
        }
        const raw = Buffer.concat(parts).toString('utf8');
        parseBackup(raw);
        res.once('finish', () => finish(null, raw));
        reply(res, 200, '传输完成。请返回 Inkstone 确认导入。');
      } catch (error) { if (!res.destroyed) reply(res, 400, error.message); }
      finally { transferring = false; }
    });
    const cancel = () => finish(null, null);
    const timer = setTimeout(() => finish(new Error('等待浏览器确认超时，请重试。')), 5 * 60 * 1000);
    server.requestTimeout = 20000;
    server.on('error', (error) => finish(new Error(error.code === 'EADDRINUSE' ? '旧预览端口仍在使用。先关闭旧预览服务，再迁移；也可以导入它导出的 JSON。' : '无法启动本机迁移服务。')));
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) { cancel(); return; }
    server.listen(port, '127.0.0.1', () => {
      if (done) return;
      Promise.resolve().then(() => openBrowser(`${origin}/zhijian-migration#${code}`)).catch(() => finish(new Error('无法打开默认浏览器。')));
    });
  });
}

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ManagerError, getState, projectRoot, saveState } from './store.mjs';

const publicDir = join(import.meta.dirname, 'public');
const maxBodyBytes = 512 * 1024;
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);
const securityHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(body);
}

const allowedHost = (request) => {
  const value = request.headers.host;
  if (!value) return false;
  try {
    const url = new URL('http://' + value);
    return (url.hostname === '127.0.0.1' || url.hostname === 'localhost') && Number(url.port || 80) === request.socket.localPort;
  } catch { return false; }
};

const allowedOrigin = (request) => {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return (url.hostname === '127.0.0.1' || url.hostname === 'localhost') && Number(url.port || 80) === request.socket.localPort;
  } catch { return false; }
};

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) throw Object.assign(new Error('request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function errorResponse(error) {
  if (error instanceof ManagerError) {
    return { status: error.status, value: { ok: false, errors: error.errors } };
  }
  return { status: 500, value: { ok: false, errors: [{ path: '', message: '管理器处理请求时出错，未写入任何文件。' }] } };
}

function makeHandler(root, quiet) {
  return async (request, response) => {
    try {
      if (!allowedHost(request)) { sendJson(response, 403, { ok: false, errors: [{ path: '', message: '只接受本机 127.0.0.1 访问。' }] }); return; }
      const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
      if (pathname === '/api/state') {
        if (request.method !== 'GET' && request.method !== 'HEAD') { sendJson(response, 405, { ok: false, errors: [{ path: '', message: '请使用 GET。' }] }); return; }
        try {
          const state = getState(root);
          sendJson(response, 200, { ok: true, state });
        } catch (error) {
          const { status, value } = errorResponse(error);
          if (!(error instanceof ManagerError) && !quiet) console.error('读取模型线路配置失败：' + (error?.message || '未知错误'));
          sendJson(response, status, value);
        }
        return;
      }
      if (pathname === '/api/save') {
        if (request.method !== 'POST') { sendJson(response, 405, { ok: false, errors: [{ path: '', message: '请使用 POST。' }] }); return; }
        if (!allowedOrigin(request)) { sendJson(response, 403, { ok: false, errors: [{ path: '', message: '只接受管理器页面发起的保存。' }] }); return; }
        if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
          sendJson(response, 415, { ok: false, errors: [{ path: '', message: '保存内容必须是 JSON。' }] });
          return;
        }
        let payload;
        try { payload = JSON.parse(await readBody(request)); }
        catch (error) {
          sendJson(response, error?.status === 413 ? 413 : 400, { ok: false, errors: [{ path: '', message: error?.status === 413 ? '保存内容过大，未写入任何文件。' : '保存内容不是有效的 JSON，未写入任何文件。' }] });
          return;
        }
        try {
          const result = saveState(root, payload);
          sendJson(response, 200, { ok: true, ...result });
        } catch (error) {
          const { status, value } = errorResponse(error);
          if (!(error instanceof ManagerError) && !quiet) console.error('保存模型线路配置失败：' + (error?.message || '未知错误'));
          sendJson(response, status, value);
        }
        return;
      }
      if (pathname === '/favicon.ico') { response.writeHead(204, securityHeaders).end(); return; }
      const asset = staticFiles.get(pathname);
      if (!asset) { sendJson(response, 404, { ok: false, errors: [{ path: '', message: '没有这个页面。' }] }); return; }
      if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { ...securityHeaders, Allow: 'GET, HEAD' }).end(); return; }
      try {
        const body = await readFile(join(publicDir, asset[0]));
        response.writeHead(200, { ...securityHeaders, 'Content-Type': asset[1], 'Content-Length': body.length }).end(request.method === 'HEAD' ? undefined : body);
      } catch {
        sendJson(response, 500, { ok: false, errors: [{ path: '', message: '页面资源读取失败。' }] });
      }
    } catch (error) {
      if (response.headersSent) { response.end(); return; }
      if (!quiet) console.error('管理器请求失败：' + (error?.message || '未知错误'));
      sendJson(response, 500, { ok: false, errors: [{ path: '', message: '管理器处理请求时出错。' }] });
    }
  };
}

function listen(server, port) {
  return new Promise((resolveListen, reject) => {
    const onError = (error) => { server.off('listening', onListening); reject(error); };
    const onListening = () => { server.off('error', onError); resolveListen(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

function openBrowser(url) {
  try {
    const [command, args] = process.platform === 'win32'
      ? ['cmd.exe', ['/c', 'start', '', url]]
      : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true }).unref();
  } catch {}
}

export async function startServer({ root = projectRoot, port = 4785, open = false, quiet = false, autoPort = true } = {}) {
  const resolvedRoot = resolve(root);
  let lastError = null;
  const attempts = port === 0 || !autoPort ? 1 : 20;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const candidate = port === 0 ? 0 : port + attempt;
    const server = createServer(makeHandler(resolvedRoot, quiet));
    try {
      await listen(server, candidate);
    } catch (error) {
      if (error?.code === 'EADDRINUSE' && attempt < attempts - 1) { lastError = error; continue; }
      throw error;
    }
    const actualPort = server.address().port;
    const url = 'http://127.0.0.1:' + actualPort + '/';
    if (!quiet) console.log('模型线路管理器 → ' + url + '\n编辑源码：' + resolvedRoot + '\n按 Ctrl+C 结束。');
    if (open) openBrowser(url);
    const close = () => new Promise((resolveClose) => {
      server.close(() => resolveClose());
      server.closeAllConnections?.();
    });
    return { server, root: resolvedRoot, port: actualPort, url, close };
  }
  throw lastError;
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') options.root = argv[++i];
    else if (arg === '--port') options.port = Number(argv[++i]);
    else if (arg === '--no-open') options.open = false;
    else if (arg === '--quiet') options.quiet = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error('未知参数：' + arg);
  }
  return options;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('用法：node tools/model-lines-manager/server.mjs [--root 项目目录] [--port 4785] [--no-open]');
      process.exit(0);
    }
    if (args.port !== undefined && (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535)) throw new Error('端口必须是 0–65535 的整数。');
    const handle = await startServer({
      root: args.root ? resolve(args.root) : projectRoot,
      port: args.port ?? 4785,
      open: args.open ?? !process.env.NO_OPEN,
      quiet: args.quiet === true,
      autoPort: args.port === undefined,
    });
    const stop = async () => { await handle.close(); process.exit(0); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    console.error('模型线路管理器启动失败：' + error.message);
    process.exit(1);
  }
}

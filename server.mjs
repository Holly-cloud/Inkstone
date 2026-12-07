import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { aiConfig, handleAi } from './ai-service.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/model.js', ['model.js', 'text/javascript']],
  ['/ai-client.js', ['ai-client.js', 'text/javascript']],
  ['/routes.js', ['routes.js', 'text/javascript']],
  ['/workspace-import.js', ['workspace-import.js', 'text/javascript']],
  ['/assistant-tools.js', ['assistant-tools.js', 'text/javascript']],
  ['/continuity.js', ['continuity.js', 'text/javascript']],
  ['/seed.js', ['seed.js', 'text/javascript']],
  ['/icons.js', ['icons.js', 'text/javascript']],
]);
const port = Number(process.env.PORT || 4173);
const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const origins = new Set([...hosts].map((host) => `http://${host}`));
const config = aiConfig();

createServer(async (request, response) => {
  if (!hosts.has(request.headers.host)) { response.writeHead(403).end(); return; }
  const route = request.url?.split('?')[0];
  if (route?.startsWith('/api/ai/')) { await handleAi(request, response, route, config, origins); return; }
  const asset = assets.get(route);
  if (!asset || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const bytes = await readFile(new URL(asset[0], import.meta.url));
    response.writeHead(200, {
      'Content-Type': `${asset[1]}; charset=utf-8`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'",
    }).end(request.method === 'HEAD' ? undefined : bytes);
  } catch {
    response.writeHead(500).end('Could not read asset');
  }
}).on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
}).listen(port, '127.0.0.1', () => {
  console.log(`写作工作台 → http://127.0.0.1:${port}`);
});

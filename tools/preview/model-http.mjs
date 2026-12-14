import { transportFailureCopy } from '../../src/model-access/failures.js';
import { gateways, lines, lineConfig } from '../../src/model-access/routes.js';
import { createRedaction, maxInput, RequestError, runModel } from '../../src/model-access/service.mjs';

export function aiConfig(env = process.env) {
  if (![env.WRITING_AI_BASE_URL, env.WRITING_AI_MODEL, env.WRITING_AI_API_KEY].some(Boolean)) return { mode: 'unavailable' };
  try {
    const model = env.WRITING_AI_MODEL?.trim();
    const base = new URL(env.WRITING_AI_BASE_URL);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
    if (!model || base.username || base.password || base.search || base.hash || !(base.protocol === 'https:' || (base.protocol === 'http:' && local))) throw new Error();
    const key = env.WRITING_AI_API_KEY?.trim() ?? '';
    const line = Object.values(gateways).some(({ baseUrl }) => new URL(baseUrl).origin === base.origin) && Object.keys(lines).find(id => lines[id].model === model);
    if (line) return { ...lineConfig(line, key), redaction: createRedaction(key) };
    base.pathname = base.pathname.replace(/\/+$/u, '');
    if (!base.pathname.endsWith('/chat/completions')) base.pathname += '/chat/completions';
    return { mode: 'live', protocol: 'chat-completions', model, endpoint: base.href, headers: key ? { Authorization: `Bearer ${key}` } : {}, redaction: createRedaction(key) };
  } catch {
    return { mode: 'invalid' };
  }
}

function jsonResponse(response, status, data) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(data));
}

async function requestJson(request) {
  if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) throw new RequestError(415, '请求必须是 JSON。');
  if (Number(request.headers['content-length']) > maxInput) throw new RequestError(413, '发送给模型的内容过长。');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxInput) throw new RequestError(413, '发送给模型的内容过长。');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')); }
  catch { throw new RequestError(400, '无法读取请求。'); }
}

export async function handleAi(request, response, route, config, origins) {
  if (route === '/api/ai/status' && request.method === 'GET') {
    jsonResponse(response, 200, { mode: config.mode, ...(config.mode === 'live' ? { model: config.model } : {}) });
    return;
  }
  if (route !== '/api/ai/generate' || request.method !== 'POST') {
    jsonResponse(response, 404, { error: '没有这个模型操作。' });
    return;
  }
  if (!origins.has(request.headers.origin)) {
    jsonResponse(response, 403, { error: '仅允许本地工作台发起模型请求。' });
    return;
  }
  if (config.mode !== 'live') {
    jsonResponse(response, 503, { error: '没有可用模型线路，无法生成。请检查 .env 后重启。' });
    return;
  }
  const controller = new AbortController();
  response.on('close', () => { if (!response.writableEnded) controller.abort(); });
  try {
    const body = await requestJson(request);
    if (typeof body?.task === 'string' && /^(formal-|trial-)/u.test(body.task)) throw new RequestError(400, '此任务只能从对应的桌面入口启动。');
    const text = await runModel(config, body?.task, body?.input, controller.signal);
    jsonResponse(response, 200, { text });
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof RequestError) jsonResponse(response, error.status, { error: error.transportHint ? transportFailureCopy(error.failureCode, error.transportHint).join(' ') : error.message, failureCode: error.failureCode, transportHint: error.transportHint });
    else jsonResponse(response, 502, { error: '无法读取模型服务响应。请检查网络和服务配置。' });
  }
}

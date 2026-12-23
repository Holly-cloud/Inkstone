import { failureCode, failureError } from './failures.js';
import { isModelComplianceFailure, canUseBaseFallback, baseRouteFrom, createComplianceFailure, fallbackFailedNotice, fallbackStartNotice, fallbackSuccessNotice } from './compliance-retry.js';
import { isFormal, nextFormalBatch } from '../project/formal-production.js';
import { parseReplyJson, repairReplyQuotes } from './reply-json.js';

export async function modelStatus() {
  try {
    if (globalThis.zhijianDesktop) {
      const status = await globalThis.zhijianDesktop.modelStatus();
      return status.ok && status.value?.mode !== 'demo' ? status.value : { mode: 'unavailable' };
    }
    const response = await fetch('/api/ai/status');
    if (!response.ok) return { mode: 'unavailable' };
    const status = await response.json();
    if (['unavailable', 'invalid', 'live'].includes(status.mode)) return status;
  } catch {}
  return { mode: 'unavailable' };
}

export async function modelCatalog() {
  try {
    if (globalThis.zhijianDesktop) {
      const catalog = await globalThis.zhijianDesktop.modelCatalog();
      return catalog.ok ? catalog.value : { gateway: '', lines: [] };
    }
  } catch {}
  return { gateway: '', lines: [] };
}

export async function modelRoles() {
  try {
    if (globalThis.zhijianDesktop?.modelRoles) {
      const catalog = await globalThis.zhijianDesktop.modelRoles();
      if (catalog.ok) return catalog.value;
    }
  } catch {}
  return { roles: [], lines: [], gateway: '' };
}

export async function setRoleLine(roleId, lineId) {
  if (!globalThis.zhijianDesktop?.setRoleLine) return { ok: false, error: '此入口不支持模型岗位设置。' };
  return globalThis.zhijianDesktop.setRoleLine(roleId, lineId);
}

export async function setLineModel(lineId, model) {
  if (!globalThis.zhijianDesktop?.setLineModel) return { ok: false, error: '此入口不支持模型设置。' };
  return globalThis.zhijianDesktop.setLineModel(lineId, model);
}

export async function resetModelSettings() {
  if (!globalThis.zhijianDesktop?.resetModelSettings) return { ok: false, error: '此入口不支持重置模型设置。' };
  return globalThis.zhijianDesktop.resetModelSettings();
}

export async function cloudLogin(baseUrl, username, password) {
  if (!globalThis.zhijianDesktop?.cloudLogin) return { ok: false, error: '此入口不支持云端账号。' };
  return globalThis.zhijianDesktop.cloudLogin(baseUrl, username, password);
}

export async function cloudLogout() {
  if (!globalThis.zhijianDesktop?.cloudLogout) return { ok: false, error: '此入口不支持云端账号。' };
  return globalThis.zhijianDesktop.cloudLogout();
}

let fallbackNoticeHandler = null;

export function onModelFallbackNotice(handler) {
  fallbackNoticeHandler = typeof handler === 'function' ? handler : null;
}

function announceFallback(message) {
  try { fallbackNoticeHandler?.(message); } catch {}
}

async function callModel(task, input, signal, { base = false } = {}) {
  if (globalThis.zhijianDesktop) {
    signal?.throwIfAborted();
    const requestId = crypto.randomUUID();
    const cancel = () => { void globalThis.zhijianDesktop.cancel(requestId).catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const result = await globalThis.zhijianDesktop.generate(requestId, task, input, { base, withRoute: true });
      signal?.throwIfAborted();
      if (!result.ok) throw Object.assign(failureError(failureCode(result.failureCode), result.error), { transportHint: result.transportHint, authorDetail: result.authorDetail, diagnostic: result.diagnostic, ...(result.modelRoute && { modelRoute: result.modelRoute }) });
      const raw = result.value;
      if (raw && typeof raw === 'object' && raw.__inkstoneModelRoute === true) return { value: raw.value, route: raw.route };
      return { value: raw, route: null };
    } finally { signal?.removeEventListener('abort', cancel); }
  }
  const response = await fetch('/api/ai/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task, input }), signal,
  }).catch(error => { throw failureError(signal?.aborted ? 'cancelled' : 'network', error.message); });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(failureError(failureCode(result?.failureCode), result?.error), { transportHint: result?.transportHint, authorDetail: result?.authorDetail, diagnostic: result?.diagnostic });
  if (task === 'assistant' && (result?.text?.call?.type === 'function_call' || typeof result?.text?.text === 'string')) return { value: result.text, route: null };
  if (typeof result?.text !== 'string' || !result.text.trim()) throw failureError('incomplete');
  return { value: result.text, route: null };
}

async function retryWithBase(task, input, signal, error, route, parse) {
  if (!isModelComplianceFailure(error) || error.fallbackAttempted || !canUseBaseFallback(route)) throw error;
  let baseRoute = baseRouteFrom(route);
  const fallbackNotice = fallbackStartNotice(baseRoute);
  announceFallback(fallbackNotice);
  try {
    const retry = await callModel(task, input, signal, { base: true });
    if (retry.route) baseRoute = { ...retry.route, lineLabel: retry.route.lineLabel || route.baseLabel };
    const value = parse ? await parse(retry.value) : retry.value;
    announceFallback(fallbackSuccessNotice);
    return value;
  } catch (baseError) {
    if (signal?.aborted || baseError?.failureCode === 'cancelled') throw baseError;
    announceFallback(fallbackFailedNotice);
    throw createComplianceFailure(error, baseError, route, baseError?.modelRoute ?? baseRoute, task, fallbackNotice);
  }
}

async function runGenerate(task, input, signal, parse) {
  let primaryRoute = null;
  try {
    const first = await callModel(task, input, signal, { base: false });
    primaryRoute = first.route;
    return parse ? await parse(first.value) : first.value;
  } catch (error) {
    return retryWithBase(task, input, signal, error, error?.modelRoute ?? primaryRoute, parse);
  }
}

export async function generate(task, input, signal, parse) {
  return runGenerate(task, input, signal, parse);
}

// 模型偶尔把 JSON 引号写成全角「」；只把紧跟结构分隔的引号当作 JSON 引号，正文里的「」保留。
export const repairPlanQuotes = repairReplyQuotes;

export function parsePlan(text) {
  const parsed = parseReplyJson(text, { allowArray: false });
  if (!parsed.value) {
    if (parsed.error instanceof SyntaxError) throw Object.assign(failureError('syntax', '模型返回的方案格式不正确。未应用任何修改。'), { authorDetail: parsed.detail });
    throw parsed.error;
  }
  if (parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)) return parsed.value;
  throw failureError('structure', '模型返回的方案格式不正确。未应用任何修改。');
}

export function projectInput(project) {
  return { title: project.title, genre: project.genre, intro: project.intro.slice(0, 4000), guide: project.guide.slice(0, 3000), ...(project.premise ? { premise: project.premise.slice(0, 2000) } : {}) };
}

// history 是本会话前几轮（见 assistant/session-model.js），发出去时放进 sessionHistory 字段；
// 不能用 history：输入里已有章节版本历史，同名会把两者混在一起。没有历史时不加字段，请求体与改动前一致。
export function assistantInput(book, current, view, request, projects = [], history = []) {
  const index = book.chapters.findIndex((item) => item.id === current?.id);
  const start = book.chapters.length <= 100 ? 0 : Math.max(0, index - 50);
  const visible = book.chapters.slice(start, start + 100);
  const formal = isFormal(book);
  return {
    request, view, project: projectInput(book), projectId: book.id, currentChapter: current?.id, totalChapters: book.chapters.length,
    // 正式档：给作品 id 与当前批次，助手才能用 production-* 操作，而不是猜目标或改走 changes。
    ...(formal ? { production: { mode: book.production.mode, phase: book.production.phase, planVersion: book.production.planVersion,
      planReleased: Boolean(book.production.plan), nextBatch: ['ready', 'writing'].includes(book.production.phase) ? null : nextFormalBatch(book) } } : {}),
    rules: book.rules?.items?.map(({ id, enabled }) => ({ id, enabled })),
    reviewProposals: book.review?.proposals?.filter((item) => item.chapterId === current?.id && !item.invalidated).slice(-20).map(({ id, changes }) => ({ id, changes: changes.filter((item) => item.decision === 'pending').map(({ id, paraId }) => ({ id, paraId })) })),
    reviewRevisions: book.review?.revisions?.filter((item) => item.chapterId === current?.id && !item.undone).slice(-20).map(({ id, kind }) => ({ id, kind })),
    workspaceProjects: projects.slice(0, 100).map(({ id, title }) => ({ id, title })),
    entries: book.entries.slice(0, 80).map(({ id, name, group }) => ({ id, name, group })),
    relations: book.relations.slice(0, 80).map(({ id, from, to, label }) => ({ id, from, to, label })),
    history: current?.history?.slice(0, 20).map(({ id, label, at }) => ({ id, label, at })),
    chapters: visible.map(({ id, title, beat }, offset) => ({ id, title, number: start + offset + 1, ...(Math.abs(start + offset - index) <= 4 ? { beat: beat.slice(0, 800) } : {}) })),
    threads: book.threads.slice(0, 100).map(({ id, title, setupId, payoffId, status }) => ({ id, title, setupId, payoffId, status })),
    ...(history.length ? { sessionHistory: history } : {}),
  };
}

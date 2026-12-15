import { fileURLToPath } from 'node:url';
import { aiConfig } from '../../tools/preview/model-http.mjs';
import { lineConfig, lineLabel, lines } from '../../src/model-access/routes.js';
import { createRedaction } from '../../src/model-access/service.mjs';
import { readBuiltinKey } from '../../src/model-access/credentials/builtin-key.mjs';
import { parsePlan } from '../../src/model-access/client.js';
import { nextAction, pausedWritingText } from '../../src/assistant/agent-loop.js';
import { nativeReadPlan, readData, validateTool } from '../../src/assistant/tools.js';
import { capabilityPolicy, capabilityState } from '../../src/workspace/capability-policy.js';
import { checkChapter, unresolvedFindings } from '../../src/manuscript/prose-check/index.mjs';

export const LIVE_CALL_CAP = 4;
export const LIVE_ENV_NAMES = ['WRITING_AI_BASE_URL', 'WRITING_AI_MODEL', 'WRITING_AI_API_KEY'];
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

// 每次运行最多发这么多次真实请求；调用失败也算一次，绝不自动重试。
export function createBudget(limit = LIVE_CALL_CAP) {
  let used = 0;
  return {
    limit,
    get used() { return used; },
    async call(label, fn) {
      if (used >= limit) throw Object.assign(new Error('已达调用上限 ' + limit + ' 次，拒绝继续：' + label), { code: 'LIVE_BUDGET_EXCEEDED' });
      used += 1;
      return fn();
    },
  };
}

// 密钥只进请求头；对外信息永远只有来源、线路和模型名。
export function resolveLiveConfig({ env = process.env, root = REPO_ROOT, readBuiltin = readBuiltinKey } = {}) {
  if (LIVE_ENV_NAMES.some((name) => Boolean(env[name]))) {
    const config = aiConfig(env);
    if (config.mode !== 'live') return { ok: false, reason: 'WRITING_AI_BASE_URL / WRITING_AI_MODEL / WRITING_AI_API_KEY 不完整或格式不正确。' };
    const label = config.line ? lineLabel(config.line) : '自定义线路 · ' + config.model;
    return { ok: true, source: 'env', config, label, line: config.line ?? null, model: config.model };
  }
  const builtin = readBuiltin({ packaged: false, appPath: root });
  if (!builtin) return { ok: false, reason: '未设置 ' + LIVE_ENV_NAMES.join(' / ') + '，仓库根也没有可用的 builtin-key.json（Pa 线路 DeepSeek）。' };
  const config = { ...lineConfig('deepseek', builtin), redaction: createRedaction(builtin) };
  return { ok: true, source: 'builtin-key.json', config, label: lineLabel('deepseek'), line: 'deepseek', model: lines.deepseek.model };
}

export function publicConfigInfo(resolved) {
  return { source: resolved.source, label: resolved.label, line: resolved.line, model: resolved.model };
}

// 只在内存里记摘要，不保留回包正文；usage 已由 runModel 脱敏。
export function createMemoryTrace() {
  const records = [];
  return {
    enabled: () => true,
    warn() {},
    start(info) {
      const record = { line: info.line ?? null, model: info.model ?? null, requestBytes: info.requestBytes ?? null, durationMs: null, usage: null, status: null, httpStatus: null, responseBytes: null, failureCode: null };
      records.push(record);
      return records.length;
    },
    finish(id, info) {
      const record = records[id - 1];
      if (record) Object.assign(record, { durationMs: info.durationMs ?? null, usage: info.usage ?? null, status: info.status ?? null, httpStatus: info.httpStatus ?? null, responseBytes: info.responseBytes ?? null, failureCode: info.failureCode ?? null });
    },
    list: () => records,
  };
}

export function usageTokens(usage) {
  if (!usage || typeof usage !== 'object') return { input: null, output: null, total: null };
  return {
    input: usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount ?? null,
    output: usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount ?? null,
    total: usage.total_tokens ?? usage.totalTokenCount ?? null,
  };
}

export function proseFindings(body) {
  return unresolvedFindings(checkChapter(body)).map(({ rule, level, paragraph, excerpt, message }) => ({ rule, level, paragraph, excerpt, message }));
}

// 硬契约只管格式、占位、写作术语泄漏与截断；句式/套话等风格规则只如实报告，不判红。
export function hardProseFailures(findings) {
  return findings.filter((item) => item.level === 'hard' && ['placeholder-leak', 'meta-leak', 'truncated'].includes(item.rule));
}

const writingTools = new Set(['production-single', 'production-range', 'production-all', 'production-rewrite', 'production-resume', 'production-write-pause', 'production-handoff', 'production-finalize', 'production-reopen', 'production-close', 'production-body']);

// 镜像工作台 assistantSend 的解析与分派，但不执行任何操作、不改作品。
export function evaluateAssistantReply(reply, { book, chapter }) {
  const context = { db: { projects: [book] }, book, chapter };
  if (reply?.call) {
    try {
      const plan = nativeReadPlan(reply.call, context);
      const data = readData(plan, { book });
      return { ok: true, kind: 'native-read', plan, message: data.label + '：' + data.text.slice(0, 120) };
    } catch (error) {
      return { ok: false, kind: 'invalid-native-call', message: error.message };
    }
  }
  const raw = (typeof reply === 'string' ? reply : reply?.text ?? '').trim();
  if (!raw) return { ok: false, kind: 'empty', message: '模型没有返回内容。' };
  const unfenced = raw.replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/iu, '$1').trim();
  let strict = true;
  try { JSON.parse(unfenced); } catch { strict = false; }
  let plan;
  let repaired = false;
  try {
    plan = parsePlan(raw);
    repaired = !strict;
  } catch (error) {
    if (/^[\[{]/u.test(raw)) return { ok: false, kind: 'malformed-json', message: error.message };
    plan = { kind: 'message', text: raw };
  }
  const action = nextAction(plan, { used: 0, formal: true });
  if (action.kind === 'message') return { ok: true, kind: 'message', plan, repaired, message: action.text };
  if (action.kind === 'artifact') return { ok: true, kind: 'artifact', plan, repaired, message: action.title };
  if (action.kind === 'invalid') {
    if (plan.kind === 'changes') return { ok: true, kind: 'formal-changes', plan, repaired, message: action.message };
    if (typeof plan.tool === 'string') {
      try { validateTool(plan, context); }
      catch (error) { return { ok: false, kind: 'invalid-tool', plan, repaired, message: error.message }; }
    }
    return { ok: false, kind: 'invalid-plan', plan, repaired, message: action.message };
  }
  try { validateTool(plan, context); }
  catch (error) { return { ok: false, kind: 'invalid-tool', plan, repaired, message: error.message }; }
  if (action.kind === 'suggest') return { ok: true, kind: 'suggestion', plan, repaired, message: '助手建议：' + action.label + '。' };
  if (action.kind === 'read') {
    if (typeof reply !== 'string') return { ok: false, kind: 'read-needs-native', plan, repaired, message: 'Responses 线路的取数应使用原生工具调用；模型返回了文本工具方案。' };
    return { ok: true, kind: 'read-proposal', plan, repaired, message: action.label };
  }
  if (action.kind === 'write') {
    if (plan.tool.startsWith('production-') && writingTools.has(plan.tool)) {
      const flags = { desktop: true, closing: false, activeTask: false, wrongTarget: Boolean(plan.id && plan.id !== book.id && plan.id !== chapter?.id) };
      const decision = capabilityPolicy(plan.tool, capabilityState(book, chapter, flags), 'confirm');
      if (!decision.allowed) {
        const message = decision.message || pausedWritingText(book.production?.writingBatch) || '这一步没有执行：当前不能执行这个操作。作品没有改动。';
        return { ok: Boolean(message), kind: 'blocked-next-step', plan, repaired, message };
      }
    }
    return { ok: true, kind: 'write-proposal', plan, repaired, message: '已核对助手操作。' };
  }
  return { ok: false, kind: 'unknown-action', plan, repaired, message: action.kind || '无法识别' };
}

import { failureCode, redactDiagnosticText } from './failures.js';

export const fallbackSuccessNotice = '模型未按要求返回，已临时用基础岗位模型重试成功。';
export const fallbackFailedNotice = '模型未按要求返回，已尝试基础岗位重试仍失败。';

function fallbackBaseName(route) {
  const line = route?.baseLine ?? route?.line;
  const model = route?.baseModel ?? route?.model;
  if (line === 'deepseek' || model === 'deepseek-flash') return 'deepseek';
  return model || line || 'deepseek';
}

export const fallbackStartNotice = (route) => 'AI刚才流口水了，正在让' + fallbackBaseName(route) + '接手。';

const complianceCodes = new Set(['syntax', 'structure', 'semantic']);

// 只重试模型不按要求返回的回包；网络、限流、超时、取消、鉴权等传输失败不触发。
export function isModelComplianceFailure(error) {
  if (!error || error.fallbackAttempted || error.failureCode === 'cancelled') return false;
  return error.transportHint === 'invalid-response' || complianceCodes.has(error.failureCode);
}

export function canUseBaseFallback(route) {
  return Boolean(route && route.line && route.baseLine && route.line !== route.baseLine && !route.base);
}

export function baseRouteFrom(route) {
  if (!route) return null;
  return { line: route.baseLine, model: route.baseModel, lineLabel: route.baseLabel, baseLine: route.baseLine, baseModel: route.baseModel, baseLabel: route.baseLabel, base: true };
}

const clip = (value, limit = 280) => {
  const text = redactDiagnosticText(String(value ?? '')).replace(/\s+/gu, ' ').trim();
  return text.length > limit ? text.slice(0, limit) + '…' : text;
};

function routeLabel(route) {
  return route?.lineLabel || [route?.line, route?.model].filter(Boolean).join(' · ') || '原模型';
}

function attemptRecord(role, route, error) {
  return {
    role,
    line: route?.line ?? '',
    lineLabel: route?.lineLabel || route?.line || '',
    model: route?.model || '',
    failureCode: error?.failureCode || 'operation',
    ...(error?.diagnostic?.httpStatus != null && { httpStatus: error.diagnostic.httpStatus }),
    ...(error?.transportHint && { transportHint: error.transportHint }),
    message: clip(error?.authorDetail || error?.diagnostic?.responseLabel || error?.message || ''),
  };
}

export function createComplianceFailure(primary, base, primaryRoute, baseRoute, task, fallbackNotice) {
  const primaryCode = failureCode(primary?.failureCode);
  const baseCode = failureCode(base?.failureCode);
  const primaryAttempt = attemptRecord('primary', primaryRoute, primary);
  const baseAttempt = attemptRecord('base', baseRoute, base);
  const detail = [
    fallbackFailedNotice,
    '原模型（' + routeLabel(primaryRoute) + '）：' + [primary?.failureCode || primaryCode, primaryAttempt.message].filter(Boolean).join(' '),
    '基础岗位模型（' + routeLabel(baseRoute) + '）：' + [base?.failureCode || baseCode, baseAttempt.message].filter(Boolean).join(' '),
  ].join('；');
  const diagnostic = {
    ...(primary?.diagnostic && typeof primary.diagnostic === 'object' ? primary.diagnostic : {}),
    ...(primary?.diagnostic?.code ? {} : { code: primaryCode }),
    failureCode: primaryCode,
    ...(primary?.diagnostic?.task ? {} : { task }),
    ...(primaryRoute?.lineLabel ? { lineLabel: primaryRoute.lineLabel } : {}),
    retryNotice: fallbackFailedNotice,
    ...(fallbackNotice && { fallbackNotice }),
    attempts: [primaryAttempt, baseAttempt],
  };
  return Object.assign(new Error(detail), {
    failureCode: primaryCode,
    ...(primary?.transportHint && { transportHint: primary.transportHint }),
    authorDetail: detail,
    diagnostic,
    fallbackAttempted: true,
    baseFailureCode: baseCode,
    publicMessage: detail,
  });
}

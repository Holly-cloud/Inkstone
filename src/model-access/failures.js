export const failures = Object.freeze({
  'no-route': ['transport', false, '当前没有可用的模型线路。', '请先检查模型线路设置。'],
  auth: ['transport', false, '模型服务没有授权这次请求。', '请检查密钥和模型权限后再试。'],
  rejected: ['transport', false, '模型服务拒绝了本次请求。', '请到「模型线路」检查这条线路的密钥、模型名和权限；若持续被拒绝，请更换岗位所用线路。'],
  'rate-limit': ['transport', true, '模型服务限流或额度不足。', '请稍后重试，或先检查服务额度。'],
  'local-timeout': ['transport', true, '等待模型返回时，本机超时。', '可以重试；已发出的调用可能已计费。'],
  'upstream-timeout': ['transport', true, '模型服务等待超时。', '可以稍后重试；已发出的调用可能已计费。'],
  cancelled: ['control', true, '已按你的操作停止。', '需要时可手动继续；已发出的调用可能已计费。'],
  network: ['transport', true, '没有收到模型服务的有效响应。', '请检查网络和线路后重试。'],
  envelope: ['transport', true, '模型线路返回的数据无法读取。', '可以重试；若反复失败，请检查模型线路。'],
  'too-large': ['transport', true, '模型返回的响应超过本机大小上限。', '可以重试；若反复失败，请检查线路设置。'],
  incomplete: ['transport', true, '模型没有返回可用的完整文本。', '可以重试。'],
  syntax: ['syntax', true, '模型返回的内容无法解析。', '可以重试，让模型重新返回完整结果。'],
  structure: ['structure', true, '模型返回的内容缺少必需信息或格式不对。', '可以重试，让模型按要求修正本次结果。'],
  semantic: ['semantic', true, '模型返回的内容不符合本次写作或计划约束。', '可以重试；若反复失败，请检查写作依据。'],
  'author-review': ['semantic', false, '发现需要你裁决的冲突。', '请先处理冲突，再决定是否继续。'],
  budget: ['runtime', false, '已达本次调用上限，没有追加额度。', '请先收口本批，再决定是否开始新一轮。'],
  stale: ['runtime', false, '作品或写作依据已经变化，没有应用这次结果。', '请按最新内容重新确认。'],
  save: ['runtime', false, '本次进度未能保存到本机。', '请检查数据目录是否可写，再重新确认。'],
  operation: ['runtime', false, '这一步没有完成。', '请检查当前操作条件后再试。'],
});

export const failureCode = (code, fallback = 'operation') => Object.hasOwn(failures, code) ? code : fallback;
export const failureError = (code, message = failures[code][2]) => Object.assign(new Error(message), { failureCode: code });

const retained = {
  prepare: '此前已保存的候选和已发布计划不变。',
  writing: '此前已保存的章节和检查点仍在。',
  handoff: '原正文和此前已保存的资料不变。',
  assistant: '作品和此前的对话不变。',
};

const transportCopy = {
  dns: ['域名解析失败，可能是网络或代理拦截。', '请检查网络和代理设置后重试。'],
  connection: ['连接被中断。', '请重试，或检查代理规则。'],
  tls: ['安全连接建立失败。', '请检查代理或系统证书后重试。'],
  timeout: ['等待模型服务时连接超时。', '请检查网络后重试；已发出的调用可能已计费。'],
  'not-sent': ['请求未发出。', '请检查模型线路设置后重试。'],
  'no-response': ['请求已发出，服务没有回应。', '请重试，并留意代理是否丢包。'],
  'http-error': ['模型服务返回了错误，没有提供有效响应。', '请稍后重试；若反复失败，请检查模型线路。'],
  'invalid-response': ['模型服务返回的数据无法读取。', '请重试；若反复失败，请更换岗位所用线路或检查线路设置。'],
};

export function transportFailureCopy(code, hint) {
  // 已有明确下一步的分类（如鉴权、限流、取消）优先，不用阶段覆盖。
  if ((code === 'network' || code === 'envelope' || code === 'incomplete') && Object.hasOwn(transportCopy, hint)) return transportCopy[hint];
  return failures[failureCode(code)].slice(2);
}

const replyFormatCodes = new Set(['syntax', 'structure', 'semantic']);

export function failureText(code, context, detail = '', transportHint) {
  // 筹备回包的格式/契约错误是给模型看的校验指令，不能直接当作者主文案；技术细节留在诊断里。
  if (context === 'prepare' && replyFormatCodes.has(code) && detail) {
    const fallback = detail.includes('基础岗位') ? '已尝试基础岗位重试仍失败，' : '已自动重试 2 次仍未通过，';
    return '模型返回的格式不符合本批要求（不是你的操作问题）。' + fallback + '本批候选未保存。 ' +
      retained[context] + ' 可以点「重试本批」重新生成这一批。';
  }
  const [happened, next] = transportFailureCopy(code, transportHint);
  return happened + (detail ? ' ' + detail : '') + ' ' + retained[context] + ' ' + next;
}

export const isInvalidResponseFailure = (error) => error?.transportHint === 'invalid-response';

const sensitiveName = (name) => {
  try {
    return /^(?:(?:proxy)?authorization|(?:x(?:goog|auth)?)?apikey|(?:access|refresh|auth|bearer|session|security|id)?token|key|sig|signature|(?:client)?secret|(?:private|signing|subscription)key|password|passwd|credentials?|(?:set)?cookie)$/iu.test(decodeURIComponent(name).replace(/[-_]/gu, ''));
  } catch { return false; }
};

export function redactDiagnosticText(value) {
  return String(value ?? '')
    .replace(/\b((?:proxy[-_])?authorization)["']?[\t ]*[:=][\t ]*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\r\n]*)/giu, '$1: ［已隐藏］')
    .replace(/\bBearer[\t ]+[^\s,;"'<>]+/giu, '［已隐藏］')
    .replace(/([?&](?:amp;)?)([^?&#=\s"'<>]+)=([^&#\s"'<>]*)/giu, (match, prefix, name) => sensitiveName(name) ? prefix + name + '=［已隐藏］' : match);
}

// 两次尝试的线路、模型、失败码与说明；旧诊断没有 attempts 时返回空数组，界面按旧方式只显示主错误。
export function failureAttempts(diagnostic) {
  if (!Array.isArray(diagnostic?.attempts)) return [];
  return diagnostic.attempts.filter((attempt) => attempt && typeof attempt === 'object').map((attempt) => ({
    role: attempt.role === 'base' ? 'base' : 'primary',
    roleLabel: attempt.role === 'base' ? '基础岗位' : '主岗位',
    line: attempt.lineLabel || attempt.line || '原模型',
    code: attempt.failureCode || 'operation',
    message: attempt.message || '',
  }));
}

export function diagnosticText(diagnostic) {
  if (!diagnostic || typeof diagnostic !== 'object') return '';
  const lines = [];
  const add = (label, value) => {
    if (value !== null && value !== undefined && String(value).trim() !== '') lines.push(label + '：' + redactDiagnosticText(value));
  };
  const code = diagnostic.code || diagnostic.failureCode;
  add('错误码', code);
  if (diagnostic.failureCode && diagnostic.failureCode !== code) add('失败分类', diagnostic.failureCode);
  add('时间', diagnostic.at);
  add('任务', diagnostic.task);
  add('线路', diagnostic.lineLabel || diagnostic.line);
  add('模型', diagnostic.model);
  add('协议', diagnostic.protocol);
  if (diagnostic.httpStatus !== null && diagnostic.httpStatus !== undefined) add('HTTP 状态', diagnostic.httpStatus);
  add('响应归类', diagnostic.responseLabel);
  add('内容类型', diagnostic.contentType);
  if (diagnostic.responseBytes !== null && diagnostic.responseBytes !== undefined) add('响应大小', diagnostic.responseBytes + ' 字节');
  if (diagnostic.responseLimitBytes !== null && diagnostic.responseLimitBytes !== undefined) add('响应上限', diagnostic.responseLimitBytes + ' 字节');
  add('响应结构', diagnostic.structure);
  if (diagnostic.parseError && typeof diagnostic.parseError === 'object') {
    const parts = [diagnostic.parseError.reason, diagnostic.parseError.at || diagnostic.parseError.detail].filter(Boolean);
    add('解析位置与原因', parts.join(' · ') || diagnostic.parseError.message);
  }
  add('重试情况', diagnostic.retryNotice);
  add('降级提示', diagnostic.fallbackNotice);
  if (Array.isArray(diagnostic.attempts)) for (const attempt of diagnostic.attempts) {
    const label = (attempt?.role === 'base' ? '基础岗位尝试' : '原模型尝试');
    const parts = [attempt?.lineLabel || attempt?.line, attempt?.model, attempt?.failureCode && ('错误码 ' + attempt.failureCode + (attempt.httpStatus ? ' · HTTP ' + attempt.httpStatus : '')), attempt?.message].filter(Boolean);
    if (parts.length) add(label, parts.join(' · '));
  }
  if (diagnostic.preview) {
    lines.push('响应预览' + (diagnostic.previewTruncated ? '（已截断）' : '') + '：');
    lines.push(redactDiagnosticText(diagnostic.preview));
  }
  return lines.join('\n');
}

// 真实错误探针：只读已保存的失败现场，把被主文案收起的原始错误、校验原因、上游响应与两次尝试集中显示；不发起新调用。
export function errorProbeText(source = {}) {
  if (!source || typeof source !== 'object') return '';
  const diagnostic = source.diagnostic && typeof source.diagnostic === 'object' ? source.diagnostic : null;
  const lines = [];
  let hasDetail = false;
  const add = (label, value) => {
    const text = redactDiagnosticText(value).trim();
    if (!text) return;
    if (label !== '错误码') hasDetail = true;
    lines.push(label + '：' + text);
  };
  const code = source.failureCode || source.code || diagnostic?.failureCode || diagnostic?.code;
  if (code) add('错误码', code);
  if (typeof source.authorDetail === 'string') add('原始错误', source.authorDetail);
  if (diagnostic) {
    if (diagnostic.parseError && typeof diagnostic.parseError === 'object') {
      const parts = [diagnostic.parseError.reason, diagnostic.parseError.at || diagnostic.parseError.detail].filter(Boolean);
      if (parts.length) add('校验原因', parts.join(' · '));
    }
    if (Array.isArray(diagnostic.attempts)) for (const attempt of diagnostic.attempts) {
      if (!attempt || typeof attempt !== 'object') continue;
      const parts = [attempt.failureCode && '错误码 ' + attempt.failureCode, attempt.httpStatus != null && 'HTTP ' + attempt.httpStatus, attempt.message].filter(Boolean);
      if (parts.length) add(attempt.role === 'base' ? '基础岗位原始错误' : '主岗位原始错误', parts.join(' · '));
    }
    if (diagnostic.preview) add('上游响应原文' + (diagnostic.previewTruncated ? '（已截断）' : ''), diagnostic.preview);
    const evidence = [diagnostic.responseLabel, diagnostic.httpStatus != null && 'HTTP ' + diagnostic.httpStatus, diagnostic.structure].filter(Boolean);
    if (evidence.length && !diagnostic.parseError && !diagnostic.preview) add('上游证据', evidence.join(' · '));
    if (diagnostic.fallbackNotice) add('降级提示', diagnostic.fallbackNotice);
  }
  return hasDetail ? lines.join('\n') : '';
}

export function failureDiagnosticText({ code, message = '', diagnostic } = {}) {
  if (diagnostic && typeof diagnostic === 'object') {
    const head = diagnosticText({ ...diagnostic, code: diagnostic.code || code });
    return [head, message ? '失败说明：' + redactDiagnosticText(message) : ''].filter(Boolean).join('\n');
  }
  return ['错误码：' + redactDiagnosticText(code || '未知'), message ? '失败说明：' + redactDiagnosticText(message) : ''].filter(Boolean).join('\n');
}

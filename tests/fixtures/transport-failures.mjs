export const transportFailureCases = [
  ['dns', 'network', 'not-sent', 'ENOTFOUND', null, '域名解析失败，可能是网络或代理拦截。', '请检查网络和代理设置后重试。'],
  ['reset', 'network', 'no-response', 'ECONNRESET', null, '连接被中断。', '请重试，或检查代理规则。'],
  ['tls', 'network', 'not-sent', 'SELF_SIGNED_CERT_IN_CHAIN', null, '安全连接建立失败。', '请检查代理或系统证书后重试。'],
  ['silent', 'network', 'no-response', null, null, '请求已发出，服务没有回应。', '请重试，并留意代理是否丢包。'],
  ['http', 'network', 'http-error', null, 503, '模型服务返回了错误，没有提供有效响应。', '请稍后重试；若反复失败，请检查模型设置。'],
  ['html', 'envelope', 'invalid-response', null, 200, '模型服务返回的数据无法读取。', '请重试；若反复失败，请更换岗位所用线路或检查线路设置。'],
];

export function failTransport(mode, code, status) {
  if (mode === 'html') return new Response('<html>');
  if (status) return new Response(null, { status });
  const message = 'https://diagnostic.invalid/?arbitrary_param=fixture-url-secret Authorization: fixture-header-secret';
  const cause = Object.assign(new Error(message), { code: code ?? 'FIXTURE_UNKNOWN_SECRET' });
  throw new TypeError('fetch failed', { cause: mode === 'reset' ? new AggregateError([cause]) : cause });
}

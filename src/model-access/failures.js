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
  'invalid-response': ['模型服务返回的数据无法读取。', '可以重试；若反复失败，请检查模型线路。'],
};

export function transportFailureCopy(code, hint) {
  // 已有明确下一步的分类（如鉴权、限流、取消）优先，不用阶段覆盖。
  if ((code === 'network' || code === 'envelope' || code === 'incomplete') && Object.hasOwn(transportCopy, hint)) return transportCopy[hint];
  return failures[failureCode(code)].slice(2);
}

export function failureText(code, context, detail = '', transportHint) {
  const [happened, next] = transportFailureCopy(code, transportHint);
  if (code === 'structure' && context === 'prepare' && detail) return detail.replace(/。$/u, '') + '，本批候选未保存。 ' + retained[context] + ' ' + next;
  return happened + (detail ? ' ' + detail : '') + ' ' + retained[context] + ' ' + next;
}

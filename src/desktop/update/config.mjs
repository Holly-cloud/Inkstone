// 更新服务地址是可配置项：换域名只改这里或环境变量 INKSTONE_UPDATE_BASE_URL，其他代码不动。
export const defaultUpdateBaseUrl = 'http://127.0.0.1:8080';
export const updateChannel = 'stable';
export const updateApp = 'inkstone';

export function resolveUpdateBaseUrl(env = process.env) {
  const value = String(env?.INKSTONE_UPDATE_BASE_URL ?? '').trim() || defaultUpdateBaseUrl;
  return value.replace(/\/+$/u, '');
}

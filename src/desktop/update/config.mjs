// 更新源固定为公开仓库 Holly-cloud/Inkstone 的清理清单；环境变量仅用于本机测试与诊断。
export const updateChannel = 'stable';
export const updateRepo = 'Holly-cloud/Inkstone';
export const updateBranch = 'main';
export const defaultUpdateBaseUrl = 'https://raw.githubusercontent.com/Holly-cloud/Inkstone/main';
export const manifestPath = '/update/latest.json';
export const githubHosts = new Set(['raw.githubusercontent.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'api.github.com']);
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function isLoopbackHost(hostname) {
  return loopbackHosts.has(String(hostname ?? '').toLowerCase());
}

export function resolveUpdateSource(env = process.env) {
  const base = String(env?.INKSTONE_UPDATE_BASE_URL ?? '').trim().replace(/\/+$/u, '');
  const manifestUrl = base ? base + manifestPath : defaultUpdateBaseUrl + manifestPath;
  let allowLoopback = false;
  try { allowLoopback = isLoopbackHost(new URL(manifestUrl).hostname); } catch {}
  return { manifestUrl, allowLoopback };
}

// 清单请求与重定向：只允许 GitHub 主机上的 HTTPS；回环 HTTP 仅在测试覆盖源时放行。
export function isAllowedFetchUrl(value, { allowLoopback = false } = {}) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value ?? '')); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') {
    return githubHosts.has(url.hostname.toLowerCase()) && (url.port === '' || url.port === '443');
  }
  if (allowLoopback && url.protocol === 'http:' && isLoopbackHost(url.hostname)) return true;
  return false;
}

// 安装包地址必须是 Holly-cloud/Inkstone 对应版本的 GitHub Release 资产路径。
export function isAllowedAssetUrl(value, { version, fileName, allowLoopback = false } = {}) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value ?? '')); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.search || url.hash) return false;
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return false; }
  const expected = '/Holly-cloud/Inkstone/releases/download/v' + version + '/' + fileName;
  if (pathname !== expected) return false;
  if (url.protocol === 'https:') return url.hostname.toLowerCase() === 'github.com' && (url.port === '' || url.port === '443');
  return allowLoopback && url.protocol === 'http:' && isLoopbackHost(url.hostname);
}

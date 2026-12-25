// 更新源固定为公开仓库 Holly-Cloud/Inkstone（CNB）的更新清单；环境变量仅用于本机测试与诊断。
export const updateChannel = 'stable';
export const updateRepo = 'Holly-Cloud/Inkstone';
export const updateBranch = 'main';
export const defaultUpdateBaseUrl = 'https://cnb.cool/Holly-Cloud/Inkstone/-/git/raw/main';
export const manifestPath = '/update/latest.json';
export const macManifestPath = '/update/latest-mac.json';
export const updateHosts = new Set(['cnb.cool', 'asset.cnb.cool']);
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function isLoopbackHost(hostname) {
  return loopbackHosts.has(String(hostname ?? '').toLowerCase());
}

export function manifestPathFor(platformId = 'win32') {
  return platformId === 'darwin' ? macManifestPath : manifestPath;
}

// Mac 用独立的 latest-mac.json，既有 Windows 清单与旧 Windows 客户端保持不变。
export function resolveUpdateSource(env = process.env, platformId = 'win32') {
  const base = String(env?.INKSTONE_UPDATE_BASE_URL ?? '').trim().replace(/\/+$/u, '');
  const path = manifestPathFor(platformId);
  const manifestUrl = base ? base + path : defaultUpdateBaseUrl + path;
  let allowLoopback = false;
  try { allowLoopback = isLoopbackHost(new URL(manifestUrl).hostname); } catch {}
  return { manifestUrl, allowLoopback };
}

// 清单请求与重定向：只允许更新服务主机（cnb.cool 与 asset.cnb.cool）上的 HTTPS；回环 HTTP 仅在测试覆盖源时放行。
export function isAllowedFetchUrl(value, { allowLoopback = false } = {}) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value ?? '')); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') {
    return updateHosts.has(url.hostname.toLowerCase()) && (url.port === '' || url.port === '443');
  }
  if (allowLoopback && url.protocol === 'http:' && isLoopbackHost(url.hostname)) return true;
  return false;
}

// 安装包地址必须是 Holly-Cloud/Inkstone 对应版本的更新服务 Release 附件路径。
export function isAllowedAssetUrl(value, { version, fileName, allowLoopback = false } = {}) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value ?? '')); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.search || url.hash) return false;
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return false; }
  const expected = '/' + updateRepo + '/-/releases/download/v' + version + '/' + fileName;
  if (pathname !== expected) return false;
  if (url.protocol === 'https:') return url.hostname.toLowerCase() === 'cnb.cool' && (url.port === '' || url.port === '443');
  return allowLoopback && url.protocol === 'http:' && isLoopbackHost(url.hostname);
}

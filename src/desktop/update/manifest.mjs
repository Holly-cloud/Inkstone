// 更新清单的纯函数：版本比较与字段校验。不发请求、不碰文件，便于单测。
const semver = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:[-+][0-9A-Za-z.-]+)?$/u;
const digest = /^[a-f\d]{64}$/u;
const installer = /^[0-9A-Za-z._-]+\.exe$/u;
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function compareVersions(left, right) {
  const a = semver.exec(String(left ?? ''));
  const b = semver.exec(String(right ?? ''));
  if (!a || !b) return null;
  for (let part = 1; part <= 3; part += 1) {
    const order = Number(a[part]) - Number(b[part]);
    if (order) return Math.sign(order);
  }
  return 0;
}

// 完整性只有 HTTPS + 清单里的 SHA-256（不做清单签名）。本机联调允许 http 回环地址。
export function isTrustedUrl(value) {
  let url;
  try { url = new URL(String(value ?? '')); } catch { return false; }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && loopback.has(url.hostname);
}

// 服务端现在给的是纯文本 notes；规划里写的是 { title, items }，两种都收。
export function notesText(notes) {
  if (typeof notes === 'string') return notes.trim();
  if (notes && typeof notes === 'object') {
    const title = typeof notes.title === 'string' ? notes.title.trim() : '';
    const items = Array.isArray(notes.items) ? notes.items.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()) : [];
    return [title, ...items].filter(Boolean).join('\n');
  }
  return '';
}

export function readManifest(payload, { channel, currentVersion }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { state: 'none', reason: '更新清单不是对象' };
  if (payload.channel !== channel) return { state: 'none', reason: '更新通道不一致' };
  const order = compareVersions(payload.version, currentVersion);
  if (order === null) return { state: 'none', reason: '版本号无法识别' };
  if (order <= 0) return { state: 'none', version: payload.version };
  let fileName = '';
  try { fileName = decodeURIComponent(new URL(String(payload.url)).pathname.split('/').pop() ?? ''); } catch {}
  const hash = String(payload.sha256 ?? '').toLowerCase();
  if (!isTrustedUrl(payload.url)) return { state: 'none', reason: '下载地址不是 HTTPS' };
  if (!installer.test(fileName)) return { state: 'none', reason: '安装包文件名不适用' };
  if (!digest.test(hash)) return { state: 'none', reason: '清单缺少 SHA-256' };
  if (!Number.isSafeInteger(payload.size) || payload.size <= 0) return { state: 'none', reason: '安装包大小无效' };
  return {
    state: 'available', version: payload.version, fileName, url: payload.url,
    size: payload.size, sha256: hash, notes: notesText(payload.notes), publishedAt: payload.publishedAt ?? null,
  };
}

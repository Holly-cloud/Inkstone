import { isAllowedAssetUrl } from './config.mjs';

// 更新清单的纯函数：版本比较与字段校验。不发请求、不碰文件，便于单测。
const stableVersion = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/u;
const digest = /^[a-f\d]{64}$/u;

export function compareVersions(left, right) {
  const a = stableVersion.exec(String(left ?? ''));
  const b = stableVersion.exec(String(right ?? ''));
  if (!a || !b) return null;
  for (let part = 1; part <= 3; part += 1) {
    const order = Number(a[part]) - Number(b[part]);
    if (order) return Math.sign(order);
  }
  return 0;
}

// 服务端给的是纯文本 notes；规划里写的是 { title, items }，两种都收，其他类型视为清单无效。
export function notesText(notes) {
  if (notes == null) return '';
  if (typeof notes === 'string') return notes.trim();
  if (typeof notes === 'object' && !Array.isArray(notes)) {
    const title = typeof notes.title === 'string' ? notes.title.trim() : '';
    if (notes.title !== undefined && typeof notes.title !== 'string') return null;
    if (notes.items !== undefined && (!Array.isArray(notes.items) || notes.items.some((item) => typeof item !== 'string'))) return null;
    return [title, ...(notes.items ?? []).map((item) => item.trim()).filter(Boolean)].filter(Boolean).join('\n');
  }
  return null;
}

const invalid = (reason) => ({ state: 'invalid', code: 'E_MANIFEST_INVALID', reason });

export function readManifest(payload, { channel, currentVersion, allowLoopback = false }) {
  if (channel !== 'stable') return invalid('只接受 stable 通道');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return invalid('更新清单不是对象');
  if (payload.channel !== channel) return invalid('更新通道不一致');
  if (typeof payload.version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/u.test(payload.version)) return invalid('只接受正式版本号');
  const fileName = 'Inkstone-Setup-' + payload.version + '-x64.exe';
  let url = null;
  try { url = new URL(String(payload.url)); } catch {}
  if (!url || url.protocol !== 'https:' && !allowLoopback) return invalid('下载地址必须使用 HTTPS');
  if (!isAllowedAssetUrl(url?.href, { version: payload.version, fileName, allowLoopback })) return invalid('下载地址不是允许的 GitHub 发布资产');
  if (typeof payload.sha256 !== 'string' || !digest.test(payload.sha256.toLowerCase())) return invalid('清单缺少有效的 SHA-256');
  if (!Number.isSafeInteger(payload.size) || payload.size <= 0) return invalid('安装包大小无效');
  if (payload.publishedAt != null && (typeof payload.publishedAt !== 'string' || Number.isNaN(Date.parse(payload.publishedAt)))) return invalid('发布时间格式无效');
  const notes = notesText(payload.notes);
  if (notes === null) return invalid('更新说明格式无效');
  const order = compareVersions(payload.version, currentVersion);
  if (order === null) return invalid('版本号无法识别');
  if (order <= 0) return { state: 'none', version: payload.version };
  return {
    state: 'available', version: payload.version, fileName, url: url.href,
    size: payload.size, sha256: payload.sha256.toLowerCase(), notes, publishedAt: payload.publishedAt ?? null,
  };
}

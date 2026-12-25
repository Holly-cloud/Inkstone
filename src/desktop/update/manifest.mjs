import { isAllowedAssetUrl } from './config.mjs';

// 更新清单的纯函数：版本比较、跨平台资产选择与字段校验。不发请求、不碰文件，便于单测。
const stableVersion = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/u;
const digest = /^[a-f\d]{64}$/u;
const archPattern = /^[a-z0-9][a-z0-9_-]{0,15}$/u;

// 清单资产名绑定平台与架构：Mac DMG 与 Windows exe 各用各的。
export function assetFileName({ version, platform = 'win32', arch = 'x64' } = {}) {
  if (platform === 'darwin') return 'Inkstone-' + version + '-mac-' + arch + '.dmg';
  return 'Inkstone-Setup-' + version + '-x64.exe';
}

export function platformKeyFor(platformId = 'win32', arch = 'x64') {
  return platformId + '-' + arch;
}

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
const missingAsset = (version) => ({ state: 'none', version, noAsset: true });

// 资产记录只能引用本仓库对应版本的 Release 附件；地址、大小、哈希缺一不可。
function readAsset(raw, { version, platform, arch, allowLoopback }) {
  if (!raw) return { missing: true };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: '清单资产不是对象' };
  const expected = assetFileName({ version, platform, arch });
  const fileName = raw.fileName ?? expected;
  if (fileName !== expected) return { error: '资产文件名与平台或架构不一致' };
  let url = null;
  try { url = new URL(String(raw.url)); } catch {}
  if (!url || url.protocol !== 'https:' && !allowLoopback) return { error: '下载地址必须使用 HTTPS' };
  if (!isAllowedAssetUrl(url.href, { version, fileName, allowLoopback })) return { error: '下载地址不是允许的更新服务发布地址' };
  if (typeof raw.sha256 !== 'string' || !digest.test(raw.sha256.toLowerCase())) return { error: '清单缺少有效的 SHA-256' };
  if (!Number.isSafeInteger(raw.size) || raw.size <= 0) return { error: '安装包大小无效' };
  return { fileName, url: url.href, size: raw.size, sha256: raw.sha256.toLowerCase() };
}

// 缺省按 Windows x64 旧客户端规则读取；Mac 客户端显式传入 platform/arch 只选对应 DMG。
// Mac 清单是独立文件 update/latest-mac.json（platform/arch/url/size/sha256），
// 也兼容共用清单里的 assets["darwin-<arch>"]；旧 Windows 顶层字段不会被 Mac 当作候选。
export function readManifest(payload, { channel, currentVersion, allowLoopback = false, platform = 'win32', arch = 'x64' } = {}) {
  if (channel !== 'stable') return invalid('只接受 stable 通道');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return invalid('更新清单不是对象');
  if (payload.channel !== channel) return invalid('更新通道不一致');
  if (typeof payload.version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/u.test(payload.version)) return invalid('只接受正式版本号');
  if (typeof arch !== 'string' || !archPattern.test(arch)) return invalid('当前处理器架构无法识别');
  const version = payload.version;
  const assetArch = platform === 'win32' ? 'x64' : arch;
  const assets = payload.assets;
  if (assets !== undefined && (assets === null || typeof assets !== 'object' || Array.isArray(assets))) return invalid('平台资产表格式无效');

  let asset = null;
  const entry = assets?.[platformKeyFor(platform, assetArch)];
  const legacyWin = platform === 'win32';
  if (entry !== undefined) {
    const parsed = readAsset(entry, { version, platform, arch: assetArch, allowLoopback });
    if (parsed.error) return invalid(parsed.error);
    if (parsed.missing) return missingAsset(version);
    asset = parsed;
  } else if (legacyWin) {
    // 旧版或仅有顶层字段的 Windows 清单继续按原规则读取。
    const parsed = readAsset(payload, { version, platform, arch: assetArch, allowLoopback });
    if (parsed.error) return invalid(parsed.error);
    if (parsed.missing) return missingAsset(version);
    asset = parsed;
  } else if (platform !== 'darwin' || assets !== undefined) {
    return missingAsset(version);
  } else if (payload.platform === undefined) {
    // 误把旧 Windows-only 清单给了 Mac：明确暂无 Mac 更新，不误下 exe。
    return missingAsset(version);
  } else if (payload.platform !== 'darwin') {
    return invalid('清单平台不是 macOS');
  } else if (payload.arch !== assetArch) {
    return missingAsset(version);
  } else {
    const parsed = readAsset(payload, { version, platform, arch: assetArch, allowLoopback });
    if (parsed.error) return invalid(parsed.error);
    if (parsed.missing) return missingAsset(version);
    asset = parsed;
  }

  if (payload.publishedAt != null && (typeof payload.publishedAt !== 'string' || Number.isNaN(Date.parse(payload.publishedAt)))) return invalid('发布时间格式无效');
  const notes = notesText(payload.notes);
  if (notes === null) return invalid('更新说明格式无效');
  const order = compareVersions(version, currentVersion);
  if (order === null) return invalid('版本号无法识别');
  if (order <= 0) return { state: 'none', version };
  return {
    state: 'available', version, fileName: asset.fileName, url: asset.url,
    size: asset.size, sha256: asset.sha256, notes, publishedAt: payload.publishedAt ?? null,
  };
}

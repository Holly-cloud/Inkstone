// 应用内更新能力：仅支持的应用平台启用；不支持的平台返回明确状态与提示，不下载、不打开安装包。
export function inAppUpdateEnabled(platform) {
  return platform.update.supported === true;
}

export function updateStatusFor(platform, version, updates) {
  if (updates) return { platform: platform.id, ...updates.status() };
  if (inAppUpdateEnabled(platform)) return { state: 'idle', currentVersion: version, platform: platform.id };
  return { state: 'unsupported', supported: false, currentVersion: version, platform: platform.id, message: platform.update.disabledMessage };
}

export function updateActionError(platform, action) {
  if (inAppUpdateEnabled(platform)) {
    return action === 'check' ? '此入口不检查更新。' : action === 'download' ? '此入口不下载更新。' : '此入口不打开安装包。';
  }
  return platform.update.disabledMessage;
}

import { win32Platform } from './win32.mjs';
import { darwinPlatform } from './darwin.mjs';
import { createPathSemantics } from './paths.mjs';
import { defaultWindowSize } from './window.mjs';

// 能力接口：id / update / trialBinary / paths / appData / clearData / window / menu / lifecycle。
const posixPaths = createPathSemantics('posix');
const posixPlatform = Object.freeze({
  id: 'posix',
  update: { supported: false, disabledMessage: '此版本不提供应用内更新。' },
  trialBinary: (root) => posixPaths.join(root, 'node_modules', 'electron', 'dist', 'electron'),
  paths: posixPaths,
  appData: ({ env = process.env, home = '' } = {}) => {
    const base = home || env.HOME || env.USERPROFILE || '';
    return env.XDG_CONFIG_HOME || (base ? posixPaths.join(base, '.config') : null);
  },
  clearData: { skipName: () => false },
  window: { defaultSize: defaultWindowSize },
  menu: { visible: false, template: null },
  lifecycle: { quitOnAllWindowsClosed: true },
});

const platforms = { win32: win32Platform, darwin: darwinPlatform };

export function platformFor(name = process.platform) {
  return platforms[name] ?? posixPlatform;
}

export function currentPlatform() {
  return platformFor(process.platform);
}

export function resolvePlatform(value) {
  if (value && typeof value === 'object' && typeof value.id === 'string' && value.paths) return value;
  return platformFor(typeof value === 'string' && value ? value : process.platform);
}

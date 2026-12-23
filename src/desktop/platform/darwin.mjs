import { createPathSemantics } from './paths.mjs';
import { defaultWindowSize } from './window.mjs';
import { macApplicationMenuTemplate } from './menu.mjs';

const paths = createPathSemantics('darwin');

export const darwinPlatform = Object.freeze({
  id: 'darwin',
  update: { supported: false, disabledMessage: '内部版不提供应用内更新，请到下载页获取新版本。' },
  trialBinary: (root) => paths.join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron'),
  paths,
  appData: ({ env = process.env, home = '' } = {}) => {
    const base = home || env.HOME || env.USERPROFILE || '';
    return base ? paths.join(base, 'Library', 'Application Support') : null;
  },
  clearData: { skipName: (name) => name.startsWith('Singleton') },
  window: { defaultSize: defaultWindowSize },
  menu: { visible: true, template: macApplicationMenuTemplate },
  lifecycle: { quitOnAllWindowsClosed: false },
});

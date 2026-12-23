import { createPathSemantics } from './paths.mjs';
import { defaultWindowSize } from './window.mjs';

const paths = createPathSemantics('win32');

export const win32Platform = Object.freeze({
  id: 'win32',
  update: { supported: true },
  trialBinary: (root) => paths.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
  paths,
  appData: ({ env = process.env, home = '' } = {}) => {
    const base = home || env.HOME || env.USERPROFILE || '';
    return env.APPDATA || (base ? paths.join(base, 'AppData', 'Roaming') : null);
  },
  clearData: { skipName: (_name, key) => key === 'lockfile' },
  window: { defaultSize: defaultWindowSize },
  menu: { visible: false, template: null },
  lifecycle: { quitOnAllWindowsClosed: true },
});

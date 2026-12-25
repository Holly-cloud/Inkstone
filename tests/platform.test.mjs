import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { join, win32 } from 'node:path';
import test from 'node:test';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { currentPlatform, platformFor } from '../src/desktop/platform/index.mjs';
import { inAppUpdateEnabled, updateActionError, updateStatusFor } from '../src/desktop/platform/update.mjs';
import { trialBinary } from '../tools/trial-launch.mjs';
import { DATA_DIR_NAME, appDataDir, checkTrialProfile, officialDataDir } from '../src/desktop/trial/paths.mjs';
import { checkDataLocation, locationFile } from '../src/desktop/storage/data-location.mjs';
import { clearPendingData, scheduleClearData } from '../src/desktop/storage/clear-data.mjs';

test('平台能力按平台选择：win32 / darwin，当前平台由 process.platform 决定', () => {
  assert.equal(platformFor('win32').id, 'win32');
  assert.equal(platformFor('darwin').id, 'darwin');
  const current = currentPlatform();
  if (process.platform === 'win32' || process.platform === 'darwin') assert.equal(current.id, process.platform);
  assert.ok(['win32', 'darwin', 'posix'].includes(current.id));
});

test('应用内更新能力：Windows 与 macOS 启用，其他未知平台保持不支持并给出明确提示', () => {
  const win = platformFor('win32');
  const mac = platformFor('darwin');
  const other = platformFor('linux');
  assert.equal(inAppUpdateEnabled(win), true);
  assert.equal(inAppUpdateEnabled(mac), true);
  assert.equal(inAppUpdateEnabled(other), false);
  assert.deepEqual(updateStatusFor(win, '0.3.15', null), { state: 'idle', currentVersion: '0.3.15', platform: 'win32' });
  assert.deepEqual(updateStatusFor(mac, '0.3.15', null), { state: 'idle', currentVersion: '0.3.15', platform: 'darwin' });
  const status = updateStatusFor(other, '0.3.15', null);
  assert.equal(status.state, 'unsupported');
  assert.equal(status.supported, false);
  assert.equal(status.currentVersion, '0.3.15');
  assert.match(status.message, /不提供应用内更新/u);
  assert.equal(updateActionError(win, 'check'), '此入口不检查更新。');
  assert.equal(updateActionError(win, 'download'), '此入口不下载更新。');
  assert.equal(updateActionError(win, 'install'), '此入口不打开安装包。');
  assert.equal(updateActionError(mac, 'install'), '此入口不打开安装包。');
  assert.equal(updateActionError(other, 'install'), other.update.disabledMessage);
  assert.equal(updateStatusFor(win, '0.3.15', { status: () => ({ state: 'available' }) }).state, 'available');
  assert.equal(updateStatusFor(mac, '0.3.15', { status: () => ({ state: 'available', platform: 'darwin' }) }).platform, 'darwin');
});

test('试用启动器二进制路径：Windows 用 electron.exe，macOS 用 Electron.app 内的可执行文件', () => {
  assert.equal(trialBinary('C:\\repo', 'win32'), win32.join('C:\\repo', 'node_modules', 'electron', 'dist', 'electron.exe'));
  assert.equal(trialBinary('/repo', 'darwin'), '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
  assert.equal(trialBinary('/repo', 'linux'), '/repo/node_modules/electron/dist/electron');
  assert.equal(platformFor('darwin').trialBinary('/repo'), '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
});

test('默认窗口尺寸按屏幕工作区收敛，小屏不超出', () => {
  const win = platformFor('win32');
  const mac = platformFor('darwin');
  assert.deepEqual(win.window.defaultSize({ width: 1920, height: 1040 }), { width: 1440, height: 960 });
  assert.deepEqual(mac.window.defaultSize({ width: 1440, height: 875 }), { width: 1440, height: 875 });
  assert.deepEqual(mac.window.defaultSize({ width: 1280, height: 720 }), { width: 1280, height: 720 });
  assert.deepEqual(mac.window.defaultSize({ width: 300, height: 300 }), { width: 490, height: 480 });
  assert.deepEqual(mac.window.defaultSize(null), { width: 1440, height: 960 });
});

test('路径语义：Windows 保持大小写折叠；macOS 大小写不敏感并归一 /var、/tmp 系统链接', () => {
  const win = platformFor('win32');
  const mac = platformFor('darwin');
  assert.equal(win.paths.samePath('C:\\Users\\Holly\\Inkstone', 'c:\\users\\holly\\inkstone'), true);
  assert.equal(mac.paths.samePath('/Users/Holly/Documents/Inkstone', '/users/holly/documents/inkstone'), true);
  assert.equal(mac.paths.samePath('/var/folders/a', '/private/var/folders/a'), true);
  assert.equal(mac.paths.canonicalPath('/var/folders/a'), '/private/var/folders/a');
  assert.equal(mac.paths.canonicalPath('/tmp/work'), '/private/tmp/work');
  assert.equal(mac.paths.canonicalPath('/etc/hosts'), '/private/etc/hosts');
  assert.equal(mac.paths.canonicalPath('/Users/holly'), '/Users/holly');
  assert.equal(mac.paths.isSystemLink('/var', '/private/var'), true);
  assert.equal(mac.paths.isSystemLink('/tmp/work', '/private/tmp/work'), true);
  assert.equal(mac.paths.isSystemLink('/Users/holly/link', '/Users/holly/target'), false);
  assert.equal(win.paths.isSystemLink('C:\\a', 'C:\\a'), false);
  assert.equal(mac.paths.within('/Users/Holly/x', '/users/holly'), true);
  assert.equal(mac.paths.strictlyInside('/Users/Holly', '/users/holly'), false);
  assert.equal(win.paths.validDirectoryPath('C:\\bad*dir\\x'), false);
  assert.equal(mac.paths.validDirectoryPath('/Users/holly/bad*dir'), true);
  assert.equal(mac.paths.nameKey('Writing.SQLITE'), 'writing.sqlite');
  assert.equal(win.paths.nameKey('Lockfile'), 'lockfile');
});

test('数据目录路径：macOS 使用 ~/Library/Application Support，大小写不同的目录名视为同一目录', () => {
  assert.equal(appDataDir({ platform: 'darwin', home: '/Users/holly', env: {} }), '/Users/holly/Library/Application Support');
  assert.equal(officialDataDir('/Users/holly/Library/Application Support', 'darwin'), '/Users/holly/Library/Application Support/Inkstone');
  assert.equal(appDataDir({ platform: 'win32', home: 'C:\\Users\\holly', env: { APPDATA: 'C:\\Users\\holly\\AppData\\Roaming' } }), 'C:\\Users\\holly\\AppData\\Roaming');
  assert.equal(appDataDir({ platform: 'win32', home: 'C:\\Users\\holly', env: {} }), 'C:\\Users\\holly\\AppData\\Roaming');
  const ok = checkTrialProfile('/Users/Holly/Workspace/profile', { root: '/users/holly/workspace', officialDir: '/Users/Holly/Library/Application Support/Inkstone', platform: 'darwin' });
  assert.equal(ok.profile, '/Users/Holly/Workspace/profile');
  const overlap = checkTrialProfile('/users/holly/library/application support/inkstone/sub', { officialDir: '/Users/Holly/Library/Application Support/Inkstone', platform: 'darwin' });
  assert.equal(overlap.error.code, 'profile-official');
});

test('数据目录变更检测：macOS 上仅大小写不同的目录名不算变更', (t) => {
  const { dir, cleanup } = trialTemp(import.meta.dirname + '/..', 'platform-location-');
  t.after(cleanup);
  const appData = join(dir, 'appData');
  mkdirSync(appData);
  writeFileSync(locationFile(appData), JSON.stringify({ dir: 'inkstone' }) + '\n');
  const location = checkDataLocation({ appData, current: DATA_DIR_NAME, platform: 'darwin' });
  assert.equal(location.changed, false);
  assert.equal(location.first, false);
});

test('清数据跳过平台进程锁：macOS 跳过 Singleton*，Windows 跳过 lockfile', (t) => {
  const mac = platformFor('darwin');
  const win = platformFor('win32');
  for (const name of ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'SingletonOther']) {
    assert.equal(mac.clearData.skipName(name, name.toLowerCase()), true, name);
  }
  assert.equal(mac.clearData.skipName('writing.sqlite', 'writing.sqlite'), false);
  assert.equal(win.clearData.skipName('Lockfile', 'lockfile'), true);
  assert.equal(win.clearData.skipName('SingletonLock', 'singletonlock'), false);

  const { dir, cleanup } = trialTemp(import.meta.dirname + '/..', 'platform-clear-');
  t.after(cleanup);
  const profile = join(dir, DATA_DIR_NAME);
  const appPath = join(dir, 'app');
  mkdirSync(profile);
  mkdirSync(appPath);
  const app = { getPath: () => profile, getAppPath: () => appPath, isPackaged: true };
  const locks = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'];
  writeFileSync(join(profile, 'writing.sqlite'), 'fixture');
  writeFileSync(join(profile, 'note.txt'), 'fixture');
  for (const name of locks) writeFileSync(join(profile, name), 'fixture');
  const simulated = { ...currentPlatform(), clearData: mac.clearData };
  scheduleClearData(app, 'all', { platform: simulated });
  assert.equal(clearPendingData(app, { platform: simulated }), 'all');
  assert.equal(existsSync(join(profile, 'writing.sqlite')), false);
  assert.equal(existsSync(join(profile, 'note.txt')), false);
  for (const name of locks) assert.equal(existsSync(join(profile, name)), true, name + ' 不应被清除');
});

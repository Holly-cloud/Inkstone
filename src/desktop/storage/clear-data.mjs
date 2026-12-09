import { lstatSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { inspectTrialPath } from '../trial/files.mjs';
import { OFFICIAL_APP_NAME, samePath, within } from '../trial/paths.mjs';

const markerName = '.clear-data-pending';

function clearDataTarget(app) {
  const directory = resolve(app.getPath('userData'));
  const appPath = app.getAppPath();
  if (!samePath(basename(directory), OFFICIAL_APP_NAME) ||
      !samePath(directory, app.getPath('sessionData')) ||
      within(appPath, directory) || within(directory, appPath)) {
    throw new Error('不是独立的纸间数据目录：' + directory);
  }
  const inspected = inspectTrialPath(dirname(directory), directory);
  if (!inspected.ok) throw new Error('数据目录不安全或不可访问：' + inspected.detail);
  return { directory, marker: join(directory, markerName), env: app.isPackaged ? null : join(appPath, '.env') };
}

export function scheduleClearData(app) {
  const { marker } = clearDataTarget(app);
  writeFileSync(marker, '', { flag: 'wx', mode: 0o600, flush: true });
}

export function clearPendingData(app) {
  const marker = join(app.getPath('userData'), markerName);
  const state = lstatSync(marker, { throwIfNoEntry: false });
  if (!state) return null;
  const { directory, env } = clearDataTarget(app);
  if (!state.isFile() || state.nlink !== 1 || state.size !== 0) throw new Error('待清除标记不安全：' + marker);
  const failures = [];
  function remove(path, operation) {
    try { operation(path); }
    catch (error) {
      if (error.code !== 'ENOENT') failures.push(path + (error.path && !samePath(error.path, path) ? ' → ' + error.path : '') + '（' + (error.code || '未知错误') + '）');
    }
  }
  for (const name of readdirSync(directory)) {
    // Electron acquires this process lock before the reset; it is not persisted user data.
    if (process.platform === 'win32' && name === 'lockfile') continue;
    if (!samePath(join(directory, name), marker)) {
      remove(join(directory, name), (path) => rmSync(path, { recursive: true, force: true }));
    }
  }
  if (env) remove(env, unlinkSync);
  if (failures.length) throw new Error('未能清除以下路径：\n' + failures.join('\n'));
  unlinkSync(marker);
  return true;
}

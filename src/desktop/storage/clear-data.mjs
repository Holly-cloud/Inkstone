import { lstatSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { inspectTrialPath } from '../trial/files.mjs';
import { DATA_DIR_NAME } from '../trial/paths.mjs';
import { currentPlatform, resolvePlatform } from '../platform/index.mjs';
import { developerDirectory, legacyDeveloperFiles } from './model-trace.mjs';

import { trialDirectory } from '../../project/trial-production.js';

const markers = { all: '.clear-data-pending', normal: '.clear-data-pending.normal', developer: '.clear-data-pending.developer' };
// 新增正常模式持久文件时同步此清单；未知根目录条目只在整个清除时移除。
const normalFiles = [
  'writing.sqlite', 'writing.sqlite-wal', 'writing.sqlite-shm', 'writing.sqlite-journal', 'writing.sqlite.initialized',
  'Preferences', 'Local State', 'DIPS', 'DIPS-wal', 'DIPS-shm', 'DIPS-journal', 'DevToolsActivePort',
  'declarative_performance_observer.db', 'declarative_performance_observer.db-journal',
  'app-config.json', 'account.bin',
];
const normalDirectories = [
  'assistant', 'book-migration', 'blob_storage', 'Cache', 'Code Cache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Dictionaries', 'Extension State',
  'GPUCache', 'GPUPersistentCache', 'GrShaderCache', 'Local Storage', 'Network', 'Session Storage', 'ShaderCache', 'Shared Dictionary',
];

function clearDataTarget(app, platform = currentPlatform()) {
  const paths = resolvePlatform(platform).paths;
  const directory = resolve(app.getPath('userData'));
  const appPath = app.getAppPath();
  if (paths.nameKey(basename(directory)) !== paths.nameKey(DATA_DIR_NAME) ||
      !paths.samePath(directory, app.getPath('sessionData')) ||
      paths.within(appPath, directory) || paths.within(directory, appPath)) {
    throw new Error('不是独立的纸间数据目录：' + directory);
  }
  const inspected = inspectTrialPath(dirname(directory), directory, { platform });
  if (!inspected.ok) throw new Error('数据目录不安全或不可访问：' + inspected.detail);
  return { directory, env: app.isPackaged ? null : join(appPath, '.env') };
}

function pending(directory) {
  return Object.entries(markers).flatMap(([scope, name]) => {
    const path = join(directory, name);
    const state = lstatSync(path, { throwIfNoEntry: false });
    return state ? [{ scope, path, state }] : [];
  });
}

export function scheduleClearData(app, scope, { platform = currentPlatform() } = {}) {
  if (!Object.hasOwn(markers, scope)) throw new Error('清除范围无效。');
  const { directory } = clearDataTarget(app, platform);
  if (pending(directory).length) throw new Error('已有待完成的清除，请重新启动纸间。');
  writeFileSync(join(directory, markers[scope]), '', { flag: 'wx', mode: 0o600, flush: true });
}

export function clearPendingData(app, { platform = currentPlatform() } = {}) {
  const resolved = resolvePlatform(platform);
  const jobs = pending(app.getPath('userData'));
  if (!jobs.length) return null;
  const { directory, env } = clearDataTarget(app, resolved);
  const [{ scope, path: marker, state }] = jobs;
  if (jobs.length !== 1 || !state.isFile() || state.nlink !== 1 || state.size !== 0) throw new Error('待清除标记不安全，未开始清除：' + marker);
  const removed = [];
  const failures = [];
  function attempt(path, operation) {
    try { operation(); }
    catch (error) { failures.push(path + '（' + (error.code || '未知错误') + '）'); }
  }
  function remove(path, tree) {
    attempt(path, () => {
      const state = lstatSync(path, { throwIfNoEntry: false });
      if (!state) return;
      if (state.isDirectory() && !state.isSymbolicLink()) {
        if (!tree) throw Object.assign(new Error(), { code: '不是普通文件' });
        const safety = inspectTrialPath(directory, path, { platform: resolved });
        if (!safety.ok) throw Object.assign(new Error(), { code: safety.code });
        const before = failures.length;
        for (const name of readdirSync(path)) remove(join(path, name), true);
        if (failures.length !== before) { failures.push(path + '（仍有未清除的内容）'); return; }
        rmdirSync(path);
      } else unlinkSync(path);
      removed.push(path);
    });
  }
  if (scope !== 'all') remove(join(directory, trialDirectory), true);
  if (scope === 'developer') {
    remove(join(directory, developerDirectory), true);
    for (const name of legacyDeveloperFiles) remove(join(directory, name), false);
  } else {
    attempt(directory, () => {
      for (const name of readdirSync(directory)) {
        const key = resolved.paths.nameKey(name);
        const path = join(directory, name);
        // Electron 持有的进程锁不是用户数据（Windows lockfile、macOS Singleton*）。
        if (resolved.paths.samePath(path, marker) || resolved.clearData.skipName(name, key)) continue;
        if (scope === 'all' || normalDirectories.some((entry) => resolved.paths.samePath(entry, name))) remove(path, true);
        else if (normalFiles.some((entry) => resolved.paths.samePath(entry, name)) || /^writing[.]sqlite[.](?:pre-v|init-)/u.test(key)) remove(path, false);
      }
    });
    if (env) remove(env, false);
  }
  if (!failures.length) attempt(marker, () => unlinkSync(marker));
  if (failures.length) throw new Error('本次已清除：\n' + (removed.join('\n') || '无') + '\n\n以下路径未清除或未能完成：\n' + failures.join('\n'));
  return scope;
}

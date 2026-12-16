import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialTemp } from './fixtures/trial-temp.mjs';

// 桌面快捷方式保留：用 electron-builder 自带的 makensis 在沙盒目录里跑自定义 NSIS 宏，不安装、不碰真实桌面。
const root = join(import.meta.dirname, '..');
const cache = join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache');
function findFile(directory, match, recursive = true) {
  if (!existsSync(directory)) return null;
  for (const entry of readdirSync(directory, { withFileTypes: true, recursive })) {
    const path = join(entry.parentPath ?? directory, entry.name);
    if (match(entry.name, path)) return path;
  }
  return null;
}
const makensis = process.platform === 'win32' ? findFile(cache, (name, path) => name === 'makensis.exe' && /[\\/]Bin[\\/]makensis\.exe$/i.test(path)) : null;
const winShell = process.platform === 'win32' ? findFile(cache, (name, path) => name === 'WinShell.dll' && /x86-unicode/i.test(path)) : null;
const missing = !makensis || !winShell;

test('NSIS 配置保留现有安装选项并接入自定义脚本', () => {
  const nsis = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build.nsis;
  assert.equal(nsis.oneClick, false);
  assert.equal(nsis.perMachine, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, true);
  assert.equal(nsis.runAfterFinish, true);
  assert.equal(nsis.include, 'installer.nsh');
});

test('桌面快捷方式：首次安装创建，更新保留，换目录更新目标，卸载删除', { skip: missing && '缺少 electron-builder 的 NSIS 缓存' }, (t) => {
  const { dir, cleanup } = trialTemp(root, 'nsis-shortcut-');
  t.after(cleanup);
  const registryKey = 'Software\\InkstoneNsisTest' + process.pid;
  const harness = [
    'Unicode true',
    `!addplugindir /x86-unicode "${join(winShell, '..')}"`,
    '!include "LogicLib.nsh"',
    '!include "FileFunc.nsh"',
    'OutFile "harness.exe"',
    'RequestExecutionLevel user',
    'SilentInstall silent',
    '!define APP_DESCRIPTION "Inkstone"',
    '!define APP_ID "com.inkstone.write.test"',
    `!define INSTALL_REGISTRY_KEY "${registryKey}"`,
    '!macro _isUpdated _a _b _t _f',
    '  StrCmp $simUpdated "1" `${_t}` `${_f}`',
    '!macroend',
    '!define isUpdated `"" isUpdated ""`',
    '!macro _isKeepShortcuts _a _b _t _f',
    '  StrCmp $simKeep "1" `${_t}` `${_f}`',
    '!macroend',
    '!define isKeepShortcuts `"" isKeepShortcuts ""`',
    'Var simUpdated',
    'Var simKeep',
    'Var newDesktopLink',
    'Var oldDesktopLink',
    'Var appExe',
    `!include "${join(root, 'build', 'installer.nsh')}"`,
    'Function .onInit',
    '  ReadEnvStr $simUpdated "NSIS_TEST_UPDATED"',
    '  ReadEnvStr $simKeep "NSIS_TEST_KEEP"',
    '  ReadEnvStr $R0 "NSIS_TEST_OLD_LOC"',
    '  ${if} $R0 != ""',
    '    WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation" "$R0"',
    '  ${else}',
    '    DeleteRegValue HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"',
    '  ${endif}',
    '  ReadEnvStr $R1 "NSIS_TEST_DIR"',
    '  CreateDirectory "$R1\\app"',
    '  StrCpy $INSTDIR "$R1\\app"',
    '  StrCpy $appExe "$INSTDIR\\Inkstone.exe"',
    '  StrCpy $oldDesktopLink "$R1\\Inkstone.lnk"',
    '  StrCpy $newDesktopLink "$R1\\Inkstone.lnk"',
    '  !insertmacro customInit',
    'FunctionEnd',
    'Section',
    '  ReadEnvStr $R0 "NSIS_TEST_ACTION"',
    '  ${if} $R0 == "install"',
    '    !insertmacro customInstall',
    '  ${elseif} $R0 == "uninstall"',
    '    !insertmacro customUnInstall',
    '  ${endif}',
    '  DeleteRegKey HKCU "${INSTALL_REGISTRY_KEY}"',
    'SectionEnd',
    '',
  ].join('\r\n');
  writeFileSync(join(dir, 'harness.nsi'), harness);
  const compile = spawnSync(makensis, ['-INPUTCHARSET', 'UTF8', '/DallowToChangeInstallationDirectory', join(dir, 'harness.nsi')], { cwd: join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis'), encoding: 'utf8' });
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
  const run = (room, action, oldLocation, updated = '0', keep = '0') => {
    const path = join(dir, room);
    mkdirSync(join(path, 'app'), { recursive: true });
    const result = spawnSync(join(dir, 'harness.exe'), [], { env: { ...process.env, NSIS_TEST_DIR: path, NSIS_TEST_ACTION: action, NSIS_TEST_OLD_LOC: oldLocation, NSIS_TEST_UPDATED: updated, NSIS_TEST_KEEP: keep } });
    assert.equal(result.status, 0, result.stderr?.toString());
    return path;
  };
  const seed = (room) => { const path = join(dir, room); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'Inkstone.lnk'), 'sentinel-not-a-real-link'); return path; };
  const state = (path) => { const file = join(path, 'Inkstone.lnk'); if (!existsSync(file)) return 'missing'; return readFileSync(file).readUInt32LE(0) === 0x4c ? 'lnk' : 'sentinel'; };

  const fresh = run('fresh', 'install', '');
  assert.equal(state(fresh), 'lnk', '首次安装创建快捷方式');
  const same = seed('same');
  run('same', 'install', join(same, 'app'));
  assert.equal(state(same), 'sentinel', '安装目录未变时更新不改写已存在的快捷方式');
  const moved = seed('moved');
  run('moved', 'install', join(moved, 'old'));
  assert.equal(state(moved), 'lnk', '安装目录变化时更新快捷方式目标');
  const removed = seed('removed');
  run('removed', 'uninstall', join(removed, 'app'));
  assert.equal(state(removed), 'missing', '卸载时删除快捷方式');
  const updated = seed('updated');
  run('updated', 'uninstall', join(updated, 'app'), '1');
  assert.equal(state(updated), 'sentinel', '更新时旧卸载器不删除快捷方式');
  const kept = seed('kept');
  run('kept', 'uninstall', join(kept, 'app'), '0', '1');
  assert.equal(state(kept), 'sentinel', '带 keep-shortcuts 的卸载器不删除快捷方式');
});

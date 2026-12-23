import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { isWindows } from './e2e/helpers/platform.mjs';

// 桌面快捷方式保留与更名：用 electron-builder 自带的 makensis 在沙盒目录里跑自定义 NSIS 宏，不安装、不碰真实桌面。
const root = join(import.meta.dirname, '..');
const SHORTCUT_NAME = '纸间Inkstone';
const LEGACY_NAME = 'Inkstone';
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

test('NSIS 配置保留现有安装选项、接入自定义脚本并使用新快捷方式名', () => {
  const nsis = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build.nsis;
  assert.equal(nsis.oneClick, false);
  assert.equal(nsis.perMachine, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, true);
  assert.equal(nsis.runAfterFinish, true);
  assert.equal(nsis.include, 'installer.nsh');
  assert.equal(nsis.shortcutName, SHORTCUT_NAME);
  assert.equal(nsis.uninstallDisplayName, SHORTCUT_NAME + ' ${version}');
});

test('桌面快捷方式：首次安装创建，更新保留，换目录或旧位置未知时重建，旧名迁移无重复，卸载删除', { skip: !isWindows ? '仅 Windows：依赖 NSIS makensis、PowerShell 快捷方式校验与注册表' : missing && '缺少 electron-builder 的 NSIS 缓存' }, (t) => {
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
    `!define SHORTCUT_NAME "${SHORTCUT_NAME}"`,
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
    '  ReadEnvStr $R2 "NSIS_TEST_OLD_LINK_NAME"',
    '  ${if} $R2 == ""',
    '    StrCpy $R2 "' + LEGACY_NAME + '"',
    '  ${endif}',
    '  ReadEnvStr $R1 "NSIS_TEST_DIR"',
    '  CreateDirectory "$R1\\app"',
    '  StrCpy $INSTDIR "$R1\\app"',
    '  StrCpy $appExe "$INSTDIR\\Inkstone.exe"',
    '  StrCpy $oldDesktopLink "$R1\\$R2.lnk"',
    '  StrCpy $newDesktopLink "$R1\\${SHORTCUT_NAME}.lnk"',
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
  const run = (room, action, oldLocation, updated = '0', keep = '0', oldLinkName = LEGACY_NAME) => {
    const path = join(dir, room);
    mkdirSync(join(path, 'app'), { recursive: true });
    writeFileSync(join(path, 'app', 'Inkstone.exe'), '');
    const result = spawnSync(join(dir, 'harness.exe'), [], { env: { ...process.env, NSIS_TEST_DIR: path, NSIS_TEST_ACTION: action, NSIS_TEST_OLD_LOC: oldLocation, NSIS_TEST_UPDATED: updated, NSIS_TEST_KEEP: keep, NSIS_TEST_OLD_LINK_NAME: oldLinkName } });
    assert.equal(result.status, 0, result.stderr?.toString());
    return path;
  };
  const seed = (room, name = SHORTCUT_NAME, content = 'sentinel-not-a-real-link') => {
    const path = join(dir, room);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, name + '.lnk'), content);
    return path;
  };
  const state = (path, name = SHORTCUT_NAME) => {
    const file = join(path, name + '.lnk');
    if (!existsSync(file)) return 'missing';
    const bytes = readFileSync(file);
    return bytes.length >= 4 && bytes.readUInt32LE(0) === 0x4c ? 'lnk' : 'sentinel';
  };
  const readLink = (path, name = SHORTCUT_NAME) => {
    const file = join(path, name + '.lnk').replace(/'/g, "''");
    const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $s = (New-Object -ComObject WScript.Shell).CreateShortcut('" + file + "'); Write-Output $s.TargetPath; Write-Output $s.IconLocation; Write-Output $s.WorkingDirectory";
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const [target, icon] = result.stdout.replace(/^\uFEFF/, '').split(/\r?\n/);
    return { target, icon };
  };

  const fresh = run('fresh', 'install', '');
  assert.equal(state(fresh), 'lnk', '首次安装用新名称创建快捷方式');
  assert.equal(state(fresh, LEGACY_NAME), 'missing', '首次安装不留下旧名称快捷方式');
  const exe = join(fresh, 'app', 'Inkstone.exe');
  const freshLink = readLink(fresh);
  assert.equal(freshLink.target.toLowerCase(), exe.toLowerCase(), '快捷方式目标指向安装目录的 Inkstone.exe');
  assert.equal(freshLink.icon.toLowerCase(), exe.toLowerCase() + ',0', '快捷方式图标指向安装目录的 Inkstone.exe');

  const same = seed('same');
  run('same', 'install', join(same, 'app'));
  assert.equal(state(same), 'sentinel', '安装目录未变时更新不改写已存在的快捷方式');
  assert.equal(state(same, LEGACY_NAME), 'missing');

  const moved = seed('moved');
  run('moved', 'install', join(moved, 'old'));
  assert.equal(state(moved), 'lnk', '安装目录变化时更新快捷方式目标');
  assert.equal(readLink(moved).target.toLowerCase(), join(moved, 'app', 'Inkstone.exe').toLowerCase());

  const unknown = seed('unknown');
  run('unknown', 'install', '');
  assert.equal(state(unknown), 'lnk', '旧安装位置未知或目标失效时重建快捷方式');

  const migratedSame = seed('migrated-same', LEGACY_NAME);
  run('migrated-same', 'install', join(migratedSame, 'app'));
  assert.equal(state(migratedSame, LEGACY_NAME), 'missing', '同名目录更新时迁移旧名称快捷方式');
  assert.equal(state(migratedSame), 'sentinel', '迁移时保留原快捷方式文件');

  const migratedMoved = seed('migrated-moved', LEGACY_NAME);
  run('migrated-moved', 'install', join(migratedMoved, 'old'));
  assert.equal(state(migratedMoved, LEGACY_NAME), 'missing', '换目录更新时迁移并清理旧名称快捷方式');
  assert.equal(state(migratedMoved), 'lnk', '换目录时按新目标重建新名称快捷方式');

  const both = seed('both', LEGACY_NAME);
  writeFileSync(join(both, SHORTCUT_NAME + '.lnk'), 'sentinel-not-a-real-link');
  run('both', 'install', join(both, 'app'));
  assert.equal(state(both, LEGACY_NAME), 'missing', '新名称已存在时删除旧名称快捷方式');
  assert.equal(state(both), 'sentinel', '同时存在两个名称时不重复创建');

  const removed = seed('removed');
  run('removed', 'uninstall', join(removed, 'app'), '0', '0', SHORTCUT_NAME);
  assert.equal(state(removed), 'missing', '卸载时删除新名称快捷方式');

  const updated = seed('updated');
  run('updated', 'uninstall', join(updated, 'app'), '1', '0', SHORTCUT_NAME);
  assert.equal(state(updated), 'sentinel', '更新时旧卸载器不删除快捷方式');

  const kept = seed('kept');
  run('kept', 'uninstall', join(kept, 'app'), '0', '1', SHORTCUT_NAME);
  assert.equal(state(kept), 'sentinel', '带 keep-shortcuts 的卸载器不删除快捷方式');
});

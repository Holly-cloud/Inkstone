import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { APP_GUID } from '../../installer/core.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const electronBuilderCli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const tmpRoot = path.join(root, '.tmp');
const innerDir = path.join(tmpRoot, 'installer-inner');
const shellDir = path.join(tmpRoot, 'installer-shell');
const outerDir = path.join(tmpRoot, 'installer-outer');
const distDir = path.join(root, 'dist');
const innerName = `Inkstone-Setup-${version}-x64.exe`;
const finalName = innerName;

function run(args) {
  const result = spawnSync(process.execPath, [electronBuilderCli, ...args], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('electron-builder 退出码 ' + String(result.status));
}

function dirSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) {
      try { total += statSync(path.join(entry.parentPath ?? dir, entry.name)).size; } catch {}
    }
  }
  return total;
}

console.log('[1/3] 构建内层 NSIS 安装包（保留快捷方式保留逻辑与内置密钥 extraResources）...');
rmSync(innerDir, { recursive: true, force: true });
run([
  '--win', 'nsis', '--x64',
  '--config.electronDist=' + electronDist,
  '--config.directories.output=' + innerDir,
]);
const innerExe = path.join(innerDir, innerName);
if (!existsSync(innerExe)) throw new Error('没有找到内层安装包：' + innerExe);

const unpacked = path.join(innerDir, 'win-unpacked');
const installSizeBytes = existsSync(unpacked) ? dirSize(unpacked) : 0;
if (!installSizeBytes) throw new Error('没有找到内层 win-unpacked，无法计算所需空间。');

console.log('[2/3] 组装晨读安装向导外壳...');
rmSync(shellDir, { recursive: true, force: true });
mkdirSync(path.join(shellDir, 'payload'), { recursive: true });
for (const name of ['main.mjs', 'preload.cjs', 'core.mjs']) {
  cpSync(path.join(root, 'installer', name), path.join(shellDir, name));
}
cpSync(path.join(root, 'installer', 'renderer'), path.join(shellDir, 'renderer'), { recursive: true });
cpSync(path.join(root, 'installer', 'assets'), path.join(shellDir, 'assets'), { recursive: true });
cpSync(innerExe, path.join(shellDir, 'payload', 'inkstone-inner-setup.exe'));
writeFileSync(path.join(shellDir, 'package.json'), JSON.stringify({
  name: 'inkstone-installer',
  version,
  private: true,
  description: 'Inkstone 安装向导（晨读）',
  author: 'Inkstone',
  main: 'main.mjs',
  type: 'module',
}, null, 2) + '\n');
writeFileSync(path.join(shellDir, 'installer-meta.json'), JSON.stringify({
  version,
  appGuid: APP_GUID,
  installSizeBytes,
}, null, 2) + '\n');
const builderConfig = {
  appId: 'com.inkstone.write.installer',
  productName: 'Inkstone',
  artifactName: 'Inkstone-Setup-${version}-${arch}.${ext}',
  asar: true,
  directories: { output: outerDir },
  files: ['main.mjs', 'preload.cjs', 'core.mjs', 'renderer/**/*', 'assets/**/*', 'installer-meta.json', 'package.json'],
  extraResources: [{ from: 'payload/inkstone-inner-setup.exe', to: 'inkstone-inner-setup.exe' }],
  win: { target: 'portable', icon: path.join(root, 'design', 'icon', 'inkstone.ico'), forceCodeSigning: false },
  portable: { requestExecutionLevel: 'user', unpackDirName: false },
};
writeFileSync(path.join(shellDir, 'electron-builder.json'), JSON.stringify(builderConfig, null, 2) + '\n');

console.log('[3/3] 构建外层无边框安装向导（portable 单文件）...');
rmSync(outerDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
run([
  '--projectDir', shellDir,
  '--win', 'portable', '--x64',
  '--config.electronDist=' + electronDist,
]);
mkdirSync(distDir, { recursive: true });
copyFileSync(path.join(outerDir, finalName), path.join(distDir, finalName));
rmSync(path.join(distDir, 'win-unpacked'), { recursive: true, force: true });
cpSync(unpacked, path.join(distDir, 'win-unpacked'), { recursive: true, force: true });
const finalExe = path.join(distDir, finalName);
if (!existsSync(finalExe)) throw new Error('没有找到最终安装包：' + finalExe);
const size = statSync(finalExe).size;
console.log('完成：' + finalExe);
console.log('  外层向导包：' + (size / 1024 / 1024).toFixed(1) + ' MB；内层安装包：' + (statSync(innerExe).size / 1024 / 1024).toFixed(1) + ' MB；安装后占用约 ' + (installSizeBytes / 1024 / 1024).toFixed(0) + ' MB');

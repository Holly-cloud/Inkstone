// 测试共享平台辅助：平台判断、条件跳过、跨平台结束进程/计数、解压 zip 与 Electron 可执行路径。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

export const isWindows = process.platform === 'win32';
export const isMac = process.platform === 'darwin';

// 仅目标平台运行；其余平台打印清晰跳过原因并返回 true，供脚本提前 exit(0)。
export function skipUnless(target, reason) {
  const wanted = Array.isArray(target) ? target : [target];
  if (wanted.includes(process.platform)) return false;
  console.log('SKIP（当前平台 ' + process.platform + '，仅 ' + wanted.join('/') + '）：' + reason);
  return true;
}

// node:test 的 skip 选项值：当前平台可跑返回 false，否则返回原因字符串。
export function skipOnOtherPlatforms(target, reason) {
  const wanted = Array.isArray(target) ? target : [target];
  return wanted.includes(process.platform) ? false : reason;
}

// 结束进程及其子进程：Windows 用 taskkill /T /F，POSIX 用 SIGKILL（ESRCH 视为已结束）。
export function killProcessTree(pid, { signal = 'SIGKILL' } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, status: null, detail: '无效的进程号：' + pid };
  if (isWindows) {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' });
    return { ok: result.status === 0, status: result.status, detail: String(result.stderr || result.stdout || '') };
  }
  try {
    process.kill(pid, signal);
    return { ok: true, status: 0, detail: '' };
  } catch (error) {
    const gone = error?.code === 'ESRCH';
    return { ok: gone, status: gone ? 0 : null, detail: String(error?.message || error) };
  }
}

// 按进程名统计数量：Windows 用 Get-Process；POSIX 用 ps 比较可执行文件名（大小写不敏感）。
export function countProcesses(name) {
  if (isWindows) {
    const result = spawnSync('powershell', ['-NoProfile', '-Command', '(Get-Process ' + name + ' -ErrorAction SilentlyContinue | Measure-Object).Count'], { encoding: 'utf8' });
    return Number(String(result.stdout).trim()) || 0;
  }
  const result = spawnSync('ps', ['-A', '-o', 'comm='], { encoding: 'utf8' });
  if (result.status !== 0) return 0;
  const wanted = String(name).toLowerCase();
  return String(result.stdout).split(/\r?\n/u).filter((line) => {
    const base = line.trim().split(/[\\/]/u).pop();
    return Boolean(base) && base.toLowerCase() === wanted;
  }).length;
}

// Electron 可执行路径：开发态由 electron 包导出，Windows/macOS 均适用；打包态由测试参数传入应用二进制。
export function electronExecutable() {
  return createRequire(import.meta.url)('electron');
}

// 解压 zip：Windows 沿用 PowerShell Expand-Archive；macOS/Linux 用系统 unzip。
export function extractZip(zipPath, destination) {
  const psQuote = (value) => "'" + String(value).replaceAll("'", "''") + "'";
  const result = isWindows
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath ' + psQuote(zipPath) + ' -DestinationPath ' + psQuote(destination) + ' -Force'], { stdio: 'inherit' })
    : spawnSync('unzip', ['-o', '-q', zipPath, '-d', destination], { stdio: 'inherit' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, '解压失败：' + zipPath);
}

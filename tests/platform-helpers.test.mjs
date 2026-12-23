import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { trialTemp } from './fixtures/trial-temp.mjs';
import {
  countProcesses,
  electronExecutable,
  extractZip,
  isMac,
  isWindows,
  killProcessTree,
  skipOnOtherPlatforms,
  skipUnless,
} from './e2e/helpers/platform.mjs';

const root = join(import.meta.dirname, '..');

test('平台判断与跳过辅助：按当前平台返回，跳过原因清晰', () => {
  assert.equal(isWindows, process.platform === 'win32');
  assert.equal(isMac, process.platform === 'darwin');
  assert.equal(skipOnOtherPlatforms(process.platform, '原因'), false);
  const other = process.platform === 'win32' ? 'darwin' : 'win32';
  assert.equal(skipOnOtherPlatforms(other, '原因'), '原因');
  assert.equal(skipUnless(process.platform, '原因'), false);

  const logs = [];
  const original = console.log;
  console.log = (...args) => { logs.push(args.join(' ')); };
  try {
    assert.equal(skipUnless(other, '只能在某平台运行'), true);
  } finally {
    console.log = original;
  }
  assert.equal(logs.length, 1);
  assert.match(logs[0], /SKIP/u);
  assert.match(logs[0], /只能在某平台运行/u);
});

test('平台辅助：killProcessTree 能结束真实子进程', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await once(child, 'spawn');
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
  const result = killProcessTree(child.pid);
  assert.equal(result.ok, true, result.detail);
  await exited;
});

test('平台辅助：countProcesses 按进程名计数，electronExecutable 指向现有可执行文件', () => {
  assert.equal(Number.isInteger(countProcesses('node')), true);
  assert.ok(countProcesses('node') >= 1, '当前测试进程本身应计入 node');
  assert.equal(countProcesses('inkstone-no-such-process-xyz'), 0);
  const executable = electronExecutable();
  assert.equal(typeof executable, 'string');
  assert.equal(existsSync(executable), true, executable);
});

test('平台辅助：extractZip 解压 zip 到目标目录', (t) => {
  const { dir, cleanup } = trialTemp(root, 'platform-extract-');
  t.after(cleanup);
  const source = join(dir, 'source');
  const out = join(dir, 'out');
  mkdirSync(source);
  writeFileSync(join(source, 'hello.txt'), 'hello platform', 'utf8');
  const zip = join(dir, 'sample.zip');
  const packed = isWindows
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', "Compress-Archive -LiteralPath '" + join(source, 'hello.txt') + "' -DestinationPath '" + zip + "'"], { encoding: 'utf8' })
    : spawnSync('zip', ['-q', zip, 'hello.txt'], { cwd: source, encoding: 'utf8' });
  if (packed.status !== 0) {
    t.skip('当前环境没有可用的压缩工具：' + (packed.error?.message || packed.stderr));
    return;
  }
  extractZip(zip, out);
  assert.equal(readFileSync(join(out, 'hello.txt'), 'utf8'), 'hello platform');
});

test('Windows 专属 E2E 已平台化：不再硬编码 taskkill/PowerShell/Expand-Archive', () => {
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const trial = read('tests/e2e/trial-e2e.mjs');
  assert.ok(trial.includes("from './helpers/platform.mjs'"));
  assert.equal(trial.includes('taskkill'), false);
  assert.equal(trial.includes('Get-Process'), false);
  assert.ok(trial.includes('countProcesses') && trial.includes('killProcessTree'));

  const formal = read('tests/e2e/formal-production-e2e.mjs');
  assert.ok(formal.includes("from './helpers/platform.mjs'"));
  assert.equal(formal.includes('taskkill'), false);
  assert.ok(formal.includes('killProcessTree'));

  const evidence = read('tests/e2e/migration-evidence.mjs');
  assert.ok(evidence.includes("from './helpers/platform.mjs'"));
  assert.equal(evidence.includes('Expand-Archive'), false);
  assert.equal(evidence.includes('C:/Users/holly'), false);
  assert.ok(evidence.includes('extractZip'));

  const session = read('tests/e2e/helpers/desktop-session.mjs');
  assert.ok(session.includes("from './platform.mjs'"));
  assert.equal(session.includes('taskkill'), false);
  assert.ok(session.includes('killProcessTree'));

  assert.ok(read('tests/e2e/data-dir-change-e2e.mjs').includes("skipUnless('win32'"));
  assert.ok(read('tests/e2e/update-e2e.mjs').includes("skipUnless('win32'"));
  assert.ok(read('tests/nsis-shortcut.test.mjs').includes('!isWindows ?'));
});

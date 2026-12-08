// 试用启动的唯一启动方式：启动器、隔离预检与端到端测试都走这里，
// 保证「事先确认过的启动方式」就是「实际用的启动方式」。
// 参数以数组直接交给 electron.exe（shell: false），不经过 npm 或 cmd 转发，参数与目录不会被拆开。
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { trialArgs, trialEnv } from '../src/desktop/trial/paths.mjs';

export function trialBinary(root, platform = process.platform) {
  return join(root, 'node_modules', 'electron', 'dist', platform === 'win32' ? 'electron.exe' : 'electron');
}

export function launchTrial({ binary, root, profile, fallback, live = false, env = process.env, stdio = 'inherit', cwd = root }) {
  return spawn(binary, trialArgs({ root, profile, fallback, live }), { cwd, stdio, env: trialEnv(env, fallback), shell: false });
}

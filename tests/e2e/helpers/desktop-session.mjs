// 桌面 E2E 共享辅助：统一隔离 profile 启动、环境清洗与禁网、轮询读库、停止与页面报错收集。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron as electron } from 'playwright-core';
import { trialArgs, trialEnv } from '../../../src/desktop/trial/paths.mjs';
import { killProcessTree } from './platform.mjs';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// 去掉会干扰隔离启动的继承环境变量；extra 可覆盖或删除单项。
export function cleanEnv(extra = {}, base = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(base)) {
    if (!/^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/iu.test(key)) env[key] = value;
  }
  // 自动化不访问真实更新源：默认指向关闭的本机回环端口，更新用例显式覆盖。
  if (!Object.hasOwn(extra, 'INKSTONE_UPDATE_BASE_URL')) env.INKSTONE_UPDATE_BASE_URL = 'http://127.0.0.1:1';
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

// 在主进程禁用真实外网请求（渲染进程的 fetch 来自主进程代理）。
export async function blockNetwork(app, message = '测试禁止外网') {
  await app.evaluate((_, text) => {
    globalThis.fetch = () => { throw new Error(text); };
  }, message);
}

// 收集页面异常；传入 consoleErrors 时同时累积控制台 error（供冒烟用例统一检查）。
export function collectErrors(page, { consoleErrors = null } = {}) {
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(error?.message ?? String(error));
    if (consoleErrors) consoleErrors.push(String(error));
  });
  if (consoleErrors) {
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
  }
  return errors;
}

// 隔离资料目录启动 Electron：app=普通入口，trial=受保护试用，transport=测试传输入口。
export async function launchDesktop({
  root = repoRoot,
  profile,
  mode = 'transport',
  entry = null,
  fallback = null,
  env,
  args,
  timeout,
  executablePath = electronPath,
  blockFetch = null,
  consoleErrors = null,
  beforePage = null,
} = {}) {
  let launchArgs;
  if (args) launchArgs = args;
  else if (mode === 'trial') launchArgs = trialArgs({ root, profile, fallback });
  else if (mode === 'app') launchArgs = [root, '--user-data-dir=' + profile];
  else if (mode === 'transport') launchArgs = [entry ?? path.join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile];
  else throw new Error('未知启动模式：' + mode);

  let launchEnv;
  if (env) launchEnv = env;
  else if (mode === 'trial') launchEnv = trialEnv(cleanEnv(), fallback);
  else launchEnv = cleanEnv();

  const app = await electron.launch({
    executablePath,
    args: launchArgs,
    cwd: root,
    env: launchEnv,
    ...(timeout ? { timeout } : {}),
  });
  try {
    if (blockFetch) await blockNetwork(app, typeof blockFetch === 'string' ? blockFetch : '测试禁止外网');
    if (beforePage) await beforePage(app);
    const page = await app.firstWindow();
    const errors = collectErrors(page, { consoleErrors });
    return { app, page, errors };
  } catch (error) {
    await app.close().catch(() => {});
    throw error;
  }
}

// 轮询只读读库，直到 done(value) 为真；返回最后一次读到的值。
export async function until(what, done, { read, timeout = 120000, interval = 50 } = {}) {
  if (typeof read !== 'function') throw new Error('until 需要 read 提供只读快照');
  const deadline = Date.now() + timeout;
  for (;;) {
    let value = null;
    try { value = await read(); } catch { /* 与保存撞车时下一轮再读 */ }
    if (value && await done(value)) return value;
    if (Date.now() > deadline) throw new Error('等待超时：' + what);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

// 直接只读 writing.sqlite 的当前快照，不经过 preload（避免刷新编辑器的 CAS 基线）。
export function readSnapshot(profile, scope = null) {
  const db = new DatabaseSync(path.join(profile, ...(scope ? [scope] : []), 'writing.sqlite'), { readOnly: true });
  try {
    const row = db.prepare('SELECT snapshot FROM workspace WHERE id=1').get();
    return row?.snapshot == null ? null : JSON.parse(row.snapshot);
  } finally {
    db.close();
  }
}

export function readProject(profile, scope = null) {
  const snapshot = readSnapshot(profile, scope);
  if (!snapshot) return null;
  return snapshot.projects.find((book) => book.id === snapshot.projectId) ?? null;
}

// 停止测试应用：默认走 Playwright 关闭；viaExit 跳过未保存提示直接退出；force 模拟进程崩溃。
export async function stopApp(app, { force = false, viaExit = false } = {}) {
  if (!app) return;
  const child = app.process();
  if (!child || child.exitCode !== null) return;
  if (force) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
    const killed = killProcessTree(child.pid);
    assert.equal(killed.ok, true, killed.detail);
    await exited;
    return;
  }
  if (viaExit) {
    const exit = once(child, 'exit');
    await app.evaluate(({ app: electronApp }) => { setTimeout(() => electronApp.exit(0), 0); });
    await exit;
    return;
  }
  await app.close();
  // 等子进程真正退出再让测试清理临时目录，避免 Windows 上目录句柄未释放导致 EPERM。
  if (child.exitCode === null) await once(child, 'exit', { signal: AbortSignal.timeout(8000) }).catch(() => {});
}

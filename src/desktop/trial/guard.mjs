// 受保护的试用启动：必须在任何数据、配置、数据库初始化之前执行。
// 正常启动（没有 --zhijian-trial）直接返回 null：不读环境、不碰文件系统、不改任何路径。
//
// 试用启动要同时成立两层隔离：
//   1. 兜底：启动器拼的 --user-data-dir 指向工作区内的假 profile，Chromium 一启动就在用它；
//   2. 应用侧：隔离目录经 --zhijian-trial-profile 传入，核对合格后才把应用数据目录切过去。
// 任何一层不成立（缺失、为空、被拆成两段、无效、不在工作区内、路径上有链接、与正式数据目录重叠）都立刻失败并退出，不回退。
// 路径上有目录联接或符号链接时，真实目标可能落到允许范围之外，所以两个目录都要求是工作区内的真实目录；
// 隔离目录里已有的数据库与旁路文件也不能是链接或硬链接，否则打开的就是别的文件。
import { constants as fsConstants, accessSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MARKER_FILE,
  PRODUCT_NAME,
  TRIAL_FALLBACK_ENV,
  TRIAL_FLAG,
  checkTrialPath,
  officialDataDir,
  parseTrialProfile,
  samePath,
  trialFlagHits,
} from './paths.mjs';
import { inspectStoreFiles, inspectTrialPath } from './files.mjs';

// 允许范围：应用自己所在的工作区（desktop/ 的上一级）。
const DEFAULT_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

export function trialRequested(argv = process.argv) {
  return trialFlagHits(Array.isArray(argv) ? argv : []).length > 0;
}

function pathFailure(kind, label, result) {
  if (result.code === 'link') return { code: `${kind}-link`, message: `${label}的路径上有链接或目录联接，真实目标可能不在工作区内：${result.detail}` };
  if (result.code === 'outside-root') return { code: `${kind}-outside-root`, message: `${label}必须位于工作区内：${result.detail}` };
  if (result.code === 'not-directory') return { code: `${kind}-unusable`, message: `${label}不是可用目录：${result.detail}` };
  if (result.code === 'root-unusable') return { code: 'root-unusable', message: `无法确认工作区根目录：${result.detail}` };
  return { code: `${kind}-unreadable`, message: `无法检查${label}：${result.detail}` };
}

function storeFailure(result) {
  const [problem] = result.problems;
  const code = problem.reason === 'link' ? 'store-link' : problem.reason === 'hardlink' ? 'store-hardlink' : problem.reason === 'not-file' ? 'store-not-file' : 'store-unreadable';
  return { code, message: `隔离目录里的 ${problem.file} 不是可以直接打开的普通文件（${problem.detail}），拒绝沿链接访问其他文件。` };
}

export function applyTrialGuard({
  argv = process.argv,
  env = process.env,
  app,
  platform = process.platform,
  root = DEFAULT_ROOT,
  fs = { mkdirSync, statSync, accessSync, writeFileSync },
  accessMode = fsConstants.W_OK,
  stderr = process.stderr,
  exit = (code) => process.exit(code),
  now = () => new Date().toISOString(),
} = {}) {
  const flags = trialFlagHits(Array.isArray(argv) ? argv : []);
  if (flags.length === 0) return null;

  const fail = (code, message) => {
    stderr?.write?.(`Inkstone 试用启动已中止（${code}）：${message}\n`);
    exit(1);
    return { ok: false, code, message };
  };

  if (flags.length > 1 || flags[0] !== TRIAL_FLAG) {
    return fail('flag-invalid', `${TRIAL_FLAG} 只能出现一次，而且不能带值。`);
  }
  if (!app || typeof app.getPath !== 'function' || typeof app.setPath !== 'function') {
    return fail('guard-broken', '拿不到 Electron 的路径接口，无法确认隔离是否生效。');
  }

  const officialDir = officialDataDir(app.getPath('appData'));
  const declared = env?.[TRIAL_FALLBACK_ENV];
  if (typeof declared !== 'string' || declared === '') {
    return fail('fallback-missing', `缺少兜底目录环境变量 ${TRIAL_FALLBACK_ENV}，无法确认隔离是否生效。`);
  }
  const fallbackPure = checkTrialPath(declared, { kind: 'fallback', root, officialDir, platform });
  if (fallbackPure.error) return fail(fallbackPure.error.code, fallbackPure.error.message);
  const fallback = fallbackPure.dir;
  const fallbackChain = inspectTrialPath(root, fallback, { platform });
  if (!fallbackChain.ok) {
    const { code, message } = pathFailure('fallback', '兜底目录', fallbackChain);
    return fail(code, message);
  }

  const actual = app.getPath('userData');
  if (!samePath(actual, fallback, platform)) {
    return fail('fallback-ineffective', `隔离参数没有生效：当前数据目录是 ${actual}，预期是 ${fallback}。`);
  }

  const parsed = parseTrialProfile(argv);
  if (parsed.error) return fail(parsed.error.code, parsed.error.message);
  const checked = checkTrialPath(parsed.value, { kind: 'profile', root, officialDir, otherDir: fallback, platform });
  if (checked.error) return fail(checked.error.code, checked.error.message);
  const profile = checked.dir;
  const profileChain = inspectTrialPath(root, profile, { platform });
  if (!profileChain.ok) {
    const { code, message } = pathFailure('profile', '隔离数据目录', profileChain);
    return fail(code, message);
  }

  try {
    fs.mkdirSync(profile, { recursive: true });
    if (!fs.statSync(profile).isDirectory()) return fail('profile-unusable', `隔离数据目录不是文件夹：${profile}`);
    fs.accessSync(profile, accessMode);
  } catch (error) {
    return fail('profile-unusable', `无法创建或写入隔离数据目录 ${profile}：${error?.code || error?.message || '未知错误'}`);
  }

  // 建目录后复核；路径检查不是对并发替换的原子防护。
  const afterMkdir = inspectTrialPath(root, profile, { platform });
  if (!afterMkdir.ok) {
    const { code, message } = pathFailure('profile', '隔离数据目录', afterMkdir);
    return fail(code, message);
  }
  const store = inspectStoreFiles(profile);
  if (!store.ok) {
    const { code, message } = storeFailure(store);
    return fail(code, message);
  }

  try {
    app.setPath('userData', profile);
  } catch (error) {
    return fail('profile-unusable', `无法把数据目录切换到 ${profile}：${error?.message || '未知错误'}`);
  }
  const after = app.getPath('userData');
  if (!samePath(after, profile, platform)) {
    return fail('profile-ineffective', `数据目录切换失败：当前是 ${after}，预期是 ${profile}。`);
  }

  const marker = {
    app: PRODUCT_NAME,
    trial: true,
    profile,
    fallback,
    realRoot: profileChain.ok ? profileChain.realRoot : null,
    userDataBefore: actual,
    userDataAfter: after,
    officialDir,
    argv: [...argv],
    startedAt: now(),
  };
  const markerPath = join(profile, MARKER_FILE);
  try {
    fs.writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
  } catch {
    // 标记只是留痕，写不进去不影响启动。
  }
  return { ok: true, profile, fallback, officialDir, markerPath, marker };
}

/**
 * 打开数据库之前的复核：数据目录必须仍是那个隔离目录、路径上不能有链接、
 * 数据库与旁路文件不能是链接或硬链接。失败时只返回结果，由调用方退出。
 */
export function verifyTrialStorage(trial, { app, root = DEFAULT_ROOT, platform = process.platform, stderr = process.stderr } = {}) {
  if (!trial) return { ok: true };
  const bad = (code, message) => {
    stderr?.write?.(`Inkstone 试用启动已中止（${code}）：${message}\n`);
    return { ok: false, code, message };
  };
  if (!app || typeof app.getPath !== 'function') return bad('guard-broken', '拿不到 Electron 的路径接口。');
  if (!samePath(app.getPath('userData'), trial.profile, platform)) {
    return bad('profile-ineffective', `数据目录变成了 ${app.getPath('userData')}，预期是 ${trial.profile}。`);
  }
  const chain = inspectTrialPath(root, trial.profile, { platform });
  if (!chain.ok) {
    const { code, message } = pathFailure('profile', '隔离数据目录', chain);
    return bad(code, message);
  }
  const store = inspectStoreFiles(trial.profile);
  if (!store.ok) {
    const { code, message } = storeFailure(store);
    return bad(code, message);
  }
  return { ok: true };
}
